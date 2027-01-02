// exifr, with its check for HEIC files put right. Use this rather than importing exifr itself.
//
// A HEIC starts with a list of the formats it's compatible with. exifr turns down a file whose list
// makes that first box longer than 50 bytes, and newer iPhones write a longer one (52 bytes), so their
// photos came out with no date, place or camera.
import exifr from 'exifr';

const MAX_FTYP_LENGTH = 1024; // far more than any real list, but still small enough to rule out other files

for (const type of ['heic', 'avif']) {
    exifr.fileParsers.get(type).canHandle = (file, firstTwoBytes) => {
        if (firstTwoBytes !== 0 || file.getString(4, 4) !== 'ftyp') return false;
        const length = file.getUint16(2);
        if (length > MAX_FTYP_LENGTH || length > file.byteLength) return false;
        for (let offset = 16; offset + 4 <= length; offset += 4) {
            if (file.getString(offset, 4) === type) return true;
        }
        return false;
    };
}

export default exifr;
