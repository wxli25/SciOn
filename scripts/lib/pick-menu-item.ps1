# Chooses an item of the context menu the app opens on a Windows desktop, by posting the keys a
# user would press to it: Down once per item up to the one wanted, then Enter. Nothing reaches the
# user's keyboard or the desktop they are on. Prints "picked" or fails when no menu opens.
param([Parameter(Mandatory)][string]$Desktop, [Parameter(Mandatory)][int]$Item)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class NativeMenu {
  delegate bool EnumWindowsProc(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desktop, EnumWindowsProc callback, IntPtr parameter);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
  const uint WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101;
  const int VK_RETURN = 0x0D, VK_DOWN = 0x28;
  static IntPtr FindMenu(IntPtr desktop) {
    IntPtr found = IntPtr.Zero;
    EnumDesktopWindows(desktop, (window, parameter) => {
      StringBuilder name = new StringBuilder(64);
      GetClassName(window, name, name.Capacity);
      // Chromium draws a context menu in a window of its own: a popup kept on top, with no taskbar
      // button, that never takes focus.
      int style = GetWindowLong(window, -16), extended = GetWindowLong(window, -20);
      if (name.ToString().StartsWith("Chrome_WidgetWin") && IsWindowVisible(window)
          && (style & unchecked((int)0x80000000)) != 0 && (extended & 0x88) == 0x88) { found = window; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static string Describe(IntPtr desktop) {
    List<string> seen = new List<string>();
    EnumDesktopWindows(desktop, (window, parameter) => {
      StringBuilder name = new StringBuilder(64);
      GetClassName(window, name, name.Capacity);
      RECT r; GetWindowRect(window, out r);
      if (IsWindowVisible(window)) seen.Add(name.ToString() + " style=" + GetWindowLong(window, -16).ToString("X") + " ex=" + GetWindowLong(window, -20).ToString("X") + " " + (r.Right - r.Left) + "x" + (r.Bottom - r.Top));
      return true;
    }, IntPtr.Zero);
    return string.Join(", ", seen);
  }
  static void Press(IntPtr menu, int key) {
    PostMessage(menu, WM_KEYDOWN, (IntPtr)key, (IntPtr)1);
    PostMessage(menu, WM_KEYUP, (IntPtr)key, unchecked((IntPtr)0xC0000001));
    Thread.Sleep(120);
  }
  public static void Pick(string desktopName, int item) {
    // DESKTOP_READOBJECTS | DESKTOP_ENUMERATE
    IntPtr desktop = OpenDesktop(desktopName, 0, false, 0x0001 | 0x0040);
    if (desktop == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
    try {
      IntPtr menu = IntPtr.Zero;
      for (int waited = 0; waited < 10000 && menu == IntPtr.Zero; waited += 100) {
        menu = FindMenu(desktop);
        if (menu == IntPtr.Zero) Thread.Sleep(100);
      }
      if (menu == IntPtr.Zero) throw new Exception("No context menu opened on " + desktopName + ". Windows: " + Describe(desktop));
      Thread.Sleep(300);
      for (int index = 0; index <= item; index++) Press(menu, VK_DOWN);
      Press(menu, VK_RETURN);
      Console.Out.WriteLine("picked");
    } finally {
      CloseDesktop(desktop);
    }
  }
}
'@
[NativeMenu]::Pick($Desktop, $Item)
