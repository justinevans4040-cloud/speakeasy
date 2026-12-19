// SpeakEasyBridge.exe — native bridge for SpeakEasy by ForgeFront.
//
// Reconstructed 2026-12-18 from the shipped bridge's observable protocol
// (lib/bridge.js, lib/licensing.js, index.js in the v1.4.1 fixed source)
// and the strings/API surface of the installed SpeakEasyBridge.exe
// (.NET Framework 4.7.2, 20,992 bytes). The original C# source was not
// recovered; this is a clean-room reimplementation of the same protocol.
//
// Protocol: newline-delimited JSON over stdio, one long-lived process.
//   On startup the bridge emits:  {"event":"ready","packaged":bool,...}
//   Requests:  {"id":<n>,"cmd":"machine"|"status"|"purchase"|"paste"|"ping"|"exit", ...}
//   Replies:   {"id":<n>,"ok":true,"result":{...}}
//              {"id":<n>,"ok":false,"error":"...","hresult":<int>}
//   Unsolicited event when the Store license changes:
//              {"event":"licenseChanged"}
//
// Extra modes (diagnostics, not used by the app):
//   SpeakEasyBridge.exe --once [json]   handle one request line, print the
//                                       reply, exit (no "ready" event)
//   SpeakEasyBridge.exe storeprobe      print the "status" result as one
//                                       JSON line and exit
//
// No third-party dependencies: JSON is hand-rolled (ParseObject/Stringify),
// Store access is Windows.Services.Store via Windows.winmd.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;
using Windows.Foundation;
using Windows.Services.Store;

