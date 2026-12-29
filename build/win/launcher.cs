using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

class Launcher
{
    [STAThread]
    static void Main()
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string node = Path.Combine(baseDir, "tools", "node.exe");
        string server = Path.Combine(baseDir, "server.mjs");
        string portFile = Path.Combine(baseDir, "data", ".port");
        string exePath = Process.GetCurrentProcess().MainModule.FileName;

        if (!File.Exists(server) || !File.Exists(node))
        {
            MessageBox.Show(
                "没找到程序文件。\n\n请确认整个「我的记事本」文件夹是完整解压出来的，不要只拿出里面的某一个文件。",
                "我的记事本", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        try
        {
            Directory.CreateDirectory(Path.Combine(baseDir, "data"));
            EnsureDesktopShortcut(baseDir, exePath, Path.Combine(baseDir, "app-icon.ico"));

            int port = ReadPort(portFile);
            if (port > 0 && IsUp(port))
            {
                OpenBrowser(port);
                return;
            }

            var psi = new ProcessStartInfo();
            psi.FileName = node;
            psi.Arguments = "\"" + server + "\"";
            psi.WorkingDirectory = baseDir;
            psi.UseShellExecute = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);

            for (int i = 0; i < 75; i++)
            {
                Thread.Sleep(200);
                port = ReadPort(portFile);
                if (port > 0 && IsUp(port))
                {
                    OpenBrowser(port);
                    return;
                }
            }

            MessageBox.Show(
                "服务没有在 15 秒内启动成功。\n\n请查看 data 文件夹里的「运行日志.txt」和「启动日志.txt」，\n或者关掉杀毒软件的拦截提示后再试一次。",
                "我的记事本", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "启动失败：" + ex.Message + "\n\n请确认文件夹完整，并查看 data 文件夹里的日志。",
                "我的记事本", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    // 首次运行时在桌面放一个快捷方式，图标用英文路径的副本（Windows 对中文路径的图标解析有问题）
    static void EnsureDesktopShortcut(string baseDir, string exePath, string iconSrc)
    {
        try
        {
            if (Environment.GetEnvironmentVariable("NOTE_NO_SHORTCUT") == "1") return;

            string shortcutName = Environment.GetEnvironmentVariable("NOTE_SHORTCUT_NAME");
            if (string.IsNullOrEmpty(shortcutName)) shortcutName = "我的记事本";
            string desktop = Environment.GetEnvironmentVariable("NOTE_SHORTCUT_DIR");
            if (string.IsNullOrEmpty(desktop)) desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string lnkPath = Path.Combine(desktop, shortcutName + ".lnk");
            if (File.Exists(lnkPath)) return;

            string iconDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                "UniversityNotebook");
            // CommonApplicationData 在某些机器上也可能是中文路径，统一用 Public\UniversityNotebook
            string publicDir = Environment.GetEnvironmentVariable("PUBLIC");
            if (!string.IsNullOrEmpty(publicDir)) iconDir = Path.Combine(publicDir, "UniversityNotebook");
            Directory.CreateDirectory(iconDir);
            string iconDst = Path.Combine(iconDir, "app-icon.ico");
            if (File.Exists(iconSrc) && !File.Exists(iconDst))
            {
                try { File.Copy(iconSrc, iconDst, true); }
                catch { } // 目标被资源管理器占用时跳过，沿用已有图标
            }

            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic lnk = shell.CreateShortcut(lnkPath);
            lnk.TargetPath = exePath;
            lnk.WorkingDirectory = baseDir;
            lnk.IconLocation = iconDst + ",0";
            lnk.Description = "我的记事本";
            lnk.Save();
        }
        catch (Exception ex)
        {
            try
            {
                File.AppendAllText(Path.Combine(baseDir, "data", "启动日志.txt"),
                    "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] 创建桌面快捷方式失败：" + ex.ToString() + "\r\n");
            }
            catch { }
        }
    }

    static int ReadPort(string portFile)
    {
        try
        {
            if (!File.Exists(portFile)) return 0;
            string text = File.ReadAllText(portFile).Trim();
            int p;
            return int.TryParse(text, out p) ? p : 0;
        }
        catch { return 0; }
    }

    static bool IsUp(int port)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/ping");
            req.Timeout = 800;
            req.ReadWriteTimeout = 800;
            using (var res = (HttpWebResponse)req.GetResponse())
            using (var sr = new StreamReader(res.GetResponseStream()))
            {
                return sr.ReadToEnd().IndexOf("dx-notepad", StringComparison.Ordinal) >= 0;
            }
        }
        catch { return false; }
    }

    static void OpenBrowser(int port)
    {
        Process.Start(new ProcessStartInfo("http://127.0.0.1:" + port + "/") { UseShellExecute = true });
    }
}
