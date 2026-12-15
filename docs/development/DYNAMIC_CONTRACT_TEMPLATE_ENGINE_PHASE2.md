# DOCX template engine Phase 2

## Phase 2.1 verification on 01/12/2026

Environment blocker resolved. Reused existing `bhome/contract-converter:local`, image
`sha256:4f37ab204f6c0da505f665550525c89de87ac8ad99739c72f7c800fb52ccab87`,
LibreOffice 7.4.7.2. No long-running conversion service was needed: existing
PrivateContractConversion starts isolated temporary containers, without network or data volumes.
Only test-process environment variables selected this image; no application configuration was changed.
The four existing Mailpit/PostgreSQL/MinIO containers were left running.

Phase 2.1 changes: synthetic PDF fixture now uses realistic typed test values, final-artifact
SHA-256/read-back verification and a JSON slot manifest. Added exact legacy-clause comparison
tests. Generator/new candidates use keep-lines/keep-next to avoid orphaned supplemental labels,
and emphasize headings. No engine, legacy renderer, financial service, database or signer changes.

Final commands/results:

- Whole `src/backend/BHome.sln` build with `--no-restore --verbosity quiet`: PASS, 0 warnings/errors.
- Infrastructure tests filtered by `FullyQualifiedName~ContractSigning`: 78 PASS, 0 skipped.
- Integration tests for DynamicContractTemplatePdfTests, MainDocxTemplateTests,
  HoldingDepositTemplateTests, ContractPdfRendererTests and ContractPdfSigningCompositionTests:
  45 PASS, 0 skipped. API-host/anonymous-endpoint cases were excluded to keep this verification
  entirely outside database/API workflows. This is not a claim that all backend tests were run.
- Previously skipped real Main/Holding conversion cases: both PASS using the existing converter.
- Reviewed every final page PNG at 1200 px width: Main pages 1–2 and Holding pages 1–3;
  Vietnamese glyphs readable, no clipped/overlapping text or remaining technical marker;
  supplemental label/content stay together. Holding intentionally has a third page for
  supplemental terms/date/signature area. Both PDFs are synthetic, unsigned samples.
- Main slots: page 2, Owner x=.52108, Tenant x=.14312, y=.60307, width=.28.
- Holding slots: page 3, Owner x=.14312, Tenant x=.52108, y=.20872, width=.28.
  Coordinates are fractions of page size from top-left. Slots fit and do not overlap.
- Marker removal preserves non-marker glyph geometry within .5 pt and page count.
  Existing metadata names/format are reused. Final file hashes are computed after metadata,
  then verified again from bytes read from disk; no final PDF edits follow hashing.
- Legacy Main responsibility/common clauses and Holding clauses 3–5 match exactly.
  Payment-obligation/carry-forward wording matches HoldingDepositRenderer, not obsolete
  raw-template assertions of money already received. No legal policy was changed.

Final deliverables under `artifacts/contract-template-phase2-1/`:

- `main-contract-synthetic.pdf` (copy of `main-standard-v1.docx.pdf`), 2 pages;
  SHA-256 `3BB5D5AF35329B4D87DFD56B8D4E6844C266BE4129757C986A4D8ED16C004813`.
- `holding-contract-synthetic.pdf` (copy of `holding-standard-v1.docx.pdf`), 3 pages;
  SHA-256 `26E24669CFBE14B0F2010A6446A39419811B5F4E81A367659BEBF01914167080`.
- `*.verification.json`: page count, final hash, both slots and synthetic/unsigned indicators.

PDF metadata/IDs/timestamps can change a hash when rendering again. These hashes identify the
delivered artifacts, not a promise of byte-deterministic LibreOffice output. Phase 3 must retain
the reviewed bytes and verify their hashes rather than re-render an approved document.

Technical outcome: sufficient to START Phase 3 for the documented supported subset and reserved
signature layout. This does not authorize Phase 3 implementation or production deployment.
Retained legal clauses still need project-owner confirmation before real use. Arbitrary imported
layouts remain subject to validation and geometry checks; two sample successes are not a guarantee
that every DOCX layout is supported. Historical Phase 2 blocker/results below are retained for traceability.

## Scope and traceability

