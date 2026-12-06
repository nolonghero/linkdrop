Add-Type -AssemblyName System.Drawing

$size = 256
$pngPath = Join-Path $PSScriptRoot 'icon.png'
$icoPath = Join-Path $PSScriptRoot 'icon.ico'

function New-RoundedPath([System.Drawing.Rectangle] $rectangle, [int] $radius) {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $diameter = $radius * 2
  $path.AddArc($rectangle.X, $rectangle.Y, $diameter, $diameter, 180, 90)
  $path.AddArc($rectangle.Right - $diameter, $rectangle.Y, $diameter, $diameter, 270, 90)
  $path.AddArc($rectangle.Right - $diameter, $rectangle.Bottom - $diameter, $diameter, $diameter, 0, 90)
  $path.AddArc($rectangle.X, $rectangle.Bottom - $diameter, $diameter, $diameter, 90, 90)
  $path.CloseFigure()
  return $path
}

$bitmap = New-Object System.Drawing.Bitmap($size, $size)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
$graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$graphics.Clear([System.Drawing.Color]::Transparent)

$outer = New-Object System.Drawing.Rectangle(8, 8, 240, 240)
$outerPath = New-RoundedPath $outer 52
$background = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  $outer,
  [System.Drawing.Color]::FromArgb(255, 37, 59, 66),
  [System.Drawing.Color]::FromArgb(255, 16, 25, 31),
  45
)
$graphics.FillPath($background, $outerPath)
$border = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(110, 84, 224, 206), 2)
$graphics.DrawPath($border, $outerPath)

$lime = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 195, 236, 120))
$aqua = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 84, 224, 206))
$barOne = New-RoundedPath (New-Object System.Drawing.Rectangle(58, 111, 24, 78)) 12
$barTwo = New-RoundedPath (New-Object System.Drawing.Rectangle(116, 77, 24, 112)) 12
$barThree = New-RoundedPath (New-Object System.Drawing.Rectangle(174, 132, 24, 57)) 12
$graphics.FillPath($lime, $barOne)
$graphics.FillPath($aqua, $barTwo)
$graphics.FillPath($aqua, $barThree)
$baseline = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(210, 84, 224, 206), 6)
$baseline.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$baseline.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$graphics.DrawLine($baseline, 61, 207, 195, 207)

$bitmap.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$pngBytes = [System.IO.File]::ReadAllBytes($pngPath)
$icoBytes = New-Object byte[] (22 + $pngBytes.Length)
[System.BitConverter]::GetBytes([uint16]0).CopyTo($icoBytes, 0)
[System.BitConverter]::GetBytes([uint16]1).CopyTo($icoBytes, 2)
[System.BitConverter]::GetBytes([uint16]1).CopyTo($icoBytes, 4)
$icoBytes[6] = 0
$icoBytes[7] = 0
$icoBytes[8] = 0
$icoBytes[9] = 0
[System.BitConverter]::GetBytes([uint16]1).CopyTo($icoBytes, 10)
[System.BitConverter]::GetBytes([uint16]32).CopyTo($icoBytes, 12)
[System.BitConverter]::GetBytes([uint32]$pngBytes.Length).CopyTo($icoBytes, 14)
[System.BitConverter]::GetBytes([uint32]22).CopyTo($icoBytes, 18)
[System.Array]::Copy($pngBytes, 0, $icoBytes, 22, $pngBytes.Length)
[System.IO.File]::WriteAllBytes($icoPath, $icoBytes)

$graphics.Dispose()
$background.Dispose()
$border.Dispose()
$lime.Dispose()
$aqua.Dispose()
$baseline.Dispose()
$outerPath.Dispose()
$barOne.Dispose()
$barTwo.Dispose()
$barThree.Dispose()
$bitmap.Dispose()
