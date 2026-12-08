param([string]$OutputPath)

# Copy only the validated sample directories, never API credentials.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dataset = Join-Path $repo '.tools/ocr-training/dataset'
if (!(Test-Path -LiteralPath $dataset -PathType Container)) { throw 'No OCR training samples yet.' }
if (!$OutputPath) { $OutputPath = Join-Path $repo ('.tools/ocr-training/dataset-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip') }
$output = [IO.Path]::GetFullPath($OutputPath)
if ([IO.Path]::GetExtension($output) -ne '.zip' -or (Test-Path -LiteralPath $output)) { throw 'Choose a new .zip output path.' }
$root = (Resolve-Path -LiteralPath $dataset).Path
for ($part = Get-Item -LiteralPath $root; $part; $part = $part.Parent) {
    if ($part.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected dataset paths are not supported.' }
}
$samples = @(Get-ChildItem -LiteralPath $root -Directory | Where-Object { $_.Name -cmatch '^[0-9a-f]{64}$' })
if ($samples.Count -eq 0) { throw 'No OCR training samples yet.' }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$temporary = $output + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
try {
    $archive = [IO.Compression.ZipFile]::Open($temporary, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($sample in $samples) {
            if ($sample.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected sample path.' }
            $metadata = Get-Item -LiteralPath (Join-Path $sample.FullName 'sample.json')
            $images = @(Get-ChildItem -LiteralPath $sample.FullName -File | Where-Object { $_.Name -in @('image.jpg','image.png') })
            if ($images.Count -ne 1 -or $metadata.Length -gt 32768 -or $images[0].Length -gt 5242880 -or
                (($metadata.Attributes -bor $images[0].Attributes) -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid dataset sample.' }
            $label = Get-Content -Raw -Encoding UTF8 -LiteralPath $metadata.FullName | ConvertFrom-Json
            if ($label.id -cne $sample.Name -or (Get-FileHash -LiteralPath $images[0].FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sample.Name) { throw 'Dataset checksum mismatch.' }
            foreach ($file in @($metadata, $images[0])) {
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, "dataset/$($sample.Name)/$($file.Name)") | Out-Null
            }
        }
    } finally { $archive.Dispose() }
    [IO.File]::Move($temporary, $output)
    Write-Output "Exported $($samples.Count) labeled samples to $output. Keep this archive local and private."
} finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary } }
