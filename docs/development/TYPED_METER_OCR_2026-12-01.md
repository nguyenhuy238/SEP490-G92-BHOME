# Task-guided meter OCR pilot — 2026-12-01

Base: `origin/develop` at `879a0435`; branch `feature/typed-meter-ocr`.
Traceability: BF-05 / UC-20 / GBR-07 (human-confirmed meter readings), UC-21 / JOB-10
(confirmed readings only for billing). No database migration or confirmation-policy change.

## Implementation

- The authorized server task resolves `UtilityType`, `MeterDisplay`, `DecimalPlaces` and the
  previous confirmed reading. The client does not select the profile. Optional visual validation
  may veto contradictions but is not needed for routing the task.
- `GET /api/v1/ocr/meter-availability` requires Staff and returns the conjunction of the two OCR
  switches. It is a configuration check, not a health or model-accuracy guarantee.
- The Staff meter screen (initial, periodic and final tasks) uploads evidence once and, only when
  the capability is enabled, sends the exact same bytes to the task OCR endpoint. OCR remains a
  transient request, not a second evidence record. Staff may skip it, correct the proposal or enter
  a value manually. Retakes and cancellation must not apply a stale proposal. Explicit human
  confirmation, integer-only new readings, authorization and evidence/hash binding remain intact.
- Camera guidance distinguishes wheels from electronic displays and asks for all digits and the
  unit; it does not crop away the original evidence. The existing image-size policy is unchanged.
- The task proposal gate rejects weak/missing confidence, conflicting or ambiguous readings,
  blur, unsupported numeric context, incomplete digit-model evidence and uncertain precision.
  The full-row vs split number/unit reader must not replace disagreeing complete numeric readings.
  Digital register verification remains a Staff review warning. No experimental classifier or reader
  is promoted as a production model.

## Local opt-in (not deployment)

Keep `Ocr:MeterRecognitionEnabled=false` by default. In an isolated Development host with the
existing pinned PP models, explicitly supply `Ocr__Enabled=true` and
`Ocr__MeterRecognitionEnabled=true` plus the local `Ocr__ModelDirectory`. Optional water detector
and digit-model settings remain opt-in and require verified ONNX artifacts. Do not change shared
production/staging settings until model accuracy, false proposals, camera and billing gates pass.

Reproducible offline business-safety evaluator (uses the real local OCR service and server precision
provided by the manifest, without API, database or evidence writes):

```powershell
dotnet build tools/BHome.OcrSmoke -c Release
dotnet tools/BHome.OcrSmoke/bin/Release/net8.0/BHome.OcrSmoke.dll --typed-safe-evaluate .tools/ocr-models <manifest.json> <report.json>
# Optional verified water detector directory is the final argument.
```

## Evidence and remaining accuracy gate

The earlier same-day PP-only benchmark on 20 pinned public images had 13 complete digit labels:
0 correct, 6 nonmatching proposals, 7 missing readings; all 7 negative images rejected. The new
business-safety evaluator on those 20 images returned 20 fallbacks, 0 emitted readings (including
all 7 negative images). This prevents those bad suggestions, **not an accuracy improvement**.
Public digit annotations have no independently verified billing precision/register ground truth;
unknown precision can itself cause fallback, and several Commons labels are provisional. CPU timing
is affected by concurrent local build/test load, not end-to-end API/camera latency. Reports are in
`.tools/ocr-typed-20261201/implementation/{water-safe,commons-safe}.json`.

The prior 63/64 synthetic result was measured before this pilot and must not be reused as an
after-change accuracy result. The final pilot re-ran 8 original synthetic images and 4 blank
controls: 8/8 exact readings, 4/4 negative rejection, p95 5855 ms (`pilot-original.json`).

