Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class Fg {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, int flags, int extra);
}
'@
$p = Get-Process Hermes | Where-Object { $_.MainWindowTitle -eq 'Interfrange' } | Select-Object -First 1
[Fg]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
[Fg]::keybd_event(0x12, 0, 0, 0)
[Fg]::keybd_event(0x12, 0, 2, 0)
[Fg]::SetForegroundWindow($p.MainWindowHandle)
