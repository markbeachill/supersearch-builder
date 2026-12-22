$ErrorActionPreference = 'Stop'
& "$PSScriptRoot\build.ps1"
$compiler = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'Install Inno Setup 6.3 or later.' }
& $compiler /Qp "$PSScriptRoot\setup.iss"
if ($LASTEXITCODE) { throw 'Installer compilation failed' }
Get-ChildItem "$PSScriptRoot\..\build" -File | Where-Object { $_.Name -match '^(SuperSearchBuilder-Setup-2\.0\.0\.exe|SuperSearchBuilder-win-x64\.zip)$' } | ForEach-Object {
  "$( (Get-FileHash -LiteralPath $_.FullName).Hash )  $($_.Name)"
} | Set-Content -Encoding ascii "$PSScriptRoot\..\build\SHA256SUMS.txt"
