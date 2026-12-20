$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$csc = Get-ChildItem 'C:\Windows\Microsoft.NET\Framework64\v4.*\csc.exe' | Select-Object -First 1 -ExpandProperty FullName
if (-not $csc) { throw 'C# compiler (csc.exe) not found in .NET Framework 4.x' }

$src = Join-Path $root 'cmd\win-app\Program.cs'
$ico = Join-Path $root 'public\favicon.ico'
$outExe = Join-Path $root 'GeminiBridge.exe'

$argsList = @(
  '/nologo',
  '/optimize+',
  '/target:winexe',
  '/utf8output',
  "/out:$outExe",
  "/win32icon:$ico",
  '/r:System.dll',
  '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll',
  $src
)

& $csc @argsList
if ($LASTEXITCODE -ne 0) { throw "Compilation failed with exit code $LASTEXITCODE" }
Write-Host "Built successfully: $outExe ($((Get-Item $outExe).Length) bytes)"
