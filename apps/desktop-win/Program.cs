using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace VlogCut.Desktop;

internal static class Program
{
    private static int reporting;
    private static int terminating;
    private static readonly object logGate = new();
    private static MainForm? mainForm;
    internal static void Report(Exception error, bool popup = true)
    {
        string hint;
        try
        {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VlogCut", "logs");
            Directory.CreateDirectory(folder);
            var file = Path.Combine(folder, "crash.log");
            var stack = error.StackTrace == null ? Environment.NewLine + Environment.StackTrace : "";
            lock (logGate) File.AppendAllText(file, $"{DateTimeOffset.Now:O} PID={Environment.ProcessId} {error}{stack}\n");
            hint = $"\n日志：{file}";
        }
        catch { hint = "\n无法写入日志，请检查磁盘空间及权限。"; }
        if (!popup || Interlocked.Exchange(ref reporting, 1) != 0) return;
        try { MessageBox.Show($"剪辑工作台遇到异常，请重新打开工程并检查最近的保存版本。\n{error.GetBaseException().Message}{hint}", "VlogCut", MessageBoxButtons.OK, MessageBoxIcon.Error); }
        catch { /* 异常处理本身不能导致二次崩溃 */ }
        finally { Interlocked.Exchange(ref reporting, 0); }
    }

    private static void Fatal(Exception error)
    {
        if (Interlocked.Exchange(ref terminating, 1) != 0) { Report(error, false); return; }
        Environment.ExitCode = 1;
        mainForm?.CleanupServer();
        Report(error);
        if (Application.MessageLoop) Application.ExitThread();
    }

    [STAThread]
    private static void Main(string[] args)
    {
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Fatal(e.ExceptionObject as Exception ?? new Exception("未知异常"));
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            // 已观察的后台失败不终止正在编辑的工程，也不阻塞终结器线程。
            e.SetObserved();
            Report(e.Exception, false);
            mainForm?.NotifyTaskFailure(e.Exception.GetBaseException().Message);
        };
        try
        {
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (_, e) => Fatal(e.Exception);
            // ApplicationHighDpiMode 由项目生成的 Initialize 在首个 HWND 前设为 PerMonitorV2。
            ApplicationConfiguration.Initialize();
            using var form = new MainForm(args);
            mainForm = form;
            Application.Run(form);
        }
        catch (Exception ex) { Fatal(ex); }
        finally { mainForm?.CleanupServer(); mainForm = null; }
    }
}
