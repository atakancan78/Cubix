// Cubix Browser Agent, native messaging host.
// The browser starts this program and talks to it through standard input and output. It passes the messages on to the
// running Cubix app through a named pipe of this Windows user. The random pipe name and key are in connection.json next
// to this file; Cubix writes a new one at every start. No network port is opened.
using System;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[assembly: AssemblyTitle("Cubix Browser Agent host")]
[assembly: AssemblyProduct("Cubix")]
[assembly: AssemblyCopyright("Copyright (c) 2026 Cubix contributors, MIT license")]

static class Program {
    const int Max = 64 * 1024 * 1024;
    static readonly object outLock = new object(), pipeLock = new object();
    static Stream browserOut;
    static NamedPipeClientStream pipe;

    static byte[] Read(Stream s) {
        byte[] head = Exactly(s, 4);
        if (head == null) return null;
        int n = BitConverter.ToInt32(head, 0);
        if (n < 0 || n > Max) return null;
        return Exactly(s, n);
    }
    static byte[] Exactly(Stream s, int n) {
        byte[] b = new byte[n];
        for (int at = 0; at < n; ) { int r = s.Read(b, at, n - at); if (r <= 0) return null; at += r; }
        return b;
    }
    static void Write(Stream s, byte[] body) {
        byte[] all = new byte[body.Length + 4];
        BitConverter.GetBytes(body.Length).CopyTo(all, 0); body.CopyTo(all, 4);
        s.Write(all, 0, all.Length); s.Flush();
    }
    static void Tell(string json) { lock (outLock) Write(browserOut, Encoding.UTF8.GetBytes(json)); }
    static string Field(string json, string name) { Match m = Regex.Match(json, "\"" + name + "\"\\s*:\\s*\"([A-Za-z0-9._-]+)\""); return m.Success ? m.Groups[1].Value : null; }

    static NamedPipeClientStream Connect(string caller) {
        string file = Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "connection.json"), json;
        try { json = File.ReadAllText(file); } catch { return null; }
        string name = Field(json, "pipe"), key = Field(json, "key");
        if (name == null || key == null) return null;
        NamedPipeClientStream p = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
        try { p.Connect(200); Write(p, Encoding.UTF8.GetBytes("{\"key\":\"" + key + "\",\"caller\":\"" + caller + "\"}")); return p; }
        catch { p.Dispose(); return null; }
    }

    static int Main(string[] args) {
        browserOut = Console.OpenStandardOutput();
        // Chrome and Edge pass the address of the extension, Firefox the manifest file and the extension id.
        string caller = Regex.Replace(args.Length > 1 && args[0].EndsWith(".json", StringComparison.OrdinalIgnoreCase) ? args[1] : args.Length > 0 ? args[0] : "", "[^A-Za-z0-9:/._@{}-]", "");
        Thread input = new Thread(delegate() {
            Stream s = Console.OpenStandardInput();
            for (;;) {
                byte[] m = null;
                try { m = Read(s); } catch { }
                if (m == null) Environment.Exit(0); // the browser or the extension has ended the connection
                NamedPipeClientStream p = pipe;
                if (p != null) try { lock (pipeLock) Write(p, m); } catch { }
            }
        });
        input.IsBackground = true; input.Start();
        for (;;) {
            NamedPipeClientStream p = Connect(caller);
            if (p != null) {
                pipe = p;
                try { Tell("{\"host\":\"online\"}"); for (;;) { byte[] m = Read(p); if (m == null) break; lock (outLock) Write(browserOut, m); } } catch { }
                pipe = null; p.Dispose();
                try { Tell("{\"host\":\"offline\"}"); } catch { Environment.Exit(0); }
            }
            Thread.Sleep(2500);
        }
    }
}
