# Resume existing Development services before the mobile API starts.
param([string]$EnvironmentFile = '.env')

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$profile = if ([IO.Path]::IsPathRooted($EnvironmentFile)) { $EnvironmentFile } else { Join-Path $repo $EnvironmentFile }
if (-not (Test-Path -LiteralPath $profile)) { throw 'Selected environment file is missing.' }
$settings = @{}
foreach ($line in [IO.File]::ReadAllLines($profile)) {
    if ($line -match '^\s*([^#=\s]+)\s*=(.*)$') { $settings[$Matches[1]] = $Matches[2].Trim().Trim([char]34, [char]39) }
}
foreach ($environment in @($settings['ASPNETCORE_ENVIRONMENT'], $settings['DOTNET_ENVIRONMENT'], $env:ASPNETCORE_ENVIRONMENT, $env:DOTNET_ENVIRONMENT)) {
    if ($environment -and $environment -ne 'Development') { throw 'Local dependency recovery is only allowed in Development.' }
}

$services = @()
if ($settings['ConnectionStrings__Database']) {
    Add-Type -AssemblyName System.Data
    $database = New-Object System.Data.Common.DbConnectionStringBuilder
    try { $database.set_ConnectionString($settings['ConnectionStrings__Database']) }
    catch { throw 'Invalid database connection configuration; no local service was changed.' }
    $databaseHost = if ($database.ContainsKey('Host')) { [string]$database.get_Item('Host') } else { '' }
    $databasePort = if ($database.ContainsKey('Port')) { [int]$database.get_Item('Port') } else { 5432 }
    $composePort = if ($settings['POSTGRES_PORT']) { [int]$settings['POSTGRES_PORT'] } else { 5432 }
    if ($databaseHost -in @('localhost', '127.0.0.1', '::1') -and $databasePort -eq $composePort) { $services += 'postgres' }
}
$storagePort = if ($settings['MINIO_API_PORT']) { [int]$settings['MINIO_API_PORT'] } else { 9000 }
$storageAddress = $null
if ($settings['ObjectStorage__UseSsl'] -ne 'true' -and
    [Uri]::TryCreate(('http://' + $settings['ObjectStorage__Endpoint']), [UriKind]::Absolute, [ref]$storageAddress) -and
    $storageAddress.IsLoopback -and -not $storageAddress.UserInfo -and $storageAddress.Port -eq $storagePort) {
    $services += 'minio'
}
if ($services.Count -eq 0) { return }
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker is required to resume the configured local services.' }

# Compose start uses existing containers and volumes; it cannot initialize, rebuild,
# recreate or reset a database. Remote/custom-port services are left to their launcher.
$composeArguments = @('compose', '--project-directory', $repo, '--env-file', $profile, '-f', (Join-Path $repo 'docker-compose.yml'))
$existingServices = @()
foreach ($service in $services) {
    $previousPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $container = & docker @composeArguments ps --all --quiet $service 2>$null
        $lookupCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previousPreference }
    if ($lookupCode -ne 0) { throw 'Cannot query local Docker services. Check that Docker Desktop is running.' }
    if ($container) { $existingServices += $service; continue }
    $servicePort = if ($service -eq 'postgres') { $databasePort } else { $storagePort }
    if (-not (Get-NetTCPConnection -State Listen -LocalPort $servicePort -ErrorAction SilentlyContinue)) {
        throw "Local $service is unavailable and has no existing Compose container. Complete the repository local-service setup first."
    }
}
if ($existingServices.Count -eq 0) { return }
Write-Output ('Resuming local services and waiting for health: ' + ($existingServices -join ', '))
$previousPreference = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    & docker @composeArguments start --wait --wait-timeout 60 @existingServices *> $null
    $startCode = $LASTEXITCODE
} finally { $ErrorActionPreference = $previousPreference }
if ($startCode -ne 0) { throw 'Local services did not become healthy. Check Docker service health and port conflicts before starting the API.' }
Write-Output 'Local dependencies are healthy; existing data and files were preserved.'
