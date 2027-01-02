// File Sync: folders checked once a day for photos, videos and music to copy into the local
// library. A folder is one of two kinds:
//   local:     a folder on this computer, or a network share it can reach.
//   nextcloud: a folder in the Nextcloud account set up here (one server and account, any number
//              of folders in it), read over WebDAV. The Nextcloud phone app's Auto Upload puts
//              the camera roll there, so this is how photos taken on a phone reach the library
//              without it being plugged in.
// Every folder is gone through recursively, subfolders and all.
//
// Each file found is copied in as it is (nothing is converted), filed by the server's own logic
// (`fileMedia`): photos and videos by their date, music by artist and album. What kind of media a
// file is comes from its extension. Each file copied is remembered by its path (for Nextcloud,
// its WebDAV address), size and modified time, so the next scan only looks at what's new or
// changed; a file that's already in the library is skipped rather than copied again.

import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

const DAY = 24 * 60 * 60 * 1000;
const CHECK_EVERY = 10 * 60 * 1000;
const STARTUP_GRACE = 5 * 60 * 1000;
const LOG_KEEP = 200;
const LIST_TIMEOUT = 60 * 1000;

const nameOf = folder => folder.type === 'nextcloud'
    ? `Nextcloud: ${folder.folder ? `/${folder.folder}` : 'the whole account'}`
    : folder.path;
const segmentsOf = p => String(p || '').split(/[/\\]/).map(x => x.trim()).filter(Boolean);
// Two Nextcloud folders overlap when one is the other or inside it (Nextcloud paths keep their case)
const overlaps = (a, b) => !a || !b || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

