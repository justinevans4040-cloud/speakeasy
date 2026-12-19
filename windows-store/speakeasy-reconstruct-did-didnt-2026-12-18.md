# SpeakEasy reconstruction — did / didn't list

**Date:** December 18, 2026
**Order:** reconstruct the build pipeline, do all the other things from the hostile audit, make a list, follow it, report what was done and not done.
**Tree:** `~/workspace/speakeasy-reconstruct-2026-12-18/`

## The list, and where each item landed

### Did

1. **Bridge C# source reconstructed** — `bridge/Program.cs` (~1,050 lines, C# 5 / .NET Framework 4.7.2, no NuGet): newline-JSON stdio, `ready`/`licenseChanged` events, `ping`/`machine`/`status`/`purchase`/`paste`/`exit`, hand-rolled JSON, `Windows.Services.Store` licensing + purchase, `IInitializeWithWindow`, `OfflineLicensesChanged`, packaged detection, MachineGuid, SendInput Ctrl+V, `--once` and `storeprobe` diagnostics. Every field the shipped exe emitted is emitted.
2. **Bridge compiles on the Lenovo** with in-box csc + split WinMetadata winmds (`bridge/build.ps1`, no SDK needed): `SpeakEasyBridge.exe` 23,552 bytes x64 (shipped was 20,992).
3. **Bridge protocol tested unpackaged:** ready, ping/pong, machine, status (packaged:false, catalogError stated), unknown command, bad JSON, purchase refusal, paste no-foreground, exit, EOF, `--once`, `storeprobe` — all correct, exit code 0.
4. **Electron version identified:** 43.2.0 (Chrome 150.0.7871.129, Node 24.18.0) from the shipped exe; every Electron dist file in the rebuilt layout is byte-size-identical to the installed package.
5. **Complete app source tree assembled** — `app/` = audit fixed-source v1.4.1 + `dist/vendor` (transformers.js/WASM) + `dist/assets` from the extracted asar. Diff vs fixed-source: only vendor/assets added and package.json productName/formatting.
6. **Packaging pipeline written** — `build.ps1`: npm install, asar pack, Electron dist + locale prune, exe rename + rcedit icon/version stamp, bridge compile, dictionary/models/tile-assets copy, manifest generation, makeappx pack, layout zip, sizes/hashes. `-Sideload` Dev-identity variant and `-UseSeedBridge` fallback included. makeappx/signtool obtained from NuGet SDK BuildTools into the Lenovo user folder, no system install.
7. **Manifest reproduced exactly** — Identity `ForgeFrontSystems.SpeakEasybyForgeFront`, Publisher `CN=8E906094-1F36-496B-A889-858E25A1FCB3`, runFullTrust + microphone, PhoneIdentity GUIDs preserved, version 1.4.1.0.
8. **v1.4.1.0 MSIX built** — `out/SpeakEasy_1.4.1.0_x64.msix`, 222,268,196 bytes, SHA-256 `CEBB90E9888B0EF7D1D4F9C093E9CEEB39B66D3212A81E14033E0F7B46E537DC`, unsigned (Microsoft signs on Partner Center upload). 47 payload files. app.asar 40,142,408 bytes. Reconstructed bridge verified inside the package (23,552 bytes).
9. **Hostile tests re-run against the reconstructed tree:** 24/24, 2/2, 4/4 — all 14 audit breaks stay fixed.
10. **Unpackaged selftest passed both models** on the Lenovo (base.en exact transcript except brand spacing; tiny.en one word wrong — identical to the Store build's audit results).
11. **Sideload install/run verified without touching the Store version:** Dev-identity build signed with a self-signed cert, installed alongside Store 1.4.0.0 (both Status Ok), bridge under package identity answered ping `packaged:true` and storeprobe `packaged:true, storeAvailable:true` (catalog error `0x803F6107` — expected, Dev identity is not Store-associated), Dev app selftest base.en ok:true exact transcript. Then Dev package uninstalled, cert removed from every store, test task/scripts deleted. Store install still 1.4.0.0, Status Ok, verified after cleanup.
12. **Support email fixed everywhere in source** — `wake.ubuntuserver@gmail.com` in app and privacy policy; no `justin@wakeforged.com` remains in the tree (grep-verified).
13. **Listing overclaims corrected in draft** — `listing-corrected-2026-12-18.md`: Raw mode wording, six named shortcut presets, delete wording, named keyboard shortcuts, fingerprint wording (weights SHA-256, config/tokenizer exact size), clipboard-restore conditions, support email, corrected short description and features. Live listing pulled via winget first; old claims and old email grep-absent from the corrected copy.
14. **Partner Center change checklist written** in the listing draft: description, short description, features, support email, Publisher Support Url, privacy contact check, add-on price verification, screenshot caption sweep.

### Didn't

1. **No Partner Center submission.** The unsigned 1.4.1.0 MSIX is built and ready; uploading it waits on Justin's order.
2. **No live listing edit.** Support Url still shows `mailto:justin@wakeforged.com` and the overclaim wording is still live until the corrected draft is entered in Partner Center on Justin's order.
3. **Add-on prices not re-verified live.** Winget returns no add-on prices; $2.99/month and $9.99 lifetime are the in-app fallbacks matching December 12 verified pricing. Verify in Partner Center before submitting.
4. **Store-identity licensing/catalog/purchase not verified in the new build.** That only works under the Store-signed package identity. Dev sideload proved packaged:true and storeAvailable:true; catalog, purchase dialog, and licenseChanged event proof comes after Store signing.
5. **Real-microphone Dictate Anywhere pass not run, paste `sent=4` not proven.** No keystrokes were injected into Justin's console session. Paste code compiles and follows the shipped protocol; first proof is a hands-on pass on the Lenovo.
6. **Signed Dev MSIX left on the Lenovo only** (`out\SpeakEasy_1.4.1.0_x64-dev.msix`); its cert was deleted in cleanup, so reinstalling it needs a fresh cert + trust.
7. **Original 1.4.0 build folder still not found.** This tree replaces it: app source, bridge source, packaging, manifest, listing draft, and submission artifact all live in `~/workspace/speakeasy-reconstruct-2026-12-18/` and on the Lenovo at `C:\Users\justi\speakeasy-reconstruct-2026-12-18\`.

## Files

- Submission artifact: `~/workspace/speakeasy-reconstruct-2026-12-18/out/SpeakEasy_1.4.1.0_x64.msix`
- Build: `~/workspace/speakeasy-reconstruct-2026-12-18/build.ps1`, `README.md`
- Bridge: `~/workspace/speakeasy-reconstruct-2026-12-18/bridge/Program.cs`, `bridge/build.ps1`, `bridge/README.md`
- Listing draft + Partner Center checklist: `~/workspace/speakeasy-reconstruct-2026-12-18/listing-corrected-2026-12-18.md`
- Audit: `~/workspace/your_files/speakeasy-hostile-audit-2026-12-18.md`
