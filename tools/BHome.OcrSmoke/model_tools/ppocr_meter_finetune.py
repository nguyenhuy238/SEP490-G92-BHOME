"""Offline PP-OCRv5 English recognition fine-tuning for the development Lab.

The pinned official checkpoint is the only pickle-format model ever loaded.
Local candidate checkpoints use safetensors (under the Lab's best.pdparams
artifact name); no untrusted pickle is loaded for warm starts. CTC-only tuning
retains the original dictionary and freezes the auxiliary NRTR head/backbone.
"""
import copy
import hashlib
import io
import json
import math
import os
from pathlib import Path
import random
import subprocess
import sys
import tempfile

ARCHITECTURE = "ppocr-meter-rec-v1"
MODEL = "en_PP-OCRv5_mobile_rec"
REVISION = "95dc316a8490a350c1d1fcf3bc80bf83d4e52450"
CHECKPOINT_SHA = "e25c9536f39791dfbd2f005f7e0fbbc2652d35b79bae999740059d93fec8e950"
CONFIG_SHA = "cb2aab0f2d29307df0f50cbdb3ec80a235b58ef91b5853c139677d25c77ec04b"
DICTIONARY_SHA = "8459e5659185f87d62195cb495f2677493bade134182bfb8c54bf21757b28cdf"
LICENSE_SHA = "8ae60061cdd89d5b70a5d71b2816ecc0da0bee21947688bff4b39928512a45af"
CHECKPOINT_URL = "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_pretrained_model/en_PP-OCRv5_mobile_rec_pretrained.pdparams"
CONFIG_PATH = "configs/rec/PP-OCRv5/multi_language/en_PP-OCRv5_mobile_rec.yaml"
DICT_PATH = "ppocr/utils/dict/ppocrv5_en_dict.txt"
INPUT_SHAPE = [1, 3, 48, 320]
OUTPUT_SHAPE = [1, 40, 438]
INPUT_NORMALIZATION = "BGR CHW float32; height=48 width=min(320,ceil(48*w/h)); INTER_LINEAR; (pixel/255-0.5)/0.5; left aligned; zero right padding"
CHECKPOINT_FORMAT = "safetensors-numpy-v1"
BUNDLE = dict(pretrainedModel=MODEL, pretrainedSha256=CHECKPOINT_SHA,
              sourceRevision=REVISION, configSha256=CONFIG_SHA, dictionarySha256=DICTIONARY_SHA)


def _fail(message):
    from train_lab_meter import TrainingError
    raise TrainingError(message)


def _hash(data):
    return hashlib.sha256(data).hexdigest()


def _verified_file(path, expected, limit):
    from train_lab_meter import read_bounded
    if path.is_symlink() or path.resolve() != path or not path.is_file():
        _fail("Missing or redirected pinned PP-OCR artifact")
    data = read_bounded(path, limit)
    if _hash(data) != expected:
        _fail("Pinned PP-OCR artifact SHA-256 mismatch")
    return data


def verify_bundle(bundle):
    """No network access, path indirection or arbitrary model/config selection."""
    from train_lab_meter import read_bounded
    path = Path(bundle)
    if not path.is_absolute() or path.resolve() != path or path.is_symlink() or not path.is_file():
        _fail("Configure the absolute prepared PP-OCR bundle.json")
    if json.loads(read_bounded(path, 8192)) != BUNDLE:
        _fail("PP-OCR bundle provenance does not match the pinned official model")
    root = path.parent
    source = root / "PaddleOCR"
    if source.resolve() != source or not source.is_dir():
        _fail("Missing pinned PP-OCR source checkout")
    def git(*args):
        return subprocess.check_output(["git", "-C", str(source), *args],
                                       stderr=subprocess.DEVNULL, text=True, timeout=20).strip()
    if git("rev-parse", "HEAD") != REVISION or git("status", "--porcelain", "--untracked-files=all"):
        _fail("PP-OCR source must match the pinned clean revision")
    config = _verified_file(source / CONFIG_PATH, CONFIG_SHA, 64 * 1024)
    chars = _verified_file(source / DICT_PATH, DICTIONARY_SHA, 64 * 1024).decode("utf-8").splitlines() + [" "]
    if len(chars) != 437 or len(set(chars)) != len(chars) or any(len(c) != 1 for c in chars):
        _fail("Unexpected PP-OCR character dictionary")
    _verified_file(source / "LICENSE", LICENSE_SHA, 64 * 1024)
    checkpoint = _verified_file(root / (MODEL + "_pretrained.pdparams"), CHECKPOINT_SHA, 128 * 1024 * 1024)
    return source, config, chars, checkpoint


