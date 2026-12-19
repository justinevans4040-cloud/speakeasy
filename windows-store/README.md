# SpeakEasy Electron + MSIX packaging — reconstructed 2026-12-18

Rebuilt from the installed Microsoft Store package v1.4.0.0 on the Lenovo and
the hostile-audit fixed source. The original 1.4.0 build machine/folder, the
original bridge C# source, and the original packaging scripts were never
recovered; this tree replaces them. `bridge/` is a clean-room reconstruction
of the bridge (see `bridge/README.md`), compiled by `build.ps1` by default.

## What the shipped package proved

- Electron **43.2.0** (Chrome 150.0.7871.129, Node 24.18.0), from exe strings
  `Chrome/150.0.7871.129 Electron/43.2.0`. Every Electron dist file in the
  rebuilt layout is byte-size-identical to the installed package.
- Layout: `app\SpeakEasy by ForgeFront.exe`, `app\resources\app.asar`,
  `app\resources\bridge\SpeakEasyBridge.exe` (+ .config, .NET Framework 4.7.2),
  `app\resources\dictionaries\en-US-10-1.bdic`,
  `app\resources\models\Xenova\whisper-{tiny,base}.en\...`, `assets\*.png`,
  `AppxManifest.xml` at package root. Only `locales\en-US.pak` ships.
- Identity `ForgeFrontSystems.SpeakEasybyForgeFront`,
  Publisher `CN=8E906094-1F36-496B-A889-858E25A1FCB3`, DisplayName
  "SpeakEasy by ForgeFront", `runFullTrust` + `microphone`,
  TargetDeviceFamily Windows.Desktop Min 10.0.17763.0 / MaxTested 10.0.26100.0.
- Exe version stamp: FileVersion 1.4.0 / ProductVersion 1.4.0.0, ProductName
  and FileDescription "SpeakEasy by ForgeFront", CompanyName
  "ForgeFront Systems" (rcedit-style stamp; rebuilt the same way).

## Tree

- `app/` — complete app source packed verbatim into `app.asar`: fixed-source
  v1.4.1 (audit fixes) merged with `dist/vendor` (transformers.js + ONNX WASM)
  and `dist/assets` from the extracted shipped asar. `app/package.json`
  version 1.4.1, productName added.
- `package.json` — build tools only: `electron` 43.2.0 exact,
  `@electron/asar` ^3.2.0 (resolved 3.4.1), `rcedit` ^4.0.1.
- `bridge/` — reconstructed `SpeakEasyBridge` C# source (`Program.cs`, single
  file, C# 5-compatible) + `build.ps1` (in-box csc.exe, no SDK/NuGet) +
  `README.md` (protocol). Output: `bridge/out-bridge/SpeakEasyBridge.exe`.
- `build.ps1` — the pipeline (see its header for signing/sideload notes).
  Compiles the reconstructed bridge by default; `-UseSeedBridge` falls back
  to the shipped bridge exe in `resources-seed/`.
- `AppxManifest.template.xml` — installed manifest with version/identity
  placeholders; defaults reproduce the Store identity at 1.4.1.0.
