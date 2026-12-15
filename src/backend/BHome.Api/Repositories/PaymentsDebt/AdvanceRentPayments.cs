using BHome.Application.Contracts;
using BHome.Application.PaymentsDebt;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Billing;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Modules.PropertyManagement.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace BHome.Infrastructure.PaymentsDebt;

internal sealed class AdvanceRentPayments(BHomePersistenceContext db, TimeProvider clock) : IAdvanceRentPayments
{
    public Task JoinTenancyAsync(Contract contract, CancellationToken token) => AdvanceRentUsage.JoinCurrentTenancyAsync(db, contract, token);

    public async Task<RentCycle> ResolveCycleAsync(Guid roomId, DateOnly start, DateOnly end, string mode, Guid? exceptContract, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) return RentCycle.Legacy(start);
        var rows = await db.Set<Contract>().AsNoTracking().Where(c => c.RoomId == roomId && c.Id != exceptContract &&
            (c.ContractType == ContractKind.Main || c.ContractType == ContractKind.Renewal) && c.ActualEndDate == null &&
            (c.ActivatedAt != null && (c.Status == ContractStatus.Active || c.Status == ContractStatus.Expired) && c.StartDate <= start ||
             (c.Status == ContractStatus.PendingSigning || c.Status == ContractStatus.PendingActivation) && c.StartDate <= end && c.EndDate >= start))
            .Take(501).ToArrayAsync(token);
        if (rows.Length > 500) throw ContractException.Conflict("shared_initial_payment_requires_review");
        var candidates = rows.Select(NativeContractSnapshot.Read).Where(c => ContractPaymentModes.Of(c) == mode).ToArray();
        if (candidates.Length == 0) return RentCycle.New(start, exceptContract);
        var cycles = candidates.Select(ContractChargeSnapshot.RentCycleOf).ToArray();
        if (cycles.All(c => c.Version == AdvanceRentPlan.CalendarVersion)) return RentCycle.Legacy(start);
        if (cycles.Any(c => c.Version != AdvanceRentPlan.ContractMonthVersion) || cycles.Distinct().Count() != 1 ||
            cycles[0].Anchor > start) throw ContractException.Conflict("shared_initial_payment_requires_review");
        return cycles[0];
    }

    public async Task<AdvanceRentSummary> QuoteAsync(Guid roomId, DateOnly start, DateOnly end, decimal rent, int periods, string mode, Guid? exceptContract, CancellationToken token,
        decimal? requiredDeposit = null, decimal holdingCredit = 0, RentCycle? cycle = null)
        => await QuoteCoreAsync(roomId, start, end, rent, periods, mode, exceptContract, requiredDeposit ?? rent, holdingCredit, cycle ?? RentCycle.Legacy(start), token);

    private async Task<AdvanceRentSummary> QuoteCoreAsync(Guid roomId, DateOnly start, DateOnly end, decimal rent, int periods, string mode,
        Guid? exceptContract, decimal requiredDeposit, decimal holdingCredit, RentCycle cycle, CancellationToken token)
    {
        var plan = AdvanceRentPlan.CreateForCycle(start, end, rent, periods, cycle);
        if (db is not Compact24DbContext { UsesArchiveProjection: false })
        {
            if (periods != 1) throw ContractException.Conflict("advance_rent_runtime_unavailable");
            var required = rent + Math.Max(0, requiredDeposit - holdingCredit);
            return new AdvanceRentSummary(1, 0, false, 1, required, 0, required, 0, 0, "UNAVAILABLE", plan)
            {
                MonthlyRent = rent,
                RequiredDeposit = requiredDeposit,
                HoldingCredit = holdingCredit,
                OutstandingDeposit = Math.Max(0, requiredDeposit - holdingCredit),
                InitialRent = rent
            };
        }
        if (await AdvanceRentUsage.RoomClosingAsync(db, roomId, mode, token))
            throw ContractException.Conflict("shared_initial_payment_requires_review");
        var maximum = AdvanceRentPlan.MaximumForCycle(start, end, cycle);
        var first = new DateOnly(start.Year, start.Month, 1);
        var last = new DateOnly(end.Year, end.Month, 1);
        var firstCharge = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? plan[0].StartDate : first;
        var invoiceFrom = cycle.Version == AdvanceRentPlan.ContractMonthVersion
            ? new DateOnly(firstCharge.Year, firstCharge.Month, 1).AddMonths(-1) : first;
        var lastCharge = cycle.Version == AdvanceRentPlan.ContractMonthVersion
            ? AdvanceRentPlan.CreateForCycle(start, end, rent, maximum, cycle)[^1].StartDate : last;
        // A catch-up invoice can be issued after the quoted contract term.
        // Look for the exact paid anniversary source within the same bounded
        // history window used by billing and settlement; keep V1 unchanged.
        var invoiceThrough = cycle.Version == AdvanceRentPlan.ContractMonthVersion
            ? FixedChargeCoverageRepository.V2InvoiceWindow(lastCharge).Last : last;
        // The existing invoice can charge next month's rent. A fully settled
        // official charge is not another eligible advance-payment period.
        DateOnly? firstPaid;
        try
        {
            firstPaid = await db.Database.SqlQuery<DateOnly?>($"""
                SELECT charge.period AS "Value" FROM invoices i
                JOIN invoice_items l ON l.invoice_id=i.id AND l.charge_code='RENT'
                CROSS JOIN LATERAL (SELECT COALESCE(
                  ((NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->'source'->>'BillingPeriod')::date,
                  ((NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->'source'->>'billingPeriod')::date,
                  i.billing_period) AS period) charge
                WHERE i.room_id={roomId} AND i.invoice_type='PERIODIC' AND i.status=1
                  AND i.billing_period>={invoiceFrom} AND i.billing_period<={invoiceThrough}
                  AND charge.period>{firstCharge} AND charge.period<={lastCharge}
                  AND ({cycle.Version} = 1 OR
                    (((NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->>'kind')
                       IN ('FixedChargeCoverage/v1','FixedChargeCoverage/v2') AND
                     ((NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->'source'->>'BillingPeriod') IS NOT NULL AND
                     ((NULLIF(l.calculation_snapshot->'compactState'->>'utilityCalculationSnapshot',''))::jsonb->'source'->>'RentCycleId')={cycle.Id.ToString()}))
                  AND bhome24_contract_payment_mode(i.contract_id)={mode}
                  AND (GREATEST(0,i.base_total_amount+COALESCE((SELECT sum((a.decision_snapshot->>'delta')::numeric)
                    FROM invoice_adjustments a WHERE a.invoice_id=i.id AND a.decision_snapshot->>'outcome'='Approved'
                      AND a.decision_snapshot->>'invoiceStatus'='1'),0))<=
                    COALESCE((SELECT sum(a.amount) FROM payment_allocations a WHERE a.target_invoice_id=i.id),0)+
                    COALESCE((SELECT sum(u.amount) FROM advance_rent_usages u WHERE u.invoice_id=i.id),0)
                    OR COALESCE((SELECT sum(u.amount) FROM advance_rent_usages u WHERE u.invoice_id=i.id),0)>=
                      GREATEST(0,l.amount+COALESCE((SELECT sum((a.decision_snapshot->>'delta')::numeric)
                        FROM invoice_adjustments a WHERE a.invoice_id=i.id AND a.decision_snapshot->>'outcome'='Approved'
                          AND a.decision_snapshot->>'invoiceStatus'='1' AND a.decision_snapshot->>'chargeCode'='RENT'),0)))
                ORDER BY charge.period LIMIT 1
                """).SingleOrDefaultAsync(token);
        }
        catch (PostgresException error) when (error.SqlState is "22P02" or "22007" or "22008")
        { throw ContractException.Conflict("fixed_charge_history_review_required"); }
        if (firstPaid is { } paid)
        {
            maximum = Math.Min(maximum, (paid.Year - firstCharge.Year) * 12 + paid.Month - firstCharge.Month);
            if (periods > maximum) throw ContractException.Invalid("advance_rent_period_already_paid");
        }
        var busy = await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM advance_rent_batches WHERE room_id={roomId} AND payment_mode={mode}
              AND status IN ('REGISTERED','FUNDED') AND source_contract_id IS DISTINCT FROM {exceptContract}) AS "Value"
            """).SingleAsync(token);
        var shared = await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS(SELECT 1 FROM contracts WHERE room_id={roomId} AND id IS DISTINCT FROM {exceptContract}
              AND contract_type IN ('MAIN','RENEWAL') AND status IN (3,7) AND activated_at IS NOT NULL
              AND actual_end_date IS NULL AND start_date<={start} AND bhome24_contract_payment_mode(id)={mode}) AS "Value"
            """).SingleAsync(token);
        decimal mandatory;
        decimal optional;
        try
        {
            mandatory = shared ? 0 : rent + Math.Max(0, requiredDeposit - holdingCredit);
            optional = plan.Skip(1).Sum(p => p.Amount);
            if (mandatory < 0 || optional < 0 || mandatory + optional >= 1_000_000_000_000_000_000m)
                throw ContractException.Invalid("advance_rent_amount_out_of_range");
        }
        catch (OverflowException) { throw ContractException.Invalid("advance_rent_amount_out_of_range"); }
        // Show only funded rent in the continuing physical tenancy. This is
        // separate from the proposed plan and never exposes another payer.
        var roomPaidPeriods = await db.Database.SqlQuery<AdvanceRentPeriod>($"""
            SELECT p.period_start AS "StartDate",p.period_end AS "EndDate",p.amount AS "Amount",
              CASE WHEN p.state='AVAILABLE' AND COALESCE((SELECT sum(u.amount) FROM advance_rent_usages u WHERE u.period_id=p.id),0)>=p.amount
                THEN 'USED' ELSE p.state END AS "Status"
            FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            WHERE b.room_id={roomId} AND b.payment_mode={mode} AND b.status IN ('FUNDED','EXHAUSTED')
              AND b.source_payment_id IS NOT NULL AND b.rent_allocation_id IS NOT NULL
              AND p.state IN ('INITIAL','AVAILABLE') AND
                ({cycle.Version}=1 AND date_trunc('month',p.period_start)::date>={first}
                 OR {cycle.Version}=2 AND p.period_start>={firstCharge} AND
                    bhome24_advance_rent_signed_price(b.source_contract_id)->>'RentCycleId'={cycle.Id.ToString()})
              AND EXISTS(SELECT 1 FROM advance_rent_tenancy_contracts m JOIN contracts c ON c.id=m.contract_id
                WHERE m.tenancy_id=b.tenancy_id AND c.room_id=b.room_id AND c.status IN (3,7)
                  AND c.activated_at IS NOT NULL AND c.actual_end_date IS NULL AND c.start_date<={start})
            ORDER BY p.period_start,p.id
            """).ToArrayAsync(token);
        return new AdvanceRentSummary(periods, 0, !busy, maximum, mandatory, optional,
            mandatory + optional, 0, 0, busy ? "UNAVAILABLE" : "REGISTERED", plan)
        {
            RoomPaidPeriods = roomPaidPeriods.Length == 0 ? null : roomPaidPeriods,
            MonthlyRent = rent,
            RequiredDeposit = requiredDeposit,
            HoldingCredit = holdingCredit,
            OutstandingDeposit = shared ? 0 : Math.Max(0, requiredDeposit - holdingCredit),
            InitialRent = shared ? 0 : rent,
            RentPeriodVersion = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? cycle.Version : null,
            ContractMonths = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? AdvanceRentPlan.Maximum(start, end, cycle.Version) : null,
            TotalBaseRent = cycle.Version == AdvanceRentPlan.ContractMonthVersion ? rent * AdvanceRentPlan.Maximum(start, end, cycle.Version) : null
        };
    }

    public async Task RegisterAsync(Contract contract, int periods, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false })
        {
            if (periods != 1) throw ContractException.Conflict("advance_rent_runtime_unavailable");
            return;
        }
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Advance rent registration requires a room transaction.");
        var cycle = ContractChargeSnapshot.RentCycleOf(contract);
        var quote = await QuoteCoreAsync(contract.RoomId, contract.StartDate, contract.EndDate, contract.RentAmount, periods,
            ContractPaymentModes.Of(contract), contract.Id, contract.RequiredDeposit, contract.AppliedHoldingDeposit, cycle, token);
        if (periods > 1 && !quote.RegistrationAllowed) throw ContractException.Conflict("advance_rent_batch_open");
        var existing = await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM advance_rent_batches WHERE source_contract_id={contract.Id}").SingleOrDefaultAsync(token);
        if (existing != Guid.Empty)
        {
            // Only unsigned drafts may revise a reservation. Paid/signed rows are never rewritten.
            var editable = await db.Database.SqlQuery<bool>($"""
                SELECT EXISTS(SELECT 1 FROM advance_rent_batches WHERE id={existing} AND status='REGISTERED'
                  AND source_payment_id IS NULL AND closed_at IS NULL) AS "Value"
                """).SingleAsync(token);
            if (!editable || contract.Status != ContractStatus.Draft || contract.Signatures.Count != 0)
                throw ContractException.Conflict("advance_rent_terms_immutable");
            await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM advance_rent_periods WHERE batch_id={existing}", token);
            await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM advance_rent_batches WHERE id={existing}", token);
        }
        if (periods == 1)
        {
            if (quote.RentPeriodVersion == AdvanceRentPlan.ContractMonthVersion)
                contract.Terms = string.Join("\n", contract.Terms, AdvanceRentPlan.Terms(quote));
            return;
        }
        var batch = Guid.NewGuid(); var tenancy = Guid.NewGuid();
        // FK to a newly created Contract is deferred until the existing unit of work persists it.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_batches(id,room_id,source_contract_id,tenancy_id,payment_mode,snapshot_hash,requested_periods,mandatory_amount,status,created_at)
            VALUES({batch},{contract.RoomId},{contract.Id},{tenancy},{ContractPaymentModes.Of(contract)},'',{periods},{quote.MandatoryAmount},'REGISTERED',{clock.GetUtcNow()})
            """, token);
        foreach (var (period, index) in quote.Periods.Select((period, index) => (period, index)))
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO advance_rent_periods(id,batch_id,ordinal,period_start,period_end,amount,state)
                VALUES({Guid.NewGuid()},{batch},{index + 1},{period.StartDate},{period.EndDate},{period.Amount},'REGISTERED')
                """, token);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_tenancy_contracts(tenancy_id,contract_id) VALUES({tenancy},{contract.Id}) ON CONFLICT DO NOTHING
            """, token);
        // Active and expired-but-not-moved-out occupants keep the same physical tenancy.
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO advance_rent_tenancy_contracts(tenancy_id,contract_id)
            SELECT {tenancy},id FROM contracts WHERE room_id={contract.RoomId} AND contract_type IN ('MAIN','RENEWAL')
              AND status IN (3,7) AND activated_at IS NOT NULL AND actual_end_date IS NULL
              AND bhome24_contract_payment_mode(id)={ContractPaymentModes.Of(contract)}
              AND CASE WHEN {cycle.Version}=2 THEN bhome24_advance_rent_period_version(id)=2 AND
                    bhome24_advance_rent_signed_price(id)->>'RentCycleId'={cycle.Id.ToString()}
                  ELSE bhome24_advance_rent_period_version(id)=1 END
            ON CONFLICT DO NOTHING
            """, token);
        contract.Terms = string.Join("\n", contract.Terms, AdvanceRentPlan.Terms(quote));
    }

    public Task BindSnapshotAsync(Contract contract, CancellationToken token) => db is not Compact24DbContext { UsesArchiveProjection: false }
        ? Task.CompletedTask : db.Database.ExecuteSqlInterpolatedAsync($"""
        UPDATE advance_rent_batches SET snapshot_hash={contract.SnapshotHashOrEmpty}
        WHERE source_contract_id={contract.Id} AND status='REGISTERED' AND source_payment_id IS NULL
        """, token);

    public async Task<AdvanceRentSummary?> ReadAsync(Guid contractId, bool owner, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) return null;
        var rows = await db.Database.SqlQuery<AdvanceRentBatchRow>($"""
            SELECT b.id AS "Id",b.source_contract_id AS "SourceContractId",b.requested_periods AS "RequestedPeriods",b.status AS "Status",b.source_payment_id AS "SourcePaymentId",
              b.closed_at AS "ClosedAt",b.mandatory_amount AS "MandatoryAmount" FROM advance_rent_batches b
            WHERE b.source_contract_id={contractId} OR b.tenancy_id IN
              (SELECT tenancy_id FROM advance_rent_tenancy_contracts WHERE contract_id={contractId})
            ORDER BY (b.status IN ('REGISTERED','FUNDED')) DESC,(b.source_contract_id={contractId}) DESC,b.created_at DESC LIMIT 1
            """).ToArrayAsync(token);
        var batch = rows.SingleOrDefault();
        if (batch is null) return await ReadSinglePeriodAsync(contractId, token);
        var periods = await db.Database.SqlQuery<AdvanceRentPeriodRow>($"""
            SELECT p.id AS "Id",p.ordinal AS "Ordinal",p.period_start AS "StartDate",p.period_end AS "EndDate",p.amount AS "Amount",p.state AS "State",
              COALESCE((SELECT sum(u.amount) FROM advance_rent_usages u WHERE u.period_id=p.id),0) AS "Used"
            FROM advance_rent_periods p WHERE p.batch_id={batch.Id} ORDER BY p.ordinal
            """).ToArrayAsync(token);
        var allocations = !owner ? null : await db.Database.SqlQuery<AdvanceRentAllocation>($"""
            SELECT u.invoice_id AS "InvoiceId",u.settlement_contract_id AS "SettlementContractId",u.amount AS "Amount",
              p.period_start AS "PeriodStart",p.period_end AS "PeriodEnd"
            FROM advance_rent_usages u JOIN advance_rent_periods p ON p.id=u.period_id WHERE p.batch_id={batch.Id}
            ORDER BY u.created_at,u.id
            """).ToArrayAsync(token);
        var summary = new AdvanceRentSummary(batch.RequestedPeriods, periods.Count(p => p.State != "REGISTERED"), batch.Status is "EXHAUSTED" or "SETTLED" or "CANCELLED",
            batch.RequestedPeriods, batch.MandatoryAmount, periods.Skip(1).Sum(p => p.Amount), batch.MandatoryAmount + periods.Skip(1).Sum(p => p.Amount),
            periods.Where(p => p.State is "INITIAL" or "AVAILABLE" or "RELEASED").Sum(p => p.Amount),
            periods.Where(p => p.State == "AVAILABLE").Sum(p => p.Amount - p.Used), batch.Status,
            periods.Select(p => new AdvanceRentPeriod(p.StartDate, p.EndDate, p.Amount,
                p.State == "AVAILABLE" && p.Used >= p.Amount ? "USED" : p.State)).ToArray(), owner ? batch.SourcePaymentId : null, allocations);
        var source = await ReadV2ContractAsync(batch.SourceContractId, token);
        if (source is null) return summary;
        var months = AdvanceRentPlan.Maximum(source.StartDate, source.EndDate, AdvanceRentPlan.ContractMonthVersion);
        // A shared batch describes its source checkout, not another member's legal term.
        return summary with
        {
            RentPeriodVersion = AdvanceRentPlan.ContractMonthVersion,
            ContractMonths = source.Id == contractId ? months : null,
            TotalBaseRent = source.Id == contractId ? months * source.RentAmount : null,
            // COVERED records the shared room obligation, not a second
            // verified receipt by this tenant.
            PaidPeriods = periods.Count(p => p.State is "INITIAL" or "AVAILABLE" or "RELEASED"),
            Periods = summary.Periods.Select(p => p.Status == "COVERED" ? p with { Status = "SHARED" } : p).ToArray()
        };
    }

    private async Task<Contract?> ReadV2ContractAsync(Guid id, CancellationToken token)
    {
        var version = await db.Database.SqlQuery<int>($"SELECT bhome24_advance_rent_period_version({id}) AS \"Value\"").SingleAsync(token);
        if (version != AdvanceRentPlan.ContractMonthVersion) return null;
        var row = await db.Set<Contract>().AsNoTracking().SingleOrDefaultAsync(c => c.Id == id, token);
        return row is null ? null : NativeContractSnapshot.Read(row);
    }

    // One-month checkout has no advance-rent batch. Project the actual signed
    // initial obligation and verified allocations, without creating a receipt
    // or asserting that a shared room obligation has already been paid.
    private async Task<AdvanceRentSummary?> ReadSinglePeriodAsync(Guid id, CancellationToken token)
    {
        var contract = await ReadV2ContractAsync(id, token);
        if (contract is null || contract.Kind != ContractKind.Main || !contract.InitialPaymentRequired ||
            contract.Status == ContractStatus.Draft) return null;
        var cycle = ContractChargeSnapshot.RentCycleOf(contract);
        var order = await MainInitialPaymentLedger.ReadOrderAsync(db, id, token);
        if (order is not null && (order.SnapshotHash != contract.SnapshotHashOrEmpty || order.RentPaymentPeriods != 1))
            return null;
        var plan = AdvanceRentPlan.CreateForCycle(contract.StartDate, contract.EndDate, contract.RentAmount, 1, cycle);
        var signed = ContractChargeSnapshot.Read(contract).FinancialClause?.Facts;
        if (order is null && signed is null) return null;
        var shared = order is null ? signed!.OwnOutstandingRent == 0 :
            order.SharedRentContractId is not null || order.SharedInvoiceId is not null;
        var rental = order is null ? signed!.OwnOutstandingRent : shared ? 0 : order.MonthlyRent;
        var deposit = order is null ? signed!.OwnOutstandingDeposit :
            order.SharedDepositContractId is null ? Math.Max(0, order.RequiredDeposit - contract.AppliedHoldingDeposit) : 0;
        var verified = order is null ? 0 : await MainInitialPaymentLedger.VerifiedRentalAsync(db, id, token);
        var remainingDeposit = order is null ? deposit : order.SharedDepositContractId is not null ? 0 :
            Math.Max(0, order.RequiredDeposit - await MainInitialPaymentLedger.VerifiedDepositAsync(db, id, token));
        if (verified < 0 || verified > rental) throw ContractException.Conflict("initial_payment_excess_requires_review");
        var paid = !shared && rental > 0 && verified == rental;
        var status = paid ? "INITIAL" : shared ? "SHARED" : "REGISTERED";
        var months = AdvanceRentPlan.Maximum(contract.StartDate, contract.EndDate, AdvanceRentPlan.ContractMonthVersion);
        return new AdvanceRentSummary(1, paid ? 1 : 0, false, 1, deposit + rental, 0, deposit + rental,
            verified, 0, paid ? "FUNDED" : "REGISTERED", [plan[0] with { Status = status }])
        {
            RentPeriodVersion = AdvanceRentPlan.ContractMonthVersion,
            ContractMonths = months,
            TotalBaseRent = months * contract.RentAmount,
            MonthlyRent = contract.RentAmount,
            RequiredDeposit = contract.RequiredDeposit,
            HoldingCredit = contract.AppliedHoldingDeposit,
            OutstandingDeposit = remainingDeposit,
            InitialRent = rental
        };
    }

    public async Task<decimal> OptionalOutstandingAsync(Guid contractId, CancellationToken token) =>
        db is not Compact24DbContext { UsesArchiveProjection: false } ? 0 : await db.Database.SqlQuery<decimal>($"""
            SELECT COALESCE(sum(p.amount),0) AS "Value" FROM advance_rent_periods p JOIN advance_rent_batches b ON b.id=p.batch_id
            WHERE b.source_contract_id={contractId} AND b.status='REGISTERED' AND b.closed_at IS NULL AND p.ordinal>1
            """).SingleAsync(token);

    public async Task FundAsync(Contract contract, BHome.Domain.PaymentsDebt.Payment receipt, Guid? allocationId, int additionalPeriods, CancellationToken token)
    {
        if (db is not Compact24DbContext { UsesArchiveProjection: false }) throw ContractException.Conflict("advance_rent_runtime_unavailable");
        var batch = await db.Database.SqlQuery<Guid>($"SELECT id AS \"Value\" FROM advance_rent_batches WHERE source_contract_id={contract.Id} AND status='REGISTERED' AND closed_at IS NULL").SingleOrDefaultAsync(token);
        if (batch == Guid.Empty) return;
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE advance_rent_batches SET source_payment_id={receipt.Id},rent_allocation_id={allocationId},status='FUNDED',closed_at={clock.GetUtcNow()}
            WHERE id={batch} AND closed_at IS NULL
            """, token);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE advance_rent_periods SET state=CASE WHEN ordinal=1 THEN
              CASE WHEN EXISTS(SELECT 1 FROM operational_tasks WHERE task_data->>'recordType'='MainInitialPaymentV1'
                AND task_data->'state'->>'contractId'={contract.Id.ToString()} AND
                  (task_data->'state'->>'sharedRentContractId' IS NOT NULL OR task_data->'state'->>'sharedInvoiceId' IS NOT NULL))
                THEN 'COVERED' ELSE 'INITIAL' END ELSE 'AVAILABLE' END
            WHERE batch_id={batch} AND ordinal<={additionalPeriods + 1}
            """, token);
        if (additionalPeriods == 0)
            await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE advance_rent_batches SET status='EXHAUSTED' WHERE id={batch}", token);
    }
}

internal sealed class AdvanceRentBatchRow
{
    public Guid Id { get; set; }
    public Guid SourceContractId { get; set; }
    public int RequestedPeriods { get; set; }
    public string Status { get; set; } = "";
    public Guid? SourcePaymentId { get; set; }
    public DateTimeOffset? ClosedAt { get; set; }
    public decimal MandatoryAmount { get; set; }
}
internal sealed class AdvanceRentPeriodRow
{
    public Guid Id { get; set; }
    public int Ordinal { get; set; }
    public DateOnly StartDate { get; set; }
    public DateOnly EndDate { get; set; }
    public decimal Amount { get; set; }
    public string State { get; set; } = "";
    public decimal Used { get; set; }
}