// settings: { get() -> { folders: [folder], nextcloud, lastRun }, save(value) }, where
//   nextcloud is the server: { base (its address), uid (the account's user id), user (signed in
//     as), password (an app password, encrypted) }, or null
//   a folder is { id, type: 'local', path, lastRun, lastResult } or
//     { id, type: 'nextcloud', folder (its path in the account, '' for all of it), deleteAfter,
//       lastRun, lastResult }
// ledger: { all() -> Map(source path -> { size, mtime }), add(path, size, mtime) }
// fileMedia(srcPath, filename, { kind, hintSegments, livePhoto, photoDir, photoName, modifiedAt, keepSource }) -> { skipped, dateDir, filedAs }
// workDir: where Nextcloud downloads wait to be filed; encrypt/decrypt: for the app passwords
export function createFolderSync({
    settings, ledger, fileMedia, imageExts, videoExts, audioExts, skipDirs = [], workDir,
    encrypt = s => s, decrypt = s => s, onImported, log = console.log,
}) {
    let job = null;
    let timer = null;

    const kindOf = name => {
        const ext = path.extname(name).toLowerCase();
        return imageExts.has(ext) ? 'photo' : videoExts.has(ext) ? 'video' : audioExts.has(ext) ? 'music' : null;
    };
    const hidden = name => name.startsWith('.') || name.startsWith('._'); // hidden, macOS resource forks
    const norm = p => path.resolve(p).toLowerCase();
    const inside = (child, parent) => { const c = norm(child), p = norm(parent); return c === p || c.startsWith(p + path.sep); };
    const stem = p => path.basename(p, path.extname(p)).toLowerCase();
    const liveKey = rel => `${path.dirname(rel).toLowerCase()}|${stem(rel)}`;
    const newId = () => `fs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

    function load() {
        const s = settings.get() || {};
        const folders = Array.isArray(s.folders) ? s.folders.map(f => ({ type: 'local', ...f })) : [];
        let nextcloud = s.nextcloud || null;
        // From before the server was shared, when each Nextcloud folder had its own address and
        // sign-in: the first one's become the server's
        for (const f of folders) {
            if (f.type !== 'nextcloud' || f.folder !== undefined) continue;
            const m = /^(.*)\/remote\.php\/dav\/files\/([^/]+)\/(.*)$/.exec(f.url || '');
            if (!m) continue;
            nextcloud ??= { base: m[1], uid: decodeURIComponent(m[2]), user: f.user, password: f.password };
            f.folder = segmentsOf(m[3]).map(decodeURIComponent).join('/');
            delete f.url; delete f.user; delete f.password; delete f.label;
        }
        return { folders, nextcloud, lastRun: s.lastRun || null };
    }

    // A folder's WebDAV address. It's also what each file's ledger entry starts with, so it's
    // always written the same way.
    const folderUrl = (nc, folder) => {
        const segs = segmentsOf(folder);
        return `${nc.base}/remote.php/dav/files/${encodeURIComponent(nc.uid)}/${segs.map(encodeURIComponent).join('/')}${segs.length ? '/' : ''}`;
    };

    // ─── Local folders ────────────────────────────────────────────────────────────────────────
    async function walk(root, onFile) {
        const stack = [''];
        while (stack.length) {
            const rel = stack.pop();
            let entries;
            try { entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
            for (const e of entries) {
                if (hidden(e.name)) continue;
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

    // What's new or changed in a local folder: [{ key, rel, name, kind, size, mtime, local }]
    async function listLocal(folder, known) {
        if (!fs.existsSync(folder.path) || !fs.statSync(folder.path).isDirectory()) {
            throw new Error('Folder not found (is the drive or network share connected?)');
        }
        const found = [];
        await walk(folder.path, async (full, rel, kind) => {
            if (job.cancelled) return;
            let st;
            try { st = await fs.promises.stat(full); } catch { return; }
            const mtime = Math.floor(st.mtimeMs);
            const k = known.get(full);
            if (k && k.size === st.size && k.mtime === mtime) return;
            found.push({ key: full, rel, name: path.basename(full), kind, size: st.size, mtime, local: full });
        });
        return found;
    }

    // ─── Nextcloud folders (WebDAV) ───────────────────────────────────────────────────────────
    const authOf = (user, password) => 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');

    function friendlyError(err, what = 'Nextcloud') {
        if (err.name === 'AbortError') return err;
        if (err.name === 'TimeoutError') return new Error(`${what} took too long to answer`);
        const code = err.cause?.code || err.code || '';
        if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new Error(`Can't find the server ${err.cause?.hostname || ''} (check the address)`.replace(' )', ')'));
        if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ETIMEDOUT') return new Error(`Can't reach ${what} (is it running, and reachable from this computer?)`);
        if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return new Error(`${what}'s HTTPS certificate isn't trusted by this computer (${code})`);
        return err.message === 'fetch failed' && err.cause?.message ? new Error(err.cause.message) : err;
    }

    function httpError(res, what) {
        if (res.status === 401) return new Error('Nextcloud didn\'t accept the username or app password');
        if (res.status === 403) return new Error(`Nextcloud refused access to ${what}`);
        if (res.status === 404) return new Error(`Nextcloud has no ${what}`);
        return new Error(`Nextcloud answered ${res.status} ${res.statusText} for ${what}`);
    }

    async function davRequest(url, { method = 'GET', auth, depth, body, signal }) {
        const headers = { Authorization: auth };
        if (depth !== undefined) headers.Depth = String(depth);
        if (body) headers['Content-Type'] = 'application/xml; charset=utf-8';
        try {
            return await fetch(url, { method, headers, body, signal, redirect: 'follow' });
        } catch (err) {
            throw friendlyError(err);
        }
    }

    const decodeXml = s => s
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'')
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&amp;/g, '&');
    // The text of the first <x:name>...</x:name> in xml, whatever its namespace prefix
    const tagText = (xml, name) => {
        const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i'));
        return m ? decodeXml(m[1].trim()) : '';
    };
    const responsesOf = xml => [...xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)].map(m => m[1]);

    const PROPS = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop>'
        + '<d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>';

    // The folder's entries (not the folder itself): [{ url, name, isDir, size, mtime }]
    async function listDav(dirUrl, auth, signal) {
        const res = await davRequest(dirUrl, { method: 'PROPFIND', auth, depth: 1, body: PROPS, signal });
        if (res.status !== 207) {
            const shown = decodeURIComponent(new URL(dirUrl).pathname).replace(/^.*\/remote\.php\/dav\/files\/[^/]+\//, '').replace(/\/$/, '');
            throw httpError(res, `folder ${shown || '(the whole account)'}`);
        }
        const xml = await res.text();
        const self = new URL(dirUrl).pathname.replace(/\/$/, '');
        const out = [];
        for (const r of responsesOf(xml)) {
            const href = tagText(r, 'href');
            if (!href) continue;
            const url = new URL(href, dirUrl);
            if (url.pathname.replace(/\/$/, '') === self) continue;
            const name = decodeURIComponent(url.pathname.replace(/\/$/, '').split('/').pop());
            // <d:resourcetype/> for a file, <d:resourcetype><d:collection/></d:resourcetype> for a folder
            const type = r.match(/<(?:[\w-]+:)?resourcetype\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:[\w-]+:)?resourcetype>)/i);
            const isDir = /<(?:[\w-]+:)?collection\b/i.test(type?.[1] || '');
            out.push({
                url: url.href, name, isDir,
                size: Number(tagText(r, 'getcontentlength')) || 0,
                mtime: Date.parse(tagText(r, 'getlastmodified')) || 0,
            });
        }
        return out;
    }

    // What's new or changed in a Nextcloud folder, gone through folder by folder
    async function listNextcloud(folder, nc, known, signal) {
        if (!nc) throw new Error('Nextcloud isn\'t set up (Settings → File Sync → Nextcloud)');
        const auth = authOf(nc.user, decrypt(nc.password));
        const found = [];
        const stack = [{ url: folderUrl(nc, folder.folder), rel: '' }];
        while (stack.length && !job.cancelled) {
            const dir = stack.pop();
            const entries = await listDav(dir.url, auth, AbortSignal.any([signal, AbortSignal.timeout(LIST_TIMEOUT)]));
            for (const e of entries) {
                if (hidden(e.name)) continue;
                const rel = dir.rel ? `${dir.rel}/${e.name}` : e.name;
                if (e.isDir) { stack.push({ url: e.url, rel }); continue; }
                const kind = kindOf(e.name);
                if (!kind) continue;
                const k = known.get(e.url);
                if (k && k.size === e.size && k.mtime === e.mtime) continue;
                found.push({ key: e.url, rel, name: e.name, kind, size: e.size, mtime: e.mtime, url: e.url });
            }
        }
        return { found, auth };
    }

    // Downloads one file to workDir, keeping its modified time (a fallback for its date)
    async function download(f, auth, signal) {
        await fs.promises.mkdir(workDir, { recursive: true });
        const tmp = path.join(workDir, `${newId()}${path.extname(f.name).toLowerCase()}`);
        const res = await davRequest(f.url, { auth, signal });
        if (!res.ok) throw httpError(res, `file ${f.rel}`);
        try {
            await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp), { signal });
            if (f.mtime) await fs.promises.utimes(tmp, new Date(f.mtime), new Date(f.mtime));
        } catch (err) {
            await fs.promises.rm(tmp, { force: true });
            throw friendlyError(err);
        }
        return tmp;
    }

    function clearWorkDir() {
        if (!workDir) return;
        try {
            for (const name of fs.readdirSync(workDir)) fs.rmSync(path.join(workDir, name), { force: true, recursive: true });
        } catch { /* not made yet */ }
    }

    // ─── Syncing ──────────────────────────────────────────────────────────────────────────────
    async function syncFolder(folder, nc, known) {
        const signal = job.abort.signal;
        let found, auth = null;
        if (folder.type === 'nextcloud') ({ found, auth } = await listNextcloud(folder, nc, known, signal));
        else found = await listLocal(folder, known);

        // Live Photos: a video with a photo of the same name in the same folder goes after its
        // photo, so it can follow it into whichever month folder the photo went to
        const photos = new Set(found.filter(f => f.kind === 'photo').map(f => liveKey(f.rel)));
        const isLive = f => f.kind === 'video' && photos.has(liveKey(f.rel));
        const files = [...found.filter(f => !isLive(f)), ...found.filter(isLive)];
        const filedPhotos = new Map(); // liveKey -> { dateDir, filedAs }: where its photo went, under what name

        job.total += files.length;
        const result = { found: files.length, imported: 0, skipped: 0, failed: 0 };
        for (const f of files) {
            if (job.cancelled) break;
            job.current = f.name;
            let src = f.local;
            try {
                if (!src) src = await download(f, auth, signal);
                const live = isLive(f);
                const photo = live ? filedPhotos.get(liveKey(f.rel)) : null;
                const r = await fileMedia(src, f.name, {
                    kind: f.kind,
                    hintSegments: [f.name, ...f.rel.split(/[/\\]/).slice(0, -1).reverse()],
                    livePhoto: live,
                    photoDir: photo?.dateDir ?? null,
                    photoName: photo?.filedAs ?? null,
                    modifiedAt: f.mtime ? new Date(f.mtime) : null,
                    keepSource: !!f.local,
                });
                if (f.kind === 'photo' && r?.dateDir) filedPhotos.set(liveKey(f.rel), r);
                ledger.add(f.key, f.size, f.mtime);
                if (r?.skipped) { result.skipped++; job.skipped++; }
                else { result.imported++; job.imported++; addLog(`${f.rel}`, 'done'); }
                if (folder.type === 'nextcloud' && folder.deleteAfter) await removeRemote(f, auth, signal);
            } catch (err) {
                if (!f.local && src) await fs.promises.rm(src, { force: true });
                if (err.name === 'AbortError') break;
                result.failed++; job.failed++;
                addLog(`${f.rel}: ${err.message}`, 'failed');
            }
            job.done++;
        }
        return result;
    }

    // Once a file is safely in the library, it's taken off Nextcloud (when the folder asks for that)
    async function removeRemote(f, auth, signal) {
        const res = await davRequest(f.url, { method: 'DELETE', auth, signal });
        if (!res.ok && res.status !== 404) addLog(`${f.rel}: copied in, but couldn't remove it from Nextcloud (${res.status})`, 'failed');
    }

    function addLog(text, kind) {
        job.log.push({ text, kind });
        if (job.log.length > LOG_KEEP) job.log.splice(0, job.log.length - LOG_KEEP);
    }

    // ids: one folder's id, a list of them, or null for every folder
    async function run(ids = null) {
        if (job?.running) throw new Error('A sync is already running');
        const only = ids == null ? null : new Set([].concat(ids));
        const s = load();
        const folders = s.folders.filter(f => !only || only.has(f.id));
        if (!folders.length) throw new Error(only ? 'That folder is no longer in the list' : 'No folders to sync');
        clearWorkDir();
        job = {
            running: true, cancelled: false, abort: new AbortController(), folder: '', current: '', total: 0, done: 0,
            imported: 0, skipped: 0, failed: 0, log: [], startedAt: Date.now(), finishedAt: null,
        };
        (async () => {
            const known = ledger.all();
            for (const folder of folders) {
                if (job.cancelled) break;
                const name = nameOf(folder);
                job.folder = name;
                let lastResult;
                try {
                    const r = await syncFolder(folder, s.nextcloud, known);
                    lastResult = { ...r, error: '' };
                    log(`[FILE-SYNC] ${name}: ${r.found} new, ${r.imported} imported, ${r.skipped} already there, ${r.failed} failed`);
                } catch (err) {
                    if (err.name === 'AbortError') break;
                    lastResult = { found: 0, imported: 0, skipped: 0, failed: 0, error: err.message };
                    addLog(`${name}: ${err.message}`, 'failed');
                    log(`[FILE-SYNC] ${name}: ${err.message}`);
                }
                // Saved against the folder as it is now (it may have been edited meanwhile)
                const now = load();
                const f = now.folders.find(x => x.id === folder.id);
                if (f) { f.lastRun = Date.now(); f.lastResult = lastResult; settings.save(now); }
            }
            if (!job.cancelled) { const now = load(); now.lastRun = Date.now(); settings.save(now); }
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

    // Asks Nextcloud who is signing in: the WebDAV folders are under the account's user id, which
    // isn't always what people sign in with (an email address, say)
    async function nextcloudUserId(base, user, auth) {
        const body = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>';
        const res = await davRequest(`${base}/remote.php/dav/`, {
            method: 'PROPFIND', auth, depth: 0, body, signal: AbortSignal.timeout(LIST_TIMEOUT),
        });
        if (res.status === 401) throw httpError(res);
        if (res.status === 404) throw new Error('That address doesn\'t look like a Nextcloud server (no WebDAV at /remote.php/dav)');
        if (res.status !== 207) return user;
        const principal = tagText(tagText(await res.text(), 'current-user-principal'), 'href');
        const m = principal.match(/\/principals\/users\/([^/]+)\/?$/);
        return m ? decodeURIComponent(m[1]) : user;
    }

    return {
        start() {
            if (timer) return;
            const startedAt = Date.now();
            timer = setInterval(() => {
                if (job?.running || Date.now() - startedAt < STARTUP_GRACE) return;
                const due = load().folders.filter(f => !f.lastRun || Date.now() - f.lastRun >= DAY);
                if (due.length) run(due.map(f => f.id)).catch(err => log(`[FILE-SYNC] ${err.message}`));
            }, CHECK_EVERY);
            timer.unref?.();
        },

        status() {
            const s = load();
            return {
                folders: s.folders.map(f => ({ ...f, name: nameOf(f) })),
                // Never its password
                nextcloud: s.nextcloud && { server: s.nextcloud.base, user: s.nextcloud.user, uid: s.nextcloud.uid },
                lastRun: s.lastRun,
                nextRun: s.folders.length ? Math.max(Date.now(), Math.min(...s.folders.map(f => (f.lastRun || 0) + DAY))) : null,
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
            if (s.folders.some(f => f.type === 'local' && norm(f.path) === norm(p))) throw new Error('That folder is already in the list');
            const folder = { id: newId(), type: 'local', path: path.resolve(p), lastRun: null, lastResult: null };
            s.folders.push(folder);
            settings.save(s);
            log(`[FILE-SYNC] Added ${folder.path}`);
            return folder;
        },

        // The one Nextcloud server and account the Nextcloud folders are in. server: the address
        // Nextcloud is opened at (a WebDAV address copied from its Files settings works too).
        // Leaving the password out keeps the one already saved, for the same server and user.
        async setNextcloud({ server, user, password } = {}) {
            server = String(server || '').trim();
            user = String(user || '').trim();
            password = String(password || '').trim();
            if (!server) throw new Error('Enter the address of the Nextcloud server');
            if (!user) throw new Error('Enter the Nextcloud username');
            if (!/^https?:\/\//i.test(server)) server = `https://${server}`;
            let base;
            try { base = new URL(server); } catch { throw new Error(`${server} isn't a web address`); }
            base = `${base.origin}${base.pathname.replace(/\/(remote|index)\.php(\/.*)?$/i, '').replace(/\/+$/, '')}`;
            const old = load().nextcloud;
            if (!password && old && old.base === base && old.user === user) password = decrypt(old.password);
            if (!password) throw new Error('Enter an app password (Nextcloud: Settings → Security → Devices & sessions)');

            const auth = authOf(user, password);
            const uid = await nextcloudUserId(base, user, auth);
            const nc = { base, uid, user, password: encrypt(password) };
            await listDav(folderUrl(nc, ''), auth, AbortSignal.timeout(LIST_TIMEOUT)); // checks the account's files can be read

            const s = load();
            s.nextcloud = nc;
            settings.save(s);
            log(`[FILE-SYNC] Nextcloud set to ${uid} on ${new URL(base).host}`);
        },

        // Forgets the server, and with it the Nextcloud folders (what they copied in stays)
        removeNextcloud() {
            const s = load();
            s.nextcloud = null;
            s.folders = s.folders.filter(f => f.type !== 'nextcloud');
            settings.save(s);
        },

        // folder: a path in the account ('' for all of it); deleteAfter: take each file off
        // Nextcloud once it's in the library
        async addNextcloudFolder({ folder = '', deleteAfter = false } = {}) {
            const nc = load().nextcloud;
            if (!nc) throw new Error('Set up the Nextcloud server first');
            const segments = segmentsOf(folder);
            if (segments.some(x => x === '.' || x === '..')) throw new Error('Enter the folder as a path in the account, e.g. Photos');
            const rel = segments.join('/');

            const s = load();
            const clash = s.folders.find(f => f.type === 'nextcloud' && overlaps(f.folder, rel));
            if (clash) {
                throw new Error(clash.folder === rel ? 'That Nextcloud folder is already in the list'
                    : `That overlaps ${nameOf(clash)}: each folder is already gone through with its subfolders`);
            }
            const auth = authOf(nc.user, decrypt(nc.password));
            await listDav(folderUrl(nc, rel), auth, AbortSignal.timeout(LIST_TIMEOUT)); // checks the folder is there and readable

            const entry = { id: newId(), type: 'nextcloud', folder: rel, deleteAfter: !!deleteAfter, lastRun: null, lastResult: null };
            const now = load();
            now.folders.push(entry);
            settings.save(now);
            log(`[FILE-SYNC] Added ${nameOf(entry)}`);
            return entry;
        },

        removeFolder(id) {
            const s = load();
            s.folders = s.folders.filter(f => f.id !== id);
            settings.save(s);
        },

        run,

        cancel() {
            if (!job?.running) return;
            job.cancelled = true;
            job.abort.abort();
        },
    };
}
