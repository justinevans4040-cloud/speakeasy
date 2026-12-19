<#
SpeakEasy by ForgeFront - reconstructed Electron + MSIX packaging pipeline.
Reconstructed 2026-12-18 from the installed Store package v1.4.0.0:
  Electron 43.2.0 (Chrome 150.0.7871.129, Node 24.18.0) - from exe strings
  app\SpeakEasy by ForgeFront.exe + app\resources\app.asar layout
  Identity ForgeFrontSystems.SpeakEasybyForgeFront
  Publisher CN=8E906094-1F36-496B-A889-858E25A1FCB3, runFullTrust + microphone

Usage (Windows, node/npm on PATH):
  powershell -ExecutionPolicy Bypass -File build.ps1
  powershell -ExecutionPolicy Bypass -File build.ps1 -Version 1.4.1.0
  powershell -ExecutionPolicy Bypass -File build.ps1 -Sideload   # separate identity, dev publisher
  powershell -ExecutionPolicy Bypass -File build.ps1 -UseSeedBridge  # fallback: shipped bridge exe

Bridge:
  Default: compiled from bridge\Program.cs by bridge\build.ps1 (in-box csc.exe,
  .NET Framework 4.7.2, output bridge\out-bridge\SpeakEasyBridge.exe) and copied
  to resources\bridge\ with the shipped SpeakEasyBridge.exe.config (seed copy when
  present, otherwise generated identically). -UseSeedBridge is the fallback: it
  seeds the shipped compiled bridge exe instead of compiling the reconstruction.

Seed inputs (dictionary, tile assets, bundled Whisper models; bridge exe only
with -UseSeedBridge):
  Default: copied from resources-seed\ when present, else from the installed
  Store package (Get-AppxPackage).
  Override with -SeedRoot <folder> containing bridge\, dictionaries\, assets\, models\
  in the installed layout, or place them under resources-seed\ (models\ optional
  there; models are ~122 MB and are seeded from the installed package by default).
  Bundled model files can also be re-fetched from Hugging Face Xenova/whisper-tiny.en
  and Xenova/whisper-base.en; sizes/hashes of the shipped copies are recorded in
  resources-seed\installed-files-sha256.txt.

Outputs in out\:
  package\            unpackaged layout, identical in shape to the installed package
  SpeakEasy_<version>_x64.msix   only when makeappx.exe is available (Windows SDK)
  SpeakEasy_<version>_x64-layout.zip  always; the layout zipped for transport

