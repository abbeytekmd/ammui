// Import from Google Photos, by way of Google Takeout. Google no longer lets an app read someone's
// photo library (since March 2025), but Takeout (takeout.google.com) exports it as a set of zips.
//
// The browser sends the zips here a piece at a time (see `chunk`), as they can be many GB, and the
// import then runs on the server whether or not the page stays open. All of an export's zips are
// wanted together, because a photo and its details can be in different ones.
//
// In an export, each photo has a small .json beside it with what Google Photos knows about it: when
// it was taken, where, and whether it's in the bin. A photo that's in albums is there again in each
// album's folder. So: each different file is imported once, filed by date by the server's own logic
// (`fileMedia`), and where a JPEG has no date or location of its own, they're written in from the
// .json. Photos in the bin or the Locked Folder are left out. Nothing is changed in Google Photos.

import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Transform } from 'stream';
import { createRequire } from 'module';
import exifr from './exif.js';
import { openZip } from './zip-read.js';

const piexif = createRequire(import.meta.url)('piexifjs');

const LOG_KEEP = 200;
const UPLOAD_IDLE = 2 * 60 * 1000;  // an upload not heard from for this long has been abandoned
const SPARE = 1024 ** 3;            // disk space to leave free
const SIDECAR = '.supplemental-metadata';
const SIDECAR_MIN = 40;             // Google cuts long names short, to about 46 letters

const gb = bytes => `${(bytes / 1e9).toFixed(1)} GB`;
const extOf = name => path.extname(name).toLowerCase();
const stemOf = name => name.slice(0, name.length - path.extname(name).length);

// ─── Matching photos to their .json ───────────────────────────────────────────────────────────

// IMG_1.jpg's details are in IMG_1.jpg.json (older exports) or IMG_1.jpg.supplemental-metadata.json,
// with the part before .json cut short if it's long. When a folder has a second IMG_1.jpg it's
// IMG_1(1).jpg, but its details are in IMG_1.jpg(1).json or IMG_1.jpg.supplemental-metadata(1).json.
const sidecarKey = (stem, num) => `${num}|${stem}`;

export function indexSidecars(names) {
    const index = new Map();
    for (const name of names) {
        const stem = name.slice(0, -'.json'.length);
        const m = /^(.*)\((\d+)\)$/.exec(stem);
        if (m) index.set(sidecarKey(m[1], m[2]), name);
        index.set(sidecarKey(stem, ''), name);
    }
    return index;
}

function lookUp(index, base, num) {
    const full = base + SIDECAR;
    for (let len = full.length; len >= Math.min(base.length, SIDECAR_MIN); len--) {
        const hit = index.get(sidecarKey(full.slice(0, len), num));
        if (hit) return hit;
    }
    return null;
}

export function findSidecar(index, name) {
    const own = lookUp(index, name, '');
    if (own) return own;
    const ext = path.extname(name);
    let stem = stemOf(name), num = '';
    const m = /^(.*)\((\d+)\)$/.exec(stem);
    if (m) {
        [, stem, num] = m;
        const hit = lookUp(index, stem + ext, num);
        if (hit) return hit;
    }
    // A photo edited in Google Photos (IMG_1-edited.jpg, or that in another language) shares the original's
    const edited = /^(.+)-[^-\d.()]+$/.exec(stem);
    return edited ? lookUp(index, edited[1] + ext, num) : null;
}

export function parseSidecar(text) {
    const j = JSON.parse(text);
    const seconds = Number(j.photoTakenTime?.timestamp);
    const takenAt = seconds ? new Date(seconds * 1000) : null;
    // 0,0 means there's no location
    const geo = [j.geoData, j.geoDataExif].find(g => g && (g.latitude || g.longitude)
        && Math.abs(g.latitude) <= 90 && Math.abs(g.longitude) <= 180);
    return {
        takenAt: takenAt && takenAt.getFullYear() >= 1800 ? takenAt : null,
        lat: geo?.latitude, lon: geo?.longitude,
        left: j.trashed ? 'in the bin' : j.inLockedFolder ? 'in the Locked Folder' : '',
    };
}

// ─── Writing a JPEG's missing details in ──────────────────────────────────────────────────────

const validDate = d => d instanceof Date && !isNaN(d.getTime());

