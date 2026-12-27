// Importing photos and videos from an iPhone (or iPad) plugged into this computer by USB.
//
// The phone shows its camera roll as a DCIM folder, the way it does to Windows Photos. Reading it
// is the only part that differs by platform:
//   Windows: through the Windows Shell (the phone as it appears under This PC), via PowerShell;
//   Linux:   libimobiledevice (idevice_id, idevicepair) and ifuse, which mounts it as a folder.
// Everything after a file is copied off the phone (filing it by date, Live Photos, skipping what
// is already there) is the server's own upload logic, passed in as `fileMedia`.
//
// Each phone's files that have been imported are remembered (path on the phone + size), so a
// phone plugged in again only offers what it has taken since. Nothing is imported until asked.

import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn, execFile } from 'child_process';
import readline from 'readline';

const APPLE_USB_VENDOR = 'vid_05ac';
const LOG_KEEP = 300;

const run = (file, args, { onStdout, ...opts } = {}) => new Promise(resolve => {
    const child = execFile(file, args, { windowsHide: true, timeout: 30000, maxBuffer: 64 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
        resolve({ ok: !err, code: err?.code, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err });
    });
    if (onStdout) child.stdout?.on('data', onStdout);
});

function onPath(name) {
    for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
        try { if (fs.statSync(path.join(dir, name)).isFile()) return true; } catch { /* not here */ }
    }
    return false;
}

