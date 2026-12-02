param([string]$Installer, [string]$PortableDirectory, [string]$Out)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'app\package.json') | ConvertFrom-Json).version
$releaseName = "InkSoul-$version-windows-x64"
if (!$Installer) { $Installer = Join-Path $root "artifacts\m1-5\release\$releaseName-setup.exe" }
if (!$PortableDirectory) { $PortableDirectory = Join-Path $root "artifacts\m4-14\release\$releaseName" }
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$PortableDirectory = (Resolve-Path -LiteralPath $PortableDirectory).Path
$manifest = Get-Content -Raw -LiteralPath (Join-Path $PortableDirectory 'manifest.json') | ConvertFrom-Json
$run = Join-Path $root ('.cache\installer-qa-' + [guid]::NewGuid().ToString('N'))
$installDir = Join-Path $run 'Installed InkSoul'
$binary = Join-Path $installDir 'inksoul.exe'
$uninstaller = Join-Path $installDir 'uninstall.exe'
if (!$Out) { $Out = Join-Path $run 'evidence' }
$Out = [IO.Path]::GetFullPath($Out)

function Assert-Check([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}
function Get-Sha([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Read-Report([string]$Name) { Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $Out $Name) | ConvertFrom-Json }
function Run-Silent([string]$File, [string]$Arguments) {
    $child = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru -Wait -WindowStyle Hidden
    Assert-Check ($child.ExitCode -eq 0) "$File exited with $($child.ExitCode)"
}
Assert-Check ([Environment]::Is64BitProcess -and $manifest.version -eq $version) 'Use 64-bit PowerShell and the matching portable release.'
$setupSha = Get-Sha $Installer
$expectedLine = "$setupSha  " + [IO.Path]::GetFileName($Installer)
Assert-Check ((Get-Content -LiteralPath "$Installer.sha256" -Raw).Trim() -ceq $expectedLine) 'Installer checksum mismatch.'
Assert-Check ((Get-Sha (Join-Path $PortableDirectory 'inksoul.exe')) -eq $manifest.executableSha256) 'Portable reference checksum mismatch.'
Assert-Check (!(Test-Path -LiteralPath $Out)) 'Choose a new evidence directory.'

# NSIS registers with the current account even when /D points into the workspace.
# Never replace a registered installation, a shortcut, or a remembered install path.
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\InkSoul'
$publisherKey = 'HKCU:\Software\InkSoul'
$locationKey = "$publisherKey\InkSoul"
$hadPublisher = Test-Path -LiteralPath $publisherKey
$shortcuts = @(
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'InkSoul.lnk'),
    (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'InkSoul.lnk')
)
foreach ($path in (@($uninstallKey, $locationKey, 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\InkSoul',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\InkSoul', $installDir) + $shortcuts)) {
    Assert-Check (!(Test-Path -LiteralPath $path)) "Already in use: $path. Run installer QA in a fresh Windows account."
}
foreach ($branch in @('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {
    $msi = Get-ChildItem -LiteralPath $branch -ErrorAction SilentlyContinue | Where-Object {
        $_.GetValue('DisplayName') -eq 'InkSoul' -and $_.GetValue('Publisher') -eq 'InkSoul'
    }
    Assert-Check (!$msi) 'An earlier machine-wide InkSoul installation exists.'
}
$startup = Get-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
Assert-Check (!$startup -or $startup.GetValueNames() -notcontains 'InkSoul') 'A user InkSoul startup entry already exists.'
Assert-Check (!(Get-Process -Name inksoul -ErrorAction SilentlyContinue)) 'A painting session is open.'
$edgeKey = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$runtime = @("HKLM:\SOFTWARE\WOW6432Node\$edgeKey", "HKCU:\Software\$edgeKey") |
    ForEach-Object { (Get-ItemProperty -LiteralPath $_ -Name pv -ErrorAction SilentlyContinue).pv } | Select-Object -First 1
Assert-Check ([bool]$runtime) 'This local test requires an existing WebView2 runtime.'
[void][IO.Directory]::CreateDirectory($run)
[void][IO.Directory]::CreateDirectory($Out)
$report = [ordered]@{version=$version; installer=[IO.Path]::GetFileName($Installer); installerSha256=$setupSha;
    webview2=$runtime; windowsBuild=[Environment]::OSVersion.Version.ToString(); installDirectory=$installDir;
    cleanWindowsGuest=$false; checks=@(); status='failed'}
function Pass([string]$Name) { $report.checks += $Name; Write-Host "PASS $Name" }
$keeper = Join-Path $installDir 'personal-copy.ora'
$source = Join-Path $PortableDirectory 'validation\desktop\ginkgo-native.ora'
$sourceSha = Get-Sha $source
$registered = $false
try {
    try {
        # Read the actual welcome page before starting the unattended installation.
        $wizard = Start-Process -FilePath $Installer -PassThru -WindowStyle Hidden
        try {
            $page = & (Join-Path $PSScriptRoot 'native-file-dialog.ps1') -AppProcessId $wizard.Id -ExecutablePath $Installer -Action inspect -InspectWindowTitle 'InkSoul' | ConvertFrom-Json
            Assert-Check ($page.title -match 'InkSoul' -and @($page.nativeControls | Where-Object { $_.id -eq 1 }).Count -gt 0) 'Welcome page missing.'
            $report.welcomeTitle = $page.title
            Pass 'Installer welcome page is accessible'
            [void][InkSoulDialogQA]::PostMessage([IntPtr]$page.windowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
            if (!$wizard.WaitForExit(500)) {
                # Some NSIS translations show a Yes/No confirmation for cancel.
                $dialogs = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,
                    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$wizard.Id))
                foreach ($dialog in $dialogs) {
                    $yes = $dialog.FindFirst([Windows.Automation.TreeScope]::Descendants,
                        [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty, '6'))
                    if ($yes) { $yes.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); break }
                }
            }
        } finally {
            if (!$wizard.WaitForExit(2000)) { $wizard.Kill(); $wizard.WaitForExit() }
        }
        # NSIS requires /D to be the final, unquoted remainder of the command line.
        Run-Silent $Installer "/S /D=$installDir"
        $entry = Get-ItemProperty -LiteralPath $uninstallKey
        Assert-Check ($entry.InstallLocation.Trim('"') -eq $installDir -and $entry.UninstallString.Trim('"') -eq $uninstaller) 'Unexpected installation registration.'
        $registered = $true
        Assert-Check ($entry.DisplayVersion -eq $version -and $entry.Publisher -eq 'InkSoul') 'Incorrect installed version or publisher.'
        $shell = New-Object -ComObject WScript.Shell
        foreach ($link in $shortcuts) {
            Assert-Check ((Test-Path -LiteralPath $link) -and $shell.CreateShortcut($link).TargetPath -eq $binary) "Wrong shortcut: $link"
        }
        Pass 'Current-user registration and both Windows shortcuts point to this installation'
        $report.executableSha256 = Get-Sha $binary
        Assert-Check ($report.executableSha256 -eq $manifest.executableSha256) 'Installed executable differs from the portable release.'
        $notices = @($manifest.files | Where-Object { $_.path.StartsWith('licenses/') })
        $installedNotices = @(Get-ChildItem -LiteralPath (Join-Path $installDir 'licenses') -File -Recurse)
        Assert-Check ($notices.Count -gt 0 -and $installedNotices.Count -eq $notices.Count) 'Installed notice count differs.'
        foreach ($item in $notices) { Assert-Check ((Get-Sha (Join-Path $installDir $item.path)) -eq $item.sha256) $item.path }
        $report.licenseFiles = $notices.Count
        Pass 'Installed binary and all distributed notices match the portable manifest'
        Copy-Item -LiteralPath $source -Destination $keeper
        $env:INKSOUL_EXE = $binary
        $env:QA_OUT = Join-Path $Out 'desktop'
        $env:QA_LEVELS = '1'
        & node (Join-Path $PSScriptRoot 'desktop-smoke.mjs')
        Assert-Check ($LASTEXITCODE -eq 0) 'Installed desktop workflow failed.'
        $desktop = Read-Report 'desktop\desktop-acceptance.json'
        $art = Read-Report 'desktop\ginkgo-native-results.json'
        Assert-Check ($desktop.status -eq 'passed' -and $desktop.sha256 -eq $report.executableSha256 -and $art.nativeReopen) 'Desktop evidence mismatch.'
        $report.desktopChecks = $desktop.checks.Count
        $report.savedOraSha256 = Get-Sha (Join-Path $Out 'desktop\ginkgo-native.ora')
        Assert-Check ($report.savedOraSha256 -eq $art.oraSha256) 'Saved document mismatch.'
        Pass 'Old layered project edited, undone, redone, saved and reopened in the installed desktop app'
        $env:QA_OUT = Join-Path $Out 'recovery'
        & node (Join-Path $PSScriptRoot 'desktop-recovery-smoke.mjs')
        Assert-Check ($LASTEXITCODE -eq 0) 'Installed recovery workflow failed.'
        $recovery = Read-Report 'recovery\desktop-recovery-acceptance.json'
        Assert-Check ($recovery.status -eq 'passed' -and $recovery.sha256 -eq $report.executableSha256) 'Recovery evidence mismatch.'
        $report.recoveryChecks = $recovery.checks.Count
        Pass 'Forced-close recovery and encrypted recovery exercised on the installed executable'
    } finally {
        # Uninstall only a copy in our unique test directory. Never request deletion of app data.
        $current = Get-ItemProperty -LiteralPath $uninstallKey -ErrorAction SilentlyContinue
        if ($current -and $current.InstallLocation.Trim('"') -eq $installDir -and $current.UninstallString.Trim('"') -eq $uninstaller) {
            Run-Silent $uninstaller '/S'
            Assert-Check (!(Test-Path -LiteralPath $uninstallKey)) 'Windows uninstall entry remains.'
            foreach ($path in (@($binary, $uninstaller, (Join-Path $installDir 'licenses')) + $shortcuts)) {
                Assert-Check (!(Test-Path -LiteralPath $path)) "Installed file or shortcut remains: $path"
            }
            Pass 'Ordinary uninstall removed the binaries, licenses, registration and shortcuts'
        } elseif ($registered) { throw 'Installation identity changed during the test.' }
        # NSIS retains the last installation location by design. Forget this QA path only.
        $remembered = Get-Item -LiteralPath $locationKey -ErrorAction SilentlyContinue
        if ($remembered -and $remembered.GetValue('') -eq $installDir -and $remembered.SubKeyCount -eq 0 -and
            !@($remembered.GetValueNames() | Where-Object { $_ -notin @('', 'Installer Language', 'Start Menu Folder') }).Count) {
            Remove-Item -LiteralPath $locationKey
            $parent = Get-Item -LiteralPath $publisherKey
            if (!$hadPublisher -and $parent.ValueCount -eq 0 -and $parent.SubKeyCount -eq 0) { Remove-Item -LiteralPath $publisherKey }
        }
    }
    Assert-Check (!(Test-Path -LiteralPath $locationKey)) 'QA install directory still registered.'
    Assert-Check ((Get-Sha $keeper) -eq $sourceSha -and (Get-Sha $source) -eq $sourceSha) 'User artwork or source changed during uninstall.'
    Assert-Check ((Get-Sha (Join-Path $Out 'desktop\ginkgo-native.ora')) -eq $report.savedOraSha256) 'Uninstall changed saved artwork.'
    $report.personalCopySha256 = $sourceSha
    Pass 'Original, saved project and user-created ORA inside the install directory survive uninstall'
    $report.status = 'passed'
} catch {
    $report.failure = $_.Exception.Message
    throw
} finally {
    [IO.File]::WriteAllText((Join-Path $Out 'installer-acceptance.json'), ($report | ConvertTo-Json -Depth 5))
}
