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
For Staff/business OCR the camera overlay is a visual guide, not live meter detection. On the actual prepared photo,
tap two opposite corners to select the reading region; the image-fit mapping excludes letterbox
space. Select all displayed digits and the unit. The server crops before resizing and hashes the
full original upload. If a verified oriented display lies wholly inside the frame, it may be
rectified using the existing detector. A manually selected frame is not authoritative evidence
of the meter/register, and model disagreements still require manual review.

The local Development login screen has a separate **Thử OCR công tơ (local)** entry, with
profile selection, camera/gallery, ROI review, raw and safety-gated proposals,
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

## Interactive local training lab

The optional training area is separate from normal anonymous OCR inference. It requires the four
existing lab switches, `Ocr:LabTraining:Enabled`, a private/loopback connection (no forwarded
headers). No login or pairing key is required. All are Development-only. The shared default is off.
Devices on the permitted local network can submit samples and initiate training when enabled.
Do not expose the lab through a public tunnel or send personal/identity documents. HTTP local
mode is unencrypted; use synthetic meter data on a trusted LAN, not real tenant records.

From the repository root, use an already prepared Python runtime containing PyTorch, NumPy,
Pillow, OpenCV, ONNX and ONNX Runtime:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Enable-OcrLabTraining.ps1
# If needed: pass -PythonExecutable <absolute-path-to-prepared-python.exe>
```

This writes local user-secrets only and does not install packages or start services.
Restart/rebuild your existing Development API and restart `npm.cmd run mobile:dev` yourself.

1. Open **Thử OCR công tơ (local)** from login; enable training to load statistics automatically.
2. Select the real meter profile, align all visible reading digits (including the decimal
   position) inside the existing green system guide and take a photo. The local lab maps that
   fixed guide to the prepared JPEG and displays the resulting read-only region before OCR;
   there is no two-corner selection or manual box adjustment. Gallery images have no camera
   viewport, so the same profile's centered guide is applied to the actual image. Retake or
   choose another photo if any digit falls outside the displayed box. Native still capture and
   live preview may have different fields of view; the region shown on the prepared JPEG is
   authoritative, and physical-device alignment still requires verification. In this local lab a
   valid ROI is mandatory: the engine crops before inference and skips full-scene classification
   and meter localization. It never falls back to reading the whole photo. Staff/business OCR
   retains its existing full-scene verification and safety rules. Confirm/correct the
   numeric string, including leading zeros. The mechanical-electricity lab profile fixes the
   final wheel as the tenths digit; other profiles derive precision from the confirmed string.
   There is no decimal-place selector in the lab. Do not enter personal names or
   real room identifiers.
3. Confirm the photo is a permitted meter-only training image by pressing **Xác nhận và lưu mẫu**.
   No anonymous meter group, serial number or other manual identifier is required. Each new photo
   receives a server-derived split key (`photo-` followed by its SHA-256), and any obsolete client
   group header is ignored. The original reviewed bytes and
   immutable metadata are saved by SHA-256 under `.tools/ocr-training/dataset/<hash>/`; duplicates
   return the same ID. Conflicting labels/frames for the same bytes are rejected, not overwritten.
4. Each confirmed sample is saved immediately. The API automatically starts training for that
   profile after at least 12 unique images (minimum technical smoke threshold, not enough to
   establish model quality). Existing legacy group assignments are retained; the trainer still
   needs at least six distinct internal split keys to populate three splits. A subsequent batch of 12
   new images automatically fine-tunes the latest compatible candidate. Training parameters are
   chosen internally (20 passes initially, 10 for follow-up); there is no manual training setup in
   the Mobile UI. Only one local training process runs at a time; eligible batches saved during
   a run are processed afterward. Duplicate uploads do not start another run. A failed training
   attempt leaves the dataset intact and is not repeatedly retried without new data. The API starts
   one fixed local Python command with bounded arguments. It does not execute caller paths or shell
   commands, and does not forward application secrets. Status is polled from an atomic run file.
5. The trainer preserves photo-disjoint train/validation/test splits and any legacy groups, selects on validation,
   exports an independent numeric CNN/CTC ONNX candidate and checks native/ONNX parity and held-out
   exact matches. Fine-tuning verifies the parent's checkpoint and manifest and freezes its split
   assignments; a reused test group is not a new independent acceptance test. Different photos
   can now depict the same physical meter, so exact-byte deduplication and distinct photo splits
   do not guarantee independent meter-level evaluation. The recorded baseline
   is the client-observed safe OCR output at labeling time, not a rerun of the original model.
6. The app automatically compares the latest completed candidate for the matching profile on
   each subsequent reviewed capture, using exactly the same region as the baseline OCR, without
   using the corrected human label for inference. The previous candidate and original pinned OCR remain intact. The
   candidate has a separate input/output contract and is **never** loaded by Staff/business OCR.

Artifacts live under `.tools/ocr-training/runs/<id>/` (`best.pt`, `recognition.onnx`, `manifest.json`,
`report.json`, `status.json`, `request.json`). Each candidate is immutable and checksum-verified for comparison.
The first run trains a separate numeric reader from scratch, not the pinned PP-OCR recognizer;
subsequent runs automatically fine-tune a compatible candidate when enough new samples exist. No automatic deployment or quality
claim is made. Accuracy target remains ≥90% on independent, representative real images per profile,
with false proposals/fallbacks assessed and original business safety gates unchanged.

Local export, without any runtime secrets:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Export-OcrLabDataset.ps1
```