// ─── Windows: the Shell's view of the phone, through PowerShell ───────────────────────────────
// One script, three modes:
//   watch: prints the connected phones (one JSON line) whenever that changes, checking every 3s
//   list:  prints "F<tab>relative path<tab>size<tab>id<tab>name" for each file in the phone's camera roll, the
//          path starting DCIM/ whether or not the phone shows a folder of that name
//   copy:  copies the files named in -ListFile (relative path<tab>id<tab>"clip" for a Live Photo's, on each line) into numbered
//          folders under -Dest, printing "BEGIN<tab>n", "AT<tab>n<tab>bytes so far" as it goes, and
//          "OK<tab>n<tab>local path" or "ERR<tab>n<tab>reason" once each has finished. "STALL<tab>n"
//          (then it ends) means the phone stopped answering, as when it locks itself. "NOCLIPS<tab>n" (then it
//          ends) means the phone can't send Live Photo clips properly (see below). A read can also
//          hang for good, so whoever runs this has to end it when it goes quiet.
// -Server: AMMUI's process id. Windows leaves this running when AMMUI stops, so it checks.
// -Pause (watch): while this file exists the phone is left alone, as it does one thing at a time.
const WINDOWS_SCRIPT = String.raw`
param([string]$Mode, [string]$DeviceId = '', [string]$ListFile = '', [string]$Dest = '', [string]$Pause = '', [int]$Server = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$shell = New-Object -ComObject Shell.Application
$tab = [char]9
function Stop-IfAlone { if ($Server -and -not (Get-Process -Id $Server -ErrorAction SilentlyContinue)) { exit 0 } }

function Get-Phones {
    $found = @()
    foreach ($i in $shell.Namespace(17).Items()) {
        if ($i.Path -match '${APPLE_USB_VENDOR}') { $found += $i }
    }
    $found
}
function Get-ItemName($item) {
    # The real file name: Name can leave the extension off, depending on Explorer's settings
    $n = $null
    try { $n = $item.ExtendedProperty('System.FileName') } catch { }
    if (-not $n) { $n = $item.Name }
    [string]$n
}
function Get-Dcim($phone) {
    # The folder holding the camera roll's folders. That's DCIM (with 100APPLE and so on in it), or
    # with newer versions of iOS the storage itself, which has a folder for each month (202312__)
    # and no DCIM. The storage ("Internal Storage", named in the language of Windows) only shows its
    # folders once the phone is unlocked and trusts this computer.
    # What was seen when there's neither is left in $script:seen, for the log.
    $script:seen = 'Windows shows no storage on it'
    $root = $phone.GetFolder
    if (-not $root) { return $null }
    $months = $null
    foreach ($storage in $root.Items()) {
        if (-not $storage.IsFolder) { continue }
        $script:seen = "Windows shows '$($storage.Name)' on it, with no folders in it"
        foreach ($d in $storage.GetFolder.Items()) {
            if (-not $d.IsFolder) { continue }
            if ($d.Name -eq 'DCIM') { return $d }
            if (-not $months) { $months = $storage }
        }
    }
    $months
}
function Get-Phone($id) {
    foreach ($p in Get-Phones) { if ($p.Path -eq $id) { return $p } }
    throw 'The iPhone is no longer connected'
}
function Get-ItemSize($item) {
    # Size is often 0 for what's on a phone, when the property has it
    $n = 0
    try { $n = [int64]$item.Size } catch { }
    if ($n -le 0) { try { $n = [int64]$item.ExtendedProperty('System.Size') } catch { $n = 0 } }
    $n
}
function Get-Children($folderItem) {
    # By the Shell's id for each, as names can repeat, and by name in case the ids have changed
    $map = @{}
    foreach ($c in $folderItem.GetFolder.Items()) {
        $map['id:' + $c.Path] = $c
        if (-not $map.ContainsKey('name:' + $c.Name)) { $map['name:' + $c.Name] = $c }
    }
    $map
}
function Get-Listing($folderItem, $rel) {
    # The files in a folder. Two of the same name are told apart by size and date, so that each
    # counts as its own file; the same one listed twice is only taken once.
    $files = @(); $ids = @{}; $names = @{}
    foreach ($c in $folderItem.GetFolder.Items()) {
        if ($c.IsFolder -or $ids.ContainsKey($c.Path)) { continue }
        $ids[$c.Path] = 1
        $name = Get-ItemName $c
        $names[$name] = 1 + $names[$name]
        $files += @{ item = $c; name = $name; size = (Get-ItemSize $c) }
    }
    $used = @{}
    foreach ($f in $files) {
        $path = $f.name
        if ($names[$f.name] -gt 1) {
            $when = ''
            try { $when = ([datetime]$f.item.ExtendedProperty('System.DateModified')).Ticks } catch { }
            $ext = [IO.Path]::GetExtension($f.name)
            $base = [IO.Path]::GetFileNameWithoutExtension($f.name) + '~' + $f.size + '-' + $when
            $path = $base + $ext
            for ($i = 2; $used.ContainsKey($path); $i++) { $path = "$base-$i$ext" }
        }
        $used[$path] = 1
        [Console]::Out.WriteLine("F$tab$rel/$path$tab$($f.size)$tab$($f.item.Path)$tab$($f.name)")
    }
}

$keys = @{}
function Get-PhoneKey($phone) {
    # The phone's USB serial number, which stays the same whichever USB port it's plugged into
    # (the Shell's path for it doesn't). The path names the device, or for a phone that also
    # offers other USB functions one interface of it, whose parent device has the serial.
    $path = $phone.Path
    if ($keys.ContainsKey($path)) { return $keys[$path] }
    $key = $path
    if ($path -match 'usb#(vid_05ac&pid_[0-9a-f]+)&(mi_[0-9a-f]+)#([^#]+)#') {
        try {
            $instance = ('USB\' + $matches[1] + '&' + $matches[2] + '\' + $matches[3]).ToUpper()
            $parent = (Get-PnpDeviceProperty -InstanceId $instance -KeyName DEVPKEY_Device_Parent -ErrorAction Stop).Data
            if ($parent -match '^USB\\VID_05AC&PID_[0-9A-F]+\\([^\\&]+)$') { $key = 'usb-serial:' + $matches[1] }
        } catch { }
    } elseif ($path -match 'usb#vid_05ac&pid_[0-9a-f]+#([^#&]+)#') {
        $key = 'usb-serial:' + $matches[1].ToUpper()
    }
    $keys[$path] = $key
    $key
}

if ($Mode -eq 'watch') {
    $last = ''
    while ($true) {
        Stop-IfAlone
        if ($Pause -and $last -and (Test-Path -LiteralPath $Pause)) { Start-Sleep -Milliseconds 500; continue }
        $list = @()
        try {
            foreach ($p in Get-Phones) {
                $ready = $false
                try { $ready = [bool](Get-Dcim $p) } catch { $script:seen = $_.Exception.Message }
                $detail = ''
                if (-not $ready) { $detail = $script:seen }
                $list += @{ id = $p.Path; key = (Get-PhoneKey $p); name = $p.Name; ready = $ready; detail = $detail }
            }
        } catch { }
        $json = ConvertTo-Json -InputObject @($list) -Compress
        if ($json -ne $last) { [Console]::Out.WriteLine($json); [Console]::Out.Flush(); $last = $json }
        Start-Sleep -Seconds 3
    }
}

if ($Mode -eq 'list') {
    $dcim = Get-Dcim (Get-Phone $DeviceId)
    if (-not $dcim) { throw 'Unlock the iPhone (and tap Trust if it asks), then try again' }
    $stack = New-Object System.Collections.Stack
    $stack.Push(@($dcim, 'DCIM'))
    while ($stack.Count) {
        $top = $stack.Pop()
        Get-Listing $top[0] $top[1]
        foreach ($c in $top[0].GetFolder.Items()) {
            if ($c.IsFolder) { $stack.Push(@($c, ($top[1] + '/' + $c.Name))) }
        }
    }
    exit 0
}

if ($Mode -eq 'copy') {
    # Reads a file on the phone as a stream. The Shell's own copy (CopyHere) can hang without a
    # word on an iPhone, and says nothing about how far it has got or what went wrong.
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class PhoneFile {
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHCreateItemFromParsingName(string path, IntPtr pbc, ref Guid riid, out IShellItem item);
    [DllImport("shell32.dll")]
    static extern int SHGetIDListFromObject([MarshalAs(UnmanagedType.IUnknown)] object o, out IntPtr pidl);
    [DllImport("shell32.dll")]
    static extern int SHCreateItemFromIDList(IntPtr pidl, ref Guid riid, out IShellItem item);

    static string Why(int hr) { return Marshal.GetExceptionForHR(hr).Message + " (0x" + hr.ToString("X8") + ")"; }

    public static long Copy(object folderItem, string shellPath, string target, int n) {
        Guid iidItem = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
        Guid bhidStream = new Guid("1CEBB3AB-7C10-499A-A417-92CA16C4CB83");
        Guid iidStream = new Guid("0000000C-0000-0000-C000-000000000046");
        IShellItem item;
        int hr = SHCreateItemFromParsingName(shellPath, IntPtr.Zero, ref iidItem, out item);
        if (hr < 0) {
            IntPtr pidl;
            if (SHGetIDListFromObject(folderItem, out pidl) < 0) throw new IOException(Why(hr));
            hr = SHCreateItemFromIDList(pidl, ref iidItem, out item);
            Marshal.FreeCoTaskMem(pidl);
            if (hr < 0) throw new IOException(Why(hr));
        }
        object o;
        hr = item.BindToHandler(IntPtr.Zero, ref bhidStream, ref iidStream, out o);
        if (hr < 0) throw new IOException(Why(hr));
        IStream stream = (IStream)o;
        IntPtr got = Marshal.AllocCoTaskMem(8);
        long total = 0;
        byte[] first = new byte[12];
        try {
            byte[] buffer = new byte[256 * 1024];
            DateTime told = DateTime.UtcNow;
            using (FileStream f = new FileStream(target, FileMode.Create, FileAccess.Write)) {
                while (true) {
                    Marshal.WriteInt64(got, 0);
                    stream.Read(buffer, buffer.Length, got);
                    int count = Marshal.ReadInt32(got);
                    if (count <= 0) break;
                    if (total == 0) Array.Copy(buffer, first, 12);
                    f.Write(buffer, 0, count);
                    total += count;
                    if ((DateTime.UtcNow - told).TotalMilliseconds > 500) {
                        told = DateTime.UtcNow;
                        Console.Out.WriteLine("AT\t" + n + "\t" + total);
                        Console.Out.Flush();
                    }
                }
            }
            long expected = 0;
            try { System.Runtime.InteropServices.ComTypes.STATSTG st; stream.Stat(out st, 1); expected = st.cbSize; } catch { }
            // 12 bytes starting 0C 00 00 00 03 00 are the phone's answer (a PTP response) and not a file:
            // mostly 2007, "incomplete transfer". Any other size is some other file's data.
            if (total == 12 && first[0] == 12 && first[4] == 3)
                throw new IOException("the iPhone would not send it (code " + first[7].ToString("X2") + first[6].ToString("X2") + ")");
            if (total == 0 || total != expected)
                throw new IOException("the iPhone sent " + total + " bytes where there should be " + expected);
            return total;
        } finally {
            Marshal.FreeCoTaskMem(got);
            Marshal.ReleaseComObject(stream);
            Marshal.ReleaseComObject(item);
        }
    }
}
'@
    Add-Type -AssemblyName System.Windows.Forms
    function Copy-LikeExplorer($item, $target, $n) {
        # The Shell's own copy, as when a file is opened or dragged in Explorer: on some computers it
        # gets photos that come out empty when read directly. It works in the background and needs
        # this thread to handle its messages meanwhile (DoEvents). If it hangs, no more AT is
        # printed, and this gets ended.
        $size = Get-ItemSize $item
        $dir = (New-Item -ItemType Directory -Force -Path ($target + '.copy')).FullName
        # 4 no progress window, 16 yes to all, 512 no new-folder prompt, 1024 no error dialog
        $shell.Namespace($dir).CopyHere($item, 1556)
        $lastLen = -1; $grew = Get-Date
        while ($true) {
            [Windows.Forms.Application]::DoEvents()
            Start-Sleep -Milliseconds 50
            $f = Get-ChildItem -LiteralPath $dir -File | Select-Object -First 1
            if (-not $f) { continue }
            if ($f.Length -ne $lastLen) {
                $lastLen = $f.Length; $grew = Get-Date
                [Console]::Out.WriteLine("AT$tab$n$tab$lastLen"); [Console]::Out.Flush()
            }
            $free = $false
            try { $h = [IO.File]::Open($f.FullName, 'Open', 'Read', 'None'); $h.Close(); $free = $true } catch { }
            if (-not $free) { continue }
            if ($size -gt 0 -and $f.Length -eq $size) { Move-Item -LiteralPath $f.FullName -Destination $target -Force; return }
            if (((Get-Date) - $grew).TotalSeconds -gt 3) { throw "Explorer copied $($f.Length) bytes where there should be $size" }
        }
    }
    function Test-Ready { try { [bool](Get-Dcim (Get-Phone $DeviceId)) } catch { $false } }
    $dcim = Get-Dcim (Get-Phone $DeviceId)
    if (-not $dcim) { throw 'Unlock the iPhone (and tap Trust if it asks), then try again' }
    $folders = @{}   # relative folder -> @{ name -> item }
    $folders['DCIM'] = Get-Children $dcim
    $n = 0
    foreach ($line in [IO.File]::ReadAllLines($ListFile, [Text.Encoding]::UTF8)) {
        $n++
        Stop-IfAlone
        if (-not $line) { continue }
        try {
            [Console]::Out.WriteLine("BEGIN$tab$n"); [Console]::Out.Flush()
            $rel, $id, $clip = $line.Split($tab)
            $parts = $rel.Split('/')
            $dir = $parts[0]
            for ($k = 1; $k -lt $parts.Length - 1; $k++) {
                $next = $dir + '/' + $parts[$k]
                if (-not $folders.ContainsKey($next)) {
                    $parent = $folders[$dir]
                    if (-not $parent -or -not $parent.ContainsKey('name:' + $parts[$k])) { throw 'Not on the iPhone any more' }
                    $folders[$next] = Get-Children $parent['name:' + $parts[$k]]
                }
                $dir = $next
            }
            $name = $parts[$parts.Length - 1]
            $item = $folders[$dir]['id:' + $id]
            if (-not $item) {
                foreach ($key in @($folders[$dir].Keys)) {
                    if ($key.StartsWith('id:') -and (Get-ItemName $folders[$dir][$key]) -eq $name) { $item = $folders[$dir][$key]; break }
                }
            }
            if (-not $item) { throw 'Not on the iPhone any more' }

            $sub = Join-Path $Dest ([string]$n)
            New-Item -ItemType Directory -Force -Path $sub | Out-Null
            $done = Join-Path $sub (Get-ItemName $item)
            # The phone converts photos and Live Photo clips for Windows as they're asked for, unless its
            # Photos settings say to keep originals. With a clip it gets stuck: after 10 seconds it
            # refuses, and asked again it sends one of the right size with only the first few frames
            # in it (seen with iOS 27). So once it refuses a clip, they're left out.
            # After a refusal, each answer that comes is the one to the request before, so what
            # arrives can be another file: its size shows that, and asking for the same file again
            # brings the right one.
            $explorer = $false
            for ($try = 1; ; $try++) {
                [Console]::Out.WriteLine("AT$tab$n$tab$(0)"); [Console]::Out.Flush()
                try {
                    if ($explorer) { Copy-LikeExplorer $item $done $n } else { [void][PhoneFile]::Copy($item, $item.Path, $done, $n) }
                    break
                } catch {
                    $why = $_.Exception
                    while ($why.InnerException) { $why = $why.InnerException }
                    if (-not (Test-Ready)) { [Console]::Out.WriteLine("STALL$tab$n"); [Console]::Out.Flush(); exit 0 }
                    if ($clip -and $why.Message -match 'code 2007') { [Console]::Out.WriteLine("NOCLIPS$tab$n"); [Console]::Out.Flush(); exit 0 }
                    if (-not $explorer -and $try -ge 3 -and $why.Message -match 'sent 0 bytes') {
                        $explorer = $true
                        [Console]::Out.WriteLine("NOTE$tab$n$tab$('came out empty, so copying it as Explorer does')"); [Console]::Out.Flush()
                    }
                    if ($try -ge 10) { throw $why.Message }
                    Start-Sleep -Milliseconds 200
                }
            }
            [Console]::Out.WriteLine("OK$tab$n$tab$done")
        } catch {
            [Console]::Out.WriteLine("ERR$tab$n$tab$($_.Exception.Message)")
        }
        [Console]::Out.Flush()
    }
    exit 0
}
`;

