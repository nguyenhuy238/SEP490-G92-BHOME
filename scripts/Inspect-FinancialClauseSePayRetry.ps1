$ErrorActionPreference = 'Stop'
$profileValues = @{}
Get-Content (Join-Path $PSScriptRoot '../.env') -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^([^#=]+)=(.*)$') { $profileValues[$Matches[1]] = $Matches[2].Trim('"') }
}
$base = $profileValues['SePay__ApiBaseUrl'].TrimEnd('/')
if ($base -ne 'https://userapi-sandbox.sepay.vn/v2') { throw 'Only the existing SePay Sandbox endpoint is permitted.' }
# Provider GET and PostgreSQL READ ONLY only. Raw transaction values stay in local memory.
$sql = @'
BEGIN READ ONLY;
SELECT jsonb_agg(task_data->'transaction')::text FROM operational_tasks WHERE task_data->>'recordType'='SePayEventV1' AND task_data->>'mode'='Test';
ROLLBACK;
'@
$raw = $sql | docker exec -i bhome-dev-postgres-1 psql -X -U $profileValues['POSTGRES_USER'] -d $profileValues['POSTGRES_DB'] -t -A
if ($LASTEXITCODE -ne 0) { throw 'Read-only diagnostic query failed.' }
$stored = ($raw | Where-Object { $_.StartsWith('[') }) | ConvertFrom-Json
$page = Invoke-RestMethod -Uri ($base + '/transactions?per_page=100&transaction_date_sort=asc&timestamp_format=iso8601&page=1') -Headers @{ Authorization = 'Bearer ' + $profileValues['SePay__ApiToken'] } -Method Get
$differences = @(); $matched = 0
foreach ($item in $page.data) {
    $previous = @($stored | Where-Object { $_.id -eq $item.id -and $_.gateway -eq $item.bank_brand_name -and $_.accountNumber -eq $item.account_number })
    foreach ($event in $previous) {
        $matched++
        $projected = @{ id=[string]$item.id; gateway=$item.bank_brand_name; transactionDate=$item.transaction_date; accountNumber=$item.account_number; subAccount=$item.va; code=$item.code; content=$item.transaction_content; transferType=$(if ([decimal]$item.amount_in -gt 0) {'in'} else {'out'}); transferAmount=([decimal]$item.amount_in + [decimal]$item.amount_out); referenceCode=$item.reference_number; description=$null; accumulated=$item.accumulated }
        $fields = @($projected.Keys | Where-Object {
            $key=$_; $left=$event.$key; $right=$projected[$key]
            if ($null -eq $left -or $null -eq $right) { return ($null -eq $left) -ne ($null -eq $right) }
            return [string]$left -cne [string]$right
        } | Sort-Object)
        if ($fields.Count) { $differences += ,$fields }
    }
}
$result = [ordered]@{ operation='GET sandbox + BEGIN READ ONLY/ROLLBACK'; providerStatus=$page.status; providerRows=@($page.data).Count; matchedStoredEvents=$matched; strictRecordMismatchCount=$differences.Count; mismatchFieldSets=$differences; rawValuesPersisted=$false; databaseWrites=$false; providerMutation=$false }
$output = Join-Path $PSScriptRoot '../docs/contract-template-hardening/conditional-financial-clause/final-acceptance'
New-Item -ItemType Directory -Force -Path $output | Out-Null
$result | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 (Join-Path $output 'sepay-readonly-diagnostic.json')
$result | ConvertTo-Json -Depth 8
