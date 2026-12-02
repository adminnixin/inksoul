param([Parameter(Mandatory=$true)][string]$FilePath,[Parameter(Mandatory=$true)][string]$TestRoot,[switch]$Protect)
$ErrorActionPreference='Stop'
$taskPath=[IO.Path]::GetFullPath($FilePath)
$taskRoot=[IO.Path]::GetFullPath($TestRoot).TrimEnd('\')+'\'
if(!$taskPath.StartsWith($taskRoot,[StringComparison]::OrdinalIgnoreCase)) { throw 'ACL fixture must stay in the test directory.' }
$taskAcl=[IO.File]::GetAccessControl($taskPath)
if($Protect) {
  $taskAcl.SetAccessRuleProtection($true,$false)
  $taskIdentity=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
  $taskRule=New-Object System.Security.AccessControl.FileSystemAccessRule($taskIdentity,'FullControl','Allow')
  $taskAcl.SetAccessRule($taskRule)
  [IO.File]::SetAccessControl($taskPath,$taskAcl)
  $taskAcl=[IO.File]::GetAccessControl($taskPath)
}
$taskAcl.GetSecurityDescriptorSddlForm([System.Security.AccessControl.AccessControlSections]::Access)