def _dependencies():
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    # The verified Windows CPU export pair is Paddle 3.0.0 + Paddle2ONNX
    # 1.3.1 using Paddle's supported legacy static-graph format. Set before
    # importing Paddle; do not monkeypatch or bypass exporter version checks.
    os.environ["FLAGS_enable_pir_api"] = "0"
    try:
        import numpy as np
        import cv2
        from PIL import Image
        import yaml
        import paddle
        import paddle2onnx
        import onnx
        import onnxruntime as ort
        from safetensors import numpy as safe
    except ImportError as error:
        _fail("PP-OCR local environment or ONNX exporter is unavailable; use the isolated setup script")
    if paddle.__version__ != "3.0.0" or paddle2onnx.__version__ != "1.3.1":
        _fail("PP-OCR requires the verified Paddle 3.0.0 / Paddle2ONNX 1.3.1 CPU environment")
    return np, cv2, Image, yaml, paddle, paddle2onnx, onnx, ort, safe


def _strict_load(model, weights, np):
    state = model.state_dict()
    if set(state) != set(weights):
        _fail("PP-OCR checkpoint keys do not match the official architecture")
    for key, tensor in state.items():
        value = weights[key]
        if not isinstance(value, np.ndarray) or tuple(value.shape) != tuple(tensor.shape) or value.dtype != tensor.numpy().dtype or not np.isfinite(value).all():
            _fail("PP-OCR checkpoint shape, dtype or finite-value validation failed")
    model.set_state_dict(weights)
    if any(not np.array_equal(tensor.numpy(), weights[key]) for key, tensor in model.state_dict().items()):
        _fail("PP-OCR checkpoint was not loaded exactly")


def _model(source, config, chars, checkpoint, np, yaml, paddle):
    if "ppocr" in sys.modules:
        _fail("Unexpected preloaded PP-OCR source module")
    sys.path.insert(0, str(source))
    from ppocr.modeling.backbones.rec_lcnetv3 import PPLCNetV3
    from ppocr.modeling.heads.rec_multi_head import MultiHead
    arch = yaml.safe_load(config)["Architecture"]
    backbone = copy.deepcopy(arch["Backbone"])
    head = copy.deepcopy(arch["Head"])
    if backbone.pop("name") != "PPLCNetV3" or head.pop("name") != "MultiHead":
        _fail("Unexpected PP-OCR architecture")

    class Recognition(paddle.nn.Layer):
        def __init__(self):
            super().__init__()
            self.backbone = PPLCNetV3(**backbone)
            self.head = MultiHead(in_channels=self.backbone.out_channels,
                                  out_channels_list={"CTCLabelDecode": len(chars) + 1,
                                                     "NRTRLabelDecode": len(chars) + 4}, **head)

        def logits(self, image):
            # The official CTC projection, not a replacement classifier. Keep
            # the auxiliary NRTR head loaded but bypass it for CTC-only tuning.
            return self.head.ctc_head.fc(self.head.ctc_encoder(self.backbone(image)))

        def forward(self, image):
            return paddle.nn.functional.softmax(self.logits(image), axis=2)

    model = Recognition()
    # Official pickle-format checkpoint is SHA-pinned before deserialization.
    weights = paddle.load(io.BytesIO(checkpoint), return_numpy=True)
    _strict_load(model, weights, np)
    model.eval()
    return model


def tensor_image(row, np, cv2, Image):
    from train_lab_meter import read_bounded, MAX_IMAGE_BYTES, MAX_PIXELS, crop_bounds
    data = read_bounded(row["image"], MAX_IMAGE_BYTES)
    if _hash(data) != row["id"]:
        _fail("Sample image changed after dataset snapshot")
    with Image.open(io.BytesIO(data)) as original:
        if original.format not in ("JPEG", "PNG") or original.width * original.height > MAX_PIXELS:
            _fail("Unsupported or oversized training image")
    upright = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if upright is None:
        _fail("Corrupted training image")
    x, y, r, b = crop_bounds(row["roi"], upright.shape[1], upright.shape[0])
    crop = upright[y:b, x:r]
    width = min(320, math.ceil(48 * crop.shape[1] / crop.shape[0]))
    result = np.zeros((3, 48, 320), dtype=np.float32)
    result[:, :, :width] = (cv2.resize(crop, (width, 48), interpolation=cv2.INTER_LINEAR)
                             .astype(np.float32).transpose(2, 0, 1) / 255 - .5) / .5
    return result


def decode(probabilities, chars):
    result, previous = [], 0
    for index in probabilities.argmax(axis=-1):
        index = int(index)
        if index and index != previous:
            result.append(chars[index - 1])
        previous = index
    return "".join(result)


