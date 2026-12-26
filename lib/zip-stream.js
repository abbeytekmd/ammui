// Writes a zip of files on disk straight to a stream (an HTTP response), without holding it in
// memory, so a whole artist's folder can be saved from the browser. Files are stored as they are,
// not compressed: music, photos and video are compressed already, so deflating them gains
// almost nothing and costs a lot of CPU. ZIP64 is used where sizes or offsets pass 4 GB.
//
// Each file's CRC is only known once it has been read, so it goes in a data descriptor after the
// file (flag bit 3); the sizes come from stat and are in the local header as well.

import fs from 'fs';
import zlib from 'zlib';

const MAX32 = 0xFFFFFFFF; // also the marker meaning "see the ZIP64 field"
const LIMIT = MAX32;      // sizes and offsets from here up need ZIP64

function dosDateTime(date) {
    const d = date.getFullYear() < 1980 ? new Date(1980, 0, 1) : date;
    return {
        time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
        date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
}

// Writes `buf` to `out`, waiting for it to drain when it's full. Rejects if `out` closes first.
function write(out, buf) {
    if (out.destroyed) return Promise.reject(new Error('Connection closed'));
    if (out.write(buf)) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const done = err => { out.off('drain', onDrain); out.off('close', onClose); err ? reject(err) : resolve(); };
        const onDrain = () => done();
        const onClose = () => done(new Error('Connection closed'));
        out.on('drain', onDrain);
        out.on('close', onClose);
    });
}

// entries: [{ path (on disk), name (in the zip, with / between folders) }]. Writes the zip to
// `out` and leaves it open; resolves with the number of files written. A file that can't be
// read is left out rather than spoiling the whole zip.
export async function writeZip(out, entries) {
    const central = [];
    let offset = 0;

    for (const entry of entries) {
        let stat;
        try { stat = fs.statSync(entry.path); } catch (e) { continue; }
        if (!stat.isFile()) continue;

        const name = Buffer.from(entry.name, 'utf8');
        const size = stat.size;
        const big = size >= LIMIT;
        const { time, date } = dosDateTime(stat.mtime);
        const flags = 0x0008 | 0x0800; // data descriptor follows; name is UTF-8

        let extra = Buffer.alloc(0);
        if (big) {
            extra = Buffer.alloc(20);
            extra.writeUInt16LE(0x0001, 0);
            extra.writeUInt16LE(16, 2);
            extra.writeBigUInt64LE(BigInt(size), 4);
            extra.writeBigUInt64LE(BigInt(size), 12);
        }
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(big ? 45 : 20, 4);
        local.writeUInt16LE(flags, 6);
        local.writeUInt16LE(0, 8); // stored
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(0, 14); // CRC: in the data descriptor
        local.writeUInt32LE(big ? MAX32 : size, 18);
        local.writeUInt32LE(big ? MAX32 : size, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(extra.length, 28);

        const headerOffset = offset;
        await write(out, Buffer.concat([local, name, extra]));
        offset += 30 + name.length + extra.length;

        let crc = 0;
        let written = 0;
        for await (const chunk of fs.createReadStream(entry.path)) {
            crc = zlib.crc32(chunk, crc);
            written += chunk.length;
            await write(out, chunk);
        }
        // A file that changed size while being read would break the zip's offsets
        if (written !== size) throw new Error(`${entry.name} changed while being zipped`);
        offset += size;

        const descriptor = Buffer.alloc(big ? 24 : 16);
        descriptor.writeUInt32LE(0x08074b50, 0);
        descriptor.writeUInt32LE(crc >>> 0, 4);
        if (big) {
            descriptor.writeBigUInt64LE(BigInt(size), 8);
            descriptor.writeBigUInt64LE(BigInt(size), 16);
        } else {
            descriptor.writeUInt32LE(size, 8);
            descriptor.writeUInt32LE(size, 12);
        }
        await write(out, descriptor);
        offset += descriptor.length;

        central.push({ name, size, crc: crc >>> 0, time, date, flags, headerOffset });
    }

    const cdStart = offset;
    for (const e of central) {
        const bigSize = e.size >= LIMIT;
        const bigOffset = e.headerOffset >= LIMIT;
        const z64 = [];
        if (bigSize) z64.push(e.size, e.size);
        if (bigOffset) z64.push(e.headerOffset);
        let extra = Buffer.alloc(0);
        if (z64.length) {
            extra = Buffer.alloc(4 + z64.length * 8);
            extra.writeUInt16LE(0x0001, 0);
            extra.writeUInt16LE(z64.length * 8, 2);
            z64.forEach((v, i) => extra.writeBigUInt64LE(BigInt(v), 4 + i * 8));
        }
        const h = Buffer.alloc(46);
        h.writeUInt32LE(0x02014b50, 0);
        h.writeUInt16LE(z64.length ? 45 : 20, 4); // made by
        h.writeUInt16LE(z64.length ? 45 : 20, 6); // needed
        h.writeUInt16LE(e.flags, 8);
        h.writeUInt16LE(0, 10);
        h.writeUInt16LE(e.time, 12);
        h.writeUInt16LE(e.date, 14);
        h.writeUInt32LE(e.crc, 16);
        h.writeUInt32LE(bigSize ? MAX32 : e.size, 20);
        h.writeUInt32LE(bigSize ? MAX32 : e.size, 24);
        h.writeUInt16LE(e.name.length, 28);
        h.writeUInt16LE(extra.length, 30);
        h.writeUInt16LE(0, 32); // comment
        h.writeUInt16LE(0, 34); // disk
        h.writeUInt16LE(0, 36); // internal attributes
        h.writeUInt32LE(0, 38); // external attributes
        h.writeUInt32LE(bigOffset ? MAX32 : e.headerOffset, 42);
        const record = Buffer.concat([h, e.name, extra]);
        await write(out, record);
        offset += record.length;
    }
    const cdSize = offset - cdStart;

    const needZip64 = central.length >= 0xFFFF || cdStart >= LIMIT || cdSize >= LIMIT;
    if (needZip64) {
        const rec = Buffer.alloc(56);
        rec.writeUInt32LE(0x06064b50, 0);
        rec.writeBigUInt64LE(44n, 4);
        rec.writeUInt16LE(45, 12);
        rec.writeUInt16LE(45, 14);
        rec.writeUInt32LE(0, 16);
        rec.writeUInt32LE(0, 20);
        rec.writeBigUInt64LE(BigInt(central.length), 24);
        rec.writeBigUInt64LE(BigInt(central.length), 32);
        rec.writeBigUInt64LE(BigInt(cdSize), 40);
        rec.writeBigUInt64LE(BigInt(cdStart), 48);
        const locator = Buffer.alloc(20);
        locator.writeUInt32LE(0x07064b50, 0);
        locator.writeUInt32LE(0, 4);
        locator.writeBigUInt64LE(BigInt(offset), 8);
        locator.writeUInt32LE(1, 16);
        await write(out, Buffer.concat([rec, locator]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(Math.min(central.length, 0xFFFF), 8);
    end.writeUInt16LE(Math.min(central.length, 0xFFFF), 10);
    end.writeUInt32LE((cdSize >= LIMIT ? MAX32 : cdSize), 12);
    end.writeUInt32LE((cdStart >= LIMIT ? MAX32 : cdStart), 16);
    end.writeUInt16LE(0, 20);
    await write(out, end);
    return central.length;
}
