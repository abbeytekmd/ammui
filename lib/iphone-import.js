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
//   copy:  copies the files named in -ListFile (relative path<tab>id on each line) into numbered
//          folders under -Dest, printing "BEGIN<tab>n" and then "OK<tab>n<tab>local path" or
//          "ERR<tab>n<tab>reason" once each has finished (the Shell copies in the background, so it
//          waits for it). A copy that isn't getting anywhere, as when the phone locks itself, never
//          recovers: that prints "STALL<tab>n" and ends, for a fresh copy to be started from there.
const WINDOWS_SCRIPT = String.raw`
param([string]$Mode, [string]$DeviceId = '', [string]$ListFile = '', [string]$Dest = '', [int]$StallSeconds = 30)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$shell = New-Object -ComObject Shell.Application
$tab = [char]9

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
    $dcim = Get-Dcim (Get-Phone $DeviceId)
    if (-not $dcim) { throw 'Unlock the iPhone (and tap Trust if it asks), then try again' }
    $folders = @{}   # relative folder -> @{ name -> item }
    $folders['DCIM'] = Get-Children $dcim
    $n = 0
    foreach ($line in [IO.File]::ReadAllLines($ListFile, [Text.Encoding]::UTF8)) {
        $n++
        if (-not $line) { continue }
        try {
            [Console]::Out.WriteLine("BEGIN$tab$n"); [Console]::Out.Flush()
            $rel, $id = $line.Split($tab)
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
            $size = Get-ItemSize $item

            $sub = Join-Path $Dest ([string]$n)
            New-Item -ItemType Directory -Force -Path $sub | Out-Null
            # 4 no progress window, 16 yes to all, 512 no new-folder prompt, 1024 no error dialog
            $shell.Namespace($sub).CopyHere($item, 1556)

            # The Shell copies in the background: wait for the whole file, and for it to be let go.
            # The size can be missing, or not match when the phone converts a photo as it's copied:
            # then the file is whole once it has stopped growing and been let go.
            $started = Get-Date
            $deadline = $started.AddSeconds(120 + [math]::Ceiling($size / 1MB) * 3)
            $done = $null; $lastLen = -1; $grew = $started
            while (-not $done) {
                Start-Sleep -Milliseconds 100
                $now = Get-Date
                $f = Get-ChildItem -LiteralPath $sub -File | Select-Object -First 1
                if (($f -and $now -gt $deadline) -or (-not $f -and ($now - $started).TotalSeconds -gt $StallSeconds)) {
                    [Console]::Out.WriteLine("STALL$tab$n"); [Console]::Out.Flush()
                    exit 0
                }
                if (-not $f) { continue }
                if ($f.Length -ne $lastLen) { $lastLen = $f.Length; $grew = $now }
                $still = ($now - $grew).TotalSeconds
                $wait = 1
                if ($size -gt 0) { $wait = 3 }
                if (($size -gt 0 -and $f.Length -eq $size) -or ($f.Length -gt 0 -and $still -ge $wait)) {
                    try { $s = [IO.File]::Open($f.FullName, 'Open', 'Read', 'None'); $s.Close(); $done = $f.FullName } catch { }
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

    return {
        problem: () => null,

        watch(onDevices) {
            let stopped = false;
            const start = () => {
                if (stopped) return;
                watcher = spawn('powershell.exe', powershellArgs(scriptPath, ['-Mode', 'watch']), { windowsHide: true });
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
                watcher.stderr.on('data', () => { });
                watcher.on('error', () => { });
                watcher.on('exit', () => { watcher = null; setTimeout(start, 10000); });
            };
            start();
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

        // Calls onBegin(index) and onFile(index, localPath | null, error) for each file; resolves when
        // all are done. When the copying gets stuck (mostly the phone locking itself) it's started
        // again from that file once isReady() says the phone is back, waiting longer each time.
        copy(device, files, destDir, onFile, { onBegin, isReady }) {
            const STALL_SECONDS = [30, 90, 240];
            let proc = null, cancelled = false;
            // Copies from files[from] on: { error } or { stalled: index }
            const copyFrom = (from, stallSeconds) => new Promise(resolve => {
                const dest = path.join(destDir, `from-${from}-${stallSeconds}`); // a stuck copy may still hold its folder
                fs.mkdirSync(dest, { recursive: true });
                const listFile = path.join(dest, 'files.txt');
                fs.writeFileSync(listFile, files.slice(from).map(f => `${f.path}\t${f.id || ''}`).join('\n'), 'utf8');
                proc = spawn('powershell.exe', powershellArgs(scriptPath, ['-Mode', 'copy', '-DeviceId', device.id, '-ListFile', listFile, '-Dest', dest, '-StallSeconds', String(stallSeconds)]), { windowsHide: true });
                let stderr = '', stalled = null, reached = from;
                proc.stderr.on('data', d => { stderr += d; });
                // One at a time, in order: a Live Photo's video needs its photo filed first
                let chain = Promise.resolve();
                readline.createInterface({ input: proc.stdout }).on('line', line => {
                    const [kind, n, rest] = line.split('\t');
                    const i = from + Number(n) - 1;
                    if (!(i >= from && i < files.length)) return;
                    if (kind === 'BEGIN') { reached = i; onBegin(i); }
                    else if (kind === 'STALL') stalled = i;
                    else if (kind === 'OK' || kind === 'ERR') {
                        reached = i + 1;
                        chain = chain.then(() => onFile(i, kind === 'OK' ? rest : null, kind === 'OK' ? null : (rest || 'Copy failed')));
                    }
                });
                proc.on('error', err => { stderr ||= err.message; });
                proc.on('close', async code => {
                    await chain;
                    resolve({ stalled, reached, error: code === 0 ? null : (errorLine(stderr) || 'Reading the iPhone stopped') });
                });
            });
            const done = (async () => {
                let from = 0, tries = 0;
                while (from < files.length && !cancelled) {
                    // Locked or unplugged: wait for it to be unlocked, or for Stop
                    while (!cancelled && isReady() === false) await new Promise(r => setTimeout(r, 500));
                    if (cancelled) return null;
                    if (isReady() === null) return 'The iPhone was unplugged';
                    const r = await copyFrom(from, STALL_SECONDS[tries]);
                    if (cancelled) return null;
                    if (r.stalled === null && !r.error) return null;
                    if (r.error && isReady()) return r.error;
                    if (r.reached > from) tries = 0;
                    from = r.reached;
                    // Gave up with the phone unlocked: longer next time, then leave that file out
                    if (r.stalled !== null && isReady() && ++tries >= STALL_SECONDS.length) {
                        await onFile(from, null, 'The iPhone did not send it');
                        from++;
                        tries = 0;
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
            dev.total = all.length;
            // (0: imported when Windows didn't say how big it was)
            dev.files = all.filter(f => known.get(f.path) !== f.size && known.get(f.path) !== 0);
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
        const { files, isLive, key } = orderForLivePhotos(dev.files || []);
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
            } else {
                try {
                    const live = isLive(f);
                    const photo = live ? filedPhotos.get(key(f.path)) : null;
                    const result = await fileMedia(localPath, path.basename(localPath), {
                        livePhoto: live, photoDir: photo?.dateDir ?? null, photoName: photo?.filedAs ?? null,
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
            job.doneBytes += f.size;
            try { fs.rmSync(localPath ? path.dirname(localPath) : path.join(destDir, String(i + 1)), { recursive: true, force: true }); } catch { /* left for the cleanup below */ }
        }, {
            onBegin: i => { job.current = files[i].name || path.posix.basename(files[i].path); job.currentSince = Date.now(); },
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
                    error: d.error, total: d.total, newCount: d.files ? d.files.length : null,
                    newBytes: d.files ? d.files.reduce((n, f) => n + f.size, 0) : 0, dismissed: d.dismissed,
                })),
                job: job && {
                    deviceId: job.deviceId, deviceName: job.deviceName, running: job.running, cancelled: job.cancelled,
                    total: job.total, done: job.done, imported: job.imported, skipped: job.skipped, failed: job.failed,
                    current: job.current, currentFor: job.running && job.current ? Date.now() - job.currentSince : 0,
                    waiting: job.running && !devices.get(job.deviceId)?.ready, error: job.error, startedAt: job.startedAt, finishedAt: job.finishedAt,
                    totalBytes: job.totalBytes, doneBytes: job.doneBytes, elapsed: (job.finishedAt || Date.now()) - job.startedAt,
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
