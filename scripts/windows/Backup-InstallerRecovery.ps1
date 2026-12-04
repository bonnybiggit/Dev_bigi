$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.IO.Compression
$workspace = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$source = Join-Path $env:LOCALAPPDATA 'SchoolManagementDesktopPreview'
if (!(Test-Path -LiteralPath (Join-Path $source 'mongodb/data/WiredTiger'))) { throw 'Original school database files are missing.' }
$writers = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -match '^(mongod|BigiSchool|School Management Desktop Preview)\.exe$' })
if ($writers.Count) { throw 'Close the application and database gracefully before making a cold backup.' }
$sourceBytes = (Get-ChildItem -LiteralPath $source -File -Recurse -Force | Measure-Object Length -Sum).Sum
if ([IO.DriveInfo]::new($workspace.Substring(0,3)).AvailableFreeSpace -lt ($sourceBytes * 2 + 1GB)) { throw 'Insufficient free space for verified backup and application restoration.' }
$destination = Join-Path $workspace ('.local/installer-recovery-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $destination | Out-Null
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $destination /inheritance:r /grant:r ('*' + $sid + ':(OI)(CI)F') '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot restrict backup permissions.' }
$files = @(Get-ChildItem -LiteralPath $source -File -Recurse -Force)
if (@(Get-ChildItem -LiteralPath $source -Recurse -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) { throw 'Unexpected reparse point in original data.' }
$manifest = @($files | ForEach-Object { [pscustomobject]@{ path=$_.FullName.Substring($source.Length+1); bytes=$_.Length; sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash } })
$memory = New-Object IO.MemoryStream
$zip = New-Object IO.Compression.ZipArchive($memory, [IO.Compression.ZipArchiveMode]::Create, $true)
foreach ($entry in $manifest) {
  $item = $zip.CreateEntry($entry.path)
  $stream = $item.Open()
  $bytes = [IO.File]::ReadAllBytes((Join-Path $source $entry.path))
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Dispose()
}
$zip.Dispose()
$protected = [Security.Cryptography.ProtectedData]::Protect($memory.ToArray(), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
$archive = Join-Path $destination 'original-school-data.zip.dpapi'
[IO.File]::WriteAllBytes($archive, $protected)
$decoded = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($archive), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
$checkMemory = New-Object IO.MemoryStream(,$decoded)
$checkZip = New-Object IO.Compression.ZipArchive($checkMemory, [IO.Compression.ZipArchiveMode]::Read)
if ($checkZip.Entries.Count -ne $manifest.Count) { throw 'Backup inventory mismatch.' }
foreach ($entry in $manifest) {
  $stream = $checkZip.GetEntry($entry.path).Open()
  $hash = [Security.Cryptography.SHA256]::Create()
  $digest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '')
  $stream.Dispose(); $hash.Dispose()
  if ($digest -ne $entry.sha256 -or (Get-FileHash -LiteralPath (Join-Path $source $entry.path) -Algorithm SHA256).Hash -ne $digest) { throw 'Backup integrity or original data changed.' }
}
$checkZip.Dispose(); $memory.Dispose(); $checkMemory.Dispose()
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $destination 'file-manifest.json')
[pscustomobject]@{ verifiedAt=[DateTime]::UtcNow.ToString('o'); source=$source; archive=$archive; files=$manifest.Count; sha256=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash; encryption='Windows DPAPI CurrentUser; retain Windows profile for recovery'; originalFilesUnchanged=$true } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $destination 'backup-verification.json')
$destination | Set-Content -LiteralPath (Join-Path $workspace '.local/current-installer-recovery.txt')
Write-Output ('Verified encrypted cold backup: ' + $destination)
