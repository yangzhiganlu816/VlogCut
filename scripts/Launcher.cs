using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

// 保留原有 CLI/MCP 命令行入口，两个入口共享未改动的 Node.js 运行时。
internal static class Launcher
{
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
            using (var child = Process.Start(command))
            {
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
    }
}
