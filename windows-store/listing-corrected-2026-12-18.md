# SpeakEasy by ForgeFront — Corrected Microsoft Store Listing Draft

**Status: DRAFT — NOT submitted.** No Partner Center field was changed, no package was built, and nothing was sent to Microsoft in this pass.

**Product:** SpeakEasy by ForgeFront, Microsoft Store ID `9NN1J22323MG`, publisher ForgeFront Systems, category Productivity.

**Live listing read:** December 18, 2026, through winget on the Lenovo (`winget show --id 9NN1J22323MG --source msstore`). Live state returned: Pricing Free, Free Trial No (the 72-hour trial runs in-app), Publisher Support Url `mailto:justin@wakeforged.com`, full description as corrected below.

**Audit source:** `~/workspace/your_files/speakeasy-hostile-audit-2026-12-18.md`, section "Listing claims vs. code," checked against the fixed source at `~/workspace/speakeasy-audit-2026-12-18/fixed-source/`.

**Price note (outside the listing copy):** winget returns no add-on dollar prices, so $2.99/month and $9.99 lifetime were not re-verified live on December 18, 2026. Those figures are the in-app fallback prices in the shipped code (`dist/app.js`, `dist/index.html`) and match the December 12, 2026 verified Store pricing recorded in the audit. Verify both add-on prices in Partner Center before submitting this copy.

## Corrections applied

| Live claim | Corrected wording in the draft below |
| --- | --- |
| "Raw mode keeps exactly what you said." | Raw skips the Polished cleanup — no stutter fixing, no added sentence-ending punctuation, filler removal only with its setting on — and voice commands, custom vocabulary, replacements, smart capitalization, and automatic punctuation still apply per their settings; non-speech tags are stripped and hallucinated phrases on silence are dropped in both modes. |
| "Choose your own shortcut." | Pick from six presets: Ctrl+Shift+Space, Ctrl+Alt+Space, Alt+Shift+D, Ctrl+Alt+D, F9, F10. |
| "Delete any session — or everything — in one click." | Delete a session, or delete all sessions and recordings, with a confirmation step first; settings, downloaded models, and purchases stay in place. |
| "Keyboard shortcuts for everything" | The six named shortcuts: start/stop dictating, Dictate Anywhere, export, copy transcript, new session, settings. |
| "checked against a fixed fingerprint" | Model weights pass a SHA-256 check; config and tokenizer files pass an exact-size check; downloads come from pinned revisions. |
| "Your clipboard is put back afterwards." | Auto-paste and clipboard restore are on by default and restore the previous clipboard text after a successful paste; with auto-paste or restore off, or when a paste does not go through, the dictated text stays on the clipboard and the overlay says so. |
| Support email `justin@wakeforged.com` | `wake.ubuntuserver@gmail.com` in the listing copy and in the Partner Center support fields. |

True claims kept as written in substance: 72-hour full-access trial from first launch with no card and no sign-up, $2.99/month and $9.99 lifetime (price note above), on-device Whisper dictation with no account and no internet connection required, built-in English models, 20 languages with translation to English, three quality levels, session library with six export formats, custom vocabulary, replacements, voice commands, tray mode.

---

## Corrected listing copy — Description field

Copy everything between the two rules into the Partner Center Description field.

---

Talk. SpeakEasy writes it down — privately, on your PC.

SpeakEasy turns your voice into clean, editable text with a Whisper speech engine that runs entirely on your computer. Your audio never leaves your PC, there is no account to create, and dictation keeps working with no internet connection at all.

TRY EVERYTHING FREE FOR 3 DAYS
Every feature is unlocked for 72 hours from the first launch. No card, no sign-up. After the trial, keep SpeakEasy for $2.99 a month or unlock it forever with a one-time $9.99 Lifetime purchase. Your sessions are always yours to read, copy and export, even if you decide not to buy.

THE DICTATION ROOM
• Press Start (or Ctrl+Enter) and talk naturally. Text appears phrase by phrase while you speak, with a live preview of what SpeakEasy is hearing.
• Raw mode skips the Polished cleanup: no stutter fixing, no added sentence-ending punctuation, and filler removal only with its setting on. Your voice commands, custom vocabulary, replacements, smart capitalization and automatic punctuation settings still apply in Raw, and SpeakEasy strips non-speech tags like [music] and drops hallucinated phrases on silence in both modes. Polished mode removes "um" and "uh", fixes stutters, capitalizes sentences and finishes punctuation.
• Edit anything by typing. New words go exactly where you click, or always at the end — your choice.
• Voice commands: "new line", "new paragraph", "comma", "period", "question mark", "open quote", "scratch that", "stop dictating" and more.

