"""Unit checks and one optional real CPU smoke for the local lab trainer."""
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import train_lab_meter as trainer

REPO = Path(__file__).resolve().parents[3]
TEMP = REPO / ".tools"
DEPS = ("numpy", "PIL", "cv2", "torch", "onnx", "onnxruntime")


def save_sample(root, data, group, reading="001.2", profile="mechanical-water"):
    sample_id = trainer.sha256(data)
    folder = root / "dataset" / sample_id
    folder.mkdir(parents=True)
    (folder / "image.png").write_bytes(data)
    (folder / "sample.json").write_text(json.dumps(dict(
        id=sample_id, profile=profile, group=group, reading=reading,
        decimalPlaces=1, roi=dict(x=.1, y=.1, width=.8, height=.8),
        safeReading=reading, rawReading=reading, engineVersion="synthetic",
        createdAtUtc="2026-12-01T00:00:00Z")), encoding="utf-8")
    return folder


def create_synthetic(root, start=0, stop=12):
    from PIL import Image, ImageDraw
    for i in range(start, stop):
        label = f"00{i % 6}.{i % 10}"
        image = Image.new("RGB", (180, 50), color=(240 - i, 245, 250))
        draw = ImageDraw.Draw(image)
        draw.text((30 + i % 3, 18), label, fill=(0, 0, 0))
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        save_sample(root, buffer.getvalue(), f"meter-{i // 2}", label)
    return root


