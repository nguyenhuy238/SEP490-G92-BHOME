param([string]$Filter = 'FullyQualifiedName~Phase2Native|FullyQualifiedName~HoldingCancellationTests|FullyQualifiedName~ApprovedHoldingLocksRoomChargesUntilCancelledButDoesNotLockLocationOffers|FullyQualifiedName~SuccessorsAcrossRoomAndLocationScopesPreserveExactHoldingReferencesAndSelectNewOffers')
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$containerName = 'bhome-holding-phase2-' + [Guid]::NewGuid().ToString('N')
$testPassword = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
$previousAdmin = $env:BHOME_COMPACT24_TEST_ADMIN
try {
    $containerId = & docker run --rm -d --name $containerName -e "POSTGRES_PASSWORD=$testPassword" -p '127.0.0.1::5432' postgres:16-alpine
    if ($LASTEXITCODE -ne 0) { throw 'Cannot start disposable PostgreSQL.' }
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        & docker exec $containerName pg_isready -U postgres *> $null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }
    if ($LASTEXITCODE -ne 0) { throw 'Disposable PostgreSQL did not become ready.' }
    $binding = & docker port $containerName 5432/tcp
    if ($binding -notmatch '^127\.0\.0\.1:(\d+)$') { throw 'Expected an isolated loopback binding.' }
    $env:BHOME_COMPACT24_TEST_ADMIN = "Host=127.0.0.1;Port=$($Matches[1]);Database=postgres;Username=postgres;Password=$testPassword;Include Error Detail=false"
    $testOutput = Join-Path ([IO.Path]::GetTempPath()) 'bhome-holding-phase2-native-build/'
    $testProject = Join-Path $repoRoot 'tests/backend/BHome.IntegrationTests/BHome.IntegrationTests.csproj'
    & dotnet build $testProject --no-restore -t:Rebuild "-p:OutputPath=$testOutput" -p:UseAppHost=false
    if ($LASTEXITCODE -ne 0) { throw 'Native test build failed.' }
    & dotnet test $testProject --no-build --no-restore "-p:OutputPath=$testOutput" -p:UseAppHost=false --filter $Filter --logger 'trx;LogFileName=native.trx' --results-directory (Join-Path $PSScriptRoot 'test-results')
    $testExit = $LASTEXITCODE
} finally {
    $env:BHOME_COMPACT24_TEST_ADMIN = $previousAdmin
    # The exact unique container created above is the only cleanup target.
    & docker stop $containerName *> $null
}
exit $testExit
