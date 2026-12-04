# Automatic Contract Template Import — Phase A/B

**Date:** 02/12/2026
**Scope:** deterministic recognition only; no AI, production workflow, upload service, Owner UI, PDF preview integration, or template assignment changes.

## Traceability

The requested behavior maps to [ContractPlaceholderCatalog.cs](../../src/backend/BHome.Api/Integrations/Contracts/TemplateEngine/ContractPlaceholderCatalog.cs), Main/Holding contract data sources, SRS v1.3 UC-14 and UC-15 in [the SRS](../reports/BHome_Report-3_Software%20Requirement%20Specification.docx), and BF-03/GBR-04. The analyzer is an isolated DOCX transformation; it does not read contract data, persist files, create contracts, or participate in signing. Phase C and later remain out of scope pending review of these results.

## Current catalog requirements reviewed

`RequiredInTemplate` describes what the current validator requires to appear in a DOCX. It does not prove that every field is an independently approved business or legal prerequisite. UC-14/UC-15 and BF-03 emphasize the parties, room, agreed terms, financial conditions, and Owner/Tenant signatures. The catalog also requires document and identity details. No required flag or business validation was relaxed in Phase A/B.

### Main — fields currently required in the template

| Fields                                                                                                          | Classification and reason                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner/Tenant full name, date of birth, citizen number, identity issue date, address; Owner identity issue place | Party identity details required by the current catalog. The SRS supports identifying the contracting parties, but the reviewed UC-15 text does not separately make every listed identity attribute an activation gate. Keep the current template requirements until the owner/legal review decides which may be omitted.  |
| Contract ID and document date                                                                                   | Document traceability fields required by the current catalog; not independently stated as Main activation prerequisites in UC-15.                                                                                                                                                                                         |
| Room number, Location name and address                                                                          | Identify the premises covered by the agreement; consistent with the Room/Location and agreed-tenancy requirements.                                                                                                                                                                                                        |
| Start/end dates, monthly rent, Security Deposit, payment terms, electricity rate, water rate, contract terms    | Agreed duration, rent, deposit, payment and utility conditions, and terms. Financial terms and conditions must not be removed or invented. The current catalog requires both utility rate fields even if a particular agreement may express utilities differently; that policy needs review before validation is relaxed. |
| Owner and Tenant signature anchors                                                                              | Required document locations for the existing signing flow. These are placement anchors, not proof that either party has signed. Signing evidence remains governed by GBR-04 and the existing provider flow.                                                                                                               |

### Holding — fields currently required in the template

| Fields                                                                                                       | Classification and reason                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner/Tenant full name, birth year, citizen number, identity issue date, address; Owner identity issue place | Party identity details required by the current Holding catalog. The catalog uses birth year for Holding. Tenant address and identity issue date may be absent in Holding data under `RequiresData`, although the template currently still has to contain those placeholders. |
| Contract ID and document date                                                                                | Current document traceability requirements; not individually listed as a Holding activation condition in UC-14.                                                                                                                                                              |
| Room number, Location name and address                                                                       | Identify the held premises.                                                                                                                                                                                                                                                  |
| Proposed start/end dates, monthly rent, Holding deposit, Holding expiry, contract terms                      | Agreed proposed tenancy and Holding period/amount/conditions. Deposit handling and expiry policy remain unchanged.                                                                                                                                                           |
| Owner and Tenant signature anchors                                                                           | Required placement anchors; they do not indicate a completed signature.                                                                                                                                                                                                      |

### Catalog fields not required to appear in the template

- Owner/Tenant phone, Tenant identity issue place, Room area for Holding, Main additional charges, Main occupant names, and the Main draft notice.
- Owner phone may still be required by current Owner settings/data validation even though it is optional in the template. Template presence and data availability are separate rules.
- Main `Contract.Terms` is required in the template but may be empty in data under the current catalog.

## Phase A implementation

- Added a deterministic Vietnamese alias catalog. Matching is exact after Unicode accent removal, `đ` normalization, case folding, and punctuation/spacing normalization. It does not use fuzzy matching or external recognition services.
- Added an offline DOCX analyzer for the validator's supported WordprocessingML subset. It reads document paragraphs, table cells, and linked headers/footers.
- Recognizes explicitly labeled values and blank spans made from periods/ellipsis/underscores. It can fill a clearly labeled adjacent empty table cell and recognizes explicit party headings, including Bên A/B role reversals.
- Writes canonical internal placeholders only into the recognized blank span. Existing fixed text and legal/financial clauses remain untouched.
- Rejects unresolved generic labels such as `Địa chỉ: ____`, unsupported drawings/images, and unsupported DOCX structures. No image is silently discarded.
- Existing placeholder validation now resolves friendly aliases to canonical catalog keys. Existing required template/data rules remain unchanged.
- Analyzer is not called from `ContractTemplateManagementService`, Main/Holding renderer, upload API, or Owner UI.

## Phase B corpus and results

