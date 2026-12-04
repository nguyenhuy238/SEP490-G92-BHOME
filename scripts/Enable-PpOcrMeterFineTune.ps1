param([switch]$PrepareOnly)

# Windows local Lab opt-in only. This script never reads training images,
# contacts an OCR provider, starts the API, touches DB, or promotes a model.
# Official sources: CPython NuGet package, PaddleOCR Apache-2.0 GitHub repo,
# official English trainable checkpoint linked from the pinned model table.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$base = Join-Path $repo '.tools/ocr-pp-finetune'
$tools = Join-Path $repo 'tools/BHome.OcrSmoke/model_tools'
$adapter = Join-Path $tools 'ppocr_meter_finetune.py'
$requirements = Join-Path $tools 'requirements-ppocr-meter.txt'
$source = Join-Path $base 'PaddleOCR'
$python = Join-Path $base 'python311/tools/python.exe'
$checkpoint = Join-Path $base 'en_PP-OCRv5_mobile_rec_pretrained.pdparams'
$bundle = Join-Path $base 'bundle.json'
$pins = @{
    pretrainedModel = 'en_PP-OCRv5_mobile_rec'
    pretrainedSha256 = 'e25c9536f39791dfbd2f005f7e0fbbc2652d35b79bae999740059d93fec8e950'
    sourceRevision = '95dc316a8490a350c1d1fcf3bc80bf83d4e52450'
    configSha256 = 'cb2aab0f2d29307df0f50cbdb3ec80a235b58ef91b5853c139677d25c77ec04b'
    dictionarySha256 = '8459e5659185f87d62195cb495f2677493bade134182bfb8c54bf21757b28cdf'
}
New-Item -ItemType Directory -Force -Path $base | Out-Null

function Assert-Hash([string]$File, [string]$Expected) {
    if (!(Test-Path -LiteralPath $File -PathType Leaf)) { throw 'Required pinned file is missing.' }
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Expected) {
        throw 'Pinned file SHA-256 mismatch; inspect the local bundle before retrying. No file was trusted.'
    }
}

function Get-PinnedFile([string]$Uri, [string]$File, [string]$Expected) {
    if (!(Test-Path -LiteralPath $File)) {
        $partial = "$File.partial"
        if (Test-Path -LiteralPath $partial) { throw 'A previous partial download exists; inspect it before retrying.' }
        & curl.exe -fSL --retry 2 --max-time 180 $Uri -o $partial
        if ($LASTEXITCODE -ne 0) { throw 'Official artifact download failed.' }
        Assert-Hash $partial $Expected
        Move-Item -LiteralPath $partial -Destination $File
    }
    Assert-Hash $File $Expected
}

$checkpointUrl = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_pretrained_model/en_PP-OCRv5_mobile_rec_pretrained.pdparams'
Get-PinnedFile $checkpointUrl $checkpoint $pins.pretrainedSha256
if (!(Test-Path -LiteralPath $source)) {
    & git -c core.autocrlf=true clone --depth 1 --branch v3.3.2 --filter=blob:none --sparse https://github.com/PaddlePaddle/PaddleOCR.git $source
    if ($LASTEXITCODE -ne 0) { throw 'Pinned PaddleOCR source clone failed.' }
    & git -C $source sparse-checkout set ppocr configs/rec/PP-OCRv5/multi_language
    if ($LASTEXITCODE -ne 0) { throw 'Pinned PaddleOCR sparse checkout failed.' }
}
if ((& git -C $source rev-parse HEAD) -ne $pins.sourceRevision -or $LASTEXITCODE -ne 0) {
    throw 'PaddleOCR source revision mismatch.'
}
Assert-Hash (Join-Path $source 'configs/rec/PP-OCRv5/multi_language/en_PP-OCRv5_mobile_rec.yaml') $pins.configSha256
Assert-Hash (Join-Path $source 'ppocr/utils/dict/ppocrv5_en_dict.txt') $pins.dictionarySha256
Assert-Hash (Join-Path $source 'LICENSE') '8ae60061cdd89d5b70a5d71b2816ecc0da0bee21947688bff4b39928512a45af'

if (!(Test-Path -LiteralPath $python -PathType Leaf)) {
    $archive = Join-Path $base 'python.3.11.9.nupkg'
    Get-PinnedFile 'https://api.nuget.org/v3-flatcontainer/python/3.11.9/python.3.11.9.nupkg' $archive '9283876d58c017e0e846f95b490da3bca0fc0a6ee1134b2870677cfb7eec3c67'
    $destination = Join-Path $base 'python311'
    if (Test-Path -LiteralPath $destination) { throw 'Incomplete isolated Python directory; inspect before retrying.' }
    New-Item -ItemType Directory -Path $destination | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $destination)
}

# Preserve caller environment, avoid user-site packages and any prior Python.
$previousUserSite = $env:PYTHONNOUSERSITE
$previousBytecode = $env:PYTHONDONTWRITEBYTECODE
try {
    $env:PYTHONNOUSERSITE = '1'
    $env:PYTHONDONTWRITEBYTECODE = '1'
    & $python -c 'import sys; assert sys.version_info[:3] == (3,11,9)'
    if ($LASTEXITCODE -ne 0) { throw 'Unexpected isolated Python version.' }
    & $python -m pip install --disable-pip-version-check --no-cache-dir --index-url https://pypi.org/simple --only-binary=:all: -r $requirements
    if ($LASTEXITCODE -ne 0) { throw 'Isolated PP-OCR CPU dependencies could not be installed.' }
    & $python -m pip check
    if ($LASTEXITCODE -ne 0) { throw 'Isolated PP-OCR dependency check failed.' }
    if (!(Test-Path -LiteralPath $bundle)) {
        [IO.File]::WriteAllText($bundle, ($pins | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding($false)))
    }
    & $python $adapter --verify-bundle $bundle
    if ($LASTEXITCODE -ne 0) { throw 'Pinned PP-OCR source, checkpoint, architecture or exporter preflight failed. Lab configuration unchanged.' }
} finally {
    $env:PYTHONNOUSERSITE = $previousUserSite
    $env:PYTHONDONTWRITEBYTECODE = $previousBytecode
}

Write-Output "Verified local PP-OCR interpreter: $python"
Write-Output "Verified pinned PP-OCR bundle: $bundle"
if ($PrepareOnly) { return }

# Only after all verification passes. Does not modify application config files.
# Other OCR profiles keep their existing independent training interpreter.
$project = Join-Path $repo 'src/backend/BHome.Api/BHome.Api.csproj'
$settings = @{
    'Ocr:LabTraining:PpOcrPythonExecutable' = $python
    'Ocr:LabTraining:PpOcrBundle' = $bundle
}
$settings | ConvertTo-Json -Compress | dotnet user-secrets set --project $project | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Local PP-OCR user-secrets configuration failed.' }
Write-Output 'Local PP-OCR Lab prerequisites configured. Existing Lab enablement and API runtime are unchanged.'
