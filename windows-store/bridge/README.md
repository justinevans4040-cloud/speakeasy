# SpeakEasyBridge

Native bridge for SpeakEasy by ForgeFront. One small .NET Framework 4.7.2
console exe that gives the Electron app the three things it cannot do
itself:

1. **Microsoft Store licensing** — `Windows.Services.Store` (`StoreContext`):
   app/add-on licenses, associated add-on catalog, purchase dialog.
2. **Machine identity** — `MachineGuid` from
   `HKLM\SOFTWARE\Microsoft\Cryptography` (64-bit registry view), used to
   bind the signed trial record.
3. **Paste anywhere** — `SendInput` Ctrl+V into the foreground app for
   Dictate Anywhere, after waiting for the shortcut modifiers to release.

Reconstructed 2026-12-18. The original C# source was not in GitHub or on
the build machine; this is a clean-room reimplementation matching the
shipped bridge's protocol (from `lib/bridge.js`, `lib/licensing.js`,
`index.js` in the v1.4.1 fixed source) and its observable API/string
surface. No third-party dependencies — JSON is hand-rolled
(`Json.ParseObject` / `Json.Stringify`), no Newtonsoft.

## Build

Any Windows 10/11 machine with .NET Framework 4.7.2+. No SDK or NuGet:
the compiler is the in-box `csc.exe`, and the only references are the
WinRT metadata and `System.Runtime.WindowsRuntime.dll` from the
framework directory (for `IAsyncOperation<T>.AsTask()`). Windows ships
split per-namespace metadata in `C:\Windows\System32\WinMetadata\`
(`Windows.Services.winmd` + `Windows.Foundation.winmd` is all this
bridge needs — verified on the Lenovo, which has no unified
`Windows.winmd` there); if a Windows SDK is installed, `build.ps1`
prefers its unified `UnionMetadata\<version>\Windows.winmd`.

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
# -> .\out-bridge\SpeakEasyBridge.exe   (x64, optimized)
powershell -ExecutionPolicy Bypass -File .\build.ps1 -Platform AnyCPU
```

Equivalent raw command:

```bat
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:exe ^
  /platform:x64 /optimize+ /out:out-bridge\SpeakEasyBridge.exe ^
  /reference:C:\Windows\System32\WinMetadata\Windows.Services.winmd ^
  /reference:C:\Windows\System32\WinMetadata\Windows.Foundation.winmd ^
  /reference:C:\Windows\Microsoft.NET\Framework64\v4.0.30319\System.Runtime.WindowsRuntime.dll ^
  /reference:System.dll /reference:System.Core.dll Program.cs
```

