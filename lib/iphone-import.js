// iPhone import: when an iPhone (or iPad) is plugged into this computer by USB, the photos and
// videos on it that aren't in the local library yet are copied in.
//
// Windows' own way of doing this (the phone as a camera) is unreliable, so it isn't used. The phone
// is read as Apple's software reads it: through Apple's USB driver and service (usbmuxd on Linux),
// with libimobiledevice's command line tools:
//   idevice_id     which phones are plugged in
//   idevicepair    pairing, which is what "Trust This Computer?" on the phone is for
//   ideviceinfo    the phone's name
//   afcclient      listing and copying the files in its DCIM folder (the camera roll)
// Nothing on the phone is changed: only afcclient's `ls` and `get` are used.
//
// Files come over in batches, one afcclient for each, into workDir. Each is checked against the size
// the phone gave for it, then filed by the server's own logic (`fileMedia`) and remembered in the
// ledger, so plugging the phone in again only copies what's new, and one unplugged half way carries
// on where it stopped.
//
// Photos kept only in iCloud (Optimise iPhone Storage) aren't on the phone, so they can't be copied.

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { extractDateFromString } from './photo-date.js';

const POLL = 5000;
const LOG_KEEP = 200;
const TOOL_TIMEOUT = 30 * 1000;
const LIST_TIMEOUT = 10 * 60 * 1000;
const STALLED = 2 * 60 * 1000;      // a copy with nothing arriving for this long has hung
const BATCH_FILES = 50;
const BATCH_BYTES = 300 * 1024 ** 2;
const SPARE = 1024 ** 3;            // disk space to leave free
const MAX_DEPTH = 4;
const MAX_LOST = 3;
const UNPLUGGED = 'The iPhone was unplugged. Plug it in again to carry on.';
const SIDECARS = new Set(['.aae']); // the edits made to a photo, which mean nothing elsewhere
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const extOf = name => path.extname(name).toLowerCase();
const liveKey = p => p.slice(0, p.length - path.extname(p).length).toLowerCase();
const lastLine = text => text.trim().split(/\r?\n/).pop()?.trim() || '';