Review training labels before training. Changing existing parent metadata or reassigning its meter
groups invalidates warm-start eligibility; start a new candidate instead. Use the dataset and model
directories only on the local machine, keep exports private, and do not commit them. To disable,
set the local user-secret `Ocr:LabTraining:Enabled` to `false` and restart the Development API.

## Mechanical wheel diagnostic follow-up

The previous lab label "raw OCR" referred to the parsed `rawProposal`, not the recognizer's
observed text. The Development-only extract response now includes `diagnostic` with bounded
actual text observations and recognition scores, deduplicated parser/safety warnings, and a
stage (`reading_extracted`, `reading_not_extracted`, `no_text`, `needs_confirmation`, or
`unavailable`). The Mobile lab distinguishes these observations, the extracted reading and the
safety-gated proposal. Raw diagnostic strings and candidate predictions never become training
labels automatically. Scores are model scores, not calibrated probabilities of correctness.
Diagnostics are excluded from business proposal serialization and are not logged or persisted.

The mechanical-electricity lab reader searches for a dominant coherent digit row inside the
fixed guide crop, then compares full-row and individual digit recognition using the existing
pinned PP recognizer with grayscale, local contrast enhancement, threshold/polarity and resizing.
It rejects conflicting, incomplete or insufficiently corroborated readings, does not infer a
decimal from wheel color and retains observed leading zeros. This is a specialized recognition
pipeline, not a newly trained pretrained mechanical-digit model. The Staff and identity paths
are unchanged, and the water-specific pinned model and fusion veto remain separate.

Training uses paired original and photometrically augmented tensors (`paired-photometric-v1`):
bounded gain/brightness, mild blur and noise on the training split only. Validation/test inputs,
ROI geometry, labels, model architecture and native/.NET ONNX preprocessing remain unchanged.
Augmentation is generated in memory; no additional photos are written to the dataset. The
report and manifest identify this training strategy. Python verification: 10/10 tests passed,
including deterministic bounded augmentation, initial/fine-tune synthetic training, and native/ONNX
parity. The one-epoch synthetic candidate scored 0/4 exact in both runs (recorded baseline 4/4),
so this proves the pipeline works, not recognition quality or an improvement in accuracy.

The local dataset inspection at this historical checkpoint found two confirmed mechanical-electricity
samples and no completed training runs. The original physical-group requirement was subsequently
replaced by automatic per-photo keys; existing user data does not require migration.

Initial pinned-model checks: the clean synthetic wheel row `001234` was recovered, a comparable
second row was rejected, and the existing rectified water positive control `00431469` retained
its Stage2/PP agreement. On a public electrical display crop annotated `011049`, the baseline
produced `0049` and the new reader abstained; a separate transitioning-wheel crop was also
rejected. The user's screenshot-derived 240x78 JPEG was tested offline: the recognizer showed
zero/letter confusions, and the new reader did not accept a partial five-zero reading. This is
not the original camera JPEG and its last digit does not have verified ground truth. These
observations establish conservative rejection, not an increase in real-image exact accuracy.

