// The way from the app to the camera that Windows shows to other programs.
//
//   state    prints whether the camera is there: none, ours or other, and its name
//   install  adds the camera, after Windows asked for the administrator's yes
//   remove   takes it away again
//   serve    takes pictures from the standard input and hands them to the camera;
//            prints how many programs are watching, or -1 if one of them runs as
//            administrator and keeps us out
//
// The camera itself is UnityCaptureFilter32/64.dll, see LICENSE.txt. The names and the
// layout of the shared memory below are its own (Source/shared.inl).
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

static class Bridge
{
    const string Name = "Tenki's MCTuber";
    const int Done = 0, Failed = 1, Refused = 2;

    static int Main(string[] args)
    {
        try
        {
            switch (args.Length > 0 ? args[0] : "")
            {
                case "state": Say(Setup.State() + "\t" + Setup.CameraName()); return Done;
                case "install": return Setup.State() == "none" ? AsAdministrator("install-now") : Done;
                case "remove": return Setup.State() == "ours" ? AsAdministrator("remove-now") : Done;
                case "install-now": return Setup.Install(Name) ? Done : Failed;
                case "remove-now": return Setup.Remove() ? Done : Failed;
                case "serve": new Sender().Serve(); return Done;
                default: return Failed;
            }
        }
        catch (Exception e)
        {
            Console.Error.WriteLine(e);
            return Failed;
        }
    }

    public static void Say(string line)
    {
        var bytes = new System.Text.UTF8Encoding(false).GetBytes(line + "\n");
        using (var output = Console.OpenStandardOutput()) output.Write(bytes, 0, bytes.Length);
    }

    static int AsAdministrator(string order)
    {
        var self = Process.GetCurrentProcess().MainModule.FileName;
        try
        {
            using (var run = Process.Start(new ProcessStartInfo(self, order) { Verb = "runas", UseShellExecute = true, WindowStyle = ProcessWindowStyle.Hidden }))
            {
                run.WaitForExit();
                return run.ExitCode;
            }
        }
        catch (Win32Exception e)
        {
            if (e.NativeErrorCode == 1223) return Refused; // "No" was pressed
            throw;
        }
    }
}

// Adds the camera to Windows and takes it away.
static class Setup
{
    const string Filter = @"SOFTWARE\Classes\CLSID\{5C2CD55C-92AD-4999-8666-912BD3E700";
    const string Cameras = @"SOFTWARE\Classes\CLSID\{860BB310-5D01-11D0-BD3B-00A0C911CE86}\Instance\{5C2CD55C-92AD-4999-8666-912BD3E700";

    class Part
    {
        public string File, Id, Sha256, System;
        public RegistryView View;
    }

    static readonly Part[] Parts =
    {
        new Part { File = "UnityCaptureFilter64.dll", Id = "1", View = RegistryView.Registry64, System = "System32", Sha256 = "72812f5363d8ecb45632253f8c8c888844b1b62e27616f3c8cc21064ccde25e5" },
        new Part { File = "UnityCaptureFilter32.dll", Id = "2", View = RegistryView.Registry32, System = "SysWOW64", Sha256 = "aa3ebdf03dea7f3aab3dd7b724751f49ed71672256b57c6a19aa6809cabf30ba" },
    };

    // Only an administrator can write here, so nobody else can swap what other programs load.
    static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tenkis MCTuber Camera");

