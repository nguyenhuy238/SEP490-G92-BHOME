# Local schema upgrade — 2026-12-16

## Scope and source baseline

- Local branch `FE/truong`, original HEAD `0cd64ab28`.
- SQL-bootstrap source: 24 public tables, no Compact24 EF history, 34 reviewed public functions matching the November 29 Work Order baseline (`fc1d5610e`).
- Target: `compact24-2026-12-09-advance-rent-anniversary` (28 public tables, 424 columns, 96 foreign keys; four separate contract-template tables).
- No historical migration SQL, canonical DDL, deployment scripts, CI workflow or frontend source was changed.

## Upgrade and recovery evidence

- Full Local PostgreSQL dump: `.tools/20261216-local-schema/database.dump` (ignored, private; do not commit or distribute).
- The dump was restored into a separate Local database. The new upgrade was executed there first and a second execution returned `READY`.
- The original 24 tables' row counts and sorted row-data hashes matched on the restored/updated clone and on the actual Local database immediately after the upgrade. The actual database was upgraded only after the source hashes still matched the backup and no active sessions were detected.
- SQL-bootstrap history remains absent; the tool never fabricates a migration baseline. The known EF-prefix test preserves real history. Unknown history and partial template schemas are refused.
- Existing published SQL operations are executed inside a transaction, with a development advisory lock and post-upgrade schema checks. A failure in later SQL rolled back the preceding template changes in an isolated test.
- Local operator entrypoint: `scripts/Update-LocalDatabase.ps1 -UpgradeLocalSchema`. Stop the Local API/debugger and take/verify a backup before using it. The PowerShell wrapper requires the Local Docker Compose PostgreSQL port, database `bhome`, loopback host and Development. Unsupported intermediate schemas require manual review.

## Verification

| Check                                                                          | Result                                                                                                    |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Focused local upgrade, Work Order and Advance Rent migration integration tests | 21 passed, 0 failed, 0 skipped                                                                            |
| Backend Application, Domain and Infrastructure unit tests                      | 877 + 118 + 843 = 1838 passed, 0 failed, 0 skipped                                                        |
| Node deployment guard tests                                                    | 26 passed, 0 failed, 0 skipped                                                                            |
| Changed C# formatting, Git diff check                                          | PASS                                                                                                      |
| Backend CI solution Release build                                              | PASS, 0 warnings/errors                                                                                   |
| Deployment shell syntax and default Compose config                             | PASS                                                                                                      |
| Local database readiness                                                       | READY                                                                                                     |
| Local API live/ready                                                           | HTTP 200/200                                                                                              |
| Local Metro                                                                    | packager-status:running                                                                                   |
| Local Owner login and unauthenticated auth proxy                               | HTTP 200/401                                                                                              |
| Local Public locations page/API proxy                                          | HTTP 200/200                                                                                              |
| Full Docker API release image                                                  | BLOCKED: pinned Hugging Face OCR recognition model download returned EOF; no bypass or Dockerfile changes |
| Full remote CI / authenticated role E2E / full integration and frontend suites | Not verified in this change session                                                                       |

The Public Web Local HTTPS proxy initially rejected a self-signed certificate because the expected PEM was missing. An identical public localhost certificate was copied to the ignored `.tools/team-tls/localhost.pem` after comparing fingerprints; no private key, certificate trust store, TLS setting or frontend source was modified. The Infrastructure unit replay regenerated 38 tracked evidence files; a private copy was retained under `.tools/20261216-local-schema/unit-replay-evidence` and only those generated tracked files were restored to their original clean state.

## Staging boundary

Read-only checks returned the expected statuses: Owner login 200, Public locations page 200, public locations API 200, unauthenticated auth 401, public health endpoint 404. Owner and Public manifests both reported `35099004bd72af43c08434e61bde7be11d4b0a0e`. The checked-out commit has the same canonical schema, migration files and template preflight as that revision. The Staging public API and auth checks also passed after the Local upgrade. This is not a direct database catalog or running API image-digest attestation on the VPS.

No Staging/Production/Neon database writes, deployments, remote configuration changes, commits or pushes were performed. Keep the existing release guard; do not merge into `develop` until the required release-image build, remaining CI checks and release review succeed.
