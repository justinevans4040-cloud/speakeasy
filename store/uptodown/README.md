# SpeakEasy — Uptodown Android pack

Submit-ready listing materials for Uptodown. **Create a new SpeakEasy app** — do not reuse RackRunner draft `1000814162`.

## Contents

| File | Use |
|------|-----|
| `SpeakEasy-1.2.0.apk` | App binary — **GitHub Release asset** (not in git; `*.apk` is ignored) |
| `icon-512.png` | Listing icon |
| `featured-1024x500.png` | Featured banner |
| `screenshots/` | Store frames (1920×1080) |
| `LISTING-PASTE.txt` | Name, short/full description, licensing |
| `UPTODOWN-README.txt` | Operator upload checklist |

## Upload

1. https://developers.uptodown.com → **Add new app**
2. APK from the matching GitHub Release (or Desktop `SpeakEasy-UPTODOWN`)
3. Icon + screenshots + paste from `LISTING-PASTE.txt`

## Verified (pack)

- Package: `com.wakeforged.speakeasy`
- Version: `1.2.0` (versionCode `2`)
- Signed: WakeForged (`apksigner verify` exit 0)
- Android shell unlocks full dictation (Stripe paywall later)

Privacy: [PRIVACY.md](../../PRIVACY.md)
