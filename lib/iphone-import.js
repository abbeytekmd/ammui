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
// A photo deleted on the phone stays in DCIM for about 30 days, while it's in Recently Deleted. Only the
// phone's photo database says so, or which are in the Hidden album, so before anything new is copied that's
// fetched too and those are left out.
//
// Photos kept only in iCloud (Optimise iPhone Storage) aren't on the phone, so they can't be copied.

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { DatabaseSync } from 'node:sqlite';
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

// The photos in a copy of the phone's photo database: { all, deleted, hidden }, each a Set of liveKeys, so
// that a Live Photo's clip goes with its photo. Throws if it isn't laid out as expected.
export function readPhotoDb(file) {
    const db = new DatabaseSync(file);
    try {
        const columns = t => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name));
        const table = ['ZASSET', 'ZGENERICASSET'].find(t => columns(t).size); // the second before iOS 14
        if (!table || !['ZDIRECTORY', 'ZFILENAME', 'ZTRASHEDSTATE', 'ZHIDDEN'].every(c => columns(table).has(c))) throw new Error('unknown layout');
        const all = new Set(), deleted = new Set(), hidden = new Set();
        for (const r of db.prepare(`SELECT ZDIRECTORY AS dir, ZFILENAME AS name, ZTRASHEDSTATE AS trashed, ZHIDDEN AS hidden FROM ${table}`).iterate()) {
            if (!r.dir || !r.name) continue;
            const key = liveKey(`/${r.dir}/${r.name}`);
            all.add(key);
            if (r.trashed) deleted.add(key);
            else if (r.hidden) hidden.add(key);
        }
        return { all, deleted, hidden };
    } finally {
        db.close();
    }
}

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

