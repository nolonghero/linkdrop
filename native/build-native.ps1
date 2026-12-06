param(
  [string] $WebViewVersion = '1.0.4129.50'
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path $PSScriptRoot -Parent
$packageRoot = Join-Path $PSScriptRoot '.packages'
$packageDirectory = Join-Path $packageRoot ("Microsoft.Web.WebView2." + $WebViewVersion)
$packageFile = Join-Path $packageRoot ("Microsoft.Web.WebView2." + $WebViewVersion + '.nupkg')
$packageZip = Join-Path $packageRoot ("Microsoft.Web.WebView2." + $WebViewVersion + '.zip')
$outputDirectory = Join-Path $projectRoot 'LinkDropApp'
$cscPath = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

New-Item -ItemType Directory -Force -Path $packageRoot | Out-Null

if (-not (Test-Path -LiteralPath $packageDirectory)) {
  if (-not (Test-Path -LiteralPath $packageFile)) {
    $versionLower = $WebViewVersion.ToLowerInvariant()
    $packageUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$versionLower/microsoft.web.webview2.$versionLower.nupkg"
    Invoke-WebRequest -Uri $packageUrl -OutFile $packageFile
  }

  Copy-Item -LiteralPath $packageFile -Destination $packageZip -Force
  Expand-Archive -LiteralPath $packageZip -DestinationPath $packageDirectory -Force
  Remove-Item -LiteralPath $packageZip -Force
}

$frameworkDirectory = Join-Path $packageDirectory 'lib\net462'
if (-not (Test-Path -LiteralPath $frameworkDirectory)) {
  $frameworkDirectory = Join-Path $packageDirectory 'lib\net45'
}

$coreDll = Join-Path $frameworkDirectory 'Microsoft.Web.WebView2.Core.dll'
$winFormsDll = Join-Path $frameworkDirectory 'Microsoft.Web.WebView2.WinForms.dll'
$loaderDll = Join-Path $packageDirectory 'runtimes\win-x64\native\WebView2Loader.dll'
$sourcePath = Join-Path $PSScriptRoot 'LinkDrop.cs'
$manifestPath = Join-Path $PSScriptRoot 'LinkDrop.manifest'
$iconPath = Join-Path $projectRoot 'build\icon.ico'

foreach ($requiredPath in @($cscPath, $coreDll, $winFormsDll, $loaderDll, $sourcePath, $manifestPath, $iconPath)) {
  if (-not (Test-Path -LiteralPath $requiredPath)) {
    throw "Required build file is missing: $requiredPath"
  }
}

New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null

$exePath = Join-Path $outputDirectory 'LinkDrop.exe'
$compilerArguments = @(
  '/nologo',
  '/target:winexe',
  '/platform:x64',
  '/optimize+',
  "/out:$exePath",
  "/win32icon:$iconPath",
  "/win32manifest:$manifestPath",
  '/reference:System.dll',
  '/reference:System.Drawing.dll',
  '/reference:System.Windows.Forms.dll',
  "/reference:$coreDll",
  "/reference:$winFormsDll",
  $sourcePath
)

& $cscPath @compilerArguments
if ($LASTEXITCODE -ne 0) {
  throw "C# compilation failed with exit code $LASTEXITCODE"
}

Copy-Item -LiteralPath $coreDll -Destination $outputDirectory -Force
Copy-Item -LiteralPath $winFormsDll -Destination $outputDirectory -Force
Copy-Item -LiteralPath $loaderDll -Destination $outputDirectory -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'server.js') -Destination $outputDirectory -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'public') -Destination $outputDirectory -Recurse -Force

$ffmpegOutput = Join-Path $outputDirectory 'ffmpeg\bin'
New-Item -ItemType Directory -Force -Path $ffmpegOutput | Out-Null
Copy-Item -LiteralPath (Join-Path $projectRoot 'ffmpeg\bin\ffmpeg.exe') -Destination $ffmpegOutput -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'ffmpeg\bin\ffprobe.exe') -Destination $ffmpegOutput -Force

$runtimeOutput = Join-Path $outputDirectory 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeOutput | Out-Null
Copy-Item -LiteralPath (Join-Path $projectRoot 'runtime\yt-dlp.exe') -Destination $runtimeOutput -Force

$size = (Get-ChildItem -LiteralPath $outputDirectory -Recurse -File | Measure-Object -Property Length -Sum).Sum
[pscustomobject]@{
  App = $exePath
  Folder = $outputDirectory
  SizeMB = [math]::Round($size / 1MB, 1)
  WebView2 = $WebViewVersion
} | Format-List