[assembly: AssemblyTitle("SpeakEasyBridge")]
[assembly: AssemblyProduct("SpeakEasy by ForgeFront")]
[assembly: AssemblyCompany("ForgeFront Systems")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace SpeakEasyBridge
{
    internal static class Program
    {
        private const string BridgeVersion = "1.0.0";

        private static readonly object OutLock = new object();
        private static StreamWriter _out;

        private static bool _packaged;
        private static string _packageFullName;
        private static string _machineId;

        private static StoreContext _storeContext;
        private static IntPtr _initializedHwnd = IntPtr.Zero;

        private static int Main(string[] args)
        {
            Console.InputEncoding = new UTF8Encoding(false);
            _out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            _out.AutoFlush = true;

            _packageFullName = GetPackageFullName();
            _packaged = _packageFullName != null;
            _machineId = ReadMachineGuid();

            bool once = false;
            bool storeprobe = false;
            string onceArg = null;
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--once")
                {
                    once = true;
                    if (i + 1 < args.Length && args[i + 1].TrimStart().StartsWith("{"))
                        onceArg = args[++i];
                }
                else if (a == "storeprobe" || a == "--storeprobe")
                {
                    storeprobe = true;
                }
                // Unknown arguments are ignored: the app spawns us with none.
            }

            if (storeprobe)
            {
                WriteJson(BuildStatus());
                return 0;
            }

            if (once)
            {
                string line = onceArg ?? Console.In.ReadLine();
                if (!string.IsNullOrWhiteSpace(line))
                    HandleLine(line.Trim());
                return 0;
            }

            SubscribeLicenseChanged();
            WriteJson(Obj(
                "event", "ready",
                "packaged", _packaged,
                "version", BridgeVersion,
                "packageFullName", _packageFullName,
                "machineId", _machineId,
                "storeAvailable", _packaged));

            string input;
            while ((input = Console.In.ReadLine()) != null)
            {
                input = input.Trim();
                if (input.Length == 0) continue;
                if (HandleLine(input)) break; // "exit"
            }
            return 0;
        }

        // Returns true when the process should exit.
        private static bool HandleLine(string line)
        {
            Dictionary<string, object> req;
            try
            {
                req = Json.ParseObject(line);
            }
            catch (Exception ex)
            {
                WriteJson(Obj("id", null, "ok", false, "error", "bad json: " + ex.Message));
                return false;
            }

            object id = Get(req, "id");
            string cmd = GetString(req, "cmd") ?? "";

            try
            {
                switch (cmd)
                {
                    case "ping":
                        Reply(id, Obj("pong", true, "packaged", _packaged, "version", BridgeVersion));
                        return false;

                    case "machine":
                        Reply(id, Obj(
                            "machineId", _machineId,
                            "packaged", _packaged,
                            "version", BridgeVersion,
                            "packageFullName", _packageFullName));
                        return false;

                    case "status":
                    case "storeprobe":
                        Reply(id, BuildStatus());
                        return false;

                    case "purchase":
                        Reply(id, Purchase(GetString(req, "storeId"), ParseHwnd(Get(req, "hwnd"))));
                        return false;

                    case "paste":
                        Reply(id, Paste());
                        return false;

                    case "exit":
                        if (id != null) Reply(id, Obj("bye", true));
                        return true;

                    default:
                        WriteJson(Obj("id", id, "ok", false, "error", "unknown command: " + cmd));
                        return false;
                }
            }
            catch (Exception ex)
            {
                WriteJson(Obj(
                    "id", id,
                    "ok", false,
                    "error", ex.Message,
                    "hresult", ex.HResult));
                return false;
            }
        }

        private static void Reply(object id, Dictionary<string, object> result)
        {
            WriteJson(Obj("id", id, "ok", true, "result", result));
        }

        private static void WriteJson(object value)
        {
            string text = Json.Stringify(value);
            lock (OutLock)
            {
                _out.WriteLine(text);
                _out.Flush();
            }
        }

        // ---------------- Store ----------------

        private static StoreContext Context()
        {
            if (_storeContext == null)
                _storeContext = StoreContext.GetDefault();
            return _storeContext;
        }

        private static void SubscribeLicenseChanged()
        {
            if (!_packaged) return;
            try
            {
                Context().OfflineLicensesChanged += (sender, e) =>
                {
                    try { WriteJson(Obj("event", "licenseChanged")); }
                    catch { /* stdout gone; the read loop will end us */ }
                };
            }
            catch
            {
                // No package identity / no Store: the app still gets "ready"
                // with packaged/storeAvailable describing the situation.
            }
        }

        private static Dictionary<string, object> BuildStatus()
        {
            var products = new List<object>();
            var addOnLicenses = new List<object>();
            string catalogError = null;
            string licenseError = null;
            int? errorHresult = null;
            bool licenseIsActive = false;
            bool isTrial = false;
            bool storeAvailable = false;

            if (!_packaged)
            {
                catalogError = "unpackaged: no package identity, Microsoft Store unavailable";
            }
            else
            {
                StoreContext context = null;
                try
                {
                    context = Context();
                    storeAvailable = context != null;
                }
                catch (Exception ex)
                {
                    catalogError = ex.Message;
                    errorHresult = ex.HResult;
                }

                if (context != null)
                {
                    // App license + add-on licenses (source of truth for plan).
                    try
                    {
                        StoreAppLicense license = RunSync(() => Await(context.GetAppLicenseAsync()));
                        if (license != null)
                        {
                            licenseIsActive = license.IsActive;
                            isTrial = license.IsTrial;
                            if (license.AddOnLicenses != null)
                            {
                                foreach (KeyValuePair<string, StoreLicense> pair in license.AddOnLicenses)
                                {
                                    StoreLicense l = pair.Value;
                                    addOnLicenses.Add(Obj(
                                        "skuStoreId", l.SkuStoreId,
                                        "offerToken", l.InAppOfferToken,
                                        "isActive", l.IsActive,
                                        "expiration", FormatExpiration(l.ExpirationDate)));
                                }
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        licenseError = ex.Message;
                        if (errorHresult == null) errorHresult = ex.HResult;
                    }

                    // Associated add-on catalog (monthly subscription + lifetime durable).
                    try
                    {
                        StoreProductQueryResult query = RunSync(() =>
                            Await(context.GetAssociatedStoreProductsAsync(
                                new[] { "Durable", "Subscription" })));

                        if (query != null && query.ExtendedError != null)
                        {
                            catalogError = query.ExtendedError.Message;
                            if (errorHresult == null) errorHresult = query.ExtendedError.HResult;
                        }

                        if (query != null && query.Products != null)
                        {
                            foreach (KeyValuePair<string, StoreProduct> pair in query.Products)
                                products.Add(ProductToJson(pair.Value));
                        }
                    }
                    catch (Exception ex)
                    {
                        catalogError = ex.Message;
                        if (errorHresult == null) errorHresult = ex.HResult;
                    }
                }
            }

            products.Sort((a, b) => string.CompareOrdinal(
                GetString((Dictionary<string, object>)a, "storeId") ?? "",
                GetString((Dictionary<string, object>)b, "storeId") ?? ""));
            addOnLicenses.Sort((a, b) => string.CompareOrdinal(
                GetString((Dictionary<string, object>)a, "skuStoreId") ?? "",
                GetString((Dictionary<string, object>)b, "skuStoreId") ?? ""));

            var result = Obj(
                "packaged", _packaged,
                "version", BridgeVersion,
                "packageFullName", _packageFullName,
                "machineId", _machineId,
                "storeAvailable", storeAvailable,
                "products", products,
                "addOnLicenses", addOnLicenses,
                "catalogCount", products.Count,
                "addOnCount", addOnLicenses.Count,
                "catalogError", catalogError,
                "licenseError", licenseError,
                "licenseIsActive", licenseIsActive,
                "isTrial", isTrial);
            if (errorHresult != null) result["hresult"] = errorHresult.Value;
            return result;
        }

        private static Dictionary<string, object> ProductToJson(StoreProduct p)
        {
            // Subscription terms live on the SKU, not the product.
            Dictionary<string, object> subscription = null;
            bool hasTrial = false;
            try
            {
                if (p.Skus != null)
                {
                    foreach (StoreSku sku in p.Skus)
                    {
                        StoreSubscriptionInfo sub = sku.SubscriptionInfo;
                        if (sub == null) continue;
                        hasTrial = sub.HasTrialPeriod;
                        subscription = Obj(
                            "period", (long)sub.BillingPeriod,
                            "unit", sub.BillingPeriodUnit.ToString(),
                            "hasTrial", sub.HasTrialPeriod,
                            "isTrial", sub.HasTrialPeriod,
                            "trialPeriod", (long)sub.TrialPeriod,
                            "trialUnit", sub.TrialPeriodUnit.ToString());
                        break;
                    }
                }
            }
            catch
            {
                subscription = null;
            }

            string formattedPrice = null;
            string formattedRecurrencePrice = null;
            try
            {
                if (p.Price != null)
                {
                    formattedPrice = p.Price.FormattedPrice;
                    formattedRecurrencePrice = p.Price.FormattedRecurrencePrice;
                }
            }
            catch { /* price is display-only; absence is not fatal */ }

            bool inCollection = false;
            try { inCollection = p.IsInUserCollection; } catch { }

            return Obj(
                "storeId", p.StoreId,
                "offerToken", p.InAppOfferToken,
                "title", p.Title,
                "description", p.Description,
                "kind", p.ProductKind,
                "formattedPrice", formattedPrice,
                "formattedRecurrencePrice", formattedRecurrencePrice,
                "isInUserCollection", inCollection,
                "hasTrial", hasTrial,
                "subscription", subscription);
        }

        private static Dictionary<string, object> Purchase(string storeId, IntPtr hwnd)
        {
            if (string.IsNullOrEmpty(storeId))
                throw new ArgumentException("purchase requires storeId");
            if (!_packaged)
                throw new InvalidOperationException(
                    "unpackaged: no package identity, Microsoft Store unavailable");

            StoreContext context = Context();
            if (hwnd == IntPtr.Zero)
                hwnd = Native.GetForegroundWindow();
            if (hwnd != IntPtr.Zero && hwnd != _initializedHwnd)
            {
                try
                {
                    ((IInitializeWithWindow)(object)context).Initialize(hwnd);
                    _initializedHwnd = hwnd;
                }
                catch
                {
                    // Already initialized with another window: StoreContext
                    // keeps the first owner; the purchase dialog still shows.
                    if (_initializedHwnd == IntPtr.Zero) throw;
                }
            }

            StorePurchaseResult purchase = RunSync(() =>
                Await(context.RequestPurchaseAsync(storeId)));

            string extendedError = null;
            int? hresult = null;
            if (purchase.ExtendedError != null)
            {
                extendedError = purchase.ExtendedError.Message;
                hresult = purchase.ExtendedError.HResult;
            }

            var result = Obj(
                "status", purchase.Status.ToString(),
                "storeId", storeId,
                "extendedError", extendedError);
            if (hresult != null) result["hresult"] = hresult.Value;
            return result;
        }

        // Run a WinRT async operation to completion off the calling thread so
        // a synchronization context can never deadlock the stdio loop.
        private static T RunSync<T>(Func<Task<T>> start)
        {
            return Task.Run(start).GetAwaiter().GetResult();
        }

        // IAsyncOperation<T> -> Task<T> without AsTask(): the AsTask
        // extensions in System.Runtime.WindowsRuntime.dll are bound to the
        // unified "Windows" winmd identity, which the split per-namespace
        // metadata in System32\WinMetadata does not provide. The Completed
        // handler works with either.
        private static Task<T> Await<T>(IAsyncOperation<T> operation)
        {
            var tcs = new TaskCompletionSource<T>();
            operation.Completed = (op, status) =>
            {
                try
                {
                    if (status == AsyncStatus.Completed)
                        tcs.TrySetResult(op.GetResults());
                    else if (status == AsyncStatus.Canceled)
                        tcs.TrySetCanceled();
                    else
                        tcs.TrySetException(op.ErrorCode ?? new InvalidOperationException("Store operation failed"));
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            };
            return tcs.Task;
        }

        private static string FormatExpiration(DateTimeOffset expiration)
        {
            // Durable licenses report a far-future (or unset) expiration;
            // the app treats null as "does not expire".
            if (expiration == default(DateTimeOffset) || expiration.Year >= 9000)
                return null;
            return expiration.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
        }

        // ---------------- Paste (Ctrl+V into the foreground app) ----------------

        private static Dictionary<string, object> Paste()
        {
            IntPtr foreground = Native.GetForegroundWindow();
            string hwndText = foreground.ToInt64().ToString(CultureInfo.InvariantCulture);

            if (foreground == IntPtr.Zero)
            {
                return Obj(
                    "sent", 0,
                    "foreground", hwndText,
                    "hwnd", hwndText,
                    "reason", "no foreground window");
            }

            // Dictate Anywhere is triggered with modifiers held (e.g.
            // Ctrl+Shift+Space). Wait for the user to let go so we send a
            // plain Ctrl+V, not Ctrl+Shift+V, then send regardless.
            WaitForModifiersReleased(2000);

            var inputs = new[]
            {
                Native.KeyInput(Native.VK_CONTROL, false),
                Native.KeyInput(Native.VK_V, false),
                Native.KeyInput(Native.VK_V, true),
                Native.KeyInput(Native.VK_CONTROL, true),
            };
            uint sent = Native.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Native.INPUT)));

            var result = Obj(
                "sent", (long)sent,
                "foreground", hwndText,
                "hwnd", hwndText,
                "reason", sent == (uint)inputs.Length ? null : "SendInput inserted " + sent + " of " + inputs.Length + " events");
            if (sent != (uint)inputs.Length)
                result["hresult"] = Marshal.GetLastWin32Error();
            return result;
        }

        private static void WaitForModifiersReleased(int timeoutMs)
        {
            int[] modifiers =
            {
                Native.VK_SHIFT, Native.VK_CONTROL, Native.VK_MENU,
                Native.VK_LWIN, Native.VK_RWIN,
            };
            int waited = 0;
            while (waited < timeoutMs)
            {
                bool anyDown = false;
                foreach (int vk in modifiers)
                {
                    if ((Native.GetAsyncKeyState(vk) & 0x8000) != 0) { anyDown = true; break; }
                }
                if (!anyDown) return;
                Thread.Sleep(10);
                waited += 10;
            }
        }

        // ---------------- Identity ----------------

        private static string GetPackageFullName()
        {
            int length = 0;
            int rc = Native.GetCurrentPackageFullName(ref length, null);
            if (rc == Native.APPMODEL_ERROR_NO_PACKAGE)
                return null;
            if (rc != Native.ERROR_INSUFFICIENT_BUFFER || length <= 0)
                return null;
            var sb = new StringBuilder(length);
            rc = Native.GetCurrentPackageFullName(ref length, sb);
            return rc == 0 ? sb.ToString() : null;
        }

        private static string ReadMachineGuid()
        {
            try
            {
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
                using (RegistryKey key = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography"))
                {
                    object value = key != null ? key.GetValue("MachineGuid") : null;
                    string guid = value as string;
                    return string.IsNullOrEmpty(guid) ? null : guid.Trim().ToLowerInvariant();
                }
            }
            catch
            {
                return null;
            }
        }

        // ---------------- Small helpers ----------------

        // Ordered object builder: Obj("a", 1, "b", "x") -> Dictionary.
        private static Dictionary<string, object> Obj(params object[] keyValues)
        {
            var dict = new Dictionary<string, object>();
            for (int i = 0; i + 1 < keyValues.Length; i += 2)
                dict[(string)keyValues[i]] = keyValues[i + 1];
            return dict;
        }

        private static object Get(Dictionary<string, object> dict, string key)
        {
            object value;
            return dict != null && dict.TryGetValue(key, out value) ? value : null;
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            object value = Get(dict, key);
            if (value == null) return null;
            string s = value as string;
            return s ?? Convert.ToString(value, CultureInfo.InvariantCulture);
        }

        private static IntPtr ParseHwnd(object value)
        {
            if (value == null) return IntPtr.Zero;
            long n;
            string s = value as string;
            if (s != null)
            {
                if (!long.TryParse(s.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n))
                    return IntPtr.Zero;
            }
            else
            {
                try { n = Convert.ToInt64(value, CultureInfo.InvariantCulture); }
                catch { return IntPtr.Zero; }
            }
            return new IntPtr(n);
        }
    }

    [ComImport]
    [Guid("3E68D4BD-7135-4D10-8018-9FB6D9F33FA1")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IInitializeWithWindow
    {
        void Initialize(IntPtr hwnd);
    }

    internal static class Native
    {
        public const int ERROR_INSUFFICIENT_BUFFER = 122;
        public const int APPMODEL_ERROR_NO_PACKAGE = 15700;

        public const int VK_SHIFT = 0x10;
        public const int VK_CONTROL = 0x11;
        public const int VK_MENU = 0x12;
        public const int VK_LWIN = 0x5B;
        public const int VK_RWIN = 0x5C;
        public const int VK_V = 0x56;

        private const uint INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int GetCurrentPackageFullName(ref int packageFullNameLength, StringBuilder packageFullName);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        public static INPUT KeyInput(int virtualKey, bool keyUp)
        {
            return new INPUT
            {
                type = INPUT_KEYBOARD,
                U = new InputUnion
                {
                    ki = new KEYBDINPUT
                    {
                        wVk = (ushort)virtualKey,
                        wScan = 0,
                        dwFlags = keyUp ? KEYEVENTF_KEYUP : 0,
                        time = 0,
                        dwExtraInfo = IntPtr.Zero,
                    },
                },
            };
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }
    }

    // Hand-rolled JSON: enough for the bridge protocol, no dependencies.
    // ParseObject -> Dictionary<string,object> with values of type
    // Dictionary<string,object>, List<object>, string, long, double, bool, null.
    internal static class Json
    {
        public static Dictionary<string, object> ParseObject(string text)
        {
            var parser = new Parser(text ?? "");
            object value = parser.ParseValue();
            parser.SkipWhitespace();
            if (!parser.AtEnd)
                throw new FormatException("trailing characters at " + parser.Position);
            var dict = value as Dictionary<string, object>;
            if (dict == null)
                throw new FormatException("top-level value is not an object");
            return dict;
        }

        public static string Stringify(object value)
        {
            var sb = new StringBuilder();
            WriteValue(sb, value);
            return sb.ToString();
        }

        private static void WriteValue(StringBuilder sb, object value)
        {
            if (value == null) { sb.Append("null"); return; }

            string s = value as string;
            if (s != null) { WriteString(sb, s); return; }

            if (value is bool) { sb.Append((bool)value ? "true" : "false"); return; }

            var dict = value as IDictionary<string, object>;
            if (dict != null)
            {
                sb.Append('{');
                bool first = true;
                foreach (KeyValuePair<string, object> pair in dict)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteString(sb, pair.Key);
                    sb.Append(':');
                    WriteValue(sb, pair.Value);
                }
                sb.Append('}');
                return;
            }

            var list = value as System.Collections.IEnumerable;
            if (list != null)
            {
                sb.Append('[');
                bool first = true;
                foreach (object item in list)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteValue(sb, item);
                }
                sb.Append(']');
                return;
            }

            if (value is double || value is float || value is decimal)
            {
                double d = Convert.ToDouble(value, CultureInfo.InvariantCulture);
                if (double.IsNaN(d) || double.IsInfinity(d)) { sb.Append("null"); return; }
                sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
                return;
            }

            if (value is IConvertible)
            {
                sb.Append(Convert.ToString(value, CultureInfo.InvariantCulture));
                return;
            }

            WriteString(sb, value.ToString());
        }

        private static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                            sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else
                            sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }

        private sealed class Parser
        {
            private readonly string _text;
            private int _pos;

            public Parser(string text) { _text = text; }
            public int Position { get { return _pos; } }
            public bool AtEnd { get { return _pos >= _text.Length; } }

            public void SkipWhitespace()
            {
                while (_pos < _text.Length && char.IsWhiteSpace(_text[_pos])) _pos++;
            }

            public object ParseValue()
            {
                SkipWhitespace();
                if (AtEnd) throw new FormatException("unexpected end of input");
                char c = _text[_pos];
                if (c == '{') return ParseObjectValue();
                if (c == '[') return ParseArray();
                if (c == '"') return ParseString();
                if (c == 't') { Expect("true"); return true; }
                if (c == 'f') { Expect("false"); return false; }
                if (c == 'n') { Expect("null"); return null; }
                return ParseNumber();
            }

            private Dictionary<string, object> ParseObjectValue()
            {
                var dict = new Dictionary<string, object>();
                _pos++; // {
                SkipWhitespace();
                if (!AtEnd && _text[_pos] == '}') { _pos++; return dict; }
                while (true)
                {
                    SkipWhitespace();
                    if (AtEnd || _text[_pos] != '"')
                        throw new FormatException("expected object key at " + _pos);
                    string key = ParseString();
                    SkipWhitespace();
                    if (AtEnd || _text[_pos] != ':')
                        throw new FormatException("expected ':' at " + _pos);
                    _pos++;
                    dict[key] = ParseValue();
                    SkipWhitespace();
                    if (AtEnd) throw new FormatException("unterminated object");
                    if (_text[_pos] == '}') { _pos++; return dict; }
                    if (_text[_pos] != ',')
                        throw new FormatException("expected ',' at " + _pos);
                    _pos++;
                }
            }

            private List<object> ParseArray()
            {
                var list = new List<object>();
                _pos++; // [
                SkipWhitespace();
                if (!AtEnd && _text[_pos] == ']') { _pos++; return list; }
                while (true)
                {
                    list.Add(ParseValue());
                    SkipWhitespace();
                    if (AtEnd) throw new FormatException("unterminated array");
                    if (_text[_pos] == ']') { _pos++; return list; }
                    if (_text[_pos] != ',')
                        throw new FormatException("expected ',' at " + _pos);
                    _pos++;
                }
            }

            private string ParseString()
            {
                var sb = new StringBuilder();
                _pos++; // opening quote
                while (true)
                {
                    if (AtEnd) throw new FormatException("unterminated string");
                    char c = _text[_pos++];
                    if (c == '"') return sb.ToString();
                    if (c != '\\') { sb.Append(c); continue; }
                    if (AtEnd) throw new FormatException("unterminated escape");
                    char e = _text[_pos++];
                    switch (e)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (_pos + 4 > _text.Length)
                                throw new FormatException("bad \\u escape");
                            int code = int.Parse(_text.Substring(_pos, 4),
                                NumberStyles.HexNumber, CultureInfo.InvariantCulture);
                            _pos += 4;
                            // Combine a surrogate pair when one follows.
                            if (code >= 0xD800 && code <= 0xDBFF
                                && _pos + 6 <= _text.Length
                                && _text[_pos] == '\\' && _text[_pos + 1] == 'u')
                            {
                                int low = int.Parse(_text.Substring(_pos + 2, 4),
                                    NumberStyles.HexNumber, CultureInfo.InvariantCulture);
                                if (low >= 0xDC00 && low <= 0xDFFF)
                                {
                                    _pos += 6;
                                    sb.Append((char)code);
                                    sb.Append((char)low);
                                    break;
                                }
                            }
                            sb.Append((char)code);
                            break;
                        default:
                            throw new FormatException("bad escape \\" + e);
                    }
                }
            }

            private object ParseNumber()
            {
                int start = _pos;
                if (!AtEnd && _text[_pos] == '-') _pos++;
                bool isDouble = false;
                while (!AtEnd)
                {
                    char c = _text[_pos];
                    if (c >= '0' && c <= '9') { _pos++; continue; }
                    if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-')
                    {
                        if (c == '.' || c == 'e' || c == 'E') isDouble = true;
                        _pos++;
                        continue;
                    }
                    break;
                }
                if (_pos == start)
                    throw new FormatException("unexpected character at " + _pos);
                string text = _text.Substring(start, _pos - start);
                if (!isDouble)
                {
                    long n;
                    if (long.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out n))
                        return n;
                }
                double d;
                if (double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out d))
                    return d;
                throw new FormatException("bad number: " + text);
            }

            private void Expect(string literal)
            {
                if (_pos + literal.Length > _text.Length
                    || string.CompareOrdinal(_text, _pos, literal, 0, literal.Length) != 0)
                    throw new FormatException("expected " + literal + " at " + _pos);
                _pos += literal.Length;
            }
        }
    }
}
