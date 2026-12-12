param(
  [Parameter(Mandatory=$true)][int]$AppProcessId,
  [Parameter(Mandatory=$true)][string]$ExecutablePath,
  [ValidateSet('inspect','choose','cancel','overwrite')][string]$Action='inspect',
  [string]$FilePath,
  [string]$CapturePath,
  [string]$InspectWindowTitle
)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$taskProcess=Get-Process -Id $AppProcessId
if ([IO.Path]::GetFullPath($taskProcess.Path) -ne [IO.Path]::GetFullPath($ExecutablePath)) { throw 'Unexpected executable; refusing to operate the dialog.' }
if ($InspectWindowTitle -and $Action -ne 'inspect') { throw 'Title matching is for read-only inspection.' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class InkSoulDialogQA {
 public delegate bool Callback(IntPtr h, IntPtr param);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback f, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, Callback f, IntPtr p);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string text);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int size);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int size);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
}
'@
$script:taskDialogs=@()
for($taskTry=0;$taskTry -lt 80;$taskTry++) {
 $script:taskDialogs=@()
 [void][InkSoulDialogQA]::EnumWindows({param($h,$p)
   $taskOwner=0
   [void][InkSoulDialogQA]::GetWindowThreadProcessId($h,[ref]$taskOwner)
   if($taskOwner -eq $AppProcessId -and $InspectWindowTitle) {
     $taskName=New-Object Text.StringBuilder 256
     [void][InkSoulDialogQA]::GetWindowText($h,$taskName,256)
     if($taskName.ToString().Contains($InspectWindowTitle)) { $script:taskDialogs += $h }
   } elseif($taskOwner -eq $AppProcessId -and [InkSoulDialogQA]::IsWindowVisible($h)) {
     $taskClass=New-Object Text.StringBuilder 256
     [void][InkSoulDialogQA]::GetClassName($h,$taskClass,256)
     if($taskClass.ToString() -eq '#32770') { $script:taskDialogs += $h }
   }
   return $true
 },[IntPtr]::Zero)
 if($script:taskDialogs.Count -gt 0) { break }
 Start-Sleep -Milliseconds 100
}
if(!$script:taskDialogs.Count) { throw 'No native dialog for the test process.' }
$taskHandle=$script:taskDialogs[0]
$taskElement=[System.Windows.Automation.AutomationElement]::FromHandle($taskHandle)
$taskTitle=$taskElement.Current.Name
$script:taskNativeControls=@()
[void][InkSoulDialogQA]::EnumChildWindows($taskHandle,{param($h,$p)
  $taskClass=New-Object Text.StringBuilder 256
  [void][InkSoulDialogQA]::GetClassName($h,$taskClass,256)
  if($taskClass.ToString() -match 'Edit|Button|ComboBox') {
    $script:taskNativeControls += [pscustomobject]@{handle=$h;class=$taskClass.ToString();id=[InkSoulDialogQA]::GetDlgCtrlID($h);parentId=[InkSoulDialogQA]::GetDlgCtrlID([InkSoulDialogQA]::GetParent($h))}
  }
  return $true
},[IntPtr]::Zero)
# Shell folder items are virtualized and may disappear while FindAll runs.
# Choosing a file needs only the PID-bound native controls above.
$taskNodes=@()
$taskSummary=@()
if ($Action -eq 'inspect' -or $Action -eq 'overwrite') {
  $taskNodes=$taskElement.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  $taskSummary=@($taskNodes | ForEach-Object { if($_.Current.ControlType.ProgrammaticName -match 'Edit|Button|ComboBox') { [ordered]@{type=$_.Current.ControlType.ProgrammaticName;id=$_.Current.AutomationId;name=$_.Current.Name} } })
}
if($CapturePath) {
 $taskRect=$taskElement.Current.BoundingRectangle
 $taskBitmap=New-Object Drawing.Bitmap ([int]$taskRect.Width),([int]$taskRect.Height)
 $taskGraphics=[Drawing.Graphics]::FromImage($taskBitmap)
 $taskDC=$taskGraphics.GetHdc()
 try { [void][InkSoulDialogQA]::PrintWindow($taskHandle,$taskDC,2) } finally { $taskGraphics.ReleaseHdc($taskDC) }
 $taskBitmap.Save($CapturePath,[Drawing.Imaging.ImageFormat]::Png)
 $taskGraphics.Dispose();$taskBitmap.Dispose()
}
switch($Action) {
 'cancel' {
   $taskCancel=$script:taskNativeControls | Where-Object { $_.class -eq 'Button' -and $_.id -eq 2 } | Select-Object -First 1
   if(!$taskCancel) { throw 'Cancel button not found.' }
   [void][InkSoulDialogQA]::PostMessage($taskCancel.handle,0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)
   for($attempt=0; $attempt -lt 100 -and [InkSoulDialogQA]::IsWindowVisible($taskHandle); $attempt++){ Start-Sleep -Milliseconds 50 }
   if([InkSoulDialogQA]::IsWindowVisible($taskHandle)){ throw 'The test dialog did not close.' }
 }
 'choose' {
   if(!$FilePath) { throw 'FilePath required.' }
   $taskEdit=$script:taskNativeControls | Where-Object { $_.class -eq 'Edit' -and ($_.id -eq 1001 -or $_.parentId -eq 1148) } | Select-Object -First 1
   if(!$taskEdit) { throw ('Filename edit not found: '+($script:taskNativeControls | ConvertTo-Json -Compress)) }
   [void][InkSoulDialogQA]::SendMessage($taskEdit.handle,0x000C,[IntPtr]::Zero,$FilePath)
   $taskButton=($script:taskNativeControls | Where-Object { $_.class -eq 'Button' -and $_.id -eq 1 } | Select-Object -First 1).handle
   if(!$taskButton) { throw 'Open/Save button not found.' }
   [void][InkSoulDialogQA]::PostMessage($taskButton,0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)
 }
 'overwrite' {
   $taskNativeYes=$script:taskNativeControls | Where-Object { $_.class -eq 'Button' -and $_.id -eq 6 } | Select-Object -First 1
   if($taskNativeYes) { [void][InkSoulDialogQA]::PostMessage($taskNativeYes.handle,0x00F5,[IntPtr]::Zero,[IntPtr]::Zero); break }
   $taskButton=$taskNodes | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and ($_.Current.AutomationId -eq 'CommandButton_6' -or $_.Current.AutomationId -eq '6') } | Select-Object -First 1
   if(!$taskButton -and $taskTitle -match '^(\u786e\u8ba4\u53e6\u5b58\u4e3a|Confirm Save As)$') {
     # Modern Shell uses a Task Dialog. CommCtrl.h: TDM_CLICK_BUTTON = WM_USER+102.
     # Send IDYES only to this inspected, PID-bound overwrite confirmation.
     [void][InkSoulDialogQA]::PostMessage($taskHandle,0x0466,[IntPtr]6,[IntPtr]::Zero)
     break
   }
   if(!$taskButton) { throw ('Overwrite button not found: '+($taskSummary | ConvertTo-Json -Compress)) }
   $taskButton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
 }
}
[ordered]@{pid=$AppProcessId;windowHandle=$taskHandle.ToInt64();title=$taskTitle;action=$Action;controls=$taskSummary;nativeControls=$script:taskNativeControls} | ConvertTo-Json -Depth 4 -Compress
