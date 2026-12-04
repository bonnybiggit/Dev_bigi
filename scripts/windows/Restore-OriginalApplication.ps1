$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$evidence = (Get-Content -LiteralPath (Join-Path $workspace '.local/current-installer-recovery.txt')).Trim()
$proof = Get-Content -LiteralPath (Join-Path $evidence 'backup-verification.json') | ConvertFrom-Json
if (!$proof.originalFilesUnchanged -or (Get-FileHash -LiteralPath $proof.archive -Algorithm SHA256).Hash -ne $proof.sha256) { throw 'Verified secure backup is missing or changed.' }
if ([IO.DriveInfo]::new($workspace.Substring(0,3)).AvailableFreeSpace -lt 1GB) { throw 'Insufficient disk space.' }
$guid = '83d9cb2c-c42c-51f1-901f-5973dbfb4695'
foreach ($key in @("HKCU:\Software\$guid", "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid", "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid", "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\$guid")) {
  if (Test-Path -LiteralPath $key) { throw 'Existing installer registration detected; refuse any possible automatic uninstall.' }
}
$processes = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.Name -match '^(mongod|BigiSchool|School Management Desktop Preview|setup|Uninstall.*)\.exe$' })
if ($processes.Count) { throw 'Application, database or installer still running; no restoration attempted.' }
$manifest = Get-Content -LiteralPath (Join-Path $evidence 'file-manifest.json') | ConvertFrom-Json
foreach ($entry in $manifest) {
  if ((Get-FileHash -LiteralPath (Join-Path $proof.source $entry.path) -Algorithm SHA256).Hash -ne $entry.sha256) { throw 'Original school data changed since backup.' }
}
$installer = Join-Path $workspace 'release/setup.exe'
if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne '692207ceb1ee53d585c3840a2f90aefc6a3d320ff22c81335e30ff1533992b08') { throw 'Original built installer checksum mismatch.' }
$install = Join-Path $env:LOCALAPPDATA 'Programs/School Management Desktop Preview'
if (Test-Path -LiteralPath $install) { throw 'Original install path already exists; refuse overwriting.' }
$process = Start-Process -FilePath $installer -ArgumentList @('/S', ('/D=' + $install)) -WindowStyle Hidden -Wait -PassThru
if ($process.ExitCode -ne 0) { throw 'Restoration installer failed.' }
$baseline = Get-Content -LiteralPath (Join-Path $workspace '.local/installer-release-1796332010643/original-application-hashes.json') | ConvertFrom-Json
foreach ($entry in $baseline) {
  if ((Get-FileHash -LiteralPath $entry.path -Algorithm SHA256).Hash -ne $entry.sha256) { throw 'Restored original application checksum mismatch.' }
}
foreach ($entry in $manifest) {
  if ((Get-FileHash -LiteralPath (Join-Path $proof.source $entry.path) -Algorithm SHA256).Hash -ne $entry.sha256) { throw 'Original school data changed during application restoration.' }
}
$registered = (Get-ItemProperty -LiteralPath ("HKCU:\Software\" + $guid)).InstallLocation
if ($registered.TrimEnd('\') -ne $install.TrimEnd('\')) { throw 'Restored registration points to the wrong application.' }
[pscustomobject]@{ verifiedAt=[DateTime]::UtcNow.ToString('o'); installer=$installer; install=$install; originalApplicationHashesMatch=$true; originalSchoolFilesUnchanged=$true; secureBackup=$proof.archive; uninstallPerformed=$false; applicationLaunched=$false } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidence 'restoration-verification.json')
Write-Output 'Original application restored; hashes and all original school files verified unchanged.'
