param([string]$PythonExecutable)

# Local opt-in only. No downloads, DB changes, server startup, or model promotion.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = Join-Path $repo '.tools/ocr-training'
$script = Join-Path $repo 'tools/BHome.OcrSmoke/model_tools/train_lab_meter.py'
$project = Join-Path $repo 'src/backend/BHome.Api/BHome.Api.csproj'
if (-not $PythonExecutable) {
    $existing = Join-Path $repo '.tools/ocr-typed-20261201/worker2/python311/tools/python.exe'
    if (Test-Path -LiteralPath $existing) { $PythonExecutable = $existing }
    else { $PythonExecutable = (Get-Command python -ErrorAction Stop).Source }
}
$PythonExecutable = (Resolve-Path -LiteralPath $PythonExecutable).Path
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw 'Training script not found.' }
& $PythonExecutable -c 'import torch, numpy, PIL, cv2, onnx, onnxruntime'
if ($LASTEXITCODE -ne 0) { throw 'Use an existing Python environment with torch, numpy, Pillow, OpenCV, onnx and onnxruntime. No packages were installed.' }
Write-Output 'Training dependencies available.'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$settings = @{
    'Ocr:LabTraining:Enabled' = 'true'
    'Ocr:LabTraining:Root' = $root
    'Ocr:LabTraining:PythonExecutable' = $PythonExecutable
    'Ocr:LabTraining:ScriptPath' = $script
}
$settings | ConvertTo-Json -Compress | dotnet user-secrets set --project $project | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Local user-secrets configuration failed.' }
Write-Output 'OCR Lab training enabled in local user-secrets. Mechanical electricity requires the separate pinned PP-OCR environment (scripts/Enable-PpOcrMeterFineTune.ps1); the existing Python environment handles the other three profiles. Restart your Development API yourself.'