function powershellArgs(scriptPath, args) {
    return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args];
}

function windowsBackend(workDir) {
    const scriptPath = path.join(workDir, 'iphone-import.ps1');
    fs.writeFileSync(scriptPath, '﻿' + WINDOWS_SCRIPT); // BOM: PowerShell 5 reads it as UTF-8
    let watcher = null;
    const pauseFile = path.join(workDir, 'copying'); // see -Pause
    fs.rmSync(pauseFile, { force: true });
    // This script still running from before AMMUI was last stopped (one stuck reading a phone can't
    // notice that by itself): it would get in the way, as a phone does one thing at a time
    const stopLeftovers = async () => {
        const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            "$n = 0; Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($env:AMMUI_IPHONE_SCRIPT) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $n++ }; $n"],
        { env: { ...process.env, AMMUI_IPHONE_SCRIPT: scriptPath } });
        const n = Number(r.stdout.trim()) || 0;
        if (n) console.log(`[IPHONE] Stopped ${n} left running from before`);
    };

    return {
        problem: () => null,

        watch(onDevices) {
            let stopped = false;
            const start = () => {
                if (stopped) return;
                watcher = spawn('powershell.exe', powershellArgs(scriptPath, ['-Mode', 'watch', '-Pause', pauseFile, '-Server', String(process.pid)]), { windowsHide: true });
                readline.createInterface({ input: watcher.stdout }).on('line', line => {
                    try {
                        const list = JSON.parse(line);
                        onDevices((Array.isArray(list) ? list : [list]).map(d => ({
                            id: d.id, key: d.key || d.id, name: d.name || 'iPhone', ready: !!d.ready,
                            message: d.ready ? '' : 'Unlock the iPhone and tap Trust if it asks',
                            detail: d.detail || '',
                        })));
                    } catch { /* a stray line */ }
                });
                let stderr = '';
                watcher.stderr.on('data', d => { stderr = (stderr + d).slice(0, 2000); });
                watcher.on('error', err => { stderr ||= err.message; });
                watcher.on('close', () => {
                    watcher = null;
                    if (stopped) return;
                    console.warn(`[IPHONE] Looking for iPhones stopped${stderr ? ` (${errorLine(stderr)})` : ''}, starting it again`);
                    setTimeout(start, 10000);
                });
            };
            stopLeftovers().then(start);
            return () => { stopped = true; watcher?.kill(); };
        },

        // onCount(n): how many files have been seen so far, as it goes (there can be thousands)
        async list(device, onCount) {
            let count = 0;
            const r = await run('powershell.exe', powershellArgs(scriptPath, ['-Mode', 'list', '-DeviceId', device.id]), {
                timeout: 15 * 60000,
                onStdout: chunk => { count += String(chunk).split('\n').length - 1; onCount?.(count); },
            });
            if (!r.ok) throw new Error(errorLine(r.stderr) || 'Could not read the iPhone');
            return r.stdout.split(/\r?\n/).filter(l => l.startsWith('F\t')).map(l => {
                const [, rel, size, id, name] = l.split('\t');
                return { path: rel, size: Number(size) || 0, id, name };
            });
        },

        // Calls onBegin(index), onBytes(index, bytes so far) and onFile(index, localPath | null, error)
        // for each file; resolves when all are done. When the phone goes quiet (it has locked itself,
        // or a read has hung) the copying is ended, and started again from that file in a new process
        // once isReady() says the phone is back.
        copy(device, files, destDir, onFile, { onBegin, onBytes, onNote, onNoClips, isReady }) {
            const QUIET_SECONDS = [30, 60]; // how long each try at a file waits to hear something
            const GIVE_UP_AFTER = 3;        // files in a row that didn't arrive
            const WATCH_MS = 5000;          // time for the watcher to look at the phone again
            let proc = null, cancelled = false, starts = 0;
            const nameOf = i => files[i].name || path.posix.basename(files[i].path);
            // Copies from files[from] on: { stalled: index | null, reached, error }
            const copyFrom = (from, quietSeconds) => new Promise(resolve => {
                const dest = path.join(destDir, `run-${++starts}`); // one that hung may still hold its folder
                fs.mkdirSync(dest, { recursive: true });
                const listFile = path.join(dest, 'files.txt');
                fs.writeFileSync(listFile, files.slice(from).map(f => `${f.path}\t${f.id || ''}\t${f.clip ? 'clip' : ''}`).join('\n'), 'utf8');
                fs.writeFileSync(pauseFile, '');
                const child = proc = spawn('powershell.exe', powershellArgs(scriptPath, ['-Mode', 'copy', '-DeviceId', device.id, '-ListFile', listFile, '-Dest', dest, '-Server', String(process.pid)]), { windowsHide: true });
                let stderr = '', stalled = null, noClips = false, reached = from, quiet = null;
                const heard = () => {
                    clearTimeout(quiet);
                    quiet = setTimeout(() => {
                        stalled = reached;
                        if (reached < files.length) onNote(`${nameOf(reached)}: nothing from the iPhone for ${quietSeconds} seconds`);
                        child.kill();
                    }, quietSeconds * 1000);
                };
                heard();
                child.stderr.on('data', d => { stderr += d; });
                // One at a time, in order: a Live Photo's video needs its photo filed first
                let chain = Promise.resolve();
                readline.createInterface({ input: child.stdout }).on('line', line => {
                    const [kind, n, rest] = line.split('\t');
                    const i = from + Number(n) - 1;
                    if (!(i >= from && i < files.length)) return;
                    heard();
                    if (kind === 'BEGIN') { reached = i; onBegin(i); }
                    else if (kind === 'AT') onBytes(i, Number(rest) || 0);
                    else if (kind === 'NOTE') onNote(`${nameOf(i)} ${rest}`);
                    else if (kind === 'STALL') stalled = i;
                    else if (kind === 'NOCLIPS') noClips = true;
                    else if (kind === 'OK' || kind === 'ERR') {
                        reached = i + 1;
                        chain = chain.then(() => onFile(i, kind === 'OK' ? rest : null, kind === 'OK' ? null : (rest || 'Copy failed')));
                    }
                });
                child.on('error', err => { stderr ||= err.message; });
                child.on('close', async code => {
                    clearTimeout(quiet);
                    fs.rmSync(pauseFile, { force: true });
                    await chain;
                    resolve({ stalled, noClips, reached, error: code === 0 || stalled !== null ? null : (errorLine(stderr) || 'Reading the iPhone stopped') });
                });
            });
            const done = (async () => {
                let from = 0, tries = 0, gaveUp = 0;
                while (from < files.length && !cancelled) {
                    // Locked: wait for it to be unlocked, or for Stop
                    while (!cancelled && isReady() === false) await new Promise(r => setTimeout(r, 500));
                    if (cancelled) return null;
                    if (isReady() === null) return 'The iPhone was unplugged';
                    const r = await copyFrom(from, QUIET_SECONDS[tries]);
                    if (r.noClips) { onNoClips(files.length - r.reached); return null; } // they come last
                    if (cancelled || (r.stalled === null && !r.error)) return null;
                    if (r.reached > from) tries = gaveUp = 0;
                    from = r.reached;
                    // Is it locked, or gone?
                    await new Promise(res => setTimeout(res, WATCH_MS));
                    if (!isReady()) continue;
                    if (r.error) return r.error;
                    // Unlocked and still nothing: wait longer, then leave that file out
                    if (from < files.length && ++tries >= QUIET_SECONDS.length) {
                        await onFile(from, null, 'The iPhone did not send it');
                        from++;
                        tries = 0;
                        if (++gaveUp >= GIVE_UP_AFTER) return 'The iPhone has stopped sending photos. Unplug it, restart it, and try again';
                    }
                }
                return null;
            })();
            return { done, cancel: () => { cancelled = true; proc?.kill(); } };
        },

        release() { },
    };
}

