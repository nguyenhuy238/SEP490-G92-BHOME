using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using BHome.Api.Controllers.Development;
using BHome.Application.Ocr;
using Microsoft.ML.OnnxRuntime.Tensors;
using OpenCvSharp;

namespace BHome.IntegrationTests.Ocr;

[CollectionDefinition("Isolated PP candidate", DisableParallelization = true)]
public sealed class IsolatedPpCandidateCollection { }

[Collection("Isolated PP candidate")]
public sealed class MeterTrainingPpCandidateTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "bhome-pp-candidate-test-" + Guid.NewGuid().ToString("N"));

    // Gzipped exact 436-line official dictionary from the pinned PaddleOCR
    // revision (Apache-2.0), no user samples or learned weights. This fixture
    // tests class ordering and SHA validation without network/model downloads.
    private const string DictionaryFixture = "H4sIAAAAAAACCh2U15IbVRRF30/V/ghyzjnnnHPOOeccqhHTmivZA4gwHsAtko1tGLBxgBkbmyqdKh6vfoHyD9ifwF56OLvU6u5719n73D5ZcYriVMVpitMVZyjOVJylOFtxjuISxaWKyxSXK65QXKm4SnG14hrFtYrrFNcrblDcqLhJcbPiFsWtitsUtyvuUNypuEtxt+Iexb2KRxSPKh5TPK54QvGk4inF04pnFM8qnlM8r3hB8aLiJcXLilcUrypeU7yueEPxpuItxduKdxTvKg5RHKo4THG44gjFkYqjFEcrjlEcqzhOcbziBMWJipMU5yrOU5yvuEBxoeIixcWK+xT3Kx5QPKR4WPGe4n3FB4oHFR8qJltcvyv2zw2QReRnZPbfj5bSt6z/AvkSWYcsIV9ZlkbI55Z1n1oWf0F+5fJvfv3Jr8ay7FUmG1xefLLJtdnlhyd+drLs2ura5tru2uHa6drl8gqTFdeqa7drj8tLT/a69rn+USRIzWcINA00DawNhA09NbNHoG6+Rr5BvkXWIx0yRr5Dvkd+QH5CNiCY0mxCtiE7kV0ILTZ/ISvIKrIb2YPgQrMX2YeXoPVYr8fyPR7ucbfHej33MsHyHoZ468lGX7TQtDzecq8FqWWJdnYXrhaudjOyBSGElhBaWNs/kO3IDoStWtBb0FvQW9BbaFrQW9DHxDb+COkhHyNzSIswFeN5pCBMz3iIrEHWIgvIJwijMSagMQGNcWHMRHUQdBB0EHQQdBB0EHSY12FPh3md7dk/wo0RboxwY4QbI9wY4cYIN0a4McKNEW702bLPln227DMTfVj6jMg8N+a5nOey0HSh1UKrBa8KXhVGpDAihUULFhd8KfhclpHfEM5N2YrgfWHzQvuFkSuMXGHkCqEUQimEUjCiYESh6cLMFmZ2gLsDmh7Q9IBWB7Q6ZPMhpMPZJQ4NcWiR5wr/FUfx7+wwsE/jfdLtpSNNv5x+N91kOs50mukw07ulo0wnmX47nWM6xnSK6S7SRqVbSq+adjPtWdrQNG/6dKUPV7rRdJ/pNtOupU1LN5DmSmeWjizdRhoxnVc6rnRaaV/TtqYNTfuZtjPtZtrMtJdpx9KNJH04l3QsadvSk5MenPTcpMcmbWB6aNKOpA2p5q3mreat5q3mreattreauZq5mrmauZq5mrmaufpTUM1dzV3NXM1czVzNXM1czVzNXM1VzVXNVc1VzVXNVZ1mNVs1WzVbNVs1WzVbNVs129R5TJ3H1FlMncnUeUydx9R5TJ3H1HlMZx9mpmyOOVrLhC5wRha80cGOY3Cw4/v838bZN8qIB1a8x4FVZqDB8dlcMfeFj98abzDxX5PZCHImCl+9wpCV2fBwsuY4RUve53/d5TDGPAcAAA==";
    // Synthetic ONNX graph: Constant probabilities with blank-separated
    // 00123Q, shape [1,40,438], unused image input [1,3,48,320].
    // This is deliberately NOT an OCR accuracy fixture.
    private const string ModelFixture = "H4sIAAAAAAACCu3VMUoDUQBF0Uwygc+HQDIitiIWIZW1jaCdS7CRGTPKh5iEZCKWLkUY15A6G7C2cCOWBnEV4Rx43etvCJdfH3n8afNisFwtqrJKs9Sken0WbhbzdVPOm8l3m8f+Sznb1JPPNg9ZGIdtb5jd7tq88+ftqgMAB0HTANA2ANA0ANA3ANAzANA4ALQMAHQOAHQMADQUAK0BAF0DAF0DAF0DAF0DQNcAQNcAQNcAQNcAQNcA0DUA0DUA0DUA0DUAdA0AdA0AdA0AdA0AdA0AXQMAXQMAXQMAXQMAXQNA1wBA1wBA1wBA1wBA1wA4TO9ZXoweyvk0Tcumvn9Mr81mVd+dxn56Lp/q4iQeh6wYxW7I9uvtdxF7YdetzuNguVpUZZVmqUn1ujiKo/1z8P8c71/b3nUeO8PRL3TstMpjEgEA";

    private static byte[] Expand(string fixture)
    {
        using var compressed = new MemoryStream(Convert.FromBase64String(fixture));
        using var gzip = new GZipStream(compressed, CompressionMode.Decompress);
        using var result = new MemoryStream();
        gzip.CopyTo(result);
        return result.ToArray();
    }

    private static string Hash(byte[] data) => Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();

    [Fact]
    public void PpTensorUsesBgrFixedHeightCeilingWidthAndNormalizedZeroPadding()
    {
        // 65 x 48 leaves a precise right pad; no RGB swap or gray conversion.
        using var crop = new Mat(48, 65, MatType.CV_8UC3, new Scalar(0, 128, 255));
        var tensor = MeterTrainingCandidate.PreparePpInput(crop);
        Assert.Equal(new[] { 1, 3, 48, 320 }, tensor.Dimensions.ToArray());
        Assert.Equal(-1f, tensor[0, 0, 47, 64]);
        Assert.Equal((128f / 255f - .5f) / .5f, tensor[0, 1, 47, 64]);
        Assert.Equal(1f, tensor[0, 2, 47, 64]);
        Assert.All(Enumerable.Range(0, 3), c => Assert.Equal(0f, tensor[0, c, 47, 65]));
        using var proportional = new Mat(37, 65, MatType.CV_8UC3, Scalar.White);
        var resized = MeterTrainingCandidate.PreparePpInput(proportional);
        Assert.Equal(1f, resized[0, 0, 0, 84]);
        Assert.Equal(0f, resized[0, 0, 0, 85]);
    }

    [Fact]
    public void FullCtcDecodeDoesNotDeleteLettersOrMergeBlankSeparatedZeros()
    {
        var logits = new DenseTensor<float>(new[] { 1, 6, 4 });
        foreach (var (index, cls) in new[] { (0, 1), (1, 1), (2, 0), (3, 1), (4, 2), (5, 3) })
            logits[0, index, cls] = 1f;
        Assert.Equal("00Q ", MeterTrainingCandidate.DecodePp(logits, ["0", "Q", " "]));
        logits[0, 0, 3] = float.NaN;
        Assert.Throws<OcrInputException>(() => MeterTrainingCandidate.DecodePp(logits, ["0", "Q", " "]));
    }

    [Fact]
    public async Task PpCandidateRequiresPinnedManifestReportCheckpointAndDictionary()
    {
        const string id = "0123456789abcdef0123456789abcdef";
        var directory = Path.Combine(root, "runs", id);
        Directory.CreateDirectory(directory);
        var model = Path.Combine(directory, "recognition.onnx");
        var checkpoint = Path.Combine(directory, "best.pdparams");
        var reportPath = Path.Combine(directory, "report.json");
        var manifestPath = Path.Combine(directory, "manifest.json");
        var modelBytes = Expand(ModelFixture);
        var checkpointBytes = Encoding.UTF8.GetBytes("synthetic checkpoint bytes; not trained weights");
        File.WriteAllBytes(model, modelBytes);
        File.WriteAllBytes(checkpoint, checkpointBytes);
        var dictionary = Expand(DictionaryFixture);
        Assert.Equal(MeterTrainingCandidate.PpDictionarySha256, Hash(dictionary));
        var characters = Encoding.UTF8.GetString(dictionary).Split("\r\n", StringSplitOptions.RemoveEmptyEntries).Append(" ").ToArray();
        var report = JsonSerializer.SerializeToElement(new
        {
            architecture = MeterTrainingCandidate.PpArchitecture,
            profile = "mechanical-electricity",
            runId = id,
            labelFormat = "six-visible-digits-v1",
            runtimeEnabled = false,
            parityPassed = true,
            modelSha256 = Hash(modelBytes),
            pretrainedModel = MeterTrainingCandidate.PpPretrainedModel,
            pretrainedSha256 = MeterTrainingCandidate.PpPretrainedSha256,
            sourceRevision = MeterTrainingCandidate.PpSourceRevision,
            configSha256 = MeterTrainingCandidate.PpConfigSha256,
            dictionarySha256 = MeterTrainingCandidate.PpDictionarySha256,
            checkpointFormat = "safetensors-numpy-v1"
        });
        File.WriteAllText(reportPath, report.GetRawText());
        var manifest = JsonSerializer.SerializeToNode(new
        {
            architecture = MeterTrainingCandidate.PpArchitecture,
            profile = "mechanical-electricity",
            runId = id,
            labelFormat = "six-visible-digits-v1",
            runtimeEnabled = false,
            pretrainedModel = MeterTrainingCandidate.PpPretrainedModel,
            pretrainedSha256 = MeterTrainingCandidate.PpPretrainedSha256,
            sourceRevision = MeterTrainingCandidate.PpSourceRevision,
            configSha256 = MeterTrainingCandidate.PpConfigSha256,
            dictionarySha256 = MeterTrainingCandidate.PpDictionarySha256,
            checkpointFormat = "safetensors-numpy-v1",
            inputNormalization = MeterTrainingCandidate.PpInputNormalization,
            blankIndex = 0,
            characters,
            inputType = "float32",
            inputName = "image",
            outputName = "probabilities",
            alphabet = string.Concat(characters),
            outputType = "probabilities",
            inputShape = new[] { 1, 3, 48, 320 },
            outputShape = new[] { 1, 40, 438 },
            files = new Dictionary<string, string>
            {
                ["recognition.onnx"] = Hash(modelBytes),
                ["best.pdparams"] = Hash(checkpointBytes),
                ["report.json"] = Hash(File.ReadAllBytes(reportPath))
            }
        })!;
        string Publish()
        {
            File.WriteAllText(manifestPath, manifest.ToJsonString());
            return Hash(File.ReadAllBytes(manifestPath));
        }
        var anchor = Publish();
        using var image = new Mat(80, 160, MatType.CV_8UC3, new Scalar(5, 55, 200));
        var bytes = image.ImEncode(".png");
        Task<string> Predict(string sha, JsonElement? selectedReport = null) => MeterTrainingCandidate.Predict(model,
            Hash(modelBytes), bytes, new(.25, .25, .5, .5), default, selectedReport ?? report, sha);

        // Raw non-digit Q must survive inference; caller performs format checks.
        Assert.Equal("00123Q", await Predict(anchor));
        Assert.Equal("training_candidate_checksum_mismatch", (await Assert.ThrowsAsync<OcrInputException>(() =>
            Predict(new string('0', 64)))).Code);
        File.AppendAllText(checkpoint, "tampered");
        Assert.Equal("training_candidate_checksum_mismatch", (await Assert.ThrowsAsync<OcrInputException>(() => Predict(anchor))).Code);
        File.WriteAllBytes(checkpoint, checkpointBytes);
        File.AppendAllText(reportPath, " ");
        Assert.Equal("training_candidate_checksum_mismatch", (await Assert.ThrowsAsync<OcrInputException>(() => Predict(anchor))).Code);
        File.WriteAllText(reportPath, report.GetRawText());
        var badReport = JsonNode.Parse(report.GetRawText())!;
        badReport["parityPassed"] = false;
        Assert.Equal("training_candidate_invalid_model", (await Assert.ThrowsAsync<OcrInputException>(() =>
            Predict(anchor, JsonSerializer.SerializeToElement(badReport)))).Code);
        var reordered = characters.ToArray();
        (reordered[0], reordered[1]) = (reordered[1], reordered[0]);
        manifest["characters"] = JsonSerializer.SerializeToNode(reordered);
        manifest["alphabet"] = string.Concat(reordered);
        Assert.Equal("training_candidate_invalid_model", (await Assert.ThrowsAsync<OcrInputException>(() => Predict(Publish()))).Code);
    }

    public void Dispose()
    {
        if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
    }
}