// Only what the photo lacks: its own date and location are never replaced
export async function fillInJpeg(filePath, { takenAt, lat, lon }) {
    const has = await exifr.parse(filePath, { ifd0: true, gps: true }).catch(() => null);
    const needsDate = takenAt && !validDate(has?.DateTimeOriginal) && !validDate(has?.CreateDate);
    const needsPlace = lat !== undefined && has?.latitude === undefined;
    if (!needsDate && !needsPlace) return false;

    const data = (await fs.promises.readFile(filePath)).toString('binary');
    const exif = piexif.load(data); // throws if there's EXIF it can't read, which is then left alone
    if (needsDate) {
        const p = n => String(n).padStart(2, '0');
        const at = `${String(takenAt.getFullYear()).padStart(4, '0')}:${p(takenAt.getMonth() + 1)}:${p(takenAt.getDate())} `
            + `${p(takenAt.getHours())}:${p(takenAt.getMinutes())}:${p(takenAt.getSeconds())}`;
        exif.Exif[piexif.ExifIFD.DateTimeOriginal] = at;
        exif.Exif[piexif.ExifIFD.DateTimeDigitized] = at;
    }
    if (needsPlace) {
        exif.GPS[piexif.GPSIFD.GPSLatitudeRef] = lat < 0 ? 'S' : 'N';
        exif.GPS[piexif.GPSIFD.GPSLatitude] = piexif.GPSHelper.degToDmsRational(Math.abs(lat));
        exif.GPS[piexif.GPSIFD.GPSLongitudeRef] = lon < 0 ? 'W' : 'E';
        exif.GPS[piexif.GPSIFD.GPSLongitude] = piexif.GPSHelper.degToDmsRational(Math.abs(lon));
    }
    await fs.promises.writeFile(filePath, Buffer.from(piexif.insert(piexif.dump(exif), data), 'binary'));
    return true;
}

// ─── Working out what to import ───────────────────────────────────────────────────────────────

// zips: [{ entries }]. Answers { items, unsupported }, where an item is one file to import, however
// many folders it's in: { name, size, zip, entry, sidecar: { zip, entry } | null, clip, liveKeys }
export function planImport(zips, { imageExts, videoExts }) {
    const folders = new Map(); // folder path -> { media: [], jsons: Map(name -> { zip, entry }) }
    for (const zip of zips) {
        for (const entry of zip.entries) {
            const parts = entry.name.split(/[/\\]/);
            const name = parts.pop();
            if (!name || name.startsWith('.')) continue;
            const dir = parts.join('/');
            let folder = folders.get(dir);
            if (!folder) folders.set(dir, folder = { product: parts.slice(0, 2).join('/'), media: [], other: [], jsons: new Map() });
            const ext = extOf(name);
            if (ext === '.json') folder.jsons.set(name, { zip, entry });
            else if (imageExts.has(ext) || videoExts.has(ext)) folder.media.push({ name, zip, entry, isVideo: videoExts.has(ext) });
            else if (ext !== '.html') folder.other.push(name);
        }
    }

    // An export can have other things in it (Drive, say): only the ones with photo details are
    // Google Photos. Its folder's own name is no guide, as it's in the account's language.
    const products = new Set();
    for (const [dir, folder] of folders) {
        const index = indexSidecars(folder.jsons.keys());
        const photos = new Map(folder.media.filter(m => !m.isVideo).map(m => [stemOf(m.name).toLowerCase(), m]));
        for (const m of folder.media) m.sidecarName = findSidecar(index, m.name);
        for (const m of folder.media) {
            // A Live Photo's clip has the photo's name, and shares its .json
            const photo = m.isVideo ? photos.get(stemOf(m.name).toLowerCase()) : null;
            m.clip = !!photo;
            m.sidecarName ??= photo?.sidecarName ?? null;
            m.liveKey = `${dir}|${stemOf(m.name).toLowerCase()}`;
            if (m.sidecarName) products.add(folder.product);
        }
    }

    const items = new Map();
    const unsupported = [];
    for (const folder of folders.values()) {
        if (!products.has(folder.product)) continue;
        unsupported.push(...folder.other);
        for (const m of folder.media) {
            const key = `${m.name}|${m.entry.size}|${m.entry.crc}`;
            const sidecar = m.sidecarName ? folder.jsons.get(m.sidecarName) : null;
            const have = items.get(key);
            if (have) {
                have.liveKeys.push(m.liveKey);
                have.sidecar ??= sidecar;
                have.clip ||= m.clip;
            } else {
                items.set(key, { name: m.name, size: m.entry.size, zip: m.zip, entry: m.entry, sidecar, clip: m.clip, liveKeys: [m.liveKey] });
            }
        }
    }
    // Clips go after the photos, to be put beside them
    const all = [...items.values()];
    return { items: [...all.filter(i => !i.clip), ...all.filter(i => i.clip)], unsupported };
}

