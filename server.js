import './lib/supervisor.js'; // first: run directly, this process only supervises the real server
import { serverLogs, terminalLog, clearServerLogs } from './lib/logger-init.js';
global.serverLogs = serverLogs; // Expose for internal debugging log tracking

import express from 'express';
import dns from 'dns';
import ssdp from 'node-ssdp';
import axios from 'axios';
import path from 'path';
import { fileURLToPath } from 'url';
import xml2js from 'xml2js';
import { previewTrackOrder } from './lib/track-order.js';
import { parseAmount } from './lib/quantities.js';
import Renderer from './lib/renderer.js';
import { createMediaServer, registerMediaServerKind } from './lib/media-server.js';
import { buildIndex, isBuilding, markDirty, startIndexScheduler } from './lib/library-index.js';
import { getImageDate, extractDateFromString, isPhotoItem, isVideoItem, monthDay } from './lib/photo-date.js';
import { resolveVoiceCommand, parseControlCommand, voiceSongRequests, resolveDeviceCommand, matchScene } from './lib/voice-command.js';
import { ensureHttpsCertificate, caCertificatePath, localHostNames } from './lib/https-cert.js';
import { advertiseLocalName, localNameFor } from './lib/local-name.js';
import { mediaKey, hiddenPhotoKey, expandHiddenPhotoKey, mediaUrlFromKey, splitMediaKey, setLocalMediaServer, registerMediaOrigin, onNewMediaServer, localMediaKey } from './lib/media-key.js';
import sonos from 'sonos';
import fs from 'fs';
import { setupLocalDlna, listLibraryChildren, getLocalIp, SERVER_UDN, updateLocalDlnaName, localDirForUri, folderArtUrl, resolveFolderArt, writeFolderArt, findArtSidecar, parseAlbumArtName, isPlaceholderImage } from './lib/local-dlna-server.js';
import multer from 'multer';
import * as mm from 'music-metadata';
import NodeID3 from 'node-id3';
// node-id3 throws on malformed COMR (commercial) frames when reading existing tags; skip them
// (on update they're dropped from the rewritten tag, which is harmless)
const ID3_OPTS = { exclude: ['COMR'] };

import sizeOf from 'image-size';
import { S3Client, HeadObjectCommand, CopyObjectCommand, ListObjectsV2Command, DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { promises as fsp } from 'fs';
import { pipeline } from 'stream/promises';
import VirtualRenderer from './lib/virtual-renderer.js';
import * as smartHome from './lib/smart-home/index.js';
import * as energy from './lib/smart-home/glow.js';
import * as tado from './lib/smart-home/tado.js';
import * as homeConnect from './lib/smart-home/homeconnect.js';
import * as fuelPrices from './lib/fuel-prices.js';
import * as googleHealth from './lib/google-health.js';
import exifr from './lib/exif.js';
import {
    logPlay, getTopTracks, getTopAlbums,
    getSetting, setSetting,
    saveAllDevices, getAllDevices,
    setFileTags, addFileTag, removeFileTag, getAllFileTags, getAllTags, getPeopleTagNames, getTagUsage, renameTag, deleteTag, getKeysByTag,
    setPhotoRotation, getAllPhotoRotations,
    markPhotoDeleted, unmarkPhotoDeleted, forgetNonLocalHiddenPhotos, forgetMediaKey, getAllDeletedPhotos, resolveMediaKeys, renameMediaKeyServer,
    getCachedArt, getCachedArtByKey, setCachedArt, artCacheKey,
    getCachedLyrics, setCachedLyrics,
    getCachedYoutubeVideo, setCachedYoutubeVideo,
    getCachedYoutubeCandidates, setCachedYoutubeCandidates,
    getArtistChannel, setArtistChannel, setChannelProgress, countChannelLookupsSince, saveChannelVideos, getChannelVideos, getDbStats, clearNonOfficialYoutubeMatches, getLibraryIndexMeta, searchLibraryIndex, getLibraryIndexItem, getLibraryIndexItemsUnder, removeFromLibraryIndex, getLibraryIndexPhotosOnDay, getLibraryIndexPhotosSince,
    getCalendarEntries, getCalendarEntry, saveCalendarEntry, deleteCalendarEntry, getAllCalendarEntryTags, getLastMealFamily,
    getMealPlan, setMealPlanSettings, saveMealPlanDay,
    calendarEntryOccursOn, skipCalendarEntryOccurrence,
    listIngredients, getIngredient, findIngredientIdByName, saveIngredient, setIngredientMacros, setIngredientAlcohol, deleteIngredient,
    itemsUsingIngredient, mealsUsingIngredient, itemPartsLoop, ingredientQuantityUses, setIngredientQuantityUses, PART_TIMES_UNIT,
    getCachedShoppingProduct, setCachedShoppingProduct, getShoppingProductPick, setShoppingProductPick, deleteShoppingProductPick,
    listGamePlayers, getGamePlayer, findGamePlayerByName, addGamePlayer, deleteGamePlayer, getWordGame, saveWordGame, getWordGameStats,
    listWordGamesSince, savePeerGameSnapshot, listPeerGameSnapshots,
    getLinkwordGame, saveLinkwordGame, listLinkwordGamesSince, getLinkwordStats,
    RESTORE_GROUPS, snapshotDatabase, restoreFromSnapshot,
    listPasswords, getPassword, savePassword, deletePassword,
    listInventoryCategories, getInventoryCategory, saveInventoryCategory, deleteInventoryCategory,
    listInventoryGroups, getInventoryGroup, saveInventoryGroup, deleteInventoryGroup,
    listInventoryItems, getInventoryItem, saveInventoryItem, setInventoryItemPicture, getInventoryItemPicture, deleteInventoryItem,
    getFacePeople, getFaceSamples, addFaceSamples, deleteFaceSample, deleteFacePerson, getFaceScan, setFaceScans, getPhotoHash, setPhotoHash,
    getFileSyncImports, addFileSyncImport,
} from './lib/db.js';
import { useSecretKeyIn, encryptSecret, decryptSecret } from './lib/secret-box.js';
import { createFolderSync } from './lib/folder-sync.js';
import { createIphoneImport } from './lib/iphone-import.js';
import { createTakeoutImport } from './lib/google-takeout.js';
import { PeerListener, PeerConnections, PeerError, derivePeerKey, DEFAULT_PEER_PORT, MIN_PEER_PASSWORD } from './lib/peer-link.js';
import { GAMES_SERVICE, GAMES_SERVICE_VERSION, SNAPSHOT_DAYS, KEEP_MS as PEER_GAMES_KEEP_MS, gamesServiceRouter, GameResultsSync } from './lib/peer-services/games.js';
import { MEDIA_SERVICE, MEDIA_SERVICE_VERSION, ShareRules, libraryTagIndex, cleanLibraryPath, mediaServiceRouter, PeerMediaServer, mountPeerMediaRoutes } from './lib/peer-services/media.js';
import { LOGS_SERVICE, LOGS_SERVICE_VERSION, logsServiceRouter, peerLogs } from './lib/peer-services/logs.js';
import AirPlayManager from './lib/airplay-manager.js';
import ServerAudio from './lib/server-audio.js';
import { normaliseFeedUrl, checkFeed, forgetFeed, getCalendarEvents } from './lib/calendar-feeds.js';
import { getTickerHeadlines, getTickerStory, cleanFeedUrl, DEFAULT_TICKER_FEEDS } from './lib/news-ticker.js';
import http from 'http';
import https from 'https';
import net from 'net';
import crypto from 'crypto';
import { xmlEscape } from './lib/upnp.js';
import { writeZip } from './lib/zip-stream.js';
import { placeFile } from './lib/place-file.js';
import { splitShoppingLine } from './public/shopping-items.js';
import { searchFoods, getFood, NutritionError, SOURCES as NUTRITION_SOURCES, SUPERMARKETS, findShoppingProduct, searchShoppingProducts, shoppingProductKey, shoppingItemKey } from './lib/nutrition.js';
import { exec, execFile, execSync, spawn } from 'child_process';
import readline from 'readline';
import nodemailer from 'nodemailer';
import { PassThrough, Readable } from 'stream';
import { promisify } from 'util';
import { createRequire } from 'module';
const _require = createRequire(import.meta.url);
const piexif = _require('piexifjs');
// The app's version, held only in package.json; the About page shows it
const { version: APP_VERSION } = _require('./package.json');

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

// setupLocalDlna will be called after settings are loaded below

const { Client } = ssdp;
const { DeviceDiscovery } = sonos;
export const BROWSER_PLAYER_UDN = 'uuid:ammui-browser-player';

const isPkg = typeof process.pkg !== 'undefined';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// When packaged with pkg, we want to store mutable files (settings, devices, stats) 
// in the same directory as the executable, not inside the read-only snapshot.
const baseDataDir = isPkg ? path.dirname(process.execPath) : __dirname;

// Helper programs (ffmpeg.exe, ffprobe.exe, yt-dlp.exe, fpcalc.exe, mpv.exe) can simply be dropped
// into the app folder. Windows finds a program in the *working* folder before the PATH, so
// without this they'd work from the app folder but not from anything started elsewhere
// (the video transcode runs inside cache/videos) — and yt-dlp, which runs ffmpeg itself.
{
    const pathKey = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
    const entries = (process.env[pathKey] || '').split(path.delimiter);
    const missing = [...new Set([baseDataDir, __dirname])].filter(d => !entries.includes(d));
    if (missing.length) process.env[pathKey] = [...missing, ...entries].filter(Boolean).join(path.delimiter);
}

// Where Windows installers put helper programs without it reaching our PATH: mpv's never adds itself
// (winget install shinchiro.mpv), and the others' additions aren't seen by programs already running.
// Added at the end, so anything already on the PATH still comes first.
function addInstalledToolsToPath() {
    if (process.platform !== 'win32') return;
    const { ProgramFiles, LOCALAPPDATA } = process.env;
    const dirs = [ProgramFiles, LOCALAPPDATA && path.join(LOCALAPPDATA, 'Programs')].filter(Boolean)
        .flatMap(d => [path.join(d, 'MPV Player'), path.join(d, 'Git', 'cmd')]);
    if (LOCALAPPDATA) dirs.push(path.join(LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'));
    dirs.push(path.join(baseDataDir, 'iphone-tools')); // a folder of its own, as it comes with many DLLs
    const entries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const have = new Set(entries.map(d => d.replace(/\\+$/, '').toLowerCase()));
    const missing = dirs.filter(d => !have.has(d.toLowerCase()) && fs.existsSync(d));
    if (missing.length) process.env.PATH = [...entries, ...missing].join(path.delimiter);
}
addInstalledToolsToPath();


// Without these, a single unexpected error anywhere (e.g. a malformed EXIF blob in one photo
// out of thousands during a big folder import) crashes the whole process — every in-flight
// request just hangs forever with no error shown, which looks like the UI silently "stopping".
process.on('uncaughtException', (err) => {
    console.error('[FATAL] Uncaught exception (process kept alive):', err);
});
process.on('unhandledRejection', (reason) => {
    console.error('[FATAL] Unhandled promise rejection (process kept alive):', reason);
});

const app = express();
// The ports: 80 and 443 unless Settings (or the installer, when one was taken) chose others.
// Plain HTTP on `port` is for players: DLNA/Sonos/AirPlay devices can't fetch from a self-signed
// server. Browsers use the same app over HTTPS on `httpsPort` (the microphone needs a secure page).
const DEFAULT_PORTS = { httpPort: 80, httpsPort: 443 };
const savedPort = key => Number(getSetting(key, null)) || DEFAULT_PORTS[key];
const port = savedPort('httpPort');
const httpsPort = savedPort('httpsPort');
// An address on this server over HTTPS, leaving out the port when it's the usual 443
const httpsOrigin = host => `https://${host}${httpsPort === 443 ? '' : `:${httpsPort}`}`;
const certsDir = path.join(baseDataDir, 'certs');
useSecretKeyIn(baseDataDir); // the Passwords tab's key, beside the database

// Ensure directories exist
if (!fs.existsSync(path.join(__dirname, 'uploads'))) fs.mkdirSync(path.join(__dirname, 'uploads'), { recursive: true });
if (!fs.existsSync(path.join(__dirname, 'local'))) fs.mkdirSync(path.join(__dirname, 'local'), { recursive: true });

// Scaffold the three library categories as sibling folders so the local media
// server always exposes music / pictures / videos side by side.
for (const sub of ['music', 'pictures', 'videos']) {
    const dir = path.join(__dirname, 'local', sub);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// People always use the app over HTTPS: opening the page over plain HTTP redirects there.
// HTTP itself stays open, because players (DLNA, Sonos, AirPlay) and the app's own DLNA server
// fetch media, art and device descriptions from it and can't use a self-signed certificate.
let httpsReady = false;
app.use((req, res, next) => {
    if (!httpsReady || req.secure || req.method !== 'GET' || (req.path !== '/' && req.path !== '/index.html')) return next();
    const host = (req.headers.host || 'localhost').replace(/:\d+$/, '');
    res.redirect(302, `${httpsOrigin(host)}${req.originalUrl}`);
});

const logsDir = path.join(baseDataDir, 'logs');
if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
const s3SyncLogPath = path.join(logsDir, 's3-sync.log');

app.use(express.json());


const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
app.use((req, res, next) => {
    // Skip the app's own loopback DLNA browses — library walks fire these in bursts of hundreds
    const selfBrowse = req.path === '/dlna/ContentDirectory/control' && LOOPBACK_IPS.has(req.ip);
    if (!selfBrowse) terminalLog(`${req.method} ${req.url}`);
    next();
});

// setupLocalDlna will be called after settings are loaded below

// Store discovered devices
let devices = new Map();
let airplayManager = null;
const serverAudio = new ServerAudio(devices, () => saveDevices()); // speakers connected to this machine

function loadDevices() {
    try {
        const list = getAllDevices();
        list.forEach(d => {
            if (isOwnUdn(d.udn)) return;
            if (d.location) devices.set(d.location, d);
            if (d.udn) devices.set(d.udn, d);
        });
        console.log(`Loaded ${devices.size / 2} devices from DB.`);
    } catch (err) {
        console.error('Failed to load devices:', err.message);
    }
}

function saveDevices() {
    try {
        const uniqueDevices = [];
        const seenUdns = new Set();
        for (const device of devices.values()) {
            if (device.udn && !seenUdns.has(device.udn)) {
                uniqueDevices.push(device);
                seenUdns.add(device.udn);
            }
        }
        saveAllDevices(uniqueDevices);
    } catch (err) {
        console.error('Failed to save devices:', err.message);
    }
}

let settings = {
    discogsToken: '',
    acoustidKey: '',
    youtubeApiKey: '',
    usdaApiKey: '', // USDA FoodData Central, one of the sources of ingredient calories
    allowKeySharing: false, // let other AMMUI installs on the network copy the keys above
    s3: {
        endpoint: '',
        region: 'auto',
        accessKeyId: '',
        secretAccessKey: '',
        bucket: '',
        enabled: false, // daily automatic sync
        time: '03:00', // when the daily sync runs (local time, HH:MM)
        verified: false, // the connection test passed with the current details
        mirror: false,
        mirrorMaxDeletePercent: 10,
        // The bucket folder backups go into. Set from the server's name at the first backup and
        // kept after that, so renaming the server doesn't start a new backup ('' = not yet).
        folder: ''
    },
    deviceName: 'AMMUI',
    slideshowIdleSeconds: 60, // how long the UI sits untouched before the slideshow starts
    slideshowPhotoSeconds: 60, // how long each photo shows
    // Videos in the slideshow's photo folder (iPhone Live Photos, filed beside their photo when
    // imported) shown in the slideshow, each in place of its photo
    slideshowVideos: {
        enabled: false,
        maxSeconds: 60, // a longer video is cut short here (0 = plays to its end)
        sound: false
    },
    // The sky from where the slideshow is, which the slideshow's Sky button switches to
    slideshowSky: {
        mode: 'fixed', // 'fixed' (looking one way) or 'turning' (slowly round the horizon), until the sky's Turn button is used
        facing: 180, // compass direction looked at when fixed, degrees from north
        afterSunsetMinutes: 0, // the slideshow shows the sky instead of the photos for this long after sunset (0 = never)
        lat: null,
        lon: null
    },
    // A news ticker along the top of the slideshow, from RSS or Atom feeds
    slideshowTicker: {
        enabled: false,
        feeds: DEFAULT_TICKER_FEEDS
    },
    supermarket: '', // id from SUPERMARKETS whose own products picture the shopping list ('' = any)
    shoppingEmail: '', // where the Email button on the shopping list sends it
    passwordsEmail: '', // where the Passwords tab's Email buttons send an entry ('' = the shopping list's address)
    // Outgoing mail server, for emailing the shopping list
    email: {
        host: '',
        port: 587,
        security: 'starttls', // 'starttls', 'ssl' (TLS from the start, usually port 465) or 'none'
        username: '',
        password: '',
        from: '' // sender address; the username when empty
    },
    calendars: [], // [{ id, name, url, color }] iCal feeds shown on the Calendar tab
    calendarTagColors: {}, // { tag: '#rrggbb' } colours of calendar entry tags
    screensaver: {
        serverUdn: null,
        objectId: null,
        pathName: 'Not Set'
    },
    // Command run once the web server is listening, e.g. to open a browser on this machine
    startup: {
        browser: 'none', // 'none', one of STARTUP_BROWSERS, or 'manual' (command typed by the user)
        kiosk: false,
        command: ''
    },
    manualRotations: {},
    deletedPhotos: {},
    fileTags: {}
};

let s3SyncStatus = {
    running: false,
    mode: 'sync', // 'sync' (upload) or 'restore' (download); both share the progress fields
    lastSync: null,
    lastRestore: null,
    lastError: null,
    currentFile: '',
    syncedCount: 0,
    totalCount: 0,
    cancelling: false, // Cancel was pressed, and it's stopping
    cancelled: false, // the last backup or restore was cancelled before it finished
    restarting: false // after restoring data, while the server restarts to load it
};

// The backup or restore going on, so Cancel can stop it: the upload in progress is aborted,
// as are the requests and downloads given its signal, and the loops stop at the next file.
let s3Run = null; // { cancelled, abort: AbortController, upload }

function beginS3Run() {
    s3Run = { cancelled: false, abort: new AbortController(), upload: null };
    Object.assign(s3SyncStatus, { cancelling: false, cancelled: false });
    return s3Run;
}

function cancelS3Run() {
    if (!s3SyncStatus.running || !s3Run || s3Run.cancelled) return false;
    s3Run.cancelled = true;
    s3SyncStatus.cancelling = true;
    s3Run.abort.abort();
    s3Run.upload?.abort().catch(() => {});
    return true;
}

// Runs an Upload so that Cancel can abort it
async function runS3Upload(upload) {
    if (s3Run) s3Run.upload = upload;
    try { await upload.done(); } finally { if (s3Run) s3Run.upload = null; }
}

function loadSettings() {
    settings.discogsToken = getSetting('discogsToken', '');
    settings.acoustidKey = getSetting('acoustidKey', '');
    settings.youtubeApiKey = getSetting('youtubeApiKey', '');
    settings.usdaApiKey = getSetting('usdaApiKey', '');
    settings.allowKeySharing = !!getSetting('allowKeySharing', false);
    const savedS3 = getSetting('s3', {}) || {};
    settings.s3 = { ...settings.s3, ...savedS3 };
    settings.deviceName = getSetting('deviceName', '');
    settings.slideshowIdleSeconds = getSetting('slideshowIdleSeconds', 60);
    settings.slideshowPhotoSeconds = getSetting('slideshowPhotoSeconds', 60);
    const savedVideos = getSetting('slideshowVideos', {}) || {};
    settings.slideshowVideos = {
        enabled: savedVideos.enabled ?? settings.slideshowVideos.enabled,
        maxSeconds: savedVideos.maxSeconds ?? settings.slideshowVideos.maxSeconds,
        sound: savedVideos.sound ?? settings.slideshowVideos.sound
    };
    settings.slideshowSky = { ...settings.slideshowSky, ...(getSetting('slideshowSky', {}) || {}) };
    settings.slideshowTicker = { ...settings.slideshowTicker, ...(getSetting('slideshowTicker', {}) || {}) };
    settings.supermarket = getSetting('supermarket', '') || '';
    settings.shoppingEmail = getSetting('shoppingEmail', '') || '';
    settings.passwordsEmail = getSetting('passwordsEmail', '') || '';
    settings.email = { ...settings.email, ...(getSetting('email', {}) || {}) };
    settings.calendars = getSetting('calendars', []) || [];
    settings.calendarTagColors = getSetting('calendarTagColors', {}) || {};
    settings.screensaver = { ...settings.screensaver, ...(getSetting('screensaver', {}) || {}) };
    settings.startup = { ...settings.startup, ...(getSetting('startup', {}) || {}) };
    // Default the slideshow to the local server's pictures folder until the user picks another
    if (!settings.screensaver.serverUdn || !settings.screensaver.objectId) {
        settings.screensaver = { serverUdn: SERVER_UDN, objectId: 'pictures', pathName: 'pictures' };
    }
    loadMediaKeyedSettings();
    console.log('Loaded settings from DB.');
}

// Rotations and tags are keyed by mediaKey() ("<server name>/<path>"); hidden markers by
// hiddenPhotoKey(), the same but with the local library's by path alone.
// Resolve keys saved for servers identified since, then load them.
function loadMediaKeyedSettings() {
    const changed = resolveMediaKeys();
    if (changed) console.log(`[MEDIA-KEYS] Converted ${changed} saved entries to server name + path.`);
    settings.manualRotations = getAllPhotoRotations();
    settings.deletedPhotos = getAllDeletedPhotos();
    settings.fileTags = getAllFileTags();
}

function saveSettings() {
    setSetting('discogsToken', settings.discogsToken);
    setSetting('acoustidKey', settings.acoustidKey);
    setSetting('youtubeApiKey', settings.youtubeApiKey);
    setSetting('usdaApiKey', settings.usdaApiKey);
    setSetting('allowKeySharing', settings.allowKeySharing);
    setSetting('s3', settings.s3);
    setSetting('deviceName', settings.deviceName);
    setSetting('slideshowIdleSeconds', settings.slideshowIdleSeconds);
    setSetting('slideshowPhotoSeconds', settings.slideshowPhotoSeconds);
    setSetting('slideshowVideos', settings.slideshowVideos);
    setSetting('slideshowSky', settings.slideshowSky);
    setSetting('slideshowTicker', settings.slideshowTicker);
    setSetting('supermarket', settings.supermarket);
    setSetting('shoppingEmail', settings.shoppingEmail);
    setSetting('passwordsEmail', settings.passwordsEmail);
    setSetting('email', settings.email);
    setSetting('calendars', settings.calendars);
    setSetting('calendarTagColors', settings.calendarTagColors);
    setSetting('screensaver', settings.screensaver);
    setSetting('startup', settings.startup);
}

// Names used on disk can't hold characters Windows forbids (the library is shared with a
// Windows machine). Those are swapped for the fullwidth lookalike (? -> ？) so
// "What Is Love?" still reads correctly; / and \ have no lookalike and become _.
// Control characters aren't allowed either (Windows fails the save with ENOENT). Some taggers
// (Amazon MP3s among them) store ’ as \u0019, so that one is put back; the rest are dropped.
const FILENAME_LOOKALIKES = { '<': '＜', '>': '＞', ':': '：', '"': '＂', '|': '｜', '?': '？', '*': '＊' };
function safeName(s) {
    return String(s).replace(/\u0019/g, '’').replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/[<>:"|?*]/g, c => FILENAME_LOOKALIKES[c]).replace(/[/\\]/g, '_');
}
function findCaseInsensitivePath(parent, name) {
    if (!fs.existsSync(parent)) return path.join(parent, name);
    try {
        const files = fs.readdirSync(parent);
        const match = files.find(f => f.toLowerCase() === name.toLowerCase());
        if (match) {
            const fullPath = path.join(parent, match);
            if (fs.statSync(fullPath).isDirectory()) {
                return fullPath;
            }
        }
    } catch (e) {
        // Fallback
    }
    return path.join(parent, name);
}

// The UDN this install advertises over SSDP. It must be unique per install, or two servers on
// the same network each mistake the other's announcements for their own. Internally the local
// library is still keyed by SERVER_UDN.
let NETWORK_UDN = getSetting('dlnaUdn', null);
if (!NETWORK_UDN) {
    NETWORK_UDN = `uuid:${crypto.randomUUID()}`;
    setSetting('dlnaUdn', NETWORK_UDN);
}
const isOwnUdn = (udn) => !!udn && (udn === SERVER_UDN || udn === NETWORK_UDN);

// The local library's name (and the server name in its media keys): 'AMMUI' until the server is named
const localLibraryName = (name = settings.deviceName) => `${name || 'AMMUI'} Media Library`;
setLocalMediaServer({
    name: () => localLibraryName(),
    origin: () => `http://${getLocalIp()}:${port}`,
    ports: [...new Set([port, httpsPort])],
});
loadDevices();
for (const d of devices.values()) {
    if (d.isServer && d.location) registerMediaOrigin(d.location, d.friendlyName, { weak: true });
}
loadSettings();
smartHome.init({ getSetting, setSetting });
energy.init({ getSetting, setSetting });
tado.init({ getSetting, setSetting });
homeConnect.init({ getSetting, setSetting });
fuelPrices.init({ getSetting, setSetting, cachePath: path.join(baseDataDir, 'cache', 'fuel-prices.json') });
googleHealth.init({ getSetting, setSetting, encrypt: encryptSecret, decrypt: decryptSecret, callback: `${httpsOrigin('localhost')}/api/health/callback` });
// Browsing a server we couldn't place at startup may let more saved entries be converted.
let mediaKeyRefreshTimer = null;
onNewMediaServer(() => {
    clearTimeout(mediaKeyRefreshTimer);
    mediaKeyRefreshTimer = setTimeout(loadMediaKeyedSettings, 5000);
});
app.use('/local-files', serveHeicAsJpeg); // ahead of the library's own file serving
const localDlna = setupLocalDlna(app, port, settings.deviceName, { findDiscogsArtUrl, getCachedArt, udn: NETWORK_UDN });
// Most recently seen device with this UDN (a device can appear under several locations).
function findDeviceByUdn(udn) {
    return Array.from(devices.values())
        .filter(d => d.udn === udn)
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];
}

// Anything the UI does that adds, removes or moves files in the local library makes the
// local search index stale, so schedule a rebuild once the request has succeeded.
app.use('/api', (req, res, next) => {
    const changesLibrary = req.method === 'POST' &&
        (/^\/(upload|upload-local-file|delete|slideshow\/hidden\/delete-file|slideshow\/hidden\/delete-all-local)$/.test(req.path) || (req.path.startsWith('/local/') && req.path !== '/local/track-order/preview'));
    if (changesLibrary) {
        res.on('finish', () => {
            if (res.statusCode < 400) markDirty(SERVER_UDN, findDeviceByUdn);
        });
    }
    next();
});

// Manually inject the local server into the devices map on startup
// so it's always available even if SSDP discovery is slow or blocked.
function injectLocalServer() {
    const localLocation = `http://${getLocalIp()}:${port}/dlna/description.xml`;
    const localServer = {
        udn: SERVER_UDN,
        location: localLocation,
        friendlyName: localLibraryName(),
        type: 'server',
        isServer: true,
        isRenderer: false,
        iconUrl: '/amm-icon.png',
        lastSeen: Date.now(),
        services: [
            {
                serviceType: 'urn:schemas-upnp-org:service:ContentDirectory:1',
                controlURL: `http://127.0.0.1:${port}/dlna/ContentDirectory/control`,
                eventSubURL: `http://127.0.0.1:${port}/dlna/ContentDirectory/event`,
                SCPDURL: `http://127.0.0.1:${port}/dlna/ContentDirectory.xml`
            },
            {
                serviceType: 'urn:schemas-upnp-org:service:ConnectionManager:1',
                controlURL: `http://127.0.0.1:${port}/dlna/ConnectionManager/control`,
                eventSubURL: `http://127.0.0.1:${port}/dlna/ConnectionManager/event`,
                SCPDURL: `http://127.0.0.1:${port}/dlna/ConnectionManager.xml`
            }
        ]
    };
    devices.set(localLocation, localServer);
    devices.set(SERVER_UDN, localServer);
    console.log(`[DEBUG] Manually injected local server at ${localLocation}`);
}

(function injectBrowserPlayer() {
    const browserPlayer = {
        udn: BROWSER_PLAYER_UDN,
        location: `http://${getLocalIp()}:${port}/virtual/browser-player`,
        friendlyName: 'Direct in the Browser',
        type: 'renderer',
        isServer: false,
        isRenderer: true,
        lastSeen: Date.now(),
        isVirtual: true
    };
    devices.set(BROWSER_PLAYER_UDN, browserPlayer);
    devices.set(browserPlayer.location, browserPlayer);
    console.log(`[DEBUG] Manually injected virtual browser player`);
})();

function s3Log(message, isError = false) {
    const line = `[${new Date().toISOString()}] ${message}`;
    try { fs.appendFileSync(s3SyncLogPath, line + '\n'); } catch (e) { /* ignore log write failures */ }
    if (isError) console.error(message); else console.log(message);
}

// Content types for what the local library holds (music, pictures, videos), so objects
// preview and download correctly from the bucket.
const S3_CONTENT_TYPES = {
    '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
    '.ogg': 'audio/ogg', '.opus': 'audio/opus', '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp',
    '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif', '.tif': 'image/tiff', '.tiff': 'image/tiff',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
    '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.3gp': 'video/3gpp',
    '.m3u': 'audio/x-mpegurl', '.m3u8': 'application/vnd.apple.mpegurl', '.txt': 'text/plain', '.json': 'application/json'
};
// macOS/Windows housekeeping files (.DS_Store, ._foo, Thumbs.db, desktop.ini) aren't backed up
const S3_SKIP_NAMES = /^(\.|thumbs\.db$|desktop\.ini$)/i;
// Beside the library in each server's bucket folder: a snapshot of the database
const S3_SYSTEM_FOLDER = '_ammui';
const S3_DB_SNAPSHOT = `${S3_SYSTEM_FOLDER}/ammui.db`;
const backupSnapshotPath = path.join(baseDataDir, 'cache', 'backup-snapshot.db');

function createS3Client(config = settings.s3) {
    return new S3Client({
        endpoint: config.endpoint || undefined,
        region: config.region || 'auto',
        credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey
        },
        forcePathStyle: false
    });
}

const S3_CONNECTION_FIELDS = ['endpoint', 'region', 'bucket', 'accessKeyId', 'secretAccessKey'];

// A folder name that's safe in the bucket (and on disk, when restored)
const s3FolderName = name => String(name || '').trim().replace(/[<>:"/\\|?*]/g, '_');

// The bucket folder this server backs up into: as set, or (before the first backup) its name
const s3BackupFolder = () => settings.s3.folder || s3FolderName(settings.deviceName || 'AMMUI');

// Plain-language reasons for the errors people actually hit while setting up a bucket
function describeS3Error(err) {
    const code = err.name || err.Code || err.code || '';
    switch (code) {
        case 'InvalidAccessKeyId': return 'The access key is not recognised.';
        case 'SignatureDoesNotMatch': return 'The secret key is wrong for this access key.';
        case 'NoSuchBucket': return 'That bucket does not exist at this endpoint.';
        case 'AccessDenied': return 'The keys are valid but are not allowed to use this bucket.';
        case 'PermanentRedirect':
        case 'AuthorizationHeaderMalformed': return 'The region does not match the bucket. Check the region.';
        case 'ENOTFOUND':
        case 'EAI_AGAIN': return 'Could not reach the endpoint. Check the address and the internet connection.';
        case 'ECONNREFUSED':
        case 'ETIMEDOUT': return 'The endpoint did not respond.';
    }
    return err.message || String(err);
}

// Lists the bucket, then writes and removes a small object, so the user finds out up front
// whether backups (write), mirroring (delete) and restores (read) will work.
async function testS3Connection(config) {
    if (!config.bucket || !config.accessKeyId || !config.secretAccessKey) {
        return { ok: false, message: 'Fill in the bucket, access key and secret key.' };
    }
    const s3 = createS3Client(config);
    try {
        await s3.send(new ListObjectsV2Command({ Bucket: config.bucket, MaxKeys: 1 }));
    } catch (err) {
        return { ok: false, message: describeS3Error(err) };
    }
    const testKey = `.ammui-access-test-${Date.now()}`;
    let canWrite = false, canDelete = false;
    try {
        await s3.send(new PutObjectCommand({ Bucket: config.bucket, Key: testKey, Body: 'ammui', ContentType: 'text/plain' }));
        canWrite = true;
        await s3.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: testKey }));
        canDelete = true;
    } catch (err) {
        s3Log(`[S3] Connection test: ${canWrite ? 'delete' : 'write'} failed: ${err.message}`, true);
    }
    let message = 'Connected. Backup and restore are both available.';
    if (!canWrite) message = 'Connected, but these keys are read-only: restore will work, backups will fail.';
    else if (!canDelete) message = `Connected. These keys can't delete, so "delete files no longer on this server" won't work (a test file ${testKey} was left in the bucket).`;
    return { ok: true, canWrite, canDelete, message };
}

async function syncToS3({ manual = false } = {}) {
    if (s3SyncStatus.running) return;
    if (!settings.s3.bucket || !settings.s3.accessKeyId || (!manual && !settings.s3.enabled)) {
        console.log('[S3] Sync skipped: Not configured or disabled.');
        return;
    }

    let run = null;
    try {
        try { fs.writeFileSync(s3SyncLogPath, ''); } catch (e) { /* ignore */ }
        s3Log('[S3] Starting sync...');
        run = beginS3Run();
        s3SyncStatus.running = true;
        s3SyncStatus.syncedCount = 0;
        s3SyncStatus.totalCount = 0;
        s3SyncStatus.lastError = null;

        s3SyncStatus.mode = 'sync';

        const s3 = createS3Client();

        const localDir = path.join(__dirname, 'local');
        if (!fs.existsSync(localDir)) return;

        const deletedPicturesDir = path.join(localDir, 'pictures', '_deleted');
        const allFiles = [];
        async function walk(dir) {
            const files = await fsp.readdir(dir, { withFileTypes: true });
            for (const file of files) {
                if (S3_SKIP_NAMES.test(file.name)) continue;
                const res = path.resolve(dir, file.name);
                if (file.isDirectory()) {
                    if (res === deletedPicturesDir) continue; // photos the user deleted aren't worth keeping
                    await walk(res);
                } else {
                    allFiles.push(res);
                }
            }
        }

        await walk(localDir);
        s3SyncStatus.totalCount = allFiles.length;

        // Per top-level folder (music / pictures / videos) tallies for the summary line
        const tally = {};
        const devicePrefix = s3BackupFolder();
        if (!settings.s3.folder) {
            // From now on it stays this folder, whatever the server is called
            settings.s3.folder = devicePrefix;
            saveSettings();
        }
        const localKeys = new Set();
        await backupDatabaseToS3(s3, devicePrefix, localKeys);
        for (const filePath of allFiles) {
            if (run.cancelled) break;
            const localRel = path.relative(localDir, filePath).replace(/\\/g, '/');
            const relativePath = `${devicePrefix}/${localRel}`;
            localKeys.add(relativePath);
            const section = localRel.includes('/') ? localRel.split('/')[0] : '(root)';
            const t = tally[section] ??= { uploaded: 0, skipped: 0, failed: 0 };
            s3SyncStatus.currentFile = relativePath;

            try {
                const { size } = await fsp.stat(filePath);
                const contentType = S3_CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
                // Already backed up if an object of the same size is there; a changed file is sent again
                let head = null;
                try {
                    head = await s3.send(new HeadObjectCommand({
                        Bucket: settings.s3.bucket,
                        Key: relativePath
                    }), { abortSignal: run.abort.signal });
                } catch (e) {
                    // Not found, proceed with upload
                }
                if (run.cancelled) break;
                if (head && head.ContentLength === size) {
                    // Older syncs stored everything as audio/mpeg; correct the type in place
                    // (a server-side copy, nothing is re-sent). Copies are limited to 5GB.
                    if (head.ContentType !== contentType && size < 5 * 1024 * 1024 * 1024) {
                        try {
                            await s3.send(new CopyObjectCommand({
                                Bucket: settings.s3.bucket,
                                Key: relativePath,
                                CopySource: `${settings.s3.bucket}/${relativePath.split('/').map(encodeURIComponent).join('/')}`,
                                ContentType: contentType,
                                MetadataDirective: 'REPLACE'
                            }));
                            s3Log(`[S3] Set content type of ${relativePath} to ${contentType}`);
                        } catch (e) {
                            s3Log(`[S3] Couldn't set content type of ${relativePath}: ${e.message}`, true);
                        }
                    }
                    s3SyncStatus.syncedCount++;
                    t.skipped++;
                    continue;
                }

                s3Log(`[S3] Uploading ${relativePath}...`);
                const fileStream = fs.createReadStream(filePath);
                const parallelUploads3 = new Upload({
                    client: s3,
                    params: {
                        Bucket: settings.s3.bucket,
                        Key: relativePath,
                        Body: fileStream,
                        ContentType: contentType
                    },
                    queueSize: 4,
                    partSize: 5 * 1024 * 1024,
                    leavePartsOnError: false,
                });

                await runS3Upload(parallelUploads3);
                s3SyncStatus.syncedCount++;
                t.uploaded++;
            } catch (err) {
                if (run.cancelled) break;
                t.failed++;
                s3Log(`[S3] Failed to upload ${relativePath}: ${err.message}`, true);
                s3SyncStatus.lastError = `Upload failed for ${relativePath}: ${err.message}`;
                // Continue with next file
            }
        }

        for (const [section, t] of Object.entries(tally)) {
            s3Log(`[S3] ${section}: ${t.uploaded} uploaded, ${t.skipped} already backed up, ${t.failed} failed`);
        }

        // Cancelled, the files not reached yet would look deleted: nothing is mirrored
        if (run.cancelled) {
            s3Log(`[S3] Backup cancelled after ${s3SyncStatus.syncedCount}/${s3SyncStatus.totalCount} files. ` +
                'What was uploaded stays, and the next backup carries on from there.');
            s3SyncStatus.cancelled = true;
            return;
        }

        if (settings.s3.mirror) await mirrorDeleteFromS3(s3, `${devicePrefix}/`, localKeys);

        s3SyncStatus.lastSync = new Date().toISOString();
        s3Log(`[S3] Sync complete! ${s3SyncStatus.syncedCount}/${s3SyncStatus.totalCount} files processed.`);
    } catch (err) {
        if (run?.cancelled) {
            s3Log('[S3] Backup cancelled.');
            s3SyncStatus.cancelled = true;
        } else {
            s3Log(`[S3] Global Sync Error: ${err.message}`, true);
            s3SyncStatus.lastError = err.message;
        }
    } finally {
        s3SyncStatus.running = false;
        s3SyncStatus.cancelling = false;
        s3SyncStatus.currentFile = '';
        s3Run = null;
    }
}

// The app's own data, sent with every backup: a snapshot of the database (always sent, since its
// size says nothing about whether it changed)
async function backupDatabaseToS3(s3, devicePrefix, localKeys) {
    const key = `${devicePrefix}/${S3_DB_SNAPSHOT}`;
    localKeys.add(key);
    try {
        s3SyncStatus.currentFile = 'Database snapshot';
        await fsp.mkdir(path.dirname(backupSnapshotPath), { recursive: true });
        snapshotDatabase(backupSnapshotPath);
        await runS3Upload(new Upload({
            client: s3,
            params: { Bucket: settings.s3.bucket, Key: key, Body: fs.createReadStream(backupSnapshotPath), ContentType: 'application/vnd.sqlite3' },
            queueSize: 4,
            partSize: 5 * 1024 * 1024,
            leavePartsOnError: false,
        }));
        s3Log('[S3] Backed up the database (meals, tags, settings and the rest)');
    } catch (err) {
        if (s3Run?.cancelled) return;
        s3Log(`[S3] Failed to back up the database: ${err.message}`, true);
        s3SyncStatus.lastError = `Database backup failed: ${err.message}`;
    } finally {
        await fsp.unlink(backupSnapshotPath).catch(() => {});
    }
}

// Mirror mode: remove objects under this server's folder in the bucket that are no longer in
// the local library (deleted, moved or renamed files). Refuses to run if it would remove more
// than the configured share of the backup, so an unmounted or emptied library can't wipe it.
async function mirrorDeleteFromS3(s3, prefix, localKeys) {
    if (localKeys.size === 0) {
        s3Log('[S3] Mirror: local library is empty, not deleting anything from the bucket.', true);
        return;
    }

    const remoteKeys = [];
    let token;
    do {
        const page = await s3.send(new ListObjectsV2Command({
            Bucket: settings.s3.bucket,
            Prefix: prefix,
            ContinuationToken: token
        }));
        for (const obj of page.Contents || []) remoteKeys.push(obj.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);

    const extras = remoteKeys.filter(k => !localKeys.has(k));
    if (extras.length === 0) {
        s3Log('[S3] Mirror: nothing to delete.');
        return;
    }

    const maxPercent = Number(settings.s3.mirrorMaxDeletePercent) || 10;
    const percent = (extras.length / remoteKeys.length) * 100;
    if (percent > maxPercent) {
        const msg = `Mirror: ${extras.length} of ${remoteKeys.length} objects (${percent.toFixed(1)}%) would be deleted, ` +
            `over the ${maxPercent}% limit. Nothing was deleted; raise the limit in S3 settings if this is expected.`;
        s3Log(`[S3] ${msg}`, true);
        s3SyncStatus.lastError = msg;
        return;
    }

    // One object at a time: the batch DeleteObjects call needs a checksum header that some
    // S3-compatible services reject.
    let deleted = 0;
    for (const key of extras) {
        s3SyncStatus.currentFile = `Deleting ${key}`;
        try {
            await s3.send(new DeleteObjectCommand({ Bucket: settings.s3.bucket, Key: key }));
            s3Log(`[S3] Deleted ${key} (no longer on this server)`);
            deleted++;
        } catch (err) {
            s3Log(`[S3] Failed to delete ${key}: ${err.message}`, true);
            s3SyncStatus.lastError = `Delete failed for ${key}: ${err.message}`;
        }
    }
    s3Log(`[S3] Mirror: ${deleted}/${extras.length} objects deleted from the bucket.`);
}

// Top-level folders in the bucket; each server backs up under its own device-name folder.
async function listS3Folders() {
    const s3 = createS3Client();
    const folders = [];
    let token;
    do {
        const page = await s3.send(new ListObjectsV2Command({
            Bucket: settings.s3.bucket,
            Delimiter: '/',
            ContinuationToken: token
        }));
        for (const p of page.CommonPrefixes || []) folders.push(p.Prefix.replace(/\/$/, ''));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return folders.sort((a, b) => a.localeCompare(b));
}

// Every object under prefix, without "folder" placeholder objects
async function listS3Objects(s3, prefix) {
    const objects = [];
    let token;
    do {
        const page = await s3.send(new ListObjectsV2Command({
            Bucket: settings.s3.bucket,
            Prefix: prefix,
            ContinuationToken: token
        }));
        for (const obj of page.Contents || []) {
            if (!obj.Key.endsWith('/')) objects.push(obj);
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects;
}

// The library folder (music, pictures, videos...) a file in a backup is in: '' for one at the top
const s3MediaSection = rel => rel.includes('/') ? rel.split('/')[0] : '';

// What a bucket folder holds, for choosing what to restore: { media: [{ section, files, bytes }],
// data: { backedUpAt, bytes, groups } or null if it was backed up before the database was }
async function describeS3Backup(folder) {
    const prefix = `${folder}/`;
    const media = new Map();
    let data = null;
    for (const obj of await listS3Objects(createS3Client(), prefix)) {
        const rel = obj.Key.slice(prefix.length);
        if (rel === S3_DB_SNAPSHOT) data = { backedUpAt: obj.LastModified, bytes: obj.Size, groups: Object.keys(RESTORE_GROUPS) };
        if (rel.startsWith(`${S3_SYSTEM_FOLDER}/`)) continue;
        const section = s3MediaSection(rel);
        const m = media.get(section) || { section, files: 0, bytes: 0 };
        m.files++;
        m.bytes += obj.Size || 0;
        media.set(section, m);
    }
    return { media: [...media.values()].sort((a, b) => a.section.localeCompare(b.section)), data };
}

// Downloads the chosen library folders (media: sections from describeS3Backup) under one bucket
// folder into the local library, then puts back the chosen groups of data (data: keys of
// RESTORE_GROUPS) from its database snapshot and restarts, so everything is loaded from it.
// takeOver: this server carries on as the one backed up, under its name, so its backups go on
// into the same folder. Files already present with the same size are left alone, so a restore
// can be re-run after an interruption.
async function restoreFromS3(folder, { media = [], data = [], takeOver = false } = {}) {
    if (s3SyncStatus.running) return;
    let restart = false;
    let run = null;
    try {
        try { fs.writeFileSync(s3SyncLogPath, ''); } catch (e) { /* ignore */ }
        s3Log(`[S3] Starting restore from ${folder}/ ...`);
        run = beginS3Run();
        s3SyncStatus.running = true;
        s3SyncStatus.mode = 'restore';
        s3SyncStatus.syncedCount = 0;
        s3SyncStatus.totalCount = 0;
        s3SyncStatus.lastError = null;

        const s3 = createS3Client();
        const prefix = `${folder}/`;
        const objects = (await listS3Objects(s3, prefix)).filter(obj => {
            const rel = obj.Key.slice(prefix.length);
            return !rel.startsWith(`${S3_SYSTEM_FOLDER}/`) && media.includes(s3MediaSection(rel));
        });
        const useSnapshot = data.length > 0 || takeOver;
        s3SyncStatus.totalCount = objects.length + (useSnapshot ? 1 : 0);

        const localDir = path.join(__dirname, 'local');
        let downloaded = 0, skipped = 0, failed = 0;
        for (const obj of objects) {
            if (run.cancelled) break;
            const rel = obj.Key.slice(prefix.length);
            s3SyncStatus.currentFile = rel;
            const target = path.resolve(localDir, rel);
            // Keys are untrusted; never write outside the library folder
            if (!target.startsWith(localDir + path.sep)) {
                s3Log(`[S3] Skipping ${obj.Key}: path is outside the library`, true);
                failed++;
                s3SyncStatus.syncedCount++;
                continue;
            }
            try {
                const existing = await fsp.stat(target).catch(() => null);
                if (existing && existing.size === obj.Size) {
                    skipped++;
                    s3SyncStatus.syncedCount++;
                    continue;
                }
                s3Log(`[S3] Downloading ${rel}...`);
                await fsp.mkdir(path.dirname(target), { recursive: true });
                const { Body } = await s3.send(new GetObjectCommand({ Bucket: settings.s3.bucket, Key: obj.Key }),
                    { abortSignal: run.abort.signal });
                // Write to a temp file first so an interrupted download doesn't leave a truncated file
                const tmp = `${target}.restoring`;
                await pipeline(Body, fs.createWriteStream(tmp), { signal: run.abort.signal });
                await fsp.rename(tmp, target);
                downloaded++;
            } catch (err) {
                if (run.cancelled) {
                    await fsp.unlink(`${target}.restoring`).catch(() => {});
                    break;
                }
                failed++;
                s3Log(`[S3] Failed to download ${rel}: ${err.message}`, true);
                s3SyncStatus.lastError = `Download failed for ${rel}: ${err.message}`;
                await fsp.unlink(`${target}.restoring`).catch(() => {});
            }
            s3SyncStatus.syncedCount++;
        }
        if (downloaded > 0) markDirty(SERVER_UDN, findDeviceByUdn);
        if (media.length) s3Log(`[S3] Files: ${downloaded} downloaded, ${skipped} already present, ${failed} failed.`);

        // Cancelled: the data here is left as it is, and nothing restarts
        if (run.cancelled) {
            s3Log("[S3] Restore cancelled. The files downloaded stay; the data wasn't restored.");
            s3SyncStatus.cancelled = true;
            return;
        }

        if (useSnapshot) {
            s3SyncStatus.currentFile = 'Database snapshot';
            try {
                s3Log('[S3] Downloading the database snapshot...');
                await fsp.mkdir(path.dirname(backupSnapshotPath), { recursive: true });
                const { Body } = await s3.send(new GetObjectCommand({ Bucket: settings.s3.bucket, Key: `${prefix}${S3_DB_SNAPSHOT}` }));
                await pipeline(Body, fs.createWriteStream(backupSnapshotPath));
                const { counts, deviceName } = restoreFromSnapshot(backupSnapshotPath, data);
                if (takeOver) {
                    settings.s3.folder = folder;
                    setSetting('s3', settings.s3);
                }
                // Tags, favourites and photo changes are saved against the server's name: the
                // restored ones under the old server's, any kept here under this one's
                if (takeOver && deviceName) {
                    renameMediaKeyServer(localLibraryName(), localLibraryName(deviceName));
                    setSetting('deviceName', deviceName);
                    s3Log(`[S3] This server is now "${deviceName}", and backs up into ${folder}/`);
                } else {
                    if (takeOver) s3Log("[S3] The backup doesn't say which server it came from, so this server keeps its own name", true);
                    if (data.includes('tags')) renameMediaKeyServer(localLibraryName(deviceName), localLibraryName());
                }
                const restored = Object.entries(counts).filter(([, n]) => n).map(([table, n]) => `${table} ${n}`).join(', ');
                if (data.length) s3Log(`[S3] Restored ${data.join(', ')}${restored ? ` (${restored})` : ''}`);
                restart = true;
            } catch (err) {
                s3Log(`[S3] Failed to restore the database: ${err.message}`, true);
                s3SyncStatus.lastError = `Database restore failed: ${err.message}`;
            } finally {
                await fsp.unlink(backupSnapshotPath).catch(() => {});
            }
            s3SyncStatus.syncedCount++;
        }

        s3SyncStatus.lastRestore = new Date().toISOString();
        s3Log(`[S3] Restore complete${restart ? '. Restarting to load the restored data...' : '.'}`);
    } catch (err) {
        if (run?.cancelled) {
            s3Log('[S3] Restore cancelled.');
            s3SyncStatus.cancelled = true;
        } else {
            s3Log(`[S3] Global Restore Error: ${err.message}`, true);
            s3SyncStatus.lastError = err.message;
        }
    } finally {
        s3SyncStatus.running = false;
        s3SyncStatus.cancelling = false;
        s3SyncStatus.currentFile = '';
        s3Run = null;
    }
    if (restart) {
        // Long enough for the page to see it's restarting
        s3SyncStatus.restarting = true;
        setTimeout(restartServer, 3000);
    }
}

// Moves this server's backup to another folder in the bucket. S3 can't rename, so each file is
// copied within the bucket (nothing is uploaded again) and the original deleted once it's copied.
// A file over 5GB can't be copied in one go: it's left where it is, and the next backup uploads
// it again. Cancelled part way, what's not moved yet stays in the old folder.
async function moveS3Folder(from, to) {
    if (s3SyncStatus.running) return;
    let run = null;
    try {
        try { fs.writeFileSync(s3SyncLogPath, ''); } catch (e) { /* ignore */ }
        s3Log(`[S3] Moving the backup from ${from}/ to ${to}/ ...`);
        run = beginS3Run();
        Object.assign(s3SyncStatus, { running: true, mode: 'move', syncedCount: 0, totalCount: 0, lastError: null });
        const s3 = createS3Client();
        const bucket = settings.s3.bucket;
        const objects = await listS3Objects(s3, `${from}/`);
        s3SyncStatus.totalCount = objects.length;
        let moved = 0, failed = 0;
        for (const obj of objects) {
            if (run.cancelled) break;
            const rel = obj.Key.slice(from.length + 1);
            s3SyncStatus.currentFile = rel;
            try {
                if (obj.Size >= 5 * 1024 * 1024 * 1024) throw new Error('over 5GB, too big to copy (the next backup uploads it again)');
                await s3.send(new CopyObjectCommand({
                    Bucket: bucket,
                    Key: `${to}/${rel}`,
                    CopySource: `${bucket}/${obj.Key.split('/').map(encodeURIComponent).join('/')}`
                }), { abortSignal: run.abort.signal });
                await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: obj.Key }), { abortSignal: run.abort.signal });
                moved++;
            } catch (err) {
                if (run.cancelled) break;
                failed++;
                s3Log(`[S3] Couldn't move ${rel}: ${err.message}`, true);
                s3SyncStatus.lastError = `Move failed for ${rel}: ${err.message}`;
            }
            s3SyncStatus.syncedCount++;
        }
        if (run.cancelled) {
            s3Log(`[S3] Move cancelled after ${moved} of ${objects.length} files. The rest stay in ${from}/; ` +
                `backups go into ${to}/ from now on, and the next one uploads what isn't there.`);
            s3SyncStatus.cancelled = true;
            return;
        }
        s3Log(`[S3] Moved ${moved} files${failed ? `; ${failed} couldn't be, and stay in ${from}/` : ''}. Backups now go into ${to}/.`);
    } catch (err) {
        if (run?.cancelled) {
            s3Log('[S3] Move cancelled.');
            s3SyncStatus.cancelled = true;
        } else {
            s3Log(`[S3] Move failed: ${err.message}`, true);
            s3SyncStatus.lastError = err.message;
        }
    } finally {
        s3SyncStatus.running = false;
        s3SyncStatus.cancelling = false;
        s3SyncStatus.currentFile = '';
        s3Run = null;
    }
}

// The automatic backup runs once a day at settings.s3.time. If the server wasn't running then
// (the machine was off), it runs once the server has been up for a few minutes later that day.
const S3_STARTUP_GRACE = 5 * 60 * 1000;
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function scheduleS3Sync() {
    const startedAt = Date.now();
    setInterval(async () => {
        if (!settings.s3.enabled || s3SyncStatus.running || Date.now() - startedAt < S3_STARTUP_GRACE) return;
        const now = new Date();
        const today = localDate(now);
        if (getSetting('s3LastAutoSyncDate') === today) return;
        const [h, m] = (settings.s3.time || '03:00').split(':').map(Number);
        if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
        setSetting('s3LastAutoSyncDate', today);
        await syncToS3();
    }, 60 * 1000);
}
// Cache renderer instances to avoid recreating them on every API call
let rendererCache = new Map();
let ssdpRegistry = new Map(); // ip -> { services: Set, lastSeen: timestamp }

const ssdpClient = new Client({
    // Explicitly bind to help on multi-NIC systems
    explicitSocketBind: true,
    reuseAddr: true
});

// Search targets for OpenHome/DLNA Renderers and Media Servers
const SEARCH_TARGETS_SERVERS = [
    'urn:schemas-upnp-org:device:MediaServer:1',
    'urn:schemas-upnp-org:service:ContentDirectory:1',
    'upnp:rootdevice',
    'ssdp:all'
];

const SEARCH_TARGETS_RENDERERS = [
    'urn:schemas-upnp-org:device:MediaRenderer:1',
    'urn:schemas-upnp-org:service:AVTransport:1',
    'urn:av-openhome-org:service:Product:1',
    'urn:linn-co-uk:device:NetReceiver:1',
    'urn:schemas-upnp-org:device:ZonePlayer:1'
];

async function parseDescription(url, isServer, isRenderer) {
    try {
        console.log(`Fetching description from ${url}...`, isServer, isRenderer);
        const response = await axios.get(url, { timeout: 10000 });
        let result;
        if (typeof response.data === 'object' && response.data !== null) {
            result = response.data;
        } else if (typeof response.data === 'string' && response.data.trim().startsWith('<')) {
            const parser = new xml2js.Parser({ explicitArray: false });
            result = await parser.parseStringPromise(response.data);
        } else if (typeof response.data === 'string' && (response.data.trim().startsWith('{') || response.data.trim().startsWith('['))) {
            result = JSON.parse(response.data);
        } else {
            throw new Error(`Invalid description format: starts with ${typeof response.data === 'string' ? response.data.trim().substring(0, 5) : typeof response.data}`);
        }

        const device = result.root ? result.root.device : (result.device || result);

        const services = [];
        const extractServices = (dev, depth = 0) => {
            if (depth > 5) return; // Prevent infinite recursion
            if (!dev) return;

            if (dev.serviceList && dev.serviceList.service) {
                const list = Array.isArray(dev.serviceList.service) ? dev.serviceList.service : [dev.serviceList.service];
                list.forEach(s => {
                    services.push({
                        serviceType: s.serviceType,
                        serviceId: s.serviceId,
                        controlURL: new URL(s.controlURL, url).toString(),
                        eventSubURL: new URL(s.eventSubURL, url).toString(),
                        SCPDURL: new URL(s.SCPDURL, url).toString()
                    });
                });
            }
            if (dev.deviceList && dev.deviceList.device) {
                const subDevices = Array.isArray(dev.deviceList.device) ? dev.deviceList.device : [dev.deviceList.device];
                subDevices.forEach(d => extractServices(d, depth + 1));
            }
        };
        extractServices(device);
        console.log(`Extracted ${services.length} services from ${url}`);
        for (const service of services) {
            console.log(`Service: ${service.serviceType}`);
        }

        let type = 'unknown';
        const hasOpenHome = services.some(s => s.serviceType.includes('Playlist'));
        const manufacturer = (device.manufacturer || '').toLowerCase();
        const model = (device.modelName || '').toLowerCase();
        const hasSonos = manufacturer.includes('sonos') || model.includes('sonos') || services.some(s => s.serviceType.includes('Queue'));
        const hasAVTransport = services.some(s => s.serviceType.includes('AVTransport'));
        const hasContentDirectory = services.some(s => s.serviceType.includes('ContentDirectory'));

        const isRendererType = isRenderer || hasOpenHome || hasSonos || hasAVTransport;
        const isServerType = isServer || hasContentDirectory;

        if (isRendererType && isServerType) {
            type = 'both';
        } else if (isRendererType) {
            type = 'renderer';
        } else if (isServerType) {
            type = 'server';
        }

        let iconUrl = null;
        const iconList = device.iconList || device.IconList;
        if (iconList) {
            console.log(`[DEBUG] Found iconList for ${device.friendlyName}`);
            const icons = iconList.icon || iconList.Icon;
            if (icons) {
                const iconArray = Array.isArray(icons) ? icons : [icons];
                const bestIcon = iconArray.sort((a, b) => (parseInt(b.width) || 0) - (parseInt(a.width) || 0))[0];
                if (bestIcon && (bestIcon.url || bestIcon.URL)) {
                    iconUrl = new URL(bestIcon.url || bestIcon.URL, url).toString();
                    console.log(`[DEBUG] Selected iconUrl: ${iconUrl}`);
                }
            }
        }

        return {
            friendlyName: device.friendlyName,
            manufacturer: device.manufacturer,
            modelName: device.modelName,
            location: url,
            udn: device.UDN,
            iconUrl: iconUrl,
            services: services,
            isRenderer: isRendererType,
            isServer: isServerType,
            isSonos: hasSonos,
            protocol: hasSonos ? 'Sonos' : 'DLNA'
        };
    } catch (err) {
        console.error(`Failed to fetch description from ${url}:`, err.message);
        return null;
    }
}

async function handleSSDPMessage(headers, rinfo) {
    const location = headers.LOCATION;
    if (!location) return;

    const st = (headers.ST || headers.NT || '').toLowerCase();
    const serverHeader = (headers.SERVER || '').toLowerCase();
    const ip = rinfo.address;

    // PREVENT SELF-OVERWRITE: If this is our own local server (match by UDN), 
    // ignore the SSDP announcement. We handle our own server via manual injection 
    // to ensure it's always available with the correct services list.
    const usn = (headers.USN || '').toLowerCase();
    if (usn.includes(NETWORK_UDN.toLowerCase())) {
        return;
    }

    // Track in registry
    if (!ssdpRegistry.has(ip)) {
        ssdpRegistry.set(ip, { services: new Set(), lastSeen: Date.now() });
    }
    const regEntry = ssdpRegistry.get(ip);
    regEntry.services.add(st);
    regEntry.lastSeen = Date.now();

    // Log only if it's a first discovery of a high-value target
    const isNewHost = regEntry.services.size === 1;

    if (!devices.has(location)) {
        // Broad initial detection
        const isServer = st.includes('mediaserver') || st.includes('contentdirectory');
        const isSonosSSDP = st.includes('zoneplayer') || serverHeader.includes('sonos') || serverHeader.includes('play:');
        const isRenderer = st.includes('mediarenderer') || st.includes('avtransport') || st.includes('playlist') || isSonosSSDP;
        const isGeneric = st.includes('rootdevice') || st.includes('upnp:rootdevice');

        if (!isServer && !isRenderer && !isGeneric) {
            return;
        }

        const isLocalPath = location && location.includes('/dlna/description.xml');
        if (isLocalPath) {
            const url = new URL(location);
            if (url.hostname === getLocalIp() || url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
                return; // our own server
            }
        }

        const msgType = headers.ST ? 'Response' : (headers.NTS === 'ssdp:alive' ? 'Alive' : 'Announcement');
        console.log(`Discovered candidate via ${msgType} from ${rinfo.address} (Type: ${st})`);

        devices.set(location, {
            location,
            friendlyName: 'Discovering...',
            loading: true,
            type: isRenderer ? (isServer ? 'both' : 'renderer') : (isServer ? 'server' : 'unknown'),
            isSonos: isSonosSSDP,
            protocol: isSonosSSDP ? 'Sonos' : 'DLNA',
            isRenderer,
            isServer
        });

        const deviceDetails = await parseDescription(location, isServer, isRenderer);
        if (deviceDetails && isOwnUdn(deviceDetails.udn)) {
            devices.delete(location); // ourselves on another address
        } else if (deviceDetails) {
            const udn = deviceDetails.udn;
            const existingByUdn = udn ? devices.get(udn) : null;

            // If we already know this device by UDN, and it has moved location,
            // clean up the old location key to prevent stale "ghost" devices.
            if (existingByUdn && existingByUdn.location !== location) {
                console.log(`[DEBUG] Device ${deviceDetails.friendlyName} moved: ${existingByUdn.location} -> ${location}`);
                devices.delete(existingByUdn.location);
            }

            const merged = { ...deviceDetails, lastSeen: Date.now(), isSonos: deviceDetails.isSonos || isSonosSSDP };

            // Preserve custom name and disabled states if they exist
            if (existingByUdn) {
                if (existingByUdn.customName) merged.customName = existingByUdn.customName;
                if (existingByUdn.disabledPlayer !== undefined) merged.disabledPlayer = existingByUdn.disabledPlayer;
                if (existingByUdn.disabledServer !== undefined) merged.disabledServer = existingByUdn.disabledServer;
                if (existingByUdn.volume !== undefined) merged.volume = existingByUdn.volume;
            }

            devices.set(location, merged);
            if (udn) {
                devices.set(udn, merged);
            }
            saveDevices();
        } else {
            console.log("Removing device: " + location);
            devices.delete(location);
        }
    } else {
        const device = devices.get(location);
        if (device) {
            device.lastSeen = Date.now();

            // Re-fetch description if iconUrl is missing or if it was marked as loading previously
            // This ensures existing saved devices get their icons updated
            if (!device.iconUrl && !device.loading && (!device.lastIconCheck || Date.now() - device.lastIconCheck > 3600000)) {
                device.lastIconCheck = Date.now();
                console.log(`Re-fetching description for ${device.friendlyName} to check for icons...`);
                // We use a separate async function to not block the SSDP handler
                (async () => {
                    const details = await parseDescription(location, device.isServer, device.isRenderer);
                    if (details && details.iconUrl) {
                        console.log(`Found missing icon for ${device.friendlyName}: ${details.iconUrl}`);
                        Object.assign(device, details);
                        saveDevices();
                    }
                })();
            }

            if (device.udn) {
                const udnDevice = devices.get(device.udn);
                if (udnDevice) udnDevice.lastSeen = Date.now();
            }
        }
    }
}

ssdpClient.on('response', (headers, statusCode, rinfo) => handleSSDPMessage(headers, rinfo));
ssdpClient.on('advertise-alive', (headers, rinfo) => handleSSDPMessage(headers, rinfo));

ssdpClient.on('advertise-bye', (headers, rinfo) => {
    const location = headers.LOCATION;
    if (location && devices.has(location)) {
        const device = devices.get(location);
        console.log(`Device left: ${device ? device.friendlyName : location}`);
        devices.delete(location);
        if (device && device.udn) devices.delete(device.udn);
        saveDevices();
    }
});




function startSonosDiscovery() {
    console.log('Initializing Sonos discovery listener...');
    try {
        const sonosDiscovery = DeviceDiscovery();
        sonosDiscovery.on('DeviceAvailable', async (sonosDevice) => {
            const host = sonosDevice.host;
            const location = `http://${host}:1400/xml/device_description.xml`;
            const existingDevice = devices.get(location);
    
            if (!existingDevice || existingDevice.loading || !existingDevice.isRenderer) {
                console.log(`Sonos library found/updated candidate: ${host}`);
                devices.set(location, {
                    location,
                    friendlyName: `Discovering Sonos (${host})...`,
                    loading: true,
                    type: 'both',
                    isSonos: true,
                    isRenderer: true,
                    isServer: true
                });
                const deviceDetails = await parseDescription(location, true, true);
                if (deviceDetails) {
                    console.log(`Successfully discovered Sonos: ${deviceDetails.friendlyName}`);
                    const existing = devices.get(location) || (deviceDetails.udn ? devices.get(deviceDetails.udn) : null);
                    const merged = { ...deviceDetails, loading: false, lastSeen: Date.now() };
    
                    // Preserve custom name and disabled states if they exist
                    if (existing) {
                        if (existing.customName) merged.customName = existing.customName;
                        if (existing.disabledPlayer !== undefined) merged.disabledPlayer = existing.disabledPlayer;
                        if (existing.disabledServer !== undefined) merged.disabledServer = existing.disabledServer;
                    }
    
                    devices.set(location, merged);
                    if (deviceDetails.udn) {
                        devices.set(deviceDetails.udn, merged);
                    }
                    saveDevices();
                } else {
                    console.warn(`Failed to discover Sonos details for ${host}`);
                    if (!existingDevice) devices.delete(location);
                    else existingDevice.loading = false;
                }
            } else {
                // Update last seen
                existingDevice.lastSeen = Date.now();
            }
        });
    
        sonosDiscovery.on('error', (err) => {
            console.error('Sonos discovery error:', err.message);
        });
    } catch (err) {
        console.error('Failed to start Sonos discovery:', err.message);
    }
}


app.post('/api/discover', async (_req, res) => {
    console.log('Manual discovery triggered - Searching for specific targets...');
    ssdpClient.search('ssdp:all');
    // Search for specific targets as well
    SEARCH_TARGETS_SERVERS.forEach(t => ssdpClient.search(t));
    SEARCH_TARGETS_RENDERERS.forEach(t => ssdpClient.search(t));
    serverAudio.scan();

    res.json({ success: true });
});

app.post('/api/airplay/discover', async (_req, res) => {
    if (airplayManager) {
        const result = await airplayManager.triggerDiscovery();
        return res.json(result);
    }
    res.status(500).json({ error: 'AirPlay Manager not initialized' });
});

app.post('/api/airplay/stop-discovery', async (_req, res) => {
    if (airplayManager) {
        const result = await airplayManager.stopDiscovery();
        return res.json(result);
    }
    res.status(500).json({ error: 'AirPlay Manager not initialized' });
});

// Perform initial discovery on startup
function startSsdpDiscovery() {
    console.log('Performing startup SSDP discovery...');
    ssdpClient.search('ssdp:all');
    SEARCH_TARGETS_SERVERS.forEach(t => ssdpClient.search(t));
    SEARCH_TARGETS_RENDERERS.forEach(t => ssdpClient.search(t));
}


/*setInterval(() => {
    const now = Date.now();
    for (const [location, device] of devices) {
        if (now - device.lastSeen > 5 * 60000) {
            console.log(`Device ${device.friendlyName} (${location}) has not been seen in 5 minutes, removing...`);
            devices.delete(location);
            // Also remove from renderer cache if it exists
            if (device.udn && rendererCache.has(device.udn)) {
                rendererCache.delete(device.udn);
            }
        }
    }
}, 5000);*/

// Helper function to get or create a cached renderer
function getRenderer(device) {
    if (device.udn === BROWSER_PLAYER_UDN) {
        if (!rendererCache.has(BROWSER_PLAYER_UDN)) {
            rendererCache.set(BROWSER_PLAYER_UDN, new VirtualRenderer(device));
        }
        return rendererCache.get(BROWSER_PLAYER_UDN);
    }

    if (device.isServerAudio) return serverAudio.getRenderer(device);

    if (device.isAirPlay || device.protocol === 'AirPlay') {
        if (airplayManager) {
            return airplayManager.getRenderer(device);
        }
        return new Renderer(device);
    }

    if (!device.udn) {
        // If no UDN, create a new instance (shouldn't happen normally)
        return new Renderer(device);
    }

    if (!rendererCache.has(device.udn)) {
        rendererCache.set(device.udn, new Renderer(device));
    }

    return rendererCache.get(device.udn);
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/browse/:udn', async (req, res) => {
    const { udn } = req.params;
    const { objectId = '0' } = req.query;

    const device = Array.from(devices.values())
        .filter(d => d.udn === udn)
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];

    if (!device) return res.status(404).json({ error: 'Device not found' });

    if (device.loading) {
        return res.status(503).json({ error: 'Device is still being discovered, please try again' });
    }

    if (!device.isPeer && (!device.services || device.services.length === 0)) {
        return res.status(400).json({ error: 'Device has no services available. Try refreshing the device list.' });
    }

    try {
        const server = createMediaServer(device);
        const items = await server.browse(objectId);
        // Favourites get a heart in the file browser, and photos show their other tags in grid view.
        // tagKey is what tags are saved against, so tags added elsewhere can find their item.
        for (const item of items) {
            if (!item.uri) continue;
            const key = mediaKey(item.uri);
            const tags = settings.fileTags?.[key] || [];
            if (tags.includes('fav')) item.fav = true;
            const others = tags.filter(t => t !== 'fav');
            if (others.length) item.tags = others;
            item.tagKey = key;
        }
        res.json({ objectId, items });
    } catch (err) {
        console.error('Failed to browse device:', err.message);
        // A peer's errors say what to do about them ("enter the password again", ...)
        res.status(err instanceof PeerError ? (err.status || 502) : 500).json({ error: err.message, code: err.code });
    }
});

app.get('/api/stats', (req, res) => {
    try {
        const topTracks = getTopTracks(100);
        const topAlbums = getTopAlbums(100);
        res.json({ tracks: topTracks, albums: topAlbums });
    } catch (err) {
        console.error('Failed to get stats:', err);
        res.status(500).json({ error: 'Failed to retrieve statistics' });
    }
});

app.post('/api/stats/track-played', express.json(), (req, res) => {
    const { title, artist, album, serverUdn, playerUdn } = req.body;
    if (!title) return res.status(400).json({ error: 'Title is required' });

    // Resolve names from UDNs if possible
    let serverName = 'Unknown Server';
    let playerName = 'Unknown Player';

    if (serverUdn) {
        const server = devices.get(serverUdn);
        if (server) serverName = server.friendlyName;
    }

    if (playerUdn) {
        const player = devices.get(playerUdn);
        if (player) playerName = player.friendlyName;
    }

    try {
        logPlay({
            title,
            artist,
            album,
            serverUdn,
            serverName,
            playerUdn,
            playerName
        });
        res.json({ success: true });
    } catch (err) {
        console.error('Failed to log play:', err);
        res.status(500).json({ error: 'Failed to record play history' });
    }
});

// Proxy endpoint for images from DLNA servers (to avoid CORS issues)
app.get('/api/proxy-image', async (req, res) => {
    const { url } = req.query;
    if (!url) {
        return res.status(400).send('Missing url parameter');
    }

    if (!url.startsWith('http')) {
        // Skip proxying for local relative paths
        return res.status(400).send('Invalid URL: must be absolute (http/https)');
    }

    const abort = new AbortController();
    res.on('close', () => abort.abort());
    try {
        console.log(`[PROXY] Fetching image from: ${url}`);
        const response = await axios.get(url, {
            responseType: 'arraybuffer',
            // 5s is plenty on this network, but a full-size photo over the peer link can take longer
            timeout: url.includes('/peer-media/') ? 30000 : 5000,
            signal: abort.signal,
            headers: {
                'User-Agent': 'AMMUI/1.0'
            }
        });

        // Forward the content type
        const contentType = response.headers['content-type'] || 'image/jpeg';
        res.set('Content-Type', contentType);
        res.set('Cache-Control', 'public, max-age=3600'); // Cache for 1 hour
        res.send(response.data);
    } catch (err) {
        if (abort.signal.aborted) return; // nobody's waiting for it any more
        console.warn(`[PROXY] Failed to fetch image from ${url}:`, err.code || err.message);
        res.status(502).send('Failed to fetch image from remote device'); // 502 Bad Gateway is more appropriate
    }
});

// On an https:// page the browser won't load plain http:// audio, video or images, and DLNA
// servers only speak http, so the page streams those through here. Range requests are passed
// on so seeking still works.
app.get('/api/media-proxy', async (req, res) => {
    const url = String(req.query.url || '');
    if (!/^http:\/\//i.test(url)) return res.status(400).send('Invalid URL: must be http://');

    const abort = new AbortController();
    res.on('close', () => abort.abort());
    try {
        const upstream = await fetch(url, {
            headers: req.headers.range ? { Range: req.headers.range } : {},
            signal: abort.signal,
        });
        res.status(upstream.status);
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag', 'cache-control']) {
            const v = upstream.headers.get(h);
            if (v) res.set(h, v);
        }
        if (!upstream.body) return res.end();
        Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
    } catch (err) {
        if (abort.signal.aborted) return;
        console.warn(`[MEDIA-PROXY] Failed to fetch ${url}:`, err.cause?.code || err.message);
        if (!res.headersSent) res.status(502).send('Failed to fetch media from remote device');
    }
});

// Why a port can't be listened on, in words
const listenProblem = (err, p) => err.code === 'EADDRINUSE' ? `Port ${p} is in use by another program`
    : err.code === 'EACCES' ? `This computer doesn't let AMMUI use port ${p}` : err.message;

// The HTTP and HTTPS ports (Settings). New ones are checked by opening them briefly, then take effect on restart.
app.get('/api/settings/port', (req, res) => {
    res.json({
        httpPort: savedPort('httpPort'), httpsPort: savedPort('httpsPort'),
        httpError: httpListenError, httpsError: httpsListenError,
    });
});

app.post('/api/settings/port', express.json(), async (req, res) => {
    const wanted = { httpPort: Number(req.body?.httpPort), httpsPort: Number(req.body?.httpsPort) };
    const running = { httpPort: port, httpsPort };
    for (const p of Object.values(wanted)) {
        if (!Number.isInteger(p) || p < 1 || p > 65535) return res.status(400).json({ error: 'A port must be a whole number from 1 to 65535' });
    }
    if (wanted.httpPort === wanted.httpsPort) return res.status(400).json({ error: 'HTTP and HTTPS need different ports' });
    for (const key of ['httpPort', 'httpsPort']) {
        // A port this server already has open is fine for either of them
        if (Object.values(running).includes(wanted[key])) continue;
        const problem = await new Promise(resolve => {
            const probe = net.createServer()
                .once('error', err => resolve(listenProblem(err, wanted[key])))
                .once('listening', () => probe.close(() => resolve(null)))
                .listen(wanted[key]);
        });
        if (problem) return res.status(400).json({ error: problem });
    }
    setSetting('httpPort', wanted.httpPort);
    setSetting('httpsPort', wanted.httpsPort);
    const restart = wanted.httpPort !== port || wanted.httpsPort !== httpsPort;
    res.json({ ...wanted, restart });
    if (restart) {
        console.log(`[PORTS] Changed to HTTP ${wanted.httpPort}, HTTPS ${wanted.httpsPort}; restarting.`);
        setTimeout(restartServer, 500);
    }
});

// Addresses for the Settings page, and the CA certificate a device installs to trust them.
app.get('/api/https/info', (req, res) => {
    const { dns, ips } = localHostNames(settings.deviceName);
    // The server's own .local name first: the one to use
    const local = localNameFor(settings.deviceName);
    const hosts = [...new Set([...(local ? [local] : []), ...ips.filter(ip => ip !== '127.0.0.1'), ...dns.filter(h => h !== 'localhost')])];
    res.json({
        httpsPort,
        available: fs.existsSync(caCertificatePath(certsDir)),
        urls: hosts.map(h => `${httpsOrigin(h)}/`),
    });
});

app.get('/api/https/ca.crt', (req, res) => {
    const caPath = caCertificatePath(certsDir);
    if (!fs.existsSync(caPath)) return res.status(404).send('HTTPS is not set up');
    res.set('Content-Type', 'application/x-x509-ca-cert');
    res.set('Content-Disposition', 'attachment; filename="ammui-ca.crt"');
    res.sendFile(caPath);
});

// Browsers can't trust a certificate themselves, so Windows devices get a script that adds the CA
// to the current user's trusted roots (no admin needed; Windows asks the user to confirm).
app.get('/api/https/trust-ammui.cmd', (req, res) => {
    const caPath = caCertificatePath(certsDir);
    if (!fs.existsSync(caPath)) return res.status(404).send('HTTPS is not set up');
    const pem = fs.readFileSync(caPath, 'utf8').trim().split(/\r?\n/);
    const script = [
        '@echo off',
        'title Trust the AMMUI certificate',
        'set "CRT=%TEMP%\\ammui-ca.crt"',
        '(',
        ...pem.map(line => `echo ${line}`),
        ') > "%CRT%"',
        'echo Adding the AMMUI certificate to this Windows user\'s trusted certificates.',
        'echo Choose Yes in the Windows security warning that appears.',
        'echo.',
        'certutil -user -addstore Root "%CRT%" >nul',
        'if errorlevel 1 (echo The certificate was NOT installed.) else (echo Done. Restart your browser to remove the warning.)',
        'del "%CRT%" >nul 2>&1',
        'echo.',
        'pause',
        '',
    ].join('\r\n');
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', 'attachment; filename="trust-ammui.cmd"');
    res.send(script);
});

// iPhone / iPad: a configuration profile carrying the CA, which Safari offers to install. iOS still
// makes the user turn on full trust for it in Certificate Trust Settings; nothing can skip that.
app.get('/api/https/ammui.mobileconfig', (req, res) => {
    const caPath = caCertificatePath(certsDir);
    if (!fs.existsSync(caPath)) return res.status(404).send('HTTPS is not set up');
    const ca = new crypto.X509Certificate(fs.readFileSync(caPath));
    // Stable ids per CA, so installing again replaces the profile rather than adding a second one.
    const hash = crypto.createHash('sha256').update(ca.raw).digest('hex');
    const uuid = n => {
        const h = hash.slice(n * 32, n * 32 + 32);
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`.toUpperCase();
    };
    const id = `local.ammui.ca.${hash.slice(0, 12)}`;
    const name = xmlEscape(ca.subject.match(/^CN=(.*)$/m)?.[1] ?? 'AMMUI Local CA');
    const profile = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>PayloadContent</key>
    <array>
        <dict>
            <key>PayloadCertificateFileName</key><string>ammui-ca.crt</string>
            <key>PayloadContent</key><data>${ca.raw.toString('base64')}</data>
            <key>PayloadDisplayName</key><string>${name}</string>
            <key>PayloadIdentifier</key><string>${id}.root</string>
            <key>PayloadType</key><string>com.apple.security.root</string>
            <key>PayloadUUID</key><string>${uuid(1)}</string>
            <key>PayloadVersion</key><integer>1</integer>
        </dict>
    </array>
    <key>PayloadDescription</key><string>Lets this device open AMMUI over HTTPS without a warning. After installing, turn it on under Settings, General, About, Certificate Trust Settings.</string>
    <key>PayloadDisplayName</key><string>AMMUI</string>
    <key>PayloadIdentifier</key><string>${id}</string>
    <key>PayloadRemovalDisallowed</key><false/>
    <key>PayloadType</key><string>Configuration</string>
    <key>PayloadUUID</key><string>${uuid(0)}</string>
    <key>PayloadVersion</key><integer>1</integer>
</dict>
</plist>
`;
    res.set('Content-Type', 'application/x-apple-aspen-config');
    res.set('Content-Disposition', 'inline; filename="ammui.mobileconfig"');
    res.send(profile);
});

// ---------------------------------------------------------------------------
// Image thumbnail cache — the file browser was loading full-resolution photos
// (often several MB / tens of megapixels) just to paint a 24px list icon or a
// ~130px grid tile, which made scrolling photo folders very slow. This serves a
// small, cached JPEG instead. Falls back to the original image whenever the
// source isn't a local file, ffmpeg isn't installed, or conversion fails, so it
// can never make the browser worse than before.
// ---------------------------------------------------------------------------
const thumbCacheDir = path.join(baseDataDir, 'cache', 'thumbs');
fs.mkdirSync(thumbCacheDir, { recursive: true });
const thumbLocalRoot = path.join(__dirname, 'local');

let ffmpegUnavailable = false;
const thumbInflight = new Map();          // cacheFile -> Promise (dedupe concurrent requests)
let thumbActive = 0;
const thumbWaiters = [];
const THUMB_MAX_CONCURRENT = 4;           // cap ffmpeg processes for a big folder

// Probe once at startup so we can skip straight to redirect if ffmpeg is missing.
execAsync('ffmpeg -version', { windowsHide: true }).catch(() => {
    ffmpegUnavailable = true;
    console.warn('[THUMB] ffmpeg not found on PATH — photo browser will use full-size images (slower). Install ffmpeg for fast thumbnails.');
});

// ---------------------------------------------------------------------------
// HEIC photos (what iPhones take). Few browsers and no DLNA players can show them, so a local one
// is sent as a JPEG, converted with ffmpeg the first time and kept in a cache. The file itself is
// never changed, and is what /local-files gives with ?original=1 (its date, place and camera are
// only in there). Without a working ffmpeg the original is sent, which Safari can show.
// ---------------------------------------------------------------------------
const isHeic = p => /\.hei[cf]$/i.test(p);
const heicCacheDir = path.join(baseDataDir, 'cache', 'heic');
fs.mkdirSync(heicCacheDir, { recursive: true });
const heicInflight = new Map(); // cacheFile -> Promise

// The path of the JPEG for a HEIC file. Rejects when it can't be converted.
async function heicAsJpeg(srcPath, stat) {
    const key = crypto.createHash('md5').update(`${srcPath}|${stat.mtimeMs}|${stat.size}`).digest('hex');
    const cacheFile = path.join(heicCacheDir, key + '.jpg');
    if (fs.existsSync(cacheFile)) return cacheFile;
    if (ffmpegUnavailable) throw new Error('ffmpeg is needed to convert it');
    if (!heicInflight.has(cacheFile)) {
        heicInflight.set(cacheFile, runThumbTask(() => convertHeic(srcPath, cacheFile)).finally(() => heicInflight.delete(cacheFile)));
    }
    await heicInflight.get(cacheFile);
    return cacheFile;
}

async function convertHeic(srcPath, destPath) {
    const tmp = path.join(heicCacheDir, crypto.randomBytes(8).toString('hex') + '.jpg');
    try {
        // No -vf: ffmpeg puts an iPhone photo together from its tiles with a filter of its own, and
        // refuses another. It also turns it the right way up.
        await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', srcPath, '-frames:v', '1', '-q:v', '3', '-y', tmp],
            { windowsHide: true, timeout: 60000 });
        // ffmpeg before 7.1 doesn't know about the tiles, and makes a picture of just one
        const longest = d => Math.max(d.width, d.height);
        const [from, to] = [srcPath, tmp].map(f => sizeOf(fs.readFileSync(f)));
        if (longest(to) < longest(from)) throw new Error('this ffmpeg is too old for HEIC photos (7.1 or newer is needed)');
        await fs.promises.rename(tmp, destPath);
    } catch (err) {
        await fs.promises.unlink(tmp).catch(() => { });
        if (err.code === 'ENOENT' && err.path === 'ffmpeg') ffmpegUnavailable = true;
        throw err;
    }
}

async function serveHeicAsJpeg(req, res, next) {
    if (!isHeic(req.path) || !['GET', 'HEAD'].includes(req.method) || req.query.original) return next();
    let srcPath = '';
    try {
        srcPath = path.resolve(thumbLocalRoot, '.' + decodeURIComponent(req.path));
        if (!srcPath.startsWith(thumbLocalRoot + path.sep)) return next();
        const jpeg = await heicAsJpeg(srcPath, await fs.promises.stat(srcPath));
        res.set('Access-Control-Allow-Origin', '*');
        res.type('image/jpeg');
        res.sendFile(jpeg);
    } catch (err) {
        if (err.code !== 'ENOENT') console.warn(`[HEIC] ${path.basename(srcPath)}: ${String(err.message).split('\n')[0]}`);
        next();
    }
}

// Where to fetch a photo as it is, from this server or another AMMUI
function originalUrl(uri) {
    try {
        const url = new URL(uri);
        if (!isHeic(url.pathname) || !url.pathname.includes('/local-files/')) return uri;
        url.searchParams.set('original', '1');
        return url.href;
    } catch { return uri; }
}

// fpcalc (Chromaprint) is needed to generate the acoustic fingerprint the
// AcoustID lookup requires. Probe once so the "Identify with AcoustID" button
// can fail early with a helpful message instead of a cryptic spawn error.
let fpcalcUnavailable = false;
execAsync('fpcalc -version', { windowsHide: true }).catch(() => {
    fpcalcUnavailable = true;
    console.warn('[ACOUSTID] fpcalc not found on PATH — "Identify with AcoustID" will be unavailable. Install Chromaprint (fpcalc) to enable it.');
});

// yt-dlp lets us play YouTube videos that have embedding disabled by extracting the
// real stream instead of relying on the (blocked) iframe embed player. Probe once so
// the frontend knows whether to offer local playback or just fall back to a new tab.
let ytDlpUnavailable = false;
execAsync('yt-dlp --version', { windowsHide: true }).catch(() => {
    ytDlpUnavailable = true;
    console.warn('[YOUTUBE] yt-dlp not found on PATH — non-embeddable videos will open on youtube.com instead of playing locally. Install yt-dlp to enable local playback for those.');
});

// External programs the app shells out to, for the Settings → Tools page. Each is probed
// fresh on request, and a successful probe clears the matching "unavailable" flag so a
// program installed since startup is picked up without a restart.
// `helper` is what the installer calls it, for those it can install (see startToolInstall).
const EXTERNAL_TOOLS = [
    { id: 'ffmpeg', name: 'FFmpeg', helper: 'ffmpeg', cmd: ['ffmpeg', '-version'],
      usedFor: 'Converting phone (HEVC) videos so browsers can play them, photo and video thumbnails, AirPlay streaming, and playing YouTube videos locally',
      install: { win32: 'winget install Gyan.FFmpeg', other: 'sudo apt-get install ffmpeg' },
      onFound: () => { ffmpegUnavailable = false; } },
    { id: 'ffprobe', name: 'FFprobe', helper: 'ffmpeg', cmd: ['ffprobe', '-version'],
      usedFor: 'Detecting which videos need converting before the browser can play them (installed with FFmpeg)',
      install: { win32: 'winget install Gyan.FFmpeg', other: 'sudo apt-get install ffmpeg' } },
    { id: 'yt-dlp', name: 'yt-dlp', helper: 'yt-dlp', cmd: ['yt-dlp', '--version'],
      usedFor: 'Playing YouTube videos that have embedding disabled inside the app (also needs FFmpeg)',
      install: { win32: 'winget install yt-dlp.yt-dlp', other: 'sudo apt-get install yt-dlp' },
      onFound: () => { ytDlpUnavailable = false; } },
    { id: 'fpcalc', name: 'fpcalc (Chromaprint)', helper: 'fpcalc', cmd: ['fpcalc', '-version'],
      usedFor: 'Identify with AcoustID (audio fingerprinting)',
      install: { win32: 'Download from https://acoustid.org/chromaprint and put fpcalc.exe on your PATH', other: 'sudo apt-get install libchromaprint-tools' },
      onFound: () => { fpcalcUnavailable = false; } },
    { id: 'mpv', name: 'mpv', helper: 'mpv', cmd: ['mpv', '--version'],
      usedFor: 'Playing music on Bluetooth and wired speakers connected to the server',
      install: { win32: 'winget install shinchiro.mpv, or put mpv.exe from https://mpv.io/installation in the AMMUI folder', other: 'sudo apt-get install mpv' },
      onFound: () => { serverAudio.rescan(); } },
    { id: 'iphone', name: 'iPhone tools (libimobiledevice)', helper: 'iphone', cmd: ['afcclient', '--version'],
      usedFor: 'Copying photos and videos from an iPhone plugged into the server (Settings → File Sync)',
      install: { win32: 'winget install Apple.AppleMobileDeviceSupport, and unzip https://github.com/jrjr/libimobiledevice-windows/releases into an iphone-tools folder in the AMMUI folder', other: 'sudo apt-get install libimobiledevice-utils usbmuxd (version 1.4 or newer)' } },
    { id: 'git', name: 'Git', helper: 'git', cmd: ['git', '--version'],
      usedFor: 'Update & Restart (downloads new versions of the app)',
      install: { win32: 'winget install Git.Git', other: 'sudo apt-get install git' } },
    { id: 'npm', name: 'npm', cmd: ['npm', '--version'], shell: true,
      usedFor: 'Installing new packages during Update & Restart (comes with Node.js)',
      install: { win32: 'winget install OpenJS.NodeJS.LTS', other: 'sudo apt-get install npm' } },
];

// The file a no-shell spawn(name) would launch, searched the way Node does: each PATH entry
// in turn (unlike a shell, not the working folder); on Windows only .com/.exe count, never .cmd/.bat.
function resolveLikeSpawn(name, cwd = process.cwd()) {
    const isWin = process.platform === 'win32';
    const dirs = (process.env.PATH || '').split(path.delimiter)
        .map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
    const names = isWin ? [`${name}.com`, `${name}.exe`] : [name];
    for (const dir of dirs) {
        for (const n of names) {
            const full = path.resolve(cwd, dir, n);
            try { if (fs.statSync(full).isFile()) return full; } catch { /* missing, or a broken link */ }
        }
    }
    return null;
}

// Every match the OS command lookup finds (where / which -a), for comparison.
async function shellLookup(name) {
    try {
        const { stdout } = await execAsync(process.platform === 'win32' ? `where ${name}` : `which -a ${name}`, { windowsHide: true, timeout: 10000 });
        return stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    } catch { return []; }
}

app.get('/api/tools/status', async (_req, res) => {
    addInstalledToolsToPath(); // for one installed since startup
    const tools = await Promise.all(EXTERNAL_TOOLS.map(async tool => {
        let found = false, version = '', error = '';
        const shellPaths = await shellLookup(tool.cmd[0]);
        // A shell-launched tool (npm) runs whatever the shell lookup finds first.
        const launches = tool.shell ? (shellPaths[0] || null) : resolveLikeSpawn(tool.cmd[0]);
        try {
            // Launched the way the app itself runs them (no shell), so a program only a shell
            // can find (e.g. a .cmd wrapper) doesn't show as found while the feature still fails.
            // npm is the exception: on Windows it is npm.cmd, which the update step runs via a shell.
            const [file, ...args] = tool.cmd;
            const { stdout, stderr } = tool.shell
                ? await execAsync(tool.cmd.join(' '), { windowsHide: true, timeout: 10000 })
                : await execFileAsync(file, args, { windowsHide: true, timeout: 10000 });
            found = true;
            version = (stdout || stderr || '').split(/\r?\n/).find(l => l.trim())?.trim().slice(0, 120) || '';
            tool.onFound?.();
        } catch (e) {
            // 0xC0000135: Windows couldn't find a DLL the program needs
            error = e.code === 0xC0000135 ? 'a DLL it needs is missing from this PC' : String(e.code || e.message || '');
        }
        return {
            id: tool.id, name: tool.name, usedFor: tool.usedFor, found, version, error, launches, shellPaths,
            install: process.platform === 'win32' ? tool.install.win32 : tool.install.other,
            canInstall: !!tool.helper && !!toolInstaller()
        };
    }));
    res.json({ platform: process.platform, tools, installing: toolInstall });
});

// The Install buttons on Settings → Tools run this copy's installer for the one program, so it's
// installed exactly as a new setup would: into the app folder, or by the system's package manager.
const TOOL_INSTALL_TIMEOUT_MS = 20 * 60 * 1000;
let toolInstall = null; // the latest: { id, name, running, message, error }

function toolInstaller() {
    const file = path.join(__dirname, 'installer', process.platform === 'win32' ? 'ammui-setup.cmd' : 'ammui-setup.sh');
    return !isPkg && ['win32', 'linux'].includes(process.platform) && fs.existsSync(file) ? file : null;
}

function startToolInstall(tool) {
    const isWin = process.platform === 'win32';
    const installer = toolInstaller();
    const job = toolInstall = { id: tool.id, name: tool.name, running: true, message: 'Starting...', error: null };
    const env = { ...process.env, AMMUI_HELPER: tool.helper, AMMUI_INSTALL_DIR: __dirname, AMMUI_SELF: installer };
    // On Windows as the .cmd starts itself, without its pause at the end
    const child = isWin
        ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'iex ([IO.File]::ReadAllText($env:AMMUI_SELF))'],
            { env, cwd: __dirname, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn('bash', [installer, __dirname], { env, cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
    console.log(`[TOOLS] Installing ${tool.name}...`);

    let problem = '';
    const onLine = line => {
        const text = line.trim();
        if (!text) return;
        console.log(`[TOOLS] ${text}`);
        job.message = text;
        if (/^(WARNING|ERROR): /.test(text)) problem = text.replace(/^\w+: /, '');
    };
    for (const stream of [child.stdout, child.stderr]) readline.createInterface({ input: stream }).on('line', onLine);

    const timer = setTimeout(() => { problem = 'It took too long, so it was stopped.'; child.kill(); }, TOOL_INSTALL_TIMEOUT_MS);
    const finish = code => {
        if (!job.running) return;
        clearTimeout(timer);
        addInstalledToolsToPath();
        if (code !== 0) {
            job.error = problem || `${tool.name} could not be installed.`;
            if (!isWin) job.error += " If installing it needs a password, run the command shown on the server instead.";
        }
        job.running = false;
        console.log(`[TOOLS] ${tool.name}: ${job.error || 'installed'}`);
    };
    child.once('error', err => { problem = err.message; finish(-1); });
    child.once('close', finish);
}

app.post('/api/tools/:id/install', (req, res) => {
    const tool = EXTERNAL_TOOLS.find(t => t.id === req.params.id);
    if (!tool?.helper || !toolInstaller()) return res.status(400).json({ error: "That can't be installed from here" });
    if (toolInstall?.running) return res.status(409).json({ error: `${toolInstall.name} is still being installed` });
    startToolInstall(tool);
    res.status(202).json(toolInstall);
});

app.get('/api/tools/install', (_req, res) => res.json(toolInstall));

function runThumbTask(task) {
    return new Promise((resolve, reject) => {
        const start = () => {
            thumbActive++;
            task().then(resolve, reject).finally(() => {
                thumbActive--;
                if (thumbWaiters.length) thumbWaiters.shift()();
            });
        };
        if (thumbActive < THUMB_MAX_CONCURRENT) start();
        else thumbWaiters.push(start);
    });
}

function generateThumb(srcPath, destPath, width) {
    return new Promise((resolve, reject) => {
        const tmp = path.join(thumbCacheDir, crypto.randomBytes(8).toString('hex') + '.jpg');
        const proc = spawn('ffmpeg', [
            '-hide_banner', '-loglevel', 'error',
            '-i', srcPath,
            '-map_metadata', '-1',
            '-vf', `scale='min(${width},iw)':-2`,
            '-frames:v', '1',
            '-q:v', '5',
            '-y', tmp
        ], { windowsHide: true });

        let stderr = '';
        proc.stderr.on('data', d => { stderr += d.toString(); });
        proc.on('error', err => {
            if (err.code === 'ENOENT') ffmpegUnavailable = true;
            fs.promises.unlink(tmp).catch(() => {});
            reject(err);
        });
        proc.on('close', code => {
            if (code === 0) {
                fs.promises.rename(tmp, destPath).then(resolve, reject);
            } else {
                fs.promises.unlink(tmp).catch(() => {});
                reject(new Error(`ffmpeg exited ${code}: ${stderr.trim().slice(0, 200)}`));
            }
        });
    });
}

// Without ffmpeg, small tiles can still use the preview JPEG most cameras/phones embed in the
// EXIF block (~160px, read from the file header so it's fast). That preview carries no
// orientation of its own, so the original's is copied onto it for the browser to apply.
const EMBEDDED_THUMB_MAX_WIDTH = 256;

async function writeEmbeddedThumb(srcPath, destPath) {
    const buf = await exifr.thumbnail(srcPath);
    if (!buf || !buf.length) throw new Error('no embedded thumbnail');
    let jpeg = Buffer.from(buf);
    const orientation = await exifr.orientation(srcPath).catch(() => null);
    if (orientation && orientation !== 1) {
        const exifBytes = piexif.dump({ '0th': { [piexif.ImageIFD.Orientation]: orientation } });
        jpeg = Buffer.from(piexif.insert(exifBytes, jpeg.toString('binary')), 'binary');
    }
    const tmp = path.join(thumbCacheDir, crypto.randomBytes(8).toString('hex') + '.jpg');
    await fs.promises.writeFile(tmp, jpeg);
    await fs.promises.rename(tmp, destPath);
}

app.get('/api/thumb', async (req, res) => {
    const rawUri = req.query.uri;
    if (!rawUri) return res.status(400).send('Missing uri');

    let width = parseInt(req.query.w, 10) || 400;
    width = Math.max(80, Math.min(1024, width));

    // Map the request back to a file inside the local media root.
    let relPath = null;
    const marker = '/local-files/';
    const markerIdx = rawUri.indexOf(marker);
    if (markerIdx !== -1) {
        try { relPath = decodeURIComponent(rawUri.slice(markerIdx + marker.length)); }
        catch { relPath = rawUri.slice(markerIdx + marker.length); }
    }

    // Remote DLNA image → just hand back the original.
    if (relPath === null) return res.redirect(302, rawUri);

    const srcPath = path.resolve(thumbLocalRoot, relPath);
    if (srcPath !== thumbLocalRoot && !srcPath.startsWith(thumbLocalRoot + path.sep)) {
        return res.status(403).send('Forbidden');
    }

    let stat;
    try { stat = await fs.promises.stat(srcPath); }
    catch { return res.redirect(302, rawUri); }

    const key = crypto.createHash('md5')
        .update(`${srcPath}|${width}|${stat.mtimeMs}|${stat.size}`)
        .digest('hex');
    const cacheFile = path.join(thumbCacheDir, key + '.jpg');

    const sendCached = () => {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
        res.type('image/jpeg');
        res.sendFile(cacheFile);
    };

    if (fs.existsSync(cacheFile)) return sendCached();

    if (!ffmpegUnavailable) {
        try {
            if (!thumbInflight.has(cacheFile)) {
                thumbInflight.set(cacheFile,
                    // A HEIC's is made from its JPEG (converted first, not inside this task: it has one of its own)
                    (isHeic(srcPath) ? heicAsJpeg(srcPath, stat) : Promise.resolve(srcPath))
                        .then(from => runThumbTask(() => generateThumb(from, cacheFile, width)))
                        .finally(() => thumbInflight.delete(cacheFile)));
            }
            await thumbInflight.get(cacheFile);
            return sendCached();
        } catch (err) {
            if (!ffmpegUnavailable) console.warn(`[THUMB] ${path.basename(srcPath)}: ${err.message}`);
        }
    }

    if (width <= EMBEDDED_THUMB_MAX_WIDTH) {
        const embeddedFile = cacheFile.replace(/\.jpg$/, '-exif.jpg');
        const sendEmbedded = () => {
            res.set('Cache-Control', 'public, max-age=31536000, immutable');
            res.type('image/jpeg');
            res.sendFile(embeddedFile);
        };
        if (fs.existsSync(embeddedFile)) return sendEmbedded();
        try {
            await writeEmbeddedThumb(srcPath, embeddedFile);
            return sendEmbedded();
        } catch (err) { }
    }
    return res.redirect(302, rawUri);   // fall back to the full-size original
});

// ---------------------------------------------------------------------------
// Browser-playable video. Phone videos (iPhone .mov especially) are usually HEVC,
// which most browsers — Edge without Microsoft's paid HEVC extension, Firefox —
// can't decode: the audio plays over a black picture. For a local file whose video
// isn't H.264/VP8/VP9 this transcodes it to H.264 on the fly, streaming fragmented
// mp4 straight away while also writing a normal (seekable) mp4 into a cache, so
// later plays of the same file are instant. Anything else — remote URIs, files
// that are already fine, ffmpeg/ffprobe missing — just redirects to the original.
// ---------------------------------------------------------------------------
const videoCacheDir = path.join(baseDataDir, 'cache', 'videos');
fs.mkdirSync(videoCacheDir, { recursive: true });
const BROWSER_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9']);
const videoCodecCache = new Map();        // `${srcPath}|${mtimeMs}` -> codec name ('' if unknown)
const videoTranscodesInflight = new Set(); // cache keys currently being written

function probeVideoCodec(srcPath) {
    return new Promise(resolve => {
        const proc = spawn('ffprobe', [
            '-v', 'error', '-select_streams', 'v:0',
            '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', srcPath
        ], { windowsHide: true });
        let out = '', err = '';
        proc.stdout.on('data', d => { out += d.toString(); });
        proc.stderr.on('data', d => { err += d.toString(); });
        proc.on('error', e => {
            console.warn(`[VIDEO] Could not run ffprobe (${e.code || e.message}) — playing the original file unconverted.`);
            resolve('');
        });
        proc.on('close', code => {
            const codec = out.trim().split(/\s+/)[0] || '';
            if (!codec) console.warn(`[VIDEO] ffprobe found no video codec (exit ${code}) in ${srcPath}${err.trim() ? `: ${err.trim().slice(-300)}` : ''}`);
            resolve(codec);
        });
    });
}

// Full ffprobe report (format + streams) for the File Information panel, or null if
// ffprobe is missing or can't read the source. Works on local paths and http URLs.
function probeVideoDetails(src) {
    return new Promise(resolve => {
        let proc;
        try {
            proc = spawn('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', src], { windowsHide: true });
        } catch (e) { return resolve(null); }
        let out = '';
        const timer = setTimeout(() => { try { proc.kill(); } catch (e) { } }, 15000);
        proc.stdout.on('data', d => { out += d.toString(); });
        proc.stderr.on('data', () => { });
        proc.on('error', () => { clearTimeout(timer); resolve(null); });
        proc.on('close', () => {
            clearTimeout(timer);
            try { resolve(JSON.parse(out)); } catch (e) { resolve(null); }
        });
    });
}

app.get('/api/video/playable', async (req, res) => {
    const rawUri = req.query.uri;
    if (!rawUri) return res.status(400).send('Missing uri');

    let relPath = null;
    const marker = '/local-files/';
    const markerIdx = rawUri.indexOf(marker);
    if (markerIdx !== -1) {
        try { relPath = decodeURIComponent(rawUri.slice(markerIdx + marker.length)); }
        catch { relPath = rawUri.slice(markerIdx + marker.length); }
    }
    if (relPath === null) return res.redirect(302, rawUri);
    if (ffmpegUnavailable) {
        console.warn(`[VIDEO] ffmpeg isn't available to the server — playing the original file unconverted: ${relPath}`);
        return res.redirect(302, rawUri);
    }

    const srcPath = path.resolve(thumbLocalRoot, relPath);
    if (srcPath !== thumbLocalRoot && !srcPath.startsWith(thumbLocalRoot + path.sep)) {
        return res.status(403).send('Forbidden');
    }

    let stat;
    try { stat = await fs.promises.stat(srcPath); }
    catch (e) {
        console.warn(`[VIDEO] Can't read ${srcPath} (${e.code || e.message}) — passing the request through unchanged.`);
        return res.redirect(302, rawUri);
    }

    const key = crypto.createHash('md5').update(`${srcPath}|${stat.mtimeMs}|${stat.size}`).digest('hex');
    const cacheName = key + '.mp4';
    const cacheFile = path.join(videoCacheDir, cacheName);
    if (fs.existsSync(cacheFile)) {
        console.log(`[VIDEO] Playing cached conversion of ${relPath}`);
        res.type('video/mp4');
        return res.sendFile(cacheFile);
    }

    // Only a successful probe is remembered, so one failure (e.g. before ffprobe was
    // installed) doesn't leave the file unconverted until the server restarts.
    const probeKey = `${srcPath}|${stat.mtimeMs}`;
    let codec = videoCodecCache.get(probeKey);
    if (!codec) {
        codec = await probeVideoCodec(srcPath);
        if (codec) videoCodecCache.set(probeKey, codec);
    }
    // Unknown codec (ffprobe missing/failed) or one browsers already play: use the original.
    if (!codec || BROWSER_VIDEO_CODECS.has(codec)) {
        if (codec) console.log(`[VIDEO] ${codec} plays in browsers as-is, no conversion needed: ${relPath}`);
        return res.redirect(302, rawUri);
    }

    // Only one request writes a given cache file; a concurrent one just streams.
    const writeCache = !videoTranscodesInflight.has(key);
    const tmpName = `${key}.${crypto.randomBytes(4).toString('hex')}.tmp.mp4`;
    const streamOpts = 'f=mp4:movflags=frag_keyframe+empty_moov+default_base_moof:onfail=ignore';
    const outputs = writeCache
        ? ['-f', 'tee', `[${streamOpts}]pipe\\:1|[f=mp4:movflags=+faststart]${tmpName}`]
        : ['-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'];
    if (writeCache) videoTranscodesInflight.add(key);

    console.log(`[VIDEO] Transcoding ${codec} -> h264 for browser: ${relPath}`);
    // ffmpeg runs inside the cache folder (the tee output is a relative name, since a
    // drive letter's ":" would clash with tee's syntax). If that folder has gone missing
    // since startup, spawn fails with ENOENT exactly as if ffmpeg weren't installed.
    try { fs.mkdirSync(videoCacheDir, { recursive: true }); }
    catch (e) { console.warn(`[VIDEO] Could not create the video cache folder ${videoCacheDir}: ${e.message}`); }
    const ffmpeg = spawn('ffmpeg', [
        '-hide_banner', '-loglevel', 'error',
        '-i', srcPath,
        '-map', '0:v:0', '-map', '0:a:0?',
        // Phone footage is often 4K; 1080p is plenty for the browser and far quicker to encode.
        '-vf', "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '160k',
        // The tee muxer doesn't ask the encoders for global headers the way the mp4 muxer
        // does, so the streamed fragmented mp4's up-front moov would carry no avcC (SPS/PPS):
        // browsers then play the audio but decode zero video frames. Force them on.
        '-flags', '+global_header',
        ...outputs
    ], { cwd: videoCacheDir, windowsHide: true });

    res.type('video/mp4');
    ffmpeg.stdout.pipe(res);

    let stderr = '';
    ffmpeg.stderr.on('data', d => { stderr += d.toString(); });

    // Viewer closed the video: stop sending, but let a cache-writing transcode finish
    // (its output is just discarded) so the next play is instant and seekable.
    res.on('close', () => {
        ffmpeg.stdout.unpipe(res);
        if (writeCache) ffmpeg.stdout.resume();
        else if (!ffmpeg.killed) ffmpeg.kill('SIGKILL');
    });

    ffmpeg.on('error', err => {
        if (writeCache) videoTranscodesInflight.delete(key);
        if (err.code === 'ENOENT' && !fs.existsSync(videoCacheDir)) {
            console.error(`[VIDEO] Failed to start ffmpeg: the working folder ${videoCacheDir} doesn't exist (ffmpeg itself may be fine).`);
        } else {
            console.error(`[VIDEO] Failed to start ffmpeg: ${err.message}${err.code === 'ENOENT' ? " — ffmpeg isn't on the server's PATH" : ''}`);
            if (err.code === 'ENOENT') ffmpegUnavailable = true;
        }
        if (!res.headersSent) res.redirect(302, rawUri);
    });
    ffmpeg.on('close', code => {
        if (!writeCache) return;
        videoTranscodesInflight.delete(key);
        const tmpPath = path.join(videoCacheDir, tmpName);
        if (code === 0) {
            fs.promises.rename(tmpPath, cacheFile).catch(() => fs.promises.unlink(tmpPath).catch(() => {}));
        } else {
            // A negative code is a launch failure (e.g. -4058 = ENOENT), already logged by the error handler.
            if (code >= 0) console.warn(`[VIDEO] ffmpeg exited ${code} for ${relPath}: ${stderr.trim().slice(-300)}`);
            fs.promises.unlink(tmpPath).catch(() => {});
        }
    });
});

// Discogs tracklist lookup
const discogsCache = new Map();

function parseDiscogsPosition(pos) {
    if (!pos) return { trackNumber: 0, discNumber: 1 };
    // Multi-disc: "1-1", "1-2", "2-1" or "1.1", "2.3"
    const multiDisc = pos.match(/^(\d+)[-.](\d+)$/);
    if (multiDisc) return { discNumber: parseInt(multiDisc[1]), trackNumber: parseInt(multiDisc[2]) };
    // Vinyl side: "A1", "B2", "C1" → A=disc1, B=disc1, C=disc2, D=disc2 etc.
    const vinyl = pos.match(/^([A-Z])(\d+)$/);
    if (vinyl) {
        const side = vinyl[1].charCodeAt(0) - 65; // A=0, B=1, C=2 ...
        return { discNumber: Math.floor(side / 2) + 1, trackNumber: parseInt(vinyl[2]) + (side % 2) * 100 };
    }
    // Simple numeric
    const simple = pos.match(/^(\d+)$/);
    if (simple) return { discNumber: 1, trackNumber: parseInt(simple[1]) };
    return { trackNumber: 0, discNumber: 1 };
}

app.get('/api/discogs/tracklist', async (req, res) => {
    const { artist, album } = req.query;
    if (!artist || !album) return res.status(400).json({ error: 'artist and album required' });

    const cacheKey = `${artist.toLowerCase()}|||${album.toLowerCase()}`;
    if (discogsCache.has(cacheKey)) return res.json(discogsCache.get(cacheKey));

    try {
        const searchResp = await axios.get('https://api.discogs.com/database/search', {
            params: { artist, release_title: album, type: 'release' },
            headers: { 'User-Agent': 'AMMUI/1.0 (DLNA media browser)' },
            timeout: 8000
        });

        const results = searchResp.data.results;
        if (!results || results.length === 0) {
            return res.json({ tracks: [] });
        }

        const releaseId = results[0].id;
        const releaseResp = await axios.get(`https://api.discogs.com/releases/${releaseId}`, {
            headers: { 'User-Agent': 'AMMUI/1.0 (DLNA media browser)' },
            timeout: 8000
        });

        const tracklist = (releaseResp.data.tracklist || []).filter(t => t.type_ === 'track' || !t.type_);
        const tracks = tracklist.map((t, idx) => {
            const { trackNumber, discNumber } = parseDiscogsPosition(t.position);
            return {
                title: t.title,
                trackNumber: trackNumber || (idx + 1),
                discNumber
            };
        });

        const result = { tracks, releaseTitle: releaseResp.data.title };
        discogsCache.set(cacheKey, result);
        res.json(result);
    } catch (err) {
        console.warn('[Discogs] Lookup failed:', err.message);
        res.status(502).json({ error: 'Discogs lookup failed' });
    }
});

const uriPathCache = new Map();
const MAX_URI_CACHE = 10000;

function normalizeUriForCache(uri) {
    if (!uri) return '';
    try {
        const u = new URL(uri);
        return u.pathname + u.search;
    } catch (e) {
        return uri.replace(/^[a-zA-Z0-9+-]+:\/\/[^\/]+/, '');
    }
}

function cacheUriPath(uri, pathStr) {
    if (!uri || !pathStr) return;
    if (uriPathCache.size >= MAX_URI_CACHE) {
        const firstKey = uriPathCache.keys().next().value;
        uriPathCache.delete(firstKey);
    }
    uriPathCache.set(normalizeUriForCache(uri), pathStr);
}

app.post('/api/playlist/:udn/insert', express.json(), async (req, res) => {
    const { udn } = req.params;
    const { uri, title, artist, album, duration, protocolInfo, albumArtUrl, pathStr } = req.body;

    cacheUriPath(uri, pathStr);
    console.log(`[DEBUG] API Insert for ${udn}: uri="${uri}", title="${title}"`);

    const device = Array.from(devices.values())
        .filter(d => d.udn === udn)
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];

    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });

    try {
        const renderer = getRenderer(device);
        const ids = await renderer.getIdArray();
        const afterId = ids.length > 0 ? ids[ids.length - 1] : 0;

        const newId = await renderer.insertTrack({ uri, title, artist, album, duration, protocolInfo, albumArtUrl }, afterId);
        res.json({ success: true, newId });
    } catch (err) {
        console.error('Insert failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Adds tracks to the end of a renderer's playlist in one go: { tracks: [{ uri, title, artist, album,
// duration, protocolInfo, albumArtUrl, pathStr }] }. A Sonos gets them 16 to a request, up to the 1,000
// its queue holds; anything else one at a time. Returns { firstId, added, skipped }.
app.post('/api/playlist/:udn/insert-many', express.json({ limit: '10mb' }), async (req, res) => {
    const { udn } = req.params;
    const tracks = (Array.isArray(req.body.tracks) ? req.body.tracks : []).filter(t => t?.uri);
    if (!tracks.length) return res.status(400).json({ error: 'No tracks to add' });

    const device = Array.from(devices.values())
        .filter(d => d.udn === udn)
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });

    const clean = t => ({ uri: t.uri, title: t.title, artist: t.artist, album: t.album, duration: t.duration,
        protocolInfo: t.protocolInfo, albumArtUrl: t.albumArtUrl });
    tracks.forEach(t => cacheUriPath(t.uri, t.pathStr));
    let added = 0;
    try {
        const renderer = getRenderer(device);
        const result = typeof renderer.appendTracks === 'function' ? await renderer.appendTracks(tracks.map(clean)) : null;
        if (result) return res.json(result);
        // As /insert does, after whatever is last each time
        let firstId = null;
        for (const t of tracks) {
            const ids = await renderer.getIdArray();
            const newId = await renderer.insertTrack(clean(t), ids.length > 0 ? ids[ids.length - 1] : 0);
            if (added++ === 0) firstId = newId;
        }
        res.json({ firstId, added, skipped: 0 });
    } catch (err) {
        console.error(`Insert of ${tracks.length} tracks failed after ${added}:`, err.message);
        res.status(500).json({ error: err.message });
    }
});

// Find-as-you-type backed by the library index. The first search on a server builds the
// index (one full crawl); after that it is a database query.
app.get('/api/library-index/:udn/search', async (req, res) => {
    const { udn } = req.params;
    const { q = '', objectId = '0' } = req.query;

    try {
        if (!getLibraryIndexMeta(udn)) {
            const device = findDeviceByUdn(udn);
            if (!device) return res.status(404).json({ error: 'Device not found' });
            await buildIndex(device, 'first search');
        }
        const { items, truncated } = searchLibraryIndex(udn, String(q), String(objectId));
        const meta = getLibraryIndexMeta(udn);
        res.json({ items, truncated, builtAt: meta?.built_at || null, itemCount: meta?.item_count || 0 });
    } catch (err) {
        console.error('Library index search failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Voice commands ("play X by Y"): finds the song, album or artist in the server's library index
// and returns the tracks to play. The browser does the speech recognition and the playing.
app.get('/api/voice/:udn/resolve', async (req, res) => {
    const { udn } = req.params;
    const q = String(req.query.q || '');
    try {
        // Playback controls ("stop", "next") don't need the library.
        const control = parseControlCommand(q);
        if (control) {
            console.log(`[VOICE] "${q}" -> ${control.action}`);
            return res.json(control);
        }
        if (!getLibraryIndexMeta(udn)) {
            const device = findDeviceByUdn(udn);
            if (!device) return res.status(404).json({ error: 'Media server not found' });
            await buildIndex(device, 'first voice command');
        }
        const result = resolveVoiceCommand(udn, q);
        console.log(`[VOICE] "${q}" -> ${result.error || `${result.action} ${result.kind}: ${result.label} (${result.tracks.length} tracks)`}`);
        res.json(result);
    } catch (err) {
        console.error('Voice command failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/library-index/:udn/rebuild', (req, res) => {
    const device = findDeviceByUdn(req.params.udn);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    buildIndex(device, 'manual rebuild').catch(() => { });
    res.status(202).json({ success: true, building: true });
});

app.get('/api/library-index/status', (req, res) => {
    const servers = Array.from(devices.values())
        .filter(d => d.isServer)
        .filter((d, i, all) => all.findIndex(o => o.udn === d.udn) === i)
        .map(d => ({
            udn: d.udn,
            name: d.friendlyName,
            building: isBuilding(d.udn),
            meta: getLibraryIndexMeta(d.udn),
        }));
    res.json({ servers });
});

app.get('/api/browse-recursive/:udn', async (req, res) => {
    const { udn } = req.params;
    const { objectId = '0' } = req.query;

    const device = Array.from(devices.values())
        .filter(d => d.udn === udn)
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];

    if (!device) return res.status(404).json({ error: 'Device not found' });

    try {
        const server = createMediaServer(device);
        const items = await server.browseRecursive(objectId);
        res.json({ objectId, items });
    } catch (err) {
        console.error('Failed to browse recursively:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Adds a recursively browsed folder to the renderer's queue. Folders often hold cover art,
// playlists or files the renderer can't play (Sonos rejects those with UPnP error 804), so
// non-media items are skipped and a rejected track is logged and passed over rather than
// abandoning the rest of the folder. Returns how many tracks were added.
async function queueFolderTracks(renderer, tracks, pathStr, lastId) {
    let added = 0;
    let firstError = null;
    const playable = tracks.filter(track => {
        const cls = track.class || '';
        const mime = (track.protocolInfo || '').split(':')[2] || '';
        return track.uri && !/imageItem|playlistItem|textItem/.test(cls) && !/^(image|text)\//.test(mime);
    });
    for (const track of playable) {
        try {
            if (track._path) {
                const parsedPath = JSON.parse(track._path);
                const fullPathStr = (pathStr ? pathStr + ' / ' : '') + parsedPath.map(p => p.title).join(' / ');
                cacheUriPath(track.uri, fullPathStr);
            } else {
                cacheUriPath(track.uri, pathStr);
            }
        } catch (e) {
            cacheUriPath(track.uri, pathStr);
        }

        if (renderer.sonosDevice) continue; // added all together below
        try {
            const newId = await renderer.insertTrack(track, lastId);
            lastId = newId;
            added++;
        } catch (err) {
            firstError = firstError || err;
            console.warn(`[QUEUE] Skipped "${track.title}" (${track.uri}): ${err.message.slice(0, 200)}`);
        }
    }
    // A Sonos takes them 16 to a request, to the end of its queue (as many as its 1,000 have room for)
    if (renderer.sonosDevice && playable.length) {
        const result = await renderer.appendTracks(playable);
        if (result.skipped) console.warn(`[QUEUE] The Sonos queue is full: ${result.skipped} track(s) left out`);
        return result.added;
    }
    if (added === 0 && firstError) throw firstError;
    return added;
}

app.post('/api/playlist/:udn/play-folder', express.json(), async (req, res) => {
    const { udn } = req.params;
    const { serverUdn, objectId, title, pathStr } = req.body;

    const rendererDevice = Array.from(devices.values()).find(d => d.udn === udn);
    const serverDevice = Array.from(devices.values()).find(d => d.udn === serverUdn);

    if (!rendererDevice) return res.status(404).json({ error: 'Renderer not found' });
    if (!serverDevice) return res.status(404).json({ error: 'Media Server not found' });

    try {
        const server = createMediaServer(serverDevice);
        const tracks = await server.browseRecursive(objectId, title);

        if (tracks.length === 0) {
            return res.json({ success: true, count: 0 });
        }

        const renderer = getRenderer(rendererDevice);

        // Clear playlist first for "Play Folder"
        await renderer.clearPlaylist();

        const added = await queueFolderTracks(renderer, tracks, pathStr, 0);

        // Start playing the first track
        let ids = await renderer.getIdArray();
        if (ids.length > 0) {
            await renderer.seekId(ids[0]);
        }

        res.json({ success: true, count: added });
    } catch (err) {
        console.error('Play folder failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/queue-folder', express.json(), async (req, res) => {
    const { udn } = req.params;
    const { serverUdn, objectId, title, pathStr } = req.body;

    const rendererDevice = Array.from(devices.values()).find(d => d.udn === udn);
    const serverDevice = Array.from(devices.values()).find(d => d.udn === serverUdn);

    if (!rendererDevice) return res.status(404).json({ error: 'Renderer not found' });
    if (!serverDevice) return res.status(404).json({ error: 'Media Server not found' });

    try {
        const server = createMediaServer(serverDevice);
        const tracks = await server.browseRecursive(objectId, title);

        if (tracks.length === 0) {
            return res.json({ success: true, count: 0 });
        }

        const renderer = getRenderer(rendererDevice);
        let ids = await renderer.getIdArray();
        const lastId = ids.length > 0 ? ids[ids.length - 1] : 0;

        const added = await queueFolderTracks(renderer, tracks, pathStr, lastId);

        res.json({ success: true, count: added });
    } catch (err) {
        console.error('Queue folder failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});



app.post('/api/playlist/:udn/clear', async (req, res) => {
    const { udn } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });

    try {
        const renderer = getRenderer(device);
        await renderer.clearPlaylist();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/delete/:id', async (req, res) => {
    const { udn, id } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });

    try {
        const renderer = getRenderer(device);
        await renderer.deleteTrack(id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/play', async (req, res) => {
    const { udn } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });
    try {
        const renderer = getRenderer(device);
        await renderer.play();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/pause', async (req, res) => {
    const { udn } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });
    try {
        const renderer = getRenderer(device);
        await renderer.pause();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/stop', async (req, res) => {
    const { udn } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });
    try {
        const renderer = getRenderer(device);
        await renderer.stop();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/seek/:id', async (req, res) => {
    const { udn, id } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found or still discovering' });
    try {
        const renderer = getRenderer(device);
        await renderer.seekId(id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/seek-time/:seconds', async (req, res) => {
    const { udn, seconds } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found' });
    try {
        const renderer = getRenderer(device);
        await renderer.seekTime(parseInt(seconds, 10));
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/playlist/:udn/status', async (req, res) => {
    const { udn } = req.params;
    const includePlaylist = req.query.includePlaylist === 'true';
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found' });
    try {
        const renderer = getRenderer(device);

        const tasks = [
            renderer.getCurrentStatus().catch(e => { throw e; }),
            renderer.getVolume().catch(e => {
                console.warn(`[DEBUG] Failed to fetch volume during status poll for ${device.friendlyName}: ${e.message}`);
                return null;
            })
        ];

        if (includePlaylist) {
            tasks.push(renderer.getPlaylist().catch(e => {
                console.warn(`[DEBUG] Failed to fetch playlist during status poll for ${device.friendlyName}: ${e.message}`);
                return null;
            }));
        }

        const results = await Promise.all(tasks);
        const status = results[0];
        const volume = results[1];

        if (volume !== null) {
            status.volume = volume;
        }

        if (includePlaylist && results[2] !== null) {
            status.playlist = await enrichPlaylistMetadata(results[2]);
        }

        res.json(status);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function enrichPlaylistMetadata(playlist) {
    if (!Array.isArray(playlist)) return playlist;

    const enriched = [];
    for (const track of playlist) {
        // Only enrich local tracks that are missing artist or album
        if (track.uri && track.uri.includes('/local-files/') && (!track.artist || track.artist === 'Unknown Artist')) {
            try {
                const url = new URL(track.uri);
                const localPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
                const fullPath = path.join(__dirname, 'local', localPath);

                if (fs.existsSync(fullPath)) {
                    // Try to read actual tags first
                    const tags = await mm.parseFile(fullPath);
                    if (tags.common && tags.common.artist) {
                        track.artist = tags.common.artist;
                        if (tags.common.album) track.album = tags.common.album;
                    } else {
                        // Fallback to path derivation: Artist/Album/Song
                        const pathParts = localPath.split(/[/\\]/).filter(p => p);
                        if (pathParts.length >= 3) {
                            const folderArtist = pathParts[pathParts.length - 3];
                            const folderAlbum = pathParts[pathParts.length - 2];
                            if (folderArtist !== 'local' && folderArtist !== '.') {
                                track.artist = folderArtist;
                                if (!track.album || track.album === 'Unknown Album') track.album = folderAlbum;
                            }
                        }
                    }
                }
            } catch (err) {
                console.warn(`[ENRICH] Failed to enrich metadata for ${track.uri}:`, err.message);
            }
        }
        enriched.push(track);
    }
    return enriched;
}


app.get('/api/playlist/:udn/volume', async (req, res) => {
    const { udn } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found' });
    try {
        const renderer = getRenderer(device);
        const volume = await renderer.getVolume();
        res.json({ volume });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/volume', express.json(), async (req, res) => {
    const { udn } = req.params;
    const { volume } = req.body;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found' });
    try {
        const renderer = getRenderer(device);
        await renderer.setVolume(volume);

        // Persist volume to prevent resetting back to 50% on AirPlay or Virtual devices
        device.volume = volume;
        devices.set(device.location, device);
        devices.set(device.udn, device);
        saveDevices();

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/playlist/:udn/eq', async (req, res) => {
    const { udn } = req.params;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found' });
    try {
        const renderer = getRenderer(device);
        const eq = await renderer.getEQ();
        res.json(eq || { bass: 0, treble: 0 });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/playlist/:udn/eq', express.json(), async (req, res) => {
    const { udn } = req.params;
    const { type, value } = req.body;
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) return res.status(404).json({ error: 'Device not found' });
    try {
        const renderer = getRenderer(device);
        await renderer.setEQ(type, value);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/playlist/:udn', async (req, res) => {
    const { udn } = req.params;
    console.error(`[DEBUG] Playlist requested for UDN: ${udn}`);
    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device || device.loading) {
        console.error(`[DEBUG] Device not found or loading for UDN: ${udn}`);
        return res.status(404).json({ error: 'Device not found or still discovering' });
    }

    console.error(`[DEBUG] Fetching playlist for device: ${device.friendlyName}`);
    try {
        const renderer = getRenderer(device);
        const items = await renderer.getPlaylist();
        console.error(`[DEBUG] Playlist fetch returned ${items.length} items`);
        res.json(items);
    } catch (err) {
        console.error('Playlist fetch failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/diag/probe/:ip', async (req, res) => {
    const { ip } = req.params;
    const paths = [
        ':8080/description.xml',
        ':4000/description.xml',
        ':2869/upnphost/udhisapi.dll?Controliee=1', // Windows Media
        ':8200/rootDesc.xml', // MiniDLNA
        ':4040/description.xml', // Subsonic usually
        ':1400/xml/device_description.xml' // Sonos
    ];

    let results = [];
    for (const p of paths) {
        const url = `http://${ip}${p}`;
        try {
            console.log(`Diagnostic: Probing ${url}...`);
            const response = await axios.get(url, { timeout: 2000 });
            results.push({ url, status: response.status, found: true });
        } catch (err) {
            results.push({ url, error: err.message, found: false });
        }
    }
    res.json({ ip, results });
});

app.get('/api/devices', (_req, res) => {
    const uniqueDevicesMap = new Map();

    // Sort devices by lastSeen descending so we keep the freshest one
    const devList = Array.from(devices.values()).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

    for (const device of devList) {
        if (!device.udn) {
            if (!device.loading) uniqueDevicesMap.set(device.location, device);
            continue;
        }
        if (!uniqueDevicesMap.has(device.udn)) {
            uniqueDevicesMap.set(device.udn, device);
        }
    }
    res.json(Array.from(uniqueDevicesMap.values()));
});

app.delete('/api/devices/:udn', async (req, res) => {
    const { udn } = req.params;
    console.log(`Manually deleting device: ${udn}`);

    // Forgetting a peer link server ends the connection to it (it'd only come back otherwise)
    const peerDevice = findDeviceByUdn(udn);
    if (peerDevice?.isPeer) {
        await peerLinks.remove(peerDevice.peerId);
        return res.json({ success: true });
    }

    // Find device by UDN to get its location
    let locationToDelete = null;
    for (const device of devices.values()) {
        if (device.udn === udn) {
            locationToDelete = device.location;
            break;
        }
    }

    if (udn) devices.delete(udn);
    if (locationToDelete) devices.delete(locationToDelete);

    // Also remove from cache
    if (rendererCache.has(udn)) {
        rendererCache.delete(udn);
    }
    await serverAudio.forget(udn);

    saveDevices();

    // If we deleted the browser player, re-inject it immediately
    // This allows users to "reset" it by forgetting, but ensures it comes back
    if (udn === BROWSER_PLAYER_UDN) {
        console.log('Re-injecting browser player after deletion');
        const browserPlayer = {
            udn: BROWSER_PLAYER_UDN,
            location: `http://${getLocalIp()}:${port}/virtual/browser-player`,
            friendlyName: 'Direct in the Browser',
            type: 'renderer',
            isServer: false,
            isRenderer: true,
            lastSeen: Date.now(),
            isVirtual: true
        };
        devices.set(BROWSER_PLAYER_UDN, browserPlayer);
        devices.set(browserPlayer.location, browserPlayer);
    }

    res.json({ success: true });
});

app.post('/api/devices/:udn/toggle-disabled/:role', (req, res) => {
    const { udn, role } = req.params;

    // role should be 'server' or 'player'
    const property = role === 'server' ? 'disabledServer' : 'disabledPlayer';

    // Use a Set to track objects we've already toggled, in case multiple keys point to the same object
    const toggledObjects = new Set();
    let found = false;
    let deviceRef = null;

    for (const [key, device] of devices.entries()) {
        if (device.udn === udn && !toggledObjects.has(device)) {
            device[property] = !device[property];
            deviceRef = device;
            toggledObjects.add(device);
            found = true;
        }
    }

    if (!found) return res.status(404).json({ error: 'Device not found' });

    saveDevices();
    res.json({ success: true, disabled: deviceRef[property] });
});

app.post('/api/devices/:udn/rename', express.json(), (req, res) => {
    const { udn } = req.params;
    const { customName } = req.body;

    const toggledObjects = new Set();
    let found = false;

    for (const [key, device] of devices.entries()) {
        if (device.udn === udn && !toggledObjects.has(device)) {
            device.customName = customName;
            toggledObjects.add(device);
            found = true;
        }
    }

    if (!found) return res.status(404).json({ error: 'Device not found' });

    saveDevices();
    res.json({ success: true, customName: customName });
});

app.get('/api/settings/discogs', (req, res) => {
    // We only return whether it's set and a masked version for UI
    const token = settings.discogsToken || '';
    const hasToken = token.length > 0;
    const maskedToken = hasToken ? token.substring(0, 4) + '****************' : '';
    res.json({ hasToken, maskedToken });
});

app.post('/api/settings/discogs', express.json(), (req, res) => {
    const { token } = req.body;
    settings.discogsToken = token || '';
    saveSettings();
    console.log(`Discogs token ${token ? 'updated' : 'removed'} on server.`);
    res.json({ success: true });
});

app.get('/api/settings/acoustid', (req, res) => {
    const key = settings.acoustidKey || '';
    const hasKey = key.length > 0;
    const maskedKey = hasKey ? key.substring(0, 4) + '****************' : '';
    res.json({ hasKey, maskedKey });
});

app.post('/api/settings/acoustid', express.json(), (req, res) => {
    const { key } = req.body;
    settings.acoustidKey = key || '';
    saveSettings();
    console.log(`AcoustID API key ${key ? 'updated' : 'removed'} on server.`);
    res.json({ success: true });
});

app.get('/api/settings/youtube', (req, res) => {
    const key = settings.youtubeApiKey || '';
    const hasKey = key.length > 0;
    const maskedKey = hasKey ? key.substring(0, 4) + '****************' : '';
    res.json({ hasKey, maskedKey });
});

app.post('/api/settings/youtube', express.json(), (req, res) => {
    const { key } = req.body;
    settings.youtubeApiKey = key || '';
    saveSettings();
    console.log(`YouTube API key ${key ? 'updated' : 'removed'} on server.`);
    res.json({ success: true });
});

app.get('/api/settings/usda', (req, res) => {
    const key = settings.usdaApiKey || '';
    const hasKey = key.length > 0;
    const maskedKey = hasKey ? key.substring(0, 4) + '****************' : '';
    res.json({ hasKey, maskedKey });
});

app.post('/api/settings/usda', express.json(), (req, res) => {
    const { key } = req.body;
    settings.usdaApiKey = (key || '').trim();
    saveSettings();
    console.log(`USDA API key ${key ? 'updated' : 'removed'} on server.`);
    res.json({ success: true });
});

// --- Outgoing email (the mail server the shopping list is sent through) ---
const isEmailAddress = s => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);
const EMAIL_SECURITY = ['starttls', 'ssl', 'none'];

// The mail server fields from a request, falling back to the current ones; a password left
// out (or still masked) keeps the saved one
function cleanEmailSettings(body, current) {
    const str = v => (typeof v === 'string' ? v.trim() : '');
    const port = Math.round(Number(body.port));
    const password = typeof body.password === 'string' && !body.password.includes('****') ? body.password : current.password;
    return {
        host: str(body.host),
        port: port > 0 && port < 65536 ? port : 587,
        security: EMAIL_SECURITY.includes(body.security) ? body.security : 'starttls',
        username: str(body.username),
        password: str(body.username) ? password : '',
        from: str(body.from)
    };
}

function emailTransport(email = settings.email) {
    return nodemailer.createTransport({
        host: email.host,
        port: email.port,
        secure: email.security === 'ssl',
        requireTLS: email.security === 'starttls',
        ignoreTLS: email.security === 'none',
        auth: email.username ? { user: email.username, pass: email.password } : undefined,
        connectionTimeout: 15000
    });
}

const emailSender = (email = settings.email) => email.from || email.username;

app.get('/api/settings/email', (req, res) => {
    const { password, ...email } = settings.email;
    res.json({ ...email, password: password ? '****************' : '' });
});

app.post('/api/settings/email', express.json(), (req, res) => {
    const email = cleanEmailSettings(req.body || {}, settings.email);
    if (email.from && !isEmailAddress(email.from)) return res.status(400).json({ error: 'The From address isn\'t an email address' });
    settings.email = email;
    saveSettings();
    console.log(`Mail server ${email.host ? `set to ${email.host}:${email.port}` : 'removed'}.`);
    res.json({ success: true });
});

// Connects and logs in to the mail server with the details given, without sending anything
app.post('/api/settings/email/test', express.json(), async (req, res) => {
    const email = cleanEmailSettings(req.body || {}, settings.email);
    if (!email.host) return res.status(400).json({ error: 'Enter the mail server first' });
    try {
        await emailTransport(email).verify();
        res.json({ ok: true });
    } catch (err) {
        res.status(502).json({ error: err.message });
    }
});

// --- Copying API keys between AMMUI installs on the same network ---
const SHARED_KEY_NAMES = ['discogsToken', 'acoustidKey', 'youtubeApiKey', 'usdaApiKey'];

// Loopback, private (10/8, 172.16/12, 192.168/16), link-local and IPv6 unique-local addresses
function isLanAddress(addr = '') {
    const a = addr.replace(/^::ffff:/i, '').toLowerCase();
    if (a === '::1' || a.startsWith('127.')) return true;
    const m = a.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
    if (m) {
        const [x, y] = [Number(m[1]), Number(m[2])];
        return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
    }
    return a.startsWith('fe80:') || a.startsWith('fc') || a.startsWith('fd');
}

// Other AMMUI installs seen over SSDP: [{ udn, name, origin }]
function otherAmmuiDevices() {
    const out = new Map();
    for (const d of devices.values()) {
        if (d.manufacturer !== 'AMMUI' || !d.udn || !d.location || isOwnUdn(d.udn) || out.has(d.udn)) continue;
        try {
            const origin = new URL(d.location).origin;
            out.set(d.udn, { udn: d.udn, name: (d.friendlyName || origin).replace(/ Media Library$/, ''), origin });
        } catch (e) { }
    }
    return [...out.values()];
}

// Answers another AMMUI asking for this install's keys. Only when sharing is switched on, and only
// from the local network; there are no CORS headers, so a web page in someone's browser can't read the reply.
app.get('/api/peer/keys', (req, res) => {
    const from = req.socket.remoteAddress;
    if (!settings.allowKeySharing) return res.status(403).json({ error: 'key sharing is switched off on that device' });
    if (!isLanAddress(from)) return res.status(403).json({ error: 'Only available on the local network' });
    const keys = Object.fromEntries(SHARED_KEY_NAMES.filter(k => settings[k]).map(k => [k, settings[k]]));
    // S3: just the connection details; whether to sync or mirror stays each device's own choice
    if (settings.s3.accessKeyId && settings.s3.secretAccessKey) {
        keys.s3 = Object.fromEntries(S3_CONNECTION_FIELDS.map(f => [f, settings.s3[f] || '']));
    }
    const tplink = getSetting('tplinkAccount', null);
    if (tplink?.username && tplink?.password) keys.tplinkAccount = { username: tplink.username, password: tplink.password };
    const glow = getSetting('glowAccount', null);
    if (glow?.username && glow?.password) keys.glowAccount = { username: glow.username, password: glow.password };
    const fuelFinder = fuelPrices.getCredentials();
    if (fuelFinder) keys.fuelFinderAccount = fuelFinder;
    const healthClient = googleHealth.getCredentials();
    if (healthClient) keys.googleHealthClient = healthClient;
    if (settings.email.host) keys.email = { ...settings.email };
    console.log(`API keys requested by ${from}: sent ${Object.keys(keys).length}.`);
    res.json({ name: settings.deviceName || 'AMMUI', keys });
});

app.get('/api/settings/key-sharing', (req, res) => {
    res.json({ allow: settings.allowKeySharing });
});

app.post('/api/settings/key-sharing', express.json(), (req, res) => {
    settings.allowKeySharing = req.body.allow === true;
    saveSettings();
    console.log(`Key sharing ${settings.allowKeySharing ? 'switched on' : 'switched off'}.`);
    res.json({ allow: settings.allowKeySharing });
});

app.get('/api/settings/key-sources', (req, res) => {
    res.json({ devices: otherAmmuiDevices() });
});

// { udn }: fetch the keys from that AMMUI install and save every one it has
app.post('/api/settings/import-keys', express.json(), async (req, res) => {
    const source = otherAmmuiDevices().find(d => d.udn === req.body.udn);
    if (!source) return res.status(404).json({ error: 'That device is no longer on the network' });
    let keys;
    try {
        const resp = await axios.get(`${source.origin}/api/peer/keys`, { timeout: 5000 });
        keys = resp.data && resp.data.keys;
    } catch (err) {
        const msg = err.response?.status === 404 ? 'it needs updating to a version that can share keys' : (err.response?.data?.error || err.message);
        return res.status(502).json({ error: `Couldn't get keys from ${source.name}: ${msg}` });
    }
    const imported = SHARED_KEY_NAMES.filter(k => typeof keys?.[k] === 'string' && keys[k].trim());
    for (const k of imported) settings[k] = keys[k].trim();
    const s3 = keys?.s3;
    let s3Verified = null;
    if (s3 && s3.accessKeyId && s3.secretAccessKey) {
        const tested = Object.fromEntries(S3_CONNECTION_FIELDS.map(f => [f, String(s3[f] || '').trim()]));
        // Test from here before trusting it, as the connection test on the S3 panel does
        s3Verified = (await testS3Connection(tested)).ok;
        settings.s3 = { ...settings.s3, ...tested, verified: s3Verified };
        imported.push('s3');
    }
    const tplink = keys?.tplinkAccount;
    if (typeof tplink?.username === 'string' && tplink.username.trim() && typeof tplink.password === 'string' && tplink.password) {
        smartHome.setAccount({ username: tplink.username, password: tplink.password });
        imported.push('tplinkAccount');
    }
    const glow = keys?.glowAccount;
    if (typeof glow?.username === 'string' && glow.username.trim() && typeof glow.password === 'string' && glow.password) {
        // Saved even if the login check fails here; the Smart Home tab shows the error
        await energy.setAccount({ username: glow.username, password: glow.password }).catch(() => { });
        imported.push('glowAccount');
    }
    const fuelFinder = keys?.fuelFinderAccount;
    if (typeof fuelFinder?.clientId === 'string' && fuelFinder.clientId.trim() && typeof fuelFinder.clientSecret === 'string' && fuelFinder.clientSecret) {
        // Saved even if signing in fails here; the Petrol tab shows the error
        await fuelPrices.setAccount(fuelFinder).catch(() => { });
        imported.push('fuelFinderAccount');
    }
    const healthClient = keys?.googleHealthClient;
    if (typeof healthClient?.clientId === 'string' && healthClient.clientId.trim() && typeof healthClient.clientSecret === 'string' && healthClient.clientSecret) {
        googleHealth.setClient(healthClient);
        imported.push('googleHealthClient');
    }
    const email = keys?.email;
    if (typeof email?.host === 'string' && email.host.trim()) {
        settings.email = cleanEmailSettings(email, settings.email);
        imported.push('email');
    }
    if (imported.length) saveSettings();
    console.log(`Imported ${imported.length} API key(s) from ${source.name} (${source.origin}).`);
    res.json({ source: source.name, imported, s3Verified });
});

// --- Peer link: browsing and downloading from another AMMUI's library (see lib/peer-link.js) ---
const localLibraryRoot = path.join(__dirname, 'local');
const PEER_LISTENER_DEFAULTS = { enabled: false, port: DEFAULT_PEER_PORT, salt: null, key: null };
const peerListenerSettings = () => ({ ...PEER_LISTENER_DEFAULTS, ...(getSetting('peerListener', null) || {}) });
let peerListenerKeyCache = { stored: undefined, key: null };

// The listener's settings with its password key decrypted (null when none is set, or it was
// locked with another server's key, such as after restoring a backup on a new machine)
function peerListenerConfig() {
    const s = peerListenerSettings();
    if (s.key !== peerListenerKeyCache.stored) {
        let key = null;
        try {
            const hex = s.key ? decryptSecret(s.key) : '';
            if (hex.length === 64) key = Buffer.from(hex, 'hex');
        } catch (e) {
            console.warn('[PEER] The peer link password can\'t be read on this server; set it again in Settings.');
        }
        peerListenerKeyCache = { stored: s.key, key };
    }
    return { enabled: !!s.enabled, port: s.port, salt: s.salt, key: peerListenerKeyCache.key };
}

// What the peer link shares, in sets: everyone's (key ''), and one for each server linked to this
// one, keyed by that server's id (its link's id for one that didn't send it). The sets add up: a
// linked server sees what everyone's set shares and what its own set shares too.
//
// Each set is flags, { "music/Artist": "on", "music/Artist/Live": "off" } (anything without a flag
// takes its folder's, and the top of the library is off; see ShareRules), and tag filters on
// folders switched on, { "music/Party": ["dance"] } (only the files in it tagged with one of them).
const PEER_SHARE_EVERYONE = '';
const peerShareObject = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const peerLinkShareSets = () => peerShareObject(getSetting('peerLinkShares', null));
const peerShareFlags = () => peerShareObject(getSetting('peerShares', null));
const peerShareFilters = () => peerShareObject(getSetting('peerShareTags', null));

// { flags, filters } of one set, copies that can be changed and saved back
function peerShareSet(key = PEER_SHARE_EVERYONE) {
    if (key === PEER_SHARE_EVERYONE) return { flags: peerShareFlags(), filters: peerShareFilters() };
    const set = peerLinkShareSets()[key] || {};
    return { flags: { ...peerShareObject(set.flags) }, filters: { ...peerShareObject(set.tags) } };
}
const peerShareKeys = () => [PEER_SHARE_EVERYONE, ...Object.keys(peerLinkShareSets())];

const peerShareRulesCache = new Map(); // set key -> ShareRules
const peerShareRulesFor = key => {
    if (!peerShareRulesCache.has(key)) {
        const { flags, filters } = peerShareSet(key);
        peerShareRulesCache.set(key, new ShareRules(flags, filters));
    }
    return peerShareRulesCache.get(key);
};

function savePeerShareSet(key, flags, filters) {
    // A filter only means something on a folder that's switched on
    for (const p of Object.keys(filters)) if (flags[p] !== 'on') delete filters[p];
    if (key === PEER_SHARE_EVERYONE) {
        setSetting('peerShares', flags);
        setSetting('peerShareTags', filters);
    } else {
        const sets = peerLinkShareSets();
        if (Object.keys(flags).length) sets[key] = { flags, tags: filters };
        else delete sets[key]; // nothing of its own left
        setSetting('peerLinkShares', sets);
    }
    peerShareRulesCache.delete(key);
}
const savePeerShareFlags = (flags, filters = peerShareFilters()) => savePeerShareSet(PEER_SHARE_EVERYONE, flags, filters);

function forgetPeerLinkShares(key) {
    const sets = peerLinkShareSets();
    if (!(key in sets)) return;
    delete sets[key];
    setSetting('peerLinkShares', sets);
    peerShareRulesCache.delete(key);
}

// The key of the set belonging to a link made to this server
const peerLinkShareKey = link => link.clientId || link.id;

// The rules for whoever's asking (req.peerSession): everyone's set, and their link's own as well.
// A server on an older version connects without a link and gets everyone's.
function currentPeerShareRules(session) {
    const link = session?.linkId ? peerListener.links().find(l => l.id === session.linkId) : null;
    const rules = [peerShareRulesFor(PEER_SHARE_EVERYONE)];
    const own = link && peerShareRulesFor(peerLinkShareKey(link));
    if (own && own.onPaths.length) rules.push(own);
    let tags = null; // the library's tags as they are now, when any filter needs them
    const withTags = r => r.filtered ? r.withTags(tags ||= libraryTagIndex(settings.fileTags, localMediaKey(''))) : r;
    return ShareRules.any(rules.map(withTags));
}

// A tag renamed (to `to`) or deleted (`to` null) everywhere: filters follow it. A filter left with
// no tags stays, sharing nothing, rather than opening up to everything in the folder.
function renamePeerShareTag(from, to) {
    for (const key of peerShareKeys()) {
        const { flags, filters } = peerShareSet(key);
        let changed = false;
        for (const [p, tags] of Object.entries(filters)) {
            if (!tags.includes(from)) continue;
            filters[p] = [...new Set(tags.map(t => t === from ? to : t).filter(Boolean))];
            changed = true;
        }
        if (changed) savePeerShareSet(key, flags, filters);
    }
}

// Library path ("music/Artist") of a path on disk under local/, or null if it's not in a section
// the peer link serves
function peerShareRel(absPath) {
    const rel = path.relative(localLibraryRoot, absPath).split(path.sep).join('/');
    try { return rel && !rel.startsWith('..') ? cleanLibraryPath(rel) || null : null; } catch (e) { return null; }
}

// Keep flags with what they're on when it's renamed or moved, in every set. With keepOwn false (a
// folder's contents merged into another folder), only the flags inside it move; its own goes.
function movePeerShares(fromAbs, toAbs, { keepOwn = true } = {}) {
    const from = peerShareRel(fromAbs);
    if (!from) return;
    const to = toAbs ? peerShareRel(toAbs) : null;
    for (const key of peerShareKeys()) {
        const { flags, filters } = peerShareSet(key);
        let changed = false;
        for (const map of [flags, filters]) {
            for (const [k, value] of Object.entries(map)) {
                const inside = k.startsWith(from + '/');
                if (k !== from && !inside) continue;
                delete map[k];
                changed = true;
                if (!to || (!inside && !keepOwn)) continue;
                const moved = to + k.slice(from.length);
                if (!(moved in map)) map[moved] = value;
            }
        }
        if (changed) savePeerShareSet(key, flags, filters);
    }
}

const forgetPeerShares = absPath => movePeerShares(absPath, null);

// Flags left on things that are no longer there (moved or deleted some other way) are dropped,
// so they can't apply to something new that later turns up with the same name
async function prunePeerShares() {
    let dropped = 0;
    for (const key of peerShareKeys()) {
        const { flags, filters } = peerShareSet(key);
        let changed = false;
        for (const k of Object.keys(flags)) {
            const exists = await fsp.stat(path.join(localLibraryRoot, ...k.split('/'))).then(() => true, () => false);
            if (!exists) { delete flags[k]; dropped++; changed = true; }
        }
        if (changed) savePeerShareSet(key, flags, filters);
    }
    if (dropped) console.log(`[PEER] Dropped ${dropped} sharing setting(s) for things no longer in the library.`);
}

const peerListener = new PeerListener({
    certDir: certsDir,
    getConfig: peerListenerConfig,
    getName: () => settings.deviceName || 'AMMUI',
    getServerId: () => gameServerId,
    // Links other servers have made to this one (shown in Settings → Peer Link, and removable there)
    linkStore: {
        load: () => getSetting('peerIncomingLinks', null) || [],
        save: list => setSetting('peerIncomingLinks', list),
    },
});
// What this server offers other servers over the peer link (see lib/peer-services/)
peerListener.addService({
    name: MEDIA_SERVICE,
    version: MEDIA_SERVICE_VERSION,
    router: mediaServiceRouter({
        libraryRoot: localLibraryRoot,
        getShares: currentPeerShareRules, // given req.peerSession
        listChildren: listLibraryChildren,
        resolveArt: dir => resolveFolderArt(dir, { findDiscogsArtUrl, getCachedArt }),
    }),
});
// Word game results, swapped with linked servers so each Games tab shows everyone's attempts. This
// server's id in them is random and kept, so a renamed server is still recognised as the same one.
let gameServerId = getSetting('gameServerId', null);
if (!gameServerId) setSetting('gameServerId', gameServerId = crypto.randomUUID());
const localGameDay = () => {
    const d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
};
const localGameSnapshot = () => ({
    server: { id: gameServerId, name: settings.deviceName || 'AMMUI' },
    players: listGamePlayers(),
    games: listWordGamesSince(localGameDay() - SNAPSHOT_DAYS), // a day extra for a server a timezone behind
    linkwords: listLinkwordGamesSince(localGameDay() - SNAPSHOT_DAYS),
});
// Players from linked servers: only those still linked, at either end (a link removed takes its
// players with it). Declared as functions: peerLinks is made further down.
const linkedGameServerIds = () => new Set([...peerLinks.serverIds(), ...peerListener.serverIds()]);
const linkedGameSnapshots = () => listPeerGameSnapshots(Date.now() - PEER_GAMES_KEEP_MS, linkedGameServerIds());
const linkedGamePlayers = () => linkedGameSnapshots()
    .flatMap(s => s.players.map(p => ({ ...p, server: s.server })));
peerListener.addService({
    name: GAMES_SERVICE,
    version: GAMES_SERVICE_VERSION,
    router: gamesServiceRouter({
        snapshot: localGameSnapshot,
        receive: (s, session) => {
            // A server on an older version has no link: its session says whose players these are
            if (session && !session.linkId) session.serverId = s.server.id;
            savePeerGameSnapshot(s);
        },
        ownId: () => gameServerId,
    }),
});
// This server's log, for a linked server to look at: only when it's been allowed here
const sharesLogs = () => getSetting('peerShareLogs', false) === true;
peerListener.addService({
    name: LOGS_SERVICE,
    version: LOGS_SERVICE_VERSION,
    router: logsServiceRouter({ enabled: sharesLogs, entries: () => serverLogs }),
});
const peerListenerStatus = () => ({ ...peerListener.status(), shareLogs: sharesLogs() });
let peerListenerQueue = Promise.resolve();
const applyPeerListener = () => (peerListenerQueue = peerListenerQueue
    .then(() => peerListener.apply())
    .catch(err => console.error('[PEER] Could not start the peer link:', err.message)));

const peerLinks = new PeerConnections({
    load: () => getSetting('peerLinks', null) || [],
    save: list => setSetting('peerLinks', list),
    // Removed here, but the other server hasn't been told yet
    loadGone: () => getSetting('peerLinksGone', null) || [],
    saveGone: list => setSetting('peerLinksGone', list),
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    clientName: () => settings.deviceName || 'AMMUI',
    // Kept for good, so the other server knows a new link from here replaces the old one
    clientId: () => gameServerId,
});

// Each server connected to over the peer link that shares media is one more media server in the
// list, browsed and played like the others. Their files come through this server (see
// mountPeerMediaRoutes), so their URLs are on this server's own address.
const PEER_UDN_PREFIX = 'uuid:ammui-peer-';
registerMediaServerKind({
    test: device => !!device?.isPeer,
    create: device => new PeerMediaServer(device, { peers: peerLinks, origin: () => `http://${getLocalIp()}:${port}` }),
});
mountPeerMediaRoutes(app, peerLinks);

function syncPeerDevices() {
    const links = peerLinks.summary().filter(p => p.services[MEDIA_SERVICE]);
    const wanted = new Map(links.map(p => [PEER_UDN_PREFIX + p.id, p]));
    let changed = false;
    for (const [key, d] of devices) {
        if (d.isPeer && !wanted.has(d.udn)) { devices.delete(key); changed = true; }
    }
    for (const [udn, p] of wanted) {
        const existing = devices.get(udn);
        const location = `peer://${p.id}`;
        const device = {
            udn, location,
            friendlyName: p.name,
            type: 'server', isServer: true, isRenderer: false,
            isPeer: true, peerId: p.id, peerAddress: `${p.host}:${p.port}`, peerError: p.error || null,
            protocol: 'Peer Link',
            iconUrl: '/amm-icon.png',
            services: [],
            lastSeen: Date.now(),
            // Kept from before: what the user renamed it to, or switched off
            customName: existing?.customName, disabledServer: existing?.disabledServer,
        };
        if (!existing || existing.friendlyName !== device.friendlyName || existing.peerAddress !== device.peerAddress) changed = true;
        devices.set(udn, device);
        devices.set(location, device);
    }
    if (changed) saveDevices();
}
peerLinks.on('change', syncPeerDevices);
const gameSync = new GameResultsSync({ peers: peerLinks, snapshot: localGameSnapshot, receive: savePeerGameSnapshot, ownId: () => gameServerId });
gameSync.start();
syncPeerDevices();

const peerError = (res, err) => {
    if (!(err instanceof PeerError)) console.error('[PEER]', err);
    res.status(err.status || 500).json({ error: err.message, code: err.code, fingerprint: err.fingerprint });
};

app.get('/api/settings/peer-listener', (req, res) => {
    res.json(peerListenerStatus());
});

app.post('/api/settings/peer-share-logs', express.json(), (req, res) => {
    const on = req.body?.on === true;
    setSetting('peerShareLogs', on);
    console.log(`[PEER] Connected servers ${on ? 'can now' : 'can no longer'} see this server's logs.`);
    res.json(peerListenerStatus());
});

// { enabled?, port?, password? }: a new password ends everyone's session
app.post('/api/settings/peer-listener', express.json(), async (req, res) => {
    const { enabled, port: wantedPort, password } = req.body || {};
    const next = peerListenerSettings();
    if (wantedPort !== undefined && wantedPort !== null && wantedPort !== '') {
        const p = Number(wantedPort);
        if (!Number.isInteger(p) || p < 1 || p > 65535) return res.status(400).json({ error: 'The port must be a number from 1 to 65535' });
        if (p === port || p === httpsPort) return res.status(400).json({ error: `Port ${p} is already used by the app itself; choose another` });
        next.port = p;
    }
    if (password) {
        if (typeof password !== 'string' || password.length < MIN_PEER_PASSWORD) {
            return res.status(400).json({ error: `Use a password of at least ${MIN_PEER_PASSWORD} characters` });
        }
        next.salt = crypto.randomBytes(16).toString('base64');
        next.key = encryptSecret((await derivePeerKey(password, next.salt)).toString('hex'));
    }
    if (enabled !== undefined) next.enabled = enabled === true;
    if (next.enabled && !password && !peerListenerConfig().key) {
        return res.status(400).json({ error: 'Set a password before switching the peer link on' });
    }
    setSetting('peerListener', next);
    if (password) {
        peerListener.endSessions();
        console.log('[PEER] Peer link password changed; everyone connected has to log in again.');
    }
    if (enabled !== undefined) console.log(`[PEER] Peer link ${next.enabled ? 'switched on' : 'switched off'}.`);
    await applyPeerListener();
    res.json(peerListenerStatus());
});

// Everyone's set, each linked server's own (by its set key), and the servers linked now, to choose from
function peerSharesResponse() {
    const links = peerListener.links().map(l => ({ key: peerLinkShareKey(l), name: l.name }));
    const sets = peerLinkShareSets();
    return {
        flags: peerShareFlags(), tags: peerShareFilters(),
        links: links.map(l => ({ ...l, flags: peerShareObject(sets[l.key]?.flags), tags: peerShareObject(sets[l.key]?.tags) })),
    };
}

app.get('/api/peer-shares', (req, res) => {
    res.json(peerSharesResponse());
});

// { path: "music/Artist", value: "on" | "off" | "inherit", tags?: [...], link?: key }. `tags` (with
// "on") sets the folder's tag filter, [] removes it; left out, an existing filter stays while it's
// on. `link` changes that linked server's own set; left out, everyone's.
app.post('/api/peer-shares', express.json(), (req, res) => {
    const { path: wanted, value, tags, link } = req.body || {};
    if (!['on', 'off', 'inherit'].includes(value)) return res.status(400).json({ error: 'value must be on, off or inherit' });
    if (tags !== undefined && (!Array.isArray(tags) || tags.length > 200 || tags.some(t => typeof t !== 'string' || !t || t.length > 100))) {
        return res.status(400).json({ error: 'tags must be a list of tag names' });
    }
    const key = link ? String(link) : PEER_SHARE_EVERYONE;
    const linked = key && peerListener.links().find(l => peerLinkShareKey(l) === key);
    if (key && !linked) return res.status(400).json({ error: 'That server is no longer linked to this one' });
    let rel;
    try { rel = cleanLibraryPath(wanted); } catch (e) { rel = ''; }
    if (!rel) return res.status(400).json({ error: 'Only folders and files in music, pictures and videos can be shared' });
    const { flags, filters } = peerShareSet(key);
    if (value === 'inherit') delete flags[rel];
    else flags[rel] = value;
    if (value === 'on' && tags) {
        if (tags.length) filters[rel] = [...new Set(tags)];
        else delete filters[rel];
    }
    savePeerShareSet(key, flags, filters);
    const filterNote = filters[rel] ? ` (only files tagged ${filters[rel].map(t => `"${t}"`).join(' or ')})` : '';
    console.log(`[PEER] Sharing of ${rel}${linked ? ` with "${linked.name}"` : ''}: ${value === 'inherit' ? 'as its folder' : value}${filterNote}.`);
    res.json(peerSharesResponse());
});

app.get('/api/peer-links', (req, res) => {
    res.json({
        peers: peerLinks.summary().map(p => ({ ...p, udn: PEER_UDN_PREFIX + p.id })),
        droppedByOther: peerLinks.recentlyDropped(),
    });
});

// A linked server's log: { run, logs }, only what's newer than `after` when it's still on that `run`
app.get('/api/peer-links/:id/logs', async (req, res) => {
    const name = peerLinks.summary().find(p => p.id === req.params.id)?.name;
    try {
        res.json(await peerLogs(peerLinks, req.params.id, { run: req.query.run, after: req.query.after }));
    } catch (err) {
        if (err.code === 'LOGS_OFF') err = new PeerError(`${name} isn't sharing its logs. On that server, tick "Let connected servers see this server's logs" in Settings → Peer Link.`, err.code, 403);
        else if (err.code === 'NO_SERVICE') err = new PeerError(`${name} is on an older version of AMMUI that can't share its logs. Update it first.`, err.code, 404);
        peerError(res, err);
    }
});

// A link another server made to this one: removed here, and it's removed there when it next checks
app.delete('/api/peer-incoming/:id', (req, res) => {
    const link = peerListener.removeLink(req.params.id);
    if (!link) return res.status(404).json({ error: 'That connection no longer exists' });
    forgetPeerLinkShares(peerLinkShareKey(link)); // what was shared with it alone
    console.log(`[PEER] Removed the link from "${link.name}" (${link.ip}).`);
    res.json(peerListenerStatus());
});

// { address, port?, password }: connects, trusting the certificate it sees, and saves the connection
app.post('/api/peer-links', express.json(), async (req, res) => {
    try {
        const peer = await peerLinks.add(req.body || {});
        res.json({ peer: { ...peerLinks.summary().find(p => p.id === peer.id), udn: PEER_UDN_PREFIX + peer.id } });
    } catch (err) { peerError(res, err); }
});

app.post('/api/peer-links/:id/password', express.json(), async (req, res) => {
    try {
        if (!req.body?.password) return res.status(400).json({ error: 'Enter the password' });
        await peerLinks.setPassword(req.params.id, String(req.body.password));
        res.json({ ok: true });
    } catch (err) { peerError(res, err); }
});

app.post('/api/peer-links/:id/trust', async (req, res) => {
    try {
        await peerLinks.trustNewCertificate(req.params.id);
        res.json({ ok: true });
    } catch (err) { peerError(res, err); }
});

app.delete('/api/peer-links/:id', async (req, res) => {
    await peerLinks.remove(req.params.id);
    res.json({ ok: true });
});

app.get('/api/settings/s3', (req, res) => {
    const s3 = { ...settings.s3, folder: s3BackupFolder() };
    // Mask secret
    if (s3.secretAccessKey) {
        s3.secretAccessKey = s3.secretAccessKey.substring(0, 4) + '****************';
    }
    res.json(s3);
});

// The settings page shows the secret masked; a value still containing the mask means "unchanged"
function unmaskS3Secret(body) {
    const out = { ...body };
    if (out.secretAccessKey && out.secretAccessKey.includes('****')) out.secretAccessKey = settings.s3.secretAccessKey;
    return out;
}

app.post('/api/settings/s3', express.json(), (req, res) => {
    const newS3 = unmaskS3Secret(req.body);
    delete newS3.verified; // only a passing connection test sets this
    delete newS3.folder; // changed on its own (POST /api/sync/s3/folder), as it may move the backup
    if ('time' in newS3 && !/^([01]\d|2[0-3]):[0-5]\d$/.test(newS3.time)) delete newS3.time;
    const connectionChanged = S3_CONNECTION_FIELDS.some(f => f in newS3 && (newS3[f] || '') !== (settings.s3[f] || ''));
    settings.s3 = { ...settings.s3, ...newS3 };
    if (connectionChanged) settings.s3.verified = false;
    saveSettings();
    console.log('[S3] Settings updated.');
    res.json({ success: true, verified: !!settings.s3.verified });
});

app.post('/api/sync/s3/test', express.json(), async (req, res) => {
    const config = { ...settings.s3, ...unmaskS3Secret(req.body) };
    const result = await testS3Connection(config);
    // Keep exactly what was tested, so a pass always refers to the saved details
    const tested = Object.fromEntries(S3_CONNECTION_FIELDS.map(f => [f, config[f] || '']));
    settings.s3 = { ...settings.s3, ...tested, verified: result.ok };
    saveSettings();
    res.json(result);
});

// Settings → Startup: a command run once the web server is up, normally to open a browser
// on this machine at the app. The browser choices build the command for this OS; 'manual'
// runs whatever was typed.
const STARTUP_BROWSERS = ['chrome', 'edge', 'firefox', 'safari'];

function startupCommand(browser, kiosk) {
    const url = `http://localhost:${port}`;
    const flags = {
        chrome: kiosk ? '--kiosk' : '--new-window',
        edge: kiosk ? '--kiosk --edge-kiosk-type=fullscreen' : '--new-window',
        firefox: kiosk ? '--kiosk' : '--new-window'
    }[browser];
    if (process.platform === 'darwin') {
        if (browser === 'safari') return `open -a Safari ${url}`; // Safari has no kiosk mode
        const appName = { chrome: 'Google Chrome', edge: 'Microsoft Edge', firefox: 'Firefox' }[browser];
        return appName ? `open -na "${appName}" --args ${flags} ${url}` : null;
    }
    if (browser === 'safari') return null; // only on macOS
    if (process.platform === 'win32') {
        // start finds the browsers through their App Paths registration, so no full path is needed
        const exe = { chrome: 'chrome', edge: 'msedge', firefox: 'firefox' }[browser];
        return exe ? `start "" ${exe} ${flags} ${url}` : null;
    }
    const candidates = {
        chrome: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'],
        edge: ['microsoft-edge', 'microsoft-edge-stable'],
        firefox: ['firefox']
    }[browser];
    if (!candidates) return null;
    const exe = candidates.find(name => resolveLikeSpawn(name)) || candidates[0];
    return `${exe} ${flags} ${url}`;
}

// The command each browser choice gives on this OS (null where that browser isn't available)
function startupPresets() {
    return Object.fromEntries(STARTUP_BROWSERS.map(b => [b, { normal: startupCommand(b, false), kiosk: startupCommand(b, true) }]));
}

// On Linux the server often runs as a systemd service, started at boot before anyone logs in, or
// is started over SSH: either way it has no DISPLAY / WAYLAND_DISPLAY / session bus, so a browser
// started from it (Run Now in Settings > Startup) has nowhere to open.
// These are the desktop session's variables, once there is one: from the
// systemd user manager (which GNOME, KDE and others fill in when the session starts), else from
// the sockets the session makes. {} when the server already has a display; null when there's none.
const DESKTOP_ENV_NAMES = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'XDG_DATA_DIRS'];

async function linuxDesktopEnv() {
    if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) return {};
    const env = {};
    try {
        const { stdout } = await execFileAsync('systemctl', ['--user', 'show-environment'], { timeout: 5000 });
        for (const line of stdout.split('\n')) {
            const eq = line.indexOf('=');
            const name = line.slice(0, eq);
            if (eq > 0 && DESKTOP_ENV_NAMES.includes(name)) env[name] = line.slice(eq + 1).replace(/^\$?'(.*)'$/, '$1');
        }
    } catch { /* not a user service, or no user manager */ }
    if (env.DISPLAY || env.WAYLAND_DISPLAY) return env;

    const runtime = process.env.XDG_RUNTIME_DIR || (process.getuid ? `/run/user/${process.getuid()}` : null);
    const exists = p => { try { fs.statSync(p); return true; } catch { return false; } };
    const found = {};
    if (runtime && exists(path.join(runtime, 'wayland-0'))) Object.assign(found, { WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: runtime });
    if (exists('/tmp/.X11-unix/X0')) found.DISPLAY = ':0';
    if (!found.DISPLAY && !found.WAYLAND_DISPLAY) return null;
    if (runtime && exists(path.join(runtime, 'bus'))) found.DBUS_SESSION_BUS_ADDRESS = `unix:path=${path.join(runtime, 'bus')}`;
    return found;
}

// Waits (up to `maxMs`) for a desktop to start: the startup command runs at boot, and an
// automatic login can take a minute or two after the server is up
async function waitForLinuxDesktop(maxMs = 10 * 60 * 1000) {
    const until = Date.now() + maxMs;
    let said = false;
    for (;;) {
        const env = await linuxDesktopEnv();
        if (env) {
            // Give a desktop that has only just appeared time to finish starting
            if (said) await new Promise(r => setTimeout(r, 8000));
            return env;
        }
        if (Date.now() > until) return null;
        if (!said) {
            console.log('[STARTUP] No desktop yet: the startup command will run once someone is logged in to one.');
            said = true;
        }
        await new Promise(r => setTimeout(r, 3000));
    }
}

let startupDesktopWait = null;

async function runStartupCommand(command = settings.startup.command) {
    if (!command) return;
    let extraEnv = {};
    if (process.platform === 'linux') {
        if (process.getuid?.() === 0) {
            console.warn('[STARTUP] The server is running as root (a system service), which can\'t open windows on a user\'s desktop. Install AMMUI as the user who logs in instead.');
        }
        // One wait at a time: Run Now pressed meanwhile shares it rather than opening twice
        if (!startupDesktopWait) startupDesktopWait = waitForLinuxDesktop().finally(() => { startupDesktopWait = null; });
        extraEnv = await startupDesktopWait;
        if (!extraEnv) return console.warn('[STARTUP] No desktop appeared within 10 minutes, so the startup command was not run.');
    }
    console.log(`[STARTUP] Running: ${command}${Object.keys(extraEnv).length ? ` (on the desktop: ${extraEnv.WAYLAND_DISPLAY || extraEnv.DISPLAY})` : ''}`);
    // What the command prints goes to a log, so a browser that won't start says why
    const logPath = path.join(baseDataDir, 'startup-command.log');
    let logFd = 'ignore';
    try { logFd = fs.openSync(logPath, 'w'); } catch { /* no log, then */ }
    try {
        // Detached and not waited on: a browser started this way keeps running until it's closed
        const child = spawn(command, {
            shell: true, detached: true, windowsHide: true,
            stdio: ['ignore', logFd, logFd],
            env: { ...process.env, ...extraEnv },
        });
        child.on('error', err => console.error('[STARTUP] Command failed:', err.message));
        child.on('exit', code => {
            // A browser that hands the window to one already running exits at once with 0
            if (code) console.warn(`[STARTUP] The command exited with code ${code}; see ${logPath}`);
        });
        child.unref();
    } catch (err) {
        console.error('[STARTUP] Command failed:', err.message);
    } finally {
        if (typeof logFd === 'number') try { fs.closeSync(logFd); } catch { }
    }
}

// Update & Restart drops this marker so the restarted server doesn't open a second browser
// (the page already open reloads itself).
const restartMarkerPath = path.join(baseDataDir, '.restarting');

// A server without a name waits for one before it starts its services, so it opens the app in
// this machine's browser to be named. Not when a startup command has opened one already, nor when
// the installer started it (it opens the page itself once the certificate is trusted, so the
// browser doesn't show a certificate warning first), nor where there's no desktop to open it on.
function openToName() {
    const url = `http://localhost:${port}/`; // goes on to HTTPS once that's listening
    const waiting = `This server has no name yet: open ${url} in a browser to name it, then it will start up.`;
    if (settings.startup.command || process.env.AMMUI_INSTALLER === '1' || browserOpensAtLogin) return console.log(waiting);
    const command = process.platform === 'win32' ? `start "" "${url}"`
        : process.platform === 'darwin' ? `open "${url}"`
        : (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && resolveLikeSpawn('xdg-open') ? `xdg-open "${url}"`
        : null;
    if (!command) return console.log(waiting);
    console.log('This server has no name yet: opening the app in the browser to name it, then it will start up.');
    runStartupCommand(command);
}

// The Linux installer runs the server as a system service at boot and opens the browser when the
// user logs in (scripts/startup-browser.js, from their desktop's autostart), so the service leaves
// both the startup command and the page to name the server to that. Run Now in Settings still works.
const browserOpensAtLogin = process.env.AMMUI_BROWSER_AT_LOGIN === '1';

function runStartupOnBoot() {
    if (browserOpensAtLogin) return console.log('[STARTUP] The startup command runs when someone logs in to the desktop.');
    try {
        const age = Date.now() - fs.statSync(restartMarkerPath).mtimeMs;
        fs.unlinkSync(restartMarkerPath);
        if (age < 5 * 60 * 1000) return console.log('[STARTUP] Restarted after an update: startup command skipped.');
    } catch { /* no marker: a normal start */ }
    runStartupCommand();
}

app.get('/api/settings/startup', (req, res) => {
    res.json({ ...settings.startup, platform: process.platform, url: `http://localhost:${port}`, presets: startupPresets() });
});

app.post('/api/settings/startup', express.json(), (req, res) => {
    const browser = String(req.body.browser || 'none');
    const kiosk = !!req.body.kiosk;
    let command;
    if (browser === 'none') command = '';
    else if (browser === 'manual') command = String(req.body.command || '').trim();
    else if (STARTUP_BROWSERS.includes(browser)) {
        command = startupCommand(browser, kiosk);
        if (!command) return res.status(400).json({ error: `${browser} isn't available on this system` });
    } else return res.status(400).json({ error: 'Unknown browser' });
    settings.startup = { browser, kiosk, command };
    saveSettings();
    res.json({ ...settings.startup, platform: process.platform, url: `http://localhost:${port}`, presets: startupPresets() });
});

app.post('/api/settings/startup/run', (req, res) => {
    if (!settings.startup.command) return res.status(400).json({ error: 'No startup command is set' });
    runStartupCommand();
    res.json({ ok: true });
});

app.get('/api/settings/general', (req, res) => {
    res.json({
        deviceName: settings.deviceName,
        slideshowIdleSeconds: settings.slideshowIdleSeconds,
        slideshowPhotoSeconds: settings.slideshowPhotoSeconds,
        slideshowVideos: settings.slideshowVideos,
        slideshowSky: settings.slideshowSky,
        slideshowTicker: settings.slideshowTicker,
        supermarket: settings.supermarket,
        supermarkets: SUPERMARKETS.map(({ id, name }) => ({ id, name })),
        shoppingEmail: settings.shoppingEmail,
        passwordsEmail: settings.passwordsEmail
    });
});

app.post('/api/settings/general', express.json(), (req, res) => {
    // Slideshow timings: whole seconds, idle 10s–24h, photos 5s–1h. 0 turns that timer off.
    const seconds = (v, min, max) => {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) return null;
        return n <= 0 ? 0 : Math.min(Math.max(n, min), max);
    };
    const idle = seconds(req.body.slideshowIdleSeconds, 10, 86400);
    const photo = seconds(req.body.slideshowPhotoSeconds, 5, 3600);
    if (idle !== null || photo !== null) {
        if (idle !== null) settings.slideshowIdleSeconds = idle;
        if (photo !== null) settings.slideshowPhotoSeconds = photo;
        saveSettings();
    }
    // Slideshow videos: on/off, sound, and how long each plays (5s–1h, 0 = to its end)
    const videos = req.body.slideshowVideos;
    if (videos && typeof videos === 'object') {
        if (typeof videos.enabled === 'boolean') settings.slideshowVideos.enabled = videos.enabled;
        if (typeof videos.sound === 'boolean') settings.slideshowVideos.sound = videos.sound;
        const max = seconds(videos.maxSeconds, 5, 3600);
        if (max !== null) settings.slideshowVideos.maxSeconds = max;
        saveSettings();
    }
    // Slideshow sky: how it's shown, for how long after sunset, and where from
    const sky = req.body.slideshowSky;
    if (sky && typeof sky === 'object') {
        if (['fixed', 'turning'].includes(sky.mode)) settings.slideshowSky.mode = sky.mode;
        const afterSunset = Math.round(Number(sky.afterSunsetMinutes));
        if (Number.isFinite(afterSunset)) settings.slideshowSky.afterSunsetMinutes = Math.min(Math.max(afterSunset, 0), 720);
        const facing = Number(sky.facing);
        if (Number.isFinite(facing)) settings.slideshowSky.facing = ((Math.round(facing) % 360) + 360) % 360;
        if ('lat' in sky || 'lon' in sky) {
            const blank = v => v === null || v === '';
            const lat = Number(sky.lat), lon = Number(sky.lon);
            if (blank(sky.lat) && blank(sky.lon)) Object.assign(settings.slideshowSky, { lat: null, lon: null });
            else if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) Object.assign(settings.slideshowSky, { lat, lon });
            else return res.status(400).json({ error: 'Latitude must be -90 to 90 and longitude -180 to 180' });
        }
        saveSettings();
    }
    // Slideshow news ticker: on/off and its feeds (up to 10)
    const ticker = req.body.slideshowTicker;
    if (ticker && typeof ticker === 'object') {
        if (typeof ticker.enabled === 'boolean') settings.slideshowTicker.enabled = ticker.enabled;
        if (Array.isArray(ticker.feeds)) {
            const feeds = ticker.feeds.map(f => String(f || '').trim()).filter(Boolean);
            const bad = feeds.find(f => !cleanFeedUrl(f));
            if (bad) return res.status(400).json({ error: `${bad} isn't a web address` });
            settings.slideshowTicker.feeds = [...new Set(feeds.map(cleanFeedUrl))].slice(0, 10);
        }
        saveSettings();
    }
    if (typeof req.body.supermarket === 'string') {
        const id = req.body.supermarket;
        if (id && !SUPERMARKETS.some(s => s.id === id)) return res.status(400).json({ error: 'Unknown supermarket' });
        settings.supermarket = id;
        saveSettings();
    }
    if (typeof req.body.shoppingEmail === 'string') {
        const address = req.body.shoppingEmail.trim();
        if (address && !isEmailAddress(address)) return res.status(400).json({ error: 'That isn\'t an email address' });
        settings.shoppingEmail = address;
        saveSettings();
    }
    if (typeof req.body.passwordsEmail === 'string') {
        const address = req.body.passwordsEmail.trim();
        if (address && !isEmailAddress(address)) return res.status(400).json({ error: 'That isn\'t an email address' });
        settings.passwordsEmail = address;
        saveSettings();
    }
    const deviceName = String(req.body.deviceName || '').trim();
    if (deviceName) {
        const oldLibraryName = localLibraryName();
        settings.deviceName = deviceName;
        saveSettings();
        renameMediaKeyServer(oldLibraryName, localLibraryName());
        renewHttpsCertificate(); // the server certificate covers <name>.local, so it's issued again
        loadMediaKeyedSettings();
        console.log(`Device name updated to: ${deviceName}`);
        updateLocalDlnaName(deviceName);
        // The local server's entries are never re-read from its description, so rename them
        // here — including any saved under an older LAN address or the advertised UDN.
        for (const d of devices.values()) {
            if (isOwnUdn(d.udn) && d.isServer) d.friendlyName = localLibraryName();
        }
        saveDevices();
        if (servicesStarted) localDlna.readvertise();
        startServices();
    }
    res.json({ success: true });
});

// --- Calendar feeds (Calendar tab) ---
// The feed address is a secret (anyone with it can read the calendar), so it's never sent back
const CALENDAR_COLOR_RE = /^#[0-9a-f]{6}$/i;
// New calendars and entry tags take the first of these not already in use
const CALENDAR_PALETTE = ['#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#14b8a6', '#ec4899', '#84cc16', '#f97316', '#64748b'];
function nextCalendarColor() {
    const used = new Set([...Object.values(settings.calendarTagColors), ...settings.calendars.map(c => c.color)].map(c => c.toLowerCase()));
    // Once all are taken, cycle through them again
    const total = settings.calendars.length + Object.keys(settings.calendarTagColors).length;
    return CALENDAR_PALETTE.find(c => !used.has(c)) || CALENDAR_PALETTE[total % CALENDAR_PALETTE.length];
}
const publicCalendar = c => ({ id: c.id, name: c.name, color: c.color, host: new URL(c.url).host });

app.get('/api/calendars', (req, res) => {
    res.json(settings.calendars.map(publicCalendar));
});

app.post('/api/calendars', express.json(), async (req, res) => {
    let url;
    try {
        url = normaliseFeedUrl(req.body.url);
    } catch (e) {
        return res.status(400).json({ error: 'Enter a valid calendar address' });
    }
    if (settings.calendars.some(c => c.url === url)) return res.status(400).json({ error: 'That calendar has already been added' });
    let feed;
    try {
        feed = await checkFeed(url);
    } catch (e) {
        return res.status(400).json({ error: `Could not read the calendar: ${e.message}` });
    }
    const cal = {
        id: crypto.randomUUID(),
        name: String(req.body.name || '').trim() || feed.name || 'Calendar',
        url,
        color: CALENDAR_COLOR_RE.test(req.body.color) ? req.body.color : nextCalendarColor()
    };
    settings.calendars.push(cal);
    saveSettings();
    terminalLog(`[CALENDAR] Added "${cal.name}"`);
    res.json(publicCalendar(cal));
});

app.patch('/api/calendars/:id', express.json(), (req, res) => {
    const cal = settings.calendars.find(c => c.id === req.params.id);
    if (!cal) return res.status(404).json({ error: 'Calendar not found' });
    const name = String(req.body.name ?? '').trim();
    if (name) cal.name = name;
    if (CALENDAR_COLOR_RE.test(req.body.color)) cal.color = req.body.color;
    saveSettings();
    res.json(publicCalendar(cal));
});

app.delete('/api/calendars/:id', (req, res) => {
    const cal = settings.calendars.find(c => c.id === req.params.id);
    if (!cal) return res.status(404).json({ error: 'Calendar not found' });
    settings.calendars = settings.calendars.filter(c => c !== cal);
    forgetFeed(cal.url);
    saveSettings();
    terminalLog(`[CALENDAR] Removed "${cal.name}"`);
    res.json({ success: true });
});

// Headlines for the slideshow's news ticker
app.get('/api/news-ticker', async (req, res) => {
    const { enabled, feeds } = settings.slideshowTicker;
    if (!enabled || !feeds.length) return res.json({ headlines: [] });
    res.json({ headlines: await getTickerHeadlines(feeds) });
});

// A ticker headline's story, from its page. ?link= must be a link the ticker's feeds gave.
app.get('/api/news-ticker/story', async (req, res) => {
    const story = await getTickerStory(String(req.query.link || ''));
    if (!story) return res.status(404).json({ error: 'That story is no longer in the news ticker' });
    res.json(story);
});

// ?start=YYYY-MM-DD&end=YYYY-MM-DD (end exclusive)

app.get('/api/calendars/events', async (req, res) => {
    const start = new Date(`${req.query.start}T00:00:00`);
    const end = new Date(`${req.query.end}T00:00:00`);
    if (isNaN(start) || isNaN(end) || end <= start) return res.status(400).json({ error: 'start and end dates are required' });
    if (end - start > 100 * 24 * 3600 * 1000) return res.status(400).json({ error: 'Date range is too long' });
    res.json(await getCalendarEvents(settings.calendars, start, end));
});

// --- Calendar entries (added on the Calendar tab) ---
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Returns a clean entry, or a string saying what's wrong
function cleanCalendarEntry(body) {
    const date = String(body.date || '');
    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const tags = [...new Set((Array.isArray(body.tags) ? body.tags : []).map(t => String(t).trim()).filter(Boolean))];
    if (!DATE_RE.test(date) || isNaN(new Date(`${date}T00:00:00`))) return 'A valid date is required';
    // A meal's title is its optional name
    if (!title && !body.meal) return 'A title is required';
    if (title.length > 200) return 'The title is too long';
    if (description.length > 10000) return 'The description is too long';
    if (tags.some(t => t.length > 60)) return 'A tag is too long';

    // Optional repeat: { unit: day|week|month, interval: 1-999, until?: YYYY-MM-DD }
    let repeat = null;
    if (body.repeat) {
        const unit = String(body.repeat.unit || '');
        const interval = Number(body.repeat.interval);
        const until = body.repeat.until ? String(body.repeat.until) : null;
        if (!['day', 'week', 'month'].includes(unit)) return 'Repeat must be days, weeks or months';
        if (!Number.isInteger(interval) || interval < 1 || interval > 999) return 'Repeat every must be a whole number from 1 to 999';
        if (until && (!DATE_RE.test(until) || isNaN(new Date(`${until}T00:00:00`)))) return 'The repeat end date is not valid';
        if (until && until < date) return 'The repeat end date is before the entry date';
        repeat = { unit, interval, until };
    }

    // A meal (on the Meals tab's calendar): { parts: [{ id, amount, unit, times }] (its one item), family: [family member ids],
    // times (how many of the meal, 1 if left out) }. It has no name of its own: it's its item's.
    let meal = null;
    if (body.meal) {
        const ids = list => [...new Set((Array.isArray(list) ? list : []).map(String).filter(Boolean))];
        const parts = cleanMealParts(body.meal.parts);
        if (typeof parts === 'string') return parts;
        meal = { parts, family: ids(body.meal.family), times: body.meal.times == null ? 1 : Number(body.meal.times) };
        if (meal.parts.length !== 1) return 'Choose one item';
        if (!Number.isFinite(meal.times) || meal.times <= 0 || meal.times > 99) return 'How many must be more than 0 and at most 99';
        if (meal.family.some(id => !getGamePlayer(id))) return 'A family member no longer exists';
    }
    // Meals don't need tags; other entries do
    if (!meal && !tags.length) return 'Add at least one tag';
    return { date, title: meal ? '' : title, description: meal ? '' : description, repeat, meal, tags: meal ? [] : tags };
}

app.put('/api/calendar-entries/tag-color', express.json(), (req, res) => {
    const tag = String(req.body.tag || '').trim();
    if (!tag || !CALENDAR_COLOR_RE.test(req.body.color)) return res.status(400).json({ error: 'A tag and a valid colour are required' });
    settings.calendarTagColors[tag] = req.body.color;
    saveSettings();
    res.json({ tag, color: req.body.color });
});

// ?start=YYYY-MM-DD&end=YYYY-MM-DD (end exclusive)
app.get('/api/calendar-entries', (req, res) => {
    const { start, end } = req.query;
    if (!DATE_RE.test(start || '') || !DATE_RE.test(end || '')) return res.status(400).json({ error: 'start and end dates are required' });
    res.json({ entries: getCalendarEntries(start, end) });
});

// Every tag used on an entry: the choices in the entry editor and the Calendar tab's tag filter
// Give any tag without a colour the next unused one
function ensureTagColors(tags) {
    let changed = false;
    for (const tag of tags) {
        if (!settings.calendarTagColors[tag]) {
            settings.calendarTagColors[tag] = nextCalendarColor();
            changed = true;
        }
    }
    if (changed) saveSettings();
}

// { tags: [names], colors: { tag: colour } }
app.get('/api/calendar-entries/tags', (req, res) => {
    const tags = getAllCalendarEntryTags().sort((a, b) => a.localeCompare(b));
    ensureTagColors(tags);
    res.json({ tags, colors: Object.fromEntries(tags.map(t => [t, settings.calendarTagColors[t]])) });
});

// { family: [ids] } from the most recently saved meal with any, to prefill a new one
app.get('/api/calendar-entries/last-family', (req, res) => {
    res.json({ family: getLastMealFamily() });
});

app.post('/api/calendar-entries', express.json(), (req, res) => {
    const entry = cleanCalendarEntry(req.body);
    if (typeof entry === 'string') return res.status(400).json({ error: entry });
    ensureTagColors(entry.tags);
    res.json(saveCalendarEntry({ id: crypto.randomUUID(), ...entry }));
});

app.put('/api/calendar-entries/:id', express.json(), (req, res) => {
    if (!getCalendarEntry(req.params.id)) return res.status(404).json({ error: 'Entry not found' });
    const entry = cleanCalendarEntry(req.body);
    if (typeof entry === 'string') return res.status(400).json({ error: entry });
    ensureTagColors(entry.tags);
    res.json(saveCalendarEntry({ id: req.params.id, ...entry }));
});

app.delete('/api/calendar-entries/:id', (req, res) => {
    if (!deleteCalendarEntry(req.params.id)) return res.status(404).json({ error: 'Entry not found' });
    res.json({ success: true });
});

// One occurrence of a repeating entry, by its date: PUT makes it an entry of its own with the
// changes given (the series skips that date), DELETE just skips it
function findOccurrence(req, res) {
    const series = getCalendarEntry(req.params.id);
    if (!series) { res.status(404).json({ error: 'Entry not found' }); return null; }
    const date = req.params.date;
    if (!series.repeat || !DATE_RE.test(date) || !calendarEntryOccursOn(series, date)) {
        res.status(400).json({ error: 'That entry does not repeat on that date' });
        return null;
    }
    return date;
}

app.put('/api/calendar-entries/:id/occurrences/:date', express.json(), (req, res) => {
    const date = findOccurrence(req, res);
    if (!date) return;
    const entry = cleanCalendarEntry({ ...req.body, repeat: null });
    if (typeof entry === 'string') return res.status(400).json({ error: entry });
    ensureTagColors(entry.tags);
    res.json(skipCalendarEntryOccurrence(req.params.id, date, { id: crypto.randomUUID(), ...entry }));
});

app.delete('/api/calendar-entries/:id/occurrences/:date', (req, res) => {
    const date = findOccurrence(req, res);
    if (!date) return;
    skipCalendarEntryOccurrence(req.params.id, date);
    res.json({ success: true });
});

// --- Meals tab's Meal Plan: a meal for each day of a block of weeks, rotating on the calendar ---
const MEAL_PLAN_MAX_WEEKS = 8;

app.get('/api/meal-plan', (req, res) => {
    res.json(getMealPlan());
});

// { weeks: 1-8, startDate: YYYY-MM-DD|null }
app.put('/api/meal-plan', express.json(), (req, res) => {
    const weeks = Number(req.body.weeks);
    const startDate = req.body.startDate ? String(req.body.startDate) : null;
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > MEAL_PLAN_MAX_WEEKS) return res.status(400).json({ error: `Weeks must be from 1 to ${MEAL_PLAN_MAX_WEEKS}` });
    if (startDate && (!DATE_RE.test(startDate) || isNaN(new Date(`${startDate}T00:00:00`)))) return res.status(400).json({ error: 'The start date is not valid' });
    setMealPlanSettings({ weeks, startDate });
    res.json(getMealPlan());
});

// A meal's parts in order: each { id, amount, unit, times } (or a plain id) is an item, with any
// quantity per person of its own ('' for the item's) and how many of it (1 if left out). Returns
// them without repeats, or a string saying what's wrong.
function cleanMealParts(list) {
    const seen = new Set();
    const text = v => String(v ?? '').trim();
    const parts = (Array.isArray(list) ? list : [])
        .map(p => p && typeof p === 'object'
            ? { id: text(p.id), amount: text(p.amount), unit: text(p.unit), times: p.times == null ? 1 : Number(p.times) }
            : { id: text(p), amount: '', unit: '', times: 1 })
        .filter(p => p.id && !seen.has(p.id) && seen.add(p.id));
    if (parts.length > 20) return 'Too many items';
    if (parts.some(p => p.amount.length > 20 || p.unit.length > 40)) return 'An amount or unit is too long';
    if (parts.some(p => !Number.isFinite(p.times) || p.times <= 0 || p.times > 99)) return 'How many must be more than 0 and at most 99';
    if (parts.some(p => !getIngredient(p.id))) return 'An item no longer exists';
    return parts;
}

// One day of the plan (0-based): { parts: [{ id, amount, unit, times }] (its one item), repeat?: { unit: day|week, interval } },
// or { skipped: true } to leave it empty where another day's repeat would fill it. No parts clears it.
app.put('/api/meal-plan/days/:day', express.json(), (req, res) => {
    const day = Number(req.params.day);
    if (!Number.isInteger(day) || day < 0 || day >= MEAL_PLAN_MAX_WEEKS * 7) return res.status(400).json({ error: 'Not a day of the plan' });
    const parts = cleanMealParts(req.body.parts);
    if (typeof parts === 'string') return res.status(400).json({ error: parts });
    if (parts.length > 1) return res.status(400).json({ error: 'Choose one item' });
    const skipped = !!req.body.skipped;
    let repeat = null;
    if (req.body.repeat && !skipped) {
        const unit = String(req.body.repeat.unit || '');
        const interval = Number(req.body.repeat.interval);
        if (!['day', 'week'].includes(unit)) return res.status(400).json({ error: 'Repeat must be days or weeks' });
        if (!Number.isInteger(interval) || interval < 1 || interval > MEAL_PLAN_MAX_WEEKS * 7) return res.status(400).json({ error: 'Repeat every must be a whole number from 1 to 56' });
        repeat = { unit, interval };
    }
    saveMealPlanDay(day, { name: '', parts: skipped ? [] : parts, repeat, skipped });
    res.json(getMealPlan());
});

// The shopping list's items are the saved ingredients, the same list meals use. Any item that isn't
// one yet is added, as a meal does when saved (matched loosely: "2 Eggs" is the saved "Egg").
// skipLine is a line still being typed, left until it's finished. Returns how many were added.
function addShoppingIngredients(text, skipLine = -1) {
    const known = new Set(listIngredients().map(i => shoppingItemKey(i.name)));
    let added = 0;
    for (const [i, line] of text.split('\n').entries()) {
        if (i === skipLine) continue;
        const item = splitShoppingLine(line).item.trim();
        const key = shoppingItemKey(item);
        if (!key || known.has(key) || item.length > 300) continue;
        known.add(key);
        saveIngredient({ id: crypto.randomUUID(), name: item.charAt(0).toUpperCase() + item.slice(1), amount: '', unit: '' });
        added++;
    }
    return added;
}

// The shopping lists: [{ id, name, text }], each free text with one item per line
const SHOPPING_LIST_NAME_MAX = 60;
function getShoppingLists() {
    const lists = getSetting('shoppingLists', null)?.lists;
    if (Array.isArray(lists) && lists.length) return lists;
    return [{ id: 'main', name: 'Shopping List', text: '' }];
}
const saveShoppingLists = lists => setSetting('shoppingLists', { lists });
const allShoppingText = () => getShoppingLists().map(l => l.text).join('\n');

// After an ingredient is renamed: its lines on the shopping lists take the new name, keeping their
// amounts ("2 pints of Milk" -> "2 pints of Semi-skimmed milk"), and its chosen picture follows it
function renameOnShoppingList(oldName, newName) {
    const oldKey = shoppingItemKey(oldName);
    let changed = false;
    const lists = getShoppingLists().map(list => {
        const text = list.text.split('\n').map(line => {
            const { before, item, after } = splitShoppingLine(line);
            return shoppingItemKey(item) === oldKey ? before + newName + after : line;
        }).join('\n');
        if (text !== list.text) changed = true;
        return { ...list, text };
    });
    if (changed) saveShoppingLists(lists);
    const newKey = shoppingItemKey(newName);
    const pick = getShoppingProductPick(oldKey);
    if (pick && newKey !== oldKey && !getShoppingProductPick(newKey)) {
        setShoppingProductPick(newKey, pick.product);
        deleteShoppingProductPick(oldKey);
    }
}

const onShoppingList = name => allShoppingText().split('\n').some(line => shoppingItemKey(line) === shoppingItemKey(name));

// A list's name from a request: { name } trimmed, or { error }
function shoppingListName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name) return { error: 'Give the list a name' };
    if (name.length > SHOPPING_LIST_NAME_MAX) return { error: `A list's name can be up to ${SHOPPING_LIST_NAME_MAX} characters` };
    return { name };
}

// --- Meals tab: the shopping lists ---
app.get('/api/shopping-lists', (req, res) => {
    res.json({ lists: getShoppingLists() });
});

app.post('/api/shopping-lists', express.json(), (req, res) => {
    const { name, error } = shoppingListName(req.body?.name);
    if (error) return res.status(400).json({ error });
    const lists = getShoppingLists();
    if (lists.length >= 50) return res.status(400).json({ error: 'There are too many lists' });
    const list = { id: crypto.randomUUID(), name, text: '' };
    lists.push(list);
    saveShoppingLists(lists);
    res.json({ list, lists });
});

// Changes a list's name and/or items
app.put('/api/shopping-lists/:id', express.json(), (req, res) => {
    const lists = getShoppingLists();
    const list = lists.find(l => l.id === req.params.id);
    if (!list) return res.status(404).json({ error: 'That list has been deleted' });
    const { text } = req.body || {};
    if (text !== undefined) {
        if (typeof text !== 'string') return res.status(400).json({ error: 'text is required' });
        if (text.length > 20000) return res.status(400).json({ error: 'The list is too long' });
        list.text = text;
    }
    if (req.body?.name !== undefined) {
        const { name, error } = shoppingListName(req.body.name);
        if (error) return res.status(400).json({ error });
        list.name = name;
    }
    saveShoppingLists(lists);
    const skipLine = Number.isInteger(req.body?.skipLine) ? req.body.skipLine : -1;
    res.json({ list, ingredientsAdded: text === undefined ? 0 : addShoppingIngredients(text, skipLine) });
});

// The last list can't go: there's always one to put things on
app.delete('/api/shopping-lists/:id', (req, res) => {
    const lists = getShoppingLists();
    if (!lists.some(l => l.id === req.params.id)) return res.status(404).json({ error: 'That list has already been deleted' });
    if (lists.length === 1) return res.status(400).json({ error: "The only list can't be deleted" });
    const rest = lists.filter(l => l.id !== req.params.id);
    saveShoppingLists(rest);
    res.json({ lists: rest });
});

// Where an emailed item links to: its search on the chosen supermarket's website, or null with
// none chosen. A picture chosen by hand names the exact product ("Heinz Baked Beans"), though
// without another supermarket's name; otherwise it's the item without its amount ("2 pints of Milk" -> "Milk").
function supermarketSearchUrl(line) {
    const supermarket = SUPERMARKETS.find(s => s.id === settings.supermarket);
    if (!supermarket?.search) return null;
    const product = getShoppingProductPick(shoppingItemKey(line))?.product;
    let query = splitShoppingLine(line).item.trim() || line;
    if (product?.name) {
        const brand = product.brand?.split(',')[0].trim();
        const brandTag = brand?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const otherShop = SUPERMARKETS.some(s => s !== supermarket && s.brands.includes(brandTag));
        query = brand && !otherShop && !product.name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${product.name}` : product.name;
    }
    return supermarket.search + encodeURIComponent(query);
}

// Emails a saved list to the nominated address, each item linked to its search on the chosen supermarket's website
app.post('/api/shopping-lists/:id/email', async (req, res) => {
    const list = getShoppingLists().find(l => l.id === req.params.id);
    if (!list) return res.status(404).json({ error: 'That list has been deleted' });
    if (!settings.email.host) return res.status(400).json({ error: 'Set up a mail server in Server Settings → Integrations first' });
    if (!settings.shoppingEmail) return res.status(400).json({ error: 'Set an email address in Server Settings → Lists first' });
    const sender = emailSender();
    if (!isEmailAddress(sender)) return res.status(400).json({ error: 'Set a From address for the mail server first' });
    const lines = list.text.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) return res.status(400).json({ error: `The ${list.name} list is empty` });
    const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const escape = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    try {
        await emailTransport().sendMail({
            from: { name: settings.deviceName || 'AMMUI', address: sender },
            to: settings.shoppingEmail,
            subject: `${list.name} – ${date}`,
            text: lines.map(l => `- ${l}`).join('\n'),
            html: `<ul>${lines.map(l => {
                const url = supermarketSearchUrl(l);
                return `<li>${url ? `<a href="${escape(url)}">${escape(l)}</a>` : escape(l)}</li>`;
            }).join('')}</ul>`
        });
        console.log(`Shopping list "${list.name}" (${lines.length} items) emailed to ${settings.shoppingEmail}.`);
        res.json({ ok: true, to: settings.shoppingEmail, items: lines.length });
    } catch (err) {
        console.error('Emailing the shopping list failed:', err.message);
        res.status(502).json({ error: `Couldn't send the email: ${err.message}` });
    }
});

// --- Passwords tab: name, username, password, website and notes, the passwords kept encrypted
// (lib/secret-box.js). The list never carries the passwords themselves: each is fetched on its own,
// to show, copy or change it.
const PASSWORD_FIELD_LIMITS = { name: 200, username: 200, password: 1000, url: 2000, notes: 10000 };
const passwordId = req => Number.parseInt(req.params.id, 10);
const passwordSummary = r => ({ id: r.id, name: r.name, username: r.username, url: r.url, notes: r.notes, hasPassword: !!r.password, updatedAt: r.updated_at });
const passwordsEmailTo = () => settings.passwordsEmail || settings.shoppingEmail;

// The fields from a request, trimmed and limited; the password is left as typed
function passwordFields(body) {
    const out = {};
    for (const [key, max] of Object.entries(PASSWORD_FIELD_LIMITS)) {
        if (typeof body?.[key] !== 'string') continue;
        const value = key === 'password' ? body[key] : body[key].trim();
        if (value.length > max) throw new Error(`The ${key} is too long`);
        out[key] = value;
    }
    return out;
}

app.get('/api/passwords', (req, res) => {
    // The address set here, and the shopping list's, which is used when none is
    res.json({ entries: listPasswords().map(passwordSummary), emailTo: settings.passwordsEmail, fallbackEmailTo: settings.shoppingEmail });
});

app.get('/api/passwords/:id/password', (req, res) => {
    const row = getPassword(passwordId(req));
    if (!row) return res.status(404).json({ error: 'No such entry' });
    try {
        res.json({ password: decryptSecret(row.password) });
    } catch {
        res.status(500).json({ error: 'This password was saved with another key (on another server?) and can\'t be read here' });
    }
});

app.post('/api/passwords', express.json(), (req, res) => {
    try {
        const fields = passwordFields(req.body);
        if (!fields.name) return res.status(400).json({ error: 'Give it a name' });
        const id = savePassword({ username: '', url: '', notes: '', ...fields, password: encryptSecret(fields.password || '') });
        res.json(passwordSummary(getPassword(id)));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Fields left out keep what they had (so leaving the password out leaves it as it is)
app.put('/api/passwords/:id', express.json(), (req, res) => {
    const id = passwordId(req);
    const row = getPassword(id);
    if (!row) return res.status(404).json({ error: 'No such entry' });
    try {
        const fields = passwordFields(req.body);
        if ('name' in fields && !fields.name) return res.status(400).json({ error: 'Give it a name' });
        const password = 'password' in fields ? encryptSecret(fields.password) : row.password;
        savePassword({ ...row, ...fields, password }, id);
        res.json(passwordSummary(getPassword(id)));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/passwords/:id', (req, res) => {
    if (!deletePassword(passwordId(req))) return res.status(404).json({ error: 'No such entry' });
    res.json({ ok: true });
});

// Emails one entry, password and all, to the Passwords tab's address
app.post('/api/passwords/:id/email', async (req, res) => {
    const row = getPassword(passwordId(req));
    if (!row) return res.status(404).json({ error: 'No such entry' });
    if (!settings.email.host) return res.status(400).json({ error: 'Set up a mail server in Server Settings → Integrations first' });
    const to = passwordsEmailTo();
    if (!to) return res.status(400).json({ error: 'Set the address to send to first' });
    const sender = emailSender();
    if (!isEmailAddress(sender)) return res.status(400).json({ error: 'Set a From address for the mail server first' });
    let password;
    try { password = decryptSecret(row.password); } catch { return res.status(500).json({ error: 'This password can\'t be read on this server' }); }
    const escape = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const rows = [['Name', row.name], ['Username', row.username], ['Password', password], ['Website', row.url], ['Notes', row.notes]];
    try {
        await emailTransport().sendMail({
            from: { name: settings.deviceName || 'AMMUI', address: sender },
            to,
            subject: `Password: ${row.name}`,
            text: rows.map(([label, value]) => `${label}: ${value || '-'}`).join('\n'),
            html: `<table cellpadding="4">${rows.map(([label, value]) =>
                `<tr><th align="left" valign="top">${label}</th><td style="white-space:pre-wrap">${escape(value || '-')}</td></tr>`).join('')}</table>`,
        });
        console.log(`Password entry "${row.name}" emailed to ${to}.`);
        res.json({ ok: true, to });
    } catch (err) {
        console.error('Emailing a password entry failed:', err.message);
        res.status(502).json({ error: `Couldn't send the email: ${err.message}` });
    }
});

// --- Inventory tab: categories of items, each with a quantity, where it's kept and an optional picture.
// Items can be put in a group (a named holder, within their category).
// A picture comes as a data: URL (made small in the browser), null to remove it, or is left out to keep it.
const INVENTORY_LIMITS = { name: 200, location: 200, notes: 5000 };
const INVENTORY_PICTURE_MAX = 3 * 1024 * 1024; // bytes, once decoded
const INVENTORY_PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const inventoryId = req => Number.parseInt(req.params.id, 10);

function inventoryText(body, key, required) {
    if (typeof body?.[key] !== 'string') {
        if (required) throw new Error(`Give it a ${key}`);
        return undefined;
    }
    const value = body[key].trim();
    if (required && !value) throw new Error(`Give it a ${key}`);
    if (value.length > INVENTORY_LIMITS[key]) throw new Error(`The ${key} is too long`);
    return value;
}

// The item fields in a request; with `existing`, fields left out keep what it had
function inventoryItemFields(body, existing = null) {
    const name = inventoryText(body, 'name', !existing);
    if (existing && name === '') throw new Error('Give it a name');
    const categoryId = body?.categoryId === undefined && existing ? existing.categoryId : Number(body?.categoryId);
    if (!getInventoryCategory(categoryId)) throw new Error('Choose a category');
    let quantity = body?.quantity === undefined && existing ? existing.quantity : Number(body?.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 1e9) throw new Error('The number should be a whole number, 0 or more');
    // null or left out of a new item: no group. Moving to another category without saying drops the group.
    let groupId = body?.groupId === undefined ? (existing?.categoryId === categoryId ? existing.groupId : null)
        : body.groupId === null || body.groupId === '' ? null : Number(body.groupId);
    if (groupId !== null && getInventoryGroup(groupId)?.categoryId !== categoryId) throw new Error("That group isn't in this category");
    return {
        categoryId,
        groupId,
        name: name ?? existing.name,
        quantity,
        location: inventoryText(body, 'location') ?? existing?.location ?? '',
        notes: inventoryText(body, 'notes') ?? existing?.notes ?? '',
    };
}

// undefined: leave it; null: remove it; else { data, type }
function inventoryPicture(body) {
    if (!body || !('picture' in body)) return undefined;
    if (body.picture === null || body.picture === '') return null;
    const m = typeof body.picture === 'string' && /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(body.picture);
    if (!m || !INVENTORY_PICTURE_TYPES.includes(m[1])) throw new Error('The picture should be a JPEG, PNG, WebP or GIF');
    const data = Buffer.from(m[2], 'base64');
    if (!data.length) throw new Error('The picture is empty');
    if (data.length > INVENTORY_PICTURE_MAX) throw new Error('The picture is too big');
    return { data, type: m[1] };
}

const applyInventoryPicture = (id, picture) => {
    if (picture !== undefined) setInventoryItemPicture(id, picture?.data ?? null, picture?.type ?? '');
};

app.get('/api/inventory', (req, res) => {
    res.json({ categories: listInventoryCategories(), groups: listInventoryGroups(), items: listInventoryItems() });
});

app.post('/api/inventory/groups', express.json(), (req, res) => {
    try {
        const name = inventoryText(req.body, 'name', true);
        const categoryId = Number(req.body?.categoryId);
        if (!getInventoryCategory(categoryId)) return res.status(400).json({ error: 'Choose a category' });
        res.json(getInventoryGroup(saveInventoryGroup({ categoryId, name })));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.put('/api/inventory/groups/:id', express.json(), (req, res) => {
    try {
        const id = saveInventoryGroup({ name: inventoryText(req.body, 'name', true) }, inventoryId(req));
        if (id === null) return res.status(404).json({ error: 'No such group' });
        res.json(getInventoryGroup(id));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Its items stay in the category, in no group
app.delete('/api/inventory/groups/:id', (req, res) => {
    if (!deleteInventoryGroup(inventoryId(req))) return res.status(404).json({ error: 'No such group' });
    res.json({ ok: true });
});

app.post('/api/inventory/categories', express.json(), (req, res) => {
    try {
        const id = saveInventoryCategory(inventoryText(req.body, 'name', true));
        res.json(getInventoryCategory(id));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.put('/api/inventory/categories/:id', express.json(), (req, res) => {
    try {
        const id = saveInventoryCategory(inventoryText(req.body, 'name', true), inventoryId(req));
        if (id === null) return res.status(404).json({ error: 'No such category' });
        res.json(getInventoryCategory(id));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Deletes the category and every group and item in it
app.delete('/api/inventory/categories/:id', (req, res) => {
    if (!deleteInventoryCategory(inventoryId(req))) return res.status(404).json({ error: 'No such category' });
    res.json({ ok: true });
});

app.post('/api/inventory/items', express.json({ limit: '6mb' }), (req, res) => {
    try {
        const fields = inventoryItemFields(req.body);
        const picture = inventoryPicture(req.body);
        const id = saveInventoryItem(fields);
        applyInventoryPicture(id, picture);
        res.json(getInventoryItem(id));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.put('/api/inventory/items/:id', express.json({ limit: '6mb' }), (req, res) => {
    const id = inventoryId(req);
    const existing = getInventoryItem(id);
    if (!existing) return res.status(404).json({ error: 'No such item' });
    try {
        const fields = inventoryItemFields(req.body, existing);
        const picture = inventoryPicture(req.body);
        saveInventoryItem(fields, id);
        applyInventoryPicture(id, picture);
        res.json(getInventoryItem(id));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/inventory/items/:id', (req, res) => {
    if (!deleteInventoryItem(inventoryId(req))) return res.status(404).json({ error: 'No such item' });
    res.json({ ok: true });
});

// The URL carries the picture's time (?v=), so a changed picture is a new URL and this one can be cached
app.get('/api/inventory/items/:id/picture', (req, res) => {
    const picture = getInventoryItemPicture(inventoryId(req));
    if (!picture) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.type(picture.type).send(picture.data);
});

// The product picture for one shopping list line: { product: { code, name, brand, image } | null, picked }.
// A picture chosen by hand (picked) wins. Otherwise it's looked up once and kept: a match for
// 90 days, no match for a week (Open Food Facts keeps growing).
const SHOPPING_PRODUCT_TTL = 90 * 24 * 3600 * 1000;
const SHOPPING_NO_PRODUCT_TTL = 7 * 24 * 3600 * 1000;
const shoppingProductLookups = new Map(); // key -> Promise, so the same item isn't searched twice at once

const shoppingLine = req => String(req.query.item ?? req.body?.item ?? '').trim().slice(0, 200);

async function automaticShoppingProduct(line) {
    const supermarket = settings.supermarket;
    const key = shoppingProductKey(line, supermarket);
    if (key.endsWith('|')) return null;
    const cached = getCachedShoppingProduct(key);
    if (cached && Date.now() - cached.fetchedAt < (cached.product ? SHOPPING_PRODUCT_TTL : SHOPPING_NO_PRODUCT_TTL)) {
        return cached.product;
    }
    try {
        let lookup = shoppingProductLookups.get(key);
        if (!lookup) {
            lookup = findShoppingProduct(line, supermarket)
                .then(product => { setCachedShoppingProduct(key, product); return product; })
                .finally(() => shoppingProductLookups.delete(key));
            shoppingProductLookups.set(key, lookup);
        }
        return await lookup;
    } catch (err) {
        // An old picture beats none while Open Food Facts is down or busy
        if (cached) return cached.product;
        throw err;
    }
}

app.get('/api/shopping-list/product', async (req, res) => {
    const line = shoppingLine(req);
    const pick = getShoppingProductPick(shoppingItemKey(line));
    if (pick) return res.json({ product: pick.product, picked: true });
    try {
        res.json({ product: await automaticShoppingProduct(line), picked: false });
    } catch (err) {
        nutritionError(res, err);
    }
});

// Products to choose a line's picture from: the line's item, or q if given ("andrex" for "toilet roll")
app.get('/api/shopping-list/products', async (req, res) => {
    const query = String(req.query.q ?? '').trim().slice(0, 200) || shoppingLine(req);
    if (!query) return res.status(400).json({ error: 'Enter something to search for' });
    try {
        res.json({ products: await searchShoppingProducts(query, settings.supermarket) });
    } catch (err) {
        nutritionError(res, err);
    }
});

// Chooses the picture for a line's item, for every line with that item from now on (like album
// art). product is one from the list above, or null for no picture.
app.put('/api/shopping-list/product', express.json(), (req, res) => {
    const key = shoppingItemKey(shoppingLine(req));
    if (!key) return res.status(400).json({ error: 'item is required' });
    const p = req.body.product;
    let product = null;
    if (p !== null) {
        const text = v => String(v ?? '').trim().slice(0, 200);
        if (!p || !/^\d{1,30}$/.test(String(p.code)) || !/^https:\/\/images\.openfoodfacts\.org\//.test(String(p.image))) {
            return res.status(400).json({ error: 'Pick a product from the list' });
        }
        product = { code: String(p.code), name: text(p.name), brand: text(p.brand), image: String(p.image).slice(0, 500) };
    }
    setShoppingProductPick(key, product);
    res.json({ product, picked: true });
});

// Forgets the chosen picture: the item goes back to the automatic one
app.delete('/api/shopping-list/product', async (req, res) => {
    const line = shoppingLine(req);
    deleteShoppingProductPick(shoppingItemKey(line));
    try {
        res.json({ product: await automaticShoppingProduct(line), picked: false });
    } catch (err) {
        nutritionError(res, err);
    }
});

// --- Games tab: players, and each player's game for the day (day = days since 1970, their local date) ---
app.get('/api/games/players', (req, res) => {
    res.json(listGamePlayers());
});

app.post('/api/games/players', express.json(), (req, res) => {
    const name = String(req.body.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'Enter a name' });
    if (name.length > 40) return res.status(400).json({ error: 'That name is too long' });
    if (findGamePlayerByName(name)) return res.status(400).json({ error: `"${name}" is already in the family` });
    // A player on a linked server only plays there: their name can't be taken to play as them here
    const linked = linkedGamePlayers().find(p => p.name.toLowerCase() === name.toLowerCase());
    if (linked) return res.status(400).json({ error: `"${linked.name}" plays on ${linked.server.name}. Choose another name.` });
    res.json(addGamePlayer(crypto.randomUUID(), name));
    gameSync.pushSoon();
});

app.delete('/api/games/players/:id', (req, res) => {
    if (!deleteGamePlayer(req.params.id)) return res.status(404).json({ error: 'Player not found' });
    res.json({ success: true });
    gameSync.pushSoon();
});

// Everyone's game on a day: this server's players (playable here) then those on linked servers (only
// shown). { players: [{ id, name, server: null | name, guesses, status: none | playing | won | lost }] }
app.get('/api/games/today', (req, res) => {
    const day = gameDay(req.query.day);
    if (day === null) return res.status(400).json({ error: 'day is required' });
    gameSync.syncIfStale();
    const local = listGamePlayers().map(p => {
        const g = getWordGame(p.id, day);
        return { id: p.id, name: p.name, server: null, guesses: g.guesses, status: g.guesses.length ? g.status : 'none' };
    });
    const linked = linkedGameSnapshots().flatMap(s => s.players.map(p => {
        const g = s.games.find(x => x.player === p.id && x.day === day);
        return { id: `${s.server.id}/${p.id}`, name: p.name, server: s.server.name, guesses: g?.guesses || [], status: g ? g.status : 'none' };
    }));
    res.json({ players: [...local, ...linked] });
});

function gameDay(value) {
    const day = Number(value);
    return Number.isInteger(day) && day > 0 ? day : null;
}

app.get('/api/games/players/:id/game', (req, res) => {
    const day = gameDay(req.query.day);
    if (day === null) return res.status(400).json({ error: 'day is required' });
    if (!getGamePlayer(req.params.id)) return res.status(404).json({ error: 'Player not found' });
    res.json({ ...getWordGame(req.params.id, day), stats: getWordGameStats(req.params.id, day) });
});

// Guesses only ever get added to, and a finished game stays finished, so a day can't be replayed
app.put('/api/games/players/:id/game', express.json(), (req, res) => {
    const day = gameDay(req.body.day);
    const guesses = req.body.guesses;
    const status = req.body.status;
    if (day === null) return res.status(400).json({ error: 'day is required' });
    if (!Array.isArray(guesses) || guesses.length > 6 || !guesses.every(g => /^[a-z]{5}$/.test(g))) {
        return res.status(400).json({ error: 'Invalid guesses' });
    }
    if (!['playing', 'won', 'lost'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    if (!getGamePlayer(req.params.id)) return res.status(404).json({ error: 'Player not found' });
    const saved = getWordGame(req.params.id, day);
    if (saved.status !== 'playing' || saved.guesses.some((g, i) => guesses[i] !== g)) {
        return res.status(409).json({ error: 'This game was already played', ...saved, stats: getWordGameStats(req.params.id, day) });
    }
    saveWordGame(req.params.id, day, guesses, status);
    gameSync.pushSoon();
    res.json({ guesses, status, stats: getWordGameStats(req.params.id, day) });
});

// --- Games tab → Linkword: the words each player has found in the day's puzzle. The puzzle is made
// the same way on every device (public/linkword.js), so only the words found are kept here. ---
const LINKWORD_WORD = /^[a-z]{4,16}$/;
const LINKWORD_MAX = 200;
const LINKWORD_PUZZLE = /^[a-z0-9]{1,32}$/;
// What a player has found in this puzzle, { found, bonus }: none if what's kept was found in a different
// one for that day (from before the browser's puzzles changed), so they start this one afresh
const linkwordFound = (id, day, puzzle) => {
    const g = getLinkwordGame(id, day);
    return g && g.puzzle === puzzle ? { found: g.found, bonus: g.bonus } : { found: [], bonus: [] };
};
const linkwordWords = (list, max) => Array.isArray(list) && list.length <= max && new Set(list).size === list.length
    && list.every(w => typeof w === 'string' && LINKWORD_WORD.test(w));
const linkwordPrefix = (kept, list) => list.length >= kept.length && kept.every((w, i) => list[i] === w);

// Everyone's progress on a day, as counts so nobody sees the words: this server's players (playable
// here) then those on linked servers. { players: [{ id, name, server, found, bonus, total, star, done, started }] }
app.get('/api/games/linkword/today', (req, res) => {
    const day = gameDay(req.query.day);
    if (day === null) return res.status(400).json({ error: 'day is required' });
    gameSync.syncIfStale();
    const local = listGamePlayers().map(p => {
        const g = getLinkwordGame(p.id, day);
        return { id: p.id, name: p.name, server: null, found: g?.found.length || 0, bonus: g?.bonus.length || 0, total: g?.total || 0,
            star: !!g?.star, done: !!g?.done, started: !!g };
    });
    const linked = linkedGameSnapshots().flatMap(s => s.players.map(p => {
        const g = (s.linkwords || []).find(x => x.player === p.id && x.day === day);
        return { id: `${s.server.id}/${p.id}`, name: p.name, server: s.server.name, found: g?.found || 0, bonus: g?.bonus || 0, total: g?.total || 0,
            star: !!g?.star, done: !!g?.done, started: !!g };
    }));
    res.json({ players: [...local, ...linked] });
});

app.get('/api/games/players/:id/linkword', (req, res) => {
    const day = gameDay(req.query.day);
    if (day === null) return res.status(400).json({ error: 'day is required' });
    const puzzle = String(req.query.puzzle ?? '');
    if (!LINKWORD_PUZZLE.test(puzzle)) return res.status(400).json({ error: 'puzzle is required' });
    if (!getGamePlayer(req.params.id)) return res.status(404).json({ error: 'Player not found' });
    res.json({ ...linkwordFound(req.params.id, day, puzzle), stats: getLinkwordStats(req.params.id, day) });
});

// Words found (and bonus words) only ever get added to: the ones already kept must come first, in the same order.
// Played on another device meanwhile, it's a 409 with what's kept, so the client can carry on from that.
app.put('/api/games/players/:id/linkword', express.json(), (req, res) => {
    const day = gameDay(req.body.day);
    const { found, total, puzzle } = req.body;
    const bonus = req.body.bonus ?? [];
    if (day === null) return res.status(400).json({ error: 'day is required' });
    if (typeof puzzle !== 'string' || !LINKWORD_PUZZLE.test(puzzle)) return res.status(400).json({ error: 'puzzle is required' });
    if (!Number.isInteger(total) || total < 1 || total > LINKWORD_MAX) return res.status(400).json({ error: 'Invalid total' });
    if (!linkwordWords(found, total) || !linkwordWords(bonus, LINKWORD_MAX)) return res.status(400).json({ error: 'Invalid words' });
    if (!getGamePlayer(req.params.id)) return res.status(404).json({ error: 'Player not found' });
    const kept = linkwordFound(req.params.id, day, puzzle);
    if (!linkwordPrefix(kept.found, found) || !linkwordPrefix(kept.bonus, bonus)) {
        return res.status(409).json({ error: 'Already played on another device', ...kept, stats: getLinkwordStats(req.params.id, day) });
    }
    saveLinkwordGame(req.params.id, day, { puzzle, found, bonus, total, star: !!req.body.star, done: found.length === total });
    gameSync.pushSoon();
    res.json({ found, bonus, stats: getLinkwordStats(req.params.id, day) });
});

// --- Items (Meals tab): a single item with its quantity for one person, or one made of other items ---
// Returns a clean item, or a string saying what's wrong. id is the item being changed (null for a
// new one). parts, if given, is [{ id, amount, unit }]: the items it's made of, or [] for a single item.
function cleanIngredient(body, id) {
    const name = String(body.name ?? '').trim();
    const amount = String(body.amount ?? '').trim();
    const unit = String(body.unit ?? '').trim();
    if (!name) return 'An item name is required';
    if (name.length > 300) return 'The item name is too long';
    if (amount.length > 20 || unit.length > 40) return 'The amount or unit is too long';
    // Nor one the shopping list counts as the same item ("Egg" when there's "Eggs")
    const key = shoppingItemKey(name);
    const sameId = findIngredientIdByName(name) || (key && listIngredients().find(i => shoppingItemKey(i.name) === key)?.id);
    if (sameId && sameId !== id) return `"${getIngredient(sameId).name}" is already in the list`;
    // Left out, confirmed and parts stay as they are
    const confirmed = 'confirmed' in body ? !!body.confirmed : undefined;
    let parts;
    if ('parts' in body) {
        parts = cleanItemParts(body.parts, id);
        if (typeof parts === 'string') return parts;
    }
    if (!('nutrition' in body)) return { name, amount, unit, confirmed, parts };
    const nutrition = cleanNutrition(body.nutrition);
    return typeof nutrition === 'string' ? nutrition : { name, amount, unit, confirmed, parts, nutrition };
}

// How many of an item a part is, as saved ("1.5"), from what was sent ('' is one), or null if it isn't one
function partMultiple(value) {
    const text = String(value ?? '').trim();
    const n = text ? parseAmount(text) : 1;
    return n > 0 && n <= 99 ? String(Number(n.toFixed(3))) : null;
}

// The items an item is made of: [{ id, amount, unit }] in order (an item can be in it more than
// once). Returns a string saying what's wrong.
function cleanItemParts(list, id) {
    if (!Array.isArray(list)) return 'Invalid items';
    // Each is how many of that item's own quantity ('' is one), kept with "×" for its unit
    const parts = list.map(p => ({ id: String(p?.id || ''), amount: partMultiple(p?.amount), unit: PART_TIMES_UNIT }));
    if (parts.length > 200) return 'Too many items';
    if (parts.some(p => p.amount == null)) return 'How many of each item must be more than 0 and at most 99';
    if (parts.some(p => !p.id || !getIngredient(p.id))) return 'An item no longer exists';
    if (id && (parts.some(p => p.id === id) || itemPartsLoop(id, parts.map(p => p.id)))) return "An item can't be made of itself";
    return parts;
}

// An ingredient's calories: null, or { kcalPer100g, proteinPer100g, carbsPer100g, fatPer100g, alcoholPer100g,
// gramsPerUnit: { unit: grams }, source, sourceId, sourceName } (a macro is null if not known; source
// is the food table it came from, or '' if typed in). Returns a string saying what's wrong.
function cleanNutrition(n) {
    if (n == null) return null;
    if (typeof n !== 'object') return 'Invalid calories';
    const kcalPer100g = Number(n.kcalPer100g);
    if (!Number.isFinite(kcalPer100g) || kcalPer100g < 0 || kcalPer100g > 1000) return 'Calories per 100 g must be between 0 and 1000';
    const macros = {};
    for (const [key, label] of [['proteinPer100g', 'Protein'], ['carbsPer100g', 'Carbs'], ['fatPer100g', 'Fat'], ['alcoholPer100g', 'Alcohol']]) {
        if (n[key] == null || n[key] === '') { macros[key] = null; continue; }
        const g = Number(n[key]);
        if (!Number.isFinite(g) || g < 0 || g > 100) return `${label} per 100 g must be between 0 and 100`;
        macros[key] = g;
    }
    const gramsPerUnit = {};
    for (const [unit, grams] of Object.entries(n.gramsPerUnit && typeof n.gramsPerUnit === 'object' ? n.gramsPerUnit : {})) {
        const g = Number(grams);
        if (unit.length > 40 || !Number.isFinite(g) || g <= 0 || g > 100000) return `Invalid weight for "${unit}"`;
        gramsPerUnit[unit.toLowerCase()] = g;
    }
    const source = NUTRITION_SOURCES.includes(n.source) ? n.source : '';
    return {
        kcalPer100g, ...macros, gramsPerUnit, source,
        sourceId: source ? String(n.sourceId ?? '').slice(0, 40) : '',
        sourceName: source ? String(n.sourceName ?? '').slice(0, 300) : '',
    };
}

// Calorie lookups for ingredients: UK food tables (bundled), Open Food Facts or USDA
function nutritionError(res, err) {
    if (err instanceof NutritionError) return res.status(err.status).json({ error: err.message });
    console.error('[Nutrition]', err);
    res.status(500).json({ error: 'Calorie lookup failed' });
}

app.get('/api/nutrition/search', async (req, res) => {
    const query = String(req.query.q ?? '').trim();
    if (!query) return res.status(400).json({ error: 'Enter something to search for' });
    try {
        res.json({ foods: await searchFoods(String(req.query.source || 'cofid'), query, { usdaKey: settings.usdaApiKey, branded: req.query.branded === '1' }) });
    } catch (err) {
        nutritionError(res, err);
    }
});

app.get('/api/nutrition/food/:source/:id', async (req, res) => {
    try {
        res.json(await getFood(req.params.source, req.params.id, { usdaKey: settings.usdaApiKey }));
    } catch (err) {
        nutritionError(res, err);
    }
});

// Items given calories before protein, carbs and fat (or alcohol) were kept get them from the food
// they were looked up from. Online sources are asked one at a time; anything that fails is tried
// again on the next start.
async function fillMissingMacros() {
    const noMacros = n => n.proteinPer100g == null && n.carbsPer100g == null && n.fatPer100g == null;
    const missing = listIngredients().filter(i => i.nutrition?.source && i.nutrition.sourceId
        && (noMacros(i.nutrition) || i.nutrition.alcoholPer100g == null)
        && (i.nutrition.source !== 'usda' || settings.usdaApiKey));
    let filled = 0;
    for (const ingredient of missing) {
        const { source, sourceId } = ingredient.nutrition;
        try {
            const food = await getFood(source, sourceId, { usdaKey: settings.usdaApiKey });
            let changed = false;
            if (noMacros(ingredient.nutrition) && !noMacros(food)) { setIngredientMacros(ingredient.id, food); changed = true; }
            if (ingredient.nutrition.alcoholPer100g == null && food.alcoholPer100g != null) { setIngredientAlcohol(ingredient.id, food.alcoholPer100g); changed = true; }
            if (changed) filled++;
        } catch (err) {
            console.warn(`[Nutrition] Couldn't look up protein, carbs, fat and alcohol for "${ingredient.name}": ${err.message}`);
            if (err.status === 429) break;
        }
    }
    if (filled) console.log(`[Nutrition] Added protein, carbs, fat or alcohol to ${filled} item${filled === 1 ? '' : 's'}`);
}
fillMissingMacros().catch(err => console.error('[Nutrition]', err));

app.get('/api/ingredients', (req, res) => {
    res.json({ ingredients: listIngredients() });
});

app.post('/api/ingredients', express.json(), (req, res) => {
    const ingredient = cleanIngredient(req.body, null);
    if (typeof ingredient === 'string') return res.status(400).json({ error: ingredient });
    res.json(saveIngredient({ id: crypto.randomUUID(), ...ingredient }));
});

app.put('/api/ingredients/:id', express.json(), (req, res) => {
    const current = getIngredient(req.params.id);
    if (!current) return res.status(404).json({ error: 'Item not found' });
    const ingredient = cleanIngredient(req.body, req.params.id);
    if (typeof ingredient === 'string') return res.status(400).json({ error: ingredient });
    const saved = saveIngredient({ id: req.params.id, ...ingredient });
    if (saved.name !== current.name) renameOnShoppingList(current.name, saved.name);
    res.json(saved);
});

// What stops an item being deleted: the items it's part of and the calendar meals it's on, listed so
// each can be changed to use something else. error is '' when there are none.
function ingredientUses(id) {
    const items = itemsUsingIngredient(id);
    const meals = mealsUsingIngredient(id);
    const reasons = [];
    if (items.length) reasons.push(`part of ${items.length === 1 ? 'another item' : `${items.length} other items`}`);
    if (meals.length) reasons.push(`in ${meals.length === 1 ? 'a meal' : `${meals.length} meals`} on the calendar`);
    const error = reasons.length
        ? `It's ${reasons.join(' and ')}. Change ${items.length + meals.length === 1 ? 'it' : 'them'} to use something else first.`
        : '';
    return { items, meals, error };
}

// Checked before offering to delete an item
app.get('/api/ingredients/:id/uses', (req, res) => {
    res.json(ingredientUses(req.params.id));
});

// Every item and calendar meal an item is used in, at the quantity it's used at there
app.get('/api/ingredients/:id/quantities', (req, res) => {
    if (!getIngredient(req.params.id)) return res.status(404).json({ error: 'Item not found' });
    res.json(ingredientQuantityUses(req.params.id));
});

// Changes those quantities: { items: [{ id, position, amount, unit }], meals: [{ id, amount, unit, times }] }
app.put('/api/ingredients/:id/quantities', express.json(), (req, res) => {
    if (!getIngredient(req.params.id)) return res.status(404).json({ error: 'Item not found' });
    const text = v => String(v ?? '').trim();
    const list = v => Array.isArray(v) ? v : [];
    const items = list(req.body.items).map(u => ({ id: text(u?.id), position: Number(u?.position), amount: partMultiple(u?.amount), unit: PART_TIMES_UNIT }));
    if (items.some(u => u.amount == null)) return res.status(400).json({ error: 'How many must be more than 0 and at most 99' });
    const meals = list(req.body.meals).map(u => ({ id: text(u?.id), amount: text(u?.amount), unit: text(u?.unit), times: u?.times == null ? 1 : Number(u.times) }));
    if (items.length + meals.length > 1000) return res.status(400).json({ error: 'Too many changes' });
    if ([...items, ...meals].some(u => !u.id || u.amount.length > 20 || u.unit.length > 40)) return res.status(400).json({ error: 'An amount or unit is too long' });
    if (items.some(u => !Number.isInteger(u.position) || u.position < 0)) return res.status(400).json({ error: 'Invalid item' });
    if (meals.some(u => !Number.isFinite(u.times) || u.times <= 0 || u.times > 99)) return res.status(400).json({ error: 'How many must be more than 0 and at most 99' });
    const changed = setIngredientQuantityUses(req.params.id, { items, meals });
    res.json({ changed, ...ingredientQuantityUses(req.params.id) });
});

app.delete('/api/ingredients/:id', (req, res) => {
    const ingredient = getIngredient(req.params.id);
    if (!ingredient) return res.status(404).json({ error: 'Item not found' });
    const uses = ingredientUses(req.params.id);
    if (uses.error) return res.status(409).json(uses);
    if (onShoppingList(ingredient.name)) return res.status(409).json({ error: "It's on the shopping list. Take it off there first." });
    deleteIngredient(req.params.id);
    res.json({ success: true });
});

app.get('/api/sync/s3/status', (req, res) => {
    res.json({ ...s3SyncStatus, bootId });
});

app.post('/api/sync/s3/start', (req, res) => {
    if (s3SyncStatus.running) return res.status(400).json({ error: 'Sync already running' });
    syncToS3({ manual: true }); // Trigger async
    res.json({ success: true });
});

// Changes the bucket folder this server backs up into. move: takes the backup already in the
// old folder along (moveS3Folder), only into a folder with nothing in it; otherwise the next
// backup starts afresh in the new one.
app.post('/api/sync/s3/folder', express.json(), async (req, res) => {
    const folder = s3FolderName(req.body.folder);
    if (!folder || folder.startsWith('.')) return res.status(400).json({ error: 'Enter a folder name' });
    if (s3SyncStatus.running) return res.status(400).json({ error: 'Wait for the backup or restore to finish first' });
    const from = s3BackupFolder();
    if (folder === from) return res.json({ success: true, folder });
    if (req.body.move) {
        if (!settings.s3.bucket || !settings.s3.accessKeyId) {
            return res.status(400).json({ error: 'Enter the bucket and access keys first' });
        }
        try {
            const page = await createS3Client().send(new ListObjectsV2Command({ Bucket: settings.s3.bucket, Prefix: `${folder}/`, MaxKeys: 1 }));
            if (page.KeyCount > 0 || page.Contents?.length) {
                return res.status(409).json({ error: `"${folder}" already has a backup in it. Pick another name.` });
            }
        } catch (err) {
            return res.status(500).json({ error: err.message });
        }
    }
    settings.s3.folder = folder;
    saveSettings();
    console.log(`[S3] Backups now go into ${folder}/ (was ${from}/)${req.body.move ? ', moving the old backup there' : ''}`);
    if (req.body.move) moveS3Folder(from, folder); // runs on; its progress shows in the status
    res.json({ success: true, folder });
});

// Stops the backup or restore going on (see s3Run)
app.post('/api/sync/s3/cancel', (req, res) => {
    if (!cancelS3Run()) return res.status(400).json({ error: 'Nothing to cancel' });
    s3Log('[S3] Cancelling...');
    res.json({ success: true });
});

app.get('/api/sync/s3/folders', async (req, res) => {
    if (!settings.s3.bucket || !settings.s3.accessKeyId) {
        return res.status(400).json({ error: 'Enter the bucket and access keys first' });
    }
    try {
        res.json({ folders: await listS3Folders() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/sync/s3/backup', async (req, res) => {
    const folder = String(req.query.folder || '').replace(/\/+$/, '');
    if (!folder) return res.status(400).json({ error: 'No folder chosen' });
    if (!settings.s3.bucket || !settings.s3.accessKeyId) {
        return res.status(400).json({ error: 'Enter the bucket and access keys first' });
    }
    try {
        res.json(await describeS3Backup(folder));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// media: library folders to download; data: groups of RESTORE_GROUPS to put back from the snapshot
app.post('/api/sync/s3/restore', express.json(), (req, res) => {
    const folder = String(req.body.folder || '').replace(/\/+$/, '');
    if (!folder) return res.status(400).json({ error: 'No folder chosen' });
    if (!settings.s3.bucket || !settings.s3.accessKeyId) {
        return res.status(400).json({ error: 'Enter the bucket and access keys first' });
    }
    if (s3SyncStatus.running) return res.status(400).json({ error: 'A sync or restore is already running' });
    const media = Array.isArray(req.body.media) ? req.body.media.map(String) : [];
    const data = Array.isArray(req.body.data) ? req.body.data.filter(g => Object.hasOwn(RESTORE_GROUPS, g)) : [];
    const takeOver = req.body.takeOver === true;
    if (!media.length && !data.length && !takeOver) return res.status(400).json({ error: 'Choose something to restore' });
    restoreFromS3(folder, { media, data, takeOver }); // Trigger async
    res.json({ success: true });
});

app.get('/api/sync/s3/log', (req, res) => {
    try {
        if (!fs.existsSync(s3SyncLogPath)) return res.json({ log: '', exists: false });
        const log = fs.readFileSync(s3SyncLogPath, 'utf8');
        res.json({ log, exists: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Browsers send file names as UTF-8; multer would otherwise read them as Latin-1, turning
// "You’re" into "Youâ\u0080\u0099re".
const upload = multer({ dest: 'uploads/', defParamCharset: 'utf8' });

app.post('/api/upload', upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    try {
        console.log(`Processing upload: ${req.file.originalname}`);
        const ext = path.extname(req.file.originalname).toLowerCase();
        const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.heic', '.webp'];
        const videoExtensions = ['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi'];
        const isImage = imageExtensions.includes(ext);
        const isVideo = videoExtensions.includes(ext);

        let artist = 'Unknown Artist';
        let album = 'Unknown Album';
        let title = path.basename(req.file.originalname, ext);
        let targetSubDir = 'music';

        // Videos are their own library category — a flat local/videos folder, kept
        // out of the photo tree entirely.
        if (isVideo) {
            const videoDir = path.join(__dirname, 'local', 'videos');
            if (!fs.existsSync(videoDir)) fs.mkdirSync(videoDir, { recursive: true });

            const safeTitle = safeName(title);
            const targetPath = path.join(videoDir, `${safeTitle}${ext}`);

            fs.copyFileSync(req.file.path, targetPath);
            fs.unlinkSync(req.file.path);

            console.log(`Uploaded and saved: ${targetPath}`);
            return res.json({ success: true, path: targetPath, title, type: 'video' });
        }

        if (isImage) {
            targetSubDir = 'photos';
            try {
                const exifData = await exifr.parse(req.file.path, {
                    gps: true,
                    ifd0: true
                });
                if (exifData) {
                    if (exifData.Model) artist = exifData.Model;
                    if (exifData.DateTimeOriginal) {
                        const date = new Date(exifData.DateTimeOriginal);
                        album = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
                    }
                    // For photos, we can put GPS in 'location' if available
                    if (exifData.latitude !== undefined && exifData.longitude !== undefined) {
                        // We'll store it as metadata if we had a database, for now just for pathing
                    }
                }
            } catch (exifErr) {
                console.warn(`[UPLOAD] exifr failed for ${req.file.originalname}:`, exifErr.message);
            }
        } else {
            try {
                const metadata = await mm.parseFile(req.file.path);
                artist = metadata.common.artist || 'Unknown Artist';
                album = metadata.common.album || 'Unknown Album';
                title = metadata.common.title || title;
            } catch (mmErr) {
                console.warn(`[UPLOAD] music-metadata failed for ${req.file.originalname}:`, mmErr.message);
            }
        }

        const localDir = path.join(__dirname, 'local');
        const baseDir = path.join(localDir, targetSubDir);

        if (!fs.existsSync(baseDir)) {
            fs.mkdirSync(baseDir, { recursive: true });
        }

        const safeArtist = safeName(artist);
        const safeAlbum = safeName(album);
        const safeTitle = safeName(title);

        const artistDir = findCaseInsensitivePath(baseDir, safeArtist);
        const targetDir = findCaseInsensitivePath(artistDir, safeAlbum);

        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        const targetPath = path.join(targetDir, `${safeTitle}${ext}`);

        // Move the file from temp to target
        fs.copyFileSync(req.file.path, targetPath);
        fs.unlinkSync(req.file.path);

        console.log(`Uploaded and saved: ${targetPath}`);
        res.json({ success: true, path: targetPath, artist, album, title, type: isImage ? 'photo' : 'music' });
    } catch (err) {
        console.error('Upload processing error:', err);
        if (req.file && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/upload-local-file', upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const relativePath = req.body.relativePath || req.file.originalname;

    try {
        const ext = path.extname(req.file.originalname).toLowerCase();
        const imageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.heic', '.heif', '.tiff', '.tif']);
        const videoExts = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi']);
        const audioExts = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus']);
        const isImage = imageExts.has(ext);
        const isVideo = videoExts.has(ext);
        const isAudio = audioExts.has(ext);

        if (!isImage && !isVideo && !isAudio) {
            fs.unlinkSync(req.file.path);
            return res.json({ success: true, skipped: true, reason: 'unsupported type' });
        }

        const localDir = path.join(__dirname, 'local');
        const filename = req.file.originalname;

        const artInfo = isImage && parseAlbumArtName(filename);
        if (artInfo) {
            const result = importAlbumArt(req.file.path, artInfo, ext);
            return res.json({ success: true, filename, type: 'albumart', skipped: result.skipped });
        }

        if (isImage || isVideo) {
            // The browser says when a video's photo is in the same upload, and which month
            // folder the photo went to, under what name
            const photoDir = /^(\d{4}\/\d{2}|unknown-date)$/.test(req.body.photoDir || '') ? req.body.photoDir : null;
            const photoName = req.body.photoName ? path.basename(String(req.body.photoName).replace(/\\/g, '/')) : null;
            const result = await fileLocalMedia(req.file.path, filename, {
                hintSegments: relativePath.split(/[/\\]/).reverse(), livePhoto: req.body.livePhoto === '1', photoDir, photoName,
                modifiedAt: Number(req.body.lastModified) > 0 ? new Date(Number(req.body.lastModified)) : null,
            });
            return res.json({ success: true, filename, ...result });

        } else {
            const result = await fileLocalMusic(req.file.path, filename);
            return res.json({ success: true, filename, ...result });
        }
    } catch (err) {
        console.error('[upload-local-file] error:', err);
        if (req.file && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }
        res.status(500).json({ error: err.message });
    }
});

// Files a photo or video (a temp file) into the local library: pictures into local/pictures/YYYY/MM
// by their date, videos the same under local/videos, except a Live Photo's video, which goes
// beside its photo (`livePhoto`: its photo is in the same batch, `photoDir`: the month folder the
// photo went to, `photoName`: the name it has there). detectPictureDate falls back to filename / folder-name dates when there's no
// readable EXIF, which is what we want for phone/WhatsApp names. The same file already there is
// skipped (and the temp file removed); a different one of that name is kept too, as name_1 (see
// lib/place-file.js). Answers { type, year, month, dateDir, filedAs } or { skipped, dateDir, filedAs }.
// `keepSource`: tempPath is someone's own file (File Sync), copied in and left where it is.
// `takenAt`: when it was taken, for one that doesn't say so itself (Google Photos).
// `modifiedAt`: the original file's modified time, for when nothing else gives a date (File Sync, uploads).
async function fileLocalMedia(tempPath, filename, { hintSegments, livePhoto = false, photoDir = null, photoName = null, keepSource = false, takenAt = null, modifiedAt = null } = {}) {
    const localDir = path.join(__dirname, 'local');
    const isVideo = VIDEO_EXTS.has(path.extname(filename).toLowerCase());
    const detected = await detectPictureDate(tempPath, { hintFilename: filename, hintSegments, useBirthtime: false, takenAt, modifiedAt });
    const dateDir = isVideo && livePhoto && photoDir ? photoDir : dateFolder(detected);
    const live = isVideo && (livePhoto || hasPhotoBeside(path.join(localDir, 'pictures', dateDir), filename));

    const finalDir = path.join(localDir, isVideo && !live ? 'videos' : 'pictures', dateDir);
    if (!fs.existsSync(finalDir)) fs.mkdirSync(finalDir, { recursive: true });

    // A Live Photo's video takes its photo's name, which is how the two are paired
    const ext = path.extname(filename);
    const wanted = live && photoName ? `${path.basename(photoName, path.extname(photoName))}${ext}` : filename;
    // One whose photo came earlier may be the clip of a photo that was renamed: it can join any that has none
    const joins = f => live && !livePhoto && IMAGE_EXTS.has(path.extname(f).toLowerCase());
    const { name: filedAs, skipped } = await placeFile(tempPath, finalDir, wanted,
        dest => keepSource ? copyKeepingTimes(tempPath, dest) : fs.renameSync(tempPath, dest), { joins });
    if (skipped) {
        if (!keepSource) fs.unlinkSync(tempPath);
        return { skipped: true, dateDir, filedAs };
    }
    if (filedAs !== filename) console.log(`[UPLOAD] ${filename} filed as ${filedAs}`);
    if (live) console.log(`[UPLOAD] Live Photo video ${filename} filed beside its photo`);
    return { type: live ? 'live' : isVideo ? 'video' : 'image', year: detected?.year, month: detected?.month, dateDir, filedAs };
}

// Files a music track into local/music/<Artist>/<Album>/<Title>.<ext> from its tags (the file
// name when it has none). A track already there is skipped. srcPath is moved in, or with
// `keepSource` copied in and left where it is. Answers { type, artist, album, title } or { skipped }.
async function fileLocalMusic(srcPath, filename, { keepSource = false } = {}) {
    const ext = path.extname(filename).toLowerCase();
    let artist = 'Unknown Artist';
    let album = 'Unknown Album';
    let title = path.basename(filename, ext);
    try {
        const metadata = await mm.parseFile(srcPath, { duration: false, skipCovers: true });
        artist = metadata.common.albumartist || metadata.common.artist || artist;
        album = metadata.common.album || album;
        title = metadata.common.title || title;
    } catch (e) { /* untagged: the file name */ }

    const artistDir = findCaseInsensitivePath(path.join(__dirname, 'local', 'music'), safeName(artist));
    const targetDir = findCaseInsensitivePath(artistDir, safeName(album));
    const targetPath = path.join(targetDir, `${safeName(title)}${ext}`);
    if (fs.existsSync(targetPath)) {
        if (!keepSource) fs.unlinkSync(srcPath);
        return { skipped: true };
    }
    fs.mkdirSync(targetDir, { recursive: true });
    if (keepSource) await copyKeepingTimes(srcPath, targetPath);
    else fs.renameSync(srcPath, targetPath);
    return { type: 'music', artist, album, title };
}

// A straight copy (the OS's own, so fast), keeping the file's modified time
async function copyKeepingTimes(src, dest) {
    await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
    try {
        const st = await fs.promises.stat(src);
        await fs.promises.utimes(dest, st.atime, st.mtime);
    } catch (e) { /* the copy is what matters */ }
}

// ─── File Sync: folders (local, or in Nextcloud) checked for media to copy into the library ──
// See lib/folder-sync.js. Made on first use: the extension lists it needs are defined further down.
// A local folder's files are copied in and left there; a Nextcloud download is moved in.
let folderSyncInstance = null;
const folderSync = () => folderSyncInstance ??= createFolderSync({
    settings: { get: () => getSetting('fileSync', {}), save: v => setSetting('fileSync', v) },
    ledger: { all: getFileSyncImports, add: addFileSyncImport },
    fileMedia: (src, filename, { kind, keepSource = true, ...opts }) => kind === 'music'
        ? fileLocalMusic(src, filename, { keepSource })
        : fileLocalMedia(src, filename, { ...opts, keepSource }),
    imageExts: IMAGE_EXTS,
    videoExts: VIDEO_EXTS,
    audioExts: AUDIO_EXTS,
    skipDirs: [path.join(__dirname, 'local'), path.join(__dirname, 'uploads')],
    workDir: path.join(__dirname, 'uploads', 'nextcloud'),
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    onImported: () => markDirty(SERVER_UDN, findDeviceByUdn),
    log: msg => console.log(msg),
});

const fileSyncRoute = fn => async (req, res) => {
    try {
        await fn(req);
        res.json(folderSync().status());
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
};
app.get('/api/file-sync', fileSyncRoute(() => { }));
app.post('/api/file-sync/folders', express.json(), fileSyncRoute(req => folderSync().addFolder(req.body?.path)));
app.post('/api/file-sync/nextcloud', express.json(), fileSyncRoute(req => folderSync().setNextcloud(req.body || {})));
app.delete('/api/file-sync/nextcloud', fileSyncRoute(() => folderSync().removeNextcloud()));
app.post('/api/file-sync/nextcloud/folders', express.json(), fileSyncRoute(req => folderSync().addNextcloudFolder(req.body || {})));
app.delete('/api/file-sync/folders/:id', fileSyncRoute(req => folderSync().removeFolder(req.params.id)));
app.post('/api/file-sync/run', express.json(), fileSyncRoute(req => folderSync().run(req.body?.id || null)));
app.post('/api/file-sync/cancel', fileSyncRoute(() => folderSync().cancel()));

// ─── iPhone import: photos copied from an iPhone when it's plugged into this computer ────────
// See lib/iphone-import.js. Made on first use, like File Sync.
let iphoneImportInstance = null;
const iphoneImport = () => iphoneImportInstance ??= createIphoneImport({
    settings: { get: () => getSetting('iphoneImport', {}), save: v => setSetting('iphoneImport', v) },
    ledger: { all: getFileSyncImports, add: addFileSyncImport },
    fileMedia: (src, filename, opts) => fileLocalMedia(src, filename, opts),
    imageExts: IMAGE_EXTS,
    videoExts: VIDEO_EXTS,
    workDir: path.join(__dirname, 'uploads', 'iphone'),
    findTool: name => resolveLikeSpawn(name),
    onImported: () => markDirty(SERVER_UDN, findDeviceByUdn),
    log: msg => console.log(msg),
});

const iphoneRoute = fn => async (req, res) => {
    try {
        await fn(req);
        res.json({
            ...iphoneImport().status(), platform: process.platform, canInstall: !!toolInstaller(),
            installing: toolInstall?.id === 'iphone' ? toolInstall : null,
            // Whether this browser is on the computer the phone plugs into: its connection comes from the
            // address it goes to. The import window opens by itself there, and not all over the house.
            here: req.socket.remoteAddress === req.socket.localAddress,
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
};
app.get('/api/iphone', iphoneRoute(() => addInstalledToolsToPath()));
app.post('/api/iphone/auto', express.json(), iphoneRoute(req => iphoneImport().setAuto(req.body?.on === true)));
app.post('/api/iphone/skip-deleted', express.json(), iphoneRoute(req => iphoneImport().setSkipDeleted(req.body?.on === true)));
app.post('/api/iphone/skip-hidden', express.json(), iphoneRoute(req => iphoneImport().setSkipHidden(req.body?.on === true)));
app.post('/api/iphone/run', iphoneRoute(() => iphoneImport().run()));
app.post('/api/iphone/cancel', iphoneRoute(() => iphoneImport().cancel()));

// ─── Importing a Google Photos export (Google Takeout zips) ─────────────────────────────────
// See lib/google-takeout.js. Made on first use, like File Sync.
let takeoutInstance = null;
const takeout = () => takeoutInstance ??= createTakeoutImport({
    workDir: path.join(__dirname, 'uploads', 'takeout'),
    imageExts: IMAGE_EXTS,
    videoExts: VIDEO_EXTS,
    fileMedia: (src, filename, opts) => fileLocalMedia(src, filename, opts),
    onImported: () => markDirty(SERVER_UDN, findDeviceByUdn),
    log: msg => console.log(msg),
});

const takeoutRoute = fn => async (req, res) => {
    try {
        res.json(await fn(req) ?? takeout().status());
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
};
app.get('/api/takeout', takeoutRoute(() => { }));
app.post('/api/takeout/begin', express.json(), takeoutRoute(async req => ({ id: await takeout().begin(req.body?.files) })));
// The body is a piece of the zip, as it is
app.post('/api/takeout/chunk', takeoutRoute(async req => {
    await takeout().chunk(req.query.id, Number(req.query.file), Number(req.query.offset), req);
    return { ok: true };
}));
app.post('/api/takeout/start', express.json(), takeoutRoute(req => takeout().start(req.body?.id)));
app.post('/api/takeout/cancel', express.json(), takeoutRoute(req => takeout().cancel(req.body?.id)));

app.post('/api/delete', express.json(), async (req, res) => {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'ID (path) is required' });

    try {
        const localDir = path.join(__dirname, 'local');
        // Ensure id is a relative path and doesn't try to escape the local directory
        const safeId = path.normalize(id).replace(/^(\.\.(\/|\\|$))+/, '');
        const filePath = path.join(localDir, safeId);

        console.log(`Requested deletion of ${id} -> ${filePath}`);

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'File not found' });
        }

        const isDir = fs.statSync(filePath).isDirectory();
        // On Windows something else (Explorer, the search indexer, a virus scanner) often has a
        // folder open for a moment after its files change, which makes the delete fail part-way
        // (EPERM/EBUSY) or leaves it listed while it's "pending delete". So try again a few times,
        // then wait for it to really be gone, so the listing the browser reloads doesn't still show it.
        await fs.promises.rm(filePath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        for (let i = 0; i < 30 && fs.existsSync(filePath); i++) await sleep(100);
        if (fs.existsSync(filePath)) console.warn(`[DELETE] ${filePath} is still there after deleting; something else has it open`);
        console.log(`Deleted ${isDir ? 'directory' : 'file'}: ${filePath}`);
        forgetPeerShares(filePath);
        res.json({ success: true });
    } catch (err) {
        console.error('Delete error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// "Recent" slideshow mode: everything from the current and previous calendar months,
// i.e. from midnight on the 1st of last month onwards.
function getRecentCutoff() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() - 1, 1);
}

// iPhone Live Photos come as a photo and a short video of the same name side by side. The
// video is filed beside its photo in the pictures tree (where the slideshow finds it) rather
// than in the videos library: either because it came in the same batch as its photo, or
// because the photo is already in the folder it's going to.
const fileStem = name => path.basename(name, path.extname(name)).toLowerCase();

function hasPhotoBeside(dir, filename) {
    const stem = fileStem(filename);
    try {
        return fs.readdirSync(dir).some(f => IMAGE_EXTS.has(path.extname(f).toLowerCase()) && fileStem(f) === stem);
    } catch (e) {
        return false;
    }
}

const livePathKey = p => `${path.posix.dirname(p).toLowerCase()}|${fileStem(p)}`;

// The paths in a batch that are videos with a photo of the same name in the same folder
function liveVideoPaths(paths) {
    const photos = new Set(paths.filter(p => IMAGE_EXTS.has(path.extname(p).toLowerCase())).map(livePathKey));
    return new Set(paths.filter(p => VIDEO_EXTS.has(path.extname(p).toLowerCase()) && photos.has(livePathKey(p))));
}

// "YYYY/MM" (or "unknown-date") folder under pictures/videos for a detected date
const dateFolder = detected => detected ? `${detected.year}/${detected.month ?? '01'}` : 'unknown-date';

// Copying a folder from a server: each Live Photo's video is copied after its photo, so it can
// follow the photo into whichever month folder the photo's date put it in.
function livePhotoBatch(tracks) {
    const live = liveVideoPaths(tracks.map(t => uriPath(t.uri)));
    const isLive = t => live.has(uriPath(t.uri));
    const photoDirs = new Map(); // livePathKey -> date folder its photo went to
    return {
        tracks: [...tracks.filter(t => !isLive(t)), ...tracks.filter(isLive)],
        options: t => isLive(t) ? { livePhoto: true, photoDir: photoDirs.get(livePathKey(uriPath(t.uri))) } : {},
        done: (t, result) => { if (result?.dateDir) photoDirs.set(livePathKey(uriPath(t.uri)), result.dateDir); },
    };
}

// The path part of a media URL, for pairing Live Photos when copying a folder from a server
function uriPath(uri) {
    try { return decodeURIComponent(new URL(uri).pathname); } catch (e) { return ''; }
}

// An imported "albumart~Artist~Album" image (see albumArtName) goes back into
// local/music/<Artist>/<Album> as that album's cover rather than into the pictures tree.
// An album that already has a cover keeps it. srcPath is a temp file, removed either way.
function importAlbumArt(srcPath, artInfo, ext) {
    const musicDir = path.join(__dirname, 'local', 'music');
    const artistDir = findCaseInsensitivePath(musicDir, safeName(artInfo.artist));
    const albumDir = findCaseInsensitivePath(artistDir, safeName(artInfo.album));
    try {
        if (fs.existsSync(albumDir) && findArtSidecar(fs.readdirSync(albumDir))) {
            return { skipped: true };
        }
        fs.mkdirSync(albumDir, { recursive: true });
        const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        const saved = writeFolderArt(albumDir, fs.readFileSync(srcPath), contentType);
        if (!saved) throw new Error(`Could not save album art to ${albumDir}`);
        console.log(`[ART] Imported album art to ${saved}`);
        return { skipped: false };
    } finally {
        try { fs.unlinkSync(srcPath); } catch (e) { }
    }
}

// `livePhoto`: a video whose photo is being copied with it, and `photoDir` the month folder the
// photo went to (see livePhotoBatch). Pictures answer with the `dateDir` they went to.
async function downloadFileHelper(uri, title, artist, album, { livePhoto = false, photoDir = null } = {}) {
    const localDir = path.join(__dirname, 'local');

    // Get extension from URI or default to .mp3
    let ext = '.mp3';
    try {
        const url = new URL(uri);
        const pathname = url.pathname;
        const foundExt = path.extname(pathname).toLowerCase();
        if (foundExt && foundExt.length >= 3 && foundExt.length <= 5) ext = foundExt;
    } catch (e) { }

    const isImage = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.heic', '.heif'].includes(ext);
    const isVideo = VIDEO_EXTS.has(ext);
    const safeTitle = safeName(title || (isImage ? 'Photo' : isVideo ? 'Video' : 'Track'));
    const filename = `${safeTitle}${ext}`;

    let targetDir;
    let tempPath = null;

    if (isImage || isVideo) {
        // Pictures and videos download to a temp location first so their date can be
        // read before choosing the year/month folder
        const tempFilename = `download_${Date.now()}${ext}`;
        tempPath = path.join(__dirname, 'uploads', tempFilename);
        console.log(`Downloading ${isVideo ? 'video' : 'image'} ${uri} to temp ${tempPath}...`);
    } else {
        // Music logic: local/music/[Artist]/[Album]
        // `artist` here is expected to already be album-artist-first (callers pass
        // albumArtist || artist), so compilations land in one folder, not per-track.
        const musicDir = path.join(localDir, 'music');
        const safeArtist = safeName(artist || 'Unknown Artist');
        const safeAlbum = safeName(album || 'Unknown Album');
        const artistDir = findCaseInsensitivePath(musicDir, safeArtist);
        targetDir = findCaseInsensitivePath(artistDir, safeAlbum);
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    }

    const downloadPath = tempPath || path.join(targetDir, filename);

    // An empty file is what an interrupted download used to leave behind: fetch it again
    if (fs.existsSync(downloadPath) && fs.statSync(downloadPath).size > 0) {
        console.log(`Skipping download, file already exists: ${downloadPath}`);
        return { success: true, filename, skipped: true, existing: path.relative(localDir, downloadPath) };
    }

    console.log(`Downloading ${uri} to ${downloadPath}...`);

    const response = await axios({
        method: 'get',
        url: originalUrl(uri),
        responseType: 'stream',
        timeout: 60000
    });

    // Written to a .part file and renamed when complete, so a download that breaks off
    // doesn't leave a partial file that later counts as already downloaded
    const partPath = `${downloadPath}.part`;
    try {
        await new Promise((resolve, reject) => {
            const writer = fs.createWriteStream(partPath);
            // The axios timeout only covers the response headers: give up on a stream that stalls
            let stall;
            const fail = err => { clearTimeout(stall); response.data.destroy(); writer.destroy(); reject(err); };
            const resetStall = () => { clearTimeout(stall); stall = setTimeout(() => fail(new Error('Download stalled')), 60000); };
            resetStall();
            response.data.on('data', resetStall);
            response.data.on('error', fail);
            response.data.on('aborted', () => fail(new Error('Connection closed mid-download')));
            writer.on('error', fail);
            writer.on('finish', () => { clearTimeout(stall); resolve(); });
            response.data.pipe(writer);
        });
        fs.renameSync(partPath, downloadPath);
    } catch (err) {
        try { fs.unlinkSync(partPath); } catch (e) { }
        throw err;
    }

    if (!isImage && !isVideo) {
        console.log(`Download finished: ${filename}`);
        return { success: true, filename };
    }

    {
        const artInfo = isImage && parseAlbumArtName(title);
        if (artInfo) {
            const result = importAlbumArt(downloadPath, artInfo, ext);
            return { success: true, filename, skipped: result.skipped };
        }

        // Post-process: determine Year/Month via shared detectPictureDate. Videos get the
        // same date foldering under local/videos, as uploads do, and Live Photo videos go
        // beside their photo.
        let hintSegments;
        try {
            const uriPath = new URL(uri).pathname;
            hintSegments = uriPath.split('/').map(s => decodeURIComponent(s)).reverse();
        } catch (e) { /* ignore malformed URI */ }

        const detected = await detectPictureDate(downloadPath, { hintFilename: title || filename, hintSegments, useBirthtime: false });
        if (detected) console.log(`[DOWNLOAD] Date detected: ${detected.year}-${detected.month ?? '??'} for ${filename}`);

        // Final fallback: unknown date folder
        if (!detected) console.log(`[DOWNLOAD] No date found for ${filename}, placing in unknown-date`);
        const dateDir = isVideo && livePhoto && photoDir ? photoDir : dateFolder(detected);
        const live = isVideo && (livePhoto || hasPhotoBeside(path.join(localDir, 'pictures', dateDir), filename));
        if (live) console.log(`[DOWNLOAD] Live Photo video ${filename} filed beside its photo`);
        const finalDir = path.join(localDir, isVideo && !live ? 'videos' : 'pictures', dateDir);
        if (!fs.existsSync(finalDir)) fs.mkdirSync(finalDir, { recursive: true });

        const finalPath = path.join(finalDir, filename);
        if (fs.existsSync(finalPath)) {
            fs.unlinkSync(downloadPath);
            return { success: true, filename: filename, skipped: true, dateDir };
        }

        fs.renameSync(downloadPath, finalPath);
        console.log(`Picture saved to ${finalPath}`);
        return { success: true, filename, dateDir };
    }
}

app.post('/api/download', express.json(), async (req, res) => {
    const { uri, title, artist, album, albumArtist } = req.body;
    if (!uri) return res.status(400).json({ error: 'URI is required' });

    try {
        const result = await downloadFileHelper(uri, title, albumArtist || artist, album);
        res.json(result);
    } catch (err) {
        console.error('Download error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/download-folder', express.json(), async (req, res) => {
    const { udn, objectId, title, artist, album, albumArtist } = req.body;
    if (!udn || !objectId) return res.status(400).json({ error: 'UDN and ObjectID are required' });

    const device = Array.from(devices.values())
        .filter(d => d.udn === udn)
        .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];

    if (!device) return res.status(404).json({ error: 'Device not found' });

    try {
        const server = createMediaServer(device);
        let downloadCount = 0;
        let failCount = 0;

        const batch = livePhotoBatch(await server.browseRecursive(objectId));
        for (const track of batch.tracks) {
            try {
                batch.done(track, await downloadFileHelper(track.uri, track.title, track.albumArtist || track.artist || albumArtist || artist, track.album || album,
                    batch.options(track)));
                downloadCount++;
            } catch (err) {
                console.error(`Failed to download ${track.title}:`, err.message);
                failCount++;
            }
        }

        res.json({ success: true, downloadCount, failCount });
    } catch (err) {
        console.error('Folder download error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// In-memory download job state — survives client disconnects/refreshes
const downloadJobs = new Map();
const downloadJobClients = new Map(); // jobId -> Set of SSE res objects

function createDownloadJob(title) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const job = { id, title, done: false, error: null, total: 0, current: '', log: [], downloadCount: 0, skippedCount: 0, failCount: 0 };
    downloadJobs.set(id, job);
    downloadJobClients.set(id, new Set());
    return job;
}

function pushDownloadJobUpdate(job) {
    const clients = downloadJobClients.get(job.id);
    if (!clients || clients.size === 0) return;
    const data = `data: ${JSON.stringify(job)}\n\n`;
    for (const client of clients) {
        try { client.write(data); } catch (e) { clients.delete(client); }
    }
}

app.post('/api/download-folder-start', express.json(), async (req, res) => {
    const { udn, objectId, title, artist, album, albumArtist } = req.body;
    if (!udn || !objectId) return res.status(400).json({ error: 'UDN and ObjectID are required' });

    const device = Array.from(devices.values()).find(d => d.udn === udn);
    if (!device) return res.status(404).json({ error: 'Device not found' });

    const job = createDownloadJob(title || objectId);
    res.json({ jobId: job.id });

    // Run download in background — push updates to SSE clients
    (async () => {
        try {
            const server = createMediaServer(device);
            job.current = 'Scanning folder...';
            pushDownloadJobUpdate(job);
            const batch = livePhotoBatch(await server.browseRecursive(objectId));
            const tracks = batch.tracks;
            job.total = tracks.length;
            pushDownloadJobUpdate(job);

            for (let i = 0; i < tracks.length; i++) {
                const track = tracks[i];
                job.current = track.title;
                try {
                    const result = await downloadFileHelper(track.uri, track.title, track.albumArtist || track.artist || albumArtist || artist, track.album || album,
                        batch.options(track));
                    batch.done(track, result);
                    if (result.skipped) {
                        job.skippedCount++;
                        job.log.push({ status: 'skipped', title: track.title, error: result.existing ? `already in library (${result.existing})` : 'already in library' });
                    } else {
                        job.downloadCount++;
                        job.log.push({ status: 'done', title: track.title });
                    }
                } catch (err) {
                    console.error(`[DOWNLOAD] Failed to download ${track.title} (${track.uri}):`, err.message);
                    job.failCount++;
                    job.log.push({ status: 'failed', title: track.title, error: err.message });
                }
                pushDownloadJobUpdate(job);
            }
        } catch (err) {
            job.error = err.message;
        } finally {
            job.done = true;
            job.current = '';
            pushDownloadJobUpdate(job);
            // Close all SSE clients and clean up after 10 minutes
            const clients = downloadJobClients.get(job.id);
            if (clients) { for (const c of clients) { try { c.end(); } catch (e) {} } clients.clear(); }
            setTimeout(() => { downloadJobs.delete(job.id); downloadJobClients.delete(job.id); }, 10 * 60 * 1000);
        }
    })();
});

app.get('/api/download-job/:id/stream', (req, res) => {
    const job = downloadJobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*'
    });

    // Send current state immediately so the client can render right away
    res.write(`data: ${JSON.stringify(job)}\n\n`);

    if (job.done) { res.end(); return; }

    const clients = downloadJobClients.get(job.id);
    if (clients) clients.add(res);

    req.on('close', () => {
        if (clients) clients.delete(res);
    });
});

app.get('/api/download-job/:id', (req, res) => {
    const job = downloadJobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
});

// "Save to this computer": a file from the local library, or a folder of it as a zip, sent to
// the browser as a download. `id` is the item's id in the local server (its path under local/).
const attachmentHeader = name => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

app.get('/api/local-save', (req, res) => {
    const filePath = localLibraryPath(req.query.id);
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return res.status(404).json({ error: 'File not found' });
    res.set('Content-Disposition', attachmentHeader(path.basename(filePath)));
    res.sendFile(filePath, err => { if (err && !res.headersSent) res.status(500).end(); });
});

app.get('/api/local-save-zip', async (req, res) => {
    const folderPath = localLibraryPath(req.query.id);
    if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return res.status(404).json({ error: 'Folder not found' });

    // Every file in the folder and below, named in the zip from the folder down
    // (e.g. "Album/01 Track.mp3"), skipping hidden files and unfinished downloads
    const base = path.dirname(folderPath);
    const entries = [];
    const walk = dir => {
        let list;
        try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
        list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        for (const f of list) {
            if (f.name.startsWith('.') || f.name.endsWith('.part')) continue;
            const full = path.join(dir, f.name);
            if (f.isDirectory()) walk(full);
            else if (f.isFile()) entries.push({ path: full, name: path.relative(base, full).split(path.sep).join('/') });
        }
    };
    walk(folderPath);
    if (!entries.length) return res.status(404).json({ error: 'Nothing to save in this folder' });

    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', attachmentHeader(`${path.basename(folderPath)}.zip`));
    try {
        const count = await writeZip(res, entries);
        console.log(`[SAVE] Sent ${count} files from ${path.relative(path.join(__dirname, 'local'), folderPath)} as a zip`);
        res.end();
    } catch (err) {
        console.error(`[SAVE] Zip of ${folderPath} stopped:`, err.message);
        res.destroy();
    }
});

app.get('/api/local-stats', async (req, res) => {
    const musicDir = path.join(__dirname, 'local', 'music');
    const photosDir = path.join(__dirname, 'local', 'pictures');
    const videosDir = path.join(__dirname, 'local', 'videos');
    const audioExts = AUDIO_EXTS;
    const imageExts = IMAGE_EXTS;

    async function walkDir(dir, extSet) {
        let count = 0, bytes = 0;
        if (!fs.existsSync(dir)) return { count, bytes };
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                const sub = await walkDir(full, extSet);
                count += sub.count; bytes += sub.bytes;
            } else if (extSet.has(path.extname(entry.name).toLowerCase())) {
                count++;
                try { bytes += (await fs.promises.stat(full)).size; } catch (e) {}
            }
        }
        return { count, bytes };
    }

    try {
        const [music, photos, videos] = await Promise.all([
            walkDir(musicDir, audioExts), walkDir(photosDir, imageExts), walkDir(videosDir, VIDEO_EXTS)
        ]);

        // Free disk space. fs.statfs needs Node 18.15+; the packaged .exe's older Node
        // falls back to wmic (gone from recent Windows 11, but present where that runs) / df.
        let freeBytes = null;
        try {
            const target = fs.existsSync(musicDir) ? musicDir : baseDataDir;
            if (fs.promises.statfs) {
                const s = await fs.promises.statfs(target);
                freeBytes = s.bavail * s.bsize;
            } else if (process.platform === 'win32') {
                const out = execSync(`wmic logicaldisk where "DeviceID='${path.parse(target).root.replace(/\\/g, '').replace('/', '')}" get FreeSpace /value`, { encoding: 'utf8', windowsHide: true });
                const match = out.match(/FreeSpace=(\d+)/);
                if (match) freeBytes = parseInt(match[1], 10);
            } else {
                const out = execSync(`df -Pk "${target}"`, { encoding: 'utf8' });
                const lines = out.trim().split('\n');
                if (lines.length >= 2) freeBytes = parseInt(lines[1].split(/\s+/)[3], 10) * 1024;
            }
        } catch (e) {}

        res.json({ music, photos, videos, freeBytes });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Screensaver Routes

// The slideshow's folders: one or more, each on any server, as { serverUdn, objectId, pathName, path }
// (pathName is the folder's own name, path where it is, for showing). settings.screensaver also
// keeps the first one's serverUdn, objectId and pathName, for anything that reads a single folder.
function slideshowFolders() {
    const s = settings.screensaver || {};
    const list = Array.isArray(s.folders) ? s.folders : (s.serverUdn && s.objectId ? [s] : []);
    return list.filter(f => f?.serverUdn && f?.objectId)
        .map(({ serverUdn, objectId, pathName, path }) => ({ serverUdn, objectId: String(objectId), pathName: pathName || '', path: path || pathName || '' }));
}

const sameFolder = (a, b) => a.serverUdn === b.serverUdn && String(a.objectId) === String(b.objectId);

function setSlideshowFolders(folders) {
    const first = folders[0] || { serverUdn: null, objectId: null, pathName: 'Not Set' };
    settings.screensaver = { serverUdn: first.serverUdn, objectId: first.objectId, pathName: first.pathName, folders };
    saveSettings();
    // Caches of folders no longer in the slideshow are dropped
    for (const [k, c] of slideshowCaches) if (!folders.some(f => sameFolder(f, { serverUdn: c.udn, objectId: c.objectId }))) slideshowCaches.delete(k);
}

// Each folder's photos (and videos), from its server's library index: { udn, objectId, images,
// videos, status: idle | loading | ready | error, ... }
const slideshowCaches = new Map(); // `${udn}|${objectId}` -> cache
function slideshowCache(udn, objectId) {
    const k = `${udn}|${objectId}`;
    let c = slideshowCaches.get(k);
    if (!c) {
        c = { udn, objectId, images: [], videos: [], status: 'idle', timestamp: 0 };
        slideshowCaches.set(k, c);
    }
    return c;
}

// The cached photo with this URL, in whichever folder it is
function findSlideshowCacheImage(url) {
    for (const c of slideshowCaches.values()) {
        const item = c.images?.find(img => (img.uri || img.res) === url);
        if (item) return item;
    }
    return null;
}

// Bumped whenever a photo is deleted/hidden, so browsers cycling a cached slideshow
// list (Day/Recent/Favs) can tell their copy is stale and re-fetch it.
let slideshowDeleteVersion = 0;

function removeFromScreensaverCache(url) {
    slideshowDeleteVersion++;
    const key = mediaKey(url);
    for (const c of slideshowCaches.values()) {
        if (!c.images?.length) continue;
        const initialCount = c.images.length;
        c.images = c.images.filter(img => mediaKey(img.uri || img.res) !== key);
        if (c.images.length < initialCount) {
            console.log(`[SCREENSAVER] Removed deleted photo from cache. New count: ${c.images.length}`);
        }
    }
}

// ─── Slideshow videos ────────────────────────────────────────────────────────
// With videos turned on, the videos in the slideshow's photo folder join its photos: mostly
// iPhone Live Photos, whose short video is filed beside its photo when imported. A video stands
// in for the photo of the same name beside it, so the moment shows once, moving.

// Folder and file name without extension, to pair a Live Photo's video with its photo
const livePhotoKey = i => {
    const p = uriPath(i.uri || i.res);
    return p ? `${path.posix.dirname(p).toLowerCase()}|${fileStem(p)}` : null;
};

// Photos and (with videos on) videos from a library index listing, as the slideshow shows them
function withLiveVideos(photos, videos) {
    return settings.slideshowVideos.enabled && videos.length ? livePairs(photos, videos) : photos;
}

// A folder's photos and videos as the slideshow shows them, worked out again only when either changes
function screensaverPool(c) {
    const enabled = settings.slideshowVideos.enabled;
    const p = c.pool;
    if (!p || p.images !== c.images || p.videos !== c.videos || p.enabled !== enabled) {
        c.pool = { images: c.images, videos: c.videos, enabled, items: withLiveVideos(c.images, c.videos || []) };
    }
    return c.pool.items;
}

// A video as /api/slideshow/random answers with a photo
function slideshowVideoSlide(v) {
    const url = v.uri || v.res;
    const key = mediaKey(url);
    return {
        url, title: v.title, date: v.year || v.date || v['dc:date'] || '', key, isVideo: true,
        manualRotation: settings.manualRotations?.[key] || 0, tags: settings.fileTags?.[key] || [],
        location: v._path || '', folderId: v.folderId, folderTitle: v.folderTitle,
    };
}

// Our library files photos under pictures/ and videos (other than Live Photo clips) under
// videos/, in the same YYYY/MM layout. So a slideshow of pictures (or pictures/2025) also
// takes its videos from videos (or videos/2025). Null for any other folder or server.
function companionVideoScope(udn, objectId) {
    if (!isOwnUdn(udn) || !objectId) return null;
    const m = /^pictures(\/.*)?$/.exec(String(objectId).replace(/\/+$/, ''));
    return m ? `videos${m[1] || ''}` : null;
}

// The videos under a folder plus those under its companion videos folder
function videosWithCompanion(udn, objectId, videos, fetchUnder) {
    const scope = companionVideoScope(udn, objectId);
    if (!scope) return videos;
    const seen = new Set(videos.map(v => v.id));
    return [...videos, ...fetchUnder(scope).filter(v => isVideoItem(v) && !seen.has(v.id))];
}

// Fills a cache with the photos (and videos, see "Slideshow videos") under its folder from the
// server's library index.
function loadScreensaverCacheFromIndex(cache, meta) {
    const items = getLibraryIndexItemsUnder(cache.udn, cache.objectId);
    const images = items.filter(isPhotoItem);
    cache.images = images;
    cache.videos = videosWithCompanion(cache.udn, cache.objectId, items.filter(isVideoItem), s => getLibraryIndexItemsUnder(cache.udn, s));
    cache.indexBuiltAt = meta.built_at;
    cache.status = 'ready';
    cache.timestamp = Date.now();
    console.log(`[SCREENSAVER] Loaded ${images.length} photos under "${cache.objectId}" from the "${meta.server_name}" library index.`);
}

// The slideshow's photos come from the library index (see library-index.js) rather than a crawl
// of their own; a server that has never been indexed is indexed first.
async function refreshScreensaverCache(cache, device) {
    if (cache.status === 'loading') return;
    cache.status = 'loading';
    cache.images = [];
    cache.partialImages = [];
    try {
        if (!getLibraryIndexMeta(device.udn)) {
            console.log(`[SCREENSAVER] "${device.friendlyName}" has no library index yet; building it.`);
            await buildIndex(device, 'slideshow');
        }
        const meta = getLibraryIndexMeta(device.udn);
        if (!meta) throw new Error('the library index could not be built');
        loadScreensaverCacheFromIndex(cache, meta);
    } catch (err) {
        console.error('[SCREENSAVER] Loading photos failed:', err.message);
        cache.status = 'error';
    }
}

// The index is rebuilt daily and after library changes: pick up the new copy.
function reloadScreensaverCacheIfReindexed(cache) {
    if (cache.status !== 'ready') return;
    const meta = getLibraryIndexMeta(cache.udn);
    if (meta && meta.built_at > (cache.indexBuiltAt || 0)) loadScreensaverCacheFromIndex(cache, meta);
}

const slideshowDevice = udn => devices.get(udn) || findDeviceByUdn(udn);

// Body is { folders: [...] } for the whole list, { add: folder } or { remove: folder }, or (as
// before) one folder's { serverUdn, objectId, pathName }, which replaces the list
app.post('/api/settings/screensaver', (req, res) => {
    const clean = f => f && typeof f.serverUdn === 'string' && f.serverUdn && f.objectId != null && String(f.objectId) !== ''
        ? { serverUdn: f.serverUdn, objectId: String(f.objectId), pathName: String(f.pathName || ''), path: String(f.path || f.pathName || '') }
        : null;
    const body = req.body || {};
    let folders = slideshowFolders();
    if (Array.isArray(body.folders)) {
        folders = body.folders.map(clean).filter(Boolean);
    } else if (body.add) {
        const f = clean(body.add);
        if (!f) return res.status(400).json({ error: 'A server and folder are needed' });
        if (!folders.some(x => sameFolder(x, f))) folders.push(f);
    } else if (body.remove) {
        const f = clean(body.remove);
        if (!f) return res.status(400).json({ error: 'A server and folder are needed' });
        folders = folders.filter(x => !sameFolder(x, f));
    } else {
        const f = clean(body);
        if (!f) return res.status(400).json({ error: 'A server and folder are needed' });
        folders = [f];
    }
    // Unique, and never none (with none the slideshow would have nothing to show)
    folders = folders.filter((f, i) => folders.findIndex(x => sameFolder(x, f)) === i);
    if (!folders.length) return res.status(400).json({ error: 'The slideshow needs at least one folder' });
    setSlideshowFolders(folders);
    console.log('[SCREENSAVER] Folders:', folders.map(f => `${f.serverUdn}:${f.objectId}`).join(', '));
    res.json({ success: true, ...settings.screensaver, folders: slideshowFolders() });
});

app.get('/api/settings/screensaver', (req, res) => {
    res.json({ ...settings.screensaver, folders: slideshowFolders() });
});

// Day, Recent and Favs keep only the photos that fit
const SLIDESHOW_EMPTY = { onThisDay: 'No images found for this day', recent: 'No recent photos found', favourites: 'No favourite photos found' };
function slideshowModeFilter(images, mode) {
    if (mode === 'onThisDay') {
        const today = new Date();
        const month = today.getMonth() + 1, day = today.getDate();
        return images.filter(img => {
            const d = getImageDate(img);
            return d && (d.getMonth() + 1) === month && d.getDate() === day;
        });
    }
    if (mode === 'recent') {
        const cutoff = getRecentCutoff();
        return images.filter(img => {
            const d = getImageDate(img);
            return d && d >= cutoff;
        });
    }
    if (mode === 'favourites') return images.filter(img => settings.fileTags?.[mediaKey(img.uri || img.res)]?.includes('fav'));
    return images;
}

// The slideshow's tag filter (?tag=a&tag=b&match=all|any): only photos with all, or any, of the
// tags. As a test of a file's tags, or null when there's no filter.
function slideshowTagTest(query) {
    const tags = [].concat(query.tag || []).map(t => String(t).trim()).filter(Boolean);
    if (!tags.length) return null;
    return query.match === 'all' ? have => tags.every(t => have.includes(t)) : have => tags.some(t => have.includes(t));
}
const fileTagsOf = img => settings.fileTags?.[img.key || mediaKey(img.uri || img.res || img.url)] || [];

const notHiddenHere = img => !settings.deletedPhotos[hiddenPhotoKey(img.uri || img.res || img.url)];

// While a folder's cache is loading, a random photo is found by wandering down from the folder
async function randomWalkPhoto(device, folder) {
    const mediaServer = createMediaServer(device);
    const randomInt = (max) => Math.floor(Math.random() * max);
    const maxAttempts = 10;
    const maxDepth = 20; // Deep dive allowed
    for (let attempts = 0; attempts < maxAttempts; attempts++) {
        let currentId = folder.objectId;
        let currentTitle = folder.pathName || '';
        for (let depth = 0; depth < maxDepth; depth++) {
            const result = await mediaServer.browse(currentId);
            const containers = result.filter(i => i.type === 'container');
            const images = result.filter(i => i.type === 'item' && (
                (i.class && i.class.toLowerCase().indexOf('imageitem') >= 0) ||
                (i.protocolInfo && i.protocolInfo.includes('image/')) ||
                (i.title && i.title.match(/\.(jpg|jpeg|png|gif|webp)$/i))
            ));
            // If we are deep, or probabilistic stop
            if (images.length > 0 && (containers.length === 0 || Math.random() > 0.4)) {
                const candidate = images[randomInt(images.length)];
                if (notHiddenHere(candidate)) {
                    candidate.folderId = currentId;
                    candidate.folderTitle = currentTitle;
                    return candidate;
                }
            }
            if (!containers.length) break;
            const randomContainer = containers[randomInt(containers.length)];
            currentId = randomContainer.id;
            currentTitle = randomContainer.title;
        }
    }
    return null;
}

// A photo as /api/slideshow/random answers, with its orientation, date, place and camera from its EXIF
async function photoSlide(foundImage) {
    const imgUrl = foundImage.uri || foundImage.res;
    let date = foundImage.year || foundImage.date || foundImage['dc:date'] || '';
    let orientation = 1;
    try {
        // Our own photos are read from disk, others from their first 64KB. Either way it's the original
        // of a HEIC: the JPEG shown in its place has no EXIF.
        let source = localFileForKey(mediaKey(imgUrl));
        if (!source || !fs.existsSync(source)) {
            source = (await axios({
                method: 'get',
                url: originalUrl(imgUrl),
                responseType: 'arraybuffer',
                headers: { 'Range': 'bytes=0-65535' },
                timeout: 2000
            })).data;
        }
        if (source) {
            const exifData = await exifr.parse(source, { gps: true, ifd0: true });
            if (exifData) {
                if (exifData.Orientation) orientation = exifData.Orientation;
                if (!date && exifData.DateTimeOriginal) date = exifData.DateTimeOriginal.toISOString();
                if (exifData.latitude !== undefined && exifData.longitude !== undefined) {
                    foundImage.lat = exifData.latitude;
                    foundImage.lon = exifData.longitude;
                }
                const make = (exifData.Make || '').trim();
                const model = (exifData.Model || '').trim();
                if (model) {
                    // Avoid duplicating the make if it's already in the model string
                    foundImage.camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`.trim();
                }
                console.log(`[SCREENSAVER] exifr Parsed. Orientation: ${orientation}, Date: ${date || 'None'}, GPS: ${foundImage.lat},${foundImage.lon}, Camera: ${foundImage.camera || 'None'}`);
            }
        }
    } catch (e) {
        // Ignore range request errors or timeouts, just show image as-is
        console.warn('[SCREENSAVER] Failed to check orientation:', e.message);
    }
    const key = mediaKey(imgUrl);
    return {
        url: imgUrl,
        title: foundImage.title,
        date,
        orientation,
        key,
        manualRotation: settings.manualRotations?.[key] || 0,
        tags: settings.fileTags?.[key] || [],
        location: foundImage._path || foundImage.location || '',
        latitude: foundImage.lat,
        longitude: foundImage.lon,
        folderId: foundImage.folderId,
        folderTitle: foundImage.folderTitle,
        camera: foundImage.camera || ''
    };
}

// One random slide from one folder: { status, body }. `peer` is another AMMUI's slideshow asking
// for a folder of our own library (it skips what's hidden there, not here); `noForward` stops a
// request another AMMUI forwarded being forwarded on again.
async function randomFromFolder(folder, mode, { peer = false, videos = false, noForward = false } = {}) {
    if (!peer && !noForward) {
        const source = ammuiSourceFor(folder);
        if (source) return fetchFromAmmui(source, '/api/slideshow/random', mode, folder.objectId);
    }
    const device = slideshowDevice(folder.serverUdn);
    if (!device) return { status: 404, body: { error: 'Screensaver source device not found' } };

    let pool = null;
    if (peer) {
        pool = ownPhotosUnder(folder.objectId, videos);
        if (!pool?.length) return { status: pool ? 404 : 503, body: { error: pool ? 'No images found' : 'Library not indexed yet' } };
    } else {
        const cache = slideshowCache(folder.serverUdn, folder.objectId);
        reloadScreensaverCacheIfReindexed(cache);
        if (cache.status === 'ready' && cache.images.length > 0) {
            pool = screensaverPool(cache).filter(notHiddenHere);
        } else {
            if (cache.status === 'idle' || cache.status === 'error') refreshScreensaverCache(cache, device); // Background, do not await
            // Day, Recent and Favs need the whole folder
            const labels = { onThisDay: 'On This Day', recent: 'Recent', favourites: 'Favourites' };
            if (labels[mode]) return { status: 503, body: { error: `Preparing ${labels[mode]} slideshow...` } };
            const found = await randomWalkPhoto(device, folder);
            return found ? { status: 200, body: await photoSlide(found) } : { status: 404, body: { error: 'No images found' } };
        }
    }
    pool = slideshowModeFilter(pool, mode);
    if (!pool.length) {
        if (SLIDESHOW_EMPTY[mode]) console.log(`[SCREENSAVER] ${SLIDESHOW_EMPTY[mode]} under "${folder.objectId}"`);
        return { status: 404, body: { error: SLIDESHOW_EMPTY[mode] || 'No images found' } };
    }
    const found = pool[Math.floor(Math.random() * pool.length)];
    return { status: 200, body: found.isVideo ? slideshowVideoSlide(found) : await photoSlide(found) };
}

// The folders in the order to try them for a random slide: drawn at random, each in proportion to
// how many photos it has, so every photo is about as likely as any other whichever folder it's in.
// A folder whose size isn't known yet (still loading, or on another AMMUI) counts as the average.
function slideshowFolderOrder(folders) {
    const weights = folders.map(f => {
        if (ammuiSourceFor(f)) return null;
        const c = slideshowCaches.get(`${f.serverUdn}|${f.objectId}`);
        return c?.status === 'ready' ? screensaverPool(c).length : null;
    });
    const known = weights.filter(w => w != null);
    const average = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
    // Weighted shuffle (Efraimidis–Spirakis); an empty folder sorts last but is still tried
    return folders.map((f, i) => ({ f, k: Math.random() ** (1 / Math.max(weights[i] ?? average, 1e-6)) }))
        .sort((a, b) => b.k - a.k).map(x => x.f);
}

app.get('/api/slideshow/random', async (req, res) => {
    const { mode } = req.query;
    const forwarded = !!req.get('X-AMMUI-Forwarded');
    // Another AMMUI's slideshow showing photos from a folder of our library
    const peerObjectId = forwarded ? req.query.objectId : null;
    try {
        if (peerObjectId) {
            const r = await randomFromFolder({ serverUdn: SERVER_UDN, objectId: peerObjectId }, mode, { peer: true, videos: req.query.videos === '1' });
            return res.status(r.status).json(r.body);
        }
        const folders = slideshowFolders();
        if (!folders.length) return res.status(400).json({ error: 'Screensaver not configured' });
        // A folder with nothing for this mode, or that can't be reached, gives way to the next
        let best = null;
        for (const folder of slideshowFolderOrder(folders)) {
            const r = await randomFromFolder(folder, mode, { noForward: forwarded });
            if (r.status === 200) return res.json({ ...r.body, serverUdn: r.body.serverUdn || folder.serverUdn });
            if (!best || r.status === 503) best = r; // "still preparing" says more than "nothing here"
        }
        res.status(best.status).json(best.body);
    } catch (err) {
        console.error('[SCREENSAVER] Error finding a photo:', err);
        res.status(500).json({ error: err.message });
    }
});

// A slideshow folder's server, when it's another AMMUI. Its slideshow lists are built there
// (from our chosen folder), so they leave out what's hidden there.
function ammuiSourceFor(folder) {
    const d = folder?.serverUdn && findDeviceByUdn(folder.serverUdn);
    return d && d.manufacturer === 'AMMUI' && d.location && !isOwnUdn(d.udn) ? d : null;
}

// Photos under a folder of our own library, for another AMMUI's slideshow. Kept apart from our
// own slideshow's cache so the two don't keep replacing each other. Null until the library is indexed.
// `withVideos` when that AMMUI shows videos: they stand in for their photos as in withLiveVideos.
const peerPhotoCache = new Map(); // objectId -> { builtAt, images, videos }
function ownPhotosUnder(objectId, withVideos = false) {
    const meta = getLibraryIndexMeta(SERVER_UDN);
    if (!meta) return null;
    let cached = peerPhotoCache.get(objectId);
    if (!cached || cached.builtAt !== meta.built_at) {
        if (peerPhotoCache.size >= 4) peerPhotoCache.clear();
        const items = getLibraryIndexItemsUnder(SERVER_UDN, objectId);
        const videos = videosWithCompanion(SERVER_UDN, objectId, items.filter(isVideoItem), s => getLibraryIndexItemsUnder(SERVER_UDN, s));
        cached = { builtAt: meta.built_at, images: items.filter(isPhotoItem), videos };
        peerPhotoCache.set(objectId, cached);
    }
    if (!withVideos || !cached.videos.length) return cached.images;
    cached.withVideos ||= livePairs(cached.images, cached.videos);
    return cached.withVideos;
}

// withLiveVideos without looking at this server's own setting
function livePairs(photos, videos) {
    const paired = new Set(videos.map(livePhotoKey).filter(Boolean));
    return [...photos.filter(i => !paired.has(livePhotoKey(i))), ...videos.map(v => ({ ...v, isVideo: true }))];
}

// Asks the AMMUI a folder is on, which picks the photos from its library, then applies our own
// hidden photos, favourites, rotations and tags (those are saved here, not there).
// { status, body, partial }: body is one slide, or (for the list) the folder's slides.
async function fetchFromAmmui(device, apiPath, mode, objectId) {
    const isList = apiPath === '/api/slideshow/list';
    const videos = settings.slideshowVideos.enabled ? '&videos=1' : '';
    const url = new URL(`${apiPath}?mode=${encodeURIComponent(mode || '')}&objectId=${encodeURIComponent(objectId)}${videos}`, device.location);
    const isHidden = img => !notHiddenHere(img);
    const withOurMarks = img => {
        const key = mediaKey(img.url || img.uri || img.res);
        return { ...img, key, manualRotation: settings.manualRotations?.[key] || 0, tags: settings.fileTags?.[key] || [] };
    };
    try {
        // A random photo that's hidden here is skipped by asking again
        for (let attempt = 0; attempt < (isList ? 1 : 10); attempt++) {
            const r = await fetch(url, { headers: { 'X-AMMUI-Forwarded': '1' }, signal: AbortSignal.timeout(15000) });
            const body = await r.json();
            if (!r.ok) return { status: r.status, body };
            // So its photo URLs map to its keys
            const first = Array.isArray(body) ? body[0] : body;
            const firstUrl = first && (first.url || first.uri || first.res);
            if (firstUrl) registerMediaOrigin(firstUrl, device.friendlyName);

            if (!isList) {
                if (isHidden(body)) continue;
                return { status: 200, body: withOurMarks(body) };
            }
            return { status: 200, body: body.filter(img => !isHidden(img)).map(withOurMarks), partial: !!r.headers.get('X-Scan-Partial') };
        }
        return { status: 404, body: { error: 'No images found' } };
    } catch (err) {
        console.warn(`[SCREENSAVER] ${apiPath} from ${device.friendlyName} failed: ${err.message}`);
        return { status: 503, body: { error: `Couldn't reach ${device.friendlyName}` } };
    }
}

// Our favourite photos in the chosen folder of another AMMUI's library, built from the tags saved
// here without asking it. Its folder and item ids are paths in its library ('0' is the top), and
// our index of it (if we've built one) supplies dates, places and cameras.
function favouritesOnAmmui(device, objectId) {
    return taggedOnAmmui(device, objectId, tags => tags.includes('fav'));
}

// The same for any tags: `wants(tags)` says whether a file with these tags of ours is wanted
function taggedOnAmmui(device, objectId, wants) {
    const prefix = device.friendlyName + '/local-files/';
    const folder = !objectId || objectId === '0' ? '' : objectId.replace(/\/+$/, '') + '/';
    const images = [];
    for (const [key, tags] of Object.entries(settings.fileTags || {})) {
        if (!key.startsWith(prefix) || !wants(tags || []) || settings.deletedPhotos[hiddenPhotoKey(key)]) continue;
        let rel;
        try { rel = decodeURIComponent(key.slice(prefix.length).split('?')[0]); } catch (e) { continue; }
        const uri = mediaUrlFromKey(key);
        if (!rel.startsWith(folder) || !uri) continue;
        const title = rel.split('/').pop();
        const item = getLibraryIndexItem(device.udn, rel) || { type: 'item', title };
        const isVideo = settings.slideshowVideos.enabled && isVideoItem(item);
        if (!isPhotoItem(item) && !isVideo) continue;
        const folderId = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '0';
        const rot = settings.manualRotations?.[key] || 0;
        images.push({
            folderId, folderTitle: folderId === '0' ? device.friendlyName : folderId.split('/').pop(),
            ...item, uri, key, tags, ...(rot ? { manualRotation: rot } : {}), ...(isVideo ? { isVideo } : {}),
        });
    }
    return images;
}

// Day and Recent straight from the photo dates stored in a server's library index: one indexed
// lookup instead of loading every photo in the folder and checking each one's date. Null when
// that server has no index (or the mode isn't one of those).
function datedFromIndex(serverUdn, objectId, mode, pair) {
    if (mode !== 'onThisDay' && mode !== 'recent') return null;
    if (!getLibraryIndexMeta(serverUdn)) return null;
    const cutoff = getRecentCutoff();
    const datedUnder = scope => mode === 'onThisDay'
        ? getLibraryIndexPhotosOnDay(serverUdn, scope, monthDay(new Date()))
        : getLibraryIndexPhotosSince(serverUdn, scope, `${cutoff.getFullYear()}-${monthDay(cutoff)}`);
    const dated = datedUnder(objectId);
    const photos = dated.filter(isPhotoItem);
    const videos = videosWithCompanion(serverUdn, objectId, dated.filter(isVideoItem), datedUnder);
    return pair(photos, videos);
}

// One of our slideshow folders' list for a mode: { images, partial, status?, error? }
async function folderList(folder, mode, { noForward = false, tagTest = null } = {}) {
    const { serverUdn, objectId } = folder;
    const source = !noForward && ammuiSourceFor(folder);
    // Favourites and tags are ours, so another AMMUI's are found here without asking it
    if (source && (mode === 'favourites' || tagTest)) {
        const wants = tags => (mode !== 'favourites' || tags.includes('fav')) && (!tagTest || tagTest(tags));
        return { images: slideshowModeFilter(taggedOnAmmui(source, objectId, wants), mode === 'favourites' ? 'all' : mode) };
    }
    if (source) {
        const r = await fetchFromAmmui(source, '/api/slideshow/list', mode, objectId);
        return r.status === 200 ? { images: r.body, partial: r.partial } : { images: [], status: r.status, error: r.body?.error };
    }
    let images = datedFromIndex(serverUdn, objectId, mode, withLiveVideos);
    let partial = false;
    if (!images) {
        const cache = slideshowCache(serverUdn, objectId);
        reloadScreensaverCacheIfReindexed(cache);
        // While the cache is still loading, answer with whatever it has so far (flagged
        // X-Scan-Partial so the browser keeps re-fetching until the full list is ready).
        partial = cache.status !== 'ready';
        if (partial) {
            const device = slideshowDevice(serverUdn);
            // A server that isn't on the network has nothing to wait for; the other folders carry on
            if (!device && cache.status !== 'loading') return { images: [], status: 404, error: 'Screensaver source device not found' };
            if (device && (cache.status === 'idle' || cache.status === 'error')) refreshScreensaverCache(cache, device);
        }
        images = partial ? (cache.status === 'loading' ? cache.partialImages || [] : []) : screensaverPool(cache);
    }
    images = slideshowModeFilter(images.filter(notHiddenHere), mode);
    return { images: tagTest ? images.filter(img => tagTest(fileTagsOf(img))) : images, partial };
}

async function slideshowList(req, res) {
    const { mode } = req.query;
    // The header stops two instances pointed at each other forwarding forever
    const forwarded = !!req.get('X-AMMUI-Forwarded');
    // Another AMMUI's slideshow showing photos from a folder of our library
    const peerObjectId = forwarded ? req.query.objectId : null;
    let images;
    let partial = false;
    let failure = null;
    if (peerObjectId) {
        // It leaves out what's hidden there, not here
        const pair = req.query.videos === '1' ? livePairs : photos => photos;
        let source = datedFromIndex(SERVER_UDN, peerObjectId, mode, pair);
        if (!source) source = ownPhotosUnder(peerObjectId, req.query.videos === '1');
        if (!source) return res.status(503).json({ error: 'Library not indexed yet' });
        images = slideshowModeFilter(source, mode);
    } else {
        const folders = slideshowFolders();
        if (!folders.length) return res.status(400).json({ error: 'Screensaver not configured' });
        // Every folder's photos together, each photo once
        const tagTest = slideshowTagTest(req.query);
        const results = await Promise.all(folders.map(f => folderList(f, mode, { noForward: forwarded, tagTest })));
        const seen = new Set();
        images = [];
        results.forEach((r, i) => {
            partial ||= !!r.partial;
            if (r.status && (!failure || r.status === 503)) failure = r;
            for (const img of r.images) {
                const key = img.key || mediaKey(img.uri || img.res || img.url);
                if (seen.has(key)) continue;
                seen.add(key);
                images.push(img.serverUdn ? img : { ...img, serverUdn: folders[i].serverUdn });
            }
        });
    }

    if (images.length === 0) {
        if (partial || failure?.status === 503) return res.status(503).json({ error: failure?.error || 'Cache not ready yet' });
        if (!peerObjectId && slideshowTagTest(req.query)) return res.status(404).json({ error: 'No photos with those tags' });
        if (SLIDESHOW_EMPTY[mode]) return res.status(404).json({ error: SLIDESHOW_EMPTY[mode] });
        if (failure) return res.status(failure.status).json({ error: failure.error || 'No images found' });
    }

    if (partial) res.set('X-Scan-Partial', '1');
    res.set('X-Deleted-Version', String(slideshowDeleteVersion));
    res.json(images.map(img => {
        const key = img.key || mediaKey(img.uri || img.res);
        const rot = settings.manualRotations?.[key] || 0;
        const tags = settings.fileTags?.[key] || [];
        return { ...img, key, ...(rot ? { manualRotation: rot } : {}), tags };
    }));
}
app.get('/api/slideshow/list', slideshowList);

app.get('/api/slideshow/deleted-version', (req, res) => {
    res.json({ version: slideshowDeleteVersion });
});

app.get('/api/slideshow/rotations', (req, res) => {
    res.json(settings.manualRotations || {});
});

app.post('/api/slideshow/rotate', (req, res) => {
    const { url, rotation } = req.body;
    if (!url) return res.status(400).json({ error: 'URL required' });

    // rotation should be 0, 90, 180, or 270
    setPhotoRotation(url, Number(rotation));
    settings.manualRotations[mediaKey(url)] = Number(rotation);

    console.log(`[SCREENSAVER] Saved manual rotation for ${url}: ${rotation}`);
    res.json({ success: true, rotation });
});

// Body is { url } for one photo or { urls: [...] } for a batch.
app.post('/api/slideshow/delete', (req, res) => {
    const { url, urls } = req.body;
    const list = Array.isArray(urls) ? urls.filter(u => typeof u === 'string' && u) : (url ? [url] : []);
    if (list.length === 0) return res.status(400).json({ error: 'URL required' });

    for (const u of list) {
        markPhotoDeleted(u);
        settings.deletedPhotos[hiddenPhotoKey(u)] = true;
    }
    // Left in the scan cache (it's filtered out when served) so unhiding brings it straight back.
    slideshowDeleteVersion++;

    console.log(`[SCREENSAVER] Marked ${list.length === 1 ? `photo as deleted: ${list[0]}` : `${list.length} photos as deleted`}`);
    res.json({ success: true, count: list.length });
});

// A hidden key's file in this app's own library, or null for anything else (or a path escaping it).
function localFileForKey(key) {
    const parts = splitMediaKey(expandHiddenPhotoKey(key));
    if (!parts?.isLocal || !parts.path.startsWith('/local-files/')) return null;
    const localDir = path.join(__dirname, 'local');
    let rel = parts.path.slice('/local-files/'.length).split('?')[0];
    try { rel = decodeURIComponent(rel); } catch (e) { }
    const filePath = path.resolve(localDir, rel);
    return filePath.startsWith(localDir + path.sep) ? filePath : null;
}

// Everything hidden from the slideshow, most recently hidden first. `key` is as saved (the local
// library's by path alone, see hiddenPhotoKey), which is what unhiding and deleting take back.
app.get('/api/slideshow/hidden', (req, res) => {
    const photos = Object.keys(getAllDeletedPhotos()).reverse().map(key => {
        const fullKey = expandHiddenPhotoKey(key);
        const filePath = localFileForKey(key);
        const parts = splitMediaKey(fullKey);
        return {
            key,
            url: mediaUrlFromKey(fullKey),
            title: decodeURIComponent((parts?.path || key).split('?')[0].split('/').pop() || key),
            server: parts?.server || '',
            isLocal: !!filePath,
            missing: filePath ? !fs.existsSync(filePath) : false,
            manualRotation: settings.manualRotations?.[fullKey] || 0,
        };
    });
    res.json(photos);
});

app.post('/api/slideshow/unhide', (req, res) => {
    const { key } = req.body;
    if (!key) return res.status(400).json({ error: 'key required' });

    unmarkPhotoDeleted(key);
    delete settings.deletedPhotos[hiddenPhotoKey(key)];
    slideshowDeleteVersion++;

    console.log(`[SCREENSAVER] Unhid photo: ${key}`);
    res.json({ success: true });
});

// Permanently deletes a hidden photo from this app's library (not moved to _deleted - it's
// already been reviewed) and forgets everything saved against it.
async function deleteHiddenLocalPhoto(key, filePath) {
    await fs.promises.unlink(filePath).catch(err => { if (err.code !== 'ENOENT') throw err; });
    const k = mediaKey(expandHiddenPhotoKey(key));
    forgetMediaKey(k);
    delete settings.deletedPhotos[hiddenPhotoKey(k)];
    delete settings.fileTags[k];
    delete settings.manualRotations[k];
    removeFromScreensaverCache(k);
    console.log(`[SCREENSAVER] Permanently deleted hidden photo: ${filePath}`);
}

// Its hidden marker is gone with the file, so take deleted photos out of the library index too:
// Day/Recent slideshows and other AMMUIs read photos from there and would show them again.
function dropDeletedPhotosFromIndex(keys) {
    if (keys.length === 0) return;
    const removed = removeFromLibraryIndex(SERVER_UDN, keys.map(expandHiddenPhotoKey));
    peerPhotoCache.clear();
    if (removed) console.log(`[SCREENSAVER] Removed ${removed} deleted photo(s) from the library index.`);
}

app.post('/api/slideshow/hidden/delete-file', async (req, res) => {
    const { key } = req.body;
    if (!key) return res.status(400).json({ error: 'key required' });
    if (!settings.deletedPhotos[hiddenPhotoKey(key)]) return res.status(400).json({ error: 'Photo is not hidden' });
    const filePath = localFileForKey(key);
    if (!filePath) return res.status(400).json({ error: 'Only photos in the local library can be deleted' });

    try {
        await deleteHiddenLocalPhoto(key, filePath);
        dropDeletedPhotosFromIndex([key]);
        res.json({ success: true });
    } catch (err) {
        console.error('[SCREENSAVER] Delete hidden photo failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Every hidden photo in the local library; hidden photos on other servers are left alone.
app.post('/api/slideshow/hidden/delete-all-local', async (req, res) => {
    let deleted = 0, failed = 0;
    const deletedKeys = [];
    for (const key of Object.keys(getAllDeletedPhotos())) {
        const filePath = localFileForKey(key);
        if (!filePath) continue;
        try {
            await deleteHiddenLocalPhoto(key, filePath);
            deletedKeys.push(key);
            deleted++;
        } catch (err) {
            console.error(`[SCREENSAVER] Delete hidden photo failed (${filePath}):`, err.message);
            failed++;
        }
    }
    dropDeletedPhotosFromIndex(deletedKeys);
    console.log(`[SCREENSAVER] Delete all hidden local photos: deleted=${deleted} failed=${failed}`);
    res.json({ success: true, deleted, failed });
});

// Takes every photo on another server off the hidden list, so the slideshow can show them again.
// The photos themselves are left alone; the local library's hidden photos stay hidden.
app.post('/api/slideshow/hidden/forget-non-local', (req, res) => {
    const forgotten = forgetNonLocalHiddenPhotos();
    settings.deletedPhotos = getAllDeletedPhotos();
    slideshowDeleteVersion++;
    console.log(`[SCREENSAVER] Forgot ${forgotten} hidden photo(s) on other servers`);
    res.json({ success: true, forgotten });
});

app.post('/api/slideshow/favourite', (req, res) => {
    const { url, favourite } = req.body;
    if (!url) return res.status(400).json({ error: 'URL required' });

    const key = mediaKey(url);
    if (favourite) {
        addFileTag(key, 'fav');
        if (!settings.fileTags[key]) settings.fileTags[key] = [];
        if (!settings.fileTags[key].includes('fav')) settings.fileTags[key].push('fav');
    } else {
        removeFileTag(key, 'fav');
        if (settings.fileTags[key]) settings.fileTags[key] = settings.fileTags[key].filter(t => t !== 'fav');
    }

    console.log(`[SCREENSAVER] Set favourite for ${url}: ${favourite}`);
    res.json({ success: true, favourite });
});

app.post('/api/slideshow/set-date', async (req, res) => {
    const { url, date } = req.body;
    if (!url || !date) return res.status(400).json({ error: 'url and date required' });

    // Parse a bare YYYY-MM-DD as a local calendar day (midday to stay clear of any
    // DST/offset edge) — `new Date('2026-08-14')` would be UTC midnight and could
    // land on the previous day once writeJpegExifDate reads local components.
    const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date).trim());
    const dateObj = ymd
        ? new Date(+ymd[1], +ymd[2] - 1, +ymd[3], 12, 0, 0)
        : new Date(date);
    if (isNaN(dateObj.getTime())) return res.status(400).json({ error: 'Invalid date' });

    // Resolve URL to a local file path
    let filePath = null;
    try {
        const parsed = new URL(url);
        const pathname = decodeURIComponent(parsed.pathname);
        if (pathname.startsWith('/local-files/')) {
            const rel = pathname.replace('/local-files/', '');
            const candidate = path.join(__dirname, 'local', rel);
            if (fs.existsSync(candidate)) filePath = candidate;
        }
    } catch (e) {
        if (fs.existsSync(url)) filePath = url;
    }

    if (!filePath) {
        return res.status(422).json({ error: 'Date editing only works for photos in this app\'s local library' });
    }

    const ext = path.extname(filePath).toLowerCase();
    if (VIDEO_DATE_EXTS.has(ext)) {
        try {
            const written = await writeVideoCreationDate(filePath, ymd ? { y: +ymd[1], m: +ymd[2], d: +ymd[3] } : null, dateObj);
            console.log(`[SET-DATE] Updated video creation time for ${filePath} to ${written}`);
            return res.json({ success: true, date: written });
        } catch (err) {
            console.error('[SET-DATE]', err);
            return res.status(500).json({ error: err.message });
        }
    }
    if (!['.jpg', '.jpeg'].includes(ext)) {
        return res.status(422).json({ error: 'Date editing is only supported for JPEG photos and MP4/MOV/MKV/WebM/AVI videos' });
    }

    try {
        const written = await writeJpegExifDate(filePath, dateObj);

        // Update in-memory cache so the change is reflected immediately
        const item = findSlideshowCacheImage(url);
        if (item) item.year = written;

        console.log(`[SET-DATE] Updated EXIF date for ${filePath} to ${written}`);
        res.json({ success: true });
    } catch (err) {
        console.error('[SET-DATE]', err);
        res.status(500).json({ error: err.message });
    }
});

const VIDEO_DATE_EXTS = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi']);

// Sets a video's recorded date (container + stream creation_time, and Apple's own
// creationdate tag) with an ffmpeg stream copy — no re-encode. A bare day keeps the
// clip's existing local time of day. AVI can only hold a day, in its INFO creation-date
// (ICRD) tag, which ffmpeg calls "date". Apple's timed-metadata tracks are dropped because
// copied ones leave a file music-metadata (which dates the library) can't parse; the
// Apple make/model/identifier tags themselves are kept. Returns the new ISO time.
async function writeVideoCreationDate(filePath, day, dateObj) {
    let when = dateObj;
    if (day) {
        when = new Date(day.y, day.m - 1, day.d, 12, 0, 0);
        const probe = await probeVideoDetails(filePath);
        const old = new Date(String(probe?.format?.tags?.creation_time || '').split(';')[0]);
        if (!isNaN(old.getTime())) when.setHours(old.getHours(), old.getMinutes(), old.getSeconds(), 0);
    }
    const iso = when.toISOString().replace(/\.\d{3}Z$/, '.000000Z');
    const ext = path.extname(filePath);
    const isMov = ['.mp4', '.m4v', '.mov'].includes(ext.toLowerCase());
    const isAvi = ext.toLowerCase() === '.avi';
    const p = n => String(n).padStart(2, '0');
    const localDay = `${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())}`;
    const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath, ext)}.dating${ext}`);
    const args = [
        '-v', 'error', '-y', '-i', filePath,
        '-map', '0', '-map', '-0:d', '-c', 'copy', '-map_metadata', '0',
        ...(isMov ? ['-movflags', 'use_metadata_tags',
            '-metadata', `com.apple.quicktime.creationdate=${iso.replace(/\.\d+Z$/, '+0000')}`] : []),
        ...(isAvi ? ['-metadata', `date=${localDay}`]
            : ['-metadata', `creation_time=${iso}`, '-metadata:s', `creation_time=${iso}`]),
        tmp
    ];
    await new Promise((resolve, reject) => {
        const proc = spawn('ffmpeg', args, { windowsHide: true });
        let stderr = '';
        proc.stderr.on('data', d => { stderr += d.toString(); });
        proc.on('error', e => reject(new Error(e.code === 'ENOENT' ? 'FFmpeg is needed to change a video\'s date' : e.message)));
        proc.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.trim().slice(-200)}`)));
    });
    try {
        await fsp.rename(tmp, filePath);
    } catch (e) {
        await fsp.unlink(tmp).catch(() => { });
        throw new Error(e.code === 'EBUSY' || e.code === 'EPERM' ? 'The video is in use (playing?) — close it and try again' : e.message);
    }
    return isAvi ? localDay : iso;
}

// Writes the capture-date EXIF fields (DateTime / DateTimeOriginal / DateTimeDigitized)
// on a JPEG at 00:00:00 of the given day. Returns the date as "YYYY-MM-DD".
async function writeJpegExifDate(filePath, dateObj) {
    const imgData = (await fsp.readFile(filePath)).toString('binary');

    const y = dateObj.getFullYear();
    const mo = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    const exifDate = `${y}:${mo}:${d} 00:00:00`;

    let exifObj;
    try { exifObj = piexif.load(imgData); }
    catch (e) { exifObj = { '0th': {}, 'Exif': {}, 'GPS': {}, '1st': {} }; }

    exifObj['0th'][piexif.ImageIFD.DateTime] = exifDate;
    exifObj['Exif'][piexif.ExifIFD.DateTimeOriginal] = exifDate;
    exifObj['Exif'][piexif.ExifIFD.DateTimeDigitized] = exifDate;

    const newImgData = piexif.insert(piexif.dump(exifObj), imgData);
    await fsp.writeFile(filePath, Buffer.from(newImgData, 'binary'));
    return `${y}-${mo}-${d}`;
}

// Sets a JPEG's capture date from a date found in its filename, but only when the
// file has no EXIF date already. Resolves to a status object; only throws for
// unexpected IO/EXIF-write errors (not for "not a jpeg" / "already dated" / "no
// date in name"), so it can be looped over a whole folder.
async function setJpegDateFromFilename(filePath) {
    if (!['.jpg', '.jpeg'].includes(path.extname(filePath).toLowerCase())) {
        return { status: 'not-jpeg' };
    }

    // Already has a capture date? Leave it untouched.
    try {
        const exifData = await exifr.parse(filePath, { ifd0: true });
        const existing = exifData?.DateTimeOriginal || exifData?.CreateDate || exifData?.DateTimeDigitized;
        if (existing) {
            const d = new Date(existing);
            return { status: 'already-set', existing: isNaN(d.getTime()) ? String(existing) : exifDateToWallClock(d).slice(0, 10) };
        }
    } catch (e) { /* no readable EXIF — fall through and set it */ }

    const parsed = extractDateFromString(path.basename(filePath));
    if (!parsed) return { status: 'no-match' };

    const dateObj = new Date(+parsed.year, +(parsed.month || 1) - 1, +(parsed.day || 1), 12, 0, 0);
    if (isNaN(dateObj.getTime())) return { status: 'no-match' };

    const written = await writeJpegExifDate(filePath, dateObj);
    return { status: 'set', date: written, precision: parsed.day ? 'day' : (parsed.month ? 'month' : 'year') };
}

// Photo burger menu (single file): derive the "created" date from the filename.
app.post('/api/local/identify-picture-date-from-filename', express.json(), async (req, res) => {
    const { uri } = req.body;
    if (!uri) return res.status(400).json({ error: 'uri is required' });

    // Resolve to a local file path
    let filePath = null;
    try {
        const pathname = decodeURIComponent(new URL(uri).pathname);
        if (pathname.startsWith('/local-files/')) {
            const candidate = path.join(__dirname, 'local', pathname.replace('/local-files/', ''));
            if (fs.existsSync(candidate)) filePath = candidate;
        }
    } catch (e) {
        if (fs.existsSync(uri)) filePath = uri;
    }
    if (!filePath) return res.status(422).json({ error: "Only works for photos in this app's local library" });

    try {
        const r = await setJpegDateFromFilename(filePath);
        if (r.status === 'not-jpeg') return res.status(422).json({ error: 'EXIF date editing is only supported for JPEG files' });
        if (r.status === 'already-set') return res.json({ skipped: true, reason: 'already-set', existing: r.existing });
        if (r.status === 'no-match') return res.json({ noMatch: true });

        const item = findSlideshowCacheImage(uri);
        if (item) item.year = r.date;
        console.log(`[IDENTIFY-DATE] ${filePath} -> ${r.date} (from filename)`);
        res.json({ success: true, date: r.date, precision: r.precision });
    } catch (err) {
        console.error('[IDENTIFY-DATE]', err);
        res.status(500).json({ error: err.message });
    }
});

// Photo folder burger menu: same, for every image in the folder (recursively).
app.post('/api/local/identify-folder-picture-dates-from-filename', express.json(), async (req, res) => {
    const { objectId } = req.body;
    if (!objectId) return res.status(400).json({ error: 'objectId is required' });

    const folderPath = path.join(__dirname, 'local', objectId);
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
        return res.status(404).json({ error: 'Folder not found' });
    }

    let set = 0, alreadySet = 0, noMatch = 0, notJpeg = 0, failed = 0;
    try {
        for await (const filePath of walkImages(folderPath)) {
            try {
                const r = await setJpegDateFromFilename(filePath);
                if (r.status === 'set') { set++; console.log(`[IDENTIFY-DATE] ${filePath} -> ${r.date} (from filename)`); }
                else if (r.status === 'already-set') alreadySet++;
                else if (r.status === 'no-match') noMatch++;
                else if (r.status === 'not-jpeg') notJpeg++;
            } catch (e) {
                failed++;
                console.error(`[IDENTIFY-DATE] Failed on ${filePath}:`, e.message);
            }
        }
        res.json({ success: true, set, alreadySet, noMatch, notJpeg, failed });
    } catch (e) {
        console.error('[IDENTIFY-DATE folder]', e);
        res.status(500).json({ error: e.message });
    }
});

// Helper function for Discogs search
// Discogs gives a release with no picture a 1x1 spacer.gif as its cover_image; drop
// those results so a pictureless release can never be chosen as the cover.
function withDiscogsCover(json) {
    if (Array.isArray(json?.results)) {
        json.results = json.results.filter(r => r.cover_image && !/spacer\.gif/i.test(r.cover_image));
    }
    return json;
}

// Search order: albumArtist+album, artist+album, album-only, keyword
async function findDiscogsArtUrl(artist, album, skipUrls = [], albumArtist = null) {
    const DISCOGS_TOKEN = settings.discogsToken;
    if (!DISCOGS_TOKEN || (!artist && !album && !albumArtist)) return null;
    const skipSet = new Set(skipUrls);

    const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, '');

    const cleanAlbumName = (albumName) => {
        if (!albumName) return '';
        return albumName
            .replace(/\s*\[.*?\]\s*/g, ' ')
            .replace(/\s*\(.*?\)\s*/g, ' ')
            .replace(/\s*-\s*(Deluxe|Special|Limited|Remaster|Edition|Expanded|Anniversary).*$/i, '')
            .replace(/\s+/g, ' ')
            .trim();
    };

    const getAlbumVariations = (albumName) => {
        if (!albumName) return [];
        const variations = new Set();
        variations.add(albumName);
        const cleaned = cleanAlbumName(albumName);
        if (cleaned) variations.add(cleaned);
        if (albumName.includes(':')) {
            const beforeColon = albumName.split(':')[0].trim();
            variations.add(beforeColon);
            variations.add(cleanAlbumName(beforeColon));
        }
        const withoutMarkers = albumName
            .replace(/\s*[:\-]\s*(Original|Motion Picture|Film|Movie)?\s*(Soundtrack|Score|OST).*$/i, '')
            .replace(/\s*\&\s*additional\s+music.*$/i, '')
            .replace(/\s*\[.*?\]\s*/g, ' ')
            .replace(/\s*\(.*?\)\s*/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (withoutMarkers) variations.add(withoutMarkers);
        return Array.from(variations).filter(v => v && v.length > 0);
    };

    const isFuzzyMatch = (s1, s2) => {
        const n1 = normalize(s1);
        const n2 = normalize(s2);
        if (!n1 || !n2) return false;
        if (n1 === n2) return true;
        const longer = n1.length > n2.length ? n1 : n2;
        const shorter = n1.length > n2.length ? n2 : n1;
        if (longer.includes(shorter)) {
            const ratio = shorter.length / longer.length;
            if (ratio >= 0.35) return true;
            if (shorter.length >= 15) return true;
        }
        return false;
    };

    const fetchDiscogs = async (url) => {
        dns.setDefaultResultOrder('ipv4first');
        try {
            const response = await fetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept': 'application/json'
                },
                signal: AbortSignal.timeout(10000)
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return withDiscogsCover(await response.json());
        } catch (e) {
            let detail = e.message;
            if (e.cause) detail += ` (Cause: ${e.cause.message || e.cause.code || e.cause})`;
            throw new Error(detail);
        }
    };

    // Build ordered artist candidates: albumArtist first, then track artist if different
    const artistCandidates = [];
    if (albumArtist && albumArtist.trim()) {
        artistCandidates.push(albumArtist.trim());
    }
    if (artist && artist.trim() && normalize(artist) !== normalize(albumArtist)) {
        artistCandidates.push(artist.trim());
    }

    const albumVariations = getAlbumVariations(album);

    // Phase 1 & 2: Try each artist candidate with each album variation
    for (const candidateArtist of artistCandidates) {
        for (let attempt = 0; attempt < albumVariations.length; attempt++) {
            const searchAlbum = albumVariations[attempt];
            try {
                console.log(`[ART] Discogs search (artist: "${candidateArtist}"): "${searchAlbum}"...`);
                const discogsUrl = `https://api.discogs.com/database/search?artist=${encodeURIComponent(candidateArtist)}&release_title=${encodeURIComponent(searchAlbum)}&token=${DISCOGS_TOKEN}`;
                const data = await fetchDiscogs(discogsUrl);
                if (data.results && data.results.length > 0) {
                    const scoredResults = data.results.map(item => {
                        let score = 0;
                        const titleParts = item.title.split(' - ');
                        const itemArtist = titleParts[0];
                        const itemAlbum = titleParts[titleParts.length - 1];
                        const artistMatch = isFuzzyMatch(itemArtist, candidateArtist);
                        const albumMatch = isFuzzyMatch(itemAlbum, album) ||
                            isFuzzyMatch(itemAlbum, searchAlbum) ||
                            isFuzzyMatch(cleanAlbumName(itemAlbum), cleanAlbumName(album));
                        if (!artistMatch || !albumMatch) return { item, score: -1 };
                        if (normalize(itemArtist) === normalize(candidateArtist)) score += 20;
                        if (normalize(itemAlbum) === normalize(album) ||
                            normalize(itemAlbum) === normalize(searchAlbum) ||
                            normalize(cleanAlbumName(itemAlbum)) === normalize(cleanAlbumName(album))) {
                            score += 20;
                        }
                        if (item.type === 'master') score += 50;
                        const format = (item.format || []).join(' ').toLowerCase();
                        if (format.includes('album')) score += 15;
                        if (format.includes('lp') || format.includes('vinyl')) score += 10;
                        if (format.includes('cd')) score += 8;
                        if (format.includes('unofficial') || format.includes('bootleg')) score -= 30;
                        return { item, score };
                    }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
                    const pick = scoredResults.find(r => !skipSet.has(r.item.cover_image));
                    if (pick) return pick.item.cover_image;
                }
            } catch (e) {
                console.warn(`[ART] Discogs search (artist: "${candidateArtist}", album: "${searchAlbum}") failed: ${e.message}`);
            }
        }
    }

    // Phase 3: Album-only fallback — exhaust all artist options before trying this
    for (let attempt = 0; attempt < albumVariations.length; attempt++) {
        const searchAlbum = albumVariations[attempt];
        if (!searchAlbum) continue;
        try {
            console.log(`[ART] Discogs album-only fallback: "${searchAlbum}"...`);
            const fallbackUrl = `https://api.discogs.com/database/search?release_title=${encodeURIComponent(searchAlbum)}&token=${DISCOGS_TOKEN}`;
            const data = await fetchDiscogs(fallbackUrl);
            if (data.results && data.results.length > 0) {
                const scoredFallbackResults = data.results.map(item => {
                    let score = 0;
                    const titleParts = item.title.split(' - ');
                    const itemAlbum = titleParts[titleParts.length - 1];
                    const albumMatch = isFuzzyMatch(itemAlbum, album) ||
                        isFuzzyMatch(itemAlbum, searchAlbum) ||
                        isFuzzyMatch(cleanAlbumName(itemAlbum), cleanAlbumName(album));
                    if (!albumMatch) return { item, score: -1 };
                    if (normalize(itemAlbum) === normalize(album) ||
                        normalize(itemAlbum) === normalize(searchAlbum) ||
                        normalize(cleanAlbumName(itemAlbum)) === normalize(cleanAlbumName(album))) {
                        score += 20;
                    }
                    if (item.type === 'master') score += 50;
                    const format = (item.format || []).join(' ').toLowerCase();
                    if (format.includes('album')) score += 15;
                    if (format.includes('lp') || format.includes('vinyl')) score += 10;
                    if (format.includes('cd')) score += 8;
                    if (format.includes('unofficial') || format.includes('bootleg')) score -= 30;
                    return { item, score };
                }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
                const fallbackPick = scoredFallbackResults.find(r => !skipSet.has(r.item.cover_image));
                if (fallbackPick) return fallbackPick.item.cover_image;
            }
        } catch (e) {
            console.warn(`[ART] Discogs album-only fallback failed: ${e.message}`);
        }
    }

    // Phase 4: General keyword search
    const effectiveArtist = albumArtist || artist;
    const queryStr = `${effectiveArtist || ''} ${album || ''}`.trim();
    if (queryStr) {
        try {
            console.log(`[ART] Discogs keyword fallback: q="${queryStr}"...`);
            const kwUrl = `https://api.discogs.com/database/search?q=${encodeURIComponent(queryStr)}&token=${DISCOGS_TOKEN}`;
            const data = await fetchDiscogs(kwUrl);
            if (data.results && data.results.length > 0) {
                const scoredResults = data.results.map(item => {
                    let score = 0;
                    const titleParts = item.title.split(' - ');
                    const itemArtist = titleParts[0];
                    const itemAlbum = titleParts[titleParts.length - 1];
                    const artistMatch = !effectiveArtist || isFuzzyMatch(itemArtist, effectiveArtist);
                    const albumMatch = !album || isFuzzyMatch(itemAlbum, album) ||
                        isFuzzyMatch(cleanAlbumName(itemAlbum), cleanAlbumName(album));
                    if (!artistMatch || !albumMatch) return { item, score: -1 };
                    if (effectiveArtist && normalize(itemArtist) === normalize(effectiveArtist)) score += 20;
                    if (album && (normalize(itemAlbum) === normalize(album) ||
                        normalize(cleanAlbumName(itemAlbum)) === normalize(cleanAlbumName(album)))) score += 20;
                    if (item.type === 'master') score += 50;
                    const format = (item.format || []).join(' ').toLowerCase();
                    if (format.includes('album')) score += 15;
                    if (format.includes('lp') || format.includes('vinyl')) score += 10;
                    if (format.includes('cd')) score += 8;
                    if (format.includes('unofficial') || format.includes('bootleg')) score -= 30;
                    return { item, score };
                }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
                const pick = scoredResults.find(r => !skipSet.has(r.item.cover_image));
                if (pick) {
                    console.log(`[ART] Discogs keyword fallback found: ${pick.item.title}`);
                    return pick.item.cover_image;
                }
            }
        } catch (e) {
            console.warn(`[ART] Discogs keyword fallback failed: ${e.message}`);
        }
    }

    return null;
}

async function findDiscogsCandidates(artist, album, albumArtist) {
    const DISCOGS_TOKEN = settings.discogsToken;
    if (!DISCOGS_TOKEN || (!artist && !album && !albumArtist)) return [];

    const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

    const cleanAlbumName = (albumName) => {
        if (!albumName) return '';
        return albumName
            .replace(/\s*\[.*?\]\s*/g, ' ')
            .replace(/\s*\(.*?\)\s*/g, ' ')
            .replace(/\s*-\s*(Deluxe|Special|Limited|Remaster|Edition|Expanded|Anniversary).*$/i, '')
            .replace(/\s+/g, ' ').trim();
    };

    const getAlbumVariations = (albumName) => {
        if (!albumName) return [];
        const variations = new Set();
        variations.add(albumName);
        const cleaned = cleanAlbumName(albumName);
        if (cleaned) variations.add(cleaned);
        if (albumName.includes(':')) {
            const beforeColon = albumName.split(':')[0].trim();
            variations.add(beforeColon);
            variations.add(cleanAlbumName(beforeColon));
        }
        const withoutMarkers = albumName
            .replace(/\s*[:\-]\s*(Original|Motion Picture|Film|Movie)?\s*(Soundtrack|Score|OST).*$/i, '')
            .replace(/\s*\&\s*additional\s+music.*$/i, '')
            .replace(/\s*\[.*?\]\s*/g, ' ')
            .replace(/\s*\(.*?\)\s*/g, ' ')
            .replace(/\s+/g, ' ').trim();
        if (withoutMarkers) variations.add(withoutMarkers);
        return Array.from(variations).filter(v => v && v.length > 0);
    };

    const isFuzzyMatch = (s1, s2) => {
        const n1 = normalize(s1), n2 = normalize(s2);
        if (!n1 || !n2) return false;
        if (n1 === n2) return true;
        const longer = n1.length > n2.length ? n1 : n2;
        const shorter = n1.length > n2.length ? n2 : n1;
        if (longer.includes(shorter)) {
            const ratio = shorter.length / longer.length;
            if (ratio >= 0.35 || shorter.length >= 15) return true;
        }
        return false;
    };

    const fetchDiscogs = async (url) => {
        dns.setDefaultResultOrder('ipv4first');
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'application/json'
            },
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return withDiscogsCover(await response.json());
    };

    const scoreItem = (item, candidateArtist, requireArtistMatch) => {
        let score = 0;
        const titleParts = item.title.split(' - ');
        const itemArtist = titleParts[0];
        const itemAlbum = titleParts[titleParts.length - 1];
        const artistMatch = !requireArtistMatch || !candidateArtist || isFuzzyMatch(itemArtist, candidateArtist);
        const albumMatch = !album || isFuzzyMatch(itemAlbum, album) || isFuzzyMatch(itemAlbum, cleanAlbumName(album)) || isFuzzyMatch(cleanAlbumName(itemAlbum), cleanAlbumName(album));
        if (!artistMatch || !albumMatch) return -1;
        if (candidateArtist && normalize(itemArtist) === normalize(candidateArtist)) score += 20;
        if (album && (normalize(itemAlbum) === normalize(album) || normalize(cleanAlbumName(itemAlbum)) === normalize(cleanAlbumName(album)))) score += 20;
        if (item.type === 'master') score += 50;
        const format = (item.format || []).join(' ').toLowerCase();
        if (format.includes('album')) score += 15;
        if (format.includes('lp') || format.includes('vinyl')) score += 10;
        if (format.includes('cd')) score += 8;
        if (format.includes('unofficial') || format.includes('bootleg')) score -= 30;
        return score;
    };

    const seen = new Set();
    const results = [];

    const collect = (items, candidateArtist, requireArtistMatch) => {
        const scored = items
            .map(item => ({ item, score: scoreItem(item, candidateArtist, requireArtistMatch) }))
            .filter(r => r.score > 0 && r.item.cover_image && !seen.has(r.item.cover_image))
            .sort((a, b) => b.score - a.score);
        for (const { item, score } of scored) {
            seen.add(item.cover_image);
            results.push({ title: item.title, thumb: item.thumb || item.cover_image, coverImage: item.cover_image, year: item.year || '', format: (item.format || []).join(', '), score });
        }
    };

    const artistCandidates = [];
    if (albumArtist && albumArtist.trim()) artistCandidates.push(albumArtist.trim());
    if (artist && artist.trim() && normalize(artist) !== normalize(albumArtist)) artistCandidates.push(artist.trim());

    const albumVariations = getAlbumVariations(album);

    // Phase 1&2: artist + album
    for (const candidateArtist of artistCandidates) {
        for (const searchAlbum of albumVariations) {
            try {
                const url = `https://api.discogs.com/database/search?artist=${encodeURIComponent(candidateArtist)}&release_title=${encodeURIComponent(searchAlbum)}&token=${DISCOGS_TOKEN}`;
                const data = await fetchDiscogs(url);
                if (data.results?.length) collect(data.results, candidateArtist, true);
            } catch (e) { /* ignore */ }
        }
    }

    // Phase 3: album-only
    for (const searchAlbum of albumVariations) {
        if (!searchAlbum) continue;
        try {
            const url = `https://api.discogs.com/database/search?release_title=${encodeURIComponent(searchAlbum)}&token=${DISCOGS_TOKEN}`;
            const data = await fetchDiscogs(url);
            if (data.results?.length) collect(data.results, null, false);
        } catch (e) { /* ignore */ }
    }

    // Phase 4: keyword
    const effectiveArtist = albumArtist || artist;
    const queryStr = `${effectiveArtist || ''} ${album || ''}`.trim();
    if (queryStr) {
        try {
            const url = `https://api.discogs.com/database/search?q=${encodeURIComponent(queryStr)}&token=${DISCOGS_TOKEN}`;
            const data = await fetchDiscogs(url);
            if (data.results?.length) collect(data.results, effectiveArtist, false);
        } catch (e) { /* ignore */ }
    }

    return results.sort((a, b) => b.score - a.score).slice(0, 30);
}

app.get('/api/art/candidates', async (req, res) => {
    let { artist, album, uri } = req.query;
    let albumArtist = req.query.albumArtist || null;

    if (uri && (!artist || !album || !albumArtist)) {
        try {
            const metadata = await getTrackMetadata(uri);
            if (metadata && metadata.common) {
                if (!artist && metadata.common.artist) artist = metadata.common.artist;
                if (!album && metadata.common.album) album = metadata.common.album;
                if (!albumArtist && metadata.common.albumartist) albumArtist = metadata.common.albumartist;
            }
        } catch (e) { }
    }

    try {
        const candidates = await findDiscogsCandidates(artist, album, albumArtist);
        res.json({ candidates });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Writes art into a local track's album folder as its cover, so the folder browser and the
// player show the same image. Returns { url, folderPath } or null if the track isn't local
// or the folder couldn't be written.
function saveArtToTrackFolder(uri, data, contentType) {
    const local = localDirForUri(uri);
    if (!local || !writeFolderArt(local.dir, data, contentType)) return null;
    return { url: folderArtUrl(local.relDir, local.dir), folderPath: local.relDir };
}

app.post('/api/art/cache-url', express.json(), async (req, res) => {
    const { artist, album, coverUrl, uri } = req.body;
    if (!coverUrl) return res.status(400).json({ error: 'coverUrl required' });
    try {
        const localUrl = await downloadAndCacheArt(artist || '', album || '', coverUrl);
        // Local track: the chosen art becomes the album folder's cover
        const row = uri && getCachedArt(artist || '', album || '');
        const saved = row && saveArtToTrackFolder(uri, row.data, row.content_type);
        if (saved) return res.json({ ...saved, folder: true });
        res.json({ url: `${localUrl}&t=${Date.now()}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Moves art the player has been showing for a local track (e.g. a manual pick made before
// picks were written to the album folder) into the folder as its cover.
app.post('/api/art/folder-save', express.json(), async (req, res) => {
    const { uri, artUrl } = req.body;
    if (!uri || !artUrl) return res.status(400).json({ error: 'uri and artUrl required' });
    if (!localDirForUri(uri)) return res.status(422).json({ error: 'Not a local library track' });
    try {
        let data, contentType;
        const cachedKey = artUrl.startsWith('/api/art/cached') && new URL(artUrl, 'http://x').searchParams.get('key');
        if (cachedKey) {
            const row = getCachedArtByKey(cachedKey);
            if (!row) return res.status(404).json({ error: 'Not in cache' });
            data = row.data;
            contentType = row.content_type;
        } else if (/^https?:\/\//.test(artUrl)) {
            const response = await fetch(artUrl, {
                headers: { 'User-Agent': `${settings.deviceName}/1.0` },
                signal: AbortSignal.timeout(15000)
            });
            if (!response.ok) throw new Error(`HTTP ${response.status} fetching art`);
            contentType = response.headers.get('content-type') || 'image/jpeg';
            data = Buffer.from(await response.arrayBuffer());
        } else {
            return res.status(400).json({ error: 'Unsupported artUrl' });
        }
        const saved = saveArtToTrackFolder(uri, data, contentType);
        if (!saved) return res.status(500).json({ error: 'Could not write cover file' });
        res.json({ ...saved, folder: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Download an image URL and store as blob; returns the local cached URL path
async function downloadAndCacheArt(artist, album, externalUrl) {
    const response = await fetch(externalUrl, {
        headers: { 'User-Agent': `${settings.deviceName}/1.0` },
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} fetching art`);
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const data = Buffer.from(await response.arrayBuffer());
    if (isPlaceholderImage(data)) throw new Error(`Blank placeholder image at ${externalUrl}`);
    setCachedArt(artist, album, data, contentType);
    return `/api/art/cached?key=${encodeURIComponent(artCacheKey(artist, album))}`;
}

app.get('/api/art/cached', (req, res) => {
    const { key } = req.query;
    if (!key) return res.status(400).json({ error: 'key required' });
    const row = getCachedArtByKey(key);
    if (!row) return res.status(404).json({ error: 'Not in cache' });
    res.setHeader('Content-Type', row.content_type);
    res.setHeader('Cache-Control', 'public, max-age=604800'); // 1 week
    res.send(row.data);
});

app.get('/api/art/search', async (req, res) => {
    let { artist, album, uri, skip } = req.query;
    const skipUrls = skip ? skip.split(',').map(s => s.trim()).filter(Boolean) : [];
    let albumArtist = req.query.albumArtist || null;

    // Pictures and videos have no album: searching would just use their year/month
    // folder names ("2026" / "10") as artist and album.
    if (uri) {
        let ext = '';
        try { ext = path.extname(new URL(uri).pathname).toLowerCase(); } catch { ext = path.extname(uri.split('?')[0]).toLowerCase(); }
        if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext)) return res.status(404).json({ error: 'Not an audio track' });
    }

    // Local track: the album folder's cover is the single source of truth (found or
    // fetched once and saved there), so the player matches the folder browser.
    const local = localDirForUri(uri);
    if (local) {
        try {
            const art = await resolveFolderArt(local.dir, { findDiscogsArtUrl, getCachedArt });
            if (art?.path) return res.json({ url: folderArtUrl(local.relDir, local.dir), source: 'folder' });
        } catch (e) {
            console.warn(`[ART] Folder art lookup failed for ${local.relDir}:`, e.message);
        }
    }

    if (uri && (!artist || !album || !albumArtist)) {
        try {
            const metadata = await getTrackMetadata(uri);
            if (metadata && metadata.common) {
                if (metadata.common.artist) artist = metadata.common.artist;
                if (metadata.common.album) album = metadata.common.album;
                if (metadata.common.albumartist) albumArtist = metadata.common.albumartist;
            }
        } catch (e) { }
    }

    if (!artist && !album && (!uri || uri.startsWith('http'))) return res.status(400).json({ error: 'Artist or Album is required' });

    // Check DB cache first (bypass if the local cached URL is in the skip list, i.e. user retrying)
    if (artist || album) {
        const key = artCacheKey(artist, album);
        const localUrl = `/api/art/cached?key=${encodeURIComponent(key)}`;
        const cachedRow = getCachedArt(artist, album);
        if (cachedRow && !isPlaceholderImage(cachedRow.data) && !skipUrls.includes(localUrl)) {
            return res.json({ url: localUrl, source: 'cache' });
        }
    }

    try {
        let coverUrl = null;
        let cacheArtist = artist, cacheAlbum = album;

        if (artist || album || albumArtist) {
            coverUrl = await findDiscogsArtUrl(artist, album, skipUrls, albumArtist);
        }

        if (!coverUrl && uri && !uri.startsWith('http://') && !uri.startsWith('https://')) {
            const parts = uri.split(/[/\\]+/).filter(Boolean);
            if (parts.length >= 3) {
                const folderArtist = parts[parts.length - 3].trim();
                const folderAlbum = parts[parts.length - 2].trim();
                const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, '');
                if (folderArtist && normalize(folderArtist) !== normalize(artist)) {
                    console.log(`[ART] Search falling back to local folder artist: "${folderArtist}" for album "${album || folderAlbum}"`);
                    coverUrl = await findDiscogsArtUrl(folderArtist, album || folderAlbum, skipUrls);
                    if (coverUrl) { cacheArtist = folderArtist; cacheAlbum = album || folderAlbum; }
                }
            }
        }

        if (!coverUrl && uri) {
            const cachedPath = uriPathCache.get(normalizeUriForCache(uri));
            if (cachedPath) {
                const parts = cachedPath.split(' / ').filter(Boolean);
                if (parts.length >= 2) {
                    const folderArtist = parts[parts.length - 2].trim();
                    const folderAlbum = parts[parts.length - 1].trim();
                    const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, '');
                    if (folderArtist && folderArtist.length > 0 && normalize(folderArtist) !== normalize(artist)) {
                        console.log(`[ART] Search falling back to UI path string artist: "${folderArtist}" for album "${album || folderAlbum}"`);
                        coverUrl = await findDiscogsArtUrl(folderArtist, album || folderAlbum, skipUrls);
                        if (coverUrl) { cacheArtist = folderArtist; cacheAlbum = album || folderAlbum; }
                    }
                }
            }
        }

        if (coverUrl) {
            const localUrl = await downloadAndCacheArt(cacheArtist, cacheAlbum, coverUrl);
            // Also cache under the original artist/album key if the fallback used a different one
            if (cacheArtist !== artist || cacheAlbum !== album) {
                const row = getCachedArt(cacheArtist, cacheAlbum);
                if (row) setCachedArt(artist, album, row.data, row.content_type);
            }
            if (local) {
                const row = getCachedArt(cacheArtist, cacheAlbum);
                const saved = row && saveArtToTrackFolder(uri, row.data, row.content_type);
                if (saved) return res.json({ url: saved.url, source: 'discogs' });
            }
            // Append a timestamp so the browser doesn't serve a stale cached version of the same URL
            return res.json({ url: `${localUrl}&t=${Date.now()}`, source: 'discogs' });
        }
        res.status(404).json({ error: 'No artwork found' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/art/proxy', async (req, res) => {
    const { url } = req.query;
    if (!url) return res.status(400).json({ error: 'URL is required' });

    try {
        console.log(`[PROXY] Fetching: ${url}`);
        const response = await fetch(url, {
            headers: { 'User-Agent': `${settings.deviceName}/1.0` },
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        // Copy relevant headers
        if (response.headers.get('content-type')) res.setHeader('Content-Type', response.headers.get('content-type'));
        if (response.headers.get('content-length')) res.setHeader('Content-Length', response.headers.get('content-length'));
        res.setHeader('Cache-Control', 'public, max-age=31536000');

        const blob = await response.blob();
        const buffer = Buffer.from(await blob.arrayBuffer());
        res.send(buffer);
    } catch (err) {
        console.error(`[PROXY] Error fetching ${url}:`, err.message);
        res.status(500).json({ error: 'Failed to proxy image', details: err.message, url: url });
    }
});

app.get('/api/art/local', async (req, res) => {
    let { uri } = req.query;
    if (!uri) return res.status(400).json({ error: 'URI is required' });

    try {
        // 1. If it's already an image URL, redirect to proxy for efficiency
        const isImageUrl = /\.(jpg|jpeg|png|gif|webp)$/i.test(uri);
        if (isImageUrl) {
            if (uri.startsWith('http')) {
                return res.redirect(`/api/art/proxy?url=${encodeURIComponent(uri)}`);
            } else {
                // Determine absolute local path
                let localPath = uri;
                if (!fs.existsSync(localPath)) {
                    const localDir = path.join(__dirname, 'local');
                    const absoluteLocal = path.join(localDir, uri);
                    if (fs.existsSync(absoluteLocal)) localPath = absoluteLocal;
                }
                if (fs.existsSync(localPath)) {
                    return res.sendFile(path.resolve(localPath));
                }
            }
        }

        // 2. Try to look for "folder.jpg" or "cover.jpg" next to the file if it's local
        if (!uri.startsWith('http')) {
            let localPath = uri;
            if (!fs.existsSync(localPath)) {
                const localDir = path.join(__dirname, 'local');
                const absoluteLocal = path.join(localDir, uri);
                if (fs.existsSync(absoluteLocal)) localPath = absoluteLocal;
            }

            if (fs.existsSync(localPath)) {
                const dir = path.dirname(localPath);
                const artFile = findArtSidecar(fs.readdirSync(dir));
                if (artFile) {
                    const artPath = path.join(dir, artFile);
                    console.log(`[ART] Found sidecar artwork: ${artPath}`);
                    return res.sendFile(path.resolve(artPath));
                }
            }
        }

        // 3. Fallback to extracting embedded art using getTrackMetadata
        console.log(`[ART] Analyzing file: ${uri}`);
        const metadata = await getTrackMetadata(uri);
        if (metadata && metadata.common) {
            const artist = metadata.common.artist || '';
            const albumArtist = metadata.common.albumartist || '';
            const album = metadata.common.album || '';
            console.log(`[ART] Metadata tags found - AlbumArtist: "${albumArtist}", Artist: "${artist}", Album: "${album}"`);

            // Try embedded picture first
            if (metadata.common.picture && metadata.common.picture.length > 0) {
                const pic = metadata.common.picture[0];
                const mimeType = pic.format || pic.mime || 'image/jpeg';
                res.setHeader('Content-Type', mimeType);
                res.setHeader('Cache-Control', 'public, max-age=31536000');
                console.log(`[ART] Success: Extracted embedded art for ${uri}`);
                return res.send(pic.data);
            }

            // 4. Final Fallback: Search Discogs using extracted tags
            let searchArtist = artist;
            let searchAlbum = album;
            let coverUrl = null;
            let cacheArtist = searchArtist, cacheAlbum = searchAlbum;

            // Check DB cache before hitting Discogs
            if (searchArtist || searchAlbum) {
                const cached = getCachedArt(searchArtist, searchAlbum);
                if (cached) {
                    console.log(`[ART] Cache hit for "${searchArtist}" - "${searchAlbum}"`);
                    res.setHeader('Content-Type', cached.content_type);
                    res.setHeader('Cache-Control', 'public, max-age=604800');
                    return res.send(cached.data);
                }
            }

            if (searchArtist || searchAlbum || albumArtist) {
                console.log(`[ART] No embedded art. Attempting Discogs search for: albumArtist="${albumArtist}" artist="${searchArtist}" album="${searchAlbum}"`);
                coverUrl = await findDiscogsArtUrl(searchArtist, searchAlbum, [], albumArtist);
            }

            if (!coverUrl && uri && !uri.startsWith('http://') && !uri.startsWith('https://')) {
                const parts = uri.split(/[/\\]+/).filter(Boolean);
                if (parts.length >= 3) {
                    const folderArtist = parts[parts.length - 3].trim();
                    const folderAlbum = parts[parts.length - 2].trim();
                    const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, '');

                    if (folderArtist && (!searchArtist || normalize(folderArtist) !== normalize(searchArtist))) {
                        console.log(`[ART] Local attempting Discogs search with folder artist: "${folderArtist}" and album "${searchAlbum || folderAlbum}"`);
                        coverUrl = await findDiscogsArtUrl(folderArtist, searchAlbum || folderAlbum);
                        if (coverUrl) { cacheArtist = folderArtist; cacheAlbum = searchAlbum || folderAlbum; }
                    }
                }
            }

            if (!coverUrl && uri) {
                const cachedPath = uriPathCache.get(normalizeUriForCache(uri));
                if (cachedPath) {
                    const parts = cachedPath.split(' / ').filter(Boolean);
                    if (parts.length >= 2) {
                        const folderArtist = parts[parts.length - 2].trim();
                        const folderAlbum = parts[parts.length - 1].trim();
                        const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, '');
                        if (folderArtist && folderArtist.length > 0 && (!searchArtist || normalize(folderArtist) !== normalize(searchArtist))) {
                            console.log(`[ART] Local proxy falling back to UI path string artist: "${folderArtist}" for album "${searchAlbum || folderAlbum}"`);
                            coverUrl = await findDiscogsArtUrl(folderArtist, searchAlbum || folderAlbum);
                            if (coverUrl) { cacheArtist = folderArtist; cacheAlbum = searchAlbum || folderAlbum; }
                        }
                    }
                }
            }

            if (coverUrl) {
                const localUrl = await downloadAndCacheArt(cacheArtist, cacheAlbum, coverUrl);
                if (cacheArtist !== searchArtist || cacheAlbum !== searchAlbum) {
                    const row = getCachedArt(cacheArtist, cacheAlbum);
                    if (row) setCachedArt(searchArtist, searchAlbum, row.data, row.content_type);
                }
                console.log(`[ART] Success: Found and cached Discogs art for ${uri}`);
                return res.redirect(localUrl);
            } else {
                console.log(`[ART] Skipping Discogs or no result found for ${uri}`);
            }
        }

        console.log(`[ART] No art found for: ${uri}`);
        res.status(404).json({ error: 'No artwork found' });
    } catch (err) {
        console.error(`[ART] Error: ${err.message}`);
        res.status(500).json({ error: err.message });
    }
});

// Smart Home: TP-Link plugs and Twinkly lights found on the local network (see lib/smart-home)
const smartHomeError = (res, err) => res.status(err.status || 502).json({ error: err.message });

// `live=1` asks each plug for its current state (the Smart Home tab); without it, the last known
app.get('/api/smart-home/plugs', async (req, res) => {
    res.json({ plugs: await smartHome.listPlugs({ live: req.query.live === '1' }) });
});

app.post('/api/smart-home/discover', async (req, res) => {
    await smartHome.discover();
    res.json({ plugs: await smartHome.listPlugs({ live: false }) });
});

app.post('/api/smart-home/plugs/:id/outlets/:outlet', async (req, res) => {
    try {
        res.json({ plug: await smartHome.setOutlet(req.params.id, req.params.outlet, !!req.body.on) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.post('/api/smart-home/plugs/:id/brightness', async (req, res) => {
    try {
        res.json({ plug: await smartHome.setBrightness(req.params.id, req.body.value) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

// Twinkly scenes: the movies, playlist, effects and colour the lights can show (see lib/smart-home/twinkly.js)
app.get('/api/smart-home/plugs/:id/scenes', async (req, res) => {
    try {
        res.json({ scenes: await smartHome.getScenes(req.params.id) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.post('/api/smart-home/plugs/:id/scene', async (req, res) => {
    try {
        res.json(await smartHome.setScene(req.params.id, req.body || {}));
    } catch (err) {
        smartHomeError(res, err);
    }
});

// What a metered plug has used, by hour, day and month, as recorded by the plug itself
app.get('/api/smart-home/plugs/:id/energy', async (req, res) => {
    try {
        res.json({ energy: await smartHome.getEnergy(req.params.id) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

// Timers kept on the device itself: a countdown and daily/weekly schedules (see lib/smart-home/index.js)
app.get('/api/smart-home/plugs/:id/timers', async (req, res) => {
    try {
        res.json({ timers: await smartHome.getTimers(req.params.id) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.post('/api/smart-home/plugs/:id/countdown', async (req, res) => {
    try {
        res.json({ timers: await smartHome.setCountdown(req.params.id, req.body || {}) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.post('/api/smart-home/plugs/:id/schedules', async (req, res) => {
    try {
        res.json({ timers: await smartHome.saveSchedule(req.params.id, req.body || {}) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.delete('/api/smart-home/plugs/:id/schedules/:rule', async (req, res) => {
    try {
        res.json({ timers: await smartHome.deleteSchedule(req.params.id, req.params.rule) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

// Voice: "turn on the curtain", "switch the kettle off", "set the tree to 40 percent",
// "set the matrix to snowstorm", "make the tree red".
// `transcripts` are the recogniser's guesses. Replies { handled: true, message }, or
// { handled: false, error? } so the browser can try the words as a music request instead.
app.post('/api/smart-home/voice', async (req, res) => {
    const transcripts = (Array.isArray(req.body?.transcripts) ? req.body.transcripts : []).map(String).slice(0, 5);
    let devices = await smartHome.listPlugs({ live: false });
    // Nothing has asked the devices for their state yet, so outlets (and brightness) aren't known
    if (devices.some(d => d.supported && !d.outlets.length)) devices = await smartHome.listPlugs({ live: true });
    const cmd = resolveDeviceCommand(transcripts, devices);
    if (!cmd || cmd.error) {
        if (cmd) console.log(`[VOICE] "${transcripts[0]}" -> ${cmd.error}`);
        return res.json({ handled: false, error: cmd?.error });
    }
    // Each light keeps its own scenes, so the one asked for is looked up on each
    const sceneLabels = new Set();
    const results = await Promise.allSettled(cmd.targets.map(async ({ device, outlet }) => {
        if (cmd.action === 'scene') {
            const scene = matchScene(cmd.scene, await smartHome.getScenes(device.id));
            if (!scene) throw new Error(`${device.name} has no scene called "${cmd.scene}"`);
            sceneLabels.add(scene.label);
            await smartHome.setScene(device.id, scene);
            return;
        }
        if (cmd.action === 'brightness') {
            const updated = await smartHome.setBrightness(device.id, cmd.value);
            // Asking for a brightness means wanting to see it
            if (!updated.outlets.some(o => o.on)) await smartHome.setOutlet(device.id, '0', true);
            return;
        }
        const on = cmd.action === 'on';
        const outlets = outlet ? [outlet] : device.outlets.length ? device.outlets.map(o => o.id) : ['0'];
        for (const id of outlets) await smartHome.setOutlet(device.id, id, on);
    }));
    const failed = results.filter(r => r.status === 'rejected');
    const did = cmd.action === 'scene' ? `Set ${cmd.label} to ${[...sceneLabels].join(' / ') || cmd.scene}`
        : cmd.action === 'brightness' ? `Set ${cmd.label} to ${cmd.value}%` : `Turned ${cmd.label} ${cmd.action}`;
    console.log(`[VOICE] "${transcripts[0]}" -> ${did}${failed.length ? ` (${failed.length} failed: ${failed[0].reason.message})` : ''}`);
    if (failed.length === results.length) return res.json({ handled: true, ok: false, message: `Couldn't reach ${cmd.label}: ${failed[0].reason.message}` });
    res.json({ handled: true, ok: true, message: failed.length ? `${did} (${failed.length} didn't answer)` : did });
});

app.post('/api/smart-home/plugs/:id', async (req, res) => {
    try {
        res.json({ plug: await smartHome.updatePlug(req.params.id, req.body || {}) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.delete('/api/smart-home/plugs/:id', (req, res) => {
    if (!smartHome.forgetPlug(req.params.id)) return res.status(404).json({ error: 'Unknown plug' });
    res.json({ success: true });
});

app.get('/api/smart-home/account', (req, res) => {
    res.json(smartHome.getAccount());
});

app.post('/api/smart-home/account', (req, res) => {
    res.json(smartHome.setAccount(req.body || {}));
});

// Which of the tabs that are no use without a login have one; the page hides the rest
app.get('/api/tabs/configured', (req, res) => {
    res.json({
        energy: energy.isConfigured(),
        petrol: fuelPrices.isConfigured(),
        health: googleHealth.isConfigured(),
    });
});

// Smart meter readings from the Bright app's API (see lib/smart-home/glow.js)
app.get('/api/energy', async (req, res) => {
    try {
        res.json(await energy.getSummary({ refresh: req.query.refresh === '1' }));
    } catch (err) {
        console.warn(`[ENERGY] Couldn't get meter readings: ${err.detail || err.stack}`);
        smartHomeError(res, err);
    }
});

app.get('/api/energy/account', (req, res) => {
    res.json(energy.getAccount());
});

app.post('/api/energy/account', async (req, res) => {
    try {
        res.json(await energy.setAccount(req.body || {}));
    } catch (err) {
        smartHomeError(res, err);
    }
});

// Heating: rooms of a tado° home, through tado's cloud API (see lib/smart-home/tado.js)
app.get('/api/tado/rooms', async (req, res) => {
    res.json(await tado.listRooms());
});

// { on, target }: heat to target (or turn off) until the room's next scheduled change
app.post('/api/tado/rooms/:id', async (req, res) => {
    try {
        res.json({ room: await tado.setRoom(req.params.id, req.body || {}) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.post('/api/tado/rooms/:id/resume', async (req, res) => {
    try {
        res.json({ room: await tado.resumeSchedule(req.params.id) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.get('/api/tado/account', (req, res) => {
    res.json(tado.getAccount());
});

// Starts signing in; the reply has the link and code to confirm on tado's site
app.post('/api/tado/connect', async (req, res) => {
    try {
        res.json(await tado.startPairing());
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.delete('/api/tado/account', (req, res) => {
    res.json(tado.disconnect());
});

// Appliances: everything on a Bosch (Home Connect) account, through Home Connect's cloud API
// (see lib/smart-home/homeconnect.js)
app.get('/api/appliances', async (req, res) => {
    res.json(await homeConnect.listAppliances());
});

// { on }: switch it on or off
app.post('/api/appliances/:id/power', async (req, res) => {
    try {
        res.json({ appliance: await homeConnect.setPower(req.params.id, !!req.body?.on) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

// What can be chosen when starting one of its programs: temperature, spin, timer, delay...
app.get('/api/appliances/:id/programs/:program/options', async (req, res) => {
    try {
        res.json({ options: await homeConnect.programOptions(req.params.id, req.params.program) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

// { key, value }: change one of its settings (a fridge's temperature, a hood's light...)
app.post('/api/appliances/:id/settings', async (req, res) => {
    try {
        res.json({ appliance: await homeConnect.changeSetting(req.params.id, String(req.body?.key || ''), req.body?.value) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

// { program, options: { key: value } }: start a program (Remote Start must be on at the appliance)
app.post('/api/appliances/:id/start', async (req, res) => {
    try {
        res.json({ appliance: await homeConnect.startProgram(req.params.id, req.body || {}) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.post('/api/appliances/:id/stop', async (req, res) => {
    try {
        res.json({ appliance: await homeConnect.stopProgram(req.params.id) });
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.get('/api/appliances/account', (req, res) => {
    res.json(homeConnect.getAccount());
});

// { clientId, clientSecret? }: starts signing in; the reply has the link and code to confirm on Home Connect's site
app.post('/api/appliances/connect', async (req, res) => {
    try {
        res.json(await homeConnect.startPairing(req.body || {}));
    } catch (err) {
        smartHomeError(res, err);
    }
});

app.delete('/api/appliances/account', (req, res) => {
    res.json(homeConnect.disconnect());
});

// Petrol prices near a place, from the government's Fuel Finder scheme (see lib/fuel-prices.js)
app.get('/api/fuel', async (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return res.status(400).json({ error: 'lat and lon are needed' });
    const radius = Math.min(Math.max(Number(req.query.miles) || 5, 1), fuelPrices.MAX_RADIUS);
    // pick=1: a one-off look somewhere on the map, not where this device is
    res.json(await fuelPrices.nearby({ lat, lon, radius, pick: req.query.pick === '1' }));
});

// One station's day-by-day prices
app.get('/api/fuel/history/:id', (req, res) => {
    const h = fuelPrices.history(req.params.id);
    if (!h) return res.status(404).json({ error: 'No such station' });
    res.json(h);
});

app.get('/api/fuel/account', (req, res) => {
    res.json(fuelPrices.getAccount());
});

app.post('/api/fuel/account', express.json(), async (req, res) => {
    try {
        res.json(await fuelPrices.setAccount(req.body || {}));
    } catch (err) {
        smartHomeError(res, err);
    }
});

// Steps and health figures for each family member, from the Google Health API (see lib/google-health.js)
app.get('/api/health', async (req, res) => {
    res.json(await googleHealth.getSummary(listGamePlayers(), { refresh: req.query.refresh === '1' }));
});

// Active calories for each linked family member over any days (?start=YYYY-MM-DD&end=YYYY-MM-DD, end
// not included), for the Meals calendar and stats, which can reach further back than /api/health
app.get('/api/health/active', async (req, res) => {
    const { start, end } = req.query;
    const valid = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!valid(start) || !valid(end)) return res.status(400).json({ error: 'start and end must be YYYY-MM-DD' });
    res.json(await googleHealth.getActiveCalories(listGamePlayers(), start, end));
});

app.get('/api/health/account', (req, res) => {
    res.json(googleHealth.getClient());
});

app.post('/api/health/account', express.json(), (req, res) => {
    res.json(googleHealth.setClient(req.body || {}));
});

// The Google sign-in page for linking one family member's account: { url, callback }. callback=1 (asked for by
// a browser on this machine) has Google come back to /api/health/callback, so nothing needs pasting.
app.get('/api/health/connect/:playerId', (req, res) => {
    if (!getGamePlayer(req.params.playerId)) return res.status(404).json({ error: 'No such family member' });
    try {
        res.json(googleHealth.connectUrl(req.params.playerId, { callback: req.query.callback === '1' }));
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

// { code }: the address Google sent them to after signing in (or just its code)
app.post('/api/health/connect/:playerId', express.json(), async (req, res) => {
    if (!getGamePlayer(req.params.playerId)) return res.status(404).json({ error: 'No such family member' });
    try {
        res.json(await googleHealth.connect(req.params.playerId, req.body?.code));
    } catch (err) {
        res.status(err.status || 500).json({ error: err.message });
    }
});

// Where Google sends a sign-in started with callback=1: links the account, then says so and closes the tab.
// The Health tab hears about it (BroadcastChannel, or by checking) and shows the person's figures.
app.get('/api/health/callback', async (req, res) => {
    let ok = true, message;
    try {
        const playerId = await googleHealth.connectFromCallback(req.query);
        const name = getGamePlayer(playerId)?.name;
        message = `${name ? `${name} is` : 'The account is'} linked to Google Health. You can close this tab.`;
    } catch (err) {
        ok = false;
        message = err.message;
    }
    const safe = String(message).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
    res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Google Health</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;
font-family:system-ui,sans-serif;padding:16px;text-align:center}h1{font-size:1.3rem;color:${ok ? '#22c55e' : '#ef4444'}}p{color:#94a3b8;max-width:32rem}</style></head>
<body><div><h1>${ok ? 'Linked' : "Couldn't link"}</h1><p>${safe}</p></div>
<script>try{new BroadcastChannel('ammui-health').postMessage(${JSON.stringify({ linked: ok })})}catch(e){}${ok ? 'setTimeout(function(){window.close()},1500);' : ''}</script>
</body></html>`);
});

app.delete('/api/health/connect/:playerId', (req, res) => {
    res.json(googleHealth.disconnect(req.params.playerId));
});

// Update API routes
//
// The server checks GitHub in the background (shortly after startup, then daily) so the UI can
// show an "update available" badge without each page load waiting on a git fetch.
// Each install follows a channel: Stable is the main branch, Dev is the dev branch (pushed to for
// testing, then published by fast-forwarding main to it). Switching channel checks out that branch.
// Applying an update fast-forwards the checkout, reinstalls packages only if package files
// changed, then restarts by exiting for its supervisor to start it again: a service, or the
// process it was started from (lib/supervisor.js).
// With "Update automatically on startup" on (the default), the server checks as it starts, before
// opening the browser or starting its services, and applies an update it finds (autoUpdateOnStartup).
const bootId = Date.now().toString(36); // lets the UI spot that a restart has happened
const UPDATE_CHECK_INTERVAL = 24 * 60 * 60 * 1000;
const UPDATE_CHANNELS = { stable: 'main', dev: 'dev' };
let updateChannel = UPDATE_CHANNELS[getSetting('updateChannel')] ? getSetting('updateChannel') : 'stable';
let autoUpdate = getSetting('autoUpdate', true) !== false;
const channelBranch = () => UPDATE_CHANNELS[updateChannel];
let updateState = { available: false, behind: 0, commits: [], checkedAt: null, error: null, supported: !isPkg, channel: updateChannel };
let updateCheckInFlight = null;
let updateApplying = false;

// The timeout keeps a start without a network (or a git waiting on credentials) from hanging
const git = async (args, timeout = 0) => (await execFileAsync('git', args, { cwd: __dirname, windowsHide: true, timeout })).stdout.trim();

function checkForUpdates({ timeout = 0 } = {}) {
    if (isPkg) return Promise.resolve(updateState);
    if (updateCheckInFlight) return updateCheckInFlight;
    updateCheckInFlight = (async () => {
        try {
            const branch = channelBranch();
            const target = `origin/${branch}`;
            await git(['fetch', '--quiet', 'origin', branch], timeout);
            // On the other channel's branch: switching is the update, even if it brings no new commits
            const switching = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])) !== branch;
            const behind = parseInt(await git(['rev-list', '--count', `HEAD..${target}`]), 10) || 0;
            const log = behind ? await git(['log', '--format=%h%x09%s', '-n', '20', `HEAD..${target}`]) : '';
            const commits = log ? log.split('\n').map(l => { const [hash, ...rest] = l.split('\t'); return { hash, subject: rest.join('\t') }; }) : [];
            const available = switching || behind > 0;
            if (available && !updateState.available) terminalLog(`[UPDATE] Update available on ${branch}: ${behind} new commit${behind !== 1 ? 's' : ''}`);
            updateState = { ...updateState, available, switching, behind, commits, checkedAt: Date.now(), error: null };
        } catch (err) {
            const msg = err.killed ? 'timed out reaching GitHub' : (err.stderr || err.message || '').trim().split('\n')[0];
            console.warn('[UPDATE] Check failed:', msg);
            updateState = { ...updateState, checkedAt: Date.now(), error: msg };
        } finally {
            updateCheckInFlight = null;
        }
        return updateState;
    })();
    return updateCheckInFlight;
}

function scheduleUpdateChecks() {
    if (isPkg) return;
    // Already checked if it looked for an update as it started
    if (!updateState.checkedAt) setTimeout(checkForUpdates, 30 * 1000);
    setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL);
}

const updateStatus = () => ({ ...updateState, version: APP_VERSION, channel: updateChannel, autoUpdate, applying: updateApplying, bootId });

app.get('/api/updates/check', async (req, res) => {
    if (req.query.refresh === '1') await checkForUpdates();
    res.json(updateStatus());
});

// Picks the branch to follow; nothing changes until the update is applied.
app.post('/api/updates/channel', async (req, res) => {
    const { channel } = req.body;
    if (!UPDATE_CHANNELS[channel]) return res.status(400).json({ error: 'Unknown channel' });
    if (updateApplying) return res.status(409).json({ error: 'An update is in progress' });
    updateChannel = channel;
    setSetting('updateChannel', channel);
    console.log(`[UPDATE] Following the ${channel} channel (${channelBranch()} branch)`);
    await checkForUpdates();
    res.json(updateStatus());
});

app.post('/api/updates/auto', (req, res) => {
    autoUpdate = req.body?.enabled !== false;
    setSetting('autoUpdate', autoUpdate);
    console.log(`[UPDATE] Automatic updates on startup ${autoUpdate ? 'on' : 'off'}`);
    res.json(updateStatus());
});

// Exits for the supervisor to start a fresh server: lib/supervisor.js waits for its restart exit
// code; a service (systemd) starts it again whatever the code. The marker stops the new server
// opening a second browser, for a restart asked for from a page that's open (and reloads itself).
function restartServer({ marker = true } = {}) {
    if (marker) try { fs.writeFileSync(restartMarkerPath, String(Date.now())); } catch { /* the browser may open again */ }
    console.log('[SYSTEM] Restarting...');
    setTimeout(() => process.exit(Number(process.env.AMMUI_RESTART_EXIT) || 0), 200);
}

// Brings the checkout up to date with its channel's branch, reporting progress through send.
// Throws if it can't; on success the caller restarts the server. An automatic update leaves alone
// a folder with any local changes, and never switches channel (that waits for Update & Restart).
async function applyUpdate(send, { auto = false } = {}) {
    if (isPkg) throw new Error('Updates are not supported in the packaged .exe build');
    if (updateApplying) throw new Error('An update is already in progress');
    updateApplying = true;
    try {
        send({ message: 'Checking for local changes...', progress: 10 });
        const dirty = (await git(['status', '--porcelain', '--untracked-files=no'])).split('\n').filter(Boolean)
            .map(l => l.trim().replace(/^\S+\s+/, ''));
        if (auto && dirty.length) {
            throw new Error(`the app folder has uncommitted changes (${dirty.slice(0, 5).join(', ')})`);
        }
        // npm rewrites these during an install (an earlier update's, or one run by hand); they come
        // back from GitHub's copy anyway, so put them back rather than refusing to update
        const npmFiles = ['package.json', 'package-lock.json'];
        const restore = dirty.filter(f => npmFiles.includes(f));
        if (restore.length) {
            await git(['checkout', '--', ...restore]);
            terminalLog(`[UPDATE] Discarded local changes to ${restore.join(', ')}`);
        }
        const others = dirty.filter(f => !npmFiles.includes(f));
        if (others.length) {
            throw new Error(`The app folder has uncommitted changes (${others.slice(0, 5).join(', ')}). Commit or discard them first.`);
        }

        send({ message: 'Downloading update...', progress: 30 });
        const branch = channelBranch();
        await git(['fetch', '--quiet', 'origin', branch], auto ? 60000 : 0);
        const oldHead = await git(['rev-parse', 'HEAD']);
        if ((await git(['rev-parse', '--abbrev-ref', 'HEAD'])) === branch) {
            await git(['merge', '--ff-only', `origin/${branch}`]);
        } else if (auto) {
            throw new Error(`switching to the ${branch} branch is left for Update & Restart in Settings`);
        } else {
            // The switch resets the branch to GitHub's copy, so refuse if that would lose commits made here
            const localBranch = (await git(['branch', '--list', branch])) ? [`refs/heads/${branch}`] : [];
            const unpushed = parseInt(await git(['rev-list', '--count', 'HEAD', ...localBranch, '--not', '--remotes']), 10) || 0;
            if (unpushed) {
                throw new Error(`This copy has ${unpushed} commit${unpushed !== 1 ? 's' : ''} that aren't on GitHub. Push or remove them before switching channel.`);
            }
            send({ message: `Switching to the ${branch} branch...`, progress: 40 });
            await git(['checkout', '--quiet', '-B', branch, '--track', `origin/${branch}`]);
        }
        const newHead = await git(['rev-parse', 'HEAD']);
        terminalLog(`[UPDATE] Pulled ${oldHead.slice(0, 7)} -> ${newHead.slice(0, 7)}`);

        const changed = oldHead === newHead ? [] : (await git(['diff', '--name-only', oldHead, newHead])).split('\n');
        if (changed.some(f => f === 'package.json' || f === 'package-lock.json')) {
            send({ message: 'Installing packages...', progress: 60 });
            // npm install, not npm ci: ci wipes node_modules, which fails on Windows while this server has files open.
            // --no-save keeps it from rewriting package.json/package-lock.json, which would block the next update.
            await execAsync('npm install --no-save --no-audit --no-fund', { cwd: __dirname, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
        }
    } catch (err) {
        updateApplying = false;
        throw err;
    }
}

app.post('/api/updates/apply', async (req, res) => {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
    });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    try {
        await applyUpdate(send);
        send({ message: 'Restarting...', progress: 90, complete: true, bootId });
        res.end();
        restartServer();
    } catch (err) {
        const message = (err.stderr || err.message || '').trim() || 'Unknown error';
        console.error('[UPDATE] Failed:', message);
        send({ error: message });
        res.end();
    }
});

// Looks for an update as the server starts and applies it. Resolves true when the server is about
// to restart onto the new version (so the caller skips the rest of its start-up), false otherwise:
// switched off, nothing new, no network, or an update it can't apply safely on its own.
async function autoUpdateOnStartup() {
    if (isPkg || !autoUpdate) return false;
    console.log('[UPDATE] Checking for updates...');
    const state = await checkForUpdates({ timeout: 20000 });
    if (state.error || !state.available) return false;
    if (state.switching) {
        terminalLog(`[UPDATE] Not updating automatically: switching to the ${channelBranch()} branch is left for Update & Restart in Settings`);
        return false;
    }
    try {
        await applyUpdate(({ message }) => message && console.log(`[UPDATE] ${message}`), { auto: true });
    } catch (err) {
        const message = (err.stderr || err.message || '').trim().split('\n')[0] || 'Unknown error';
        terminalLog(`[UPDATE] Not updating automatically: ${message}`);
        return false;
    }
    terminalLog('[UPDATE] Updated: restarting onto the new version');
    // No marker: nothing has opened a browser yet, so the restarted server should
    restartServer({ marker: false });
    return true;
}

// Everything beyond the web server itself. The name is announced on the network and used for
// backups, so a new install waits until it has been named in the UI (POST /api/settings/general).
let servicesStarted = false;
const LIBRARY_INDEX_VERSION = 3; // 2: HEIC photos are listed; 3: with dates for those from newer iPhones
function startServices() {
    if (servicesStarted) return;
    servicesStarted = true;
    console.log(`Starting services for "${settings.deviceName}"...`);
    injectLocalServer();
    localDlna.startAdvertising();
    airplayManager = new AirPlayManager(devices, saveDevices);
    serverAudio.start();
    startSonosDiscovery();
    startSsdpDiscovery();
    scheduleS3Sync();
    scheduleUpdateChecks();
    startIndexScheduler(findDeviceByUdn);
    folderSync().start();
    iphoneImport().start();
    takeout().clear().catch(err => console.warn(`[TAKEOUT] ${err.message}`));
    smartHome.startBackgroundDiscovery();
    applyPeerListener();
    // What each connected server offers, and its name, can change when it's updated or renamed
    peerLinks.refreshAll();
    setInterval(() => peerLinks.refreshAll(), 60 * 60 * 1000).unref?.();
    // ...and a connection removed at the other end is removed here within a few minutes
    setInterval(() => peerLinks.checkAll(), 5 * 60 * 1000).unref?.();
    prunePeerShares().catch(err => console.warn('[PEER] Could not tidy the sharing settings:', err.message));
    // Index the local library in the background so the first search is already fast.
    setTimeout(() => {
        const local = findDeviceByUdn(SERVER_UDN);
        if (!local) return;
        // Also once after an update that lists files, or dates, the library had left out
        const current = getSetting('libraryIndexVersion', 1) === LIBRARY_INDEX_VERSION;
        if (getLibraryIndexMeta(SERVER_UDN) && current) return;
        buildIndex(local, 'startup').then(() => setSetting('libraryIndexVersion', LIBRARY_INDEX_VERSION)).catch(() => { });
    }, 10000);
}

// Why each port couldn't be opened, for the Settings page (reachable over whichever one did open).
// (Plain http/https servers rather than app.listen, whose callback runs on failure too in Express 5.)
let httpListenError = null;
let httpsListenError = null;
let httpsEnabled = true;
// Neither port opened because something already has them: almost always another AMMUI server,
// such as one restarted from Settings, which carries on in the background. This one is no use.
const quitIfNoPorts = () => {
    if (!httpListenError || (httpsEnabled && !httpsListenError)) return;
    console.error(`[SYSTEM] Ports ${port} and ${httpsPort} are both taken - is AMMUI already running (perhaps in the background after a restart)? Stop it first. Exiting.`);
    process.exit(1);
};

http.createServer(app)
    .on('error', err => {
        httpListenError = listenProblem(err, port);
        console.error(`[HTTP] Could not listen on port ${port}: ${httpListenError}. Choose another port in Settings (over HTTPS, port ${httpsPort}).`);
        quitIfNoPorts();
    })
    .listen(port, () => {
        console.log(`AMMUI server listening at http://localhost:${port}`);
        autoUpdateOnStartup().then(restarting => {
            if (restarting) return;
            runStartupOnBoot();
            if (settings.deviceName) startServices();
            else openToName();
        });
    });

// The server's name from Settings is also its address on the network: <name>.local
advertiseLocalName(() => settings.deviceName);

// Kept to give it a new server certificate when the server is renamed (it covers <name>.local)
let httpsServer = null;
function renewHttpsCertificate() {
    if (!httpsServer) return;
    try {
        httpsServer.setSecureContext(ensureHttpsCertificate(certsDir, settings.deviceName));
    } catch (err) {
        console.error('[HTTPS] Could not make a certificate for the new name:', err.message);
    }
}

try {
    httpsServer = https.createServer(ensureHttpsCertificate(certsDir, settings.deviceName), app)
        .on('error', err => {
            httpsListenError = listenProblem(err, httpsPort);
            console.error(`[HTTPS] Could not listen on port ${httpsPort}: ${httpsListenError}. Choose another port in Settings (over HTTP, port ${port}).`);
            quitIfNoPorts();
        })
        .listen(httpsPort, () => {
            httpsReady = true;
            console.log(`AMMUI server listening at https://localhost:${httpsPort}`);
        });
} catch (err) {
    httpsEnabled = false;
    console.error('[HTTPS] Disabled - could not set up a certificate:', err.message);
}

process.on('SIGINT', () => {
    console.log('Shutting down AMMUI...');
    ssdpClient.stop();
    // Give local DLNA server a chance to stop if it registered its own listener,
    // but force exit here as well to be sure.
    setTimeout(() => process.exit(0), 500);
});

process.on('SIGTERM', () => {
    console.log('Received SIGTERM, exiting...');
    ssdpClient.stop();
    process.exit(0);
});

// EXIF capture dates have no timezone; exifr returns them as a local-time Date.
// Serialize as a timezone-less wall-clock string so JSON.stringify (which would
// otherwise call toISOString() and shift into UTC) can't roll the day backwards.
function exifDateToWallClock(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return d;
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// Video details for the File Information panel. ffprobe reads only the headers it needs
// (instead of downloading the whole file); without ffprobe, local files fall back to
// music-metadata, which still gives duration and codec.
async function getVideoMetadata(uri) {
    let src = uri;
    if (uri.startsWith('http')) {
        const local = localFileForKey(mediaKey(uri));
        if (local && fs.existsSync(local)) src = local;
    } else if (!fs.existsSync(src)) {
        const absoluteLocal = path.join(__dirname, 'local', uri);
        if (fs.existsSync(absoluteLocal)) src = absoluteLocal;
    }
    const isLocal = !src.startsWith('http');
    const title = decodeURIComponent(path.basename(src.split('?')[0]));
    const size = isLocal ? (await fs.promises.stat(src).catch(() => null))?.size : undefined;

    const probe = await probeVideoDetails(src);
    if (probe?.format) {
        const streams = probe.streams || [];
        const v = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic) || {};
        const a = streams.find(s => s.codec_type === 'audio') || {};
        const fmt = probe.format;
        let frameRate;
        const [num, den] = String(v.avg_frame_rate || v.r_frame_rate || '').split('/').map(Number);
        if (num && den) frameRate = Math.round((num / den) * 100) / 100;
        const rotation = Number(v.tags?.rotate ?? v.side_data_list?.find(s => s.rotation !== undefined)?.rotation ?? 0);
        // Report the size as it's displayed, so portrait phone clips read as portrait
        const swap = Math.abs(rotation) % 180 === 90;
        // Files rewritten with use_metadata_tags carry the tag twice, which ffprobe joins with ';'
        // AVI keeps its creation date in the INFO "date" (ICRD) tag instead
        const created = String(fmt.tags?.creation_time || v.tags?.creation_time || fmt.tags?.date || '').split(';')[0];
        const tag = k => fmt.tags?.[k] || fmt.tags?.[k.toUpperCase()] || undefined;
        return {
            common: {
                title: tag('title') || title,
                ...(created ? { date: created } : {}),
                ...(tag('artist') ? { artist: tag('artist') } : {}),
                ...(tag('album') ? { album: tag('album') } : {}),
                ...(tag('album_artist') ? { albumartist: tag('album_artist') } : {})
            },
            format: {
                isVideo: true,
                container: (fmt.format_long_name || fmt.format_name || '').split(',')[0] || undefined,
                codec: v.codec_long_name || v.codec_name,
                audioCodec: a.codec_long_name || a.codec_name,
                width: swap ? v.height : v.width,
                height: swap ? v.width : v.height,
                frameRate,
                duration: fmt.duration ? Number(fmt.duration) : undefined,
                bitrate: fmt.bit_rate ? Number(fmt.bit_rate) : undefined,
                size: size ?? (fmt.size ? Number(fmt.size) : undefined),
                numberOfChannels: a.channels,
                sampleRate: a.sample_rate ? Number(a.sample_rate) : undefined
            }
        };
    }

    if (!isLocal) return { common: { title }, format: { isVideo: true } };
    const mmMeta = await mm.parseFile(src).catch(() => null);
    return {
        common: { ...(mmMeta?.common || {}), title: mmMeta?.common?.title || title },
        format: {
            isVideo: true,
            container: mmMeta?.format?.container,
            codec: mmMeta?.format?.codec,
            duration: mmMeta?.format?.duration,
            bitrate: mmMeta?.format?.bitrate,
            size
        }
    };
}

async function getTrackMetadata(uri) {
    if (!uri) throw new Error('URI is required');
    const isImage = /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif)$/i.test(uri);
    if (/\.(mp4|m4v|mov|webm|mkv|avi|3gp|mts|m2ts|wmv|mpg|mpeg)(\?|$)/i.test(uri)) return getVideoMetadata(uri);
    let metadata;

    if (uri.startsWith('http')) {
        const response = await axios.get(originalUrl(uri), { responseType: 'arraybuffer', timeout: 10000, family: 4 });
        const buffer = Buffer.from(response.data);
        const contentType = response.headers['content-type'];

        if (isImage || (contentType && contentType.startsWith('image/'))) {
            try {
                const dimensions = sizeOf(buffer);
                metadata = {
                    common: { title: path.basename(uri) },
                    format: {
                        container: dimensions.type,
                        width: dimensions.width,
                        height: dimensions.height,
                        isImage: true
                    }
                };

                // Try to get EXIF data
                try {
                    const exif = await exifr.parse(buffer, {
                        gps: true,
                        translateKeys: true,
                        translateValues: true
                    });
                    if (exif) {
                        if (exif.DateTimeOriginal) metadata.common.date = exifDateToWallClock(exif.DateTimeOriginal);
                        if (exif.latitude !== undefined) metadata.format.latitude = exif.latitude;
                        if (exif.longitude !== undefined) metadata.format.longitude = exif.longitude;
                        if (exif.Make) metadata.common.make = exif.Make;
                        if (exif.Model) metadata.common.model = exif.Model;
                        if (exif.Software) metadata.common.software = exif.Software;
                        if (exif.Orientation !== undefined) metadata.format.orientation = exif.Orientation;
                    }
                } catch (e) {
                    console.warn(`[METADATA] EXIF parse failed for ${uri}: ${e.message}`);
                }
            } catch (e) {
                console.warn(`[METADATA] Failed to get image dimensions for ${uri}: ${e.message}`);
                metadata = { common: {}, format: {} };
            }
        } else {
            metadata = await mm.parseBuffer(buffer, { mimeType: contentType });
        }
    } else {
        // Resolve local path if it's relative to our storage
        let localPath = uri;
        if (!fs.existsSync(localPath)) {
            // Try relative to local dir
            const localDir = path.join(__dirname, 'local');
            const absoluteLocal = path.join(localDir, uri);
            if (fs.existsSync(absoluteLocal)) localPath = absoluteLocal;
        }

        if (fs.existsSync(localPath)) {
            if (isImage) {
                try {
                    const [fileBuffer, stats] = await Promise.all([
                        fs.promises.readFile(localPath),
                        fs.promises.stat(localPath)
                    ]);
                    const dimensions = sizeOf(fileBuffer);
                    metadata = {
                        common: { title: path.basename(localPath) },
                        format: {
                            container: dimensions.type,
                            width: dimensions.width,
                            height: dimensions.height,
                            size: stats.size,
                            isImage: true
                        }
                    };

                    // Try to get EXIF data from local file
                    try {
                        const exif = await exifr.parse(localPath, {
                            gps: true,
                            translateKeys: true,
                            translateValues: true
                        });
                        if (exif) {
                            if (exif.DateTimeOriginal) metadata.common.date = exifDateToWallClock(exif.DateTimeOriginal);
                            if (exif.latitude !== undefined) metadata.format.latitude = exif.latitude;
                            if (exif.longitude !== undefined) metadata.format.longitude = exif.longitude;
                            if (exif.Make) metadata.common.make = exif.Make;
                            if (exif.Model) metadata.common.model = exif.Model;
                            if (exif.Software) metadata.common.software = exif.Software;
                            if (exif.Orientation !== undefined) metadata.format.orientation = exif.Orientation;
                        }
                    } catch (e) {
                        console.warn(`[METADATA] EXIF parse failed for ${localPath}: ${e.message}`);
                    }
                } catch (e) {
                    metadata = { common: {}, format: {} };
                }
            } else {
                metadata = await mm.parseFile(localPath);
            }
        } else {
            throw new Error(`File not found or invalid URI: ${uri}`);
        }
    }
    return metadata;
}

app.get('/api/track-metadata', async (req, res) => {
    const { uri } = req.query;
    if (!uri) return res.status(400).json({ error: 'URI is required' });

    try {
        terminalLog(`[METADATA] Fetching for: ${uri}`);

        const metadata = await getTrackMetadata(uri);

        // Flatten and simplify metadata for the client
        const result = {
            common: {
                ...metadata.common,
                // Ensure date is included if it was found in EXIF
                date: metadata.common.date || metadata.common.year
            },
            format: {
                duration: metadata.format.duration,
                bitrate: metadata.format.bitrate,
                sampleRate: metadata.format.sampleRate,
                bitsPerSample: metadata.format.bitsPerSample,
                numberOfChannels: metadata.format.numberOfChannels,
                codec: metadata.format.codec,
                container: metadata.format.container,
                width: metadata.format.width,
                height: metadata.format.height,
                size: metadata.format.size,
                isImage: metadata.format.isImage,
                isVideo: metadata.format.isVideo,
                audioCodec: metadata.format.audioCodec,
                frameRate: metadata.format.frameRate,
                latitude: metadata.format.latitude,
                longitude: metadata.format.longitude,
                orientation: metadata.format.orientation
            },
            tags: settings.fileTags?.[mediaKey(uri)] || []
        };

        res.json(result);
    } catch (err) {
        terminalLog(`[METADATA] ERROR: ${err.message}`);
        res.status(500).json({ error: err.message });
    }
});

async function fetchLrcLibLyrics(artist, title, album, duration) {
    const params = new URLSearchParams({ artist_name: artist, track_name: title });
    if (album) params.set('album_name', album);
    if (duration) params.set('duration', String(Math.round(duration)));

    const response = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        headers: { 'User-Agent': `${settings.deviceName}/1.0 (${SERVER_UDN})`, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(10000)
    });

    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    if (!data.syncedLyrics && !data.plainLyrics) return null;
    return { synced: data.syncedLyrics || null, plain: data.plainLyrics || null };
}

app.get('/api/lyrics', async (req, res) => {
    const { artist, title, album, duration } = req.query;
    if (!artist || !title) return res.status(400).json({ error: 'artist and title are required' });

    const cached = getCachedLyrics(artist, title, album);
    if (cached) {
        if (!cached.found) return res.status(404).json({ error: 'No lyrics found' });
        return res.json({ synced: cached.synced, plain: cached.plain, source: 'cache' });
    }

    try {
        const result = await fetchLrcLibLyrics(artist, title, album, duration ? parseFloat(duration) : null);
        if (!result) {
            setCachedLyrics(artist, title, album, { found: false });
            return res.status(404).json({ error: 'No lyrics found' });
        }
        setCachedLyrics(artist, title, album, { synced: result.synced, plain: result.plain, found: true });
        res.json({ synced: result.synced, plain: result.plain, source: 'lrclib' });
    } catch (err) {
        console.error('[LYRICS] Fetch failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// ─── Automatic video lookup ─────────────────────────────────────────────────
// A per-track search.list costs 100 quota units (10k/day by default), so instead we work
// per artist: find their channel once (one search), then read its uploads playlist a page
// at a time (1 unit per 50 videos, plus 1 for their embeddable flags) only until the wanted
// track turns up. Every page is kept in the local database along with how far we got, so
// other tracks by that artist are matched for free and reading resumes where it stopped.
const YT_API = 'https://www.googleapis.com/youtube/v3';
const YT_MAX_UPLOADS = 1000;                // cap per channel (20 pages)
const YT_MAX_CHANNEL_SEARCHES_PER_DAY = 60; // 6000 of the 10k daily units, leaving headroom
let youtubeQuotaBlockedUntil = 0;

class YoutubeBudgetError extends Error { }

function youtubeApiError(err) {
    const reason = err.response?.data?.error?.errors?.[0]?.reason;
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' || reason === 'rateLimitExceeded') {
        youtubeQuotaBlockedUntil = Date.now() + 60 * 60 * 1000;
        console.warn('[YOUTUBE] API quota exhausted — automatic lookups paused for an hour');
        return new YoutubeBudgetError('YouTube quota exhausted');
    }
    return err;
}

const ytNorm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Reduces a video/track title to comparable words: drops bracketed bits, "official video"
// style noise and the artist's own name ("Artist - Song" → "song").
function ytCleanTitle(title, artist) {
    // Apostrophes (straight or curly) are removed rather than spaced, so "Don't" matches "Dont".
    let t = ytNorm(title).replace(/['’‘`´]/g, '').replace(/[([{][^)\]}]*[)\]}]/g, ' ');
    const a = ytNorm(artist).trim();
    if (a) t = t.split(a).join(' ');
    t = t.replace(/\b(official|music|lyric|lyrics|video|audio|hd|hq|4k|remastered|remaster|visualizer)\b/g, ' ');
    return t.replace(/[^a-z0-9]+/g, ' ').trim();
}

const YT_NOT_OFFICIAL_RE = /\b(lyrics?|audio|visuali[sz]er|live|cover|karaoke|remix|reaction|fan[- ]?made)\b/i;

function matchTrackToVideos(artist, title, videos) {
    const want = ytCleanTitle(title, artist);
    if (want.length < 2) return null;
    let best = null;
    for (const v of videos) {
        const got = ytCleanTitle(v.title, artist);
        let score;
        if (got === want) score = 0;
        else if (` ${got} `.includes(` ${want} `)) score = 1 + got.length / 1000; // title appears as whole words
        else continue;
        // Stills-with-audio, lyric videos, live cuts etc. lose ties to a real video, but still beat no match
        if (YT_NOT_OFFICIAL_RE.test(v.title || '')) score += 0.5;
        if (!best || score < best.score) best = { score, video: v };
    }
    return best ? best.video : null;
}

async function resolveArtistChannel(artist) {
    const known = getArtistChannel(artist);
    if (known) return known.found ? known.channelId : null;

    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    if (countChannelLookupsSince(startOfDay.getTime()) >= YT_MAX_CHANNEL_SEARCHES_PER_DAY) {
        throw new YoutubeBudgetError('Daily channel-search budget used up');
    }

    let items;
    try {
        const resp = await axios.get(`${YT_API}/search`, {
            params: { part: 'snippet', q: artist, type: 'channel', maxResults: 5, key: settings.youtubeApiKey },
            timeout: 10000
        });
        items = resp.data?.items || [];
    } catch (err) { throw youtubeApiError(err); }

    // Only trust a channel whose name contains the artist (or "ArtistVEVO" etc.) —
    // otherwise we'd attach fan channels or unrelated ones.
    const na = ytNorm(artist).replace(/[^a-z0-9]/g, '');
    // Auto-generated "Artist - Topic" channels only hold audio-only tracks (and usually just
    // some of the catalogue), never the official videos, so skip them; prefer an exact name.
    const candidates = items.filter(i => !/-\s*topic\s*$/i.test(i.snippet?.channelTitle || ''));
    const matches = candidates.filter(i => {
        const nc = ytNorm(i.snippet?.channelTitle).replace(/[^a-z0-9]/g, '');
        return na && nc && (nc.includes(na) || (nc.length >= 4 && na.includes(nc)));
    });
    const hit = matches.find(i => ytNorm(i.snippet?.channelTitle).replace(/[^a-z0-9]/g, '') === na) || matches[0];
    const channelId = hit?.id?.channelId || hit?.snippet?.channelId || null;
    setArtistChannel(artist, channelId, !!channelId);
    console.log(`[YOUTUBE] Channel for "${artist}": ${channelId ? hit.snippet.channelTitle : 'none found'}`);
    return channelId;
}

// Reads ONE more page (50) of the artist's uploads into the database, resuming from the
// stored page token, and returns the new videos. Marks the channel finished on the last page.
async function ingestNextUploadsPage(artist, channelId) {
    const state = getArtistChannel(artist);
    if (!state || state.uploadsDone) return [];
    if (getChannelVideos(channelId).length >= YT_MAX_UPLOADS) {
        setChannelProgress(artist, null, true);
        return [];
    }
    try {
        // A channel's uploads playlist id is its channel id with the "UC" prefix swapped
        // for "UU", which saves a channels.list call.
        const uploadsId = 'UU' + channelId.slice(2);
        const resp = await axios.get(`${YT_API}/playlistItems`, {
            params: { part: 'snippet', playlistId: uploadsId, maxResults: 50, pageToken: state.nextPageToken || undefined, key: settings.youtubeApiKey },
            timeout: 10000
        });
        const videos = [];
        for (const i of resp.data?.items || []) {
            const videoId = i.snippet?.resourceId?.videoId;
            if (videoId && i.snippet.title !== 'Private video' && i.snippet.title !== 'Deleted video') {
                videos.push({ videoId, title: i.snippet.title, embeddable: false });
            }
        }

        // Embeddable flag (iframe vs. yt-dlp fallback) — best effort, 1 unit for the page.
        if (videos.length) {
            try {
                const st = await axios.get(`${YT_API}/videos`, {
                    params: { part: 'status', id: videos.map(v => v.videoId).join(','), key: settings.youtubeApiKey },
                    timeout: 10000
                });
                const status = new Map((st.data?.items || []).map(v => [v.id, !!v.status?.embeddable]));
                for (const v of videos) v.embeddable = status.get(v.videoId) ?? false;
            } catch (err) {
                if (youtubeApiError(err) instanceof YoutubeBudgetError) throw err;
            }
        }
        saveChannelVideos(channelId, videos);
        const next = resp.data?.nextPageToken || null;
        setChannelProgress(artist, next, !next);
        console.log(`[YOUTUBE] Stored ${videos.length} uploads for ${artist}${next ? '' : ' (all read)'}`);
        return videos;
    } catch (err) {
        // A channel with no uploads playlist (404) has nothing to read.
        if (err.response?.status === 404) { setChannelProgress(artist, null, true); return []; }
        throw err instanceof YoutubeBudgetError ? err : youtubeApiError(err);
    }
}

// Looks a track up without touching the API: the per-track cache first, then whatever
// uploads of the artist's channel are already stored. A miss is only final ("none") once
// the channel's uploads have been read to the end (or the artist has no channel).
function lookupTrackInDb(artist, title) {
    const cached = getCachedYoutubeVideo(artist, title);
    // A weak match (live/audio/lyric cut) found before the channel was fully read isn't final:
    // the real video may be on a page not stored yet, so re-evaluate instead of trusting it.
    const chan = cached && cached.found && !cached.official ? getArtistChannel(artist) : null;
    const weakAndChannelOpen = !!chan && chan.found && !chan.uploadsDone && !!settings.youtubeApiKey;
    if (cached && !weakAndChannelOpen) {
        return cached.found && cached.videoId
            ? { status: 'found', videoId: cached.videoId, embeddable: cached.embeddable, official: cached.official }
            : { status: 'none' };
    }
    const channel = getArtistChannel(artist);
    if (!channel) return { status: 'unsearched' };
    // With no artist channel, or once its uploads are exhausted, the last resort is a
    // whole-of-YouTube search for an "official video" (see searchTrackOnline). It's only
    // final ("none") once that has been tried, or if there's no API key to do it with.
    if (!channel.found) return settings.youtubeApiKey ? { status: 'unsearched' } : { status: 'none' };
    const match = matchTrackToVideos(artist, title, getChannelVideos(channel.channelId));
    if (match) {
        // Matched from the artist's own channel, and not a lyric/audio/live/etc. upload
        const official = YT_NOT_OFFICIAL_RE.test(match.title || '') ? 0 : 2;
        // Weak match (live/audio/lyric cut): hold it back until a better one has been looked for —
        // the rest of the channel's uploads, then an "official video" on another channel. The
        // weak match is only saved by searchTrackOnline once that has been tried.
        if (!official && settings.youtubeApiKey) return { status: 'unsearched' };
        setCachedYoutubeVideo(artist, title, { videoId: match.videoId, embeddable: match.embeddable, found: true, official });
        return { status: 'found', videoId: match.videoId, embeddable: match.embeddable, official };
    }
    if (channel.uploadsDone && !settings.youtubeApiKey) {
        setCachedYoutubeVideo(artist, title, { found: false });
        return { status: 'none' };
    }
    return { status: 'unsearched' };
}

// Searches the API for a track: resolves the artist's channel (once), then pages through
// their uploads until the track turns up or the list runs out. Every page read is stored, so
// later tracks by the same artist are usually answered from the database alone.
async function searchTrackOnline(artist, title) {
    const channelId = await resolveArtistChannel(artist);
    if (channelId) {
        for (;;) {
            const res = lookupTrackInDb(artist, title);
            if (res.status !== 'unsearched') return res;
            if (getArtistChannel(artist)?.uploadsDone) break;
            await ingestNextUploadsPage(artist, channelId);
        }
    }
    const weak = channelId ? matchTrackToVideos(artist, title, getChannelVideos(channelId)) : null;
    return fallbackOfficialVideoSearch(artist, title, weak);
}

// Last resort when the artist's own channel has no match: search all of YouTube and accept a
// result only if it's titled as an "official video" and is the right song. Marked half-star.
// A search costs 100 quota units, so it has its own daily cap; running out (or a quota
// error) leaves the track unsearched so it's retried later. The outcome is cached either way.
const YT_MAX_FALLBACK_SEARCHES_PER_DAY = 30;
const YT_OFFICIAL_VIDEO_RE = /\bofficial\s+(music\s+)?video\b/i;

async function fallbackOfficialVideoSearch(artist, title, weak = null) {
    let candidates = getCachedYoutubeCandidates(artist, title);
    if (!candidates) {
        const today = new Date().toISOString().slice(0, 10);
        const used = getSetting('ytFallbackSearches', {}) || {};
        const count = used.day === today ? used.count : 0;
        if (count >= YT_MAX_FALLBACK_SEARCHES_PER_DAY) throw new YoutubeBudgetError('Daily fallback-search budget used up');
        try {
            candidates = await fetchYoutubeCandidates(artist, title);
        } catch (err) { throw youtubeApiError(err); }
        setSetting('ytFallbackSearches', { day: today, count: count + 1 });
    }
    const eligible = candidates.filter(c => YT_OFFICIAL_VIDEO_RE.test(c.title || '') && !YT_NOT_OFFICIAL_RE.test(c.title || ''));
    const match = matchTrackToVideos(artist, title, eligible);
    if (!match) {
        // No official video elsewhere: settle for the artist channel's weak (live/audio/lyric) match, unstarred
        if (weak) {
            setCachedYoutubeVideo(artist, title, { videoId: weak.videoId, embeddable: weak.embeddable, found: true, official: 0 });
            return { status: 'found', videoId: weak.videoId, embeddable: weak.embeddable, official: 0 };
        }
        setCachedYoutubeVideo(artist, title, { found: false });
        return { status: 'none' };
    }
    setCachedYoutubeVideo(artist, title, { videoId: match.videoId, embeddable: match.embeddable !== false, found: true, official: 1 });
    console.log(`[YOUTUBE] Fallback: "${artist} - ${title}" -> ${match.title} (${match.channel})`);
    return { status: 'found', videoId: match.videoId, embeddable: match.embeddable !== false, official: 1 };
}

// Searches for the same artist run one at a time so tracks share each page instead of
// racing to read the same ones.
const youtubeArtistQueues = new Map();
function queueArtistSearch(artist, title) {
    const key = artist.trim().toLowerCase();
    const prev = youtubeArtistQueues.get(key) || Promise.resolve();
    const job = prev.catch(() => { }).then(() => searchTrackOnline(artist, title));
    const tail = job.catch(() => { });
    youtubeArtistQueues.set(key, tail);
    tail.then(() => { if (youtubeArtistQueues.get(key) === tail) youtubeArtistQueues.delete(key); });
    return job;
}

// ?search=1 is the online pass; without it only the local database is consulted.
// Response: { status: 'found' | 'unsearched' | 'none', videoId?, embeddable?, canSearch, ytDlpAvailable }
app.get('/api/youtube/video', async (req, res) => {
    const { artist, title } = req.query;
    if (!artist || !title) return res.status(400).json({ error: 'artist and title are required' });

    const canSearch = !!settings.youtubeApiKey && Date.now() >= youtubeQuotaBlockedUntil;
    const reply = r => res.json({ ...r, canSearch, ytDlpAvailable: !ytDlpUnavailable });

    let result = lookupTrackInDb(artist, title);
    if (result.status === 'unsearched' && req.query.search === '1' && canSearch) {
        try {
            result = await queueArtistSearch(artist, title);
        } catch (err) {
            // Budget/quota problems and API errors aren't cached, so the track is retried later.
            if (!(err instanceof YoutubeBudgetError)) console.error('[YOUTUBE] Automatic lookup failed:', err.response?.data?.error?.message || err.message);
        }
    }
    reply(result);
});

// Stores the video the user picked for a track in the local database.
app.post('/api/youtube/select', express.json(), (req, res) => {
    const { artist, title, videoId, embeddable, channel, videoTitle } = req.body || {};
    if (!title || typeof videoId !== 'string' || !/^[\w-]{6,20}$/.test(videoId)) {
        return res.status(400).json({ error: 'title and a valid videoId are required' });
    }
    const na = ytNorm(artist).replace(/[^a-z0-9]/g, '');
    const nc = ytNorm(channel).replace(/[^a-z0-9]/g, '');
    const ownChannel = !!na && !!nc && !/-\s*topic\s*$/i.test(channel || '') && (nc.includes(na) || (nc.length >= 4 && na.includes(nc)));
    const official = ownChannel && !YT_NOT_OFFICIAL_RE.test(videoTitle || '') ? 2 : 1;
    setCachedYoutubeVideo(artist || '', title, { videoId, embeddable: embeddable !== false, found: true, official }); // hand-picked: full star only if it's the artist's own channel and not a lyric/audio/live cut, else half
    res.json({ success: true });
});

// Voice fallback: "play <song> by <artist>" that isn't in the library is looked up on YouTube.
// Only a very good match is returned: the video title must contain the whole song title and
// the artist must appear in the video title or its channel name. One search per reading at
// most, cached, and counted against its own daily budget - someone asked for this, so the
// background fallback search using up its allowance mustn't block it.
const YT_MAX_VOICE_SEARCHES_PER_DAY = 10;

app.get('/api/voice/youtube', async (req, res) => {
    const q = String(req.query.q || '');
    const reply = r => res.json({ ...r, ytDlpAvailable: !ytDlpUnavailable });
    const squash = s => ytNorm(s).replace(/[^a-z0-9]/g, '');
    let reason = null; // why no search could be made, shown to the user

    for (const { title, artist } of voiceSongRequests(q).slice(0, 2)) {
        const known = lookupTrackInDb(artist, title);
        if (known.status === 'found') {
            console.log(`[VOICE] "${q}" -> YouTube (cached) ${known.videoId}`);
            return reply({ found: true, videoId: known.videoId, embeddable: known.embeddable, label: `${title} by ${artist}` });
        }

        let candidates = getCachedYoutubeCandidates(artist, title);
        if (!candidates) {
            if (!settings.youtubeApiKey) { reason = 'no YouTube API key is set'; break; }
            if (Date.now() < youtubeQuotaBlockedUntil) { reason = 'the YouTube quota is used up for now'; break; }
            const today = new Date().toISOString().slice(0, 10);
            const used = getSetting('ytVoiceSearches', {}) || {};
            const count = used.day === today ? used.count : 0;
            if (count >= YT_MAX_VOICE_SEARCHES_PER_DAY) { reason = `the ${YT_MAX_VOICE_SEARCHES_PER_DAY} YouTube searches allowed per day are used up`; break; }
            try {
                candidates = await fetchYoutubeCandidates(artist, title);
            } catch (err) {
                youtubeApiError(err);
                reason = 'the YouTube search failed';
                console.error('[VOICE] YouTube search failed:', err.response?.data?.error?.message || err.message);
                break;
            }
            setSetting('ytVoiceSearches', { day: today, count: count + 1 });
        }

        const na = squash(artist);
        const byArtist = candidates.filter(c => {
            const nt = squash(c.title), nc = squash(c.channel);
            return na.length >= 2 && (nt.includes(na) || nc.includes(na) || (nc.length >= 4 && na.includes(nc)));
        });
        const match = matchTrackToVideos(artist, title, byArtist);
        if (match) {
            console.log(`[VOICE] "${q}" -> YouTube ${match.videoId}: ${match.title} (${match.channel})`);
            return reply({ found: true, videoId: match.videoId, embeddable: match.embeddable !== false, label: match.title });
        }
    }
    console.log(`[VOICE] "${q}" -> no YouTube match${reason ? ` (${reason})` : ''}`);
    reply({ found: false, reason });
});

// Finds the English Wikipedia article for an album. The search is free-text, so a hit is only
// accepted when its short description says it is an album-type release by this artist.
app.get('/api/wikipedia/album', async (req, res) => {
    const artist = (req.query.artist || '').toString().trim();
    const album = (req.query.album || '').toString().replace(/\s*[(\[][^)\]]*[)\]]/g, '').trim();
    if (!album) return res.status(400).json({ error: 'album is required' });

    const norm = s => ytNorm(s).replace(/[^a-z0-9]/g, '');
    try {
        const resp = await axios.get('https://en.wikipedia.org/w/api.php', {
            params: {
                action: 'query', format: 'json', generator: 'search', gsrlimit: 8,
                gsrsearch: `"${album}" ${artist} album`.trim(),
                prop: 'description', origin: '*'
            },
            headers: { 'User-Agent': 'AMMUI/1.0 (https://github.com/abbeytekmd/ammui)' },
            timeout: 10000
        });
        const pages = Object.values(resp.data?.query?.pages || {}).sort((a, b) => a.index - b.index);
        const na = norm(artist), nalb = norm(album);
        const hit = pages.find(p => {
            const desc = norm(p.description);
            const isAlbum = /(album|ep|soundtrack|mixtape|compilation|single)/i.test(p.description || '');
            return isAlbum && norm(p.title).includes(nalb) && (!na || desc.includes(na));
        });
        if (!hit) return res.json({ found: false });
        const slug = encodeURIComponent(hit.title.replace(/ /g, '_'));
        res.json({ found: true, title: hit.title, description: hit.description || '', url: `https://en.wikipedia.org/wiki/${slug}`, embedUrl: `https://en.wikipedia.org/wiki/${slug}?useskin=minerva` }); // the compact skin suits a modal
    } catch (err) {
        console.error('[WIKIPEDIA] Lookup failed:', err.message);
        res.status(502).json({ error: 'Wikipedia lookup failed: ' + err.message });
    }
});

// Returns several search results for a track so the user can pick which video to play.
// Cached forever like the single-result lookup (a search costs 100 quota units).
app.get('/api/youtube/candidates', async (req, res) => {
    const { artist, title } = req.query;
    if (!title) return res.status(400).json({ error: 'title is required' });

    const cached = getCachedYoutubeCandidates(artist, title);
    if (cached) return res.json({ candidates: cached, ytDlpAvailable: !ytDlpUnavailable });

    if (!settings.youtubeApiKey) {
        return res.status(400).json({ error: 'Add a YouTube API key in Settings → Integrations first.' });
    }

    try {
        const candidates = await fetchYoutubeCandidates(artist, title);
        res.json({ candidates, ytDlpAvailable: !ytDlpUnavailable });
    } catch (err) {
        const reason = err.response?.data?.error?.message || err.message;
        console.error('[YOUTUBE] Candidate search failed:', reason);
        res.status(502).json({ error: `YouTube search failed: ${reason}` });
    }
});

// Runs and caches a YouTube search for a track (several results with channel and embeddable
// info). Costs 100 quota units. Throws the raw axios error on failure.
async function fetchYoutubeCandidates(artist, title) {
    {
        const searchResp = await axios.get('https://www.googleapis.com/youtube/v3/search', {
            params: {
                part: 'snippet',
                q: `${artist || ''} ${title}`.trim(),
                type: 'video',
                videoCategoryId: 10,
                maxResults: 6,
                key: settings.youtubeApiKey
            },
            timeout: 10000
        });
        // search.list returns HTML-escaped titles; the client renders them as text.
        const unescape = s => (s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        const candidates = (searchResp.data?.items || [])
            .filter(i => i.id?.videoId)
            .map(i => ({
                videoId: i.id.videoId,
                title: unescape(i.snippet?.title),
                channel: unescape(i.snippet?.channelTitle),
                thumbnail: i.snippet?.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${i.id.videoId}/mqdefault.jpg`
            }));

        // Best-effort embeddable check (iframe vs. yt-dlp fallback), one batched call for all.
        try {
            const statusResp = await axios.get('https://www.googleapis.com/youtube/v3/videos', {
                params: { part: 'status', id: candidates.map(c => c.videoId).join(','), key: settings.youtubeApiKey },
                timeout: 10000
            });
            const status = new Map((statusResp.data?.items || []).map(v => [v.id, !!v.status?.embeddable]));
            for (const c of candidates) c.embeddable = status.get(c.videoId) ?? false;
        } catch (err) {
            for (const c of candidates) c.embeddable = false;
        }

        if (candidates.length) setCachedYoutubeCandidates(artist, title, candidates);
        return candidates;
    }
}

// Streams a YouTube video's actual media (via yt-dlp) straight through to the response,
// with no server-side caching — each request re-invokes yt-dlp. This is only needed for
// videos the embed player refuses: embedding is a YouTube
// player restriction, not a restriction on the underlying stream, so extracting it with
// yt-dlp and playing it through our own <video> element sidesteps the block entirely.
// YouTube has largely retired pre-combined video+audio files, so most videos only offer
// separate video-only and audio-only streams that need merging — bestvideo+bestaudio asks
// yt-dlp to grab both and mux them with ffmpeg (falling back to a single combined format
// on the rare video that still has one). yt-dlp's stdout is a forward-only Matroska stream,
// which we then pass through our own ffmpeg to copy the video and re-encode the audio to
// AAC in fragmented mp4: YouTube's Opus-in-Matroska live stream could make the browser drop
// the audio track mid-playback while video carried on.
// The video is copied, not re-encoded, so its codec must be one every browser can decode:
// plain "bestvideo" is usually AV1 or VP9, which many browsers/tablets (Edge without the
// AV1 extension, iPads) can't play — the audio then plays over a black picture. H.264
// (avc1) plays everywhere and YouTube offers it up to 1080p; fall back if it's missing.
const YOUTUBE_STREAM_FORMAT = 'bestvideo[vcodec^=avc1]+bestaudio/best[vcodec^=avc1]/bestvideo+bestaudio/best';

app.get('/api/youtube/stream/:videoId', (req, res) => {
    const { videoId } = req.params;
    if (!/^[\w-]{6,20}$/.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
    if (ytDlpUnavailable) return res.status(503).json({ error: 'yt-dlp is not installed on the server.' });
    if (ffmpegUnavailable) return res.status(503).json({ error: 'ffmpeg is not installed on the server.' });

    const url = `https://www.youtube.com/watch?v=${videoId}`;

    const ytdlp = spawn('yt-dlp', [
        '-f', YOUTUBE_STREAM_FORMAT,
        '--merge-output-format', 'mkv',
        '-o', '-',
        '--no-playlist',
        '--no-part',
        '--quiet',
        '--no-warnings',
        // Chunked requests dodge YouTube's throttling/expiry of long single connections.
        '--http-chunk-size', '10M',
        '--retries', 'infinite',
        '--fragment-retries', 'infinite',
        url
    ], { windowsHide: true });
    const ffmpeg = spawn('ffmpeg', [
        '-loglevel', 'error',
        '-i', 'pipe:0',
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        '-f', 'mp4',
        'pipe:1'
    ], { windowsHide: true });

    res.setHeader('Content-Type', 'video/mp4');
    ytdlp.stdout.pipe(ffmpeg.stdin);
    // Once the browser's buffer is full, a plain pipe applies backpressure all the way
    // back to yt-dlp/ffmpeg, which stalls their YouTube connections until they time out —
    // playback then freezes a couple of minutes in. A big intermediate buffer lets yt-dlp
    // keep downloading ahead of playback instead of blocking on the client.
    const buffer = new PassThrough({ highWaterMark: 256 * 1024 * 1024 });
    ffmpeg.stdout.pipe(buffer).pipe(res);

    const killAll = () => {
        if (!ytdlp.killed) ytdlp.kill('SIGKILL');
        if (!ffmpeg.killed) ffmpeg.kill('SIGKILL');
    };
    res.on('close', () => buffer.destroy());

    let ytdlpErr = '', ffmpegErr = '';
    ytdlp.stderr.on('data', d => { ytdlpErr += d.toString(); });
    ffmpeg.stderr.on('data', d => { ffmpegErr += d.toString(); });
    // ffmpeg closing its stdin early (e.g. client left) shouldn't crash the process.
    ffmpeg.stdin.on('error', () => {});

    const fail = (what, err) => {
        console.error(`[YOUTUBE STREAM] Failed to start ${what}:`, err.message);
        if (!res.headersSent) res.status(500).json({ error: `Failed to start ${what}` });
        killAll();
    };
    ytdlp.on('error', err => fail('yt-dlp', err));
    ffmpeg.on('error', err => fail('ffmpeg', err));

    ytdlp.on('close', code => {
        if (code !== 0 && code !== null) {
            console.warn(`[YOUTUBE STREAM] yt-dlp exited ${code} for ${videoId}: ${ytdlpErr.trim().slice(-300)}`);
        }
    });
    ffmpeg.on('close', code => {
        if (code !== 0 && code !== null) {
            console.warn(`[YOUTUBE STREAM] ffmpeg exited ${code} for ${videoId}: ${ffmpegErr.trim().slice(-300)}`);
        }
        killAll();
        // If headers were already sent, the pipe already ended the response when ffmpeg's
        // stdout closed — nothing left to do here but report a clean failure.
        if (!res.headersSent) res.status(502).json({ error: 'Failed to fetch the video' });
    });

    // Client disconnected (closed the modal, seeked away) — stop the download immediately
    // rather than letting yt-dlp keep pulling a stream nobody's reading.
    req.on('close', killAll);
});

app.post('/api/file-tags', (req, res) => {
    const { uri, tags } = req.body;
    if (!uri) return res.status(400).json({ error: 'URI is required' });
    if (!Array.isArray(tags)) return res.status(400).json({ error: 'Tags must be an array' });

    setFileTags(uri, tags);
    settings.fileTags[mediaKey(uri)] = tags;
    terminalLog(`[TAGS] Updated tags for ${uri}: ${tags.join(', ')}`);
    res.json({ success: true });
});

app.get('/api/tags', (req, res) => {
    // ?kind=music or photo narrows them; `people` (lower-cased) says which tags are people's names
    res.json({ tags: getAllTags(req.query.kind), people: getPeopleTagNames() });
});

// For Settings → Tags: { tags: [{ tag, files, music, photos }], people: [lower-cased names] }
app.get('/api/tags/usage', (req, res) => {
    res.json({ tags: getTagUsage().filter(t => t.tag !== 'fav'), people: getPeopleTagNames() });
});

// { from, to }: renames a tag on every file (and the person, if it's someone face tagging knows)
app.post('/api/tags/rename', express.json(), (req, res) => {
    const from = String(req.body?.from || '');
    const to = String(req.body?.to || '').trim();
    if (!from || !to) return res.status(400).json({ error: 'Give the tag and its new name' });
    if (to.length > 100) return res.status(400).json({ error: 'Tags must be up to 100 characters' });
    if (from === 'fav' || to === 'fav') return res.status(400).json({ error: '"fav" is the favourite heart and can\'t be renamed' });
    const files = renameTag(from, to);
    settings.fileTags = getAllFileTags();
    renamePeerShareTag(from, to);
    terminalLog(`[TAGS] Renamed "${from}" to "${to}" on ${files} file(s)`);
    res.json({ success: true, files });
});

// { tag }: takes a tag off every file
app.post('/api/tags/delete', express.json(), (req, res) => {
    const tag = String(req.body?.tag || '');
    if (!tag || tag === 'fav') return res.status(400).json({ error: 'Give a tag to delete' });
    const files = deleteTag(tag);
    settings.fileTags = getAllFileTags();
    renamePeerShareTag(tag, null);
    terminalLog(`[TAGS] Deleted "${tag}" from ${files} file(s)`);
    res.json({ success: true, files });
});

// { id, add: [tags], remove: [tags] }: adds tags to (or removes them from) every music file in a
// folder of the library, and every folder inside it. Files already as asked are left alone.
app.post('/api/local/folder-file-tags', express.json(), async (req, res) => {
    const clean = list => [...new Set((Array.isArray(list) ? list : []).map(t => String(t).trim()).filter(Boolean))];
    const add = clean(req.body?.add), remove = clean(req.body?.remove);
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id is required' });
    if (!add.length && !remove.length) return res.status(400).json({ error: 'Give a tag to add or remove' });
    if ([...add, ...remove].some(t => t.length > 100)) return res.status(400).json({ error: 'Tags must be up to 100 characters' });

    try {
        const localDir = path.join(__dirname, 'local');
        const folderPath = path.resolve(localDir, path.normalize(String(id)).replace(/^(\.\.(\/|\\|$))+/, ''));
        if (!folderPath.startsWith(localDir + path.sep)) return res.status(403).json({ error: 'Access denied' });
        if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return res.status(404).json({ error: 'Folder not found' });

        let files = 0, changed = 0;
        for await (const filePath of walkByExt(folderPath, AUDIO_EXTS)) {
            files++;
            const key = localMediaKey(path.relative(localDir, filePath).split(path.sep).join('/'));
            const before = settings.fileTags[key] || [];
            const after = [...new Set([...before.filter(t => !remove.includes(t)), ...add])];
            if (after.length === before.length && after.every(t => before.includes(t))) continue;
            setFileTags(key, after);
            if (after.length) settings.fileTags[key] = after;
            else delete settings.fileTags[key];
            changed++;
        }

        const what = [add.length ? `added ${add.join(', ')}` : '', remove.length ? `removed ${remove.join(', ')}` : ''].filter(Boolean).join('; ');
        terminalLog(`[TAGS] Folder "${id}": ${what} on ${changed} of ${files} music files`);
        res.json({ success: true, files, changed });
    } catch (err) {
        console.error('[TAGS] Folder tagging failed:', err);
        res.status(500).json({ error: err.message });
    }
});

// ─── Face tagging ─────────────────────────────────────────────────────────────
// The browser does the face finding and matching (see the Tag Faces dialog); the server keeps the
// people it has been taught, each photo's faces so a folder isn't scanned twice, and the tags.

const isFaceDescriptor = d => Array.isArray(d) && d.length === 128 && d.every(n => typeof n === 'number' && Number.isFinite(n));

// The photos in a library folder and the folders inside it: [{ path, key, stamp, faces }], where
// `faces` is what's cached for the photo as it is now, or null if it needs scanning.
app.get('/api/local/face-photos', async (req, res) => {
    const localDir = path.join(__dirname, 'local');
    const folderPath = path.resolve(localDir, path.normalize(String(req.query.id || '')).replace(/^(\.\.(\/|\\|$))+/, ''));
    if (!folderPath.startsWith(localDir + path.sep)) return res.status(403).json({ error: 'Access denied' });
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return res.status(404).json({ error: 'Folder not found' });
    try {
        const photos = [];
        for await (const filePath of walkImages(folderPath)) {
            const stat = await fs.promises.stat(filePath).catch(() => null);
            if (!stat) continue;
            const rel = path.relative(localDir, filePath).split(path.sep).join('/');
            const key = localMediaKey(rel);
            const stamp = `${Math.round(stat.mtimeMs)}|${stat.size}`;
            photos.push({ path: rel, key, stamp, faces: getFaceScan(key, stamp) });
        }
        photos.sort((a, b) => a.path.localeCompare(b.path));
        res.json({ photos });
    } catch (err) {
        console.error('[FACES] Listing photos failed:', err);
        res.status(500).json({ error: err.message });
    }
});

// { items: [{ key, stamp, faces: [{ box: [x, y, w, h], ar, descriptor }] }] }: caches what the browser found.
app.post('/api/faces/scans', express.json({ limit: '5mb' }), (req, res) => {
    const items = (Array.isArray(req.body?.items) ? req.body.items : []).filter(i =>
        typeof i?.key === 'string' && typeof i.stamp === 'string' && Array.isArray(i.faces) && i.faces.every(f => isFaceDescriptor(f?.descriptor)));
    setFaceScans(items.map(i => ({ uri: i.key, stamp: i.stamp, faces: i.faces })));
    res.json({ success: true, saved: items.length });
});

// { people: [{ id, name, samples }], samples: [{ id, personId, name, descriptor }] }
app.get('/api/faces/people', (req, res) => {
    res.json({ people: getFacePeople(), samples: getFaceSamples() });
});

// { name, samples: [{ descriptor, source }] }: teaches it a person from some of their faces.
app.post('/api/faces/people', express.json({ limit: '2mb' }), (req, res) => {
    const name = String(req.body?.name || '').trim();
    const samples = (Array.isArray(req.body?.samples) ? req.body.samples : []).filter(s => isFaceDescriptor(s?.descriptor)).slice(0, 50);
    if (!name) return res.status(400).json({ error: 'A name is required' });
    if (name.length > 100) return res.status(400).json({ error: 'Names must be up to 100 characters' });
    // No faces at all just adds the person (from the slideshow's people bar), for faces to be given later
    if (!samples.length && req.body?.samples?.length) return res.status(400).json({ error: 'No faces given' });
    const { person, sampleIds } = addFaceSamples(name, samples);
    terminalLog(samples.length
        ? `[FACES] Learned ${samples.length} face${samples.length === 1 ? '' : 's'} of "${person.name}" (${person.samples} in all)`
        : `[FACES] Added "${person.name}"`);
    res.json({ person, sampleIds });
});

// Takes back a face a person was taught from (when it's dragged off them again).
app.delete('/api/faces/samples/:id', (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Bad id' });
    deleteFaceSample(id);
    res.json({ success: true });
});

app.delete('/api/faces/people/:id', (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Bad id' });
    deleteFacePerson(id);
    res.json({ success: true });
});

// ─── Duplicate photos ─────────────────────────────────────────────────────────
// Each photo gets a fingerprint: a "difference hash" of a 9x8 grey shrink of it (64 bits, one for
// each pair of neighbouring pixels: is the right one brighter?), which stays the same when a photo
// is resized or re-saved, plus its pixel size. Photos that might be exact copies (same file size
// and fingerprint) also get a SHA-1 of their bytes. Cached against each file's stamp, so a folder
// is only worked out once. The browser compares them (see duplicates.js).

function photoFingerprint(srcPath) {
    return new Promise((resolve, reject) => {
        const proc = spawn('ffmpeg', [
            '-hide_banner', '-i', srcPath, '-frames:v', '1',
            '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-',
        ], { windowsHide: true });
        const chunks = [];
        let stderr = '';
        proc.stdout.on('data', d => chunks.push(d));
        proc.stderr.on('data', d => { if (stderr.length < 20000) stderr += d.toString(); });
        proc.on('error', err => {
            if (err.code === 'ENOENT') ffmpegUnavailable = true;
            reject(err);
        });
        proc.on('close', code => {
            const px = Buffer.concat(chunks);
            if (code !== 0 || px.length < 72) return reject(new Error(`ffmpeg exited ${code}`));
            let dhash = '';
            for (let row = 0; row < 8; row++) {
                let byte = 0;
                for (let col = 0; col < 8; col++) byte = (byte << 1) | (px[row * 9 + col] < px[row * 9 + col + 1] ? 1 : 0);
                dhash += byte.toString(16).padStart(2, '0');
            }
            const size = stderr.match(/Video:.*?(\d{2,5})x(\d{2,5})/);   // the source's stream comes first
            resolve({ dhash, w: size ? Number(size[1]) : 0, h: size ? Number(size[2]) : 0 });
        });
    });
}

function fileSha1(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha1');
        fs.createReadStream(filePath).on('error', reject).on('data', d => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
    });
}

function localLibraryPath(rel) {
    const localDir = path.join(__dirname, 'local');
    const full = path.resolve(localDir, path.normalize(String(rel || '')).replace(/^(\.\.(\/|\\|$))+/, ''));
    return full.startsWith(localDir + path.sep) ? full : null;
}

// The photos in a library folder and the folders inside it: [{ path, key, stamp, size, hash }],
// where `hash` is { dhash, w, h, sha1 } as cached for the photo as it is now, or null.
app.get('/api/local/photo-hashes', async (req, res) => {
    const localDir = path.join(__dirname, 'local');
    const folderPath = localLibraryPath(req.query.id);
    if (!folderPath) return res.status(403).json({ error: 'Access denied' });
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return res.status(404).json({ error: 'Folder not found' });
    try {
        const photos = [];
        for await (const filePath of walkImages(folderPath)) {
            const stat = await fs.promises.stat(filePath).catch(() => null);
            if (!stat) continue;
            const rel = path.relative(localDir, filePath).split(path.sep).join('/');
            const key = localMediaKey(rel);
            const stamp = `${Math.round(stat.mtimeMs)}|${stat.size}`;
            photos.push({ path: rel, key, stamp, size: stat.size, mtime: Math.round(stat.mtimeMs), hash: getPhotoHash(key, stamp) });
        }
        photos.sort((a, b) => a.path.localeCompare(b.path));
        res.json({ photos, ffmpeg: !ffmpegUnavailable });
    } catch (err) {
        console.error('[DUPES] Listing photos failed:', err);
        res.status(500).json({ error: err.message });
    }
});

// { items: [{ path, sha1: true|false }] } -> { items: [{ path, stamp, hash }] }: works out (and
// caches) the fingerprint of each photo that hasn't one, and its SHA-1 where asked.
app.post('/api/local/photo-hashes', express.json({ limit: '2mb' }), async (req, res) => {
    const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 100);
    const out = await Promise.all(items.map(async item => {
        const filePath = localLibraryPath(item?.path);
        if (!filePath) return { path: item?.path, error: 'Access denied' };
        try {
            const stat = await fs.promises.stat(filePath);
            const key = localMediaKey(String(item.path));
            const stamp = `${Math.round(stat.mtimeMs)}|${stat.size}`;
            const hash = getPhotoHash(key, stamp) || { dhash: null, w: 0, h: 0, sha1: null };
            if (hash.dhash == null) {
                try { Object.assign(hash, await runThumbTask(() => photoFingerprint(filePath))); }
                catch { hash.dhash = ''; }   // unreadable: it can still be an exact copy
            }
            if (item.sha1 && !hash.sha1) hash.sha1 = await fileSha1(filePath);
            setPhotoHash(key, stamp, hash);
            return { path: item.path, stamp, hash };
        } catch (err) {
            return { path: item.path, error: err.message };
        }
    }));
    res.json({ items: out });
});

// { items: [{ key, add: [tags] }] }: adds tags to photos, keeping the ones they already have.
app.post('/api/local/photo-tags', express.json({ limit: '5mb' }), (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    let changed = 0;
    for (const { key, add } of items) {
        if (typeof key !== 'string' || !splitMediaKey(key)?.isLocal || !Array.isArray(add)) continue;
        const tags = add.map(t => String(t).trim()).filter(t => t && t.length <= 100);
        const before = settings.fileTags[key] || [];
        const after = [...new Set([...before, ...tags])];
        if (after.length === before.length) continue;
        setFileTags(key, after);
        settings.fileTags[key] = after;
        changed++;
    }
    terminalLog(`[FACES] Tagged ${changed} of ${items.length} photos`);
    res.json({ success: true, photos: items.length, changed });
});


app.get('/api/local/va-candidates', async (req, res) => {
    const { albumTitle } = req.query;
    if (!albumTitle) return res.status(400).json({ error: 'Album title required' });

    const localDir = path.join(__dirname, 'local');
    const results = [];

    async function scan(dir, artistFolder) {
        try {
            const entries = await fs.promises.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    if (entry.name.toLowerCase() === albumTitle.toLowerCase()) {
                        // Found an album folder, get its tracks
                        try {
                            const trackEntries = await fs.promises.readdir(fullPath, { withFileTypes: true });
                            for (const t of trackEntries) {
                                if (t.isFile() && t.name.match(/\.(mp3|flac|wav|m4a|aac|ogg|alac)$/i)) {
                                    results.push({
                                        title: t.name,
                                        artistFolder: artistFolder,
                                        folderId: fullPath.replace(localDir, '').replace(/\\/g, '/').replace(/^\//, '')
                                    });
                                }
                            }
                        } catch (e) {
                            console.warn(`[VA Candidates] Error reading album folder ${fullPath}: ${e.message}`);
                        }
                    } else {
                        // Keep searching deeper
                        await scan(fullPath, entry.name);
                    }
                }
            }
        } catch (e) {
            console.warn(`[VA Candidates] Error reading dir ${dir}: ${e.message}`);
        }
    }

    try {
        await scan(localDir, 'Root');
        res.json({ tracks: results });
    } catch (e) {
        console.error('[VA Candidates] Scan error:', e);
        res.status(500).json({ error: e.message });
    }
});

// Moves a single local audio file into <base>/<Artist>/<Album>/<file> per its embedded tags,
// where <base> is assumed to be three levels up (.../Base/Artist/Album/File). Shared by the
// single-file and whole-folder "move to tag location" endpoints below.
// OS-generated files that never count as real content when deciding whether a folder is leftover.
const JUNK_FILES = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);

// True when dir (recursively) contains nothing but cover art / OS junk — i.e. every track
// has been moved out and what's left is safe to throw away. An empty dir also qualifies.
async function isLeftoverCoverArtDir(dir) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.isDirectory()) {
            if (!await isLeftoverCoverArtDir(path.join(dir, entry.name))) return false;
        } else {
            const name = entry.name.toLowerCase();
            if (!IMAGE_EXTS.has(path.extname(name)) && !JUNK_FILES.has(name)) return false;
        }
    }
    return true;
}

// Walks upward from startDir, removing directories left empty by a move (or holding only
// leftover cover art), and stops at (without removing) baseDir itself.
async function cleanupEmptyDirsUpTo(startDir, baseDir) {
    let currentDir = startDir;
    while (currentDir && currentDir.length > baseDir.length && currentDir.startsWith(baseDir)) {
        try {
            if (await isLeftoverCoverArtDir(currentDir)) {
                await fs.promises.rm(currentDir, { recursive: true, force: true });
                currentDir = path.dirname(currentDir);
            } else {
                break;
            }
        } catch (e) {
            break;
        }
    }
}

async function moveFileToTagLocation(localPath) {
    const localDir = path.join(__dirname, 'local');

    const metadata = await getTrackMetadata(localPath);
    const artist = metadata?.common?.artist;
    const album = metadata?.common?.album || 'Unknown Album';

    if (!artist) {
        return { success: false, error: 'Track must have an Artist tag' };
    }

    const safeArtist = safeName(artist).trim();
    const safeAlbum = safeName(album).trim();
    const fileName = path.basename(localPath);

    // Preserve the base folder (the folder containing the Artist folder)
    const currentAlbumDir = path.dirname(localPath);
    const currentArtistDir = path.dirname(currentAlbumDir);
    const baseDir = path.dirname(currentArtistDir);

    const artistDir = findCaseInsensitivePath(baseDir, safeArtist);
    const targetAlbumDir = findCaseInsensitivePath(artistDir, safeAlbum);
    const targetPath = path.join(targetAlbumDir, fileName);

    if (localPath.toLowerCase() === targetPath.toLowerCase()) {
        return { success: false, alreadyCorrect: true, error: 'File is already in the correct folder.' };
    }

    const sourceDir = path.dirname(localPath);
    const targetFolderId = targetAlbumDir.replace(localDir, '').replace(/\\/g, '/').replace(/^\//, '');

    if (fs.existsSync(targetPath)) {
        // Something's already sitting at the destination — if it's byte-identical to
        // this file, this source copy is a redundant duplicate left over from a
        // previous import, so remove it rather than leaving two copies of the same
        // track lying around. Only if the content actually differs do we leave the
        // source alone and report a conflict.
        const [srcStat, dstStat] = await Promise.all([fs.promises.stat(localPath), fs.promises.stat(targetPath)]);
        if (srcStat.size === dstStat.size && await hashFile(localPath) === await hashFile(targetPath)) {
            await fs.promises.unlink(localPath);
            await cleanupEmptyDirsUpTo(sourceDir, baseDir);
            return { success: true, duplicateRemoved: true, targetFolderId, newUri: encodeURI((targetFolderId + '/' + fileName).replace(/\\/g, '/')) };
        }
        return { success: false, error: 'A different file already exists at the target location.' };
    }

    if (!fs.existsSync(artistDir)) await fs.promises.mkdir(artistDir, { recursive: true });
    if (!fs.existsSync(targetAlbumDir)) await fs.promises.mkdir(targetAlbumDir, { recursive: true });

    await fs.promises.rename(localPath, targetPath);
    await cleanupEmptyDirsUpTo(sourceDir, baseDir);

    return { success: true, targetFolderId, newUri: encodeURI((targetFolderId + '/' + fileName).replace(/\\/g, '/')) };
}

app.post('/api/local/move-to-tags', express.json(), async (req, res) => {
    const { uri } = req.body;
    if (!uri) return res.status(400).json({ error: 'URI is required' });

    try {
        const localDir = path.join(__dirname, 'local');

        let localPath = uri;
        if (uri.startsWith('http') && uri.includes('/local-files/')) {
            try {
                const url = new URL(uri);
                const relPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
                localPath = path.join(localDir, relPath);
            } catch (e) {
                console.warn(`[Move to Tags] URL parsing failed for ${uri}:`, e.message);
            }
        }

        if (!fs.existsSync(localPath)) {
            // Fallback: try direct join if not found
            const absoluteLocal = path.join(localDir, uri);
            if (fs.existsSync(absoluteLocal)) localPath = absoluteLocal;
        }

        if (!fs.existsSync(localPath)) {
            return res.status(404).json({ error: 'File not found' });
        }

        const result = await moveFileToTagLocation(localPath);
        if (!result.success) return res.status(400).json({ error: result.error });
        res.json(result);
    } catch (e) {
        console.error('[Move to Tags] Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/move-folder-to-tags', express.json(), async (req, res) => {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'id is required' });

    try {
        const localDir = path.join(__dirname, 'local');
        const safeId = path.normalize(id).replace(/^(\.\.(\/|\\|$))+/, '');
        const folderPath = path.join(localDir, safeId);

        if (!folderPath.startsWith(localDir)) return res.status(403).json({ error: 'Access denied' });
        if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
            return res.status(404).json({ error: 'Folder not found' });
        }

        let moved = 0, skipped = 0, failed = 0, duplicatesRemoved = 0;
        const errors = [];
        for await (const filePath of walkByExt(folderPath, AUDIO_EXTS)) {
            const result = await moveFileToTagLocation(filePath);
            if (result.duplicateRemoved) {
                duplicatesRemoved++;
            } else if (result.success) {
                moved++;
            } else if (result.alreadyCorrect) {
                skipped++;
            } else {
                failed++;
                errors.push(`${path.basename(filePath)}: ${result.error}`);
            }
        }

        // Per-file cleanup only climbs a fixed number of levels, so deeper leftovers (or a
        // reimported folder whose top level held just the cover art) are swept here.
        let folderRemoved = false;
        if (folderPath !== localDir && fs.existsSync(folderPath) && await isLeftoverCoverArtDir(folderPath)) {
            await fs.promises.rm(folderPath, { recursive: true, force: true });
            folderRemoved = true;
        }

        terminalLog(`[MOVE-FOLDER-TO-TAGS] "${safeId}": moved ${moved}, skipped ${skipped}, duplicates removed ${duplicatesRemoved}, failed ${failed}${folderRemoved ? ', leftover folder removed' : ''}`);
        res.json({ success: true, moved, skipped, duplicatesRemoved, failed, errors, folderRemoved });
    } catch (err) {
        console.error('[MOVE-FOLDER-TO-TAGS] Error:', err);
        res.status(500).json({ error: err.message });
    }
});

async function hashFile(filePath) {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest('hex');
}

// Resolves the final destination path for a picture move, handling collisions.
// Returns { finalPath, isDuplicate } where isDuplicate=true means the source is
// identical to an existing file and should go to the _deleted folder instead.
async function resolveTargetPath(sourcePath, targetDir, deletedDir) {
    const filename = path.basename(sourcePath);
    const targetPath = path.join(targetDir, filename);

    if (!fs.existsSync(targetPath)) {
        return { finalPath: targetPath, isDuplicate: false };
    }

    // Same-size check first, then hash only if sizes match
    const [srcStat, dstStat] = await Promise.all([fs.promises.stat(sourcePath), fs.promises.stat(targetPath)]);
    if (srcStat.size === dstStat.size) {
        const [srcHash, dstHash] = await Promise.all([hashFile(sourcePath), hashFile(targetPath)]);
        if (srcHash === dstHash) {
            // Identical file — route to deleted folder, preserving the original filename
            const deletedPath = path.join(deletedDir, filename);
            if (fs.existsSync(deletedPath)) {
                // Even the deleted slot is taken — append suffix there too
                const ext = path.extname(filename);
                const base = path.basename(filename, ext);
                for (let i = 1; i < 1000; i++) {
                    const candidate = path.join(deletedDir, `${base}_${i}${ext}`);
                    if (!fs.existsSync(candidate)) return { finalPath: candidate, isDuplicate: true };
                }
            }
            return { finalPath: deletedPath, isDuplicate: true };
        }
    }

    // Different content — find a unique name in the target dir
    const ext = path.extname(filename);
    const base = path.basename(filename, ext);
    for (let i = 1; i < 1000; i++) {
        const candidate = path.join(targetDir, `${base}_${i}${ext}`);
        if (!fs.existsSync(candidate)) return { finalPath: candidate, isDuplicate: false };
    }

    throw new Error(`Could not find a unique name for ${filename} in ${targetDir}`);
}

function dateToYearMonth(date) {
    if (!date || isNaN(date.getTime())) return null;
    return { year: date.getFullYear().toString(), month: (date.getMonth() + 1).toString().padStart(2, '0') };
}

// Shared helper: determine year/month for a picture file. Returns { year, month } or null.
// hintFilename: override the filename to parse (e.g. original title when file is at a temp path)
// hintSegments: override path segments to check (e.g. decoded URI path parts for downloaded files)
// useBirthtime: fall back to filesystem birthtime as a last resort. Only meaningful when localPath
// is a file that already existed in the library — for a file we just downloaded/uploaded to a temp
// path, birthtime is just "now" and would mask a genuinely unknown date as the current month.
// takenAt: a Date known from elsewhere, used when the file has none of its own
// modifiedAt: a Date to settle for when neither the file, its name nor its folders give one
async function detectPictureDate(localPath, { hintFilename, hintSegments, useBirthtime = true, takenAt = null, modifiedAt = null } = {}) {
    const filename = hintFilename || path.basename(localPath);

    // 1. EXIF date fields (DateTimeOriginal, then CreateDate)
    try {
        const exifData = await exifr.parse(localPath, { ifd0: true, iptc: true, xmp: true });
        const dt = exifData?.DateTimeOriginal || exifData?.CreateDate || exifData?.DateCreated;
        if (dt) {
            const result = dateToYearMonth(new Date(dt));
            if (result) return result;
        }
    } catch (e) {
        // "Unknown file format" is only a file that can't have EXIF; anything else is worth knowing about
        if (e.message !== 'Unknown file format') console.warn(`[DATE] Couldn't read the date in ${filename}: ${e.message}`);
    }

    // 1b. A video's own creation time (EXIF doesn't cover QuickTime/MP4, and iPhone names like
    // IMG_1234.MOV carry no date)
    if (VIDEO_EXTS.has(path.extname(filename).toLowerCase())) {
        try {
            const { format } = await mm.parseFile(localPath, { duration: false, skipCovers: true });
            if (format.creationTime?.getFullYear() >= 1990) {
                const result = dateToYearMonth(format.creationTime);
                if (result) return result;
            }
        } catch (e) {
            // music-metadata can't read AVI (and some other containers) — ask ffprobe
            const tags = (await probeVideoDetails(localPath))?.format?.tags || {};
            const raw = String(tags.creation_time || tags.date || '').split(';')[0];
            const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
            const d = ymd ? new Date(+ymd[1], +ymd[2] - 1, +ymd[3], 12) : new Date(raw);
            if (d.getFullYear() >= 1990) {
                const result = dateToYearMonth(d);
                if (result) return result;
            }
        }
    }

    if (takenAt) return dateToYearMonth(takenAt);

    // 2. Date in filename
    const d = extractDateFromString(filename);
    if (d) return { year: d.year, month: d.month };

    // 3. Date in path segments (parent folders or URI segments if provided)
    const segments = hintSegments ?? localPath.replace(/\\/g, '/').split('/').reverse();
    for (const seg of segments) {
        const fd = extractDateFromString(seg);
        if (fd) return { year: fd.year, month: fd.month };
    }

    // 4. The original's modified time, which for an untouched photo is when it was taken or saved
    if (modifiedAt && modifiedAt.getFullYear() >= 1990 && modifiedAt <= new Date()) return dateToYearMonth(modifiedAt);

    // 5. File system creation time (birthtime) — last resort
    if (useBirthtime) {
        try {
            const stat = await fs.promises.stat(localPath);
            const birthtime = stat.birthtime;
            const now = new Date();
            if (birthtime && birthtime.getFullYear() >= 1990 && birthtime <= now) {
                return dateToYearMonth(birthtime);
            }
        } catch (e) { /* ignore */ }
    }

    return null;
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tiff', '.tif', '.heic', '.heif']);
const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi']);
const AUDIO_EXTS = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.wma', '.aiff', '.alac']);

async function* walkImages(dir) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            yield* walkImages(full);
        } else if (IMAGE_EXTS.has(path.extname(entry.name).toLowerCase())) {
            yield full;
        }
    }
}

async function* walkByExt(dir, extSet) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            yield* walkByExt(full, extSet);
        } else if (extSet.has(path.extname(entry.name).toLowerCase())) {
            yield full;
        }
    }
}

// Removes now-empty folders from dir upwards, stopping at (and never removing) root
async function pruneEmptyDirs(dir, root) {
    let currentDir = dir;
    while (currentDir.length > root.length && currentDir.startsWith(root + path.sep)) {
        try {
            if ((await fs.promises.readdir(currentDir)).length) break;
            await fs.promises.rmdir(currentDir);
            currentDir = path.dirname(currentDir);
        } catch (e) {
            break;
        }
    }
}

// Re-files one photo or video in local/ the way an import would: photos to
// pictures/YYYY/MM, videos to videos/YYYY/MM — except a Live Photo's video, which
// follows its photo into the pictures tree. liveDirs maps a photo's stem to the folder
// it was just moved to, so a folder reimport keeps each pair together.
// Returns { status: 'moved'|'duplicate'|'in-place'|'no-date', root, year, month }.
async function reimportMediaFile(filePath, liveDirs = new Map()) {
    const localDir = path.join(__dirname, 'local');
    const filename = path.basename(filePath);
    const isVideo = VIDEO_EXTS.has(path.extname(filename).toLowerCase());
    const stem = fileStem(filename);

    let targetDir = null, root = 'pictures', detected = null;
    if (isVideo) {
        if (liveDirs.has(stem)) {
            targetDir = liveDirs.get(stem);
        } else {
            // A photo of the same name beside it: file the pair by the photo's date
            const sourceDir = path.dirname(filePath);
            const photo = fs.readdirSync(sourceDir).find(f => IMAGE_EXTS.has(path.extname(f).toLowerCase()) && fileStem(f) === stem);
            if (photo) {
                const pd = await detectPictureDate(path.join(sourceDir, photo));
                if (pd) targetDir = path.join(localDir, 'pictures', pd.year, pd.month ?? '01');
            }
        }
    }
    if (!targetDir) {
        detected = await detectPictureDate(filePath);
        if (!detected) return { status: 'no-date' };
        const dateDir = path.join(detected.year, detected.month ?? '01');
        root = isVideo && !hasPhotoBeside(path.join(localDir, 'pictures', dateDir), filename) ? 'videos' : 'pictures';
        targetDir = path.join(localDir, root, dateDir);
    }
    const [month, year] = [path.basename(targetDir), path.basename(path.dirname(targetDir))];

    if (filePath.toLowerCase() === path.join(targetDir, filename).toLowerCase()) {
        if (!isVideo) liveDirs.set(stem, targetDir);
        return { status: 'in-place', root, year, month };
    }

    const { finalPath, isDuplicate } = await resolveTargetPath(filePath, targetDir, path.join(localDir, root, '_deleted'));
    await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
    await fs.promises.rename(filePath, finalPath);
    if (!isVideo && !isDuplicate) liveDirs.set(stem, targetDir);

    // Tidy up folders the move left empty, within whichever library tree it came from
    for (const tree of ['pictures', 'videos']) {
        const treeRoot = path.join(localDir, tree);
        if (filePath.startsWith(treeRoot + path.sep)) await pruneEmptyDirs(path.dirname(filePath), treeRoot);
    }
    return { status: isDuplicate ? 'duplicate' : 'moved', root, year, month };
}

app.post('/api/local/move-picture-to-date', express.json(), async (req, res) => {
    const { uri } = req.body;
    if (!uri) return res.status(400).json({ error: 'URI is required' });

    try {
        const localDir = path.join(__dirname, 'local');

        let localPath = uri;
        if (uri.startsWith('http') && uri.includes('/local-files/')) {
            try {
                const url = new URL(uri);
                const relPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
                localPath = path.join(localDir, relPath);
            } catch (e) {
                console.warn(`[Move Picture] URL parsing failed for ${uri}:`, e.message);
            }
        }

        if (!fs.existsSync(localPath)) {
            return res.status(404).json({ error: 'File not found' });
        }

        const result = await reimportMediaFile(localPath);
        if (result.status === 'no-date') {
            return res.status(400).json({ error: 'Could not determine date from EXIF, folder name, or filename.' });
        }
        if (result.status === 'in-place') {
            return res.status(400).json({ error: 'File is already in the correct folder.' });
        }
        const { root, year, month } = result;
        res.json({ success: true, root, year, month, isDuplicate: result.status === 'duplicate' });
    } catch (e) {
        console.error('[Move Picture] Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/photo-delete', express.json(), async (req, res) => {
    const { uri } = req.body;
    if (!uri) return res.status(400).json({ error: 'URI is required' });

    try {
        const localDir = path.join(__dirname, 'local');

        let localPath = uri;
        if (uri.startsWith('http') && uri.includes('/local-files/')) {
            try {
                const url = new URL(uri);
                const relPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
                localPath = path.join(localDir, relPath);
            } catch (e) {
                console.warn(`[Photo Delete] URL parsing failed for ${uri}:`, e.message);
            }
        }

        if (!fs.existsSync(localPath)) {
            return res.status(404).json({ error: 'File not found' });
        }

        const filename = path.basename(localPath);
        const picturesRoot = path.join(__dirname, 'local', 'pictures');
        const deletedDir = path.join(picturesRoot, '_deleted');

        if (!fs.existsSync(deletedDir)) await fs.promises.mkdir(deletedDir, { recursive: true });

        let destPath = path.join(deletedDir, filename);
        if (fs.existsSync(destPath)) {
            const ext = path.extname(filename);
            const base = path.basename(filename, ext);
            for (let i = 1; i < 1000; i++) {
                const candidate = path.join(deletedDir, `${base}_${i}${ext}`);
                if (!fs.existsSync(candidate)) { destPath = candidate; break; }
            }
        }

        await fs.promises.rename(localPath, destPath);
        removeFromScreensaverCache(uri);
        console.log(`[Photo Delete] Moved ${localPath} → ${destPath}`);
        res.json({ success: true });
    } catch (err) {
        console.error('[Photo Delete] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/local/move-folder-pictures-to-date', express.json(), async (req, res) => {
    const { objectId } = req.body;
    if (!objectId) return res.status(400).json({ error: 'objectId is required' });

    try {
        const localDir = path.join(__dirname, 'local');
        const folderPath = path.join(localDir, objectId);

        if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
            return res.status(404).json({ error: 'Folder not found' });
        }

        let moved = 0, duplicates = 0, skipped = 0, failed = 0;

        // List everything first (files moved into a subfolder mustn't be walked again).
        // Photos go before videos, so each Live Photo video can follow its photo.
        const files = [];
        for await (const f of walkByExt(folderPath, new Set([...IMAGE_EXTS, ...VIDEO_EXTS]))) {
            if (!f.split(path.sep).includes('_deleted')) files.push(f);
        }
        const isVid = f => VIDEO_EXTS.has(path.extname(f).toLowerCase());
        files.sort((a, b) => isVid(a) - isVid(b));

        const liveDirs = new Map();
        for (const filePath of files) {
            const filename = path.basename(filePath);
            try {
                const r = await reimportMediaFile(filePath, liveDirs);
                if (r.status === 'moved') {
                    console.log(`[Reimport Media] Moved ${filename} → ${r.root}/${r.year}/${r.month}`);
                    moved++;
                } else if (r.status === 'duplicate') {
                    console.log(`[Reimport Media] Duplicate ${filename} → ${r.root}/_deleted`);
                    duplicates++;
                } else {
                    if (r.status === 'no-date') console.log(`[Reimport Media] No date for ${filename}, skipping`);
                    skipped++;
                }
            } catch (e) {
                console.error(`[Reimport Media] Failed to move ${filename}:`, e.message);
                failed++;
            }
        }

        res.json({ success: true, moved, duplicates, skipped, failed });
    } catch (e) {
        console.error('[Move Folder Pictures] Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/move-va', async (req, res) => {
    const { albumTitle, artistName, files, targetBaseFolder } = req.body;
    if (!albumTitle || !Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'Album title and a non-empty files list are required' });
    }

    const localDir = path.join(__dirname, 'local');

    // Default to root 'local' if no targetBaseFolder or if it's unsafe
    let baseDir = localDir;
    if (targetBaseFolder) {
        const safeBase = path.normalize(targetBaseFolder).replace(/^(\.\.(\/|\\|$))+/, '');
        baseDir = path.join(localDir, safeBase);
    }

    const effectiveArtist = (artistName || 'Various Artists').trim();
    const artistDir = path.join(baseDir, effectiveArtist);
    const targetAlbumDir = path.join(artistDir, albumTitle);

    try {
        if (!fs.existsSync(artistDir)) await fs.promises.mkdir(artistDir, { recursive: true });
        if (!fs.existsSync(targetAlbumDir)) await fs.promises.mkdir(targetAlbumDir, { recursive: true });

        let movedCount = 0;
        const parentDirsToCheck = new Set();

        for (const file of files) {
            // Keep it safe: prevent directory traversal attacks
            const safeFile = path.normalize(file).replace(/^(\.\.(\/|\\|$))+/, '');
            const sourcePath = path.join(localDir, safeFile);
            const targetPath = path.join(targetAlbumDir, path.basename(safeFile));

            if (fs.existsSync(sourcePath)) {
                await fs.promises.rename(sourcePath, targetPath);
                movedCount++;
                parentDirsToCheck.add(path.dirname(sourcePath));

                if (path.extname(targetPath).toLowerCase() === '.mp3') {
                    try {
                        NodeID3.update({ performerInfo: effectiveArtist }, targetPath, ID3_OPTS); // TPE2
                    } catch (e) {
                        console.error(`[Move to VA] Failed to tag ${path.basename(targetPath)}:`, e.message);
                    }
                }
            }
        }

        // Clean up empty directories that an album might have left behind (and their parents).
        // Source files can live anywhere in the library, not just under the target baseDir
        // (e.g. targetBaseFolder is the configured music home, unrelated to where a candidate
        // track was found), so the climb has to be bounded by the actual library root instead.
        for (const startDir of parentDirsToCheck) {
            let currentDir = startDir;
            // Don't accidentally wipe out the local root itself
            while (currentDir && currentDir.length > localDir.length && currentDir.startsWith(localDir)) {
                try {
                    const remaining = await fs.promises.readdir(currentDir);
                    if (remaining.length === 0) {
                        await fs.promises.rmdir(currentDir);
                        currentDir = path.dirname(currentDir); // Go up one level (e.g., to the Artist folder)
                    } else {
                        break; // Not empty, stop climbing
                    }
                } catch (e) {
                    break; // Ignore errors and stop climbing
                }
            }
        }

        const targetFolderId = targetAlbumDir.replace(localDir, '').replace(/\\/g, '/').replace(/^\//, '');
        res.json({ success: true, movedCount, targetFolderId });
    } catch (e) {
        console.error('[Move to VA] Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/local/sibling-folders', async (req, res) => {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'id is required' });

    try {
        const localDir = path.join(__dirname, 'local');
        const safeId = path.normalize(id).replace(/^(\.\.(\/|\\|$))+/, '');
        const sourcePath = path.join(localDir, safeId);
        const parentPath = path.dirname(sourcePath);

        if (!parentPath.startsWith(localDir)) return res.status(403).json({ error: 'Access denied' });

        const entries = await fs.promises.readdir(parentPath, { withFileTypes: true });
        const siblings = entries
            .filter(e => e.isDirectory() && path.join(parentPath, e.name) !== sourcePath)
            .map(e => e.name);
        res.json({ siblings });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/local/merge-folder', express.json(), async (req, res) => {
    const { sourceId, targetName } = req.body;
    if (!sourceId || !targetName) return res.status(400).json({ error: 'sourceId and targetName are required' });

    try {
        const localDir = path.join(__dirname, 'local');
        const safeSrcId = path.normalize(sourceId).replace(/^(\.\.(\/|\\|$))+/, '');
        const sourcePath = path.join(localDir, safeSrcId);
        const parentPath = path.dirname(sourcePath);
        const targetPath = path.join(parentPath, targetName);

        if (!sourcePath.startsWith(localDir) || !targetPath.startsWith(localDir))
            return res.status(403).json({ error: 'Access denied' });
        if (!fs.existsSync(sourcePath)) return res.status(404).json({ error: 'Source folder not found' });

        // Create target if it doesn't exist yet
        if (!fs.existsSync(targetPath)) fs.mkdirSync(targetPath, { recursive: true });

        const items = await fs.promises.readdir(sourcePath);
        let moved = 0;
        const movedDests = [];
        for (const item of items) {
            const src = path.join(sourcePath, item);
            let dest = path.join(targetPath, item);
            if (fs.existsSync(dest)) {
                const ext = path.extname(item);
                const base = path.basename(item, ext);
                dest = path.join(targetPath, `${base}_${Date.now()}${ext}`);
            }
            await fs.promises.rename(src, dest);
            movedDests.push(dest);
            moved++;
        }

        // Remove the now-empty source folder
        await fs.promises.rmdir(sourcePath);
        movePeerShares(sourcePath, targetPath, { keepOwn: false });

        // Bring moved tracks' Artist/Album Artist tags in line with their new folder location
        const audioExts = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav']);
        let tagsSynced = 0;
        for (const dest of movedDests) {
            const destStats = await fs.promises.stat(dest);
            if (destStats.isDirectory()) {
                tagsSynced += await processDirectory(dest, { includeAlbumArtist: true });
            } else if (audioExts.has(path.extname(dest).toLowerCase())) {
                try {
                    await syncSingleFile(dest, { includeAlbumArtist: true });
                    tagsSynced++;
                } catch (e) {
                    console.warn(`[MERGE] Skipping tag sync for ${dest}: ${e.message}`);
                }
            }
        }

        terminalLog(`[MERGE] Moved ${moved} items from "${safeSrcId}" into "${targetName}" (synced tags on ${tagsSynced} file${tagsSynced !== 1 ? 's' : ''})`);
        res.json({ success: true, moved, tagsSynced });
    } catch (err) {
        console.error('[MERGE]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Picks a free name in dir for `name`, appending " (2)", " (3)"… before the extension
// (folders have none) when the name is already taken.
function uniqueNameIn(dir, name, isDir) {
    if (!fs.existsSync(path.join(dir, name))) return name;
    const ext = isDir ? '' : path.extname(name);
    const base = isDir ? name : path.basename(name, ext);
    for (let i = 2; i < 1000; i++) {
        const candidate = `${base} (${i})${ext}`;
        if (!fs.existsSync(path.join(dir, candidate))) return candidate;
    }
    throw new Error(`Could not find a free name for ${name}`);
}

// Pastes files/folders from the client-side clipboard into a target folder.
// mode 'copy' duplicates them; mode 'move' relocates them and tidies up the source folder.
app.post('/api/local/paste', express.json(), async (req, res) => {
    const { ids, targetId, mode } = req.body;
    if (!Array.isArray(ids) || ids.length === 0 || targetId == null) {
        return res.status(400).json({ error: 'ids and targetId are required' });
    }
    if (mode !== 'copy' && mode !== 'move') return res.status(400).json({ error: 'mode must be copy or move' });

    const localDir = path.join(__dirname, 'local');
    const resolveId = (id) => {
        if (id === '0' || id === '') return localDir;
        const safeId = path.normalize(id).replace(/^(\.\.(\/|\\|$))+/, '');
        return path.join(localDir, safeId);
    };
    const isInside = (p, dir) => p === dir || p.startsWith(dir + path.sep);

    const targetDir = resolveId(String(targetId));
    if (!isInside(targetDir, localDir)) return res.status(403).json({ error: 'Access denied' });
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
        return res.status(404).json({ error: 'Target folder not found' });
    }

    let done = 0, skipped = 0;
    const errors = [];
    for (const id of ids) {
        const srcPath = resolveId(String(id));
        const name = path.basename(srcPath);
        try {
            if (srcPath === localDir || !isInside(srcPath, localDir)) throw new Error('Access denied');
            if (!fs.existsSync(srcPath)) throw new Error('Not found');
            const isDir = fs.statSync(srcPath).isDirectory();

            if (isDir && isInside(targetDir, srcPath)) throw new Error('Cannot paste a folder into itself');
            // Moving something into the folder it already lives in is a no-op
            if (mode === 'move' && path.dirname(srcPath) === targetDir) { skipped++; continue; }

            const destPath = path.join(targetDir, uniqueNameIn(targetDir, name, isDir));
            if (mode === 'copy') {
                await fs.promises.cp(srcPath, destPath, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
            } else {
                try {
                    await fs.promises.rename(srcPath, destPath);
                } catch (e) {
                    if (e.code !== 'EXDEV') throw e;
                    // Different drive/volume — fall back to copy then delete
                    await fs.promises.cp(srcPath, destPath, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
                    await fs.promises.rm(srcPath, { recursive: true, force: true });
                }
                movePeerShares(srcPath, destPath);
            }
            done++;
        } catch (e) {
            errors.push(`${name}: ${e.message}`);
        }
    }

    terminalLog(`[PASTE] ${mode} ${done} item(s) into "${path.relative(localDir, targetDir) || '/'}"${skipped ? `, ${skipped} skipped` : ''}${errors.length ? `, ${errors.length} failed` : ''}`);
    res.json({ success: errors.length === 0, done, skipped, failed: errors.length, errors });
});

app.post('/api/local/rename-folder', express.json(), async (req, res) => {
    const { oldId, newTitle, merge } = req.body;
    if (!oldId || !newTitle) return res.status(400).json({ error: 'oldId and newTitle are required' });

    try {
        const localDir = path.join(__dirname, 'local');
        const safeOldId = path.normalize(oldId).replace(/^(\.\.(\/|\\|$))+/, '');
        const oldDirPath = path.join(localDir, safeOldId);

        if (!fs.existsSync(oldDirPath)) {
            return res.status(404).json({ error: 'Source folder not found' });
        }

        const parentDir = path.dirname(oldDirPath);
        const newDirPath = path.join(parentDir, newTitle);

        console.log(`[RENAME] Request: ${oldDirPath} -> ${newDirPath} (merge: ${merge})`);

        if (fs.existsSync(newDirPath)) {
            if (!merge) {
                // Return 409 Conflict so the frontend can ask about merging
                return res.status(409).json({ error: 'Folder already exists' });
            }

            // Perform Merge
            const items = await fs.promises.readdir(oldDirPath);
            const movedDests = [];
            for (const item of items) {
                const src = path.join(oldDirPath, item);
                const dest = path.join(newDirPath, item);

                if (fs.existsSync(dest)) {
                    // If target file exists, check if it's the same or if we should skip/overwrite
                    // For simplicity, we'll rename the incoming file if there's a collision
                    const ext = path.extname(item);
                    const base = path.basename(item, ext);
                    const timestamp = Date.now();
                    const newDest = path.join(newDirPath, `${base}_${timestamp}${ext}`);
                    await fs.promises.rename(src, newDest);
                    movedDests.push(newDest);
                } else {
                    await fs.promises.rename(src, dest);
                    movedDests.push(dest);
                }
            }

            // Remove the now empty old directory
            await fs.promises.rmdir(oldDirPath);
            movePeerShares(oldDirPath, newDirPath, { keepOwn: false });
            console.log(`[RENAME] Merge complete: ${oldDirPath} removed`);

            // Bring moved tracks' Artist/Album Artist tags in line with their new folder location
            const audioExts = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav']);
            for (const dest of movedDests) {
                const destStats = await fs.promises.stat(dest);
                if (destStats.isDirectory()) {
                    await processDirectory(dest, { includeAlbumArtist: true });
                } else if (audioExts.has(path.extname(dest).toLowerCase())) {
                    try {
                        await syncSingleFile(dest, { includeAlbumArtist: true });
                    } catch (e) {
                        console.warn(`[RENAME] Skipping tag sync for ${dest}: ${e.message}`);
                    }
                }
            }
        } else {
            // Simple rename
            await fs.promises.rename(oldDirPath, newDirPath);
            movePeerShares(oldDirPath, newDirPath);
            console.log(`[RENAME] Simple rename complete`);

            // Bring contained tracks' Artist/Album tags in line with the new folder name
            const tagsSynced = await processDirectory(newDirPath);
            if (tagsSynced) console.log(`[RENAME] Synced tags on ${tagsSynced} file(s) under ${newDirPath}`);
        }

        res.json({ success: true });
    } catch (err) {
        console.error('[RENAME] Server error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/local/update-tags', express.json(), async (req, res) => {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'id is required' });

    try {
        const localDir = path.join(__dirname, 'local');
        const safeId = path.normalize(id).replace(/^(\.\.(\/|\\|$))+/, '');
        const targetPath = path.join(localDir, safeId);

        if (!fs.existsSync(targetPath)) {
            return res.status(404).json({ error: 'Target not found' });
        }

        const stats = fs.statSync(targetPath);
        if (stats.isDirectory()) {
            console.log(`[TAGS] Recursively syncing tags for folder: ${targetPath}`);
            const count = await processDirectory(targetPath);
            res.json({ success: true, count });
        } else {
            console.log(`[TAGS] Syncing tags for file: ${targetPath}`);
            const result = await syncSingleFile(targetPath);
            res.json({ success: true, ...result });
        }
    } catch (err) {
        console.error('[TAGS] Server error:', err);
        res.status(500).json({ error: err.message });
    }
});

// Words that mean "this isn't real metadata" when found in an existing tag,
// so they're treated the same as a blank/missing tag.
const GENERIC_TAG_WORDS = new Set([
    'unknown', 'unknown artist', 'unknown title', 'unknown album',
    'untitled', 'track', 'audio', 'various', 'various artists', 'na', 'n/a'
]);

function isBlankTag(value) {
    if (!value) return true;
    const v = String(value).trim();
    if (!v) return true;
    return GENERIC_TAG_WORDS.has(v.toLowerCase());
}

// A trailing "Artist - Title - <this>" segment is only safe to peel off the title
// when it reads as a version/edition qualifier rather than more of the title itself.
const QUALIFIER_PATTERN = /\b(19|20)\d{2}\b|\bremaster(ed)?\b|\blive\b|\bacoustic\b|\bdemo\b|\bmono\b|\bstereo\b|\bradio edit\b|\bsingle version\b|\balbum version\b|\bbonus track\b|\bextended\b|\binstrumental\b|\breissue\b|\banniversary\b|\bdeluxe\b|\bedit\b|\bmix\b|\bversion\b/i;

// Strip the file extension and a leading track number ("01 ", "01.", "01 - ", "(01) ").
function stripExtAndTrackNumber(fileName) {
    let base = fileName.replace(/\.[^.]+$/, '').trim();
    if (!base) return '';
    base = base.replace(/^\(?\d{1,3}\)?[\s._-]+/, '').trim();
    return base;
}

// A leftover title with no separable artist can still be looked up on its own —
// but only bother when it looks like an actual title, not noise.
function extractTitleOnlyFromFilename(fileName) {
    const base = stripExtAndTrackNumber(fileName);
    if (!base || base.length < 3 || base.length > 80) return null;
    if (/^\d+$/.test(base)) return null;
    if (GENERIC_TAG_WORDS.has(base.toLowerCase())) return null;
    return base;
}

// Try to confidently split a filename like "Artist - Title.mp3" (optionally
// "Artist - Title - 2009 Remastered Version.mp3") into { artist, title, qualifier }.
// Returns null whenever the split is ambiguous rather than guessing — callers should
// only ever write tags when this returns a result.
function guessArtistTitleFromFilename(fileName) {
    const base = stripExtAndTrackNumber(fileName);
    if (!base) return null;

    let artist, title, qualifier = null;

    // Preferred case: separator(s) clearly set off by spaces, e.g. "Artist - Title"
    // or "Artist - Title - 2009 Remastered Version".
    const spacedSeparators = base.match(/\s+[-–—]\s+/g);
    if (spacedSeparators) {
        const parts = base.split(/\s+[-–—]\s+/);
        if (spacedSeparators.length === 1 && parts.length === 2) {
            [artist, title] = parts;
        } else if (spacedSeparators.length === 2 && parts.length === 3 && QUALIFIER_PATTERN.test(parts[2])) {
            [artist, title, qualifier] = parts;
        }
    } else if (!/\s/.test(base) && base.includes('_')) {
        // Underscore-as-space rip convention, e.g. "Pink_Floyd-Comfortably_Numb".
        // Only confident when there's exactly one hyphen to split on.
        const hyphenCount = (base.match(/-/g) || []).length;
        if (hyphenCount === 1) {
            const parts = base.split('-');
            if (parts.length === 2) [artist, title] = parts.map(p => p.replace(/_/g, ' '));
        }
    }

    if (!artist || !title) return null;
    artist = artist.trim();
    title = title.trim();
    qualifier = qualifier ? qualifier.trim() : null;
    if (!artist || !title) return null;
    if (artist.length > 60 || title.length > 80) return null;
    if (/^\d+$/.test(artist) || /^\d+$/.test(title)) return null;
    if (GENERIC_TAG_WORDS.has(artist.toLowerCase()) || GENERIC_TAG_WORDS.has(title.toLowerCase())) return null;
    if (artist.toLowerCase() === title.toLowerCase()) return null;

    return { artist, title, qualifier };
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Be considerate of Discogs' rate limits (60/min with a token, 25/min without)
// when we're firing off a whole folder's worth of lookups in a loop.
let _lastDiscogsIdentifyCallAt = 0;
async function discogsIdentifyRateLimit() {
    const wait = _lastDiscogsIdentifyCallAt + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    _lastDiscogsIdentifyCallAt = Date.now();
}

// Pull the leading track number off a filename ("01 - ...", "(3) ...") so it can be
// cross-checked against a candidate release's actual tracklist position.
function extractLeadingTrackNumber(fileName) {
    const base = fileName.replace(/\.[^.]+$/, '').trim();
    const m = base.match(/^\(?(\d{1,3})\)?[\s._-]+/);
    return m ? parseInt(m[1], 10) : null;
}

// Two candidates "agree" for corroboration purposes if they're the same underlying
// work — which on Discogs means the same master_id (the canonical release a country's/
// format's/reissue's individual pressings all share), not the same exact release ID.
// A song's Discogs pressings are almost always split across several release IDs
// (US pressing, UK pressing, a 2009 reissue, ...) that all point at one master_id, so
// grouping by raw release ID would make cross-track corroboration rarely fire.
function discogsGroupKey(c) {
    return c.masterId ? `m:${c.masterId}` : `r:${c.releaseId}`;
}

// Search Discogs for releases containing a track with this title (optionally
// narrowed by a known/guessed artist), then fetch each candidate release's full
// tracklist to find the actual matching track and its position.
// Returns { error, candidates } where candidates is [{ releaseId, masterId, artist,
// album, title, trackNumber, year }] (empty when nothing usable was found) and error
// is null on success or one of:
//   'lookup-error'    — the Discogs request itself failed (network/timeout/rate-limit)
//   'no-results'      — Discogs has nothing matching that title at all
//   'no-track-match'  — releases came back, but none actually contained the track
async function searchDiscogsCandidates({ artist = null, title }) {
    const token = settings.discogsToken;
    if (!token || !title) return { error: 'lookup-error', candidates: [] };

    let results;
    try {
        await discogsIdentifyRateLimit();
        const params = { track: title, type: 'release', token, per_page: 25 };
        if (artist) params.artist = artist;
        console.log(`[IDENTIFY-TAGS] Discogs search: track="${title}"${artist ? ` artist="${artist}"` : ''}`);
        const resp = await axios.get('https://api.discogs.com/database/search', {
            params,
            headers: { 'User-Agent': 'AMMUI/1.0 (DLNA media browser)' },
            timeout: 8000
        });
        const allResults = resp.data?.results || [];
        console.log(`[IDENTIFY-TAGS]   -> ${allResults.length} result(s) (of ${resp.data?.pagination?.items ?? '?'} total): ${allResults.slice(0, 6).map(r => `"${r.title}"`).join(', ')}`);

        // We're identifying which *album* a track belongs to, so singles (7"/12"/
        // digital singles) don't count even if the track appears on one — Discogs'
        // search results already carry the format, so this is filtered before
        // spending a request fetching any of them.
        const isSingle = r => Array.isArray(r.format) && r.format.some(f => /single/i.test(f));
        results = allResults.filter(r => !isSingle(r));
        const droppedCount = allResults.length - results.length;
        if (droppedCount) console.log(`[IDENTIFY-TAGS]   -> dropped ${droppedCount} single(s), ${results.length} album candidate(s) remain`);
    } catch (e) {
        console.warn(`[IDENTIFY-TAGS] Discogs search failed for "${title}":`, e.message);
        return { error: 'lookup-error', candidates: [] };
    }
    if (!results.length) return { error: 'no-results', candidates: [] };

    const normalize = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const targetTitle = normalize(title);

    const candidates = [];
    let releaseLookupFailed = false;
    for (const r of results.slice(0, 12)) {
        try {
            await discogsIdentifyRateLimit();
            const relResp = await axios.get(`https://api.discogs.com/releases/${r.id}`, {
                params: { token },
                headers: { 'User-Agent': 'AMMUI/1.0 (DLNA media browser)' },
                timeout: 8000
            });
            const rel = relResp.data;

            // Some singles aren't labeled "Single" in the search result's format list
            // (a 7" with 2-3 tracks, say) — a short tracklist is a more reliable tell
            // that this isn't the album we're after.
            const trackEntries = (rel.tracklist || []).filter(t => t.type_ === 'track' || !t.type_);
            if (trackEntries.length < 6) {
                console.log(`[IDENTIFY-TAGS]   release ${r.id} "${rel.title}": skipped (only ${trackEntries.length} track(s) — looks like a single/EP, not an album)`);
                continue;
            }

            const idx = trackEntries.findIndex(t => normalize(t.title) === targetTitle);
            if (idx === -1) {
                console.log(`[IDENTIFY-TAGS]   release ${r.id} "${rel.title}" (${rel.artists?.[0]?.name}): no matching track in tracklist [${trackEntries.map(t => t.title).join(', ')}]`);
                continue;
            }
            const track = trackEntries[idx];

            const releaseArtist = rel.artists?.[0]?.name?.replace(/\s*\(\d+\)$/, '').trim(); // Discogs suffixes same-named artists with "(2)" etc.
            if (!releaseArtist || /^various$/i.test(releaseArtist)) {
                console.log(`[IDENTIFY-TAGS]   release ${r.id} "${rel.title}": skipped (no usable artist credit)`);
                continue;
            }

            // Bare vinyl side markers ("A", "B") carry no track number on Discogs —
            // fall back to the track's position in the tracklist, same convention
            // already used by the album-tracklist lookup elsewhere in this app.
            const { trackNumber: parsedTrackNumber } = parseDiscogsPosition(track.position);
            const trackNumber = parsedTrackNumber || (idx + 1);

            console.log(`[IDENTIFY-TAGS]   release ${r.id} "${rel.title}" by ${releaseArtist}: matched "${track.title}" @ position "${track.position}" (track ${trackNumber}), master_id=${r.master_id || 'none'}`);
            candidates.push({ releaseId: r.id, masterId: r.master_id || null, artist: releaseArtist, album: rel.title, title: track.title, trackNumber, year: rel.year });
        } catch (e) {
            console.warn(`[IDENTIFY-TAGS] Discogs release lookup failed for ${r.id}:`, e.message);
            releaseLookupFailed = true;
        }
    }
    if (!candidates.length) return { error: releaseLookupFailed ? 'lookup-error' : 'no-track-match', candidates: [] };
    return { error: null, candidates };
}

// Among a track's raw candidates, pick the artist that clearly dominates — not
// necessarily unanimous, since Discogs often surfaces one unrelated/self-uploaded
// result alongside several genuine regional pressings of the real release. Confident
// only when the leading artist has at least double the support of its closest rival
// (or there's no rival at all); a genuine toss-up (e.g. a common title covered by two
// well-documented artists) correctly returns null.
function pickDominantArtist(candidates) {
    const counts = new Map();
    for (const c of candidates) {
        const key = c.artist.toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const [topKey, topCount] = sorted[0];
    const runnerUpCount = sorted[1]?.[1] || 0;
    if (runnerUpCount > 0 && topCount < runnerUpCount * 2) return null;
    return candidates.find(c => c.artist.toLowerCase() === topKey).artist;
}

// Resolve one track's own candidate list in isolation (no help from sibling
// tracks) — used as a fallback when nothing in the folder corroborates any of this
// track's candidate releases.
function resolveCandidatesAlone(candidates, { expectedTrackNumber = null, qualifier = null } = {}) {
    const resultArtist = pickDominantArtist(candidates);
    if (!resultArtist) {
        console.log(`[IDENTIFY-TAGS]   no dominant artist among: ${candidates.map(c => c.artist).join(', ')}`);
        return null;
    }

    let pool = candidates.filter(c => c.artist.toLowerCase() === resultArtist.toLowerCase());

    // Prefer whichever of this artist's own candidates land at the filename's implied
    // track position — a tie-breaker for choosing the right album, never something
    // that should override which artist was picked above.
    if (expectedTrackNumber) {
        const atPosition = pool.filter(c => c.trackNumber === expectedTrackNumber);
        if (atPosition.length) pool = atPosition;
    }

    const resultTitle = pool[0].title;

    let distinctAlbums = new Set(pool.map(c => c.album));
    if (distinctAlbums.size > 1 && qualifier) {
        const yearMatch = qualifier.match(/(19|20)\d{2}/);
        if (yearMatch) {
            const narrowed = pool.filter(c => String(c.year) === yearMatch[0]);
            if (narrowed.length) {
                pool = narrowed;
                distinctAlbums = new Set(pool.map(c => c.album));
            }
        }
    }
    const album = distinctAlbums.size === 1 ? pool[0].album : null;

    console.log(`[IDENTIFY-TAGS]   resolved alone: artist="${resultArtist}" title="${resultTitle}" album=${album ? `"${album}"` : '(none — ambiguous)'}`);
    return { artist: resultArtist, title: resultTitle, album };
}

function newIdentifySummary() {
    return {
        tagged: 0, alreadyTagged: 0, noMatch: 0,
        noResults: 0, noTrackMatch: 0, ambiguous: 0, lookupError: 0,
        errors: 0, details: []
    };
}

async function identifySingleFileFromFilename(filePath) {
    const fileName = path.basename(filePath);
    const existing = NodeID3.read(filePath, ID3_OPTS) || {};
    const needsArtist = isBlankTag(existing.artist);
    const needsTitle = isBlankTag(existing.title);
    const needsAlbum = isBlankTag(existing.album);
    if (!needsArtist && !needsTitle && !needsAlbum) return { status: 'already-tagged' };

    let searchArtist = null, searchTitle, qualifier = null, trackNumber = null;
    if (needsArtist || needsTitle) {
        const guess = guessArtistTitleFromFilename(fileName);
        searchTitle = guess ? guess.title : extractTitleOnlyFromFilename(fileName);
        if (!searchTitle) {
            console.log(`[IDENTIFY-TAGS] "${fileName}": no usable title could be parsed from the filename — skipping`);
            return { status: 'no-match' };
        }
        searchArtist = guess?.artist || null;
        qualifier = guess?.qualifier || null;
        trackNumber = extractLeadingTrackNumber(fileName);
    } else {
        // Artist and title are already tagged — look the recording up anyway,
        // purely to try to fill in a missing album.
        searchArtist = existing.artist;
        searchTitle = existing.title;
    }

    console.log(`[IDENTIFY-TAGS] "${fileName}": searching for title="${searchTitle}"${searchArtist ? ` artist="${searchArtist}"` : ''}${trackNumber ? ` (filename implies track ${trackNumber})` : ''}`);
    const { error, candidates } = await searchDiscogsCandidates({ artist: searchArtist, title: searchTitle });
    if (!candidates.length) {
        console.log(`[IDENTIFY-TAGS] "${fileName}": no usable candidates (${error || 'no-results'})`);
        return { status: error || 'no-results' };
    }

    const confirmed = resolveCandidatesAlone(candidates, { expectedTrackNumber: trackNumber, qualifier });
    if (!confirmed) {
        console.log(`[IDENTIFY-TAGS] "${fileName}": ambiguous, leaving untagged`);
        return { status: 'ambiguous' };
    }

    const update = {};
    if (needsArtist) update.artist = confirmed.artist;
    if (needsTitle) update.title = confirmed.title;
    if (needsAlbum && confirmed.album) update.album = confirmed.album;
    if (Object.keys(update).length === 0) return { status: 'no-track-match' };

    const success = NodeID3.update(update, filePath, ID3_OPTS);
    if (success !== true) throw new Error('NodeID3 failed to write tags');
    return {
        status: 'tagged',
        artist: update.artist ?? existing.artist,
        title: update.title ?? existing.title,
        album: update.album
    };
}

// Identify every mp3 directly inside one folder together, rather than file by file.
// A folder is rarely just one stray track off an album — it's almost always several
// tracks from the same release — so every pending track is looked up on Discogs
// first, and any release that comes up as a candidate for two or more different
// filenames in the folder is trusted as the folder's album even if a given track's
// own search alone would have been too ambiguous to act on.
async function identifyTracksInDirectory(dirPath, mp3Files) {
    const summary = newIdentifySummary();
    const pending = [];

    for (const file of mp3Files) {
        const fullPath = path.join(dirPath, file.name);
        const existing = NodeID3.read(fullPath, ID3_OPTS) || {};
        const needsArtist = isBlankTag(existing.artist);
        const needsTitle = isBlankTag(existing.title);
        const needsAlbum = isBlankTag(existing.album);
        if (!needsArtist && !needsTitle && !needsAlbum) {
            summary.alreadyTagged++;
            continue;
        }

        let searchArtist = null, searchTitle, qualifier = null, trackNumber = null;
        if (needsArtist || needsTitle) {
            const guess = guessArtistTitleFromFilename(file.name);
            searchTitle = guess ? guess.title : extractTitleOnlyFromFilename(file.name);
            if (!searchTitle) {
                summary.noMatch++;
                continue;
            }
            searchArtist = guess?.artist || null;
            qualifier = guess?.qualifier || null;
            trackNumber = extractLeadingTrackNumber(file.name);
        } else {
            searchArtist = existing.artist;
            searchTitle = existing.title;
        }

        pending.push({ fileName: file.name, fullPath, existing, needsArtist, needsTitle, needsAlbum, searchArtist, searchTitle, trackNumber, qualifier });
    }

    if (!pending.length) return summary;

    console.log(`[IDENTIFY-TAGS] Folder "${path.basename(dirPath)}": ${pending.length} track(s) to identify: ${pending.map(p => `"${p.fileName}" (title="${p.searchTitle}"${p.trackNumber ? `, track ${p.trackNumber}` : ''})`).join('; ')}`);

    // Pass 1: look every pending track up before deciding anything.
    const lookups = [];
    for (const p of pending) {
        const { error, candidates } = await searchDiscogsCandidates({ artist: p.searchArtist, title: p.searchTitle });
        lookups.push({ p, error, candidates });
    }

    // Pass 2: tally which underlying Discogs release (by master_id, so different
    // regional pressings of the same single/album count as the same album) each
    // pending track's candidates point at. Each file contributes at most one vote
    // per album — otherwise a single file whose own search happens to surface five
    // regional pressings of the correct album would look like "5 tracks agree" on
    // its own. A "strong" vote additionally has a candidate whose tracklist position
    // matches the track number implied by that file's own filename.
    const releaseVotes = new Map(); // groupKey -> { count, strongCount, sample }
    for (const { p, candidates } of lookups) {
        const groupsInThisFile = new Map(); // groupKey -> { isStrong, sample }
        for (const c of candidates) {
            const key = discogsGroupKey(c);
            const isStrong = !!(p.trackNumber && c.trackNumber === p.trackNumber);
            const existing = groupsInThisFile.get(key);
            groupsInThisFile.set(key, { isStrong: existing?.isStrong || isStrong, sample: existing?.sample || c });
        }
        for (const [key, { isStrong, sample }] of groupsInThisFile) {
            const v = releaseVotes.get(key) || { count: 0, strongCount: 0, sample };
            v.count++;
            if (isStrong) v.strongCount++;
            releaseVotes.set(key, v);
        }
    }

    if (releaseVotes.size) {
        console.log(`[IDENTIFY-TAGS] Folder "${path.basename(dirPath)}": album votes — ` +
            [...releaseVotes.entries()].map(([key, v]) => `${v.sample.artist} - "${v.sample.album}" (${key}): ${v.count} file(s), ${v.strongCount} at matching position`).join(' | '));
    }

    let winningGroupKey = null;
    let winningVotes = null;
    for (const [key, v] of releaseVotes) {
        if (v.count < 2) continue; // need corroboration from at least 2 different filenames
        if (!winningVotes || v.strongCount > winningVotes.strongCount ||
            (v.strongCount === winningVotes.strongCount && v.count > winningVotes.count)) {
            winningGroupKey = key;
            winningVotes = v;
        }
    }
    if (winningGroupKey) {
        console.log(`[IDENTIFY-TAGS] Folder "${path.basename(dirPath)}": corroborated album = ${winningVotes.sample.artist} - "${winningVotes.sample.album}" (${winningVotes.count} tracks agree)`);
    } else {
        console.log(`[IDENTIFY-TAGS] Folder "${path.basename(dirPath)}": no album corroborated by 2+ tracks — each track will be judged on its own`);
    }

    // Pass 3: tag each pending track — preferring the folder's corroborated album
    // when this track appears on it, falling back to judging the track alone.
    for (const { p, error, candidates } of lookups) {
        let confirmed = null;
        let via = null;

        if (winningGroupKey) {
            const match = candidates.find(c => discogsGroupKey(c) === winningGroupKey);
            if (match) {
                confirmed = { artist: match.artist, title: match.title, album: match.album };
                via = 'folder corroboration';
            }
        }

        if (!confirmed && candidates.length) {
            confirmed = resolveCandidatesAlone(candidates, { expectedTrackNumber: p.trackNumber, qualifier: p.qualifier });
            if (confirmed) via = 'resolved alone';
        }

        if (!confirmed) {
            if (!candidates.length) {
                if (error === 'no-track-match') summary.noTrackMatch++;
                else if (error === 'lookup-error') summary.lookupError++;
                else summary.noResults++;
            } else {
                summary.ambiguous++;
            }
            console.log(`[IDENTIFY-TAGS] "${p.fileName}": not confirmed (${candidates.length ? 'ambiguous' : (error || 'no-results')})`);
            continue;
        }

        const update = {};
        if (p.needsArtist) update.artist = confirmed.artist;
        if (p.needsTitle) update.title = confirmed.title;
        if (p.needsAlbum && confirmed.album) update.album = confirmed.album;
        if (Object.keys(update).length === 0) {
            summary.noTrackMatch++;
            console.log(`[IDENTIFY-TAGS] "${p.fileName}": confirmed via ${via} but nothing left to fill in`);
            continue;
        }

        try {
            const success = NodeID3.update(update, p.fullPath, ID3_OPTS);
            if (success !== true) throw new Error('NodeID3 failed to write tags');
            summary.tagged++;
            summary.details.push({
                file: p.fileName,
                artist: update.artist ?? p.existing.artist,
                title: update.title ?? p.existing.title,
                album: update.album
            });
            console.log(`[IDENTIFY-TAGS] "${p.fileName}": tagged via ${via} -> artist="${update.artist ?? p.existing.artist}" title="${update.title ?? p.existing.title}"${update.album ? ` album="${update.album}"` : ''}`);
        } catch (e) {
            console.warn(`[IDENTIFY-TAGS] Failed to write tags for ${p.fileName}: ${e.message}`);
            summary.errors++;
        }
    }

    return summary;
}

async function identifyDirectoryFromFilenames(dirPath) {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    const subdirs = entries.filter(e => e.isDirectory());
    const mp3Files = entries.filter(e => e.isFile() && path.extname(e.name).toLowerCase() === '.mp3');

    const summary = await identifyTracksInDirectory(dirPath, mp3Files);

    for (const dir of subdirs) {
        const sub = await identifyDirectoryFromFilenames(path.join(dirPath, dir.name));
        for (const key of Object.keys(summary)) {
            if (key !== 'details') summary[key] += sub[key];
        }
        summary.details.push(...sub.details);
    }

    return summary;
}

app.post('/api/local/identify-tags-from-filename', express.json(), async (req, res) => {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'id is required' });
    if (!settings.discogsToken) {
        return res.status(400).json({ error: 'Add a Discogs token in Settings first — it\'s needed to confirm filename guesses before tagging.' });
    }

    try {
        const localDir = path.join(__dirname, 'local');
        const safeId = path.normalize(id).replace(/^(\.\.(\/|\\|$))+/, '');
        const targetPath = path.join(localDir, safeId);

        if (!targetPath.startsWith(localDir)) return res.status(403).json({ error: 'Access denied' });
        if (!fs.existsSync(targetPath)) return res.status(404).json({ error: 'Target not found' });

        const stats = fs.statSync(targetPath);
        if (stats.isDirectory()) {
            terminalLog(`[IDENTIFY-TAGS] Scanning folder for filename-based tags: ${targetPath}`);
            const summary = await identifyDirectoryFromFilenames(targetPath);
            res.json({ success: true, ...summary });
        } else if (path.extname(targetPath).toLowerCase() === '.mp3') {
            const result = await identifySingleFileFromFilename(targetPath);
            res.json({ success: true, ...result });
        } else {
            res.status(400).json({ error: 'Not an mp3 file' });
        }
    } catch (err) {
        console.error('[IDENTIFY-TAGS] Server error:', err);
        res.status(500).json({ error: err.message });
    }
});

// --- Fix Track Order (a music folder's menu): looks the album up and proposes each track's
// number, later discs carrying on from earlier ones (see lib/track-order.js); apply writes them ---
function localFolderFromId(id) {
    const localDir = path.join(__dirname, 'local');
    const target = path.join(localDir, path.normalize(String(id || '')).replace(/^(\.\.(\/|\\|$))+/, ''));
    if (!target.startsWith(localDir + path.sep)) return null;
    try { return fs.statSync(target).isDirectory() ? target : null; } catch { return null; }
}

// { id, source?, releaseId? }: the folder, and a release to use instead of the best found
app.post('/api/local/track-order/preview', express.json(), async (req, res) => {
    const dir = localFolderFromId(req.body.id);
    if (!dir) return res.status(404).json({ error: 'Folder not found' });
    try {
        const choice = req.body.releaseId ? { source: req.body.source, id: req.body.releaseId } : null;
        const result = await previewTrackOrder(dir, { discogsToken: settings.discogsToken, choice });
        if (result.error) return res.status(404).json(result);
        console.log(`[TRACK-ORDER] "${path.basename(dir)}": ${result.release.source} "${result.release.title}" (${result.release.discs.join('+')} tracks), `
            + `${result.files.filter(f => f.proposed).length}/${result.files.length} files matched`);
        res.json(result);
    } catch (err) {
        console.error('[TRACK-ORDER] Preview failed:', err);
        res.status(500).json({ error: err.message });
    }
});

// Writes a track's number and disc ("13/25", "2/2"): MP3s by their ID3 tag, others by FFmpeg
// copying the audio as it is into a file with the new tags, which then replaces the old
const RETAG_WITH_FFMPEG = new Set(['.flac', '.m4a', '.ogg', '.opus']);
async function writeTrackOrderTags(filePath, { track, trackOf, disc, discOf }) {
    const ext = path.extname(filePath).toLowerCase();
    const trackText = `${track}/${trackOf}`, discText = `${disc}/${discOf}`;
    if (ext === '.mp3') {
        if (NodeID3.update({ trackNumber: trackText, partOfSet: discText }, filePath, ID3_OPTS) !== true) throw new Error('NodeID3 failed to write tags');
        stripId3v1(filePath);
        return;
    }
    if (!RETAG_WITH_FFMPEG.has(ext)) throw new Error(`Can't write tags to ${ext} files`);
    if (ffmpegUnavailable) throw new Error(`FFmpeg is needed to retag ${ext} files`);
    const tmp = path.join(path.dirname(filePath), `.retag-${crypto.randomUUID()}${ext}`);
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', filePath, '-map', '0', '-c', 'copy', '-map_metadata', '0',
        '-metadata', `track=${trackText}`, '-metadata', `disc=${discText}`];
    // Vorbis comments keep the totals in tags of their own, which would otherwise be left as they were
    if (ext !== '.m4a') args.push('-metadata', `TRACKTOTAL=${trackOf}`, '-metadata', `DISCTOTAL=${discOf}`);
    try {
        await execFileAsync('ffmpeg', [...args, tmp], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
        await fs.promises.rename(tmp, filePath);
    } catch (err) {
        await fs.promises.rm(tmp, { force: true }).catch(() => { });
        throw new Error(err.stderr?.trim().split('\n').pop() || err.message);
    }
}

// { id, changes: [{ rel, track, trackOf, disc, discOf }] }: rel is a file's path within the folder
app.post('/api/local/track-order/apply', express.json({ limit: '2mb' }), async (req, res) => {
    const dir = localFolderFromId(req.body.id);
    if (!dir) return res.status(404).json({ error: 'Folder not found' });
    const whole = v => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 9999;
    const changes = Array.isArray(req.body.changes) ? req.body.changes : [];
    if (!changes.length) return res.status(400).json({ error: 'Nothing to change' });
    if (changes.some(c => !whole(c.track) || !whole(c.trackOf) || !whole(c.disc) || !whole(c.discOf))) {
        return res.status(400).json({ error: 'Track and disc numbers must be whole numbers' });
    }
    let written = 0;
    const failed = [];
    for (const c of changes) {
        const filePath = path.join(dir, path.normalize(String(c.rel || '')).replace(/^(\.\.(\/|\\|$))+/, ''));
        if (!filePath.startsWith(dir + path.sep) || !fs.existsSync(filePath)) { failed.push({ rel: c.rel, error: 'File not found' }); continue; }
        try {
            await writeTrackOrderTags(filePath, { track: Number(c.track), trackOf: Number(c.trackOf), disc: Number(c.disc), discOf: Number(c.discOf) });
            written++;
        } catch (err) {
            console.warn(`[TRACK-ORDER] "${c.rel}": ${err.message}`);
            failed.push({ rel: c.rel, error: err.message });
        }
    }
    console.log(`[TRACK-ORDER] "${path.basename(dir)}": ${written} file(s) retagged${failed.length ? `, ${failed.length} failed` : ''}`);
    res.json({ written, failed });
});

// Many MP3s carry an old ID3v1 tag (last 128 bytes) alongside the ID3v2 one NodeID3 edits, and
// readers such as music-metadata can prefer its stale values (e.g. the track number). Once the
// ID3v2 tag has been rewritten, the v1 copy is redundant, so drop it.
function stripId3v1(filePath) {
    const fd = fs.openSync(filePath, 'r+');
    try {
        const size = fs.fstatSync(fd).size;
        if (size <= 128) return false;
        const buf = Buffer.alloc(3);
        fs.readSync(fd, buf, 0, 3, size - 128);
        if (buf.toString('latin1') !== 'TAG') return false;
        fs.ftruncateSync(fd, size - 128);
        return true;
    } finally { fs.closeSync(fd); }
}

app.post('/api/local/write-tags', express.json(), async (req, res) => {
    const { uri, artist, album, albumartist, title, year, trackno, trackof } = req.body;
    if (!uri) return res.status(400).json({ error: 'uri is required' });
    for (const v of [trackno, trackof]) {
        if (v !== undefined && v !== null && !/^\d{0,4}$/.test(String(v).trim())) {
            return res.status(400).json({ error: 'Track number and track count must be whole numbers' });
        }
    }

    try {
        const localDir = path.join(__dirname, 'local');
        const url = new URL(uri);
        const relPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
        const filePath = path.join(localDir, path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, ''));

        if (!filePath.startsWith(localDir)) return res.status(403).json({ error: 'Access denied' });
        if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

        const tags = {};
        if (artist !== undefined) tags.artist = artist;
        if (album !== undefined) tags.album = album;
        if (albumartist !== undefined) tags.performerInfo = albumartist; // TPE2
        if (title !== undefined) tags.title = title;
        if (year !== undefined) tags.year = year === null ? '' : String(year);
        if (trackno !== undefined || trackof !== undefined) {
            // Both live in one TRCK frame ("3/12"), so change one and keep the other as it is
            const [curNo = '', curOf = ''] = String((NodeID3.read(filePath, ID3_OPTS) || {}).trackNumber || '').split('/');
            const no = trackno !== undefined ? String(trackno).trim() : curNo.trim();
            const of = trackof !== undefined ? String(trackof).trim() : curOf.trim();
            tags.trackNumber = !no && !of ? '' : !of ? no : `${no || 0}/${of}`;
        }

        if (Object.keys(tags).length === 0) return res.status(400).json({ error: 'No editable field was supplied' });

        const success = NodeID3.update(tags, filePath, ID3_OPTS);
        if (success !== true) throw new Error('NodeID3 failed to write tags');
        stripId3v1(filePath);

        res.json({ success: true });
    } catch (err) {
        console.error('[WRITE-TAGS]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Identify a track via its acoustic fingerprint (Chromaprint/fpcalc) and the
// AcoustID web service. Returns a best-guess {title, artist, album, year} for the
// client to pre-fill the editable fields with — nothing is written to the file here.
app.post('/api/local/acoustid-identify', express.json(), async (req, res) => {
    const { uri } = req.body;
    if (!uri) return res.status(400).json({ error: 'uri is required' });
    if (!settings.acoustidKey) {
        return res.status(400).json({ error: 'Add an AcoustID API key in Settings → Integrations first.' });
    }
    if (fpcalcUnavailable) {
        return res.status(400).json({ error: 'fpcalc (Chromaprint) is not installed on the server. Install it and restart to use AcoustID.' });
    }

    try {
        const localDir = path.join(__dirname, 'local');
        const url = new URL(uri);
        const relPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
        const filePath = path.join(localDir, path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, ''));
        if (!filePath.startsWith(localDir)) return res.status(403).json({ error: 'Access denied' });
        if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

        // 1. Fingerprint the audio. Use fpcalc's default KEY=VALUE output rather
        // than -json so older Chromaprint builds work too.
        let fingerprint, duration;
        try {
            const { stdout } = await execFileAsync('fpcalc', [filePath], { maxBuffer: 4 * 1024 * 1024, windowsHide: true });
            fingerprint = (stdout.match(/^FINGERPRINT=(.+)$/m) || [])[1]?.trim();
            duration = Math.round(parseFloat((stdout.match(/^DURATION=([\d.]+)/m) || [])[1]));
        } catch (e) {
            console.warn('[ACOUSTID] fpcalc failed:', e.message);
            return res.status(502).json({ error: 'Could not fingerprint this file' });
        }
        if (!fingerprint || !duration) return res.status(502).json({ error: 'fpcalc returned an empty fingerprint' });

        // 2. Look it up. POST (form-encoded) so long fingerprints don't blow the URL length limit.
        const form = new URLSearchParams();
        form.set('client', settings.acoustidKey);
        form.set('meta', 'recordings releasegroups releases');
        form.set('duration', String(duration));
        form.set('fingerprint', fingerprint);

        const resp = await axios.post('https://api.acoustid.org/v2/lookup', form.toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'AMMUI/1.0 (+https://github.com/abbeytek/ammui)'
            },
            timeout: 15000
        });

        if (resp.data.status !== 'ok') {
            return res.status(502).json({ error: `AcoustID: ${resp.data.error?.message || 'lookup failed'}` });
        }

        const SCORE_MIN = 0.5;
        const results = (resp.data.results || []).filter(r => (r.score || 0) >= SCORE_MIN && r.recordings?.length);
        results.sort((a, b) => (b.score || 0) - (a.score || 0));
        const best = results[0];
        if (!best) {
            terminalLog(`[ACOUSTID] ${path.basename(filePath)} → no confident match`);
            return res.json({ match: false });
        }

        const rec = best.recordings.find(r => r.title) || best.recordings[0];
        const artist = (rec.artists || []).map(a => a.name).join(', ') || null;

        const rgs = rec.releasegroups || [];
        const rg = rgs.find(g => (g.type || '').toLowerCase() === 'album') || rgs[0] || null;
        const album = rg ? rg.title : null;

        let year = null;
        for (const rel of (rec.releases || [])) {
            const y = rel.date?.year;
            if (y && (!year || y < year)) year = y;
        }

        terminalLog(`[ACOUSTID] ${path.basename(filePath)} → "${rec.title}" / "${artist}" (score ${best.score.toFixed(2)})`);

        res.json({
            match: true,
            score: best.score,
            title: rec.title || null,
            artist,
            album,
            year,
            recordingId: rec.id || null
        });
    } catch (err) {
        console.error('[ACOUSTID]', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/local/write-tags-to-folder', express.json(), async (req, res) => {
    const { uri, field, value } = req.body;
    if (!uri || !field || value === undefined) return res.status(400).json({ error: 'uri, field, and value are required' });
    if (!['artist', 'album', 'albumartist', 'trackof', 'year'].includes(field)) return res.status(400).json({ error: 'Invalid field' });
    if (field === 'trackof' && !/^\d{1,4}$/.test(String(value).trim())) return res.status(400).json({ error: 'Track count must be a whole number' });

    try {
        const localDir = path.join(__dirname, 'local');
        const url = new URL(uri);
        const relPath = decodeURIComponent(url.pathname).replace('/local-files/', '');
        const filePath = path.join(localDir, path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, ''));
        if (!filePath.startsWith(localDir)) return res.status(403).json({ error: 'Access denied' });

        const folderPath = path.dirname(filePath);
        const audioExts = new Set(['.mp3', '.flac', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.wma', '.aiff']);

        const tagKey = field === 'albumartist' ? 'performerInfo' : field;
        const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
        let updated = 0;
        const failed = [];
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (!audioExts.has(path.extname(entry.name).toLowerCase())) continue;
            const target = path.join(folderPath, entry.name);
            // One unreadable file shouldn't stop the rest of the folder being updated
            try {
                let tags = { [tagKey]: value };
                if (field === 'trackof') {
                    // Set the total on every track but keep each track's own number
                    const [curNo = ''] = String((NodeID3.read(target, ID3_OPTS) || {}).trackNumber || '').split('/');
                    tags = { trackNumber: `${curNo.trim() || 0}/${String(value).trim()}` };
                }
                const result = NodeID3.update(tags, target, ID3_OPTS);
                if (result === true) { stripId3v1(target); updated++; }
                else failed.push(entry.name);
            } catch (e) {
                console.error(`[WRITE-TAGS-FOLDER] ${entry.name}:`, e.message);
                failed.push(entry.name);
            }
        }

        terminalLog(`[WRITE-TAGS] Copied ${field}="${value}" to ${updated} files in ${folderPath}${failed.length ? ` (${failed.length} failed: ${failed.join(', ')})` : ''}`);
        res.json({ success: true, updated, failed });
    } catch (err) {
        console.error('[WRITE-TAGS-FOLDER]', err.message);
        res.status(500).json({ error: err.message });
    }
});

async function syncSingleFile(filePath, opts = {}) {
    const albumDir = path.dirname(filePath);
    const artistDir = path.dirname(albumDir);

    const album = path.basename(albumDir);
    const artist = path.basename(artistDir);

    if (artist === 'local' || artist === '.') {
        throw new Error('Could not determine artist/album from path structure. Expected: Artist/Album/File.mp3');
    }

    const tags = { artist, album };
    if (opts.includeAlbumArtist) tags.performerInfo = artist; // TPE2
    const success = NodeID3.update(tags, filePath, ID3_OPTS);
    if (success !== true) throw new Error('Failed to update tags in file');
    return { artist, album };
}

async function processDirectory(dirPath, opts = {}) {
    let count = 0;
    const items = await fs.promises.readdir(dirPath, { withFileTypes: true });

    for (const item of items) {
        const fullPath = path.join(dirPath, item.name);
        if (item.isDirectory()) {
            count += await processDirectory(fullPath, opts);
        } else if (item.isFile()) {
            const ext = path.extname(item.name).toLowerCase();
            if (['.mp3', '.flac', '.m4a', '.aac', '.wav'].includes(ext)) {
                try {
                    await syncSingleFile(fullPath, opts);
                    count++;
                } catch (e) {
                    console.warn(`[TAGS] Skipping file ${item.name}: ${e.message}`);
                }
            }
        }
    }
    return count;
}


app.post('/api/playlist/:udn/queue-tag', express.json(), async (req, res) => {
    const { udn } = req.params;
    const { tag } = req.body;

    if (!tag) return res.status(400).json({ error: 'Tag is required' });

    const rendererDevice = Array.from(devices.values()).find(d => d.udn === udn);
    if (!rendererDevice || rendererDevice.loading) return res.status(404).json({ error: 'Renderer not found or still discovering' });

    const uris = getKeysByTag(tag).map(mediaUrlFromKey)
        .filter(uri => uri && uri.split('?')[0].match(/\.(mp3|flac|wav|aac|m4a|ogg|wma|aiff|alac)$/i));

    if (uris.length === 0) {
        return res.json({ success: true, count: 0 });
    }

    try {
        const renderer = getRenderer(rendererDevice);

        // Clear playlist and start fresh like play-folder
        await renderer.clearPlaylist();

        let lastId = 0;

        for (const uri of uris) {
            // The file name (without extension) stands in for any tag the file doesn't have - untagged
            // files, and ones whose metadata can't be read, would otherwise show as "Unknown Item"
            const fileName = (() => {
                const name = (uri.split('?')[0].match(/[^\/\\]+$/) || [''])[0];
                try { return decodeURIComponent(name); } catch { return name; }
            })();
            let title = fileName.replace(/\.[^.]+$/, '') || 'Unknown Item';
            let artist = '';
            let album = '';

            try {
                // Try grabbing metadata for correct track name and artist presentation
                const metadata = await getTrackMetadata(uri);
                if (metadata && metadata.common) {
                    if (metadata.common.title) title = metadata.common.title;
                    if (metadata.common.artist) artist = metadata.common.artist;
                    if (metadata.common.album) album = metadata.common.album;
                }
            } catch (e) {
                console.warn(`[TAGS] Couldn't read metadata for ${fileName}: ${e.message}`);
            }

            const track = {
                uri,
                title,
                artist,
                album,
                albumArtUrl: `http://${getLocalIp()}:${port}/api/art/local?uri=${encodeURIComponent(uri)}`,
                class: fileName.match(/\.(jpg|jpeg|png|gif|webp)$/i) ? 'object.item.imageItem.photo'
                    : fileName.match(/\.(mp4|mkv|avi|mov)$/i) ? 'object.item.videoItem'
                        : 'object.item.audioItem.musicTrack'
            };
            console.log(`[TAGS] Queued: ${title} - Art: ${track.albumArtUrl}`);
            lastId = await renderer.insertTrack(track, lastId);
        }

        // Play the first track added
        let ids = await renderer.getIdArray();
        if (ids.length > 0) {
            await renderer.seekId(ids[0]);
        }

        res.json({ success: true, count: uris.length });
    } catch (err) {
        console.error('Queue tag failed:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/logs', (req, res) => {
    const ssdpData = {};
    for (const [ip, data] of ssdpRegistry.entries()) {
        let name = 'Unknown Device';
        // Try to find a friendly name from our discovered devices
        for (const device of devices.values()) {
            try {
                if (device.location && new URL(device.location).hostname === ip) {
                    name = device.friendlyName;
                    if (name && name !== 'Discovering...') break;
                }
            } catch (e) { }
        }

        ssdpData[ip] = {
            name,
            lastSeen: new Date(data.lastSeen).toLocaleTimeString(),
            services: Array.from(data.services)
        };
    }
    res.json({ logs: serverLogs, ssdp: ssdpData });
});

app.get('/api/db-stats', (req, res) => {
    try {
        res.json(getDbStats());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/youtube/clear-non-official', (req, res) => {
    try {
        res.json({ success: true, cleared: clearNonOfficialYoutubeMatches() });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/logs/clear', (req, res) => {
    clearServerLogs();
    res.json({ success: true });
});

// 404 Handler - MUST BE LAST
app.use((req, res) => {
    terminalLog(`[${new Date().toISOString()}] [404] ${req.method} ${req.url}`);
    res.status(404).json({ error: `Not Found: ${req.method} ${req.url}` });
});

// Global Error Handler
app.use((err, req, res, next) => {
    console.error(`[ERROR] ${err.stack}`);
    res.status(500).json({ error: err.message || 'Internal Server Error' });
});
