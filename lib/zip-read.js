// Reads zips too big to hold in memory (a Google Takeout part can be 50 GB): the list of what's in
// one, then any file in it as a stream. ZIP64 is understood. See lib/zip-stream.js for writing them.

import fs from 'fs';
import zlib from 'zlib';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';

const MAX32 = 0xFFFFFFFF;

async function readAt(fh, position, length) {
    const buf = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
        const { bytesRead } = await fh.read(buf, got, length - got, position + got);
        if (!bytesRead) throw new Error('The zip is incomplete');
        got += bytesRead;
    }
    return buf;
}

// Opens a zip: { entries: [{ name, size, packedSize, crc, method, encrypted, offset }], extract, read, close }
export async function openZip(zipPath) {
    const fh = await fs.promises.open(zipPath, 'r');
    try {
        const entries = await listEntries(fh);

        // A file's bytes, unpacked and checked, into `out` (a writable stream)
        const extract = async (entry, out, { signal } = {}) => {
            if (entry.encrypted) throw new Error('It is encrypted');
            if (entry.method !== 0 && entry.method !== 8) throw new Error(`It is packed in a way that isn't supported (${entry.method})`);
            const local = await readAt(fh, entry.offset, 30);
            if (local.readUInt32LE(0) !== 0x04034b50) throw new Error('The zip is damaged');
            const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
            let crc = 0, size = 0;
            const check = new Transform({
                transform(chunk, _enc, cb) {
                    crc = zlib.crc32(chunk, crc);
                    size += chunk.length;
                    // Never more than the zip said, whatever it unpacks to
                    cb(size > entry.size ? new Error('The zip is damaged') : null, chunk);
                },
                flush(cb) {
                    cb(size !== entry.size || (crc >>> 0) !== entry.crc ? new Error('It is damaged in the zip') : null);
                },
            });
            if (!entry.packedSize) return pipeline(async function* () { }, check, out, { signal });
            const src = fs.createReadStream(zipPath, { start, end: start + entry.packedSize - 1 });
            return entry.method === 8
                ? pipeline(src, zlib.createInflateRaw(), check, out, { signal })
                : pipeline(src, check, out, { signal });
        };

        // A small file's bytes
        const read = async (entry, maxSize = 1024 * 1024) => {
            if (entry.size > maxSize) throw new Error('It is too big');
            const chunks = [];
            await extract(entry, new Transform({ transform(c, _e, cb) { chunks.push(c); cb(); } }).resume());
            return Buffer.concat(chunks);
        };

        return { entries, extract, read, close: () => fh.close() };
    } catch (err) {
        await fh.close();
        throw err;
    }
}

async function listEntries(fh) {
    const { size: fileSize } = await fh.stat();
    // The end record is the last thing in the file, bar a comment of up to 64K
    const tailSize = Math.min(fileSize, 22 + 0xFFFF);
    const tail = await readAt(fh, fileSize - tailSize, tailSize);
    let end = tailSize - 22;
    while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw new Error('It is not a complete zip file');

    let count = tail.readUInt16LE(end + 10);
    let cdSize = tail.readUInt32LE(end + 12);
    let cdStart = tail.readUInt32LE(end + 16);
    const locatorAt = fileSize - tailSize + end - 20;
    if (locatorAt >= 0) {
        const locator = await readAt(fh, locatorAt, 20);
        if (locator.readUInt32LE(0) === 0x07064b50) {
            const rec = await readAt(fh, Number(locator.readBigUInt64LE(8)), 56);
            if (rec.readUInt32LE(0) !== 0x06064b50) throw new Error('The zip is damaged');
            count = Number(rec.readBigUInt64LE(32));
            cdSize = Number(rec.readBigUInt64LE(40));
            cdStart = Number(rec.readBigUInt64LE(48));
        }
    }
    if (cdStart + cdSize > fileSize) throw new Error('It is not a complete zip file');

    const cd = await readAt(fh, cdStart, cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
        if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip is damaged');
        const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), commentLen = cd.readUInt16LE(p + 32);
        const entry = {
            name: cd.toString('utf8', p + 46, p + 46 + nameLen),
            encrypted: !!(cd.readUInt16LE(p + 8) & 1),
            method: cd.readUInt16LE(p + 10),
            crc: cd.readUInt32LE(p + 16),
            packedSize: cd.readUInt32LE(p + 20),
            size: cd.readUInt32LE(p + 24),
            offset: cd.readUInt32LE(p + 42),
        };
        // Whichever of these didn't fit in 32 bits are in the ZIP64 field, in this order
        const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
        for (let x = 0; x + 4 <= extra.length;) {
            const len = extra.readUInt16LE(x + 2);
            if (extra.readUInt16LE(x) === 0x0001) {
                let q = x + 4;
                for (const key of ['size', 'packedSize', 'offset']) {
                    if (entry[key] === MAX32 && q + 8 <= x + 4 + len) { entry[key] = Number(extra.readBigUInt64LE(q)); q += 8; }
                }
            }
            x += 4 + len;
        }
        if (!entry.name.endsWith('/')) entries.push(entry);
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}
