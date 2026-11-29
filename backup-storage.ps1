param()

$ErrorActionPreference = "Stop"

function Get-DotEnvValue {
    param([string]$Name)

    $line = Get-Content -LiteralPath ".env.local" |
        Where-Object { $_ -match "^\s*$Name\s*=" } |
        Select-Object -First 1

    if (-not $line) {
        throw "Missing $Name in .env.local"
    }

    $value = $line.Substring($line.IndexOf("=") + 1).Trim()
    if ($value.Length -ge 2) {
        if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
            $value = $value.Substring(1, $value.Length - 2)
        }
    }
    return $value
}

function Get-EncodedPath {
    param([string]$Path)

    if ([string]::IsNullOrEmpty($Path)) {
        return ""
    }
    return (($Path -split "/") | ForEach-Object { [uri]::EscapeDataString($_) }) -join "/"
}

$ProjectUrl = (Get-DotEnvValue "NEXT_PUBLIC_SUPABASE_URL").TrimEnd("/")
$ApiKey = Get-DotEnvValue "SUPABASE_SERVICE_ROLE_KEY"
if (-not $ApiKey) {
    $ApiKey = Get-DotEnvValue "SUPABASE_SECRET_KEY"
}
$BackupDir = "G:\CINEWOOD_BACKUP\storage"

$Headers = @{
    "apikey"        = $ApiKey
    "Authorization" = "Bearer $ApiKey"
}

$script:fileCount = 0
$script:errorCount = 0

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

function Save-Prefix {
    param(
        [string]$Bucket,
        [string]$Prefix,
        [string]$LocalDir
    )

    $offset = 0
    $limit = 1000
    $encodedBucket = [uri]::EscapeDataString($Bucket)

    while ($true) {
        $body = @{
            prefix  = $Prefix
            limit   = $limit
            offset  = $offset
            sortBy  = @{
                column = "name"
                order  = "asc"
            }
        } | ConvertTo-Json -Depth 5

        $items = @(Invoke-RestMethod `
            -Uri "$ProjectUrl/storage/v1/object/list/$encodedBucket" `
            -Method Post `
            -Headers $Headers `
            -ContentType "application/json" `
            -Body $body `
            -TimeoutSec 120)

        if ($items.Count -eq 0) {
            break
        }

        foreach ($item in $items) {
            $name = [string]$item.name
            if ([string]::IsNullOrEmpty($name)) {
                continue
            }

            $relativePath = if ($Prefix) { "$Prefix/$name" } else { $name }

            if ($null -eq $item.id -and $null -eq $item.metadata) {
                $childDir = Join-Path $LocalDir $name
                New-Item -ItemType Directory -Force -Path $childDir | Out-Null
                Save-Prefix -Bucket $Bucket -Prefix $relativePath -LocalDir $childDir
                continue
            }

            $localPath = Join-Path $LocalDir $name
            $parentDir = Split-Path -Path $localPath -Parent
            if ($parentDir) {
                New-Item -ItemType Directory -Force -Path $parentDir | Out-Null
            }

            $encodedPath = Get-EncodedPath $relativePath
            $downloadUrl = "$ProjectUrl/storage/v1/object/authenticated/$encodedBucket/$encodedPath"

            try {
                Invoke-WebRequest `
                    -Uri $downloadUrl `
                    -Headers $Headers `
                    -OutFile $localPath `
                    -TimeoutSec 120 `
                    -UseBasicParsing | Out-Null

                $script:fileCount++
                Write-Host "Downloaded: $relativePath" -ForegroundColor Green
            }
            catch {
                $script:errorCount++
                Write-Warning "Failed: $relativePath - $($_.Exception.Message)"
            }
        }

        if ($items.Count -lt $limit) {
            break
        }
        $offset += $items.Count
    }
}

$buckets = @(Invoke-RestMethod `
    -Uri "$ProjectUrl/storage/v1/bucket" `
    -Headers $Headers `
    -TimeoutSec 120)

foreach ($bucket in $buckets) {
    $bucketName = [string]$bucket.name
    if ([string]::IsNullOrEmpty($bucketName)) {
        continue
    }

    Write-Host "`nBacking up bucket: $bucketName" -ForegroundColor Cyan
    $bucketDir = Join-Path $BackupDir $bucketName
    New-Item -ItemType Directory -Force -Path $bucketDir | Out-Null

    Save-Prefix -Bucket $bucketName -Prefix "" -LocalDir $bucketDir
}

Write-Host "`nStorage backup finished: $BackupDir" -ForegroundColor Green
Write-Host "Files downloaded: $script:fileCount" -ForegroundColor Green
Write-Host "Failures: $script:errorCount" -ForegroundColor Green
