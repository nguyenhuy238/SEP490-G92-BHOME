# Holding Owner Web integration

## Holding templates after the develop integration (06/12/2026)

Local upgrade verification on 06/12/2026 found that the active development
database had the AdvanceRent migration but neither template migration. Both
library endpoints returned HTTP 503 with `database_schema_incompatible` while
`runtime-status` returned HTTP 200. Main/Holding runtime switches do not install
the template schema, and the public Compact24 readiness check alone does not
verify the optional `bhome_templates` extension.

Apply the existing EF migrations `20261201000100_ContractTemplateManagement`
and `20261202000100_MainTemplateBindings` through a reviewed migration script
after backing up and verifying the target. For this repair the script was
generated with `dotnet ef migrations script
20261129000100_DirectWorkOrderExecution 20261202000100_MainTemplateBindings
--idempotent --context Compact24DbContext --project src/backend/BHome.Api
--startup-project src/backend/BHome.Api` (with the direct target supplied through
the existing private `BHOME_COMPACT24_DIRECT` configuration). It creates only
the template extension and its migration history; it does not recreate the
database or change existing contracts/payments. Verify afterward with
`deploy/vps/contract-template-preflight.sql`. Do not blindly run a database
recreation or mark migrations applied without executing their DDL.

The template page now preserves the independently loaded runtime status,
displays the existing localized schema error and suppresses the empty-library
message when loading fails. Retrying after the migration reloads the library.

Repair evidence: before applying the script, both authenticated list requests
through `localhost:5173` returned 503/`database_schema_incompatible`. After a
private local backup and the two migrations, the release preflight returned
`ready = true`; Main/Holding list, default DOCX, default PDF and Location
assignment reads all returned 200. Anonymous list requests remained 401.
Seven focused Owner Web tests, typecheck, ESLint and formatting checks passed.
Local evidence and the backup are ignored under `.tools/template-503/`.

The Holding settings page links to `/configuration/contract-templates?type=Holding`.
It uses the same template library, DOCX upload/download, recognition, PDF review,
explicit Owner confirmation, version history and Location assignment as Main.
The existing `/api/v1/contract-templates` API remains authoritative; templates
and assignments remain separated by contract kind and Owner/Location scope.
Uploaded files never change an existing contract's bound template or signed PDF.

Development enables the existing Holding dynamic-template switches alongside Main.
Other environments retain their existing switches:
`HoldingDraft:DynamicTemplates:Enabled` and
`HoldingDraft:DynamicTemplates:OwnerLegalContentApproved`. The library displays
the actual runtime status. Uploading or confirming a template does not change
these switches. Apply the existing template migrations through the approved
deployment procedure; this task does not update a deployed database.

The merge decision explicitly keeps the current configurable Holding policy,
payment window and inherited conversion terms. See
`docs/development/HOLDING_TEMPLATE_DEVELOP_INTEGRATION_2026-12-06.md` for the
decision, traceability and executed validation.

For the Owner-wide policy read (`GET /api/v1/contracts/holding-settings`),
an unconfigured policy may be returned as HTTP 204 by ASP.NET Core's null
response formatter, or as JSON `null`. The shared Holding settings client
normalizes both to `null`. The Owner page then shows the first-policy form
using server-provided defaults and saves only after confirmation with
`expectedVersion: 0`. Regression tests cover both empty responses and the
first save (BF-03/04, UC-13..16; see
`docs/development/GLOBAL_HOLDING_CONTRACT_POLICY_2026-11-25.md`).

UC-14/15, GBR-04 and verified bank allocation: reuse the existing Holding creation, approval, activation, cancellation, conversion and holding-deposit endpoints. Owner Web uses the current contract forms and signing dialogs with kind-specific actions. Holding never exposes Main activate/renew/move-out actions. Activation-readiness now dispatches to the existing HoldingReadiness policy for Holding records; no readiness invariant is relaxed.

Deposit allocation uses payment-transactions/{id}/allocate-holding-deposit, the authenticated human verification flag and the Holding representative's Tenant account. The command key is retained after an uncertain response. Pending/excess/review outcomes remain server-driven. Contract history, expiry and bank ledger remain unchanged.

Production document/provider approval guards remain enforced. The development signing mode is not legal signature evidence for production. No new endpoint or schema migration is introduced by this stage.

## Holding signing document

BF-03, UC-13/14/15, GBR-04 and DBR-02. New Holding signing documents use the
Word template derived from `docs/development/hop-dong-dat-coc-thue-tro.doc`.
The backend fills the registered Owner profile for the location, staff-confirmed
Tenant identity and the saved room, rental term, price, deposit and expiry. The
location needs an effective Owner contract profile for the designated signer.
Fields unavailable in BHOME, such as the property certificate number, are omitted.

