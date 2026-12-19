using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace VlogCut.Desktop;

public sealed class MainForm : Form
{
    private const int DefaultPort = 4310;
    private readonly string[] _args;
    private readonly WebView2 _webView;
    private readonly Panel _splashPanel;
    private readonly Label _statusLabel;
    private Process? _ownedServer;
    private Microsoft.Win32.SafeHandles.SafeFileHandle? _serverJob;
    private int _cleanupStarted;

    internal void NotifyTaskFailure(string message)
    {
        if (_shuttingDown || !IsHandleCreated) return;
        try { BeginInvoke(new Action(() => {
            if (!_shuttingDown) MessageBox.Show(this, $"后台任务未完成：{message}\n详情见 %LOCALAPPDATA%\\VlogCut\\logs\\crash.log", "VlogCut", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        })); } catch (InvalidOperationException) { }
    }
    private StreamWriter? _logWriter;
    private volatile bool _shuttingDown;
    private readonly object _logGate = new();
    private void Log(string? line)
    {
        if (line == null) return;
        lock (_logGate) { try { _logWriter?.WriteLine(line); } catch (IOException) { } }
    }

    private void ShowFailure(string message)
    {
        if (_shuttingDown || IsDisposed) return;
        Log(message);
        _statusLabel.Text = message + "\n请重启 VlogCut。日志目录：%LOCALAPPDATA%\\VlogCut\\logs";
        _webView.Visible = false;
        _splashPanel.Visible = true;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public MainForm(string[] args)
    {
        _args = args;
        Text = "VlogCut Studio";
        BackColor = Color.FromArgb(10, 10, 12);
        ForeColor = Color.FromArgb(245, 245, 247);
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = new Size(760, 420);
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(1460, area.Width), Math.Min(920, area.Height));
        if (area.Width <= 1460 || area.Height <= 920) WindowState = FormWindowState.Maximized;
        StartPosition = FormStartPosition.CenterScreen;

        try
        {
            var exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (exeIcon != null) Icon = exeIcon;
        }
        catch
        {
            // ignore icon fallback
        }

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            Visible = false,
            DefaultBackgroundColor = Color.FromArgb(255, 10, 10, 12),
        };

        _splashPanel = new Panel
        {
            Dock = DockStyle.Fill,
            BackColor = Color.FromArgb(10, 10, 12),
        };

        var titleLabel = new Label
        {
            Text = "VlogCut Studio",
            Font = new Font("Microsoft YaHei UI", 22, FontStyle.Bold),
            ForeColor = Color.FromArgb(245, 245, 247),
            AutoSize = false,
            TextAlign = ContentAlignment.BottomCenter,
            Dock = DockStyle.Top,
            Height = 200,
        };

        _statusLabel = new Label
        {
            Text = "正在启动本地 AI 剪辑引擎与 WebGL 预览服务...",
            Font = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Regular),
            ForeColor = Color.FromArgb(152, 152, 157),
            AutoSize = false,
            TextAlign = ContentAlignment.TopCenter,
            Dock = DockStyle.Fill,
            Padding = new Padding(20, 14, 20, 0),
        };

        _splashPanel.Controls.Add(_statusLabel);
        _splashPanel.Controls.Add(titleLabel);

        Controls.Add(_webView);
        Controls.Add(_splashPanel);