Placement: dev builds are picked up from `bridge\out-bridge\` next to the
app folder; the Store package ships it at
`resources\bridge\SpeakEasyBridge.exe` inside the MSIX, where it runs
with package identity (required for Store licensing).

## Protocol

Newline-delimited JSON over stdio. The app spawns one long-lived process
(`windowsHide`, no arguments) and matches replies by `id`.

On startup the bridge emits one event line:

```json
{"event":"ready","packaged":true,"version":"1.0.0","packageFullName":"ForgeFrontSystems.SpeakEasybyForgeFront_1.4.0.0_x64__...","machineId":"...","storeAvailable":true}
```

`packaged` is detected with `GetCurrentPackageFullName` (kernel32):
`APPMODEL_ERROR_NO_PACKAGE` (15700) means no package identity, in which
case `packageFullName` is `null` and Store calls report unavailable
instead of throwing.

Requests are `{"id":<n>,"cmd":<name>,...}`; replies are
`{"id":<n>,"ok":true,"result":{...}}` or
`{"id":<n>,"ok":false,"error":"...","hresult":<int>}`.

| cmd | extra fields | result |
|---|---|---|
| `ping` | — | `{"pong":true,"packaged":bool,"version":"1.0.0"}` |
| `machine` | — | `{"machineId":"<MachineGuid, lowercase>","packaged":bool,"version":...,"packageFullName":...}` |
| `status` | — | full Store snapshot, below |
| `purchase` | `storeId`, `hwnd` (string) | `{"status":"Succeeded"\|"AlreadyPurchased"\|"NotPurchased"\|"NetworkError"\|"ServerError","storeId":...,"extendedError":...,"hresult":...}` |
| `paste` | — | `{"sent":4,"foreground":"<hwnd>","hwnd":"<hwnd>","reason":null}` — `sent` is the `SendInput` count; the app treats `sent === 4` as pasted |
| `exit` | — | replies if an `id` was given, then the process exits |

Unsolicited event, from `StoreContext.OfflineLicensesChanged`:

```json
{"event":"licenseChanged"}
```

The app responds by re-running `status` and re-evaluating entitlement.

### `status` result

```json
{
  "packaged": true,
  "version": "1.0.0",
  "packageFullName": "ForgeFrontSystems.SpeakEasybyForgeFront_...",
  "machineId": "...",
  "storeAvailable": true,
  "products": [
    {
      "storeId": "9...", "offerToken": "speakeasy_monthly",
      "title": "...", "description": "...", "kind": "Subscription",
      "formattedPrice": "$2.99", "formattedRecurrencePrice": "$2.99/month",
      "isInUserCollection": false, "hasTrial": false,
      "subscription": {"period":1,"unit":"Month","hasTrial":false,
                       "isTrial":false,"trialPeriod":0,"trialUnit":"Day"}
    }
  ],
  "addOnLicenses": [
    {"skuStoreId":"9.../0001","offerToken":"speakeasy_monthly",
     "isActive":true,"expiration":"2027-01-18T00:00:00.000Z"}
  ],
  "catalogCount": 2, "addOnCount": 1,
  "catalogError": null, "licenseError": null,
  "licenseIsActive": true, "isTrial": false
}
```

Notes the app depends on (`lib/licensing.js` `normalizeStore`):

- `packaged:false` or `storeAvailable:false` → Store answer is
  unreliable; the signed offline cache decides access.
- `catalogError` set with no active plan found → also unreliable
  (a failed catalog load must not read as "no purchase").
- Plans are matched by `offerToken` (`speakeasy_monthly` /
  `speakeasy_lifetime` and spelling variants), falling back to mapping
  `addOnLicenses[].skuStoreId` (before the `/`) through the catalog.
- Monthly requires an **active** add-on license; the durable lifetime
  plan may fall back to `isInUserCollection`.
- `expiration` is ISO-8601 UTC, or `null` for durables (far-future
  Store expiration is normalized to `null`).
- The catalog query asks for `Durable` + `Subscription` product kinds.

### `purchase`

`hwnd` is the Electron main window handle as a decimal string. The
bridge initializes the `StoreContext` with it via `IInitializeWithWindow`
so the Store purchase dialog is owned by the app window, then calls
`RequestPurchaseAsync(storeId)`. `status` is the `StorePurchaseStatus`
name verbatim; `extendedError`/`hresult` are present when the Store
returns an extended error. The app allows 10 minutes for this call.

### `paste`

Waits up to 2 s for Shift/Ctrl/Alt/Win to be released (Dictate Anywhere
is triggered by a modifier shortcut; sending early would produce
Ctrl+Shift+V), then `SendInput`s Ctrl down, V down, V up, Ctrl up into
whatever window is foreground. The dictated text itself travels via the
clipboard, set by the app before calling `paste`. `sent:0` with a
`reason` means no foreground window; a partial `sent` includes the
Win32 error as `hresult`.

## Diagnostic modes

Not used by the app; for build-machine checks:

```bat
SpeakEasyBridge.exe storeprobe
:: prints the status result as one JSON line and exits

echo {"id":1,"cmd":"ping"} | SpeakEasyBridge.exe --once
:: handles one request line, prints the reply, exits (no ready event)

SpeakEasyBridge.exe --once "{\"id\":2,\"cmd\":\"machine\"}"
```

Outside package identity (running the exe directly), `status` /
`storeprobe` report `packaged:false`, `storeAvailable:false`, empty
`products`/`addOnLicenses`, and a `catalogError` explaining why — the
Store APIs only answer for the packaged app. `ping`, `machine`, and
`paste` work unpackaged.

## Files

- `Program.cs` — the whole bridge, single file, deliberately C# 5
  compatible: the in-box Framework `csc.exe` is the old C# 5 compiler
  (it rejects `/langversion:7.3`), so no interpolation, `?.`, or
  `out var` anywhere in the source.
- `build.ps1` — csc build described above.
- `out-bridge/SpeakEasyBridge.exe` — build output (not source).
