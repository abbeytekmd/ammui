# Shows how this computer reads photos from an iPhone plugged in by USB, for finding out why the
# import (lib/iphone-import.js) doesn't work on it. Only reads: nothing is saved, imported or
# changed. Stop AMMUI first, plug the iPhone in and unlock it, then run:
#   powershell -ExecutionPolicy Bypass -File scripts\iphone-check.ps1
# -Folder tries it on the files in an ordinary folder instead of a phone.
param([string]$Folder = '')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class PhoneCheck {
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem { [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv); }
    [ComImport, Guid("0000000C-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IStreamRead { [PreserveSig] int Read([Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 1)] byte[] buffer, int size, out int got); }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, out IShellItem item);

    // Reads it all, asking again for `patience` ms when nothing comes at the start
    public static string Read(string path, int size, int patience) {
        Guid iidItem = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), bhid = new Guid("1CEBB3AB-7C10-499A-A417-92CA16C4CB83");
        Guid iidStream = new Guid("0000000C-0000-0000-C000-000000000046");
        Stopwatch clock = Stopwatch.StartNew();
        IShellItem item; IntPtr p;
        int hr = SHCreateItemFromParsingName(path, IntPtr.Zero, ref iidItem, out item);
        if (hr != 0) return "find 0x" + hr.ToString("X8");
        hr = item.BindToHandler(IntPtr.Zero, ref bhid, ref iidStream, out p);
        if (hr != 0) return "open 0x" + hr.ToString("X8");
        IStreamRead stream = (IStreamRead)Marshal.GetObjectForIUnknown(p);
        Marshal.Release(p);
        long opened = clock.ElapsedMilliseconds, total = 0; int reads = 0, empty = 0, got = 0; string start = "", firstAnswer = "";
        byte[] buffer = new byte[size];
        while (clock.ElapsedMilliseconds < 20000) {
            hr = stream.Read(buffer, size, out got);
            if (reads++ == 0) firstAnswer = "0x" + hr.ToString("X8") + "/" + got;
            if (hr < 0) break;
            if (got <= 0) {
                if (total > 0 || clock.ElapsedMilliseconds - opened > patience) break;
                empty++; System.Threading.Thread.Sleep(250); continue;
            }
            if (total == 0) start = BitConverter.ToString(buffer, 0, Math.Min(got, 12));
            total += got;
        }
        Marshal.ReleaseComObject(stream); Marshal.ReleaseComObject(item);
        return total + " bytes, opened " + opened + " ms, done " + clock.ElapsedMilliseconds + " ms, first answer " + firstAnswer
            + ", last 0x" + hr.ToString("X8") + "/" + got + ", empty " + empty + ", starts " + start;
    }
}
'@
$shell = New-Object -ComObject Shell.Application
$os = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
"Windows: $($os.ProductName) $($os.DisplayVersion) build $($os.CurrentBuild).$($os.UBR), PowerShell $($PSVersionTable.PSVersion), 64-bit $([Environment]::Is64BitProcess)"
$others = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'iphone-import\.ps1' })
"AMMUI's own phone checkers running: $($others.Count)$(if ($others.Count) { ' (stop AMMUI for a clear result)' })"
Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue | Where-Object { $_.DeviceID -match 'VID_05AC' } |
    ForEach-Object { "Driver: $($_.DeviceName) | $($_.DeviceClass) | $($_.DriverProviderName) $($_.DriverVersion)" }

$files = @()
if ($Folder) { $files = @($shell.Namespace((Resolve-Path $Folder).Path).Items() | Where-Object { -not $_.IsFolder }) }
else {
    $phone = @($shell.Namespace(17).Items() | Where-Object { $_.Path -match 'vid_05ac' })[0]
    if (-not $phone) { 'No iPhone: Windows does not show one under This PC'; exit 1 }
    foreach ($storage in $phone.GetFolder.Items()) {
        foreach ($d in $storage.GetFolder.Items()) {
            if (-not $d.IsFolder) { continue }
            foreach ($f in $d.GetFolder.Items()) {
                if ($f.IsFolder) { foreach ($g in $f.GetFolder.Items()) { $files += $g } } else { $files += $f }
            }
        }
    }
}
if (-not $files.Count) { 'No files: is the iPhone unlocked?'; exit 1 }
$list = @($files | ForEach-Object { @{ item = $_; name = [string]$_.ExtendedProperty('System.FileName'); size = [int64]$_.ExtendedProperty('System.Size') } })
"Files: $($list.Count)"
$photos = @($list | Where-Object { $_.name -match '\.(jpe?g|heic|png)$' })
$stems = @($photos | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_.name) })
$videos = @($list | Where-Object { $_.name -match '\.(mov|mp4)$' -and $stems -notcontains [IO.Path]::GetFileNameWithoutExtension($_.name) } | Sort-Object { $_.size })
function Test-File($f, $size, $patience, $label) { "  $label => " + [PhoneCheck]::Read($f.item.Path, $size, $patience) }
# An ordinary video isn't converted by the phone, so shows whether anything can be read
foreach ($f in @($videos | Select-Object -First 1)) { "VIDEO $($f.name), $($f.size) bytes"; Test-File $f 262144 0 'read' }
foreach ($f in $photos) { "PHOTO $($f.name), $($f.size) bytes"; Test-File $f 262144 0 'read' }
foreach ($f in @($photos | Select-Object -First 1)) {
    "OTHER WAYS $($f.name), $($f.size) bytes"
    Test-File $f 262144 6000 'waiting 6 seconds'
    Test-File $f 65536 0 '64 KB at a time'
    Test-File $f 4096 0 '4 KB at a time'
    Test-File $f 1048576 0 '1 MB at a time'
}
'Finished'
