// helper.exe 和 shot.exe 共用：stdout 事件行、stdin 命令、单实例、把主程序的窗口切到前台。
using System;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Threading;

namespace QuickTranslator
{
    internal static class Host
    {
        private static readonly object OutLock = new object();
        private static Mutex _mutex; // 进程退出前一直持有

        // ---------- stdout：每行一个 JSON 事件（UTF-8，不带 BOM） ----------

        /// <summary>Emit("focus", "ok", true, "ms", 12) → {"event":"focus","ok":true,"ms":12}；值为 null 的字段不写</summary>
        public static void Emit(string name, params object[] fields)
        {
            var sb = new StringBuilder("{\"event\":");
            AppendJson(sb, name);
            for (int i = 0; i < fields.Length; i += 2)
            {
                if (fields[i + 1] == null) continue;
                sb.Append(",\"").Append(fields[i]).Append("\":");
                AppendJson(sb, fields[i + 1]);
            }
            // 直接写字节流：winexe 没有控制台，设置 Console.OutputEncoding 会抛异常
            var bytes = new UTF8Encoding(false).GetBytes(sb.Append("}\n").ToString());
            try
            {
                lock (OutLock)
                {
                    var stdout = Console.OpenStandardOutput();
                    stdout.Write(bytes, 0, bytes.Length);
                    stdout.Flush();
                }
            }
            catch { } // stdout 已关闭：主程序退出了，stdin 那边会结束本进程
        }

        private static void AppendJson(StringBuilder sb, object value)
        {
            var text = value as string;
            if (text == null)
            {
                sb.Append(value is bool ? ((bool)value ? "true" : "false") : Convert.ToString(value, CultureInfo.InvariantCulture));
                return;
            }
            sb.Append('"');
            foreach (var c in text)
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4"));
                else sb.Append(c);
            }
            sb.Append('"');
        }

        public static void EmitError(string where, Exception e)
        {
            Emit("error", "message", where + ": " + e.GetType().Name + " " + e.Message, "stack", e.StackTrace ?? "");
        }

        // ---------- stdin：每行一条命令 ----------

        /// <summary>quit 或 EOF（主程序退出）结束本进程；「focus URL 编码的标题」切窗口；其余交给 onCommand</summary>
        public static void WatchStdin(Action<string> onCommand)
        {
            Background("stdin", () =>
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null && (line = line.Trim()) != "quit")
                    {
                        if (line.StartsWith("focus ")) FocusWindow(Uri.UnescapeDataString(line.Substring(6)));
                        else if (onCommand != null) onCommand(line);
                    }
                }
                catch { }
                Environment.Exit(0);
            });
        }

        public static Thread Background(string name, ThreadStart run)
        {
            var thread = new Thread(run) { IsBackground = true, Name = name };
            thread.Start();
            return thread;
        }

        /// <summary>
        /// 单实例：后起的等前一个退出。设置变化重启时旧进程可能还没退干净，立即退出的话功能就没了；
        /// 两个 helper 同时装鼠标钩子则会重复触发。没兜住的异常退出前写到 stdout，主程序记日志并重启。
        /// </summary>
        public static void TakeSingleInstance(string mutexName)
        {
            AppDomain.CurrentDomain.UnhandledException += (s, e) =>
            {
                var ex = e.ExceptionObject as Exception;
                if (ex != null) EmitError("unhandled", ex);
            };
            _mutex = new Mutex(false, mutexName);
            try
            {
                if (_mutex.WaitOne(0)) return;
                Emit("waiting");
                _mutex.WaitOne();
            }
            catch (AbandonedMutexException) { } // 前一个被强杀、没来得及释放：互斥体照样归我们
        }

        // ---------- 把主程序的窗口切到前台（划词弹框） ----------
        // 主程序在后台，系统的前台锁常常不让它激活新开的弹框：弹框没拿到焦点，「点击外面关闭」和 Esc 就时灵时不灵。

        private static IntPtr FindVisibleWindow(string title)
        {
            var found = IntPtr.Zero;
            var sb = new StringBuilder(256);
            Native.EnumWindows((h, l) =>
            {
                if (!Native.IsWindowVisible(h)) return true;
                sb.Length = 0;
                Native.GetWindowText(h, sb, sb.Capacity);
                if (sb.ToString() != title) return true;
                found = h;
                return false;
            }, IntPtr.Zero);
            return found;
        }

        /// <summary>等标题为 title 的窗口出现（主程序刚调用打开），再切到前台</summary>
        private static void FocusWindow(string title)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var waited = Stopwatch.StartNew();
                    IntPtr hwnd;
                    while ((hwnd = FindVisibleWindow(title)) == IntPtr.Zero && waited.ElapsedMilliseconds < 1500) Thread.Sleep(20);
                    bool found = hwnd != IntPtr.Zero;
                    Emit("focus", "ok", found && Native.ForceForeground(hwnd), "found", found, "ms", waited.ElapsedMilliseconds);
                }
                catch (Exception e) { EmitError("focus", e); }
            });
        }
    }
}
