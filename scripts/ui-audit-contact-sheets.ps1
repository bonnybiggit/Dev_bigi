param([string]$Phase = 'after', [string]$Variant = 'desktop-light', [switch]$IncludeScroll)
Add-Type -AssemblyName System.Drawing
$workspace = Split-Path -Parent $PSScriptRoot
$audit = Get-Content -LiteralPath (Join-Path $workspace '.local/ui-audit-current.json') | ConvertFrom-Json
$folder = Join-Path $audit.run $Phase
$rows = Get-Content -LiteralPath (Join-Path $folder 'results.json') | ConvertFrom-Json
$items = @($rows | Where-Object { $_.variant -eq $Variant -and $_.image })
if ($IncludeScroll) {
  $items = @($items | ForEach-Object {
    $row = $_
    foreach ($shot in $row.screenshots) {
      if ($shot -ne $row.image) { [pscustomobject]@{ image=$shot; route=($row.route + ' ' + ($shot -replace '^.*(-scroll-\d+)\.png$', '$1')) } }
    }
  })
}
$output = Join-Path $folder 'contact-sheets'
if ($IncludeScroll) { $output = Join-Path $folder 'scroll-contact-sheets' }
New-Item -ItemType Directory -Path $output -Force | Out-Null
$font = New-Object System.Drawing.Font('Segoe UI', 10)
for ($offset = 0; $offset -lt $items.Count; $offset += 20) {
  $batch = @($items | Select-Object -Skip $offset -First 20)
  $canvas = New-Object System.Drawing.Bitmap(1800, 1340)
  $graphics = [System.Drawing.Graphics]::FromImage($canvas)
  $graphics.Clear([System.Drawing.Color]::FromArgb(228, 233, 240))
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  for ($index = 0; $index -lt $batch.Count; $index++) {
    $x = ($index % 5) * 360
    $y = [Math]::Floor($index / 5) * 335
    $picture = [System.Drawing.Image]::FromFile((Join-Path $folder $batch[$index].image))
    $scale = [Math]::Min(350 / $picture.Width, 300 / $picture.Height)
    $graphics.DrawImage($picture, [int]($x + 5), [int]($y + 5), [int]($picture.Width * $scale), [int]($picture.Height * $scale))
    $label = $batch[$index].route
    if ($label.Length -gt 46) { $label = $label.Substring(0, 43) + '...' }
    $graphics.DrawString($label, $font, [System.Drawing.Brushes]::Black, [single]($x + 5), [single]($y + 307))
    $picture.Dispose()
  }
  $filename = Join-Path $output ($Variant + '-' + [Math]::Floor($offset / 20) + '.png')
  $canvas.Save($filename, [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose()
  $canvas.Dispose()
  Write-Output $filename
}
$font.Dispose()