// The message itself: the first line (PowerShell follows it with where it came from, wrapped)
const errorLine = s => String(s || '').split(/\r?\n/).map(l => l.trim()).find(Boolean) || '';

// ─── Linux: libimobiledevice + ifuse ────────────────────────────────────────────────────────
const LINUX_TOOLS = ['idevice_id', 'idevicepair', 'ifuse'];

function linuxBackend(workDir) {
    const names = new Map(); // udid -> device name
    const mountDir = udid => path.join(os.tmpdir(), `ammui-iphone-${udid}`);
    const isMounted = dir => {
        try { return fs.readFileSync('/proc/mounts', 'utf8').split('\n').some(l => l.split(' ')[1] === dir); } catch { return false; }
    };
    const unmount = async dir => {
        if (!isMounted(dir)) return;
        for (const [cmd, args] of [['fusermount', ['-u', dir]], ['fusermount3', ['-u', dir]], ['umount', [dir]]]) {
            if ((await run(cmd, args)).ok) return;
        }
    };
    const mount = async udid => {
        const dir = mountDir(udid);
        if (isMounted(dir)) {
            try { fs.readdirSync(dir); return dir; } catch { await unmount(dir); } // a stale mount
        }
        fs.mkdirSync(dir, { recursive: true });
        const r = await run('ifuse', ['-u', udid, dir]);
        if (!r.ok) throw new Error(errorLine(r.stderr) || 'Could not open the iPhone (is it unlocked?)');
        return dir;
    };

    return {
        problem: () => {
            const missing = LINUX_TOOLS.filter(t => !onPath(t));
            return missing.length
                ? `Importing from an iPhone needs ${missing.join(', ')} (on Debian/Ubuntu/Raspberry Pi OS: sudo apt install libimobiledevice-utils ifuse usbmuxd)`
                : null;
        },

        watch(onDevices) {
            let busy = false, lastJson = '';
            const check = async () => {
                if (busy) return;
                busy = true;
                try {
                    const r = await run('idevice_id', ['-l'], { timeout: 10000 });
                    const udids = r.stdout.split(/\s+/).map(s => s.trim()).filter(Boolean);
                    const list = [];
                    for (const udid of udids) {
                        let ready = true, message = '';
                        // Paired with this computer? If not, asking to pair puts Trust on the phone.
                        if (!(await run('idevicepair', ['-u', udid, 'validate'], { timeout: 10000 })).ok) {
                            const p = await run('idevicepair', ['-u', udid, 'pair'], { timeout: 15000 });
                            ready = p.ok;
                            if (!ready) message = 'Unlock the iPhone and tap Trust if it asks';
                        }
                        if (!names.has(udid)) {
                            const info = await run('ideviceinfo', ['-u', udid, '-k', 'DeviceName'], { timeout: 10000 });
                            if (info.ok && info.stdout.trim()) names.set(udid, info.stdout.trim());
                        }
                        list.push({ id: udid, key: udid, name: names.get(udid) || 'iPhone', ready, message });
                    }
                    const json = JSON.stringify(list);
                    if (json !== lastJson) { lastJson = json; onDevices(list); }
                    // A phone unplugged while mounted leaves a dead mount behind
                    for (const entry of fs.readdirSync(os.tmpdir())) {
                        const m = /^ammui-iphone-(.+)$/.exec(entry);
                        if (m && !udids.includes(m[1])) await unmount(path.join(os.tmpdir(), entry));
                    }
                } catch { /* try again next time */ }
                busy = false;
            };
            check();
            const timer = setInterval(check, 4000);
            return () => clearInterval(timer);
        },

        async list(device) {
            const root = await mount(device.id);
            const dcim = path.join(root, 'DCIM');
            if (!fs.existsSync(dcim)) throw new Error('No photos found on the iPhone (unlock it and try again)');
            const out = [];
            const walk = (dir, rel) => {
                for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                    const full = path.join(dir, e.name), r = `${rel}/${e.name}`;
                    if (e.isDirectory()) walk(full, r);
                    else if (e.isFile()) out.push({ path: r, size: fs.statSync(full).size });
                }
            };
            walk(dcim, 'DCIM');
            return out;
        },

        copy(device, files, destDir, onFile, { onBegin }) {
            let cancelled = false;
            const done = (async () => {
                let root;
                try { root = await mount(device.id); } catch (err) { return err.message; }
                for (let i = 0; i < files.length && !cancelled; i++) {
                    const sub = path.join(destDir, String(i + 1));
                    onBegin(i);
                    try {
                        fs.mkdirSync(sub, { recursive: true });
                        const dest = path.join(sub, path.posix.basename(files[i].path));
                        await fs.promises.copyFile(path.join(root, ...files[i].path.split('/')), dest);
                        await onFile(i, dest, null);
                    } catch (err) {
                        await onFile(i, null, err.code === 'ENOENT' ? 'Not on the iPhone any more' : err.message);
                    }
                }
                return null;
            })();
            return { done, cancel: () => { cancelled = true; } };
        },

        release(device) { return unmount(mountDir(device.id)); },
    };
}

