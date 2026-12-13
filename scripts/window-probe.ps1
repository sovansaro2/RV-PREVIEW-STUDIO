param([int]$AppProcessId)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class RVWindowProbe {
 public delegate bool Callback(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback cb, IntPtr p);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int i);
 [StructLayout(LayoutKind.Sequential)] public struct Rect {public int left,top,right,bottom;}
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
 public class Info {public string title;public bool resizable,maximizable;public int left,right;}
 public static Info[] Read(uint pid) {var list=new List<Info>();EnumWindows((h,p)=>{uint owner;GetWindowThreadProcessId(h,out owner);if(owner!=pid||!IsWindowVisible(h))return true;var s=new StringBuilder(512);GetWindowText(h,s,s.Capacity);if(!s.ToString().StartsWith("RV Native Preview - "))return true;int style=GetWindowLong(h,-16);Rect r;if(GetWindowRect(h,out r))list.Add(new Info{title=s.ToString(),resizable=(style&0x40000)!=0,maximizable=(style&0x10000)!=0,left=r.left,right=r.right});return true;},IntPtr.Zero);return list.ToArray();}
}
'@
ConvertTo-Json -InputObject @([RVWindowProbe]::Read([uint32]$AppProcessId)) -Compress