class LabTrainingTests(unittest.TestCase):
    def setUp(self):
        TEMP.mkdir(exist_ok=True)
        self.tmp = tempfile.TemporaryDirectory(prefix="lab-meter-test-", dir=TEMP)
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()

    def test_exact_reading(self):
        self.assertTrue(trainer.valid_reading("0001.20", 2))
        self.assertTrue(trainer.valid_reading("0000", 0))
        for value, places in [("1.2", 2), ("12,34", 2), ("1.", 0), ("-12", 0),
                              ("1.0", 0), ("１２", 0), (12, 0), ("1", True), ("1" * 13, 0)]:
            self.assertFalse(trainer.valid_reading(value, places))

    def test_crop_bounds(self):
        self.assertEqual((10, 16, 91, 81), trainer.crop_bounds(
            dict(x=.101, y=.201, width=.799, height=.799), 101, 81))
        for roi in [None, dict(x=0, y=0, width=.01, height=.2),
                    dict(x=.5, y=0, width=.6, height=.2),
                    dict(x=float("nan"), y=0, width=.1, height=.2)]:
            with self.assertRaises(trainer.TrainingError):
                trainer.crop_bounds(roi, 1000, 1000)
        with self.assertRaises(trainer.TrainingError):
            trainer.crop_bounds(dict(x=0, y=0, width=.1, height=.1), 100, 100)

    def test_split_is_group_disjoint_and_repeatable(self):
        rows = [dict(id=str(i), group=str(i // 2)) for i in range(12)]
        a, b = trainer.split_samples(rows), trainer.split_samples(rows[::-1])
        self.assertEqual(a, b)
        sets = [set(r["group"] for r in a[key]) for key in a]
        self.assertEqual([2, 2, 2], [len(s) for s in sets])
        self.assertFalse(sets[0] & sets[1] or sets[0] & sets[2] or sets[1] & sets[2])
        with self.assertRaises(trainer.TrainingError):
            trainer.split_samples(rows[:-1])
        with self.assertRaises(trainer.TrainingError):
            trainer.split_samples([dict(id=str(i), group="same") for i in range(12)])
        prior = {trainer.group_hash(r["group"]): key for key, part in a.items() for r in part}
        extended = rows + [dict(id=str(i), group=str(i // 2)) for i in range(12, 24)]
        extended.append(dict(id="extra-old", group=rows[0]["group"]))
        updated = trainer.split_samples(extended, prior)
        self.assertEqual(updated, trainer.split_samples(extended[::-1], prior))
        for key, part in updated.items():
            for row in part:
                self.assertEqual(key, prior.get(trainer.group_hash(row["group"]), key))
        self.assertEqual(set(prior), {trainer.group_hash(r["group"]) for r in rows})

    def test_collection_profile_hash_and_labels(self):
        first = save_sample(self.root, b"sample1", "G1")
        save_sample(self.root, b"sample2", "G2", profile="digital-water")
        samples = trainer.collect(self.root, "mechanical-water")
        self.assertEqual(1, len(samples))
        self.assertEqual("001.2", samples[0]["reading"])
        self.assertEqual("g1", samples[0]["group"])
        metadata = first / "sample.json"
        row = json.loads(metadata.read_bytes())
        metadata.write_text(json.dumps({**row, "group": "not an anonymous slug"}), encoding="utf-8")
        with self.assertRaisesRegex(trainer.TrainingError, "group"):
            trainer.collect(self.root, "mechanical-water")
        metadata.write_text(json.dumps({**row, "safeReading": "bad value", "engineVersion": "unsafe text"}), encoding="utf-8")
        self.assertIsNone(trainer.collect(self.root, "mechanical-water")[0]["safeReading"])
        self.assertEqual("unknown", trainer.collect(self.root, "mechanical-water")[0]["engineVersion"])
        (first / "image.png").write_bytes(b"tampered")
        with self.assertRaisesRegex(trainer.TrainingError, "SHA-256"):
            trainer.collect(self.root, "mechanical-water")

    def test_mechanical_electricity_requires_fixed_six_wheel_label(self):
        save_sample(self.root, b"valid-six", "meter-1", "00000.1", "mechanical-electricity")
        self.assertEqual("00000.1", trainer.collect(self.root, "mechanical-electricity")[0]["reading"])
        save_sample(self.root, b"invalid-five", "meter-2", "0000.1", "mechanical-electricity")
        with self.assertRaisesRegex(trainer.TrainingError, "five whole digits"):
            trainer.collect(self.root, "mechanical-electricity")

    def test_photo_split_keys_without_manual_meter_group(self):
        for i in range(12):
            data = f"photo-{i}".encode()
            save_sample(self.root, data, "photo-" + trainer.sha256(data))
        samples = trainer.collect(self.root, "mechanical-water")
        self.assertEqual(12, len(samples))
        self.assertEqual(12, len({row["group"] for row in samples}))
        split = trainer.split_samples(samples)
        self.assertEqual([8, 2, 2], [len(rows) for rows in split.values()])
        self.assertEqual(12, len({row["id"] for rows in split.values() for row in rows}))
        metadata = samples[0]["image"].parent / "sample.json"
        row = json.loads(metadata.read_bytes())
        metadata.write_text(json.dumps({**row, "group": samples[1]["group"]}), encoding="utf-8")
        with self.assertRaisesRegex(trainer.TrainingError, "split key"):
            trainer.collect(self.root, "mechanical-water")

    def test_electricity_visual_target_and_canonical_candidate(self):
        profile = "mechanical-electricity"
        self.assertEqual("000001", trainer.visual_label(profile, "00000.1"))
        self.assertEqual("00000.1", trainer.candidate_reading(profile, "000001"))
        self.assertEqual("00000.1", trainer.candidate_reading(profile, "00000.1"))
        for raw in ("00000", "0000001", "0000.01", "00000Q", ""):
            self.assertIsNone(trainer.candidate_reading(profile, raw))
        self.assertEqual("001.2", trainer.visual_label("mechanical-water", "001.2"))
        self.assertEqual("001.2", trainer.candidate_reading("mechanical-water", "001.2"))

    def test_electricity_cli_requires_pretrained_bundle_without_scratch_fallback(self):
        run_id = "b" * 32
        argv = ["--root", str(self.root), "--run-id", run_id,
                "--profile", "mechanical-electricity", "--epochs", "1"]
        with patch.object(trainer, "train", side_effect=AssertionError("Scratch model must not run")):
            self.assertEqual(1, trainer.main(argv))
        run = self.root / "runs" / run_id
        state = json.loads((run / "status.json").read_bytes())
        self.assertEqual("failed", state["state"])
        self.assertIn("PP-OCR pretrained training bundle", state["message"])
        self.assertFalse((run / "best.pt").exists())
        self.assertFalse((run / "recognition.onnx").exists())

    def test_atomic_json_retries_permission_error(self):
        target = self.root / "status.json"
        original = {"state": "queued"}
        updated = {"state": "running", "epoch": 1}
        trainer.atomic_json(target, original)
        actual_replace = trainer.os.replace
        calls = []

        def replace(source, destination):
            calls.append(destination)
            self.assertEqual(original, json.loads(target.read_bytes()))
            if len(calls) == 1:
                raise PermissionError("simulated Windows reader")
            actual_replace(source, destination)

        with patch.object(trainer.os, "replace", side_effect=replace), patch.object(trainer.time, "sleep") as sleep:
            trainer.atomic_json(target, updated)
        self.assertEqual(2, len(calls))
        sleep.assert_called_once_with(.05)
        self.assertEqual(updated, json.loads(target.read_bytes()))
        self.assertEqual([], list(self.root.glob(".status-*.tmp")))

    def test_atomic_json_persistent_lock_preserves_previous_snapshot(self):
        target = self.root / "status.json"
        trainer.atomic_json(target, {"state": "queued"})
        with patch.object(trainer.os, "replace", side_effect=PermissionError("locked")) as replace, patch.object(trainer.time, "sleep") as sleep:
            with self.assertRaises(PermissionError):
                trainer.atomic_json(target, {"state": "running"})
        self.assertEqual(10, replace.call_count)
        self.assertEqual(9, sleep.call_count)
        self.assertEqual({"state": "queued"}, json.loads(target.read_bytes()))
        self.assertEqual([], list(self.root.glob(".status-*.tmp")))

    def test_read_bounded_retries_permission_error(self):
        target = self.root / "status.json"
        trainer.atomic_json(target, {"state": "queued"})
        actual_open = Path.open
        attempts = []

        def open_file(path, *args, **kwargs):
            attempts.append(path)
            if len(attempts) == 1:
                raise PermissionError("locked")
            return actual_open(path, *args, **kwargs)

        with patch.object(Path, "open", open_file), patch.object(trainer.time, "sleep") as sleep:
            self.assertEqual({"state": "queued"}, json.loads(trainer.read_bounded(target, 1024)))
        self.assertEqual(2, len(attempts))
        sleep.assert_called_once_with(.05)

    def test_failed_status_and_no_overwrite(self):
        run_id = "a" * 32
        run = self.root / "runs" / run_id
        run.mkdir(parents=True)
        trainer.status(run, "queued", "queued", 0, 1)
        argv = ["--root", str(self.root), "--run-id", run_id, "--profile", "mechanical-water", "--epochs", "1"]
        self.assertEqual(1, trainer.main(argv))
        saved = (run / "status.json").read_bytes()
        self.assertEqual("failed", json.loads(saved)["state"])
        self.assertEqual(run_id, json.loads(saved)["id"])
        self.assertEqual(1, trainer.main(argv))
        self.assertEqual(saved, (run / "status.json").read_bytes())
        self.assertFalse((run / ".training.lock").exists())

    @unittest.skipUnless(all(importlib.util.find_spec(d) for d in ("numpy", "cv2")), "numpy and OpenCV required")
    def test_train_augmentation_is_bounded_reproducible_and_does_not_mutate_source(self):
        import numpy as np
        import cv2
        original = np.linspace(-1., 1., 48 * 320, dtype=np.float32).reshape(1, 48, 320)
        snapshot = original.copy()
        a = trainer.augment_training_tensor(original, np.random.default_rng(42), np, cv2)
        b = trainer.augment_training_tensor(original, np.random.default_rng(42), np, cv2)
        self.assertEqual(original.shape, a.shape)
        self.assertEqual(np.float32, a.dtype)
        self.assertTrue(np.isfinite(a).all())
        self.assertGreaterEqual(a.min(), -1.)
        self.assertLessEqual(a.max(), 1.)
        np.testing.assert_array_equal(original, snapshot)
        np.testing.assert_array_equal(a, b)
        self.assertFalse(np.array_equal(a, original))

    @unittest.skipUnless(all(importlib.util.find_spec(d) for d in DEPS), "prepared local Python dependencies required")
    def test_real_synthetic_cpu_training_and_export(self):
        create_synthetic(self.root)
        run_id = "b" * 32
        run = self.root / "runs" / run_id
        run.mkdir(parents=True)
        trainer.status(run, "queued", "queued", 0, 1)
        argv = ["--root", str(self.root), "--run-id", run_id, "--profile", "mechanical-water", "--epochs", "1"]
        self.assertEqual(0, trainer.main(argv))
        state = json.loads((run / "status.json").read_bytes())
        report = state["report"]
        manifest = json.loads((run / "manifest.json").read_bytes())
        self.assertEqual("completed", state["state"])
        self.assertEqual(run_id, state["id"])
        self.assertEqual(run_id, report["runId"])
        self.assertTrue(report["parityPassed"])
        self.assertFalse(report["runtimeEnabled"])
        self.assertEqual(4, report["testCount"])
        self.assertEqual(4, report["baselineExact"])
        self.assertEqual("initial", report["trainingMode"])
        self.assertEqual("paired-photometric-v1", report["trainAugmentation"])
        self.assertEqual(report["trainAugmentation"], manifest["trainAugmentation"])
        for name, digest in manifest["files"].items():
            self.assertEqual(digest, trainer.sha256((run / name).read_bytes()))
        self.assertEqual(manifest["files"]["recognition.onnx"], report["modelSha256"])
        self.assertEqual(state["manifestSha256"], trainer.sha256((run / "manifest.json").read_bytes()))
        print("Synthetic smoke:", {k: report[k] for k in
              ("splitCounts", "splitGroupCounts", "candidateExact", "baselineExact", "parityPassed", "device")})

        # Add images from new physical meters, then select the explicit previous checkpoint.
        create_synthetic(self.root, 12, 20)
        samples = trainer.collect(self.root, "mechanical-water")
        parent = trainer.load_parent(run.parent, run_id, "mechanical-water", samples)
        self.assertEqual(manifest["files"]["best.pt"], parent["checkpointSha256"])
        with self.assertRaisesRegex(trainer.TrainingError, "incompatible"):
            trainer.load_parent(run.parent, run_id, "digital-water", samples)
        checkpoint = run / "best.pt"
        old_weights = checkpoint.read_bytes()
        checkpoint.write_bytes(old_weights + b"tampered")
        with self.assertRaisesRegex(trainer.TrainingError, "artifact SHA-256"):
            trainer.load_parent(run.parent, run_id, "mechanical-water", samples)
        checkpoint.write_bytes(old_weights)
        manifest_path = run / "manifest.json"
        old_manifest = manifest_path.read_bytes()
        manifest_path.write_bytes(old_manifest + b" ")
        with self.assertRaisesRegex(trainer.TrainingError, "manifest SHA-256"):
            trainer.load_parent(run.parent, run_id, "mechanical-water", samples)
        manifest_path.write_bytes(old_manifest)
        changed_sample = next(r for r in samples if r["id"] in parent["testIds"])
        modified = [{**r, "metadataSha256": "0" * 64} if r is changed_sample else r for r in samples]
        with self.assertRaisesRegex(trainer.TrainingError, "metadata changed"):
            trainer.load_parent(run.parent, run_id, "mechanical-water", modified)
        # Even if the manifest digest is updated, a group cannot span two splits.
        inconsistent = json.loads(old_manifest)
        group_entry = inconsistent["splits"]["test"].pop()
        inconsistent["splits"]["train"].append(group_entry)
        trainer.atomic_json(manifest_path, inconsistent)
        trainer.atomic_json(run / "status.json", {**state, "manifestSha256": trainer.sha256(manifest_path.read_bytes())})
        with self.assertRaisesRegex(trainer.TrainingError, "group split"):
            trainer.load_parent(run.parent, run_id, "mechanical-water", samples)
        manifest_path.write_bytes(old_manifest)
        trainer.atomic_json(run / "status.json", state)

        child_id = "c" * 32
        child = run.parent / child_id
        child.mkdir()
        trainer.status(child, "queued", "queued", 0, 1)
        child_args = ["--root", str(self.root), "--run-id", child_id, "--profile", "mechanical-water",
                      "--epochs", "1", "--parent-run-id", run_id]
        self.assertEqual(0, trainer.main(child_args))
        child_state = json.loads((child / "status.json").read_bytes())
        child_report = child_state["report"]
        child_manifest = json.loads((child / "manifest.json").read_bytes())
        self.assertEqual("completed", child_state["state"])
        self.assertEqual("fine-tune", child_report["trainingMode"])
        self.assertEqual("paired-photometric-v1", child_report["trainAugmentation"])
        self.assertEqual(child_report["trainAugmentation"], child_manifest["trainAugmentation"])
        self.assertEqual(run_id, child_report["parentRunId"])
        self.assertEqual(parent["checkpointSha256"], child_report["parentCheckpointSha256"])
        self.assertEqual(parent["manifestSha256"], child_report["parentManifestSha256"])
        self.assertEqual(4, child_report["reusedParentTestCount"])
        self.assertEqual(2, child_report["reusedParentTestGroups"])
        self.assertTrue(child_report["parityPassed"])
        self.assertFalse(child_report["runtimeEnabled"])
        self.assertEqual(20, sum(child_report["splitCounts"].values()))
        for key, entries in child_manifest["splits"].items():
            for entry in entries:
                self.assertEqual(key, parent["groups"].get(entry["groupSha256"], key))
        self.assertEqual(old_weights, checkpoint.read_bytes())
        self.assertEqual(old_manifest, manifest_path.read_bytes())
        self.assertNotEqual(parent["checkpointSha256"], child_manifest["files"]["best.pt"])
        for name, digest in child_manifest["files"].items():
            self.assertEqual(digest, trainer.sha256((child / name).read_bytes()))
        print("Synthetic fine-tune:", {k: child_report[k] for k in
              ("trainingMode", "splitCounts", "splitGroupCounts", "candidateExact", "baselineExact",
               "reusedParentTestCount", "reusedParentTestGroups", "parityPassed", "device")})


if __name__ == "__main__":
    unittest.main()