// ─── The import itself ─────────────────────────────────────────────────────────────────────
// fileMedia(localPath, filename, { livePhoto, photoDir, photoName }) files one copied file into the library,
// answering { skipped, dateDir, filedAs }. ledger: { get(deviceKey) -> Map(path -> size), add(deviceKey, path, size) }.
export function createIphoneImporter({ workDir, mediaExts, imageExts, videoExts, fileMedia, ledger, onImported, log = console.log }) {
    const platform = process.platform;
    const supported = platform === 'win32' || platform === 'linux';
    fs.mkdirSync(workDir, { recursive: true });
    const backend = platform === 'win32' ? windowsBackend(workDir) : platform === 'linux' ? linuxBackend(workDir) : null;

    const devices = new Map(); // id -> { id, name, ready, message, scanning, files, total, error, dismissed }
    let job = null;
    let stopWatch = null;

    const extOf = p => path.posix.extname(p).toLowerCase();
    // What's been imported is kept against the phone's key: on Windows its USB serial number
    // (the Shell's id for it changes with the USB port), on Linux its UDID. Either is the same
    // each time that phone is plugged in.
    const ledgerKey = dev => dev.key || dev.id;

    async function scan(dev) {
        dev.scanning = true;
        dev.scanned = 0;
        dev.error = '';
        try {
            const all = (await backend.list(dev, n => { dev.scanned = n; })).filter(f => mediaExts.has(extOf(f.path)));
            const known = ledger.get(ledgerKey(dev));
            // Clips that go with a Live Photo, which the phone shows as one thing with its photo
            const { isLive } = orderForLivePhotos(all);
            for (const f of all) f.clip = isLive(f);
            dev.total = all.length;
            // (0: imported when Windows didn't say how big it was)
            dev.files = all.filter(f => known.get(f.path) !== f.size && known.get(f.path) !== 0);
            dev.totalClips = all.filter(f => f.clip).length;
            dev.newClips = dev.files.filter(f => f.clip).length;
            dev.scannedAt = Date.now();
            log(`[IPHONE] ${dev.name}: ${all.length} photos and videos, ${dev.files.length} not imported yet`);
        } catch (err) {
            dev.error = err.message;
            dev.files = null;
            log(`[IPHONE] Could not read ${dev.name}: ${err.message}`);
        } finally {
            dev.scanning = false;
            if (!job?.running) backend.release(dev);
        }
    }

    function onDevices(list) {
        const ids = new Set(list.map(d => d.id));
        for (const id of devices.keys()) {
            if (!ids.has(id)) { log(`[IPHONE] ${devices.get(id).name} disconnected`); devices.delete(id); }
        }
        for (const d of list) {
            let dev = devices.get(d.id);
            if (!dev) {
                dev = { id: d.id, key: d.key, name: d.name, files: null, total: 0, dismissed: false, scanning: false, error: '' };
                devices.set(d.id, dev);
                log(`[IPHONE] ${d.name} connected${d.ready ? '' : ' (waiting for it to be unlocked and trusted)'}`);
            }
            if (d.detail && d.detail !== dev.detail) log(`[IPHONE] ${d.name} isn't ready: ${d.detail}`);
            dev.detail = d.detail;
            const becameReady = d.ready && !dev.ready;
            Object.assign(dev, { key: d.key, name: d.name, ready: d.ready, message: d.message });
            if (becameReady && !dev.scanning && !(job?.running && job.deviceId === dev.id)) scan(dev);
        }
    }

    // Live Photos: each video with a photo of the same name in the same folder goes after its
    // photo, so it can follow it into the month folder the photo went to.
    function orderForLivePhotos(files) {
        const key = p => `${path.posix.dirname(p).toLowerCase()}|${path.posix.basename(p, path.posix.extname(p)).toLowerCase()}`;
        const photos = new Set(files.filter(f => imageExts.has(extOf(f.path))).map(f => key(f.path)));
        const isLive = f => videoExts.has(extOf(f.path)) && photos.has(key(f.path));
        return { files: [...files.filter(f => !isLive(f)), ...files.filter(isLive)], isLive, key };
    }

    async function runImport(dev) {
        const { key } = orderForLivePhotos([]);
        const files = [...(dev.files || [])].sort((a, b) => a.clip - b.clip);
        const destDir = path.join(workDir, `import-${Date.now()}`);
        fs.mkdirSync(destDir, { recursive: true });
        const filedPhotos = new Map(); // key -> { dateDir, filedAs }: where its photo went, under what name
        const addLog = (text, kind) => {
            job.log.push({ text, kind });
            if (job.log.length > LOG_KEEP) job.log.splice(0, job.log.length - LOG_KEEP);
        };
        log(`[IPHONE] Importing ${files.length} files from ${dev.name}`);

        const copy = backend.copy(dev, files, destDir, async (i, localPath, error) => {
            const f = files[i];
            const name = f.name || path.posix.basename(f.path);
            job.current = '';
            if (error) {
                job.failed++;
                addLog(`${name}: ${error}`, 'failed');
                log(`[IPHONE] ${name}: ${error}`);
            } else {
                try {
                    const photo = f.clip ? filedPhotos.get(key(f.path)) : null; // none if it was imported before
                    const result = await fileMedia(localPath, path.basename(localPath), {
                        livePhoto: !!photo, photoDir: photo?.dateDir ?? null, photoName: photo?.filedAs ?? null,
                    });
                    if (result?.dateDir && imageExts.has(extOf(f.path))) filedPhotos.set(key(f.path), result);
                    ledger.add(ledgerKey(dev), f.path, f.size);
                    if (result?.skipped) { job.skipped++; addLog(name, 'skipped'); }
                    else { job.imported++; addLog(name, 'done'); }
                } catch (err) {
                    job.failed++;
                    addLog(`${name}: ${err.message}`, 'failed');
                }
            }
            job.done = job.imported + job.skipped + job.failed;
            job.currentBytes = 0;
            job.doneBytes += f.size;
            try { fs.rmSync(localPath ? path.dirname(localPath) : path.join(destDir, String(i + 1)), { recursive: true, force: true }); } catch { /* left for the cleanup below */ }
        }, {
            onBegin: i => { job.current = files[i].name || path.posix.basename(files[i].path); job.currentSince = Date.now(); job.currentBytes = 0; },
            onBytes: (i, n) => { job.currentBytes = Math.min(n, files[i].size); },
            onNoClips: n => {
                job.clipsLeft = n;
                job.total -= n;
                job.totalBytes = job.doneBytes;
                log(`[IPHONE] ${n} Live Photo clips left out: the iPhone doesn't convert them properly`);
            },
            onNote: text => log(`[IPHONE] ${text}`),
            // null once it's unplugged
            isReady: () => devices.get(dev.id)?.ready ?? null,
        });
        job.cancel = copy.cancel;
        const problem = await copy.done;
        if (problem && !job.cancelled) job.error = problem;

        try { fs.rmSync(destDir, { recursive: true, force: true }); } catch { /* best effort */ }
        job.running = false;
        job.current = '';
        job.finishedAt = Date.now();
        log(`[IPHONE] ${dev.name}: ${job.imported} imported, ${job.skipped} already there, ${job.failed} failed${job.cancelled ? ' (stopped)' : ''}${job.error ? ` - ${job.error}` : ''}`);
        if (job.imported) onImported?.();
        if (devices.get(dev.id) === dev && dev.ready) await scan(dev);
        else backend.release(dev);
    }

    return {
        start() {
            if (!backend || backend.problem() || stopWatch) return;
            stopWatch = backend.watch(onDevices);
        },

        status() {
            this.start(); // in case what it needs has been installed since
            const problem = !supported ? 'Importing from an iPhone works when the server runs on Windows or Linux' : backend.problem();
            return {
                platform,
                supported: supported && !problem,
                problem,
                devices: [...devices.values()].map(d => ({
                    id: d.id, name: d.name, ready: !!d.ready, message: d.message || '', detail: d.detail || '', scanning: d.scanning, scanned: d.scanned || 0,
                    error: d.error, total: d.total, totalClips: d.totalClips || 0, newClips: d.newClips || 0, newCount: d.files ? d.files.length : null,
                    newBytes: d.files ? d.files.reduce((n, f) => n + f.size, 0) : 0, dismissed: d.dismissed,
                })),
                job: job && {
                    deviceId: job.deviceId, deviceName: job.deviceName, running: job.running, cancelled: job.cancelled,
                    total: job.total, done: job.done, imported: job.imported, skipped: job.skipped, failed: job.failed, clipsLeft: job.clipsLeft || 0,
                    current: job.current, currentFor: job.running && job.current ? Date.now() - job.currentSince : 0,
                    waiting: job.running && !devices.get(job.deviceId)?.ready, error: job.error, startedAt: job.startedAt, finishedAt: job.finishedAt,
                    totalBytes: job.totalBytes, doneBytes: job.doneBytes + (job.currentBytes || 0), elapsed: (job.finishedAt || Date.now()) - job.startedAt,
                    log: job.log,
                },
            };
        },

        async rescan(id) {
            const dev = devices.get(id);
            if (!dev) throw new Error('That iPhone is no longer connected');
            if (!dev.scanning) await scan(dev);
        },

        async importFrom(id) {
            const dev = devices.get(id);
            if (!dev) throw new Error('That iPhone is no longer connected');
            if (job?.running) throw new Error('An import is already running');
            if (!dev.ready) throw new Error(dev.message || 'The iPhone is not ready yet');
            if (dev.scanning) throw new Error('Still looking at what is on the iPhone');
            if (!dev.files || Date.now() - (dev.scannedAt || 0) > 2 * 60000) await scan(dev);
            if (!dev.files) throw new Error(dev.error || 'Could not read the iPhone');
            if (!dev.files.length) throw new Error('Everything on the iPhone has already been imported');
            job = {
                deviceId: id, deviceName: dev.name, running: true, cancelled: false, total: dev.files.length,
                done: 0, imported: 0, skipped: 0, failed: 0, current: '', error: '', log: [],
                totalBytes: dev.files.reduce((n, f) => n + f.size, 0), doneBytes: 0,
                startedAt: Date.now(), finishedAt: null, cancel: null,
            };
            dev.dismissed = true;
            runImport(dev).catch(err => {
                log(`[IPHONE] Import failed: ${err.message}`);
                Object.assign(job, { running: false, error: err.message, finishedAt: Date.now() });
            });
        },

        cancel() {
            if (!job?.running) return;
            job.cancelled = true;
            job.cancel?.();
        },

        dismiss(id) {
            const dev = devices.get(id);
            if (dev) dev.dismissed = true;
        },
    };
}
