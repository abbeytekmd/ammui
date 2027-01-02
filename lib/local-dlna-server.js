import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { Server } from 'node-ssdp';
import { fileURLToPath } from 'url';
import { xmlEscape } from './upnp.js';
import xml2js from 'xml2js';
import { parseFile } from 'music-metadata';
import sizeOf from 'image-size';
import exifr from './exif.js';

const isPkg = typeof process.pkg !== 'undefined';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = isPkg 
  ? path.join(path.dirname(process.execPath), 'local')
  : path.join(__dirname, '..', 'local');

let lastLoggedLocalIp = null;
// os.networkInterfaces() takes milliseconds on Windows and this is called per item when lists
// of the library's URLs are built (see fromStoredUrl in media-key.js), so the answer is reused
// briefly; an address change is still picked up within LOCAL_IP_TTL_MS.
const LOCAL_IP_TTL_MS = 10 * 1000;
let cachedLocalIp = null;
let cachedLocalIpAt = 0;

export function getLocalIp() {
  if (cachedLocalIp && Date.now() - cachedLocalIpAt < LOCAL_IP_TTL_MS) return cachedLocalIp;
  const interfaces = os.networkInterfaces();
  const withMac = [];
  const withoutMac = [];

  for (const devName in interfaces) {
    const iface = interfaces[devName];
    for (const alias of iface) {
      if ((alias.family === 'IPv4' || alias.family === 4) && !alias.internal) {
        // Prefer interfaces with a real MAC address (physical/ethernet/wifi)
        // but don't exclude interfaces without one (tun/tap/WireGuard)
        if (alias.mac && alias.mac !== '00:00:00:00:00:00') {
          withMac.push(alias.address);
        } else {
          withoutMac.push(alias.address);
        }
      }
    }
  }

  const preferred = withMac.length > 0 ? withMac : withoutMac;
  const result = preferred[0] || '127.0.0.1';
  // Called on every Browse; only worth logging when the address actually changes
  if (result !== lastLoggedLocalIp) {
    console.log(`[DEBUG] getLocalIp detected: ${result}`);
    lastLoggedLocalIp = result;
  }
  // Not while the network isn't up yet, so a real address is noticed as soon as it appears
  if (result !== '127.0.0.1') {
    cachedLocalIp = result;
    cachedLocalIpAt = Date.now();
  }
  return result;
}

const ART_NAMES = ['folder', 'cover', 'album', 'artwork'];
const ART_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];
const AUDIO_EXTS = ['.mp3', '.wav', '.flac', '.m4a', '.aac'];
// Anything that makes a folder an album, including formats not served as DLNA tracks.
const ALBUM_AUDIO_EXTS = [...AUDIO_EXTS, '.ogg', '.opus', '.wma', '.aiff', '.alac'];
// (.heic and .heif are sent as JPEG: see "HEIC photos" in server.js)
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.heic', '.heif'];

// Reading track tags and durations and photo headers is what makes a browse slow, so the
// results are kept per file, by path, until the file's modification time or size changes.
const fileInfoCache = new Map();
async function cachedFileInfo(filePath, read) {
  let stats;
  try { stats = await fs.promises.stat(filePath); } catch (err) { return read(filePath, null); }
  const hit = fileInfoCache.get(filePath);
  if (hit && hit.mtimeMs === stats.mtimeMs && hit.size === stats.size) return hit.info;
  const info = await read(filePath, stats);
  fileInfoCache.set(filePath, { mtimeMs: stats.mtimeMs, size: stats.size, info });
  return info;
}

