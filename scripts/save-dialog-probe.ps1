param([int]$AppPid,[ValidateSet('save','cancel','pixel')][string]$Action,[string]$Path)
$ErrorActionPreference='Stop'
if ($Action -eq 'pixel') {
    Add-Type -AssemblyName System.Drawing
    $bmp = [Drawing.Bitmap]::new($Path)
    try {
        $p=$bmp.GetPixel([int]($bmp.Width/2),[int]($bmp.Height/2))
        if ([Math]::Abs([int]$p.R-36) -gt 12 -or [Math]::Abs([int]$p.G-104) -gt 12 -or [Math]::Abs([int]$p.B-172) -gt 12) {throw "Unexpected center pixel: $p"}
    } finally {$bmp.Dispose()}
    exit 0
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root=[Windows.Automation.AutomationElement]::RootElement
$scope=[Windows.Automation.TreeScope]::Descendants
$desc=[Windows.Automation.TreeScope]::Descendants
$pidCond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$AppPid)
$deadline=(Get-Date).AddSeconds(15)
$dialog=$null
while ((Get-Date) -lt $deadline) {
    foreach($w in $root.FindAll($scope,$pidCond)) {
        if($w.Current.ClassName -eq '#32770' -and $w.Current.Name -eq 'Save native preview PNG') {$dialog=$w;break}
    }
    if($dialog){break}; Start-Sleep -Milliseconds 200
}
if(!$dialog){
    Write-Host "=== WINDOW DIAGNOSTICS ==="
    foreach($w in $root.FindAll(
        [Windows.Automation.TreeScope]::Children,
        [Windows.Automation.Condition]::TrueCondition
    )){
        Write-Host ("PID={0} CLASS={1} TITLE={2}" -f `
            $w.Current.ProcessId, `
            $w.Current.ClassName, `
            $w.Current.Name)
    }
    throw 'Expected native Save As dialog not found for app PID'
}
Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class RVDialogFocus {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(
        IntPtr hwnd, out uint pid);

    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern int GetWindowText(
        IntPtr hwnd, StringBuilder text, int count);
}
"@

function Assert-DialogFocus {
    $hwnd = [RVDialogFocus]::GetForegroundWindow()
    [uint32]$owner = 0

    [void][RVDialogFocus]::GetWindowThreadProcessId(
        $hwnd, [ref]$owner
    )

    $title = [Text.StringBuilder]::new(512)

    [void][RVDialogFocus]::GetWindowText(
        $hwnd, $title, 512
    )

    if (
        $owner -ne $AppPid -or
        $title.ToString() -ne 'Save native preview PNG'
    ) {
        throw "Unsafe keyboard target: dialog is not active"
    }
}

function Send-DialogKeys([string]$Keys) {
    Assert-DialogFocus
    [Windows.Forms.SendKeys]::SendWait($Keys)
    Start-Sleep -Milliseconds 300
}

$hwnd = [IntPtr]$dialog.Current.NativeWindowHandle

if ($hwnd -ne [IntPtr]::Zero) {
    [void][RVDialogFocus]::SetForegroundWindow($hwnd)
}

Start-Sleep -Milliseconds 800
Assert-DialogFocus

if ($Action -eq 'save') {
    if (
        ![IO.Path]::IsPathRooted($Path) -or
        [IO.Path]::GetFileName($Path) -ne 'ui-save.png' -or
        (Test-Path -LiteralPath $Path)
    ) {
        throw "Invalid test output path"
    }

    Send-DialogKeys '%n'

    $focused = [Windows.Automation.AutomationElement]::FocusedElement

    if (
        !$focused -or
        $focused.Current.ProcessId -ne $AppPid -or
        $focused.Current.AutomationId -notin @(
            '1001','1148','FileNameControlHost'
        )
    ) {
        throw "File name keyboard focus not verified"
    }

    $escaped = [regex]::Replace(
        $Path,
        '[+^%~(){}\[\]]',
        { param($m) '{' + $m.Value + '}' }
    )

    Send-DialogKeys '^a'
    Send-DialogKeys $escaped
    Send-DialogKeys '{ENTER}'
} else {
    Send-DialogKeys '{ESC}'
}