Requested behavior: isolated standard-placeholder DOCX engine for Main/Holding, under BF-03/04,
UC-14/15, GBR-04 (document/signing evidence), GBR-13 (sensitive data), and existing financial
invariants. The user's Phase 2 request is the authority for the new placeholder/import scope.
This implementation does not change signing policy, financial calculations, Owner-wide settings,
database, migrations, endpoints, UI, production dependency injection, or existing renderers.

Source baseline: MainDraftRenderer, HoldingDepositRenderer, MainDraftService, MainDraftData,
MainDraftContracts, ContractWorkflowService, ContractSigningDocumentSource,
MainTemplateSignatureSlots, ContractDocumentFile/ContractDocumentPersistence, and both legacy DOCX files.

## Files

New engine files are under `src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/`:

- `ContractPlaceholderCatalog.cs`: definitions, contract kind, source, formatting, template/data requirements.
- `DocxTemplateValidator.cs`: ZIP/XML/package safety, placeholder/anchor validation and structured errors.
- `DocxPlaceholderProcessor.cs`: replacement limited to token spans, cloned in-memory package.
- `ContractTemplateData.cs`: adapters from already-authorized backend snapshots; no queries or financial decisions.
- `ContractTemplatePdfProof.cs`: experimental two-pass conversion and signature slot metadata.
- `Templates/main-standard-v1.docx` and `Templates/holding-standard-v1.docx`: candidate standard templates.

`scripts/Generate-DynamicContractTemplates.py` reproducibly creates only the two new candidates.
It uses Python's standard library, preserves legacy clause text, and applies substitutions matching
the current renderers. It does not overwrite legacy files or embed personal information.

Tests: `DynamicDocxEngineTests`, `DynamicSignatureAnchorTests`, `DynamicContractTemplatePdfTests`.
No project/package reference or production registration is added.

## Usage

These internal components compile in the existing API assembly and are not registered for production.
Trusted callers must first perform the existing authentication, scope, confirmed-identity,
contract-state, price and payment validation. A syntactically valid template is not business approval.

```csharp
var validation = new DocxTemplateValidator().Validate(templateBytes, ContractKind.Main);
// Display validation.Errors: Code, Message (Vietnamese), Placeholder, Part.
var values = ContractTemplateData.ForMain(renderData, frozenDocumentDate);
var intermediate = new DocxPlaceholderProcessor().Process(templateBytes, ContractKind.Main, values);
// Experimental only; caller hashes the returned final PDF, never the intermediate PDF.
var pdf = await ContractTemplatePdfProof.RenderAsync(configuration, intermediate, cancellationToken);
```

Holding uses `ContractTemplateData.Holding(contract, lessor, confirmedIdentity, phone)`.
The backend must freeze the Main document date per render snapshot; it is supplied explicitly.
Amounts come directly from Contract/PolicyDto decimal values. No deposit/rent/settlement is calculated here.

`ProcessedDocx` is an INTERMEDIATE document containing reserved signature marker strings.
It must not be sent to a signer or exposed as a final document. The proof removes marker strings
by converting a cleaned DOCX, verifies unchanged visible-text geometry/page count, adds the existing
slot metadata, then returns the bytes to be hashed. This is not a production renderer.

## Official placeholder catalog version 1

All names below are wrapped with double braces, for example `{{Tenant.FullName}}`.
Keys are case-sensitive; aliases and arbitrary property paths are rejected.

Shared between Main and Holding:

- `Owner.FullName`, `Owner.CitizenNumber`, `Owner.IdentityIssueDate`, `Owner.IdentityIssuePlace`,
  `Owner.Address`, `Owner.Phone` — LessorProfile from Owner-wide settings.
- `Tenant.FullName`, `Tenant.CitizenNumber`, `Tenant.IdentityIssueDate`, `Tenant.Address`,
  `Tenant.Phone` — confirmed identity and backend phone supplement.
- `Contract.Id`, `Contract.StartDate`, `Contract.EndDate`, `Contract.MonthlyRent`, `Contract.Terms`.
- `Document.Date`, `Room.Number`, `Location.Name`, `Location.Address`.
- `Signature.Owner`, `Signature.Tenant` — anchors, never caller-supplied signature evidence.

Main only:

- `Owner.DateOfBirth`, `Tenant.DateOfBirth`, `Tenant.IdentityIssuePlace`.
- `Contract.SecurityDeposit`, `Contract.PaymentTerms`.
- `Utilities.ElectricityRate`, `Utilities.WaterRate`.
- `Charges.Additional`, `Occupants.Names`, `Document.DraftNotice`.

Holding only:

- `Owner.BirthYear`, `Tenant.BirthYear`, `Room.Area`.
- `Holding.DepositAmount`, `Holding.ExpiresAt`.

Catalog properties explicitly separate `RequiredInTemplate` from `RequiredWhenReferenced` and
`RequiresData(kind)`. Phone fields are optional in the template; Owner phone still requires backend
data if referenced. Tenant issue date/address must appear in both template types, but Holding
may supply null and receives `Chưa cung cấp`. Main requires those values. Main Terms may be empty;
Holding Terms cannot. Optional Tenant issue place and Room.Area render empty if absent. A fixed
label surrounding an empty placeholder is preserved; the processor never removes surrounding prose.

Additional charges and occupants are lists (one item per line). Empty lists render empty. If a
list has data but the corresponding token is absent, rendering fails with
`placeholder_data_would_be_omitted`. The caller cannot bypass this by using an incorrect list type.

Dates: `DateOnly`, `dd/MM/yyyy`; deadline: `DateTimeOffset`, `HH:mm dd/MM/yyyy` UTC+07.
Currency: decimal, Vietnamese grouping, up to four fractional digits to retain utility rates;
units belong to the template. Birth years and optional area are backend-formatted text. No amount-in-words,
identity images, email, bank account, paid-status, or payment-reference placeholders are introduced.
The processor checks required render inputs and types, not the full domain validity of a Contract.

## Supported Word subset and validation

- Standard transitional WordprocessingML DOCX, maximum upload 5 MiB.
- Maximum expanded ZIP 32 MiB, 256 entries, 8 MiB per entry; compression ratio checks.
- No duplicate/case-colliding or traversal ZIP names. All XML parsed with DTD prohibited,
  no XML resolver, bounded character count.
- Main document plus header/footer referenced by section relationships; static tables are supported.
- Tokens may span text runs in ONE paragraph, including paragraphs in table cells.
- Text around tokens, run properties, paragraph properties and untouched ZIP parts survive.
- XML special characters are escaped by the XML writer. Multiline values use `w:br`.
- Tokens crossing paragraphs, cell boundaries, line breaks/tabs, malformed braces, unknown keys,
  incorrect contract kinds, unsupported/unlinked parts and missing required tokens fail validation.
- Signature anchors must each occur once, alone in their paragraph, in the main document.
- External relationships, missing relationship targets, macros, embedded binaries/objects,
  fields, text boxes, content controls, revisions, drawings and alternate content are rejected.
- Dynamic tables, scripts, formulas and arbitrary expression evaluation are not supported.
- Curly braces and reserved signature marker strings in supplied data are rejected to prevent
  leftover/injected tokens. This conservative MVP rule is not a general-purpose Word templating language.

This is a bounded supported-subset validator, not a complete OOXML XSD validator or antivirus scanner.
Do not expose an upload endpoint without adding the planned permission/storage/audit boundary.

## Signature proof and layout limitation

The proof uses the existing `PrivateContractConversion` through `MainDraftRenderer.ConvertPdfAsync`.
It does not call MainDraftRenderer.PdfAsync because that applies legacy heading-based slots.

Pass 1 converts the intermediate DOCX and resolves exactly one reserved marker per party using
iText glyph positions. Rotated pages, wrapped markers, duplicate/missing anchors, overlapping
regions, or regions outside the page fail. A slot is 28% of page width and reserves 110 pt height.
These dimensions are PoC layout restrictions, not new business rules or a guarantee that every
signature artwork fits. Standard candidates use two static cells in an unsplittable row.

Pass 2 converts DOCX with marker text replaced by a space. All non-marker, non-whitespace glyphs
must retain text/page/position within 0.5 pt, with identical page dimensions and page count.
If removal changes layout, the proof fails closed with `signature_layout_changed`.
The returned PDF has no marker text and uses `BHomeSignatureSlotOwner/Tenant` in the existing
`page;x;y;width` format. No production signer or signed artifact is changed.