// A track's tags, with its duration as H:MM:SS, or { error } if the file can't be parsed.
async function readTrackTags(filePath) {
  try {
    const tags = await parseFile(filePath, { duration: true, skipCovers: true });
    const c = tags.common || {};
    let duration = '';
    if (tags.format && tags.format.duration) {
      const totalSeconds = Math.floor(tags.format.duration);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      duration = `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
    return {
      title: c.title || '',
      artist: c.artist || c.albumartist || '',
      albumArtist: c.albumartist || '',
      album: c.album || '',
      genre: c.genre ? c.genre.join(', ') : '',
      year: c.year ? String(c.year) : '',
      trackNumber: c.track?.no || 0,
      duration
    };
  } catch (err) {
    return { error: err.message };
  }
}

// A photo's dimensions (from its header: the start of the file, not all of it), size and
// EXIF capture date as YYYY-MM-DD.
const PHOTO_HEADER_BYTES = 256 * 1024;
async function readPhotoInfo(filePath, stats) {
  let resolution = '';
  try {
    const fh = await fs.promises.open(filePath, 'r');
    let header;
    try {
      const { bytesRead, buffer } = await fh.read(Buffer.alloc(PHOTO_HEADER_BYTES), 0, PHOTO_HEADER_BYTES, 0);
      header = buffer.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
    let dimensions;
    try {
      dimensions = sizeOf(header);
    } catch (err) {
      dimensions = sizeOf(await fs.promises.readFile(filePath));   // a header bigger than that
    }
    resolution = `${dimensions.width}x${dimensions.height}`;
  } catch (err) {
    console.warn(`[DLNA] Failed to get image dimensions for ${path.basename(filePath)}:`, err.message);
  }

  // Read EXIF/metadata date so that Day mode can filter by it
  let year = '';
  try {
    const exif = await exifr.parse(filePath, { pick: ['DateTimeOriginal', 'CreateDate'] });
    const dt = exif?.DateTimeOriginal || exif?.CreateDate;
    if (dt instanceof Date && !isNaN(dt.getTime())) {
      // Format as YYYY-MM-DD so getImageDate() can parse it. EXIF dates
      // carry no timezone and exifr returns them as local time, so read
      // back the local components — toISOString() would shift the day in
      // any UTC+ timezone when the time is near midnight.
      const p = n => String(n).padStart(2, '0');
      year = `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
    }
  } catch (err) {
    // No EXIF — not an error, many images lack it
  }
  return { resolution, size: stats ? stats.size : 0, year };
}

