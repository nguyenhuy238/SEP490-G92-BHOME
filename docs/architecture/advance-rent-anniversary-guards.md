# Advance rent period guards: V1 and V2

Migration `20261209000100_AdvanceRentAnniversaryPeriods` installs new SQL
functions and updates the existing PA1 guard function bodies. The migration
does not add columns or tables, change historical migration SQL, update
contracts, rewrite payments, move advance-rent periods, or alter refunds.

The version is resolved from the **last** `contracts.history` item whose
`recordType` is `Contract`. Its `state.agreedPriceSnapshot` field is a
JSON-encoded **string**. Within the parsed object, the PascalCase
`RentPeriodVersion: 2` opts the contract into V2. Missing version is V1.
An unsupported explicit version fails the guard. V2 also requires
`RentCycleAnchor` (a date) and a nonempty `RentCycleId` (a UUID).

V1 keeps its original calendar-based plan check:

- Period 1 starts on the contract start date and ends on its calendar
  month's last date, capped by the contract end.
- Later periods begin on the first of each calendar month.
- Consumption compares the calendar month of the funded period start
  with the RENT charge period, retaining the existing legacy invoice
  fallback.

V2 reuses the room's signed cycle even when a member joins midperiod.
For each source Main contract, find the index of the cycle beginning at or
before its `start_date` using **the original `RentCycleAnchor`**. Period
ordinal 1 starts on that cycle boundary; ordinal 2 is the next boundary,
and so on. Each inclusive period end is one day before the next boundary,
capped at `end_date`. Month additions always start from the original
anchor, so February clipping cannot shift later anniversaries. The number
of reserved periods is bounded both by the remaining cycle periods and
the legal term's own maximum number of months.

V2 positive usage requires an exact RENT source period match and the
same signed cycle ID:

- Final periodic invoice: the RENT line must carry an explicit
  `FixedChargeCoverage/v1` or `FixedChargeCoverage/v2` source with
  `ChargeCode = RENT`, `BillingPeriod = period_start`, and PascalCase
  `RentCycleId` equal to the signed source cycle.
- Final fixed-charge settlement: the recorded
  `SettlementReceivableV1` must have `kind = FinalFixed` and a
  `fixedCharge` with `chargeCode = RENT`,
  `billingPeriod = period_start`, and camelCase `rentCycleId` equal
  to the same signed cycle.

The existing guards still require the same room, payment mode, physical
tenancy membership, verified funding, charge amount caps, and append-only
usage/reversal behavior. Credits do not create a new bank receipt.
V2 quotes also search for already-paid RENT by exact source period and
cycle ID within the bounded invoice history window, even when the invoice
header month falls after the quoted contract end. V1 retains its original
calendar-month lookup.
Room-end release remains tied to accepted physical departure; the original
verified receipt and beneficiary rules govern the eventual refund.

The canonical fresh-database SQL is
`docs/database/2026-11-03/compact-24/BHOME_24_TABLES.sql`. Its last
PA1 function overrides must match the embedded migration SQL at
`src/backend/BHome.Api/Data/Compact24/Migrations/AdvanceRentAnniversaryPeriods.sql`.
`Compact24Schema` checks the installed function bodies and migration
history for consistency; runtime schemas at the previous migration require
the V2 migration before they can report ready. Historical PA1 migration
`20261203000100_AdvanceRentPayment` remains untouched.