Historical Phase 2 blocker (resolved by Phase 2.1 above): this environment had no running Docker daemon and no LibreOffice at the inspected
default Windows installation path. Real LibreOffice conversion and visual QA of ALL candidate
pages have not been completed. Do not enable production integration or treat the candidates
as visually verified until the two real-conversion cases and page inspection pass.

## Business content requiring confirmation

Candidates retain the CURRENT renderer's clauses; they are not a new approved legal policy.
Main includes the legacy 30-day notice and deposit-return text. Holding retains the existing
penalty/forfeiture clauses. Their scope and consistency with current settlement rules require
project-owner review before applying these candidates.

Holding paragraph 2.1 uses a payment obligation, not an assertion that money was received, and
states verified Holding Deposit is applied to Main Security Deposit. Water remains per m³,
matching the renderer rather than the obsolete per-person wording in the original Word file.

## Verification and repeatable commands

```powershell
dotnet build src/backend/BHome.Api/BHome.Api.csproj --no-restore
dotnet test tests/backend/BHome.Infrastructure.UnitTests/BHome.Infrastructure.UnitTests.csproj --no-restore --filter "FullyQualifiedName~DynamicDocxEngineTests|FullyQualifiedName~DynamicSignatureAnchorTests|FullyQualifiedName~ContractDocxLayoutTests"
```

Real conversion is explicitly skipped unless the operator provides an existing converter:

```powershell
$env:BHOME_TEMPLATE_CONVERTER_IMAGE = 'bhome/contract-converter:local'
# Alternatively set BHOME_TEMPLATE_LIBREOFFICE_PATH to an existing soffice executable.
dotnet test tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj --filter FullyQualifiedName~DynamicContractTemplatePdfTests
```

If BHOME_CONTRACT_QA_DIR is set, the integration test writes only synthetic intermediate DOCX,
final PDF and page PNGs there for visual inspection. These artifacts are not production documents.
Never set a converter variable merely to bypass a skip: an actual available converter is required.

Initial checks encountered stale ZXing restore, sandbox write restrictions and duplicate catalog
keys. Restore was completed with permission; catalog duplication was corrected. Final executed
results on 01/12/2026:

- `dotnet restore src/backend/BHome.sln --verbosity quiet`: succeeded; refreshed obsolete assets.
- `dotnet build src/backend/BHome.sln --no-restore --verbosity quiet`: succeeded, 0 warnings/errors.
- Focused infrastructure tests (engine, signature anchors, existing layout): 35 passed, 0 failed.
- Focused integration tests: 2 backend-snapshot-to-DOCX cases passed, 0 failed; 1 converter theory
  skipped (the theory contains Main/Holding cases, both still require real conversion).
- Signature geometry tests used synthetic PDFs generated in memory, not DOCX conversion output.
- Real DOCX-to-PDF and visual page QA: NOT RUN; Docker daemon unavailable and no configured
  LibreOffice executable. No final PDF is claimed as produced.
- `git diff --check`: passed. Existing HoldingContractFlow.tsx whitespace edit retained.

The first whole-solution build also found stale System.Text.Json 8/10 reference assets and a
duplicate QA-output local variable in the new test. The test was corrected and solution restore
resolved the assets; the final build/test results above are after those fixes.

## Phase 3 prerequisites

1. Run real conversion/visual QA; verify signature row dimensions with the largest supported artwork.
2. Confirm required template fields and retained legal clauses. Decide optional-label formatting policy.
3. Implement private upload intent/cleanup for templates (not room-scoped ContractFileStore reuse).
4. Add immutable template/version metadata and Location-to-version assignments with explicit ownership.
5. Resolve default only when no assignment exists; fail on broken assigned templates.
6. Pin version/hash/catalog/renderer/date on EACH new Main/Holding, including Holding-to-Main conversion.
7. Replace current global template-version lookups with contract-bound source selection while preserving
   legacy hash format, reviewed PDF bytes, invitations and signatures.
8. Add management API and Owner Web, without moving Owner-wide profile/financial policy into templates.
9. Retest allocation, signing, email retry and activation end-to-end before rollout.

No Phase 3 work is implemented here.