// Runs fn over items, at most `limit` at a time.
async function forEachLimit(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// The album folder's cover file (folder/cover/album/artwork .jpg/.png/...), if any.
export function findArtSidecar(entries) {
  return entries.find(name => {
    const ext = path.extname(name);
    return ART_EXTS.includes(ext.toLowerCase()) && ART_NAMES.includes(path.basename(name, ext).toLowerCase());
  });
}

// Album covers are listed to other instances as "albumart~<Artist>~<Album>" rather than
// their on-disk name (folder.jpg, cover.jpg, ...), so an importing instance can tell the
// image is a cover and which album folder it belongs in, instead of filing it as a photo.
// "~" rather than "." as the separator because artist/album names often contain dots.
const ALBUM_ART_PREFIX = 'albumart~';

export function albumArtName(artist, album) {
  return `${ALBUM_ART_PREFIX}${artist}~${album}`;
}

// { artist, album } for a name (with or without extension) in the albumArtName format, else null.
export function parseAlbumArtName(name) {
  if (!name) return null;
  const ext = path.extname(name);
  const base = ART_EXTS.includes(ext.toLowerCase()) ? name.slice(0, -ext.length) : name;
  if (!base.toLowerCase().startsWith(ALBUM_ART_PREFIX)) return null;
  const rest = base.slice(ALBUM_ART_PREFIX.length);
  const sep = rest.indexOf('~');
  if (sep <= 0 || sep === rest.length - 1) return null;
  return { artist: rest.slice(0, sep), album: rest.slice(sep + 1) };
}

// A blank stand-in rather than real art — e.g. the 1x1 spacer.gif Discogs gives as the
// cover of a release with no picture. Never worth saving or showing as a cover.
export function isPlaceholderImage(data) {
  if (!data || data.length < 200) return true;
  try {
    const { width, height } = sizeOf(Buffer.from(data));
    return width <= 1 || height <= 1;
  } catch {
    return false; // unrecognised format — give it the benefit of the doubt
  }
}

function extForContentType(contentType) {
  if (!contentType) return '.jpg';
  if (contentType.includes('png')) return '.png';
  if (contentType.includes('webp')) return '.webp';
  return '.jpg';
}

// The album folder holding a local-library track URI ("…/local-files/Artist/Album/01.mp3"),
// as { dir, relDir }, or null if the URI isn't a track in this library.
export function localDirForUri(uri) {
  if (!uri) return null;
  const marker = '/local-files/';
  let pathname = uri;
  try { pathname = new URL(uri).pathname; } catch { pathname = uri.split('?')[0]; }
  const idx = pathname.indexOf(marker);
  if (idx === -1) return null;
  let rel;
  try { rel = decodeURIComponent(pathname.slice(idx + marker.length)); } catch { return null; }
  const root = path.resolve(ROOT_DIR);
  const dir = path.dirname(path.resolve(root, rel));
  if (dir !== root && !dir.startsWith(root + path.sep)) return null;
  if (!fs.existsSync(dir)) return null;
  return { dir, relDir: path.relative(root, dir).split(path.sep).join('/') || '0' };
}

// Folder art URL, versioned by the cover file's mtime so browsers drop their cached
// copy as soon as the cover is replaced.
export function folderArtUrl(relDir, dir, baseUrl = '') {
  let version = '';
  try {
    const sidecar = findArtSidecar(fs.readdirSync(dir));
    if (sidecar) version = `&v=${Math.floor(fs.statSync(path.join(dir, sidecar)).mtimeMs)}`;
  } catch { /* unreadable — leave unversioned */ }
  return `${baseUrl}/api/art/folder?path=${encodeURIComponent(relDir)}${version}`;
}

// Makes this image the album's cover. Existing cover files are replaced (keeping their
// names, so other DLNA clients / file browsers that look for e.g. folder.jpg see the
// new art too); with none, it's saved as cover<ext>. Returns the saved path or null.
export function writeFolderArt(dir, data, contentType) {
  if (isPlaceholderImage(data)) {
    console.warn(`[ART] Not saving a blank placeholder image as the cover of ${dir}`);
    return null;
  }
  const ext = extForContentType(contentType);
  const existing = fs.readdirSync(dir).filter(name => findArtSidecar([name]));
  const targets = existing.length ? existing : [`cover${ext}`];
  let saved = null;
  for (const name of targets) {
    const oldExt = path.extname(name);
    // Same image type (e.g. Folder.JPG / cover.jpeg for a jpeg) — overwrite in place;
    // otherwise write <name><ext> and remove the old file.
    const sameType = extForContentType(`image/${oldExt.slice(1).toLowerCase()}`) === ext;
    const newName = sameType ? name : `${path.basename(name, oldExt)}${ext}`;
    const savedPath = path.join(dir, newName);
    try {
      fs.writeFileSync(savedPath, data);
      if (newName !== name) fs.unlinkSync(path.join(dir, name));
      saved = saved || savedPath;
    } catch (err) {
      console.warn(`[ART] Could not save art to ${savedPath}:`, err.message);
    }
  }
  return saved;
}

// Album art for a local folder: the cover file if there is one; otherwise the first
// track's embedded picture, art already cached for its artist/album, or a Discogs lookup
// — saved into the folder as a real cover file so every view (folder browser, player)
// shows the same image and the lookup only happens once. Returns { path } for the cover
// file, { data, contentType } if it couldn't be saved, or null if nothing was found.
export async function resolveFolderArt(dir, { findDiscogsArtUrl, getCachedArt } = {}) {
  const entries = fs.readdirSync(dir);
  const sidecar = findArtSidecar(entries);
  if (sidecar) return { path: path.join(dir, sidecar) };

  const firstAudio = entries
    .filter(name => AUDIO_EXTS.includes(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))[0];
  // Not an album (e.g. a pictures/videos year/month folder): nothing to look up, and its
  // folder names ("2026", "10") would only send Discogs on a meaningless search.
  if (!entries.some(name => ALBUM_AUDIO_EXTS.includes(path.extname(name).toLowerCase()))) return null;

  let data = null;
  let contentType = null;
  let tags = null;

  if (firstAudio) {
    tags = await parseFile(path.join(dir, firstAudio), { duration: false });
    const pic = tags.common?.picture?.[0];
    if (pic) {
      data = Buffer.from(pic.data);
      contentType = pic.format || 'image/jpeg';
    }
  }

  const folderArtist = path.basename(path.dirname(dir));
  const artist = tags?.common?.artist || '';
  const albumArtist = tags?.common?.albumartist || '';
  const album = tags?.common?.album || path.basename(dir);

  if (!data && getCachedArt) {
    const cached = getCachedArt(artist || albumArtist || folderArtist, album);
    if (cached && !isPlaceholderImage(cached.data)) {
      data = cached.data;
      contentType = cached.content_type;
    }
  }

  if (!data && findDiscogsArtUrl) {
    try {
      let coverUrl = await findDiscogsArtUrl(artist || albumArtist || folderArtist, album, [], albumArtist);
      if (!coverUrl && folderArtist && folderArtist !== artist && folderArtist !== albumArtist) {
        coverUrl = await findDiscogsArtUrl(folderArtist, album);
      }
      if (coverUrl) {
        const response = await fetch(coverUrl, { signal: AbortSignal.timeout(15000) });
        if (response.ok) {
          contentType = response.headers.get('content-type') || 'image/jpeg';
          data = Buffer.from(await response.arrayBuffer());
          if (isPlaceholderImage(data)) data = null;
        }
      }
    } catch (err) {
      console.warn(`[ART] Discogs lookup failed for "${artist}" / "${album}":`, err.message);
    }
  }

  if (!data) return null;
  const savedPath = writeFolderArt(dir, data, contentType);
  return savedPath ? { path: savedPath } : { data, contentType };
}

export const SERVER_UDN = 'uuid:ammui-local-media-server';
let currentDeviceName = 'AMMUI Media Library';

export function updateLocalDlnaName(deviceName) {
  if (deviceName) currentDeviceName = `${deviceName} Media Library`;
}

export function setupLocalDlna(app, port, deviceName, options = {}) {
  if (deviceName) currentDeviceName = `${deviceName} Media Library`;
  const { findDiscogsArtUrl, getCachedArt } = options;
  // Advertised identity; unique per install so several servers can see each other
  const udn = options.udn || SERVER_UDN;

  // 1. Description XML
  app.get('/dlna/description.xml', (_req, res) => {
    const xml = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion>
    <major>1</major>
    <minor>0</minor>
  </specVersion>
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>
    <friendlyName>${currentDeviceName}</friendlyName>
    <manufacturer>AMMUI</manufacturer>
    <manufacturerURL>https://github.com/abbeytekmd/ammui</manufacturerURL>
    <modelDescription>AMMUI Local DLNA Server</modelDescription>
    <modelName>AMMUI-MS-1</modelName>
    <modelURL>https://github.com/abbeytekmd/ammui</modelURL>
    <UDN>${udn}</UDN>
    <iconList>
      <icon>
        <mimetype>image/png</mimetype>
        <width>600</width>
        <height>600</height>
        <depth>24</depth>
        <url>/amm-icon.png</url>
      </icon>
    </iconList>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId>
        <SCPDURL>/dlna/ContentDirectory.xml</SCPDURL>
        <controlURL>/dlna/ContentDirectory/control</controlURL>
        <eventSubURL>/dlna/ContentDirectory/event</eventSubURL>
      </service>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId>
        <SCPDURL>/dlna/ConnectionManager.xml</SCPDURL>
        <controlURL>/dlna/ConnectionManager/control</controlURL>
        <eventSubURL>/dlna/ConnectionManager/event</eventSubURL>
      </service>
    </serviceList>
  </device>
</root>`;
    res.set('Content-Type', 'text/xml').send(xml);
  });

  // 2. Service Definitions (SCPD)
  app.get('/dlna/ContentDirectory.xml', (_req, res) => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<scpd xmlns="urn:schemas-upnp-org:service-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  <actionList>
    <action>
      <name>Browse</name>
      <argumentList>
        <argument><name>ObjectID</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_ObjectID</relatedStateVariable></argument>
        <argument><name>BrowseFlag</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_BrowseFlag</relatedStateVariable></argument>
        <argument><name>Filter</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Filter</relatedStateVariable></argument>
        <argument><name>StartingIndex</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Index</relatedStateVariable></argument>
        <argument><name>RequestedCount</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>
        <argument><name>SortCriteria</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_SortCriteria</relatedStateVariable></argument>
        <argument><name>Result</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Result</relatedStateVariable></argument>
        <argument><name>NumberReturned</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>
        <argument><name>TotalMatches</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>
        <argument><name>UpdateID</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_UpdateID</relatedStateVariable></argument>
      </argumentList>
    </action>
    <action><name>GetSystemUpdateID</name><argumentList><argument><name>Id</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_UpdateID</relatedStateVariable></argument></argumentList></action>
  </actionList>
  <serviceStateTable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_ObjectID</name><dataType>string</dataType></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_BrowseFlag</name><dataType>string</dataType><allowedValueList><allowedValue>BrowseMetadata</allowedValue><allowedValue>BrowseDirectChildren</allowedValue></allowedValueList></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Filter</name><dataType>string</dataType></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Index</name><dataType>ui4</dataType></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Count</name><dataType>ui4</dataType></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_SortCriteria</name><dataType>string</dataType></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Result</name><dataType>string</dataType></stateVariable>
    <stateVariable sendEvents="no"><name>A_ARG_TYPE_UpdateID</name><dataType>ui4</dataType></stateVariable>
  </serviceStateTable>
</scpd>`;
    res.set('Content-Type', 'text/xml').send(xml);
  });

  app.get('/dlna/ConnectionManager.xml', (_req, res) => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<scpd xmlns="urn:schemas-upnp-org:service-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  <actionList>
    <action><name>GetProtocolInfo</name><argumentList><argument><name>Source</name><direction>out</direction><relatedStateVariable>SourceProtocolInfo</relatedStateVariable></argument><argument><name>Sink</name><direction>out</direction><relatedStateVariable>SinkProtocolInfo</relatedStateVariable></argument></argumentList></action>
  </actionList>
  <serviceStateTable>
    <stateVariable sendEvents="yes"><name>SourceProtocolInfo</name><dataType>string</dataType></stateVariable>
    <stateVariable sendEvents="yes"><name>SinkProtocolInfo</name><dataType>string</dataType></stateVariable>
  </serviceStateTable>
</scpd>`;
    res.set('Content-Type', 'text/xml').send(xml);
  });

  // 3. Control Handlers (SOAP)
  app.post('/dlna/ContentDirectory/control', express.text({ type: 'text/xml' }), async (req, res) => {
    const soapAction = req.headers.soapaction || '';
    const actionMatch = soapAction.match(/#([^"]+)/);
    const action = actionMatch ? actionMatch[1] : '';

    const parser = new xml2js.Parser({ explicitArray: false, tagNameProcessors: [xml2js.processors.stripPrefix] });
    const soapRequest = await parser.parseStringPromise(req.body);
    const args = soapRequest.Envelope.Body[action];

    if (action === 'Browse') {
      // Determine baseUrl dynamically — if the request came via loopback, use the real LAN IP
      // so that renderers on the network can actually reach the file URIs.
      const rawHost = req.headers.host || `${getLocalIp()}:${port}`;
      const requestHostname = rawHost.split(':')[0];
      const isLoopback = requestHostname === '127.0.0.1' || requestHostname === 'localhost' || requestHostname === '::1';
      const requestHost = isLoopback ? `${getLocalIp()}:${port}` : rawHost;
      const dynamicBaseUrl = `http://${requestHost}`;
      // The app's own library walks (day/recent/fav modes) browse over loopback hundreds of
      // times a second; only log browses from real network clients.
      if (!isLoopback) console.log(`[DEBUG] SOAP Browse incoming from ${req.ip}, using baseUrl=${dynamicBaseUrl}`);

      const result = await handleBrowse(args, dynamicBaseUrl);
      const resp = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:BrowseResponse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1">
      <Result>${xmlEscape(result.didl)}</Result>
      <NumberReturned>${result.count}</NumberReturned>
      <TotalMatches>${result.total}</TotalMatches>
      <UpdateID>0</UpdateID>
    </u:BrowseResponse>
  </s:Body>
</s:Envelope>`;
      res.set('Content-Type', 'text/xml; charset="utf-8"').send(resp);
    } else if (action === 'GetSystemUpdateID') {
      const resp = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:GetSystemUpdateIDResponse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><Id>0</Id></u:GetSystemUpdateIDResponse>
  </s:Body>
</s:Envelope>`;
      res.set('Content-Type', 'text/xml; charset="utf-8"').send(resp);
    } else {
      res.status(404).send('Action not found');
    }
  });

  app.post('/dlna/ConnectionManager/control', (_req, res) => {
    const resp = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:GetProtocolInfoResponse xmlns:u="urn:schemas-upnp-org:service:ConnectionManager:1">
      <Source>http-get:*:audio/mpeg:*,http-get:*:audio/wav:*,http-get:*:audio/flac:*,http-get:*:audio/x-flac:*</Source>
      <Sink></Sink>
    </u:GetProtocolInfoResponse>
  </s:Body>
</s:Envelope>`;
    res.set('Content-Type', 'text/xml; charset="utf-8"').send(resp);
  });

  // 4. File Serving
  app.use('/local-files', (req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Range');
    res.set('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  }, express.static(ROOT_DIR));

  // Folder (album) art — see resolveFolderArt. Requested lazily per-row by the
  // browser UI, and by the player for local tracks so both always show the same cover.
  app.get('/api/art/folder', async (req, res) => {
    const folderId = req.query.path;
    if (!folderId) return res.status(400).end();

    try {
      const relativePath = folderId === '0' ? '.' : folderId;
      const fullPath = path.resolve(ROOT_DIR, relativePath);
      if (!fullPath.startsWith(path.resolve(ROOT_DIR))) return res.status(400).end();
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isDirectory()) return res.status(404).end();

      const art = await resolveFolderArt(fullPath, { findDiscogsArtUrl, getCachedArt });
      if (!art) return res.status(404).end();

      // Versioned URLs (?v=<cover mtime>) change whenever the cover does, so they can be
      // cached; unversioned ones must revalidate or a replaced cover would linger.
      res.set('Cache-Control', req.query.v ? 'public, max-age=86400' : 'no-cache');
      if (art.path) return res.sendFile(art.path);
      res.set('Content-Type', art.contentType || 'image/jpeg');
      return res.send(art.data);
    } catch (err) {
      console.warn(`[ART] Folder art lookup failed for ${folderId}:`, err.message);
      return res.status(404).end();
    }
  });

  // 5. SSDP Advertisement — retry until a real LAN IP is available (handles slow network on boot)
  let activeSsdpServer = null;

  function startSsdp() {
    const ip = getLocalIp();
    if (ip === '127.0.0.1') {
      console.log('[DLNA] Network not ready, retrying SSDP in 5s...');
      setTimeout(startSsdp, 5000);
      return;
    }
    const ssdpServer = new Server({
      location: `http://${ip}:${port}/dlna/description.xml`,
      udn,
      allowWildcards: true
    });
    ssdpServer.addUSN('upnp:rootdevice');
    ssdpServer.addUSN('urn:schemas-upnp-org:device:MediaServer:1');
    ssdpServer.addUSN('urn:schemas-upnp-org:service:ContentDirectory:1');
    ssdpServer.addUSN('urn:schemas-upnp-org:service:ConnectionManager:1');
    ssdpServer.start();
    activeSsdpServer = ssdpServer;
    console.log(`Local DLNA Media Server started at ${ip}:${port}`);
  }

  // Graceful stop
  process.on('SIGINT', () => {
    console.log('Stopping local SSDP server...');
    if (activeSsdpServer) activeSsdpServer.stop();
  });

  // Leave and rejoin the network so control points fetch the description (and new name) again
  function readvertise() {
    if (!activeSsdpServer) return;
    activeSsdpServer.stop();
    activeSsdpServer = null;
    startSsdp();
  }

  // Advertising waits for the caller, so the server isn't announced before it has a name
  return { startAdvertising: startSsdp, readvertise };
}