Final Release evidence: 157/157 selected Backend tests passed, including real pinned ONNX,
Lab API diagnostics, water regression, and actual Python training/fine-tuning after augmentation.
The deliberately unavailable database probe and an older fixture-dependent HTTP scenario were
not selected. The combined TRX is git-ignored at
`.tools/ocr-typed-20261201/mechanical-lab-review/worker1-final/wheel-final.trx`.
The final screenshot-derived row variants were `00000E`, `Q0000`, and `00000N`; the
baseline also read the small scale markings. The new reader abstained (`unclear_digit`).
Two confirmed local electrical samples were checked with their original hashes and saved ROIs,
read-only; both the baseline and new reader failed to recover the full confirmed reading (0/2
for the new reader). One returned ambiguous geometry, the other inconsistent cell readings.
Neither sample's bytes or metadata changed. Offline screenshot crop timing increased from
1337 to 4400 ms; the two saved samples' timings were 1021 to 1247 ms and 965 to 3775 ms.
These are direct offline recognizer timings, not HTTP latency comparisons. The additional
row/cell passes trade processing time for diagnostic evidence and conservative rejection.
No new electricity-specific pretrained model is available; the user-specific CTC model still
requires more confirmed samples. The final Mobile checks passed 31/31, typecheck, lint and
targeted Prettier. Physical-device verification of the final build is not yet established.

## Fixed six-wheel electrical lab profile

The local mechanical-electricity profile now explicitly represents the user's six-wheel register:
five whole kWh digits followed by one tenths digit. For example, visible `001234` is interpreted
as `00123.4`; the whole-kWh portion is `00123`. This is a profile constraint for the local lab,
not a general statement about every electrical meter or a change to billing. It does not depend
on inferring decimal placement from wheel color. The lab opens with this profile selected and
no manual decimal-count selector. Other profiles remain available with automatic precision.

The extract and candidate endpoints accept an omitted precision or explicit 1 for this profile;
inconsistent precision is rejected. A selected reading must contain exactly six digits or five
digits followed by a dot and one digit. Invalid lengths do not become a proposal or training
prefill; raw recognizer observations remain diagnostic. Training saves require the exact canonical
five-plus-one label, preserve leading zeros, and never pad/truncate an incomplete reading.
Existing compatible saved photos/metadata are unchanged. The CTC training target uses six
visible digits rather than teaching the model an artificial dot; the report preserves the raw
candidate output and compares its canonical reading with the confirmed label. Tensor shape,
alphabet, original image hash, ROI, group split and other profiles' targets remain unchanged.

The electricity-only Lab camera frame uses a centered 4.5:1 physical aspect ratio, subject to
normalized ROI bounds, with the same live/still/gallery mapping. This is a capture design choice
to exclude the small scale markings while keeping all six wheels visible. The normal Staff guide
is unchanged. Focused camera, frame geometry and Lab UI tests: 80/80 passed, plus typecheck,
lint and targeted Prettier. Physical device alignment still needs an actual capture.

An independent offline synthetic-font template experiment was rejected: 16/30 exact stable
synthetic rows, 14 fallbacks, all 20 synthetic transition and 10 blank-sixth controls rejected;
none of the five held-out local electrical ROIs yielded a complete reading. Two yielded only a
partial five-digit diagnostic. No template model or experimental code was promoted to the runtime.
Ignored evidence: `.tools/ocr-typed-20261201/worker2/synthetic-wheel-{validation,heldout}.json`.

The runtime electrical reader now localizes six slots using coherent pitch, local background
suppression, bounded area resampling for moire and optional red-last-wheel geometry as a
localization tie-break only. It constrains the pinned PP CTC alphabet to digits and blank, retains
the original model probabilities (not renormalized confidence), and requires independent cell
agreement across preprocessing variants. Six corroborated observed digits may form an extracted
Lab reading even if full-row OCR is incomplete; full-row disagreement and uncertain cells are
still rejected. The existing water checkpoint can contribute optional experimental diagnostic
text only when enabled, within the time budget; it cannot select or prefill an electricity
reading. Staff/business and water recognition remain unchanged.

Final combined Release: 169/169 selected Backend tests passed (no selected skips), including
fixed-format HTTP API, actual synthetic six-visible-digit Python training/.NET candidate parity,
existing water positive control, and the five confirmed original electrical photos with saved
ROIs checked read-only. On these five, baseline recovered 0/5 complete readings; the new PP
six-cell pipeline recovered `000012` on two of three stable `00001.2` samples (minimum observed
scores .850/.848) and abstained on the remaining stable image and both transitioning `00000.1`
images. No wrong complete electrical reading was emitted in this small set. The two recovered
readings took 6331/5384 ms offline, versus 1059/810 ms for baseline. The screenshot derivative
and public transition control still abstained. This is a small development cohort, not an
independent accuracy claim or live-phone/API timing measurement. Evidence:
`.tools/ocr-typed-20261201/mechanical-lab-review/worker1-fixed-six/fixed-six-final.trx`.
The separate Python suite passed 12/12. The user dataset remains unchanged by the tests;
five confirmed samples existed at this point and no actual user-specific candidate was trained.
