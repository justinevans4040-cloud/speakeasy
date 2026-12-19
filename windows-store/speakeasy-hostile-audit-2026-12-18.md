# SpeakEasy Microsoft Store — Hostile-Loop Audit

**Date:** December 18, 2026
**Target:** SpeakEasy by ForgeFront, Microsoft Store version only. Product `9NN1J22323MG`, package `ForgeFrontSystems.SpeakEasybyForgeFront`, installed on the Lenovo at **v1.4.0.0** (winget source: msstore, status Ok).
**Order executed:** audit it, try to break it, fix what breaks, report. No submission, no deploy, no Store change was made.

## Verdict

SpeakEasy is real, coded, and performing. It is not theater. The shipped package contains a complete Electron dictation app: on-device Whisper (tiny.en and base.en bundled in the package), a Dictate Anywhere overlay with clipboard paste through a native bridge, Microsoft Store licensing through that same bridge, a session library in IndexedDB, six export formats, custom vocabulary, replacements, voice commands, 20 languages with downloadable multilingual models pinned by revision and verified by size and SHA-256 on the model weights.

It did not work perfectly. The hostile pass broke it in 14 places. Every break found is fixed in source at `~/workspace/speakeasy-audit-2026-12-18/fixed-source/` (version bumped to 1.4.1 there), verified by a 30-check hostile test suite that fails against the shipped code and passes against the fixed code. Nothing was submitted to Microsoft. The live Store build is still v1.4.0.0 with the breaks below in it until a 1.4.1 package is built and submitted on Justin's order.

## What was actually tested

1. **Installed package on the Lenovo.** `Get-AppxPackage` and winget confirm v1.4.0.0, publisher ForgeFront Systems, microphone capability and `runFullTrust` in the manifest, Electron runtime, `app.asar` (40 MB), `SpeakEasyBridge.exe`, bundled Whisper tiny.en + base.en ONNX weights, bundled spellcheck dictionary.
2. **Shipped ASR, end to end.** Generated an 8.32-second speech WAV with Windows TTS on the Lenovo and ran the installed Store exe's own selftest against both bundled models:
   - whisper-base.en: load 4,468 ms, transcribe 3,236 ms, 8 threads, cross-origin isolated. Transcript exact except brand spacing ("Speak easy by forge front writes my words down privately on this computer. The quick brown fox jumps over the lazy dog.").
   - whisper-tiny.en: load 2,487 ms, transcribe 1,616 ms. One word wrong ("rights" for "writes").
3. **Full source read.** Extracted `app.asar` from the installed package and read every line of app code: `index.js` (581), `preload.js`, `lib/licensing.js`, `lib/bridge.js`, `lib/models.js`, `dist/app.js` (994), `dist/lib/text.js`, `audio.js`, `asr.js`, `export.js`, `db.js`, `languages.js`, `policy.js`, `asr-worker.js`, `audio-processor.js`, `overlay.js`, `index.html`, `models-catalog.json`. No TODO/FIXME/stub/mock/sample-data placeholders exist in the app code.
4. **Hostile unit tests.** 30 checks across licensing, text processing, export, segmenter, ASR queue, and model manager. Shipped code: 14 pass / 10 fail on the main suite, 0/2 on ASR crash recovery, 3/4 on model completeness. Fixed code: 24/24, 2/2, 4/4.
5. **Live listing.** `winget show` against the Microsoft Store source returned the full live description, publisher, support URL, privacy URL, category, and pricing state (Free; Store free-trial flag: No — the 72-hour trial is in-app, as designed). The public Store web page itself returned no readable text to the fetch tool, so add-on dollar prices were not re-verified live today; in-app fallback prices are $2.99/month and $9.99 lifetime, matching the December 12, 2026 verified Store pricing. The bridge executable cannot be run outside package identity (Windows denies it), so live add-on catalog/prices through the bridge were not independently re-queried in this pass.

## Breaks found and fixed in source

### Money / licensing

1. **Lapsed monthly could stay paid (D3).** `normalizeStore` fell back to the product `isInUserCollection` ("owned") flag for monthly. A subscription can remain in the user's collection after it lapses, so an inactive monthly with no active license normalized to `plan: monthly` — paid access without payment. Fixed: owned-flag fallback is lifetime-durable only; monthly requires an active add-on license. Test-proven before and after.
2. **Paying monthly user could be locked out offline (D2).** If the Store verified a monthly plan without an expiration date, the signed cache evaluated to not-paid on the next offline launch. Fixed: cached monthly without expiration is trusted for one billing cycle (35 days) from verification.
3. **Double purchase race (D2).** The paywall disabled only the clicked buy button; the other plan stayed clickable during a Store purchase, allowing two concurrent purchase dialogs. Fixed: both buttons disabled and a re-entry guard.
4. **Purchase with no window (D1).** `purchase()` dereferenced `mainWindow` without a null check (caught, but proceeded with hwnd 0 into the bridge). Fixed: explicit guard with a clear message.

