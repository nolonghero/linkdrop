using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LinkDropDesktop
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            using (var server = new LocalServer())
            {
                if (!server.Start())
                {
                    return;
                }

                Application.Run(new LinkDropWindow(server));
            }
        }
    }

    internal sealed class LocalServer : IDisposable
    {
        private const string LocalUrl = "http://127.0.0.1:8787";
        private readonly string appDirectory = AppDomain.CurrentDomain.BaseDirectory;
        private Process process;
        private bool ownsProcess;

        public string Url
        {
            get { return LocalUrl; }
        }

        public bool Start()
        {
            if (IsHealthy())
            {
                return true;
            }

            string nodePath = FindNode();
            if (nodePath == null)
            {
                MessageBox.Show(
                    "Node.js was not found. Install Node.js 18 or newer, then open LinkDrop again.",
                    "LinkDrop needs Node.js",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return false;
            }

            string serverPath = Path.Combine(appDirectory, "server.js");
            if (!File.Exists(serverPath))
            {
                MessageBox.Show(
                    "server.js is missing from the LinkDrop app folder.",
                    "LinkDrop could not start",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return false;
            }

            string dataDirectory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LinkDrop",
                "downloads");
            Directory.CreateDirectory(dataDirectory);

            var startInfo = new ProcessStartInfo();
            startInfo.FileName = nodePath;
            startInfo.Arguments = Quote(serverPath);
            startInfo.WorkingDirectory = appDirectory;
            startInfo.UseShellExecute = false;
            startInfo.CreateNoWindow = true;
            startInfo.WindowStyle = ProcessWindowStyle.Hidden;
            startInfo.EnvironmentVariables["LINKDROP_DATA_DIR"] = dataDirectory;

            try
            {
                process = Process.Start(startInfo);
                ownsProcess = process != null;
            }
            catch (Exception error)
            {
                MessageBox.Show(
                    "The local server could not be started.\r\n\r\n" + error.Message,
                    "LinkDrop could not start",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return false;
            }

            for (int attempt = 0; attempt < 100; attempt++)
            {
                if (IsHealthy())
                {
                    return true;
                }

                if (process != null && process.HasExited)
                {
                    break;
                }

                Thread.Sleep(100);
            }

            Dispose();
            MessageBox.Show(
                "The local LinkDrop server did not become ready. Try opening start-linkdrop.bat to verify Node.js can run the server.",
                "LinkDrop could not start",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return false;
        }

        private static string Quote(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static string FindNode()
        {
            string configured = Environment.GetEnvironmentVariable("LINKDROP_NODE");
            if (!String.IsNullOrWhiteSpace(configured) && File.Exists(configured))
            {
                return configured;
            }

            string[] fixedCandidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe")
            };

            foreach (string candidate in fixedCandidates)
            {
                if (File.Exists(candidate))
                {
                    return candidate;
                }
            }

            string pathValue = Environment.GetEnvironmentVariable("PATH") ?? String.Empty;
            foreach (string directory in pathValue.Split(Path.PathSeparator))
            {
                if (String.IsNullOrWhiteSpace(directory))
                {
                    continue;
                }

                try
                {
                    string candidate = Path.Combine(directory.Trim(), "node.exe");
                    if (File.Exists(candidate))
                    {
                        return candidate;
                    }
                }
                catch
                {
                }
            }

            return null;
        }

        private static bool IsHealthy()
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(LocalUrl + "/api/health");
                request.Method = "GET";
                request.Proxy = null;
                request.KeepAlive = false;
                request.Timeout = 500;
                request.ReadWriteTimeout = 500;
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        public void Dispose()
        {
            if (!ownsProcess || process == null)
            {
                return;
            }

            try
            {
                if (!process.HasExited)
                {
                    process.Kill();
                    process.WaitForExit(2000);
                }
            }
            catch
            {
            }
            finally
            {
                process.Dispose();
                process = null;
                ownsProcess = false;
            }
        }
    }

    internal sealed class LinkDropWindow : Form
    {
        private readonly LocalServer server;
        private readonly WebView2 webView;

        public LinkDropWindow(LocalServer localServer)
        {
            server = localServer;
            Text = "LinkDrop";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1180, 800);
            MinimumSize = new Size(860, 600);
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Color.FromArgb(16, 20, 23);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
            }

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(16, 20, 23);
            Controls.Add(webView);

            Shown += OnShown;
            FormClosed += OnFormClosed;
        }

        private async void OnShown(object sender, EventArgs eventArgs)
        {
            try
            {
                string userDataFolder = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "LinkDrop",
                    "WebView2");
                Directory.CreateDirectory(userDataFolder);

                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
                await webView.EnsureCoreWebView2Async(environment);
                webView.CoreWebView2.Settings.AreDevToolsEnabled = false;
                webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
                webView.CoreWebView2.Settings.IsZoomControlEnabled = true;
                webView.CoreWebView2.NewWindowRequested += OnNewWindowRequested;
                webView.CoreWebView2.Navigate(server.Url + "/");
            }
            catch (Exception error)
            {
                MessageBox.Show(
                    "The app window could not load.\r\n\r\n" + error.Message,
                    "LinkDrop could not open",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                Close();
            }
        }

        private static void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs eventArgs)
        {
            eventArgs.Handled = true;
            try
            {
                Process.Start(eventArgs.Uri);
            }
            catch
            {
            }
        }

        private void OnFormClosed(object sender, FormClosedEventArgs eventArgs)
        {
            server.Dispose();
        }
    }
}