def _export(model, run, paddle, paddle2onnx, onnx):
    # Export an actual inference graph from the fine-tuned weights; no fallback
    # to a downloaded inference model or a hand-built surrogate graph.
    with tempfile.TemporaryDirectory(prefix="ppocr-export-", dir=run) as tmp:
        prefix = str(Path(tmp) / "inference")
        spec = [paddle.static.InputSpec(shape=INPUT_SHAPE, dtype="float32", name="image")]
        static = paddle.jit.to_static(model, input_spec=spec, full_graph=True)
        paddle.jit.save(static, prefix)
        graph_file = Path(prefix + ".json")
        if not graph_file.exists():
            graph_file = Path(prefix + ".pdmodel")
        exported = Path(tmp) / "converted.onnx"
        paddle2onnx.export(str(graph_file), prefix + ".pdiparams", str(exported),
                           opset_version=17, enable_onnx_checker=True, enable_optimize=False)
        graph = onnx.load(str(exported))
        if len(graph.graph.input) != 1 or len(graph.graph.output) != 1:
            _fail("Unexpected PP-OCR ONNX input/output count")
        old_input, old_output = graph.graph.input[0].name, graph.graph.output[0].name
        for old, new in ((old_input, "image"), (old_output, "probabilities")):
            if old == new:
                continue
            names = {s for node in graph.graph.node for s in list(node.input) + list(node.output)}
            if new in names:
                _fail("PP-OCR ONNX tensor name collision")
            for node in graph.graph.node:
                for items in (node.input, node.output):
                    for index, name in enumerate(items):
                        if name == old:
                            items[index] = new
            for value in list(graph.graph.input) + list(graph.graph.output) + list(graph.graph.value_info):
                if value.name == old:
                    value.name = new
        onnx.checker.check_model(graph)
        onnx.save(graph, str(run / "recognition.onnx"))