Signing:
  Microsoft Store: upload the .msix (or .msixupload) to Partner Center unsigned;
    Microsoft signs it with the Store publisher certificate. Do not self-sign
    a Store submission. Identity/Publisher in the manifest must stay exactly
    ForgeFrontSystems.SpeakEasybyForgeFront / CN=8E906094-1F36-496B-A889-858E25A1FCB3.
  Sideload test: build with -Sideload (Identity ...SpeakEasybyForgeFrontDev,
    Publisher CN=ForgeFront Systems Dev, DisplayName "... (Dev)"), then:
      $cert = New-SelfSignedCertificate -Type Custom -Subject "CN=ForgeFront Systems Dev" `
        -KeyUsage DigitalSignature -FriendlyName "SpeakEasy Dev" `
        -CertStoreLocation "Cert:\CurrentUser\My" `
        -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
      Export-PfxCertificate -Cert $cert -FilePath dev.pfx -Password (ConvertTo-SecureString <pw> -AsPlainText -Force)
      signtool sign /fd SHA256 /f dev.pfx /p <pw> out\SpeakEasy_<version>_x64.msix
    The cert subject must match the manifest Publisher exactly. To install,
    the cert must be trusted in LocalMachine\TrustedPeople (admin;
    CurrentUser\TrustedPeople alone fails with 0x800B0109 - verified
    2026-12-18), then Add-AppxPackage from the interactive console session
    (SSH/session-0 deployment fails 0x80070005 "Failed to initialize PLM").
    Note -Sideload overwrites out\SpeakEasy_<version>_x64.msix and the layout
    zip; preserve the Store-identity artifacts first. Packaged exes cannot be
    launched directly from the WindowsApps install folder (Access is denied);
    activate the app by AUMID and run the bridge under package identity with
    Invoke-CommandInDesktopPackage. Remove with
    Get-AppxPackage *SpeakEasybyForgeFrontDev* | Remove-AppxPackage, and
    delete the cert from every store it was added to.
    Never sideload over the Store identity/version.
  makeappx/signtool ship with the Windows 10/11 SDK (Windows Kits\10\bin\<ver>\x64),
    or without a system install via the NuGet package Microsoft.Windows.SDK.BuildTools:
      Invoke-WebRequest https://www.nuget.org/api/v2/package/Microsoft.Windows.SDK.BuildTools -OutFile sdk.zip
      Expand-Archive sdk.zip -DestinationPath "$env:USERPROFILE\sdk-buildtools\pkg"
    This script searches PATH, $env:MAKEAPPX, the Windows Kits bin, and
    %USERPROFILE%\sdk-buildtools. Without makeappx it still produces the full
    unpackaged layout, which runs directly: out\package\app\SpeakEasy by ForgeFront.exe
#>
param(
  [string]$Version = "1.4.1.0",
  [string]$SeedRoot = "",
  [switch]$Sideload,
  [switch]$SkipInstall,
  [switch]$UseSeedBridge
)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$out = Join-Path $root "out"
$pkg = Join-Path $out "package"
$appDir = Join-Path $pkg "app"
$resDir = Join-Path $appDir "resources"
$exeName = "SpeakEasy by ForgeFront.exe"
$fileVersion = ($Version -split '\.')[0..2] -join '.'

if ($Sideload) {
  $identity = "ForgeFrontSystems.SpeakEasybyForgeFrontDev"
  $publisher = "CN=ForgeFront Systems Dev"
  $displayName = "SpeakEasy by ForgeFront (Dev)"
} else {
  $identity = "ForgeFrontSystems.SpeakEasybyForgeFront"
  $publisher = "CN=8E906094-1F36-496B-A889-858E25A1FCB3"
  $displayName = "SpeakEasy by ForgeFront"
}

# --- build tools: electron 43.2.0 dist + @electron/asar + rcedit (root package.json)
if (-not $SkipInstall -and -not (Test-Path (Join-Path $root "node_modules\electron\dist\electron.exe"))) {
  Push-Location $root
  try { npm install --no-audit --no-fund; if ($LASTEXITCODE) { throw "npm install failed" } }
  finally { Pop-Location }
}
# electron's postinstall download is suppressed on some npm configs; run it directly
if (-not (Test-Path (Join-Path $root "node_modules\electron\dist\electron.exe"))) {
  Push-Location (Join-Path $root "node_modules\electron")
  try { node install.js; if ($LASTEXITCODE) { throw "electron install.js failed" } }
  finally { Pop-Location }
}
$electronDist = Join-Path $root "node_modules\electron\dist"
if (-not (Test-Path (Join-Path $electronDist "electron.exe"))) { throw "electron dist missing: $electronDist" }

# --- seed source resolution
$seedBridge = $null; $seedDict = $null; $seedAssets = $null; $seedModels = $null
if ($SeedRoot) {
  $seedBridge = Join-Path $SeedRoot "bridge"
  $seedDict = Join-Path $SeedRoot "dictionaries"
  $seedAssets = Join-Path $SeedRoot "assets"
  $seedModels = Join-Path $SeedRoot "models"
} else {
  $installed = Get-AppxPackage -Name "ForgeFrontSystems.SpeakEasybyForgeFront" -ErrorAction SilentlyContinue
  $localSeed = Join-Path $root "resources-seed"
  if (Test-Path (Join-Path $localSeed "bridge\SpeakEasyBridge.exe")) {
    $seedBridge = Join-Path $localSeed "bridge"
    $seedDict = Join-Path $localSeed "dictionaries"
    $seedAssets = Join-Path $localSeed "assets"
  }
  if (Test-Path (Join-Path $localSeed "models\Xenova")) { $seedModels = Join-Path $localSeed "models" }
  if ($installed) {
    $loc = $installed.InstallLocation
    if (-not $seedBridge) { $seedBridge = Join-Path $loc "app\resources\bridge" }
    if (-not $seedDict) { $seedDict = Join-Path $loc "app\resources\dictionaries" }
    if (-not $seedAssets) { $seedAssets = Join-Path $loc "assets" }
    if (-not $seedModels) { $seedModels = Join-Path $loc "app\resources\models" }
  }
}
foreach ($pair in @(@("bridge", $seedBridge), @("dictionaries", $seedDict), @("assets", $seedAssets), @("models", $seedModels))) {
  # bridge seed is only required for the -UseSeedBridge fallback; the default
  # path compiles bridge\Program.cs and needs no shipped bridge exe.
  if ($pair[0] -eq "bridge" -and -not $UseSeedBridge) { continue }
  if (-not $pair[1] -or -not (Test-Path $pair[1])) { throw "seed $($pair[0]) not found (looked in resources-seed and installed package); pass -SeedRoot" }
}
if ($UseSeedBridge) {
  Write-Host "bridge: SEED fallback ($seedBridge)"
} else {
  Write-Host "bridge: compiling reconstructed bridge\Program.cs via bridge\build.ps1"
}
Write-Host "seed models=$seedModels"

# --- assemble layout
if (Test-Path $pkg) { Remove-Item $pkg -Recurse -Force }
New-Item -ItemType Directory -Force $resDir | Out-Null
Copy-Item (Join-Path $electronDist "*") $appDir -Recurse -Force
# shipped package carries en-US locale only
Get-ChildItem (Join-Path $appDir "locales") -Filter "*.pak" |
  Where-Object { $_.Name -ne "en-US.pak" } | Remove-Item -Force
$defaultAsar = Join-Path $resDir "default_app.asar"
if (Test-Path $defaultAsar) { Remove-Item $defaultAsar -Force }
# match shipped layout: LICENSE -> LICENSE.electron.txt, no version file
if (Test-Path (Join-Path $appDir "LICENSE")) { Move-Item (Join-Path $appDir "LICENSE") (Join-Path $appDir "LICENSE.electron.txt") -Force }
if (Test-Path (Join-Path $appDir "version")) { Remove-Item (Join-Path $appDir "version") -Force }

# --- pack app.asar from app\ (fixed source + dist\vendor + dist\assets)
$asarBin = Join-Path $root "node_modules\.bin\asar.cmd"
& $asarBin pack (Join-Path $root "app") (Join-Path $resDir "app.asar")
if ($LASTEXITCODE) { throw "asar pack failed" }

# --- rename exe + stamp icon/version like the shipped 1.4.0 exe
$exe = Join-Path $appDir $exeName
Move-Item (Join-Path $appDir "electron.exe") $exe -Force
$rcedit = Join-Path $root "node_modules\rcedit\bin\rcedit.exe"
if (-not (Test-Path $rcedit)) { $rcedit = (Get-ChildItem (Join-Path $root "node_modules\rcedit") -Recurse -Filter "rcedit*.exe" | Select-Object -First 1).FullName }
& $rcedit $exe --set-icon (Join-Path $root "icon.ico") `
  --set-file-version $fileVersion --set-product-version $Version `
  --set-version-string ProductName "SpeakEasy by ForgeFront" `
  --set-version-string CompanyName "ForgeFront Systems" `
  --set-version-string FileDescription "SpeakEasy by ForgeFront" `
  --set-version-string InternalName "SpeakEasy by ForgeFront" `
  --set-version-string OriginalFilename "SpeakEasy by ForgeFront.exe"
if ($LASTEXITCODE) { throw "rcedit failed" }

# --- extra resources + tile assets
$bridgeDest = Join-Path $resDir "bridge"
if ($UseSeedBridge) {
  Copy-Item $seedBridge $bridgeDest -Recurse -Force
} else {
  $bridgeBuild = Join-Path $root "bridge\build.ps1"
  if (-not (Test-Path $bridgeBuild)) { throw "bridge\build.ps1 not found; pass -UseSeedBridge to seed the shipped bridge exe" }
  & $bridgeBuild
  $builtBridge = Join-Path $root "bridge\out-bridge\SpeakEasyBridge.exe"
  if (-not (Test-Path $builtBridge)) { throw "reconstructed bridge build produced no exe: $builtBridge" }
  New-Item -ItemType Directory -Force $bridgeDest | Out-Null
  Copy-Item $builtBridge (Join-Path $bridgeDest "SpeakEasyBridge.exe") -Force
  # Ship the same .config as the Store package (.NET Framework 4.7.2): copy the
  # seed copy when available, otherwise generate it identically.
  $seedConfig = if ($seedBridge) { Join-Path $seedBridge "SpeakEasyBridge.exe.config" } else { $null }
  if ($seedConfig -and (Test-Path $seedConfig)) {
    Copy-Item $seedConfig (Join-Path $bridgeDest "SpeakEasyBridge.exe.config") -Force
  } else {
    Set-Content (Join-Path $bridgeDest "SpeakEasyBridge.exe.config") -Encoding UTF8 -Value @'
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <startup>
    <supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.7.2" />
  </startup>
</configuration>
'@
  }
}
Copy-Item $seedDict (Join-Path $resDir "dictionaries") -Recurse -Force
Copy-Item $seedModels (Join-Path $resDir "models") -Recurse -Force
Copy-Item $seedAssets (Join-Path $pkg "assets") -Recurse -Force

# --- manifest
$manifest = Get-Content (Join-Path $root "AppxManifest.template.xml") -Raw
$manifest = $manifest.Replace("__IDENTITY_NAME__", $identity).Replace("__PUBLISHER__", $publisher).Replace("__VERSION__", $Version).Replace("__DISPLAY_NAME__", $displayName)
Set-Content (Join-Path $pkg "AppxManifest.xml") $manifest -Encoding UTF8

# --- msix via makeappx when the Windows SDK is present
$makeappx = $env:MAKEAPPX
if (-not $makeappx) { $makeappx = (Get-Command makeappx.exe -ErrorAction SilentlyContinue).Source }
if (-not $makeappx) {
  $makeappx = @("C:\Program Files (x86)\Windows Kits\10\bin", (Join-Path $env:USERPROFILE "sdk-buildtools")) |
    Where-Object { Test-Path $_ } |
    ForEach-Object { Get-ChildItem $_ -Recurse -Filter "makeappx.exe" -ErrorAction SilentlyContinue } |
    Where-Object { $_.FullName -match "\\x64\\" } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if ($makeappx) { Write-Host "makeappx: $makeappx" }
$msix = Join-Path $out "SpeakEasy_${Version}_x64.msix"
if ($makeappx) {
  & $makeappx pack /d $pkg /p $msix /o
  if ($LASTEXITCODE) { throw "makeappx failed" }
  Write-Host "MSIX: $msix (unsigned; Store signs on submission, sideload needs signtool - see header)"
} else {
  Write-Warning "makeappx.exe not found (no Windows SDK bin). Layout is complete and runnable unpackaged; install the Windows 11 SDK to produce the .msix."
}

$zip = Join-Path $out "SpeakEasy_${Version}_x64-layout.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Push-Location $pkg
try { tar -a -cf $zip *; if ($LASTEXITCODE) { throw "layout zip failed" } }
finally { Pop-Location }

Write-Host "--- artifacts ---"
Get-ChildItem $out -File | ForEach-Object {
  "{0}`t{1}`t{2}" -f $_.Name, $_.Length, (Get-FileHash $_.FullName -Algorithm SHA256).Hash
}
$asarItem = Get-Item (Join-Path $resDir "app.asar")
"app.asar`t{0}`t{1}" -f $asarItem.Length, (Get-FileHash $asarItem.FullName -Algorithm SHA256).Hash
$exeItem = Get-Item $exe
"{0}`t{1}`t{2}" -f $exeName, $exeItem.Length, (Get-FileHash $exeItem.FullName -Algorithm SHA256).Hash
$bridgeItem = Get-Item (Join-Path $bridgeDest "SpeakEasyBridge.exe")
"SpeakEasyBridge.exe ({0})`t{1}`t{2}" -f $(if ($UseSeedBridge) { "seed" } else { "reconstructed" }), $bridgeItem.Length, (Get-FileHash $bridgeItem.FullName -Algorithm SHA256).Hash