    static object Read(Part part, string key, string value)
    {
        using (var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, part.View))
        using (var found = root.OpenSubKey(key)) return found == null ? null : found.GetValue(value);
    }

    static string PathOf(Part part) { return Read(part, Filter + part.Id + @"0}\InprocServer32", "") as string; }

    // Another program may have brought the same camera along. It works as well, under its name.
    public static string State()
    {
        var path = PathOf(Parts[0]);
        if (string.IsNullOrEmpty(path) || !File.Exists(path)) return "none";
        return path.StartsWith(Home, StringComparison.OrdinalIgnoreCase) ? "ours" : "other";
    }

    public static string CameraName() { return Read(Parts[0], Cameras + Parts[0].Id + "0}", "FriendlyName") as string ?? ""; }

    public static bool Install(string name)
    {
        var from = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
        Directory.CreateDirectory(Home);
        foreach (var part in Parts)
        {
            var bytes = File.ReadAllBytes(Path.Combine(from, part.File));
            if (Hash(bytes) != part.Sha256) throw new InvalidDataException(part.File + " is not the file it should be");
            var target = Path.Combine(Home, part.File);
            if (!File.Exists(target) || Hash(File.ReadAllBytes(target)) != part.Sha256) File.WriteAllBytes(target, bytes);
            Register(part, "/s \"/i:UnityCaptureName=" + name + "\" \"" + target + "\"");
        }
        File.Copy(Path.Combine(from, "LICENSE.txt"), Path.Combine(Home, "LICENSE.txt"), true);
        return State() == "ours";
    }

    public static bool Remove()
    {
        foreach (var part in Parts)
        {
            var path = PathOf(part);
            if (path == null || !path.StartsWith(Home, StringComparison.OrdinalIgnoreCase)) continue;
            if (File.Exists(path)) Register(part, "/u /s \"" + path + "\"");
            // Whatever is left of it.
            using (var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, part.View))
            {
                root.DeleteSubKeyTree(Cameras + part.Id + "0}", false);
                root.DeleteSubKeyTree(Filter + part.Id + "0}", false);
                root.DeleteSubKeyTree(Filter + part.Id + "1}", false);
            }
        }
        foreach (var name in new[] { Parts[0].File, Parts[1].File, "LICENSE.txt" }) Delete(Path.Combine(Home, name));
        try { Directory.Delete(Home); }
        catch (IOException) { MoveFileEx(Home, null, 4); }
        return State() == "none";
    }

    static void Register(Part part, string arguments)
    {
        var tool = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), part.System, "regsvr32.exe");
        using (var run = Process.Start(new ProcessStartInfo(tool, arguments) { UseShellExecute = false, CreateNoWindow = true }))
            if (!run.WaitForExit(30000)) run.Kill();
    }

    static string Hash(byte[] bytes)
    {
        using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }

    // A program that is still watching holds its file: Windows deletes it at the next start.
    static void Delete(string file)
    {
        try { File.Delete(file); }
        catch (UnauthorizedAccessException) { MoveFileEx(file, null, 4); }
        catch (IOException) { MoveFileEx(file, null, 4); }
    }

    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool MoveFileEx(string from, string to, int flags);
}

// Hands pictures to whoever has the camera open.
unsafe class Sender
{
    const int HeaderSize = 32;
    const int Forever = 1000000000; // milliseconds the last picture stays when no new one comes

    readonly object turn = new object();
    IntPtr mutex, want, sent, map;
    int* memory; // most bytes, width, height, stride, format, resize, mirror, timeout, then the pixels

    // A picture: "MCT1", width, height, 0, then its pixels from the top left as Chromium
    // paints them: blue, green, red, alpha, with the colours already multiplied by alpha.
    public void Serve()
    {
        timeBeginPeriod(1);
        var reader = new Thread(Read) { IsBackground = true };
        reader.Start();
        var told = int.MinValue;
        do
        {
            int count;
            lock (turn) count = Watchers();
            if (count != told) Bridge.Say((told = count).ToString());
            // The camera shows a test pattern unless the first picture comes within five of its own.
        } while (!reader.Join(told > 0 ? 250 : mutex != IntPtr.Zero ? 5 : 40));
        lock (turn)
        {
            if (memory != null) Blank();
            Close();
        }
    }

    void Read()
    {
        try
        {
            using (var input = Console.OpenStandardInput(1 << 20))
            {
                var header = new byte[16];
                var pixels = new byte[0];
                while (Fill(input, header, 16))
                {
                    int width = BitConverter.ToInt32(header, 4), height = BitConverter.ToInt32(header, 8);
                    if (header[0] != 'M' || header[3] != '1' || width < 4 || height < 4 || width > 3840 || height > 3840) return;
                    var size = width * height * 4;
                    if (pixels.Length < size) pixels = new byte[size];
                    if (!Fill(input, pixels, size)) return;
                    lock (turn) if (memory != null) Show(pixels, width, height);
                }
            }
        }
        catch (IOException) { } // the app is gone
    }

    static bool Fill(Stream input, byte[] into, int size)
    {
        for (var have = 0; have < size; )
        {
            var more = input.Read(into, have, size - have);
            if (more <= 0) return false;
            have += more;
        }
        return true;
    }

    int Watchers()
    {
        var before = memory != null;
        var error = Open();
        if (memory == null) return error == 5 ? -1 : 0;
        if (!before) Blank(); // until the first real one, instead of a test pattern
        var info = new ObjectInfo();
        int length;
        if (NtQueryObject(mutex, 0, ref info, Marshal.SizeOf(typeof(ObjectInfo)), out length) != 0) return 1;
        var others = (int)info.Handles - 1;
        if (others <= 0) Close();
        return Math.Max(0, others);
    }

    // The camera makes the mutex, the memory and "sent" once a program opens it, and then
    // waits for our "want". Returns Windows' error, if any.
    int Open()
    {
        if (memory != null) return 0;
        if (mutex == IntPtr.Zero) mutex = OpenMutex(0x100000, false, "UnityCapture_Mutx");
        if (mutex == IntPtr.Zero) return Marshal.GetLastWin32Error();
        if (want == IntPtr.Zero) want = CreateEvent(IntPtr.Zero, false, false, "UnityCapture_Want");
        if (sent == IntPtr.Zero) sent = OpenEvent(2, false, "UnityCapture_Sent");
        if (sent != IntPtr.Zero && map == IntPtr.Zero) map = OpenFileMapping(2, false, "UnityCapture_Data");
        if (map != IntPtr.Zero) memory = (int*)MapViewOfFile(map, 2, 0, 0, UIntPtr.Zero);
        if (memory != null && memory[0] == 0) // not filled in yet
        {
            UnmapViewOfFile((IntPtr)memory);
            memory = null;
        }
        // Nobody else holds it any more: let go, so that the next one starts afresh.
        if (memory == null && Alone()) Close();
        return 0;
    }

