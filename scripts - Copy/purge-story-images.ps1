<#
.SYNOPSIS
  Lists or deletes every illustration in the Supabase "story-art" bucket.

.DESCRIPTION
  Run it without -Delete first to see what would be removed. Add -Delete to remove the files.
  This removes illustrations for ALL adventures, including any adventure in progress, so run it
  when no one is playing. Story text is not affected.

  The service role key is a secret. Set it for this PowerShell window only; never save it in a file
  or share it:
    $env:SUPABASE_URL = "https://YOUR-PROJECT.supabase.co"
    $env:SUPABASE_SERVICE_ROLE_KEY = "paste-the-service-role-key"
    .\scripts\purge-story-images.ps1
    .\scripts\purge-story-images.ps1 -Delete
#>
param([switch]$Delete)

$ErrorActionPreference = "Stop"
$baseUrl = $env:SUPABASE_URL
$key = $env:SUPABASE_SERVICE_ROLE_KEY
if (-not $baseUrl -or -not $key) { throw "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first (see the script header)." }
$baseUrl = $baseUrl.TrimEnd("/")
$bucket = "story-art"
$headers = @{ apikey = $key; Authorization = "Bearer $key" }

function Get-StoredFiles([string]$prefix) {
  $offset = 0
  while ($true) {
    $body = @{ prefix = $prefix; limit = 100; offset = $offset } | ConvertTo-Json
    $items = @(Invoke-RestMethod -Method Post -Uri "$baseUrl/storage/v1/object/list/$bucket" -Headers $headers `
      -ContentType "application/json" -Body $body)
    if ($items.Count -eq 0) { break }
    foreach ($item in $items) {
      $path = if ($prefix) { "$prefix/$($item.name)" } else { $item.name }
      if ($null -eq $item.id) { Get-StoredFiles $path } else { $path }
    }
    if ($items.Count -lt 100) { break }
    $offset += 100
  }
}

$files = @(Get-StoredFiles "")
Write-Host "Found $($files.Count) file(s) in the '$bucket' bucket."
if (-not $Delete) {
  Write-Host "Nothing was deleted. Run again with -Delete to remove them."
  return
}

for ($start = 0; $start -lt $files.Count; $start += 100) {
  $batch = @($files[$start..([Math]::Min($start + 99, $files.Count - 1))])
  $body = @{ prefixes = $batch } | ConvertTo-Json
  Invoke-RestMethod -Method Delete -Uri "$baseUrl/storage/v1/object/$bucket" -Headers $headers `
    -ContentType "application/json" -Body $body | Out-Null
  Write-Host "Deleted $([Math]::Min($start + 100, $files.Count)) of $($files.Count)"
}
Write-Host "Done."
