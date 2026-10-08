# Chuck Phase 2 v0.1.7: operator-run ONE synthetic acceptance job.
# Use ONLY while the guarded GitHub acceptance window is active.
# This script cannot enable crawling, AI, or the Cloudflare Worker itself.
# Never paste MI_API_TOKEN into GitHub, chat or screenshot.
$ErrorActionPreference = 'Stop'
$baseUrl = 'https://chph2-mi-api.random-ai010101.workers.dev'
$secure = Read-Host 'MI_API_TOKEN (hidden)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$token = $null
$jobId = $null
$cancelled = $false

try {
  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)

  function Invoke-ChuckMI {
    param(
      [Parameter(Mandatory=$true)][string]$Method,
      [Parameter(Mandatory=$true)][string]$Path,
      $Body = $null,
      [string]$IdempotencyKey = ''
    )
    $headers = @{ Authorization = "Bearer $token" }
    if ($IdempotencyKey) { $headers['Idempotency-Key'] = $IdempotencyKey }
    $parameters = @{
      Uri = "$baseUrl$Path"
      Method = $Method
      Headers = $headers
      ErrorAction = 'Stop'
      UseBasicParsing = $true
    }
    if ($null -ne $Body) {
      $parameters['ContentType'] = 'application/json'
      $parameters['Body'] = ($Body | ConvertTo-Json -Depth 8 -Compress)
    }
    try {
      $response = Invoke-WebRequest @parameters
      $data = if ($response.Content) { $response.Content | ConvertFrom-Json } else { $null }
      return [pscustomobject]@{ Status = [int]$response.StatusCode; Data = $data }
    }
    catch {
      $httpResponse = $_.Exception.Response
      if ($null -eq $httpResponse) {
        throw 'Network request failed without an HTTP response. Stop and inspect your connection.'
      }
      return [pscustomobject]@{ Status = [int]$httpResponse.StatusCode; Data = $null }
    }
  }

  $schema = Invoke-ChuckMI -Method 'GET' -Path '/v1/system/db-status'
  if ($schema.Status -ne 200 -or !$schema.Data.schema.ready -or
      $schema.Data.schema.expected -ne 8 -or
      @($schema.Data.schema.missing).Count -ne 0) {
    throw 'D1 schema acceptance failed. No job has been created.'
  }

  $window = Invoke-ChuckMI -Method 'GET' -Path '/v1/system/acceptance-status'
  if ($window.Status -ne 200 -or $window.Data.acceptance.active -ne $true) {
    throw 'Guarded acceptance window is not active. No job has been created.'
  }

  $idempotencyKey = 'acceptance-' + [Guid]::NewGuid().ToString('N').ToLowerInvariant()
  $body = @{
    market = 'Synthetic Market Acceptance'
    region = 'US Test Region'
    question = 'Does Chuck Phase 2 create and cancel one synthetic market intelligence job?'
    lookbackDays = 1
    maxSources = 1
    signalTypes = @('demand')
  }

  $created = Invoke-ChuckMI -Method 'POST' -Path '/v1/research/jobs' -Body $body -IdempotencyKey $idempotencyKey
  if ($created.Status -ne 201 -or $created.Data.job.state -ne 'planned' -or
      $created.Data.job.plan.collectionEnabled -ne $false -or
      $created.Data.job.plan.analysisEnabled -ne $false -or
      @($created.Data.job.plan.sourceIds).Count -ne 0) {
    throw 'Synthetic job creation was not a bounded planned-only job.'
  }
  $jobId = [string]$created.Data.job.id

  $repeat = Invoke-ChuckMI -Method 'POST' -Path '/v1/research/jobs' -Body $body -IdempotencyKey $idempotencyKey
  if ($repeat.Status -ne 200 -or $repeat.Data.job.id -ne $jobId -or !$repeat.Data.reused) {
    throw 'Idempotency replay verification failed.'
  }

  $different = $body.Clone()
  $different['question'] = 'Does a different synthetic question improperly reuse the idempotency key?'
  $conflict = Invoke-ChuckMI -Method 'POST' -Path '/v1/research/jobs' -Body $different -IdempotencyKey $idempotencyKey
  if ($conflict.Status -ne 409) { throw 'Idempotency conflict guard failed.' }

  $secondKey = 'acceptance-' + [Guid]::NewGuid().ToString('N').ToLowerInvariant()
  $blocked = Invoke-ChuckMI -Method 'POST' -Path '/v1/research/jobs' -Body $body -IdempotencyKey $secondKey
  if ($blocked.Status -ne 429) { throw 'Single-job daily quota enforcement failed.' }

  $read = Invoke-ChuckMI -Method 'GET' -Path "/v1/research/jobs/$jobId"
  $evidence = Invoke-ChuckMI -Method 'GET' -Path "/v1/research/jobs/$jobId/evidence"
  if ($read.Status -ne 200 -or $read.Data.job.state -ne 'planned' -or
      $evidence.Status -ne 200 -or @($evidence.Data.evidence).Count -ne 0) {
    throw 'Job read/evidence invariants failed.'
  }

  $cancel = Invoke-ChuckMI -Method 'POST' -Path "/v1/research/jobs/$jobId/cancel"
  if ($cancel.Status -ne 200 -or $cancel.Data.job.state -ne 'cancelled') {
    throw 'First cancellation failed.'
  }
  $cancelled = $true

  $repeatCancel = Invoke-ChuckMI -Method 'POST' -Path "/v1/research/jobs/$jobId/cancel"
  if ($repeatCancel.Status -ne 200 -or $repeatCancel.Data.job.state -ne 'cancelled') {
    throw 'Cancellation retry failed.'
  }

  $audit = Invoke-ChuckMI -Method 'GET' -Path "/v1/research/jobs/$jobId/audit"
  if ($audit.Status -ne 200) { throw 'Audit read failed.' }
  $plannedEvents = @($audit.Data.events | Where-Object { $_.action -eq 'job_planned' })
  $cancelEvents = @($audit.Data.events | Where-Object { $_.action -eq 'job_cancel_requested' })
  if ($plannedEvents.Count -ne 1 -or $cancelEvents.Count -ne 1) {
    throw 'Expected exactly one planning audit and one cancellation audit.'
  }

  Write-Host 'PASS: authenticated D1; one planned-only job; replay; conflict; one-job quota; reads; cancel; audit.'
  Write-Host "Synthetic Job ID: $jobId"
  Write-Host 'Token: not printed or saved.'
  Write-Host 'IMPORTANT: Confirm that the GitHub workflow re-deploys the API with research creation disabled.'
}
finally {
  # Cancellation remains authorized after the window expires.
  if ($null -ne $jobId -and -not $cancelled -and $null -ne $token) {
    try {
      $clean = Invoke-ChuckMI -Method 'POST' -Path "/v1/research/jobs/$jobId/cancel"
      if ($clean.Status -eq 200) { Write-Host 'Cleanup: existing synthetic job cancellation requested.' }
    } catch {
      Write-Host 'Cleanup could not confirm cancellation; check the Phase 2 job in D1.'
    }
  }
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Variable token,secure,ptr -ErrorAction SilentlyContinue
}
