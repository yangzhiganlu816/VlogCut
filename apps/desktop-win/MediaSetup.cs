using System.IO.Compression;
using System.Security.Cryptography;
using System.Net.Http;
using System.Net.Http.Headers;

namespace VlogCut.Desktop;

internal static class MediaSetup
{
    internal const string Archive = "ffmpeg-8.1.1-essentials_build.zip";
    private const string Sha = "6F58CE889F59C311410F7D2B18895B33C03456463486F3B1EBC93D97A0F54541";
    private const long Size = 109282242;
    private const string Url = "https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/" + Archive;
    private static readonly Dictionary<string,string> Tools = new() {
        ["ffmpeg.exe"] = "228D7A8556258DE907FDB55F36850078EBC7680B84EC30D84EA02E99BEC1D1EB",
        ["ffprobe.exe"] = "0FDE260F5ABD35C9CAFD96F594CC76365A780C1B73A90E35B6A3409EA1DB1BF0"
    };

    private static async Task<bool> Matches(Stream stream, string hash, CancellationToken token)
    {
        stream.Position = 0;
        return Convert.ToHexString(await SHA256.HashDataAsync(stream,token)) == hash;
    }

    // 若服务器忽略 Range，必须从零写入，不能把整包追加到断点。
    internal static async Task Download(HttpClient client, Stream stream, Action<string> progress, CancellationToken token)
    {
        if (stream.Length > Size) stream.SetLength(0);
        if (stream.Length == Size) return;
        long offset = stream.Length;
        using var request = new HttpRequestMessage(HttpMethod.Get, Url);
        if (offset > 0) request.Headers.Range = new RangeHeaderValue(offset, null);
        progress(offset > 0 ? $"从 {offset * 100 / Size}% 继续下载…" : "正在连接 GitHub…");
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
        response.EnsureSuccessStatusCode();
        if (response.StatusCode == System.Net.HttpStatusCode.PartialContent) {
            var range = response.Content.Headers.ContentRange;
            if (range?.From != offset || range.Length != Size || range.To != Size-1) throw new InvalidDataException("上游返回的下载区间不匹配");
        } else if (response.StatusCode == System.Net.HttpStatusCode.OK) stream.SetLength(0);
        else throw new InvalidDataException("上游返回异常");
        stream.Position = stream.Length;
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
            if (last != percent) { last = percent; progress($"首次启动：下载 FFmpeg 8.1.1… {percent}%（约 109 MB）\n关闭窗口后可继续下载。"); }
        }
        if (stream.Length != Size) throw new IOException("下载未完成，已保留进度");
    }

    internal static async Task EnsureAsync(string root, Action<string> progress, CancellationToken token, string? selectedZip = null)
    {
        var bin = Path.Combine(root,"bin");
        if (!File.Exists(Path.Combine(bin,"vlogcut-cli.exe"))) return;
        progress("正在检查本地媒体组件…");
        bool ready = true;
        foreach (var (name,hash) in Tools) {
            var file = Path.Combine(bin,name);
            if (!File.Exists(file)) { ready = false; break; }
            using var existing = File.OpenRead(file);
            if (!await Matches(existing,hash,token)) { ready = false; break; }
        }
        if (ready) return;
        // 提前验证解压目录，避免下载完成后才发现不能写入。
        using (var probe = new FileStream(Path.Combine(bin, Guid.NewGuid().ToString("N") + ".tmp"),
            FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose)) { }
        var drive = new DriveInfo(Path.GetPathRoot(root)!);
        if (drive.DriveType == DriveType.Fixed && drive.AvailableFreeSpace < 350L * 1024 * 1024)
            throw new IOException("磁盘剩余空间不足，请至少预留 350 MB 再试。");
        var offline = selectedZip ?? Path.Combine(root,Archive);
        var local = File.Exists(offline);
        if (selectedZip != null && !local) throw new FileNotFoundException("找不到所选文件");
        var cache = Path.Combine(root, Archive + ".partial");
        if (!local && MessageBox.Show("首次使用或组件需要修复。是否从 GitHub 下载 FFmpeg 8.1.1（约 109 MB）？\n支持断点续传；不上传素材。选择“否”可改用离线 ZIP。", "VlogCut", MessageBoxButtons.YesNo) != DialogResult.Yes)
            throw new OperationCanceledException("已取消下载");
        using (var stream = local ? File.OpenRead(offline) : new FileStream(cache, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 131072, FileOptions.Asynchronous)) {
            if (!local) {
                using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
                client.DefaultRequestHeaders.UserAgent.ParseAdd("VlogCut/3.1");
                await Download(client, stream, progress, token);
            }
            progress("正在校验 SHA-256 并准备媒体组件…");
            if (stream.Length != Size || !await Matches(stream,Sha,token)) {
                if (!local) stream.SetLength(0);
                throw new InvalidDataException("FFmpeg 安装包校验失败，请重新下载原始 ZIP。");
            }
            stream.Position = 0;
            using var zip = new ZipArchive(stream,ZipArchiveMode.Read);
            foreach (var name in Tools.Keys) {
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
        if (!local) File.Delete(cache);
    }
}
