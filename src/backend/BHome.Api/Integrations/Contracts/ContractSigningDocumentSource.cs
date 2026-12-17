using System.Security.Cryptography;
using BHome.Application.Contracts;
using BHome.Application.Storage;
using BHome.Domain.TenantContracts;
using BHome.Infrastructure.Persistence;
using BHome.Infrastructure.Persistence.Compact24;
using BHome.Infrastructure.Modules.PropertyManagement.Persistence;
using Microsoft.EntityFrameworkCore;
using BHome.Application.IdentityAccess;
using BHome.Application.PropertyManagement;
using BHome.Application.PaymentsDebt;
using BHome.Domain.PropertyManagement;

namespace BHome.Infrastructure.Contracts;

// Retrieves an immutable, reviewed PDF. The pure template renderer remains independent of persistence.
internal sealed class ContractSigningDocumentSource(BHomePersistenceContext db, IObjectStorage storage,
    IMainDraftData? mainData = null, IMainDraftRenderer? mainRenderer = null, ICurrentUser? user = null, TimeProvider? clock = null,
    IContractFileStore? fileStore = null, HoldingDepositRenderer? holdingRenderer = null,
    IMainContractFinancialClauses? financialClauses = null) : IContractSigningDocumentSource
{
    public async Task<byte[]?> ReadAsync(ContractDocument document, CancellationToken t)
    {
        var contract = db is Compact24DbContext compact ? await NativeContractSnapshot.LoadAsync(compact, document.ContractId, t) :
            await db.Set<Contract>().AsNoTracking().Include(c => c.Room).ThenInclude(r => r.Location).Include(c => c.Signatures)
            .SingleOrDefaultAsync(c => c.Id == document.ContractId, t);
        if (contract is null) return null;
        if (contract.Kind == ContractKind.Holding)
            return await ReadHoldingAsync(contract, document, t);
        if (financialClauses is not null && contract.Kind == ContractKind.Main && contract.Status == ContractStatus.PendingSigning)
            await financialClauses.ValidateAsync(contract, false, t);
        if (contract.DraftMetadata == "{}")
        {
            if (contract.Kind != ContractKind.Main) return null;
            var currentMainDocumentVersion = mainRenderer?.DocumentVersion;
            var existing = (await ContractDocumentPersistence.ListAsync(db, contract.Id, t)).Any(f =>
                f.Kind == ContractFileKind.Preview && f.SnapshotHash == contract.SnapshotHashOrEmpty && f.TemplateId == "main-tenancy-docx-v1" &&
                (currentMainDocumentVersion == null || f.TemplateVersion == currentMainDocumentVersion));
            if (!existing)
            {
                // Reviewed Main drafts already persist their source; only Holding conversions need it generated here.
                if (contract.HoldingContractId is null) return null;
                // Never replace a document already handed to a signer or covered by signing evidence.
                if (contract.Signatures.Any(s => s.Status != SignatureStatus.Failed) || contract.InternalAcceptance != "{}" ||
                    (await NativeInvitationPersistence.ForContractAsync(db, contract.Id, t)).Any(i => i.SnapshotHash == contract.SnapshotHashOrEmpty &&
                        i.RevokedAt == null && (i.AcceptedAt != null || i.ExpiresAt > (clock == null ? DateTimeOffset.UtcNow : clock.GetUtcNow())))) return null;
                await CreateMainSourceAsync(contract, document, t);
            }
        }
        if (contract.DraftMetadata != "{}" && contract.Status == ContractStatus.Draft || contract.SnapshotHashOrEmpty != document.SnapshotHash || ContractDocumentSnapshot.Hash(document) != document.SnapshotHash)
            throw ContractException.Conflict("signed_terms_changed");
        var file = (await ContractDocumentPersistence.ListAsync(db, contract.Id, t)).SingleOrDefault(f =>
            f.Kind == ContractFileKind.Preview && f.SnapshotHash == document.SnapshotHash && f.TemplateId == "main-tenancy-docx-v1" &&
            (mainRenderer == null || f.TemplateVersion == mainRenderer.DocumentVersion))
            ?? throw ContractException.Conflict("signing_source_document_required");
        return await ReadFileAsync(file, t);
    }

    private async Task<byte[]?> ReadHoldingAsync(Contract contract, ContractDocument document, CancellationToken t)
    {
        if (contract.SnapshotHashOrEmpty != document.SnapshotHash || ContractDocumentSnapshot.Hash(document) != document.SnapshotHash)
            throw ContractException.Conflict("signed_terms_changed");
        async Task<ContractDocumentFile?> FindAsync() =>
            (await ContractDocumentPersistence.ListAsync(db, contract.Id, t)).SingleOrDefault(f => f.Kind == ContractFileKind.Preview &&
                f.SnapshotHash == document.SnapshotHash && f.TemplateId == HoldingDepositRenderer.TemplateId &&
                f.TemplateVersion == HoldingDepositRenderer.DocumentVersion);
        var existing = await FindAsync();
        if (existing is not null) return await ReadFileAsync(existing, t);

        await using var transaction = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(t) : null;
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"holding-docx-source:" + contract.Id},0))", t);
        existing = await FindAsync();
        if (existing is not null)
        {
            if (transaction is not null) await transaction.CommitAsync(t);
            return await ReadFileAsync(existing, t);
        }

        // Keep previously reviewed bytes and the existing signing evidence across a template rollout.
        var invitation = (await NativeInvitationPersistence.ForContractAsync(db, contract.Id, t))
            .Where(i => i.SnapshotHash == document.SnapshotHash && i.RevokedAt == null)
            .OrderByDescending(i => i.Id).FirstOrDefault();
        if (invitation is not null)
        {
            using var buffer = new MemoryStream();
            await storage.CopyToAsync(invitation.DocumentObjectKey, buffer, t);
            var bytes = buffer.ToArray();
            if (!ValidPdf(bytes, bytes.Length, invitation.DocumentHash))
                throw ContractException.Conflict("contract_document_integrity_failed");
            if (transaction is not null) await transaction.CommitAsync(t);
            return bytes;
        }
        if (contract.Signatures.Any(s => s.Status != SignatureStatus.Failed) || contract.InternalAcceptance != "{}")
            return null;
        if (mainData is null || fileStore is null || holdingRenderer is null || clock is null)
            throw new ContractException(503, "holding_contract_document_source_unavailable");
        if (user?.UserId is not { } actor) throw new ContractException(403, "contract_role_forbidden");
        var settings = await mainData.SettingsAsync(contract.OwnerSignerId, contract.StartDate, t);
        if (settings is null || settings.OwnerSignerId != contract.OwnerSignerId)
            throw ContractException.Conflict("owner_contract_settings_required");
        var tenant = await mainData.IdentityAsync(contract.RoomId, contract.RepresentativeResidentId, t);
        var phone = await mainData.PhoneAsync(contract.RoomId, contract.RepresentativeResidentId, t);
        var pdf = await holdingRenderer.PdfAsync(contract, settings.Owner, tenant, phone, t);
        var file = new ContractDocumentFile
        {
            ContractId = contract.Id,
            Kind = ContractFileKind.Preview,
            SnapshotHash = document.SnapshotHash,
            TemplateId = HoldingDepositRenderer.TemplateId,
            TemplateVersion = HoldingDepositRenderer.DocumentVersion,
            ContentType = "application/pdf",
            FileHash = Convert.ToHexString(SHA256.HashData(pdf)),
            Length = pdf.Length,
            RecordedAt = clock.GetUtcNow(),
            RecordedByUserId = actor
        };
        file.ObjectKey = $"contracts/{contract.Id:N}/preview/{file.Id:N}.pdf";
        await fileStore.PutAsync(contract.RoomId, file.ObjectKey, pdf, file.ContentType, t);
        await ContractDocumentPersistence.AppendAsync(db, file, t);
        if (transaction is not null) await transaction.CommitAsync(t);
        return pdf;
    }

    private async Task<byte[]> ReadFileAsync(ContractDocumentFile file, CancellationToken t)
    {
        byte[] bytes;
        try
        {
            using var buffer = new MemoryStream(); await storage.CopyToAsync(file.ObjectKey, buffer, t); bytes = buffer.ToArray();
        }
        catch (FileNotFoundException)
        {
            // Invitations preserve copies of the reviewed bytes. Never render a replacement
            // or accept a different document under the original consent hash.
            var copies = (await NativeInvitationPersistence.ForContractAsync(db, file.ContractId, t))
                .Where(i => i.SnapshotHash == file.SnapshotHash && i.DocumentHash == file.FileHash)
                .Select(i => i.DocumentObjectKey).Distinct().ToArray();
            byte[]? recovered = null;
            foreach (var key in copies)
            {
                try
                {
                    using var copy = new MemoryStream(); await storage.CopyToAsync(key, copy, t);
                    var candidate = copy.ToArray();
                    if (candidate.Length == file.Length && Convert.ToHexString(SHA256.HashData(candidate)) == file.FileHash)
                    { recovered = candidate; break; }
                }
                catch (FileNotFoundException) { }
            }
            bytes = recovered ?? throw ContractException.Conflict("signing_source_document_required");
        }
        if (!ValidPdf(bytes, file.Length, file.FileHash))
            throw ContractException.Conflict("contract_document_integrity_failed");
        return bytes;
    }

    private static bool ValidPdf(byte[] bytes, long length, string hash) => bytes.Length == length &&
        bytes.Length is >= 5 and <= 10 * 1024 * 1024 && bytes.AsSpan(0, 5).SequenceEqual("%PDF-"u8) &&
        Convert.ToHexString(SHA256.HashData(bytes)) == hash;

    private async Task CreateMainSourceAsync(Contract c, ContractDocument document, CancellationToken t)
    {
        if (mainData is null || mainRenderer is null || fileStore is null) throw new ContractException(503, "main_contract_document_source_unavailable");
        var productionTemplate = mainRenderer.IsProductionSigningTemplate(c);
        if (user?.UserId is not { } actor) throw new ContractException(403, "contract_role_forbidden");
        if (c.SnapshotHashOrEmpty != document.SnapshotHash || ContractDocumentSnapshot.Hash(document) != c.SnapshotHashOrEmpty)
            throw ContractException.Conflict("signed_terms_changed");
        await using var ownTransaction = db.Database.CurrentTransaction is null ? await db.Database.BeginTransactionAsync(t) : null;
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({"main-docx-source:" + c.Id},0))", t);
        if (!(await ContractDocumentPersistence.ListAsync(db, c.Id, t)).Any(f => f.Kind == ContractFileKind.Preview &&
            f.SnapshotHash == c.SnapshotHashOrEmpty && f.TemplateId == "main-tenancy-docx-v1" &&
            f.TemplateVersion == mainRenderer.DocumentVersion))
        {
            var settings = await mainData.SettingsAsync(c.OwnerSignerId, c.StartDate, t)
                ?? throw ContractException.Conflict("owner_contract_settings_required");
            if (settings.OwnerSignerId != c.OwnerSignerId) throw ContractException.Conflict("owner_contract_settings_required");
            var tenant = await mainData.IdentityAsync(c.RoomId, c.RepresentativeResidentId, t);
            var ids = db is Compact24DbContext
                ? await db.Set<BHome.Domain.TenantContracts.ContractResident>().AsNoTracking().Where(r => r.ContractId == c.Id).Select(r => r.ResidentId).ToArrayAsync(t)
                : await db.Set<ContractResident>().Where(r => r.ContractId == c.Id).Select(r => r.ResidentId).ToArrayAsync(t);
            var occupants = new List<string>();
            foreach (var id in ids.Where(id => id != c.RepresentativeResidentId)) occupants.Add((await mainData.IdentityAsync(c.RoomId, id, t)).FullName);
            var price = ContractChargeSnapshot.Read(c);
            var charges = price.Charges.Select(p => new PolicyDto(p.PolicyId, c.Room.LocationId, c.RoomId,
                (ChargeCategory)p.Category, p.ChargeCode, p.Name ?? p.ChargeCode, (ChargingMethod)p.Method, p.Rate, p.EffectiveFrom, p.EffectiveTo, p.Version)
                { UseActualResidents = p.UseActualResidents, MinimumChargeAge = p.MinimumChargeAge }).ToArray();
            var v2 = price.RentPeriodVersion == AdvanceRentPlan.ContractMonthVersion;
            var requestedPeriods = v2 ? await db.Database.SqlQuery<int>($"""
                SELECT COALESCE((SELECT requested_periods FROM advance_rent_batches
                    WHERE source_contract_id={c.Id}),1) AS "Value"
                """).SingleAsync(t) : 1;
            var input = new MainDraftInput(c.RoomId, c.RepresentativeResidentId, ids, c.StartDate, c.EndDate, "",
                await mainData.PhoneAsync(c.RoomId, c.RepresentativeResidentId, t), "", RentPaymentPeriods: requestedPeriods);
            var state = new MainDraftState(input, charges, settings.Version, "", mainRenderer.TemplateHash,
                ResolvedPaymentTerms: v2 ? price.ConversionTerms?.PaymentTerms : null,
                RentCycle: v2 ? ContractChargeSnapshot.RentCycleOf(c) : null);
            var docx = await mainRenderer.DocxAsync(new(c, state, settings, tenant, c.Room.Location.Name, c.Room.RoomNumber, c.Room.Location.Address, occupants.ToArray(), SigningReview: true), t);
            var bytes = await mainRenderer.PdfAsync(docx, t);
            var file = new ContractDocumentFile
            {
                ContractId = c.Id,
                Kind = ContractFileKind.Preview,
                SnapshotHash = c.SnapshotHashOrEmpty,
                TemplateId = "main-tenancy-docx-v1",
                TemplateVersion = mainRenderer.DocumentVersion,
                DevelopmentOnly = !productionTemplate,
                ContentType = "application/pdf",
                FileHash = Convert.ToHexString(SHA256.HashData(bytes)),
                Length = bytes.Length,
                RecordedAt = clock?.GetUtcNow() ?? DateTimeOffset.UtcNow,
                RecordedByUserId = actor
            };
            file.ObjectKey = $"contracts/{c.Id:N}/preview/{file.Id:N}.pdf";
            await fileStore.PutAsync(c.RoomId, file.ObjectKey, bytes, file.ContentType, t);
            await ContractDocumentPersistence.AppendAsync(db, file, t);
        }
        if (ownTransaction is not null) await ownTransaction.CommitAsync(t);
    }
}
