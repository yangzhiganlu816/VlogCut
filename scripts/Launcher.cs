using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

// 保留原有 CLI/MCP 命令行入口，两个入口共享未改动的 Node.js 运行时。
// 通过 Win32 Job Object (KILL_ON_JOB_CLOSE) 绑定子进程生命周期，防止关闭 Launcher 后 node.exe 残留占端口。
internal static class Launcher
{
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    private const int JobObjectExtendedLimitInformation = 9;

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr hJob,
        int JobObjectInfoClass,
        IntPtr lpJobObjectInfo,
        uint cbJobObjectInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private static IntPtr CreateKillOnCloseJob()
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return IntPtr.Zero;

        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr ptr = Marshal.AllocHGlobal(length);
        try
        {
            Marshal.StructureToPtr(info, ptr, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)length))
            {
                CloseHandle(job);
                return IntPtr.Zero;
            }
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
        return job;
    }

    private static string Quote(string value)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char ch in value)
        {
            if (ch == '\\') { slashes++; continue; }
            result.Append('\\', ch == '"' ? 2 * slashes + 1 : slashes).Append(ch);
            slashes = 0;
        }
        return result.Append('\\', 2 * slashes).Append('"').ToString();
    }

    private static void Pump(Stream source, Stream destination)
    {
        var buffer = new byte[16384];
        int read;
        while ((read = source.Read(buffer, 0, buffer.Length)) > 0)
        {
            destination.Write(buffer, 0, read);
            destination.Flush();
        }
    }

    public static int Main(string[] args)
    {
        IntPtr job = IntPtr.Zero;
        try
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
#if MCP
            string script = "vlogcut-mcp.cjs";
#else
            string script = "vlogcut-cli.cjs";
#endif
            var command = new ProcessStartInfo(Path.Combine(dir, "node.exe"));
            command.UseShellExecute = false;
            bool pipe = Console.IsInputRedirected || Console.IsOutputRedirected;
            command.CreateNoWindow = pipe;
            command.RedirectStandardInput = pipe;
            command.RedirectStandardOutput = pipe;
            command.RedirectStandardError = pipe;
            command.Arguments = Quote(Path.Combine(dir, script)) + " " + string.Join(" ", Array.ConvertAll(args, Quote));
            if (command.EnvironmentVariables.ContainsKey("VLOGCUT_DESKTOP_OWNER"))
                command.EnvironmentVariables["VLOGCUT_DESKTOP_OWNER"] = Process.GetCurrentProcess().Id.ToString();

            job = CreateKillOnCloseJob();
            using (var child = Process.Start(command))
            {
                if (child == null) return 1;
                if (job != IntPtr.Zero)
                {
                    AssignProcessToJobObject(job, child.Handle);
                }

                Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e)
                {
                    try
                    {
                        if (!child.HasExited) child.Kill();
                    }
                    catch
                    {
                        // ignore race with normal exit
                    }
                };

                if (pipe)
                {
                    // 按字节转发 stdio；不得经过行缓冲、代码页转换或附加 BOM。
                    Task.Run(() => {
                        try { using (var input = child.StandardInput.BaseStream) Pump(Console.OpenStandardInput(), input); }
                        catch (IOException) { }
                        catch (ObjectDisposedException) { }
                    });
                    var output = Task.Run(() => Pump(child.StandardOutput.BaseStream, Console.OpenStandardOutput()));
                    var error = Task.Run(() => Pump(child.StandardError.BaseStream, Console.OpenStandardError()));
                    Task.WaitAll(output, error);
                }
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex);
            return 1;
        }
        finally
        {
            if (job != IntPtr.Zero)
            {
                CloseHandle(job);
            }
        }
    }
}
