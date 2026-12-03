"""Bounded, offline meter-lab candidate training. Never installs or promotes models."""
import argparse
import hashlib
import io
import json
import math
import os
from pathlib import Path
import random
import re
import sys
import tempfile
import time

PROFILES = ("mechanical-water", "digital-water", "mechanical-electricity", "digital-electricity")
ALPHABET = "0123456789."
ARCHITECTURE = "lab-meter-ctc-v1"
PPOCR_ARCHITECTURE = "ppocr-meter-rec-v1"
SEED = 42
MAX_SAMPLES = 2000
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 12_000_000
ID = re.compile(r"[0-9a-f]{64}")
RUN_ID = re.compile(r"[0-9a-f]{32}")
FILE_RETRY_ATTEMPTS = 10
FILE_RETRY_DELAY = .05


class TrainingError(ValueError):
    pass


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def retry_permission(operation):
    # Windows readers or antivirus can temporarily prevent file replacement.
    for attempt in range(FILE_RETRY_ATTEMPTS):
        try:
            return operation()
        except PermissionError:
            if attempt == FILE_RETRY_ATTEMPTS - 1:
                raise
            time.sleep(FILE_RETRY_DELAY)


def atomic_json(path, value):
    fd, name = tempfile.mkstemp(prefix=".status-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
            stream.write("\n")
        retry_permission(lambda: os.replace(name, path))
    finally:
        retry_permission(lambda: Path(name).unlink(missing_ok=True))


def status(run, state, message, epoch, epochs, **extra):
    atomic_json(run / "status.json", dict(id=run.name, state=state, message=message, epoch=epoch,
                                         epochs=epochs, **extra))


def read_bounded(path, limit):
    def read():
        with path.open("rb") as stream:
            return stream.read(limit + 1)

    data = retry_permission(read)
    if len(data) > limit:
        raise TrainingError("Dataset file exceeds the allowed size")
    return data


def exact_child(parent, name):
    path = parent / name
    if path.resolve() != path or path.is_symlink():
        raise TrainingError("Symbolic links or redirected dataset paths are not allowed")
    return path


def valid_reading(reading, places):
    if type(places) is not int or not 0 <= places <= 4 or not isinstance(reading, str):
        return False
    return bool(re.fullmatch(r"[0-9]{1,12}" + (rf"\.[0-9]{{{places}}}" if places else ""), reading))


def optional_reading(value):
    return value if isinstance(value, str) and re.fullmatch(r"[0-9]{1,12}(\.[0-9]{1,4})?", value) else None


def crop_bounds(roi, width, height):
    if not isinstance(roi, dict):
        raise TrainingError("A confirmed ROI is required")
    values = [roi.get(k) for k in ("x", "y", "width", "height")]
    if any(type(v) not in (int, float) or not math.isfinite(v) for v in values):
        raise TrainingError("Invalid ROI coordinates")
    x, y, w, h = values
    if x < 0 or y < 0 or w < .05 or h < .05 or x + w > 1 or y + h > 1:
        raise TrainingError("ROI must be inside the upright original image")
    bounds = (math.floor(x * width), math.floor(y * height),
              min(width, math.ceil((x + w) * width)), min(height, math.ceil((y + h) * height)))
    if bounds[2] - bounds[0] < 32 or bounds[3] - bounds[1] < 16:
        raise TrainingError("ROI is too small in pixels")
    return bounds


def collect(root, profile):
    dataset = exact_child(root, "dataset")
    if not dataset.is_dir():
        raise TrainingError("No saved training dataset")
    samples = []
    for directory in sorted(dataset.iterdir()):
        if not ID.fullmatch(directory.name):
            continue
        directory = exact_child(dataset, directory.name)
        metadata = read_bounded(exact_child(directory, "sample.json"), 32 * 1024)
        row = json.loads(metadata)
        if not isinstance(row, dict) or row.get("profile") not in PROFILES:
            raise TrainingError("Unknown dataset profile")
        if row["profile"] != profile:
            continue
        group = row.get("group")
        # New samples use a server-generated photo key. Preserve legacy
        # physical groups verbatim for compatibility with existing split manifests.
        if not isinstance(group, str) or not (group == "photo-" + directory.name or
                re.fullmatch(r"[a-zA-Z0-9_-]{1,40}", group)):
            raise TrainingError("Invalid photo split key or legacy group")
        if row.get("id") != directory.name or not valid_reading(row.get("reading"), row.get("decimalPlaces")):
            raise TrainingError("Invalid sample ID or exact reading/decimal precision")
        if profile == "mechanical-electricity" and (row["decimalPlaces"] != 1 or
                not re.fullmatch(r"[0-9]{5}\.[0-9]", row["reading"])):
            raise TrainingError("Mechanical electricity requires exactly five whole digits and one decimal digit")
        crop_bounds(row.get("roi"), 1000, 1000)
        candidates = [exact_child(directory, name) for name in ("image.jpg", "image.png")]
        images = [path for path in candidates if path.is_file()]
        if len(images) != 1:
            raise TrainingError("Each sample must contain exactly one JPEG or PNG")
        if sha256(read_bounded(images[0], MAX_IMAGE_BYTES)) != directory.name:
            raise TrainingError("Sample image SHA-256 mismatch")
        # Snapshot metadata and hash; recheck bytes during tensor loading.
        version = row.get("engineVersion")
        if not isinstance(version, str) or not re.fullmatch(r"[a-zA-Z0-9_.-]{1,160}", version):
            version = "unknown"
        samples.append(dict(id=directory.name, group=group.lower(),
                            reading=row["reading"], roi=row["roi"], decimalPlaces=row["decimalPlaces"],
                            safeReading=optional_reading(row.get("safeReading")), engineVersion=version,
                            image=images[0], metadataSha256=sha256(metadata)))
        if len(samples) > MAX_SAMPLES:
            raise TrainingError(f"Profile exceeds {MAX_SAMPLES} samples")
    return samples


def group_hash(group):
    return sha256(group.encode("utf-8"))


def split_samples(samples, prior_groups=None):
    groups = sorted({row["group"] for row in samples})
    if len(samples) < 12 or len(groups) < 6:
        raise TrainingError("Need at least 12 unique images and 6 distinct split keys for this profile")
    # Group assignment is deterministic, independent of labels or model predictions.
    random.Random(SEED).shuffle(groups)
    holdout = max(2, len(groups) // 5)
    parts = {"train": [], "validation": [], "test": []}
    assignment = dict(prior_groups or {})
    if any(key not in parts for key in assignment.values()):
        raise TrainingError("Invalid parent split assignment")
    counts = {key: sum(value == key for value in assignment.values()) for key in parts}
    for group in groups:
        digest = group_hash(group)
        if digest not in assignment:
            key = "test" if counts["test"] < holdout else "validation" if counts["validation"] < holdout else "train"
            assignment[digest] = key
            counts[key] += 1
    for row in sorted(samples, key=lambda r: r["id"]):
        key = assignment[group_hash(row["group"])]
        parts[key].append(row)
    if len(parts["train"]) < 4 or any(len({r["group"] for r in v}) < 2 for v in parts.values()):
        raise TrainingError("The photo-disjoint split needs at least 2 split keys per split and 4 training images; add new photos")
    return parts


def load_parent(runs, parent_id, profile, samples, architecture=ARCHITECTURE):
    """Verify a completed local candidate; never accept arbitrary checkpoint paths."""
    parent = exact_child(runs, parent_id)
    state = json.loads(read_bounded(exact_child(parent, "status.json"), 4 * 1024 * 1024))
    manifest_data = read_bounded(exact_child(parent, "manifest.json"), 4 * 1024 * 1024)
    manifest = json.loads(manifest_data)
    if state.get("id") != parent_id or state.get("state") != "completed":
        raise TrainingError("Parent run must be completed")
    if (manifest.get("runId") != parent_id or manifest.get("profile") != profile or
            manifest.get("architecture") != architecture or manifest.get("blankIndex") != 0 or
            manifest.get("runtimeEnabled") is not False):
        raise TrainingError("Parent candidate profile or architecture is incompatible")
    ppocr = architecture == PPOCR_ARCHITECTURE
    if not ppocr and (manifest.get("alphabet") != ALPHABET or
            manifest.get("inputShape") != [1, 1, 48, 320] or manifest.get("outputShape") != [1, 80, 12]):
        raise TrainingError("Parent numeric model tensor contract is incompatible")
    if ppocr and (profile != "mechanical-electricity" or not isinstance(manifest.get("pretrainedSha256"), str) or
            not ID.fullmatch(manifest["pretrainedSha256"])):
        raise TrainingError("Parent PP-OCR provenance is invalid")
    manifest_digest = sha256(manifest_data)
    anchored = state.get("manifestSha256")
    if (ppocr and anchored is None) or (anchored is not None and anchored != manifest_digest):
        raise TrainingError("Parent manifest SHA-256 mismatch")
    files = manifest.get("files")
    checkpoint_name = "best.pdparams" if ppocr else "best.pt"
    if not isinstance(files, dict) or set(files) != {checkpoint_name, "recognition.onnx", "report.json"}:
        raise TrainingError("Parent manifest artifact list is invalid")
    verified = {}
    for name in (checkpoint_name, "recognition.onnx", "report.json"):
        limit = 128 * 1024 * 1024 if ppocr and name == checkpoint_name else 64 * 1024 * 1024 if ppocr else 32 * 1024 * 1024
        data = read_bounded(exact_child(parent, name), limit)
        if sha256(data) != files[name]:
            raise TrainingError("Parent artifact SHA-256 mismatch")
        verified[name] = data
    report = json.loads(verified["report.json"])
    if (state.get("report") != report or report.get("runId") != parent_id or
            report.get("profile") != profile or report.get("architecture") != architecture or
            report.get("parityPassed") is not True or report.get("runtimeEnabled") is not False or
            report.get("modelSha256") != files["recognition.onnx"] or
            report.get("trainingMode") != manifest.get("trainingMode") or
            report.get("trainingMode") not in (("pretrained-fine-tune", "fine-tune") if ppocr else ("initial", "fine-tune")) or
            (ppocr and report.get("pretrainedSha256") != manifest.get("pretrainedSha256"))):
        raise TrainingError("Parent report must match a completed parity-checked candidate")

    splits = manifest.get("splits")
    if not isinstance(splits, dict) or set(splits) != {"train", "validation", "test"}:
        raise TrainingError("Parent manifest split list is invalid")
    current = {row["id"]: row for row in samples}
    previous_ids = set()
    groups = {}
    previous_parts = {}
    for key, entries in splits.items():
        if not isinstance(entries, list):
            raise TrainingError("Parent manifest split entries are invalid")
        previous_parts[key] = []
        for entry in entries:
            if not isinstance(entry, dict):
                raise TrainingError("Parent manifest sample entry is invalid")
            sample_id = entry.get("id")
            if not isinstance(sample_id, str) or not ID.fullmatch(sample_id) or sample_id in previous_ids:
                raise TrainingError("Duplicate or invalid parent sample ID")
            row = current.get(sample_id)
            if row is None or row["metadataSha256"] != entry.get("metadataSha256"):
                raise TrainingError("Parent sample missing or metadata changed; use an unchanged append-only dataset")
            digest = group_hash(row["group"])
            if entry.get("groupSha256") != digest or (digest in groups and groups[digest] != key):
                raise TrainingError("Parent group split is inconsistent")
            groups[digest] = key
            previous_ids.add(sample_id)
            previous_parts[key].append(row)
        if len({r["group"] for r in previous_parts[key]}) < 2:
            raise TrainingError("Parent split has too few independent groups")
    if len(previous_ids) < 12 or len(previous_parts["train"]) < 4:
        raise TrainingError("Parent split has too few samples")
    if (report.get("splitCounts") != {k: len(v) for k, v in previous_parts.items()} or
            report.get("splitGroupCounts") != {k: len({r["group"] for r in v}) for k, v in previous_parts.items()} or
            report.get("testCount") != len(previous_parts["test"])):
        raise TrainingError("Parent manifest split counts do not match the report")
    test_rows = report.get("rows")
    if (not isinstance(test_rows, list) or len(test_rows) != len(previous_parts["test"]) or
            any(not isinstance(r, dict) or r.get("nativeOnnxSameText") is not True for r in test_rows) or
            {r.get("id") for r in test_rows} != {r["id"] for r in previous_parts["test"]}):
        raise TrainingError("Parent test evidence does not match the manifest")
    if anchored is None:
        # Older initial candidates did not anchor the manifest in completed status.
        # Reconstruct their original deterministic split before accepting them.
        if report["trainingMode"] != "initial":
            raise TrainingError("Parent fine-tune manifest has no completed-status hash")
        expected = split_samples([current[sample_id] for sample_id in previous_ids])
        if any({r["id"] for r in expected[k]} != {r["id"] for r in v} for k, v in previous_parts.items()):
            raise TrainingError("Legacy parent split differs from its deterministic initial assignment")
    return dict(id=parent_id, groups=groups, checkpoint=verified[checkpoint_name],
                checkpointSha256=files[checkpoint_name], manifestSha256=manifest_digest, manifest=manifest,
                testIds={r["id"] for r in previous_parts["test"]})


def decode(logits):
    result = []
    previous = 0
    for index in logits.argmax(axis=-1):
        index = int(index)
        if index and index != previous:
            result.append(ALPHABET[index - 1])
        previous = index
    return "".join(result)


def visual_label(profile, reading):
    # The lab electricity register has six physical wheels, not seven glyphs.
    # Keep the confirmed canonical reading in metadata; learn visible digits.
    return reading.replace(".", "") if profile == "mechanical-electricity" else reading


def candidate_reading(profile, raw):
    if profile != "mechanical-electricity":
        return raw
    if re.fullmatch(r"[0-9]{6}", raw):
        return raw[:5] + "." + raw[5:]
    return raw if re.fullmatch(r"[0-9]{5}\.[0-9]", raw) else None


def load_dependencies():
    try:
        import numpy as np
        from PIL import Image
        import cv2
        import torch
        import onnx
        import onnxruntime as ort
    except ImportError as error:
        raise TrainingError("Missing local training dependencies: PyTorch, numpy, Pillow, OpenCV, onnx, onnxruntime. Configure a prepared Python interpreter.") from error
    return np, Image, cv2, torch, onnx, ort


def tensor_image(row, np, Image, cv2):
    data = read_bounded(row["image"], MAX_IMAGE_BYTES)
    if sha256(data) != row["id"]:
        raise TrainingError("Sample image changed after dataset snapshot")
    with Image.open(io.BytesIO(data)) as original:
        if original.format not in ("JPEG", "PNG") or original.width * original.height > MAX_PIXELS:
            raise TrainingError("Unsupported or oversized training image")
    # IMREAD_COLOR applies EXIF orientation, matching the .NET lab image decoder.
    upright = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if upright is None:
        raise TrainingError("Corrupted training image")
    left, top, right, bottom = crop_bounds(row["roi"], upright.shape[1], upright.shape[0])
    crop = cv2.cvtColor(upright[top:bottom, left:right], cv2.COLOR_BGR2GRAY)
    crop_height, crop_width = crop.shape
    # Preserve the entire selected row: resize proportionally and pad, never truncate.
    scale = min(320 / crop_width, 48 / crop_height)
    width, height = max(1, round(crop_width * scale)), max(1, round(crop_height * scale))
    image = np.zeros((1, 48, 320), dtype=np.float32)
    top = (48 - height) // 2
    resized = cv2.resize(crop, (width, height), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    image[0, top:top + height, :width] = resized.astype(np.float32) / 127.5 - 1
    return image


def augment_training_tensor(image, rng, np, cv2):
    """Photometric-only augmentation: never crop, shift, flip or relabel digits."""
    gain = rng.uniform(.80, 1.20)
    offset = rng.uniform(-.14, .14)
    transformed = np.clip(image[0] * gain + offset, -1., 1.).astype(np.float32)
    if rng.random() < .35:
        transformed = cv2.GaussianBlur(transformed, (3, 3), .45)
    if rng.random() < .5:
        noise = rng.normal(0., .025, transformed.shape).astype(np.float32)
        transformed = np.clip(transformed + noise, -1., 1.)
    return transformed[None].astype(np.float32, copy=False)


def train(run, parts, profile, epochs, parent=None):
    np, Image, cv2, torch, onnx, ort = load_dependencies()
    cv2.setNumThreads(1)
    from torch import nn

    class MeterRow(nn.Module):
        def __init__(self):
            super().__init__()
            self.features = nn.Sequential(
                nn.Conv2d(1, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                nn.Conv2d(16, 32, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                nn.Conv2d(32, 64, 3, padding=1), nn.ReLU(), nn.MaxPool2d((2, 1)),
                nn.Conv2d(64, 64, 3, padding=1), nn.ReLU(), nn.MaxPool2d((2, 1)))
            self.classifier = nn.Linear(64, len(ALPHABET) + 1)

        def forward(self, image):
            return self.classifier(self.features(image).mean(dim=2).transpose(1, 2))

    random.seed(SEED)
    np.random.seed(SEED)
    augmentation_rng = np.random.default_rng(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(2)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = MeterRow().to(device)
    if parent is not None:
        model.load_state_dict(torch.load(io.BytesIO(parent["checkpoint"]), map_location="cpu", weights_only=True), strict=True)
    learning_rate = .0003 if parent is not None else .001
    optimizer = torch.optim.AdamW(model.parameters(), lr=learning_rate)
    criterion = nn.CTCLoss(blank=0)
    status(run, "running", "Validating and preparing image crops", 0, epochs)
    # All images are validated before training, but test labels/predictions do not select weights.
    loaded = {key: [(row, tensor_image(row, np, Image, cv2)) for row in rows]
              for key, rows in parts.items()}

    def batch_loss(batch):
        tensors = torch.from_numpy(np.stack([im for _, im in batch])).to(device)
        labels = [visual_label(profile, row["reading"]) for row, _ in batch]
        targets = torch.tensor([ALPHABET.index(c) + 1 for label in labels for c in label],
                               dtype=torch.long, device=device)
        logits = model(tensors)
        loss = criterion(logits.log_softmax(2).transpose(0, 1), targets,
                         torch.full((len(batch),), logits.shape[1], dtype=torch.long),
                         torch.tensor([len(label) for label in labels], dtype=torch.long))
        if not torch.isfinite(loss):
            raise TrainingError("Non-finite CTC training or validation loss")
        return loss, logits

    def validate():
        model.eval()
        total, exact = 0., 0
        with torch.no_grad():
            for offset in range(0, len(loaded["validation"]), 8):
                batch = loaded["validation"][offset:offset + 8]
                loss, logits = batch_loss(batch)
                total += loss.item() * len(batch)
                exact += sum(candidate_reading(profile, decode(out)) == row["reading"] for out, (row, _) in
                             zip(logits.cpu().numpy(), batch))
        return exact, total / len(loaded["validation"])

    best = None
    history = []
    for epoch in range(1, epochs + 1):
        model.train()
        indices = list(range(len(loaded["train"])))
        random.shuffle(indices)
        total = 0.
        for offset in range(0, len(indices), 4):
            originals = [loaded["train"][i] for i in indices[offset:offset + 4]]
            batch = originals + [(row, augment_training_tensor(im, augmentation_rng, np, cv2))
                                 for row, im in originals]
            optimizer.zero_grad()
            loss, _ = batch_loss(batch)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 5.)
            optimizer.step()
            total += loss.item() * len(batch)
        exact, val_loss = validate()
        history.append(dict(epoch=epoch, trainLoss=total / (2 * len(indices)),
                            validationExact=exact, validationLoss=val_loss))
        score = (exact, -val_loss)
        if best is None or score > best:
            best = score
            selected = epoch
            torch.save(model.state_dict(), run / "best.pt")
        status(run, "running", f"Training epoch {epoch}/{epochs}", epoch, epochs)

    status(run, "running", "Exporting candidate and checking held-out native/ONNX parity", epochs, epochs)
    model.load_state_dict(torch.load(run / "best.pt", map_location="cpu", weights_only=True))
    model.cpu().eval()
    example = torch.zeros(1, 1, 48, 320)
    torch.onnx.export(model, example, str(run / "recognition.onnx"), input_names=["image"],
                      output_names=["logits"], opset_version=17, dynamo=False)
    onnx.checker.check_model(str(run / "recognition.onnx"))
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(run / "recognition.onnx"), opts, providers=["CPUExecutionProvider"])
    rows = []
    for row, tensor in loaded["test"]:
        array = tensor[None]
        with torch.no_grad():
            native = model(torch.from_numpy(array)).numpy()
        exported = session.run(["logits"], {"image": array})[0]
        if native.shape != (1, 80, 12) or exported.shape != native.shape:
            raise TrainingError("Unexpected native/ONNX tensor shape")
        native_text, candidate = decode(native[0]), decode(exported[0])
        delta = float(np.max(np.abs(native - exported)))
        if native_text != candidate or not np.allclose(native, exported, atol=1e-4, rtol=1e-4):
            raise TrainingError("Native/ONNX parity check failed")
        baseline = row["safeReading"]
        canonical = candidate_reading(profile, candidate)
        rows.append(dict(id=row["id"], expected=row["reading"], candidate=candidate, candidateReading=canonical,
                         candidateExact=canonical == row["reading"], baselineSafeReading=baseline,
                         baselineExact=baseline == row["reading"], baselineObserved=isinstance(baseline, str) and bool(baseline),
                         nativeOnnxSameText=True, maxLogitDelta=delta, engineVersion=row["engineVersion"]))
    test_count = len(rows)
    candidate_exact = sum(row["candidateExact"] for row in rows)
    baseline_exact = sum(row["baselineExact"] for row in rows)
    paired = [row for row in rows if row["baselineObserved"]]
    lineage = dict(trainingMode="fine-tune" if parent is not None else "initial",
                   parentRunId=parent["id"] if parent else None,
                   parentCheckpointSha256=parent["checkpointSha256"] if parent else None,
                   parentManifestSha256=parent["manifestSha256"] if parent else None)
    reused_test = sum(r["id"] in parent["testIds"] for r in parts["test"]) if parent else 0
    reused_groups = len({r["group"] for r in parts["test"] if parent and
                         parent["groups"].get(group_hash(r["group"])) == "test"})
    label_format = "six-visible-digits-v1" if profile == "mechanical-electricity" else "exact-reading-v1"
    report = dict(architecture=ARCHITECTURE, profile=profile, runId=run.name, labelFormat=label_format,
                  modelSha256=sha256((run / "recognition.onnx").read_bytes()), seed=SEED,
                  learningRate=learning_rate, trainAugmentation="paired-photometric-v1", **lineage,
                  reusedParentTestCount=reused_test, reusedParentTestGroups=reused_groups,
                  evaluationDescription=("Parent test groups were reused; physical meter independence is not guaranteed; this is not a fresh independent acceptance test."
                                         if parent else "Photo-disjoint local test; physical meter independence is not guaranteed; independent human acceptance not established."),
                  runtimeEnabled=False, independentHumanAcceptance=False, device=str(device),
                  torchVersion=str(torch.__version__), selectedEpoch=selected, epochs=epochs,
                  splitCounts={k: len(v) for k, v in parts.items()},
                  splitGroupCounts={k: len({r["group"] for r in v}) for k, v in parts.items()},
                  testCount=test_count, candidateExact=candidate_exact,
                  candidateExactRate=candidate_exact / test_count,
                  baselineExact=baseline_exact, baselineExactRate=baseline_exact / test_count,
                  baselineObservedCount=len(paired),
                  pairedCandidateExact=sum(r["candidateExact"] for r in paired),
                  pairedBaselineExact=sum(r["baselineExact"] for r in paired),
                  baselineDescription="Client-recorded safeReading observation; missing/blank is a non-match; no baseline inference rerun.",
                  parityPassed=True, history=history, rows=rows)
    atomic_json(run / "report.json", report)
    # Commit a manifest last, identifying the exact candidate and frozen split.
    manifest = dict(architecture=ARCHITECTURE, profile=profile, runId=run.name, labelFormat=label_format, alphabet=ALPHABET, blankIndex=0,
                    inputShape=[1, 1, 48, 320], outputShape=[1, 80, 12],
                    inputName="image", outputName="logits", inputType="float32",
                    preprocessing="OpenCV IMREAD_COLOR EXIF upright; normalized ROI floor/ceil min 32x16; BGR2GRAY; proportional INTER_AREA downscale or INTER_LINEAR upscale; left aligned, vertical center, zero pad; pixels /127.5 -1",
                    runtimeEnabled=False, trainAugmentation="paired-photometric-v1", **lineage,
                    splits={k: [{"id": r["id"], "metadataSha256": r["metadataSha256"],
                                 "groupSha256": group_hash(r["group"])} for r in v]
                            for k, v in parts.items()},
                    files={name: sha256((run / name).read_bytes()) for name in
                           ("best.pt", "recognition.onnx", "report.json")})
    atomic_json(run / "manifest.json", manifest)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--profile", required=True, choices=PROFILES)
    parser.add_argument("--parent-run-id", help="Explicit completed local candidate ID for warm-start")
    parser.add_argument("--ppocr-bundle", type=Path, help="Verified local PP-OCR training bundle (electricity only)")
    args = parser.parse_args(argv)
    if not args.root.is_absolute() or not RUN_ID.fullmatch(args.run_id):
        parser.error("Absolute dataset root and 32 lowercase hexadecimal run ID required")
    root = args.root.resolve()
    runs = exact_child(root, "runs")
    runs.mkdir(parents=True, exist_ok=True)
    run = exact_child(runs, args.run_id)
    run.mkdir(exist_ok=True)
    lock = exact_child(run, ".training.lock")
    # Per-run lock: a second process may never rewrite this run's state.
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        print("Training run is already locked", file=sys.stderr)
        return 1
    os.close(fd)
    try:
        if any(exact_child(run, name).exists() for name in ("best.pt", "best.pdparams", "recognition.onnx", "report.json", "manifest.json")):
            print("Refusing to overwrite existing candidate artifacts", file=sys.stderr)
            return 1
        state_file = exact_child(run, "status.json")
        try:
            has_state = state_file.exists()
            previous_state = json.loads(read_bounded(state_file, 4 * 1024 * 1024)) if has_state else None
        except (OSError, ValueError):
            print("Cannot read training run status", file=sys.stderr)
            return 1
        if has_state and (not isinstance(previous_state, dict) or previous_state.get("state") != "queued"):
            print("Only a fresh queued run may start", file=sys.stderr)
            return 1
        try:
            if not 1 <= args.epochs <= 50:
                raise TrainingError("Epoch budget must be between 1 and 50")
            if args.parent_run_id is not None and (not RUN_ID.fullmatch(args.parent_run_id) or args.parent_run_id == args.run_id):
                raise TrainingError("Parent run ID must be a different 32 lowercase hexadecimal ID")
            ppocr = args.profile == "mechanical-electricity"
            if args.ppocr_bundle is not None and (not ppocr or not args.ppocr_bundle.is_absolute()):
                raise TrainingError("PP-OCR bundle requires an absolute local path and the mechanical-electricity profile")
            if ppocr and args.ppocr_bundle is None:
                raise TrainingError("PP-OCR pretrained training bundle is required; no scratch-model fallback")
            status(run, "running", "Validating dataset and disjoint groups", 0, args.epochs)
            samples = collect(root, args.profile)
            parent = load_parent(runs, args.parent_run_id, args.profile, samples,
                                 PPOCR_ARCHITECTURE if ppocr else ARCHITECTURE) if args.parent_run_id else None
            parts = split_samples(samples, parent["groups"] if parent else None)
            if ppocr:
                from ppocr_meter_finetune import train as train_ppocr
                report = train_ppocr(run, parts, args.profile, args.epochs, parent, args.ppocr_bundle)
            else:
                report = train(run, parts, args.profile, args.epochs, parent)
            status(run, "completed", "Candidate trained and exported; runtime unchanged",
                   args.epochs, args.epochs, report=report,
                   manifestSha256=sha256((run / "manifest.json").read_bytes()))
            return 0
        except Exception as error:
            epoch = 0
            try:
                current_state = json.loads(read_bounded(state_file, 4 * 1024 * 1024))
                if isinstance(current_state, dict):
                    epoch = current_state.get("epoch", 0)
            except (OSError, ValueError):
                pass
            # Do not expose sample paths, image content, traceback or arbitrary library exception details.
            message = str(error) if isinstance(error, TrainingError) else f"Training failed ({type(error).__name__})"
            try:
                status(run, "failed", message, epoch, args.epochs)
            except OSError:
                # Leave the last valid atomic snapshot intact if a persistent lock
                # prevents publication. The launcher can observe the nonzero exit.
                print("Cannot publish failed training status", file=sys.stderr)
            print(message, file=sys.stderr)
            return 1
    finally:
        try:
            retry_permission(lambda: lock.unlink(missing_ok=True))
        except OSError:
            print("Cannot remove training run lock", file=sys.stderr)


if __name__ == "__main__":
    # The PP adapter shares the CLI's helpers and exception type rather than
    # importing a second independent module instance while running as a script.
    sys.modules.setdefault("train_lab_meter", sys.modules[__name__])
    sys.exit(main())