// settings: { get() -> { auto, skipDeleted, skipHidden }, save(value) }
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
    let phone = null;           // { udid, name, since, state: 'ask' | 'trust' | 'locked' | 'denied' | 'ready' | 'error', error }
    let forced = false;         // an import has been asked for
    const since = new Map();    // udid -> when it was plugged in, for each phone that's connected
    const wanted = new Set();   // phones to import from although it isn't automatic
    const handled = new Set();  // phones already dealt with since they were plugged in

    const isAuto = () => settings.get()?.auto !== false;
    const skipsDeleted = () => settings.get()?.skipDeleted !== false;
    const skipsHidden = () => settings.get()?.skipHidden !== false;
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

    // Until the phone trusts this computer it's asked with -s, which doesn't bring up the question on it
    async function nameOf(udid, trusted) {
        const r = await tool('ideviceinfo', [...(trusted ? [] : ['-s']), '-u', udid, '-k', 'DeviceName']);
        return r.code === 0 && r.out.trim() ? r.out.trim().slice(0, 80) : 'iPhone';
    }

    // Looks for a phone and imports from it, or when that isn't automatic, notes that it's there to be
    // asked about. When an import has been asked for, that's also from one already dealt with.
    async function check() {
        if (checking) return; // one asked for meanwhile is seen to when this ends
        checking = true;
        const force = forced;
        forced = false;
        try {
            const udids = await connected();
            for (const seen of [handled, wanted, since]) {
                for (const u of [...seen.keys()]) if (!udids.includes(u)) seen.delete(u);
            }
            for (const u of udids) if (!since.has(u)) since.set(u, Date.now());
            if (force) {
                handled.clear();
                for (const u of udids) wanted.add(u);
            }
            if (phone && !udids.includes(phone.udid)) phone = null;
            for (const udid of udids) {
                if (handled.has(udid)) continue;
                const about = { udid, name: phone?.udid === udid ? phone.name : await nameOf(udid, false), since: since.get(udid) };
                if (!isAuto() && !wanted.has(udid)) { phone = { ...about, state: 'ask' }; continue; }
                const p = await pairing(udid);
                phone = { ...about, ...p };
                if (p.state === 'denied') handled.add(udid); // not asked again until it's plugged back in
                if (p.state !== 'ready') continue;
                if (phone.name === 'iPhone') phone.name = await nameOf(udid, true); // known once it's trusted
                handled.add(udid);
                await importFrom(udid, phone.name);
                if (job.error === UNPLUGGED) { // so it carries on however soon it's plugged back in
                    handled.delete(udid);
                    since.delete(udid);
                    phone = null;
                }
            }
        } catch (err) {
            log(`[IPHONE] ${err.message}`);
        } finally {
            checking = false;
            if (forced) setImmediate(check);
        }
    }

    // ─── Copying ──────────────────────────────────────────────────────────────────────────────
    // kind: 'done', 'warning' or 'failed'. The last two are kept apart, so they aren't lost among what's copied.
    function addLog(text, kind) {
        const list = kind === 'done' ? job.log : job.problems;
        list.push({ text, kind });
        if (list.length > LOG_KEEP) list.splice(0, list.length - LOG_KEEP);
    }

    // Why a tool couldn't reach the phone, in words
    function whyNot(r) {
        const text = r.err + r.out;
        if (/passw|passcode|locked/i.test(text)) return 'The iPhone is locked. Unlock it and try again.';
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
            job.found = files.length;
        }
        return files;
    }

    // What's in the phone's Recently Deleted and Hidden albums: { deleted, hidden }, as liveKeys. The database is in use while it's copied, with its
    // latest changes in the -wal file beside it. That's fetched before and after: when it hasn't been
    // started afresh in between (its first 32 bytes say), the two files belong together.
    async function leftOutOn(udid, media) {
        const DB = '/PhotoData/Photos.sqlite';
        let why = '';
        for (let attempt = 0; attempt < 3 && !job.cancelled; attempt++) {
            await clearWorkDir();
            await fs.promises.mkdir(workDir, { recursive: true });
            const input = [`get -f ${DB}-wal before`, `get -f ${DB} photos`, `get -f ${DB}-wal photos-wal`, 'quit', ''].join('\n');
            const r = await tool('afcclient', ['-u', udid], { cwd: workDir, input, timeout: LIST_TIMEOUT, onStart: c => { job.child = c; } });
            if (job.cancelled) break;
            if (!(await connected()).includes(udid)) throw new Error(UNPLUGGED);
            if (/^ERROR:/m.test(r.err)) throw new Error(whyNot(r));
            const start = name => fs.promises.readFile(path.join(workDir, name)).then(b => b.toString('hex', 0, 32), () => '');
            why = lastLine(r.err);
            if (await start('before') !== await start('photos-wal')) continue;
            try {
                if (!fs.existsSync(path.join(workDir, 'photos'))) continue;
                const { all, deleted, hidden } = readPhotoDb(path.join(workDir, 'photos'));
                if (media.some(f => all.has(liveKey(f.path)))) return { deleted, hidden };
                why = "it doesn't list these photos";
            } catch (err) { why = err.message; }
        }
        if (job.cancelled) throw new Error('Stopped');
        log(`[IPHONE] Couldn't read which photos are deleted or hidden: ${why}`);
        throw new Error("Couldn't check which photos are deleted or hidden on the iPhone, so nothing was copied. Unlock it and try again, or stop leaving those out in Settings → File Sync.");
    }

    // Copies a batch into workDir as 0.heic, 1.mov...: names that are safe to give the tool wherever
    // AMMUI is installed. Which of them came is judged by what's there afterwards.
    async function copyBatch(udid, batch) {
        await clearWorkDir();
        await fs.promises.mkdir(workDir, { recursive: true });
        const local = batch.map((f, i) => `${i}${extOf(f.name)}`);
        const input = [...batch.map((f, i) => `get -f ${quoteArg(f.path)} ${local[i]}`), 'quit', ''].join('\n');

        let seen = 0, movedAt = Date.now(), stalled = false;
        const before = job.doneBytes, filed = job.done;
        const watch = setInterval(async () => {
            const sizes = await Promise.all(local.map(n => fs.promises.stat(path.join(workDir, n)).then(s => s.size, () => 0)));
            const now = sizes.reduce((a, b) => a + b, 0);
            // How far it's got, counting this batch's files that are here but not filed yet
            const here = sizes.filter((n, i) => n === batch[i].size).length;
            job.arrived = filed + here;
            if (here < batch.length) job.current = batch[here].name;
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
            running: true, cancelled: false, child: null, name, current: '', total: 0, done: 0, totalBytes: 0, doneBytes: 0, found: 0, arrived: 0,
            imported: 0, skipped: 0, failed: 0, already: 0, deleted: 0, hidden: 0, unsupported: 0, error: '', log: [], problems: [], startedAt: Date.now(), copyingSince: null, finishedAt: null,
        };
        log(`[IPHONE] ${name}: looking for new photos...`);
        const keyOf = f => `iphone:${udid}${f.path}`;
        try {
            const known = ledger.all();
            const all = await listFiles(udid);
            const media = [];
            const leftOut = new Map(); // extension -> how many files of a kind the library doesn't take
            for (const f of all) {
                const ext = extOf(f.name);
                const kind = imageExts.has(ext) ? 'photo' : videoExts.has(ext) ? 'video' : null;
                if (!kind) {
                    if (!SIDECARS.has(ext)) { job.unsupported++; leftOut.set(ext, (leftOut.get(ext) || 0) + 1); }
                    continue;
                }
                media.push({ ...f, kind });
            }
            if (job.cancelled) throw new Error('Stopped');
            for (const [ext, n] of leftOut) {
                addLog(`${n} ${ext || 'unnamed kind of'} file${n === 1 ? '' : 's'} left out: AMMUI can't show ${n === 1 ? 'it' : 'them'}`, 'warning');
            }
            if (!media.length) addLog('No photos or videos found on it. If they show on the phone, they may only be in iCloud.', 'warning');

            // Live Photos: a video with a photo of the same name goes straight after its photo, so it
            // can follow it into whichever month folder the photo went to
            const photos = new Set(media.filter(f => f.kind === 'photo').map(f => liveKey(f.path)));
            for (const f of media) f.live = f.kind === 'video' && photos.has(liveKey(f.path));
            let wanted = media.filter(f => {
                const k = known.get(keyOf(f));
                return !(k && k.size === f.size && k.mtime === f.mtime);
            }).sort((a, b) => {
                const x = liveKey(a.path), y = liveKey(b.path);
                return x < y ? -1 : x > y ? 1 : (a.kind === 'video') - (b.kind === 'video');
            });
            job.already = media.length - wanted.length;
            if (wanted.length && (skipsDeleted() || skipsHidden())) {
                await checkSpace(0);
                const { deleted, hidden } = await leftOutOn(udid, media);
                wanted = wanted.filter(f => { // these aren't remembered: they may be recovered or unhidden
                    if (skipsDeleted() && deleted.has(liveKey(f.path))) job.deleted++;
                    else if (skipsHidden() && hidden.has(liveKey(f.path))) job.hidden++;
                    else return true;
                    return false;
                });
            }
            job.total = wanted.length;
            job.totalBytes = wanted.reduce((n, f) => n + f.size, 0);

            job.copyingSince = Date.now();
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
            if (!job.cancelled) job.error = err.message;
        }
        await clearWorkDir();
        Object.assign(job, { running: false, child: null, current: '', finishedAt: Date.now() });
        log(`[IPHONE] ${name}: ${job.imported} imported, ${job.skipped + job.already} already here, ${job.deleted} deleted and ${job.hidden} hidden on the phone, ${job.failed} failed`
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
            timer = setInterval(() => { if (hasTools()) check(); }, poll);
            timer.unref?.();
        },
        stop() { clearInterval(timer); timer = null; },

        status() {
            const { child, ...shown } = job || {};
            return {
                auto: isAuto(), skipDeleted: skipsDeleted(), skipHidden: skipsHidden(), tools: hasTools(), driver,
                phone: phone && { name: phone.name, since: phone.since, state: phone.state, error: phone.error || '' },
                job: job && { ...shown, log: job.log.slice(-50) },
            };
        },

        setAuto(on) { settings.save({ ...settings.get(), auto: !!on }); },

        setSkipDeleted(on) { settings.save({ ...settings.get(), skipDeleted: !!on }); },
        setSkipHidden(on) { settings.save({ ...settings.get(), skipHidden: !!on }); },

        async run() {
            if (job?.running) throw new Error('An import is already running');
            if (!hasTools()) throw new Error("The iPhone tools aren't installed yet");
            const udids = await connected();
            if (!driver) throw new Error("Apple's iPhone driver isn't answering on this computer");
            if (!udids.length) throw new Error('No iPhone found. Plug it into the computer AMMUI runs on, and unlock it.');
            forced = true;
            check();
        },

        cancel() {
            if (!job?.running) return;
            job.cancelled = true;
            job.child?.kill();
        },
    };
}