DICTATE ANYWHERE
Press Ctrl+Shift+Space in any app — email, Word, a browser, chat — speak, press it again, and SpeakEasy types the text where you were working. A small overlay shows what it hears. Pick your Dictate Anywhere shortcut from six presets — Ctrl+Shift+Space, Ctrl+Alt+Space, Alt+Shift+D, Ctrl+Alt+D, F9 or F10 — and keep SpeakEasy in the system tray so it is always ready. Auto-paste and clipboard restore are on by default: after SpeakEasy pastes your text, it puts your previous clipboard text back. With auto-paste or clipboard restore off, or when a paste does not go through, your dictated text stays on the clipboard ready for you to paste, and the overlay tells you it is there.

YOUR WORDS, YOUR VOCABULARY
• Custom vocabulary corrects names, brands and jargon to your spelling ("Forge Front" → "ForgeFront").
• Text replacements expand short phrases into anything: "sign off" → your full signature.
• Profanity masking and filler-word removal, each with its own setting.

20 LANGUAGES AND TRANSLATION
English models are built in. Choose from 19 more languages — Spanish, French, German, Portuguese, Italian, Dutch, Japanese, Chinese, Korean, Hindi and more — or speak any of them and get English text. Additional models download once from pinned revisions: the model weights pass a SHA-256 check and the config and tokenizer files pass an exact-size check before the model goes to work, and then dictation runs offline.

THREE QUALITY LEVELS
Fast (Whisper tiny.en) and Balanced (Whisper base.en) are built in and ready the moment you install. Best Accuracy is a one-time download for the most precise transcripts.

SESSIONS LIBRARY
Every dictation is saved on your PC as a session you can title, search, reopen, copy and export. Export to Word (.docx), Markdown, plain text, JSON, or subtitles (.srt and .vtt) with timings. Keep the audio with each session to replay or export as WAV, with the setting on.

BUILT FOR PRIVACY
• Speech recognition runs on your PC. Audio and transcripts are never uploaded.
• The SpeakEasy window itself has no internet access.
• No account, no ads, no analytics, no tracking.
• Delete any session from the Sessions library, or delete all sessions and recordings from Settings — SpeakEasy asks you to confirm first, and your settings, downloaded models and purchases stay in place.

COMFORTABLE FOR EVERYONE
Keyboard shortcuts for the work you repeat — Ctrl+Enter starts and stops dictation, your Dictate Anywhere shortcut types into any app, Ctrl+S exports, Ctrl+Shift+C copies the whole transcript, Ctrl+N starts a new session and Ctrl+, opens Settings — plus full screen-reader labels, adjustable text size, high-contrast and reduced-motion options, and sound cues when dictation starts and stops, with the setting on.

Purchases are handled by Microsoft Store. Monthly plans renew until cancelled in your Microsoft account; Lifetime is a single payment.

Support: wake.ubuntuserver@gmail.com

---

## Corrected listing copy — Short description field

Private on-device dictation for Windows. Talk and SpeakEasy writes it down on your PC — no account, no uploads, 72-hour free trial, Dictate Anywhere in any app, 20 languages.

## Corrected listing copy — Features field

- On-device Whisper dictation — audio and transcripts never leave your PC
- 72-hour full-access trial, then $2.99/month or $9.99 Lifetime
- Dictate Anywhere in any app, with six preset shortcuts and clipboard restore
- Raw and Polished writing modes, voice commands, custom vocabulary and replacements
- 20 languages with translation to English; Fast and Balanced models built in
- Session library with Word, Markdown, text, JSON and subtitle export

---

## Partner Center change checklist — NOT submitted

Every item below is pending Justin's order. Nothing on this list has been entered, saved, or submitted.

- [ ] **Store listing → Description:** replace the full live description with the corrected Description copy above.
- [ ] **Store listing → Short description:** replace with the corrected short description above; check the current field first for any of the six corrected claims.
- [ ] **Store listing → Features:** replace with the six corrected feature bullets above; check the current bullets first for "exactly what you said," "choose your own shortcut," "one click," "shortcuts for everything," and "fingerprint."
- [ ] **Support contact info → Support email:** set to `wake.ubuntuserver@gmail.com`, replacing `justin@wakeforged.com`.
- [ ] **Support contact info → Support website / Publisher Support Url:** set to `mailto:wake.ubuntuserver@gmail.com`, replacing the live `mailto:justin@wakeforged.com` returned by winget on December 18, 2026. If Partner Center requires an https URL in this field, enter the support page Justin names and keep the email in the support email field and the Description.
- [ ] **Privacy policy:** open the live privacy policy URL returned by winget and confirm the contact address inside it reads `wake.ubuntuserver@gmail.com`; replace the hosted policy text if it still carries `justin@wakeforged.com`. The in-app policy in fixed source already carries the new address.
- [ ] **Add-ons → pricing:** verify the monthly add-on at $2.99/month and the Lifetime add-on at $9.99 in Partner Center before submitting; winget does not return add-on prices and they were not re-verified live on December 18, 2026.
- [ ] **Pricing and availability:** leave as is — Free download, no Store free trial; the 72-hour trial runs in-app from first launch.
- [ ] **Screenshots and captions:** check every caption for the six corrected claims and the old support email before submitting.
- [ ] **Submit:** only on Justin's order, with the 1.4.1 package or as a listing-only update, per his direction.