// Some control points send arguments as plain strings, but others attach XML
// attributes (e.g. xmlns) to the element, which makes xml2js parse it as
// { _: value, $: {...} } instead of a string — normalize either shape here.
function soapArgToString(value, fallback) {
  if (Array.isArray(value)) value = value[0];
  if (value && typeof value === 'object') value = value._;
  if (value === undefined || value === null || value === '') return fallback;
  return String(value);
}

async function handleBrowse(args, baseUrl) {
  const objectId = soapArgToString(args.ObjectID, '0').replace(/\\/g, '/');
  const browseFlag = soapArgToString(args.BrowseFlag, 'BrowseDirectChildren');

  let result = { didl: '', count: 0, total: 0 };
  let items = [];

  if (browseFlag === 'BrowseMetadata') {
    const title = objectId === '0' ? currentDeviceName : path.basename(objectId);
    items.push({
      id: objectId,
      parentID: objectId === '0' ? '-1' : path.dirname(objectId).replace(/\\/g, '/'),
      title: title,
      class: 'object.container.storageFolder',
      isContainer: true
    });
  } else {
    items = await listLibraryChildren(objectId, baseUrl);
  }

  result.count = items.length;
  result.total = items.length;
  result.didl = itemsToDidl(items);
  return result;
}

// The library folder `objectId` ('0' for the top) as DLNA items: tracks with their tags, photos
// with their size and date, videos, and subfolders (album folders with an art URL). URLs start
// with `baseUrl`. `include(dirent)`, if given, picks which entries are listed (the peer link
// passes one that leaves out what isn't shared).
export async function listLibraryChildren(objectId, baseUrl, { include } = {}) {
  const items = [];
  {
    const relativePath = objectId === '0' ? '.' : objectId;
    const fullPath = path.resolve(ROOT_DIR, relativePath);

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
      let files = fs.readdirSync(fullPath, { withFileTypes: true });
      if (include) files = files.filter(include);
      // In an album folder (Artist/Album holding tracks), the cover file is listed under
      // its portable albumArtName so it can be put back in the right album on import.
      const isAlbumDir = objectId !== '0' && objectId.includes('/') &&
        files.some(f => f.isFile() && AUDIO_EXTS.includes(path.extname(f.name).toLowerCase()));

      // Read the tracks' tags and the photos' headers a few files at a time, into the cache
      // that the loop below then builds the reply from, in order.
      await forEachLimit(files.filter(f => f.isFile()), 4, async (file) => {
        const ext = path.extname(file.name).toLowerCase();
        const filePath = path.join(fullPath, file.name);
        if (AUDIO_EXTS.includes(ext)) await cachedFileInfo(filePath, readTrackTags);
        else if (IMAGE_EXTS.includes(ext)) await cachedFileInfo(filePath, readPhotoInfo);
      });

      // An album folder's year, from its first track's tags, so the browser can list an
      // artist's albums oldest first.
      const albumYears = new Map();
      await forEachLimit(files.filter(f => f.isDirectory()), 4, async (dir) => {
        try {
          const subDirPath = path.join(fullPath, dir.name);
          const firstAudio = fs.readdirSync(subDirPath)
            .filter(name => AUDIO_EXTS.includes(path.extname(name).toLowerCase()))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))[0];
          if (!firstAudio) return;
          const tags = await cachedFileInfo(path.join(subDirPath, firstAudio), readTrackTags);
          if (!tags.error && tags.year) albumYears.set(dir.name, tags.year);
        } catch (err) {
          // Unreadable subfolder — no year
        }
      });

      for (const file of files) {
        // Ensure the ID always uses forward slashes for DLNA compatibility
        const itemPath = (objectId === '0' ? '' : objectId + '/') + file.name;

        if (file.isDirectory()) {
          const folderItem = {
            id: itemPath,
            parentID: objectId,
            title: file.name,
            class: 'object.container.storageFolder',
            isContainer: true,
            year: albumYears.get(file.name) || ''
          };

          // If this folder directly holds tracks (i.e. it's an album, not just a
          // category folder of subfolders), point it at the art lookup endpoint —
          // that finds a cover file or an embedded tag lazily, only when the row
          // is actually rendered.
          try {
            const subDirPath = path.join(fullPath, file.name);
            const subEntries = fs.readdirSync(subDirPath);
            const hasAudio = subEntries.some(name => AUDIO_EXTS.includes(path.extname(name).toLowerCase()));
            if (hasAudio) {
              folderItem.albumArtUrl = folderArtUrl(itemPath, subDirPath, baseUrl);
            }
          } catch (err) {
            // Unreadable subfolder (permissions, etc.) — just skip art detection
          }

          items.push(folderItem);
        } else if (file.isFile()) {
          const ext = path.extname(file.name).toLowerCase();
          if (['.mp3', '.wav', '.flac', '.m4a', '.aac'].includes(ext)) {
            const mimeTypes = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac' };
          const mime = mimeTypes[ext] || 'audio/mpeg';
            const filePath = path.join(fullPath, file.name);

            // Read metadata from the file
            let metadata = {
              title: file.name.replace(ext, ''),
              artist: '',
              albumArtist: '',
              album: '',
              genre: '',
              year: '',
              trackNumber: 0,
              duration: ''
            };

            const tags = await cachedFileInfo(filePath, readTrackTags);
            if (!tags.error) {
              metadata = { ...tags, title: tags.title || metadata.title };

              // Fallback to folder names if tags are empty
              if (!metadata.artist || metadata.artist.length === 0) {
                const albumDir = path.dirname(filePath);
                const artistDir = path.dirname(albumDir);
                const folderArtist = path.basename(artistDir);
                // Only use if it's not the root 'local' dir
                if (folderArtist !== 'local' && folderArtist !== '.') {
                  metadata.artist = folderArtist;
                  console.log(`[DLNA] Artist fallback to folder for ${file.name}: ${metadata.artist}`);
                }
              }
              if (!metadata.album || metadata.album.length === 0) {
                const albumDir = path.dirname(filePath);
                const folderAlbum = path.basename(albumDir);
                if (folderAlbum !== 'local' && folderAlbum !== '.') {
                  metadata.album = folderAlbum;
                  console.log(`[DLNA] Album fallback to folder for ${file.name}: ${metadata.album}`);
                }
              }
            } else {
              console.warn(`[DLNA] Failed to read metadata for ${file.name}:`, tags.error);

              // Even if parse fails, try folder fallbacks
              const albumDir = path.dirname(filePath);
              const folderAlbum = path.basename(albumDir);
              const artistDir = path.dirname(albumDir);
              const folderArtist = path.basename(artistDir);

              if (folderAlbum !== 'local' && folderAlbum !== '.') metadata.album = folderAlbum;
              if (folderArtist !== 'local' && folderArtist !== '.') metadata.artist = folderArtist;
            }

            // No Album Artist tag: assume Artist/Album/track and use the folder two above
            if (!metadata.albumArtist) {
              const parts = itemPath.split('/');
              if (parts.length >= 3) metadata.albumArtist = parts[parts.length - 3];
            }

            items.push({
              id: itemPath,
              parentID: objectId,
              title: metadata.title,
              artist: metadata.artist,
              albumArtist: metadata.albumArtist,
              album: metadata.album,
              genre: metadata.genre,
              year: metadata.year,
              trackNumber: metadata.trackNumber,
              duration: metadata.duration,
              size: (await fs.promises.stat(filePath)).size,
              bitrate: 0, // Could be extracted if needed
              class: 'object.item.audioItem.musicTrack',
              isContainer: false,
              uri: `${baseUrl}/local-files/${itemPath.split('/').map(encodeURIComponent).join('/')}`,
              mime: mime
            });
          } else if (IMAGE_EXTS.includes(ext)) {
            // Handle image files
            const mimeMap = {
              '.jpg': 'image/jpeg',
              '.jpeg': 'image/jpeg',
              '.png': 'image/png',
              '.gif': 'image/gif',
              '.bmp': 'image/bmp',
              '.webp': 'image/webp'
            };
            const mime = mimeMap[ext] || 'image/jpeg';
            const filePath = path.join(fullPath, file.name);
            const { resolution, size, year } = await cachedFileInfo(filePath, readPhotoInfo);

            const isCover = isAlbumDir && findArtSidecar([file.name]);
            items.push({
              id: itemPath,
              parentID: objectId,
              title: isCover ? albumArtName(path.basename(path.dirname(fullPath)), path.basename(fullPath)) : file.name.replace(ext, ''),
              class: 'object.item.imageItem.photo',
              isContainer: false,
              isImage: true,
              resolution: resolution,
              size: size,
              year: year,
              uri: `${baseUrl}/local-files/${itemPath.split('/').map(encodeURIComponent).join('/')}`,
              mime: mime
            });
          } else if (['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi'].includes(ext)) {
            // Handle video files
            const vmimeMap = {
              '.mp4': 'video/mp4',
              '.m4v': 'video/mp4',
              '.mov': 'video/quicktime',
              '.webm': 'video/webm',
              '.mkv': 'video/x-matroska',
              '.avi': 'video/x-msvideo'
            };
            const mime = vmimeMap[ext] || 'video/mp4';
            const filePath = path.join(fullPath, file.name);

            let size = 0;
            try {
              size = (await fs.promises.stat(filePath)).size;
            } catch (err) {
              console.warn(`[DLNA] Failed to stat video ${file.name}:`, err.message);
            }

            items.push({
              id: itemPath,
              parentID: objectId,
              title: file.name.replace(ext, ''),
              class: 'object.item.videoItem',
              isContainer: false,
              isVideo: true,
              size: size,
              uri: `${baseUrl}/local-files/${itemPath.split('/').map(encodeURIComponent).join('/')}`,
              mime: mime
            });
          }
        }
      }
    }
  }
  return items;
}