def train(run, parts, profile, epochs, parent, bundle):
    from train_lab_meter import SEED, atomic_json, status, visual_label, candidate_reading, group_hash
    source, config, chars, base = verify_bundle(bundle)
    np, cv2, Image, yaml, paddle, paddle2onnx, onnx, ort, safe = _dependencies()
    paddle.set_device("cpu")
    paddle.seed(SEED)
    np.random.seed(SEED)
    random.seed(SEED)
    cv2.setNumThreads(1)
    status(run, "running", "Loading pinned PP-OCR recognition checkpoint", 0, epochs)
    model = _model(source, config, chars, base, np, yaml, paddle)
    del base
    if parent:
        # Safetensors has no executable pickle payload. Parent artifact hashes
        # and lineage are verified by the shared launcher before this call.
        parent_contract = dict(BUNDLE, architecture=ARCHITECTURE, checkpointFormat=CHECKPOINT_FORMAT,
                               characters=chars, alphabet="".join(chars), blankIndex=0,
                               inputShape=INPUT_SHAPE, outputShape=OUTPUT_SHAPE, inputName="image",
                               outputName="probabilities", inputNormalization=INPUT_NORMALIZATION)
        if any(parent["manifest"].get(k) != v for k, v in parent_contract.items()):
            _fail("PP-OCR parent provenance or tensor contract differs from the pinned base")
        if _hash(parent["checkpoint"]) != parent["checkpointSha256"]:
            _fail("PP-OCR parent checkpoint SHA-256 mismatch")
        _strict_load(model, safe.load(parent["checkpoint"]), np)
    model.eval()
    parameters = []
    before = {}
    for key, parameter in model.named_parameters():
        parameter.stop_gradient = not (key.startswith("head.ctc_encoder.") or key.startswith("head.ctc_head."))
        if not parameter.stop_gradient:
            parameters.append(parameter)
            before[key] = parameter.numpy().copy()
    frozen = {key: _hash(value.numpy().tobytes()) for key, value in model.state_dict().items() if key not in before}
    if not parameters:
        _fail("No pretrained CTC parameters selected for fine-tuning")
    lr = .00005 if parent else .0001
    optimizer = paddle.optimizer.Adam(learning_rate=lr, parameters=parameters,
                                      grad_clip=paddle.nn.ClipGradByGlobalNorm(5.0))
    loaded = {k: [(row, tensor_image(row, np, cv2, Image)) for row in rows] for k, rows in parts.items()}
    char_map = {c: i + 1 for i, c in enumerate(chars)}

    def batch_loss(batch):
        images = paddle.to_tensor(np.stack([image for _, image in batch]))
        texts = [visual_label(profile, row["reading"]) for row, _ in batch]
        targets = np.zeros((len(texts), max(map(len, texts))), dtype=np.int32)
        for i, text in enumerate(texts):
            targets[i, :len(text)] = [char_map[c] for c in text]
        logits = model.logits(images)
        loss = paddle.nn.functional.ctc_loss(logits.transpose([1, 0, 2]), paddle.to_tensor(targets),
                   paddle.full([len(batch)], logits.shape[1], dtype="int64"),
                   paddle.to_tensor([len(text) for text in texts], dtype="int64"), blank=0)
        value = float(loss.item())
        if not math.isfinite(value):
            _fail("Non-finite PP-OCR CTC loss")
        return loss, logits

    def validate():
        total, exact = 0., 0
        with paddle.no_grad():
            for offset in range(0, len(loaded["validation"]), 4):
                batch = loaded["validation"][offset:offset + 4]
                loss, logits = batch_loss(batch)
                total += float(loss.item()) * len(batch)
                exact += sum(candidate_reading(profile, decode(out, chars)) == row["reading"]
                             for out, (row, _) in zip(logits.numpy(), batch))
        return exact, total / len(loaded["validation"])

    history, best, selected = [], None, None
    for epoch in range(1, epochs + 1):
        indices = list(range(len(loaded["train"])))
        random.shuffle(indices)
        total = 0.
        for offset in range(0, len(indices), 4):
            batch = [loaded["train"][i] for i in indices[offset:offset + 4]]
            optimizer.clear_grad()
            loss, _ = batch_loss(batch)
            loss.backward()
            optimizer.step()
            total += float(loss.item()) * len(batch)
        exact, val_loss = validate()
        history.append(dict(epoch=epoch, trainLoss=total / len(indices), validationExact=exact, validationLoss=val_loss))
        score = (exact, -val_loss)
        if best is None or score > best:
            best, selected = score, epoch
            safe.save_file({k: v.numpy() for k, v in model.state_dict().items()}, str(run / "best.pdparams"))
        status(run, "running", f"PP-OCR fine-tuning epoch {epoch}/{epochs}", epoch, epochs)

    _strict_load(model, safe.load_file(str(run / "best.pdparams")), np)
    changed = sum(not np.array_equal(parameter.numpy(), before[key]) for key, parameter in model.named_parameters() if key in before)
    if not changed:
        _fail("PP-OCR fine-tuning did not change pretrained CTC parameters")
    if any(_hash(value.numpy().tobytes()) != frozen[key] for key, value in model.state_dict().items() if key in frozen):
        _fail("Frozen PP-OCR parameters or buffers changed during fine-tuning")
    status(run, "running", "Exporting PP-OCR and checking native/ONNX parity", epochs, epochs)
    # Cache native results before JIT conversion; the exporter must preserve them.
    with paddle.no_grad():
        native_rows = [(row, image, model(paddle.to_tensor(image[None])).numpy()) for row, image in loaded["test"]]
    _export(model, run, paddle, paddle2onnx, onnx)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads, opts.inter_op_num_threads = 2, 1
    session = ort.InferenceSession(str(run / "recognition.onnx"), opts, providers=["CPUExecutionProvider"])
    output_shape = list(native_rows[0][2].shape)
    if output_shape != OUTPUT_SHAPE:
        _fail("Unexpected PP-OCR native tensor shape")
    if session.get_inputs()[0].shape != INPUT_SHAPE or session.get_outputs()[0].shape != output_shape:
        _fail("Unexpected PP-OCR ONNX tensor shape")
    rows = []
    for row, image, native in native_rows:
        exported = session.run(["probabilities"], {"image": image[None]})[0]
        if exported.shape != native.shape or not np.isfinite(native).all() or not np.allclose(native, exported, atol=1e-4, rtol=1e-4):
            _fail("PP-OCR native/ONNX tensor parity failed")
        candidate = decode(exported[0], chars)
        if candidate != decode(native[0], chars):
            _fail("PP-OCR native/ONNX decoded text parity failed")
        canonical = candidate_reading(profile, candidate)
        baseline = row.get("safeReading")
        rows.append(dict(id=row["id"], expected=row["reading"], candidate=candidate, candidateReading=canonical,
                         candidateExact=canonical == row["reading"], baselineSafeReading=baseline,
                         baselineExact=baseline == row["reading"], baselineObserved=bool(baseline),
                         nativeOnnxSameText=True, maxLogitDelta=float(np.max(np.abs(native - exported))),
                         engineVersion=row["engineVersion"]))
    lineage = dict(trainingMode="fine-tune" if parent else "pretrained-fine-tune", parentRunId=parent["id"] if parent else None,
                   parentCheckpointSha256=parent["checkpointSha256"] if parent else None,
                   parentManifestSha256=parent["manifestSha256"] if parent else None)
    shared = dict(architecture=ARCHITECTURE, profile=profile, runId=run.name,
                  labelFormat="six-visible-digits-v1" if profile == "mechanical-electricity" else "exact-reading-v1",
                  pretrainedModel=MODEL, pretrainedSha256=CHECKPOINT_SHA, pretrainedSource=CHECKPOINT_URL,
                  sourceRevision=REVISION, configSha256=CONFIG_SHA, dictionarySha256=DICTIONARY_SHA,
                  checkpointFormat=CHECKPOINT_FORMAT, runtimeEnabled=False, **lineage)
    candidate_exact = sum(r["candidateExact"] for r in rows)
    baseline_exact = sum(r["baselineExact"] for r in rows)
    paired = [r for r in rows if r["baselineObserved"]]
    report = dict(**shared, modelSha256=_hash((run / "recognition.onnx").read_bytes()), seed=SEED,
                  learningRate=lr, trainAugmentation="none-ctc-only", changedPretrainedParameterTensors=changed,
                  frozenParameterTensorsUnchanged=len(frozen), trainableParameterTensors=len(before),
                  pretrainedParameterTensorsLoaded=len(model.state_dict()), independentHumanAcceptance=False,
                  evaluationDescription="Photo-disjoint local test; physical meter independence is not guaranteed; no independent human acceptance.",
                  reusedParentTestCount=sum(r["id"] in parent["testIds"] for r in parts["test"]) if parent else 0,
                  reusedParentTestGroups=len({r["group"] for r in parts["test"] if parent and parent["groups"].get(group_hash(r["group"])) == "test"}),
                  device="cpu", paddleVersion=paddle.__version__, selectedEpoch=selected, epochs=epochs,
                  splitCounts={k: len(v) for k, v in parts.items()}, splitGroupCounts={k: len({r["group"] for r in v}) for k, v in parts.items()},
                  testCount=len(rows), candidateExact=candidate_exact, candidateExactRate=candidate_exact / len(rows),
                  baselineExact=baseline_exact, baselineExactRate=baseline_exact / len(rows), baselineObservedCount=len(paired),
                  pairedCandidateExact=sum(r["candidateExact"] for r in paired), pairedBaselineExact=sum(r["baselineExact"] for r in paired),
                  baselineDescription="Client-recorded safeReading; baseline inference not rerun.", parityPassed=True, history=history, rows=rows)
    atomic_json(run / "report.json", report)
    manifest = dict(**shared, characters=chars, alphabet="".join(chars), blankIndex=0,
                    inputShape=INPUT_SHAPE, outputShape=output_shape, inputName="image", outputName="probabilities",
                    inputType="float32", inputNormalization=INPUT_NORMALIZATION,
                    preprocessing="OpenCV IMREAD_COLOR EXIF upright; confirmed ROI floor/ceil min 32x16; " + INPUT_NORMALIZATION,
                    outputType="probabilities", trainAugmentation="none-ctc-only",
                    splits={k: [dict(id=r["id"], metadataSha256=r["metadataSha256"], groupSha256=group_hash(r["group"])) for r in v] for k, v in parts.items()},
                    files={name: _hash((run / name).read_bytes()) for name in ("best.pdparams", "recognition.onnx", "report.json")})
    atomic_json(run / "manifest.json", manifest)
    return report


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Verify prepared local PP-OCR source and CPU environment")
    parser.add_argument("--verify-bundle", required=True, type=Path)
    args = parser.parse_args()
    source, config, chars, base = verify_bundle(args.verify_bundle)
    np, cv2, Image, yaml, paddle, paddle2onnx, onnx, ort, safe = _dependencies()
    paddle.set_device("cpu")
    model = _model(source, config, chars, base, np, yaml, paddle)
    with paddle.no_grad():
        output = model(paddle.zeros(INPUT_SHAPE, dtype="float32")).numpy()
    if list(output.shape) != OUTPUT_SHAPE or not np.isfinite(output).all():
        _fail("PP-OCR preflight returned an incompatible tensor")
    print(json.dumps(dict(pretrainedModel=MODEL, pretrainedSha256=CHECKPOINT_SHA,
                          sourceRevision=REVISION, loadedTensors=len(model.state_dict()),
                          inputShape=INPUT_SHAPE, outputShape=OUTPUT_SHAPE,
                          paddleVersion=paddle.__version__, paddle2onnxVersion=paddle2onnx.__version__)))
