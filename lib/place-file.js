// Puts a photo or video into its library folder without losing one that only shares a name with
// another: phones number their photos IMG_0001 to IMG_9999, so two phones (or one that has gone
// round again) can have different photos of the same name in the same month.
//
// The same file already there is skipped. A different one of that name is filed as name_1, name_2...

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const MAX_TRIES = 10000;
const stemOf = name => path.basename(name, path.extname(name)).toLowerCase();

async function hashFile(filePath) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex');
}

async function sameFile(a, b) {
    const [sa, sb] = await Promise.all([fs.promises.stat(a), fs.promises.stat(b)]);
    if (sa.size !== sb.size) return false;
    const [ha, hb] = await Promise.all([hashFile(a), hashFile(b)]);
    return ha === hb;
}

// place(finalPath) moves or copies src there. It's called with nothing awaited since finalPath was
// seen to be free, so a move made straight away can't land on another import's file.
// `joins(name)`: files whose name (without extension) a renamed file may share. By default none, so
// that a photo doesn't take on another's Live Photo clip, or a clip another's photo.
// Answers { name, skipped }: the name it has in dir, whether put there now or already there.
export async function placeFile(src, dir, filename, place, { joins = () => false } = {}) {
    const ext = path.extname(filename);
    const base = path.basename(filename, ext);
    for (let i = 0; i < MAX_TRIES; i++) {
        const name = i ? `${base}_${i}${ext}` : filename;
        const finalPath = path.join(dir, name);
        if (fs.existsSync(finalPath)) {
            if (await sameFile(src, finalPath)) return { name, skipped: true };
            continue;
        }
        if (i && fs.readdirSync(dir).some(f => stemOf(f) === stemOf(name) && !joins(f))) continue;
        await place(finalPath);
        return { name, skipped: false };
    }
    throw new Error(`Could not find a free name for ${filename}`);
}