Licensing otherwise held under attack: fresh trial is exactly 72 hours; expiry works; a tampered trial record grants no new trial; lifetime survives offline indefinitely from the signed cache; monthly cache expires after expiration plus 3-day grace; a reliable Store answer with no purchase overrides the cache (refund path); catalog failure is treated as unreliable rather than "no purchase"; trial record is HMAC-signed, machine-bound, mirrored in the registry, earliest start wins, clock rollback does not buy time.

### Dictation correctness

5. **Voice commands ate legitimate words (D3).** Saying "the trial period ends Friday" produced "The trial. Ends Friday." Saying "use a comma here" produced "Use a, here." Punctuation commands matched anywhere in a phrase. Fixed: punctuation commands (period, comma, question mark, exclamation, semicolon, colon) apply only at the end of a phrase or standing alone; structural commands (new line, new paragraph, quotes, parens) still apply anywhere. Tradeoff stated plainly: "Hello period Next sentence" in one breath no longer converts the mid-phrase "period"; the end-of-phrase form ("Hello period") still works.
6. **Dictated parentheticals were deleted (D2).** `stripNonSpeech` removed every `[...]`, `(...)`, and `*...*` span, so "Hello (quietly) world" became "Hello world." Fixed: only known Whisper non-speech tags (`[music]`, `(laughs)`, `*sighs*`, music notes, etc.) are stripped; the user's asides stay.
7. **Polished mode broke grammar (D2).** Stutter removal turned "I had had enough" into "I had enough." Fixed: legitimate doubles (had had, that that, is is, etc.) are preserved.
8. **Text replacements cascaded (D2).** Rules `alpha = beta` plus `beta = gamma` turned dictated "alpha" into "gamma" because replacement output was re-matched. Fixed: single-pass replacement over the original text.
9. **Sentence-settle period arrived late (D1).** The segmenter reset `silentRun` to zero before copying it to `quietRun`, so the breath-cut settle waited a full extra pause. Fixed: silence count is captured before reset. Test-proven with synthetic frames.

Hallucination filtering held: quiet "Thank you." on silence is dropped; a loud, deliberate "Thank you." is kept. Custom vocabulary correction ("forge front" → "ForgeFront") works.

### Reliability / races

10. **ASR worker crash wedged dictation permanently (D3).** On worker error, only in-flight requests were rejected; queued phrases stayed pending forever and `busy` stayed true, so every later phrase queued behind a dead worker until app restart. Fixed: reject in-flight, queued, and preview jobs, reset state, terminate and respawn the worker. Test-proven.
11. **Dictate Anywhere over a room recording (D2).** Pressing the anywhere shortcut while the Dictation Room was recording set the main-process anywhere state active and showed a "Listening" overlay, but the renderer silently ignored the start because a recording existed. The next press stopped the room recording and delivered nothing. Fixed: renderer reports "Already dictating in SpeakEasy" on the overlay and cancels cleanly.
12. **Restart during finishing (D2).** `stopDictation` cleared `recording` before the transcription queue drained, so a new recording could start while the old one was still inserting text, delivering anywhere text, and writing session stats. Fixed: a finishing gate blocks new starts with a clear toast until the queue drains.
13. **Microphone test during recording (D1)** opened a second capture stream. Fixed: blocked with a status message. Microphone graph-construction failure also leaked the live stream; fixed to stop tracks and close the context.
14. **Corrupt settings could kill boot (D2).** Stored settings were merged without type checks; a wrong-typed value (older version, corruption, hand edit) crashed startup, e.g. `anywhereShortcut.replace` on a non-string. Fixed: full settings sanitizer with enum validation. Also, the settings form rewrote the field being typed in on every keystroke (caret jump in vocabulary/replacements); fixed to skip the active element.
15. **Incomplete model reported as downloaded (D2).** A downloaded model was "complete" if a `.complete` marker existed, even with model files deleted; the UI said Downloaded and every dictation failed at load. Bundled completeness checked only the decoder file. Fixed: every catalog file must exist at its pinned size. Test-proven.
16. **Bridge stdin crash / buffer growth (D2).** No `stdin` error handler (an EPIPE from a dead bridge could crash the main process), unbounded stdout buffer, and write failures never rejected the pending call. Fixed: error handler, 1 MB buffer cap with restart, write-callback rejection.
17. **Window stranded off-screen (D1).** Saved window position was restored without validation; disconnecting a monitor could strand the window off-screen, and non-numeric saved bounds produced NaN sizes. Fixed: validate and clamp to the current work area.
18. **Tray mode silently did nothing without Dictate Anywhere (D1).** Closing the window quit the app unless both tray mode and anywhere were enabled, despite the setting's own label. Fixed: tray mode works on its own. Overlay also repositions to the cursor's display on every show, and its last state is resent after load so the first "Starting…" state is not lost.
19. **IndexedDB transaction errors swallowed (D1).** A synchronous throw inside a transaction callback never rejected; session sort crashed on a missing `updatedAt`. Fixed both.

### Export