Article 2.1 states that the verified Holding deposit is applied to the Main
security deposit. Article 4 is preserved from the Owner-approved template.
Payment verification, accounting and cancellation still follow the existing
workflows. No automatic compensation is triggered by generating the document.

The first generated PDF is stored privately as the canonical preview for its
contract snapshot. The Owner preview and Tenant invitation use those same bytes.
An outstanding invitation or signing evidence from before the template change
retains its reviewed document. Tenant receives the existing signing invitation.
Owner receives an in-app notice and an email notification to the confirmed
address when the email channel is available. The Owner opens the contract using
the authenticated portal. Email configuration and recipient restrictions apply.

The release API image uses its installed LibreOffice for DOCX-to-PDF conversion.
If the PDF source or signing email configuration is unavailable before delivery,
Mobile shows the specific blocker. An uncertain response after dispatch still
requires refreshing signing status before retrying.

For an older Holding invitation with no stored preview, the Owner preview
reuses the exact PDF from the invitation. The signing workflow keeps the
reviewed terms and places the Tenant's drawn signature in the PDF's Tenant box
when the source has one. If the Owner signs first, Tenant acceptance is appended
as a PDF revision that preserves the Owner signature. Holding and Main
confirmation emails use the stored final PDF once their existing activation and
recipient checks pass.

## Configured Holding policy and Main conversion (December 2026)

This section supersedes the fixed one-month policy for newly configured
Holding Contracts. Existing contracts without a policy snapshot retain their
original dates, amounts and signed document hash.

- Owner-wide configuration adds `maxHoldingDays`, `minDepositPercent`,
  `dailyDepositPercent` and `paymentDeadlineHours`. The defaults endpoint
  (`GET /api/v1/contracts/holding-settings/defaults`) supplies the initial
  values. Saving still uses `expectedVersion` and keeps immutable history.
- `GET /api/v1/contracts/holdings/preparation` accepts `holdingDays` and
  returns the authoritative rent, minimum deposit, deposit by days, expected
  Main security deposit and remaining security deposit. The Holding deposit
  is the greater of monthly rent times minimum percentage and monthly rent
  divided by 30 times selected days times daily percentage, rounded to VND.
  Creation rechecks the selected days, policy version and preview rent.
- The signed snapshot binds the selected policy and signing cutoff. For a
  configured Holding, the payment deadline starts when both signatures are
  complete. Signature and receipt windows use real UTC; the active reservation
  expires at business activation time plus the agreed Holding days. A timely
  verified full deposit is not invalidated solely by a delayed activation job.
- Conversion carries the agreed rent and charges forward. The configured
  Main security deposit is one month's agreed rent. Only the verified Holding
  deposit is applied, using a single internal allocation without a new bank
  receipt. The Main initial payment includes the remaining deposit and the
  requested rent periods; periodic utility/service charges remain separate.
  Additional prepaid rent terms must match the complete server-generated
  clause and the sealed snapshot. For configured Holdings, both the source
  and converted Main must reproduce their sealed snapshot before conversion,
  payment and activation; the callback loads the complete aggregates.
- For rent and security deposit of 3,000,000 VND each and a verified Holding
  deposit of 750,000 VND, the Main QR is 5,250,000 VND for one rent period or
  8,250,000 VND for two. A duplicate SePay callback must not create another
  receipt or allocation. Clients use the reconciled server status.
- A pending converted Main cannot issue payment instructions or activate from
  an expired source. The expiry job may cancel only a demonstrably unsigned,
  unfunded linked draft and its unfunded registered advance-rent batch. It
  preserves the internal credit, allocation history and any signed or funded
  Main for manual review. It does not automatically refund, reverse or retain
  funds on behalf of the Owner.
- Deposit-position reads for a previously activated converted Main remain
  available after termination, expiry or supersession without issuing new
  payment codes. A configured Holding outside its payable window (including
  invalid snapshot evidence) also exposes only its existing deposit position.
- If initial-payment allocation encounters a recoverable advance-rent conflict,
  the allocation, receipt allocation history and advance-rent mutations roll
  back together. The verified bank receipt remains available for manual review;
  a replay cannot create a second receipt or silently mark the Main as paid.

- In SePay Test Mode, the configured Holding cannot use the legacy unsigned
  QR preview. The assigned Staff may simulate Tenant signing only; Owner
  confirmation and a verified timely deposit remain required. Expired QR
  instructions are blocked even if a timely deposit is awaiting activation;
  the Mobile payment status stays available for that activation attempt.