    bool Alone()
    {
        var info = new ObjectInfo();
        int length;
        return NtQueryObject(mutex, 0, ref info, Marshal.SizeOf(typeof(ObjectInfo)), out length) == 0 && info.Handles <= 1;
    }

    void Close()
    {
        if (memory != null) UnmapViewOfFile((IntPtr)memory);
        memory = null;
        foreach (var handle in new[] { mutex, want, sent, map }) if (handle != IntPtr.Zero) CloseHandle(handle);
        mutex = want = sent = map = IntPtr.Zero;
    }

    void Blank() { Show(null, 1280, 720); }

    void Show(byte[] pixels, int width, int height)
    {
        var size = width * height * 4;
        if ((uint)memory[0] < (uint)size) return;
        var got = WaitForSingleObject(mutex, 1000);
        if (got != 0 && got != 0x80) return;
        try
        {
            memory[1] = width;
            memory[2] = height;
            memory[3] = width;
            memory[4] = 0; // 8 bits a colour
            memory[5] = 1; // made to fit when a program asks for another size
            memory[6] = 0;
            memory[7] = Forever;
            var to = (uint*)((byte*)memory + HeaderSize);
            if (pixels == null) for (var i = 0; i < width * height; i++) to[i] = 0;
            else
                fixed (byte* start = pixels)
                {
                    var from = (uint*)start;
                    Parallel.For(0, 8, part =>
                    {
                        // The camera wants the lowest row first, red before blue, and pure colours.
                        for (var y = height * part / 8; y < height * (part + 1) / 8; y++) Row(from + y * width, to + (height - 1 - y) * width, width);
                    });
                }
        }
        finally { ReleaseMutex(mutex); }
        SetEvent(sent);
        // Every program waits for the same signal and takes it away from the others.
        var info = new ObjectInfo();
        int length;
        NtQueryObject(mutex, 0, ref info, Marshal.SizeOf(typeof(ObjectInfo)), out length);
        for (var more = Math.Min(4, (int)info.Handles - 2); more > 0; more--)
        {
            Thread.Sleep(2);
            SetEvent(sent);
        }
    }

    static void Row(uint* from, uint* to, int width)
    {
        for (var x = 0; x < width; x++)
        {
            var p = from[x];
            var a = p >> 24;
            if (a == 0) to[x] = 0;
            else if (a == 255) to[x] = (p & 0xff00ff00) | ((p & 0xff) << 16) | ((p >> 16) & 0xff);
            else
            {
                uint b = Math.Min(255, ((p & 0xff) * 255 + a / 2) / a), g = Math.Min(255, (((p >> 8) & 0xff) * 255 + a / 2) / a), r = Math.Min(255, (((p >> 16) & 0xff) * 255 + a / 2) / a);
                to[x] = (a << 24) | (b << 16) | (g << 8) | r;
            }
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ObjectInfo
    {
        public uint Attributes, Access, Handles, Pointers;
        public fixed uint Rest[10];
    }

    [DllImport("ntdll")] static extern int NtQueryObject(IntPtr handle, int kind, ref ObjectInfo info, int size, out int length);
    [DllImport("winmm")] static extern int timeBeginPeriod(int milliseconds);
    [DllImport("kernel32", CharSet = CharSet.Ansi, SetLastError = true)] static extern IntPtr OpenMutex(uint access, bool inherit, string name);
    [DllImport("kernel32", CharSet = CharSet.Ansi, SetLastError = true)] static extern IntPtr CreateEvent(IntPtr security, bool manual, bool set, string name);
    [DllImport("kernel32", CharSet = CharSet.Ansi, SetLastError = true)] static extern IntPtr OpenEvent(uint access, bool inherit, string name);
    [DllImport("kernel32", CharSet = CharSet.Ansi, SetLastError = true)] static extern IntPtr OpenFileMapping(uint access, bool inherit, string name);
    [DllImport("kernel32", SetLastError = true)] static extern IntPtr MapViewOfFile(IntPtr map, uint access, uint high, uint low, UIntPtr size);
    [DllImport("kernel32")] static extern bool UnmapViewOfFile(IntPtr view);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32")] static extern bool ReleaseMutex(IntPtr mutex);
    [DllImport("kernel32")] static extern bool SetEvent(IntPtr handle);
}