The automated corpus contains 13 DOCX inputs with no BHOME placeholders before analysis: 10 generated structural cases, 2 generated rejection cases, and one existing ordinary rental agreement from `docs/mau-hop-dong-thue-nha-tro-ngan-gon.docx`. Generated documents are synthetic and deterministic; they test parser structure and labeled placement, not the full diversity of internet/personal contracts.

|   # | Input                                                           | Expected result | Observed result                                                                                                                                       |
| --: | --------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
|   1 | Main, labeled paragraphs and dotted blanks                      | Accept          | Accepted; all catalog-required keys detected                                                                                                          |
|   2 | Main, label/value table                                         | Accept          | Accepted; tested placeholder is in the adjacent value cell                                                                                            |
|   3 | Holding, multi-section label/value table                        | Accept          | Accepted; all catalog-required keys detected                                                                                                          |
|   4 | Main, mixed paragraphs and table                                | Accept          | Accepted; all catalog-required keys detected                                                                                                          |
|   5 | Holding compact form, unaccented labels and short dotted blanks | Accept          | Accepted; all catalog-required keys detected                                                                                                          |
|   6 | Main with fixed legal/financial clause                          | Accept          | Accepted; fixed amount sentence preserved verbatim                                                                                                    |
|   7 | Main with underscore blanks                                     | Accept          | Accepted; all catalog-required keys detected                                                                                                          |
|   8 | Holding with fields in reverse order                            | Accept          | Accepted; all catalog-required keys detected                                                                                                          |
|   9 | Main with Bên A = Tenant and Bên B = Owner                      | Accept          | Accepted; roles mapped to the correct party fields                                                                                                    |
|  10 | Main with linked header/footer                                  | Accept          | Accepted; optional Owner phone recognized in header                                                                                                   |
|  11 | Main with generic `Địa chỉ: _______`                            | Reject          | Rejected as ambiguous; generic text left unchanged                                                                                                    |
|  12 | Holding containing a drawing/image structure                    | Reject          | Rejected by DOCX safety validation                                                                                                                    |
|  13 | Existing repository rental agreement                            | Reject          | Correctly identified 10 of 26 currently required fields plus 2 optional phone fields; 16 required fields were missed, so final validation rejected it |

For the 10 generated supported cases, the analyzer's resulting placeholder-key set exactly matched the labeled fixture and current required catalog: **10/10 correct acceptance decisions, 0 incorrect field mappings observed**. The 2 synthetic unsafe/ambiguous cases and the existing ordinary agreement were rejected: **3/3 expected rejection decisions**. This is a fixture result, not a real-world accuracy estimate.

For the repository agreement, recognized fields were Owner/Tenant name, address, citizen number and phone, monthly rent, payment terms, electricity rate, and water rate. It missed Owner/Tenant birth date and identity issue date, Owner identity issue place, Contract ID/date, Room number, Location name/address, tenancy start/end, Security Deposit, terms, and both signature anchors. Its required-field recall was **10/26 (38.5%)**; 2 optional phone fields were also recognized. There were no wrong role assignments among the recognized fields.

## Validation and test results

- Backend API build: **passed, 0 warnings, 0 errors**.
- Focused contract template engine and recognition tests: **51 passed, 0 failed, 0 skipped**.
- Full `BHome.Infrastructure.UnitTests` run: **497 passed, 0 failed, 0 skipped**.
- Tests cover both contract kinds, exact key-set mapping, Vietnamese/no-diacritic aliases, role context and reversal, table value-cell placement, missing required fields, ambiguous blanks, unsafe structures, fixed clause preservation, and the repository DOCX sample.
- No API, converter, PDF preview, browser, or production-workflow test was run; those belong to later phases.

## Unsupported cases and remaining issues

- Multiple blanks/fields within a single paragraph are not reliably separated into distinct values. For example, the repository DOCX combines name and birth date in one paragraph and citizen number, issue date, and issue place in another; the analyzer currently fills only the first clearly labeled blank there.
- Contract dates expressed as prose, unlabeled room/property details, generic deposit labels, complex tables, text boxes, fields, tracked changes, content controls, macros, embedded objects, and images are not supported. Unsupported structures are rejected.
- The single real agreement is not accepted under the current 26-field Main template requirement. The current test corpus is insufficient to claim reliable recognition of varied personal/internet templates.
- Existing catalog-required fields such as DOB, Contract ID/date, Owner identity issue place, and both utility rates need the requested business/legal review before any validation change. No rule was relaxed in Phase A/B.
- These limitations do not alter current Main/Holding contract rendering, signing, payment, activation, history, or production template selection.

## Phase C readiness

**NO.** The deterministic engine and synthetic structural cases pass, but the one ordinary repository agreement has 38.5% recall of the current mandatory fields and is rejected. We need owner review of the catalog-required field list and a larger representative sample of real Main/Holding DOCX forms before integrating the engine into upload validation. Phase C and later phases were not started.