20. **DOCX invalid with control characters (D2).** A pasted control character in the transcript went into `word/document.xml` unescaped, making Word refuse the file. Fixed: XML-1.0-illegal characters stripped in `xmlEscape`. Verified inside the generated document XML, not just the ZIP container.
21. **Subtitle cues out of order and overlapping (D2).** SRT/VTT cues followed raw segment order with ends before starts and overlaps. Fixed: cues sorted by start, ends clamped to the next cue.
22. **Reserved Windows filename (D1).** A session titled "CON" exported as `CON 2026-12-18.txt`, a reserved device name. Fixed: reserved names prefixed, trailing dots/spaces trimmed. The save-dialog IPC also accepted unsanitized extension/name from the renderer; fixed in the main process.

### Security / privacy surface

23. **Path containment prefix weakness (D1).** The `app://` file server and model resolver used bare `startsWith` prefix checks, which a sibling directory sharing the prefix (e.g. `dist-evil`) would pass. Fixed: boundary-aware containment in both. Malformed percent-encoding in a request URL threw unhandled; fixed to return 400. Shortcut preference validation tightened to well-formed accelerators.
24. **Stale support email (D2).** In-app support link and privacy policy pointed at `justin@wakeforged.com`, the address Justin directed replaced on December 4, 2026. Fixed in source to `wake.ubuntuserver@gmail.com`. The live Store listing's Publisher Support Url still shows the old address; that is a Partner Center edit, not done in this pass.

Privacy claims verified in code: renderer CSP `connect-src 'self'`, navigation and window-open denied, permission handler grants only media/clipboard to the app origin, spellchecker dictionary seeded locally with download URL pointed at an invalid host, ASR worker `allowRemoteModels = false`, model downloads only from the main process to pinned Hugging Face revisions, no analytics/ads/account code anywhere in the app source. The only network destinations in app code are Hugging Face model files (user-initiated), Microsoft Store through the bridge, and user-clicked external links (Store review/product page, Microsoft account subscriptions, support mailto, Windows microphone settings).

## Listing claims vs. code

The live Store description (via winget) is substantially true. Four claims overstate what the code does and should be corrected in Partner Center or in code on Justin's direction; none were changed in this pass:

- **"Raw mode keeps exactly what you said."** Raw still applies non-speech-tag stripping, hallucination filtering, voice commands, custom vocabulary, replacements, smart capitalization, and automatic punctuation per their toggles. Raw vs. Polished differs only in filler/stutter removal and sentence finishing.
- **"Choose your own shortcut."** Six preset shortcuts, not an arbitrary binding.
- **"Delete any session — or everything — in one click."** Deletion requires a confirmation dialog, and "everything" deletes sessions and recordings; settings, downloaded models, and license state remain.
- **"Keyboard shortcuts for everything."** Shortcuts cover dictation, anywhere, export, copy, new session, and settings — not everything.
- **"Checked against a fixed fingerprint"** for downloaded models: ONNX weights are SHA-256-verified; config/tokenizer files are size-verified only.
- **"Your clipboard is put back afterwards"** holds when auto-paste succeeds and restore is enabled (both defaults); on paste failure the dictated text stays on the clipboard and the overlay says so.

## Process gap that matters most

**The canonical v1.4.0 source is not in GitHub and was not found on the Lenovo.** The GitHub `speakeasy` repo's last commit is August 17, 2026 (v1.2-era, including the Uptodown pack); the Store build is v1.4.0.0. A search of the Lenovo's ForgeFront/WORKSPACE/Apps/Documents/Desktop/Downloads trees found no `package.json` named `speakeasy`. The only complete v1.4.0 source recovered in this audit is the code inside the shipped `app.asar`, extracted to `~/workspace/speakeasy-audit-2026-12-18/extracted/`, with fixes applied in `~/workspace/speakeasy-audit-2026-12-18/fixed-source/` (app code only; the vendored transformers.js/WASM and image assets are unchanged and were not copied). If the build machine or folder that produced 1.4.0 still exists, the fixes must be merged there; if it does not, the fixed-source tree is now the most complete SpeakEasy source that exists, and it still lacks the bridge C# source, packaging scripts, and Store submission assets. That is the single biggest risk to shipping 1.4.1.

## Files

- This report: `~/workspace/your_files/speakeasy-hostile-audit-2026-12-18.md`
- Extracted shipped source (v1.4.0, unmodified): `~/workspace/speakeasy-audit-2026-12-18/extracted/` plus `app.asar`
- Fixed source (v1.4.1): `~/workspace/speakeasy-audit-2026-12-18/fixed-source/`
- Hostile tests: `~/workspace/speakeasy-audit-2026-12-18/tests/hostile.mjs`, `hostile2.mjs`, `hostile3.cjs` — run against `../extracted` to reproduce the breaks, against `../fixed-source` to verify the fixes (24/24, 2/2, 4/4; all fixed files pass `node --check`).

## Not done, by order

No package built, nothing submitted to Partner Center, no listing edited, no price or trial changed. Next step on Justin's order: locate or reconstruct the 1.4.x build pipeline (bridge source + packaging), merge the fixed-source changes, build 1.4.1, run the selftest plus a real-microphone Dictate Anywhere pass on the Lenovo, verify live add-on prices in Partner Center, correct the listing claims and support email, then submit.
