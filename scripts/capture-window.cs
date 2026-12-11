using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

/// <summary>
/// Captures the NeuroBridge Studio desktop window to a PNG so the delivered
/// screenshots reflect the real Tauri/WebView2 application, not only a browser.
/// </summary>
public static class WindowCapture
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    public static int Main(string[] args)
    {
        string processName = args.Length > 0 ? args[0] : "neurobridge-studio";
        string outputPath = args.Length > 1 ? args[1] : "desktop-window.png";
        int waitMs = args.Length > 2 ? int.Parse(args[2]) : 4000;

        SetProcessDPIAware();

        Process[] matches = Process.GetProcessesByName(processName);
        if (matches.Length == 0)
        {
            Console.WriteLine("ERROR: process '" + processName + "' is not running");
            return 2;
        }

        Process target = matches[0];
        IntPtr hWnd = target.MainWindowHandle;
        if (hWnd == IntPtr.Zero)
        {
            Console.WriteLine("ERROR: no main window handle yet");
            return 3;
        }

        ShowWindow(hWnd, 9 /* SW_RESTORE */);
        SetForegroundWindow(hWnd);
        System.Threading.Thread.Sleep(waitMs);

        RECT rect;
        if (!GetWindowRect(hWnd, out rect))
        {
            Console.WriteLine("ERROR: GetWindowRect failed");
            return 4;
        }

        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;
        if (width <= 0 || height <= 0)
        {
            Console.WriteLine("ERROR: invalid window size " + width + "x" + height);
            return 5;
        }

        using (Bitmap bitmap = new Bitmap(width, height))
        using (Graphics graphics = Graphics.FromImage(bitmap))
        {
            graphics.CopyFromScreen(rect.Left, rect.Top, 0, 0, new Size(width, height));
            bitmap.Save(outputPath, ImageFormat.Png);
        }

        Console.WriteLine("CAPTURED " + processName + " pid=" + target.Id + " size=" + width + "x" + height + " -> " + outputPath);
        return 0;
    }
}
