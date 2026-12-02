param(
    [Parameter(Mandatory=$true)][int]$AppProcessId,
    [Parameter(Mandatory=$true)][string]$ExecutablePath,
    [ValidateSet('inspect','resize','maximize','restore','close')][string]$Action = 'inspect',
    [int]$Width = 1100,
    [int]$Height = 760
)
$ErrorActionPreference = 'Stop'
$taskProcess = Get-Process -Id $AppProcessId
if ([IO.Path]::GetFullPath($taskProcess.Path) -ne [IO.Path]::GetFullPath($ExecutablePath)) {
    throw 'Refusing to operate a window belonging to a different executable.'
}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class InkSoulTestWindow {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int command);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr wParam, IntPtr lParam);
}
'@
$taskHandle = $taskProcess.MainWindowHandle
if ($taskHandle -eq [IntPtr]::Zero) { throw 'InkSoul has no native window.' }
switch ($Action) {
    'resize' { [void][InkSoulTestWindow]::SetWindowPos($taskHandle, [IntPtr]::Zero, 0, 0, $Width, $Height, 0x0006) }
    'maximize' { [void][InkSoulTestWindow]::ShowWindow($taskHandle, 3) }
    'restore' { [void][InkSoulTestWindow]::ShowWindow($taskHandle, 9) }
    'close' { [void][InkSoulTestWindow]::PostMessage($taskHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
}
$taskBounds = New-Object InkSoulTestWindow+Rect
$taskClient = New-Object InkSoulTestWindow+Rect
[void][InkSoulTestWindow]::GetWindowRect($taskHandle, [ref]$taskBounds)
[void][InkSoulTestWindow]::GetClientRect($taskHandle, [ref]$taskClient)
[ordered]@{pid=$AppProcessId;title=$taskProcess.MainWindowTitle;bounds=$taskBounds;client=$taskClient} | ConvertTo-Json -Compress