        HandleCreated += (_, _) => EnableDarkTitleBar();
        Shown += async (_, _) => await BootAsync();
        FormClosing += (_, _) => CleanupServer();
    }

    private void EnableDarkTitleBar()
    {
        try
        {
            int useDark = 1;
            _ = DwmSetWindowAttribute(Handle, 20, ref useDark, sizeof(int));
            _ = DwmSetWindowAttribute(Handle, 19, ref useDark, sizeof(int));
        }
        catch
        {
            // ignore on older Windows builds
        }
    }

    private static int? ParsePortArg(string[] args)
    {
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] is "--port" or "-p" && int.TryParse(args[i + 1], out int p) && p is > 0 and < 65536)
                return p;
        }
        return null;
    }

    private static int FindFreePort(int preferred)
    {
        try
        {
            using var probe = new TcpListener(IPAddress.Loopback, preferred);
            probe.Start();
            probe.Stop();
            return preferred;
        }
        catch
        {
            using var ephemeral = new TcpListener(IPAddress.Loopback, 0);
            ephemeral.Start();
            int free = ((IPEndPoint)ephemeral.LocalEndpoint).Port;
            ephemeral.Stop();
            return free;
        }
    }

    private static async Task<bool> IsVlogCutServerAliveAsync(int port)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(450) };
            var body = await http.GetStringAsync($"http://127.0.0.1:{port}/api/health");
            return body.Contains("\"vlogcut-studio\"", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static string ResolveAppRoot()
    {
        var baseDir = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (File.Exists(Path.Combine(baseDir, "bin", "vlogcut-cli.exe")))
        {
            return baseDir;
        }
        // Fallback when running via `dotnet run` inside apps/desktop-win
        var dir = new DirectoryInfo(baseDir);
        while (dir != null)
        {
            var releaseRoot = Path.Combine(dir.FullName, "release", "VlogCut-win32-x64");
            if (File.Exists(Path.Combine(releaseRoot, "bin", "vlogcut-cli.exe")))
                return releaseRoot;
            if (File.Exists(Path.Combine(dir.FullName, "packages", "cli", "dist", "index.js")))
                return dir.FullName;
            dir = dir.Parent;
        }
        return baseDir;
    }

    private async Task<string> EnsureBackendRunningAsync()
    {
        int preferredPort = ParsePortArg(_args) ?? DefaultPort;
        // 已占用的端口可能属于另一便携副本，不能复用它的工程。

        if (_shuttingDown) throw new OperationCanceledException();
        int port = FindFreePort(preferredPort);
        string rootDir = ResolveAppRoot();
        string cliExe = Path.Combine(rootDir, "bin", "vlogcut-cli.exe");
        string devCliJs = Path.Combine(rootDir, "packages", "cli", "dist", "index.js");

        string logDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "VlogCut",
            "logs"
        );
        Directory.CreateDirectory(logDir);
        _logWriter = new StreamWriter(Path.Combine(logDir, "studio.log"), append: false) { AutoFlush = true };

        var psi = new ProcessStartInfo
        {
            WorkingDirectory = rootDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };

        psi.Environment["VLOGCUT_DESKTOP_OWNER"] = Environment.ProcessId.ToString();
        if (File.Exists(cliExe))
        {
            psi.FileName = cliExe;
            psi.Arguments = $"studio --port {port}";
            psi.Environment["VLOGCUT_ROOT"] = rootDir;
            psi.Environment["VLOGCUT_STATIC_DIR"] = Path.Combine(rootDir, "app");
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("VLOGCUT_PROJECTS_DIR")))
            {
                psi.Environment["VLOGCUT_PROJECTS_DIR"] = Path.Combine(rootDir, "projects");
            }
            var ff = Path.Combine(rootDir, "bin", "ffmpeg.exe");
            var fp = Path.Combine(rootDir, "bin", "ffprobe.exe");
            var mcp = Path.Combine(rootDir, "bin", "vlogcut-mcp.exe");
            if (File.Exists(ff)) psi.Environment["VLOGCUT_FFMPEG_PATH"] = ff;
            if (File.Exists(fp)) psi.Environment["VLOGCUT_FFPROBE_PATH"] = fp;
            if (File.Exists(mcp)) psi.Environment["VLOGCUT_MCP_BIN"] = mcp;
        }
        else if (File.Exists(devCliJs))
        {
            psi.FileName = "node";
            psi.Arguments = $"\"{devCliJs}\" studio --port {port}";
        }
        else
        {
            throw new FileNotFoundException($"找不到后端入口文件: {cliExe}");
        }

        var proc = Process.Start(psi) ?? throw new InvalidOperationException("无法启动 VlogCut 后端进程。");
        _ownedServer = proc;
        _serverJob = ServerJob.Attach(proc);
        proc.OutputDataReceived += (_, e) => Log(e.Data);
        proc.ErrorDataReceived += (_, e) => { if (e.Data != null) Log("[ERR] " + e.Data); };
        // stdout/stderr 直接在后台写日志，不让 Process 同步 Invoke 已释放的控件。
        proc.Exited += (_, _) =>
        {
            if (_shuttingDown || !IsHandleCreated) return;
            try
            {
                BeginInvoke(new Action(() =>
                {
                    if (_shuttingDown || IsDisposed) return;
                    var exitCode = proc.ExitCode;
                    ShowFailure("本地剪辑引擎意外退出。");
                    CleanupServer();
                    Program.Report(new InvalidOperationException($"本地剪辑引擎退出，退出码 {exitCode}，请检查 studio.log。"));
                }));
            }
            catch (InvalidOperationException) when (_shuttingDown || !IsHandleCreated) { }
        };
        proc.EnableRaisingEvents = true;
        proc.BeginOutputReadLine();
        proc.BeginErrorReadLine();

        var deadline = DateTime.UtcNow.AddSeconds(20);
        while (!_shuttingDown && DateTime.UtcNow < deadline && !proc.HasExited)
        {
            if (await IsVlogCutServerAliveAsync(port))
            {
                return $"http://127.0.0.1:{port}";
            }
            await Task.Delay(120);
        }

        if (_shuttingDown) throw new OperationCanceledException();
        throw new TimeoutException($"VlogCut 后端未能在预期时间内响应 (退出码: {(proc.HasExited ? proc.ExitCode : -1)})");
    }

    private readonly CancellationTokenSource _bootCancel = new();
    private async Task BootAsync()
    {
        try
        {
            string? zip = null;
            while (!_shuttingDown) {
                try {
                    await MediaSetup.EnsureAsync(ResolveAppRoot(), text => { if (!_shuttingDown) _statusLabel.Text = text; }, _bootCancel.Token, zip);
                    break;
                } catch (Exception ex) {
                    if (_shuttingDown) return;
                    var reply = MessageBox.Show(this, ex.Message + "\n\n是：选取离线 ZIP（" + MediaSetup.Archive + "）\n否：重试默认初始化\n取消：退出并保留下载进度", "准备媒体组件", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Information);
                    if (reply == DialogResult.Cancel) { Close(); return; }
                    zip = null;
                    if (reply == DialogResult.Yes) {
                        using var dialog = new OpenFileDialog { Filter = "FFmpeg 安装包|*.zip", Title = "选择原始 FFmpeg ZIP，不需要解压" };
                        if (dialog.ShowDialog(this) != DialogResult.OK) { Close(); return; }
                        zip = dialog.FileName;
                    }
                }
            }
            if (_shuttingDown) return;
            _statusLabel.Text = "正在启动本地剪辑引擎…";
            var backend = EnsureBackendRunningAsync();
            if (_shuttingDown) return;

            _statusLabel.Text = "正在加载 VlogCut Studio 剪辑工作台...";
            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "VlogCut",
                "WebView2"
            );
            Directory.CreateDirectory(userDataDir);

            var url = await backend;
            if (_shuttingDown) return;
            try { _ = CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch (WebView2RuntimeNotFoundException) {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                _statusLabel.Text = "未安装 WebView2，已在默认浏览器打开工作台。\n使用期间请保留此窗口：" + url;
                return;
            }
            var environment = CoreWebView2Environment.CreateAsync(null, userDataDir);
            await Task.WhenAll(backend, environment);
            if (_shuttingDown) return;
            var env = await environment;

            await _webView.EnsureCoreWebView2Async(env);
            if (_shuttingDown) return;

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            _webView.ZoomFactor = 1.0;
            core.Settings.AreDevToolsEnabled = true;

            core.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var link) && link.Scheme is "http" or "https")
                {
                    Process.Start(new ProcessStartInfo(e.Uri) { UseShellExecute = true });
                }
            };

            core.ProcessFailed += (_, e) =>
            {
                if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited)
                {
                    if (_shuttingDown) return;
                    ShowFailure($"预览进程异常：{e.ProcessFailedKind}");
                    CleanupServer();
                    Program.Report(new InvalidOperationException($"WebView2 进程异常：{e.ProcessFailedKind}"));
                }
            };
            core.NavigationCompleted += (_, e) =>
            {
                if (_shuttingDown) return;
                if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    ShowFailure($"工作台加载失败：{e.WebErrorStatus}");
                if (e.IsSuccess && !_webView.Visible)
                {
                    _webView.Visible = true;
                    _splashPanel.Visible = false;
                }
            };

            _webView.Source = new Uri(url);
        }
        catch (WebView2RuntimeNotFoundException ex)
        {
            if (_shuttingDown) return;
            CleanupServer();
            Program.Report(ex);
            _statusLabel.Text = "未检测到 Microsoft Edge WebView2 Runtime。\n请先安装 WebView2 Runtime 后重新打开 VlogCut.exe。";
        }
        catch (Exception ex)
        {
            if (_shuttingDown) return;
            ShowFailure($"启动失败：{ex.Message}");
            CleanupServer();
            Program.Report(ex);
        }
    }

    internal void CleanupServer()
    {
        if (Interlocked.Exchange(ref _cleanupStarted, 1) != 0) return;
        _shuttingDown = true;
        _bootCancel.Cancel();
        var proc = Interlocked.Exchange(ref _ownedServer, null);
        try
        {
            if (proc is { HasExited: false })
            {
                try { proc.StandardInput.Close(); } catch (Exception e) { Program.Report(e, false); }
                if (!proc.WaitForExit(1800))
                {
                    proc.Kill(entireProcessTree: true);
                    proc.WaitForExit(1000);
                }
            }
        }
        catch (Exception e) { Program.Report(e, false); }
        finally
        {
            _serverJob?.Dispose();
            proc?.Dispose();
            try { lock (_logGate) { var writer = _logWriter; _logWriter = null; writer?.Dispose(); } }
            catch (Exception e) { Program.Report(e, false); }
        }
    }
}
