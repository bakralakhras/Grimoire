param([Parameter(Mandatory=$true)][string]$Installer)
$ErrorActionPreference='Stop'
$expectedVersion=(Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).version
$installedVersion=(Get-ItemProperty -LiteralPath 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/1e1f5071-1442-5f83-8faa-3c0c12368769').DisplayVersion
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SanctumInstallerProbe {
  private delegate bool EnumWindow(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumWindow callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  private static void AddText(IntPtr window, List<string> names) {
    var text = new StringBuilder(4096);
    if (GetWindowText(window, text, text.Capacity) > 0) names.Add(text.ToString());
  }
  public static string[] ReadNames(int processId) {
    var names = new List<string>();
    EnumWindows((window, parameter) => {
      uint pid; GetWindowThreadProcessId(window, out pid);
      if (pid == processId) {
        AddText(window, names);
        EnumChildWindows(window, (child, unused) => { AddText(child, names); return true; }, IntPtr.Zero);
      }
      return true;
    }, IntPtr.Zero);
    return names.ToArray();
  }
  public static void Close(int processId) {
    EnumWindows((window, parameter) => {
      uint pid; GetWindowThreadProcessId(window, out pid);
      if (pid == processId) PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
  }
}
'@
$setupProcess=Start-Process -FilePath (Resolve-Path -LiteralPath $Installer).Path -WindowStyle Hidden -PassThru
try {
  $names=@()
  for($attempt=0;$attempt -lt 100;$attempt++) {
    $names=@([SanctumInstallerProbe]::ReadNames($setupProcess.Id))
    if(($names -join ' ').Contains("Update Sanctum to $expectedVersion")){break}
    Start-Sleep -Milliseconds 100
  }
  if(-not ($names -join ' ').Contains("Update Sanctum to $expectedVersion")){throw ('Unexpected welcome screen: '+($names -join ' | '))}
  if(-not ($names -join ' ').Contains("$installedVersion was found")){throw 'Welcome screen did not identify the installed version.'}
  [PSCustomObject]@{Controls=$names;DetectedPreviousVersion=$installedVersion;NewVersion=$expectedVersion;InstallationStarted=$false} | ConvertTo-Json -Depth 4
} finally {
  if(-not $setupProcess.HasExited) {
    [SanctumInstallerProbe]::Close($setupProcess.Id)
    if(-not $setupProcess.WaitForExit(3000)){$setupProcess.Kill();$setupProcess.WaitForExit()}
  }
}
