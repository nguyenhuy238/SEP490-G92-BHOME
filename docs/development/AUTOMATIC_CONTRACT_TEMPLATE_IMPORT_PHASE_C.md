# Automatic contract template upload integration

Date: 03/12/2026.

## Traceability and scope

User requested integration of the Phase A/B recognizer into existing upload. Maps to BF-03, UC-14/UC-15 and GBR-04: user-authored Main/Holding DOCX -> deterministic recognition -> existing safety/required-field validation -> PDF preview -> explicit Owner confirmation -> existing assignment and rendering. No changes to signing authority, payment, activation, field requirements, endpoints or schema.

Both `ContractTemplateManagementService.CreateAsync` and `AddVersionAsync` now call `PrepareUpload`. Already-valid templates retain their exact bytes/hash. Ordinary supported DOCX documents are analyzed; accepted documents store the normalized bytes, length and hash used consistently by preview and rendering. Missing and ambiguous fields remain Draft; their original bytes are retained without partially applying interpretations. Missing-field messages use Vietnamese labels instead of asking the user to insert canonical placeholders.

Existing immutable versions are not rewritten. Upload the original DOCX as a new version to run recognition. The existing preview and hash-bound Owner confirmation remain mandatory; recognition does not sign a contract.

## Limitations retained from Phase A/B

Only clearly labeled blank regions and supported tables/paragraphs are recognized. Arbitrary personal/internet Word documents are not guaranteed to work. Multiple blanks in one paragraph, prose dates and unsupported document structures can still be rejected. The repository ordinary rental agreement remains rejected; required-field policy has not been relaxed. No external AI or identity data transmission is introduced. The technical field catalog remains available for existing explicitly tagged templates; it is not required for supported ordinary Word uploads.

## Regression checks

Unit coverage exercises service upload preparation for Main/Holding, byte preservation on valid re-upload, ambiguous labels, unsupported images and the existing ordinary agreement. HTTP coverage exercises normalization on create and new-version upload, normalized file integrity and rejection of confirmation without preview review. Tests use synthetic files and a disposable local PostgreSQL database.