// ─── The import ───────────────────────────────────────────────────────────────────────────────

// workDir: where the zips wait, and each photo on its way into the library
// fileMedia(tempPath, filename, { hintSegments, livePhoto, photoDir, photoName, takenAt }) -> { skipped, dateDir, filedAs }
export function createTakeoutImport({ workDir, imageExts, videoExts, fileMedia, onImported, log = console.log }) {
    let upload = null; // { id, files: [{ name, size, path }], lastSeen }
    let job = null;

    const clear = () => fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 3 });

    function addLog(text, kind) {
        job.log.push({ text, kind });
        if (job.log.length > LOG_KEEP) job.log.shift();
    }

    // Google swaps out most of these, but a name Windows won't have would fail
    const safeName = name => name.replace(/[<>:"|?*\x00-\x1f]/g, '_');

    async function importItem(item, filed, signal) {
        let meta = {};
        if (item.sidecar) {
            try { meta = parseSidecar((await item.sidecar.zip.read(item.sidecar.entry)).toString('utf8')); }
            catch (err) {
                // Without it there's no telling whether the photo is one to leave out
                throw new Error(`Couldn't read its details (${err.message})`);
            }
        }
        if (meta.left) { job.left++; return addLog(`${item.name}: ${meta.left}, left out`, 'skipped'); }

        const name = safeName(item.name);
        const tmp = path.join(workDir, `item${extOf(name)}`);
        try {
            await item.zip.extract(item.entry, fs.createWriteStream(tmp), { signal });
            if (['.jpg', '.jpeg'].includes(extOf(name))) {
                await fillInJpeg(tmp, meta).catch(err => log(`[TAKEOUT] ${name}: details not written in (${err.message})`));
            }
            if (meta.takenAt) await fs.promises.utimes(tmp, meta.takenAt, meta.takenAt).catch(() => { });
            const photo = item.clip ? item.liveKeys.map(k => filed.get(k)).find(Boolean) : null;
            const r = await fileMedia(tmp, name, {
                hintSegments: item.entry.name.split(/[/\\]/).reverse(), takenAt: meta.takenAt ?? null,
                livePhoto: item.clip, photoDir: photo?.dateDir ?? null, photoName: photo?.filedAs ?? null,
            });
            if (!item.clip) for (const k of item.liveKeys) filed.set(k, r);
            if (r.skipped) job.skipped++;
            else { job.imported++; addLog(name, 'done'); }
        } finally {
            await fs.promises.rm(tmp, { force: true });
        }
    }

    async function run(files) {
        const signal = job.abort.signal;
        const zips = [];
        try {
            for (const f of files) {
                try { zips.push(await openZip(f.path)); }
                catch (err) { throw new Error(`${f.name}: ${err.message}. Download it again from Google, then try again.`); }
            }
            const { items, unsupported } = planImport(zips, { imageExts, videoExts });
            if (!items.length) throw new Error('There are no Google Photos in this export. At takeout.google.com, choose Google Photos.');
            job.total = items.length;
            job.totalBytes = items.reduce((n, i) => n + i.size, 0);
            job.unsupported = unsupported.length;
            for (const name of unsupported.slice(0, 50)) addLog(`${name}: not a kind of file AMMUI shows`, 'skipped');

            const filed = new Map(); // liveKey -> where that photo went
            for (const item of items) {
                if (signal.aborted) break;
                job.current = item.name;
                try {
                    await importItem(item, filed, signal);
                } catch (err) {
                    if (signal.aborted) break;
                    // Every other file would fail the same way
                    if (err.code === 'ENOSPC') throw new Error('The disk AMMUI is on is full');
                    job.failed++;
                    addLog(`${item.name}: ${err.message}`, 'failed');
                }
                job.done++;
                job.doneBytes += item.size;
            }
        } catch (err) {
            job.error = err.message;
        } finally {
            for (const z of zips) await z.close().catch(() => { });
            await clear().catch(err => log(`[TAKEOUT] Couldn't clear ${workDir}: ${err.message}`));
            job.running = false;
            job.current = '';
            log(`[TAKEOUT] ${job.error || (job.cancelled ? 'Stopped' : 'Finished')}: ${job.imported} imported, ${job.skipped} already there, ${job.left} left out, ${job.failed} failed`);
            if (job.imported) onImported?.();
        }
    }

    const current = id => {
        if (!upload || upload.id !== id) throw new Error('This upload has been stopped. Start it again.');
        upload.lastSeen = Date.now();
        return upload;
    };

    return {
        clear, // what a restart left behind

        // files: [{ name, size }]. Answers the id to send them under
        async begin(files) {
            if (job?.running) throw new Error('An import is already running');
            if (upload && Date.now() - upload.lastSeen < UPLOAD_IDLE) throw new Error('An export is already being sent from another page. If that page was closed, try again in two minutes.');
            if (!Array.isArray(files) || !files.length || files.length > 1000) throw new Error('Choose the zip files from Google');
            for (const f of files) {
                if (!/\.zip$/i.test(f?.name || '')) throw new Error(`${f?.name || 'That'} isn't a zip. At takeout.google.com, choose .zip as the file type.`);
                if (!Number.isSafeInteger(f.size) || f.size <= 0) throw new Error(`${f.name} is empty`);
            }
            const id = `gt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
            upload = {
                id, lastSeen: Date.now(),
                files: files.map((f, i) => ({ name: path.basename(f.name), size: f.size, path: path.join(workDir, `${i}.zip`) })),
            };
            try {
                await clear();
                await fs.promises.mkdir(workDir, { recursive: true });
                // The zips and what comes out of them are both here until the import ends
                const need = files.reduce((n, f) => n + f.size, 0) * 2 + SPARE;
                const disk = await fs.promises.statfs(workDir);
                const free = disk.bavail * disk.bsize;
                if (free < need) throw new Error(`Not enough disk space on the AMMUI computer: this needs ${gb(need)} free (twice the size of the zips), and it has ${gb(free)}`);
                for (const f of upload.files) await fs.promises.writeFile(f.path, '');
            } catch (err) {
                upload = null;
                throw err;
            }
            return id;
        },

        // One piece of a zip. Sending the same piece again is fine, so it can be retried
        async chunk(id, fileNo, offset, stream) {
            const up = current(id);
            const f = up.files[fileNo];
            if (!f || !Number.isSafeInteger(offset) || offset < 0) throw new Error('Bad request');
            let at = offset;
            const guard = new Transform({
                transform(c, _enc, cb) {
                    at += c.length;
                    up.lastSeen = Date.now();
                    cb(at > f.size ? new Error('More was sent than expected') : null, c);
                },
            });
            await pipeline(stream, guard, fs.createWriteStream(f.path, { flags: 'r+', start: offset }));
        },

        async start(id) {
            const { files } = current(id);
            for (const f of files) {
                if ((await fs.promises.stat(f.path)).size !== f.size) throw new Error(`${f.name} didn't arrive complete`);
            }
            current(id); // it may have been stopped, or started, meanwhile
            upload = null;
            job = {
                running: true, cancelled: false, abort: new AbortController(), error: '', current: '', log: [],
                total: 0, done: 0, totalBytes: 0, doneBytes: 0, imported: 0, skipped: 0, left: 0, failed: 0, unsupported: 0,
            };
            run(files);
        },

        // Stops the import, or the upload with this id
        async cancel(id) {
            if (job?.running) {
                job.cancelled = true;
                job.abort.abort();
            } else if (upload && upload.id === id) {
                upload = null;
                await clear();
            }
        },

        status() {
            if (!job) return { job: null };
            const { abort, ...shown } = job;
            return { job: shown };
        },
    };
}
