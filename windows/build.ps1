$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$build = Join-Path $PWD 'build'
New-Item -ItemType Directory -Force -Path $build | Out-Null
if (Test-Path "$build\site.zip") { Remove-Item -LiteralPath "$build\site.zip" }
$zip = [IO.Compression.ZipFile]::Open("$build\site.zip",[IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($path in @('builder.html','library.json','assets/converter.js','assets/builder.js','assets/workspace.js','assets/bookmarks.js','assets/bookmark-wizard.js','assets/desktop.js','assets/link-report.js','assets/link-manager.js','assets/link-manager.css','assets/desktop.css','assets/workspace.css')) {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$PWD\docs\$path",$path) | Out-Null
  }
} finally { $zip.Dispose() }
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$version = '1.0.3537.50'
$sdk = "$build\sdk\Microsoft.Web.WebView2.$version"
if (!(Test-Path "$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll")) {
  nuget install Microsoft.Web.WebView2 -Version $version -OutputDirectory "$build\sdk" -Source https://api.nuget.org/v3/index.json -NonInteractive
  if ($LASTEXITCODE) { throw 'Unable to restore WebView2 SDK' }
}
$bin = "$build\portable"
New-Item -ItemType Directory -Force -Path $bin | Out-Null
Copy-Item "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll","$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll","$sdk\runtimes\win-x64\native\WebView2Loader.dll","windows\README.md" -Destination $bin -Force
Copy-Item "$sdk\LICENSE.txt" -Destination "$bin\WebView2-LICENSE.txt" -Force
$compile = @('/nologo','/platform:x64','/optimize+','/resource:build\site.zip,site.zip','/r:System.IO.Compression.dll','/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:build\portable\Microsoft.Web.WebView2.Core.dll','/r:build\portable\Microsoft.Web.WebView2.WinForms.dll','windows\StartPage.cs','windows\Pages.cs','windows\DesktopHost.cs','windows\Publishing.cs','windows\LinkProbe.cs','windows\Links.cs','windows\DeepCheck.cs','windows\Bookmarks.cs')
& $compiler /target:winexe /out:build\portable\SuperSearchBuilder.exe @compile
if ($LASTEXITCODE) { throw 'Compilation failed' }
$test = Start-Process -FilePath "$bin\SuperSearchBuilder.exe" -ArgumentList '--test' -Wait -PassThru -WindowStyle Hidden
if ($test.ExitCode) { throw 'Self-test failed' }
if ($env:SPB_BROWSER_TEST -eq '1') {
  & $compiler /target:exe /define:UI_TEST /resource:tools\test-windows.cjs,test.js /out:build\portable\UiTest.exe @compile windows\UiTest.cs
  if ($LASTEXITCODE) { throw 'Test host compilation failed' }
  try {
    & "$bin\UiTest.exe"
    if ($LASTEXITCODE) { throw 'WebView2 integration test failed' }
  } finally {
    Remove-Item -LiteralPath "$bin\UiTest.exe" -ErrorAction SilentlyContinue
  }
}
$files = @("SuperSearchBuilder.exe","Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","WebView2Loader.dll","README.md","WebView2-LICENSE.txt") | ForEach-Object { Join-Path $bin $_ }
Compress-Archive -LiteralPath $files -DestinationPath "$build\SuperSearchBuilder-win-x64.zip" -Force
Get-FileHash "$build\SuperSearchBuilder-win-x64.zip"
