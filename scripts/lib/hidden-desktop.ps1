# Starts a program on its own Windows desktop, where its windows are not shown to the user and
# take no keyboard or mouse input from them. Prints "pid <n>", then waits until the program exits.
param([Parameter(Mandatory)][string]$Desktop, [Parameter(Mandatory)][string]$CommandLine, [Parameter(Mandatory)][string]$Cwd)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class HiddenDesktop {
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, int flags, uint access, IntPtr security);
  [DllImport("user32.dll", SetLastError = true)]
  static extern bool CloseDesktop(IntPtr desktop);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcess(string application, StringBuilder commandLine, IntPtr processAttributes,
    IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string cwd,
    ref STARTUPINFO startup, out PROCESS_INFORMATION process);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static void Run(string desktop, string commandLine, string cwd) {
    IntPtr handle = CreateDesktop(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (handle == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
    try {
      STARTUPINFO startup = new STARTUPINFO();
      startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
      startup.lpDesktop = desktop;
      PROCESS_INFORMATION process;
      if (!CreateProcess(null, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, false, 0,
            IntPtr.Zero, cwd, ref startup, out process))
        throw new System.ComponentModel.Win32Exception();
      Console.Out.WriteLine("pid " + process.dwProcessId);
      Console.Out.Flush();
      WaitForSingleObject(process.hProcess, 0xFFFFFFFF);
      CloseHandle(process.hThread);
      CloseHandle(process.hProcess);
    } finally {
      CloseDesktop(handle);
    }
  }
}
'@
[HiddenDesktop]::Run($Desktop, $CommandLine, $Cwd)