function itemsToDidl(items) {
  return `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">
${items.map(item => {
    if (item.isContainer) {
      const artTag = item.albumArtUrl ? `\n    <upnp:albumArtURI>${xmlEscape(item.albumArtUrl)}</upnp:albumArtURI>` : '';
      const dateTag = item.year ? `\n    <dc:date>${xmlEscape(item.year)}</dc:date>` : '';
      return `  <container id="${xmlEscape(item.id)}" parentID="${xmlEscape(item.parentID)}" restricted="0">
    <dc:title>${xmlEscape(item.title)}</dc:title>
    <upnp:class>${item.class}</upnp:class>${artTag}${dateTag}
  </container>`;
    } else {
      // Build metadata fields
      let metadata = `    <dc:title>${xmlEscape(item.title)}</dc:title>
    <upnp:class>${item.class}</upnp:class>`;

      if (item.isImage) {
        metadata += `\n    <upnp:albumArtURI>${xmlEscape(item.uri)}</upnp:albumArtURI>`;
      }

      if (item.artist) {
        metadata += `\n    <upnp:artist>${xmlEscape(item.artist)}</upnp:artist>`;
        metadata += `\n    <dc:creator>${xmlEscape(item.artist)}</dc:creator>`;
      }
      if (item.albumArtist) {
        metadata += `\n    <upnp:albumArtist>${xmlEscape(item.albumArtist)}</upnp:albumArtist>`;
      }
      if (item.album) {
        metadata += `\n    <upnp:album>${xmlEscape(item.album)}</upnp:album>`;
      }
      if (item.genre) {
        metadata += `\n    <upnp:genre>${xmlEscape(item.genre)}</upnp:genre>`;
      }
      if (item.year) {
        metadata += `\n    <dc:date>${xmlEscape(item.year)}</dc:date>`;
      }
      if (item.trackNumber) {
        metadata += `\n    <upnp:originalTrackNumber>${item.trackNumber}</upnp:originalTrackNumber>`;
      }

      // Resource with duration if available
      let resAttrs = `protocolInfo="http-get:*:${item.mime}:*"`;
      if (item.duration) {
        resAttrs += ` duration="${xmlEscape(item.duration)}"`;
      }
      if (item.size) {
        resAttrs += ` size="${item.size}"`;
      }
      if (item.resolution) {
        resAttrs += ` resolution="${xmlEscape(item.resolution)}"`;
      }
      if (item.bitrate) {
        resAttrs += ` bitrate="${item.bitrate}"`;
      }

      return `  <item id="${xmlEscape(item.id)}" parentID="${xmlEscape(item.parentID)}" restricted="0">
${metadata}
    <res ${resAttrs}>${xmlEscape(item.uri)}</res>
  </item>`;
    }
  }).join('\n')}
</DIDL-Lite>`;
}