- `icon.ico` — generated from `app/dist/assets/icon-512.png` (16–256px).
- `resources-seed/` — shipped bridge exe+config (fallback only, used with
  `-UseSeedBridge`; the config is also copied next to the reconstructed exe),
  dictionary, and tile assets copied
  from the installed package, plus `installed-files-sha256.txt` (size+SHA-256
  of every installed file, models included). Bundled Whisper models (~122 MB)
  are not duplicated here; `build.ps1` seeds them from the installed package,
  a `-SeedRoot`, or `resources-seed\models\` if populated. They can also be
  re-fetched from Hugging Face `Xenova/whisper-tiny.en` / `whisper-base.en`
  and checked against the recorded hashes.
- `out/` — build artifacts from the 2026-12-18 Lenovo run.

## Build (Windows)

```
powershell -ExecutionPolicy Bypass -File build.ps1            # 1.4.1.0, Store identity, reconstructed bridge
powershell -ExecutionPolicy Bypass -File build.ps1 -Sideload  # separate Dev identity/publisher
powershell -ExecutionPolicy Bypass -File build.ps1 -UseSeedBridge  # fallback: shipped bridge exe
```

Steps: npm install (electron dist self-heals via `node install.js` when npm
suppresses the postinstall) → `asar pack app` → copy Electron dist, prune
locales to en-US, drop `default_app.asar`/`version`, rename
`LICENSE`→`LICENSE.electron.txt` → rename exe + rcedit icon/version stamp →
compile reconstructed bridge via `bridge/build.ps1` (or seed it with
`-UseSeedBridge`) + copy dictionaries/models/assets → generate
`AppxManifest.xml` →
`makeappx pack` when available → zip layout → print sizes/SHA-256.

makeappx/signtool: not on the Lenovo (Windows Kits\10 has Catalogs/Redist/
UnionMetadata, no bin). Obtained without a system install from the NuGet
package `Microsoft.Windows.SDK.BuildTools` (10.0.28000.0) into
`C:\Users\justi\sdk-buildtools\pkg`; `build.ps1` searches PATH, `$env:MAKEAPPX`,
Windows Kits bin, and `%USERPROFILE%\sdk-buildtools`.

## Signing

- Store: upload the unsigned `.msix` to Partner Center; Microsoft signs it.
  Identity/Publisher must stay exactly as in the template defaults.
- Sideload: `-Sideload` build (Dev identity, Publisher
  `CN=ForgeFront Systems Dev`), self-signed cert with matching subject,
  `signtool sign /fd SHA256`, trust cert in **LocalMachine\TrustedPeople**
  (admin; CurrentUser\TrustedPeople alone fails deployment with
  `0x800B0109` root-not-trusted — verified 2026-12-18), then
  `Add-AppxPackage` **from the interactive console session** (deployment
  from an SSH/session-0 shell fails `0x80070005` "Failed to initialize
  PLM" — verified 2026-12-18; a one-off scheduled task in the console
  session works). Full commands in the `build.ps1` header. Never sideload
  over the Store identity. Remove with
  `Get-AppxPackage *SpeakEasybyForgeFrontDev* | Remove-AppxPackage` and
  delete the cert from the stores it was added to.
- Packaged executables cannot be launched directly from the WindowsApps
  install folder ("Access is denied" — verified for the bridge). Run the
  app by package activation (AUMID
  `ForgeFrontSystems.SpeakEasybyForgeFrontDev_3sgb2awt9ndce!SpeakEasy`)
  and the bridge under package identity via
  `Invoke-CommandInDesktopPackage -PackageFamilyName <family> -AppId SpeakEasy`.

## 2026-12-18 Lenovo build — results (integrated reconstructed bridge)

Built at `C:\Users\justi\speakeasy-reconstruct-2026-12-18\` with
`build.ps1` compiling `bridge/Program.cs` via `bridge/build.ps1`
(csc.exe, split WinMetadata refs). This supersedes the earlier same-day
build that seeded the shipped bridge exe (222,266,654 bytes,
`1BA759A3...F2DE`).

- `out\SpeakEasy_1.4.1.0_x64.msix` — 222,268,196 bytes, unsigned,
  SHA-256 `CEBB90E9888B0EF7D1D4F9C093E9CEEB39B66D3212A81E14033E0F7B46E537DC`.
  47 payload files; manifest Identity
  `ForgeFrontSystems.SpeakEasybyForgeFront`, Publisher
  `CN=8E906094-1F36-496B-A889-858E25A1FCB3`, Version 1.4.1.0.
- `out\SpeakEasy_1.4.1.0_x64-layout.zip` — 216,268,249 bytes, SHA-256
  `E872283A8DE15804E81425AF8D346CE3519E52D4C29404092988A1617E5D3AF5`
  (Lenovo `out\` only).
- `app\resources\bridge\SpeakEasyBridge.exe` inside the MSIX —
  reconstructed, 23,552 bytes, SHA-256
  `CD020ACA8535D05A0E6560139A5A3BDD953B7FD8970EFA260EDA1326562D7EF2`
  (shipped seed exe: 20,992 bytes; csc output hash varies per compile,
  size is stable at 23,552). `.config` shipped alongside, 171 bytes.
- `app.asar` — 40,142,408 bytes, SHA-256
  `560D87A89125D1D5222F3FCF4438B1F18DD34CBCA9D1A79DD4F4DED4FF4DE98F`.
- `SpeakEasy by ForgeFront.exe` — 225,722,880 bytes, SHA-256
  `6B9856D81246D7E4E7FF73FD4918402FB5774AFE2565015AE80E030D18739205`.
- Hostile audit tests (`speakeasy-audit-2026-12-18/tests`) against this
  tree's `app/`: hostile.mjs 24 pass / 0 fail, hostile2.mjs 2/0,
  hostile3.cjs 4/0. `app/` differs from audit `fixed-source/` only by
  `dist/vendor` + `dist/assets` and `package.json` productName/formatting.

### Sideload verification (Dev identity, 2026-12-18)

Dev build (`ForgeFrontSystems.SpeakEasybyForgeFrontDev` 1.4.1.0,
Publisher `CN=ForgeFront Systems Dev`) signed with a self-signed cert,
trusted in LocalMachine\TrustedPeople, installed alongside the Store
package from the interactive session. Both present and Status Ok:
Store 1.4.0.0 and Dev 1.4.1.0
(`...Dev_1.4.1.0_x64__3sgb2awt9ndce`).

- Bridge under package identity (`Invoke-CommandInDesktopPackage`):
  `--once` ping → `{"id":1,"ok":true,"result":{"pong":true,"packaged":true,"version":"1.0.0"}}`;
  `storeprobe` → `packaged:true`, `storeAvailable:true`,
  `catalogError:"Exception from HRESULT: 0x803F6107"`, empty
  products/addOnLicenses, `licenseIsActive:false`, `isTrial:true`
  (Dev identity is not Store-associated, so the catalog error is
  expected; Store-identity catalog/licensing can only be verified
  through the Store). Logs: `out/bridge-dev-ping.log`,
  `out/bridge-dev-storeprobe.log` (machineId redacted).
- Dev app selftest by package activation, whisper-base.en, 8.32s TTS
  WAV: `ok:true`, load 5,713 ms, transcribe 3,722 ms, 8 threads,
  crossOriginIsolated, transcript exact except brand spacing.
  Result: `out/selftest-dev-whisper-base.en.json`.
- Paste was not tested (no isolated target; keystrokes must not be
  injected into the foreground console).
- Cleanup done: Dev package uninstalled, cert removed from all stores,
  one-off scheduled task unregistered, Store package still 1.4.0.0
  Status Ok. The signed Dev MSIX remains on the Lenovo at
  `out\SpeakEasy_1.4.1.0_x64-dev.msix`; its cert is gone, so
  re-signing/re-trusting is required to install it again.

## Still missing / not done

- No Partner Center submission, no listing edits.
- Real-microphone Dictate Anywhere pass still owed before submission,
  including a paste test against an isolated target.
- Store-identity licensing/catalog/purchase flow unverified (only
  reachable via the Store-signed package); Dev-identity storeprobe
  catalog error above is the expected ceiling for sideload testing.