Both water checkpoints were restored and exported locally with the repository-pinned ONNX hashes:
Stage 1 `5311b093b39a2ef752c2052e2755ab8f595613d37d612e48c10dc26f6ecb9d44`,
Stage 2 `2100d78ae1d762327cb871ee521a8dd9e84afc34de1cd8cf58876332e5834006`.
Native/ONNX parity passed for 10 public images per model. The historical Python freeze required
an isolated exact no-dependency install due to its SymPy constraint conflict; this environment is
not a new project runtime dependency. Model files remain git-ignored under `.tools/meter-detection-models`.

On the same 10 public water images, raw YOLO+PP+Stage2 yielded 2/7 exact, 0 nonmatching
proposals, 8/10 fallback, p95 1375 ms. The strict business gate yielded 0/7 exact, 0 emissions,
10/10 fallback, p95 1673 ms: both raw matches were uncorroborated Stage2-only observations.
The separately pinned positive control `wm_clean_000058` was resized to 1514x1600 JPEG85 to
respect capture/header limits. With the test-provided precision 2, both raw and strict pipelines
returned `004314.69` (strict 1253 ms); this is one positive control, not independent verified
billing precision. Evidence under `.tools/ocr-typed-20261201/worker2/`.

Final focused verification: 207 application OCR unit tests passed; 78 API/recognition integration
tests passed, 1 local-model HTTP scenario skipped; 191 Mobile tests passed; Mobile typecheck,
ESLint and targeted Prettier passed; targeted .NET format and `git diff --check` passed.
The live camera, PostgreSQL/MinIO end-to-end workflow and full CI suite were not re-executed.

The acceptance target remains >=90% independent valid readings for
each of the four categories, with unacceptable false proposals controlled, >=50 independent images
per category, independently verified register and precision and a real-device workflow. No claim
of production readiness or latency <2s is made until those gates are measured.

## Framed capture and pre-login local lab

Mobile now has a separate guide for each electricity/water and mechanical/digital profile.
The camera overlay is a visual guide, not live meter detection. On the actual prepared photo,
tap two opposite corners to select the reading region; the image-fit mapping excludes letterbox
space. Select all displayed digits and the unit. The server crops before resizing and hashes the
full original upload. If a verified oriented display lies wholly inside the frame, it may be
rectified using the existing detector. A manually selected frame is not authoritative evidence
of the meter/register, and model disagreements still require manual review.

The local Development login screen has a separate **Thử OCR công tơ (local)** entry, with
profile and decimal-place selection, camera/gallery, ROI review, raw and safety-gated proposals,
confidence, warnings and backend elapsed time. It is unavailable to staging/production builds
or public API origins. The lab is intentionally anonymous and opt-in; never expose it over a
public tunnel. It performs no business resource lookup, confirmation or persistence.

From the repository root, for trusted local Development only, enable it with:

```powershell
dotnet user-secrets set 'Ocr:EnableAnonymousMeterLab' 'true' --project src/backend/BHome.Api/BHome.Api.csproj
```

The existing local Mobile launcher configures `Ocr:Enabled`, `MobileDevelopment:Enabled` and
the local PP model directory. Restart/rebuild the local backend yourself if it is already running,
then run `npm.cmd run mobile:dev` (do not start a second backend). The lab does not require
`Ocr:MeterRecognitionEnabled`. For optional water-window and digit models use the existing
local model configuration (`Ocr:MeterDetector:Enabled`, `WaterDigitsEnabled`, `ModelDirectory`),
only with the verified checkpoints. To disable the lab set the user secret to false.

One pinned water positive control, `wm_clean_000058-mobile1600.jpg`, with a test-defined
precision of two and ROI `(0.31,0.33,0.30,0.14)`, initially fell back on a slanted axis-aligned
crop (`digit_geometry_uncertain`). The contained oriented display correction recovered the
expected `004314.69` (1166 ms offline, no false proposal). Report:
`.tools/ocr-typed-20261201/worker2/positive-control/framed-aligned-safe-mobile1600.json`.
This single public sample is a smoke test, not an independent accuracy or live-camera benchmark.