// `afcclient ls -l` output: [{ name, isDir, size, mtime }]
export function parseListing(text) {
    const out = [];
    for (const raw of text.split('\n')) {
        // eslint-disable-next-line no-control-regex
        const line = raw.replace(/\r$/, '').replace(/\x1b\[[0-9;]*m/g, '');
        const m = /^(.)[rwx-]{9}\s+\d+ \S+ \S+\s+(\d+) (\d{1,2}) (\w{3})\w* (\d{4}) (\d{2}):(\d{2}):(\d{2}) (.+)$/.exec(line);
        if (!m) continue;
        const month = MONTHS.indexOf(m[4].toLowerCase());
        const mtime = month < 0 ? 0 : new Date(+m[5], month, +m[3], +m[6], +m[7], +m[8]).getTime();
        out.push({ name: m[9], isDir: m[1] === 'd', size: Number(m[2]), mtime });
    }
    return out;
}

// An argument in afcclient's own command language
export const quoteArg = s => `"${s.replace(/[\\"']/g, '\\$&')}"`;

// Batches of files to copy in one go. Files keep their order.
export function makeBatches(files, { maxFiles = BATCH_FILES, maxBytes = BATCH_BYTES } = {}) {
    const batches = [];
    let batch = null, bytes = 0;
    for (const f of files) {
        if (!batch || batch.length >= maxFiles || bytes + f.size > maxBytes) { batches.push(batch = []); bytes = 0; }
        batch.push(f);
        bytes += f.size;
    }
    return batches;
}

// settings: { get() -> { auto }, save(value) }
// ledger: as File Sync's (lib/folder-sync.js); paths here are iphone:<udid>/DCIM/...
// fileMedia(srcPath, filename, { livePhoto, photoDir, photoName, takenAt, hintSegments }) moves the file in,
//   and answers { skipped, dateDir, filedAs }
// findTool(name) -> the program's full path, or null
export function createIphoneImport({
    settings, ledger, fileMedia, imageExts, videoExts, workDir, findTool, onImported, log = console.log, poll = POLL,
}) {
    let timer = null;
    let checking = false;
    let job = null;
    let driver = null;          // whether Apple's service (usbmuxd) answers; null until it's been asked
    let phone = null;           // { udid, name, state: 'trust' | 'locked' | 'denied' | 'ready' | 'error', error }
    const handled = new Set();  // phones already dealt with since they were plugged in

    const isAuto = () => settings.get()?.auto !== false;
    const hasTools = () => ['idevice_id', 'idevicepair', 'afcclient'].every(t => findTool(t));

    // Runs one of the tools to its end: { code, out, err }. It never rejects.
    function tool(name, args, { input = null, cwd, timeout = TOOL_TIMEOUT, onStart } = {}) {
        return new Promise(resolve => {
            const file = findTool(name);
            if (!file) return resolve({ code: -1, out: '', err: `${name} isn't installed` });
            const child = spawn(file, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
            const out = [], err = [];
            const t = timeout ? setTimeout(() => child.kill(), timeout) : null;
            child.stdout.on('data', d => out.push(d));
            child.stderr.on('data', d => err.push(d));
            child.stdin.on('error', () => { }); // it ended before reading everything
            const end = (code, extra = '') => {
                clearTimeout(t);
                resolve({ code: code ?? -1, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() + extra });
            };
            child.once('error', e => end(-1, e.message));
            child.once('close', code => end(code));
            onStart?.(child);
            child.stdin.end(input ?? '');
        });
    }

    // The phones plugged in by USB
    async function connected() {
        const r = await tool('idevice_id', ['-l']);
        driver = r.code === 0;
        return r.code === 0 ? r.out.split(/\r?\n/).map(l => /^[0-9A-Fa-f-]{20,64}/.exec(l.trim())?.[0]).filter(Boolean) : [];
    }

    // Whether the phone lets this computer in. Asking puts "Trust This Computer?" on its screen the first time.
    async function pairing(udid) {
        let r = await tool('idevicepair', ['-u', udid, 'validate']);
        if (r.code !== 0 && /not paired/i.test(r.out + r.err)) r = await tool('idevicepair', ['-u', udid, 'pair']);
        if (r.code === 0) return { state: 'ready' };
        const text = r.out + r.err;
        if (/trust dialog on the screen/i.test(text)) return { state: 'trust' };
        if (/denied the trust/i.test(text)) return { state: 'denied' };
        if (/passcode/i.test(text)) return { state: 'locked' };
        return { state: 'error', error: lastLine(text) || "The iPhone didn't answer" };
    }

    async function nameOf(udid) {
        const r = await tool('ideviceinfo', ['-u', udid, '-k', 'DeviceName']);
        return r.code === 0 && r.out.trim() ? r.out.trim().slice(0, 80) : 'iPhone';
    }

    // Looks for a phone and imports from it. `force`: asked for, so also from one already dealt with.
    async function check(force = false) {
        if (checking) return;
        checking = true;
        try {
            const udids = await connected();
            for (const u of handled) if (!udids.includes(u)) handled.delete(u);
            if (force) handled.clear();
            if (phone && !udids.includes(phone.udid)) phone = null;
            for (const udid of udids) {
                if (handled.has(udid)) continue;
                const name = phone?.udid === udid ? phone.name : await nameOf(udid);
                const p = await pairing(udid);
                phone = { udid, name, ...p };
                if (p.state === 'denied') handled.add(udid); // not asked again until it's plugged back in
                if (p.state !== 'ready') continue;
                if (phone.name === 'iPhone') phone.name = await nameOf(udid); // known once it's trusted
                handled.add(udid);
                await importFrom(udid, phone.name);
            }
        } catch (err) {
            log(`[IPHONE] ${err.message}`);
        } finally {
            checking = false;
        }
    }

    // ─── Copying ──────────────────────────────────────────────────────────────────────────────
    function addLog(text, kind) {
        job.log.push({ text, kind });
        if (job.log.length > LOG_KEEP) job.log.splice(0, job.log.length - LOG_KEEP);
    }

    // Why a tool couldn't reach the phone, in words
    function whyNot(r) {
        const text = r.err + r.out;
        if (/passw|passcode|locked/i.test(text)) return 'The iPhone is locked. Unlock it, then press Import Now.';
        if (/no device found|not found!/i.test(text)) return UNPLUGGED;
        return lastLine(text) || "The iPhone stopped answering. Unplug it and plug it in again.";
    }

    // Everything in the camera roll: [{ path, name, size, mtime }]
    async function listFiles(udid) {
        const files = [];
        const stack = [{ dir: '/DCIM', depth: 0 }];
        while (stack.length && !job.cancelled) {
            const { dir, depth } = stack.pop();
            const r = await tool('afcclient', ['-u', udid, 'ls', '-l', dir], { timeout: LIST_TIMEOUT, onStart: c => { job.child = c; } });
            if (job.cancelled) break;
            if (r.code !== 0) throw new Error(whyNot(r));
            for (const e of parseListing(r.out)) {
                if (e.name.startsWith('.')) continue;
                const full = `${dir}/${e.name}`;
                if (e.isDir) { if (depth < MAX_DEPTH) stack.push({ dir: full, depth: depth + 1 }); }
                else files.push({ path: full, name: e.name, size: e.size, mtime: e.mtime });
            }
        }
        return files;
    }

    // Copies a batch into workDir as 0.heic, 1.mov...: names that are safe to give the tool wherever
    // AMMUI is installed. Which of them came is judged by what's there afterwards.
    async function copyBatch(udid, batch) {
        await clearWorkDir();
        await fs.promises.mkdir(workDir, { recursive: true });
        const local = batch.map((f, i) => `${i}${extOf(f.name)}`);
        const input = [...batch.map((f, i) => `get -f ${quoteArg(f.path)} ${local[i]}`), 'quit', ''].join('\n');

        let seen = 0, movedAt = Date.now(), stalled = false;
        const before = job.doneBytes;
        const watch = setInterval(async () => {
            const sizes = await Promise.all(local.map(n => fs.promises.stat(path.join(workDir, n)).then(s => s.size, () => 0)));
            const now = sizes.reduce((a, b) => a + b, 0);
            if (now !== seen) { seen = now; movedAt = Date.now(); job.doneBytes = before + now; }
            else if (Date.now() - movedAt > STALLED) { stalled = true; job.child?.kill(); }
        }, 1000);
        const r = await tool('afcclient', ['-u', udid], { cwd: workDir, input, timeout: 0, onStart: c => { job.child = c; } });
        clearInterval(watch);
        job.doneBytes = before + batch.reduce((n, f) => n + f.size, 0);
        if (stalled) r.err += '\nThe iPhone stopped sending. Unplug it and plug it in again.';
        return { r, stalled, local: local.map(n => path.join(workDir, n)) };
    }

    async function clearWorkDir() {
        await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => { });
    }

    async function importFrom(udid, name) {
        job = {
            running: true, cancelled: false, child: null, name, current: '', total: 0, done: 0, totalBytes: 0, doneBytes: 0,
            imported: 0, skipped: 0, failed: 0, already: 0, unsupported: 0, error: '', log: [], startedAt: Date.now(), finishedAt: null,
        };
        log(`[IPHONE] ${name}: looking for new photos...`);
        const keyOf = f => `iphone:${udid}${f.path}`;
        try {
            const known = ledger.all();
            const all = await listFiles(udid);
            const media = [];
            for (const f of all) {
                const ext = extOf(f.name);
                const kind = imageExts.has(ext) ? 'photo' : videoExts.has(ext) ? 'video' : null;
                if (!kind) { if (!SIDECARS.has(ext)) job.unsupported++; continue; }
                media.push({ ...f, kind });
            }
            // Live Photos: a video with a photo of the same name goes straight after its photo, so it
            // can follow it into whichever month folder the photo went to
            const photos = new Set(media.filter(f => f.kind === 'photo').map(f => liveKey(f.path)));
            for (const f of media) f.live = f.kind === 'video' && photos.has(liveKey(f.path));
            const wanted = media.filter(f => {
                const k = known.get(keyOf(f));
                return !(k && k.size === f.size && k.mtime === f.mtime);
            }).sort((a, b) => {
                const x = liveKey(a.path), y = liveKey(b.path);
                return x < y ? -1 : x > y ? 1 : (a.kind === 'video') - (b.kind === 'video');
            });
            job.already = media.length - wanted.length;
            job.total = wanted.length;
            job.totalBytes = wanted.reduce((n, f) => n + f.size, 0);

            let lost = 0; // batches in a row that nothing came of
            const filed = new Map(); // liveKey -> { dateDir, filedAs }: where a photo went, under what name
            for (const batch of makeBatches(wanted)) {
                if (job.cancelled) break;
                job.current = batch[0].name;
                await checkSpace(batch.reduce((n, f) => n + f.size, 0));
                const { r, local, stalled } = await copyBatch(udid, batch);
                let missing = 0;
                for (let i = 0; i < batch.length; i++) {
                    const f = batch[i];
                    const size = await fs.promises.stat(local[i]).then(s => s.size, () => -1);
                    if (size !== f.size || !size) { // didn't come, or only part of it
                        missing++;
                        if (!job.cancelled) f.missing = true;
                        continue;
                    }
                    await fileOne(f, local[i], keyOf(f), filed);
                }
                if (job.cancelled) break;
                if (missing) {
                    // The phone going away is the end of the import; otherwise it's just these files,
                    // unless nothing at all is coming over any more
                    if (!(await connected()).includes(udid)) throw new Error(UNPLUGGED);
                    lost = missing === batch.length ? lost + 1 : 0;
                    if (stalled || lost >= MAX_LOST || /^ERROR:/m.test(r.err)) throw new Error(whyNot(r));
                    for (const f of batch.filter(x => x.missing)) {
                        job.failed++; job.done++;
                        addLog(`${f.name}: couldn't be read from the iPhone`, 'failed');
                    }
                }
            }
        } catch (err) {
            if (!job.cancelled) { job.error = err.message; addLog(err.message, 'failed'); }
        }
        await clearWorkDir();
        Object.assign(job, { running: false, child: null, current: '', finishedAt: Date.now() });
        log(`[IPHONE] ${name}: ${job.imported} imported, ${job.skipped + job.already} already here, ${job.failed} failed`
            + `${job.cancelled ? ' (stopped)' : ''}${job.error ? ` (${job.error})` : ''}`);
        if (job.imported) onImported?.();
    }

    async function fileOne(f, src, key, filed) {
        job.current = f.name;
        try {
            if (f.mtime) await fs.promises.utimes(src, new Date(f.mtime), new Date(f.mtime));
            const photo = f.live ? filed.get(liveKey(f.path)) : null;
            const r = await fileMedia(src, f.name, {
                hintSegments: [f.name],
                livePhoto: f.live,
                photoDir: photo?.dateDir ?? null,
                photoName: photo?.filedAs ?? null,
                // For one with no date in it (saved from a message, say): the day it was saved to the phone
                takenAt: f.mtime && !extractDateFromString(f.name) ? new Date(f.mtime) : null,
            });
            if (f.kind === 'photo' && r?.dateDir) filed.set(liveKey(f.path), r);
            ledger.add(key, f.size, f.mtime);
            if (r?.skipped) job.skipped++;
            else { job.imported++; addLog(f.name, 'done'); }
        } catch (err) {
            job.failed++;
            addLog(`${f.name}: ${err.message}`, 'failed');
        }
        job.done++;
    }

    async function checkSpace(bytes) {
        await fs.promises.mkdir(workDir, { recursive: true });
        const s = await fs.promises.statfs(workDir).catch(() => null);
        if (s && s.bavail * s.bsize < bytes + SPARE) throw new Error('The disk with the library on it is nearly full.');
    }

    return {
        start() {
            if (timer) return;
            clearWorkDir();
            timer = setInterval(() => { if (isAuto() && hasTools()) check(); }, poll);
            timer.unref?.();
        },
        stop() { clearInterval(timer); timer = null; },

        status() {
            const { child, ...shown } = job || {};
            return {
                auto: isAuto(), tools: hasTools(), driver,
                phone: phone && { name: phone.name, state: phone.state, error: phone.error || '' },
                job: job && { ...shown, log: job.log.slice(-50) },
            };
        },

        // Whether Apple's service answers and what's plugged in, for the settings page when nothing's watching
        async look() {
            if (!checking && !isAuto() && hasTools()) {
                const udids = await connected();
                if (phone && !udids.includes(phone.udid)) phone = null;
            }
        },

        setAuto(on) { settings.save({ ...settings.get(), auto: !!on }); },

        async run() {
            if (job?.running) throw new Error('An import is already running');
            if (!hasTools()) throw new Error("The iPhone tools aren't installed yet");
            const udids = await connected();
            if (!driver) throw new Error("Apple's iPhone driver isn't answering on this computer");
            if (!udids.length) throw new Error('No iPhone found. Plug it into the computer AMMUI runs on, and unlock it.');
            check(true);
        },

        cancel() {
            if (!job?.running) return;
            job.cancelled = true;
            job.child?.kill();
        },
    };
}
