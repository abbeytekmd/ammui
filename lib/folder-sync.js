// File Sync: folders on this computer (or a network share it can reach) that are checked once a
// day for photos, videos and music to copy into the local library.
//
// Each file found is copied in as it is (nothing is converted), filed by the server's own logic
// (`fileMedia`): photos and videos by their date, music by artist and album. What kind of media a
// file is comes from its extension. Each file copied is remembered by its path, size and
// modified time, so the next scan only looks at what's new or changed; a file that's already in
// the library is skipped rather than copied again.

import fs from 'fs';
import path from 'path';

const DAY = 24 * 60 * 60 * 1000;
const CHECK_EVERY = 10 * 60 * 1000;
const STARTUP_GRACE = 5 * 60 * 1000;
const LOG_KEEP = 200;

// settings: { get() -> { folders: [{ id, path, lastRun, lastResult }], lastRun }, save(value) }
// ledger: { all() -> Map(source path -> { size, mtime }), add(path, size, mtime) }
// fileMedia(srcPath, filename, { kind, hintSegments, livePhoto, photoDir }) -> { skipped, dateDir }
export function createFolderSync({ settings, ledger, fileMedia, imageExts, videoExts, audioExts, skipDirs = [], onImported, log = console.log }) {
    let job = null;
    let timer = null;

    const kindOf = name => {
        const ext = path.extname(name).toLowerCase();
        return imageExts.has(ext) ? 'photo' : videoExts.has(ext) ? 'video' : audioExts.has(ext) ? 'music' : null;
    };
    const norm = p => path.resolve(p).toLowerCase();
    const inside = (child, parent) => { const c = norm(child), p = norm(parent); return c === p || c.startsWith(p + path.sep); };
    const stem = p => path.basename(p, path.extname(p)).toLowerCase();
    const liveKey = rel => `${path.dirname(rel).toLowerCase()}|${stem(rel)}`;

    function load() {
        const s = settings.get() || {};
        return { folders: Array.isArray(s.folders) ? s.folders : [], lastRun: s.lastRun || null };
    }

    async function walk(root, onFile) {
        const stack = [''];
        while (stack.length) {
            const rel = stack.pop();
            let entries;
            try { entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
            for (const e of entries) {
                if (e.name.startsWith('.') || e.name.startsWith('._')) continue; // hidden, macOS resource forks
                const r = rel ? path.join(rel, e.name) : e.name;
                const full = path.join(root, r);
                if (e.isDirectory()) {
                    if (!skipDirs.some(d => inside(full, d))) stack.push(r);
                } else if (e.isFile()) {
                    const kind = kindOf(e.name);
                    if (kind) await onFile(full, r, kind);
                }
            }
        }
    }

    async function syncFolder(folder, known) {
        if (!fs.existsSync(folder.path) || !fs.statSync(folder.path).isDirectory()) {
            throw new Error('Folder not found (is the drive or network share connected?)');
        }
        // What's new or changed since the last scan
        const found = [];
        await walk(folder.path, async (full, rel, kind) => {
            if (job.cancelled) return;
            let st;
            try { st = await fs.promises.stat(full); } catch { return; }
            const k = known.get(full);
            if (k && k.size === st.size && k.mtime === Math.floor(st.mtimeMs)) return;
            found.push({ full, rel, kind, size: st.size, mtime: Math.floor(st.mtimeMs) });
        });

        // Live Photos: a video with a photo of the same name in the same folder goes after its
        // photo, so it can follow it into whichever month folder the photo went to
        const photos = new Set(found.filter(f => f.kind === 'photo').map(f => liveKey(f.rel)));
        const isLive = f => f.kind === 'video' && photos.has(liveKey(f.rel));
        const files = [...found.filter(f => !isLive(f)), ...found.filter(isLive)];
        const photoDirs = new Map();

        job.total += files.length;
        const result = { found: files.length, imported: 0, skipped: 0, failed: 0 };
        for (const f of files) {
            if (job.cancelled) break;
            const name = path.basename(f.full);
            job.current = name;
            try {
                const live = isLive(f);
                const r = await fileMedia(f.full, name, {
                    kind: f.kind,
                    hintSegments: [name, ...f.rel.split(/[/\\]/).slice(0, -1).reverse()],
                    livePhoto: live,
                    photoDir: live ? photoDirs.get(liveKey(f.rel)) : null,
                });
                if (f.kind === 'photo' && r?.dateDir) photoDirs.set(liveKey(f.rel), r.dateDir);
                ledger.add(f.full, f.size, f.mtime);
                if (r?.skipped) { result.skipped++; job.skipped++; }
                else { result.imported++; job.imported++; addLog(`${f.rel}`, 'done'); }
            } catch (err) {
                result.failed++; job.failed++;
                addLog(`${f.rel}: ${err.message}`, 'failed');
            }
            job.done++;
        }
        return result;
    }

    function addLog(text, kind) {
        job.log.push({ text, kind });
        if (job.log.length > LOG_KEEP) job.log.splice(0, job.log.length - LOG_KEEP);
    }

    async function run(onlyId = null) {
        if (job?.running) throw new Error('A sync is already running');
        const s = load();
        const folders = s.folders.filter(f => !onlyId || f.id === onlyId);
        if (!folders.length) throw new Error(onlyId ? 'That folder is no longer in the list' : 'No folders to sync');
        job = {
            running: true, cancelled: false, folder: '', current: '', total: 0, done: 0,
            imported: 0, skipped: 0, failed: 0, log: [], startedAt: Date.now(), finishedAt: null,
        };
        (async () => {
            const known = ledger.all();
            for (const folder of folders) {
                if (job.cancelled) break;
                job.folder = folder.path;
                let lastResult;
                try {
                    const r = await syncFolder(folder, known);
                    lastResult = { ...r, error: '' };
                    log(`[FILE-SYNC] ${folder.path}: ${r.found} new, ${r.imported} imported, ${r.skipped} already there, ${r.failed} failed`);
                } catch (err) {
                    lastResult = { found: 0, imported: 0, skipped: 0, failed: 0, error: err.message };
                    addLog(`${folder.path}: ${err.message}`, 'failed');
                    log(`[FILE-SYNC] ${folder.path}: ${err.message}`);
                }
                // Saved against the folder as it is now (it may have been edited meanwhile)
                const now = load();
                const f = now.folders.find(x => x.id === folder.id);
                if (f) { f.lastRun = Date.now(); f.lastResult = lastResult; settings.save(now); }
            }
            if (!onlyId && !job.cancelled) { const now = load(); now.lastRun = Date.now(); settings.save(now); }
            job.running = false;
            job.current = '';
            job.folder = '';
            job.finishedAt = Date.now();
            if (job.imported) onImported?.();
        })().catch(err => {
            log(`[FILE-SYNC] Failed: ${err.message}`);
            Object.assign(job, { running: false, finishedAt: Date.now() });
        });
    }

    return {
        start() {
            if (timer) return;
            const startedAt = Date.now();
            timer = setInterval(() => {
                if (job?.running || Date.now() - startedAt < STARTUP_GRACE) return;
                const s = load();
                if (!s.folders.length || (s.lastRun && Date.now() - s.lastRun < DAY)) return;
                run().catch(err => log(`[FILE-SYNC] ${err.message}`));
            }, CHECK_EVERY);
            timer.unref?.();
        },

        status() {
            const s = load();
            return {
                folders: s.folders,
                lastRun: s.lastRun,
                nextRun: s.folders.length ? Math.max(Date.now(), (s.lastRun || 0) + DAY) : null,
                job: job && {
                    running: job.running, cancelled: job.cancelled, folder: job.folder, current: job.current,
                    total: job.total, done: job.done, imported: job.imported, skipped: job.skipped, failed: job.failed,
                    startedAt: job.startedAt, finishedAt: job.finishedAt, log: job.log.slice(-50),
                },
            };
        },

        addFolder(input) {
            const p = String(input || '').trim().replace(/^"(.*)"$/, '$1');
            if (!p) throw new Error('Enter the path of a folder');
            if (!path.isAbsolute(p)) throw new Error('Enter the full path of the folder, e.g. D:\\Photos or /mnt/photos');
            let st;
            try { st = fs.statSync(p); } catch { throw new Error(`Can't find ${p} on this server`); }
            if (!st.isDirectory()) throw new Error(`${p} is a file, not a folder`);
            if (skipDirs.some(d => inside(p, d))) throw new Error('That folder is inside the library itself');
            const s = load();
            if (s.folders.some(f => norm(f.path) === norm(p))) throw new Error('That folder is already in the list');
            const folder = { id: `fs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, path: path.resolve(p), lastRun: null, lastResult: null };
            s.folders.push(folder);
            settings.save(s);
            log(`[FILE-SYNC] Added ${folder.path}`);
            return folder;
        },

        removeFolder(id) {
            const s = load();
            s.folders = s.folders.filter(f => f.id !== id);
            settings.save(s);
        },

        run,

        cancel() {
            if (job?.running) job.cancelled = true;
        },
    };
}
