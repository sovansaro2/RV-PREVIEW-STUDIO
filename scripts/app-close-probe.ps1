param([Parameter(Mandatory=$true)][int]$AppPid)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class RVCloseProbe {
  delegate bool EnumProc(IntPtr h,IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll",SetLastError=true)] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
  public static void Close(uint pid,string unused) {
    var found=new List<IntPtr>();
    EnumWindows((h,p)=>{uint owner;GetWindowThreadProcessId(h,out owner);if(owner!=pid||!IsWindowVisible(h))return true;var s=new StringBuilder(512);GetWindowText(h,s,s.Capacity);if(s.ToString().Equals("RV Preview Studio",StringComparison.Ordinal))found.Add(h);return true;},IntPtr.Zero);
    if(found.Count!=1)throw new InvalidOperationException("Expected one test main window, found "+found.Count);
    uint actual;GetWindowThreadProcessId(found[0],out actual);if(actual!=pid)throw new InvalidOperationException("Main window owner changed");
    if(!PostMessage(found[0],0x0010,IntPtr.Zero,IntPtr.Zero))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }
}
'@
[RVCloseProbe]::Close([uint32]$AppPid,'')
