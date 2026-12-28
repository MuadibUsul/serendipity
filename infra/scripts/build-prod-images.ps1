#Requires -Version 5.1
<#
.SYNOPSIS
  Builds all Serendipity production container images locally for linux/amd64 and packages
  them into a compressed docker-save archive for zero-build deployment to the ~4 GB RAM VPS.

.DESCRIPTION
  CRITICAL DEPLOYMENT RULE:
    NEVER run `docker build`, `docker compose build`, `npm ci`, or `npm run build` on the remote VPS.
    Run this script on your local development machine, upload the resulting `.tar.gz` + `.sha256`
    to the VPS, and execute `infra/scripts/deploy-prebuilt-remote.sh` on the VPS.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/build-prod-images.ps1 -ImageTag v1.0.0
  powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/build-prod-images.ps1 -ImageTag v1.0.0 -UploadTo deploy@vps.example.com:/opt/serendipity/releases
#>
[CmdletBinding()]
param(
  [string]$ImagePrefix = "serendipity",
  [string]$ImageTag = "",
  [string]$PostgresTag = "17",
  [string]$OutputDir = "infra/dist",
  [bool]$IncludePostgres = $true,
  [switch]$SkipArchive,
  [string]$UploadTo = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Push-Location $RepoRoot

try {
  if ([string]::IsNullOrWhiteSpace($ImageTag)) {
    try {
      $gitSha = (& git rev-parse --short=12 HEAD 2>$null)
      if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($gitSha)) {
        $ImageTag = $gitSha.Trim()
      } else {
        $ImageTag = "latest"
      }
    } catch {
      $ImageTag = "latest"
    }
  }

  Write-Host "==> Checking local Docker daemon..." -ForegroundColor Cyan
  $null = & docker version --format "{{.Server.Version}}" 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Docker daemon is not running locally. Start Docker Desktop (Linux containers) before building production images."
  }

  $targets = @(
    @{
      Name       = "migrate"
      Image      = "${ImagePrefix}-migrate:${ImageTag}"
      Latest     = "${ImagePrefix}-migrate:latest"
      Dockerfile = "infra/docker/migrate.Dockerfile"
      Context    = "."
    },
    @{
      Name       = "api"
      Image      = "${ImagePrefix}-api:${ImageTag}"
      Latest     = "${ImagePrefix}-api:latest"
      Dockerfile = "infra/docker/api.Dockerfile"
      Context    = "."
    },
    @{
      Name       = "worker"
      Image      = "${ImagePrefix}-worker:${ImageTag}"
      Latest     = "${ImagePrefix}-worker:latest"
      Dockerfile = "infra/docker/worker.Dockerfile"
      Context    = "."
    },
    @{
      Name       = "admin"
      Image      = "${ImagePrefix}-admin:${ImageTag}"
      Latest     = "${ImagePrefix}-admin:latest"
      Dockerfile = "infra/docker/admin.Dockerfile"
      Context    = "."
    },
    @{
      Name       = "website"
      Image      = "${ImagePrefix}-website:${ImageTag}"
      Latest     = "${ImagePrefix}-website:latest"
      Dockerfile = "infra/docker/website.Dockerfile"
      Context    = "."
    }
  )

  if ($IncludePostgres) {
    $targets = @(
      @{
        Name       = "postgres"
        Image      = "${ImagePrefix}-postgres:${PostgresTag}"
        Latest     = ""
        Dockerfile = "infra/docker/postgres/Dockerfile"
        Context    = "infra/docker/postgres"
      }
    ) + $targets
  }

  $builtImages = New-Object System.Collections.Generic.List[string]

  foreach ($t in $targets) {
    Write-Host "==> Building [$($t.Name)] -> $($t.Image) (linux/amd64)..." -ForegroundColor Cyan
    $buildArgs = @(
      "build",
      "--platform", "linux/amd64",
      "--pull",
      "-f", $t.Dockerfile,
      "-t", $t.Image
    )
    if (-not [string]::IsNullOrWhiteSpace($t.Latest) -and $t.Image -ne $t.Latest) {
      $buildArgs += @("-t", $t.Latest)
    }
    $buildArgs += $t.Context

    & docker @buildArgs
    if ($LASTEXITCODE -ne 0) {
      throw "Failed building $($t.Image) from $($t.Dockerfile)"
    }

    $platform = (& docker image inspect --format "{{.Os}}/{{.Architecture}}" $t.Image).Trim()
    if ($platform -ne "linux/amd64") {
      throw "Image $($t.Image) built for unexpected platform '$platform' (expected 'linux/amd64')."
    }

    $builtImages.Add($t.Image)
  }

  if ($SkipArchive) {
    Write-Host "==> All linux/amd64 images built and verified (-SkipArchive set)." -ForegroundColor Green
    return
  }

  $resolvedOut = Join-Path $RepoRoot $OutputDir
  if (-not (Test-Path $resolvedOut)) {
    $null = New-Item -ItemType Directory -Path $resolvedOut -Force
  }

  $baseName = "${ImagePrefix}-prod-${ImageTag}-linux-amd64"
  $rawTar = Join-Path $resolvedOut "${baseName}.tar"
  $gzTar = Join-Path $resolvedOut "${baseName}.tar.gz"
  $shaFile = Join-Path $resolvedOut "${baseName}.tar.gz.sha256"

  if (Test-Path $rawTar) { Remove-Item -Force $rawTar }
  if (Test-Path $gzTar) { Remove-Item -Force $gzTar }

  Write-Host "==> Exporting prebuilt images via docker save..." -ForegroundColor Cyan
  $saveArgs = @("save", "-o", $rawTar) + $builtImages.ToArray()
  & docker @saveArgs
  if ($LASTEXITCODE -ne 0) {
    throw "docker save failed."
  }

  Write-Host "==> Compressing archive to $gzTar..." -ForegroundColor Cyan
  $inStream = [System.IO.File]::OpenRead($rawTar)
  try {
    $outStream = [System.IO.File]::Create($gzTar)
    try {
      $gzipStream = New-Object System.IO.Compression.GZipStream(
        $outStream,
        [System.IO.Compression.CompressionLevel]::Optimal
      )
      try {
        $inStream.CopyTo($gzipStream)
      } finally {
        $gzipStream.Dispose()
      }
    } finally {
      $outStream.Dispose()
    }
  } finally {
    $inStream.Dispose()
  }
  Remove-Item -Force $rawTar

  $hash = (Get-FileHash -Algorithm SHA256 -Path $gzTar).Hash.ToLowerInvariant()
  $archiveLeaf = Split-Path -Leaf $gzTar
  [System.IO.File]::WriteAllText($shaFile, "$hash  $archiveLeaf`n", (New-Object System.Text.UTF8Encoding($false)))

  $sizeMb = [Math]::Round(((Get-Item $gzTar).Length / 1MB), 2)
  Write-Host "==> Ready: $gzTar (${sizeMb} MB)" -ForegroundColor Green
  Write-Host "    SHA256: $hash" -ForegroundColor Green

  if (-not [string]::IsNullOrWhiteSpace($UploadTo)) {
    Write-Host "==> Uploading prebuilt bundle & deploy/rollback/backup helpers to $UploadTo ..." -ForegroundColor Cyan
    & scp $gzTar $shaFile `
      "infra/docker/compose.prod.yml" `
      "infra/scripts/deploy-prebuilt-remote.sh" `
      "infra/scripts/rollback-prod.sh" `
      "infra/scripts/backup-postgres-prod.sh" `
      "infra/scripts/restore-postgres-prod.sh" `
      $UploadTo
    if ($LASTEXITCODE -ne 0) {
      throw "scp upload to $UploadTo failed."
    }
    Write-Host "==> Upload complete. Run deploy-prebuilt-remote.sh on the VPS to load and restart." -ForegroundColor Green
  } else {
    Write-Host ""
    Write-Host "Next steps (zero remote compilation on the 4 GB VPS):" -ForegroundColor Yellow
    Write-Host "  1. scp `"$gzTar`" `"$shaFile`" infra/docker/compose.prod.yml infra/scripts/deploy-prebuilt-remote.sh infra/scripts/rollback-prod.sh infra/scripts/backup-postgres-prod.sh infra/scripts/restore-postgres-prod.sh <user>@<vps>:/opt/serendipity/"
    Write-Host "  2. ssh <user>@<vps> `"cd /opt/serendipity && IMAGE_TAG=$ImageTag bash ./deploy-prebuilt-remote.sh ./$archiveLeaf`""
  }
} finally {
  Pop-Location
}
