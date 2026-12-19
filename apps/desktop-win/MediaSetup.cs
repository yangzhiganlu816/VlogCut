using System.IO.Compression;
using System.Security.Cryptography;
using System.Net.Http;

namespace VlogCut.Desktop;

// 只从固定的上游获取媒体工具；也可手动将完整 ZIP 放在应用目录。
internal static class MediaSetup
{
    internal const string Archive = "ffmpeg-8.1.1-essentials_build.zip";
    private const string Sha = "6F58CE889F59C311410F7D2B18895B33C03456463486F3B1EBC93D97A0F54541";
    private const long Size = 109282242;
    private const string Url = "https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/" + Archive;

    internal static async Task EnsureAsync(string root, Action<string> progress, CancellationToken token)
    {
        var bin = Path.Combine(root, "bin");
        var names = new[] { "ffmpeg.exe", "ffprobe.exe" };
        if (!File.Exists(Path.Combine(bin,"vlogcut-cli.exe")) || names.All(n => File.Exists(Path.Combine(bin,n)))) return;
        var offline = Path.Combine(root, Archive);
        var local = File.Exists(offline);
        if (!local && MessageBox.Show("首次使用需从 GitHub 下载 FFmpeg 8.1.1（约 109 MB），校验后安装到本目录。不会上传素材。是否继续？", "VlogCut", MessageBoxButtons.YesNo) != DialogResult.Yes)
            throw new OperationCanceledException("已取消下载");
        using var stream = local ? File.OpenRead(offline) : new FileStream(Path.GetTempFileName(), FileMode.Open, FileAccess.ReadWrite, FileShare.None, 131072, FileOptions.DeleteOnClose | FileOptions.Asynchronous);
        if (!local) {
            progress("正在连接 GitHub…");
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            client.DefaultRequestHeaders.UserAgent.ParseAdd("VlogCut/3.1");
            using var response = await client.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, token);
            response.EnsureSuccessStatusCode();
            using var input = await response.Content.ReadAsStreamAsync(token);
            byte[] buffer = new byte[131072];
            int last = -1;
            while (true) {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                timeout.CancelAfter(TimeSpan.FromSeconds(60));
                int n = await input.ReadAsync(buffer.AsMemory(), timeout.Token);
                if (n == 0) break;
                if (stream.Length + n > Size) throw new InvalidDataException("下载大小异常");
                await stream.WriteAsync(buffer.AsMemory(0,n), token);
                int percent = (int)(stream.Length * 100 / Size);
                if (last != percent) { last = percent; progress($"首次启动：下载 FFmpeg 8.1.1… {percent}%（约 109 MB）\n可关闭窗口取消。"); }
            }
            stream.Position = 0;
        }
        progress("正在校验 SHA-256 并准备媒体组件…");
        if (stream.Length != Size || Convert.ToHexString(await SHA256.HashDataAsync(stream,token)) != Sha)
            throw new InvalidDataException("FFmpeg 安装包校验失败，请重新下载原始 ZIP。");
        stream.Position = 0;
        using var zip = new ZipArchive(stream,ZipArchiveMode.Read);
        foreach (var name in names) {
            var entry = zip.Entries.Single(e => e.FullName.EndsWith("/bin/" + name, StringComparison.OrdinalIgnoreCase));
            var target = Path.Combine(bin,name);
            var part = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try {
                using (var input = entry.Open())
                using (var output = new FileStream(part,FileMode.CreateNew,FileAccess.Write,FileShare.None,131072,true))
                    await input.CopyToAsync(output,token);
                File.Move(part,target,true);
            } finally { if (File.Exists(part)) File.Delete(part); }
        }
    }
}
