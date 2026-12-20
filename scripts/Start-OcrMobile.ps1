param([string]$LanIp, [switch]$SkipDatabase, [string]$EnvironmentFile = '.env')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Use-LocalTools.ps1')
if (Get-NetTCPConnection -State Listen -LocalPort 7240,5240 -ErrorAction SilentlyContinue) {
    throw 'An API is already using port 7240 or 5240. Use the running Visual Studio API, or stop it before starting this standalone launcher. Prepare-OcrMobile.ps1 configures Visual Studio without starting another API.'
}
& (Join-Path $PSScriptRoot 'Prepare-OcrMobile.ps1') -LanIp $LanIp -SkipDatabase:$SkipDatabase -EnvironmentFile $EnvironmentFile
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot '../.tools/ocr-models/recognition.onnx'))) { throw 'Run scripts/Get-OcrModels.ps1 first.' }
$env:ASPNETCORE_URLS = 'https://0.0.0.0:7240;http://0.0.0.0:5240'
$env:ASPNETCORE_ENVIRONMENT = 'Development'
# --no-launch-profile ensures the localhost-only launchSettings URL does not override the LAN binding.
$repo = Split-Path -Parent $PSScriptRoot
# Network/TLS configuration must remain reloadable through Development user-secrets.
# Environment overrides would freeze the old AllowedHosts/certificate after switching Wi-Fi.
Get-ChildItem Env: | Where-Object { $_.Name -match '^(Kestrel__|MobileDevelopment__|AllowedHosts$)' } |
    ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process') }
$configurationPath = if ([IO.Path]::IsPathRooted($EnvironmentFile)) { $EnvironmentFile } else { Join-Path $repo $EnvironmentFile }
$env:BHOME_ENV_FILE = [IO.Path]::GetFullPath($configurationPath)
foreach ($line in Get-Content -LiteralPath $configurationPath) {
    # Email transport is configured independently in the API's Development User Secrets.
    # This import has higher precedence than User Secrets: loading Email__* from the
    # shared .env here would turn an explicitly configured Gmail SMTP back into Mailpit.
    if ($line -match '^((ConnectionStrings|Jwt|Sessions|AuthRateLimit|AuthWeb|AuthenticationEmail|ObjectStorage|Jobs|Cors|BankIntegration|SePay|NotificationIntegration|NotificationChannels|OwnerSetup|ElectronicContractIntegration|Ocr|IdentityProtection|Capture|Api|MainDraft|DevelopmentDatabase|DigitalSigning|AnonymousSigning|HoldingTesting)__[^=]+)=(.*)$') {
        if ($Matches[1] -eq 'AnonymousSigning__OtpHmacKey' -and [string]::IsNullOrWhiteSpace($Matches[3])) { continue }
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[3], 'Process')
    }
}
Push-Location $repo
# Keep the standalone mobile build separate from Visual Studio and backend tests.
# Concurrent builds of the default obj/bin can lock apphost.exe (MSB4018).
$artifactsPath = Join-Path $repo '.tools/mobile-api-artifacts'
try {
    dotnet build src/backend/BHome.Api/BHome.Api.csproj --configuration Debug --artifacts-path $artifactsPath -p:UseAppHost=false
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    # .NET 8 dotnet run can still resolve its executable from the default bin
    # directory with --artifacts-path. Launch the isolated DLL explicitly.
    $apiDll = Join-Path $artifactsPath 'bin/BHome.Api/debug/BHome.Api.dll'
    if (-not (Test-Path -LiteralPath $apiDll)) { throw "Mobile API build output missing: $apiDll" }
    # Retain dotnet run's project working directory for configuration/content.
    Push-Location (Join-Path $repo 'src/backend/BHome.Api')
    try { dotnet $apiDll; exit $LASTEXITCODE }
    finally { Pop-Location }
}
finally { Pop-Location }
