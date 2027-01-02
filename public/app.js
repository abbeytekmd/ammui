(function () {
    window.appLogs = [];
    const MAX_LOGS = 500;

    const originalLog = console.log;
    const originalError = console.error;
    const originalWarn = console.warn;

    function getTimestamp() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');
        const ms = String(now.getMilliseconds()).padStart(3, '0');
        return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${ms}`;
    }

    // Same idea as the server's categorize(): the leading "[TAG]" names the log type.
    function categorizeLog(message) {
        const tag = /^\s*\[([^\]]{1,40})\]/.exec(message);
        if (!tag) return 'GENERAL';
        const name = tag[1].trim().toUpperCase();
        return name.startsWith('YOUTUBE') ? 'YOUTUBE' : name.replace(/\s+/g, '-');
    }
    window.categorizeLog = categorizeLog;

    function captureLog(type, source, ...args) {
        const timestamp = getTimestamp();
        const message = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : arg).join(' ');

        const category = categorizeLog(message);
        window.appLogs.push({ type, timestamp, message, source, category });
        if (window.appLogs.length > MAX_LOGS) {
            window.appLogs.shift();
        }

        const consoleList = document.getElementById('console-log-list');
        if (consoleList && settingsTabOpen('logs')) {
            appendLogToUI({ type, timestamp, message, source, category });
        }
    }

    console.log = (...args) => {
        captureLog('log', 'CLIENT', ...args);
        originalLog(`[${getTimestamp()}]`, ...args);
    };

    console.error = (...args) => {
        captureLog('error', 'CLIENT', ...args);
        originalError(`[${getTimestamp()}]`, ...args);
    };

    console.warn = (...args) => {
        captureLog('warn', 'CLIENT', ...args);
        originalWarn(`[${getTimestamp()}]`, ...args);
    };
})();

// Constants
const LOCAL_SERVER_UDN = 'uuid:ammui-local-media-server';
const BROWSER_PLAYER_UDN = 'uuid:ammui-browser-player';

const deviceListElement = document.getElementById('device-list');
const serverListElement = document.getElementById('server-list');
const rendererCount = document.getElementById('renderer-count');
const serverCount = document.getElementById('server-count');
const tabRendererCount = document.getElementById('tab-renderer-count');
const tabServerCount = document.getElementById('tab-server-count');

const playlistItems = document.getElementById('playlist-items');
const playlistCount = document.getElementById('playlist-count');

const browserContainer = document.getElementById('browser-container');
const browserItems = document.getElementById('browser-items');
const browserBreadcrumbs = document.getElementById('browser-breadcrumbs');

const serverModal = document.getElementById('server-modal');
const rendererModal = document.getElementById('renderer-modal');
const serverSettingsModal = document.getElementById('settings-view'); // Settings is a full view now, not a dialog
const manageRendererList = document.getElementById('manage-renderer-list');
const manageServerList = document.getElementById('manage-server-list');
const manageAirPlayList = document.getElementById('manage-airplay-list');
const castModal = document.getElementById('cast-modal');
const modalCastList = document.getElementById('modal-cast-list');
const floatingBtn = document.getElementById('floating-nav-btn');
const navBtnLabel = document.getElementById('nav-btn-label');

// Until the user sets their own, the local server's home folders are its three created folders.
function applyDefaultLocalHomes() {
    const defaults = { music: 'music', photo: 'pictures', video: 'videos' };
    for (const [type, folder] of Object.entries(defaults)) {
        try {
            const key = `serverHomeLocations_${type}`;
            const homes = JSON.parse(localStorage.getItem(key) || '{}');
            if (homes[LOCAL_SERVER_UDN]) continue;
            homes[LOCAL_SERVER_UDN] = [{ id: '0', title: 'Root' }, { id: folder, title: folder }];
            localStorage.setItem(key, JSON.stringify(homes));
        } catch (e) { }
    }
}

let currentDevices = [];
// Each library section (music/photo/video) remembers its own player, so e.g. videos can
// play directly in the browser while music goes to a remote speaker. Sections without a
// choice of their own start from the player used before (the single, shared setting),
// so picking a player for one section never changes what the others use.
for (const mode of ['music', 'photo', 'video']) {
    const shared = localStorage.getItem('selectedRendererUdn');
    if (shared && !localStorage.getItem(`selectedRendererUdn_${mode}`)) {
        localStorage.setItem(`selectedRendererUdn_${mode}`, shared);
    }
}
let selectedRendererUdn = localStorage.getItem(`selectedRendererUdn_${localStorage.getItem('currentBrowserMode') || 'music'}`)
    || localStorage.getItem('selectedRendererUdn');
let selectedServerUdn = localStorage.getItem('selectedServerUdn');
applyDefaultLocalHomes();
let browsePath = [{ id: '0', title: 'Root' }];
let currentBrowserMode = localStorage.getItem('currentBrowserMode') || 'music';
let currentBrowserItems = [];
let browserRenderSeq = 0; // bumped on every renderBrowser() call, so stale async video lookups can be dropped
const youtubeVideoCache = new Map(); // "artist|title" → { status: 'found'|'unsearched'|'none', videoId, embeddable }
let youtubeCanSearch = false; // server has a YouTube API key (and quota), so unsearched tracks can be searched online
let ytDlpAvailable = false; // set from the first /api/youtube/video response; lets non-embeddable videos still play locally
let localVideoVolume = parseFloat(localStorage.getItem('localVideoVolume') || '1'); // 0–1, remembered across visits since local playback can come in much louder than expected
let currentPlaylistItems = [];
let currentTrackId = null;
let currentTransportState = 'Stopped';
let currentPositionSeconds = 0;
let durationSeconds = 0;
let lastStatusFetchTime = 0; // Initialize to 0 to prevent interpolation before first sync
let lastStatusPositionSeconds = 0;
let isUserDraggingSlider = false;
let currentExistingLetters = [];
let currentArtworkQuery = '';
let currentArtworkUrl = '';
let failedArtworkQueries = new Set(); // Track failed artwork queries to avoid retrying
let triedArtworkUrls = []; // URLs already tried for the current track (for retry skipping)
let triedArtworkQueryKey = ''; // which query the triedArtworkUrls belong to
let currentLyrics = null; // { lines: [{time, text}] } or null when unavailable/unsynced
let lyricsTrackKey = ''; // artist|title|album for the track currentLyrics was fetched for
let lyricsActiveLineIndex = -1;
const artworkOverrides = new Map(JSON.parse(localStorage.getItem('artworkOverrides') || '[]')); // uri → manually chosen url, persisted across refreshes
let browseScrollPositions = {}; // folder ID → { top, anchorIndex, anchorDelta } scroll anchor
let rendererFailureCount = 0;
const MAX_RENDERER_FAILURES = 2;
let currentInfoUri = null;
let currentInfoTrack = null;
let currentFileTags = [];
let allLibraryTags = [];
let isRendererOffline = false;

function setRendererOffline(state, caller = 'unknown') {
    if (isRendererOffline === state) return;
    isRendererOffline = state;
    console.log(`[OFFLINE-SYNC] Renderer offline state changed to: ${state} for ${selectedRendererUdn} (triggered by ${caller})`);

    if (state) {
        console.warn(`[OFFLINE-SYNC] Device ${selectedRendererUdn} is now OFFLINE. (Source: ${caller})`);
        // When going offline, also update UI immediately
        const playlistItems = document.getElementById('playlist-items');
        if (playlistItems) {
            playlistItems.innerHTML = `<div class="error">Device offline or unreachable. <button class="btn-control primary" style="margin-top: 0.5rem; padding: 0.4rem 1rem;" onclick="handleRetry()">Retry</button></div>`;
        }
    } else {
        console.log(`[OFFLINE-SYNC] Device ${selectedRendererUdn} is now ONLINE. (Source: ${caller})`);
    }

    renderDevices();
    updateTransportControls();
    updateStopAfterTrackButton();
}

async function handleRetry() {
    if (!selectedRendererUdn) return;
    console.log(`[OFFLINE-SYNC] Manual retry initiated for ${selectedRendererUdn}`);
    if (!await tryRendererOnline('HandleRetrySuccess')) showToast('Device still unreachable', 'error', 2000);
}

// Instead of immediately turning green, we try to fetch status first; if it succeeds, THEN we turn
// green. Used by the Retry button and, quietly, by the status poll while the renderer is offline
// (a player can drop out briefly, e.g. while the server its music came from goes away).
async function tryRendererOnline(caller) {
    const udn = selectedRendererUdn;
    rendererFailureCount = 0;
    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(udn)}/status`);
        if (!response.ok) {
            console.warn(`[OFFLINE-SYNC] Retry failed: Status endpoint returned ${response.status}`);
            return false;
        }
        if (udn !== selectedRendererUdn || !isRendererOffline) return true;
        setRendererOffline(false, caller);
        fetchPlaylist(udn);
        fetchVolume();
        return true;
    } catch (err) {
        console.error(`[OFFLINE-SYNC] Retry failed: ${err.message}`);
        return false;
    }
}
let stopAfterTrack = false; // When true, stop playback after current track ends
let lastTransportActionTime = 0; // Timestamp to prevent stale status overrides
let currentDeviceName = 'AMMUI';
let slideshow;
let screensaverConfig = { serverUdn: null, objectId: null };
const IDLE_TIMEOUT_MS = 60000; // 1 minute
let lastReportedTrackKey = null;

let manualRotations = {}; // Client-side cache of saved photo rotations, by item.key (server name + path)

let browserViewMode = localStorage.getItem('browserViewMode') || 'list';
let selectedPhotos = new Set(); // URIs of selected photos for batch operations
let airplayScanInterval = null;
let isAirPlayScanRunning = false;
let pendingCastIndex = null;

function isImageItem(item) {
    return item && item.type === 'item' && ((item.class && item.class.includes('imageItem')) || (item.protocolInfo && item.protocolInfo.includes('image/')));
}

function isVideoItem(item) {
    return item && item.type === 'item' && ((item.class && item.class.includes('videoItem')) || (item.protocolInfo && item.protocolInfo.includes('video/')));
}

// Parse a loose date string (dc:date / EXIF date from the media server) to a ms
// timestamp, or null. Handles YYYY, YYYY-MM, YYYY-MM-DD and full ISO.
function parseLooseDate(s) {
    if (!s) return null;
    s = String(s).trim();
    let m = s.match(/^((?:19|20)\d{2})-(\d{2})-(\d{2})/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
    m = s.match(/^((?:19|20)\d{2})-(\d{2})$/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, 1);
    m = s.match(/^((?:19|20)\d{2})$/);
    if (m) return Date.UTC(+m[1], 0, 1);
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : t;
}

// Extract a date embedded in a filename to a ms timestamp, or null. Mirrors the
// server's extractDateFromString() so browser ordering matches "Identify Date
// from Filename".
function dateFromFilename(str) {
    if (!str) return null;
    let m;
    m = str.match(/\b((?:19|20)\d{2})[-_.](0[1-9]|1[0-2])[-_.](0[1-9]|[12]\d|3[01])\b/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
    m = str.match(/\b((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])([0-5]\d)([0-5]\d)\b/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    m = str.match(/\b((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
    m = str.match(/\b((?:19|20)\d{2})[-_.](0[1-9]|1[0-2])\b/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, 1);
    m = str.match(/\b((?:19|20)\d{2})\b/);
    if (m) return Date.UTC(+m[1], 0, 1);
    m = str.match(/^(\d{2})[-_.](\d{2})[-_.](\d{2})_/);
    if (m) { const yy = +m[3]; return Date.UTC(yy >= 70 ? 1900 + yy : 2000 + yy, +m[2] - 1, +m[1]); }
    m = str.match(/^(\d{2})[-_.](\d{2})[-_.](\d{2})/);
    if (m) { const yy = +m[1]; return Date.UTC(yy >= 70 ? 1900 + yy : 2000 + yy, +m[2] - 1, +m[3]); }
    return null;
}

// Chronological sort key for a photo browser item: earliest first, with undated
// photos pushed to the end.
function photoDateSortKey(item) {
    const fromMeta = parseLooseDate(item.year || item.date);
    if (fromMeta != null) return fromMeta;
    const fromName = dateFromFilename(item.title);
    if (fromName != null) return fromName;
    return Number.MAX_SAFE_INTEGER;
}

// Local Disabling
let localDisabledDevices = new Set();
try {
    const storedLocalDisabled = localStorage.getItem('localDisabledDevices');
    if (storedLocalDisabled) {
        localDisabledDevices = new Set(JSON.parse(storedLocalDisabled));
    }
} catch (e) {
    console.warn('Failed to load local disabled devices:', e);
}

function isLocalDisabled(udn) {
    if (!udn) return false;
    return localDisabledDevices.has(udn);
}

function toggleLocalDisabled(udn) {
    if (localDisabledDevices.has(udn)) {
        localDisabledDevices.delete(udn);
    } else {
        localDisabledDevices.add(udn);
    }
    localStorage.setItem('localDisabledDevices', JSON.stringify(Array.from(localDisabledDevices)));
    renderManageDevices();
    renderDevices();
}

function showToast(message, type = 'error', duration = 5000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icon = document.createElement('div');
    icon.className = 'toast-icon';
    if (type === 'error') {
        icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>';
    } else {
        icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>';
    }

    const msgEl = document.createElement('div');
    msgEl.className = 'toast-message';
    msgEl.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'toast-close';
    closeBtn.innerHTML = '✕';
    closeBtn.onclick = () => {
        toast.classList.add('toast-fade-out');
        setTimeout(() => toast.remove(), 300);
    };

    toast.appendChild(icon);
    toast.appendChild(msgEl);
    toast.appendChild(closeBtn);

    container.appendChild(toast);

    if (duration > 0) {
        setTimeout(() => {
            if (toast.parentElement) {
                toast.classList.add('toast-fade-out');
                setTimeout(() => toast.remove(), 300);
            }
        }, duration);
    }
}

async function fetchDevices() {
    try {
        const response = await fetch('/api/devices');
        const devices = await response.json();

        if (JSON.stringify(devices) !== JSON.stringify(currentDevices)) {
            currentDevices = devices;
            renderDevices();

            // Also refresh the management UI if it's currently open
            if (settingsTabOpen('servers') || settingsTabOpen('players')) {
                renderManageDevices();
            }
        }

    } catch (err) {
        console.error('Failed to fetch devices:', err);
    }
}

async function selectServer(udn) {
    if (!udn) return;
    selectedServerUdn = udn;
    localStorage.setItem('selectedServerUdn', udn);
    closeServerModal();
    renderDevices();
    updateBrowserModeTabs();

    if (window.innerWidth <= 1100) {
        switchView('browser');
    }

    browserContainer.style.display = 'flex';

    // Prioritize last browsed path, then home location, then root
    let lastPaths = {};
    let homeLocations = {};
    const mode = currentBrowserMode || 'music';
    try {
        const storedLast = localStorage.getItem(`serverLastPaths_${mode}`);
        if (storedLast) lastPaths = JSON.parse(storedLast);

        const storedHome = localStorage.getItem(`serverHomeLocations_${mode}`);
        if (storedHome) homeLocations = JSON.parse(storedHome);
    } catch (e) {
        console.error('Failed to parse paths:', e);
    }

    const pathToUse = lastPaths[udn] || homeLocations[udn] || [{ id: '0', title: 'Root' }];

    try {
        browsePath = pathToUse;
        updateBreadcrumbs();
        const lastFolder = browsePath[browsePath.length - 1];
        await browse(udn, lastFolder.id);
    } catch (e) {
        console.error('Failed to navigate to saved path:', e);
        browsePath = [{ id: '0', title: 'Root' }];
        updateBreadcrumbs();
        await browse(udn, '0');
    }
}

function rememberRenderer(udn) {
    selectedRendererUdn = udn;
    localStorage.setItem('selectedRendererUdn', udn);
    localStorage.setItem(`selectedRendererUdn_${currentBrowserMode}`, udn);
}

async function selectDevice(udn, { fromModeSwitch = false } = {}) {
    rememberRenderer(udn);
    closeRendererModal();

    // Reset offline state BEFORE rendering
    rendererFailureCount = 0;
    setRendererOffline(false, 'selectDevice');
    stopAfterTrack = false;

    renderDevices();
    updateTransportControls();

    if (window.innerWidth <= 1100 && !fromModeSwitch) {
        switchView('playlist');
    }

    playlistItems.innerHTML = '<div class="loading">Loading playlist...</div>';

    currentArtworkQuery = '';
    currentArtworkUrl = '';
    failedArtworkQueries.clear();
    hideAllPlayerArt();
    await fetchPlaylist(udn);
    await fetchVolume();
}


function normalizeTitle(s) {
    return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function enrichWithDiscogs(items) {
    const audioTracks = items.filter(i => i.type === 'item' && !isImageItem(i) && !isVideoItem(i));
    if (audioTracks.length === 0) return;
    if (audioTracks.some(t => t.trackNumber > 0)) return; // already have track numbers

    const album = audioTracks[0].album;
    const artist = audioTracks[0].artist;
    if (!album || !artist) return;
    // Only enrich if all tracks share the same album
    if (!audioTracks.every(t => t.album === album)) return;

    try {
        const resp = await fetch(`/api/discogs/tracklist?artist=${encodeURIComponent(artist)}&album=${encodeURIComponent(album)}`);
        if (!resp.ok) return;
        const data = await resp.json();
        if (!data.tracks || data.tracks.length === 0) return;

        for (const item of audioTracks) {
            const norm = normalizeTitle(item.title);
            const match = data.tracks.find(t => normalizeTitle(t.title) === norm);
            if (match) {
                item.trackNumber = match.trackNumber;
                item.discNumber = match.discNumber;
            }
        }
    } catch (e) {
        console.warn('[Discogs] enrichment failed:', e);
    }
}

// Ids of library items deleted in the last few seconds. Windows can keep listing a deleted folder
// for a moment while something else still has it open, so listings leave them out meanwhile.
const recentlyDeletedIds = new Set();

function rememberDeleted(id) {
    recentlyDeletedIds.add(id);
    setTimeout(() => recentlyDeletedIds.delete(id), 10000);
}

async function browse(udn, objectId) {
    browserItems.innerHTML = '<div class="loading">Browsing...</div>';
    try {
        const response = await fetch(`/api/browse/${encodeURIComponent(udn)}?objectId=${encodeURIComponent(objectId)}`);
        if (!response.ok) throw new Error('Failed to browse server');
        const data = await response.json();
        if (recentlyDeletedIds.size && udn === LOCAL_SERVER_UDN) data.items = data.items.filter(i => !recentlyDeletedIds.has(i.id));
        await enrichWithDiscogs(data.items);
        renderBrowser(data.items);
    } catch (err) {
        console.error('Browse error:', err);
        browserItems.innerHTML = `<div class="error">Error: ${err.message}</div>`;
    }
}

function updateBreadcrumbs() {
    const mode = currentBrowserMode || 'music';
    const homeIndicator = `
        <button id="btn-go-${mode}-home" class="btn-control home-breadcrumb-btn" onclick="goHome('${mode}')" title="Go to ${mode} home">
            ${mode === 'music' ? `
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M9 18V5l12-2v13"></path>
                    <circle cx="6" cy="18" r="3"></circle>
                    <circle cx="18" cy="16" r="3"></circle>
                </svg>
            ` : mode === 'video' ? `
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect>
                    <line x1="8" y1="21" x2="16" y2="21"></line>
                    <line x1="12" y1="17" x2="12" y2="21"></line>
                    <path d="M10 8l5 3-5 3V8z" fill="currentColor"></path>
                </svg>
            ` : `
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                    <circle cx="8.5" cy="8.5" r="1.5"></circle>
                    <polyline points="21 15 16 10 5 21"></polyline>
                </svg>
            `}
            <span class="home-btn-label">Home</span>
        </button>
        <span class="breadcrumb-separator" style="margin-right: 0.5rem"></span>
    `;

    const separator = '<span class="breadcrumb-separator">/</span>';
    const ellipsis = '<span class="breadcrumb-separator" style="opacity:0.5; margin:0 0.3rem">...</span>';

    // 1. Try rendering full path
    browserBreadcrumbs.innerHTML = homeIndicator + browsePath.map((item, index) => `
        <span class="breadcrumb-item" onclick="navigateToPath(${index})">${item.title}</span>
    `).join(separator);

    // 2. Check for overflow
    if (browserBreadcrumbs.scrollWidth <= browserBreadcrumbs.clientWidth) return;

    // 3. Truncate if overflowing
    // Keep Root (index 0) and try to fit as many from the end as possible
    if (browsePath.length >= 2) {
        // Start by trying to keep (length-2) items at the end (so [Root] ... [2nd item] ... [Last item])
        // Iterate reducing k (number of items to keep at end)
        for (let k = browsePath.length - 2; k >= 1; k--) {
            const lastK = browsePath.slice(browsePath.length - k);

            const truncatedHtml = homeIndicator +
                `<span class="breadcrumb-item" onclick="navigateToPath(0)">${browsePath[0].title}</span>` +
                separator +
                ellipsis +
                separator +
                lastK.map((item, i) => {
                    // Correct index mapping: start from (length - k)
                    const originalIndex = browsePath.length - k + i;
                    return `<span class="breadcrumb-item" onclick="navigateToPath(${originalIndex})">${item.title}</span>`;
                }).join(separator);

            browserBreadcrumbs.innerHTML = truncatedHtml;

            if (browserBreadcrumbs.scrollWidth <= browserBreadcrumbs.clientWidth) return;
        }
    }

    // Fallback: Just Home > ... > Current
    // Or even just Home > Current if really tight
    const minimalHtml = homeIndicator +
        ellipsis +
        separator +
        `<span class="breadcrumb-item" onclick="navigateToPath(${browsePath.length - 1})">${browsePath[browsePath.length - 1].title}</span>`;

    browserBreadcrumbs.innerHTML = minimalHtml;
}

function saveLastPath() {
    if (!selectedServerUdn) return;
    const mode = currentBrowserMode || 'music';
    let lastPaths = {};
    try {
        const stored = localStorage.getItem(`serverLastPaths_${mode}`);
        if (stored) lastPaths = JSON.parse(stored);
    } catch (e) { }
    lastPaths[selectedServerUdn] = browsePath;
    localStorage.setItem(`serverLastPaths_${mode}`, JSON.stringify(lastPaths));
}

let breadcrumbResizeTimeout;
window.addEventListener('resize', () => {
    clearTimeout(breadcrumbResizeTimeout);
    breadcrumbResizeTimeout = setTimeout(() => {
        updateBreadcrumbs();
    }, 100);
});

async function navigateToPath(index) {
    browsePath = browsePath.slice(0, index + 1);
    saveLastPath();
    updateBreadcrumbs();
    const item = browsePath[index];
    await browse(selectedServerUdn, item.id);
}

async function goUpFolder() {
    if (browsePath.length > 1) {
        // Go to the second to last item in the path (parent)
        await navigateToPath(browsePath.length - 2);
    }
}

async function enterFolder(id, title) {
    saveCurrentScrollPosition();
    browsePath.push({ id, title });
    saveLastPath();
    updateBreadcrumbs();
    await browse(selectedServerUdn, id);
}

function saveCurrentScrollPosition() {
    if (browsePath.length > 0 && browserItems) {
        const currentFolder = browsePath[browsePath.length - 1];
        browseScrollPositions[currentFolder.id] = captureScrollAnchor();

        // Prune any saved positions that are no longer in our current path
        // (Ensures we only remember "parents" of where we are going)
        const pathIds = new Set(browsePath.map(p => p.id));
        Object.keys(browseScrollPositions).forEach(id => {
            if (!pathIds.has(id)) {
                delete browseScrollPositions[id];
            }
        });

        console.log(`[DEBUG] Saved scroll for parent ${currentFolder.title}. Cache size: ${Object.keys(browseScrollPositions).length}`);
    }
}

// Records both the raw scrollTop and the top-most visible row (by its stable
// data-item-index) plus how far that row is scrolled past the top edge. The row
// anchor is what survives `content-visibility: auto`: after a re-render the
// off-screen row heights are only estimates, so the pixel value alone drifts.
function captureScrollAnchor() {
    const top = browserItems.scrollTop;
    const contTop = browserItems.getBoundingClientRect().top;
    let anchorIndex = null;
    let anchorDelta = 0;
    for (const el of browserItems.children) {
        if (!el.classList || !el.classList.contains('browser-item')) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom > contTop + 1) {
            anchorIndex = el.dataset.itemIndex != null ? Number(el.dataset.itemIndex) : null;
            anchorDelta = r.top - contTop; // <= 0 once the row is partly scrolled off
            break;
        }
    }
    return { top, anchorIndex, anchorDelta };
}

// Re-seeks the saved position over a handful of animation frames. Pass 0 jumps
// to the old pixel offset so the right region renders for real; later passes
// nudge scrollTop by the gap between where the anchor row actually sits and
// where it should sit, converging once its neighbours have firmed up. Any user
// scroll/keypress aborts the correction so we never fight the user.
function restoreScrollAnchor(saved) {
    const target = (typeof saved === 'number') ? { top: saved, anchorIndex: null, anchorDelta: 0 } : saved;
    let pass = 0;
    let cancelled = false;
    const onUser = () => { cancelled = true; cleanup(); };
    const cleanup = () => {
        browserItems.removeEventListener('wheel', onUser);
        browserItems.removeEventListener('touchstart', onUser);
        browserItems.removeEventListener('keydown', onUser);
    };
    browserItems.addEventListener('wheel', onUser, { passive: true });
    browserItems.addEventListener('touchstart', onUser, { passive: true });
    browserItems.addEventListener('keydown', onUser);

    const run = () => {
        if (cancelled) return;
        if (pass === 0 || target.anchorIndex == null) {
            browserItems.scrollTop = target.top || 0;
        } else {
            const el = browserItems.querySelector(`.browser-item[data-item-index="${target.anchorIndex}"]`);
            if (el) {
                const contTop = browserItems.getBoundingClientRect().top;
                const diff = (el.getBoundingClientRect().top - contTop) - (target.anchorDelta || 0);
                if (Math.abs(diff) > 0.5) browserItems.scrollTop += diff;
            } else {
                browserItems.scrollTop = target.top || 0;
            }
        }
        if (++pass < 6) {
            requestAnimationFrame(run);
        } else {
            cleanup();
        }
    };
    requestAnimationFrame(run);
}

async function addToPlaylist(uri, title, artist, album, duration, protocolInfo, albumArtUrl, autoSwitch = true, pathStr = '') {
    if (!selectedRendererUdn) {
        alert('Please select a Renderer on the left first!');
        return;
    }

    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/insert`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri, title, artist, album, duration, protocolInfo, albumArtUrl, pathStr })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to add track');
        }

        showToast(`Added: ${title}`, 'success', 2000);
        await fetchPlaylist(selectedRendererUdn);

        // On mobile, switch to playlist view after adding if requested
        if (autoSwitch && window.innerWidth <= 1100) {
            switchView('playlist');
        }
    } catch (err) {
        console.error('Client: Error adding track:', err);
        showToast(`Failed to add track: ${err.message}`);
        throw err;
    }
}

async function queueFolder(objectId, title, pathStr = '') {
    if (!selectedRendererUdn) {
        alert('Please select a Renderer on the left first!');
        return;
    }

    showToast(`Queuing folder: ${title}...`, 'info', 3000);
    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/queue-folder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serverUdn: selectedServerUdn, objectId, title, pathStr })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to queue folder');
        }

        const data = await response.json();
        showToast(`Queued ${data.count} tracks from: ${title}`, 'success', 3000);
        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.error('Queue folder error:', err);
        showToast(`Failed to queue folder: ${err.message}`);
    }
}

async function playFolder(objectId, title, pathStr = '') {
    if (!selectedRendererUdn) {
        alert('Please select a Renderer on the left first!');
        return;
    }

    releaseVideoToBrowserPlayer();
    showToast(`Playing folder: ${title}...`, 'info', 3000);
    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/play-folder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serverUdn: selectedServerUdn, objectId, title, pathStr })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to play folder');
        }

        const data = await response.json();
        showToast(`Playing ${data.count} tracks from: ${title}`, 'success', 3000);
        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.error('Play folder error:', err);
        showToast(`Failed to play folder: ${err.message}`);
    }
}

async function playFolderSlideshow(objectId, title) {
    if (!selectedServerUdn) return;
    showToast(`Loading slideshow from: ${title}...`, 'info', 3000);
    try {
        const response = await fetch(`/api/browse-recursive/${encodeURIComponent(selectedServerUdn)}?objectId=${encodeURIComponent(objectId)}`);
        if (!response.ok) throw new Error('Failed to fetch folder items');
        const data = await response.json();
        const all = data.items || [];
        const images = slideshowItems(all.filter(isImageItem), all.filter(isVideoItem));
        if (images.length === 0) {
            showToast('No photos found in this folder.', 'info', 3000);
            return;
        }
        if (slideshow) slideshow.start(images, -1);
    } catch (err) {
        console.error('Folder slideshow error:', err);
        showToast(`Failed to start slideshow: ${err.message}`);
    }
}


async function downloadTrack(uri, title, artist, album, albumArtist) {
    showToast(`Downloading: ${title}...`, 'info', 3000);
    try {
        const response = await fetch('/api/download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri, title, artist, album, albumArtist })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Download failed');
        }

        const data = await response.json();
        const msg = data.skipped ? `Already exists: ${data.filename}` : `Saved: ${data.filename}`;
        showToast(msg, 'success', 3000);
    } catch (err) {
        console.error('Download error:', err);
        showToast(`Download failed: ${err.message}`);
    }
}

// A file or folder of the local library, downloaded by the browser to this computer (a folder
// as a zip, which the server streams as it goes, so a big one starts straight away)
function saveToComputer(id, isFolder) {
    const a = document.createElement('a');
    a.href = `/api/local-save${isFolder ? '-zip' : ''}?id=${encodeURIComponent(id)}`;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(isFolder ? 'Zipping the folder: your browser will show the download' : 'Downloading to this computer...', 'info', 3000);
}

let _dlEventSource = null;
let _dlLastLogLen = 0;

async function downloadFolder(udn, objectId, title, artist, album, albumArtist) {
    try {
        const response = await fetch('/api/download-folder-start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ udn, objectId, title, artist, album, albumArtist })
        });
        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to start download');
        }
        const { jobId } = await response.json();
        localStorage.setItem('activeDownloadJob', jobId);
        openDownloadProgressModal(jobId, title);
    } catch (err) {
        showToast(`Download failed: ${err.message}`, 'error');
    }
}

function openDownloadProgressModal(jobId, folderTitle) {
    const modal = document.getElementById('download-progress-modal');
    const titleEl = document.getElementById('download-progress-title');
    const bar = document.getElementById('download-progress-bar');
    const current = document.getElementById('download-progress-current');
    const log = document.getElementById('download-progress-log');
    const stats = document.getElementById('download-progress-stats');
    const closeBtn = document.getElementById('download-progress-close');

    if (folderTitle) titleEl.textContent = `Downloading: ${folderTitle}`;
    bar.style.width = '0%';
    current.textContent = 'Starting...';
    log.innerHTML = '';
    log.style.cssText = 'font-size:14px;color:#e2e8f0;max-height:240px;min-height:60px;overflow-y:auto;background:rgba(0,0,0,0.35);border-radius:0.5rem;padding:0.6rem 0.75rem;display:flex;flex-direction:column;gap:2px;';
    stats.textContent = '';
    closeBtn.disabled = true;
    modal.style.display = 'flex';

    _dlLastLogLen = 0;
    if (_dlEventSource) { _dlEventSource.close(); _dlEventSource = null; }
    _dlEventSource = new EventSource(`/api/download-job/${jobId}/stream`);
    _dlEventSource.onmessage = (e) => applyDownloadJobUpdate(JSON.parse(e.data));
    _dlEventSource.onerror = () => { _dlEventSource.close(); _dlEventSource = null; };
}

function applyDownloadJobUpdate(job) {
    const bar = document.getElementById('download-progress-bar');
    const current = document.getElementById('download-progress-current');
    const log = document.getElementById('download-progress-log');
    const stats = document.getElementById('download-progress-stats');
    const titleEl = document.getElementById('download-progress-title');
    const closeBtn = document.getElementById('download-progress-close');

    // Append only new log entries
    const newEntries = job.log.slice(_dlLastLogLen);
    _dlLastLogLen = job.log.length;
    const wasAtBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
    for (const entry of newEntries) {
        const icon = entry.status === 'done' ? '✓' : entry.status === 'skipped' ? '—' : '✗';
        const cls = entry.status === 'done' ? 'dl-done' : entry.status === 'skipped' ? 'dl-skipped' : 'dl-failed';
        const el = document.createElement('div');
        el.className = `dl-log-entry ${cls}`;
        el.textContent = `${icon} ${entry.title}${entry.error ? ': ' + entry.error : ''}`;
        const entryColor = entry.status === 'done' ? '#4ade80' : entry.status === 'skipped' ? '#94a3b8' : '#f87171';
        el.style.cssText = `font-size:14px;line-height:1.6;color:${entryColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:1px 0;flex-shrink:0;`;
        log.appendChild(el);
    }
    while (log.children.length > 500) log.removeChild(log.firstChild);
    if (newEntries.length && wasAtBottom) log.scrollTop = log.scrollHeight;

    const done = job.downloadCount + job.skippedCount + job.failCount;
    if (job.total > 0) bar.style.width = Math.round((done / job.total) * 100) + '%';

    if (job.done || job.error) {
        if (_dlEventSource) { _dlEventSource.close(); _dlEventSource = null; }
        localStorage.removeItem('activeDownloadJob');
        bar.style.width = '100%';
        current.textContent = job.error ? `Error: ${job.error}` : 'Complete';
        stats.textContent = job.error ? '' : `${job.downloadCount} downloaded, ${job.skippedCount} skipped, ${job.failCount} failed`;
        if (!job.error) titleEl.textContent = titleEl.textContent.replace('Downloading:', 'Complete:');
        closeBtn.disabled = false;
    } else {
        current.textContent = job.current || (job.total ? `${done} / ${job.total}` : 'Working...');
    }
}

function closeDownloadProgressModal() {
    document.getElementById('download-progress-modal').style.display = 'none';
}

// On page load, reconnect to any in-progress download job
async function checkActiveDownloadJob() {
    const jobId = localStorage.getItem('activeDownloadJob');
    if (!jobId) return;
    try {
        const res = await fetch(`/api/download-job/${jobId}`);
        if (!res.ok) { localStorage.removeItem('activeDownloadJob'); return; }
        const job = await res.json();
        if (job.done) { localStorage.removeItem('activeDownloadJob'); return; }
        openDownloadProgressModal(jobId, job.title);
    } catch (e) {
        localStorage.removeItem('activeDownloadJob');
    }
}

function toggleFolderMenu(event) {
    if (event) event.stopPropagation();

    const btn = event.currentTarget;
    const container = btn.closest('.menu-container');
    const dropdown = container ? container.querySelector('.dropdown-menu') : null;
    const row = btn.closest('.playlist-item');

    if (!dropdown) {
        console.warn('[MENU] Could not find dropdown menu from button');
        return;
    }

    const wasActive = dropdown.classList.contains('active');

    // Close all other dropdowns and reset row z-indices
    document.querySelectorAll('.dropdown-menu.active').forEach(d => d.classList.remove('active'));
    document.querySelectorAll('.playlist-item').forEach(r => r.style.zIndex = '');

    if (!wasActive) {
        dropdown.classList.add('active');
        if (row) {
            row.style.zIndex = '3000';
            console.log(`[MENU] Opened menu and lifted row to front`);
        }
    } else {
        console.log(`[MENU] Closed menu`);
    }
}

async function renameFolder(index, event) {
    if (event) event.stopPropagation();
    const item = currentBrowserItems[index];
    if (!item) return;

    const oldName = item.title;
    const newName = prompt(`Enter new name for "${oldName}":`, oldName);

    if (!newName || newName === oldName) return;

    console.log(`[RENAME] Attempting to rename "${oldName}" to "${newName}"`);

    // Close the dropdown immediately
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    try {
        let response = await fetch('/api/local/rename-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ oldId: item.id, newTitle: newName })
        });

        if (response.status === 409) {
            // Conflict - folder exists
            if (confirm(`A folder named "${newName}" already exists. Do you want to merge "${oldName}" into it?`)) {
                response = await fetch('/api/local/rename-folder', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ oldId: item.id, newTitle: newName, merge: true })
                });
            } else {
                return;
            }
        }

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Rename failed');
        }

        showToast(`Renamed to ${newName}`, 'success', 2000);

        // Refresh the browser view
        const lastFolder = browsePath[browsePath.length - 1];
        if (lastFolder) {
            await browse(selectedServerUdn, lastFolder.id);
        }
    } catch (err) {
        console.error('[RENAME] Error:', err);
        showToast(`Rename failed: ${err.message}`);
    }
}

let _mergeSourceItem = null;

// Tag All Tracks: adds a tag to (or removes it from) every music file in a folder and the
// folders inside it, the same tags as a file's info panel sets one at a time.
let _folderTagItem = null;

async function openFolderTagModal(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));
    const item = currentBrowserItems[index];
    if (!item) return;
    _folderTagItem = item;

    document.getElementById('folder-tag-desc').textContent = `Every track in "${item.title}", and in the folders inside it.`;
    const input = document.getElementById('folder-tag-input');
    input.value = '';
    document.getElementById('folder-tag-modal').style.display = 'flex';
    input.focus();

    try {
        const { tags = [] } = await (await fetch('/api/tags?kind=music')).json(); // it tags music files
        allLibraryTags = tags;
        document.getElementById('folder-tag-list').innerHTML = tags.map(t => `<option value="${escapeHtml(t)}"></option>`).join('');
    } catch (e) { /* suggestions are optional */ }
}

function closeFolderTagModal() {
    document.getElementById('folder-tag-modal').style.display = 'none';
    _folderTagItem = null;
}

async function applyFolderTag(remove = false) {
    const item = _folderTagItem;
    const tag = document.getElementById('folder-tag-input').value.trim();
    if (!item) return;
    if (!tag) {
        document.getElementById('folder-tag-input').focus();
        return;
    }
    const buttons = document.querySelectorAll('#folder-tag-modal .btn-control');
    buttons.forEach(b => { b.disabled = true; });
    try {
        const res = await fetch('/api/local/folder-file-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: item.id, [remove ? 'remove' : 'add']: [tag] })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        closeFolderTagModal();
        const tracks = n => `${n} track${n === 1 ? '' : 's'}`;
        showToast(!data.files ? `No music files in "${item.title}"`
            : !data.changed ? `All ${tracks(data.files)} in "${item.title}" ${remove ? "already don't have" : 'already have'} "${tag}"`
            : `${remove ? 'Removed' : 'Added'} "${tag}" ${remove ? 'from' : 'to'} ${tracks(data.changed)} in "${item.title}"`,
            data.files ? 'success' : 'info', 3500);
        if (!remove && !allLibraryTags.includes(tag)) allLibraryTags = [...allLibraryTags, tag].sort();
        // Favourite hearts in the list follow a "fav" tag
        if (tag === 'fav' && browsePath?.length && selectedServerUdn) await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
    } catch (err) {
        showToast(`Couldn't tag "${item.title}": ${err.message}`, 'error', 5000);
    } finally {
        buttons.forEach(b => { b.disabled = false; });
    }
}

async function openMergeIntoModal(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;
    _mergeSourceItem = item;

    const desc = document.getElementById('merge-into-desc');
    const input = document.getElementById('merge-into-input');
    const datalist = document.getElementById('merge-into-siblings');
    const modal = document.getElementById('merge-into-modal');

    desc.textContent = `Move all contents of "${item.title}" into:`;
    input.value = '';
    datalist.innerHTML = '';

    modal.style.display = 'flex';
    input.focus();

    try {
        const res = await fetch(`/api/local/sibling-folders?id=${encodeURIComponent(item.id)}`);
        if (res.ok) {
            const { siblings } = await res.json();
            datalist.innerHTML = siblings.map(s => `<option value="${s.replace(/"/g, '&quot;')}"></option>`).join('');
        }
    } catch (e) { /* non-fatal */ }
}

function closeMergeIntoModal() {
    document.getElementById('merge-into-modal').style.display = 'none';
    _mergeSourceItem = null;
}

async function executeMergeInto() {
    const input = document.getElementById('merge-into-input');
    const targetName = input.value.trim();
    if (!targetName || !_mergeSourceItem) return;

    const btn = document.getElementById('merge-into-confirm-btn');
    btn.disabled = true;
    btn.textContent = '...';

    try {
        const res = await fetch('/api/local/merge-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceId: _mergeSourceItem.id, targetName })
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
        const { moved } = await res.json();
        showToast(`Merged ${moved} item${moved !== 1 ? 's' : ''} into "${targetName}"`, 'success', 3000);
        closeMergeIntoModal();

        // Refresh current browser view
        const lastFolder = browsePath[browsePath.length - 1];
        if (lastFolder) await browse(selectedServerUdn, lastFolder.id);
    } catch (err) {
        showToast(`Merge failed: ${err.message}`);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Merge';
    }
}

async function syncFileTags(index, event) {
    if (event) event.stopPropagation();
    const item = currentBrowserItems[index];
    if (!item) return;

    const isContainer = item.isContainer === true || item.isContainer === 'true' || item.type === 'container';
    const typeLabel = isContainer ? 'folder' : 'file';
    console.log(`[TAGS] Requesting tag sync for ${typeLabel}: ${item.title} (${item.id})`);

    // Close the dropdown immediately
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    try {
        const response = await fetch('/api/local/update-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: item.id })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Tag sync failed');
        }

        const data = await response.json();
        if (isContainer) {
            showToast(`Synced tags for ${data.count || 0} files in "${item.title}"`, 'success', 3000);
        } else {
            showToast(`Synced tags: Artist="${data.artist}", Album="${data.album}"`, 'success', 3000);
        }
    } catch (err) {
        console.error('[TAGS] Error:', err);
        showToast(`Tag sync failed: ${err.message}`);
    }
}

let currentVATargetAlbum = null;

function closeVAModal() {
    const modal = document.getElementById('va-modal');
    if (modal) modal.style.display = 'none';
    currentVATargetAlbum = null;
    const sel = document.getElementById('va-album-name-select');
    if (sel) sel.innerHTML = '';
    const nameInput = document.getElementById('va-album-name-input');
    if (nameInput) { nameInput.value = ''; nameInput.style.display = 'none'; }
}

/** Returns the currently chosen artist name from select or custom input */
function getVAAlbumArtist() {
    const sel = document.getElementById('va-album-name-select');
    if (sel && sel.value === '__custom__') {
        return (document.getElementById('va-album-name-input')?.value || '').trim();
    }
    return sel ? sel.value.trim() : '';
}

/** Called when the select changes */
function onVAAlbumSelectChange() {
    const sel = document.getElementById('va-album-name-select');
    const nameInput = document.getElementById('va-album-name-input');
    if (!sel || !nameInput) return;
    if (sel.value === '__custom__') {
        nameInput.style.display = 'block';
        nameInput.focus();
    } else {
        nameInput.style.display = 'none';
    }
    updateVAMoveButton();
}

function updateVAMoveButton() {
    const btn = document.getElementById('btn-move-va');
    const checked = document.querySelectorAll('.va-track-checkbox:checked');
    const artistName = getVAAlbumArtist();
    if (btn) {
        btn.disabled = checked.length === 0 || !artistName;
        btn.textContent = `Move Selected (${checked.length})`;
    }
}

async function moveToVAAlbum(index, event) {
    if (event) event.stopPropagation();
    const item = currentBrowserItems[index];
    if (!item) return;
    const { id, title } = item;

    console.log(`Build Album clicked for folder: ${title} (${id})`);
    currentVATargetAlbum = title;

    // Pre-populate the album name input
    const nameInput = document.getElementById('va-album-name-input');
    if (nameInput) nameInput.value = title || 'Various Artists';

    // Close the dropdown immediately
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const modal = document.getElementById('va-modal');
    const list = document.getElementById('va-tracks-list');

    if (list) list.innerHTML = '<div class="empty-state">Scanning local folders...</div>';
    if (modal) modal.style.display = 'flex';

    try {
        const response = await fetch(`/api/local/va-candidates?albumTitle=${encodeURIComponent(title)}`);
        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to fetch VA candidates');
        }

        const data = await response.json();
        const tracks = data.tracks || [];

        // Populate the select with unique artist folders + Various Artists + Custom option
        const artistFolders = [...new Set(tracks.map(t => t.artistFolder).filter(a => a && a !== 'Root'))];
        const suggestions = ['Various Artists', ...artistFolders.filter(a => a !== 'Various Artists')];
        const sel = document.getElementById('va-album-name-select');
        if (sel) {
            sel.innerHTML = suggestions.map(s =>
                `<option value="${s.replace(/"/g, '&quot;')}">${s}</option>`
            ).join('') + '<option value="__custom__">✏️ Enter custom name...</option>';
            // Pre-select the folder title if it matches an option, else pick Various Artists
            const matchingOption = suggestions.find(s => s.toLowerCase() === (title || '').toLowerCase());
            sel.value = matchingOption || 'Various Artists';
            onVAAlbumSelectChange();
        }

        if (tracks.length === 0) {
            list.innerHTML = `<div class="empty-state">No matching tracks found for "${title}"</div>`;
        } else {
            list.innerHTML = tracks.map((track, i) => {
                const escAttr = (s) => (s || '').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
                const checkboxId = `va-track-${i}`;
                return `
                <div class="browser-item file" style="padding-left: 0.5rem; cursor: pointer; margin-bottom: 0.2rem; border-radius: 0.4rem; background: rgba(255, 255, 255, 0.02);" onclick="const cb = document.getElementById('${checkboxId}'); cb.checked = !cb.checked; updateVAMoveButton();">
                    <input type="checkbox" id="${checkboxId}" class="va-track-checkbox" style="margin-right: 0.75rem;" value="${escAttr(track.folderId + '/' + track.title)}" checked onclick="event.stopPropagation(); updateVAMoveButton();">
                    <div class="item-info">
                        <div class="item-title">${escAttr(track.title)}</div>
                        <div class="item-artist" style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.2rem;">Folder: ${escAttr(track.artistFolder)}</div>
                    </div>
                </div>
                `;
            }).join('');
            updateVAMoveButton();
        }
    } catch (err) {
        if (list) list.innerHTML = `<div class="empty-state" style="color: var(--accent);">Error: ${err.message}</div>`;
        showToast(`Failed to load candidates: ${err.message}`);
    }
}

async function submitVAMove() {
    if (!currentVATargetAlbum) return;

    const checkedBoxes = Array.from(document.querySelectorAll('.va-track-checkbox:checked'));
    if (checkedBoxes.length === 0) return;

    const filePaths = checkedBoxes.map(cb => cb.value);

    try {
        const btn = document.getElementById('btn-move-va');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Moving...';
        }

        let targetBaseFolder = '';
        try {
            const stored = localStorage.getItem('serverHomeLocations_music');
            if (stored) {
                const homeLocs = JSON.parse(stored);
                if (homeLocs[LOCAL_SERVER_UDN] && Array.isArray(homeLocs[LOCAL_SERVER_UDN])) {
                    const homePath = homeLocs[LOCAL_SERVER_UDN];
                    if (homePath.length > 0) {
                        targetBaseFolder = homePath[homePath.length - 1].id;
                        if (targetBaseFolder === '0') targetBaseFolder = '';
                    }
                }
            }
        } catch (e) { }

        const response = await fetch('/api/local/move-va', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                albumTitle: currentVATargetAlbum,
                artistName: getVAAlbumArtist() || 'Various Artists',
                files: filePaths,
                targetBaseFolder: targetBaseFolder
            })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to move files');
        }

        const result = await response.json();
        showToast(`Successfully moved ${result.movedCount} files to VA folder.`, 'success', 3000);
        closeVAModal();

        // Navigate to the newly created folder
        if (result.targetFolderId) {
            const parts = result.targetFolderId.split('/');
            // Reset and build the new path for breadcrumbs
            browsePath = [{ id: '0', title: 'Root' }];
            let buildId = '';
            for (const part of parts) {
                if (!part) continue;
                buildId += (buildId ? '/' : '') + part;
                browsePath.push({ id: buildId, title: part });
            }
            saveLastPath();
            updateBreadcrumbs();
            await browse(selectedServerUdn, result.targetFolderId);
        } else {
            // Fallback refresh view
            if (browsePath.length > 0) {
                const lastFolder = browsePath[browsePath.length - 1];
                await browse(selectedServerUdn, lastFolder.id);
            }
        }

    } catch (err) {
        showToast(`Move error: ${err.message}`);
        const btn = document.getElementById('btn-move-va');
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Move Selected';
        }
    }
}

// Local-library file clipboard: { mode: 'copy' | 'move', items: [{ id, title }] }.
// Filled by Copy/Move in an item's menu, emptied by a Move paste.
let fileClipboard = null;

function clipFiles(index, mode, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    // In photo mode, copying a selected photo takes the whole visible selection with it
    let items = [item];
    if (currentBrowserMode === 'photo' && selectedPhotos.has(item.uri)) {
        items = currentBrowserItems.filter(i => i.uri && selectedPhotos.has(i.uri));
    }

    fileClipboard = { mode, items: items.map(i => ({ id: i.id, title: i.title })) };
    document.querySelectorAll('.paste-into-item').forEach(el => el.style.display = '');

    const what = items.length === 1 ? `"${items[0].title}"` : `${items.length} items`;
    showToast(`${mode === 'copy' ? 'Copied' : 'Ready to move'} ${what} — open a folder's menu to paste`, 'success', 3000);
}

// targetId null = paste into the folder currently being viewed
async function pasteFiles(targetId, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));
    if (!fileClipboard) return;

    if (targetId == null) targetId = browsePath.length > 0 ? browsePath[browsePath.length - 1].id : '0';
    const { mode, items } = fileClipboard;

    try {
        const res = await fetch('/api/local/paste', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: items.map(i => i.id), targetId, mode })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Paste failed');

        if (mode === 'move') {
            fileClipboard = null;
            document.querySelectorAll('.paste-into-item').forEach(el => el.style.display = 'none');
        }

        const parts = [`${data.done} ${mode === 'copy' ? 'copied' : 'moved'}`];
        if (data.skipped) parts.push(`${data.skipped} already there`);
        if (data.failed) parts.push(`${data.failed} failed`);
        showToast(parts.join(', '), data.failed ? 'error' : 'success', data.failed ? 6000 : 3000);
        if (data.failed) console.warn('[PASTE] Failures:', data.errors);

        const lastFolder = browsePath[browsePath.length - 1];
        if (lastFolder) await browse(selectedServerUdn, lastFolder.id);
    } catch (err) {
        console.error('[PASTE] Error:', err);
        showToast(`Paste failed: ${err.message}`);
    }
}

async function deleteTrack(index, event) {
    if (event) event.stopPropagation();

    const item = currentBrowserItems[index];
    if (!item) return;
    const { id, title } = item;

    console.log(`[DELETE] Requested deletion of: ${title} (index: ${index}, id: ${id})`);

    if (!confirm(`Are you sure you want to delete "${title}"?`)) {
        console.log(`[DELETE] User cancelled deletion of: ${title}`);
        return;
    }

    // A big folder takes a few seconds to delete: the row fades straight away so it's clear it's going
    const row = browserItems.querySelector(`[data-item-index="${index}"]`);
    row?.classList.add('browser-item-deleting');
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    try {
        const response = await fetch('/api/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Delete failed');
        }

        console.log(`[DELETE] Successfully deleted: ${title}`);
        showToast(`Deleted: ${title}`, 'success', 2000);

        // Gone from the list straight away, then the folder is listed again
        rememberDeleted(id);
        row?.remove();

        // Refresh the browser view
        const lastFolder = browsePath[browsePath.length - 1];
        if (lastFolder) {
            await browse(selectedServerUdn, lastFolder.id);
        }
    } catch (err) {
        console.error('[DELETE] Error:', err);
        row?.classList.remove('browser-item-deleting');
        showToast(`Delete failed: ${err.message}`);
    } finally {
        // Close any open menus
        document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));
    }
}

async function playTrack(uri, title, artist, album, duration, protocolInfo, albumArtUrl, pathStr = '') {
    if (!selectedRendererUdn) {
        alert('Please select a Renderer on the left first!');
        return;
    }

    if (window._isProcessingPlayAction) return;
    window._isProcessingPlayAction = true;

    try {
        await clearPlaylist();
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/insert`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri, title, artist, album, duration, protocolInfo, albumArtUrl, pathStr })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to add track');
        }

        const data = await response.json();
        const newId = data.newId;

        showToast(`Playing: ${title}`, 'success', 2000);
        await fetchPlaylist(selectedRendererUdn);

        if (newId) {
            await playPlaylistItem(newId, false, true);
        }

        if (window.innerWidth <= 800) {
            switchView('playlist');
        }
    } catch (err) {
        console.error('Play track from browser error:', err);
        showToast(`Error: ${err.message}`);
    } finally {
        window._isProcessingPlayAction = false;
    }
}

async function addAllToPlaylist() {
    const tracks = currentBrowserItems.filter(item => item.type === 'item');
    if (tracks.length === 0) return;

    // Sort by disc then track
    tracks.sort((a, b) => {
        if ((a.discNumber || 1) !== (b.discNumber || 1)) return (a.discNumber || 1) - (b.discNumber || 1);
        return (a.trackNumber || 0) - (b.trackNumber || 0);
    });

    if (!selectedRendererUdn) {
        alert('Please select a Renderer on the left first!');
        return;
    }

    const btn = document.getElementById('btn-add-all');
    btn.classList.add('disabled');
    const originalContent = btn.innerHTML;
    btn.textContent = 'Queuing...';

    try {
        const { added, skipped } = await appendTracksToPlaylist(tracks, (done, total) => { btn.textContent = `Queuing ${done}/${total}...`; });
        if (!skipped) showToast(`Added ${added} track${added === 1 ? '' : 's'}`, 'success', 2000);

        // Switch once at the end for mobile
        if (window.innerWidth <= 800) {
            switchView('playlist');
        }
    } catch (err) {
        console.error('Failed to add some tracks:', err);
        showToast(`Failed to add tracks: ${err.message}`);
    } finally {
        btn.classList.remove('disabled');
        btn.innerHTML = originalContent; // Restore icon and text
    }
}

// Adds tracks to the end of the selected renderer's playlist, a batch to a request (a Sonos takes
// them 16 at a time from each). onProgress(done, total) follows along. Returns { firstId, added,
// skipped }: skipped are left out once a Sonos queue's 1,000 is full.
const PLAYLIST_SEND_BATCH = 100;
async function sendTracksToPlaylist(tracks, onProgress) {
    let firstId = null, added = 0, skipped = 0;
    for (let i = 0; i < tracks.length; i += PLAYLIST_SEND_BATCH) {
        const batch = tracks.slice(i, i + PLAYLIST_SEND_BATCH).map(t => ({
            uri: t.uri, title: t.title, artist: t.artist, album: t.album, duration: t.duration,
            protocolInfo: t.protocolInfo, albumArtUrl: t.albumArtUrl, pathStr: t.pathStr,
        }));
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/insert-many`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tracks: batch })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Failed to add tracks ${i + 1}-${i + batch.length}`);
        if (firstId == null) firstId = data.firstId ?? null;
        added += data.added || 0;
        onProgress?.(Math.min(i + batch.length, tracks.length), tracks.length);
        // Once the queue's full, the rest won't fit either
        if (data.skipped) { skipped = tracks.length - i - batch.length + data.skipped; break; }
    }
    return { firstId, added, skipped };
}

function showQueueFullToast(added, skipped) {
    if (skipped) showToast(`The queue is full: added ${added}, left out the last ${skipped} (a Sonos queue holds 1,000 tracks)`, 'error', 6000);
}

// Clears the selected renderer's playlist, queues the tracks in order and starts the first one.
// The first goes on its own so it plays straight away; the rest follow while it does.
// Callers hold window._isProcessingPlayAction.
async function replacePlaylistAndPlay(tracks, onProgress) {
    await clearPlaylist();
    if (!tracks.length) return;

    const first = await sendTracksToPlaylist(tracks.slice(0, 1));
    await fetchPlaylist(selectedRendererUdn);
    if (first.firstId) await playPlaylistItem(first.firstId, false, true);
    if (tracks.length === 1) return;

    const rest = await sendTracksToPlaylist(tracks.slice(1), (done, total) => onProgress?.(done + 1, total + 1));
    await fetchPlaylist(selectedRendererUdn);
    showQueueFullToast(first.added + rest.added, rest.skipped);
}

async function playAll() {
    // In Videos mode, videos are the things we cast/queue; everywhere else they're excluded.
    const inVideoMode = currentBrowserMode === 'video';
    const tracks = currentBrowserItems.filter(item => item.type === 'item' && !isImageItem(item) && (inVideoMode || !isVideoItem(item)));
    // In Photos, the slideshow's photos plus (with "Include videos" on) the folder's videos
    const images = currentBrowserMode === 'photo'
        ? slideshowItems(currentBrowserItems.filter(isImageItem), currentFolderVideos)
        : currentBrowserItems.filter(item => isImageItem(item));
    const containers = currentBrowserItems.filter(item => item.type === 'container');

    // If we are in photo mode and have no images but have containers, do a recursive slideshow
    if (currentBrowserMode === 'photo' && images.length === 0 && containers.length > 0) {
        const currentFolder = browsePath[browsePath.length - 1];
        if (currentFolder && currentFolder.id !== '0') {
            playFolderSlideshow(currentFolder.id, currentFolder.title);
            return;
        }
    }

    if (tracks.length === 0 && images.length > 0) {
        playAllPhotos(images);
        return;
    }

    if (tracks.length === 0) return;

    // Sort by disc then track
    tracks.sort((a, b) => {
        if ((a.discNumber || 1) !== (b.discNumber || 1)) return (a.discNumber || 1) - (b.discNumber || 1);
        return (a.trackNumber || 0) - (b.trackNumber || 0);
    });

    if (!selectedRendererUdn) {
        alert('Please select a Renderer on the left first!');
        return;
    }

    if (window._isProcessingPlayAction) return;
    window._isProcessingPlayAction = true;

    const btn = document.getElementById('btn-play-all');
    btn.classList.add('disabled');
    const originalContent = btn.innerHTML;
    btn.textContent = 'Preparing...';

    try {
        await replacePlaylistAndPlay(tracks, (done, total) => { btn.textContent = `Queuing ${done}/${total}...`; });

        // On mobile, switch to playlist view
        if (window.innerWidth <= 800) {
            switchView('playlist');
        }
    } catch (err) {
        console.error('Play All error:', err);
        showToast(`Play All failed: ${err.message}. Stopped remaining tracks.`);
    } finally {
        btn.classList.remove('disabled');
        btn.innerHTML = originalContent; // Restore icon and text
        window._isProcessingPlayAction = false;
    }
}

function playAllPhotos(images) {
    if (slideshow) slideshow.start(images, -1);
}

async function transportAction(action) {
    if (!selectedRendererUdn) return;
    if (isRendererOffline) return; // Silently ignore when offline

    if (action === 'play') releaseVideoToBrowserPlayer();

    // Optimistic UI Update
    lastTransportActionTime = Date.now();
    const oldState = currentTransportState;
    if (action === 'play') currentTransportState = 'Playing';
    else if (action === 'pause') currentTransportState = 'Paused';
    else if (action === 'stop') currentTransportState = 'Stopped';

    // Stopping manually disarms stop-after-track
    if (action === 'stop') {
        stopAfterTrack = false;
        updateStopAfterTrackButton();
    }

    updateTransportControls();
    updateDocumentTitle();

    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/${action}`, {
            method: 'POST'
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || `Failed to ${action}`);
        }

        // Fetch status soon after to confirm
        setTimeout(fetchStatus, 500);
        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.error(`${action} error:`, err);
        currentTransportState = oldState;
        updateTransportControls();
        updateDocumentTitle();
        showToast(`Playback Error: ${err.message}`);
    }
}

function toggleStopAfterTrack() {
    if (isRendererOffline) return;
    stopAfterTrack = !stopAfterTrack;
    updateStopAfterTrackButton();
}

function updateStopAfterTrackButton() {
    const label = stopAfterTrack ? 'Stop after track: ON — click to cancel' : 'Stop after current track';
    ['btn-stop-after', 'btn-ss-stop-after'].forEach(id => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.title = label;
        btn.disabled = isRendererOffline;
        if (stopAfterTrack) {
            btn.classList.add('armed');
        } else {
            btn.classList.remove('armed');
        }
    });
}

async function playPlaylistItem(id, forceRestart = false, skipLock = false) {
    if (!selectedRendererUdn) return;
    if (isRendererOffline) return; // Silently ignore when offline

    // If clicking the current track:
    if (currentTrackId != null && id != null && currentTrackId == id) {
        if (currentTransportState === 'Paused') {
            await transportAction('play');
            return;
        } else if (currentTransportState === 'Playing' && !forceRestart) {
            // Already playing this track, skip redundant play command to avoid "double start" glitch
            return;
        }
    }

    // Lock to prevent multiple simultaneous play actions
    if (!skipLock) {
        if (window._isProcessingPlayAction) return;
        window._isProcessingPlayAction = true;
    }

    releaseVideoToBrowserPlayer();

    // Optimistic UI Update
    lastTransportActionTime = Date.now();
    const oldTrackId = currentTrackId;
    const oldState = currentTransportState;
    currentTrackId = id;
    currentTransportState = 'Playing';
    updateTransportControls();
    updateDocumentTitle();

    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/seek/${id}`, {
            method: 'POST'
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || 'Failed to play track');
        }

        // Force a full playlist and status refresh to show playing icon immediately
        setTimeout(fetchStatus, 500);
        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.error('Play track error:', err);
        currentTrackId = oldTrackId;
        currentTransportState = oldState;
        updateTransportControls();
        updateDocumentTitle();
        showToast(`Failed to play track: ${err.message}`);
    } finally {
        if (!skipLock) {
            window._isProcessingPlayAction = false;
        }
    }
}

async function clearPlaylist() {
    if (!selectedRendererUdn) return;

    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/clear`, {
            method: 'POST'
        });

        if (!response.ok) throw new Error('Failed to clear playlist');

        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.error('Clear error:', err);
        showToast(`Failed to clear playlist: ${err.message}`);
    }
}

function selectPlaylistItem(id) {
    playPlaylistItem(id);
}


// Rows use `content-visibility: auto`, so an off-screen row's height is only a
// `contain-intrinsic-size` estimate until it has actually scrolled into view.
// On a long list, a one-shot scrollTop computed from those estimates lands
// well off from the real row (usually short of it, since it's the first jump
// there). Re-measure the row's real position over a few frames — like
// restoreScrollAnchor — so it converges once the browser has laid out the
// rows it's now scrolled past.
function scrollToLetter(letter) {
    const el = document.getElementById(`letter-${letter}`);
    const container = document.getElementById('browser-items');
    if (!el || !container) return;
    const anchorIndex = el.dataset.itemIndex != null ? el.dataset.itemIndex : null;

    let pass = 0;
    const run = () => {
        const target = anchorIndex != null
            ? container.querySelector(`.browser-item[data-item-index="${anchorIndex}"]`)
            : el;
        if (target) {
            const contTop = container.getBoundingClientRect().top;
            const diff = target.getBoundingClientRect().top - contTop;
            if (Math.abs(diff) > 0.5) container.scrollTop += diff;
        }
        if (++pass < 8) {
            requestAnimationFrame(run);
        }
    };
    requestAnimationFrame(run);
}

function toggleBrowserView() {
    browserViewMode = browserViewMode === 'list' ? 'grid' : 'list';
    localStorage.setItem('browserViewMode', browserViewMode);
    renderBrowser(currentBrowserItems);
}

let currentBrowserFindText = '';
let currentBrowserRecursiveItems = null;
let currentBrowserRecursiveFolderId = null;
let browserFindSeq = 0;
let browserFindTimer = null;

function onBrowserFindInput() {
    clearTimeout(browserFindTimer);
    browserFindTimer = setTimeout(executeBrowserFind, 300);
}

function toggleBrowserFind() {
    const input = document.getElementById('input-browser-find');
    if (input.style.display === 'none' || input.style.display === '') {
        input.style.display = 'inline-block';
        input.focus();
    } else {
        input.style.display = 'none';
        input.value = '';
        executeBrowserFind();
    }
}

async function executeBrowserFind() {
    const input = document.getElementById('input-browser-find');
    currentBrowserFindText = (input.value || '').toLowerCase();
    const currentFolderId = browsePath.length > 0 ? browsePath[browsePath.length - 1].id : '0';

    if (!currentBrowserFindText || input.style.display === 'none') {
        browserFindSeq++;
        currentBrowserRecursiveItems = null;
        currentBrowserRecursiveFolderId = null;
        await browse(selectedServerUdn, currentFolderId);
        return;
    }

    // The server answers from its library index (title, artist and album, every word must match).
    // Only the very first search on a server has to build that index, which can take a while.
    const seq = ++browserFindSeq;
    const slowNotice = setTimeout(() => {
        if (seq === browserFindSeq) browserItems.innerHTML = '<div class="loading">Building the search index for this server (first search only)... This may take a while.</div>';
    }, 1500);
    let filtered;
    try {
        const res = await fetch(`/api/library-index/${encodeURIComponent(selectedServerUdn)}/search?q=${encodeURIComponent(currentBrowserFindText)}&objectId=${encodeURIComponent(currentFolderId)}`);
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Search request failed');
        const data = await res.json();
        if (seq !== browserFindSeq) return; // a newer search superseded this one
        filtered = data.items || [];
        currentBrowserRecursiveItems = filtered;
        currentBrowserRecursiveFolderId = currentFolderId;
    } catch (e) {
        if (seq !== browserFindSeq) return;
        console.error('Search error:', e);
        browserItems.innerHTML = `<div class="error">Search failed: ${e.message}</div>`;
        return;
    } finally {
        clearTimeout(slowNotice);
    }

    renderBrowser(filtered);

    if (filtered.length === 0) {
        browserItems.innerHTML = '<div class="empty-state">No matches found in this folder or subfolders</div>';
    }
}

// ─── Voice commands ──────────────────────────────────────────────────────────
// The mic button listens for "play <song or album> by <artist>", "queue ...", a playback
// control ("stop", "next", "volume 30"), or a smart home command ("turn on the curtain"). The
// server works out which (lib/voice-command.js), switches any device itself, and finds any music
// in the library index; this acts on the music for the selected renderer.

const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition;
let voiceRecognition = null;
// No speech recognition in this browser (e.g. Firefox): don't offer the slideshow's or Smart Home's mic at all.
if (!SpeechRecognitionImpl) ['btn-ss-voice','btn-smarthome-voice', 'btn-shopping-voice'].forEach(id => document.getElementById(id)?.remove());

function toggleVoiceCommand() {
    // The same handler serves the header mic, the slideshow's and the Smart Home tab's, so all show the listening state.
    toggleListening(['btn-voice', 'btn-ss-voice', 'btn-smarthome-voice'],
        appView === 'smarthome'
            ? 'Listening... e.g. "turn on <device>", "turn off all the lights", "set <device> to 50 percent"'
            : appView === 'recipes'
                ? 'Listening... e.g. "add milk", "remove eggs", "play <song> by <artist>", "turn on <device>"'
                : 'Listening... e.g. "play <song> by <artist>", "queue <album>", "next", "volume 30", "turn on <device>"',
        runVoiceCommand);
}

// The slideshow's mic, which is for the music: the same commands, but only music ones suggested
function slideshowMusicVoice() {
    toggleListening(['btn-voice', 'btn-ss-voice', 'btn-smarthome-voice'],
        'Listening for music... e.g. "play <song> by <artist>", "queue <album>", "next", "pause", "volume 30"',
        runVoiceCommand);
}

// Listens once (or stops listening if already) and passes the recogniser's guesses to onResult.
// buttonIds show the listening state while it lasts.
let listeningChimeAudio = null;

// Two quick rising notes, soft enough not to be heard as speech
function playListeningChime() {
    const ctx = listeningChimeAudio;
    if (!ctx) return;
    const start = ctx.currentTime;
    [660, 990].forEach((freq, k) => {
        const t = start + k * 0.11;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.25, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.15);
    });
}

function toggleListening(buttonIds, hint, onResult) {
    if (voiceRecognition) {
        voiceRecognition.abort();
        return;
    }
    if (!window.isSecureContext) {
        const secureUrl = secureAppUrl();
        if (!secureUrl) {
            showToast('Voice commands need the page opened over HTTPS - browsers block the microphone on plain http:// addresses.', 'error', 8000);
        } else if (confirm(`Browsers only allow the microphone on secure pages.

Switch to ${secureUrl} ?`)) {
            window.location.href = secureUrl;
        }
        return;
    }

    const btns = buttonIds.map(id => document.getElementById(id)).filter(Boolean);
    const rec = new SpeechRecognitionImpl();
    rec.lang = navigator.language || 'en-GB';
    rec.interimResults = false;
    rec.maxAlternatives = 3;

    rec.onresult = (e) => onResult(Array.from(e.results[0]).map(alt => alt.transcript));
    rec.onerror = (e) => {
        if (e.error === 'aborted') return; // the user pressed the button again
        if (e.error === 'no-speech') showToast("Didn't catch that.", 'info', 2500);
        else if (e.error === 'not-allowed' || e.error === 'service-not-allowed') showToast('Microphone access was blocked for this page.');
        else showToast(`Voice recognition error: ${e.error}`);
    };
    rec.onend = () => {
        voiceRecognition = null;
        btns.forEach(b => b.classList.remove('listening'));
    };
    // "Go ahead": a chime once the microphone is actually on
    rec.onstart = playListeningChime;

    // Readied now, within the press: browsers only allow sound that a press started
    try {
        listeningChimeAudio ||= new (window.AudioContext || window.webkitAudioContext)();
        if (listeningChimeAudio.state === 'suspended') listeningChimeAudio.resume();
    } catch (e) { }

    voiceRecognition = rec;
    btns.forEach(b => b.classList.add('listening'));
    showToast(hint, 'info', 4000);
    rec.start();
}

// Adds tracks to the end of the selected renderer's playlist without interrupting what's playing.
async function appendTracksToPlaylist(tracks, onProgress) {
    const result = await sendTracksToPlaylist(tracks, onProgress);
    await fetchPlaylist(selectedRendererUdn);
    showQueueFullToast(result.added, result.skipped);
    return result;
}

// Plays the track `step` places from the current one in the playlist (1 = next, -1 = previous).
async function skipTrack(step) {
    const index = currentPlaylistItems.findIndex(item => item.id == currentTrackId);
    const target = currentPlaylistItems[index + step];
    if (index < 0 || !target) {
        showToast(step > 0 ? 'No next track in the playlist.' : 'Already at the first track.', 'info', 2500);
        return;
    }
    await playPlaylistItem(target.id, true, true);
}

async function runVoiceControl(cmd) {
    switch (cmd.action) {
        case 'stop': return transportAction('stop');
        case 'pause': return transportAction('pause');
        case 'resume': return transportAction('play');
        case 'next': return skipTrack(1);
        case 'previous': return skipTrack(-1);
        case 'volume': {
            if (cmd.volume !== undefined) updateVolume(cmd.volume);
            else adjustVolume(cmd.delta);
            const slider = document.getElementById('volume-slider');
            if (slider) showToast(`Volume ${slider.value}%`, 'success', 1500);
            return;
        }
    }
}

// Tries each of the recogniser's guesses in turn and acts on the first one that makes sense.
async function runVoiceCommand(transcripts) {
    if (window._isProcessingPlayAction) return;
    window._isProcessingPlayAction = true;

    let lastError = 'No match found.';
    try {
        // On the Meals tab, "add milk" / "remove eggs" go to the shopping list
        if (appView === 'recipes' && await runShoppingVoice(transcripts, true)) return;
        // Smart home first: "turn on the curtain" needs no media server or player
        const home = await runSmartHomeVoice(transcripts);
        if (home === true) return;
        if (!selectedServerUdn || !selectedRendererUdn) {
            showToast(home || (selectedServerUdn ? 'Select a player on the left first.' : 'Select a media server first.'), 'error', 5000);
            return;
        }
        if (home) lastError = home;

        for (const text of transcripts) {
            const res = await fetch(`/api/voice/${encodeURIComponent(selectedServerUdn)}/resolve?q=${encodeURIComponent(text)}`);
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.error) {
                if (!home) lastError = data.error || 'Voice search failed.';
                continue;
            }

            // Music asked for by voice always goes to the Music section's player, not the one the
            // Photos/Videos section uses — so switch there first (this also shows its playlist).
            if (data.tracks && currentBrowserMode !== 'music') await switchBrowserMode('music');

            if (!data.tracks) {
                await runVoiceControl(data);
            } else if (data.action === 'queue') {
                await appendTracksToPlaylist(data.tracks);
                showToast(`Queued ${data.label}${data.tracks.length > 1 ? ` (${data.tracks.length} tracks)` : ''}`, 'success', 3000);
            } else {
                showToast(`Playing ${data.label}`, 'success', 3000);
                await replacePlaylistAndPlay(data.tracks);
                if (window.innerWidth <= 800) switchView('playlist');
            }
            return;
        }
        const yt = await playVoiceRequestFromYoutube(transcripts[0]);
        if (yt === true) return;
        showToast(`"${transcripts[0]}": ${lastError}${yt ? ` (not looked up on YouTube: ${yt})` : ''}`, 'error', 5000);
    } catch (err) {
        console.error('Voice command error:', err);
        showToast(`Voice command failed: ${err.message}`);
    } finally {
        window._isProcessingPlayAction = false;
    }
}

// Switches a device if the words are a smart home command. Returns true if it was one (done or
// not, it's been reported), otherwise why it wasn't (e.g. no device of that name) or null.
async function runSmartHomeVoice(transcripts) {
    try {
        const res = await fetch('/api/smart-home/voice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transcripts })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (!data.handled) return data.error || null;
        showToast(data.message, data.ok ? 'success' : 'error', 3000);
        if (appView === 'smarthome') refreshSmartHome();
        return true;
    } catch (err) {
        console.error('Smart home voice command failed:', err);
        return null;
    }
}

// A "<song> by <artist>" that isn't in the library plays as a YouTube video instead, but only
// when the server finds a very good match. Returns true if a video was started, otherwise the
// reason no YouTube search could be made (or null when it searched and found nothing).
async function playVoiceRequestFromYoutube(text) {
    try {
        const res = await fetch(`/api/voice/youtube?q=${encodeURIComponent(text)}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return data.error || `server error ${res.status}`;
        if (!data.found) return data.reason || null;
        if (data.ytDlpAvailable) ytDlpAvailable = true;
        showToast(`Not in the library - playing the video of ${data.label}`, 'success', 3000);
        playYoutubeCandidate(data.videoId, data.embeddable, data.label);
        return true;
    } catch (err) {
        console.error('Voice YouTube fallback failed:', err);
        return err.message;
    }
}

function updateBrowserControls(items) {
    const tracks = items.filter(item => item.type === 'item' && !isImageItem(item) && !isVideoItem(item));
    const images = items.filter(item => isImageItem(item));
    const videos = items.filter(item => isVideoItem(item));

    const btnPlayAll = document.getElementById('btn-play-all');
    const btnAddAll = document.getElementById('btn-add-all');
    const btnToggleView = document.getElementById('btn-toggle-view');

    const inPhotoMode = currentBrowserMode === 'photo';
    const inVideoMode = currentBrowserMode === 'video';

    const showMusicControls = tracks.length > 0;
    const hasContainers = items.some(item => item.type === 'container');
    const showPhotoControls = images.length > 0 || (inPhotoMode && hasContainers);
    const showVideoControls = videos.length > 0;
    // Grid/list toggle applies to both thumbnail-based categories.
    const showGridToggle = images.length > 0 || videos.length > 0 || ((inPhotoMode || inVideoMode) && hasContainers);

    if (btnPlayAll) {
        const canPlay = inPhotoMode ? showPhotoControls : inVideoMode ? showVideoControls : showMusicControls;
        btnPlayAll.classList.toggle('disabled', !canPlay);
        const label = btnPlayAll.querySelector('.btn-label');
        if (label) {
            label.textContent = inPhotoMode ? 'Slideshow' : 'Play All';
            label.setAttribute('data-mobile', inPhotoMode ? 'SS' : 'All');
        }
    }
    if (btnAddAll) {
        btnAddAll.style.display = inPhotoMode ? 'none' : '';
        if (inVideoMode) btnAddAll.classList.toggle('disabled', !showVideoControls);
        else if (!inPhotoMode) btnAddAll.classList.toggle('disabled', !showMusicControls);
    }

    if (btnToggleView) {
        btnToggleView.style.display = (inPhotoMode || inVideoMode) ? '' : 'none';
        if (inPhotoMode || inVideoMode) {
            btnToggleView.classList.toggle('disabled', !showGridToggle);
            const label = document.getElementById('label-view-mode');
            const svgGrid = document.getElementById('svg-view-grid');
            const svgList = document.getElementById('svg-view-list');
            if (browserViewMode === 'grid') {
                if (label) label.textContent = 'List';
                if (svgGrid) svgGrid.style.display = 'none';
                if (svgList) svgList.style.display = 'block';
            } else {
                if (label) label.textContent = 'Grid';
                if (svgGrid) svgGrid.style.display = 'block';
                if (svgList) svgList.style.display = 'none';
            }
        }
    }

    // Filter Set Home buttons based on current mode
    const btnSetMusic = document.getElementById('btn-set-music-home');
    const btnSetPhoto = document.getElementById('btn-set-photo-home');
    const btnSetVideo = document.getElementById('btn-set-video-home');

    if (btnSetMusic) btnSetMusic.style.display = (currentBrowserMode === 'music') ? 'flex' : 'none';
    if (btnSetPhoto) btnSetPhoto.style.display = (currentBrowserMode === 'photo') ? 'flex' : 'none';
    if (btnSetVideo) btnSetVideo.style.display = (currentBrowserMode === 'video') ? 'flex' : 'none';

    // Filter Screensaver button (only for photos)
    const btnSetSS = document.getElementById('btn-set-screensaver');
    const divSetSS = null;

    if (btnSetSS) btnSetSS.style.display = (currentBrowserMode === 'photo') ? 'flex' : 'none';

    const showDeleteSelected = inPhotoMode && browserViewMode === 'grid';
    ['btn-delete-selected', 'btn-setdate-selected'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.style.display = showDeleteSelected ? '' : 'none';
    });
    if (showDeleteSelected) updatePhotoSelectionUI();

    const btnPlayTag = document.getElementById('btn-play-tag');
    if (btnPlayTag) btnPlayTag.style.display = (inPhotoMode || inVideoMode) ? 'none' : '';

    const btnVoice = document.getElementById('btn-voice');
    if (btnVoice) btnVoice.style.display = (inPhotoMode || inVideoMode || !SpeechRecognitionImpl) ? 'none' : '';

    // Show/hide the entire menu button if no actions available
    const menuBtn = document.getElementById('btn-browser-menu');
    if (menuBtn) {
        const hasActions = (currentBrowserMode === 'music' || currentBrowserMode === 'photo' || currentBrowserMode === 'video');
        menuBtn.style.display = hasActions ? 'flex' : 'none';
    }

    // Hide empty control groups to avoid "empty box" look
    const controlGroup = document.querySelector('.browser-control-group');
    if (controlGroup) {
        const visibleButtons = Array.from(controlGroup.children).filter(child =>
            child.tagName === 'BUTTON' && child.style.display !== 'none'
        );
        controlGroup.style.display = visibleButtons.length > 0 ? 'flex' : 'none';
    }

    const headerControls = document.querySelector('.header-controls');
    if (headerControls) {
        const anyVisible = Array.from(headerControls.children).some(child =>
            child.style.display !== 'none' && (child.offsetHeight > 0 || child.tagName === 'DIV' && Array.from(child.children).some(c => c.style.display !== 'none'))
        );
        headerControls.style.display = anyVisible ? 'flex' : 'none';
    }
}

// Title used for alphabetical ordering and the A-Z jump bar. In the music library a
// leading "The " is ignored so e.g. "The Beatles" files under B rather than T.
function browserSortTitle(item) {
    const title = String(item.title || '');
    return currentBrowserMode === 'music' ? title.replace(/^the\s+(?=\S)/i, '') : title;
}

// iPhone Live Photos: a photo with a video of the same name beside it gets that video as its
// `liveVideo`, shown by a LIVE badge and played when the photo is opened (see playLive in slideshow.js)
function livePhotoStem(item) {
    try {
        const name = decodeURIComponent(new URL(item.uri, window.location.href).pathname.split('/').pop()).toLowerCase();
        const dot = name.lastIndexOf('.');
        return dot > 0 ? name.slice(0, dot) : name;
    } catch (e) {
        return null;
    }
}

// The videos in the photo folder being browsed, which the photo grid leaves out
let currentFolderVideos = [];

// What a slideshow started from the library shows: its photos and, with "Include videos" on,
// its videos too (as the server does for the other slideshows, see livePairs): a Live Photo's
// video takes its photo's place, and the rest fall in among the photos by date.
function slideshowItems(photos, videos) {
    if (!slideshow?.videosEnabled || !videos.length) return photos;
    // Folder and name without extension (a recursive listing can have the same name in several folders)
    const liveKey = item => {
        try {
            const p = decodeURIComponent(new URL(item.uri, window.location.href).pathname).toLowerCase();
            const dot = p.lastIndexOf('.');
            return dot > p.lastIndexOf('/') ? p.slice(0, dot) : p;
        } catch (e) {
            return null;
        }
    };
    const byKey = new Map(videos.map(v => [liveKey(v), v]));
    const paired = new Set();
    const items = photos.map(p => {
        const v = byKey.get(liveKey(p));
        if (!v) return p;
        paired.add(v);
        return { ...v, isVideo: true, livePhotoUri: p.uri };
    });
    const rest = videos.filter(v => !paired.has(v)).map(v => ({ ...v, isVideo: true }));
    if (!rest.length) return items;
    const byDate = (a, b) => (photoDateSortKey(a) - photoDateSortKey(b)) ||
        String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'base' });
    return [...items, ...rest].sort(byDate);
}

function markLivePhotos(items) {
    const videos = new Map(items.filter(isVideoItem).map(v => [livePhotoStem(v), v.uri]));
    if (!videos.size) return;
    for (const item of items) {
        if (isImageItem(item) && videos.has(livePhotoStem(item))) item.liveVideo = videos.get(livePhotoStem(item));
    }
}

// Resting the mouse on a Live Photo's tile in the grid plays its clip once over the thumbnail,
// muted; moving off stops it. Touchscreens have no hover, so they're left out.
let liveHover = null; // { tile, timer, video }

function stopLiveHover() {
    if (!liveHover) return;
    clearTimeout(liveHover.timer);
    if (liveHover.video) {
        liveHover.video.pause();
        liveHover.video.removeAttribute('src');
        liveHover.video.load();
        liveHover.video.remove();
    }
    liveHover = null;
}

function playLiveHover(tile) {
    const item = currentBrowserItems[+tile.dataset.itemIndex];
    const icon = tile.querySelector('.item-icon');
    if (!item?.liveVideo || !icon || !browserItems.classList.contains('grid-view')) return;
    const state = liveHover = { tile, video: null, timer: null };
    // A short wait, so sweeping the mouse across the grid doesn't start every clip it passes
    state.timer = setTimeout(() => {
        if (liveHover !== state) return;
        const v = state.video = document.createElement('video');
        v.className = 'live-hover-video';
        v.muted = true;
        v.playsInline = true;
        const thumb = icon.querySelector('img');
        if (thumb?.style.transform) v.style.transform = thumb.style.transform;
        v.onplaying = () => v.classList.add('playing');
        v.onended = v.onerror = () => { if (liveHover === state) stopLiveHover(); };
        v.src = mediaUrl(browserPlayableVideoUrl(item.liveVideo));
        icon.appendChild(v);
        v.play().catch(() => { if (liveHover === state) stopLiveHover(); });
    }, 250);
}

browserItems.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const tile = e.target.closest('.browser-item');
    if (tile === liveHover?.tile) return;
    stopLiveHover();
    if (tile) playLiveHover(tile);
});
browserItems.addEventListener('pointerout', (e) => {
    if (liveHover && !liveHover.tile.contains(e.relatedTarget)) stopLiveHover();
});

function renderBrowser(items) {
    const renderSeq = ++browserRenderSeq;
    stopLiveHover();
    selectedPhotos.clear();
    updatePhotoSelectionUI();

    // Each library category shows only its own media type (plus folders for navigation).
    // Music: audio only · Photos: images only · Videos: videos only.
    currentFolderVideos = [];
    if (currentBrowserMode === 'photo') {
        markLivePhotos(items);
        currentFolderVideos = items.filter(isVideoItem); // not shown, but a slideshow with videos on plays them
        items = items.filter(i => i.type === 'container' || isImageItem(i));
    } else if (currentBrowserMode === 'video') {
        items = items.filter(i => i.type === 'container' || isVideoItem(i));
    } else {
        items = items.filter(i => i.type === 'container' || (i.type === 'item' && !isImageItem(i) && !isVideoItem(i)));
    }

    // Sort items: folders first, then alphabetically ignoring case
    items.sort((a, b) => {
        const isFolderA = a.type === 'container';
        const isFolderB = b.type === 'container';
        if (isFolderA && !isFolderB) return -1;
        if (!isFolderA && isFolderB) return 1;

        // Music albums: oldest first by release year; folders without a year follow, by name
        if (isFolderA && isFolderB && currentBrowserMode === 'music') {
            const ya = parseInt(String(a.year || '').match(/\d{4}/)?.[0]) || Infinity;
            const yb = parseInt(String(b.year || '').match(/\d{4}/)?.[0]) || Infinity;
            if (ya !== yb) return ya < yb ? -1 : 1;
        }

        // Audio tracks: match the disc/track-number order they get queued in (see addAllToPlaylist/playAll)
        if (!isFolderA && !isFolderB && !isImageItem(a) && !isImageItem(b)) {
            if ((a.discNumber || 1) !== (b.discNumber || 1)) return (a.discNumber || 1) - (b.discNumber || 1);
            if (a.trackNumber !== b.trackNumber) return (a.trackNumber || 0) - (b.trackNumber || 0);
        }

        // Photos: earliest capture date first (undated photos sort last, then by name)
        if (!isFolderA && !isFolderB && isImageItem(a) && isImageItem(b)) {
            const da = photoDateSortKey(a);
            const db = photoDateSortKey(b);
            if (da !== db) return da - db;
        }

        const titleA = browserSortTitle(a);
        const titleB = browserSortTitle(b);

        // Primary sort: case-insensitive, numeric-aware
        const result = titleA.localeCompare(titleB, undefined, { numeric: true, sensitivity: 'base' });

        // Tie-breaker: case-sensitive sort to ensure stable formatting if identical but different casing
        if (result === 0) {
            return titleA.localeCompare(titleB, undefined, { numeric: true });
        }
        return result;
    });

    currentBrowserItems = items;

    // Check if folder contains images or videos (both are grid-friendly thumbnails)
    const hasImages = items.some(item => isImageItem(item) || isVideoItem(item));

    // Force list view if no images/videos are present
    const effectiveViewMode = hasImages ? browserViewMode : 'list';

    // Restore scroll position
    const currentId = browsePath.length > 0 ? browsePath[browsePath.length - 1].id : '0';
    const savedScroll = browseScrollPositions[currentId] || null;

    updateBrowserControls(items);
    updateHomeButtons();

    // Alphabet logic
    const alphabetScroll = document.getElementById('alphabet-scroll');
    if (alphabetScroll) {
        // Only consider items that start with a letter
        currentExistingLetters = [...new Set(items
            .map(browserSortTitle)
            .filter(t => /^[a-zA-Z]/.test(t))
            .map(t => t[0].toUpperCase())
        )];

        // Files (not folders) get queued/played in disc/track-number order, which can
        // diverge from alphabetical order for tagged albums. When that happens the
        // A-Z jump bar would point at the wrong spot (or make same-letter items
        // beyond the first appear "missing"), so only show it when the file portion
        // of the list is actually in alphabetical order.
        const fileTitles = items.filter(i => i.type !== 'container').map(browserSortTitle);
        const filesAreAlphabetical = fileTitles.every((title, idx) =>
            idx === 0 || fileTitles[idx - 1].localeCompare(title, undefined, { numeric: true, sensitivity: 'base' }) <= 0
        );

        // Photos are ordered by date, so an A–Z jump bar would be misleading.
        if (effectiveViewMode === 'list' && !currentBrowserFindText && !hasImages && filesAreAlphabetical) {
            alphabetScroll.classList.add('visible');
            renderAlphabet();
        } else {
            alphabetScroll.classList.remove('visible');
        }
    }

    if (items.length === 0) {
        const emptyMsg = currentBrowserMode === 'photo' ? 'No photos in this folder'
            : currentBrowserMode === 'video' ? 'No videos in this folder'
            : 'Folder is empty';
        browserItems.innerHTML = `<div class="empty-state">${emptyMsg}</div>`;
        return;
    }

    // Apply view mode class
    if (effectiveViewMode === 'grid') {
        browserItems.classList.add('grid-view');
    } else {
        browserItems.classList.remove('grid-view');
    }
    browserItems.classList.toggle('photo-mode', currentBrowserMode === 'photo');

    const pathStr = browsePath.map(p => p.title).filter(t => t !== 'Root').join(' / ');

    // Folders always sort before files, so a letter can occur in two separate
    // groups (e.g. folder "Cave" and file "Cherry.mp3" both start with C).
    // Pick one jump target per letter, preferring the file occurrence — folders
    // sit at the top of the list and are already visible without scrolling, so
    // jumping to the (much earlier) folder instead of the file made the bar
    // look like it was scrolling to "somewhere much earlier in the list".
    // Falls back to the folder occurrence for folder-only listings (e.g. an
    // A-Z list of artist folders with no loose files).
    const letterTargetIndex = new Map();
    items.forEach((item, idx) => {
        const letter = (browserSortTitle(item)[0] || '').toUpperCase();
        if (!/^[A-Z]$/.test(letter)) return;
        const existingIdx = letterTargetIndex.get(letter);
        if (existingIdx === undefined || (items[existingIdx].type === 'container' && item.type !== 'container')) {
            letterTargetIndex.set(letter, idx);
        }
    });

    const showGridTags = effectiveViewMode === 'grid' && currentBrowserMode === 'photo';

    browserItems.innerHTML = items.map((item, index) => {
        const isContainer = item.type === 'container';
        const firstLetter = (browserSortTitle(item)[0] || '').toUpperCase();
        let letterIdAttr = '';

        if (effectiveViewMode === 'list' && /^[A-Z]$/.test(firstLetter) && letterTargetIndex.get(firstLetter) === index) {
            letterIdAttr = `id="letter-${firstLetter}"`;
        }

        const isImage = (item.class && item.class.includes('imageItem')) ||
            (item.protocolInfo && item.protocolInfo.includes('image/')) ||
            (item.type === 'item' && ['jpg', 'jpeg', 'png', 'webp'].some(ext => (item.uri || '').toLowerCase().endsWith(ext)));

        const isVideo = (item.class && item.class.includes('videoItem')) ||
            (item.protocolInfo && item.protocolInfo.includes('video/'));

        let icon = '';
        let thumbUrl = item.albumArtUrl || (isImage ? item.uri : null);
        // Local videos have no artwork of their own — grab a poster frame from the
        // same thumbnailer (ffmpeg decodes the first frame for images and video alike).
        if (!thumbUrl && isVideo && (item.uri || '').includes('/local-files/')) {
            thumbUrl = item.uri;
        }
        // Route local photos/videos through the server-side thumbnailer so scrolling a
        // folder doesn't download/decode full-resolution originals for each tile.
        if ((isImage || isVideo) && thumbUrl && thumbUrl.includes('/local-files/')) {
            thumbUrl = `/api/thumb?w=400&uri=${encodeURIComponent(thumbUrl)}`;
        }
        thumbUrl = mediaUrl(thumbUrl);
        if (thumbUrl) {
            // HTML-attribute escaping only: a JS-style \' here would end up in the URL itself
            // and break art for folders with apostrophes (e.g. "That's What I'm Not").
            const escThumb = (thumbUrl || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
            const rot = isImage ? (manualRotations[item.key || item.uri] || 0) : 0;
            const rotStyle = rot ? ` style="transform: rotate(${rot}deg)"` : '';
            // Folder art is a best-effort lookup (cover file or embedded tag on the first
            // track) — fall back to the plain folder icon (and the compact box size)
            // if nothing was actually found.
            const onErr = isContainer ? ' onerror="this.style.display=\'none\'; this.nextElementSibling.style.removeProperty(\'display\'); this.parentElement.classList.remove(\'has-thumb\');"'
                : isVideo ? ' onerror="this.hidden=true; this.parentElement.classList.remove(\'has-thumb\');"' : '';
            // Panoramas have no stored dimensions, so flag them once the thumbnail
            // decodes (the thumbnailer preserves aspect ratio, so naturalWidth /
            // naturalHeight matches the original photo's ratio).
            const onLoad = isImage ? ' onload="if(this.naturalWidth>this.naturalHeight*2.2)this.nextElementSibling.hidden=false"' : '';
            icon = `<img src="${escThumb}" loading="lazy" decoding="async" alt="" data-thumb-url="${escThumb}"${rotStyle}${onErr}${onLoad}>`;
            if (isContainer) icon += '<svg class="folder-art-fallback" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="display:none"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';
            if (isVideo) icon += '<span class="video-badge" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"></path></svg></span>';
            if (isImage && item.liveVideo) icon += '<span class="live-badge" title="Live Photo"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3" fill="currentColor"></circle><circle cx="12" cy="12" r="6.5"></circle><circle cx="12" cy="12" r="10" stroke-dasharray="2 2.2"></circle></svg>LIVE</span>';
            if (isImage) icon += '<span class="pano-badge" aria-hidden="true" title="Panorama" hidden><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"></rect><path d="M7 12h10M7 12l2-2M7 12l2 2M17 12l-2-2M17 12l-2 2"></path></svg><span class="pano-badge-label">PANO</span></span>';
        }


        if (!icon) {
            icon = isContainer ? `
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                </svg>
            ` : isImage ? `
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                    <circle cx="8.5" cy="8.5" r="1.5"></circle>
                    <path d="M21 15l-5-5L5 21"></path>
                </svg>
            ` : isVideo ? `
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect>
                    <path d="M8 21h8"></path>
                    <path d="M12 17v4"></path>
                    <path d="M10 8l5 3-5 3V8z"></path>
                </svg>
            ` : `
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="10"></circle>
                    <path d="M10 8l6 4-6 4V8z"></path>
                </svg>
            `;
        }

        const escJs = (s) => (s || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
        // For plain HTML attribute values (data-*), where a backslash would be kept literally
        const escAttr = (s) => (s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const isLocalServer = selectedServerUdn === LOCAL_SERVER_UDN;
        const tagsHtml = showGridTags && !isContainer ? browserTagsHtml(item.tags) : '';

        return `
            <div ${letterIdAttr} class="playlist-item browser-item ${isContainer ? 'folder' : 'file'}${thumbUrl ? ' thumb-row' : ''}${isImage && currentBrowserMode === 'photo' && selectedPhotos.has(item.uri) ? ' photo-selected' : ''}${tagsHtml ? ' has-tags' : ''}" data-item-index="${index}"
                 onclick="${isContainer ?
                `enterFolder('${escJs(item.id)}', '${escJs(item.title)}')` :
                isImage ?
                    `event.stopPropagation(); startPhotoSlideshow('${escJs(item.uri)}', '${escJs(item.title)}', '${escJs(item.date)}', '${escJs(item.artist)}', '${escJs(item.parentID)}', '${escJs(pathStr)}')` :
                    isVideo ?
                        `handleVideoClick('${escJs(item.uri)}', '${escJs(item.title)}', '${escJs(item.artist)}', '${escJs(item.album)}', '${escJs(item.duration)}', '${escJs(item.protocolInfo)}', ${index})` :
                        `playTrack('${escJs(item.uri)}', '${escJs(item.title)}', '${escJs(item.artist)}', '${escJs(item.album)}', '${escJs(item.duration)}', '${escJs(item.protocolInfo)}', '${escJs(item.albumArtUrl)}', '${escJs(pathStr)}')`}">
                <div class="item-icon${thumbUrl ? ' has-thumb' : ''}">${icon}</div>
                <div class="item-info">
                    <div class="item-title">${item.title}${isLocalServer && typeof peerShareBadgeHtml === 'function' ? peerShareBadgeHtml(item.id) : ''}</div>
                    ${tagsHtml}
                </div>
                <div class="item-actions">
                    ${!isContainer ? `
                    ${item.fav ? FAV_HEART_HTML : ''}
                    <button class="btn-control ghost info-btn${detectFolderMismatch(item) ? ' info-btn-conflict' : ''}" onclick="event.stopPropagation(); showFileInfoFromBrowser(${index})" title="View file information">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <circle cx="12" cy="12" r="10"></circle>
                            <path d="M12 16v-4"></path>
                            <path d="M12 8h.01"></path>
                        </svg>
                    </button>
                    ${isImage && currentBrowserMode === 'photo' ? `
                    <button class="btn-control ghost" onclick="event.stopPropagation(); rotatePhotoFromBrowser(${index})" title="Rotate 90°">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M21 2v6h-6"></path>
                            <path d="M3 12a9 9 0 0 1 15-6.7L21 8"></path>
                            <path d="M3 22v-6h6"></path>
                            <path d="M21 12a9 9 0 0 1-15 6.7L3 16"></path>
                        </svg>
                    </button>
                    <button class="btn-control ghost photo-select-btn${selectedPhotos.has(item.uri) ? ' active' : ''}" onclick="event.stopPropagation(); togglePhotoSelection('${escJs(item.uri)}', ${index})" title="${selectedPhotos.has(item.uri) ? 'Deselect photo' : 'Select photo'}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="${selectedPhotos.has(item.uri) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.5">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                    </button>
                    ` : `
                    ${!isImage && !isVideo ? `
                    <button class="btn-control ghost youtube-video-btn" style="display: none;" data-yt-state="" data-item-uri="${escAttr(item.uri)}" onclick="event.stopPropagation(); playYoutubeVideoFromBrowser(${index})" title="Watch the video for this track on YouTube">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="2" y="4" width="20" height="16" rx="3"></rect>
                            <path d="M10 9l5 3-5 3V9z" fill="currentColor" stroke="none"></path>
                        </svg>
                        <span class="btn-label" data-mobile="">Video</span>
                    </button>
                    ` : ''}
                    <button class="btn-control queue-btn" onclick="event.stopPropagation(); addToPlaylist('${escJs(item.uri)}', '${escJs(item.title)}', '${escJs(item.artist)}', '${escJs(item.album)}', '${escJs(item.duration)}', '${escJs(item.protocolInfo)}', '${escJs(item.albumArtUrl)}', false, '${escJs(pathStr)}')" title="Add to queue">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M12 5v14M5 12h14"></path>
                        </svg>
                        <span class="btn-label" data-mobile="">Queue</span>
                    </button>
                    `}
                    ` : `
                    <button class="btn-control play-btn" onclick="event.stopPropagation(); ${currentBrowserMode === 'photo' ? `playFolderSlideshow('${escJs(item.id)}', '${escJs(item.title)}')` : `playFolder('${escJs(item.id)}', '${escJs(item.title)}', '${escJs(pathStr)}')`}" title="${currentBrowserMode === 'photo' ? 'Start slideshow of this folder' : 'Play Whole Folder Recursively'}">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="${currentBrowserMode === 'photo' ? 'none' : 'currentColor'}" stroke="currentColor" stroke-width="2">
                            ${currentBrowserMode === 'photo' ?
                '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line>' :
                '<path d="M8 5v14l11-7z"></path>'}
                        </svg>
                        <span class="btn-label" data-mobile="">${currentBrowserMode === 'photo' ? 'Slideshow' : 'Play'}</span>
                    </button>
                    <button class="btn-control queue-btn" onclick="event.stopPropagation(); queueFolder('${escJs(item.id)}', '${escJs(item.title)}', '${escJs(pathStr)}')" title="Queue Whole Folder Recursively">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M12 5v14M5 12h14"></path>
                        </svg>
                        <span class="btn-label" data-mobile="">Queue</span>
                    </button>
                    `}
                    <div class="menu-container folder-menu" onclick="event.stopPropagation();" style="margin-left: 0.25rem;">
                        <button class="btn-control ghost burger-btn" onclick="toggleFolderMenu(event)" title="More actions">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <line x1="3" y1="12" x2="21" y2="12"></line>
                                <line x1="3" y1="6" x2="21" y2="6"></line>
                                <line x1="3" y1="18" x2="21" y2="18"></line>
                            </svg>
                        </button>
                        <div class="dropdown-menu" style="top: 100%; right: 0; min-width: 12rem;">
                            ${isLocalServer ? `
                                ${typeof peerShareMenuHtml === 'function' ? peerShareMenuHtml(item.id, isContainer) : ''}
                                ${isContainer && currentBrowserMode === 'photo' ? `
                                <button class="dropdown-item" onclick="identifyFolderPictureDatesFromFilename(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <circle cx="11" cy="11" r="8"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    Identify Dates from Filename
                                </button>
                                <button class="dropdown-item" onclick="openFaceTagModal(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <circle cx="12" cy="12" r="10"></circle>
                                        <path d="M8 14s1.5 2 4 2 4-2 4-2"></path>
                                        <line x1="9" y1="9" x2="9.01" y2="9"></line>
                                        <line x1="15" y1="9" x2="15.01" y2="9"></line>
                                    </svg>
                                    Tag Faces...
                                </button>
                                <button class="dropdown-item" onclick="openDuplicatesModal(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <rect x="9" y="9" width="13" height="13" rx="2"></rect>
                                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                                    </svg>
                                    Find Duplicates...
                                </button>
                                ` : ''}
                                ${isContainer && (currentBrowserMode === 'photo' || currentBrowserMode === 'video') ? `
                                <button class="dropdown-item" style="color: #10b981;" onclick="moveFolderPicturesToDateFolder(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M5 12h14M12 5l7 7-7 7"/>
                                    </svg>
                                    Reimport (Move to Date Folders)
                                </button>
                                ` : ''}
                                ${isContainer ? `
                                <button class="dropdown-item" onclick="moveToVAAlbum(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                                        <polyline points="9 14 12 17 15 14"></polyline>
                                        <line x1="12" y1="9" x2="12" y2="17"></line>
                                    </svg>
                                    Build Album
                                </button>
                                <button class="dropdown-item" onclick="renameFolder(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                    </svg>
                                    Rename
                                </button>
                                <button class="dropdown-item" onclick="openMergeIntoModal(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <path d="M8 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"></path>
                                        <polyline points="15 3 21 3 21 9"></polyline>
                                        <line x1="10" y1="14" x2="21" y2="3"></line>
                                    </svg>
                                    Merge Into
                                </button>
                                ${currentBrowserMode === 'music' ? `
                                <button class="dropdown-item" style="color: #10b981;" onclick="moveFolderToTagsLocation(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M5 12h14M12 5l7 7-7 7"/>
                                    </svg>
                                    Reimport (Move to ID3 Tag Locations)
                                </button>
                                <button class="dropdown-item" onclick="identifyTracksFromFilename(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <circle cx="11" cy="11" r="8"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    Identify ID3 Tags from Filename
                                </button>
                                <button class="dropdown-item" onclick="openTrackOrderModal(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <line x1="10" y1="6" x2="21" y2="6"></line>
                                        <line x1="10" y1="12" x2="21" y2="12"></line>
                                        <line x1="10" y1="18" x2="21" y2="18"></line>
                                        <path d="M4 6h1v4"></path>
                                        <path d="M4 10h2"></path>
                                        <path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"></path>
                                    </svg>
                                    Fix Track Order...
                                </button>
                                <button class="dropdown-item" onclick="openFolderTagModal(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
                                        <line x1="7" y1="7" x2="7.01" y2="7"></line>
                                    </svg>
                                    Tag All Tracks...
                                </button>
                                ` : ''}
                                ` : ''}
                                <button class="dropdown-item" onclick="syncFileTags(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                                        <line x1="12" y1="5" x2="12" y2="19"></line>
                                    </svg>
                                    Sync ID3 Tags
                                </button>
                                ${!isContainer && detectFolderMismatch(item) ? `
                                <button class="dropdown-item" style="color: #10b981;" onclick="moveFileToTagsLocationFromBrowser(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M5 12h14M12 5l7 7-7 7"/>
                                    </svg>
                                    Move to ID3 Tag Location
                                </button>
                                ` : ''}
                                ${!isContainer && isImage ? `
                                <button class="dropdown-item" onclick="identifyPictureDateFromFilename(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <circle cx="11" cy="11" r="8"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    Identify Date from Filename
                                </button>
                                ` : ''}
                                ${!isContainer && (isImage || isVideo) ? `
                                <button class="dropdown-item" style="color: #10b981;" onclick="movePictureToDateFolder(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M5 12h14M12 5l7 7-7 7"/>
                                    </svg>
                                    Reimport (Move to Date Folder)
                                </button>
                                ` : ''}
                                <button class="dropdown-item" onclick="clipFiles(${index}, 'copy', event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                                    </svg>
                                    Copy
                                </button>
                                <button class="dropdown-item" onclick="clipFiles(${index}, 'move', event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <circle cx="6" cy="6" r="3"></circle>
                                        <circle cx="6" cy="18" r="3"></circle>
                                        <line x1="20" y1="4" x2="8.12" y2="15.88"></line>
                                        <line x1="14.47" y1="14.48" x2="20" y2="20"></line>
                                        <line x1="8.12" y1="8.12" x2="12" y2="12"></line>
                                    </svg>
                                    Move
                                </button>
                                ${isContainer ? `
                                <button class="dropdown-item paste-into-item" style="${fileClipboard ? '' : 'display: none;'}" onclick="pasteFiles('${escJs(item.id)}', event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>
                                        <rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect>
                                    </svg>
                                    Paste Into
                                </button>
                                ` : ''}
                                <button class="dropdown-item" style="color: var(--accent);" onclick="deleteTrack(${index}, event)">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                        <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2M10 11v6M14 11v6"></path>
                                    </svg>
                                    Delete
                                </button>
                            ` : ''}
                            ${isContainer && currentBrowserMode === 'music' ? `
                            <button class="dropdown-item" onclick="openWikipediaAlbum(${index}, event)" title="Show this album's Wikipedia page, if there is one">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
                                    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
                                </svg>
                                Wikipedia
                            </button>
                            ` : ''}
                            ${isLocalServer ? `<button class="dropdown-item" onclick="event.stopPropagation(); saveToComputer('${escJs(item.id)}', ${isContainer})" title="${isContainer ? 'Download this folder to this computer as a zip file' : 'Download this file to this computer'}">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <rect x="2" y="3" width="20" height="14" rx="2"></rect>
                                    <line x1="8" y1="21" x2="16" y2="21"></line>
                                    <line x1="12" y1="17" x2="12" y2="21"></line>
                                </svg>
                                Save to This Computer
                            </button>` : `<button class="dropdown-item" onclick="event.stopPropagation(); ${isContainer ? `downloadFolder('${selectedServerUdn}', '${escJs(item.id)}', '${escJs(item.title)}', '${escJs(item.artist)}', '${escJs(item.album)}', '${escJs(item.albumArtist)}')` : `downloadTrack('${escJs(item.uri)}', '${escJs(item.title)}', '${escJs(item.artist)}', '${escJs(item.album)}', '${escJs(item.albumArtist)}')`}" title="Download to local media library">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                                    <polyline points="7 10 12 15 17 10"></polyline>
                                    <line x1="12" y1="15" x2="12" y2="3"></line>
                                </svg>
                                Download
                            </button>`}
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
    if (typeof refreshPeerShareUi === 'function') refreshPeerShareUi();

    // Restore scroll position after DOM update. Rows use `content-visibility: auto`,
    // so off-screen heights are only `contain-intrinsic-size` estimates until they
    // scroll into view — a single scrollTop assignment lands several rows off.
    if (savedScroll && ((savedScroll.top || 0) > 0 || savedScroll.anchorIndex != null)) {
        restoreScrollAnchor(savedScroll);
    } else {
        browserItems.scrollTop = 0;
    }

    // Re-apply find filter if input has text
    const findInput = document.getElementById('input-browser-find');
    if (findInput && findInput.value) {
        const currentFolderId = browsePath.length > 0 ? browsePath[browsePath.length - 1].id : '0';
        if (currentBrowserRecursiveFolderId !== currentFolderId) {
            setTimeout(executeBrowserFind, 10);
        }
    }

    checkYoutubeVideosForItems(items, renderSeq);
}

// Video lookup for the visible audio tracks, in two passes. Pass 1 asks the server to check
// its local database only (no API use); each row's Video button then shows one of three
// states: found (normal), not searched yet (dashed, click to search now), or searched with
// nothing found (struck through, click to pick one by hand). Pass 2, when a YouTube API key
// is set, searches online for the tracks still unsearched: the server reads the artist's
// uploads a page at a time until each track is found or the list runs out, storing every
// page so later tracks and albums by that artist are answered from the database.
// Videos can also be picked by hand in the File Information modal.
async function checkYoutubeVideosForItems(items, renderSeq) {
    const audioItems = items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item.type === 'item' && !isImageItem(item) && !isVideoItem(item) && item.title);

    if (audioItems.length === 0) return;

    // Runs `fn` over the list a few at a time so a big folder doesn't fire dozens of requests together.
    const runPool = async (list, concurrency, fn) => {
        let cursor = 0;
        const worker = async () => {
            while (cursor < list.length) {
                if (renderSeq !== browserRenderSeq) return; // folder changed under us — abandon
                await fn(list[cursor++]);
            }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
    };

    await runPool(audioItems, 4, ({ item, index }) => checkYoutubeVideoForItem(item, index, renderSeq, false));
    if (renderSeq !== browserRenderSeq || !youtubeCanSearch) return;

    const pending = audioItems.filter(({ item }) => youtubeVideoCache.get(youtubeCacheKey(item))?.status === 'unsearched');
    await runPool(pending, 2, ({ item, index }) => checkYoutubeVideoForItem(item, index, renderSeq, true));
}

const youtubeCacheKey = item => `${item.artist || ''}|${item.title}`;

// Looks one track up (database only, or with the online search) and updates its row.
// 'found' and 'none' are settled and remembered for the session; 'unsearched' is not, so it
// is asked again on the next visit (more of the artist's uploads may be stored by then).
async function checkYoutubeVideoForItem(item, index, renderSeq, search) {
    const cacheKey = youtubeCacheKey(item);
    const known = youtubeVideoCache.get(cacheKey);
    if (known && known.status !== 'unsearched') {
        applyYoutubeButtonState(item.uri, index, renderSeq, known);
        return;
    }

    try {
        const res = await fetch(`/api/youtube/video?artist=${encodeURIComponent(item.artist || '')}&title=${encodeURIComponent(item.title)}${search ? '&search=1' : ''}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.ytDlpAvailable) ytDlpAvailable = true;
        youtubeCanSearch = !!data.canSearch;
        const result = { status: data.status, videoId: data.videoId, embeddable: data.embeddable !== false, official: data.official || 0 };
        youtubeVideoCache.set(cacheKey, result);
        applyYoutubeButtonState(item.uri, index, renderSeq, result);
    } catch (e) {
        console.warn('[YOUTUBE] Video check failed:', e);
    }
}

function setYoutubeButtonState(btn, result) {
    const state = result.status;
    btn.dataset.ytState = state;
    btn.classList.toggle('yt-unsearched', state === 'unsearched');
    btn.classList.toggle('yt-none', state === 'none');
    const official = state === 'found' ? (result.official || 0) : 0; // 0 none, 1 half star, 2 full star
    btn.classList.toggle('yt-official', official === 2);
    btn.classList.toggle('yt-official-half', official === 1);
    const label = btn.querySelector('.btn-label');
    if (state === 'found') {
        btn.dataset.videoId = result.videoId;
        btn.dataset.embeddable = result.embeddable ? '1' : '0';
        if (label) {
            if (official) label.innerHTML = `Video <span class="yt-star${official === 1 ? ' half' : ''}">★</span>`;
            else label.textContent = 'Video';
        }
        // YouTube's own "embeddable" flag only reflects whether embedding is disabled
        // globally — it says nothing about a per-domain allow/block list some creators set
        // in Studio, which isn't exposed by the API at all, so a video can report embeddable
        // and still refuse our iframe. yt-dlp bypasses that entirely by pulling the real
        // stream, so prefer it whenever it's installed rather than trusting the flag.
        if (ytDlpAvailable) btn.title = 'Watch this track\'s video (played locally via yt-dlp)';
        else if (!result.embeddable) btn.title = 'Watch this track\'s video on YouTube (opens in a new tab)';
        else btn.title = 'Watch the video for this track on YouTube';
        if (official === 2) btn.title = "Official video from the artist's channel — " + btn.title;
        else if (official === 1) btn.title = 'Probably official (chosen by hand or from another channel) — ' + btn.title;
    } else if (state === 'unsearched') {
        delete btn.dataset.videoId;
        if (label) label.textContent = 'Video?';
        btn.title = 'Not searched for a video yet — click to search now';
    } else {
        delete btn.dataset.videoId;
        if (label) label.textContent = 'No video';
        btn.title = 'No video found — click to choose one manually';
    }
    btn.style.display = '';
}

function applyYoutubeButtonState(uri, index, renderSeq, result) {
    if (!result || !result.status) return;
    if (renderSeq !== browserRenderSeq) return; // the folder shown has since changed
    const row = browserItems.querySelector(`.playlist-item[data-item-index="${index}"]`);
    if (!row) return;
    const btn = row.querySelector('.youtube-video-btn');
    if (!btn || btn.dataset.itemUri !== uri) return;
    // Without an API key an unsearched track can never be resolved, so don't tease it.
    if (result.status === 'unsearched' && !youtubeCanSearch) return;
    setYoutubeButtonState(btn, result);
}

function playYoutubeVideoFromBrowser(index) {
    const row = browserItems.querySelector(`.playlist-item[data-item-index="${index}"]`);
    const btn = row && row.querySelector('.youtube-video-btn');
    const item = currentBrowserItems[index];
    if (!btn || !item) return;

    // Not searched yet: search this track now. Searched and nothing found: pick by hand.
    if (btn.dataset.ytState === 'unsearched') {
        btn.classList.add('yt-searching');
        checkYoutubeVideoForItem(item, index, browserRenderSeq, true).finally(() => btn.classList.remove('yt-searching'));
        return;
    }
    if (btn.dataset.ytState === 'none') {
        openVideoPicker(item);
        return;
    }

    const videoId = btn.dataset.videoId;
    if (!videoId) return;

    playYoutubeCandidate(videoId, btn.dataset.embeddable !== '0', item ? item.title : 'Video Player');
}

function playYoutubeCandidate(videoId, embeddable, title) {
    if (ytDlpAvailable) {
        const streamUrl = `/api/youtube/stream/${encodeURIComponent(videoId)}`;
        openVideoModal(streamUrl, title);
        // When yt-dlp can't fetch the video (usually because it's out of date) the stream arrives
        // empty and the player would just sit there blank, so use YouTube's own player instead.
        // The src check ignores errors from closing the box or from a later video.
        const video = document.getElementById('video-player');
        if (video) video.onerror = () => {
            if (video.getAttribute('src') !== streamUrl || video.currentTime > 0) return;
            console.warn(`[YOUTUBE] yt-dlp stream failed for ${videoId} - is yt-dlp up to date on the server?`);
            if (embeddable) {
                openYoutubeModal(videoId, title);
            } else {
                closeVideoModal();
                showToast("This video couldn't be played. yt-dlp on the server may need updating.", 'error', 6000);
            }
        };
        return;
    }

    if (!embeddable) {
        window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, '_blank', 'noopener');
        return;
    }

    openYoutubeModal(videoId, title);
}

// Searches YouTube for the track and lets the user pick a video; the pick is stored in the
// local database (so the browser's Video button appears for it) and then played.
async function openVideoPicker(item) {
    const title = item ? item.title : 'Video Player';
    const modal = document.getElementById('video-picker-modal');
    const list = document.getElementById('video-picker-list');
    if (!modal || !list || !item || !item.title) return;

    const status = msg => {
        list.innerHTML = '';
        const el = document.createElement('div');
        el.className = 'video-picker-status';
        el.textContent = msg;
        list.appendChild(el);
    };

    document.getElementById('video-picker-title').textContent = `Choose a video — ${title}`;
    status('Searching…');
    modal.style.display = 'flex';
    const seq = ++videoPickerSeq;

    let candidates = [];
    let errorMsg = '';
    try {
        const res = await fetch(`/api/youtube/candidates?artist=${encodeURIComponent(item.artist || '')}&title=${encodeURIComponent(item.title)}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            if (data.ytDlpAvailable) ytDlpAvailable = true;
            candidates = data.candidates || [];
        } else {
            errorMsg = data.error || 'Video search failed';
        }
    } catch (e) {
        console.warn('[YOUTUBE] Candidate lookup failed:', e);
        errorMsg = 'Video search failed';
    }
    if (seq !== videoPickerSeq) return; // picker was closed or reopened meanwhile

    if (candidates.length === 0) return status(errorMsg || 'No videos found');

    list.innerHTML = '';
    for (const c of candidates) list.appendChild(buildVideoPickerCard(c, item));
}

async function selectYoutubeVideo(item, c) {
    try {
        const res = await fetch('/api/youtube/select', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ artist: item.artist || '', title: item.title, videoId: c.videoId, embeddable: c.embeddable !== false, channel: c.channel, videoTitle: c.title })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to save');
    } catch (e) {
        showToast('Could not save video: ' + e.message, 'error', 4000);
        return;
    }
    const result = { status: 'found', videoId: c.videoId, embeddable: c.embeddable !== false, official: 1 };
    youtubeVideoCache.set(youtubeCacheKey(item), result);
    // Reveal/refresh the Video button on any matching row currently in the browser.
    browserItems.querySelectorAll('.youtube-video-btn').forEach(btn => {
        if (btn.dataset.itemUri === item.uri) setYoutubeButtonState(btn, result);
    });
    showToast('Video saved', 'success', 2000);
}

function buildVideoPickerCard(c, item) {
    const trackTitle = item.title;
    const choose = () => {
        closeVideoPicker();
        selectYoutubeVideo(item, c);
        playYoutubeCandidate(c.videoId, c.embeddable !== false, trackTitle);
    };
    const card = document.createElement('div');
    card.className = 'video-picker-card';

    const preview = document.createElement('div');
    preview.className = 'video-picker-preview';
    preview.title = 'Click to play';
    const img = document.createElement('img');
    img.src = c.thumbnail;
    img.alt = '';
    img.loading = 'lazy';
    preview.appendChild(img);
    preview.onclick = choose;

    const info = document.createElement('div');
    info.className = 'video-picker-info';
    const t = document.createElement('div');
    t.className = 'vp-title';
    t.textContent = c.title;
    const ch = document.createElement('div');
    ch.className = 'vp-channel';
    ch.textContent = c.channel;
    info.append(t, ch);

    const actions = document.createElement('div');
    actions.className = 'video-picker-actions';
    const play = document.createElement('button');
    play.className = 'btn-control';
    play.textContent = 'Select & Play';
    play.onclick = choose;
    actions.appendChild(play);

    card.append(preview, info, actions);
    return card;
}

async function openWikipediaAlbum(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));
    const item = currentBrowserItems[index];
    if (!item) return;

    // The album folder sits inside an artist folder, so the artist is the folder we're browsing
    const parent = browsePath.length > 1 ? browsePath[browsePath.length - 1].title : '';
    const artist = item.albumArtist || item.artist || parent;
    const album = item.album || item.title;

    showToast(`Looking up "${album}" on Wikipedia...`, 'info', 2000);
    try {
        const res = await fetch(`/api/wikipedia/album?artist=${encodeURIComponent(artist || '')}&album=${encodeURIComponent(album)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (!data.found) { showToast(`No Wikipedia page found for "${album}"`, 'info', 3000); return; }

        document.getElementById('wikipedia-modal-title').textContent = data.title;
        const link = document.getElementById('wikipedia-modal-link');
        link.href = data.url;
        document.getElementById('wikipedia-modal-frame').src = data.embedUrl;
        document.getElementById('wikipedia-modal').style.display = 'flex';
    } catch (e) {
        showToast('Wikipedia lookup failed: ' + e.message, 'error', 4000);
    }
}

function closeWikipediaModal() {
    const modal = document.getElementById('wikipedia-modal');
    if (modal) modal.style.display = 'none';
    const frame = document.getElementById('wikipedia-modal-frame');
    if (frame) frame.src = 'about:blank';
}

function closeVideoPicker() {
    videoPickerSeq++;
    const modal = document.getElementById('video-picker-modal');
    if (modal) modal.style.display = 'none';
    const list = document.getElementById('video-picker-list');
    if (list) list.innerHTML = '';
}

let videoPickerSeq = 0;

// YouTube's iframe API reports state changes by postMessage; state 0 means the video ended.
window.addEventListener('message', (e) => {
    if (e.origin !== 'https://www.youtube.com' || typeof e.data !== 'string') return;
    try {
        const msg = JSON.parse(e.data);
        const state = msg.event === 'onStateChange' ? msg.info
            : msg.event === 'infoDelivery' ? msg.info?.playerState : undefined;
        if (state === 0) closeVideoModal();
    } catch (err) { }
});

function openYoutubeModal(videoId, title = 'Video Player') {
    if (!videoId) return;
    const modal = document.getElementById('video-modal');
    const video = document.getElementById('video-player');
    const iframe = document.getElementById('youtube-player');
    const titleEl = document.getElementById('video-modal-title');
    const ytLink = document.getElementById('video-modal-yt-link');
    if (!modal || !iframe) return;

    console.log(`[YOUTUBE] Playing video ${videoId} locally in browser`);
    if (titleEl) titleEl.textContent = title;
    if (ytLink) {
        ytLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
        ytLink.style.display = '';
    }

    claimVideoForStandalone();
    // Stop whatever's currently playing so the video's audio doesn't compete with it.
    if (video) { video.pause(); video.src = ''; }
    if (selectedRendererUdn && currentTransportState === 'Playing') transportAction('pause');

    video.style.display = 'none';
    iframe.style.display = '';
    iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&enablejsapi=1`;
    // Subscribe to player events once loaded so we can close the box when the video ends
    iframe.onload = () => {
        try { iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), 'https://www.youtube.com'); } catch (e) { }
    };
    modal.style.display = 'flex';

    // The embedded YouTube player has its own volume control built in, so hide ours.
    const volumeGroup = document.getElementById('video-modal-volume');
    if (volumeGroup) volumeGroup.style.display = 'none';
}

async function fetchPlaylist(udn) {
    if (isRendererOffline) return; // Silently ignore when offline
    try {
        // Fetch playlist and status in parallel
        const [playlistRes, statusRes] = await Promise.all([
            fetch(`/api/playlist/${encodeURIComponent(udn)}`),
            fetch(`/api/playlist/${encodeURIComponent(udn)}/status`)
        ]);

        if (!playlistRes.ok) throw new Error('Failed to fetch playlist');
        const playlist = await playlistRes.json();
        currentPlaylistItems = playlist;

        if (statusRes.ok) {
            const status = await statusRes.json();
            updateStatus(status);
        }

        sessionStorage.setItem('lastPlaylist', JSON.stringify(playlist));
        renderPlaylist(playlist);
        rendererFailureCount = 0;
    } catch (err) {
        console.error(`Playlist fetch error for ${udn}:`, err);
        setRendererOffline(true, 'fetchPlaylist');
    }
}

async function fetchStatus(includePlaylist = false) {
    if (!selectedRendererUdn || isRendererOffline) return;
    try {
        const url = `/api/playlist/${encodeURIComponent(selectedRendererUdn)}/status${includePlaylist ? '?includePlaylist=true' : ''}`;
        const response = await fetch(url);
        if (!response.ok) throw new Error('Failed to fetch status');
        const status = await response.json();

        if (includePlaylist && status.playlist) {
            currentPlaylistItems = status.playlist;
            sessionStorage.setItem('lastPlaylist', JSON.stringify(status.playlist));
            renderPlaylist(currentPlaylistItems);
        }

        updateStatus(status);
        rendererFailureCount = 0;
    } catch (err) {
        console.error(`Status fetch error for ${selectedRendererUdn}:`, err);
        if (selectedRendererUdn !== BROWSER_PLAYER_UDN) {
            rendererFailureCount++;
            if (rendererFailureCount >= 3) {
                setRendererOffline(true, 'fetchStatus');
            }
        }
    }
}

function updateStatus(status) {
    const now = Date.now();
    const isLocked = (now - lastTransportActionTime) < 3000; // 3 second lockout

    const trackChanged = (status.trackId != null && currentTrackId != null) ?
        String(status.trackId) !== String(currentTrackId) :
        status.trackId !== currentTrackId;
    const transportChanged = status.transportState !== currentTransportState;

    // Stop After Track: if a track change is detected while armed, stop immediately
    if (stopAfterTrack && trackChanged && status.trackId != null && currentTrackId != null) {
        stopAfterTrack = false;
        updateStopAfterTrackButton();
        transportAction('stop');
        return;
    }

    if (!isLocked && (trackChanged || transportChanged)) {
        currentTrackId = status.trackId;
        currentTransportState = status.transportState;
        renderPlaylist(currentPlaylistItems);

        // Update screensaver if in Music mode
        if (slideshow && slideshow.isActive && slideshow.mode === 'nowPlaying') {
            slideshow.next();
        }

        // Refresh now-playing label in slideshow (all modes)
        if (slideshow && slideshow.isActive) {
            slideshow.refreshNowPlayingLabel();
        }

        // Report play stats if playing a new track
        if (currentTransportState === 'Playing' && currentTrackId != null) {
            const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);
            if (currentTrack) {
                const trackKey = `${currentTrack.title} - ${currentTrack.artist || 'Unknown Artist'}`.trim();
                if (trackKey !== lastReportedTrackKey) {
                    lastReportedTrackKey = trackKey;
                    fetch('/api/stats/track-played', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            title: currentTrack.title,
                            artist: currentTrack.artist,
                            album: currentTrack.album,
                            serverUdn: selectedServerUdn,
                            playerUdn: selectedRendererUdn
                        })
                    }).catch(e => console.warn('Failed to report play stats:', e));
                }
            }
        }
    }

    // Handle Transport Status (Errors)
    if (status.transportStatus && status.transportStatus !== 'OK' && status.transportStatus !== 'ERROR_OCCURRED') {
        const s = status.transportStatus;
        // Known Sonos non-OK statuses that represent failures
        const errorConditions = [
            'ERROR', 'FAILED', 'NOT_FOUND', 'UNSUPPORTED', 'INVALID',
            'DENIED', 'FORBIDDEN', 'ILLEGAL', 'EXPIRED'
        ];

        if (errorConditions.some(cond => s.includes(cond))) {
            console.warn(`[DEBUG] Transport Error Status: ${s}`);
            showToast(`Device Status: ${s.replace(/_/g, ' ')}`);
        }
    }

    /* 
    // Suppressed technical error messages per user request
    if (status.error) {
        console.warn(`[DEBUG] Suppressed Renderer Error Toast: ${status.error}`);
    }
    */

    // Update position only if it differs by more than 2 second, or track/transport changed
    if (status.relTime !== undefined) {
        const diff = Math.abs(status.relTime - currentPositionSeconds);
        if (diff > 2 || trackChanged || transportChanged) {
            lastStatusPositionSeconds = status.relTime;
            lastStatusFetchTime = Date.now();
            currentPositionSeconds = status.relTime;
        }
    }

    // Duration handling: use status duration if valid, otherwise fallback to playlist metadata
    let newDuration = status.duration || 0;

    if (newDuration <= 0 && currentTrackId != null) {
        // Fallback: Try to find duration in the already loaded playlist items
        const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);
        if (currentTrack && currentTrack.duration) {
            newDuration = formatToSeconds(currentTrack.duration);
            console.log(`[DEBUG] Found fallback duration: ${newDuration}s for track ${currentTrackId}`);
        }
    } else if (newDuration > 0) {
        //        console.log(`[DEBUG] Device reported duration: ${newDuration}s`);
    }

    durationSeconds = newDuration;
    //    lastStatusFetchTime = Date.now();

    // Update Now Playing labels and fetch artwork
    if (currentTrackId != null) {
        const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);
        if (currentTrack) {
            updateCardNowPlaying();
            // Fetch artwork if track changed or query differs
            const query = `${currentTrack.artist || ''} ${currentTrack.album || ''}`.trim();
            const safeUdn = selectedRendererUdn ? selectedRendererUdn.replace(/:/g, '-') : '';
            const artContainer = safeUdn ? document.getElementById(`player-art-container-${safeUdn}`) : null;
            const isArtVisible = artContainer && artContainer.classList.contains('visible');

            // Only fetch if (query changed and hasn't failed before) OR we have a direct url
            if ((query && query !== currentArtworkQuery && !failedArtworkQueries.has(query)) || (currentTrack.albumArtUrl && currentTrack.albumArtUrl !== currentArtworkUrl)) {
                updatePlayerArtwork(currentTrack.artist, currentTrack.album, currentTrack.uri, currentTrack.albumArtUrl);
            }

            fetchLyricsForTrack(currentTrack);
        } else {
            updateCardNowPlaying();
        }
    } else {
        updateCardNowPlaying();
        currentArtworkQuery = '';
        currentArtworkUrl = '';
        hideAllPlayerArt();
        clearLyrics();
    }

    updatePositionUI();
    syncLocalPlayback(status);

    // Update volume UI from status poll to save requests
    if (status.volume !== undefined && status.volume !== null) {
        const slider = document.getElementById('volume-slider');
        const ssSlider = document.getElementById('ss-volume-slider');
        const valueSpan = document.getElementById('volume-value');
        if (slider && document.activeElement !== slider) slider.value = status.volume;
        if (ssSlider && document.activeElement !== ssSlider) ssSlider.value = status.volume;
        if (valueSpan) valueSpan.textContent = `${status.volume}%`;
        // Not straight after a change here: the poll may have left before the new volume was sent
        if (Date.now() - lastVolumeChangeAt > 2000) applyBrowserPlayerVolume(status.volume);
    }
}

function syncLocalPlayback(status) {
    if (selectedRendererUdn !== BROWSER_PLAYER_UDN || standaloneVideoOpen) {
        return;
    }

    const video = document.getElementById('video-player');
    if (!video) return;

    if (status.trackId == null) {
        if (video.src && video.getAttribute('data-is-local-player') === 'true') {
            video.pause();
            video.src = "";
            video.removeAttribute('data-track-id');
            video.removeAttribute('data-is-local-player');
        }
        return;
    }

    const currentTrack = currentPlaylistItems.find(item => item.id == status.trackId);
    if (!currentTrack) return;

    const isVideo = (currentTrack.protocolInfo && currentTrack.protocolInfo.includes('video/')) ||
        (currentTrack.class && currentTrack.class.includes('videoItem'));

    // Check if we need to load or change track (a stopped one isn't loaded until it's played)
    if (status.transportState !== 'Stopped' && video.getAttribute('data-track-id') != status.trackId) {
        console.log(`[LOCAL PLAYER] Loading: ${currentTrack.title}`);
        // If the URI has a loopback host (server couldn't detect its LAN IP), rewrite it
        // to the current page's host so the browser can always reach it.
        const resolvedUri = (() => {
            try {
                const u = new URL(currentTrack.uri);
                if (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1') {
                    u.host = window.location.host;
                    return u.toString();
                }
            } catch (e) {}
            return currentTrack.uri;
        })();
        video.src = mediaUrl(isVideo ? browserPlayableVideoUrl(resolvedUri) : resolvedUri);
        if (status.relTime > 0) video.currentTime = status.relTime; // resume where it was left
        video.setAttribute('data-track-id', status.trackId);
        video.setAttribute('data-is-local-player', 'true');
        // The Browser player's own volume (the main slider), not the one for videos opened on their own
        const mainSlider = document.getElementById('volume-slider');
        applyBrowserPlayerVolume(status.volume ?? mainSlider?.value);

        if (isVideo) {
            document.getElementById('video-modal').style.display = 'flex';
            document.getElementById('video-modal-title').textContent = currentTrack.title;
            // Same explicit volume control as openVideoModal — native controls often hide it on tablets.
            const volumeGroup = document.getElementById('video-modal-volume');
            if (volumeGroup) volumeGroup.style.display = '';
            syncLocalVideoVolumeUI();
        }

        if (status.transportState === 'Playing') {
            video.play().catch(e => console.warn("Local autoplay failed:", e));
        }
    }

    // Sync state
    if (status.transportState === 'Playing') {
        if (video.paused) video.play().catch(e => console.warn("Local play failed:", e));

        // Sync time if significantly off (Master-Slave logic: Server is Master for Slaves)
        const timeDiff = Math.abs(video.currentTime - (status.relTime || 0));
        if (timeDiff > 5) {
            video.currentTime = status.relTime || 0;
        }
    } else if (status.transportState === 'Paused') {
        if (!video.paused) video.pause();
    } else if (status.transportState === 'Stopped') {
        if (video.src && video.getAttribute('data-is-local-player') === 'true') {
            video.pause();
            video.src = "";
            video.removeAttribute('data-track-id');
            video.removeAttribute('data-is-local-player');
            document.getElementById('video-modal').style.display = 'none';
        }
    }
}

// Local player event listeners
document.addEventListener('DOMContentLoaded', () => {
    const video = document.getElementById('video-player');
    if (video) {
        video.addEventListener('timeupdate', () => {
            if (selectedRendererUdn === BROWSER_PLAYER_UDN && currentTransportState === 'Playing' && !standaloneVideoOpen) {
                const now = Date.now();
                if (!window._lastLocalTimeUpdate || now - window._lastLocalTimeUpdate > 2000) {
                    window._lastLocalTimeUpdate = now;
                    const pos = Math.floor(video.currentTime);
                    fetch(`/api/playlist/${encodeURIComponent(BROWSER_PLAYER_UDN)}/seek-time/${pos}`, { method: 'POST' });
                }
            }
        });

        video.addEventListener('ended', () => {
            if (selectedRendererUdn === BROWSER_PLAYER_UDN && !standaloneVideoOpen) {
                // There's no server-side "next" — play the following item ourselves, or stop at the end
                // of the playlist so the server doesn't stay "Playing" (a refresh would replay it).
                const index = currentPlaylistItems.findIndex(item => item.id == currentTrackId);
                const nextItem = index >= 0 ? currentPlaylistItems[index + 1] : null;
                console.log(`[LOCAL PLAYER] Track ended, ${nextItem ? 'jumping to next' : 'end of playlist - stopping'}`);
                if (nextItem) playPlaylistItem(nextItem.id, true, true);
                else transportAction('stop');
            }
        });
    }
});

async function updatePlayerArtwork(artist, album, uri, albumArtUrl) {
    if (!artist && !album && !albumArtUrl && !uri) return;
    const query = `${artist || ''} ${album || ''}`.trim();
    currentArtworkQuery = query;

    // Reset tried-URLs list when the track changes
    if (query !== triedArtworkQueryKey) {
        triedArtworkUrls = [];
        triedArtworkQueryKey = query;
    }

    // If the user manually chose artwork for this track, always use it. For local tracks
    // the album folder's cover is the source of truth, so move an old pick there instead.
    let override = uri && artworkOverrides.get(uri);
    if (override && uri.includes('/local-files/')) {
        try {
            const res = await fetch('/api/art/folder-save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uri, artUrl: override })
            });
            if (res.ok) {
                applyFolderArtSaved(uri, await res.json());
                override = null;
            }
        } catch (e) {
            console.warn('[ART] Moving artwork pick to album folder failed:', e);
        }
    }
    if (override) {
        if (override !== currentArtworkUrl) {
            currentArtworkUrl = override;
            showPlayerArt(override);
            if (slideshow && slideshow.isActive && slideshow.mode === 'nowPlaying') slideshow.next();
        }
        return;
    }

    // Try Discogs / DB cache first (higher quality than DLNA thumbnails)
    if (artist || album || uri) {
        try {
            const res = await fetch(`/api/art/search?artist=${encodeURIComponent(artist || '')}&album=${encodeURIComponent(album || '')}&uri=${encodeURIComponent(uri || '')}`);
            if (res.ok) {
                const data = await res.json();
                currentArtworkUrl = data.url;
                if (!triedArtworkUrls.includes(data.url)) triedArtworkUrls.push(data.url);
                showPlayerArt(data.url);
                if (slideshow && slideshow.isActive && slideshow.mode === 'nowPlaying') slideshow.next();
                return;
            }
        } catch (e) {
            console.warn('[ART] Discogs search failed, trying DLNA art fallback:', e);
        }
    }

    // Fall back to DLNA-provided art if Discogs had nothing
    if (albumArtUrl) {
        currentArtworkUrl = albumArtUrl;
        if (!triedArtworkUrls.includes(albumArtUrl)) triedArtworkUrls.push(albumArtUrl);
        showPlayerArt(albumArtUrl);
        if (slideshow && slideshow.isActive && slideshow.mode === 'nowPlaying') slideshow.next();
        return;
    }

    // Nothing worked
    console.warn('[ART] No artwork found, will not retry this query');
    failedArtworkQueries.add(query);
    currentArtworkUrl = '/no-artwork.svg';
    showPlayerArt('/no-artwork.svg');
}

async function loadDiscogsToken() {
    try {
        const res = await fetch('/api/settings/discogs');
        if (res.ok) {
            const data = await res.json();
            const tokenInput = document.getElementById('discogs-token-input');
            if (tokenInput) {
                tokenInput.value = data.maskedToken || '';
                tokenInput.dataset.loaded = '1';
            }
        }
    } catch (e) {
        console.warn('Failed to load Discogs token status:', e);
    }
}

async function saveDiscogsToken() {
    const tokenInput = document.getElementById('discogs-token-input');
    if (!tokenInput) return;
    const token = tokenInput.value.trim();
    // If the value is the masked placeholder loaded from the server, nothing changed
    if (token.includes('****')) return;

    try {
        const response = await fetch('/api/settings/discogs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token })
        });

        if (response.ok) {
            showToast(token ? 'Discogs token saved' : 'Discogs token removed', 'success', 2000);
            // Reload masked value so field reflects current state
            await loadDiscogsToken();
        } else {
            throw new Error('Failed to save token');
        }
    } catch (err) {
        console.error('Save settings error:', err);
        showToast('Failed to save settings to server');
    }
}

async function loadAcoustidKey() {
    try {
        const res = await fetch('/api/settings/acoustid');
        if (res.ok) {
            const data = await res.json();
            const keyInput = document.getElementById('acoustid-key-input');
            if (keyInput) {
                keyInput.value = data.maskedKey || '';
                keyInput.dataset.loaded = '1';
            }
        }
    } catch (e) {
        console.warn('Failed to load AcoustID key status:', e);
    }
}

async function saveAcoustidKey() {
    const keyInput = document.getElementById('acoustid-key-input');
    if (!keyInput) return;
    const key = keyInput.value.trim();
    // The masked placeholder loaded from the server means nothing changed
    if (key.includes('****')) return;

    try {
        const response = await fetch('/api/settings/acoustid', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        });

        if (response.ok) {
            showToast(key ? 'AcoustID key saved' : 'AcoustID key removed', 'success', 2000);
            await loadAcoustidKey();
        } else {
            throw new Error('Failed to save key');
        }
    } catch (err) {
        console.error('Save settings error:', err);
        showToast('Failed to save settings to server');
    }
}

async function loadYoutubeKey() {
    try {
        const res = await fetch('/api/settings/youtube');
        if (res.ok) {
            const data = await res.json();
            const keyInput = document.getElementById('youtube-key-input');
            if (keyInput) {
                keyInput.value = data.maskedKey || '';
                keyInput.dataset.loaded = '1';
            }
        }
    } catch (e) {
        console.warn('Failed to load YouTube key status:', e);
    }
}

async function saveYoutubeKey() {
    const keyInput = document.getElementById('youtube-key-input');
    if (!keyInput) return;
    const key = keyInput.value.trim();
    // The masked placeholder loaded from the server means nothing changed
    if (key.includes('****')) return;

    try {
        const response = await fetch('/api/settings/youtube', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        });

        if (response.ok) {
            showToast(key ? 'YouTube key saved' : 'YouTube key removed', 'success', 2000);
            await loadYoutubeKey();
        } else {
            throw new Error('Failed to save key');
        }
    } catch (err) {
        console.error('Save settings error:', err);
        showToast('Failed to save settings to server');
    }
}

async function loadUsdaKey() {
    try {
        const res = await fetch('/api/settings/usda');
        if (res.ok) {
            const data = await res.json();
            const keyInput = document.getElementById('usda-key-input');
            if (keyInput) {
                keyInput.value = data.maskedKey || '';
                keyInput.dataset.loaded = '1';
            }
        }
    } catch (e) {
        console.warn('Failed to load USDA key status:', e);
    }
}

async function saveUsdaKey() {
    const keyInput = document.getElementById('usda-key-input');
    if (!keyInput) return;
    const key = keyInput.value.trim();
    // The masked placeholder loaded from the server means nothing changed
    if (key.includes('****')) return;

    try {
        const response = await fetch('/api/settings/usda', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        });

        if (response.ok) {
            showToast(key ? 'USDA key saved' : 'USDA key removed', 'success', 2000);
            await loadUsdaKey();
        } else {
            throw new Error('Failed to save key');
        }
    } catch (err) {
        console.error('Save settings error:', err);
        showToast('Failed to save settings to server');
    }
}

// --- Outgoing mail server (Integrations), used to email the shopping list ---
const EMAIL_FIELDS = { host: 'email-host-input', port: 'email-port-input', security: 'email-security-select', username: 'email-username-input', password: 'email-password-input', from: 'email-from-input' };
const EMAIL_DEFAULT_PORTS = { starttls: 587, ssl: 465, none: 25 };

function emailSettingsFromForm() {
    return Object.fromEntries(Object.entries(EMAIL_FIELDS).map(([k, id]) => [k, document.getElementById(id).value.trim()]));
}

async function loadEmailSettings() {
    try {
        const res = await fetch('/api/settings/email');
        if (!res.ok) return;
        const data = await res.json();
        for (const [k, id] of Object.entries(EMAIL_FIELDS)) {
            const el = document.getElementById(id);
            if (el) el.value = data[k] ?? '';
        }
        setCalendarSettingsStatus('email-settings-status', '');
    } catch (e) {
        console.warn('Failed to load the mail server settings:', e);
    }
}

// Picking a security type moves the port to its usual one, unless a different port was typed
function emailSecurityChanged() {
    const port = document.getElementById('email-port-input');
    const security = document.getElementById('email-security-select').value;
    if (!port.value || Object.values(EMAIL_DEFAULT_PORTS).includes(Number(port.value))) {
        port.value = EMAIL_DEFAULT_PORTS[security];
    }
}

async function saveEmailSettings() {
    try {
        const res = await fetch('/api/settings/email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(emailSettingsFromForm())
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        showToast('Mail server saved', 'success', 2000);
        await loadEmailSettings();
    } catch (err) {
        setCalendarSettingsStatus('email-settings-status', `Couldn't save: ${err.message}`, true);
    }
}

async function testEmailSettings() {
    setCalendarSettingsStatus('email-settings-status', 'Connecting…');
    try {
        const res = await fetch('/api/settings/email/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(emailSettingsFromForm())
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setCalendarSettingsStatus('email-settings-status', 'Connected and logged in. Remember to save.');
    } catch (err) {
        setCalendarSettingsStatus('email-settings-status', `Couldn't connect: ${err.message}`, true);
    }
}

async function loadKeySharing() {
    const box = document.getElementById('key-sharing-allow');
    if (!box) return;
    try {
        box.checked = !!(await (await fetch('/api/settings/key-sharing')).json()).allow;
    } catch (e) { }
}

async function saveKeySharing() {
    const box = document.getElementById('key-sharing-allow');
    try {
        const res = await fetch('/api/settings/key-sharing', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ allow: box.checked })
        });
        if (!res.ok) throw new Error();
        box.checked = !!(await res.json()).allow;
        showToast(box.checked ? 'Other devices can now copy this device\'s keys' : 'Key sharing switched off', 'success', 2500);
    } catch (e) {
        box.checked = !box.checked;
        showToast('Failed to save settings to server');
    }
}

// Other AMMUI installs on the network that keys can be copied from
async function loadKeySources() {
    const select = document.getElementById('key-source-select');
    const btn = document.getElementById('key-import-btn');
    if (!select) return;
    let sources = [];
    try {
        sources = (await (await fetch('/api/settings/key-sources')).json()).devices || [];
    } catch (e) { }
    select.innerHTML = sources.length
        ? sources.map(d => `<option value="${escapeHtml(d.udn)}">${escapeHtml(d.name)}</option>`).join('')
        : '<option value="">No other AMMUI devices found</option>';
    btn.disabled = !sources.length;
}

async function importKeysFromDevice() {
    const select = document.getElementById('key-source-select');
    const btn = document.getElementById('key-import-btn');
    if (!select.value) return;
    const name = select.options[select.selectedIndex].textContent;
    if (!confirm(`Copy the API keys from ${name}? Keys it has will replace the ones on this device.`)) return;
    btn.disabled = true;
    try {
        const res = await fetch('/api/settings/import-keys', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ udn: select.value })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to get keys');
        const labels = { discogsToken: 'Discogs', acoustidKey: 'AcoustID', youtubeApiKey: 'YouTube', usdaApiKey: 'USDA', s3: 'S3', tplinkAccount: 'TP-Link login', glowAccount: 'Bright login', fuelFinderAccount: 'Fuel Finder login' };
        showToast(data.imported.length
            ? `Copied ${data.imported.map(k => labels[k]).join(', ')} from ${data.source}`
            : `${data.source} has no keys set`, data.imported.length ? 'success' : 'info', 3000);
        if (data.s3Verified === false) showToast(`The S3 details from ${data.source} were copied but the connection test failed here`, 'error');
        await Promise.all([loadDiscogsToken(), loadAcoustidKey(), loadYoutubeKey(), loadUsdaKey(), loadFuelFinderAccount(), loadGoogleHealthClient(), loadEmailSettings(), fetchS3Settings(), loadConfiguredTabs()]);
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        btn.disabled = !select.value;
    }
}

function showPlayerArt(url) {
    if (!selectedRendererUdn) return;
    const safeUdn = selectedRendererUdn.replace(/:/g, '-');
    const containers = [
        document.getElementById(`player-art-container-${safeUdn}`)
    ];
    const imgs = [
        document.getElementById(`player-art-${safeUdn}`)
    ];

    console.log(`[ART] Loading artwork: ${url}`);
    const onLoaded = (container) => {
        if (container) container.classList.add('visible');
        updateCardNowPlaying();
    };

    imgs.forEach((img, idx) => {
        if (!img) return;
        img.onload = () => onLoaded(containers[idx]);
        img.onerror = () => {
            console.error(`[ART] Failed to load image element ${idx}: ${url}`);
            if (url !== '/no-artwork.svg') {
                img.onload = () => onLoaded(containers[idx]);
                img.onerror = () => { if (containers[idx]) containers[idx].classList.remove('visible'); };
                img.src = '/no-artwork.svg';
            } else {
                if (containers[idx]) containers[idx].classList.remove('visible');
            }
        };
        img.src = mediaUrl(url);
    });

    // Directly sync the card UI
    updateCardNowPlaying();
}

function hideAllPlayerArt() {
    document.querySelectorAll('.player-artwork-container').forEach(el => {
        el.classList.remove('visible');
        const img = el.querySelector('img');
        if (img) img.src = '';
    });
    // Explicitly hide global container too
    const globalContainer = document.getElementById('global-player-art-container');
    if (globalContainer) globalContainer.classList.remove('visible');
    currentArtworkUrl = '';
    updateCardNowPlaying();
}

// Custom artwork modal removed in favor of Screensaver Music Mode

// Local library videos are played through the server's /api/video/playable, which hands
// back the original file when the browser can decode it and an H.264 transcode when it
// can't (e.g. HEVC phone videos, which otherwise play as sound over a black picture).
// On an https:// page the browser won't load plain http:// media, and DLNA servers only speak
// http. Our own library files are served by this app on both, so they load same-origin; anything
// else streams through the server.
function mediaUrl(url) {
    if (!url || window.location.protocol !== 'https:' || !/^http:\/\//i.test(url)) return url;
    try {
        const u = new URL(url);
        const isThisServer = u.hostname === window.location.hostname || ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
        // (and peer link servers' files, which this server streams from them)
        if (isThisServer && (u.pathname.startsWith('/local-files/') || u.pathname.startsWith('/peer-media/'))) return u.pathname + u.search;
    } catch (e) { }
    return `/api/media-proxy?url=${encodeURIComponent(url)}`;
}

function browserPlayableVideoUrl(uri) {
    return uri && uri.includes('/local-files/') ? `/api/video/playable?uri=${encodeURIComponent(uri)}` : uri;
}

// The video box and the Browser player share one <video> element. While a video opened on its own
// (YouTube, or a file played here) has it, the Browser player's status poll must leave it alone:
// otherwise the poll loads the playlist's track over the video, or stops it and hides the box.
let standaloneVideoOpen = false;

function claimVideoForStandalone() {
    standaloneVideoOpen = true;
    const video = document.getElementById('video-player');
    if (video) {
        video.removeAttribute('data-track-id');
        video.removeAttribute('data-is-local-player');
    }
}

// Something is about to play on the Browser player, so give it the <video> element back.
function releaseVideoToBrowserPlayer() {
    if (standaloneVideoOpen && selectedRendererUdn === BROWSER_PLAYER_UDN) closeVideoModal();
}

function openVideoModal(url, title = 'Video Player') {
    if (!url) return;
    url = browserPlayableVideoUrl(url);
    const modal = document.getElementById('video-modal');
    const video = document.getElementById('video-player');
    const iframe = document.getElementById('youtube-player');
    const titleEl = document.getElementById('video-modal-title');
    const ytLink = document.getElementById('video-modal-yt-link');

    if (modal && video) {
        console.log(`[VIDEO] Playing locally: ${url}`);
        claimVideoForStandalone();
        // This replaces whatever the Browser player was playing, so pause it on the server too
        if (selectedRendererUdn === BROWSER_PLAYER_UDN && currentTransportState === 'Playing') transportAction('pause');
        if (titleEl) titleEl.textContent = title;
        if (ytLink) ytLink.style.display = 'none';

        if (iframe) { iframe.src = ''; iframe.style.display = 'none'; }
        video.style.display = '';
        video.src = mediaUrl(url);
        video.volume = localVideoVolume;
        video.onended = closeVideoModal;
        // A file whose video codec the browser can't decode (e.g. HEVC/AV1) still plays
        // its audio, just over a black picture — say so rather than leaving it a mystery.
        video.onloadeddata = () => {
            if (video.videoWidth === 0 && video.videoHeight === 0) {
                console.warn(`[VIDEO] No decodable picture in ${url} — unsupported video codec?`);
                showToast("This browser can't decode this video's picture (unsupported codec), so only the sound will play.", 'error', 6000);
            }
        };
        modal.style.display = 'flex';
        video.play().catch(err => {
            console.warn('[VIDEO] Auto-play failed:', err);
        });

        // Local playback (including a yt-dlp-streamed video) has no built-in volume UI
        // on some devices (tablets in particular often hide it from native controls),
        // and can come in a lot louder than expected — so give it an explicit control.
        const volumeGroup = document.getElementById('video-modal-volume');
        if (volumeGroup) volumeGroup.style.display = '';
        syncLocalVideoVolumeUI();

        const seekGroup = document.getElementById('video-modal-seek');
        if (seekGroup) seekGroup.style.display = '';
        setupVideoSeekBar(video);
    }
}

function formatVideoTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    const s = Math.floor(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

// The slider works in 0–1000 steps of the duration. While the thumb is held we stop
// following timeupdate (so it doesn't fight the drag) and only seek on release, which
// avoids hammering the server with a range request per pixel of movement.
function setupVideoSeekBar(video) {
    const slider = document.getElementById('video-modal-seek-slider');
    const cur = document.getElementById('video-modal-time-current');
    const tot = document.getElementById('video-modal-time-total');
    if (!slider || !cur || !tot) return;

    let dragging = false;
    const seekable = () => isFinite(video.duration) && video.duration > 0;

    const refresh = () => {
        const ok = seekable();
        slider.disabled = !ok;
        tot.textContent = ok ? formatVideoTime(video.duration) : '--:--';
        if (!dragging) {
            cur.textContent = formatVideoTime(video.currentTime);
            slider.value = ok ? Math.round((video.currentTime / video.duration) * 1000) : 0;
        }
    };

    video.ontimeupdate = refresh;
    video.onloadedmetadata = refresh;
    video.ondurationchange = refresh;
    video.onemptied = refresh;

    slider.oninput = () => {
        dragging = true;
        if (seekable()) cur.textContent = formatVideoTime((slider.value / 1000) * video.duration);
    };
    slider.onchange = () => {
        if (seekable()) video.currentTime = (slider.value / 1000) * video.duration;
        dragging = false;
    };

    refresh();
}

async function handleVideoClick(uri, title, artist, album, duration, protocolInfo, index) {
    if (!selectedRendererUdn) {
        console.log(`[VIDEO] No player selected. Playing locally.`);
        openVideoModal(uri, title);
        return;
    }

    try {
        console.log(`[VIDEO] Attempting to cast to player...`);
        // We try to play it on the remote device first.
        // We do a manual clear + insert sequence so we can swallow errors specifically for the cast attempt

        await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/clear`, { method: 'POST' });
        const insRes = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/insert`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri, title, artist, album, duration, protocolInfo })
        });

        if (!insRes.ok) throw new Error('Player insertion failed');
        const insData = await insRes.json();

        // Final play command
        const playRes = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/seek/${insData.newId}`, {
            method: 'POST'
        });

        if (!playRes.ok) throw new Error('Player play command failed');

        console.log(`[VIDEO] Cast successful.`);
        // Optimistic UI Update
        lastTransportActionTime = Date.now();
        currentTrackId = insData.newId;
        currentTransportState = 'Playing';
        updateTransportControls();
        updateDocumentTitle();

        showToast(`Casting video: ${title}`, 'success', 3000);
        setTimeout(fetchStatus, 800);
        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.warn(`[VIDEO] Casting failed or not supported by player: ${err.message}. Falling back to local playback.`);
        // Fallback to local UI player
        openVideoModal(uri, title);
    }
}

// userClosed is true only from the ✕ button (onended passes an Event, hence the strict check).
function closeVideoModal(userClosed) {
    const modal = document.getElementById('video-modal');
    const video = document.getElementById('video-player');
    // The Browser player's play state lives on the server, so closing the video must stop it
    // there too — otherwise the next status poll or a page refresh starts it playing again.
    if (userClosed === true && video && video.getAttribute('data-is-local-player') === 'true' &&
        selectedRendererUdn === BROWSER_PLAYER_UDN) {
        video.removeAttribute('data-track-id');
        video.removeAttribute('data-is-local-player');
        transportAction('stop');
    }
    const iframe = document.getElementById('youtube-player');
    const ytLink = document.getElementById('video-modal-yt-link');
    const volumeGroup = document.getElementById('video-modal-volume');
    standaloneVideoOpen = false;
    if (modal) {
        modal.style.display = 'none';
        if (video) {
            // These belong to the video being closed, not to whatever the element plays next
            video.onended = video.onloadeddata = video.onerror = null;
            video.pause();
            video.src = "";
            video.style.display = '';
        }
        if (iframe) {
            iframe.src = ''; // clears the src so the embedded video actually stops
            iframe.style.display = 'none';
        }
        if (ytLink) ytLink.style.display = 'none';
        if (volumeGroup) volumeGroup.style.display = 'none';
        const seekGroup = document.getElementById('video-modal-seek');
        if (seekGroup) seekGroup.style.display = 'none';
    }
}

// Reflects video.volume/muted onto the slider and mute icon — called whenever local
// playback starts, so the control always matches what's actually about to play.
function syncLocalVideoVolumeUI() {
    const video = document.getElementById('video-player');
    const slider = document.getElementById('video-modal-volume-slider');
    if (!video || !slider) return;
    slider.value = video.muted ? 0 : Math.round(video.volume * 100);
    updateLocalVideoVolumeIcon(video.muted || video.volume === 0);
}

function setLocalVideoVolume(value) {
    const video = document.getElementById('video-player');
    if (!video) return;
    const volume = Math.max(0, Math.min(100, parseInt(value, 10) || 0)) / 100;
    video.muted = false;
    video.volume = volume;
    // Playing as the Browser player: this is that player's volume, so the main slider follows
    if (selectedRendererUdn === BROWSER_PLAYER_UDN && video.getAttribute('data-is-local-player') === 'true') {
        updateVolume(Math.round(volume * 100));
        updateLocalVideoVolumeIcon(volume === 0);
        return;
    }
    localVideoVolume = volume;
    localStorage.setItem('localVideoVolume', String(volume));
    updateLocalVideoVolumeIcon(volume === 0);
}

function toggleLocalVideoMute() {
    const video = document.getElementById('video-player');
    const slider = document.getElementById('video-modal-volume-slider');
    if (!video) return;
    video.muted = !video.muted;
    if (slider) slider.value = video.muted ? 0 : Math.round(video.volume * 100);
    updateLocalVideoVolumeIcon(video.muted);
}

function updateLocalVideoVolumeIcon(isMuted) {
    const icon = document.getElementById('video-modal-volume-icon');
    const btn = document.getElementById('video-modal-mute-btn');
    if (!icon) return;
    // Swap the two "sound wave" paths out entirely when muted, rather than just hiding
    // them, so screen readers/the title attribute stay in sync with what's shown.
    icon.innerHTML = isMuted
        ? '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>'
        : '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>';
    if (btn) btn.title = isMuted ? 'Unmute' : 'Mute';
}

// updateModalTrackInfo removed


// Helper to convert HH:MM:SS to seconds on the client side
function formatToSeconds(time) {
    if (!time) return 0;
    if (typeof time === 'number') return Math.floor(time);
    const parts = time.split(':');
    if (parts.length === 3) {
        return parseInt(parts[0], 10) * 3600 + parseInt(parts[1], 10) * 60 + parseInt(parts[2], 10);
    } else if (parts.length === 2) {
        return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    }
    return parseInt(time, 10) || 0;
}

function formatTime(seconds) {
    if (isNaN(seconds) || seconds < 0) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
        return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m}:${s.toString().padStart(2, '0')}`;
}

function updatePositionUI() {
    const posCurrent = document.getElementById('pos-current');
    const posDuration = document.getElementById('pos-duration');
    const posSlider = document.getElementById('position-slider');

    if (posCurrent) posCurrent.textContent = formatTime(currentPositionSeconds);
    if (posDuration) posDuration.textContent = formatTime(durationSeconds);

    if (posSlider && !isUserDraggingSlider) {
        if (durationSeconds > 0) {
            posSlider.max = durationSeconds;
            posSlider.value = currentPositionSeconds;
            posSlider.disabled = false;
        } else {
            posSlider.max = 100;
            posSlider.value = 0;
            posSlider.disabled = true;
        }
    }
}

async function seekTo(seconds) {
    if (!selectedRendererUdn || durationSeconds <= 0) return;

    isUserDraggingSlider = false; // Release lock
    const targetSeconds = parseFloat(seconds);

    // Optimistically update local state
    currentPositionSeconds = targetSeconds;
    lastStatusPositionSeconds = targetSeconds;
    lastStatusFetchTime = Date.now();
    updatePositionUI();

    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/seek-time/${Math.floor(targetSeconds)}`, {
            method: 'POST'
        });
        if (!response.ok) throw new Error('Seek failed');

        // After seek, force a status refresh after a short delay
        setTimeout(fetchStatus, 1000);
    } catch (err) {
        console.error('Seek error:', err);
        showToast(`Seek Error: ${err.message}`);
    }
}

function updatePositionDisplay(seconds) {
    isUserDraggingSlider = true;
    const posCurrent = document.getElementById('pos-current');
    if (posCurrent) {
        posCurrent.textContent = formatTime(parseFloat(seconds));
    }
}

setInterval(() => {
    if (isPageVisible && !isUserDraggingSlider && lastStatusFetchTime > 0) {
        if (currentTransportState === 'Playing') {
            const now = Date.now();
            const elapsed = (now - lastStatusFetchTime) / 1000;
            let currentPos = lastStatusPositionSeconds + elapsed;

            // If stopAfterTrack is armed, aggressively poll the device status near the end
            // of the track. This lets the hardware naturally finish the current track,
            // and allows us to catch the transition and stop it within 500ms.
            if (stopAfterTrack && durationSeconds > 0 && (durationSeconds - currentPos <= 10)) {
                if (!window.lastAggressivePoll || Date.now() - window.lastAggressivePoll > 500) {
                    window.lastAggressivePoll = Date.now();
                    fetchStatus();
                }
            }

            if (durationSeconds > 0 && currentPos > durationSeconds) {
                currentPos = durationSeconds;
            }

            currentPositionSeconds = currentPos;
        } else {
            currentPositionSeconds = lastStatusPositionSeconds;
        }
        updatePositionUI();
        updateLyricsHighlight(currentPositionSeconds);
    }
}, 250);

function renderPlaylist(items) {
    currentPlaylistItems = items;
    playlistCount.textContent = items.length;

    if (items.length === 0) {
        playlistItems.innerHTML = '<div class="empty-state">Playlist is empty</div>';
        updateTransportControls();
        return;
    }

    const esc = (s) => (s || '').toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    playlistItems.innerHTML = items.map((item, index) => {
        // Track is highlighted if it's the current track AND the transport is moving (or paused)
        const isCurrent = currentTrackId != null && item.id != null && currentTrackId == item.id;
        const isHighlightActive = isCurrent && currentTransportState !== 'Stopped';

        let icon = '';
        if (isCurrent) {
            if (currentTransportState === 'Playing') {
                icon = `
                    <div class="playing-icon">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M8 5v14l11-7z"></path>
                        </svg>
                    </div>`;
            } else if (currentTransportState === 'Paused') {
                icon = `
                    <div class="playing-icon" style="animation: none; opacity: 0.7;">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"></path>
                        </svg>
                    </div>`;
            }
        }

        return `
            <div class="playlist-item ${isHighlightActive ? 'playing' : ''}" onclick="playPlaylistItem('${esc(item.id)}')">
                <div class="item-index">${index + 1}</div>
                <div class="item-status">${icon}</div>
                <div class="item-info">
                    <div class="item-title">${esc(item.title) || 'Unknown Title'}</div>
                    <div class="item-artist">${esc(item.artist) || ''}</div>
                </div>
                <div class="item-actions">
                    <button class="btn-control ghost info-btn${detectFolderMismatch(item) ? ' info-btn-conflict' : ''}" onclick="event.stopPropagation(); showFileInfoFromPlaylist('${esc(item.id)}')" title="View file information">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <circle cx="12" cy="12" r="10"></circle>
                            <path d="M12 16v-4"></path>
                            <path d="M12 8h.01"></path>
                        </svg>
                    </button>
                    <button class="btn-control delete-btn" onclick="event.stopPropagation(); deleteTrackFromPlaylist('${esc(item.id)}')" title="Remove from playlist">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M18 6L6 18M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>
            </div>
        `;
    }).join('');

    updateTransportControls();
    updateDocumentTitle();

    // Scroll currently playing track into view
    scrollToCurrentTrack();
}

function scrollToCurrentTrack() {
    // On mobile, only scroll if the player column is currently active
    if (window.innerWidth <= 800) {
        const playerCol = document.querySelector('.player-column');
        if (!playerCol || !playerCol.classList.contains('active')) return;
    }

    // Find the currently playing item
    const playingItem = playlistItems.querySelector('.playlist-item.playing');
    if (playingItem) {
        // Use setTimeout to ensure DOM is fully rendered
        setTimeout(() => {
            playingItem.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
                inline: 'nearest'
            });
        }, 100);
    }
}

async function deleteTrackFromPlaylist(id) {
    if (!selectedRendererUdn) return;

    // Visual feedback (optional, but good for UX)
    console.log('Attempting to delete track:', id);

    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/delete/${encodeURIComponent(id)}`, {
            method: 'POST'
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || 'Failed to delete track');
        }

        await fetchPlaylist(selectedRendererUdn);
    } catch (err) {
        console.error('Delete track error:', err);
        showToast(`Failed to delete track: ${err.message}`);
    }
}

function updateDocumentTitle() {
    const defaultTitle = `${currentDeviceName}`;

    if (!currentPlaylistItems || currentPlaylistItems.length === 0) {
        document.title = defaultTitle;
        return;
    }

    const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);

    // Only show track info if something is playing or paused (and we have a valid track)
    if (currentTrack && (currentTransportState === 'Playing' || currentTransportState === 'Paused')) {
        let titleText = currentTrack.title || 'Unknown Title';
        if (currentTrack.artist) {
            titleText += ` - ${currentTrack.artist}`;
        }

        // Add a play/pause indicator
        const stateIcon = currentTransportState === 'Playing' ? '▶' : '❘❘';
        document.title = `${stateIcon} ${titleText}`;
    } else {
        document.title = defaultTitle;
    }
}

function updateTransportControls() {
    const btnPlay = document.getElementById('btn-play');
    const btnPause = document.getElementById('btn-pause');
    const btnStop = document.getElementById('btn-stop');
    const btnClear = document.getElementById('btn-clear');

    if (!btnPlay) return;

    const isPlaylistEmpty = currentPlaylistItems.length === 0;
    const isPlaying = currentTransportState === 'Playing';
    const isPaused = currentTransportState === 'Paused';

    // When renderer is offline, disable all transport AND volume controls
    if (isRendererOffline) {
        btnPlay.classList.add('disabled');
        btnPause.classList.add('disabled');
        btnStop.classList.add('disabled');
        btnClear.classList.add('disabled');

        const volumeSlider = document.getElementById('volume-slider');
        if (volumeSlider) volumeSlider.disabled = true;
        document.querySelectorAll('.btn-volume-step').forEach(b => b.disabled = true);
        const eqBtn = document.getElementById('id-sonos-eq');
        if (eqBtn) eqBtn.disabled = true;

        const ssMusicControls = document.getElementById('ss-music-controls');
        if (ssMusicControls) ssMusicControls.style.display = 'none';
        return;
    }

    // Re-enable volume controls (in case recovering from offline)
    const volumeSlider = document.getElementById('volume-slider');
    if (volumeSlider) volumeSlider.disabled = false;
    document.querySelectorAll('.btn-volume-step').forEach(b => b.disabled = false);

    // Play: enabled if not empty and not already playing
    if (isPlaylistEmpty || isPlaying) {
        btnPlay.classList.add('disabled');
    } else {
        btnPlay.classList.remove('disabled');
    }

    // Pause: enabled only if playing
    if (isPlaying) {
        btnPause.classList.remove('disabled');
    } else {
        btnPause.classList.add('disabled');
    }

    // Stop: enabled if playing or paused
    if (isPlaying || isPaused) {
        btnStop.classList.remove('disabled');
    } else {
        btnStop.classList.add('disabled');
    }

    // Clear: enabled if playlist not empty
    if (isPlaylistEmpty) {
        btnClear.classList.add('disabled');
    } else {
        btnClear.classList.remove('disabled');
    }

    // Update Screensaver Play/Pause Button
    const ssPlayPauseBar = document.getElementById('btn-ss-playpause-bar');
    const ssSvgPlayBar = document.getElementById('svg-ss-play-bar');
    const ssSvgPauseBar = document.getElementById('svg-ss-pause-bar');
    const ssMusicControls = document.getElementById('ss-music-controls');

    if (ssMusicControls) {
        if (!selectedRendererUdn || isPlaylistEmpty) {
            ssMusicControls.style.display = 'none';
        } else {
            ssMusicControls.style.display = 'flex';
            if (isPlaying) {
                if (ssSvgPlayBar) ssSvgPlayBar.style.display = 'none';
                if (ssSvgPauseBar) ssSvgPauseBar.style.display = 'block';
            } else {
                if (ssSvgPlayBar) ssSvgPlayBar.style.display = 'block';
                if (ssSvgPauseBar) ssSvgPauseBar.style.display = 'none';
            }
        }
    }

    // Sync stop-after-track armed state on the freshly rendered button
    updateStopAfterTrackButton();
}



async function startAirPlayScan() {
    if (isAirPlayScanRunning) return;
    isAirPlayScanRunning = true;

    const indicator = document.getElementById('airplay-status-indicator');
    if (indicator) indicator.classList.add('active');

    try {
        console.log('[AirPlay] Starting automatic discovery...');
        await fetch('/api/airplay/discover', { method: 'POST' });

        // Initial fetch
        await fetchDevices();
        renderManageDevices();

        // Continuous refresh while tab is open
        if (airplayScanInterval) clearInterval(airplayScanInterval);
        airplayScanInterval = setInterval(async () => {
            if (!isAirPlayScanRunning) {
                clearInterval(airplayScanInterval);
                return;
            }
            await fetchDevices();
            renderManageDevices();
        }, 3000); // Efficient polling while viewing
    } catch (err) {
        console.error('Failed to start AirPlay scan:', err);
    }
}

async function stopAirPlayScan() {
    isAirPlayScanRunning = false;
    if (airplayScanInterval) {
        clearInterval(airplayScanInterval);
        airplayScanInterval = null;
    }

    const indicator = document.getElementById('airplay-status-indicator');
    if (indicator) indicator.classList.remove('active');

    try {
        console.log('[AirPlay] Stopping automatic discovery...');
        await fetch('/api/airplay/stop-discovery', { method: 'POST' });
    } catch (err) {
        console.error('Failed to stop AirPlay scan:', err);
    }
}

async function triggerDiscovery(btn) {
    const originalContent = btn ? btn.innerHTML : null;
    if (btn) {
        btn.classList.add('scanning');
        btn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            Seeking...
        `;
    }

    try {
        console.log('Triggering manual SSDP discovery...');
        await fetch('/api/discover', { method: 'POST' });

        // Initial fetch to show immediate results
        await fetchDevices();

        // Sequence of fetches to catch SSDP responses as they come in
        let count = 0;
        const interval = setInterval(async () => {
            count++;
            await fetchDevices();
            if (count >= 5) clearInterval(interval);
        }, 1000);

        if (btn) {
            setTimeout(() => {
                console.log('Manual discovery period ended.');
                btn.classList.remove('scanning');
                btn.innerHTML = originalContent;
            }, 6000);
        }
    } catch (err) {
        console.error('Failed to trigger discovery:', err);
        if (btn) {
            btn.classList.remove('scanning');
            btn.innerHTML = originalContent;
        }
    }
}

function openServerModal() {
    serverModal.style.display = 'flex';
}

function closeServerModal() {
    serverModal.style.display = 'none';
}

function openRendererModal() {
    rendererModal.style.display = 'flex';
}

function handleServerClick() {
    console.log('[DEBUG] Server card clicked');
    if (window.innerWidth <= 1100) {
        switchView('browser');
    }
    openServerModal();
}

function handleRendererClick() {
    console.log('[DEBUG] Renderer card clicked');
    if (window.innerWidth <= 1100) {
        switchView('playlist');
    }
    openRendererModal();
}

function closeRendererModal() {
    rendererModal.style.display = 'none';
}

// ─── Settings ────────────────────────────────────────────────────────────────
// A full view like the other tabs, opened from the logo, with its own tabs down the left: this
// server's settings, the devices, then what used to be in the logo menu (logs, stats, hidden
// photos, about). Each tab can start something when it's shown and stop it when it's left.
let settingsTab = 'general';
let settingsReturnView = null; // the view Settings was opened from, shown again when it's closed

const SETTINGS_TAB_HOOKS = {
    airplay: { enter: () => startAirPlayScan(), leave: () => stopAirPlayScan() },
    slideshow: { enter: () => renderSlideshowFolders() }, // server names may have turned up since
    tools: { enter: () => loadToolsStatus(), leave: () => clearTimeout(toolInstallTimer) },
    startup: { enter: () => loadStartupSettings() },
    filesync: { enter: () => { loadFileSync(); loadIphone(); }, leave: () => clearTimeout(fileSyncTimer) },
    smarthome: { enter: () => loadPlugSettings() },
    peerlink: { enter: () => loadPeerLinkSettings() },
    tags: { enter: () => loadTagSettings() },
    servers: { enter: () => renderManageDevices() },
    players: { enter: () => renderManageDevices() },
    logs: { enter: () => startConsoleLogs(), leave: () => stopConsoleLogs() },
    stats: { enter: () => fetchStats() },
    dbstats: { enter: () => loadDbStats(), leave: () => clearTimeout(dbStatsRefreshTimer) },
    hidden: { enter: () => loadHiddenPhotos(), leave: () => leaveHiddenPhotos() },
    about: { enter: () => loadAboutVersion() },
};

// The running server's version, from its package.json: 1.2.0 is shown as v1.2r0
async function loadAboutVersion() {
    const el = document.getElementById('about-version');
    try {
        const { version } = await (await fetch('/api/updates/check', { cache: 'no-store' })).json();
        el.textContent = `Version ${version.replace(/^(\d+)\.(\d+)\.(\d+)/, 'v$1.$2r$3')}`;
    } catch {
        el.textContent = 'Version unavailable';
    }
}

// From the page itself, so it's safe to ask early (the log hook does, before appView exists)
function settingsTabOpen(tab) {
    const view = document.getElementById('settings-view');
    return !!view && !view.hidden && !!document.getElementById(`settings-${tab}`)?.classList.contains('active');
}

function openSettings(tab) {
    if (!serverSettingsModal) return;
    if (appView !== 'settings') {
        settingsReturnView = appView;
        setAppView('settings');
        loadServerSettingsData();
    }
    switchSettingsTab(tab || settingsTab);
}

function closeSettings() {
    if (appView !== 'settings') return;
    // Back to where Settings was opened from, through its tab so it reloads and restarts its timers
    const back = settingsReturnView && document.querySelector(`#library-mode-tabs .lib-tab[data-mode="${settingsReturnView}"]`);
    if (back && !back.hidden) back.click();
    else if (typeof showMedia === 'function') showMedia();
    else setAppView(null);
}

function toggleSettings() {
    if (appView === 'settings') closeSettings();
    else openSettings();
}

// Called by setAppView whenever Settings stops showing, however that happens (closed, or another tab picked)
function leaveSettings() {
    SETTINGS_TAB_HOOKS[settingsTab]?.leave?.();
    stopS3StatusPolling();
}

// What used to open each dialog now opens its Settings tab
const openServerSettingsModal = () => openSettings();
const openClientSettingsModal = () => openSettings('servers');
const openAboutModal = () => openSettings('about');
const openConsoleModal = () => openSettings('logs');
const openStatsModal = () => openSettings('stats');
const openDbStatsModal = () => openSettings('dbstats');
const openHiddenPhotosModal = () => openSettings('hidden');
const closeServerSettingsModal = closeSettings;
const closeClientSettingsModal = closeSettings;

// Everything the server tabs show, read each time Settings opens
function loadServerSettingsData() {
    loadDiscogsToken();
    loadAcoustidKey();
    loadYoutubeKey();
    loadUsdaKey();
    loadFuelFinderAccount();
    loadGoogleHealthClient();
    loadEmailSettings();
    loadKeySources();
    loadKeySharing();
    if (typeof loadPeerLinkSettings === 'function') loadPeerLinkSettings();
    loadCalendarSettings();
    loadGamePlayerSettings();
    startS3StatusPolling();
    loadLocalStats();
    checkForUpdates();
}

const playTagModal = document.getElementById('play-tag-modal');
const tagSelectionList = document.getElementById('tag-selection-list');

async function openPlayTagModal() {
    if (!playTagModal) return;
    tagSelectionList.innerHTML = '<div class="loading">Loading tags...</div>';
    playTagModal.style.display = 'flex';

    try {
        const response = await fetch('/api/tags?kind=music');
        if (!response.ok) throw new Error('Failed to load tags');
        const data = await response.json();

        if (!data.tags || data.tags.length === 0) {
            tagSelectionList.innerHTML = '<div class="empty-state">No tags found in the library.</div>';
            return;
        }

        tagSelectionList.innerHTML = data.tags.map(tag => `
            <div class="tag-selection-item" onclick="playTag('${tag.replace(/'/g, "\\'")}')">
                ${tag}
            </div>
        `).join('');
    } catch (err) {
        console.error('Error fetching tags:', err);
        tagSelectionList.innerHTML = `<div class="error">Failed to load tags: ${err.message}</div>`;
    }
}

function closePlayTagModal() {
    if (playTagModal) playTagModal.style.display = 'none';
}

function openCastModal(index) {
    pendingCastIndex = index;
    const track = currentBrowserItems[index];
    if (!track) return;

    const titleEl = document.getElementById('cast-track-title');
    if (titleEl) titleEl.textContent = `Set playback to: ${track.title}`;

    if (castModal) {
        updateCastDeviceList();
        castModal.style.display = 'flex';
    }
}

function closeCastModal() {
    if (castModal) castModal.style.display = 'none';
    pendingCastIndex = null;
}

function updateCastDeviceList() {
    if (!modalCastList) return;
    const renderers = currentDevices.filter(d => d.isRenderer && !d.disabledPlayer && !isLocalDisabled(d.udn));

    modalCastList.innerHTML = renderers.map(device => {
        const isSelected = (device.udn === selectedRendererUdn);
        const displayName = getDeviceDisplayName(device);
        const iconHtml = `<div class="modal-device-icon">${getDeviceIcon(device, false, 24)}</div>`;

        return `
            <div class="modal-device-item ${isSelected ? 'selected' : ''}" 
                 onclick="castToDevice('${device.udn}')"
                 id="modal-cast-${device.udn?.replace(/:/g, '-')}">
                <div class="modal-device-item-left">
                    ${iconHtml}
                    <div class="modal-device-info-stack">
                        <div class="modal-device-name">${displayName}</div>
                        <div class="modal-device-protocol">${device.protocol || (device.isAirPlay ? 'AirPlay' : (device.isSonos ? 'Sonos' : 'DLNA'))}</div>
                    </div>
                </div>
                ${isSelected ? '<div class="selected-indicator">Active</div>' : ''}
            </div>
        `;
    }).join('');
}

async function castToDevice(deviceUdn) {
    if (pendingCastIndex === null) return;
    const track = currentBrowserItems[pendingCastIndex];
    if (!track) return;

    // First stop the scan if it's running (user might be in AirPlay tab)
    stopAirPlayScan();

    // Select the device
    rememberRenderer(deviceUdn);
    renderDevices();
    closeCastModal();

    // Play the track
    await playTrack(track.uri, track.title, track.artist, track.album, track.duration, track.protocolInfo, track.albumArtUrl);

    // Close dropdowns
    document.querySelectorAll('.dropdown-menu.active').forEach(d => d.classList.remove('active'));
}

async function playTag(tagName) {
    if (!selectedRendererUdn) {
        showToast('Please select a player first.', 'error');
        return;
    }

    closePlayTagModal();
    showToast(`Playing tracks tagged with "${tagName}"...`, 'info', 3000);

    try {
        const res = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/queue-tag`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tag: tagName })
        });

        if (!res.ok) throw new Error('Failed to play tag');
        const data = await res.json();

        showToast(`Playing ${data.count} tracks for "${tagName}"`, 'success', 3000);
        await fetchPlaylist(selectedRendererUdn);

        if (window.innerWidth <= 1100 && typeof switchView === 'function') {
            switchView('playlist');
        }
    } catch (err) {
        console.error('Error playing tag:', err);
        showToast(`Failed to play tag: ${err.message}`, 'error');
    }
}

// Shows one Settings tab (its button's data-tab names its panel, settings-<tab>), stopping whatever
// the tab being left had running and starting the new one's. btnEl is no longer needed.
function switchSettingsTab(tab, btnEl) {
    tab = String(tab).toLowerCase();
    if (appView !== 'settings') { openSettings(tab); return; }
    if (!document.getElementById(`settings-${tab}`)) tab = 'general';
    if (tab !== settingsTab) SETTINGS_TAB_HOOKS[settingsTab]?.leave?.();
    settingsTab = tab;
    serverSettingsModal.querySelectorAll('.settings-tab').forEach(btn => {
        const on = btn.dataset.tab === tab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    serverSettingsModal.querySelectorAll('.settings-panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === `settings-${tab}`);
    });
    serverSettingsModal.querySelector('.manage-list-container').scrollTop = 0;
    serverSettingsModal.querySelector('.settings-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    SETTINGS_TAB_HOOKS[tab]?.enter?.();
}

// Settings → Tags: every tag with how many files have it, to correct a name or delete it everywhere
let tagSettingsList = [];

async function loadTagSettings() {
    const listEl = document.getElementById('tags-settings-list');
    if (!listEl) return;
    try {
        const data = await (await fetch('/api/tags/usage')).json();
        tagSettingsList = data.tags || [];
        tagPeopleNames = new Set(data.people || []);
        renderTagSettings();
    } catch (err) {
        listEl.innerHTML = '<span class="settings-hint">Could not load the tags.</span>';
    }
}

function renderTagSettings() {
    const listEl = document.getElementById('tags-settings-list');
    if (!listEl) return;
    const find = (document.getElementById('tags-settings-filter')?.value || '').trim().toLowerCase();
    const shown = tagSettingsList.filter(t => !find || t.tag.toLowerCase().includes(find));
    if (!shown.length) {
        listEl.innerHTML = `<span class="settings-hint">${tagSettingsList.length ? 'No tags match.' : 'No tags yet.'}</span>`;
        return;
    }
    const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
    listEl.innerHTML = shown.map(t => {
        const i = tagSettingsList.indexOf(t);
        const person = tagPeopleNames.has(t.tag.toLowerCase());
        const what = [t.music ? plural(t.music, 'track') : '', t.photos ? plural(t.photos, 'photo') : '',
            t.files - t.music - t.photos ? plural(t.files - t.music - t.photos, 'other file') : ''].filter(Boolean).join(', ');
        return `
            <div class="calendar-settings-row tags-settings-row">
                <span class="tags-settings-kind" title="${person ? 'Person' : 'Tag'}">${person ? TAG_PERSON_ICON : '#'}</span>
                <input type="text" class="calendar-name-input" value="${escapeHtml(t.tag)}" maxlength="100"
                    onchange="renameTagEverywhere(${i}, this)" onkeydown="if(event.key==='Enter') this.blur()" title="Rename">
                <span class="calendar-settings-host">${what}</span>
                <button class="btn-control btn-small" onclick="deleteTagEverywhere(${i})" title="Take this tag off every file">Delete</button>
            </div>`;
    }).join('');
}

async function renameTagEverywhere(index, input) {
    const t = tagSettingsList[index];
    const to = input.value.trim();
    if (!t) return;
    if (!to || to === t.tag) { input.value = t.tag; return; }
    if (to === 'fav') {
        input.value = t.tag;
        return setCalendarSettingsStatus('tags-settings-status', '"fav" is kept for the favourite heart.', true);
    }
    const existing = tagSettingsList.find(o => o !== t && o.tag.toLowerCase() === to.toLowerCase());
    if (existing && !confirm(`"${existing.tag}" is already a tag. Merge "${t.tag}" into it?`)) { input.value = t.tag; return; }
    try {
        const res = await fetch('/api/tags/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: t.tag, to })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed');
        // A merge that differed only in case leaves the old spelling too: rename that one as well
        if (existing && existing.tag !== to) {
            await fetch('/api/tags/rename', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: existing.tag, to })
            });
        }
        setCalendarSettingsStatus('tags-settings-status', `Renamed "${t.tag}" to "${to}" on ${data.files} file${data.files === 1 ? '' : 's'}.`, false);
        await loadTagSettings();
    } catch (err) {
        input.value = t.tag;
        setCalendarSettingsStatus('tags-settings-status', `Couldn't rename it: ${err.message}`, true);
    }
}

async function deleteTagEverywhere(index) {
    const t = tagSettingsList[index];
    if (!t) return;
    if (!confirm(`Take "${t.tag}" off all ${t.files} file${t.files === 1 ? '' : 's'} that have it?`)) return;
    try {
        const res = await fetch('/api/tags/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tag: t.tag })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed');
        const person = tagPeopleNames.has(t.tag.toLowerCase());
        setCalendarSettingsStatus('tags-settings-status', `Deleted "${t.tag}" from ${data.files} file${data.files === 1 ? '' : 's'}.` +
            (person ? ' They\'re still known to face tagging, which can tag them again.' : ''), false);
        await loadTagSettings();
    } catch (err) {
        setCalendarSettingsStatus('tags-settings-status', `Couldn't delete it: ${err.message}`, true);
    }
}

// Settings → Startup: a command the server runs once it's up, usually opening a browser.
// Picking a browser fills in the command the server builds for its OS; Manual lets you type one.
let startupPresets = {};
let startupAppUrl = '';

function applyStartupSettings({ browser, kiosk, command, presets, url }) {
    startupAppUrl = url || '';
    startupPresets = presets || {};
    document.querySelectorAll('input[name="startup-browser"]').forEach(radio => {
        const preset = startupPresets[radio.value];
        radio.disabled = !!preset && !preset.normal; // a browser this OS doesn't have
        radio.checked = radio.value === browser;
    });
    document.getElementById('startup-kiosk').checked = !!kiosk;
    document.getElementById('startup-command-input').value = command || '';
    updateStartupControls();
}

function updateStartupControls() {
    const browser = document.querySelector('input[name="startup-browser"]:checked')?.value || 'none';
    const preset = startupPresets[browser];
    document.getElementById('startup-kiosk').disabled = !preset || !preset.kiosk || preset.kiosk === preset.normal;
    document.getElementById('startup-command-input').disabled = browser !== 'manual';
    document.getElementById('startup-command-hint').textContent = browser === 'manual'
        ? `Runs in the server's shell (cmd on Windows, sh elsewhere). The app is at ${startupAppUrl}.`
        : browser === 'none' ? 'Nothing runs when the server starts.' : '';
}

async function loadStartupSettings() {
    try {
        applyStartupSettings(await (await fetch('/api/settings/startup')).json());
    } catch (err) {
        console.error('Failed to load startup settings:', err);
    }
}

function onStartupBrowserChange() {
    const browser = document.querySelector('input[name="startup-browser"]:checked')?.value || 'none';
    const input = document.getElementById('startup-command-input');
    const preset = startupPresets[browser];
    if (preset) input.value = (document.getElementById('startup-kiosk').checked && preset.kiosk) || preset.normal;
    else if (browser === 'none') input.value = '';
    // Switching to Manual keeps the command shown, ready to be edited
    updateStartupControls();
    if (browser === 'manual') input.focus();
    saveStartupSettings();
}

async function saveStartupSettings() {
    const browser = document.querySelector('input[name="startup-browser"]:checked')?.value || 'none';
    try {
        const response = await fetch('/api/settings/startup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                browser,
                kiosk: document.getElementById('startup-kiosk').checked,
                command: document.getElementById('startup-command-input').value
            })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        applyStartupSettings(data);
        showToast('Settings saved', 'success', 2000);
    } catch (err) {
        console.error('Failed to save startup settings:', err);
        showToast(`Failed to save settings: ${err.message}`);
    }
}

async function runStartupCommandNow() {
    try {
        const response = await fetch('/api/settings/startup/run', { method: 'POST' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        showToast('Startup command run', 'success', 2000);
    } catch (err) {
        showToast(err.message);
    }
}

// iPhone import: photos copied in from an iPhone plugged into the server. Set up in Settings → File
// Sync, and followed in a window, which opens by itself on the server's own computer when a phone is
// plugged in there, and on other devices from the Upload menu.
const IPHONE_CLOSE_MS = 60000; // a window that opened by itself closes this long after a clean finish
const IPHONE_CLOSED_KEY = 'ammui.iphoneClosed';
const iphoneUi = { timer: null, data: null, open: false, byItself: false, closeAt: 0, loads: 0 };

// The phone (by when it was plugged in) whose window has been closed on this page: it isn't opened again
const iphoneClosed = () => Number(sessionStorage.getItem(IPHONE_CLOSED_KEY)) || 0;

function openIphoneImport() {
    document.getElementById('upload-menu')?.classList.remove('active');
    const d = iphoneUi.data;
    if (d?.tools && d.driver !== false) showIphoneModal();
    else openSettings('filesync'); // to install what it needs
}

function showIphoneModal(byItself = false) {
    Object.assign(iphoneUi, { open: true, byItself, closeAt: 0 });
    if (iphoneUi.data) renderIphoneModal(iphoneUi.data);
    document.getElementById('iphone-modal').style.display = 'flex';
    if (!byItself) document.getElementById('iphone-modal-close').focus();
    loadIphone();
}

function closeIphoneModal() {
    iphoneUi.open = false;
    document.getElementById('iphone-modal').style.display = 'none';
    const since = iphoneUi.data?.phone?.since;
    if (since) try { sessionStorage.setItem(IPHONE_CLOSED_KEY, String(since)); } catch { /* it may open once more; fine */ }
}

document.addEventListener('keydown', e => { if (e.key === 'Escape' && iphoneUi.open) closeIphoneModal(); });

// Asks how things are, and again while there's something to show or a phone could be plugged in here
async function loadIphone() {
    clearTimeout(iphoneUi.timer);
    const load = ++iphoneUi.loads;
    try {
        const res = await fetch('/api/iphone');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (load !== iphoneUi.loads) return; // asked again since
        renderIphone(data);
    } catch (err) {
        if (load !== iphoneUi.loads) return;
        document.getElementById('iphone-state').textContent = `Couldn't check: ${err.message}`;
        if (iphoneUi.open) document.getElementById('iphone-modal-detail').textContent = "Can't reach the server. Trying again...";
    }
    if (load !== iphoneUi.loads) return; // opening the window has asked again
    const wait = iphoneUi.open ? 1000 : settingsTabOpen('filesync') ? 2000 : iphoneUi.data?.here ? 5000 : 0;
    if (wait) iphoneUi.timer = setTimeout(loadIphone, wait);
}

function renderIphone(data) {
    iphoneUi.data = data;
    const { tools, driver, job, phone, installing, canInstall } = data;
    const ready = tools && driver !== false;
    document.getElementById('iphone-auto').checked = data.auto;
    document.getElementById('iphone-skip-deleted').checked = data.skipDeleted;
    document.getElementById('iphone-skip-hidden').checked = data.skipHidden;
    document.getElementById('iphone-state').textContent = iphoneSettingsText(data);
    document.getElementById('btn-iphone-install').hidden = ready || !canInstall;
    document.getElementById('btn-iphone-install').disabled = !!installing?.running;
    document.getElementById('btn-iphone-run').hidden = !ready || !!job?.running;
    document.getElementById('btn-iphone-show').hidden = !job;

    if (!iphoneUi.open && data.here && phone && phone.since !== iphoneClosed()) return showIphoneModal(true);
    if (!iphoneUi.open) return;
    if (iphoneUi.byItself) {
        // One that opened by itself also goes by itself: when the phone's unplugged before anything
        // was copied, or a while after a clean finish
        const mine = job && (job.running || iphoneShowsJob(data));
        if (!phone && !mine) return closeIphoneModal();
        if (!mine || job.running || job.error || job.failed) iphoneUi.closeAt = 0;
        else if (!iphoneUi.closeAt) iphoneUi.closeAt = Date.now() + IPHONE_CLOSE_MS;
        else if (Date.now() > iphoneUi.closeAt) return closeIphoneModal();
    }
    renderIphoneModal(data);
}

// The last import is what to show, unless a phone plugged in since is waiting for something
const iphoneShowsJob = ({ phone, job }) => !!job && (job.running || !phone || (phone.state === 'ready' && job.startedAt >= phone.since));

const iphoneCount = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function iphoneSettingsText(data) {
    const { auto, tools, driver, installing, platform, canInstall } = data;
    if (installing?.running) return `Installing: ${installing.message}`;
    if (installing?.error && (!tools || driver === false)) return `Couldn't install: ${installing.error}`;
    if (!tools || driver === false) {
        const what = !tools ? 'This needs a free tool (libimobiledevice)' + (platform === 'win32' ? " and Apple's iPhone driver." : '.')
            : platform === 'win32' ? "Apple's iPhone driver isn't answering. If iTunes or Apple Devices is installed, open it once. Otherwise press Install."
            : "The iPhone service (usbmuxd) isn't answering. It starts when an iPhone is plugged in.";
        return what + (!canInstall ? ' See Settings → Tools.' : platform === 'win32' ? ' Windows asks for permission on the server\'s own screen.' : '');
    }
    const view = iphoneView(data);
    if (data.phone || data.job) return `${view.title}. ${view.text}`;
    return auto ? 'Ready. Plug in an iPhone to start.' : 'Ready. Plug in an iPhone, and you\'ll be asked whether to import from it.';
}

function iphoneTimeLeft(job) {
    const secs = (Date.now() - job.copyingSince) / 1000;
    if (!job.copyingSince || secs < 10 || !job.doneBytes) return '';
    const left = secs * (job.totalBytes - job.doneBytes) / job.doneBytes;
    return left < 60 ? 'less than a minute left' : left < 3600 ? `about ${Math.round(left / 60)} min left`
        : `about ${Math.floor(left / 3600)} h ${Math.round(left % 3600 / 60)} min left`;
}

// What the window says: { title, text, failed, detail, percent, stats, run (its button's label), job }
function iphoneView(data) {
    const { phone, job } = data;
    if (iphoneShowsJob(data)) {
        const size = b => b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1)} GB`;
        const stats = [
            `${job.imported.toLocaleString()} copied in`, `${(job.already + job.skipped).toLocaleString()} already here`,
            job.deleted && `${job.deleted.toLocaleString()} deleted on the phone left out`,
            job.hidden && `${job.hidden.toLocaleString()} hidden on the phone left out`,
            job.cloudOnly && `${job.cloudOnly.toLocaleString()} not stored on the phone (probably only in iCloud)`,
            job.failed && `${job.failed.toLocaleString()} failed`,
        ].filter(Boolean).join(', ');
        const percent = job.totalBytes ? Math.min(100, Math.round(job.doneBytes / job.totalBytes * 100)) : 0;
        if (job.running) {
            if (job.cancelled) return { title: `Stopping`, text: 'Finishing up...', job, stats, percent };
            if (!job.copyingSince) {
                return { title: `Looking at ${job.name}`, text: `Looking for new photos and videos${job.found ? `: ${iphoneCount(job.found, 'file')} so far` : ''}...`, job };
            }
            return {
                title: `Importing from ${job.name}`, job, stats, percent,
                text: `${Math.max(job.done, job.arrived).toLocaleString()} of ${iphoneCount(job.total, 'new photo or video', 'new photos and videos')}. Keep the phone plugged in.`,
                detail: [`${size(job.doneBytes)} of ${size(job.totalBytes)}`, iphoneTimeLeft(job), job.current].filter(Boolean).join(' · '),
            };
        }
        const when = new Date(job.finishedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
        const base = { job, stats, detail: when, percent: job.total ? percent : null };
        if (job.error) return { ...base, title: "Import didn't finish", text: `${job.error} What's been copied is kept.`, failed: true, run: 'Try Again' };
        if (job.cancelled) return { ...base, title: 'Import stopped', text: "What's been copied is kept. Importing again carries on from there.", run: 'Carry On' };
        if (job.failed) return { ...base, title: 'Finished with problems', text: `${iphoneCount(job.failed, 'file')} couldn't be copied. The rest are in the library.`, run: 'Try Again' };
        return {
            ...base, title: 'Import finished', run: phone ? 'Import Again' : '',
            text: job.imported ? `${iphoneCount(job.imported, 'photo or video', 'photos and videos')} copied from ${job.name}. Find them in the library under pictures and videos, by year and month. You can unplug it now.`
                : `Nothing new on ${job.name}. You can unplug it now.`,
        };
    }
    if (!phone) return { title: 'Import from an iPhone', text: 'Plug the iPhone into the computer AMMUI runs on, and unlock it.' };
    const say = (title, text, more) => ({ title, text, ...more });
    if (phone.state === 'ask') return say(`${phone.name} is plugged in`, 'Copy its new photos and videos into the library?', { run: 'Import' });
    if (phone.state === 'trust') return say('Waiting for the iPhone', `Unlock ${phone.name}, tap Trust and enter its passcode. The import then starts by itself.`);
    if (phone.state === 'locked') return say('The iPhone is locked', `Unlock ${phone.name}, and the import starts by itself.`);
    if (phone.state === 'denied') return say("The iPhone doesn't trust this computer", `Don't Trust was tapped on ${phone.name}. To change that, press Try Again and tap Trust.`, { failed: true, run: 'Try Again' });
    if (phone.state === 'error') return say("Couldn't connect to the iPhone", `${phone.error} Trying again...`, { failed: true });
    return say(`${phone.name} is connected`, 'Starting...');
}

function renderIphoneModal(data) {
    const el = id => document.getElementById(`iphone-modal-${id}`);
    const view = iphoneView(data);
    const { job } = view;
    const running = !!data.job?.running;
    el('title').textContent = view.title;
    if (el('text').textContent !== view.text) el('text').textContent = view.text; // read out only when it changes
    el('text').classList.toggle('failed', !!view.failed);
    el('detail').textContent = view.detail || '';
    el('stats').textContent = view.stats || '';
    el('bar-wrap').hidden = !job || view.percent == null;
    el('bar').style.width = `${view.percent || 0}%`;

    el('stop').hidden = !running;
    el('stop').disabled = !!data.job?.cancelled;
    el('run').hidden = running || !view.run;
    el('run').textContent = view.run || '';
    el('close').textContent = running ? 'Hide' : view.run === 'Import' ? 'Not Now' : 'Close';

    const marks = { done: '✓', warning: '⚠', failed: '✗' };
    const fill = (list, entries) => {
        const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 8;
        list.replaceChildren(...entries.map(e => {
            const row = document.createElement('div');
            row.className = `dl-log-entry dl-${e.kind}`;
            row.textContent = `${marks[e.kind]} ${e.text}`;
            return row;
        }));
        if (atBottom) list.scrollTop = list.scrollHeight;
    };
    const problems = job?.problems || [];
    const failed = problems.filter(p => p.kind === 'failed').length;
    el('problems-wrap').hidden = !problems.length;
    el('problems-title').textContent = [
        failed && iphoneCount(job.failed, 'error'), problems.length > failed && iphoneCount(problems.length - failed, 'warning'),
    ].filter(Boolean).join(', ');
    fill(el('problems'), problems);
    el('log').hidden = !job?.log.length;
    fill(el('log'), job?.log || []);
}

async function iphoneRequest(action, body) {
    try {
        const res = await fetch(`/api/iphone/${action}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    } catch (err) {
        showToast(err.message, 'error', 6000);
    }
    loadIphone();
}

const setIphoneAuto = on => iphoneRequest('auto', { on });

async function installIphoneTools() {
    document.getElementById('btn-iphone-install').disabled = true;
    try {
        const res = await fetch('/api/tools/iphone/install', { method: 'POST' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    } catch (err) {
        showToast(`Couldn't install it: ${err.message}`, 'error', 5000);
    }
    loadIphone();
}

// Settings → File Sync: folders checked daily for media to copy into the local library
let fileSyncTimer = null;

async function loadFileSync() {
    clearTimeout(fileSyncTimer);
    try {
        const res = await fetch('/api/file-sync');
        renderFileSync(await res.json());
    } catch (err) {
        document.getElementById('file-sync-list').innerHTML = '<span class="settings-hint">Could not load the folders.</span>';
    }
}

function renderFileSync(data) {
    const listEl = document.getElementById('file-sync-list');
    if (!listEl) return;
    const job = data.job;
    const running = !!job?.running;
    const when = t => t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const folders = data.folders || [];

    listEl.innerHTML = folders.length ? folders.map(f => {
        const r = f.lastResult;
        const last = !f.lastRun ? 'Not synced yet'
            : r?.error ? `Last sync ${when(f.lastRun)}: ${r.error}`
            : `Last sync ${when(f.lastRun)}: ${r?.imported || 0} copied in${r?.failed ? `, ${r.failed} failed` : ''}`;
        const how = f.type === 'nextcloud'
            ? (f.deleteAfter ? 'Removed from Nextcloud once copied in. ' : '')
            : '';
        return `
            <div class="calendar-settings-row file-sync-row">
                <div class="file-sync-info">
                    <span class="file-sync-path">${escapeHtml(f.name || f.path)}</span>
                    <span class="calendar-settings-host${r?.error ? ' file-sync-error' : ''}">${escapeHtml(how + last)}</span>
                </div>
                <button class="btn-control btn-small" onclick="runFileSync('${f.id}')" ${running ? 'disabled' : ''}>Sync</button>
                <button class="btn-control btn-small" onclick="removeFileSyncFolder('${f.id}')" ${running ? 'disabled' : ''}>Remove</button>
            </div>`;
    }).join('') : '<span class="settings-hint">No folders yet.</span>';

    document.getElementById('file-sync-schedule').textContent = !folders.length ? 'Add a folder to start.'
        : `${data.lastRun ? `Last synced ${when(data.lastRun)}. ` : ''}Next sync ${running ? 'after this one' : data.nextRun <= Date.now() + 15 * 60000 ? 'within a few minutes' : when(data.nextRun)}.`;
    renderFileSyncNextcloud(data.nextcloud);
    const runBtn = document.getElementById('btn-file-sync-run');
    runBtn.disabled = running || !folders.length;
    document.getElementById('btn-file-sync-cancel').hidden = !running;

    const progress = document.getElementById('file-sync-progress');
    if (!job) progress.textContent = '';
    else if (running) progress.textContent = job.total
        ? `Copying ${job.done} of ${job.total}${job.current ? `: ${job.current}` : ''}`
        : `Looking in ${job.folder}...`;
    else progress.textContent = `${job.cancelled ? 'Stopped' : 'Finished'} ${when(job.finishedAt)}: ${job.imported} copied in, `
        + `${job.skipped} already in the library${job.failed ? `, ${job.failed} failed` : ''}.`;
    document.getElementById('file-sync-log').innerHTML = (job?.log || []).slice().reverse().map(l =>
        `<li class="${l.kind === 'failed' ? 'file-sync-error' : ''}">${escapeHtml(l.text)}</li>`).join('');

    clearTimeout(fileSyncTimer);
    if (running && settingsTabOpen('filesync')) fileSyncTimer = setTimeout(loadFileSync, 1000);
}

async function fileSyncRequest(url, options, okText) {
    try {
        const res = await fetch(url, options);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        renderFileSync(data);
        if (okText) setCalendarSettingsStatus('file-sync-status', okText, false);
        return true;
    } catch (err) {
        setCalendarSettingsStatus('file-sync-status', err.message, true);
        return false;
    }
}

async function addFileSyncFolder() {
    const input = document.getElementById('file-sync-path');
    const folder = input.value.trim();
    if (!folder) return input.focus();
    const ok = await fileSyncRequest('/api/file-sync/folders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folder })
    }, 'Folder added. It is synced daily, or use Sync to copy it in now.');
    if (ok) input.value = '';
}

// Settings → File Sync → Nextcloud: one server, set up once, then any number of its folders.
// The server form shows until it's set up, and again on Change.
let fileSyncNextcloud = null;
let fileSyncNextcloudEditing = false;

function renderFileSyncNextcloud(nc) {
    fileSyncNextcloud = nc || null;
    const editing = !nc || fileSyncNextcloudEditing;
    const connected = document.getElementById('file-sync-nc-connected');
    connected.hidden = !nc;
    if (nc) connected.textContent = `Connected to ${nc.server.replace(/^https?:\/\//, '')} as ${nc.uid}.`;
    document.getElementById('file-sync-nc-server-form').hidden = !editing;
    document.getElementById('btn-file-sync-nc-cancel').hidden = !nc;
    document.getElementById('btn-file-sync-nc-save').textContent = nc ? 'Save' : 'Connect';
    document.getElementById('file-sync-nc-server-actions').hidden = !nc || editing;
    document.getElementById('file-sync-nc-folder-form').hidden = !nc;
}

function showFileSyncNextcloudForm(show) {
    fileSyncNextcloudEditing = show;
    if (show && fileSyncNextcloud) {
        document.getElementById('file-sync-nc-server').value = fileSyncNextcloud.server;
        document.getElementById('file-sync-nc-user').value = fileSyncNextcloud.user;
        document.getElementById('file-sync-nc-password').value = '';
        document.getElementById('file-sync-nc-password').placeholder = 'App password (blank keeps the saved one)';
    }
    renderFileSyncNextcloud(fileSyncNextcloud);
}

// Nextcloud is asked before anything is saved, so a mistake shows here, not at the next sync
async function fileSyncNextcloudRequest(url, options, btnId, okText) {
    const btn = btnId && document.getElementById(btnId);
    if (btn) btn.disabled = true;
    if (options.method !== 'DELETE') setCalendarSettingsStatus('file-sync-nc-status', 'Checking with Nextcloud...', false);
    try {
        const res = await fetch(url, options);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        fileSyncNextcloudEditing = false;
        renderFileSync(data);
        setCalendarSettingsStatus('file-sync-nc-status', okText, false);
        return true;
    } catch (err) {
        setCalendarSettingsStatus('file-sync-nc-status', err.message, true);
        return false;
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function saveFileSyncNextcloud() {
    const val = id => document.getElementById(id).value.trim();
    const ok = await fileSyncNextcloudRequest('/api/file-sync/nextcloud', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server: val('file-sync-nc-server'), user: val('file-sync-nc-user'), password: val('file-sync-nc-password') }),
    }, 'btn-file-sync-nc-save', 'Connected. Now add the folders to copy in.');
    if (ok) document.getElementById('file-sync-nc-password').value = '';
}

function removeFileSyncNextcloud() {
    if (!confirm('Disconnect Nextcloud? Its folders come off the list too. What has already been copied in stays in the library.')) return;
    fileSyncNextcloudRequest('/api/file-sync/nextcloud', { method: 'DELETE' }, null, 'Nextcloud disconnected.');
}

async function addFileSyncNextcloudFolder() {
    const input = document.getElementById('file-sync-nc-folder');
    const ok = await fileSyncNextcloudRequest('/api/file-sync/nextcloud/folders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: input.value.trim(), deleteAfter: document.getElementById('file-sync-nc-delete').checked }),
    }, 'btn-file-sync-nc-add', 'Folder added. It is synced daily, or use Sync to copy it in now.');
    if (ok) input.value = '';
}

function removeFileSyncFolder(id) {
    if (!confirm('Stop syncing this folder? What has already been copied in stays in the library.')) return;
    fileSyncRequest(`/api/file-sync/folders/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Folder removed.');
}

function runFileSync(id) {
    fileSyncRequest('/api/file-sync/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id || null })
    }, '');
}

function cancelFileSync() {
    fileSyncRequest('/api/file-sync/cancel', { method: 'POST' }, '');
}

// Settings → Tools: which external programs (ffmpeg, yt-dlp, ...) the server can run.
let toolInstallTimer = null;

async function loadToolsStatus() {
    clearTimeout(toolInstallTimer);
    const list = document.getElementById('tools-list');
    const status = document.getElementById('tools-status-text');
    if (!list) return;
    if (status) status.textContent = 'Checking...';
    try {
        const res = await fetch('/api/tools/status');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { tools, installing } = await res.json();
        const busy = !!installing?.running;
        list.innerHTML = tools.map(t => `
            <li class="tools-item ${t.found ? 'found' : 'missing'}">
                <div class="tools-item-head">
                    <span class="tools-item-icon">${t.found ? '✓' : '✗'}</span>
                    <strong>${escapeHtml(t.name)}</strong>
                    <span class="tools-item-version">${t.found ? escapeHtml(t.version || 'found') : 'Not found'}</span>
                </div>
                <div class="tools-item-use">${escapeHtml(t.usedFor)}</div>
                ${t.launches && !t.found ? `<div class="tools-item-path"><code>${escapeHtml(t.launches)}</code> is there but doesn't start${t.error ? ` (${escapeHtml(t.error)})` : ''}.</div>` : ''}
                ${t.launches && t.found ? `<div class="tools-item-path">Runs: <code>${escapeHtml(t.launches)}</code></div>` : ''}
                ${!t.launches && t.shellPaths?.length ? `<div class="tools-item-path">Found by the system at <code>${escapeHtml(t.shellPaths[0])}</code>, but the app can't launch it from there${t.error ? ` (${escapeHtml(t.error)})` : ''}.</div>` : ''}
                ${t.found ? '' : `<div class="tools-item-install">${t.canInstall ? `
                    <button class="btn-control primary" data-tool-install="${t.id}" onclick="installTool('${t.id}')" ${busy ? 'disabled' : ''}>${busy && installing.id === t.id ? 'Installing...' : 'Install'}</button>
                    <span>or on the server: <code>${escapeHtml(t.install)}</code></span>` : `To install: <code>${escapeHtml(t.install)}</code>`}</div>
                    <div class="tools-item-progress${installing?.id === t.id && installing.error ? ' failed' : ''}" id="tool-progress-${t.id}">${installing?.id === t.id ? escapeHtml(installing.error || (busy ? installing.message : '')) : ''}</div>`}
            </li>`).join('');
        const missing = tools.filter(t => !t.found).length;
        if (status) status.textContent = missing ? `${missing} of ${tools.length} not found` : 'All found';
        if (busy) followToolInstall();
    } catch (err) {
        list.innerHTML = '';
        if (status) status.textContent = `Couldn't check: ${err.message}`;
    }
}

// Has the server install one of its missing programs, as the installer would
async function installTool(id) {
    document.querySelectorAll('[data-tool-install]').forEach(b => { b.disabled = true; });
    const button = document.querySelector(`[data-tool-install="${id}"]`);
    if (button) button.textContent = 'Installing...';
    try {
        const res = await fetch(`/api/tools/${encodeURIComponent(id)}/install`, { method: 'POST' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
        followToolInstall();
    } catch (err) {
        showToast(`Couldn't install it: ${err.message}`, 'error', 5000);
        loadToolsStatus();
    }
}

// Shows how an install is getting on while the Tools page is open, then checks the programs again
function followToolInstall() {
    clearTimeout(toolInstallTimer);
    toolInstallTimer = setTimeout(async () => {
        if (!settingsTabOpen('tools')) return; // picked up again when it's next shown
        try {
            const res = await fetch('/api/tools/install');
            const job = res.ok ? await res.json() : null;
            if (job && !job.running) {
                if (!job.error) showToast(`${job.name} is installed`, 'success', 3000);
                return loadToolsStatus();
            }
            const line = job && document.getElementById(`tool-progress-${job.id}`);
            if (line) {
                line.classList.remove('failed');
                line.textContent = job.message;
            }
        } catch { /* the server may be busy: try again */ }
        followToolInstall();
    }, 1000);
}

function renderManageDevices() {
    const renderers = currentDevices.filter(d => d.isRenderer);
    const servers = currentDevices.filter(d => d.isServer);

    const getProtocol = (device) => {
        if (device.isAirPlay || device.protocol === 'AirPlay') return 'AirPlay';
        if (device.isSonos || device.protocol === 'Sonos') return 'Sonos';
        if (device.isVirtual || device.udn === BROWSER_PLAYER_UDN) return 'Browser';
        if (device.isPeer) return 'Peer Link';
        if (device.isServerAudio) return device.protocol;
        return 'DLNA';
    };

    const renderItem = (device, role) => {
        let host = 'unknown';
        try { host = new URL(device.location).hostname; } catch (e) { host = device.location; }
        if (device.isPeer) host = device.peerAddress || host;
        const isServerDisabled = role === 'server' ? !!device.disabledServer : !!device.disabledPlayer;
        const isLocallyDisabled = isLocalDisabled(device.udn);
        const isActive = role === 'server' ? selectedServerUdn === device.udn : selectedRendererUdn === device.udn;

        const displayName = getDeviceDisplayName(device);
        const iconHtml = `<div class="manage-item-icon">${getDeviceIcon(device, role === 'server', 24)}</div>`;

        let statusTags = [];
        if (isServerDisabled) statusTags.push(`<span class="disabled-tag">(Everywhere)</span>`);
        if (isLocallyDisabled) statusTags.push(`<span class="disabled-tag">(Here)</span>`);

        return `
            <div class="manage-item ${isServerDisabled || isLocallyDisabled ? 'item-disabled' : ''} ${isActive ? 'item-active' : ''}">
                ${iconHtml}
                <div class="manage-item-info">
                    <div class="manage-item-name-row" id="name-row-${renameRowKey(device.udn, role)}">
                        <span class="manage-item-name">${displayName}</span>
                        <button class="btn-rename" onclick="startRename('${device.udn}', '${role}')" title="Rename device">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                        </button>
                    </div>
                    <span class="manage-item-host">${statusTags.join(' ')}</span>
                </div>
                <div class="manage-item-actions">
                    ${!(isServerDisabled || isLocallyDisabled) ? (isActive ? `
                        <span class="active-badge">Active</span>
                    ` : '') : ''}
                    <div class="toggle-group" style="display: flex; gap: 0.5rem;">
                        <button class="btn-toggle ${isServerDisabled ? 'btn-enable' : 'btn-disable'}" 
                                onclick="toggleDeviceDisabled('${device.udn}', '${role}')"
                                title="Disable for all users of this AMMUI server">
                            ${isServerDisabled ? 'Enable Everywhere' : 'Disable Everywhere'}
                        </button>
                        <button class="btn-toggle ${isLocallyDisabled ? 'btn-enable' : 'btn-disable'}" 
                                onclick="toggleLocalDisabled('${device.udn}')"
                                title="Hide only on this browser/device">
                            ${isLocallyDisabled ? 'Show Here' : 'Hide Here'}
                        </button>
                    </div>
                    <button class="btn-delete" onclick="deleteDevice('${device.udn}')" title="Completely remove device">Forget</button>
                </div>
            </div>
        `;
    };

    if (manageRendererList) {
        const nonAirPlayRenderers = renderers.filter(d => !d.isAirPlay && d.protocol !== 'AirPlay');
        if (nonAirPlayRenderers.length === 0) {
            manageRendererList.innerHTML = '<div class="empty-state-mini">No players saved</div>';
        } else {
            // Group by protocol
            const protocolOrder = ['Browser', 'Bluetooth', 'DLNA', 'Sonos', 'Server Audio'];
            const groups = {};
            for (const d of nonAirPlayRenderers) {
                const proto = getProtocol(d);
                if (!groups[proto]) groups[proto] = [];
                groups[proto].push(d);
            }

            // Also include any unknown protocols not in our predefined order
            for (const proto of Object.keys(groups)) {
                if (!protocolOrder.includes(proto)) protocolOrder.push(proto);
            }

            const protocolIcons = {
                'DLNA': '📡',
                'Sonos': '🎵',
                'Browser': '🌐',
                'Bluetooth': '🔵',
                'Server Audio': '🔊',
            };

            manageRendererList.innerHTML = protocolOrder
                .filter(proto => groups[proto] && groups[proto].length > 0)
                .map(proto => `
                    <div class="manage-section" style="margin-bottom: 1rem;">
                        <h3>${protocolIcons[proto] || '🔌'} ${proto}</h3>
                        ${groups[proto].map(d => renderItem(d, 'player')).join('')}
                    </div>
                `).join('');
        }
    }

    if (manageAirPlayList) {
        const airplayDevices = renderers.filter(d => d.isAirPlay || d.protocol === 'AirPlay');
        if (airplayDevices.length === 0) {
            manageAirPlayList.innerHTML = '<div class="empty-state-mini">No AirPlay devices found. </div>';
        } else {
            manageAirPlayList.innerHTML = airplayDevices.map(d => renderItem(d, 'player')).join('');
        }
    }

    if (manageServerList) {
        manageServerList.innerHTML = servers.length ? servers.map(d => renderItem(d, 'server')).join('') : '<div class="empty-state-mini">No servers saved</div>';
    }
}

async function toggleDeviceDisabled(udn, role) {
    try {
        const response = await fetch(`/api/devices/${encodeURIComponent(udn)}/toggle-disabled/${role}`, {
            method: 'POST'
        });
        if (!response.ok) throw new Error('Failed to toggle device state');

        await fetchDevices();
        renderManageDevices();
        renderDevices();
    } catch (err) {
        console.error('Toggle error:', err);
    }
}

async function deleteDevice(udn) {
    if (!confirm('Are you sure you want to forget this device? It will be removed from the saved database.')) {
        return;
    }

    try {
        const response = await fetch(`/api/devices/${encodeURIComponent(udn)}`, {
            method: 'DELETE'
        });
        if (!response.ok) throw new Error('Failed to forget device');

        // Fetch fresh list and update UI
        await fetchDevices();
        renderManageDevices();
        renderDevices(); // Update the main dashboard cards too
    } catch (err) {
        console.error('Forget error:', err);
        alert('Failed to forget device');
    }
}


// A device can be both a player and a server (Sonos is), so it's listed in both sections —
// the role keeps each row's element ids distinct.
function renameRowKey(udn, role) {
    return `${role}-${(udn || '').replace(/:/g, '-')}`;
}

function startRename(udn, role) {
    const nameRow = document.getElementById(`name-row-${renameRowKey(udn, role)}`);
    if (!nameRow) return;

    const device = currentDevices.find(d => d.udn === udn);
    if (!device) return;

    const currentName = getDeviceDisplayName(device);

    nameRow.innerHTML = `
        <input type="text" class="manage-name-input" id="input-${renameRowKey(udn, role)}" value="${currentName.replace(/"/g, '&quot;')}" onkeydown="handleRenameKey(event, '${udn}', '${role}')">
        <button class="btn-toggle btn-enable" onclick="saveRename('${udn}', '${role}')" style="padding: 0.2rem 0.5rem">Save</button>
        <button class="btn-toggle btn-disable" onclick="cancelRename('${udn}')" style="padding: 0.2rem 0.5rem">Cancel</button>
    `;

    const input = document.getElementById(`input-${renameRowKey(udn, role)}`);
    input.focus();
    input.select();
}

function handleRenameKey(event, udn, role) {
    if (event.key === 'Enter') {
        saveRename(udn, role);
    } else if (event.key === 'Escape') {
        cancelRename(udn);
    }
}

function cancelRename(udn) {
    renderManageDevices();
}

async function saveRename(udn, role) {
    const input = document.getElementById(`input-${renameRowKey(udn, role)}`);
    if (!input) return;

    const newName = input.value.trim();
    if (!newName) {
        alert('Name cannot be empty');
        return;
    }

    try {
        const response = await fetch(`/api/devices/${encodeURIComponent(udn)}/rename`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customName: newName })
        });

        if (!response.ok) throw new Error('Failed to rename device');

        await fetchDevices();
        renderManageDevices();
        renderDevices();
    } catch (err) {
        console.error('Rename error:', err);
        alert('Failed to rename device');
    }
}

function updateCardNowPlaying() {
    const cardTrackTitle = document.querySelector('.card-track-title');
    const cardTrackArtistAlbum = document.querySelector('.card-track-artist-album');
    const cardNowPlaying = document.getElementById('card-now-playing');
    const cardAlbumArt = document.getElementById('card-album-art');
    const cardDefaultIcon = document.getElementById('card-default-icon');

    if (currentTrackId != null && currentPlaylistItems.length > 0) {
        const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);
        if (currentTrack) {
            if (cardTrackTitle) cardTrackTitle.textContent = currentTrack.title;
            if (cardTrackArtistAlbum) {
                const artist = currentTrack.artist || 'Unknown Artist';
                const album = currentTrack.album ? ` • ${currentTrack.album}` : '';
                cardTrackArtistAlbum.textContent = `${artist}${album}`;
            }
            if (cardNowPlaying) cardNowPlaying.classList.add('visible');

            if (cardAlbumArt && currentArtworkUrl) {
                // Only update src if it's actually different to avoid reload loops
                // Note: comparison with .src might fail if currentArtworkUrl is relative, 
                // but for our proxy URLs it's usually stable enough.
                const currentSrc = cardAlbumArt.getAttribute('src');
                if (currentSrc !== mediaUrl(currentArtworkUrl)) {
                    console.log(`[ART-SYNC] Updating card art src to: ${currentArtworkUrl}`);
                    cardAlbumArt.src = mediaUrl(currentArtworkUrl);
                }
                cardAlbumArt.style.display = 'block';
                if (cardDefaultIcon) cardDefaultIcon.style.display = 'none';
                const parent = cardAlbumArt.parentElement;
                if (parent) parent.style.background = 'none';
            } else if (cardAlbumArt) {
                cardAlbumArt.removeAttribute('src');
                cardAlbumArt.style.display = 'none';
                if (cardDefaultIcon) cardDefaultIcon.style.display = 'flex';
                const parent = cardAlbumArt.parentElement;
                if (parent) parent.style.background = '';
            }
            return;
        }
    }
    if (cardNowPlaying) cardNowPlaying.classList.remove('visible');
    if (cardAlbumArt) {
        cardAlbumArt.style.display = 'none';
        const parent = cardAlbumArt.parentElement;
        if (parent) parent.style.background = '';
    }
    if (cardDefaultIcon) cardDefaultIcon.style.display = 'flex';
}

// ─── Lyrics ─────────────────────────────────────────────────────────────────

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
}

window.addEventListener('resize', () => {
    const panel = document.getElementById('ss-lyrics-panel');
    if (panel && panel.style.display !== 'none') {
        fitSsLyrics(panel);
        syncLyricsSpacerPadding(panel);
        updateLyricsHighlight(currentPositionSeconds, true);
    }
});

function parseLRC(lrcText) {
    const lines = [];
    const timeTag = /\[(\d{2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const rawLine of lrcText.split(/\r?\n/)) {
        const matches = [...rawLine.matchAll(timeTag)];
        if (matches.length === 0) continue;
        const text = rawLine.replace(timeTag, '').trim();
        for (const m of matches) {
            const minutes = parseInt(m[1], 10);
            const seconds = parseInt(m[2], 10);
            const fraction = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0;
            lines.push({ time: minutes * 60 + seconds + fraction, text });
        }
    }
    lines.sort((a, b) => a.time - b.time);
    return lines;
}

// Lyrics only ever appear in the screensaver's Music ("nowPlaying") mode, not in the file-list playlist view.
function isLyricsDisplayActive() {
    return !!(currentLyrics && slideshow && slideshow.isActive && slideshow.mode === 'nowPlaying');
}

async function fetchLyricsForTrack(track) {
    if (!track || !track.title || !track.artist) {
        clearLyrics();
        return;
    }

    const key = `${track.artist}|${track.title}|${track.album || ''}`;
    if (key === lyricsTrackKey) return; // Already fetched (or fetching) for this track
    lyricsTrackKey = key;

    // Drop any lyrics from the previous track so the highlighter/panel don't show stale content
    currentLyrics = null;
    lyricsActiveLineIndex = -1;
    updateSsLyricsVisibility();

    try {
        const durationSecondsForTrack = track.duration ? formatToSeconds(track.duration) : durationSeconds;
        const params = new URLSearchParams({ artist: track.artist, title: track.title });
        if (track.album) params.set('album', track.album);
        if (durationSecondsForTrack) params.set('duration', String(Math.round(durationSecondsForTrack)));

        console.log(`[LYRICS] Fetching lyrics for: ${track.artist} - ${track.title}`);
        const response = await fetch(`/api/lyrics?${params.toString()}`);
        // A newer track change may have started a different fetch while this one was in flight
        if (key !== lyricsTrackKey) return;

        if (!response.ok) {
            console.warn(`[LYRICS] No lyrics found for: ${track.artist} - ${track.title}`);
            currentLyrics = null;
            updateSsLyricsVisibility();
            return;
        }

        const data = await response.json();
        // Without time tags there's no way to keep the panel in sync with playback, so
        // unsynced (plain-only) results are treated the same as no lyrics found.
        if (data.synced) {
            const parsedLines = parseLRC(data.synced);
            currentLyrics = parsedLines.length > 0 ? { lines: parsedLines } : null;
            console.log(`[LYRICS] Synced lyrics found for: ${track.artist} - ${track.title} (${parsedLines.length} lines, source: ${data.source})`);
        } else {
            currentLyrics = null;
            console.warn(`[LYRICS] No synced lyrics found for: ${track.artist} - ${track.title}`);
        }

        renderLyricsPanel();
        updateSsLyricsVisibility();
    } catch (err) {
        console.error('[LYRICS] Failed to fetch lyrics:', err);
        currentLyrics = null;
        updateSsLyricsVisibility();
    }
}

function clearLyrics() {
    currentLyrics = null;
    lyricsTrackKey = '';
    lyricsActiveLineIndex = -1;
    updateSsLyricsVisibility();
}

// Called whenever the track, the lyrics fetch result, or the slideshow mode/active state changes
function updateSsLyricsVisibility() {
    const panel = document.getElementById('ss-lyrics-panel');
    if (!panel) return;
    if (isLyricsDisplayActive()) {
        panel.style.display = 'block';
        fitSsLyrics(panel);
        syncLyricsSpacerPadding(panel);
        updateLyricsHighlight(currentPositionSeconds, true);
    } else {
        panel.style.display = 'none';
        fitSsLyrics(panel);
    }
}

// On landscape screens the lyrics share the side panel with the calendar and shopping list, which
// stay while the lyrics still get their full height (40vh). When they'd squeeze the lyrics, the
// shopping list gives way first, then the calendar.
function fitSsLyrics(panel) {
    const overlay = document.getElementById('screensaver-overlay');
    if (!overlay) return;
    overlay.classList.remove('lyrics-hide-shopping', 'lyrics-hide-agenda');
    // Only in the side panel; in portrait the lyrics float over the photo and the others aren't shown
    if (!isLyricsDisplayActive() || getComputedStyle(panel).position !== 'static') return;
    const full = window.innerHeight * 0.4 - 1;
    for (const cls of ['lyrics-hide-shopping', 'lyrics-hide-agenda']) {
        if (panel.clientHeight >= full) return;
        overlay.classList.add(cls);
    }
}

// The first and last lyric lines can't be scrolled to the panel's vertical center unless there's
// as much empty scroll room above the first line and below the last as there is panel height —
// otherwise the browser clamps the scroll and the line sits pinned near the top edge, hidden by
// the fade mask. Pad the content by half the panel's own (fixed) height to guarantee that room.
function syncLyricsSpacerPadding(panel) {
    const content = document.getElementById('ss-lyrics-content');
    if (!content || !panel) return;
    const half = Math.round(panel.clientHeight / 2);
    content.style.paddingTop = `${half}px`;
    content.style.paddingBottom = `${half}px`;
}

function renderLyricsPanel() {
    const content = document.getElementById('ss-lyrics-content');
    if (!content) return;

    lyricsActiveLineIndex = -1;
    if (!currentLyrics || currentLyrics.lines.length === 0) {
        content.innerHTML = '';
    } else {
        content.innerHTML = currentLyrics.lines
            .map((line, i) => `<div class="ss-lyrics-line" data-index="${i}">${escapeHtml(line.text) || '&nbsp;'}</div>`)
            .join('');
    }
}

function updateLyricsHighlight(positionSeconds, forceScroll = false) {
    if (!isLyricsDisplayActive() || currentLyrics.lines.length === 0) return;

    const content = document.getElementById('ss-lyrics-content');
    if (!content) return;

    const lines = currentLyrics.lines;
    let activeIndex = -1;
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].time <= positionSeconds) activeIndex = i;
        else break;
    }

    const indexChanged = activeIndex !== lyricsActiveLineIndex;
    lyricsActiveLineIndex = activeIndex;

    // Re-assert the active class on every tick (not just on change) so a stale/cleared
    // DOM state (e.g. from a re-render elsewhere) can never leave the panel stuck grey.
    content.querySelectorAll('.ss-lyrics-line.active').forEach(el => {
        if (!el.dataset.index || Number(el.dataset.index) !== activeIndex) el.classList.remove('active');
    });

    if (activeIndex >= 0) {
        const el = content.querySelector(`.ss-lyrics-line[data-index="${activeIndex}"]`);
        if (el) {
            el.classList.add('active');
            if (indexChanged || forceScroll) centerLyricsLine(el, content, !forceScroll);
        }
    } else if (forceScroll) {
        // Before the first line's timestamp (e.g. an instrumental intro): center the upcoming
        // first line so the panel shows something meaningful instead of a blank gap.
        const el = content.querySelector('.ss-lyrics-line[data-index="0"]');
        if (el) centerLyricsLine(el, content, false);
    }
}

// Manually centers the active line within the scrollable lyrics container using bounding-rect math
// rather than scrollIntoView(), which can miscompute against an absolutely-positioned ancestor and
// leave the highlighted line scrolled off the top edge of the panel.
function centerLyricsLine(el, content, smooth = true) {
    const contentRect = content.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const delta = (elRect.top + elRect.height / 2) - (contentRect.top + contentRect.height / 2);
    const targetTop = Math.max(0, Math.min(content.scrollHeight - content.clientHeight, content.scrollTop + delta));
    content.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' });
}

function renderDevices() {
    // Filter out disabled devices for the main dashboard and modals
    const renderers = currentDevices.filter(d => d.isRenderer && !d.disabledPlayer && !isLocalDisabled(d.udn));
    const servers = currentDevices.filter(d => d.isServer && !d.disabledServer && !isLocalDisabled(d.udn));

    if (rendererCount) rendererCount.textContent = `${renderers.length} active`;
    if (serverCount) serverCount.textContent = `${servers.length} active`;
    if (tabRendererCount) tabRendererCount.textContent = renderers.length;
    if (tabServerCount) tabServerCount.textContent = servers.length;

    // Renderers (Single Primary Card)
    if (deviceListElement) {
        if (renderers.length === 0) {
            deviceListElement.innerHTML = `<div class="empty-state">No renderers found...</div>`;
        } else {
            // Ensure we have a valid selection if devices are available
            const activeRenderer = renderers.find(r => r.udn === selectedRendererUdn) || renderers[0];

            // If the active renderer changed or if we haven't loaded its playlist yet
            if (activeRenderer.udn !== selectedRendererUdn || (currentPlaylistItems.length === 0 && !activeRenderer.loading)) {
                const oldUdn = selectedRendererUdn;
                selectedRendererUdn = activeRenderer.udn;
                localStorage.setItem('selectedRendererUdn', selectedRendererUdn);

                // Only fetch if UDN changed OR if we are literally at the empty state
                if (oldUdn !== activeRenderer.udn || playlistItems.querySelector('.empty-state')) {
                    fetchPlaylist(selectedRendererUdn);
                }
            }

            deviceListElement.innerHTML = renderDeviceCard(activeRenderer, true, false, true);
            updateCardNowPlaying();

            // Show/hide and enable/disable Sonos EQ button
            const eqBtn = document.getElementById('id-sonos-eq');
            if (eqBtn) {
                const canDoEq = activeRenderer.isSonos;
                eqBtn.style.display = canDoEq ? 'flex' : 'none';
                eqBtn.disabled = !canDoEq;
                eqBtn.classList.toggle('disabled', !canDoEq);
            }
        }
    }

    // Media Server (Single Primary Card)
    if (serverListElement) {
        if (servers.length === 0) {
            serverListElement.innerHTML = `<div class="empty-state">No media servers found...</div>`;
        } else {
            // Ensure we have a valid selection if servers are available
            const serverExists = servers.some(s => s.udn === selectedServerUdn);
            if (!selectedServerUdn || !serverExists) {
                const local = servers.find(s => s.udn === LOCAL_SERVER_UDN);
                if (local) {
                    // Default to the local media server, opening at its home folder
                    selectServer(local.udn);
                } else {
                    selectedServerUdn = servers[0].udn;
                    browse(selectedServerUdn, '0');
                }
            }

            const activeServer = servers.find(s => s.udn === selectedServerUdn) || servers[0];

            serverListElement.innerHTML = renderDeviceCard(activeServer, true, true, true);
        }
    }

    updateBrowserModeTabs();

    // Populate Modal Lists
    updateModalDeviceLists();
}

function getDeviceDisplayName(device) {
    const raw = device.customName || device.friendlyName || '';
    // Some devices (e.g. an unconfigured Sonos speaker) advertise their name as
    // "192.168.0.70 - Sonos Play:5" — move the IP to the end in brackets instead
    // of showing it first.
    const match = raw.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s*-\s*(.+)$/);
    return match ? `${match[2]} (${match[1]})` : raw;
}

function getDeviceIcon(device, asServer, size = 32) {
    if (device.iconUrl) {
        const isExternal = device.iconUrl.startsWith('http');
        const proxyUrl = isExternal ? `/api/proxy-image?url=${encodeURIComponent(device.iconUrl)}` : device.iconUrl;
        return `<img src="${proxyUrl}" class="${size === 32 ? 'device-card' : 'modal-device'}-img" alt="" style="width: ${size}px; height: ${size}px; object-fit: contain;">`;
    }

    if (device.friendlyName === 'Direct in the Browser' && !device.udn) {
        // Fallback if UDN missing for some reason
        console.log('[DEBUG] Matched Browser Player by Name');
    }

    if (device.udn === BROWSER_PLAYER_UDN || device.udn?.trim() === BROWSER_PLAYER_UDN) {
        console.log('[DEBUG] Matched Browser Player UDN:', device.udn);
        return `
            <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="2" y1="12" x2="22" y2="12"></line>
                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
            </svg>
        `;
    }

    if (asServer) {
        return `
            <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
        `;
    }

    if (device.isSonos) {
        return `
            <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <circle cx="12" cy="12" r="4"></circle>
                <line x1="12" y1="8" x2="12" y2="8.01"></line>
                <line x1="12" y1="16" x2="12" y2="16.01"></line>
            </svg>
        `;
    }

    if (device.isServerAudio && device.protocol === 'Bluetooth') {
        return `
            <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m7 7 10 10-5 5V2l5 5L7 17"></path>
            </svg>
        `;
    }

    if (device.isAirPlay || device.protocol === 'AirPlay') {
        return `
            <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 16.6q-2-2-2-4.6 0-3.1 2.2-5.1t5.3-2h3q3.1 0 5.3 2t2.2 5.1q0 2.6-2 4.6"></path>
                <path d="M12 12v9"></path>
                <path d="m9 15 3-3 3 3"></path>
            </svg>
        `;
    }




    // Default Speaker icon for other renderers
    console.log('[DEBUG] Default icon for:', device.udn, device.friendlyName);
    return `
        <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 5L6 9H2v6h4l5 4V5z"></path>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        </svg>
    `;
}

function updateModalDeviceLists() {
    const modalServerList = document.getElementById('modal-server-list');
    const modalRendererList = document.getElementById('modal-renderer-list');

    const renderers = currentDevices.filter(d => d.isRenderer && !d.disabledPlayer && !isLocalDisabled(d.udn));
    const servers = currentDevices.filter(d => d.isServer && !d.disabledServer && !isLocalDisabled(d.udn));

    if (modalServerList) {
        modalServerList.innerHTML = servers.map(device => renderModalDeviceItem(device, true)).join('');
    }
    if (modalRendererList) {
        modalRendererList.innerHTML = renderers.map(device => renderModalDeviceItem(device, false)).join('');
    }
}

function renderModalDeviceItem(device, asServer) {
    const isSelected = asServer ? (device.udn === selectedServerUdn) : (device.udn === selectedRendererUdn);
    const clickAction = asServer ? `selectServer('${device.udn}')` : `selectDevice('${device.udn}')`;

    const displayName = getDeviceDisplayName(device);
    const iconHtml = `<div class="modal-device-icon">${getDeviceIcon(device, asServer, 24)}</div>`;

    return `
        <div class="modal-device-item ${isSelected ? 'selected' : ''}" 
             onclick="${clickAction}"
             id="modal-device-${asServer ? 'srv-' : 'ren-'}${device.udn?.replace(/:/g, '-') || Math.random()}">
            <div class="modal-device-item-left">
                ${iconHtml}
                <div class="modal-device-info-stack">
                    <div class="modal-device-name">${displayName}</div>
                    <div class="modal-device-protocol">${device.protocol || (device.isAirPlay ? 'AirPlay' : (device.isSonos ? 'Sonos' : 'DLNA'))}</div>
                </div>
            </div>
            ${isSelected ? '<div class="selected-indicator">✓</div>' : ''}
        </div>
    `;
}

function renderDeviceCard(device, forceHighlight = false, asServer = false, isStatic = false) {
    const isSelected = forceHighlight || (asServer ? (device.udn === selectedServerUdn) : (device.udn === selectedRendererUdn));
    const isOffline = !asServer && isSelected && isRendererOffline;

    // Different icon for servers
    const icon = getDeviceIcon(device, asServer, 32);

    const clickAction = isStatic ? (asServer ? 'handleServerClick()' : 'handleRendererClick()') : (asServer ? `selectServer('${device.udn}')` : `selectDevice('${device.udn}')`);

    const transportHtml = (!asServer && isStatic) ? `
        <div class="transport-group card-transport">
            <button id="btn-play" onclick="event.stopPropagation(); transportAction('play')"
                class="btn-control primary btn-transport-play" title="Play">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z"></path>
                </svg>
            </button>
            <button id="btn-pause" onclick="event.stopPropagation(); transportAction('pause')"
                class="btn-control btn-transport-pause" title="Pause">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"></path>
                </svg>
            </button>
            <button id="btn-stop" onclick="event.stopPropagation(); transportAction('stop')"
                class="btn-control btn-transport-stop" title="Stop">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M6 6h12v12H6z"></path>
                </svg>
            </button>
            <button id="btn-stop-after" onclick="event.stopPropagation(); toggleStopAfterTrack()"
                class="btn-control btn-stop-after" title="Stop after current track">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <path d="M6 6h12v12H6z" fill="currentColor" stroke="none"/>
                    <line x1="4" y1="22" x2="20" y2="22"/>
                    <line x1="12" y1="17" x2="12" y2="22"/>
                </svg>
            </button>
        </div>
    ` : '';

    return `
        <div class="device-card ${isSelected ? 'selected' : ''} ${asServer ? 'server-card' : ''} ${isStatic ? 'is-static' : ''} ${isOffline ? 'renderer-offline' : ''}" 
             onclick="${clickAction}"
             id="device-${asServer ? 'srv-' : 'ren-'}${device.udn?.replace(/:/g, '-') || Math.random()}">
            ${isOffline ? `
            <div class="offline-badge">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <line x1="1" y1="1" x2="23" y2="23"></line>
                    <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"></path>
                    <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"></path>
                    <path d="M10.71 5.05A16 16 0 0 1 22.56 9"></path>
                    <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"></path>
                    <path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path>
                    <line x1="12" y1="20" x2="12.01" y2="20"></line>
                </svg>
                Offline
            </div>` : ''}
            <div class="device-icon ${asServer ? 'server-icon' : 'player-icon'}" style="${(device.iconUrl) ? 'background: none; box-shadow: none;' : ''}">
                ${isStatic && !asServer ? `<img id="card-album-art" onclick="event.stopPropagation(); startMusicSlideshow()" style="display: none; width: 100%; height: 100%; object-fit: cover; border-radius: inherit; cursor: pointer;" alt="">` : ''}
                <div id="${isStatic ? (asServer ? 'card-server-icon' : 'card-default-icon') : ''}" style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;">
                    ${device.iconUrl ?
            `<img src="${mediaUrl(device.iconUrl)}" style="width: 100%; height: 100%; object-fit: contain; padding: 2px;" alt="">` :
            (asServer ? `
                            <svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2">
                                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
                            </svg>
                        ` : `
                            <svg viewBox="0 0 24 24" fill="white">
                                <path d="M6 9h5l7-7v20l-7-7H6V9z"></path>
                            </svg>
                        `)
        }
                </div>
            </div>
            <div class="device-info">
                <div class="device-name-container">
                    <div class="device-name">${getDeviceDisplayName(device)}</div>
                    <div class="device-protocol-label">${device.protocol || (device.isAirPlay ? 'AirPlay' : (device.isSonos ? 'Sonos' : 'DLNA'))}</div>
                </div>
                ${(!asServer && isStatic) ? `
                    <div class="card-info-row">
                        <div class="device-now-playing" id="card-now-playing">
                            <div class="card-track-title"></div>
                            <div class="card-track-artist-album"></div>
                        </div>
                        ${transportHtml ? `
                            <div class="card-transport-wrapper">
                                ${transportHtml}
                            </div>
                        ` : ''}
                    </div>
                ` : ''}
            </div>
            ${asServer ? `<div class="media-library-label">Media Library</div>` : ''}
        </div>
    `;
}

function switchView(view) {
    const playerCol = document.querySelector('.player-column');
    const browserCol = document.querySelector('.browser-column');
    const layout = document.querySelector('.main-layout');

    if (view === 'playlist') {
        playerCol ? playerCol.classList.add('active') : null;
        browserCol ? browserCol.classList.remove('active') : null;
        if (layout) layout.classList.add('show-playlist');
        if (floatingBtn) floatingBtn.classList.add('on-left');
        if (navBtnLabel) navBtnLabel.textContent = 'Library';
    } else {
        playerCol ? playerCol.classList.remove('active') : null;
        browserCol ? browserCol.classList.add('active') : null;
        if (layout) layout.classList.remove('show-playlist');
        if (floatingBtn) floatingBtn.classList.remove('on-left');
        if (navBtnLabel) navBtnLabel.textContent = 'Player';
    }
    localStorage.setItem('currentView', view);
}

function toggleMobileView() {
    const layout = document.querySelector('.main-layout');
    if (layout) {
        if (layout.classList.contains('show-playlist')) {
            switchView('browser');
        } else {
            switchView('playlist');
        }
    }
}

// Keep the floating Player/Library button level with the bar at the bottom of the current view:
// in the library, the toolbar's bottom row of buttons (which moves as it wraps or shrinks);
// in the player, the progress bar, which is also shortened so it doesn't run under the button.
function alignFloatingNavBtn() {
    if (!floatingBtn) return;
    const narrow = window.matchMedia('(max-width: 1100px)').matches;
    const progress = document.querySelector('#playlist-container .position-control-wrapper');
    const inPlayer = floatingBtn.classList.contains('on-left');
    if (progress) {
        for (const prop of ['margin-left', 'margin-right', 'width']) progress.style.removeProperty(prop);
    }

    let target = null;
    if (narrow && inPlayer) {
        target = progress && progress.offsetParent ? progress : null;
    } else if (narrow) {
        const group = document.querySelector('#browser-container .browser-control-group');
        const buttons = group ? Array.from(group.querySelectorAll('.btn-control')).filter(b => b.offsetParent) : [];
        if (buttons.length) target = buttons.reduce((a, b) => (b.getBoundingClientRect().bottom > a.getBoundingClientRect().bottom ? b : a));
    }
    if (!target) {
        floatingBtn.style.removeProperty('bottom');
        return;
    }

    const rect = target.getBoundingClientRect();
    const centreFromBottom = window.innerHeight - (rect.top + rect.height / 2);
    floatingBtn.style.bottom = `${Math.max(8, centreFromBottom - floatingBtn.offsetHeight / 2)}px`;

    // Make room beside the progress bar on whichever side the button sits
    if (target === progress) {
        const gap = 8;
        const btn = floatingBtn.getBoundingClientRect();
        progress.style.width = 'auto'; // it's width: 100%, which would overflow with a margin
        if (btn.left + btn.width / 2 < window.innerWidth / 2) {
            progress.style.marginLeft = `${Math.max(0, btn.right + gap - rect.left)}px`;
        } else {
            progress.style.marginRight = `${Math.max(0, rect.right - (btn.left - gap))}px`;
        }
    }
}
{
    const group = document.querySelector('#browser-container .browser-control-group');
    const progress = document.querySelector('#playlist-container .position-control-wrapper');
    if (window.ResizeObserver) {
        const ro = new ResizeObserver(alignFloatingNavBtn);
        if (group) ro.observe(group);
        if (progress) ro.observe(progress);
    }
    window.addEventListener('resize', alignFloatingNavBtn);
    // Re-measure once the slide between library and player views has finished
    const layout = document.querySelector('.main-layout');
    if (layout) layout.addEventListener('transitionend', e => { if (e.target === layout) alignFloatingNavBtn(); });
}

let touchStartX = 0;
let touchStartY = 0;
function initSwipeHandling() {
    const layout = document.querySelector('.main-layout');
    if (!layout) return;

    layout.addEventListener('touchstart', e => {
        touchStartX = e.changedTouches[0].clientX;
        touchStartY = e.changedTouches[0].clientY;
    }, { passive: true });

    layout.addEventListener('touchend', e => {
        // Only allow swipe switching if we are in the single-column layout
        if (window.innerWidth > 1100) return;
        const touchEndX = e.changedTouches[0].clientX;
        const touchEndY = e.changedTouches[0].clientY;
        const dx = touchEndX - touchStartX;
        const dy = touchEndY - touchStartY;

        // Ensure it's mostly a horizontal swipe and exceeds threshold
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 60) {
            if (dx < -60) {
                // Swipe Left (finger moves left) -> Playlist
                switchView('playlist');
            } else if (dx > 60) {
                // Swipe Right (finger moves right) -> Browser
                switchView('browser');
            }
        }
    }, { passive: true });
}

async function setHome(type = 'music') {
    if (!selectedServerUdn) return;
    const btnIdCheck = type === 'music' ? 'btn-set-music-home' : 'btn-set-photo-home';
    if (document.getElementById(btnIdCheck)?.classList.contains('disabled')) return;

    // Get existing home locations map
    let homeLocations = {};
    try {
        const stored = localStorage.getItem(`serverHomeLocations_${type}`);
        if (stored) homeLocations = JSON.parse(stored);
    } catch (e) {
        console.error('Failed to parse home locations:', e);
    }

    // Store home path for this specific server and type
    homeLocations[selectedServerUdn] = browsePath;
    localStorage.setItem(`serverHomeLocations_${type}`, JSON.stringify(homeLocations));

    // Visual feedback
    const btnId = type === 'music' ? 'btn-set-music-home'
        : type === 'video' ? 'btn-set-video-home'
        : 'btn-set-photo-home';
    const btn = document.getElementById(btnId);
    if (btn) {
        const originalContent = btn.innerHTML;
        btn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2">
                <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            Home Set!
        `;
        btn.style.color = '#4ade80';
        setTimeout(() => {
            btn.innerHTML = originalContent;
            btn.style.color = '';
        }, 2000);
    }

    updateHomeButtons();
}

// The slideshow shows photos from one or more folders, on any servers (Settings → Slideshow lists them)
const slideshowFolderList = () => screensaverConfig?.folders
    || (screensaverConfig?.serverUdn && screensaverConfig?.objectId ? [screensaverConfig] : []);
const isSlideshowFolder = (udn, objectId) => slideshowFolderList().some(f => f.serverUdn === udn && String(f.objectId) === String(objectId));

// Sends a change to the slideshow's folders ({ add }, { remove } or { folders }) and keeps the reply
async function changeSlideshowFolders(change) {
    const response = await fetch('/api/settings/screensaver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Failed to save settings');
    screensaverConfig = data;
    updateHomeButtons();
    renderSlideshowFolders();
    return data;
}

// The media browser's "Add to Slideshow" / "Remove from Slideshow": the folder being browsed
async function setScreensaver() {
    if (!selectedServerUdn) return;
    const currentFolder = browsePath[browsePath.length - 1];
    if (!currentFolder) return;
    const folder = {
        serverUdn: selectedServerUdn,
        objectId: currentFolder.id,
        pathName: currentFolder.title,
        path: browsePath.slice(1).map(p => p.title).join(' / ') || currentFolder.title,
    };
    const removing = isSlideshowFolder(folder.serverUdn, folder.objectId);
    document.querySelectorAll('.dropdown-menu.active').forEach(d => d.classList.remove('active'));
    try {
        await changeSlideshowFolders(removing ? { remove: folder } : { add: folder });
        const n = slideshowFolderList().length;
        showToast(removing ? `Removed "${folder.pathName}" from the slideshow`
            : `Added "${folder.pathName}" to the slideshow${n > 1 ? ` (${n} folders)` : ''}`, 'success', 2500);
    } catch (err) {
        console.error('Failed to change the slideshow folders:', err);
        showToast(err.message);
    }
}

// Settings → Slideshow: the folders, with where each is and a button to take it out
function renderSlideshowFolders() {
    const list = document.getElementById('slideshow-folders-list');
    if (!list) return;
    const folders = slideshowFolderList();
    const serverName = udn => (currentDevices || []).find(d => d.udn === udn)?.friendlyName || 'A server that isn\'t on the network';
    list.innerHTML = folders.length ? folders.map((f, i) => `
        <div class="slideshow-folder-row">
            <div class="slideshow-folder-text">
                <span class="slideshow-folder-path">${escapeHtml(f.path || f.pathName || f.objectId)}</span>
                <span class="settings-hint">${escapeHtml(serverName(f.serverUdn))}</span>
            </div>
            <button type="button" class="btn-control btn-small" onclick="removeSlideshowFolder(${i})"
                ${folders.length === 1 ? 'disabled title="The slideshow needs at least one folder"' : 'title="Take this folder out of the slideshow"'}>Remove</button>
        </div>`).join('')
        : '<p class="settings-hint">No folders yet.</p>';
}

async function removeSlideshowFolder(i) {
    const folder = slideshowFolderList()[i];
    if (!folder) return;
    try {
        await changeSlideshowFolders({ remove: folder });
    } catch (err) {
        showToast(err.message);
    }
}


// Highlight the active tab (Media whenever the library is showing) and the Music/Photos/Videos
// switch inside it, and show them only when a media server is available to browse.
function updateBrowserModeTabs() {
    const bar = document.getElementById('library-mode-tabs');
    if (!bar) return;
    const hasServer = !!selectedServerUdn &&
        (currentDevices || []).some(d => d.udn === selectedServerUdn && d.isServer);
    bar.hidden = !hasServer;
    const activeTab = appView || 'media';
    bar.querySelectorAll('.lib-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.mode === activeTab);
    });
    const modeSwitch = document.getElementById('media-mode-switch');
    if (modeSwitch) {
        modeSwitch.hidden = !hasServer;
        modeSwitch.querySelectorAll('.media-mode-btn').forEach(btn => {
            const on = btn.dataset.mode === currentBrowserMode;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
    }
    // On a narrow screen the tabs scroll sideways: keep the selected one in view
    const active = bar.querySelector('.lib-tab.active');
    if (active && !bar.hidden) {
        const left = active.offsetLeft - bar.offsetLeft;
        if (left < bar.scrollLeft || left + active.offsetWidth > bar.scrollLeft + bar.clientWidth) {
            bar.scrollTo({ left: left - (bar.clientWidth - active.offsetWidth) / 2, behavior: 'smooth' });
        }
    }
    updateTabOverflow();
}

// Energy, Petrol and Health show nothing without a login, so their tabs (hidden in the page to begin
// with) only appear once it's been entered in Settings. If the server can't say, they're all shown.
async function loadConfiguredTabs() {
    let configured = null;
    try {
        const res = await fetch('/api/tabs/configured');
        if (res.ok) configured = await res.json();
    } catch (err) {
        console.warn('Failed to check which tabs are set up:', err);
    }
    for (const mode of ['energy', 'petrol', 'health']) {
        document.querySelector(`#library-mode-tabs .lib-tab[data-mode="${mode}"]`).hidden = configured?.[mode] === false;
    }
    updateTabOverflow();
}
loadConfiguredTabs();

// Fades the ends of the tab bar that have more tabs scrolled off them
function updateTabOverflow() {
    const bar = document.getElementById('library-mode-tabs');
    if (!bar) return;
    bar.classList.toggle('more-left', bar.scrollLeft > 1);
    bar.classList.toggle('more-right', bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1);
}
document.getElementById('library-mode-tabs')?.addEventListener('scroll', updateTabOverflow, { passive: true });

// With a mouse the tab bar can be dragged sideways, or scrolled with the wheel (touch scrolls it natively)
(function dragScrollTabs() {
    const bar = document.getElementById('library-mode-tabs');
    if (!bar) return;
    let drag = null; // { x, left, moved }
    let justDragged = false;
    bar.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'mouse' || e.button !== 0 || bar.scrollWidth <= bar.clientWidth) return;
        drag = { x: e.clientX, left: bar.scrollLeft, moved: false, id: e.pointerId };
    });
    bar.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x;
        if (!drag.moved && Math.abs(dx) < 5) return; // a small wobble is still a click
        if (!drag.moved) { drag.moved = true; bar.setPointerCapture(e.pointerId); bar.style.cursor = 'grabbing'; }
        bar.scrollLeft = drag.left - dx;
    });
    const end = () => {
        if (!drag) return;
        justDragged = drag.moved;
        drag = null;
        bar.style.cursor = '';
        setTimeout(() => { justDragged = false; }, 0);
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    // Letting go after a drag shouldn't also switch to the tab under the mouse
    bar.addEventListener('click', e => {
        if (justDragged) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    bar.addEventListener('dragstart', e => e.preventDefault());
    bar.addEventListener('wheel', e => {
        if (bar.scrollWidth <= bar.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        e.preventDefault();
        bar.scrollLeft += e.deltaY;
    }, { passive: false });
})();
window.addEventListener('resize', updateTabOverflow);
document.fonts?.ready.then(updateTabOverflow); // the tabs widen once the web font arrives

// Calendar and Recipes tabs are full views that take the place of the browser/player
// layout. appView is the one showing, or null for the normal layout.
let appView = null;
const APP_VIEWS = { calendar: 'calendar-view', recipes: 'recipes-view', smarthome: 'smarthome-view', energy: 'energy-view', petrol: 'petrol-view', health: 'health-view', games: 'games-view', alarms: 'alarms-view', passwords: 'passwords-view', inventory: 'inventory-view', lists: 'lists-view', settings: 'settings-view' };

function setAppView(view) {
    if (appView === 'settings' && view !== 'settings') leaveSettings();
    if (appView === 'lists' && view !== 'lists') leaveLists();
    appView = view;
    for (const [name, id] of Object.entries(APP_VIEWS)) document.getElementById(id).hidden = name !== view;
    document.querySelector('.main-layout').hidden = !!view;
    if (floatingBtn) floatingBtn.style.visibility = view ? 'hidden' : '';
    updateBrowserModeTabs();
    if (slideshow) slideshow.resetIdleTimer(); // the slideshow waits while a game is being played
}

// Calendar tab: a month view, or three weeks from the current one
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let calendarWeekStart = startOfCalendarWeek(new Date());
let calendarRange = localStorage.getItem('calendarRange') === 'weeks' ? 'weeks' : 'month';
const CALENDAR_WEEKS_SHOWN = 3;

let calendarRenderToken = 0;
// Three weeks have taller rows than a month, so each day fits more
const calendarMaxEventsPerDay = () => calendarRange === 'weeks' ? 6 : 3;

// Weeks start on Monday
function startOfCalendarWeek(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7);
}

// Calendar tab: entries and subscribed calendars, but no meals.
// Meals tab's Calendar: only meal entries, without tags or subscribed calendars.
// There's one calendar panel, moved into whichever tab is showing it.
let calendarMeals = false;
const MEAL_ENTRY_COLOR = '#f59e0b';

// A meal shows its name, or else its item, with any portion other than the item's own: "Mince & Gravy (1.5×)"
const mealPartTitle = p => `${p.name}${(p.times || 1) !== 1 ? ` (${Number(p.times.toFixed(2))}×)` : ''}`;
const mealEntryTitle = meal => `${(meal.times || 1) !== 1 ? `${Number(meal.times.toFixed(2))} × ` : ''}${meal.name || meal.parts.map(mealPartTitle).join(', ') || 'Meal'}`;

function showCalendar() {
    openCalendarView(false);
    setAppView('calendar');
}

function openCalendarView(meals) {
    const now = new Date();
    calendarMeals = meals;
    calendarMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    calendarWeekStart = startOfCalendarWeek(now);
    document.getElementById(meals ? 'meals-pane-calendar' : 'calendar-view')
        .appendChild(document.getElementById('calendar-panel'));
    renderCalendarMealsFamily();
    renderCalendar();
    if (meals) loadMealDayFamily();
}

const calendarDateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Spread events over the days they cover. All-day dates are "YYYY-MM-DD" with an
// exclusive end; timed events are instants, placed in this browser's timezone.
function groupCalendarEvents(events, gridStart, gridEnd) {
    const byDay = new Map();
    for (const ev of events) {
        let first, last;
        if (ev.allDay) {
            const [sy, sm, sd] = ev.start.split('-').map(Number);
            const [ey, em, ed] = ev.end.split('-').map(Number);
            first = new Date(sy, sm - 1, sd);
            last = new Date(ey, em - 1, ed - 1);
            if (last < first) last = first;
        } else {
            const s = new Date(ev.start);
            const e = new Date(ev.end);
            first = new Date(s.getFullYear(), s.getMonth(), s.getDate());
            // An event ending exactly at midnight doesn't spill into the next day
            const endAdj = e > s ? new Date(e.getTime() - 1) : s;
            last = new Date(endAdj.getFullYear(), endAdj.getMonth(), endAdj.getDate());
        }
        const d = first < gridStart ? new Date(gridStart) : new Date(first);
        for (; d <= last && d < gridEnd; d.setDate(d.getDate() + 1)) {
            const key = calendarDateKey(d);
            if (!byDay.has(key)) byDay.set(key, []);
            byDay.get(key).push(ev);
        }
    }
    return byDay;
}

// Calendars hidden with the sidebar tickboxes; a per-browser preference
function getHiddenCalendars() {
    try { return new Set(JSON.parse(localStorage.getItem('calendarHidden') || '[]')); } catch (e) { return new Set(); }
}

// Entry tags unticked in the sidebar; likewise per browser
function getHiddenCalendarTags() {
    try { return new Set(JSON.parse(localStorage.getItem('calendarHiddenTags') || '[]')); } catch (e) { return new Set(); }
}

function setCalendarTagHidden(tag, hidden) {
    const set = getHiddenCalendarTags();
    hidden ? set.add(tag) : set.delete(tag);
    try { localStorage.setItem('calendarHiddenTags', JSON.stringify([...set])); } catch (e) { }
    drawCalendarEvents();
}

function setCalendarHidden(id, hidden) {
    const set = getHiddenCalendars();
    hidden ? set.add(id) : set.delete(id);
    try { localStorage.setItem('calendarHidden', JSON.stringify([...set])); } catch (e) { }
    drawCalendarEvents();
}

// The calendars and events last loaded for the month on screen, so toggling a
// calendar can redraw without fetching again
let calendarLoaded = null; // { cals, events, errors, gridStart, gridEnd }
let calendarTagColors = {}; // { tag: colour } for entry tags

const CALENDAR_PALETTE_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <circle cx="13.5" cy="6.5" r="1.5"></circle><circle cx="17.5" cy="10.5" r="1.5"></circle>
    <circle cx="8.5" cy="7.5" r="1.5"></circle><circle cx="6.5" cy="12.5" r="1.5"></circle>
    <path d="M12 2a10 10 0 0 0 0 20c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a6 6 0 0 0 6-6c0-4.9-4.5-8.6-10-8.6z"></path>
</svg>`;

// One sidebar row: a show/hide tickbox in the item's colour, plus a colour button.
// items: [{ key, label, color, hidden }]; handlers get the item's key.
function renderCalendarSidebarRows(list, items, { onToggle, onPreview, onSave }) {
    list.innerHTML = items.map((item, i) => `
        <div class="calendar-sidebar-row" data-i="${i}" style="--event-color: ${escapeHtml(item.color)}">
            <label class="calendar-toggle" title="${escapeHtml(item.label)}">
                <input type="checkbox" class="calendar-toggle-box" ${item.hidden ? '' : 'checked'}>
                <span class="calendar-toggle-swatch"></span>
                <span class="calendar-toggle-name">${escapeHtml(item.label)}</span>
            </label>
            <label class="calendar-color-btn" title="Change colour">
                ${CALENDAR_PALETTE_ICON}
                <input type="color" class="calendar-color-pick" value="${escapeHtml(item.color)}" aria-label="Colour for ${escapeHtml(item.label)}">
            </label>
        </div>`).join('');
    list.querySelectorAll('.calendar-sidebar-row').forEach(row => {
        const item = items[Number(row.dataset.i)];
        row.querySelector('.calendar-toggle-box').onchange = e => onToggle(item.key, !e.target.checked);
        const pick = row.querySelector('.calendar-color-pick');
        // While the picker is open, recolour without rebuilding the sidebar (that would close it)
        pick.oninput = () => { row.style.setProperty('--event-color', pick.value); onPreview(item.key, pick.value); };
        pick.onchange = () => { row.style.setProperty('--event-color', pick.value); onSave(item.key, pick.value); };
    });
}

function renderCalendarSidebar(cals, tags) {
    const hiddenCals = getHiddenCalendars();
    const hiddenTags = getHiddenCalendarTags();
    renderCalendarSidebarRows(document.getElementById('calendar-sidebar-list'),
        cals.map(c => ({ key: c.id, label: c.name, color: c.color, hidden: hiddenCals.has(c.id) })),
        { onToggle: setCalendarHidden, onPreview: previewCalendarColor, onSave: saveCalendarColor });
    renderCalendarSidebarRows(document.getElementById('calendar-sidebar-tags'),
        tags.map(t => ({ key: t, label: `#${t}`, color: calendarTagColors[t] || '#6366f1', hidden: hiddenTags.has(t) })),
        { onToggle: setCalendarTagHidden, onPreview: previewTagColor, onSave: saveTagColor });
    document.getElementById('calendar-sidebar-cals-heading').hidden = !cals.length;
    document.getElementById('calendar-sidebar-tags-heading').hidden = !tags.length;
    document.getElementById('calendar-sidebar').hidden = !cals.length && !tags.length;
}

function showCalendarColorError(err) {
    const statusEl = document.getElementById('calendar-status');
    statusEl.className = 'calendar-status error';
    statusEl.textContent = `Couldn't save the colour: ${err.message}`;
}

function previewCalendarColor(id, color) {
    const cal = calendarLoaded?.cals.find(c => c.id === id);
    if (cal) cal.color = color;
    drawCalendarEvents();
}

async function saveCalendarColor(id, color) {
    previewCalendarColor(id, color);
    try {
        const res = await fetch(`/api/calendars/${encodeURIComponent(id)}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ color })
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
    } catch (err) {
        showCalendarColorError(err);
    }
}

function previewTagColor(tag, color) {
    calendarTagColors[tag] = color;
    drawCalendarEvents();
}

async function saveTagColor(tag, color) {
    previewTagColor(tag, color);
    try {
        const res = await fetch('/api/calendar-entries/tag-color', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tag, color })
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
    } catch (err) {
        showCalendarColorError(err);
    }
}

// An entry is drawn in the colour of its first tag that's ticked
function entryColor(entry, hiddenTags) {
    const tag = entry.tags.find(t => !hiddenTags.has(t)) || entry.tags[0];
    return calendarTagColors[tag] || '#6366f1';
}

function drawCalendarEvents() {
    if (!calendarLoaded) return;
    const { cals, events, gridStart, gridEnd } = calendarLoaded;
    const hidden = getHiddenCalendars();
    const colors = Object.fromEntries(cals.map(c => [c.id, c.color]));
    const names = Object.fromEntries(cals.map(c => [c.id, c.name]));
    // An entry stays visible while at least one of its tags is ticked (meals have no tag filter)
    const hiddenTags = getHiddenCalendarTags();
    const visible = ev => calendarMeals ? mealDayForPerson(ev) : (ev.entry ? ev.entry.tags.some(t => !hiddenTags.has(t)) : !hidden.has(ev.calendarId));
    const byDay = groupCalendarEvents(events.filter(visible), gridStart, gridEnd);
    const timeFmt = { hour: '2-digit', minute: '2-digit' };

    document.querySelectorAll('#calendar-grid .calendar-day').forEach(cell => {
        const dayEvents = byDay.get(cell.dataset.date) || [];
        const list = calendarMeals ? mealCalendarPersonEvents(dayEvents, cell.dataset.date) : dayEvents;
        cell.querySelectorAll('.calendar-event, .calendar-more').forEach(el => el.remove());
        // A "+1 more" row would take the same space as the one event it hides, so show that instead
        const maxEvents = calendarMaxEventsPerDay();
        const shown = list.length > maxEvents + 1 ? maxEvents : list.length;
        list.slice(0, shown).forEach(ev => {
            const el = document.createElement('div');
            el.className = 'calendar-event' + (ev.allDay ? ' all-day' : '') + (ev.planned ? ' planned' : '');
            el.style.setProperty('--event-color', ev.mealPerson || ev.entry?.meal || ev.planned ? MEAL_ENTRY_COLOR
                : ev.entry ? entryColor(ev.entry, hiddenTags) : (colors[ev.calendarId] || 'var(--primary)'));
            const time = ev.allDay ? '' : new Date(ev.start).toLocaleTimeString(undefined, timeFmt);
            if (time) {
                const t = document.createElement('span');
                t.className = 'calendar-event-time';
                t.textContent = time;
                el.appendChild(t);
            }
            el.appendChild(document.createTextNode(ev.title));
            if (ev.mealPerson) {
                el.title = ev.tooltip;
            } else if (ev.entry) {
                el.classList.add('local-entry');
                el.dataset.entryId = ev.entry.id;
                if (ev.entry.repeat) el.classList.add('repeating');
                const meal = ev.entry.meal;
                el.title = meal
                    ? [ev.title, meal.name ? meal.parts.map(p => p.name).join(', ') : '',
                        meal.family.length ? `For ${meal.family.map(f => f.name).join(', ')}` : ev.entry.people ? `For ${ev.entry.people}` : '',
                        describeCalendarRepeat(ev.entry.repeat)].filter(Boolean).join('\n')
                    : [ev.title, ev.entry.description, describeCalendarRepeat(ev.entry.repeat), ev.entry.tags.map(t => `#${t}`).join(' ')].filter(Boolean).join('\n');
            } else if (ev.planned) {
                el.title = [ev.title, ev.planned.name ? ev.planned.parts.map(p => p.name).join(', ') : '',
                    `From the meal plan (day ${ev.planned.day + 1}). Click the day to add it.`].filter(Boolean).join('\n');
            } else {
                el.title = [ev.title, ev.allDay ? 'All day' : time, ev.location, names[ev.calendarId]].filter(Boolean).join('\n');
            }
            cell.appendChild(el);
        });
        if (list.length > shown) {
            const more = document.createElement('div');
            more.className = 'calendar-more';
            more.textContent = `+${list.length - shown} more`;
            more.title = list.slice(shown).map(ev => ev.title).join('\n');
            cell.appendChild(more);
        }
    });
    if (mealDayDate) renderMealDayView();
}

// A day on the Meals calendar: one row per person, with the calories of all their meals that day
// (the meals are in its tooltip and the day view). A meal not set for anyone counts for everyone
// picked; with no family set up, it's shown under who it says it's for, or Everyone.
// Where Google Health has the person's active calories for the day, the row shows
// MEALS − ACTIVITY = RESULT.
function mealCalendarPersonEvents(list, date) {
    const picked = mealDayFamily.filter(f => !mealDayPeople || mealDayPeople.has(f.id));
    const people = new Map(); // key -> { name, rows, meals, planned }
    const add = (key, name, ev, rows) => {
        if (!people.has(key)) people.set(key, { name, rows: [], meals: [], planned: true });
        const p = people.get(key);
        p.rows.push(...rows);
        p.meals.push(mealDayAbout(ev).name);
        if (!ev.planned) p.planned = false;
    };
    for (const ev of list) {
        const meal = ev.entry?.meal || ev.planned;
        const rows = mealDayRows(meal);
        const forWhom = meal.family?.length
            ? meal.family.filter(f => !mealDayPeople || mealDayPeople.has(f.id))
            : picked;
        if (forWhom.length) forWhom.forEach(f => add(f.id, f.name, ev, rows));
        else { const who = ev.entry?.people || 'Everyone'; add(`name:${who}`, who, ev, rows); }
    }
    // In the family's order, then anyone else
    const order = id => { const i = mealDayFamily.findIndex(f => f.id === id); return i < 0 ? Infinity : i; };
    const n = v => Math.round(v).toLocaleString();
    return [...people.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([key, p]) => {
        const t = sumNutrition(p.rows);
        const active = mealCalendarActiveKcal(key, date);
        const label = !t.counted ? p.name
            : active ? `${p.name} · ${n(t.kcal)} − ${n(active)} = ${n(t.kcal - active)} kcal`
            : `${p.name} · ${n(t.kcal)} kcal`;
        const about = t.counted && active ? `${n(t.kcal)} kcal eaten − ${n(active)} kcal active (Google Health) = ${n(t.kcal - active)} kcal` : '';
        return { allDay: true, planned: p.planned, mealPerson: true, title: label,
            tooltip: [label, about, ...p.meals, p.planned ? 'From the meal plan. Click the day to add it.' : ''].filter(Boolean).join('\n') };
    });
}

// A family member's active calories burned on a day, from Google Health (null if not linked or
// not known). Meals reads them for just the days it shows (/api/health/active), which can reach
// further back than the Health tab's figures; those are used too where they're newer.
const mealHealthActive = {}; // personId -> { 'YYYY-MM-DD': kcal or null }
const mealHealthAsked = new Map(); // 'start/end' -> when it was last read
function mealCalendarActiveKcal(personId, date) {
    const tab = healthData?.people?.find(p => p.id === personId)?.days?.find(d => d.date === date)?.activeKcal;
    return tab || mealHealthActive[personId]?.[date] || null;
}

// The linked people with active calories read for any of Meals' days
const mealHealthPeople = () => new Set([...Object.keys(mealHealthActive),
    ...(healthData?.people || []).filter(p => p.days).map(p => p.id)]);

// Reads the active calories for the days from start up to (not including) end, Dates or
// 'YYYY-MM-DD', unless they were read in the last little while. Resolves true if anything came back.
async function loadMealHealthActive(start, end) {
    const range = `${typeof start === 'string' ? start : calendarDateKey(start)}/${typeof end === 'string' ? end : calendarDateKey(end)}`;
    if (Date.now() - (mealHealthAsked.get(range) || 0) < HEALTH_REFRESH_MS) return false;
    mealHealthAsked.set(range, Date.now());
    const [from, to] = range.split('/');
    try {
        const res = await fetch(`/api/health/active?start=${from}&end=${to}`);
        const data = res.ok ? await res.json() : null;
        if (!data?.configured) return false;
        let any = false;
        for (const p of data.people) {
            if (!p.days) continue;
            mealHealthActive[p.id] = { ...mealHealthActive[p.id], ...p.days };
            any = true;
        }
        return any;
    } catch (e) {
        mealHealthAsked.delete(range);
        return false;
    }
}

// The days the Meals calendar is showing
function loadMealCalendarHealth() {
    const loaded = calendarLoaded;
    if (!calendarMeals || !loaded) return;
    loadMealHealthActive(loaded.gridStart, loaded.gridEnd).then(any => {
        if (any && calendarMeals && calendarLoaded === loaded) drawCalendarEvents();
    });
}

function entryToCalendarEvent(entry) {
    const [y, m, d] = entry.date.split('-').map(Number);
    return { calendarId: null, title: entry.meal ? mealEntryTitle(entry.meal) : entry.title, allDay: true, start: entry.date, end: calendarDateKey(new Date(y, m - 1, d + 1)), entry };
}

// From today on, a day with no meal yet shows the meal plan's meal for it, faded
function plannedMealEvents(mealEvents, gridStart, gridEnd) {
    if (!mealPlan?.startDate || !mealPlan.days.length) return [];
    const taken = new Set(mealEvents.map(ev => ev.start));
    const today = calendarDateKey(new Date());
    const out = [];
    for (const d = new Date(gridStart); d < gridEnd; d.setDate(d.getDate() + 1)) {
        const key = calendarDateKey(d);
        const planned = key >= today && !taken.has(key) && mealPlanDayFor(key);
        if (planned) out.push({ calendarId: null, title: mealEntryTitle(planned), allDay: true, start: key,
            end: calendarDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)), planned });
    }
    return out;
}

async function loadCalendarEvents(gridStart, gridEnd, token) {
    const statusEl = document.getElementById('calendar-status');
    calendarLoaded = null;
    const range = `start=${calendarDateKey(gridStart)}&end=${calendarDateKey(gridEnd)}`;
    const meals = calendarMeals;
    try {
        if (meals) {
            const [entryData, plan] = await Promise.all([
                fetch(`/api/calendar-entries?${range}`).then(r => r.json()),
                fetch('/api/meal-plan').then(r => r.json()).catch(() => null),
                loadMealNutritionData()
            ]);
            if (token !== calendarRenderToken) return;
            mealPlan = plan;
            document.getElementById('calendar-sidebar').hidden = true;
            const mealEvents = (entryData.entries || []).filter(entry => entry.meal).map(entryToCalendarEvent);
            calendarLoaded = { cals: [], events: [...mealEvents, ...plannedMealEvents(mealEvents, gridStart, gridEnd)], gridStart, gridEnd };
            drawCalendarEvents();
            loadMealCalendarHealth();
            statusEl.className = 'calendar-status';
            statusEl.textContent = mealPlan?.startDate && mealPlan.days.length
                ? 'Click a day to see its meals and plan more. Faded meals are from the Meal Plan.'
                : 'Click a day to see its meals and plan more.';
            return;
        }
        const [cals, entryData, tagData] = await Promise.all([
            fetch('/api/calendars').then(r => r.json()),
            fetch(`/api/calendar-entries?${range}`).then(r => r.json()),
            fetch('/api/calendar-entries/tags').then(r => r.json())
        ]);
        if (token !== calendarRenderToken) return;
        calendarTagColors = tagData.colors || {};
        renderCalendarSidebar(cals, tagData.tags || []);

        // This app's entries go first, so they aren't the ones pushed into "+N more". Meals are on the Meals tab.
        const entryEvents = (entryData.entries || []).filter(entry => !entry.meal).map(entryToCalendarEvent);
        calendarLoaded = { cals, events: entryEvents, gridStart, gridEnd };
        drawCalendarEvents();

        if (!cals.length) {
            statusEl.className = 'calendar-status';
            statusEl.textContent = 'Click a day to add an entry. Google calendars can be added in Server Settings → Calendars.';
            return;
        }
        statusEl.className = 'calendar-status';
        statusEl.textContent = 'Loading events…';
        const res = await fetch(`/api/calendars/events?${range}`);
        const data = await res.json();
        if (token !== calendarRenderToken) return;
        if (!res.ok) throw new Error(data.error || 'Failed to load events');

        calendarLoaded = { cals, events: [...entryEvents, ...data.events], gridStart, gridEnd };
        drawCalendarEvents();

        const names = Object.fromEntries(cals.map(c => [c.id, c.name]));
        if (data.errors && data.errors.length) {
            statusEl.className = 'calendar-status error';
            statusEl.textContent = `Couldn't load: ${data.errors.map(e => names[e.calendarId] || 'a calendar').join(', ')}`;
        } else {
            statusEl.textContent = '';
        }
    } catch (err) {
        if (token !== calendarRenderToken) return;
        statusEl.className = 'calendar-status error';
        statusEl.textContent = `Couldn't load events: ${err.message}`;
    }
}

// -1 / +1 steps a month (or a week in the three-week view); 0 jumps back to the current one
function changeCalendarMonth(step) {
    const now = new Date();
    if (calendarRange === 'weeks') {
        calendarWeekStart = step === 0
            ? startOfCalendarWeek(now)
            : new Date(calendarWeekStart.getFullYear(), calendarWeekStart.getMonth(), calendarWeekStart.getDate() + step * 7);
    } else {
        calendarMonth = step === 0
            ? new Date(now.getFullYear(), now.getMonth(), 1)
            : new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + step, 1);
    }
    renderCalendar();
}

// Switching view starts from the current week or month
function setCalendarRange(range) {
    calendarRange = range === 'weeks' ? 'weeks' : 'month';
    try { localStorage.setItem('calendarRange', calendarRange); } catch (e) { }
    changeCalendarMonth(0);
}

function renderCalendar() {
    const weeks = calendarRange === 'weeks';
    const unit = weeks ? 'week' : 'month';
    document.getElementById('calendar-range-select').value = calendarRange;
    document.getElementById('calendar-prev-btn').title = `Previous ${unit}`;
    document.getElementById('calendar-next-btn').title = `Next ${unit}`;
    document.querySelector('#calendar-panel .calendar-today-btn').title = `Go to the current ${unit}`;

    let gridStart, cellCount, month;
    if (weeks) {
        gridStart = calendarWeekStart;
        cellCount = CALENDAR_WEEKS_SHOWN * 7;
        const last = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + cellCount - 1);
        const sameYear = last.getFullYear() === gridStart.getFullYear();
        document.getElementById('calendar-title').textContent =
            `${gridStart.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} – ` +
            last.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } else {
        const year = calendarMonth.getFullYear();
        month = calendarMonth.getMonth();
        document.getElementById('calendar-title').textContent =
            calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        const leading = (new Date(year, month, 1).getDay() + 6) % 7;
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        gridStart = new Date(year, month, 1 - leading);
        cellCount = Math.ceil((leading + daysInMonth) / 7) * 7;
    }

    // Weeks start on Monday
    const weekdayNames = [];
    for (let i = 0; i < 7; i++) {
        weekdayNames.push(new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' })); // 1 Jan 2024 was a Monday
    }

    const today = new Date();
    let html = weekdayNames.map(n => `<div class="calendar-weekday">${n}</div>`).join('');
    for (let i = 0; i < cellCount; i++) {
        const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        const classes = ['calendar-day'];
        if (!weeks && d.getMonth() !== month) classes.push('other-month');
        if (d.toDateString() === today.toDateString()) classes.push('today');
        // Three weeks can span two months, so name the month on its first day (and on the first cell)
        const num = weeks && (i === 0 || d.getDate() === 1)
            ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
            : d.getDate();
        html += `<div class="${classes.join(' ')}" data-date="${calendarDateKey(d)}"><span class="calendar-day-num">${num}</span></div>`;
    }
    document.getElementById('calendar-grid').innerHTML = html;

    const gridEnd = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + cellCount);
    loadCalendarEvents(gridStart, gridEnd, ++calendarRenderToken);
}

// --- Calendar entries: click empty space in a day to add one, click an entry to edit it ---
let calendarEntryEditing = null; // { id|null, date, tags: [] }
let calendarEntryTagOptions = [];

function onCalendarGridClick(event) {
    // On the Meals calendar a click anywhere in a day opens that day
    if (calendarMeals) {
        const cell = event.target.closest('.calendar-day');
        if (cell) openMealDayView(cell.dataset.date);
        return;
    }
    const entryEl = event.target.closest('.calendar-event.local-entry');
    if (entryEl) {
        const ev = calendarLoaded?.events.find(e => e.entry && e.entry.id === entryEl.dataset.entryId);
        if (ev) openCalendarEntryModal(entryEl.closest('.calendar-day')?.dataset.date || ev.entry.date, ev.entry);
        return;
    }
    // Google events and "+N more" aren't editable, so clicks on them do nothing
    if (event.target.closest('.calendar-event:not(.planned), .calendar-more')) return;
    const cell = event.target.closest('.calendar-day');
    if (cell) openCalendarEntryModal(cell.dataset.date);
}

const formatCalendarDate = ymd => {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

// "Every 2 weeks until 3 March 2027"
function describeCalendarRepeat(repeat) {
    if (!repeat) return '';
    const n = repeat.interval;
    const text = n === 1 ? `Every ${repeat.unit}` : `Every ${n} ${repeat.unit}s`;
    return repeat.until ? `${text} until ${formatCalendarDate(repeat.until)}` : text;
}

function updateCalendarEntryRepeatUI() {
    const repeating = !!document.getElementById('calendar-entry-repeat-unit').value;
    document.querySelectorAll('#calendar-entry-modal .calendar-entry-repeat-on').forEach(el => { el.hidden = !repeating; });
    document.getElementById('calendar-entry-date-heading').textContent = repeating ? 'Starts' : 'Date';
    // A meal plan repeat runs within the plan, so it has no end date
    if (calendarEntryEditing?.planDay != null) document.getElementById('calendar-entry-repeat-until-row').hidden = true;
}

// --- This occurrence | Every occurrence, for a repeating entry opened from one of its dates ---
// 'one' edits or deletes just that date (it becomes an entry of its own); 'all' changes the series
function setCalendarEntryScope(scope) {
    const editing = calendarEntryEditing;
    if (editing?.planDay != null) return setMealPlanScope(scope);
    if (!editing?.occurrence) return;
    // Keep whatever date was typed for the scope being left
    const dateInput = document.getElementById('calendar-entry-date');
    if (editing.scope === 'one') editing.occurrenceDate = dateInput.value;
    else if (editing.scope === 'all') editing.date = dateInput.value;
    editing.scope = scope;

    const one = scope === 'one';
    document.querySelectorAll('#calendar-entry-modal .calendar-entry-scope-btn').forEach(btn => {
        const on = btn.dataset.scope === scope;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on);
    });
    dateInput.value = one ? editing.occurrenceDate : editing.date;
    document.getElementById('calendar-entry-repeat-group').hidden = one;
    document.getElementById('calendar-entry-date-heading').textContent = one ? 'Date' : 'Starts';
    document.getElementById('calendar-entry-series-note').textContent = one
        ? 'Only this date changes. The other occurrences stay as they are.'
        : 'Changes apply to every occurrence.';
    document.getElementById('calendar-entry-delete-btn').textContent = one ? 'Delete This One' : 'Delete All';
    setCalendarSettingsStatus('calendar-entry-status', '', false);
}

// --- Entry or meal: a normal entry (Calendar tab) has a title, description and tags; a meal
// (the Meals tab's calendar) has an optional name, one or more items and the family it's for ---
let calendarEntryKind = 'entry';
let calendarFamilyOptions = [];    // every family member: [{ id, name }]

function setCalendarEntryKind(kind) {
    calendarEntryKind = kind;
    document.getElementById('calendar-entry-normal-fields').hidden = kind !== 'entry';
    document.getElementById('calendar-entry-tags-group').hidden = kind !== 'entry';
    document.getElementById('calendar-entry-meal-fields').hidden = kind !== 'meal';
    setCalendarSettingsStatus('calendar-entry-status', '', false);
}

// The items (into ingredientList) and family to choose from. A person on the meal who's missing
// from the list still shows, so they aren't lost.
async function loadCalendarEntryMealOptions(meal) {
    const [family, items] = await Promise.all([
        fetch('/api/games/players').then(r => r.json()).catch(() => []),
        fetch('/api/ingredients').then(r => r.json()).then(d => d.ingredients).catch(() => null)
    ]);
    calendarFamilyOptions = Array.isArray(family) ? family.map(f => ({ id: f.id, name: f.name })) : [];
    if (items) ingredientList = items;
    for (const f of meal?.family || []) if (!calendarFamilyOptions.some(o => o.id === f.id)) calendarFamilyOptions.push(f);
}

// The meal's one item, what it is, its portion (- 1.5 × +, for a bigger or smaller serving than the
// item's own) and Edit to change the item in the item dialog; the search box under it picks another
const MEAL_PORTION_STEP = 0.25;
const MEAL_PORTION_MAX = 10;

function renderCalendarEntryParts() {
    const editing = calendarEntryEditing;
    const list = document.getElementById('calendar-entry-parts');
    list.innerHTML = editing.parts.map((p, i) => {
        const item = itemById(p.id);
        const summary = item ? itemSummary(item) : '';
        const portion = mealPartTimes(p, item);
        return `
        <li class="calendar-entry-part" data-i="${i}">
            <span class="calendar-entry-part-name">${item?.parts ? ITEM_GROUP_ICON : ''}${escapeHtml(item?.name || p.name)}${confirmedStar(item)}
                ${summary ? `<span class="meal-item-result-kind">${escapeHtml(summary)}</span>` : ''}</span>
            <span class="meal-day-count" title="Portion: bigger or smaller than the item's own serving">
                <button type="button" class="recipe-ingredient-btn" data-step="-1" title="Smaller" ${portion <= MEAL_PORTION_STEP ? 'disabled' : ''}>−</button>
                <span class="meal-day-times">${formatTimes(portion)}</span>
                <button type="button" class="recipe-ingredient-btn" data-step="1" title="Bigger" ${portion >= MEAL_PORTION_MAX ? 'disabled' : ''}>+</button>
            </span>
            ${item ? '<button type="button" class="btn-control ghost btn-small" data-act="open" title="Edit this item">Edit</button>' : ''}
        </li>`;
    }).join('');
    list.querySelectorAll('.calendar-entry-part').forEach(row => {
        const part = editing.parts[Number(row.dataset.i)];
        const open = row.querySelector('[data-act="open"]');
        if (open) open.onclick = () => openMealPartFromEntry(part);
        row.querySelectorAll('[data-step]').forEach(btn => {
            btn.onclick = () => {
                const item = itemById(part.id);
                // To the next quarter up or down; one made of others keeps how many of it here, not in its amount
                const current = mealPartTimes(part, item);
                const next = Number(btn.dataset.step) > 0
                    ? Math.floor(current / MEAL_PORTION_STEP + 1e-9) * MEAL_PORTION_STEP + MEAL_PORTION_STEP
                    : Math.ceil(current / MEAL_PORTION_STEP - 1e-9) * MEAL_PORTION_STEP - MEAL_PORTION_STEP;
                if (item?.parts) part.amount = '';
                part.times = Math.max(MEAL_PORTION_STEP, Math.min(MEAL_PORTION_MAX, next));
                renderCalendarEntryParts();
            };
        });
    });
    document.getElementById('calendar-entry-part-search').placeholder =
        editing.parts.length ? 'Change the item — type to search…' : 'Choose an item — type to search…';
    renderMealItemPicker();
}

// --- Finding an item to add to a meal: every word typed must be in its name (or the name of
// something it's made of), names starting with what's typed first, then "+ New item" to make one ---
let mealItemPickerRows = [];   // the item ids listed, then "new"
let mealItemPickerIndex = 0;   // the one Enter takes, moved with the arrow keys

// open: show the list if it's hidden; fromTyping: highlight the first match again
function renderMealItemPicker(open = false, fromTyping = false) {
    const editing = calendarEntryEditing;
    const input = document.getElementById('calendar-entry-part-search');
    const results = document.getElementById('calendar-entry-part-results');
    if (open) results.hidden = false;
    if (fromTyping) mealItemPickerIndex = 0;
    if (results.hidden || !editing) return;
    const typed = input.value.trim();
    const query = typed.toLowerCase();
    const words = query.split(/\s+/).filter(Boolean);
    const text = i => [i.name, ...(i.parts || []).map(p => p.name)].join(' ').toLowerCase();
    const found = ingredientList
        .filter(i => !editing.parts.some(p => p.id === i.id) && words.every(w => text(i).includes(w)))
        .sort((a, b) => b.name.toLowerCase().startsWith(query) - a.name.toLowerCase().startsWith(query));
    // An item already called what's typed is offered (or noted as the meal's) instead of a new one
    const same = typed ? findIngredientByName(typed) : undefined;
    const sameOnMeal = same && editing.parts.some(p => p.id === same.id);
    if (same && !sameOnMeal && !found.includes(same)) found.unshift(same);
    mealItemPickerRows = [...found.map(i => i.id), ...(same ? [] : ['new'])];
    mealItemPickerIndex = Math.max(0, Math.min(mealItemPickerIndex, mealItemPickerRows.length - 1));
    results.innerHTML = found.map((i, n) => `
        <li role="option" class="meal-item-result${n === mealItemPickerIndex ? ' active' : ''}" data-n="${n}">
            <span class="meal-item-result-name">${escapeHtml(i.name)}${confirmedStar(i)}</span>
            ${i.parts ? '<span class="meal-item-result-kind">made of others</span>' : ''}
        </li>`).join('') + (sameOnMeal ? `
        <li class="meal-item-result meal-item-result-note">${escapeHtml(same.name)} is this meal's item</li>` : same ? '' : `
        <li role="option" class="meal-item-result meal-item-result-new${found.length === mealItemPickerIndex ? ' active' : ''}" data-n="${found.length}">
            ${typed ? `+ New item “${escapeHtml(typed)}”` : '+ New item…'}
        </li>`);
    input.setAttribute('aria-expanded', 'true');
    results.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}

function closeMealItemPicker() {
    document.getElementById('calendar-entry-part-results').hidden = true;
    document.getElementById('calendar-entry-part-search').setAttribute('aria-expanded', 'false');
}

// Up and Down move through the list (opening it), Enter adds the highlighted one, Escape closes it
function mealItemPickerKeydown(event) {
    const results = document.getElementById('calendar-entry-part-results');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (results.hidden) renderMealItemPicker(true, true);
        else {
            const n = mealItemPickerRows.length;
            if (n) mealItemPickerIndex = (mealItemPickerIndex + (event.key === 'ArrowDown' ? 1 : n - 1)) % n;
            renderMealItemPicker();
        }
    } else if (event.key === 'Enter') {
        if (!results.hidden) pickMealItem(mealItemPickerRows[mealItemPickerIndex]);
    } else if (event.key === 'Escape' && !results.hidden) {
        closeMealItemPicker();
        event.stopPropagation();
    } else {
        return;
    }
    event.preventDefault();
}

function pickMealItemAt(event) {
    const row = event.target.closest('.meal-item-result');
    if (row) pickMealItem(mealItemPickerRows[Number(row.dataset.n)]);
}

// Makes it the meal's item, empties the box and closes the list. "new" makes one in the item
// builder, named as typed.
function pickMealItem(id) {
    if (!id) return;
    const input = document.getElementById('calendar-entry-part-search');
    const typed = input.value.trim();
    input.value = '';
    mealItemPickerIndex = 0;
    closeMealItemPicker();
    input.blur();
    setCalendarEntryItem(id, typed);
}

// value: an item's id, or "new" to make one in the item builder (the meal's once saved), starting
// with the name given
function setCalendarEntryItem(value, name = '') {
    if (!calendarEntryEditing || !value) return;
    if (value === 'new') {
        openItemBuilder(null, {
            name,
            onSaved: saved => {
                if (!saved || !calendarEntryEditing) return;
                calendarEntryEditing.parts = [{ id: saved.id, name: saved.name, amount: '', unit: '' }];
                renderCalendarEntryParts();
            }
        });
        return;
    }
    const item = itemById(value);
    if (item && !calendarEntryEditing.parts.some(p => p.id === item.id)) calendarEntryEditing.parts = [{ id: item.id, name: item.name, amount: '', unit: '' }];
    renderCalendarEntryParts();
}

// Each family member as a chip to click on/off
function renderCalendarEntryFamily() {
    const editing = calendarEntryEditing;
    const container = document.getElementById('calendar-entry-family');
    if (!calendarFamilyOptions.length) {
        container.innerHTML = '<span class="settings-hint" style="margin: 0;">No family yet. Add them in Server Settings → Family.</span>';
        return;
    }
    container.innerHTML = calendarFamilyOptions.map((f, i) => {
        const on = editing.family.includes(f.id);
        return `<button type="button" class="calendar-entry-tag-chip${on ? ' selected' : ''}" data-i="${i}" aria-pressed="${on}">${on ? '✓ ' : ''}${escapeHtml(f.name)}</button>`;
    }).join('');
    container.querySelectorAll('.calendar-entry-tag-chip').forEach(el => {
        el.onclick = () => {
            const id = calendarFamilyOptions[Number(el.dataset.i)].id;
            editing.family = editing.family.includes(id) ? editing.family.filter(f => f !== id) : [...editing.family, id];
            renderCalendarEntryFamily();
        };
    });
}

// Opens the item in the item builder over the meal; a change to it shows here, and deleting it
// takes it out of the meal
function openMealPartFromEntry(part) {
    openItemBuilder(itemById(part.id), {
        onSaved: saved => {
            if (!calendarEntryEditing) return;
            if (!saved) calendarEntryEditing.parts = calendarEntryEditing.parts.filter(p => p.id !== part.id);
            else part.name = saved.name;
            renderCalendarEntryParts();
        }
    });
}


// date: the day clicked. For a repeating entry that's one occurrence, and the dialog can change
// or delete just it, or the whole series (which keeps its own start date). planned: a meal plan
// meal to start a new meal as (Add to the Day), to change before saving if need be.
async function openCalendarEntryModal(date, entry = null, planned = null) {
    bringModalToFront('calendar-entry-modal');
    const startDate = entry ? (entry.startDate || entry.date) : date;
    const repeat = entry ? entry.repeat : null;
    calendarEntryEditing = {
        id: entry ? entry.id : null, date: startDate, tags: entry ? [...entry.tags] : [],
        occurrence: repeat ? date : null, occurrenceDate: date, scope: null
    };
    const noun = calendarMeals ? 'Meal' : 'Entry';
    document.getElementById('calendar-entry-heading').textContent = entry ? `Edit ${noun}` : `New ${noun}`;
    document.getElementById('calendar-entry-date-label').textContent = repeat ? formatCalendarDate(date) : '';
    document.getElementById('calendar-entry-date').value = startDate;
    const meal = entry && entry.meal;
    if (entry || !calendarMeals) planned = null;
    showCalendarEntryDateFields(true);
    if (calendarMeals) {
        await loadCalendarEntryMealOptions(meal || planned);
        calendarEntryEditing.parts = (meal ? meal.parts : planned ? planned.parts : []).map(p => ({ ...p }));
        calendarEntryEditing.times = meal?.times || 1; // how many of the meal, changed in the day view
        // Who it's for: the meal's own family, else the people the calendar's showing, else whoever
        // the last saved meal was for
        let family = meal ? meal.family.map(f => f.id) : [];
        if (!meal && !familyEveryone(mealDayFamily, mealDayPeople)) family = [...mealDayPeople].filter(id => calendarFamilyOptions.some(f => f.id === id));
        if (!family.length) {
            try { family = (await (await fetch('/api/calendar-entries/last-family')).json()).family || []; } catch (e) { }
            family = family.filter(id => calendarFamilyOptions.some(f => f.id === id));
        }
        calendarEntryEditing.family = family;
        document.getElementById('calendar-entry-part-search').value = '';
        closeMealItemPicker();
        renderCalendarEntryParts();
        renderCalendarEntryFamily();
    }
    setCalendarEntryKind(calendarMeals ? 'meal' : 'entry');
    document.getElementById('calendar-entry-repeat-unit').value = repeat ? repeat.unit : '';
    document.getElementById('calendar-entry-repeat-interval').value = repeat ? repeat.interval : 1;
    document.getElementById('calendar-entry-repeat-until').value = repeat && repeat.until ? repeat.until : '';
    document.getElementById('calendar-entry-series-note').textContent = '';
    document.getElementById('calendar-entry-repeat-group').hidden = false;
    document.getElementById('calendar-entry-delete-btn').textContent = 'Delete';
    updateCalendarEntryRepeatUI();
    document.getElementById('calendar-entry-scope').hidden = !repeat;
    if (repeat) setCalendarEntryScope('one');
    document.getElementById('calendar-entry-title').value = entry && !meal ? entry.title : '';
    document.getElementById('calendar-entry-description').value = entry && !meal ? entry.description : '';
    document.getElementById('calendar-entry-tag-input').value = '';
    document.getElementById('calendar-entry-delete-btn').style.display = entry ? '' : 'none';
    setCalendarSettingsStatus('calendar-entry-status', '', false);
    if (planned) document.getElementById('calendar-entry-series-note').textContent = `From the meal plan (day ${planned.day + 1}).`;
    renderCalendarEntryTags();
    document.getElementById('calendar-entry-modal').style.display = 'flex';
    document.getElementById(calendarEntryKind === 'meal' ? 'calendar-entry-part-search' : 'calendar-entry-title').focus();

    try {
        const data = await (await fetch('/api/calendar-entries/tags')).json();
        calendarEntryTagOptions = data.tags || [];
        Object.assign(calendarTagColors, data.colors || {});
    } catch (e) {
        calendarEntryTagOptions = [];
    }
    if (calendarEntryEditing) renderCalendarEntryTags();
}

function closeCalendarEntryModal() {
    document.getElementById('calendar-entry-modal').style.display = 'none';
    calendarEntryEditing = null;
}

// Save stays disabled until a tag is selected (a tag typed but not yet added also counts). Meals don't need one.
function updateCalendarEntrySaveButton() {
    const typed = document.getElementById('calendar-entry-tag-input').value.trim();
    document.getElementById('calendar-entry-save-btn').disabled =
        !calendarEntryEditing || (calendarEntryKind !== 'meal' && !calendarEntryEditing.tags.length && !typed);
}

// Every existing tag as a chip to click on/off, plus any new ones added in this edit
function renderCalendarEntryTags() {
    updateCalendarEntrySaveButton();
    const container = document.getElementById('calendar-entry-tags');
    const all = [...new Set([...calendarEntryTagOptions, ...calendarEntryEditing.tags])].sort((a, b) => a.localeCompare(b));
    if (!all.length) {
        container.innerHTML = '<span class="settings-hint" style="margin: 0;">No tags yet. Type one below and click Add.</span>';
        return;
    }
    container.innerHTML = all.map((tag, i) => {
        const on = calendarEntryEditing.tags.includes(tag);
        const color = calendarTagColors[tag] ? ` style="--event-color: ${escapeHtml(calendarTagColors[tag])}"` : '';
        return `<button type="button" class="calendar-entry-tag-chip${on ? ' selected' : ''}" data-i="${i}" aria-pressed="${on}"${color}>${on ? '✓ ' : ''}${escapeHtml(tag)}</button>`;
    }).join('');
    container.querySelectorAll('.calendar-entry-tag-chip').forEach(el => {
        el.onclick = () => toggleCalendarEntryTag(all[Number(el.dataset.i)]);
    });
}

function toggleCalendarEntryTag(tag) {
    const tags = calendarEntryEditing.tags;
    const i = tags.indexOf(tag);
    i === -1 ? tags.push(tag) : tags.splice(i, 1);
    renderCalendarEntryTags();
}

// A new tag is added already selected; an existing one typed in just gets selected
function addCalendarEntryTag() {
    const input = document.getElementById('calendar-entry-tag-input');
    const typed = input.value.trim();
    input.value = '';
    if (typed) {
        const existing = calendarEntryTagOptions.find(t => t.toLowerCase() === typed.toLowerCase()) || typed;
        if (!calendarEntryEditing.tags.includes(existing)) calendarEntryEditing.tags.push(existing);
        renderCalendarEntryTags();
    }
    input.focus();
}

async function saveCalendarEntry() {
    if (!calendarEntryEditing) return;
    if (calendarEntryEditing.planDay != null) return saveMealPlanDay();
    const setStatus = (text, isError) => setCalendarSettingsStatus('calendar-entry-status', text, isError);
    // A meal has its one item and family, and no title (it's its item's), description or tags
    const isMeal = calendarEntryKind === 'meal';
    // A tag typed but not yet added still counts
    if (!isMeal && document.getElementById('calendar-entry-tag-input').value.trim()) addCalendarEntryTag();
    let meal = null;
    if (isMeal) {
        const { parts, family } = calendarEntryEditing;
        if (!parts.length) { setStatus('Choose an item.', true); return; }
        if (calendarFamilyOptions.length && !family.length) { setStatus('Choose who it\'s for.', true); return; }
        meal = { parts: parts.map(mealPartOut), family, times: calendarEntryEditing.times || 1 };
    }
    const title = isMeal ? '' : document.getElementById('calendar-entry-title').value.trim();
    const description = isMeal ? '' : document.getElementById('calendar-entry-description').value.trim();
    if (!title && !isMeal) { setStatus('Enter a title.', true); return; }
    if (!isMeal && !calendarEntryEditing.tags.length) { setStatus('Select at least one tag.', true); return; }

    const date = document.getElementById('calendar-entry-date').value;
    if (!date) { setStatus('Choose a date.', true); return; }
    const justOne = calendarEntryEditing.scope === 'one';
    if (!justOne) calendarEntryEditing.date = date;

    const unit = justOne ? '' : document.getElementById('calendar-entry-repeat-unit').value;
    let repeat = null;
    if (unit) {
        const interval = Number(document.getElementById('calendar-entry-repeat-interval').value);
        const until = document.getElementById('calendar-entry-repeat-until').value || null;
        if (!Number.isInteger(interval) || interval < 1 || interval > 999) { setStatus('Repeat every must be a whole number from 1 to 999.', true); return; }
        if (until && until < calendarEntryEditing.date) { setStatus('The repeat end date is before the entry starts.', true); return; }
        repeat = { unit, interval, until };
    }

    const btn = document.getElementById('calendar-entry-save-btn');
    btn.disabled = true;
    try {
        const { id, tags, occurrence } = calendarEntryEditing;
        const url = !id ? '/api/calendar-entries'
            : justOne ? `/api/calendar-entries/${encodeURIComponent(id)}/occurrences/${occurrence}`
            : `/api/calendar-entries/${encodeURIComponent(id)}`;
        const res = await fetch(url, {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, title, description, repeat, meal, tags: isMeal ? [] : tags })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to save');
        closeCalendarEntryModal();
        renderCalendar();
    } catch (err) {
        setStatus(err.message, true);
    } finally {
        updateCalendarEntrySaveButton();
    }
}

async function deleteCalendarEntry() {
    if (calendarEntryEditing?.planDay != null) return clearMealPlanDay();
    if (!calendarEntryEditing?.id) return;
    const title = (calendarEntryKind === 'meal'
        ? calendarEntryEditing.parts.map(p => p.name).join(', ')
        : document.getElementById('calendar-entry-title').value.trim()) || 'this entry';
    const { id, scope, occurrence } = calendarEntryEditing;
    const question = scope === 'one' ? `Delete "${title}" on ${formatCalendarDate(occurrence)} only?`
        : scope === 'all' ? `Delete every occurrence of "${title}"?`
        : `Delete "${title}"?`;
    if (!confirm(question)) return;
    try {
        const url = `/api/calendar-entries/${encodeURIComponent(id)}` + (scope === 'one' ? `/occurrences/${occurrence}` : '');
        const res = await fetch(url, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed to delete');
        closeCalendarEntryModal();
        renderCalendar();
    } catch (err) {
        setCalendarSettingsStatus('calendar-entry-status', err.message, true);
    }
}

// The meal plan dialog is the meal dialog without a date or family, and repeats in days or weeks only
function showCalendarEntryDateFields(show) {
    for (const id of ['calendar-entry-family-group', 'calendar-entry-date-group']) {
        document.getElementById(id).hidden = !show;
    }
    const month = document.getElementById('calendar-entry-repeat-month');
    month.hidden = month.disabled = !show;
}

// --- Meals tab's Meal Plan: a meal for each day of a block of weeks. From its start date it
// repeats on the Meals calendar, where a new meal starts as the plan's meal for that day.
// A day's meal can repeat every so many days or weeks within the plan ---
let mealPlan = null; // { weeks, startDate, days: [{ day, name, parts: [{ id, name }], repeat, skipped }] }

const ymdToUtcDays = ymd => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };

// The plan's day (0-based) a date falls on, or null with no start date
function mealPlanDayIndex(ymd) {
    if (!mealPlan?.startDate) return null;
    const length = mealPlan.weeks * 7;
    return (((ymdToUtcDays(ymd) - ymdToUtcDays(mealPlan.startDate)) % length) + length) % length;
}

// The meal on a day of the plan: its own, else the one from the nearest earlier day whose repeat
// lands on it. { day, sourceDay (the day it was planned on), name, parts, repeat }, or null (also
// for a day left out of a repeat).
function mealPlanMealOn(day) {
    if (!mealPlan) return null;
    const own = mealPlan.days.find(d => d.day === day);
    if (own) return own.skipped ? null : { ...own, sourceDay: day };
    const step = d => d.repeat.interval * (d.repeat.unit === 'week' ? 7 : 1);
    const source = mealPlan.days
        .filter(d => d.repeat && d.day < day && (day - d.day) % step(d) === 0)
        .reduce((best, d) => !best || d.day > best.day ? d : best, null);
    return source ? { ...source, day, sourceDay: source.day } : null;
}

// The planned meal for a date, or null
function mealPlanDayFor(ymd) {
    const day = mealPlanDayIndex(ymd);
    return day == null ? null : mealPlanMealOn(day);
}

// The date day 0 falls on, else this week's Monday so the columns still have weekday names
function mealPlanBaseDate() {
    if (mealPlan?.startDate) {
        const [y, m, d] = mealPlan.startDate.split('-').map(Number);
        return new Date(y, m - 1, d);
    }
    return startOfCalendarWeek(new Date());
}

// The saved items, for the per-person totals on the meal plan and Meals calendar. A failure just
// leaves them out.
async function loadMealNutritionData() {
    const data = await fetch('/api/ingredients').then(r => r.json()).catch(() => null);
    if (data?.ingredients) ingredientList = data.ingredients;
}

// How many of a meal's item there are. For one made of others that's its only quantity (one saved
// before counts were kept has it as its amount).
const mealPartTimes = (part, item) => (item?.parts ? partTimes(part.amount) : 1) * (part.times || 1);

// A meal's part as saved: its item, any quantity of its own and how many of it. An item made of
// others keeps just the how many.
function mealPartOut(p) {
    const item = itemById(p.id);
    if (item?.parts) return { id: p.id, amount: '', unit: '', times: mealPartTimes(p, item) };
    return { id: p.id, amount: (p.amount || '').trim(), unit: (p.unit || '').trim(), times: p.times || 1 };
}

// One of a meal's items for one person: at the meal's own quantity where it has one (an amount
// typed without a unit keeps the item's unit), else the item's, times how many of it
function mealPartRows(part) {
    const item = itemById(part.id);
    if (!item) return [];
    const amount = (part.amount || '').trim();
    const times = part.times || 1;
    if (item.parts) return itemNutritionRows(item, '', '', partTimes(amount) * times);
    return itemNutritionRows(item, amount || item.amount, (part.unit || '').trim() || item.unit, times);
}

// A meal's calories, protein, carbs and fat for one person
const mealNutrition = parts => sumNutrition(parts.flatMap(mealPartRows));

// --- Meals calendar: a day's meals in a table, one row each with its nutrition per person, and a
// total for the day. Items opens a meal's own table of its items. Meals and items are added,
// changed and deleted from here, in their own dialogs over it. ---
let mealDayDate = null; // the day showing (YYYY-MM-DD), or null
let mealDayFamily = [];  // the family, as tabs along the top: [{ id, name }]
let mealDayPeople = null; // the family members whose food is showing: a Set of ids, or null for everyone (the same as Stats', see setMealPeople)

// Who's turned off on Meals' family bars (calendar, day and Stats alike), kept in this browser until
// they're turned back on. Kept as who's off, so someone new to the family starts on.
let mealPeopleOff = new Set();
try { mealPeopleOff = new Set(JSON.parse(localStorage.getItem('mealPeopleOff') || '[]')); } catch (e) { }

// The people picked from this family: a Set of ids, or null for everyone
function mealPeopleFor(family) {
    const on = family.filter(f => !mealPeopleOff.has(f.id)).map(f => f.id);
    return on.length === family.length ? null : new Set(on);
}

// Picking people on any of Meals' bars picks them on all of them, and remembers it
function setMealPeople(people, family) {
    mealPeopleOff = new Set(people ? family.filter(f => !people.has(f.id)).map(f => f.id) : []);
    try { localStorage.setItem('mealPeopleOff', JSON.stringify([...mealPeopleOff])); } catch (e) { }
    mealDayPeople = mealPeopleFor(mealDayFamily);
    mealStatsPeople = mealPeopleFor(mealStatsFamily);
}
let mealDayOpen = new Set(); // the meals showing their items, by mealDayKey (kept while the day's open)

// A meal's key, to find it again once the day's redrawn: the day's own meal by its entry, a planned one by its plan day and name
const mealDayKey = ev => ev.entry ? `entry:${ev.entry.id}` : `planned:${ev.planned.day}:${ev.planned.name || ''}`;

function openMealDayView(date) {
    mealDayDate = date;
    mealDayOpen = new Set();
    document.getElementById('meal-day-heading').textContent = formatCalendarDate(date);
    renderMealDayView();
    bringModalToFront('meal-day-modal');
    document.getElementById('meal-day-modal').style.display = 'flex';
    loadMealDayFamily();
}

// The family, for the Meals calendar's tabs and a day's
function loadMealDayFamily() {
    fetch('/api/games/players').then(r => r.json()).then(family => {
        mealDayFamily = Array.isArray(family) ? family.map(f => ({ id: f.id, name: f.name })) : [];
        mealDayPeople = mealPeopleFor(mealDayFamily);
        renderCalendarMealsFamily();
        if (calendarMeals) drawCalendarEvents(); // redraws the day too
        if (calendarMeals) loadMealCalendarHealth();
        else if (mealDayDate) renderMealDayView();
    }).catch(() => { });
}

// Choosing people on the calendar or a day shows just their meals on both
function setMealDayPeople(people) {
    setMealPeople(people, mealDayFamily);
    renderCalendarMealsFamily();
    if (calendarMeals) drawCalendarEvents();
    else if (mealDayDate) renderMealDayView();
}

// Above the Meals calendar (hidden on the Calendar tab)
function renderCalendarMealsFamily() {
    const el = document.getElementById('calendar-meals-family');
    renderFamilyBar(el, mealDayFamily, mealDayPeople, setMealDayPeople);
    if (!calendarMeals) el.hidden = true;
}

function renderMealDayFamily() {
    renderFamilyBar(document.getElementById('meal-day-family'), mealDayFamily, mealDayPeople, setMealDayPeople);
}

// --- The family bars over the Meals calendar, a day and Stats: an Everyone icon, then each family
// member to click on or off. people is a Set of the ids picked, or null for everyone (as it starts).
// The icon is on while everyone's picked, half on while some are, and off for no one; clicking it
// picks everyone, or no one if everyone was. ---
const FAMILY_EVERYONE_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
    <circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>`;

function renderFamilyBar(el, family, people, onChange) {
    el.hidden = !family.length;
    const everyone = familyEveryone(family, people);
    const some = !everyone && people.size > 0;
    const picked = id => !people || people.has(id);
    el.innerHTML = `<button type="button" class="family-everyone${everyone ? ' active' : some ? ' partial' : ''}"
            aria-pressed="${everyone ? 'true' : some ? 'mixed' : 'false'}"
            title="${everyone ? 'Pick no one' : 'Pick everyone'}" aria-label="Everyone">${FAMILY_EVERYONE_ICON}</button>`
        + family.map(f => `<button type="button" class="${picked(f.id) ? 'active' : ''}" aria-pressed="${picked(f.id)}"
            data-id="${escapeAttr(f.id)}">${escapeHtml(f.name)}</button>`).join('');
    el.querySelector('.family-everyone').onclick = () => onChange(everyone ? new Set() : null);
    el.querySelectorAll('[data-id]').forEach(btn => {
        btn.onclick = () => {
            const next = new Set(people || family.map(f => f.id));
            next.has(btn.dataset.id) ? next.delete(btn.dataset.id) : next.add(btn.dataset.id);
            onChange(familyEveryone(family, next) ? null : next);
        };
    });
}

const familyEveryone = (family, people) => !people || family.every(f => people.has(f.id));

// Whether a meal for these family members ([{ id }]) is for the people picked: it's for one of
// them, or not set for anyone (as a planned meal isn't) while anyone's picked
const mealForPeople = (people, mealFamily) => !people || (mealFamily?.length ? mealFamily.some(f => people.has(f.id)) : people.size > 0);

// "Alex, Sam", for the people picked; '' for everyone
const familyNames = (family, people) => familyEveryone(family, people) ? '' : family.filter(f => people.has(f.id)).map(f => f.name).join(', ');

const mealDayForPerson = ev => mealForPeople(mealDayPeople, ev.entry?.meal.family);

function closeMealDayView() {
    document.getElementById('meal-day-modal').style.display = 'none';
    mealDayDate = null;
}

// The day's meals as loaded for the calendar: its own, else the meal plan's (faded)
const mealDayEvents = date => (calendarLoaded?.events || []).filter(ev => ev.start === date && (ev.entry?.meal || ev.planned));

// How much of an item a meal part is per person, as shown, and whether it's the meal's own
function mealPartQuantity(part, item) {
    const own = !!((part.amount || '').trim() || (part.unit || '').trim());
    if (!item) return { text: '', own };
    if (item.parts) return { text: '', own: false }; // its count is how much of it
    const amount = (part.amount || '').trim() || item.amount;
    const unit = (part.unit || '').trim() || item.unit;
    return { text: [amount, unit].filter(Boolean).join(' '), own };
}

// The nutrition cells of a row: kcal, protein, carbs, fat, alcohol units ('+' where some of it
// isn't counted; protein, carbs and fat left empty while nothing counted has them)
function mealDayCells(t) {
    if (!t.counted) return '<td class="num muted" colspan="5">' + (t.missing.length ? 'No calories set' : '') + '</td>';
    const macros = t.noMacros.length < t.counted;
    const more = t.missing.length ? '<span class="meal-day-more" title="Not counted: ' + escapeAttr(t.missing.join(', ')) + '">+</span>' : '';
    return `<td class="num">${Math.round(t.kcal).toLocaleString()}${more}</td>`
        + MACROS.map(([m]) => `<td class="num">${macros ? formatGrams(t[m]) : ''}</td>`).join('')
        + `<td class="num">${t.alcohol > 0 ? formatAlcohol(t.alcohol).replace(' alcohol', '') : ''}</td>`;
}

// A row's picture: a single item's product picture (click for others), or the stack for one made of others
function mealDayPicture(item) {
    if (!item) return '';
    if (item.parts) return `<span class="ingredient-pic item-group-pic meal-day-pic" title="Made of other items">${ITEM_GROUP_ICON}</span>`;
    return `<button type="button" class="ingredient-pic meal-day-pic" data-pic="${escapeAttr(item.name)}" title="Choose a picture"></button>`;
}

// The single items the day view shows, for looking their pictures up
function mealDayPictureNames() {
    const names = [];
    const add = (item, seen) => {
        if (!item) return;
        if (!item.parts) return names.push(item.name);
        if (seen.has(item.id)) return;
        const inner = new Set(seen).add(item.id);
        for (const p of item.parts) add(itemById(p.itemId), inner);
    };
    for (const ev of mealDayEvents(mealDayDate)) {
        for (const part of (ev.entry?.meal || ev.planned).parts) add(itemById(part.id), new Set());
    }
    return names;
}

function renderMealDayPictures() {
    document.querySelectorAll('#meal-day-body [data-pic]').forEach(btn => {
        setPictureButton(btn, shoppingProducts.get(shoppingLineKey(btn.dataset.pic)));
    });
}

// A meal's name, and who it's for and how it repeats (or that it's from the meal plan)
function mealDayAbout(ev) {
    const meal = ev.entry?.meal || ev.planned;
    const who = ev.entry ? (meal.family.length ? `For ${meal.family.map(f => f.name).join(', ')}` : ev.entry.people ? `For ${ev.entry.people}` : '') : '';
    return {
        name: meal.name || mealEntryTitle({ ...meal, times: 1 }),
        about: [who, ev.entry ? describeCalendarRepeat(ev.entry.repeat) : `From the meal plan (day ${ev.planned.day + 1})`].filter(Boolean).join(' · '),
    };
}

// Every item of a meal, times how many of the meal there are
function mealDayRows(meal) {
    const mealTimes = meal.times || 1;
    return meal.parts.flatMap(mealPartRows).map(r => ({ name: r.name, result: scaleNutrition(r.result, mealTimes) }));
}

// A meal row's buttons: edit and delete, and the arrow that turns when a click on the row shows its items
const MEAL_DAY_ICON_SVG = (paths, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const MEAL_DAY_CHEVRON_ICON = MEAL_DAY_ICON_SVG('<polyline points="9 18 15 12 9 6"></polyline>', 14);
const MEAL_DAY_EDIT_ICON = MEAL_DAY_ICON_SVG('<path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>');
const MEAL_DAY_DELETE_ICON = MEAL_DAY_ICON_SVG('<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>');

function renderMealDayView() {
    const date = mealDayDate;
    const body = document.getElementById('meal-day-body');
    renderMealDayFamily();
    const who = familyNames(mealDayFamily, mealDayPeople); // '' for everyone
    const events = mealDayEvents(date).filter(mealDayForPerson);
    const planned = events.some(ev => ev.planned);
    const dayRows = []; // every item of every meal, times how many of its meal
    const rows = events.map((ev, i) => {
        const meal = ev.entry?.meal || ev.planned;
        const mealTimes = meal.times || 1;
        const mealRows = mealDayRows(meal);
        dayRows.push(...mealRows);
        // How many of the meal: - and + on the day's own meals (a planned one is added first)
        const mealCount = ev.entry ? `<span class="meal-day-count" title="How many of this meal">
                <button type="button" class="recipe-ingredient-btn" data-act="meal-count" data-i="${i}" data-step="-1"
                    title="One fewer" ${mealTimes <= 1 ? 'disabled' : ''}>−</button>
                <span class="meal-day-times">${formatTimes(mealTimes)}</span>
                <button type="button" class="recipe-ingredient-btn" data-act="meal-count" data-i="${i}" data-step="1" title="One more">+</button>
            </span>` : '';
        const { name, about } = mealDayAbout(ev);
        const actions = ev.entry
            ? `<button type="button" class="btn-control ghost meal-day-icon-btn" data-act="edit-meal" data-i="${i}" title="Edit" aria-label="Edit">${MEAL_DAY_EDIT_ICON}</button>
               <button type="button" class="btn-control ghost meal-day-icon-btn calendar-entry-delete" data-act="delete-meal" data-i="${i}" title="Delete" aria-label="Delete">${MEAL_DAY_DELETE_ICON}</button>`
            : `<button type="button" class="btn-control primary btn-small" data-act="add-planned" data-i="${i}">Add to the Day</button>`;
        const open = mealDayOpen.has(mealDayKey(ev));
        return `
            <tr class="meal-day-meal${ev.planned ? ' planned' : ''}${open ? ' open' : ''}" data-i="${i}" aria-expanded="${open}"
                title="${open ? 'Click to hide its items' : "Click to see each item's figures"}">
                <td class="meal-day-count-cell">${mealCount}</td>
                <td class="meal-day-meal-cell">
                    <span class="meal-day-chevron" aria-hidden="true">${MEAL_DAY_CHEVRON_ICON}</span>
                    <span class="meal-day-meal-name">${escapeHtml(name)}</span>
                    ${about ? `<span class="meal-day-meal-about">${escapeHtml(about)}</span>` : ''}
                </td>
                ${mealDayCells(sumNutrition(mealRows))}
                <td class="meal-day-actions"><div class="meal-day-actions-row">${actions}</div></td>
            </tr>${open ? mealDayItemRows(meal, mealDayKey(ev)) : ''}`;
    }).join('');
    body.innerHTML = !events.length
        ? `<p class="settings-hint meal-day-empty">${mealDayPeople?.size === 0 ? 'No one is picked. Pick someone above to see their meals.'
            : `Nothing planned${who ? ` for ${escapeHtml(who)}` : ''} on this day. Press + Add Meal to plan one.`}</p>`
        : `<div class="meal-day-scroll"><table class="meal-day-table">
            <thead><tr><th></th><th>Meal</th><th class="num">kcal</th><th class="num">Protein</th><th class="num">Carbs</th>
                <th class="num">Fat</th><th class="num">Alcohol</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td colspan="2">${mealDayPeople?.size === 1 ? `Day total for ${escapeHtml(who)}` : 'Day total per person'}${planned ? ' <span class="meal-day-meal-about">(with the planned meal)</span>' : ''}</td>
                ${mealDayCells(sumNutrition(dayRows))}<td></td></tr>${mealDayActiveRows(date, events)}</tfoot>
        </table></div>`;
    // A click on a meal's row, other than on its buttons, shows or hides its items under it
    body.querySelectorAll('tr.meal-day-meal').forEach(row => {
        row.onclick = e => {
            if (e.target.closest('button')) return;
            const key = mealDayKey(events[Number(row.dataset.i)]);
            mealDayOpen.has(key) ? mealDayOpen.delete(key) : mealDayOpen.add(key);
            renderMealDayView();
        };
    });
    // Likewise an item made of others shows or hides what it's made of
    body.querySelectorAll('tr.meal-day-branch').forEach(row => {
        row.onclick = e => {
            if (e.target.closest('button')) return;
            const key = row.dataset.key;
            mealDayOpen.has(key) ? mealDayOpen.delete(key) : mealDayOpen.add(key);
            renderMealDayView();
        };
    });
    body.querySelectorAll('[data-act]').forEach(btn => {
        const ev = events[Number(btn.dataset.i)];
        btn.onclick = () => {
            const act = btn.dataset.act;
            if (act === 'edit-meal') openCalendarEntryModal(date, ev.entry);
            else if (act === 'add-planned') openCalendarEntryModal(date, null, ev.planned);
            else if (act === 'delete-meal') deleteMealFromDay(ev.entry);
            else if (act === 'meal-count') changeMealDayCount(ev.entry, Number(btn.dataset.step));
            else if (act === 'edit-item') openItemBuilder(itemById(btn.dataset.id), { onSaved: () => renderCalendar() });
        };
    });
    body.querySelectorAll('[data-pic]').forEach(btn => {
        btn.onclick = () => openProductPicker(btn.dataset.pic);
    });
    if (mealDayOpen.size) {
        renderMealDayPictures();
        showShoppingPictures();
    }
}

// Under the day's total, a row for each person picked whom Google Health has active calories for
// that day: what they ate (the meals for them, or for no one in particular) less what they burned
function mealDayActiveRows(date, events) {
    const n = v => Math.round(v).toLocaleString();
    return mealDayFamily.filter(f => !mealDayPeople || mealDayPeople.has(f.id)).map(f => {
        const active = mealCalendarActiveKcal(f.id, date);
        if (!active) return '';
        const t = sumNutrition(events.filter(ev => {
            const family = (ev.entry?.meal || ev.planned).family;
            return !family?.length || family.some(x => x.id === f.id);
        }).flatMap(ev => mealDayRows(ev.entry?.meal || ev.planned)));
        const sum = t.counted ? `${n(t.kcal)} eaten − ${n(active)} active` : `${n(active)} active`;
        return `<tr class="meal-day-active-row" title="Active calories burned, from Google Health">
            <td colspan="2">${escapeHtml(f.name)} <span class="meal-day-meal-about">${sum}</span></td>
            <td class="num">${t.counted ? n(t.kcal - active) : ''}</td><td colspan="5"></td></tr>`;
    }).join('');
}

// An open meal's items, under its row, as a tree: each with its picture, quantity and figures per
// person (times how many of the meal there are, as the meal's row). One made of others has its own
// arrow; opened, what it's made of shows under it with their figures, down to the single items.
function mealDayItemRows(meal, mealKey) {
    const mealTimes = meal.times || 1;
    const rows = [];
    // One row, then (while it's open) what it's made of. times: how many of the item the row's
    // figures count, which its parts are counted for too.
    const node = ({ item, name, qtyText, qtyOwn, count, nutrition, times, depth, key, seen }) => {
        const kids = item?.parts && !seen.has(item.id) ? item.parts : null;
        const open = !!kids && mealDayOpen.has(key);
        const countHtml = count !== 1 ? `<span class="meal-day-times">${formatTimes(count)}</span>` : '';
        const qtyTitle = depth ? "The quantity it's made with" : qtyOwn ? "This meal's own quantity" : "The item's own quantity";
        rows.push(`
            <tr class="meal-day-item-row${depth ? ' meal-day-sub' : ''}${kids ? ' meal-day-branch' : ''}${open ? ' open' : ''}"
                ${kids ? `data-key="${escapeAttr(key)}" aria-expanded="${open}" title="${open ? 'Click to hide what it\'s made of' : 'Click to see what it\'s made of'}"` : ''}>
                <td class="meal-day-pic-cell">${mealDayPicture(item)}</td>
                <td class="meal-day-meal-cell" style="padding-left: calc(0.6rem + ${depth * 1.2}rem)">
                    <span class="meal-day-chevron${kids ? '' : ' blank'}" aria-hidden="true">${MEAL_DAY_CHEVRON_ICON}</span><span
                    class="meal-day-item">${escapeHtml(item?.name || name)}${confirmedStar(item)}</span>
                    <span class="meal-day-qty-row">${countHtml}<span class="${qtyOwn ? 'meal-day-own' : ''}"
                        title="${qtyTitle}">${escapeHtml(qtyText)}</span></span></td>
                ${mealDayCells(sumNutrition(nutrition))}
                <td class="meal-day-actions"><div class="meal-day-actions-row">${item ? `<button type="button" class="btn-control ghost meal-day-icon-btn"
                    data-act="edit-item" data-id="${escapeAttr(item.id)}" title="Edit item" aria-label="Edit item">${MEAL_DAY_EDIT_ICON}</button>` : ''}</div></td>
            </tr>`);
        if (!open) return;
        const inner = new Set(seen).add(item.id);
        kids.forEach((p, j) => {
            const child = itemById(p.itemId);
            const base = { item: child, name: p.name, qtyOwn: false, depth: depth + 1, key: `${key}|${j}`, seen: inner };
            // Each is how many of that item's own quantity
            const n = partTimes(p.amount);
            if (child?.parts) {
                node({ ...base, qtyText: '', count: n, times: times * n, nutrition: itemNutritionRows(child, '', '', times * n, inner) });
            } else {
                node({ ...base, qtyText: child ? [child.amount, child.unit].filter(Boolean).join(' ') : '', count: n, times,
                    nutrition: child ? itemNutritionRows(child, child.amount, child.unit, times * n, inner) : [{ name: p.name, result: { missing: 'nutrition' } }] });
            }
        });
    };
    meal.parts.forEach((part, i) => {
        const item = itemById(part.id);
        const qty = mealPartQuantity(part, item);
        const count = mealPartTimes(part, item);
        node({ item, name: part.name, qtyText: qty.text, qtyOwn: qty.own, count, times: mealTimes * count, depth: 0,
            key: `${mealKey}|${i}`, seen: new Set(),
            nutrition: mealPartRows(part).map(r => ({ name: r.name, result: scaleNutrition(r.result, mealTimes) })) });
    });
    // The last one closes the meal off with the line a meal's row has
    if (rows.length) rows[rows.length - 1] = rows[rows.length - 1].replace('meal-day-item-row', 'meal-day-item-row last');
    return rows.join('');
}

// "2 ×", "1.5 ×"
const formatTimes = n => `${Number(n.toFixed(2))} ×`;

// One more or fewer of a meal (never below one; Delete removes it), saved straight away. A
// repeating meal changes on this day only, as its own meal from then on.
async function changeMealDayCount(entry, step) {
    const current = entry.meal.times || 1;
    const times = Math.max(1, Math.min(99, current + step));
    if (times === current) return;
    const parts = entry.meal.parts.map(mealPartOut);
    const date = mealDayDate;
    const justOne = !!entry.repeat;
    document.querySelectorAll('#meal-day-body [data-act="meal-count"]').forEach(btn => { btn.disabled = true; });
    try {
        const res = await fetch(`/api/calendar-entries/${encodeURIComponent(entry.id)}` + (justOne ? `/occurrences/${date}` : ''), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                date: justOne ? date : entry.startDate || entry.date, title: entry.meal.name, description: '',
                repeat: justOne ? null : entry.repeat, tags: [],
                meal: { parts, family: entry.meal.family.map(f => f.id), times },
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to save');
    } catch (err) {
        showToast(`Couldn't change it: ${err.message}`, 'error', 4000);
    }
    renderCalendar(); // redraws this day too
}

// A repeating meal is deleted on this day only (the meal dialog can delete every occurrence)
async function deleteMealFromDay(entry) {
    const title = mealEntryTitle(entry.meal);
    const date = mealDayDate;
    const justOne = !!entry.repeat;
    if (!confirm(justOne ? `Delete "${title}" on ${formatCalendarDate(date)} only?` : `Delete "${title}"?`)) return;
    try {
        const res = await fetch(`/api/calendar-entries/${encodeURIComponent(entry.id)}` + (justOne ? `/occurrences/${date}` : ''), { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed to delete');
        renderCalendar();
    } catch (err) {
        showToast(`Couldn't delete: ${err.message}`, 'error', 4000);
    }
}

// The line under a meal: its total per person (with "+" if some items aren't counted), or null if
// none of it has calories
function mealNutritionElement(parts) {
    const t = mealNutrition(parts);
    if (!t.counted) return null;
    const el = document.createElement('div');
    el.className = 'meal-nutrition';
    el.textContent = formatNutritionTotal(t) + (t.missing.length ? ' +' : '');
    el.title = [`About ${formatNutritionTotal(t)} per person`, ...nutritionTotalNotes(t)].join('\n');
    return el;
}

async function loadMealPlan() {
    try {
        const [res] = await Promise.all([fetch('/api/meal-plan'), loadMealNutritionData()]);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load the meal plan');
        mealPlan = data;
        renderMealPlan();
    } catch (err) {
        setCalendarSettingsStatus('meal-plan-status', `Couldn't load the meal plan: ${err.message}`, true);
    }
}

function renderMealPlan() {
    if (!mealPlan) return;
    document.getElementById('meal-plan-weeks').value = mealPlan.weeks;
    document.getElementById('meal-plan-start').value = mealPlan.startDate || '';
    const status = document.getElementById('meal-plan-status');
    status.className = 'calendar-status';
    status.textContent = mealPlan.startDate
        ? `Click a day to plan its meal. The plan repeats every ${mealPlan.weeks === 1 ? 'week' : `${mealPlan.weeks} weeks`} on the Calendar, where it's filled in when you add a meal.`
        : 'Click a day to plan its meal. Choose the date Day 1 falls on to use the plan on the Calendar.';

    const base = mealPlanBaseDate();
    const todayDay = mealPlanDayIndex(calendarDateKey(new Date()));
    let html = '';
    for (let i = 0; i < 7; i++) {
        const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        html += `<div class="calendar-weekday">${d.toLocaleDateString(undefined, { weekday: 'short' })}</div>`;
    }
    for (let day = 0; day < mealPlan.weeks * 7; day++) {
        const planned = mealPlanMealOn(day);
        const label = day % 7 === 0 ? `Week ${day / 7 + 1} · Day ${day + 1}` : `Day ${day + 1}`;
        const title = planned ? mealEntryTitle(planned) : '';
        const parts = planned?.name ? planned.parts.map(p => p.name).join(', ') : '';
        const repeatNote = !planned?.repeat ? ''
            : planned.sourceDay === day ? describeCalendarRepeat(planned.repeat)
            : `${describeCalendarRepeat(planned.repeat)} from day ${planned.sourceDay + 1}`;
        html += `<div class="calendar-day${day === todayDay ? ' today' : ''}" data-day="${day}">
            <span class="calendar-day-num">${label}</span>
            ${planned ? `<div class="calendar-event all-day local-entry${planned.repeat ? ' repeating' : ''}" style="--event-color: ${MEAL_ENTRY_COLOR}"
                title="${escapeHtml([title, parts, repeatNote].filter(Boolean).join('\n'))}">${escapeHtml(title)}</div>` : ''}
            ${parts ? `<div class="meal-plan-parts">${escapeHtml(parts)}</div>` : ''}
            ${planned ? mealNutritionElement(planned.parts)?.outerHTML || '' : ''}
        </div>`;
    }
    document.getElementById('meal-plan-grid').innerHTML = html;
}

async function saveMealPlanSettings() {
    const weeks = Number(document.getElementById('meal-plan-weeks').value);
    const startDate = document.getElementById('meal-plan-start').value || null;
    try {
        const res = await fetch('/api/meal-plan', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weeks, startDate })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to save');
        mealPlan = data;
        renderMealPlan();
    } catch (err) {
        setCalendarSettingsStatus('meal-plan-status', `Couldn't save the meal plan: ${err.message}`, true);
    }
}

function onMealPlanGridClick(event) {
    const cell = event.target.closest('.calendar-day');
    if (cell) openMealPlanDayModal(Number(cell.dataset.day));
}

function mealPlanDayHeading(day) {
    const base = mealPlanBaseDate();
    const weekday = new Date(base.getFullYear(), base.getMonth(), base.getDate() + day).toLocaleDateString(undefined, { weekday: 'long' });
    return `Week ${Math.floor(day / 7) + 1}, Day ${day + 1} · ${weekday}`;
}

// A day filled by another day's repeat can change just itself, or the repeat (from the day it starts)
async function openMealPlanDayModal(day) {
    const planned = mealPlanMealOn(day);
    const copy = !!planned && planned.sourceDay !== day;
    calendarEntryEditing = {
        planDay: day, sourceDay: planned ? planned.sourceDay : day, copy, scope: null,
        tags: [], family: [], parts: planned ? [...planned.parts] : []
    };
    document.getElementById('calendar-entry-heading').textContent = planned ? 'Edit Planned Meal' : 'Plan a Meal';
    document.getElementById('calendar-entry-date-label').textContent = mealPlanDayHeading(day);
    await loadCalendarEntryMealOptions(planned);
    document.getElementById('calendar-entry-part-search').value = '';
    closeMealItemPicker();
    renderCalendarEntryParts();
    setCalendarEntryKind('meal');
    showCalendarEntryDateFields(false);
    document.getElementById('calendar-entry-repeat-unit').value = planned?.repeat ? planned.repeat.unit : '';
    document.getElementById('calendar-entry-repeat-interval').value = planned?.repeat ? planned.repeat.interval : 1;
    document.getElementById('calendar-entry-repeat-group').hidden = false;
    updateCalendarEntryRepeatUI();
    document.getElementById('calendar-entry-scope').hidden = !copy;
    document.getElementById('calendar-entry-series-note').textContent = '';
    document.getElementById('calendar-entry-delete-btn').textContent = planned?.repeat ? 'Clear All' : 'Clear';
    document.getElementById('calendar-entry-delete-btn').style.display = planned ? '' : 'none';
    if (copy) setMealPlanScope('one');
    updateCalendarEntrySaveButton();
    document.getElementById('calendar-entry-modal').style.display = 'flex';
    document.getElementById('calendar-entry-part-search').focus();
}

function setMealPlanScope(scope) {
    const editing = calendarEntryEditing;
    editing.scope = scope;
    const one = scope === 'one';
    document.querySelectorAll('#calendar-entry-modal .calendar-entry-scope-btn').forEach(btn => {
        const on = btn.dataset.scope === scope;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on);
    });
    document.getElementById('calendar-entry-repeat-group').hidden = one;
    document.getElementById('calendar-entry-series-note').textContent = one
        ? `Only day ${editing.planDay + 1} changes. The rest of the repeat from day ${editing.sourceDay + 1} stays as it is.`
        : `Changes apply to every repeat, from day ${editing.sourceDay + 1}.`;
    document.getElementById('calendar-entry-delete-btn').textContent = one ? 'Clear This One' : 'Clear All';
    setCalendarSettingsStatus('calendar-entry-status', '', false);
}

async function putMealPlanDay(day, body) {
    const res = await fetch(`/api/meal-plan/days/${day}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save');
    mealPlan = data;
    closeCalendarEntryModal();
    renderMealPlan();
}

async function saveMealPlanDay() {
    const { planDay, sourceDay, scope, parts } = calendarEntryEditing;
    const setStatus = (text, isError) => setCalendarSettingsStatus('calendar-entry-status', text, isError);
    if (!parts.length) { setStatus('Choose an item.', true); return; }
    // "This occurrence" gives the day a meal of its own; otherwise the day the meal is planned on changes
    const justOne = scope === 'one';
    let repeat = null;
    const unit = justOne ? '' : document.getElementById('calendar-entry-repeat-unit').value;
    if (unit) {
        const interval = Number(document.getElementById('calendar-entry-repeat-interval').value);
        if (!Number.isInteger(interval) || interval < 1 || interval > 56) { setStatus('Repeat every must be a whole number from 1 to 56.', true); return; }
        repeat = { unit, interval };
    }
    const btn = document.getElementById('calendar-entry-save-btn');
    btn.disabled = true;
    try {
        await putMealPlanDay(justOne ? planDay : sourceDay,
            { parts: parts.map(mealPartOut), repeat });
    } catch (err) {
        setStatus(err.message, true);
    } finally {
        updateCalendarEntrySaveButton();
    }
}

// "This occurrence" leaves just that day empty; otherwise the meal goes, with every repeat of it
async function clearMealPlanDay() {
    const { planDay, sourceDay, scope } = calendarEntryEditing;
    const justOne = scope === 'one';
    const repeats = !!mealPlan.days.find(d => d.day === sourceDay)?.repeat;
    const question = justOne ? `Leave day ${planDay + 1} empty? The rest of the repeat stays as it is.`
        : repeats ? `Clear the meal planned for day ${sourceDay + 1} and every repeat of it?`
        : `Clear the meal planned for day ${sourceDay + 1}?`;
    if (!confirm(question)) return;
    try {
        await putMealPlanDay(justOne ? planDay : sourceDay, justOne ? { skipped: true } : { parts: [] });
    } catch (err) {
        setCalendarSettingsStatus('calendar-entry-status', err.message, true);
    }
}

// --- Server Settings → Calendars ---
// Messages go in a line inside the dialog, as toasts sit behind it
function setCalendarSettingsStatus(elId, text, isError) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.textContent = text;
    el.className = 'calendar-status' + (isError ? ' error' : ' success');
}

async function loadCalendarSettings() {
    const listEl = document.getElementById('calendar-settings-list');
    if (!listEl) return;
    try {
        const cals = await (await fetch('/api/calendars')).json();
        if (!cals.length) {
            listEl.innerHTML = '<span class="settings-hint">No calendars added yet.</span>';
            return;
        }
        listEl.innerHTML = cals.map(c => `
            <div class="calendar-settings-row" data-id="${escapeHtml(c.id)}">
                <span class="calendar-settings-dot" style="background: ${escapeHtml(c.color)}"></span>
                <input type="text" class="calendar-name-input" value="${escapeHtml(c.name)}"
                    onchange="updateCalendar('${escapeHtml(c.id)}', { name: this.value })" title="Rename">
                <span class="calendar-settings-host">${escapeHtml(c.host)}</span>
                <button class="btn-control btn-small" onclick="removeCalendar('${escapeHtml(c.id)}', this)" title="Remove this calendar">Remove</button>
            </div>`).join('');
    } catch (err) {
        listEl.innerHTML = '<span class="settings-hint">Could not load calendars.</span>';
    }
}

async function addCalendar() {
    const nameInput = document.getElementById('calendar-add-name');
    const urlInput = document.getElementById('calendar-add-url');
    const btn = document.getElementById('calendar-add-btn');
    const setStatus = (text, isError) => setCalendarSettingsStatus('calendar-add-status', text, isError);
    const url = urlInput.value.trim();
    if (!url) { setStatus('Paste the calendar\'s iCal address first.', true); return; }

    setStatus('', false);
    btn.disabled = true;
    btn.textContent = 'Checking…';
    try {
        const res = await fetch('/api/calendars', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: nameInput.value.trim(), url })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to add calendar');
        nameInput.value = '';
        urlInput.value = '';
        setStatus(`Added "${data.name}".`, false);
        await loadCalendarSettings();
        if (appView === 'calendar') renderCalendar();
    } catch (err) {
        setStatus(err.message, true);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Add Calendar';
    }
}

async function updateCalendar(id, changes) {
    setCalendarSettingsStatus('calendar-list-status', '', false);
    try {
        const res = await fetch(`/api/calendars/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(changes)
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
        if (appView === 'calendar') renderCalendar();
    } catch (err) {
        setCalendarSettingsStatus('calendar-list-status', `Couldn't update calendar: ${err.message}`, true);
    }
}

async function removeCalendar(id, btn) {
    const name = btn.closest('.calendar-settings-row')?.querySelector('.calendar-name-input')?.value || 'this calendar';
    if (!confirm(`Remove "${name}"?`)) return;
    setCalendarSettingsStatus('calendar-list-status', '', false);
    try {
        const res = await fetch(`/api/calendars/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
        await loadCalendarSettings();
        if (appView === 'calendar') renderCalendar();
    } catch (err) {
        setCalendarSettingsStatus('calendar-list-status', `Couldn't remove calendar: ${err.message}`, true);
    }
}

// tab: which of Calendar | Meal Plan | Items to show, else the one last used
async function showRecipes(tab) {
    setAppView('recipes');
    setMealsTab(tab || mealsTab);
    await Promise.all([loadIngredients(), loadShoppingList()]);
}

// --- Meals tab: Calendar | Meal Plan | Items down the left; the shopping list stays beside each ---
const MEALS_TABS = ['calendar', 'plan', 'ingredients', 'stats'];
let mealsTab = 'ingredients';
try { if (MEALS_TABS.includes(localStorage.getItem('mealsTab'))) mealsTab = localStorage.getItem('mealsTab'); } catch (e) { }

function setMealsTab(tab) {
    if (!MEALS_TABS.includes(tab)) tab = 'ingredients';
    mealsTab = tab;
    try { localStorage.setItem('mealsTab', tab); } catch (e) { }
    document.querySelectorAll('#recipes-view .meals-tab').forEach(btn => {
        const on = btn.dataset.tab === tab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on);
    });
    for (const name of MEALS_TABS) document.getElementById(`meals-pane-${name}`).hidden = name !== tab;
    if (tab === 'calendar') openCalendarView(true);
    if (tab === 'plan') loadMealPlan();
    // Items get their pictures while their list is showing
    if (tab === 'ingredients') renderIngredientList();
    if (tab === 'stats') loadMealStats();
}

// --- Meals tab: Stats. Each day's food over the last week or month, from the meals on the calendar
// (the meal plan only fills days from today on, so it isn't counted), against UK guidance for an
// adult: the NHS's 2,000 / 2,500 kcal for women and men, the reference intakes on food labels, and
// the Chief Medical Officers' 14 units of alcohol a week (2 a day on average).
const MEAL_STATS_MEASURES = [
    { key: 'kcal', label: 'Calories', unit: 'kcal a day', guides: [{ value: 2000, label: '2,000 women' }, { value: 2500, label: '2,500 men' }],
        about: 'NHS: about 2,000 kcal a day for women, 2,500 for men' },
    { key: 'protein', label: 'Protein', unit: 'g a day', guides: [{ value: 50, label: '50 g' }], about: 'Reference intake: 50 g a day' },
    { key: 'carbs', label: 'Carbs', unit: 'g a day', guides: [{ value: 260, label: '260 g' }], about: 'Reference intake: 260 g a day' },
    { key: 'fat', label: 'Fat', unit: 'g a day', guides: [{ value: 70, label: '70 g' }], about: 'Reference intake: no more than 70 g a day' },
    { key: 'units', label: 'Alcohol', unit: 'units a day', guides: [{ value: 2, label: '2 (14 a week)' }],
        about: 'No more than 14 units a week, spread over 3 or more days' },
];
// Shown when anyone picked is linked to Google Health: the active calories they burned, and what
// they ate less that
const MEAL_STATS_HEALTH_MEASURES = [
    { key: 'active', label: 'Activity', unit: 'active kcal a day', guides: [], about: 'Active calories burned, from Google Health' },
    { key: 'net', label: 'Net calories', unit: 'kcal a day, eaten − active', guides: [], about: 'Calories eaten less active calories burned' },
];
const MEAL_STATS_KCAL_KEYS = new Set(['kcal', 'active', 'net']);
let mealStatsDays = 7; // 7 or 30, the days up to and including today
try { if (localStorage.getItem('mealStatsDays') === '30') mealStatsDays = 30; } catch (e) { }
let mealStatsEntries = null; // the last 30 days' meals from the calendar, or null until loaded
let mealStatsFamily = []; // [{ id, name }]
let mealStatsPeople = null; // whose food is showing: a Set of ids, or null for everyone
let mealStatsDayRows = []; // the days drawn, for the hover tooltip
let mealStatsToken = 0;

async function loadMealStats() {
    const token = ++mealStatsToken;
    const today = new Date();
    const start = calendarDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29));
    const end = calendarDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
    renderMealStats();
    try {
        const [entryData, family] = await Promise.all([
            fetch(`/api/calendar-entries?start=${start}&end=${end}`).then(r => r.json()),
            fetch('/api/games/players').then(r => r.json()).catch(() => []),
            loadMealNutritionData(),
            loadMealHealthActive(start, end)
        ]);
        if (token !== mealStatsToken) return;
        if (!entryData.entries) throw new Error(entryData.error || 'Failed to load the meals');
        mealStatsEntries = entryData.entries.filter(entry => entry.meal);
        mealStatsFamily = Array.isArray(family) ? family.map(f => ({ id: f.id, name: f.name })) : [];
        mealStatsPeople = mealPeopleFor(mealStatsFamily);
        renderMealStats();
    } catch (err) {
        if (token !== mealStatsToken) return;
        document.getElementById('meal-stats-body').innerHTML = `<p class="settings-hint meal-stats-empty">Couldn't load the meals: ${escapeHtml(err.message)}</p>`;
    }
}

function setMealStatsDays(days) {
    mealStatsDays = days;
    try { localStorage.setItem('mealStatsDays', String(days)); } catch (e) { }
    renderMealStats();
}

function setMealStatsPeople(people) {
    setMealPeople(people, mealStatsFamily);
    renderMealStats();
    // The calendar and an open day pick the same people
    renderCalendarMealsFamily();
    if (calendarMeals && calendarLoaded) drawCalendarEvents();
    else if (mealDayDate) renderMealDayView();
}

// As on a day's view: a meal counts if it's for one of the people picked or not set for anyone
const mealStatsForPerson = entry => mealForPeople(mealStatsPeople, entry.meal.family);

// The period's days, oldest first: { date, d, logged (any meals), t (sumNutrition of them),
// active (Google Health's active kcal, averaged over the people picked who have it, or null) }
function mealStatsDayList() {
    const today = new Date();
    const health = [...mealHealthPeople()].filter(id => !mealStatsPeople || mealStatsPeople.has(id));
    return Array.from({ length: mealStatsDays }, (_, i) => {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (mealStatsDays - 1 - i));
        const date = calendarDateKey(d);
        const meals = mealStatsEntries.filter(entry => entry.date === date && mealStatsForPerson(entry));
        const burned = health.map(id => mealCalendarActiveKcal(id, date)).filter(v => v > 0);
        return { date, d, logged: meals.length > 0, t: sumNutrition(meals.flatMap(entry => mealDayRows(entry.meal))),
            active: burned.length ? burned.reduce((a, b) => a + b, 0) / burned.length : null };
    });
}

// The measures to show: the health ones too when there's anything from Google Health
const mealStatsMeasures = days => days.some(d => d.active != null)
    ? [...MEAL_STATS_MEASURES, ...MEAL_STATS_HEALTH_MEASURES] : MEAL_STATS_MEASURES;

// A day's figure for a measure, or null if it has none (no meals, nothing with calories set, or
// protein, carbs and fat set on none of what's counted)
function mealStatsValue(day, key) {
    const t = day.t;
    if (key === 'active') return day.active;
    if (!day.logged || !t.counted) return null;
    if (key === 'net') return day.active == null ? null : t.kcal - day.active;
    if (key === 'kcal') return t.kcal;
    if (key === 'units') return t.alcohol / ALCOHOL_GRAMS_PER_UNIT;
    return t.noMacros.length < t.counted ? t[key] : null;
}

function formatMealStat(key, value) {
    if (MEAL_STATS_KCAL_KEYS.has(key)) return formatKcal(value);
    if (key === 'units') {
        const units = Math.round(value * 10) / 10;
        return `${units} unit${units === 1 ? '' : 's'}`;
    }
    return formatGrams(value);
}

// The smallest round number (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten) that's at
// least v, for the top of a chart
function niceCeil(v) {
    if (!(v > 0)) return 1;
    const pow = 10 ** Math.floor(Math.log10(v));
    return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(m => m * pow).find(n => n >= v - 1e-9);
}

function renderMealStatsFamily() {
    renderFamilyBar(document.getElementById('meal-stats-family'), mealStatsFamily, mealStatsPeople, setMealStatsPeople);
}

// The average of a measure over the days that have it: a day's for most, a week's for alcohol
function mealStatsTile(m, days) {
    const values = days.map(d => mealStatsValue(d, m.key)).filter(v => v != null);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const value = !values.length ? '–'
        : m.key === 'units' ? `${Math.round(avg * 7 * 10) / 10} a week` : formatMealStat(m.key, avg).replace(' kcal', '');
    return `
        <div class="meal-stats-tile">
            <span class="meal-stats-tile-label">${m.label}${MEAL_STATS_KCAL_KEYS.has(m.key) && values.length ? ' (kcal)' : ''}</span>
            <span class="meal-stats-tile-value${values.length ? '' : ' muted'}">${escapeHtml(value)}</span>
            <span class="meal-stats-tile-guide">${values.length ? escapeHtml(m.about) : 'No figures set'}</span>
        </div>`;
}

// A bar for each day, with a dashed line at each recommended amount
function mealStatsChart(m, days) {
    const values = days.map(d => mealStatsValue(d, m.key));
    const top = niceCeil(Math.max(...values.filter(v => v != null), ...m.guides.map(g => g.value)) * 1.08);
    const pct = v => `${Math.min(100, v / top * 100).toFixed(2)}%`;
    const month = days.length > 7;
    const bars = values.map((v, i) => `
        <div class="meal-stats-col" data-key="${m.key}" data-i="${i}">
            ${v > 0 ? `<span class="meal-stats-bar" style="height:${pct(v)}"></span>` : ''}
        </div>`).join('');
    // Labels at alternate ends, so two lines close together don't have theirs on top of each other
    const guides = m.guides.map((g, i) => `
        <div class="meal-stats-guide${i % 2 ? ' left' : ''}" style="bottom:${pct(g.value)}"><span>${escapeHtml(g.label)}</span></div>`).join('');
    const xLabels = days.map((d, i) => `<span>${month
        ? (i === 0 || d.d.getDate() % 5 === 0 ? d.d.getDate() : '')
        : d.d.toLocaleDateString(undefined, { weekday: 'short' })}</span>`).join('');
    return `
        <figure class="meal-stats-chart">
            <figcaption><span class="meal-stats-chart-title">${m.label}</span> <span class="meal-stats-chart-unit">${m.unit}</span></figcaption>
            <div class="meal-stats-plot">
                <span class="meal-stats-top">${top.toLocaleString()}</span>
                <div class="meal-stats-bars">${bars}${guides}</div>
            </div>
            <div class="meal-stats-xaxis">${xLabels}</div>
        </figure>`;
}

function renderMealStats() {
    document.querySelectorAll('#meal-stats-period button').forEach(btn => {
        const on = Number(btn.dataset.days) === mealStatsDays;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on);
    });
    renderMealStatsFamily();
    const body = document.getElementById('meal-stats-body');
    if (!mealStatsEntries) {
        body.innerHTML = '<p class="settings-hint meal-stats-empty">Loading…</p>';
        return;
    }
    const days = mealStatsDayRows = mealStatsDayList();
    const logged = days.filter(d => d.logged).length;
    const who = familyNames(mealStatsFamily, mealStatsPeople); // '' for everyone
    const period = mealStatsDays === 7 ? 'week' : 'month';
    if (!logged) {
        body.innerHTML = mealStatsPeople?.size === 0 ? '<p class="settings-hint meal-stats-empty">No one is picked. Pick someone above to see their stats.</p>'
            : `<p class="settings-hint meal-stats-empty">No meals on the calendar${who ? ` for ${escapeHtml(who)}` : ''}
            in the last ${period}. Meals added to days on the Calendar tab are counted here.</p>`;
        return;
    }
    const missing = [...new Set(days.flatMap(d => d.t.missing))];
    const measures = mealStatsMeasures(days);
    const tableRows = days.map((d, i) => `
        <tr><td>${escapeHtml(d.d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))}</td>
            ${measures.map(m => {
                const v = mealStatsValue(d, m.key);
                return `<td class="num">${v == null ? '' : escapeHtml(formatMealStat(m.key, v))}</td>`;
            }).join('')}</tr>`).join('');
    body.innerHTML = `
        <p class="settings-hint">Daily averages ${mealStatsPeople?.size === 1 ? `for ${escapeHtml(who)}` : 'per person'} over the
            ${logged} day${logged === 1 ? '' : 's'} with meals on the calendar in the last ${period} (including today).
            Days with no meals are left out. Lines show UK guidance for an adult.</p>
        <div class="meal-stats-tiles">${measures.map(m => mealStatsTile(m, days)).join('')}</div>
        <div class="meal-stats-charts">${measures.map(m => mealStatsChart(m, days)).join('')}</div>
        ${missing.length ? `<p class="settings-hint">Not counted, as they have no calories set: ${escapeHtml(missing.join(', '))}</p>` : ''}
        <details class="meal-stats-table">
            <summary>Show as a table</summary>
            <div class="meal-day-scroll"><table class="meal-day-table">
                <thead><tr><th>Day</th>${measures.map(m => `<th class="num">${m.label}</th>`).join('')}</tr></thead>
                <tbody>${tableRows}</tbody>
            </table></div>
        </details>
        <div id="meal-stats-tip" class="meal-stats-tip" hidden></div>`;
    body.querySelectorAll('.meal-stats-col').forEach(col => {
        col.onpointerenter = () => showMealStatsTip(col);
        col.onpointerleave = () => { document.getElementById('meal-stats-tip').hidden = true; };
    });
}

// The day's figure over its bar
function showMealStatsTip(col) {
    const tip = document.getElementById('meal-stats-tip');
    const day = mealStatsDayRows[Number(col.dataset.i)];
    if (!tip || !day) return;
    const v = mealStatsValue(day, col.dataset.key);
    const key = col.dataset.key;
    const what = v != null ? formatMealStat(key, v)
        : key === 'active' || (key === 'net' && day.logged && day.t.counted) ? 'Nothing from Google Health'
        : day.logged ? 'No figures set' : 'No meals on the calendar';
    tip.innerHTML = `<b>${escapeHtml(day.d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))}</b>${escapeHtml(what)}`;
    tip.hidden = false;
    const body = document.getElementById('meal-stats-body').getBoundingClientRect();
    const rect = (col.querySelector('.meal-stats-bar') || col).getBoundingClientRect();
    const left = Math.max(0, Math.min(body.width - tip.offsetWidth, rect.left - body.left + rect.width / 2 - tip.offsetWidth / 2));
    tip.style.left = `${left}px`;
    tip.style.top = `${rect.top - body.top + document.getElementById('meal-stats-body').scrollTop - tip.offsetHeight - 6}px`;
}

// --- Meals tab: shopping lists, each free text with one item per line, saved shortly after each change ---
let shoppingLists = [];       // [{ id, name, text }] as last loaded
let shoppingSavedText = '';   // the list as the server last had it
let shoppingSavedSkip = -1;   // the line being typed when it was saved, not yet made an ingredient
let shoppingSaveTimer = null;

// The list showing, here and in the slideshow, kept on this device; the first when it's gone
const currentShoppingList = (lists = shoppingLists) =>
    lists.find(l => l.id === localStorage.getItem('shoppingListId')) || lists[0];
const setShoppingListId = id => localStorage.setItem('shoppingListId', id);

// Leaves the box alone while someone is typing in it or a change is waiting to be saved
async function loadShoppingList() {
    const box = document.getElementById('shopping-list');
    shoppingProductFailed.clear();
    if (shoppingSaveTimer || document.activeElement === box) return;
    try {
        const res = await fetch('/api/shopping-lists');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load the shopping lists');
        if (shoppingSaveTimer || document.activeElement === box) return;
        shoppingLists = data.lists;
        showShoppingList();
    } catch (err) {
        setCalendarSettingsStatus('shopping-status', `Couldn't load the shopping list: ${err.message}`, true);
    }
}

// Puts the current list in the box, with its tab picked
function showShoppingList() {
    const box = document.getElementById('shopping-list');
    const list = currentShoppingList();
    hideShoppingSuggestions();
    shoppingSavedText = box.value = list?.text || '';
    shoppingSavedSkip = -1;
    if (box.dataset.listId !== list?.id) box.scrollTop = 0;
    box.dataset.listId = list?.id || '';
    renderShoppingTabs();
    renderShoppingThumbs();
    showShoppingPictures();
}

// The lists down the side of the Lists tab, each with how many items are on it, and the title of the one showing
function renderShoppingTabs() {
    const current = currentShoppingList();
    document.getElementById('shopping-tabs').innerHTML = shoppingLists.map(l => `
        <button type="button" role="tab" class="shopping-tab${l === current ? ' active' : ''}" aria-selected="${l === current}"
            data-list-id="${escapeHtml(l.id)}" onclick="switchShoppingList('${escapeHtml(l.id)}')">
            <span class="shopping-tab-name">${escapeHtml(l.name)}</span>
            <span class="shopping-tab-count">${shoppingItemCount(l === current ? document.getElementById('shopping-list').value : l.text) || ''}</span>
        </button>`).join('');
    document.getElementById('shopping-tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    document.getElementById('lists-current-name').textContent = current?.name || '';
    document.getElementById('btn-shopping-delete').disabled = shoppingLists.length < 2;
    updateShoppingCount();
}

const shoppingItemCount = text => (text || '').split('\n').filter(l => l.trim()).length;

// Keeps the count of items on the list showing up to date as it's typed in
function updateShoppingCount() {
    const n = shoppingItemCount(document.getElementById('shopping-list').value);
    document.getElementById('lists-current-count').textContent = n ? `${n} item${n === 1 ? '' : 's'}` : 'Empty';
    const badge = document.querySelector('#shopping-tabs .shopping-tab.active .shopping-tab-count');
    if (badge) badge.textContent = n || '';
}

// Saves what's typed on the list showing before moving to another
async function switchShoppingList(id) {
    if (id === currentShoppingList()?.id) return;
    await saveShoppingListNow();
    setShoppingListId(id);
    showShoppingList();
}

async function shoppingListsRequest(url, method, body) {
    const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

const shoppingListUrl = list => `/api/shopping-lists/${encodeURIComponent(list.id)}`;

async function createShoppingList() {
    const name = prompt('Name for the new list:', '')?.trim();
    if (!name) return;
    try {
        await saveShoppingListNow();
        const data = await shoppingListsRequest('/api/shopping-lists', 'POST', { name });
        shoppingLists = data.lists;
        setShoppingListId(data.list.id);
        showShoppingList();
        document.getElementById('shopping-list').focus();
    } catch (err) {
        showToast(`Couldn't add the list: ${err.message}`);
    }
}

async function renameShoppingList() {
    const list = currentShoppingList();
    if (!list) return;
    const name = prompt('Rename this list:', list.name)?.trim();
    if (!name || name === list.name) return;
    try {
        const data = await shoppingListsRequest(shoppingListUrl(list), 'PUT', { name });
        list.name = data.list.name;
        renderShoppingTabs();
    } catch (err) {
        showToast(`Couldn't rename the list: ${err.message}`);
    }
}

// Not the only one: there's always a list to put things on
async function deleteShoppingList() {
    const list = currentShoppingList();
    if (!list || shoppingLists.length < 2) return;
    const items = document.getElementById('shopping-list').value.split('\n').filter(l => l.trim()).length;
    if (!confirm(`Delete the "${list.name}" list${items ? ` and the ${items} item${items === 1 ? '' : 's'} on it` : ''}?`)) return;
    clearTimeout(shoppingSaveTimer);
    shoppingSaveTimer = null;
    try {
        const data = await shoppingListsRequest(shoppingListUrl(list), 'DELETE');
        shoppingLists = data.lists;
        showShoppingList();
    } catch (err) {
        showToast(`Couldn't delete the list: ${err.message}`);
    }
}

// --- Shopping list: the saved ingredients (the same list meals use) offered while typing a line ---
let shoppingSuggestions = []; // ingredient names offered for the line being typed
let shoppingSuggestIndex = -1; // the one picked with the arrow keys

// The line the caret is on: { start, end, text, index }
function shoppingCaretLine(box) {
    const value = box.value;
    const start = value.lastIndexOf('\n', box.selectionStart - 1) + 1;
    const newline = value.indexOf('\n', box.selectionStart);
    return { start, end: newline < 0 ? value.length : newline, text: value.slice(start, newline < 0 ? undefined : newline),
        index: value.slice(0, start).split('\n').length - 1 };
}

// While typing at the end of a line: saved ingredients whose name (or a word of it) starts with
// what's typed after the amount ("2 pints of mi" offers "Milk")
function updateShoppingSuggestions() {
    const box = document.getElementById('shopping-list');
    const line = shoppingCaretLine(box);
    const typed = splitShoppingLine(line.text).item.trim().toLowerCase();
    const atEnd = box.selectionStart === box.selectionEnd && box.selectionStart === line.end;
    const wordStarts = name => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(typed));
    shoppingSuggestions = !typed || !atEnd ? [] : ingredientList
        .filter(i => !i.parts && i.name.toLowerCase() !== typed && wordStarts(i.name))
        .sort((a, b) => b.name.toLowerCase().startsWith(typed) - a.name.toLowerCase().startsWith(typed))
        .slice(0, 6).map(i => i.name);
    shoppingSuggestIndex = -1;
    renderShoppingSuggestions(line.index);
}

function renderShoppingSuggestions(lineIndex) {
    const menu = document.getElementById('shopping-suggest');
    if (!shoppingSuggestions.length) {
        menu.hidden = true;
        return;
    }
    const box = document.getElementById('shopping-list');
    const style = getComputedStyle(box);
    if (lineIndex !== undefined) {
        // Just under the line being typed
        menu.style.top = `${box.offsetTop + parseFloat(style.paddingTop) + (lineIndex + 1) * parseFloat(style.lineHeight) - box.scrollTop}px`;
        menu.style.left = `${box.offsetLeft + parseFloat(style.paddingLeft) - box.scrollLeft}px`;
    }
    menu.innerHTML = shoppingSuggestions.map((name, i) => `
        <button type="button" class="shopping-suggestion${i === shoppingSuggestIndex ? ' active' : ''}"
            onmousedown="event.preventDefault()" onclick="acceptShoppingSuggestion(${i})">${escapeHtml(name)}</button>`).join('');
    menu.hidden = false;
}

function hideShoppingSuggestions() {
    shoppingSuggestions = [];
    document.getElementById('shopping-suggest').hidden = true;
}

// Arrow keys move through the suggestions, Tab or Enter takes one (Tab the first if none is picked;
// Enter only a picked one, so it still starts a new line), Escape closes them
function shoppingListKeydown(event) {
    if (!shoppingSuggestions.length) return;
    const n = shoppingSuggestions.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        shoppingSuggestIndex = event.key === 'ArrowDown' ? (shoppingSuggestIndex + 1) % n : (shoppingSuggestIndex - 1 + n) % n;
        renderShoppingSuggestions();
    } else if (event.key === 'Tab' || (event.key === 'Enter' && shoppingSuggestIndex >= 0)) {
        acceptShoppingSuggestion(Math.max(shoppingSuggestIndex, 0));
    } else if (event.key === 'Escape') {
        hideShoppingSuggestions();
    } else {
        return;
    }
    event.preventDefault();
}

// Puts the ingredient's name in place of what was typed, keeping the amount
function acceptShoppingSuggestion(i) {
    const box = document.getElementById('shopping-list');
    const line = shoppingCaretLine(box);
    const { before, after } = splitShoppingLine(line.text);
    const name = shoppingSuggestions[i];
    box.value = box.value.slice(0, line.start) + before + name + after + box.value.slice(line.end);
    box.selectionStart = box.selectionEnd = line.start + before.length + name.length;
    hideShoppingSuggestions();
    shoppingListEdited();
}

function shoppingListEdited() {
    updateShoppingSuggestions();
    updateShoppingCount();
    renderShoppingThumbs(); // pictures follow their lines straight away; new lines get theirs once typing pauses
    clearTimeout(shoppingSaveTimer);
    shoppingSaveTimer = setTimeout(saveShoppingListNow, 800);
}

async function saveShoppingListNow() {
    clearTimeout(shoppingSaveTimer);
    updateShoppingCount();
    shoppingSaveTimer = null;
    const box = document.getElementById('shopping-list');
    const text = box.value;
    // A line still being typed isn't made an ingredient yet ("po" on the way to "Potatoes"); it is
    // once the caret leaves it or the list loses focus
    const skipLine = document.activeElement === box ? shoppingCaretLine(box).index : -1;
    showShoppingPictures();
    const list = currentShoppingList();
    if (!list || (text === shoppingSavedText && skipLine === shoppingSavedSkip)) return;
    try {
        const data = await shoppingListsRequest(shoppingListUrl(list), 'PUT', { text, skipLine });
        list.text = text;
        shoppingSavedText = text;
        shoppingSavedSkip = skipLine;
        setCalendarSettingsStatus('shopping-status', '');
        // New items were added to the ingredients, for meals to offer too
        if (data.ingredientsAdded) loadIngredients();
    } catch (err) {
        setCalendarSettingsStatus('shopping-status', `Couldn't save the shopping list: ${err.message}`, true);
    }
}

// Saves any unsaved typing first, so what's sent is what's on screen
async function emailShoppingList() {
    const btn = document.getElementById('btn-shopping-email');
    if (!document.getElementById('shopping-list').value.trim()) {
        showToast('The shopping list is empty');
        return;
    }
    btn.disabled = true;
    try {
        await saveShoppingListNow();
        const list = currentShoppingList();
        const data = await shoppingListsRequest(`${shoppingListUrl(list)}/email`, 'POST');
        showToast(`${list.name} emailed to ${data.to}`, 'success', 3000);
    } catch (err) {
        showToast(err.message);
    } finally {
        btn.disabled = false;
    }
}

function clearShoppingList() {
    const box = document.getElementById('shopping-list');
    if (!box.value.trim() || !confirm(`Clear everything on the "${currentShoppingList()?.name}" list?`)) return;
    box.value = '';
    saveShoppingListNow();
}

// --- Shopping list pictures: a matching product (Open Food Facts, via the server) beside each line ---
// Clicking one offers the alternatives; the one chosen is kept for that item from then on.
const shoppingProducts = new Map(); // line (lowercased) -> { product: { code, name, brand, image } | null, picked }
const shoppingProductStale = new Set(); // lines to look up again, still showing their old picture meanwhile
const shoppingProductFailed = new Set(); // lines whose lookup failed; tried again when the list next loads
let shoppingLookupRunning = false;

const shoppingLineKey = line => line.trim().toLowerCase();

// What needs a picture: the shopping list's lines, and the single items while their list or a
// meal day is showing
function shoppingPictureItems() {
    const lines = document.getElementById('shopping-list').value.split('\n');
    const showing = appView === 'recipes' && mealsTab === 'ingredients';
    return [...lines, ...(showing ? ingredientList.filter(i => !i.parts).map(i => i.name) : []),
        ...(mealDayDate ? mealDayPictureNames() : [])].map(shoppingLineKey);
}

function renderProductPictures() {
    renderShoppingThumbs();
    renderIngredientPictures();
    renderItemBuilderPicture();
    renderMealDayPictures();
}

// Draws the known pictures, then looks up the items that don't have one yet, one at a time
async function showShoppingPictures() {
    renderProductPictures();
    if (shoppingLookupRunning) return;
    shoppingLookupRunning = true;
    try {
        for (;;) {
            const box = document.getElementById('shopping-list');
            // Not the line still being typed ("po" on the way to "Potatoes")
            const typing = document.activeElement === box ? shoppingLineKey(shoppingCaretLine(box).text) : null;
            const line = shoppingPictureItems()
                .find(l => l && l !== typing && (!shoppingProducts.has(l) || shoppingProductStale.has(l)) && !shoppingProductFailed.has(l));
            if (!line) break;
            shoppingProductStale.delete(line);
            try {
                const res = await fetch(`/api/shopping-list/product?item=${encodeURIComponent(line)}`);
                const data = await res.json();
                if (!res.ok) throw new Error(data.error);
                shoppingProducts.set(line, data);
            } catch (err) {
                console.warn(`[Shopping] No picture for "${line}":`, err.message);
                shoppingProductFailed.add(line);
                // Rate-limited or offline: the rest would fail too
                if (!navigator.onLine || /too many/i.test(err.message || '')) break;
            }
            renderProductPictures();
        }
    } finally {
        shoppingLookupRunning = false;
    }
}

// One picture per line, in the list's left padding, lined up with the line's row. A line with no
// picture gets a "+" to choose one.
function renderShoppingThumbs() {
    const box = document.getElementById('shopping-list');
    const layer = document.getElementById('shopping-thumbs');
    if (!box || !layer) return;
    const style = getComputedStyle(box);
    const rowHeight = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop);
    const size = parseFloat(getComputedStyle(document.documentElement).fontSize) * 2.9; // .shopping-thumb's height
    layer.innerHTML = box.value.split('\n').map((line, i) => {
        const found = shoppingProducts.get(shoppingLineKey(line));
        if (!found) return '';
        const position = `style="top: ${top + i * rowHeight + (rowHeight - size) / 2}px" onclick="openShoppingPicker(${i})"`;
        const { product } = found;
        if (!product) return `<button type="button" class="shopping-thumb shopping-thumb-empty" ${position} title="Choose a picture">+</button>`;
        const label = product.brand ? `${product.name} (${product.brand})` : product.name;
        return `<img class="shopping-thumb" src="${escapeHtml(product.image)}" alt="${escapeHtml(label)}"
            title="${escapeHtml(label)} - click for others" loading="lazy" ${position}>`;
    }).join('');
    renderShoppingDeletes(box, top, rowHeight);
    scrollShoppingThumbs();
}

const SHOPPING_DELETE_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;

// A delete button beside each line with something on it, in the list's right padding
function renderShoppingDeletes(box, top, rowHeight) {
    const outer = document.getElementById('shopping-deletes-layer');
    const layer = document.getElementById('shopping-deletes');
    if (!outer || !layer) return;
    // Clear of the list's vertical scrollbar, when it has one (offsetWidth - clientWidth is both borders plus it)
    outer.style.right = `${box.offsetWidth - box.clientWidth - 1}px`;
    const size = parseFloat(getComputedStyle(document.documentElement).fontSize) * 2.6; // .shopping-delete's height
    layer.innerHTML = box.value.split('\n').map((line, i) => line.trim()
        ? `<button type="button" class="shopping-delete" style="top: ${top + i * rowHeight + (rowHeight - size) / 2}px"
            onmousedown="event.preventDefault()" onclick="deleteShoppingLine(${i})"
            title="Remove ${escapeAttr(line.trim())}" aria-label="Remove ${escapeAttr(line.trim())}">${SHOPPING_DELETE_ICON}</button>`
        : '').join('');
}

// Takes a line off the list (bought) and saves straight away
function deleteShoppingLine(index) {
    const box = document.getElementById('shopping-list');
    const lines = box.value.split('\n');
    if (index < 0 || index >= lines.length) return;
    lines.splice(index, 1);
    const scroll = box.scrollTop;
    box.value = lines.join('\n');
    box.scrollTop = scroll;
    hideShoppingSuggestions();
    renderShoppingThumbs();
    saveShoppingListNow();
}

function scrollShoppingThumbs() {
    const box = document.getElementById('shopping-list');
    const shift = `translateY(${-box.scrollTop}px)`;
    document.getElementById('shopping-thumbs').style.transform = shift;
    const deletes = document.getElementById('shopping-deletes');
    if (deletes) deletes.style.transform = shift;
}

// Looks every line up again (after the supermarket or a chosen picture changes), keeping the old
// pictures up until the new ones arrive
function refreshShoppingPictures() {
    for (const line of shoppingProducts.keys()) shoppingProductStale.add(line);
    shoppingProductFailed.clear();
    if (appView === 'recipes') showShoppingPictures();
}

// --- Choosing a different picture for a line ---
let shoppingPickerLine = '';
let shoppingPickerResults = [];

function openShoppingPicker(index) {
    const line = document.getElementById('shopping-list').value.split('\n')[index]?.trim();
    if (line) openProductPicker(line);
}

// For a shopping list line or an item's name; the choice shows in both places
function openProductPicker(line) {
    bringModalToFront('shopping-picker-modal');
    shoppingPickerLine = line;
    document.getElementById('shopping-picker-item').textContent = line;
    document.getElementById('shopping-picker-search').value = line;
    const picked = shoppingProducts.get(shoppingLineKey(line))?.picked;
    document.getElementById('shopping-picker-auto').hidden = !picked;
    document.getElementById('shopping-picker-modal').style.display = 'flex';
    searchShoppingPicker();
}

function closeShoppingPicker() {
    document.getElementById('shopping-picker-modal').style.display = 'none';
    document.getElementById('shopping-picker-results').innerHTML = '';
}

async function searchShoppingPicker() {
    const query = document.getElementById('shopping-picker-search').value.trim();
    const results = document.getElementById('shopping-picker-results');
    if (!query) return;
    results.innerHTML = '<p class="settings-hint shopping-picker-message">Searching Open Food Facts...</p>';
    try {
        const params = new URLSearchParams({ item: shoppingPickerLine, q: query });
        const res = await fetch(`/api/shopping-list/products?${params}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Search failed');
        shoppingPickerResults = data.products;
        if (!data.products.length) {
            results.innerHTML = '<p class="settings-hint shopping-picker-message">Nothing found. Try other words, such as a brand.</p>';
            return;
        }
        const current = shoppingProducts.get(shoppingLineKey(shoppingPickerLine))?.product?.code;
        results.innerHTML = data.products.map((p, i) => `
            <button type="button" class="shopping-picker-option${p.code === current ? ' selected' : ''}" onclick="chooseShoppingProduct(${i})">
                <img src="${escapeHtml(p.image)}" alt="" loading="lazy">
                <span class="shopping-picker-name">${escapeHtml(p.name)}</span>
                <span class="shopping-picker-brand">${escapeHtml(p.brand || '')}</span>
            </button>`).join('');
    } catch (err) {
        results.innerHTML = `<p class="settings-hint shopping-picker-message">Couldn't search: ${escapeHtml(err.message)}</p>`;
    }
}

// index into the results, or -1 for no picture
async function chooseShoppingProduct(index) {
    const product = index < 0 ? null : shoppingPickerResults[index];
    await saveShoppingPick('PUT', { item: shoppingPickerLine, product });
}

// Back to the picture found automatically
async function resetShoppingProduct() {
    await saveShoppingPick('DELETE', { item: shoppingPickerLine });
}

async function saveShoppingPick(method, body) {
    try {
        const res = await fetch('/api/shopping-list/product', {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to save');
        // Other lines for the same item ("2 pints of milk", "milk") follow on the refresh
        shoppingProducts.set(shoppingLineKey(body.item), data);
        closeShoppingPicker();
        refreshShoppingPictures();
    } catch (err) {
        showToast(`Couldn't save the picture: ${err.message}`, 'error', 4000);
    }
}

// For matching a spoken item to a line: "Some Tomatoes." and "tomato" are the same thing
const shoppingKey = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim()
    .replace(/^(?:some|a|an|the)\s+/, '').replace(/\s+/g, ' ').replace(/(?:es|s)$/, '');

function toggleShoppingVoice() {
    toggleListening(['btn-shopping-voice'], 'Listening... e.g. "add milk", "remove eggs"', transcripts => runShoppingVoice(transcripts));
}

// The Lists tab. The pictures are laid out against the list's rows, so they're placed again once it's showing.
async function showLists() {
    setAppView('lists');
    renderShoppingThumbs();
    await Promise.all([loadIngredients(), loadShoppingList()]).catch(() => { });
    renderShoppingThumbs();
}

// Called by setAppView when the Lists tab stops showing
function leaveLists() {
    hideShoppingSuggestions();
    saveShoppingListNow();
}

// Acts on "add <item>" or "remove <item>" (optionally "... to/from the shopping list"). Returns
// true if one of the guesses was such a command. Quietly returns false otherwise when `quiet`
// (the header mic, which then tries music and smart home).
async function runShoppingVoice(transcripts, quiet = false) {
    const addRe = /^(?:please\s+)?(?:add|buy)\s+(.+?)(?:\s+(?:to|on|onto)\s+(?:the\s+|my\s+)?(?:shopping\s+)?list)?[.!]?$/i;
    const removeRe = /^(?:please\s+)?(?:remove|delete|cross off)\s+(.+?)(?:\s+(?:from|off)\s+(?:the\s+|my\s+)?(?:shopping\s+)?list)?[.!]?$/i;

    for (const transcript of transcripts) {
        const text = transcript.trim();
        const add = text.match(addRe);
        const remove = !add && text.match(removeRe);
        if (!add && !remove) continue;

        const box = document.getElementById('shopping-list');
        const lines = box.value.split('\n');
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
        const item = (add || remove)[1].trim().replace(/^some\s+/i, '');
        const key = shoppingKey(item);

        if (add) {
            if (lines.some(l => shoppingItemKey(l) === shoppingItemKey(item))) {
                showToast(`${item} is already on the list.`, 'info', 2500);
                return true;
            }
            // A saved ingredient goes on under its saved name ("add 2 pints of milk" -> "2 pints of Milk")
            const { before, item: name, after } = splitShoppingLine(item);
            const saved = ingredientList.find(i => shoppingItemKey(i.name) === shoppingItemKey(name));
            const line = saved ? before + saved.name + after : item;
            lines.push(line.charAt(0).toUpperCase() + line.slice(1));
            showToast(`Added ${item}`, 'success', 2500);
            speak(`Added ${item}`);
        } else {
            // An exact match first, then a line that mentions it ("2 pints of milk" for "milk")
            let index = lines.findIndex(l => shoppingKey(l) === key);
            if (index < 0) index = lines.findIndex(l => key && shoppingKey(l).includes(key));
            if (index < 0) {
                showToast(`${item} isn't on the list.`, 'info', 3000);
                return true;
            }
            showToast(`Removed ${lines[index].trim()}`, 'success', 2500);
            lines.splice(index, 1);
        }
        box.value = lines.join('\n');
        if (add) {
            // Show the new line at the bottom
            box.scrollTop = box.scrollHeight;
            scrollShoppingThumbs();
        }
        await saveShoppingListNow();
        return true;
    }
    if (!quiet) showToast(`"${transcripts[0]}": say "add <item>" or "remove <item>".`, 'error', 4000);
    return false;
}

// Reads a short confirmation aloud, where the browser can, in the voice chosen for this device
// (or not at all, where it's switched off)
function speak(text) {
    if (!window.speechSynthesis || speechVoiceSetting() === 'off') return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = chosenSpeechVoice();
    if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
    }
    speechSynthesis.speak(utterance);
}

// Settings > Shopping's voice, saved on this device as each has its own voices: a voice's URI,
// 'off' for none, or '' for the default
function speechVoiceSetting() {
    try { return localStorage.getItem('speechVoice') || ''; } catch { return ''; }
}

// The voice picked (null = the default)
function chosenSpeechVoice() {
    const uri = speechVoiceSetting();
    return uri && uri !== 'off' ? speechSynthesis.getVoices().find(v => v.voiceURI === uri) || null : null;
}

// Lists this device's English voices (or all of them, where it has none), by accent then name.
// Browsers load their voices late, so it's filled again when they arrive.
function fillSpeechVoices() {
    const select = document.getElementById('speech-voice-select');
    if (!select) return;
    if (!window.speechSynthesis) {
        select.disabled = true;
        return;
    }
    const voices = speechSynthesis.getVoices();
    const english = voices.filter(v => /^en([-_]|$)/i.test(v.lang));
    const list = (english.length ? english : voices)
        .sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
    const saved = speechVoiceSetting();
    select.innerHTML = '<option value="off">Off</option><option value="">Default</option>' + list
        .map(v => `<option value="${escapeHtml(v.voiceURI)}">${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`).join('');
    select.value = saved === 'off' || list.some(v => v.voiceURI === saved) ? saved : '';
}
window.speechSynthesis?.addEventListener('voiceschanged', fillSpeechVoices);

function saveSpeechVoice() {
    const uri = document.getElementById('speech-voice-select').value;
    try {
        if (uri) localStorage.setItem('speechVoice', uri);
        else localStorage.removeItem('speechVoice');
    } catch { }
    if (uri !== 'off') testSpeechVoice();
}

function testSpeechVoice() {
    if (!window.speechSynthesis) {
        showToast("This browser can't speak.", 'error', 3000);
        return;
    }
    if (speechVoiceSetting() === 'off') {
        showToast('The voice is off: pick one to hear it.', 'info', 3000);
        return;
    }
    speak('Added milk');
}

// --- Meals tab: items. Each is a single item (a quantity for one person, calories, a picture) or
// made of other items, each at the amount it uses. Meals are made of items. ---
let ingredientList = []; // [{ id, name, amount, unit, confirmed, nutrition, parts: null | [{ itemId, name, amount, unit }] }] sorted by name

// Safe inside a double-quoted attribute (escapeHtml leaves quotes alone)
const escapeAttr = s => escapeHtml(s).replace(/"/g, '&quot;');

const itemById = id => ingredientList.find(i => i.id === id);

// The item with this name, or one the shopping list counts as the same ("Eggs" and "egg")
const findIngredientByName = name => {
    const lower = (name || '').trim().toLowerCase();
    if (!lower) return undefined;
    const key = shoppingItemKey(lower);
    return ingredientList.find(i => i.name.toLowerCase() === lower) || (key ? ingredientList.find(i => shoppingItemKey(i.name) === key) : undefined);
};

// Whether an item, and everything it's made of, is ticked as confirmed
function itemConfirmed(item, seen = new Set()) {
    if (!item) return false;
    if (seen.has(item.id)) return true;
    if (!item.confirmed) return false;
    seen.add(item.id);
    return (item.parts || []).every(p => itemConfirmed(itemById(p.itemId), seen));
}

// A small star after a fully confirmed item's name, wherever it shows
const confirmedStar = item => itemConfirmed(item) ? '<span class="item-confirmed" title="Confirmed">★</span>' : '';

// Whether item is made of the item with this id, directly or further down
function itemContains(item, id, seen = new Set()) {
    if (!item?.parts || seen.has(item.id)) return false;
    seen.add(item.id);
    return item.parts.some(p => p.itemId === id || itemContains(itemById(p.itemId), id, seen));
}

// What an item is, under its name: its quantity, or what it's made of
const itemSummary = item => item.parts ? item.parts.map(p => p.name).join(', ') : [item.amount, item.unit].filter(Boolean).join(' ');

function setIngredientsStatus(text, isError) {
    setCalendarSettingsStatus('ingredients-status', text, isError);
}

async function loadIngredients() {
    try {
        const res = await fetch('/api/ingredients');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load items');
        ingredientList = data.ingredients || [];
    } catch (err) {
        ingredientList = [];
        setIngredientsStatus(`Couldn't load items: ${err.message}`, true);
    }
    renderIngredientList();
}

const ITEM_GROUP_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
    <polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>`;

// Every item, matching the search box (by its name, or the name of something it's made of). Click
// one to open it in the item builder; a single item's picture and calories open their own dialogs.
function renderIngredientList() {
    const listEl = document.getElementById('ingredients-list');
    const filter = document.getElementById('ingredients-filter').value.trim().toLowerCase();
    const matches = i => i.name.toLowerCase().includes(filter) || (i.parts || []).some(p => p.name.toLowerCase().includes(filter));
    const shown = ingredientList.filter(i => !filter || matches(i));
    if (!ingredientList.length) {
        listEl.innerHTML = '<p class="settings-hint">No items yet. Click + New Item to add one.</p>';
        return;
    }
    if (!shown.length) {
        listEl.innerHTML = '<p class="settings-hint">No matching items.</p>';
        return;
    }
    listEl.innerHTML = shown.map(i => {
        const kcal = ingredientCaloriesButton(i);
        const summary = itemSummary(i);
        return `
        <div class="item-row" data-id="${escapeAttr(i.id)}" role="button" tabindex="0" title="Click to change">
            ${i.parts ? `<span class="ingredient-pic item-group-pic" title="Made of other items">${ITEM_GROUP_ICON}</span>`
                : '<button type="button" class="ingredient-pic" data-act="pic" title="Choose a picture"></button>'}
            <span class="item-row-text">
                <span class="item-row-name">${escapeHtml(i.name)}${confirmedStar(i)}</span>
                ${summary ? `<span class="item-row-meta">${escapeHtml(summary)}</span>` : ''}
            </span>
            <button type="button" class="recipe-kcal ${kcal.cls}" data-act="kcal" title="${escapeAttr(kcal.title)}">${escapeHtml(kcal.text)}</button>
        </div>`;
    }).join('');
    listEl.querySelectorAll('.item-row').forEach(row => {
        const item = itemById(row.dataset.id);
        row.onclick = e => { if (!e.target.closest('[data-act]')) openItemBuilder(item); };
        row.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); openItemBuilder(item); } };
        row.querySelector('[data-act="kcal"]').onclick = () => item.parts ? openItemBuilder(item) : openNutritionDialog(item);
        const pic = row.querySelector('[data-act="pic"]');
        if (pic) pic.onclick = () => openProductPicker(item.name);
    });
    showShoppingPictures();
}

// The product picture shown on a picture button: { product, picked } as looked up, or undefined
function setPictureButton(btn, found) {
    const state = !found ? '' : found.product ? found.product.image : '+';
    if (btn.dataset.state === state) return; // unchanged: don't reload the image
    btn.dataset.state = state;
    btn.classList.toggle('empty', state === '+' || state === '');
    btn.innerHTML = found?.product ? `<img src="${escapeAttr(found.product.image)}" alt="" loading="lazy">` : '+';
    btn.title = found?.product
        ? `${found.product.name}${found.product.brand ? ` (${found.product.brand})` : ''} - click for others`
        : 'Choose a picture';
}

// Each single item's product picture, the same one the shopping list shows for it; "+" for none
function renderIngredientPictures() {
    document.querySelectorAll('#ingredients-list .item-row').forEach(row => {
        const ingredient = itemById(row.dataset.id);
        const btn = row.querySelector('[data-act="pic"]');
        if (btn && ingredient) setPictureButton(btn, shoppingProducts.get(shoppingLineKey(ingredient.name)));
    });
}

async function sendIngredient(url, method, body) {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save');
    return data;
}

// A dialog closes when its backdrop is clicked. But a press that starts inside the dialog (selecting
// text in a box, say) and is let go over the backdrop also counts as a click on the backdrop, which
// closed the dialog by surprise. So a click on a backdrop only gets through when the press started
// on that backdrop too.
let modalPressStart = null;
document.addEventListener('pointerdown', e => { modalPressStart = e.target; }, true);
document.addEventListener('click', e => {
    const started = modalPressStart;
    modalPressStart = null;
    if (e.target.classList?.contains('modal-overlay') && started && started !== e.target) e.stopPropagation();
}, true);

// Opens a dialog over any others already showing
function bringModalToFront(id) {
    document.body.appendChild(document.getElementById(id));
}

// --- The item builder: makes or changes one item, either a single item (name, quantity for one
// person, picture and calories, found by searching products) or one made of other items (found by
// searching the items) ---
let itemBuilder = null; // { id|null, kind: 'single'|'group', nutrition, parts: [{ itemId, name, amount, unit }],
                        //   product (a picture chosen here, null for none, undefined if unchanged), originalName, onSaved, savedJson }

const itemBuilderField = name => document.getElementById(`item-builder-${name}`);

// What would be saved, to tell whether anything has changed
function itemBuilderSnapshot() {
    const b = itemBuilder;
    return JSON.stringify({
        name: itemBuilderField('name').value.trim(), kind: b.kind, confirmed: itemBuilderField('confirmed').checked,
        amount: itemBuilderField('amount').value.trim(), unit: itemBuilderField('unit').value.trim(),
        nutrition: b.nutrition, parts: b.parts, product: b.product,
    });
}

// Builders set aside while a new item is made from inside one (to be one of its parts), each with
// what its fields held: [{ builder, fields, heading, productResults }]
const itemBuilderStack = [];

const ITEM_BUILDER_SAVED_FIELDS = ['name', 'confirmed', 'amount', 'unit', 'part-search', 'products', 'foods'];

function pushItemBuilder() {
    const fields = {};
    for (const f of ITEM_BUILDER_SAVED_FIELDS) {
        const el = itemBuilderField(f);
        fields[f] = el.type === 'checkbox' ? el.checked : el.tagName === 'INPUT' ? el.value : el.innerHTML;
    }
    itemBuilderStack.push({ builder: itemBuilder, fields, heading: document.getElementById('item-builder-heading').textContent,
        productResults: itemBuilderProductResults });
    itemBuilder = null;
}

// Back to the builder set aside last, as it was
function popItemBuilder() {
    const { builder, fields, heading, productResults } = itemBuilderStack.pop();
    itemBuilder = builder;
    itemBuilderProductResults = productResults;
    for (const f of ITEM_BUILDER_SAVED_FIELDS) {
        const el = itemBuilderField(f);
        if (el.type === 'checkbox') el.checked = fields[f];
        else if (el.tagName === 'INPUT') el.value = fields[f];
        else el.innerHTML = fields[f];
    }
    document.getElementById('item-builder-heading').textContent = heading;
    itemBuilderField('delete-btn').style.display = builder.id ? '' : 'none';
    itemBuilderField('quantities-btn').style.display = builder.id ? '' : 'none';
    setCalendarSettingsStatus('item-builder-status', '', false);
    showItemBuilderUses(null);
    clearTimeout(itemBuilderLookupTimer);
    setItemBuilderKind(builder.kind);
    onItemBuilderNameInput();
    document.getElementById('item-builder-modal').style.display = 'flex';
}

// item: the item to change, or null for a new one. options.name starts a new one with that name;
// options.onSaved(saved) is called with the saved item, or null once it's deleted. options.nested
// sets the open builder aside (kept as it is) until this one is closed.
function openItemBuilder(item = null, options = {}) {
    if (itemBuilder && options.nested) pushItemBuilder();
    else if (itemBuilder && !confirmDiscardItemBuilder()) return;
    itemBuilder = {
        id: item?.id || null,
        kind: item?.parts ? 'group' : 'single',
        nutrition: item?.nutrition || null,
        parts: (item?.parts || []).map(p => ({ ...p })),
        product: undefined,
        originalName: item?.name || '',
        onSaved: options.onSaved || null,
    };
    const parent = itemBuilderStack.length ? itemBuilderStack[itemBuilderStack.length - 1].fields.name : '';
    document.getElementById('item-builder-heading').textContent = (item ? 'Edit Item' : 'New Item') + (parent ? ` (in ${parent})` : '');
    itemBuilderField('name').value = item?.name || options.name || '';
    itemBuilderField('confirmed').checked = !!item?.confirmed;
    itemBuilderField('amount').value = item?.amount || '';
    itemBuilderField('unit').value = item ? item.unit || '' : 'g';
    itemBuilderField('products').innerHTML = '';
    itemBuilderField('foods').innerHTML = '';
    clearTimeout(itemBuilderLookupTimer);
    itemBuilderField('part-search').value = '';
    itemBuilderField('delete-btn').style.display = item ? '' : 'none';
    itemBuilderField('quantities-btn').style.display = item ? '' : 'none';
    setCalendarSettingsStatus('item-builder-status', '', false);
    showItemBuilderUses(null);
    itemBuilder.savedJson = itemBuilderSnapshot();
    setItemBuilderKind(itemBuilder.kind);
    onItemBuilderNameInput();
    bringModalToFront('item-builder-modal');
    document.getElementById('item-builder-modal').style.display = 'flex';
    itemBuilderField('name').focus();
}

const itemBuilderDirty = () => !!itemBuilder && itemBuilderSnapshot() !== itemBuilder.savedJson;

function confirmDiscardItemBuilder() {
    return !itemBuilderDirty() || confirm('Discard the changes to this item?');
}

function closeItemBuilder(force = false) {
    if (!itemBuilder || (!force && !confirmDiscardItemBuilder())) return;
    document.getElementById('item-builder-modal').style.display = 'none';
    itemBuilder = null;
    if (itemBuilderStack.length) popItemBuilder();
}

function setItemBuilderKind(kind) {
    itemBuilder.kind = kind;
    document.querySelectorAll('#item-builder-kinds [data-kind]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.kind === kind);
        btn.setAttribute('aria-selected', btn.dataset.kind === kind ? 'true' : 'false');
    });
    itemBuilderField('single').hidden = kind !== 'single';
    itemBuilderField('group').hidden = kind !== 'group';
    if (kind === 'single') {
        renderItemBuilderPicture();
        renderItemBuilderCalories();
        // Looked up by the name it has (when opened, or after switching kind) if not already
        if (!itemBuilderField('products').innerHTML) searchItemBuilderProducts();
    } else {
        renderItemBuilderParts();
        renderItemBuilderPartResults();
    }
}

// The name: another item already called that is offered to open instead (names are unique)
function onItemBuilderNameInput() {
    const b = itemBuilder;
    const name = itemBuilderField('name').value.trim();
    const same = findIngredientByName(name);
    const note = itemBuilderField('name-note');
    note.hidden = !same || same.id === b.id;
    itemBuilderField('save-btn').disabled = !note.hidden; // never a second item with the same name
    if (!note.hidden) {
        note.innerHTML = `There's already an item called <b>${escapeHtml(same.name)}</b>. <button type="button" class="link-button">Edit it</button>`;
        note.querySelector('button').onclick = () => {
            if (!confirmDiscardItemBuilder()) return;
            const onSaved = b.onSaved;
            itemBuilder.savedJson = itemBuilderSnapshot(); // already confirmed
            openItemBuilder(same, { onSaved });
        };
    }
    if (b.kind === 'single') {
        renderItemBuilderPicture();
        renderItemBuilderCalories();
    }
}

// The single item's picture: one chosen here, else the one its name already has
function renderItemBuilderPicture() {
    if (!itemBuilder) return;
    const btn = itemBuilderField('pic');
    const name = itemBuilderField('name').value.trim();
    const found = itemBuilder.product !== undefined ? { product: itemBuilder.product } : shoppingProducts.get(shoppingLineKey(name));
    setPictureButton(btn, found || (name ? { product: null } : undefined));
}

let itemBuilderProductResults = [];
let itemBuilderLookupTimer = null;

// Typing a single item's name looks it up shortly after typing stops
function scheduleItemBuilderLookup() {
    clearTimeout(itemBuilderLookupTimer);
    const name = itemBuilderField('name').value.trim();
    if (name.length < 3) return;
    itemBuilderLookupTimer = setTimeout(() => {
        if (!itemBuilder || itemBuilder.kind !== 'single' || itemBuilderField('name').value.trim() !== name) return;
        searchItemBuilderProducts();
    }, 700);
}

// UK foods (for calories) and Open Food Facts products (with pictures, and calories) for the name
async function searchItemBuilderProducts() {
    const b = itemBuilder;
    const query = itemBuilderField('name').value.trim();
    const results = itemBuilderField('products');
    if (!b || !query) return;
    searchItemBuilderFoods(query);
    results.innerHTML = '<p class="settings-hint shopping-picker-message">Searching Open Food Facts...</p>';
    try {
        const res = await fetch(`/api/shopping-list/products?${new URLSearchParams({ q: query })}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Search failed');
        if (itemBuilder !== b || itemBuilderField('name').value.trim() !== query) return; // the name's changed since
        itemBuilderProductResults = data.products;
        const current = b.product !== undefined ? b.product?.code
            : shoppingProducts.get(shoppingLineKey(itemBuilderField('name').value))?.product?.code;
        results.innerHTML = (data.products.length ? data.products.map((p, i) => `
            <button type="button" class="shopping-picker-option${p.code === current ? ' selected' : ''}" data-i="${i}">
                <img src="${escapeAttr(p.image)}" alt="" loading="lazy">
                <span class="shopping-picker-name">${escapeHtml(p.name)}</span>
                <span class="shopping-picker-brand">${escapeHtml(p.brand || '')}</span>
            </button>`).join('') : '<p class="settings-hint shopping-picker-message">No products found for this name.</p>')
            + '<button type="button" class="btn-control ghost btn-small item-builder-no-pic" data-i="-1">No picture</button>';
        results.querySelectorAll('[data-i]').forEach(btn => {
            btn.onclick = () => chooseItemBuilderProduct(Number(btn.dataset.i));
        });
    } catch (err) {
        if (itemBuilder === b) results.innerHTML = `<p class="settings-hint shopping-picker-message">Couldn't search: ${escapeHtml(err.message)}</p>`;
    }
}

// The best few UK food table matches, as a line of chips with their calories per 100 g
async function searchItemBuilderFoods(query) {
    const b = itemBuilder;
    const el = itemBuilderField('foods');
    try {
        const res = await fetch(`/api/nutrition/search?source=cofid&q=${encodeURIComponent(query)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Search failed');
        if (itemBuilder !== b || itemBuilderField('name').value.trim() !== query) return;
        const foods = data.foods.slice(0, 6);
        el.innerHTML = foods.map((f, i) => `
            <button type="button" class="calendar-entry-tag-chip${b.nutrition?.source === 'cofid' && b.nutrition.sourceId === f.id ? ' selected' : ''}"
                data-i="${i}" title="Use its calories (UK food tables)">${escapeHtml(f.name)} · ${Math.round(f.kcalPer100g)} kcal/100g</button>`).join('');
        el.querySelectorAll('[data-i]').forEach(btn => {
            btn.onclick = async () => {
                if (await setItemBuilderNutritionFrom('cofid', foods[Number(btn.dataset.i)].id)) {
                    el.querySelectorAll('[data-i]').forEach(other => other.classList.toggle('selected', other === btn));
                }
            };
        });
    } catch (err) {
        if (itemBuilder === b) el.innerHTML = '';
    }
}

// Sets the item's calories from a looked-up food (weights it already had are kept unless the food
// lists its own). Returns whether it worked; quiet says nothing when the lookup fails.
async function setItemBuilderNutritionFrom(source, id, quiet = false) {
    const b = itemBuilder;
    const setStatus = (text, isError) => setCalendarSettingsStatus('item-builder-status', text, isError);
    try {
        const res = await fetch(`/api/nutrition/food/${source}/${encodeURIComponent(id)}`);
        const food = await res.json();
        if (!res.ok) throw new Error(food.error || 'Lookup failed');
        if (itemBuilder !== b) return false;
        b.nutrition = {
            kcalPer100g: food.kcalPer100g, proteinPer100g: food.proteinPer100g ?? null, carbsPer100g: food.carbsPer100g ?? null,
            fatPer100g: food.fatPer100g ?? null, alcoholPer100g: food.alcoholPer100g ?? null,
            gramsPerUnit: { ...(b.nutrition?.gramsPerUnit || {}), ...food.gramsPerUnit },
            source: food.source, sourceId: food.id, sourceName: food.name,
        };
        renderItemBuilderCalories();
        setStatus(`Calories from ${food.name}.`, false);
        return true;
    } catch (err) {
        if (!quiet && itemBuilder === b) setStatus(err.message, true);
        return false;
    }
}

// index into the results, or -1 for no picture. A product picked before a name is typed names it;
// its calories come with it, where Open Food Facts has them.
function chooseItemBuilderProduct(index) {
    const b = itemBuilder;
    const product = index < 0 ? null : itemBuilderProductResults[index];
    b.product = product;
    const name = itemBuilderField('name');
    if (product && !name.value.trim()) {
        name.value = product.name;
        onItemBuilderNameInput();
    }
    itemBuilderField('products').querySelectorAll('.shopping-picker-option').forEach((btn, i) => btn.classList.toggle('selected', i === index));
    renderItemBuilderPicture();
    if (!product) return;
    setItemBuilderNutritionFrom('off', product.code, true).then(ok => {
        if (!ok && itemBuilder === b) setCalendarSettingsStatus('item-builder-status', 'Picture chosen. Open Food Facts has no calories for it.', false);
    });
}

// The single item's calories for one person; click to look them up or type them in
function renderItemBuilderCalories() {
    const b = itemBuilder;
    if (!b) return;
    const btn = itemBuilderField('kcal');
    const unit = itemBuilderField('unit').value;
    const result = ingredientCalories(itemBuilderField('amount').value, unit, b.nutrition);
    const name = itemBuilderField('name').value.trim() || 'this item';
    btn.classList.toggle('unset', !('kcal' in result));
    if ('kcal' in result) {
        const macros = formatMacros(result);
        btn.textContent = formatKcal(result.kcal);
        btn.title = `About ${Math.round(result.grams)} g for one person${macros ? `: ${macros}` : ''}. Click to change.`;
    } else {
        btn.textContent = result.missing === 'nutrition' ? '+ kcal' : result.missing === 'unit' ? '? kcal' : `${Math.round(b.nutrition.kcalPer100g)}/100g`;
        btn.title = result.missing === 'nutrition' ? 'Set calories' : result.missing === 'unit' ? `Set how much ${unitLabel(unit, name)} weighs` : 'Enter an amount to count its calories';
    }
}

// The calories dialog works on the builder's copy, kept until the item is saved
function openItemBuilderNutrition() {
    const b = itemBuilder;
    const draft = { id: b.id, name: itemBuilderField('name').value.trim() || 'New item', amount: itemBuilderField('amount').value.trim(),
        unit: itemBuilderField('unit').value.trim(), nutrition: b.nutrition };
    openNutritionDialog(draft, draft.unit, nutrition => {
        if (itemBuilder !== b) return;
        b.nutrition = nutrition;
        renderItemBuilderCalories();
    });
}

// The items this one is made of, in order, each at the amount it uses: a single item in its amount
// and unit, one made of others as how many of it
function renderItemBuilderParts() {
    const b = itemBuilder;
    const list = itemBuilderField('parts');
    list.innerHTML = b.parts.map((p, i) => {
        const child = itemById(p.itemId);
        const group = !!child?.parts;
        return `
        <li class="item-builder-part" data-i="${i}">
            ${partMultipleSelect(p.amount)}
            <span class="item-builder-part-name" title="${child ? escapeAttr(group ? `Made of ${itemSummary(child)}` : `Its own quantity: ${itemSummary(child) || 'none set'}`) : ''}">${group ? ITEM_GROUP_ICON : ''}${escapeHtml(child?.name || p.name)}${confirmedStar(child)}</span>
            <span class="recipe-kcal" data-kcal></span>
            ${child ? '<button type="button" class="recipe-ingredient-btn" data-act="edit" title="Edit this item">✎</button>' : ''}
            <button type="button" class="recipe-ingredient-btn" data-act="up" title="Move up" ${i === 0 ? 'disabled' : ''}>▲</button>
            <button type="button" class="recipe-ingredient-btn" data-act="down" title="Move down" ${i === b.parts.length - 1 ? 'disabled' : ''}>▼</button>
            <button type="button" class="recipe-ingredient-btn" data-act="remove" title="Remove">✕</button>
        </li>`;
    }).join('');
    list.querySelectorAll('.item-builder-part').forEach(row => {
        const i = Number(row.dataset.i);
        row.querySelector('select').onchange = e => {
            b.parts[i].amount = e.target.value;
            refreshItemBuilderCalories();
        };
        row.querySelectorAll('.recipe-ingredient-btn').forEach(btn => {
            btn.onclick = () => {
                const act = btn.dataset.act;
                if (act === 'edit') {
                    // Changed on top of this one, which is kept as it is; a deleted one comes out of it
                    const itemId = b.parts[i].itemId;
                    openItemBuilder(itemById(itemId), { nested: true, onSaved: saved => {
                        if (itemBuilder !== b) return;
                        if (saved) b.parts.forEach(p => { if (p.itemId === itemId) p.name = saved.name; });
                        else b.parts = b.parts.filter(p => p.itemId !== itemId);
                        renderItemBuilderParts();
                        renderItemBuilderPartResults();
                    } });
                    return;
                }
                if (act === 'remove') b.parts.splice(i, 1);
                else {
                    const j = act === 'up' ? i - 1 : i + 1;
                    [b.parts[i], b.parts[j]] = [b.parts[j], b.parts[i]];
                }
                renderItemBuilderParts();
                renderItemBuilderPartResults();
            };
        });
    });
    refreshItemBuilderCalories();
}

// The rows of one part, at the amount it uses
function itemPartRows(part) {
    const child = itemById(part.itemId);
    if (!child) return [{ name: part.name, result: { missing: 'nutrition' } }];
    const n = partTimes(part.amount);
    return child.parts ? itemNutritionRows(child, '', '', n) : itemNutritionRows(child, child.amount, child.unit, n);
}

// Calories on each part and the total for one person, without redrawing the rows (so typing in
// one isn't interrupted)
function refreshItemBuilderCalories() {
    const b = itemBuilder;
    if (!b) return;
    itemBuilderField('parts').querySelectorAll('.item-builder-part').forEach(row => {
        const part = b.parts[Number(row.dataset.i)];
        const cell = row.querySelector('[data-kcal]');
        const t = sumNutrition(itemPartRows(part));
        cell.classList.toggle('unset', !t.counted);
        cell.textContent = t.counted ? formatKcal(t.kcal) + (t.missing.length ? ' +' : '') : '';
        cell.title = t.counted ? [formatNutritionTotal(t), ...nutritionTotalNotes(t)].join('\n') : 'No calories set';
    });
    const totalEl = itemBuilderField('total');
    const t = sumNutrition(b.parts.flatMap(itemPartRows));
    if (!b.parts.length || !t.anySet) {
        totalEl.textContent = b.parts.length ? 'Set calories on the items to see a total.' : '';
        totalEl.title = '';
        return;
    }
    totalEl.textContent = `About ${formatNutritionTotal(t)} per person`
        + (t.missing.length ? ` · ${t.missing.length} item${t.missing.length === 1 ? '' : 's'} not counted` : '');
    totalEl.title = nutritionTotalNotes(t).join('\n');
}

let itemBuilderPartMatches = []; // what the part search found, in order: items, or { create: name }

// Items to add, matching the search box. Leaves out this item and any it's part of, and the same
// for the items set aside to make this one in (an item can't be made of itself); offers to make a
// new item when no name matches exactly.
function renderItemBuilderPartResults() {
    const b = itemBuilder;
    const query = itemBuilderField('part-search').value.trim();
    const el = itemBuilderField('part-results');
    const q = query.toLowerCase();
    const ids = [b.id, ...itemBuilderStack.map(s => s.builder.id)].filter(Boolean);
    const allowed = i => !ids.some(id => i.id === id || itemContains(i, id));
    const found = !q ? [] : ingredientList.filter(i => allowed(i) && i.name.toLowerCase().includes(q))
        .sort((x, y) => y.name.toLowerCase().startsWith(q) - x.name.toLowerCase().startsWith(q))
        .slice(0, 8);
    itemBuilderPartMatches = [...found];
    // An item that's already there is offered instead of making it again
    const same = findIngredientByName(query);
    if (same && allowed(same) && !found.includes(same)) itemBuilderPartMatches.unshift(same);
    else if (q && !same) itemBuilderPartMatches.push({ create: query });
    el.innerHTML = itemBuilderPartMatches.map((m, i) => m.create
        ? `<button type="button" class="item-builder-result item-builder-create" data-i="${i}">+ New item “${escapeHtml(m.create)}”...</button>`
        : `<button type="button" class="item-builder-result" data-i="${i}">
            <span class="item-builder-result-name">${m.parts ? ITEM_GROUP_ICON : ''}${escapeHtml(m.name)}${confirmedStar(m)}</span>
            <span class="item-builder-result-meta">${escapeHtml(itemSummary(m))}</span>
        </button>`).join('');
    el.querySelectorAll('[data-i]').forEach(btn => {
        btn.onclick = () => addItemBuilderPart(itemBuilderPartMatches[Number(btn.dataset.i)]);
    });
}

// match: an item (added at its one-person quantity, or one of it), or { create: name } to make a
// new item in the item builder first, added once it's saved
function addItemBuilderPart(match) {
    const b = itemBuilder;
    if (!b || !match) return;
    if (match.create) {
        openItemBuilder(null, { name: match.create, nested: true, onSaved: saved => {
            if (saved && itemBuilder === b) addItemBuilderPart(saved);
        } });
        return;
    }
    const item = match;
    b.parts.push({ itemId: item.id, name: item.name, amount: '1', unit: PART_TIMES_UNIT });
    const search = itemBuilderField('part-search');
    search.value = '';
    search.focus();
    renderItemBuilderParts();
    renderItemBuilderPartResults();
}

function onItemBuilderPartSearchKey(event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (itemBuilderPartMatches.length) addItemBuilderPart(itemBuilderPartMatches[0]);
}

async function saveItemBuilder() {
    const b = itemBuilder;
    if (!b) return;
    const setStatus = (text, isError) => setCalendarSettingsStatus('item-builder-status', text, isError);
    const name = itemBuilderField('name').value.trim();
    if (!name) { setStatus('Enter a name.', true); itemBuilderField('name').focus(); return; }
    const same = findIngredientByName(name);
    if (same && same.id !== b.id) { setStatus(`There's already an item called ${same.name}.`, true); itemBuilderField('name').focus(); return; }
    const group = b.kind === 'group';
    if (group && !b.parts.length) { setStatus('Add at least one item, or make it a single item.', true); itemBuilderField('part-search').focus(); return; }
    const body = {
        name, confirmed: itemBuilderField('confirmed').checked,
        amount: group ? '' : itemBuilderField('amount').value.trim(),
        unit: group ? '' : itemBuilderField('unit').value.trim(),
        parts: group ? b.parts.map(p => ({ id: p.itemId, amount: p.amount.trim(), unit: PART_TIMES_UNIT })) : [],
    };
    if (!group) body.nutrition = b.nutrition;
    const btn = itemBuilderField('save-btn');
    btn.disabled = true;
    try {
        const saved = await sendIngredient(b.id ? `/api/ingredients/${encodeURIComponent(b.id)}` : '/api/ingredients', b.id ? 'PUT' : 'POST', body);
        // The picture goes with the name (saved after it, so it's under the new name)
        if (!group && b.product !== undefined) {
            try {
                const res = await fetch('/api/shopping-list/product', {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: saved.name, product: b.product })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to save');
                shoppingProducts.set(shoppingLineKey(saved.name), data);
            } catch (err) {
                showToast(`Saved, but not the picture: ${err.message}`, 'error', 4000);
            }
            refreshShoppingPictures();
        }
        if (b.originalName && saved.name !== b.originalName) loadShoppingList(); // the server renamed it there too
        closeItemBuilder(true);
        await loadIngredients();
        b.onSaved?.(itemById(saved.id) || saved);
    } catch (err) {
        setStatus(err.message, true);
    } finally {
        btn.disabled = false;
    }
}

// An item that's part of other items or on meals on the calendar can't be deleted: they're listed
// instead, so each can be changed to use something else
async function deleteItemBuilderItem() {
    const b = itemBuilder;
    if (!b?.id) return;
    const url = `/api/ingredients/${encodeURIComponent(b.id)}`;
    try {
        const uses = await fetch(`${url}/uses`).then(r => r.json());
        if (itemBuilder !== b) return;
        if (uses.error) return showItemBuilderUses(uses);
        showItemBuilderUses(null);
        if (!confirm(`Delete "${b.originalName}"? It's also taken out of the meal plan.`)) return;
        const res = await fetch(url, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) {
            if ((data.items?.length || data.meals?.length) && itemBuilder === b) return showItemBuilderUses(data);
            throw new Error(data.error || 'Failed to delete');
        }
        closeItemBuilder(true);
        await loadIngredients();
        b.onSaved?.(null);
    } catch (err) {
        setCalendarSettingsStatus('item-builder-status', err.message, true);
    }
}

// uses: { items: [{ id, name }], meals: [...], error } from the server, or null to clear the list
function showItemBuilderUses(uses) {
    const el = itemBuilderField('uses');
    const items = uses?.items || [], meals = uses?.meals || [];
    el.hidden = !items.length && !meals.length;
    if (el.hidden) { el.innerHTML = ''; return; }
    setCalendarSettingsStatus('item-builder-status', uses.error, true);
    const shortDate = ymd => {
        const [y, m, d] = ymd.split('-').map(Number);
        const date = new Date(y, m - 1, d);
        return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short',
            ...(y === new Date().getFullYear() ? {} : { year: 'numeric' }) });
    };
    el.innerHTML = (items.length ? `<p class="item-builder-uses-heading">Part of</p>` + items.map(i => `
        <button type="button" class="item-builder-use" data-item="${escapeHtml(i.id)}" title="Open this item">
            <span class="item-builder-use-name">${escapeHtml(i.name)}</span>
        </button>`).join('') : '') +
        (meals.length ? `<p class="item-builder-uses-heading">In meals on the calendar</p>` + meals.map(m => `
        <button type="button" class="item-builder-use" data-date="${escapeHtml(m.date)}" title="Open this day on the Meals calendar">
            <span class="item-builder-use-date">${escapeHtml(shortDate(m.date))}</span>
            <span class="item-builder-use-name">${escapeHtml(m.title || m.parts.join(', ') || 'Meal')}${
                m.repeat ? ` <span class="item-builder-use-repeat" title="${escapeHtml(describeCalendarRepeat(m.repeat))}">(repeats)</span>` : ''}</span>
        </button>`).join('') : '');
    el.querySelectorAll('.item-builder-use').forEach(btn => btn.onclick = () =>
        btn.dataset.item ? goToItem(btn.dataset.item) : goToMealDay(btn.dataset.date));
}

// Closes this item and any it was opened from; false if one is kept to save its changes first
function closeAllItemBuilders() {
    while (itemBuilder) {
        const b = itemBuilder;
        closeItemBuilder();
        if (itemBuilder === b) return false;
    }
    return true;
}

// Leaves the item for another it's part of, to take it out of that one
function goToItem(id) {
    const item = itemById(id);
    if (!item || !closeAllItemBuilders()) return;
    openItemBuilder(item);
}

// Leaves the item for the Meals calendar, at the day of a meal it's on, with that day open
function goToMealDay(date) {
    if (!closeAllItemBuilders()) return;
    if (document.getElementById('calendar-entry-modal').style.display !== 'none') closeCalendarEntryModal();
    const [y, m, d] = date.split('-').map(Number);
    const day = new Date(y, m - 1, d);
    if (appView !== 'recipes') showRecipes('calendar');
    else setMealsTab('calendar');
    calendarMonth = new Date(y, m - 1, 1);
    calendarWeekStart = startOfCalendarWeek(day);
    renderCalendar();
    openMealDayView(date);
}

// --- Used in: every item and calendar meal the item being changed is in, each with the quantity it
// uses there, to change them all in one place. In an item that's its amount and unit there (how many
// for one made of others); on a meal any amount and unit of its own (blank for the item's) and how many. ---
let itemQuantities = null; // { itemId, items: [{ id, name, position, amount, unit }], meals: [{ id, date, title, repeat, amount, unit, times }], savedJson }

const itemQuantitiesSnapshot = () => JSON.stringify({ items: itemQuantities.items, meals: itemQuantities.meals });
const itemQuantitiesDirty = () => !!itemQuantities && itemQuantitiesSnapshot() !== itemQuantities.savedJson;
const setItemQuantitiesStatus = (text, isError) => setCalendarSettingsStatus('item-quantities-status', text, isError);

async function openItemQuantities() {
    const b = itemBuilder;
    if (!b?.id) return;
    const item = itemById(b.id);
    document.getElementById('item-quantities-item').textContent = item?.name || b.originalName;
    document.getElementById('item-quantities-list').innerHTML = '<p class="settings-hint">Loading...</p>';
    setItemQuantitiesStatus('', false);
    itemQuantities = null;
    bringModalToFront('item-quantities-modal');
    document.getElementById('item-quantities-modal').style.display = 'flex';
    try {
        const res = await fetch(`/api/ingredients/${encodeURIComponent(b.id)}/quantities`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load');
        setItemQuantities(b.id, data);
    } catch (err) {
        document.getElementById('item-quantities-list').innerHTML = '';
        setItemQuantitiesStatus(err.message, true);
    }
}

function setItemQuantities(itemId, data) {
    const item = itemById(itemId);
    itemQuantities = {
        itemId,
        items: (data.items || []).map(u => ({ id: u.id, name: u.name, position: u.position, amount: String(partTimes(u.amount)), unit: PART_TIMES_UNIT })),
        // One made of others keeps just how many of it on a meal
        meals: (data.meals || []).map(m => {
            const part = { id: itemId, amount: m.amount, unit: m.unit, times: m.times };
            return { id: m.id, date: m.date, title: m.title, repeat: m.repeat,
                amount: item?.parts ? '' : m.amount || '', unit: item?.parts ? '' : m.unit || '', times: mealPartTimes(part, item) };
        }),
    };
    itemQuantities.savedJson = itemQuantitiesSnapshot();
    renderItemQuantities();
}

function renderItemQuantities() {
    const q = itemQuantities;
    const el = document.getElementById('item-quantities-list');
    const item = itemById(q.itemId);
    const group = !!item?.parts;
    if (!q.items.length && !q.meals.length) {
        el.innerHTML = '<p class="settings-hint">This item isn\'t in any other items or meals on the calendar.</p>';
        return;
    }
    const shortDate = ymd => {
        const [y, m, d] = ymd.split('-').map(Number);
        return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short',
            ...(y === new Date().getFullYear() ? {} : { year: 'numeric' }) });
    };
    const amountInputs = (u, placeholderAmount, placeholderUnit) => group
        ? `<input type="text" class="recipe-amount" data-field="amount" value="${escapeAttr(u.amount)}" maxlength="20" placeholder="1" aria-label="How many" title="How many">
            <span class="item-builder-times">×</span>`
        : `<input type="text" class="recipe-amount" data-field="amount" value="${escapeAttr(u.amount)}" maxlength="20" placeholder="${escapeAttr(placeholderAmount)}" aria-label="Amount">
            <input type="text" class="recipe-unit" data-field="unit" value="${escapeAttr(u.unit)}" maxlength="40" placeholder="${escapeAttr(placeholderUnit)}" list="recipe-units" aria-label="Unit">`;
    // On a meal, blank uses the item's own quantity, shown as the placeholder
    const mealInputs = u => (group ? '' : amountInputs(u, item?.amount || 'Amount', item?.unit || 'Unit') + '<span class="item-builder-times">×</span>')
        + `<input type="text" class="recipe-amount" data-field="times" value="${escapeAttr(String(Number(u.times.toFixed(2))))}" maxlength="6" aria-label="How many" title="How many">`
        + (group ? '<span class="item-builder-times">×</span>' : '');
    el.innerHTML =
        (q.items.length ? `<p class="item-builder-uses-heading">Part of</p>` + q.items.map((u, i) => `
        <div class="item-quantities-row" data-kind="items" data-i="${i}">
            <span class="item-quantities-inputs">${partMultipleSelect(u.amount, 'data-field="amount"')}</span>
            <span class="item-builder-use-name">${escapeHtml(u.name)}</span>
        </div>`).join('') : '') +
        (q.meals.length ? `<p class="item-builder-uses-heading">In meals on the calendar${group ? '' : ' <span class="calendar-entry-tags-hint">— leave blank for the item\'s own quantity</span>'}</p>` + q.meals.map((m, i) => `
        <div class="item-quantities-row" data-kind="meals" data-i="${i}">
            <span class="item-quantities-inputs">${mealInputs(m)}</span>
            <span class="item-builder-use-date">${escapeHtml(shortDate(m.date))}</span>
            ${m.title ? `<span class="item-builder-use-name">${escapeHtml(m.title)}</span>` : ''}
            ${m.repeat ? `<span class="item-builder-use-repeat" title="${escapeAttr(describeCalendarRepeat(m.repeat))}">(repeats)</span>` : ''}
        </div>`).join('') : '');
    el.querySelectorAll('.item-quantities-row').forEach(row => {
        const u = q[row.dataset.kind][Number(row.dataset.i)];
        const select = row.querySelector('select');
        if (select) select.onchange = () => { u.amount = select.value; };
        row.querySelectorAll('input').forEach(input => {
            input.oninput = () => {
                if (input.dataset.field === 'times') {
                    const n = parseAmount(input.value);
                    input.classList.toggle('invalid', !(n > 0 && n <= 99));
                    if (n > 0 && n <= 99) u.times = n;
                } else u[input.dataset.field] = input.value;
            };
            input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveItemQuantities(); } };
        });
    });
}

async function saveItemQuantities() {
    const q = itemQuantities;
    if (!q) return;
    if (document.querySelector('#item-quantities-list input.invalid')) {
        setItemQuantitiesStatus('How many must be more than 0 and at most 99.', true);
        return;
    }
    const saved = JSON.parse(q.savedJson);
    const same = (a, b, keys) => keys.every(k => String(a[k]).trim() === String(b[k]).trim());
    const items = q.items.filter((u, i) => !same(u, saved.items[i], ['amount']))
        .map(u => ({ id: u.id, position: u.position, amount: u.amount.trim(), unit: PART_TIMES_UNIT }));
    const meals = q.meals.filter((m, i) => !same(m, saved.meals[i], ['amount', 'unit', 'times']))
        .map(m => ({ id: m.id, amount: m.amount.trim(), unit: m.unit.trim(), times: m.times }));
    if (!items.length && !meals.length) { closeItemQuantities(true); return; }
    const btn = document.getElementById('item-quantities-save-btn');
    btn.disabled = true;
    try {
        await sendIngredient(`/api/ingredients/${encodeURIComponent(q.itemId)}/quantities`, 'PUT', { items, meals });
        // Items set aside under this one keep their parts as they are, so they get the new amounts too
        for (const { builder } of itemBuilderStack) {
            for (const u of items) {
                const part = builder.id === u.id && builder.parts[u.position];
                if (part?.itemId === q.itemId) Object.assign(part, { amount: u.amount, unit: u.unit });
            }
        }
        closeItemQuantities(true);
        await loadIngredients();
        renderCalendar();
        showToast(`Changed ${items.length + meals.length} quantit${items.length + meals.length === 1 ? 'y' : 'ies'}`, 'success', 2500);
    } catch (err) {
        setItemQuantitiesStatus(err.message, true);
    } finally {
        btn.disabled = false;
    }
}

function closeItemQuantities(force = false) {
    if (!force && itemQuantitiesDirty() && !confirm('Discard the changes to these quantities?')) return;
    document.getElementById('item-quantities-modal').style.display = 'none';
    itemQuantities = null;
}

// --- Recipes tab: calories. Each ingredient stores kcal and grams of protein, carbs and fat per
// 100 g, plus the weight of one of each unit (cup, each, packet...), so any amount in any meal can
// be converted. ---
const WEIGHT_GRAMS = { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 };
const VOLUME_ML = { ml: 1, l: 1000, tsp: 4.92892, tbsp: 14.7868, cup: 236.588 };
const UNIT_ALIASES = {
    g: ['g', 'gram', 'grams', 'gramme', 'grammes', 'gr', 'gm', 'gms'],
    kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
    oz: ['oz', 'ounce', 'ounces'],
    lb: ['lb', 'lbs', 'pound', 'pounds'],
    ml: ['ml', 'mls', 'millilitre', 'millilitres', 'milliliter', 'milliliters'],
    l: ['l', 'litre', 'litres', 'liter', 'liters', 'ltr'],
    tsp: ['tsp', 'tsps', 'teaspoon', 'teaspoons'],
    tbsp: ['tbsp', 'tbsps', 'tbs', 'tbl', 'tablespoon', 'tablespoons'],
    cup: ['cup', 'cups'],
    each: ['', 'each', 'whole', 'item', 'items', 'x'],
};
const UNIT_KEYS = new Map(Object.entries(UNIT_ALIASES).flatMap(([key, names]) => names.map(n => [n, key])));

// The key an ingredient's gramsPerUnit uses for a unit as typed: "Tablespoons" -> tbsp,
// "" -> each, "packets" -> packet
function unitKey(unit) {
    const u = (unit || '').trim().toLowerCase().replace(/\.$/, '');
    if (UNIT_KEYS.has(u)) return UNIT_KEYS.get(u);
    if (/(ch|sh|x)es$/.test(u)) return u.slice(0, -2);
    if (u.length > 3 && u.endsWith('s') && !u.endsWith('ss')) return u.slice(0, -1);
    return u;
}

const UNICODE_FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

// "2", "0.5", "1,5", "1/2", "1 1/2", "1½", "2-3" (the middle) -> number, otherwise null
function parseAmount(text) {
    const s = (text || '').trim().replace(/,/g, '.')
        .replace(/(\d)?\s*([½¼¾⅓⅔⅛])/g, (_, whole, f) => String((Number(whole) || 0) + UNICODE_FRACTIONS[f]));
    const one = part => {
        const m = part.trim().match(/^(?:(\d+(?:\.\d+)?)\s+)?(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?$/);
        if (!m) return null;
        const value = m[3] ? Number(m[2]) / Number(m[3]) : Number(m[2]);
        return (m[1] ? Number(m[1]) : 0) + value;
    };
    const range = s.split(/\s*(?:-|–|to)\s*/);
    if (range.length === 2) {
        const [a, b] = range.map(one);
        return a != null && b != null ? (a + b) / 2 : null;
    }
    const v = one(s);
    return v != null && Number.isFinite(v) ? v : null;
}

// Words for one whole pack of a product. Open Food Facts gives its pack size as "pack", which
// any of these uses unless the ingredient has its own weight for that word.
const PACK_WORDS = new Set(['pack', 'packet', 'tin', 'can', 'jar', 'bottle', 'bag', 'box', 'pot', 'tub', 'carton', 'pouch', 'bar']);

// Grams in one of this unit, or null if it can't be worked out. Volumes without their own
// weight use the density of any volume the food does list, or water's.
function gramsPerOne(key, gramsPerUnit) {
    if (WEIGHT_GRAMS[key]) return WEIGHT_GRAMS[key];
    if (gramsPerUnit[key] > 0) return gramsPerUnit[key];
    if (PACK_WORDS.has(key) && gramsPerUnit.pack > 0) return gramsPerUnit.pack;
    if (VOLUME_ML[key]) {
        const known = Object.keys(VOLUME_ML).find(v => gramsPerUnit[v] > 0);
        const density = known ? gramsPerUnit[known] / VOLUME_ML[known] : 1;
        return VOLUME_ML[key] * density;
    }
    return null;
}

const MACROS = [['protein', 'proteinPer100g'], ['carbs', 'carbsPer100g'], ['fat', 'fatPer100g']];

// UK alcohol units: one is 10 ml, or 8 g, of pure alcohol
const ALCOHOL_GRAMS_PER_UNIT = 8;

// { kcal, grams, protein, carbs, fat, alcohol } for an amount of an ingredient (a macro is null if
// not known; alcohol is grams, 0 if not known), or { missing } saying what's needed: 'nutrition' (no calories set), 'amount' (no
// quantity) or 'unit' (unknown weight of one).
function ingredientCalories(amount, unit, nutrition) {
    if (!nutrition) return { missing: 'nutrition' };
    let qty = parseAmount(amount);
    if (qty == null) {
        if ((amount || '').trim() || !(unit || '').trim()) return { missing: 'amount' };
        qty = 1; // "pinch", "bunch" with no number: one of it
    }
    const perOne = gramsPerOne(unitKey(unit), nutrition.gramsPerUnit || {});
    if (perOne == null) return { missing: 'unit' };
    const grams = qty * perOne;
    const result = { grams, kcal: grams * nutrition.kcalPer100g / 100 };
    for (const [macro, key] of MACROS) result[macro] = nutrition[key] == null ? null : grams * nutrition[key] / 100;
    result.alcohol = grams * (nutrition.alcoholPer100g ?? 0) / 100;
    return result;
}

const formatKcal = kcal => `${Math.round(kcal).toLocaleString()} kcal`;
const formatGrams = g => `${g < 10 ? Math.round(g * 10) / 10 : Math.round(g).toLocaleString()} g`;

// "1.5 units alcohol", or '' for none
const formatAlcohol = grams => {
    if (!(grams > 0)) return '';
    const units = Math.round(grams / ALCOHOL_GRAMS_PER_UNIT * 10) / 10;
    return `${units || '<0.1'} unit${units === 1 ? '' : 's'} alcohol`;
};

// "12 g protein · 30 g carbs · 5 g fat" for the macros that are known (then any alcohol), or ''
const formatMacros = r => [...MACROS.filter(([m]) => r[m] != null).map(([m]) => `${formatGrams(r[m])} ${m}`), formatAlcohol(r.alcohol)]
    .filter(Boolean).join(' · ');
const unitLabel = (unit, ingredientName) => (unit || '').trim() || `one ${ingredientName.toLowerCase()}`;

// The result of ingredientCalories for k of it
function scaleNutrition(result, k) {
    if (k === 1 || !('kcal' in result)) return result;
    const out = { ...result };
    for (const key of ['grams', 'kcal', 'protein', 'carbs', 'fat', 'alcohol']) if (out[key] != null) out[key] *= k;
    return out;
}

// How many of an item's own quantity a part of one made of others is ('' is one). Saved as its
// amount, with "×" for its unit; picked from PART_MULTIPLES.
const partTimes = amount => parseAmount(amount) ?? 1;
const PART_TIMES_UNIT = '×';
const PART_MULTIPLES = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5, 6]; // as lib/quantities.js

// The choice of how many for a part, at amount (one not offered, kept from before, is offered too)
function partMultipleSelect(amount, attrs = '') {
    const current = partTimes(amount);
    const choices = PART_MULTIPLES.includes(current) ? PART_MULTIPLES : [...PART_MULTIPLES, current].sort((a, b) => a - b);
    return `<select class="item-part-multiple" aria-label="How many" title="How many of its own quantity" ${attrs}>${
        choices.map(m => `<option value="${m}"${m === current ? ' selected' : ''}>${m} ×</option>`).join('')}</select>`;
}

// Every single item in an item at the amounts it uses, as [{ name, result }] (each result from
// ingredientCalories) for sumNutrition. A single item is counted at amount/unit; one made of
// others counts what it's made of at their amounts, times how many of it there are.
function itemNutritionRows(item, amount, unit, times = 1, seen = new Set()) {
    if (!item) return [];
    if (!item.parts) return [{ name: item.name, result: scaleNutrition(ingredientCalories(amount, unit, item.nutrition), times) }];
    if (seen.has(item.id)) return [];
    const inner = new Set(seen).add(item.id);
    return item.parts.flatMap(p => {
        const child = itemById(p.itemId);
        if (!child) return [{ name: p.name, result: { missing: 'nutrition' } }];
        // Each is how many of that item's own quantity
        const n = times * partTimes(p.amount);
        return child.parts ? itemNutritionRows(child, '', '', n, inner) : itemNutritionRows(child, child.amount, child.unit, n, inner);
    });
}

// An item for one person: a single item at its one-person quantity, or one of an item made of others
const itemOnePersonRows = item => item ? itemNutritionRows(item, item.amount, item.unit) : [];

// Adds up [{ name, result }] (each result from ingredientCalories): { kcal, protein, carbs, fat, alcohol,
// counted, missing: names not counted, noMacros: names counted without protein, carbs or fat,
// anySet: whether any has calories set }. Rows with no name aren't listed as missing.
function sumNutrition(rows) {
    const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, alcohol: 0, counted: 0, missing: [], noMacros: [], anySet: false };
    for (const { name, result } of rows) {
        if (result.missing !== 'nutrition') t.anySet = true;
        if (!('kcal' in result)) {
            if (name) t.missing.push(name);
            continue;
        }
        t.kcal += result.kcal;
        t.counted++;
        for (const [m] of MACROS) t[m] += result[m] ?? 0;
        t.alcohol += result.alcohol;
        if (MACROS.some(([m]) => result[m] == null)) t.noMacros.push(name);
    }
    return t;
}

// "650 kcal · 32 g protein · 70 g carbs · 21 g fat · 2 units alcohol". Protein, carbs and fat are
// left out until at least one counted item has them; alcohol only shows when there is some.
const formatNutritionTotal = t => {
    const macros = t.noMacros.length < t.counted ? formatMacros(t) : formatAlcohol(t.alcohol);
    return `${formatKcal(t.kcal)}${macros ? ` · ${macros}` : ''}`;
};

// What a total leaves out, one line each, for its tooltip
const nutritionTotalNotes = t => [
    t.missing.length ? `Not counted: ${t.missing.join(', ')}` : '',
    t.noMacros.length && t.noMacros.length < t.counted ? `No protein, carbs or fat for: ${t.noMacros.join(', ')}` : '',
].filter(Boolean);

// The calories button on a row of the Items list. An item made of others shows its total.
function ingredientCaloriesButton(ingredient) {
    if (ingredient.parts) {
        const t = sumNutrition(itemOnePersonRows(ingredient));
        if (!t.counted) return { text: '', cls: 'unset', title: 'Set calories on the items it\'s made of to see a total' };
        return { text: formatKcal(t.kcal) + (t.missing.length ? ' +' : ''), cls: '',
            title: [`About ${formatNutritionTotal(t)} per person`, ...nutritionTotalNotes(t)].join('\n') };
    }
    const result = ingredientCalories(ingredient.amount, ingredient.unit, ingredient.nutrition);
    if ('kcal' in result) {
        const macros = formatMacros(result);
        return { text: formatKcal(result.kcal), cls: '', title: `About ${Math.round(result.grams)} g for one person${macros ? `: ${macros}` : ''}. Click to change.` };
    }
    if (result.missing === 'nutrition') return { text: '+ kcal', cls: 'unset', title: 'Set calories' };
    if (result.missing === 'unit') return { text: '? kcal', cls: 'unset', title: `Set how much ${unitLabel(ingredient.unit, ingredient.name)} weighs` };
    return { text: `${Math.round(ingredient.nutrition.kcalPer100g)}/100g`, cls: '', title: `${ingredient.nutrition.kcalPer100g} kcal per 100 g` };
}

let nutritionDialog = null; // { ingredient, unit, source, sourceId, sourceName, sourceKcal, gramsPerUnit, onSave }
const MACRO_INPUTS = { proteinPer100g: 'nutrition-protein', carbsPer100g: 'nutrition-carbs', fatPer100g: 'nutrition-fat', alcoholPer100g: 'nutrition-alcohol' };

// Where calories can be looked up (the server's lib/nutrition.js)
const NUTRITION_SOURCES = {
    cofid: { label: 'UK food tables', hint: 'Basic foods, from the UK\'s official food tables (McCance and Widdowson\'s Composition of Foods). Contains public sector information licensed under the <a href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener">Open Government Licence v3.0</a>.' },
    off: { label: 'Open Food Facts', hint: 'Packaged products sold in the UK, from <a href="https://uk.openfoodfacts.org/" target="_blank" rel="noopener">Open Food Facts</a>, added by its users from the labels. Check the figure against the packet if it looks odd.' },
    usda: { label: 'USDA', hint: 'US foods, from USDA FoodData Central, using American names (eggplant, zucchini). Needs a free key in Settings → Integrations.' },
};
const NUTRITION_SOURCE_KEY = 'ammui.nutritionSource';

function lastNutritionSource() {
    try {
        const saved = localStorage.getItem(NUTRITION_SOURCE_KEY);
        return NUTRITION_SOURCES[saved] ? saved : 'cofid';
    } catch {
        return 'cofid';
    }
}

function setNutritionStatus(text, isError) {
    setCalendarSettingsStatus('nutrition-status', text, isError);
}

// unit: the unit to ask the weight of, if the ingredient's own isn't the one needed (a meal can
// use an ingredient in a different unit). onSave(nutrition), if given, gets the figures (null for
// none) instead of them being saved to the item, as the item builder does until its item is saved.
function openNutritionDialog(ingredient, unit = ingredient.unit, onSave = null) {
    const n = ingredient.nutrition;
    bringModalToFront('nutrition-modal');
    nutritionDialog = {
        ingredient, unit, onSave,
        source: n?.source || '',
        sourceId: n?.sourceId || '',
        sourceName: n?.sourceName || '',
        sourceKcal: n?.kcalPer100g ?? null,
        gramsPerUnit: { ...(n?.gramsPerUnit || {}) },
    };
    document.getElementById('nutrition-ingredient-name').textContent = ingredient.name;
    document.getElementById('nutrition-search-input').value = ingredient.name;
    document.getElementById('nutrition-results').innerHTML = '';
    document.getElementById('nutrition-kcal').value = n ? n.kcalPer100g : '';
    for (const [key, inputId] of Object.entries(MACRO_INPUTS)) document.getElementById(inputId).value = n?.[key] ?? '';
    document.getElementById('nutrition-remove-btn').style.visibility = n ? '' : 'hidden';
    setNutritionStatus('', false);
    // Search where this ingredient came from, otherwise wherever was used last
    setNutritionSearchSource(NUTRITION_SOURCES[n?.source] ? n.source : lastNutritionSource(), false);
    renderNutritionForm();
    document.getElementById('nutrition-modal').style.display = 'flex';
    if (!n) searchNutrition();
}

// The source tabs above the search box; remember picks the source for next time
function setNutritionSearchSource(source, remember = true) {
    document.querySelectorAll('#nutrition-sources [data-source]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.source === source);
        btn.setAttribute('aria-selected', btn.dataset.source === source ? 'true' : 'false');
    });
    document.getElementById('nutrition-source-hint').innerHTML = NUTRITION_SOURCES[source].hint;
    document.getElementById('nutrition-branded-option').hidden = source !== 'usda';
    if (!remember) return;
    try { localStorage.setItem(NUTRITION_SOURCE_KEY, source); } catch { /* not kept; fine */ }
    document.getElementById('nutrition-results').innerHTML = '';
    searchNutrition();
}

const nutritionSearchSource = () =>
    document.querySelector('#nutrition-sources [data-source].active')?.dataset.source || 'cofid';

function closeNutritionDialog() {
    document.getElementById('nutrition-modal').style.display = 'none';
    nutritionDialog = null;
}

// Where the figures came from, and the weight-of-one box for units that aren't a weight
function renderNutritionForm() {
    const d = nutritionDialog;
    const key = unitKey(d.unit);
    document.getElementById('nutrition-source').textContent = d.source && NUTRITION_SOURCES[d.source]
        ? `From ${NUTRITION_SOURCES[d.source].label}: ${d.sourceName}` : '';

    const group = document.getElementById('nutrition-unit-group');
    group.hidden = !!WEIGHT_GRAMS[key];
    if (group.hidden) { updateNutritionPreview(); return; }
    const label = unitLabel(d.unit, d.ingredient.name);
    document.getElementById('nutrition-unit-label').textContent = `Weight of ${/^one /.test(label) ? label : `1 ${label}`} (g)`;
    const input = document.getElementById('nutrition-unit-grams');
    const own = d.gramsPerUnit[key];
    const worked = gramsPerOne(key, d.gramsPerUnit);
    input.value = own > 0 ? own : '';
    input.placeholder = worked ? String(Math.round(worked * 10) / 10) : 'Check the packet';
    const known = Object.entries(d.gramsPerUnit).map(([u, g]) => `${u === 'each' ? 'one' : `1 ${u}`} = ${g} g`);
    let hint = known.length ? `Known weights: ${known.join(' · ')}` : '';
    if (!(own > 0) && VOLUME_ML[key]) hint = `Leave empty to work it out${known.length ? ` from ${known.join(', ')}` : ' as if it weighs the same as water'}.`;
    else if (!(own > 0) && worked) hint = `Leave empty to use the pack size, ${worked} g.`;
    document.getElementById('nutrition-unit-hint').textContent = hint;
    updateNutritionPreview();
}

// The nutrition the form would save
function nutritionFromForm() {
    const d = nutritionDialog;
    const kcalText = document.getElementById('nutrition-kcal').value.trim();
    if (kcalText === '') return null;
    const gramsPerUnit = { ...d.gramsPerUnit };
    const key = unitKey(d.unit);
    if (!document.getElementById('nutrition-unit-group').hidden) {
        const grams = Number(document.getElementById('nutrition-unit-grams').value);
        if (grams > 0) gramsPerUnit[key] = grams;
        else delete gramsPerUnit[key];
    }
    // A figure typed over the looked-up one is no longer that food's
    const kcalPer100g = Number(kcalText);
    const macros = {};
    for (const [key, inputId] of Object.entries(MACRO_INPUTS)) {
        const text = document.getElementById(inputId).value.trim();
        macros[key] = text === '' ? null : Number(text);
    }
    const looked = d.source && kcalPer100g === d.sourceKcal;
    return { kcalPer100g, ...macros, gramsPerUnit, source: looked ? d.source : '', sourceId: looked ? d.sourceId : '', sourceName: looked ? d.sourceName : '' };
}

// What the ingredient comes to for one person (or for one of the unit being asked about)
function updateNutritionPreview() {
    const d = nutritionDialog;
    const el = document.getElementById('nutrition-preview');
    if (!d) return;
    const nutrition = nutritionFromForm();
    const ing = d.ingredient;
    const forPerson = unitKey(d.unit) === unitKey(ing.unit) && parseAmount(ing.amount) != null;
    const amount = forPerson ? ing.amount : '1';
    const result = ingredientCalories(amount, d.unit, nutrition);
    if (!('kcal' in result)) { el.textContent = ''; return; }
    const what = `${amount} ${unitLabel(d.unit, ing.name).replace(/^one /, '')}`;
    const macros = formatMacros(result);
    el.textContent = `${what} (${Math.round(result.grams)} g) ≈ ${formatKcal(result.kcal)}${macros ? ` · ${macros}` : ''}${forPerson ? ' per person' : ''}`;
}

// Product labels and US figures vary (and are sometimes plain wrong), so alongside them show
// what the UK food tables give for the same search, to compare against or use instead
async function showNutritionReference(source, query) {
    const d = nutritionDialog;
    const el = document.getElementById('nutrition-reference');
    el.hidden = true;
    if (source === 'cofid') return;
    try {
        const res = await fetch(`/api/nutrition/search?source=cofid&q=${encodeURIComponent(query)}`);
        const data = await res.json();
        const food = res.ok && data.foods[0];
        if (!food || nutritionDialog !== d || nutritionSearchSource() !== source) return;
        el.innerHTML = `For comparison, the UK food tables give <b>${escapeHtml(food.name)}</b> as ${Math.round(food.kcalPer100g)} kcal/100g.
            <button type="button">Use this</button>`;
        el.querySelector('button').onclick = () => pickNutritionFood('cofid', food.id, null);
        el.hidden = false;
    } catch {
        // Just a comparison; leave it out
    }
}

async function searchNutrition() {
    const d = nutritionDialog;
    const query = document.getElementById('nutrition-search-input').value.trim();
    const resultsEl = document.getElementById('nutrition-results');
    if (!d || !query) return;
    const source = nutritionSearchSource();
    const branded = document.getElementById('nutrition-branded').checked ? '1' : '0';
    resultsEl.innerHTML = '<p class="settings-hint">Searching...</p>';
    showNutritionReference(source, query);
    try {
        const res = await fetch(`/api/nutrition/search?source=${source}&q=${encodeURIComponent(query)}&branded=${branded}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Search failed');
        // A newer search (another source, or the dialog closed) has taken over
        if (nutritionDialog !== d || nutritionSearchSource() !== source) return;
        if (!data.foods.length) {
            resultsEl.innerHTML = '<p class="settings-hint">Nothing found. Try fewer or simpler words, or type the calories in below.</p>';
            return;
        }
        resultsEl.innerHTML = data.foods.map(f => {
            const detail = [f.brand, f.size].filter(Boolean).map(escapeHtml).join(' · ');
            return `
            <button type="button" class="nutrition-result${f.source === d.source && f.id === d.sourceId ? ' active' : ''}" data-source="${f.source}" data-id="${escapeAttr(f.id)}">
                <span class="nutrition-result-name">${escapeHtml(f.name)}${detail ? ` <span class="nutrition-result-type">${detail}</span>` : ''}
                    ${f.doubtful ? '<span class="nutrition-result-doubt">⚠ The calories on this label don\'t match its protein, carbs and fat</span>' : ''}</span>
                <span class="nutrition-result-kcal">${Math.round(f.kcalPer100g)} kcal/100g</span>
            </button>`;
        }).join('');
        resultsEl.querySelectorAll('.nutrition-result').forEach(btn => {
            btn.onclick = () => pickNutritionFood(btn.dataset.source, btn.dataset.id, btn);
        });
    } catch (err) {
        if (nutritionDialog === d) resultsEl.innerHTML = `<p class="settings-hint">${escapeHtml(err.message)}</p>`;
    }
}

async function pickNutritionFood(source, id, btn) {
    const d = nutritionDialog;
    setNutritionStatus('Loading...', false);
    try {
        const res = await fetch(`/api/nutrition/food/${source}/${encodeURIComponent(id)}`);
        const food = await res.json();
        if (!res.ok) throw new Error(food.error || 'Lookup failed');
        if (nutritionDialog !== d) return;
        d.source = food.source;
        d.sourceId = food.id;
        d.sourceName = food.name;
        d.sourceKcal = food.kcalPer100g;
        // Weights typed in earlier (a packet, say) stay unless this food lists its own
        d.gramsPerUnit = { ...d.gramsPerUnit, ...food.gramsPerUnit };
        document.getElementById('nutrition-kcal').value = food.kcalPer100g;
        for (const [key, inputId] of Object.entries(MACRO_INPUTS)) document.getElementById(inputId).value = food[key] ?? '';
        document.querySelectorAll('#nutrition-results .nutrition-result').forEach(b => b.classList.toggle('active', b === btn));
        setNutritionStatus('', false);
        renderNutritionForm();
    } catch (err) {
        setNutritionStatus(err.message, true);
    }
}

async function sendNutrition(nutrition) {
    const { ingredient: ing, onSave } = nutritionDialog;
    if (onSave) {
        closeNutritionDialog();
        onSave(nutrition);
        return;
    }
    const saved = await sendIngredient(`/api/ingredients/${encodeURIComponent(ing.id)}`, 'PUT',
        { name: ing.name, amount: ing.amount, unit: ing.unit, nutrition });
    Object.assign(ing, saved);
    closeNutritionDialog();
    renderIngredientList();
    refreshItemBuilderCalories();
}

async function saveNutrition() {
    const nutrition = nutritionFromForm();
    if (!nutrition) {
        setNutritionStatus('Enter the calories per 100 g, or pick a food from the search.', true);
        document.getElementById('nutrition-kcal').focus();
        return;
    }
    try {
        await sendNutrition(nutrition);
    } catch (err) {
        setNutritionStatus(err.message, true);
    }
}

async function removeNutrition() {
    try {
        await sendNutrition(null);
    } catch (err) {
        setNutritionStatus(err.message, true);
    }
}

// The Media tab: back to the library, in whichever of Music, Photos and Videos was last used
function showMedia() {
    return switchBrowserMode(currentBrowserMode || 'music');
}

async function switchBrowserMode(mode) {
    if (appView) setAppView(null);
    if (selectedServerUdn) {
        saveLastPath(); // Save current path for old mode
    }

    currentBrowserMode = mode;
    localStorage.setItem('currentBrowserMode', mode);

    updateBrowserModeTabs();

    // Switch to the player this section last used, if it's still around.
    let playerSwitch = null;
    const modeRenderer = localStorage.getItem(`selectedRendererUdn_${mode}`);
    if (modeRenderer && modeRenderer !== selectedRendererUdn &&
        currentDevices.some(d => d.udn === modeRenderer && d.isRenderer && !d.disabledPlayer && !isLocalDisabled(d.udn))) {
        console.log(`[PLAYER] ${mode} section uses ${modeRenderer}`);
        playerSwitch = selectDevice(modeRenderer, { fromModeSwitch: true });
    }

    // On the single-column layout, a tab tap should also bring the browser forward.
    if (window.innerWidth <= 1100) switchView('browser');

    if (selectedServerUdn) {
        // Load path for new mode
        let lastPaths = {};
        try {
            const stored = localStorage.getItem(`serverLastPaths_${mode}`);
            if (stored) lastPaths = JSON.parse(stored);
        } catch (e) { }

        const pathToRestore = lastPaths[selectedServerUdn];

        if (pathToRestore && Array.isArray(pathToRestore)) {
            browsePath = pathToRestore;
            updateBreadcrumbs();
            const lastFolder = browsePath[browsePath.length - 1];
            await browse(selectedServerUdn, lastFolder.id);
        } else {
            // If no path saved for this mode yet, go to home
            await goHome(mode);
        }
    }
    // Callers that act on the player straight after (voice commands) need it fully selected.
    await playerSwitch;
}

async function goHome(type = 'music') {
    if (!selectedServerUdn) return;

    // Get home path for this specific server and type
    let homeLocations = {};
    try {
        const stored = localStorage.getItem(`serverHomeLocations_${type}`);
        if (stored) homeLocations = JSON.parse(stored);
    } catch (e) {
        console.error('Failed to parse home locations:', e);
    }

    const homeBrowsePath = homeLocations[selectedServerUdn];

    if (homeBrowsePath && Array.isArray(homeBrowsePath)) {
        try {
            browsePath = homeBrowsePath;
            saveLastPath();
            updateBreadcrumbs();
            const lastFolder = browsePath[browsePath.length - 1];
            await browse(selectedServerUdn, lastFolder.id);
        } catch (e) {
            console.error(`Failed to go to ${type} home:`, e);
            browsePath = [{ id: '0', title: 'Root' }];
            saveLastPath();
            updateBreadcrumbs();
            await browse(selectedServerUdn, '0');
        }
    } else {
        browsePath = [{ id: '0', title: 'Root' }];
        saveLastPath();
        updateBreadcrumbs();
        await browse(selectedServerUdn, '0');
    }
}

function updateHomeButtons() {
    const btnSetMusicHome = document.getElementById('btn-set-music-home');
    const btnSetPhotoHome = document.getElementById('btn-set-photo-home');
    const btnSetVideoHome = document.getElementById('btn-set-video-home');
    const btnSetScreensaver = document.getElementById('btn-set-screensaver');
    const btnGoMusicHome = document.getElementById('btn-go-music-home');
    const btnGoPhotoHome = document.getElementById('btn-go-photo-home');
    const btnGoVideoHome = document.getElementById('btn-go-video-home');

    if (!selectedServerUdn) return;

    const currentFolder = browsePath[browsePath.length - 1];

    // Helper to check home state
    const checkHome = (type) => {
        let homeLocations = {};
        try {
            const stored = localStorage.getItem(`serverHomeLocations_${type}`);
            if (stored) homeLocations = JSON.parse(stored);
        } catch (e) {
            console.error(`Failed to parse ${type} home locations:`, e);
        }
        const homeBrowsePath = homeLocations[selectedServerUdn];
        return homeBrowsePath && JSON.stringify(homeBrowsePath) === JSON.stringify(browsePath);
    };

    const isAtMusicHome = checkHome('music');
    const isAtPhotoHome = checkHome('photo');
    const isAtVideoHome = checkHome('video');
    const isAtScreensaver = !!currentFolder && isSlideshowFolder(selectedServerUdn, currentFolder.id);

    if (btnSetMusicHome) {
        if (isAtMusicHome) {
            btnSetMusicHome.classList.add('disabled');
            btnSetMusicHome.title = "Already Music Home";
        } else {
            btnSetMusicHome.classList.remove('disabled');
            btnSetMusicHome.title = "Set as Music Home";
        }
    }

    if (btnSetPhotoHome) {
        if (isAtPhotoHome) {
            btnSetPhotoHome.classList.add('disabled');
            btnSetPhotoHome.title = "Already Photo Home";
        } else {
            btnSetPhotoHome.classList.remove('disabled');
            btnSetPhotoHome.title = "Set as Photo Home";
        }
    }

    if (btnSetVideoHome) {
        if (isAtVideoHome) {
            btnSetVideoHome.classList.add('disabled');
            btnSetVideoHome.title = "Already Video Home";
        } else {
            btnSetVideoHome.classList.remove('disabled');
            btnSetVideoHome.title = "Set as Video Home";
        }
    }

    if (btnSetScreensaver) {
        const label = btnSetScreensaver.querySelector('.slideshow-folder-label');
        if (label) label.textContent = isAtScreensaver ? 'Remove from Slideshow' : 'Add to Slideshow';
        btnSetScreensaver.title = isAtScreensaver ? 'Take this folder out of the slideshow' : 'Add this folder to the slideshow';
    }

    if (btnGoMusicHome) {
        if (isAtMusicHome) btnGoMusicHome.classList.add('disabled');
        else btnGoMusicHome.classList.remove('disabled');
    }

    if (btnGoPhotoHome) {
        if (isAtPhotoHome) btnGoPhotoHome.classList.add('disabled');
        else btnGoPhotoHome.classList.remove('disabled');
    }

    if (btnGoVideoHome) {
        if (isAtVideoHome) btnGoVideoHome.classList.add('disabled');
        else btnGoVideoHome.classList.remove('disabled');
    }
}

// Initial fetch
// A new install has no name and its media services aren't running yet: ask for the name
// before anything else loads. Saving it starts them on the server.
async function ensureServerNamed() {
    try {
        const data = await (await fetch('/api/settings/general')).json();
        if (data.deviceName) return;
    } catch (err) {
        console.error('Failed to fetch general settings:', err);
        return;
    }
    const modal = document.getElementById('name-server-modal');
    const form = document.getElementById('name-server-form');
    const input = document.getElementById('name-server-input');
    modal.style.display = 'flex';
    input.focus();
    await new Promise(resolve => {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const deviceName = input.value.trim();
            if (!deviceName) return;
            try {
                const response = await fetch('/api/settings/general', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ deviceName })
                });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                modal.style.display = 'none';
                resolve();
            } catch (err) {
                console.error('Failed to name server:', err);
                showToast('Failed to save the name');
            }
        });
    });
}

async function init() {
    await ensureServerNamed();
    await fetchGeneralSettings();
    loadHttpsInfo();
    await fetchS3Settings();

    // Seed client-side rotation cache from server DB
    try {
        const rotRes = await fetch('/api/slideshow/rotations');
        if (rotRes.ok) manualRotations = await rotRes.json();
    } catch (e) { console.warn('Failed to fetch photo rotations'); }

    // Fetch screensaver settings
    try {
        const res = await fetch('/api/settings/screensaver');
        if (res.ok) {
            screensaverConfig = await res.json();
            renderSlideshowFolders();
        }
    } catch (e) { console.warn('Failed to fetch screensaver settings'); }

    // Reconnect to any in-progress download job
    checkActiveDownloadJob();

    // Start idle timer
    resetIdleTimer();

    // Initialize screensaver mode label
    if (slideshow) slideshow.updateModeUI();

    await fetchDevices();

    // Auto-select and fetch playlist if a renderer was previously selected
    if (selectedRendererUdn) {
        const renderer = currentDevices.find(d => d.udn === selectedRendererUdn && d.isRenderer);
        if (renderer) {
            // Do not await these; let them run in background so init() can finish and the 
            // browser "loading" symbol can stop.
            fetchStatus();
            fetchPlaylist(selectedRendererUdn);
            fetchVolume();
        }
    }

    // Auto-browse if a server was previously selected
    if (selectedServerUdn) {
        const server = currentDevices.find(d => d.udn === selectedServerUdn && d.isServer);
        if (server) {
            // Set initial mode UI
            const mode = localStorage.getItem('currentBrowserMode') || 'music';
            currentBrowserMode = mode;
            updateBrowserModeTabs();

            // Prioritize last browsed path, then home location, then root
            let lastPaths = {};
            let homeLocations = {};
            try {
                const storedLast = localStorage.getItem(`serverLastPaths_${mode}`);
                if (storedLast) lastPaths = JSON.parse(storedLast);

                const storedHome = localStorage.getItem(`serverHomeLocations_${mode}`);
                if (storedHome) homeLocations = JSON.parse(storedHome);
            } catch (e) {
                console.error('Failed to parse paths:', e);
            }

            const pathToUse = lastPaths[selectedServerUdn] || homeLocations[selectedServerUdn] || [{ id: '0', title: 'Root' }];

            try {
                browsePath = pathToUse;
                updateBreadcrumbs();
                const lastFolder = browsePath[browsePath.length - 1];
                await browse(selectedServerUdn, lastFolder.id);
            } catch (e) {
                console.error('Failed to navigate to saved path:', e);
                browsePath = [{ id: '0', title: 'Root' }];
                updateBreadcrumbs();
                await browse(selectedServerUdn, '0');
            }
        }
    }

    // Initialize swipe handling and sync slider position on mobile
    initSwipeHandling();
    if (window.innerWidth <= 1100) {
        const savedView = localStorage.getItem('currentView') || 'browser';
        // Use a short timeout to ensure the DOM is fully interactive and styles are applied 
        // before switching view on initial load.
        setTimeout(() => {
            switchView(savedView);
        }, 50);
    }

    // Global click listener to close dropdowns
    window.addEventListener('click', (e) => {
        if (!e.target.closest('.menu-container')) {
            document.querySelectorAll('.dropdown-menu').forEach(d => d.classList.remove('active'));
        }
    });
}

function toggleBrowserMenu(event) {
    if (event) event.stopPropagation();
    const dropdown = document.getElementById('browser-menu-dropdown');
    if (dropdown) {
        const pasteBtn = document.getElementById('btn-paste-here');
        if (pasteBtn) {
            const canPaste = !!fileClipboard && selectedServerUdn === LOCAL_SERVER_UDN;
            pasteBtn.style.display = canPaste ? '' : 'none';
            if (canPaste) {
                const n = fileClipboard.items.length;
                document.getElementById('btn-paste-here-label').textContent =
                    `${fileClipboard.mode === 'copy' ? 'Paste' : 'Move'} ${n === 1 ? `"${fileClipboard.items[0].title}"` : `${n} items`} Here`;
            }
        }
        dropdown.classList.toggle('active');
    }
}

init();
loadIphone(); // and keeps watching for one being plugged in, on the server's own computer

// Track page visibility to avoid polling when page is hidden
let isPageVisible = !document.hidden;

document.addEventListener('visibilitychange', () => {
    isPageVisible = !document.hidden;

    // When page becomes visible again, immediately fetch latest data
    if (isPageVisible) {
        window.scrollTo(0, 0);
        if (appView === 'recipes' || appView === 'lists') loadShoppingList();
        fetchDevices();
        if (selectedRendererUdn && !isRendererOffline) {
            fetchStatus();
            fetchPlaylist(selectedRendererUdn);
        }
        // If screensaver activated while page was hidden, load the first image now
        if (slideshow && slideshow.isActive) {
            slideshow.next();
        } else if (slideshow) {
            slideshow.resetIdleTimer();
        }
    }
});

/*
// Poll devices every 3 seconds (only when page is visible)
setInterval(() => {
    if (isPageVisible) {
        fetchDevices();
    }
}, 3000);
*/

// Volume Control Logic
let volumeDebounceTimeout = null;

async function fetchVolume() {
    if (!selectedRendererUdn || isRendererOffline) return;
    try {
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/volume`);
        if (!response.ok) throw new Error('Failed to fetch volume');
        const data = await response.json();
        const slider = document.getElementById('volume-slider');
        const ssSlider = document.getElementById('ss-volume-slider');
        const valueSpan = document.getElementById('volume-value');
        if (slider) slider.value = data.volume;
        if (ssSlider) ssSlider.value = data.volume;
        if (valueSpan) valueSpan.textContent = `${data.volume}%`;
        applyBrowserPlayerVolume(data.volume);
        rendererFailureCount = 0;
        // setRendererOffline(false, 'fetchVolume'); // Only fetchStatus should turn it online
    } catch (err) {
        console.error('Failed to fetch volume:', err);
        setRendererOffline(true, 'fetchVolume');
    }
}

// The Browser player's volume is kept on the server like any player's, but the sound comes out of
// this page's <video> element, so it has to be applied here too (0-100).
let lastVolumeChangeAt = 0;
function applyBrowserPlayerVolume(value) {
    if (selectedRendererUdn !== BROWSER_PLAYER_UDN || standaloneVideoOpen) return;
    const video = document.getElementById('video-player');
    const v = Number(value);
    if (!video || !Number.isFinite(v)) return;
    video.volume = Math.max(0, Math.min(100, v)) / 100;
    syncLocalVideoVolumeUI();
}

async function updateVolume(value) {
    if (isRendererOffline) return; // Silently ignore when offline
    const slider = document.getElementById('volume-slider');
    const ssSlider = document.getElementById('ss-volume-slider');
    const valueSpan = document.getElementById('volume-value');
    if (slider) slider.value = value;
    if (ssSlider) ssSlider.value = value;
    if (valueSpan) valueSpan.textContent = `${value}%`;
    lastVolumeChangeAt = Date.now();
    applyBrowserPlayerVolume(value);

    // Debounce volume updates to avoid flooding the network
    if (volumeDebounceTimeout) clearTimeout(volumeDebounceTimeout);
    volumeDebounceTimeout = setTimeout(async () => {
        if (!selectedRendererUdn) return;
        try {
            await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/volume`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ volume: parseInt(value, 10) })
            });
        } catch (err) {
            console.error('Failed to update volume:', err);
        }
    }, 100);
}



function adjustVolume(delta) {
    if (isRendererOffline) return; // Silently ignore when offline
    const slider = document.getElementById('volume-slider');
    if (!slider) return;
    let newValue = parseInt(slider.value, 10) + delta;
    if (newValue < 0) newValue = 0;
    if (newValue > 100) newValue = 100;
    slider.value = newValue;
    updateVolume(newValue);
}

let pollCounter = 0;
// Poll status every 5s always (keeps tab title current in background); playlist only when visible.
// While the renderer is offline, check every 15s whether it's back.
setInterval(() => {
    if (!selectedRendererUdn) return;
    pollCounter++;
    if (isRendererOffline) {
        if (pollCounter % 3 === 0) tryRendererOnline('StatusPoll');
        return;
    }
    const includePlaylist = isPageVisible && (pollCounter % 3 === 0);
    fetchStatus(includePlaylist);
}, 5000);

function togglePlaylist() {
    const items = document.getElementById('playlist-items');
    const container = document.getElementById('playlist-container');

    if (items) {
        items.classList.toggle('expanded');
    }
    if (container) {
        container.classList.toggle('expanded');
    }
}

function toggleBrowser() {
    const items = document.getElementById('browser-items');
    const container = document.getElementById('browser-container');

    if (items) {
        items.classList.toggle('expanded');
    }
    if (container) {
        container.classList.toggle('expanded');
    }
}

// Sonos EQ Modal logic
function openSonosEqModal() {
    if (!selectedRendererUdn) return;
    const modal = document.getElementById('sonos-eq-modal');
    if (modal) {
        modal.style.display = 'flex';
        fetchEq();
    }
}

function closeSonosEqModal() {
    const modal = document.getElementById('sonos-eq-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

async function fetchEq() {
    if (!selectedRendererUdn || isRendererOffline) return;
    try {
        console.log('[DEBUG] Fetching EQ for:', selectedRendererUdn);
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/eq`);
        if (!response.ok) throw new Error('Failed to fetch EQ');
        const eq = await response.json();
        console.log('[DEBUG] Received EQ:', eq);

        const bassSlider = document.getElementById('bass-slider');
        const bassValue = document.getElementById('bass-value');
        const trebleSlider = document.getElementById('treble-slider');
        const trebleValue = document.getElementById('treble-value');

        if (bassSlider) bassSlider.value = eq.bass;
        if (bassValue) bassValue.textContent = eq.bass;
        if (trebleSlider) trebleSlider.value = eq.treble;
        if (trebleValue) trebleValue.textContent = eq.treble;

        rendererFailureCount = 0;
        // setRendererOffline(false, 'fetchEq'); // Only fetchStatus should turn it online
    } catch (err) {
        console.error('EQ fetch error:', err);
        setRendererOffline(true, 'fetchEq');
    }
}

function updateEqValue(type, value) {
    const el = document.getElementById(`${type}-value`);
    if (el) el.textContent = value;
}

async function applyEq(type, value) {
    if (!selectedRendererUdn) return;
    const val = parseInt(value, 10);
    try {
        console.log(`[DEBUG] Applying EQ: ${type} = ${val}`);
        const response = await fetch(`/api/playlist/${encodeURIComponent(selectedRendererUdn)}/eq`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type, value: val })
        });
        if (!response.ok) throw new Error('Failed to apply EQ');

        // Short delay then refresh to confirm
        setTimeout(fetchEq, 500);
    } catch (err) {
        console.error(`Failed to set ${type}:`, err);
        showToast(`Failed to set ${type}`);
    }
}

function toggleUploadMenu(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById('upload-menu');
    if (!menu) return;
    const wasActive = menu.classList.contains('active');
    document.querySelectorAll('.dropdown-menu.active').forEach(d => d.classList.remove('active'));
    if (wasActive) return;
    // On narrow screens the toolbar scrolls sideways and would clip the menu, so it lives under
    // <body> and is placed just above the button
    if (menu.parentElement !== document.body) document.body.appendChild(menu);
    const r = document.getElementById('btn-upload').getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 168))}px`;
    menu.style.bottom = `${window.innerHeight - r.top + 8}px`;
    menu.classList.add('active');
}

function triggerUpload(kind) {
    document.getElementById('upload-menu')?.classList.remove('active');
    const input = document.getElementById(kind === 'folder' ? 'upload-folder-input' : 'upload-files-input');
    if (input) input.click();
}

function openUploadFolderModal(folderName, total) {
    const modal = document.getElementById('upload-folder-modal');
    document.getElementById('upload-folder-title').textContent = `Uploading: ${folderName} (${total} files)`;
    document.getElementById('upload-folder-bar').style.width = '0%';
    document.getElementById('upload-folder-current').textContent = 'Starting...';
    document.getElementById('upload-folder-log').innerHTML = '';
    document.getElementById('upload-folder-stats').textContent = '';
    document.getElementById('upload-folder-close').disabled = true;
    modal.style.display = 'flex';
}

function closeUploadFolderModal() {
    document.getElementById('upload-folder-modal').style.display = 'none';
}

// Uploads files picked individually or a whole folder; the server files each one by its tags or date
async function handleUpload(event) {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (!files.length) return;

    const audioExts = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus']);
    const imageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.heic', '.heif', '.tiff', '.tif']);
    const videoExts = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi']);

    const eligible = files.filter(f => {
        const dot = f.name.lastIndexOf('.');
        if (dot === -1) return false;
        const ext = f.name.slice(dot).toLowerCase();
        return audioExts.has(ext) || imageExts.has(ext) || videoExts.has(ext);
    });

    if (!eligible.length) {
        showToast('No supported audio, image or video files in the selection', 'warning');
        return;
    }

    const fromFolder = !!eligible[0].webkitRelativePath;
    const label = fromFolder ? eligible[0].webkitRelativePath.split('/')[0]
        : eligible.length === 1 ? eligible[0].name : 'selected files';
    openUploadFolderModal(label, eligible.length);

    let uploaded = 0, skipped = 0, failed = 0;
    const MAX_LOG_ENTRIES = 500;

    // iPhone Live Photos: a video with a photo of the same name in the same folder is filed beside
    // the photo instead of with the videos. Each goes up after its photo, so it can be put in the
    // same month folder (its own date can fall either side of a month end, or be missing).
    const pathOf = f => (f.webkitRelativePath || f.name).toLowerCase();
    const extOf = p => p.slice(p.lastIndexOf('.'));
    const stemOf = p => p.slice(0, p.lastIndexOf('.'));
    const photoStems = new Set(eligible.map(pathOf).filter(p => imageExts.has(extOf(p))).map(stemOf));
    const isLiveVideo = f => videoExts.has(extOf(pathOf(f))) && photoStems.has(stemOf(pathOf(f)));
    const filedPhotos = new Map(); // stem -> { dateDir, filedAs }: the month folder and name the server gave the photo
    eligible.sort((a, b) => isLiveVideo(a) - isLiveVideo(b));

    for (const file of eligible) {
        // Everything for this file — including DOM lookups and building the request — lives in
        // one try/catch. A single bad file (stale File handle, transient DOM hiccup) must not be
        // able to throw out of the loop and silently abandon the rest of a huge import.
        let outcome;
        try {
            const current = document.getElementById('upload-folder-current');
            if (current) current.textContent = file.name;

            const formData = new FormData();
            formData.append('file', file);
            formData.append('relativePath', file.webkitRelativePath || file.name);
            formData.append('lastModified', file.lastModified); // files a photo that has no date of its own
            if (isLiveVideo(file)) {
                formData.append('livePhoto', '1');
                const photo = filedPhotos.get(stemOf(pathOf(file)));
                if (photo) {
                    formData.append('photoDir', photo.dateDir);
                    if (photo.filedAs) formData.append('photoName', photo.filedAs);
                }
            }

            // The browser reports a file it can't read (moved since it was picked, locked, or a
            // cloud-only OneDrive file) as a bare "Failed to fetch", like a network error. Read a
            // byte first so the two can be told apart.
            try { await file.slice(0, 1).arrayBuffer(); }
            catch (readErr) { throw new Error(`Can't read the file from disk (${readErr.name || 'read error'}): moved, locked, or cloud-only?`); }

            // A network failure (server restarting, connection dropped) is retried a few times
            // before the file counts as failed
            let res;
            for (let attempt = 1; ; attempt++) {
                try {
                    res = await fetch('/api/upload-local-file', { method: 'POST', body: formData });
                    break;
                } catch (netErr) {
                    if (attempt >= 4) throw new Error(`Couldn't reach the server (${netErr.message})`);
                    if (current) current.textContent = `${file.name} (retrying ${attempt}/3...)`;
                    await new Promise(r => setTimeout(r, 1000 * 2 ** (attempt - 1)));
                }
            }
            // A proxy error page (e.g. 413 too large) isn't JSON
            const data = await res.json().catch(() => ({ error: `${res.status} ${res.statusText}` }));
            if (!res.ok) throw new Error(data.error || 'Upload failed');
            if (data.dateDir && imageExts.has(extOf(pathOf(file)))) filedPhotos.set(stemOf(pathOf(file)), data);

            if (data.skipped) {
                skipped++;
                outcome = { text: `— ${file.name}`, color: '#94a3b8' };
            } else {
                uploaded++;
                outcome = { text: `✓ ${file.name}`, color: '#4ade80' };
            }
        } catch (err) {
            failed++;
            console.error(`[Upload] Failed on ${file.name}:`, err);
            outcome = { text: `✗ ${file.name}: ${err && err.message ? err.message : 'Unknown error'}`, color: '#f87171' };
        }

        const log = document.getElementById('upload-folder-log');
        if (log) {
            const entry = document.createElement('div');
            entry.textContent = outcome.text;
            entry.style.cssText = `font-size:14px;line-height:1.6;color:${outcome.color};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:1px 0;flex-shrink:0;`;
            const wasAtBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
            log.appendChild(entry);
            while (log.children.length > MAX_LOG_ENTRIES) log.removeChild(log.firstChild);
            if (wasAtBottom) log.scrollTop = log.scrollHeight;
        }

        const done = uploaded + skipped + failed;
        const bar = document.getElementById('upload-folder-bar');
        if (bar) bar.style.width = Math.round((done / eligible.length) * 100) + '%';
    }

    document.getElementById('upload-folder-current').textContent = 'Complete';
    document.getElementById('upload-folder-stats').textContent = `${uploaded} uploaded, ${skipped} skipped, ${failed} failed`;
    document.getElementById('upload-folder-title').textContent =
        document.getElementById('upload-folder-title').textContent.replace('Uploading:', 'Complete:');
    document.getElementById('upload-folder-close').disabled = false;

    if (selectedServerUdn === LOCAL_SERVER_UDN && uploaded > 0) {
        const currentFolder = browsePath[browsePath.length - 1];
        if (currentFolder) await browse(selectedServerUdn, currentFolder.id);
    }
}

// ─── Google Photos import (Google Takeout zips) ─────────────────────────────────────────────
// The zips are sent to the server a piece at a time, which needs this page open. The import then
// runs on the server, and the window can be closed and opened again from the Upload menu.
const TAKEOUT_CHUNK = 16 * 1024 * 1024;
const takeoutUi = { id: null, sending: false, stopped: false, open: false, seen: true, timer: null };
const takeoutEl = id => document.getElementById(`takeout-${id}`);

async function takeoutPost(action, body) {
    const res = await fetch(`/api/takeout/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({ error: `${res.status} ${res.statusText}` }));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
}

function showTakeoutView(view) {
    takeoutEl('intro').style.display = view === 'intro' ? '' : 'none';
    takeoutEl('progress').style.display = view === 'progress' ? '' : 'none';
    if (view === 'intro') takeoutEl('title').textContent = 'Import from Google Photos';
}

async function openTakeoutImport() {
    document.getElementById('upload-menu')?.classList.remove('active');
    takeoutUi.open = true;
    if (!takeoutUi.sending) {
        showTakeoutView('intro');
        await pollTakeout();
    }
    if (takeoutUi.open) takeoutEl('modal').style.display = 'flex';
}

function closeTakeoutModal() {
    takeoutUi.open = false;
    takeoutEl('modal').style.display = 'none';
    // Once a finished import has been seen, the window goes back to its first page
    if (!takeoutUi.sending && takeoutEl('stop').style.display === 'none') takeoutUi.seen = true;
}

async function pollTakeout() {
    clearTimeout(takeoutUi.timer);
    let job;
    try { ({ job } = await (await fetch('/api/takeout')).json()); } catch { /* asked again below */ }
    if (takeoutUi.sending) return;
    if (job?.running) takeoutUi.seen = false;
    if (job && !takeoutUi.seen) renderTakeout(job);
    if (job?.running || (job === undefined && !takeoutUi.seen)) takeoutUi.timer = setTimeout(pollTakeout, 1000);
}

function renderTakeout(job) {
    showTakeoutView('progress');
    takeoutEl('title').textContent = job.running ? 'Importing from Google Photos'
        : job.error ? "Google Photos import didn't finish" : job.cancelled ? 'Google Photos import stopped' : 'Imported from Google Photos';
    takeoutEl('bar').style.width = `${job.totalBytes ? Math.round(job.doneBytes / job.totalBytes * 100) : 0}%`;
    const n = x => x.toLocaleString();
    takeoutEl('current').textContent = job.running
        ? (job.total ? `${n(job.done)} of ${n(job.total)}: ${job.current}` : 'Reading the zips...') + ' (You can close this window: the import carries on.)'
        : job.error || (job.cancelled ? 'Stopped. What was imported stays, and is skipped if you import the zips again.' : job.failed ? 'Finished, but some files failed. Keep the zips: importing them again skips what is already here.' : 'Finished. You can delete the zips now.');
    takeoutEl('stats').textContent = [
        `${n(job.imported)} imported`, `${n(job.skipped)} already there`, `${n(job.failed)} failed`,
        job.left && `${n(job.left)} in the bin or Locked Folder left out`,
        job.unsupported && `${n(job.unsupported)} of other kinds left out`,
    ].filter(Boolean).join(', ');
    takeoutEl('stop').style.display = job.running ? '' : 'none';
    takeoutEl('stop').disabled = job.cancelled;

    const log = takeoutEl('log');
    const wasAtBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
    const looks = { done: ['✓', '#4ade80'], skipped: ['—', '#94a3b8'], failed: ['✗', '#f87171'] };
    log.replaceChildren(...job.log.map(e => {
        const row = document.createElement('div');
        const [mark, color] = looks[e.kind];
        row.textContent = `${mark} ${e.text}`;
        row.title = e.text;
        row.style.cssText = `font-size:14px;line-height:1.6;color:${color};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:1px 0;flex-shrink:0;`;
        return row;
    }));
    if (wasAtBottom) log.scrollTop = log.scrollHeight;
}

async function sendTakeout(event) {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (!files.length || takeoutUi.sending) return;

    clearTimeout(takeoutUi.timer);
    Object.assign(takeoutUi, { sending: true, stopped: false, id: null });
    const warn = e => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    showTakeoutView('progress');
    takeoutEl('title').textContent = 'Sending to AMMUI';
    takeoutEl('bar').style.width = '0%';
    takeoutEl('current').textContent = 'Starting...';
    takeoutEl('stats').textContent = '';
    takeoutEl('log').replaceChildren();
    takeoutEl('stop').style.display = '';
    takeoutEl('stop').disabled = false;

    const total = files.reduce((n, f) => n + f.size, 0);
    let sent = 0;
    try {
        ({ id: takeoutUi.id } = await takeoutPost('begin', { files: files.map(f => ({ name: f.name, size: f.size })) }));
        for (const [i, file] of files.entries()) {
            for (let offset = 0; offset < file.size; offset += TAKEOUT_CHUNK) {
                if (takeoutUi.stopped) throw new Error('Stopped');
                takeoutEl('current').textContent = `Sending ${file.name} (${i + 1} of ${files.length}). Keep this page open until the import starts.`;
                const piece = file.slice(offset, offset + TAKEOUT_CHUNK);
                await sendTakeoutPiece(`/api/takeout/chunk?id=${takeoutUi.id}&file=${i}&offset=${offset}`, piece, file.name);
                sent += piece.size;
                takeoutEl('bar').style.width = `${Math.round(sent / total * 100)}%`;
                takeoutEl('stats').textContent = `${(sent / 1e9).toFixed(1)} of ${(total / 1e9).toFixed(1)} GB sent`;
            }
        }
        if (takeoutUi.stopped) throw new Error('Stopped');
        await takeoutPost('start', { id: takeoutUi.id });
        takeoutUi.sending = false;
        takeoutUi.seen = false;
        pollTakeout();
    } catch (err) {
        if (takeoutUi.id) takeoutPost('cancel', { id: takeoutUi.id }).catch(() => { });
        takeoutUi.sending = false;
        showTakeoutView('intro');
        if (!takeoutUi.stopped) showToast(err.message, 'error', 10000);
    } finally {
        window.removeEventListener('beforeunload', warn);
    }
}

// A dropped connection is retried; anything the server says no to isn't
async function sendTakeoutPiece(url, piece, name) {
    try { await piece.slice(0, 1).arrayBuffer(); }
    catch { throw new Error(`Can't read ${name}: has it been moved or deleted?`); }
    for (let attempt = 1; ; attempt++) {
        let res;
        try {
            res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: piece });
        } catch {
            if (attempt >= 6 || takeoutUi.stopped) throw new Error("Couldn't reach the server");
            takeoutEl('current').textContent = `Connection lost while sending ${name}. Trying again...`;
            await new Promise(r => setTimeout(r, 1000 * 2 ** (attempt - 1)));
            continue;
        }
        if (res.ok) return;
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `${res.status} ${res.statusText}`);
    }
}

async function stopTakeout() {
    takeoutEl('stop').disabled = true;
    if (takeoutUi.sending) { takeoutUi.stopped = true; return; } // it stops after the piece being sent
    try { await takeoutPost('cancel'); } catch (err) { showToast(err.message, 'error'); }
    pollTakeout();
}

function renderAlphabet() {
    const alphabetScroll = document.getElementById('alphabet-scroll');
    if (!alphabetScroll || !alphabetScroll.classList.contains('visible')) return;

    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    const containerHeight = alphabetScroll.clientHeight;
    // Each letter height in CSS is 1.5rem ≈ 24px
    const letterHeight = 24;
    const maxLettersAvailable = Math.floor(containerHeight / letterHeight);

    let displayLetters = letters;

    if (maxLettersAvailable < 26 && maxLettersAvailable > 5) {
        // Calculate a subset of letters to show, spreading them equally
        displayLetters = [];
        // Always include A (0) and Z (25)
        for (let i = 0; i < maxLettersAvailable; i++) {
            const index = Math.min(25, Math.floor((i / (maxLettersAvailable - 1)) * 25));
            const letter = letters[index];
            if (!displayLetters.includes(letter)) {
                displayLetters.push(letter);
            }
        }
    } else if (maxLettersAvailable <= 5) {
        // Very tight space, just show first/middle/last or something minimal
        displayLetters = ['A', 'M', 'Z'];
    }

    alphabetScroll.innerHTML = displayLetters.map(letter => {
        const hasLetter = currentExistingLetters.includes(letter);
        return `<div class="alphabet-letter ${hasLetter ? '' : 'disabled'}" 
                     onclick="${hasLetter ? `event.stopPropagation(); scrollToLetter('${letter}')` : ''}">${letter}</div>`;
    }).join('');
}

// Setup ResizeObserver to handle vertical space changes dynamically
const alphabetObserver = new ResizeObserver(() => {
    if (document.getElementById('alphabet-scroll')?.classList.contains('visible')) {
        renderAlphabet();
    }
});

const alphabetEl = document.getElementById('alphabet-scroll');
if (alphabetEl) {
    alphabetObserver.observe(alphabetEl);
}

// The linked server whose log is showing (see "Settings → Logs" below), or null for this one's:
// { id, name, run, after, logs, loading, nextAt }
let peerLogView = null;
const PEER_LOG_POLL_MS = 5000;
const PEER_LOG_KEEP = 2000;

let consolePollInterval = null;
let lastServerLogTimestamp = null;

async function fetchServerLogs() {
    try {
        const response = await fetch('/api/logs');
        if (!response.ok) return;
        const data = await response.json();
        const logs = data.logs || [];
        const ssdp = data.ssdp || {};

        if (settingsTabOpen('logs')) {
            renderSSDPRegistry(ssdp);
        }

        const newLogs = logs.filter(log => {
            if (!lastServerLogTimestamp) return true;
            return log.timestamp > lastServerLogTimestamp;
        });

        if (newLogs.length > 0) {
            newLogs.forEach(log => {
                log.source = 'SERVER';
                if (!log.category) log.category = categorizeLog(log.message);
                window.appLogs.push(log);
                if (window.appLogs.length > 1000) window.appLogs.shift();

                if (settingsTabOpen('logs')) {
                    appendLogToUI(log);
                }
            });
            lastServerLogTimestamp = newLogs[newLogs.length - 1].timestamp;
        }
    } catch (err) {
        console.error('Failed to fetch server logs:', err);
    }
}

function getFriendlyServiceName(urn) {
    // Map common UPnP/DLNA/OpenHome service URNs to friendly names
    const serviceMap = {
        // Generic/Root
        'ssdp:all': 'All Services',
        'upnp:rootdevice': 'Root Device',

        // Media Server
        'urn:schemas-upnp-org:device:MediaServer:1': 'Media Server',
        'urn:schemas-upnp-org:device:MediaServer:2': 'Media Server v2',
        'urn:schemas-upnp-org:service:ContentDirectory:1': 'Content Directory',
        'urn:schemas-upnp-org:service:ContentDirectory:2': 'Content Directory v2',
        'urn:schemas-upnp-org:service:ContentDirectory:3': 'Content Directory v3',
        'urn:schemas-upnp-org:service:ConnectionManager:1': 'Connection Manager',
        'urn:schemas-upnp-org:service:ConnectionManager:2': 'Connection Manager v2',

        // Media Renderer
        'urn:schemas-upnp-org:device:MediaRenderer:1': 'Media Renderer',
        'urn:schemas-upnp-org:device:MediaRenderer:2': 'Media Renderer v2',
        'urn:schemas-upnp-org:service:AVTransport:1': 'AV Transport',
        'urn:schemas-upnp-org:service:AVTransport:2': 'AV Transport v2',
        'urn:schemas-upnp-org:service:RenderingControl:1': 'Rendering Control',
        'urn:schemas-upnp-org:service:RenderingControl:2': 'Rendering Control v2',

        // OpenHome
        'urn:av-openhome-org:service:Product:1': 'OpenHome Product',
        'urn:av-openhome-org:service:Product:2': 'OpenHome Product v2',
        'urn:av-openhome-org:service:Playlist:1': 'OpenHome Playlist',
        'urn:av-openhome-org:service:Radio:1': 'OpenHome Radio',
        'urn:av-openhome-org:service:Volume:1': 'OpenHome Volume',
        'urn:av-openhome-org:service:Info:1': 'OpenHome Info',
        'urn:av-openhome-org:service:Time:1': 'OpenHome Time',
        'urn:av-openhome-org:service:Sender:1': 'OpenHome Sender',
        'urn:av-openhome-org:service:Receiver:1': 'OpenHome Receiver',

        // Linn/OpenHome devices
        'urn:linn-co-uk:device:Source:1': 'Linn Source',
        'urn:linn-co-uk:device:NetReceiver:1': 'Linn Network Receiver',

        // Sonos
        'urn:schemas-upnp-org:device:ZonePlayer:1': 'Sonos Zone Player',
        'urn:schemas-sonos-com:service:Queue:1': 'Sonos Queue',
        'urn:schemas-sonos-com:service:GroupManagement:1': 'Sonos Group Management',
        'urn:schemas-sonos-com:service:AlarmClock:1': 'Sonos Alarm',
        'urn:schemas-sonos-com:service:MusicServices:1': 'Sonos Music Services',

        // Other common services
        'urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1': 'WAN Interface',
        'urn:schemas-upnp-org:service:WANIPConnection:1': 'WAN IP Connection',
        'urn:schemas-upnp-org:device:InternetGatewayDevice:1': 'Internet Gateway',
        'urn:schemas-upnp-org:device:WANDevice:1': 'WAN Device',
        'urn:schemas-upnp-org:device:WANConnectionDevice:1': 'WAN Connection Device',
    };

    // Return mapped name if found, otherwise try to extract a readable name from the URN
    if (serviceMap[urn]) {
        return serviceMap[urn];
    }

    // Try to extract meaningful parts from unknown URNs
    // e.g., "urn:schemas-upnp-org:service:SomeService:1" -> "SomeService"
    const match = urn.match(/:(service|device):([^:]+):/i);
    if (match) {
        return match[2].replace(/([A-Z])/g, ' $1').trim();
    }

    // Fallback: return the URN as-is
    return urn;
}

function renderSSDPRegistry(ssdp) {
    const container = document.getElementById('ssdp-registry-container');
    if (!container) return;

    const ips = Object.keys(ssdp).sort();
    if (ips.length === 0) {
        container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.8rem; padding: 0.5rem;">Waiting for SSDP advertisements...</div>';
        return;
    }

    // Snapshot which IPs are currently expanded so we can restore after re-render
    const openIps = new Set();
    ips.forEach((ip, i) => {
        const existingRow = document.getElementById(`ssdp-row-${i}`);
        if (existingRow && existingRow.style.display !== 'none') {
            openIps.add(ip);
        }
    });

    let html = `
        <table class="ssdp-table">
            <thead>
                <tr>
                    <th style="width: 24px;"></th>
                    <th style="width: 110px;">IP Address</th>
                    <th style="width: 160px;">Device</th>
                    <th style="width: 100px;">Last Seen</th>
                </tr>
            </thead>
            <tbody>
    `;

    ips.forEach((ip, i) => {
        const entry = ssdp[ip];
        const services = entry.services || [];
        const rowId = `ssdp-row-${i}`;
        const isOpen = openIps.has(ip);
        const servicesHtml = services.map(s => {
            const friendlyName = getFriendlyServiceName(s);
            const sLower = s.toLowerCase();
            const isMedia = sLower.includes('contentdirectory') || sLower.includes('connectionmanager') ||
                sLower.includes('avtransport') || sLower.includes('renderingcontrol') ||
                sLower.includes('playlist') || sLower.includes('radio') ||
                sLower.includes('volume') || sLower.includes('info') ||
                sLower.includes('product') || sLower.includes('time') ||
                sLower.includes('receiver') || sLower.includes('sender') ||
                sLower.includes('mediarenderer') || sLower.includes('mediaserver') ||
                sLower.includes('zoneplayer') || sLower.includes('musicservices');
            const mediaClass = isMedia ? ' media' : '';
            return `<span class="ssdp-service-tag${mediaClass}" title="${s}">${friendlyName}</span>`;
        }).join('');

        html += `
            <tr class="ssdp-device-row" onclick="toggleSSDPRow('${rowId}')">
                <td class="ssdp-expand-cell">
                    <span class="ssdp-chevron" id="${rowId}-chevron">${isOpen ? '&#9660;' : '&#9654;'}</span>
                </td>
                <td class="ssdp-ip">${ip}</td>
                <td class="ssdp-name" style="font-weight: 600; color: var(--primary);">${entry.name || 'Unknown'}</td>
                <td class="ssdp-time">${entry.lastSeen}</td>
            </tr>
            <tr class="ssdp-services-row" id="${rowId}" style="display: ${isOpen ? 'table-row' : 'none'};">
                <td colspan="4" class="ssdp-services-cell">
                    <div class="ssdp-services-list">${servicesHtml || '<span style="color:var(--text-muted);font-size:0.75rem;">No services advertised</span>'}</div>
                </td>
            </tr>
        `;
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}


function toggleSSDPRow(rowId) {
    const row = document.getElementById(rowId);
    const chevron = document.getElementById(`${rowId}-chevron`);
    if (!row) return;
    const isOpen = row.style.display !== 'none';
    row.style.display = isOpen ? 'none' : 'table-row';
    if (chevron) chevron.textContent = isOpen ? '\u25BA' : '\u25BC';
}

// ─── Database Stats ──────────────────────────────────────────────────────────

let dbStatsRefreshTimer = null;

function loadDbStatsIfVisible() {
    if (settingsTabOpen('dbstats')) loadDbStats(true);
}

async function rebuildLibraryIndex(udn) {
    try {
        await fetch(`/api/library-index/${encodeURIComponent(udn)}/rebuild`, { method: 'POST' });
    } catch (e) { console.error('Rebuild index failed:', e); }
    loadDbStats(true);
}

async function clearNonOfficialVideos() {
    if (!confirm('Forget all matched videos that are not starred? Hand-picked videos are kept. They will re-match from the stored channel uploads and use no YouTube API quota.')) return;
    try {
        const res = await fetch('/api/youtube/clear-non-official', { method: 'POST' });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || res.statusText);
        youtubeVideoCache.clear();
        showToast(`Cleared ${d.cleared} video matches`, 'success', 3000);
    } catch (e) {
        showToast('Failed to clear: ' + e.message, 'error', 4000);
    }
    loadDbStats(true);
}

// Settings → Database Stats
async function loadDbStats(refresh = false) {
    const body = document.getElementById('db-stats-body');
    if (!body) return;
    if (!refresh) body.innerHTML = '<div class="empty-state">Loading...</div>';
    try {
        const [res, idxRes] = await Promise.all([fetch('/api/db-stats'), fetch('/api/library-index/status')]);
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || res.statusText);
        d.indexServers = idxRes.ok ? (await idxRes.json()).servers : [];
        body.innerHTML = renderDbStats(d);
        // Keep the panel current while an index is being built
        clearTimeout(dbStatsRefreshTimer);
        if (d.indexServers.some(sv => sv.building)) dbStatsRefreshTimer = setTimeout(loadDbStatsIfVisible, 3000);
    } catch (e) {
        body.innerHTML = `<div class="empty-state">Failed to load: ${escapeHtml(e.message)}</div>`;
    }
}

function renderDbStats(d) {
    const fmtBytes = (n) => {
        if (n == null) return '—';
        const u = ['B', 'KB', 'MB', 'GB'];
        let i = 0;
        while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
        return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
    };
    const num = (n) => Number(n || 0).toLocaleString();
    const date = (s) => { const t = new Date(s); return isNaN(t) ? '—' : t.toLocaleDateString(); };
    const rowsOf = (name) => d.tables.find(t => t.name === name)?.rows;
    const f = d.file, o = d.overview || {};
    const totalRows = d.tables.reduce((a, t) => a + t.rows, 0);

    const facts = [
        ['Database size', fmtBytes(f.dbBytes) + (f.walBytes ? ` (+ ${fmtBytes(f.walBytes)} WAL)` : '')],
        ['Tables', num(d.tables.length)],
        ['Total rows', num(totalRows)],
        ['Free space', fmtBytes(f.freePages * f.pageSize)],
        ['SQLite', f.sqliteVersion],
    ];
    const sections = [];
    if (o.history) sections.push(['Play history', [
        ['Plays', num(rowsOf('play_history'))],
        ['Unique tracks', num(o.history.tracks)],
        ['Artists', num(o.history.artists)],
        ['Albums', num(o.history.albums)],
        ['First play', o.history.first ? date(o.history.first) : '—'],
        ['Last play', o.history.last ? date(o.history.last) : '—'],
    ]]);
    if (o.tags) sections.push(['Tags', [
        ['Distinct tags', num(o.tags.distinctTags)],
        ['Tagged files', num(o.tags.taggedFiles)],
    ]]);
    if (o.art) sections.push(['Album art', [
        ['Images cached', num(rowsOf('album_art'))],
        ['Image data', fmtBytes(o.art.bytes)],
    ]]);
    if (o.lyrics) sections.push(['Lyrics', [
        ['Found', num(o.lyrics.found)],
        ['With synced lyrics', num(o.lyrics.synced)],
        ['Not found', num(o.lyrics.missing)],
    ]]);
    if (o.youtube) sections.push(['YouTube', [
        ['Videos matched', num(o.youtube.videosFound)],
        ['Videos not found', num(o.youtube.videosMissing)],
        ['Artist channels', num(o.youtube.channelsFound)],
        ['Channels fully indexed', num(o.youtube.channelsComplete)],
        ['Channels not found', num(o.youtube.channelsMissing)],
    ]]);

    const ago = (ts) => {
        const m = Math.round((Date.now() - ts) / 60000);
        return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
    };
    const indexRows = (d.indexServers || []).map(sv => `
        <tr>
            <td>${escapeHtml(sv.name || sv.udn)}</td>
            <td class="db-stats-num">${sv.meta ? num(sv.meta.item_count) : '—'}</td>
            <td class="db-stats-num">${sv.building ? 'Building...' : sv.meta ? ago(sv.meta.built_at) : 'Not built'}</td>
            <td class="db-stats-num"><button class="btn-control ghost btn-small" ${sv.building ? 'disabled' : ''}
                onclick="rebuildLibraryIndex('${escapeHtml(sv.udn)}')">${sv.meta ? 'Rebuild' : 'Build'}</button></td>
        </tr>`).join('');

    const kv = (rows) => rows.map(([k, v]) =>
        `<div class="db-stat-item"><span class="db-stat-label">${escapeHtml(k)}</span><span class="db-stat-value">${escapeHtml(String(v))}</span></div>`).join('');

    const tableRows = [...d.tables].sort((a, b) => b.rows - a.rows).map(t => `
        <tr>
            <td>${escapeHtml(t.name)}</td>
            <td class="db-stats-desc">${escapeHtml(t.description)}</td>
            <td class="db-stats-num">${num(t.rows)}</td>
            <td class="db-stats-num">${fmtBytes(t.bytes)}</td>
        </tr>`).join('');

    return `
        <div class="db-stats-grid">${kv(facts)}</div>
        <div class="db-stats-section-title">Tables</div>
        <table class="ssdp-table db-stats-table">
            <thead><tr><th>Table</th><th>Contents</th><th class="db-stats-num">Rows</th><th class="db-stats-num">Size</th></tr></thead>
            <tbody>${tableRows}</tbody>
        </table>
        ${indexRows ? `
            <div class="db-stats-section-title">Search index</div>
            <table class="ssdp-table db-stats-table">
                <thead><tr><th>Media server</th><th class="db-stats-num">Items</th><th class="db-stats-num">Built</th><th></th></tr></thead>
                <tbody>${indexRows}</tbody>
            </table>
            <div class="db-stats-desc" style="font-size:0.75rem;margin-top:0.4rem">Find searches this index. It refreshes daily and after uploads or deletes on the local library.</div>` : ''}
        ${sections.map(([title, rows]) => `
            <div class="db-stats-section-title">${escapeHtml(title)}</div>
            <div class="db-stats-grid">${kv(rows)}</div>
            ${title === 'YouTube' ? `<div style="margin-top:0.5rem"><button class="btn-control ghost btn-small" onclick="clearNonOfficialVideos()"
                title="Forget matched videos that are not official so they re-match (no API quota used)">Re-match non-official videos</button></div>` : ''}`).join('')}
        <div class="db-stats-path">${escapeHtml(f.path)}</div>`;
}

// Settings → Logs: polled while the tab is showing
function startConsoleLogs() {
    loadLogServers();
    renderLogs();
    pollLogs(); // Initial fetch
    if (!consolePollInterval) consolePollInterval = setInterval(pollLogs, 2000);
}

const pollLogs = () => peerLogView ? fetchPeerLogs() : fetchServerLogs();

// The servers this one is connected to over the peer link, whose logs can be looked at too
async function loadLogServers() {
    const select = document.getElementById('console-log-server');
    let peers = [];
    try { peers = (await (await fetch('/api/peer-links')).json()).peers || []; } catch (e) { /* only this server, then */ }
    if (peerLogView && !peers.some(p => p.id === peerLogView.id)) peers.push(peerLogView);
    select.innerHTML = '<option value="">This server</option>'
        + peers.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
    select.value = peerLogView?.id || '';
    select.hidden = !peers.length;
}

function setLogServer(id, name) {
    peerLogView = id ? { id, name, run: '', after: 0, logs: [], loading: false, nextAt: 0 } : null;
    document.getElementById('ssdp-registry-container').hidden = !!id;
    document.getElementById('console-log-clear').hidden = !!id; // only this server's can be cleared
    setLogStatus(id ? `Getting the log of ${name}...` : '');
    renderLogs();
    pollLogs();
}

function setLogStatus(text, isError = false) {
    const el = document.getElementById('console-log-status');
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('log-error', isError);
}

async function fetchPeerLogs() {
    const view = peerLogView;
    if (view.loading || Date.now() < view.nextAt) return;
    view.loading = true;
    try {
        const res = await fetch(`/api/peer-links/${encodeURIComponent(view.id)}/logs?${new URLSearchParams({ run: view.run, after: view.after })}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (view !== peerLogView) return; // another was picked meanwhile
        view.run = data.run;
        if (data.logs.length) {
            view.after = data.logs[data.logs.length - 1].id;
            const added = data.logs.map(l => ({ ...l, source: 'SERVER', peer: view.id }));
            const first = !view.logs.length;
            view.logs = [...view.logs, ...added].slice(-PEER_LOG_KEEP);
            if (settingsTabOpen('logs')) first ? renderLogs() : added.forEach(appendLogToUI);
        }
        setLogStatus(`Log of ${view.name}, by its own clock`);
    } catch (err) {
        if (view === peerLogView) setLogStatus(err.message, true);
    } finally {
        view.loading = false;
        view.nextAt = Date.now() + PEER_LOG_POLL_MS - 500; // the timer runs every 2 seconds, for this server's
    }
}

const shownLogs = () => peerLogView ? peerLogView.logs : window.appLogs;

function stopConsoleLogs() {
    clearInterval(consolePollInterval);
    consolePollInterval = null;
}

// Log type filter: 'ALL' shows everything except DEBUG (which is noisy), otherwise one category.
let consoleLogFilter = 'ALL';
try { consoleLogFilter = localStorage.getItem('consoleLogFilter') || 'ALL'; } catch (e) { }
const knownLogCategories = new Set();

function logMatchesFilter(log) {
    if (consoleLogFilter === 'ALL') return log.category !== 'DEBUG';
    return log.category === consoleLogFilter;
}

function updateLogFilterOptions() {
    const select = document.getElementById('console-log-filter');
    if (!select) return;
    const counts = new Map();
    shownLogs().forEach(l => counts.set(l.category, (counts.get(l.category) || 0) + 1));
    // Keep the chosen type listed even when it currently has no entries.
    if (consoleLogFilter !== 'ALL' && !counts.has(consoleLogFilter)) counts.set(consoleLogFilter, 0);
    const cats = [...counts.keys()].sort();
    select.innerHTML = '<option value="ALL">All types (except DEBUG)</option>' +
        cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${counts.get(c)})</option>`).join('');
    select.value = consoleLogFilter;
    knownLogCategories.clear();
    cats.forEach(c => knownLogCategories.add(c));
}

function setConsoleLogFilter(value) {
    consoleLogFilter = value || 'ALL';
    try { localStorage.setItem('consoleLogFilter', consoleLogFilter); } catch (e) { }
    renderLogs();
}

function renderLogs() {
    const container = document.getElementById('console-log-list');
    if (!container) return;

    updateLogFilterOptions();
    container.innerHTML = '';
    // Sort all logs by timestamp before rendering
    const allLogs = [...shownLogs()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    allLogs.forEach(log => appendLogToUI(log));
}

function appendLogToUI(log) {
    const container = document.getElementById('console-log-list');
    if (!container || (log.peer || null) !== (peerLogView?.id || null)) return; // from the server not showing

    // A brand-new type shows up in the picker straight away.
    if (!knownLogCategories.has(log.category)) updateLogFilterOptions();
    if (!logMatchesFilter(log)) return;

    const entry = document.createElement('div');
    entry.className = `log-entry log-${log.type}`;
    const sourceClass = log.source === 'SERVER' ? 'source-server' : 'source-client';
    entry.innerHTML = `<span class="log-time">[${log.timestamp}]</span> <span class="log-source ${sourceClass}">${log.source}</span> <span class="log-cat">${escapeHtml(log.category || 'GENERAL')}</span> <span class="log-msg">${escapeHtml(String(log.message))}</span>`;
    container.appendChild(entry);

    container.scrollTop = container.scrollHeight;
}

async function clearLogs() {
    try {
        await fetch('/api/logs/clear', { method: 'POST' });
        window.appLogs = [];
        // We don't reset lastServerLogTimestamp to null here, 
        // because we want the next fetch to only get NEW logs.
        renderLogs();
    } catch (err) {
        console.error('Failed to clear server logs:', err);
    }
}

async function openFileInfoModal(trackData) {
    const modal = document.getElementById('track-info-modal');
    const container = document.getElementById('track-metadata-list');
    if (!modal || !container) return;

    currentInfoUri = trackData.uri;
    currentInfoTrack = trackData;
    currentFileTags = [];
    updateFileFavUI();
    renderFileTags();

    // Reset and hide suggestions
    const suggestionsContainer = document.getElementById('tag-suggestions');
    if (suggestionsContainer) {
        suggestionsContainer.innerHTML = '';
        suggestionsContainer.style.display = 'none';
    }

    // Fetch the library's tags for auto-complete: music ones for a track, so people's names from
    // face tagging don't crowd them out, and photo ones for a photo or video
    try {
        const kind = isImageItem(trackData) || isVideoItem(trackData) ? 'photo' : 'music';
        const tagRes = await fetch(`/api/tags?kind=${kind}`);
        if (tagRes.ok) {
            const tagData = await tagRes.json();
            allLibraryTags = tagData.tags || [];
            tagPeopleNames = new Set(tagData.people || []);
            renderFileTags();
            updateTagSuggestions();
        }
    } catch (e) {
        console.warn('Failed to fetch all library tags:', e);
    }

    modal.style.display = 'flex';
    container.innerHTML = `
        <div class="metadata-grid">
            <div class="metadata-header">Field</div>
            <div class="metadata-header">Media Server</div>
            <div class="metadata-header">ID3 Tags (Deep Scan)</div>
            <div class="metadata-header">Folder Path</div>
            
            <div class="metadata-loading-row" id="metadata-loading-spinner">
                <div class="spinner"></div>
                <span style="margin-left: 1rem; color: var(--text-muted);">Analyzing track file...</span>
            </div>
            
            <div id="metadata-rows" style="display: contents;"></div>
        </div>
    `;

    const rowsContainer = document.getElementById('metadata-rows');

    // Derive artist and album from folder structure (Artist/Album/Track convention)
    const folderMeta = { artist: null, album: null };
    if (trackData.uri) {
        try {
            const uriPath = decodeURIComponent(new URL(trackData.uri).pathname);
            // Strip leading /local-files/ or similar prefix
            const cleanPath = uriPath.replace(/^\/local-files\//, '').replace(/^\//, '');
            const parts = cleanPath.split('/').filter(p => p);
            // Expect: Artist / Album / Track.ext  (at least 3 parts)
            if (parts.length >= 3) {
                folderMeta.artist = parts[parts.length - 3];
                folderMeta.album = parts[parts.length - 2];
            } else if (parts.length === 2) {
                folderMeta.album = parts[0];
            }
        } catch (e) { /* not a parseable URL */ }
    }

    // Fetch Deep Metadata early
    let embeddedMeta = null;
    let fetchError = null;
    try {
        if (trackData.uri) {
            const response = await fetch(`/api/track-metadata?uri=${encodeURIComponent(trackData.uri)}`);
            if (response.ok) {
                embeddedMeta = await response.json();
                if (embeddedMeta.tags) {
                    currentFileTags = embeddedMeta.tags;
                    updateFileFavUI();
                    renderFileTags();
                }
            } else {
                fetchError = "Deep scan failed";
            }
        }
    } catch (e) {
        fetchError = e.message;
    }

    // Hide loader
    const loader = document.getElementById('metadata-loading-spinner');
    if (loader) loader.style.display = 'none';

    function getEmbeddedValue(path) {
        if (!embeddedMeta) return undefined;
        const keys = path.split('.');
        let val = embeddedMeta;
        for (const k of keys) {
            val = val ? val[k] : undefined;
        }
        return val;
    }

    function normalizeForComparison(val) {
        if (val === undefined || val === null) return '';
        return String(val).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    }

    function formatValue(key, value) {
        if (value === undefined || value === null || value === '') return '-';

        if (key === 'format.latitude' && value !== undefined) {
            const lat = parseFloat(value);
            const lon = embeddedMeta?.format?.longitude;
            if (lon !== undefined) {
                return `${lat.toFixed(4)}, ${parseFloat(lon).toFixed(4)}`;
            }
            return lat.toFixed(4);
        }

        if (key.includes('bitrate') && typeof value === 'number' && value > 0) {
            return (value / 1000).toFixed(0) + ' kbps';
        }
        if (key.includes('sampleRate') && typeof value === 'number') {
            return (value / 1000).toFixed(1) + ' kHz';
        }
        if (key.includes('duration') && typeof value === 'number') {
            const mins = Math.floor(value / 60);
            const secs = Math.floor(value % 60);
            return `${mins}:${secs.toString().padStart(2, '0')}`;
        }
        if ((key === 'format.size' || key === 'size') && typeof value === 'number') {
            if (value >= 1048576) return (value / 1048576).toFixed(2) + ' MB';
            if (value >= 1024) return (value / 1024).toFixed(1) + ' KB';
            return value + ' B';
        }
        if ((key === 'format.width' || key === 'format.height' || key === 'width' || key === 'height') && (typeof value === 'number' || (typeof value === 'string' && value !== ''))) {
            return value + ' px';
        }
        if (key === 'format.orientation' && typeof value === 'number') {
            const labels = {
                1: 'Normal', 2: 'Mirrored', 3: 'Rotated 180°',
                4: 'Mirrored, Rotated 180°', 5: 'Mirrored, Rotated 90° CW',
                6: 'Rotated 90° CW', 7: 'Mirrored, Rotated 90° CCW', 8: 'Rotated 90° CCW'
            };
            return labels[value] ? `${value} — ${labels[value]}` : String(value);
        }
        if (key === 'format.frameRate' && typeof value === 'number') {
            return value + ' fps';
        }
        if (key === 'common.date' && value) {
            // A day with no time (e.g. an AVI's creation date) — show just the day, read as local
            const dayOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
            if (dayOnly) {
                return new Date(+dayOnly[1], +dayOnly[2] - 1, +dayOnly[3]).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
            }
            try {
                const d = new Date(value);
                if (!isNaN(d.getTime())) {
                    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                }
            } catch (e) { }
        }
        return value;
    }

    const isImage = (trackData.class && trackData.class.includes('imageItem')) ||
        (trackData.protocolInfo && trackData.protocolInfo.includes('image/')) ||
        (embeddedMeta && embeddedMeta.format && embeddedMeta.format.isImage);
    const isVideo = !isImage && (
        (trackData.class && trackData.class.includes('videoItem')) ||
        (trackData.protocolInfo && trackData.protocolInfo.includes('video/')) ||
        (embeddedMeta && embeddedMeta.format && embeddedMeta.format.isVideo));

    // "Identify with AcoustID" only applies to local audio files
    const acoustidBar = document.getElementById('acoustid-bar');
    if (acoustidBar) {
        const showAcoustid = !isImage && !isVideo && trackData.uri && trackData.uri.includes('/local-files/');
        acoustidBar.style.display = showAcoustid ? 'flex' : 'none';
        const acoustidBtn = document.getElementById('acoustid-btn');
        if (acoustidBtn) { acoustidBtn.disabled = false; acoustidBtn.classList.remove('is-busy'); }
        const acoustidLabel = document.getElementById('acoustid-btn-label');
        if (acoustidLabel) acoustidLabel.textContent = 'Identify track';
        const acoustidStatus = document.getElementById('acoustid-status');
        if (acoustidStatus) { acoustidStatus.textContent = ''; acoustidStatus.className = 'acoustid-status'; }
    }

    // Manual video lookup applies to any titled audio track
    const videoBar = document.getElementById('video-lookup-bar');
    if (videoBar) {
        videoBar.style.display = (!isImage && !isVideo && trackData.title) ? 'flex' : 'none';
    }

    // Hide the whole action row (and its divider) when neither action applies
    const infoActions = document.getElementById('info-actions');
    if (infoActions) {
        const anyAction = [acoustidBar, videoBar].some(el => el && el.style.display !== 'none');
        infoActions.style.display = anyAction ? 'flex' : 'none';
    }

    // If we have resolution string from server, parse it for display
    if (trackData.resolution && typeof trackData.resolution === 'string') {
        const parts = trackData.resolution.split('x');
        if (parts.length === 2) {
            trackData.width = parts[0];
            trackData.height = parts[1];
        }
    }

    const fieldGroups = isImage ? [
        {
            title: 'Image Information',
            fields: [
                { label: 'Name', sKey: 'title', eKey: 'common.title' },
                { label: 'Created', sKey: 'date', eKey: 'common.date' },
                { label: 'Width', sKey: 'width', eKey: 'format.width' },
                { label: 'Height', sKey: 'height', eKey: 'format.height' },
                { label: 'Format', sKey: '', eKey: 'format.container' },
                { label: 'File Size', sKey: 'size', eKey: 'format.size' },
                { label: 'Location', sKey: '', eKey: 'format.latitude' },
                { label: 'Orientation', sKey: '', eKey: 'format.orientation' }
            ]
        },
        {
            title: 'Camera Info',
            fields: [
                { label: 'Make', sKey: '', eKey: 'common.make' },
                { label: 'Model', sKey: '', eKey: 'common.model' },
                { label: 'Software', sKey: '', eKey: 'common.software' }
            ]
        }
    ] : isVideo ? [
        {
            title: 'Video Information',
            fields: [
                { label: 'Name', sKey: 'title', eKey: 'common.title' },
                { label: 'Recorded', sKey: 'date', eKey: 'common.date' },
                { label: 'Duration', sKey: 'duration', eKey: 'format.duration' },
                { label: 'Width', sKey: 'width', eKey: 'format.width' },
                { label: 'Height', sKey: 'height', eKey: 'format.height' },
                { label: 'Frame Rate', sKey: '', eKey: 'format.frameRate' },
                { label: 'File Size', sKey: 'size', eKey: 'format.size' }
            ]
        },
        {
            title: 'Technical Specs',
            fields: [
                { label: 'Container', sKey: '', eKey: 'format.container' },
                { label: 'Video Codec', sKey: '', eKey: 'format.codec' },
                { label: 'Audio Codec', sKey: '', eKey: 'format.audioCodec' },
                { label: 'Bitrate', sKey: 'bitrate', eKey: 'format.bitrate' },
                { label: 'Audio Channels', sKey: 'channels', eKey: 'format.numberOfChannels' }
            ]
        }
    ] : [
        {
            title: 'Primary Metadata',
            fields: [
                { label: 'Title', sKey: 'title', eKey: 'common.title' },
                { label: 'Artist', sKey: 'artist', eKey: 'common.artist' },
                { label: 'Album Artist', sKey: 'albumArtist', eKey: 'common.albumartist' },
                { label: 'Album', sKey: 'album', eKey: 'common.album' },
                { label: 'Track No.', sKey: 'trackNumber', eKey: 'common.track.no' },
                { label: 'Track Count', sKey: '', eKey: 'common.track.of' },
                { label: 'Year', sKey: 'year', eKey: 'common.year' },
                { label: 'Genre', sKey: 'genre', eKey: 'common.genre' }
            ]
        },
        {
            title: 'Technical Specs',
            fields: [
                { label: 'Codec', sKey: '', eKey: 'format.codec' },
                { label: 'Bitrate', sKey: 'bitrate', eKey: 'format.bitrate' },
                { label: 'Sample Rate', sKey: 'sampleRate', eKey: 'format.sampleRate' },
                { label: 'Bit Depth', sKey: '', eKey: 'format.bitsPerSample' },
                { label: 'Channels', sKey: 'channels', eKey: 'format.numberOfChannels' },
                { label: 'Duration', sKey: 'duration', eKey: 'format.duration' }
            ]
        }
    ];

    let hasFolderMismatch = false;

    // Decide whether the folder-derived artist reflects the Artist tag or the Album Artist tag,
    // so it's shown alongside whichever one it actually corresponds to
    let folderArtistRow = 'Artist';
    // The same check that turns the info icon red, so we can highlight its cause below
    const folderReasons = getFolderMismatchReasons(trackData);
    if (folderMeta.artist && !folderReasons.artist) {
        const nf = normalizeForComparison(folderMeta.artist);
        const artistMatches = !!nf && (nf === normalizeForComparison(trackData.artist) || nf === normalizeForComparison(getEmbeddedValue('common.artist')));
        const albumArtistMatches = !!nf && (nf === normalizeForComparison(trackData.albumArtist) || nf === normalizeForComparison(getEmbeddedValue('common.albumartist')));
        if (!artistMatches && albumArtistMatches) {
            folderArtistRow = 'Album Artist';
        }
    }

    fieldGroups.forEach(group => {
        group.fields.forEach(f => {
            const sValRaw = f.sKey ? trackData[f.sKey] : undefined;
            const eValRaw = f.eKey ? getEmbeddedValue(f.eKey) : undefined;

            const sVal = formatValue(f.sKey || '', sValRaw);
            const eVal = formatValue(f.eKey || '', eValRaw);

            // Comparison
            let isMismatch = false;
            if (sValRaw && eValRaw) {
                if (f.label === 'Duration') {
                    const parseDuration = (val) => {
                        if (typeof val === 'number') return val;
                        if (typeof val === 'string') {
                            const parts = val.split(':').map(Number);
                            if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
                            if (parts.length === 2) return parts[0] * 60 + parts[1];
                            if (parts.length === 1) return parts[0];
                        }
                        return 0;
                    };
                    const sSec = parseDuration(sValRaw);
                    const eSec = parseDuration(eValRaw);
                    // Allow 1 second difference
                    if (Math.abs(sSec - eSec) > 1.1) {
                        isMismatch = true;
                    }
                } else if (f.label === 'Recorded') {
                    // Different sources give the same day with or without a time part
                    isMismatch = String(sValRaw).slice(0, 10) !== String(eValRaw).slice(0, 10);
                } else {
                    const ns = normalizeForComparison(sValRaw);
                    const ne = normalizeForComparison(eValRaw);
                    // Only compare if we have both
                    if (ns && ne && ns !== ne) {
                        isMismatch = true;
                    }
                }
            }

            const mismatchClass = isMismatch ? 'mismatch' : '';
            const mismatchIcon = isMismatch ? '<div class="mismatch-badge" title="Data Mismatch">!</div>' : '';

            // Folder-derived value (only meaningful for Artist and Album)
            let folderVal = '-';
            let folderValRaw = null;
            let isFolderMismatch = false;
            if (f.label === folderArtistRow && folderMeta.artist) {
                folderValRaw = folderMeta.artist;
                folderVal = folderMeta.artist;
            } else if (f.label === 'Album' && folderMeta.album) {
                folderValRaw = folderMeta.album;
                folderVal = folderMeta.album;
            }

            // Highlight exactly what makes the info icon red: a folder artist that matches
            // neither Artist nor Album Artist, or a folder album that differs from Album.
            if (folderValRaw) {
                isFolderMismatch = f.label === 'Album' ? folderReasons.album : folderReasons.artist;
                if (isFolderMismatch) hasFolderMismatch = true;
            }
            const causesRedIcon = (folderReasons.artist && (f.label === 'Artist' || f.label === 'Album Artist'))
                || (folderReasons.album && f.label === 'Album');

            const folderMismatchClass = isFolderMismatch ? 'mismatch' : '';
            const folderMismatchIcon = isFolderMismatch ? '<div class="mismatch-badge" title="Folder name doesn\'t match the ID3 tags — this is why the info icon is red">!</div>' : '';
            const serverCauseClass = causesRedIcon && sValRaw ? 'mismatch' : '';

            const isLocalFile = trackData.uri && trackData.uri.includes('/local-files/');
            const editFieldMap = { 'Title': 'title', 'Artist': 'artist', 'Album Artist': 'albumartist', 'Album': 'album', 'Track No.': 'trackno', 'Track Count': 'trackof', 'Year': 'year' };
            const isDateField = f.label === 'Created' || f.label === 'Recorded';
            const isEditable = ((f.label in editFieldMap) || isDateField) && isLocalFile;
            const editField = editFieldMap[f.label];
            // "Copy to all tracks in this folder" only makes sense for album-level fields
            const canCopyToFolder = editField === 'artist' || editField === 'album' || editField === 'albumartist' || editField === 'trackof' || editField === 'year';

            let editCell;
            if (!isEditable) {
                editCell = `<div class="metadata-cell metadata-value-cell secondary ${mismatchClass}">${eVal}${mismatchIcon}</div>`;
            } else if (isDateField) {
                let dateInputVal = '';
                if (eValRaw) {
                    // A plain YYYY-MM-DD[...] value is a timezone-less capture date —
                    // take the date part verbatim. Only fall back to Date parsing for
                    // other shapes (including UTC video timestamps ending in Z or an
                    // offset), and then read local components (never toISOString,
                    // which shifts the day in UTC+ timezones).
                    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(String(eValRaw));
                    const dm = !hasZone && String(eValRaw).match(/^(\d{4}-\d{2}-\d{2})/);
                    if (dm) {
                        dateInputVal = dm[1];
                    } else {
                        const d = new Date(eValRaw);
                        if (!isNaN(d.getTime())) {
                            const p = n => String(n).padStart(2, '0');
                            dateInputVal = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
                        }
                    }
                }
                editCell = `<div class="metadata-cell metadata-value-cell secondary ${mismatchClass} metadata-editable-cell">
                       <input class="metadata-edit-input" type="date" value="${dateInputVal}" />
                       <button class="metadata-save-btn" onclick="savePhotoDate(this)">Save</button>
                   </div>`;
            } else {
                editCell = `<div class="metadata-cell metadata-value-cell secondary ${mismatchClass} metadata-editable-cell">
                       <input class="metadata-edit-input" data-field="${editField}" value="${(eValRaw || '').toString().replace(/"/g, '&quot;')}" placeholder="Enter ${f.label.toLowerCase()}..." />
                       ${editField === 'albumartist' ? `<button class="metadata-save-btn" onclick="copyArtistToAlbumArtist(this)" title="Copy the Artist value into Album Artist">Artist</button>` : ''}
                       <button class="metadata-save-btn" onclick="saveTrackTag('${editField}', this)">Save</button>
                       ${canCopyToFolder ? `<button class="metadata-save-btn metadata-copy-folder-btn" onclick="copyTagToFolderAll('${editField}', this)" title="Copy to all tracks in this folder">All</button>` : ''}
                   </div>`;
            }

            rowsContainer.innerHTML += `
                <div class="metadata-cell metadata-label-cell">${f.label}</div>
                <div class="metadata-cell metadata-value-cell ${mismatchClass || serverCauseClass}">${sVal}</div>
                ${editCell}
                <div class="metadata-cell metadata-value-cell tertiary ${folderMismatchClass}">${folderVal}${folderMismatchIcon}</div>
            `;
        });
    });

    if (fetchError) {
        rowsContainer.innerHTML += `
            <div class="metadata-cell" style="grid-column: span 4; color: #f87171; text-align: center; padding: 1rem;">
                Note: File scan was limited: ${fetchError}
            </div>
        `;
    }
}

async function moveFileToTagsLocationFromBrowser(index, event) {
    if (event) event.stopPropagation();

    // Close the dropdown immediately
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    if (!confirm('Are you sure you want to move this file to match its tags?')) {
        return;
    }

    try {
        const res = await fetch('/api/local/move-to-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: item.uri })
        });

        if (res.ok) {
            // Reload whatever folder we are currently viewing
            if (browsePath && browsePath.length > 0 && selectedServerUdn) {
                await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
            }
        } else {
            const err = await res.json();
            alert('Failed to move file: ' + (err.error || 'Unknown error'));
        }
    } catch (e) {
        console.error(e);
        alert('Failed to move file: ' + e.message);
    }
}

async function moveFolderToTagsLocation(index, event) {
    if (event) event.stopPropagation();

    // Close the dropdown immediately
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    if (!confirm(`Reimport "${item.title}"? Every track inside will be moved to match its own Artist/Album tags, same as a fresh import.`)) {
        return;
    }

    try {
        const res = await fetch('/api/local/move-folder-to-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: item.id })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unknown error');

        const parts = [`${data.moved} moved`];
        if (data.skipped) parts.push(`${data.skipped} already correct`);
        if (data.duplicatesRemoved) parts.push(`${data.duplicatesRemoved} duplicates removed`);
        if (data.failed) parts.push(`${data.failed} failed`);
        if (data.folderRemoved) parts.push('leftover folder removed');
        showToast(`Reimported "${item.title}": ${parts.join(', ')}`, data.failed ? 'error' : 'success', 4000);
        if (data.failed && data.errors?.length) console.warn('[Reimport] Failures:', data.errors);

        // Reload whatever folder we are currently viewing (the moved-out folder may now be gone)
        if (browsePath && browsePath.length > 0 && selectedServerUdn) {
            await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
        }
    } catch (e) {
        console.error(e);
        showToast('Reimport failed: ' + e.message);
    }
}

async function identifyTracksFromFilename(index, event) {
    if (event) event.stopPropagation();

    // Close the dropdown immediately
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    if (!confirm(`Scan "${item.title}" for mp3 files with missing Artist/Title/Album tags, guess artist/title from the filename, and confirm each guess against Discogs (requires internet and a Discogs token in Settings) before tagging? Files that already have tags are left untouched.`)) {
        return;
    }

    try {
        const res = await fetch('/api/local/identify-tags-from-filename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: item.id })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unknown error');

        const parts = [`${data.tagged || 0} tagged`];
        if (data.alreadyTagged) parts.push(`${data.alreadyTagged} already tagged`);
        if (data.noMatch) parts.push(`${data.noMatch} unclear filename`);
        if (data.noResults) parts.push(`${data.noResults} not found on Discogs`);
        if (data.noTrackMatch) parts.push(`${data.noTrackMatch} no matching track`);
        if (data.ambiguous) parts.push(`${data.ambiguous} ambiguous match`);
        if (data.lookupError) parts.push(`${data.lookupError} lookup errors`);
        if (data.errors) parts.push(`${data.errors} failed`);
        const hadProblems = data.errors || data.lookupError;
        showToast(`Identify from filename in "${item.title}": ${parts.join(', ')}`, hadProblems ? 'error' : 'success', 5000);
        if (data.tagged) console.log('[IDENTIFY-TAGS] Tagged:', data.details);

        // Reload the current folder so newly-tagged titles/artists show up
        if (browsePath && browsePath.length > 0 && selectedServerUdn) {
            await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
        }
    } catch (e) {
        console.error(e);
        showToast('Identify from filename failed: ' + e.message);
    }
}

// --- Fix Track Order: looks a music folder's album up (MusicBrainz, or Discogs) and shows the
// track and disc number it would give each file, later discs carrying on from earlier ones so
// the tracks sort in album order; ticked rows are written on Apply ---
let trackOrder = null; // { item, data (from the preview), picked: Set of rels }

function openTrackOrderModal(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));
    const item = currentBrowserItems[index];
    if (!item) return;
    trackOrder = { item, data: null, picked: new Set() };
    document.getElementById('track-order-folder').textContent = item.title;
    document.getElementById('track-order-apply-btn').disabled = true;
    document.getElementById('track-order-modal').style.display = 'flex';
    loadTrackOrderPreview();
}

function closeTrackOrderModal() {
    document.getElementById('track-order-modal').style.display = 'none';
    trackOrder = null;
}

// choice: { source, id } of another release to use instead
async function loadTrackOrderPreview(choice = null) {
    const t = trackOrder;
    const body = document.getElementById('track-order-body');
    body.innerHTML = '<p class="settings-hint">Looking up the album... (MusicBrainz answers one request a second, so this can take a few)</p>';
    setCalendarSettingsStatus('track-order-status', '', false);
    const btn = document.getElementById('track-order-apply-btn');
    btn.disabled = true;
    btn.textContent = 'Apply';
    try {
        const res = await fetch('/api/local/track-order/preview', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: t.item.id, ...(choice ? { source: choice.source, releaseId: choice.id } : {}) })
        });
        const data = await res.json();
        if (trackOrder !== t) return;
        if (!res.ok) throw new Error(data.error || 'Lookup failed');
        t.data = data;
        // Ticked to start with: every matched file whose numbers would change
        t.picked = new Set(data.files.filter(f => f.proposed && !trackOrderUnchanged(f)).map(f => f.rel));
        renderTrackOrder();
    } catch (err) {
        if (trackOrder !== t) return;
        body.innerHTML = '';
        setCalendarSettingsStatus('track-order-status', err.message, true);
    }
}

const trackOrderUnchanged = f => !!f.proposed && f.current.track === f.proposed.track && (f.current.disc || 1) === f.proposed.disc;

function renderTrackOrder() {
    const { data, picked } = trackOrder;
    const r = data.release;
    const sourceName = s => s === 'discogs' ? 'Discogs' : 'MusicBrainz';
    const when = c => [c.date, c.country].filter(Boolean).join(', ');
    const label = c => `${c.title}${c.artist ? ` — ${c.artist}` : ''}${when(c) ? ` (${when(c)})` : ''}`
        + ` · ${c.discs.length > 1 ? `${c.discs.length} discs, ${c.discs.join('+')} tracks` : `${c.discs[0]} tracks`} · ${sourceName(c.source)}`;
    const matched = data.files.filter(f => f.proposed).length;
    const multiDisc = r.discs.length > 1;
    const folders = data.files.some(f => f.folder);
    const body = document.getElementById('track-order-body');
    body.innerHTML = `
        <div class="track-order-release">
            <select id="track-order-release" aria-label="Release">${data.candidates.map(c =>
                `<option value="${escapeAttr(c.source + ':' + c.id)}"${c.source === r.source && c.id === r.id ? ' selected' : ''}>${escapeHtml(label(c))}</option>`).join('')}</select>
            <a href="${escapeAttr(r.url)}" target="_blank" rel="noopener" class="btn-control ghost btn-small" title="Open this release on ${sourceName(r.source)}">View</a>
        </div>
        <p class="settings-hint">${matched} of ${data.files.length} file${data.files.length === 1 ? '' : 's'} matched.${multiDisc
            ? ` Numbered through all ${r.discs.length} discs (disc 2 starts at ${r.discs[0] + 1}), so they play in album order.` : ''}${
            data.otherFolders?.length ? ` Not included (not disc folders): ${escapeHtml(data.otherFolders.join(', '))}.` : ''}</p>
        <div class="track-order-scroll">
        <table class="track-order-table">
            <thead><tr>
                <th><input type="checkbox" id="track-order-all" aria-label="All" title="All"></th>
                <th class="num">Now</th><th class="num">New</th>${multiDisc ? '<th class="num" title="Disc · its track">Disc</th>' : ''}<th>File</th><th>On the release</th>
            </tr></thead>
            <tbody>${data.files.map((f, i) => {
                const p = f.proposed;
                const same = trackOrderUnchanged(f);
                const unsure = p && p.score < 0.9;
                return `<tr class="${!p ? 'no-match' : same ? 'unchanged' : ''}">
                    <td><input type="checkbox" data-i="${i}" ${p ? '' : 'disabled'} ${picked.has(f.rel) ? 'checked' : ''} aria-label="Change this one"></td>
                    <td class="num">${f.current.track ?? '–'}</td>
                    <td class="num">${p ? `<strong>${p.track}</strong>` : '–'}</td>
                    ${multiDisc ? `<td class="num">${p ? `${p.disc} · ${p.discTrack}` : '–'}</td>` : ''}
                    <td>${folders && f.folder ? `<span class="track-order-subfolder">${escapeHtml(f.folder)}/</span>` : ''}${escapeHtml(f.title || f.name)}</td>
                    <td>${p ? `${escapeHtml(p.matchedTitle)}${unsure ? ' <span class="track-order-unsure" title="Not a close match: check it">?</span>' : ''}${same ? ' <span class="track-order-same">already right</span>' : ''}`
                        : '<span class="track-order-none">No match — left as it is</span>'}</td>
                </tr>`;
            }).join('')}</tbody>
        </table>
        </div>`;
    document.getElementById('track-order-release').onchange = e => {
        const [source, ...id] = e.target.value.split(':');
        loadTrackOrderPreview({ source, id: id.join(':') });
    };
    const boxes = [...body.querySelectorAll('tbody input[type="checkbox"]')];
    const all = document.getElementById('track-order-all');
    const sync = () => {
        const enabled = boxes.filter(b => !b.disabled);
        all.checked = enabled.length > 0 && enabled.every(b => b.checked);
        all.indeterminate = !all.checked && enabled.some(b => b.checked);
        const btn = document.getElementById('track-order-apply-btn');
        btn.disabled = !picked.size;
        btn.textContent = picked.size ? `Apply (${picked.size})` : 'Apply';
    };
    boxes.forEach(b => b.onchange = () => {
        const rel = data.files[Number(b.dataset.i)].rel;
        if (b.checked) picked.add(rel); else picked.delete(rel);
        sync();
    });
    all.onchange = () => {
        boxes.filter(b => !b.disabled).forEach(b => { b.checked = all.checked; b.onchange(); });
    };
    sync();
}

async function applyTrackOrder() {
    const t = trackOrder;
    if (!t?.data || !t.picked.size) return;
    const changes = t.data.files.filter(f => f.proposed && t.picked.has(f.rel)).map(f => ({
        rel: f.rel, track: f.proposed.track, trackOf: f.proposed.trackOf, disc: f.proposed.disc, discOf: f.proposed.discOf,
    }));
    const btn = document.getElementById('track-order-apply-btn');
    btn.disabled = true;
    btn.textContent = `Writing ${changes.length}...`;
    try {
        const res = await fetch('/api/local/track-order/apply', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.item.id, changes })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to write tags');
        if (data.failed?.length) {
            console.warn('[TRACK-ORDER] Failed:', data.failed);
            setCalendarSettingsStatus('track-order-status',
                `${data.written} retagged, ${data.failed.length} failed: ${data.failed.slice(0, 3).map(f => `${f.rel} (${f.error})`).join('; ')}`, true);
            btn.textContent = 'Apply';
            btn.disabled = false;
        } else {
            showToast(`"${t.item.title}": ${data.written} track${data.written === 1 ? '' : 's'} renumbered`, 'success', 3000);
            closeTrackOrderModal();
        }
        if (browsePath?.length && selectedServerUdn) await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
    } catch (err) {
        setCalendarSettingsStatus('track-order-status', err.message, true);
        btn.textContent = 'Apply';
        btn.disabled = false;
    }
}

async function identifyFolderPictureDatesFromFilename(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    if (!confirm(`Scan "${item.title}" and its subfolders for photos with no capture date, and set it from a date found in each filename? Photos that already have a date are left untouched (JPEG only).`)) {
        return;
    }

    try {
        const res = await fetch('/api/local/identify-folder-picture-dates-from-filename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ objectId: item.id })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unknown error');

        const parts = [`${data.set} dated`];
        if (data.alreadySet) parts.push(`${data.alreadySet} already dated`);
        if (data.noMatch) parts.push(`${data.noMatch} no date in name`);
        if (data.notJpeg) parts.push(`${data.notJpeg} not JPEG`);
        if (data.failed) parts.push(`${data.failed} failed`);
        showToast(`"${item.title}": ${parts.join(', ')}`, data.failed ? 'error' : 'success', 5000);

        if (browsePath && browsePath.length > 0 && selectedServerUdn) {
            await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
        }
    } catch (e) {
        console.error(e);
        showToast('Identify dates failed: ' + e.message, 'error', 4000);
    }
}

async function moveFolderPicturesToDateFolder(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    try {
        const res = await fetch('/api/local/move-folder-pictures-to-date', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ objectId: item.id })
        });

        const data = await res.json();
        if (res.ok) {
            const parts = [`Moved: ${data.moved}`];
            if (data.duplicates) parts.push(`Duplicates: ${data.duplicates}`);
            if (data.skipped) parts.push(`Skipped: ${data.skipped}`);
            if (data.failed) parts.push(`Failed: ${data.failed}`);
            showToast(parts.join(', '), data.failed ? 'error' : 'success', 4000);
            if (browsePath && browsePath.length > 0 && selectedServerUdn) {
                await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
            }
        } else {
            showToast('Failed: ' + (data.error || 'Unknown error'), 'error', 4000);
        }
    } catch (e) {
        console.error(e);
        showToast('Failed: ' + e.message, 'error', 4000);
    }
}

async function identifyPictureDateFromFilename(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item || !item.uri) return;

    try {
        const res = await fetch('/api/local/identify-picture-date-from-filename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: item.uri })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unknown error');

        if (data.success) {
            showToast(`Created date set to ${data.date} (from filename)`, 'success', 3000);
            if (browsePath && browsePath.length > 0 && selectedServerUdn) {
                await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
            }
        } else if (data.skipped) {
            showToast(`"${item.title}" already has a created date (${data.existing}) — left unchanged`, 'info', 3500);
        } else {
            showToast(`No date found in the filename "${item.title}"`, 'error', 3500);
        }
    } catch (e) {
        console.error(e);
        showToast('Identify date failed: ' + e.message, 'error', 4000);
    }
}

async function movePictureToDateFolder(index, event) {
    if (event) event.stopPropagation();
    document.querySelectorAll('.dropdown-menu.active').forEach(m => m.classList.remove('active'));

    const item = currentBrowserItems[index];
    if (!item) return;

    try {
        const res = await fetch('/api/local/move-picture-to-date', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: item.uri })
        });

        const data = await res.json();
        if (res.ok) {
            const msg = data.isDuplicate
                ? `Duplicate — moved to _deleted`
                : `Moved to ${data.root ? data.root + '/' : ''}${data.year}/${data.month}`;
            showToast(msg, 'success', 3000);
            if (browsePath && browsePath.length > 0 && selectedServerUdn) {
                await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
            }
        } else {
            showToast('Failed: ' + (data.error || 'Unknown error'), 'error', 4000);
        }
    } catch (e) {
        console.error(e);
        showToast('Failed: ' + e.message, 'error', 4000);
    }
}

async function rotatePhotoFromBrowser(index) {
    const item = currentBrowserItems[index];
    if (!item || !item.uri) return;

    const current = manualRotations[item.key || item.uri] || 0;
    const next = (current + 90) % 360;

    // Update thumbnail in DOM immediately
    const browserItems = document.querySelectorAll('.browser-item');
    const el = browserItems[index];
    if (el) {
        const img = el.querySelector('.item-icon img');
        if (img) img.style.transform = next ? `rotate(${next}deg)` : '';
    }

    try {
        const res = await fetch('/api/slideshow/rotate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: item.uri, rotation: next })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
        manualRotations[item.key || item.uri] = next;
    } catch (e) {
        showToast('Rotate failed: ' + e.message, 'error', 3000);
    }
}

function updatePhotoSelectionUI() {
    const count = selectedPhotos.size;

    const delBtn = document.getElementById('btn-delete-selected');
    if (delBtn) {
        delBtn.classList.toggle('disabled', count === 0);
        const label = delBtn.querySelector('.btn-label');
        if (label) label.textContent = `Delete (${count})`;
        delBtn.title = count > 0 ? `Delete ${count} selected photo${count > 1 ? 's' : ''}` : 'Delete selected photos';
    }

    const localCount = [...selectedPhotos].filter(u => u.includes('/local-files/')).length;

    const dateBtn = document.getElementById('btn-setdate-selected');
    if (dateBtn) {
        dateBtn.classList.toggle('disabled', localCount === 0);
        const label = dateBtn.querySelector('.btn-label');
        if (label) label.textContent = `Set Date (${localCount})`;
        dateBtn.title = localCount > 0 ? `Set created date on ${localCount} local photo${localCount > 1 ? 's' : ''}` : 'Set created date (local photos only)';
    }

}

function togglePhotoSelection(uri, index) {
    if (selectedPhotos.has(uri)) {
        selectedPhotos.delete(uri);
    } else {
        selectedPhotos.add(uri);
    }
    const selected = selectedPhotos.has(uri);
    const el = document.querySelector(`.browser-item[data-item-index="${index}"]`);
    if (el) {
        el.classList.toggle('photo-selected', selected);
        const btn = el.querySelector('.photo-select-btn');
        if (btn) {
            btn.classList.toggle('active', selected);
            btn.title = selected ? 'Deselect photo' : 'Select photo';
            const svg = btn.querySelector('svg');
            if (svg) svg.setAttribute('fill', selected ? 'currentColor' : 'none');
        }
    }
    updatePhotoSelectionUI();
}

async function deleteSelectedPhotos() {
    if (selectedPhotos.size === 0) return;
    const uris = [...selectedPhotos];
    let successCount = 0;
    let failCount = 0;
    for (const uri of uris) {
        try {
            const res = await fetch('/api/local/photo-delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uri })
            });
            if (res.ok) successCount++;
            else failCount++;
        } catch (e) {
            failCount++;
        }
    }
    selectedPhotos.clear();
    if (successCount > 0) showToast(`Moved ${successCount} photo${successCount > 1 ? 's' : ''} to _deleted`, 'success', 2000);
    if (failCount > 0) showToast(`Failed to delete ${failCount} photo${failCount > 1 ? 's' : ''}`, 'error', 4000);
    if (browsePath && browsePath.length > 0 && selectedServerUdn) {
        await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
    }
}

async function setDateSelectedPhotos() {
    const localUris = [...selectedPhotos].filter(u => u.includes('/local-files/'));
    if (localUris.length === 0) return;

    const date = prompt(`Set created date for ${localUris.length} photo${localUris.length > 1 ? 's' : ''} (YYYY-MM-DD):`);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        if (date !== null) showToast('Invalid date — use YYYY-MM-DD format', 'error', 3000);
        return;
    }

    let successCount = 0;
    let failCount = 0;
    for (const url of localUris) {
        try {
            const res = await fetch('/api/slideshow/set-date', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url, date })
            });
            if (res.ok) successCount++;
            else failCount++;
        } catch (e) {
            failCount++;
        }
    }

    if (successCount > 0) showToast(`Date set on ${successCount} photo${successCount > 1 ? 's' : ''}`, 'success', 2000);
    if (failCount > 0) showToast(`Failed on ${failCount} photo${failCount > 1 ? 's' : ''}`, 'error', 4000);
}

async function dateFolderSelectedPhotos() {
    const localUris = [...selectedPhotos].filter(u => u.includes('/local-files/'));
    if (localUris.length === 0) return;

    let successCount = 0, failCount = 0, dupCount = 0;
    for (const uri of localUris) {
        try {
            const res = await fetch('/api/local/move-picture-to-date', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uri })
            });
            const data = await res.json();
            if (res.ok) {
                if (data.isDuplicate) dupCount++;
                else successCount++;
            } else {
                failCount++;
            }
        } catch (e) {
            failCount++;
        }
    }

    selectedPhotos.clear();
    updatePhotoSelectionUI();

    const parts = [];
    if (successCount > 0) parts.push(`${successCount} moved`);
    if (dupCount > 0) parts.push(`${dupCount} duplicate${dupCount > 1 ? 's' : ''} deleted`);
    if (failCount > 0) parts.push(`${failCount} failed`);
    showToast(parts.join(', '), failCount > 0 ? 'error' : 'success', 3000);

    if (browsePath && browsePath.length > 0 && selectedServerUdn) {
        await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
    }
}

async function deletePhotoFromBrowser(index, event) {
    if (event) event.stopPropagation();

    const item = currentBrowserItems[index];
    if (!item) return;

    try {
        const res = await fetch('/api/local/photo-delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: item.uri })
        });

        const data = await res.json();
        if (res.ok) {
            showToast('Moved to _deleted', 'success', 2000);
            if (browsePath && browsePath.length > 0 && selectedServerUdn) {
                await browse(selectedServerUdn, browsePath[browsePath.length - 1].id);
            }
        } else {
            showToast('Failed: ' + (data.error || 'Unknown error'), 'error', 4000);
        }
    } catch (e) {
        showToast('Failed: ' + e.message, 'error', 4000);
    }
}

let fileInfoEdited = false; // a tag was saved while the panel was open

function closeFileInfoModal() {
    const modal = document.getElementById('track-info-modal');
    if (modal) {
        modal.style.display = 'none';
    }
    // Tags may have changed (e.g. track number, which sets the listing order), so redraw the
    // track list from the updated items; the scroll position is kept.
    if (fileInfoEdited) {
        fileInfoEdited = false;
        const findActive = !!document.getElementById('input-browser-find')?.value;
        const shown = findActive && currentBrowserRecursiveItems && currentBrowserRecursiveItems.length ? currentBrowserRecursiveItems : currentBrowserItems;
        if (shown && shown.length) renderBrowser(shown);
    }
}

async function saveTrackTag(field, btn) {
    const cell = btn.closest('.metadata-editable-cell');
    const input = cell.querySelector('.metadata-edit-input');
    const value = input.value.trim();

    btn.disabled = true;
    btn.textContent = '...';

    try {
        const res = await fetch('/api/local/write-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: currentInfoUri, [field]: value })
        });
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.error || 'Failed');
        }
        btn.textContent = 'Saved!';
        btn.style.color = '#4ade80';
        input.classList.remove('metadata-suggested');
        // Keep the browser's copy of the track in step, so the Media Server column and the
        // row show the new value when the panel is reopened (the list was loaded before the edit)
        if (currentInfoTrack) {
            const itemKey = { title: 'title', artist: 'artist', albumartist: 'albumArtist', album: 'album', year: 'year', trackno: 'trackNumber' }[field];
            if (itemKey) currentInfoTrack[itemKey] = field === 'trackno' ? (parseInt(value, 10) || 0) : value;
        }
        fileInfoEdited = true;
        setTimeout(() => { btn.textContent = 'Save'; btn.style.color = ''; btn.disabled = false; }, 2000);
    } catch (e) {
        btn.textContent = 'Error';
        btn.style.color = '#f87171';
        setTimeout(() => { btn.textContent = 'Save'; btn.style.color = ''; btn.disabled = false; }, 2000);
        showToast(`Failed to save ${field}: ${e.message}`, 'error');
    }
}

// Fingerprint the current track and ask AcoustID what it is. On a confident
// match the suggested values are dropped into the editable Title/Artist/Album/Year
// fields (highlighted) for the user to review and Save — nothing is written here.
async function identifyWithAcoustid() {
    const btn = document.getElementById('acoustid-btn');
    const statusEl = document.getElementById('acoustid-status');
    if (!btn || !currentInfoUri) return;

    const label = document.getElementById('acoustid-btn-label');
    btn.disabled = true;
    btn.classList.add('is-busy');
    if (label) label.textContent = 'Identifying…';
    if (statusEl) { statusEl.textContent = ''; statusEl.className = 'acoustid-status'; }

    try {
        const res = await fetch('/api/local/acoustid-identify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: currentInfoUri })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Lookup failed');

        if (!data.match) {
            if (statusEl) {
                statusEl.textContent = 'No confident match found';
                statusEl.classList.add('acoustid-status-warn');
            }
            return;
        }

        const filled = applyAcoustidSuggestion(data);
        const pct = Math.round((data.score || 0) * 100);
        if (statusEl) {
            statusEl.textContent = filled
                ? `Match ${pct}% — review the highlighted fields and Save`
                : `Match ${pct}%, but no new values to suggest`;
            statusEl.classList.add(filled ? 'acoustid-status-ok' : 'acoustid-status-warn');
        }
    } catch (e) {
        if (statusEl) {
            statusEl.textContent = e.message;
            statusEl.classList.add('acoustid-status-warn');
        }
        showToast('AcoustID: ' + e.message, 'error', 4000);
    } finally {
        btn.disabled = false;
        btn.classList.remove('is-busy');
        if (label) label.textContent = 'Identify track';
    }
}

function applyAcoustidSuggestion(s) {
    const values = { title: s.title, artist: s.artist, album: s.album, year: s.year };
    let filled = 0;
    for (const [field, val] of Object.entries(values)) {
        if (val === undefined || val === null || val === '') continue;
        const input = document.querySelector(`#track-metadata-list .metadata-edit-input[data-field="${field}"]`);
        if (!input) continue;
        input.value = val;
        input.classList.add('metadata-suggested');
        const cell = input.closest('.metadata-editable-cell');
        if (cell) cell.classList.add('metadata-suggested-cell');
        filled++;
    }
    return filled > 0;
}

async function savePhotoDate(btn) {
    const cell = btn.closest('.metadata-editable-cell');
    const input = cell.querySelector('.metadata-edit-input');
    const value = input.value;
    if (!value) return;

    btn.disabled = true;
    btn.textContent = '...';

    try {
        const res = await fetch('/api/slideshow/set-date', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: currentInfoUri, date: value })
        });
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.error || 'Failed');
        }
        btn.textContent = 'Saved!';
        btn.style.color = '#4ade80';
        setTimeout(() => { btn.textContent = 'Save'; btn.style.color = ''; btn.disabled = false; }, 2000);
    } catch (e) {
        btn.textContent = 'Error';
        btn.style.color = '#f87171';
        setTimeout(() => { btn.textContent = 'Save'; btn.style.color = ''; btn.disabled = false; }, 2000);
        showToast(`Failed to save date: ${e.message}`, 'error');
    }
}

function updateTagSuggestions() {
    const input = document.getElementById('new-tag-input');
    const container = document.getElementById('tag-suggestions');
    if (!input || !container) return;

    const val = input.value.trim().toLowerCase();

    // Filter all library tags that match input AND aren't already on this file
    // If val is empty, we just show all tags not already on this file
    const matches = allLibraryTags.filter(tag => {
        const notApplied = !currentFileTags.includes(tag);
        if (!val) return notApplied;
        return notApplied && tag.toLowerCase().includes(val);
    }).slice(0, 20); // Show more when browsing (up to 20)

    if (matches.length === 0) {
        container.innerHTML = '';
        container.style.display = 'none';
        return;
    }

    container.style.display = 'flex';
    container.innerHTML = matches.map(tag => `
        <div class="tag-suggestion" onclick="addSuggestion('${tag.replace(/'/g, "\\'")}')">
            ${tagLabelHtml(tag)}
        </div>
    `).join('');
}

// The people face tagging knows, lower-cased, so their tags show with a person icon in the info box
let tagPeopleNames = new Set();

const TAG_PERSON_ICON = `<svg class="tag-person-icon" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle>
    <path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"></path></svg>`;

function tagLabelHtml(tag) {
    const person = tagPeopleNames.has(tag.toLowerCase());
    return `${person ? TAG_PERSON_ICON : ''}${escapeHtml(tag)}`;
}

async function addSuggestion(tag) {
    const input = document.getElementById('new-tag-input');
    if (input) input.value = tag;
    await addFileTag();
}

async function addFileTag() {
    const input = document.getElementById('new-tag-input');
    if (!input) return;
    const tag = input.value.trim();
    if (!tag || !currentInfoUri) return;

    if (currentFileTags.includes(tag)) {
        input.value = '';
        updateTagSuggestions();
        return;
    }

    currentFileTags.push(tag);
    input.value = '';
    updateFileFavUI();
    renderFileTags();
    updateTagSuggestions();
    await saveFileTags();
}

async function removeFileTag(tag) {
    currentFileTags = currentFileTags.filter(t => t !== tag);
    updateFileFavUI();
    renderFileTags();
    updateTagSuggestions();
    await saveFileTags();
}

function renderFileTags() {
    const container = document.getElementById('file-tags-container');
    if (!container) return;

    container.innerHTML = currentFileTags.map(tag => `
        <div class="tag-badge${tagPeopleNames.has(tag.toLowerCase()) ? ' is-person' : ''}" title="${tagPeopleNames.has(tag.toLowerCase()) ? 'Person' : ''}">
            ${tagLabelHtml(tag)}
            <span class="tag-remove" onclick="removeFileTag('${tag.replace(/'/g, "\\'")}')">✕</span>
        </div>
    `).join('');
}

function updateFileFavUI() {
    const btn = document.getElementById('file-fav-btn');
    if (!btn) return;
    const isFav = currentFileTags.includes('fav');
    if (isFav) {
        btn.classList.add('active');
    } else {
        btn.classList.remove('active');
    }
}

async function toggleFileFav() {
    if (!currentInfoUri) return;

    const index = currentFileTags.indexOf('fav');
    if (index === -1) {
        currentFileTags.push('fav');
    } else {
        currentFileTags.splice(index, 1);
    }

    updateFileFavUI();
    renderFileTags();
    await saveFileTags();
}

// A favourite's heart, beside its info button in the file browser
const FAV_HEART_HTML = `<span class="browser-fav-heart" title="Favourite" aria-label="Favourite">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 5.3 3.1 1.7-1.9 3.2-3.1 5.3-3.1 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"></path></svg>
</span>`;

// After a file is (un)favourited in the info panel: its row in the file browser follows
function showBrowserFavHeart(uri, isFav) {
    currentBrowserItems.forEach((item, index) => {
        if (item.uri !== uri || !!item.fav === isFav) return;
        item.fav = isFav;
        const actions = browserItems.querySelector(`[data-item-index="${index}"] .item-actions`);
        if (!actions) return;
        actions.querySelector('.browser-fav-heart')?.remove();
        if (isFav) actions.querySelector('.info-btn')?.insertAdjacentHTML('beforebegin', FAV_HEART_HTML);
    });
}

// A photo's or video's tags (other than fav, which is the heart) under it in the photo grid: the first few, then
// how many more. Hovering shows them all.
const BROWSER_TAGS_SHOWN = 3;

function browserTagsHtml(tags) {
    if (!tags?.length) return '';
    const shown = tags.slice(0, BROWSER_TAGS_SHOWN).map(t => `<span class="item-tag">${escapeHtml(t)}</span>`).join('');
    const more = tags.length - BROWSER_TAGS_SHOWN;
    return `<div class="item-tags" title="${escapeHtml(tags.join(', '))}">${shown}${more > 0 ? `<span class="item-tag item-tag-more">+${more}</span>` : ''}</div>`;
}

// After a photo's tags change (info panel, Tag Faces): its grid tile follows. `match` picks the
// items, by URL or by the key tags are saved against.
function showBrowserTags(match, tags) {
    const others = tags.filter(t => t !== 'fav');
    const showGridTags = browserItems.classList.contains('grid-view') && browserItems.classList.contains('photo-mode');
    currentBrowserItems.forEach((item, index) => {
        if (!match(item)) return;
        item.tags = others.length ? others : undefined;
        const row = browserItems.querySelector(`[data-item-index="${index}"]`);
        if (!row || !showGridTags || row.classList.contains('folder')) return;
        row.querySelector('.item-tags')?.remove();
        const html = browserTagsHtml(item.tags);
        row.classList.toggle('has-tags', !!html);
        if (html) row.querySelector('.item-info')?.insertAdjacentHTML('beforeend', html);
    });
}

async function saveFileTags() {
    if (!currentInfoUri) return;
    try {
        const res = await fetch('/api/file-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: currentInfoUri, tags: currentFileTags })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
        showBrowserFavHeart(currentInfoUri, currentFileTags.includes('fav'));
        const uri = currentInfoUri;
        showBrowserTags(item => item.uri === uri, currentFileTags);
    } catch (err) {
        console.error('Failed to save tags:', err);
        showToast('Failed to save tags: ' + err.message, 'error', 4000);
    }
}

// Fill the Album Artist field from the Artist field (highlighted, for the user to Save)
function copyArtistToAlbumArtist(btn) {
    const artistInput = document.querySelector('.metadata-edit-input[data-field="artist"]');
    const input = btn.closest('.metadata-editable-cell').querySelector('.metadata-edit-input');
    if (!artistInput || !input) return;
    input.value = artistInput.value;
    input.classList.add('metadata-suggested');
    input.focus();
}

async function copyTagToFolderAll(field, btn) {
    const cell = btn.closest('.metadata-editable-cell');
    const input = cell.querySelector('.metadata-edit-input');
    const value = input.value.trim();
    if (!value || !currentInfoUri) return;

    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = '...';

    try {
        const res = await fetch('/api/local/write-tags-to-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uri: currentInfoUri, field, value })
        });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
        const { updated, failed = [] } = await res.json();
        btn.textContent = 'Done!';
        btn.style.color = '#4ade80';
        showToast(`${field} copied to ${updated} track${updated !== 1 ? 's' : ''} in folder`, 'success', 3000);
        if (failed.length) showToast(`Couldn't update ${failed.length} file${failed.length !== 1 ? 's' : ''}: ${failed.join(', ')}`);
        setTimeout(() => { btn.textContent = origText; btn.style.color = ''; btn.disabled = false; }, 2000);
    } catch (err) {
        btn.textContent = origText;
        btn.disabled = false;
        showToast(`Copy failed: ${err.message}`);
    }
}

/**
 * Synchronously checks if a track's folder structure (Artist/Album/Track)
 * conflicts with its Media Server metadata. Returns true if so.
 */
function detectFolderMismatch(item) {
    const r = getFolderMismatchReasons(item);
    return r.artist || r.album;
}

/**
 * Says which of Artist / Album is making a track conflict with its folder path. The
 * folder artist is accepted if it matches either the Artist or the Album Artist.
 * Shared by the red info icon and the highlighting in the File Information modal.
 */
function getFolderMismatchReasons(item) {
    const none = { artist: false, album: false };
    if (!item || !item.uri) return none;
    // Only meaningful for audio files
    const isAudio = !(item.class && (item.class.includes('imageItem') || item.class.includes('videoItem') || item.class.includes('container')));
    if (!isAudio) return none;

    try {
        const uriPath = decodeURIComponent(new URL(item.uri).pathname);
        const cleanPath = uriPath.replace(/^\/local-files\//, '').replace(/^\//, '');
        const parts = cleanPath.split('/').filter(p => p);
        if (parts.length < 3) return none;

        const folderArtist = parts[parts.length - 3];
        const folderAlbum = parts[parts.length - 2];

        const norm = (v) => (v || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

        const normFolderArtist = norm(folderArtist);
        const artistMismatch = normFolderArtist
            && (item.artist || item.albumArtist)
            && normFolderArtist !== norm(item.artist)
            && normFolderArtist !== norm(item.albumArtist);
        const albumMismatch = item.album && norm(folderAlbum) && norm(folderAlbum) !== norm(item.album);

        return { artist: !!artistMismatch, album: !!albumMismatch };
    } catch (e) {
        return none;
    }
}

function showFileInfoFromBrowser(index) {
    const item = currentBrowserItems[index];
    if (item) {
        openFileInfoModal(item);
    }
}

function showFileInfoFromPlaylist(id) {
    const item = currentPlaylistItems.find(i => i.id == id);
    if (item) {
        openFileInfoModal(item);
    }
}

// Slideshow class is in slideshow.js

function retryAlbumArt() {
    const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);
    if (!currentTrack) return;

    document.getElementById('art-search-album-artist').value = currentTrack.albumArtist || '';
    document.getElementById('art-search-artist').value = currentTrack.artist || '';
    document.getElementById('art-search-album').value = currentTrack.album || '';
    document.getElementById('art-search-modal').dataset.uri = currentTrack.uri || '';
    document.getElementById('art-search-results').style.display = 'none';
    document.getElementById('art-search-results-list').innerHTML = '';
    document.getElementById('art-search-modal').style.display = 'flex';
    document.getElementById('art-search-album-artist').focus();
}

function closeArtSearchModal() {
    document.getElementById('art-search-modal').style.display = 'none';
    document.getElementById('art-search-results').style.display = 'none';
    document.getElementById('art-search-results-list').innerHTML = '';
}

async function submitArtSearch() {
    const albumArtist = document.getElementById('art-search-album-artist').value.trim();
    const artist = document.getElementById('art-search-artist').value.trim();
    const album = document.getElementById('art-search-album').value.trim();
    const uri = document.getElementById('art-search-modal').dataset.uri || '';

    const btn = document.getElementById('btn-art-search-submit');
    const resultsList = document.getElementById('art-search-results-list');
    const resultsPanel = document.getElementById('art-search-results');

    if (btn) btn.disabled = true;
    resultsList.innerHTML = '';
    resultsPanel.style.display = 'block';

    const loadingEl = document.createElement('div');
    loadingEl.style.cssText = 'padding:1rem;text-align:center;opacity:0.6;';
    loadingEl.textContent = 'Searching Discogs…';
    resultsList.appendChild(loadingEl);

    try {
        const params = new URLSearchParams();
        if (albumArtist) params.set('albumArtist', albumArtist);
        if (artist) params.set('artist', artist);
        if (album) params.set('album', album);
        if (uri) params.set('uri', uri);

        const res = await fetch(`/api/art/candidates?${params}`);
        resultsList.innerHTML = '';

        if (!res.ok) {
            resultsList.innerHTML = '<div style="padding:1rem;opacity:0.6;">Search failed.</div>';
            return;
        }

        const data = await res.json();
        if (!data.candidates || data.candidates.length === 0) {
            resultsList.innerHTML = '<div style="padding:1rem;opacity:0.6;">No results found.</div>';
            return;
        }

        for (const candidate of data.candidates) {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:0.75rem;align-items:center;cursor:pointer;padding:0.5rem;border-radius:6px;transition:background 0.15s;';
            row.onmouseenter = () => row.style.background = 'var(--card-hover, rgba(255,255,255,0.07))';
            row.onmouseleave = () => row.style.background = '';

            const img = document.createElement('img');
            img.src = mediaUrl(candidate.thumb);
            img.style.cssText = 'width:56px;height:56px;object-fit:cover;border-radius:4px;flex-shrink:0;background:var(--card-bg);';
            img.onerror = () => { img.style.display = 'none'; };

            const info = document.createElement('div');
            info.style.cssText = 'min-width:0;flex:1;';
            const title = document.createElement('div');
            title.style.cssText = 'font-size:0.9rem;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            title.textContent = candidate.title;
            const sub = document.createElement('div');
            sub.style.cssText = 'font-size:0.75rem;opacity:0.55;margin-top:2px;';
            sub.textContent = [candidate.year, candidate.format].filter(Boolean).join(' · ');
            info.appendChild(title);
            info.appendChild(sub);

            row.appendChild(img);
            row.appendChild(info);

            const coverUrl = candidate.coverImage;
            row.onclick = () => selectArtCandidate(coverUrl, artist, album, uri);
            resultsList.appendChild(row);
        }
    } catch (e) {
        resultsList.innerHTML = '<div style="padding:1rem;opacity:0.6;">Search failed.</div>';
        console.warn('[ART] Candidates search failed:', e);
    } finally {
        if (btn) btn.disabled = false;
    }
}

// Art was just saved as a local album folder's cover ({ url, folderPath } from the server):
// drop now-redundant per-track picks for that album and refresh any folder-browser tiles
// still showing the old cover.
function applyFolderArtSaved(trackUri, { url, folderPath }) {
    const folderPrefix = trackUri.slice(0, trackUri.lastIndexOf('/') + 1);
    for (const key of [...artworkOverrides.keys()]) {
        if (key.startsWith(folderPrefix) && !key.slice(folderPrefix.length).includes('/')) artworkOverrides.delete(key);
    }
    localStorage.setItem('artworkOverrides', JSON.stringify([...artworkOverrides]));

    const folderArtPath = (src) => {
        try {
            let u = new URL(src, window.location.href);
            if (u.pathname === '/api/media-proxy') u = new URL(u.searchParams.get('url'));
            return u.pathname === '/api/art/folder' ? u.searchParams.get('path') : null;
        } catch (e) { return null; }
    };
    document.querySelectorAll('img[data-thumb-url]').forEach(img => {
        if (folderArtPath(img.getAttribute('src')) !== folderPath) return;
        img.src = url;
        img.dataset.thumbUrl = url;
        img.style.removeProperty('display');
        if (img.nextElementSibling?.classList.contains('folder-art-fallback')) img.nextElementSibling.style.display = 'none';
        img.parentElement.classList.add('has-thumb');
    });
}

async function selectArtCandidate(coverUrl, artist, album, uri) {
    const currentTrack = currentPlaylistItems.find(item => item.id == currentTrackId);
    const trackUri = uri || currentTrack?.uri || '';
    const trackArtist = artist || currentTrack?.artist || '';
    const trackAlbum = album || currentTrack?.album || '';

    closeArtSearchModal();

    try {
        const res = await fetch('/api/art/cache-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ artist: trackArtist, album: trackAlbum, coverUrl, uri: trackUri })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        currentArtworkUrl = data.url;
        const query = `${trackArtist} ${trackAlbum}`.trim();
        currentArtworkQuery = query;
        failedArtworkQueries.delete(query);
        if (data.folder) {
            // Saved as the album folder's cover — no per-track override needed
            applyFolderArtSaved(trackUri, data);
        } else if (trackUri) {
            artworkOverrides.set(trackUri, data.url);
            localStorage.setItem('artworkOverrides', JSON.stringify([...artworkOverrides]));
        }
        showPlayerArt(data.url);
        if (slideshow && slideshow.isActive && slideshow.mode === 'nowPlaying') {
            slideshow.next();
        }
    } catch (e) {
        console.warn('[ART] Select candidate failed:', e);
        showToast('Failed to save artwork', 'error', 3000);
    }
}

// Slideshow music bar: play/pause toggle
function toggleSlideshowPlayback(event) {
    if (event) { event.stopPropagation(); event.preventDefault(); }
    if (currentTransportState === 'Playing') {
        transportAction('pause');
    } else {
        transportAction('play');
    }
}


function manualStartSlideshow() {
    if (slideshow) slideshow.start();
}

async function startPhotoSlideshow(u, t, d, l, fid, ft) {
    if (slideshow) {
        // The thumbnail already showing for this photo stands in while the full-size one loads
        const tile = browserItems.querySelector(`[data-item-index="${currentBrowserItems.findIndex(i => i.uri === u)}"] .item-icon img`);
        slideshow.placeholder = tile?.complete && tile.naturalWidth ? { url: u, src: tile.currentSrc || tile.src } : null;
        // Find current images to allow navigation
        const images = slideshowItems(currentBrowserItems.filter(item => isImageItem(item)), currentFolderVideos);
        if (images.length > 0) {
            // A Live Photo tapped with videos on starts on its video, which stands in for it
            const index = images.findIndex(img => img.uri === u || img.livePhotoUri === u);
            if (index !== -1) {
                // slideshow.start calls slideshow.next() which increments the index.
                // To start at index, we must pass index - 1.
                slideshow.start(images, index - 1);
                return;
            }
        }
        await slideshow.startPhoto(u, t, d, l, fid, ft);
    }
}

function startMusicSlideshow() {
    if (currentArtworkUrl && slideshow) {
        slideshow.mode = 'nowPlaying';
        localStorage.setItem('screensaverMode', 'nowPlaying');
        slideshow.updateModeUI();
        slideshow.start();
    } else {
        showToast('No artwork available', 'info', 2000);
    }
}

async function goToScreensaverFolder() {
    if (slideshow) await slideshow.gotoFolder();
}




function fmtBytes(bytes) {
    if (bytes === null || bytes === undefined) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function loadLocalStats() {
    const el = document.getElementById('local-stats-content');
    if (!el) return;
    try {
        const res = await fetch('/api/local-stats');
        if (!res.ok) throw new Error('Failed');
        const { music, photos, videos, freeBytes } = await res.json();
        el.innerHTML = `
            <span class="local-stats-label">Tracks</span>
            <span class="local-stats-value">${music.count.toLocaleString()}</span>
            <span class="local-stats-label">Music size</span>
            <span class="local-stats-value">${fmtBytes(music.bytes)}</span>
            <hr class="local-stats-divider">
            <span class="local-stats-label">Photos</span>
            <span class="local-stats-value">${photos.count.toLocaleString()}</span>
            <span class="local-stats-label">Photos size</span>
            <span class="local-stats-value">${fmtBytes(photos.bytes)}</span>
            <hr class="local-stats-divider">
            <span class="local-stats-label">Videos</span>
            <span class="local-stats-value">${videos.count.toLocaleString()}</span>
            <span class="local-stats-label">Videos size</span>
            <span class="local-stats-value">${fmtBytes(videos.bytes)}</span>
            <hr class="local-stats-divider">
            <span class="local-stats-label">Free disk space</span>
            <span class="local-stats-value">${fmtBytes(freeBytes)}</span>
        `;
    } catch (e) {
        el.innerHTML = '<span class="settings-hint">Could not load stats.</span>';
    }
}

async function saveGeneralSettings() {
    const nameInput = document.getElementById('device-name-input');
    if (!nameInput) return;
    const deviceName = nameInput.value.trim();
    if (!deviceName) return;
    try {
        const response = await fetch('/api/settings/general', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceName })
        });
        if (response.ok) {
            const renamed = deviceName !== currentDeviceName;
            currentDeviceName = deviceName;
            updateUIWithDeviceName();
            // The server button shows the media library's name, which follows the device name
            await fetchDevices();
            if (renamed) loadHttpsInfo(); // the .local address follows the name
            showToast('Settings saved', 'success', 2000);
        }
    } catch (err) {
        console.error('Failed to save general settings:', err);
        showToast('Failed to save settings');
    }
}

// The server also listens on HTTPS (needed for the microphone); Settings lists its addresses.
let httpsInfo = null;

async function loadHttpsInfo() {
    try {
        httpsInfo = await (await fetch('/api/https/info')).json();
    } catch (err) {
        console.error('Failed to fetch HTTPS info:', err);
    }
    renderHttpsSettings();
    loadHttpPort();
}

// The HTTP and HTTPS ports, and why either couldn't be opened if it couldn't
async function loadHttpPort() {
    try {
        const info = await (await fetch('/api/settings/port')).json();
        document.getElementById('http-port-input').value = info.httpPort;
        document.getElementById('https-port-input').value = info.httpsPort;
        const problems = [info.httpError, info.httpsError].filter(Boolean);
        const error = document.getElementById('port-error');
        error.textContent = problems.length ? `${problems.join('. ')}. Choose another port.` : '';
        error.style.display = problems.length ? '' : 'none';
    } catch (err) {
        console.error('Failed to fetch the ports:', err);
    }
}

// Saves new ports; the server checks they're free, then restarts on them. The page reloads, or
// moves to its new address when its own port is the one that changed.
async function savePorts() {
    const httpPort = Number(document.getElementById('http-port-input').value);
    const httpsPort = Number(document.getElementById('https-port-input').value);
    try {
        const before = await (await fetch('/api/updates/check', { cache: 'no-store' })).json().catch(() => ({}));
        const res = await fetch('/api/settings/port', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ httpPort, httpsPort })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (!data.restart) return showToast('Ports saved', 'success', 2000);
        showToast(`Restarting on ports ${httpPort} and ${httpsPort}...`, 'info', 10000);

        const secure = window.location.protocol === 'https:';
        const newPort = secure ? httpsPort : httpPort;
        const url = new URL(window.location.href);
        url.port = newPort === (secure ? 443 : 80) ? '' : String(newPort);
        const moving = url.origin !== window.location.origin;
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
            await new Promise(r => setTimeout(r, 1500));
            try {
                if (moving) {
                    // Another origin can't be read, but an answer at all means it's up
                    await fetch(`${url.origin}/api/updates/check`, { mode: 'no-cors', cache: 'no-store' });
                    window.location.href = url.href;
                    return;
                }
                const info = await (await fetch('/api/updates/check', { cache: 'no-store' })).json();
                if (info.bootId && info.bootId !== before.bootId) return window.location.reload();
            } catch { /* still restarting */ }
        }
        showToast('The server did not come back after restarting: check logs/server.log', 'error', 8000);
    } catch (err) {
        showToast(`Couldn't change the ports: ${err.message}`, 'error', 6000);
    }
}

// This page's address over HTTPS, or null if the server isn't running HTTPS.
function secureAppUrl() {
    if (!httpsInfo?.available) return null;
    const port = httpsInfo.httpsPort === 443 ? '' : `:${httpsInfo.httpsPort}`;
    return `https://${window.location.hostname}${port}${window.location.pathname}`;
}

function renderHttpsSettings() {
    const el = document.getElementById('https-urls');
    if (!el) return;
    // Windows gets a one-click trust script instead of the certificate import wizard.
    const isWindows = /Windows/i.test(navigator.userAgent);
    for (const id of ['https-trust-windows', 'https-trust-windows-hint']) {
        const node = document.getElementById(id);
        if (node) node.style.display = isWindows && httpsInfo?.available ? '' : 'none';
    }
    // iPhone / iPad get a configuration profile. iPadOS Safari claims to be a Mac, hence the touch check.
    const ua = navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const isSafari = !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
    for (const id of ['https-trust-ios', 'https-trust-ios-hint']) {
        const node = document.getElementById(id);
        if (node) node.style.display = isIos && httpsInfo?.available ? '' : 'none';
    }
    // Macs install the same profile, from System Settings.
    const isMac = /Macintosh/.test(ua) && !isIos;
    for (const id of ['https-trust-mac', 'https-trust-mac-hint']) {
        const node = document.getElementById(id);
        if (node) node.style.display = isMac && httpsInfo?.available ? '' : 'none';
    }
    const safariNote = document.getElementById('https-trust-ios-safari');
    if (safariNote) safariNote.style.display = isSafari ? 'none' : '';
    // The certificate's name, as devices list it (server.js names it after the server)
    if (currentDeviceName) {
        document.querySelectorAll('.https-ca-name').forEach(node => { node.textContent = `AMMUI Local CA (${currentDeviceName})`; });
    }
    if (!httpsInfo?.available) {
        el.textContent = "HTTPS isn't running - check the server log.";
        return;
    }
    const status = window.location.protocol === 'https:'
        ? '<p class="settings-hint">This page is using HTTPS.</p>'
        : '';
    el.innerHTML = status + httpsInfo.urls
        .map(u => `<div><a href="${escapeHtml(u)}">${escapeHtml(u)}</a></div>`)
        .join('');
}

async function fetchGeneralSettings() {
    try {
        const response = await fetch('/api/settings/general');
        const data = await response.json();
        if (data.deviceName) {
            currentDeviceName = data.deviceName;
            const nameInput = document.getElementById('device-name-input');
            if (nameInput) nameInput.value = data.deviceName;
            updateUIWithDeviceName();
        }
        applySlideshowSettings(data);
        applySupermarketSetting(data);
        fillSpeechVoices();
    } catch (err) {
        console.error('Failed to fetch general settings:', err);
    }
}

function applySupermarketSetting({ supermarket = '', supermarkets = [], shoppingEmail = '' }) {
    const emailInput = document.getElementById('shopping-email-input');
    if (emailInput) emailInput.value = shoppingEmail;
    const select = document.getElementById('supermarket-select');
    if (!select) return;
    select.innerHTML = '<option value="">Any</option>' + supermarkets
        .map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
    select.value = supermarket;
}

async function saveSupermarket() {
    const supermarket = document.getElementById('supermarket-select').value;
    try {
        const response = await fetch('/api/settings/general', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ supermarket })
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        refreshShoppingPictures();
        showToast('Settings saved', 'success', 2000);
    } catch (err) {
        console.error('Failed to save the supermarket:', err);
        showToast('Failed to save settings');
    }
}

async function saveShoppingEmail() {
    const input = document.getElementById('shopping-email-input');
    try {
        const response = await fetch('/api/settings/general', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shoppingEmail: input.value.trim() })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        showToast('Settings saved', 'success', 2000);
    } catch (err) {
        console.error('Failed to save the shopping list email address:', err);
        showToast(`Failed to save: ${err.message}`);
    }
}

function applySlideshowSettings({ slideshowIdleSeconds, slideshowPhotoSeconds, slideshowVideos, slideshowSky, slideshowTicker }) {
    renderSlideshowFolders();
    document.getElementById('slideshow-idle-input').value = slideshowIdleSeconds;
    document.getElementById('slideshow-photo-input').value = slideshowPhotoSeconds;
    if (slideshowVideos) {
        document.getElementById('slideshow-videos-input').checked = slideshowVideos.enabled;
        document.getElementById('slideshow-video-seconds-input').value = slideshowVideos.maxSeconds;
        document.getElementById('slideshow-video-sound-input').checked = slideshowVideos.sound;
        if (slideshow) slideshow.setVideoOptions(slideshowVideos);
    }
    if (slideshowSky) {
        document.getElementById('slideshow-sky-sunset-input').value = slideshowSky.afterSunsetMinutes ?? 0;
        document.getElementById('slideshow-sky-facing-input').value = Math.round(slideshowSky.facing / 45) % 8 * 45;
        document.getElementById('slideshow-sky-lat-input').value = slideshowSky.lat ?? '';
        document.getElementById('slideshow-sky-lon-input').value = slideshowSky.lon ?? '';
        if (slideshow) slideshow.setSkyOptions(slideshowSky);
    }
    if (slideshowTicker) {
        document.getElementById('slideshow-ticker-input').checked = slideshowTicker.enabled;
        document.getElementById('slideshow-ticker-feeds-input').value = (slideshowTicker.feeds || []).join('\n');
        if (slideshow) slideshow.setTickerOptions(slideshowTicker);
    }
    if (slideshow) slideshow.setTimings(slideshowIdleSeconds, slideshowPhotoSeconds);
}

async function saveSlideshowSettings() {
    const idle = Number(document.getElementById('slideshow-idle-input').value);
    const photo = Number(document.getElementById('slideshow-photo-input').value);
    const videoSeconds = Number(document.getElementById('slideshow-video-seconds-input').value);
    const afterSunset = Number(document.getElementById('slideshow-sky-sunset-input').value);
    if (!(idle >= 0) || !(photo >= 0) || !(videoSeconds >= 0) || !(afterSunset >= 0)) return;
    const sky = {
        afterSunsetMinutes: afterSunset,
        facing: Number(document.getElementById('slideshow-sky-facing-input').value)
    };
    // The location is saved once both halves of it are filled in (or both cleared)
    const lat = document.getElementById('slideshow-sky-lat-input').value.trim();
    const lon = document.getElementById('slideshow-sky-lon-input').value.trim();
    if (!lat === !lon) Object.assign(sky, { lat: lat ? Number(lat) : null, lon: lon ? Number(lon) : null });
    try {
        const response = await fetch('/api/settings/general', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                slideshowIdleSeconds: idle, slideshowPhotoSeconds: photo,
                slideshowVideos: {
                    enabled: document.getElementById('slideshow-videos-input').checked,
                    maxSeconds: videoSeconds,
                    sound: document.getElementById('slideshow-video-sound-input').checked
                },
                slideshowSky: sky,
                slideshowTicker: {
                    enabled: document.getElementById('slideshow-ticker-input').checked,
                    feeds: document.getElementById('slideshow-ticker-feeds-input').value.split(/\r?\n/).map(f => f.trim()).filter(Boolean)
                }
            })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        // Show the values the server kept (it clamps them to a sensible range)
        applySlideshowSettings(await (await fetch('/api/settings/general')).json());
        showToast('Settings saved', 'success', 2000);
    } catch (err) {
        console.error('Failed to save slideshow settings:', err);
        showToast(`Failed to save settings: ${err.message}`);
    }
}

function updateUIWithDeviceName() {
    const label = document.getElementById('device-name-label');
    if (label) label.textContent = currentDeviceName;
    const title = document.getElementById('device-name-title');
    if (title) {
        title.textContent = currentDeviceName;
        title.title = currentDeviceName;
    }
    const logoBtn = document.getElementById('btn-logo-menu');
    if (logoBtn) logoBtn.title = currentDeviceName;
    document.title = `${currentDeviceName}`;
}

async function fetchS3Settings() {
    try {
        const response = await fetch('/api/settings/s3');
        if (!response.ok) throw new Error('Failed to fetch S3 settings');
        const data = await response.json();
        const enabled = document.getElementById('s3-enabled');
        const endpoint = document.getElementById('s3-endpoint');
        const region = document.getElementById('s3-region');
        const bucket = document.getElementById('s3-bucket');
        const accessKey = document.getElementById('s3-access-key');
        const secretKey = document.getElementById('s3-secret-key');
        if (enabled) enabled.checked = !!data.enabled;
        const time = document.getElementById('s3-time');
        if (time) time.value = data.time || '03:00';
        if (endpoint) endpoint.value = data.endpoint || '';
        if (region) region.value = data.region || 'auto';
        if (bucket) bucket.value = data.bucket || '';
        if (accessKey) accessKey.value = data.accessKeyId || '';
        if (secretKey) secretKey.value = data.secretAccessKey || '';
        const mirror = document.getElementById('s3-mirror');
        const mirrorMax = document.getElementById('s3-mirror-max');
        if (mirror) mirror.checked = !!data.mirror;
        if (mirrorMax) mirrorMax.value = data.mirrorMaxDeletePercent || 10;
        const folder = document.getElementById('s3-folder');
        if (folder) folder.value = folder.dataset.saved = data.folder || '';
        applyS3VerifiedUi(!!data.verified);
        setS3TestResult(data.verified ? 'Connection tested.' : '', 'ok');
        updateS3Status(); // Fetch status once to initialize UI, but don't poll until modal is opened
    } catch (err) {
        console.error('Failed to fetch S3 settings:', err);
    }
}

async function saveS3Settings() {
    const enabled = document.getElementById('s3-enabled')?.checked;
    const endpoint = document.getElementById('s3-endpoint')?.value.trim();
    const region = document.getElementById('s3-region')?.value.trim();
    const bucket = document.getElementById('s3-bucket')?.value.trim();
    const accessKeyId = document.getElementById('s3-access-key')?.value.trim();
    const secretAccessKey = document.getElementById('s3-secret-key')?.value.trim();
    const mirror = !!document.getElementById('s3-mirror')?.checked;
    const mirrorPercent = parseInt(document.getElementById('s3-mirror-max')?.value, 10);
    const mirrorMaxDeletePercent = mirrorPercent >= 1 && mirrorPercent <= 100 ? mirrorPercent : 10;
    const time = document.getElementById('s3-time')?.value || '03:00';
    const settings = { enabled, time, endpoint, region, bucket, accessKeyId, secretAccessKey, mirror, mirrorMaxDeletePercent };
    // Clicking Test right after editing a field fires this first (on blur); the test waits for it
    s3SavePromise = (async () => {
        try {
            const response = await fetch('/api/settings/s3', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(settings)
            });
            if (response.ok) {
                const data = await response.json();
                if (!data.verified && s3Verified) setS3TestResult('Details changed. Test the connection again.', 'error');
                applyS3VerifiedUi(!!data.verified);
                showToast('S3 settings saved', 'success', 2000);
            }
        } catch (err) {
            console.error('Failed to save S3 settings:', err);
            showToast('Failed to save S3 settings');
        }
    })();
    return s3SavePromise;
}

let s3SavePromise = null;
let s3Verified = false;
let s3FoldersLoaded = false;

// Backup and Restore only appear once the connection details have passed a test
function applyS3VerifiedUi(verified) {
    const actions = document.getElementById('s3-actions');
    if (actions) actions.style.display = verified ? 'block' : 'none';
    if (verified && !s3FoldersLoaded) loadS3RestoreFolders();
    if (!verified) s3FoldersLoaded = false;
    s3Verified = verified;
}

function setS3TestResult(message, kind) {
    const el = document.getElementById('s3-test-result');
    if (!el) return;
    el.textContent = message;
    el.className = `s3-test-result ${message ? kind : ''}`;
}

async function testS3Connection() {
    const btn = document.getElementById('btn-s3-test');
    if (btn) btn.classList.add('disabled');
    setS3TestResult('Testing...', 'pending');
    try {
        if (s3SavePromise) await s3SavePromise;
        const body = {
            endpoint: document.getElementById('s3-endpoint')?.value.trim(),
            region: document.getElementById('s3-region')?.value.trim(),
            bucket: document.getElementById('s3-bucket')?.value.trim(),
            accessKeyId: document.getElementById('s3-access-key')?.value.trim(),
            secretAccessKey: document.getElementById('s3-secret-key')?.value.trim()
        };
        const response = await fetch('/api/sync/s3/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const result = await response.json();
        setS3TestResult(result.message, result.ok ? (result.canWrite && result.canDelete ? 'ok' : 'warn') : 'error');
        s3FoldersLoaded = false; // the bucket may have changed
        applyS3VerifiedUi(!!result.ok);
    } catch (err) {
        console.error('S3 connection test error:', err);
        setS3TestResult(`Test failed: ${err.message}`, 'error');
    } finally {
        if (btn) btn.classList.remove('disabled');
    }
}

let s3StatusInterval = null;

function startS3StatusPolling() {
    if (s3StatusInterval) return;
    updateS3Status();
    s3StatusInterval = setInterval(updateS3Status, 2000);
}

function stopS3StatusPolling() {
    if (s3StatusInterval) {
        clearInterval(s3StatusInterval);
        s3StatusInterval = null;
    }
}

async function updateS3Status() {
    try {
        const response = await fetch('/api/sync/s3/status');
        const status = await response.json();
        const stateEl = document.getElementById('s3-sync-state');
        const progressRow = document.getElementById('s3-sync-progress-row');
        const countEl = document.getElementById('s3-sync-count');
        const percentEl = document.getElementById('s3-sync-percent');
        const barEl = document.getElementById('s3-sync-bar');
        const fileEl = document.getElementById('s3-sync-file');
        const lastSyncEl = document.getElementById('s3-last-sync');
        const buttons = ['btn-s3-sync-now', 'btn-s3-restore-start', 'btn-s3-test']
            .map(id => document.getElementById(id)).filter(Boolean);
        // Cancel: there while a backup or restore runs, greyed once pressed
        const cancelBtn = document.getElementById('btn-s3-cancel');
        if (cancelBtn) {
            cancelBtn.style.display = status.running && !status.restarting ? '' : 'none';
            cancelBtn.classList.toggle('disabled', !!status.cancelling);
            cancelBtn.textContent = status.cancelling ? 'Cancelling...' : 'Cancel';
        }
        // Restarted after restoring data: reload, so the page shows what was restored
        if (s3RestartBootId && status.bootId !== s3RestartBootId) {
            location.reload();
            return;
        }
        if (status.restarting) s3RestartBootId = status.bootId;
        if (stateEl) {
            if (status.restarting) {
                stateEl.textContent = 'Restarting...';
                stateEl.style.color = 'var(--primary)';
                if (progressRow) progressRow.style.display = 'none';
                buttons.forEach(b => b.classList.add('disabled'));
            } else if (status.running) {
                stateEl.textContent = status.cancelling ? 'Cancelling...'
                    : { restore: 'Restoring...', move: 'Moving the backup...' }[status.mode] || 'Backing up...';
                stateEl.style.color = 'var(--primary)';
                if (progressRow) progressRow.style.display = 'block';
                buttons.forEach(b => b.classList.add('disabled'));
            } else if (status.cancelled) {
                stateEl.textContent = { restore: 'Restore cancelled', move: 'Move cancelled' }[status.mode] || 'Backup cancelled';
                stateEl.style.color = 'var(--text-muted)';
                if (progressRow) progressRow.style.display = 'none';
                buttons.forEach(b => b.classList.remove('disabled'));
                updateS3RestoreButton(); // only with something ticked
            } else if (status.lastError) {
                stateEl.textContent = 'Error';
                stateEl.style.color = 'var(--accent)';
                if (progressRow) progressRow.style.display = 'none';
                buttons.forEach(b => b.classList.remove('disabled'));
                updateS3RestoreButton(); // only with something ticked
            } else {
                stateEl.textContent = 'Idle';
                stateEl.style.color = 'var(--text-muted)';
                if (progressRow) progressRow.style.display = 'none';
                buttons.forEach(b => b.classList.remove('disabled'));
                updateS3RestoreButton(); // only with something ticked
            }
        }
        if (status.running && status.totalCount > 0) {
            const percent = Math.round((status.syncedCount / status.totalCount) * 100);
            if (countEl) countEl.textContent = `${status.syncedCount}/${status.totalCount} files`;
            if (percentEl) percentEl.textContent = `${percent}%`;
            if (barEl) barEl.style.width = `${percent}%`;
            if (fileEl) fileEl.textContent = status.currentFile;
        }
        if (lastSyncEl) {
            const parts = [];
            if (status.lastSync) parts.push(`Last sync: ${new Date(status.lastSync).toLocaleTimeString()}`);
            if (status.lastRestore) parts.push(`Last restore: ${new Date(status.lastRestore).toLocaleTimeString()}`);
            lastSyncEl.textContent = parts.join(' · ');
        }
    } catch (err) {
        console.error('Failed to update S3 status:', err);
    }
}

function openS3SyncLogModal() {
    const modal = document.getElementById('s3-sync-log-modal');
    if (modal) modal.style.display = 'flex';
    loadS3SyncLog();
}

function closeS3SyncLogModal() {
    const modal = document.getElementById('s3-sync-log-modal');
    if (modal) modal.style.display = 'none';
}

async function loadS3SyncLog() {
    const contentEl = document.getElementById('s3-sync-log-content');
    if (!contentEl) return;
    contentEl.textContent = 'Loading...';
    try {
        const response = await fetch('/api/sync/s3/log');
        const data = await response.json();
        if (!data.exists || !data.log) {
            contentEl.textContent = 'No sync has been run yet.';
        } else {
            contentEl.textContent = data.log;
            contentEl.scrollTop = contentEl.scrollHeight;
        }
    } catch (err) {
        console.error('Failed to load S3 sync log:', err);
        contentEl.textContent = 'Failed to load sync log.';
    }
}

async function triggerS3Sync() {
    const btn = document.getElementById('btn-s3-sync-now');
    if (btn) btn.classList.add('disabled');
    try {
        const response = await fetch('/api/sync/s3/start', { method: 'POST' });
        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || 'Failed to start sync');
        }
        showToast('Backup started', 'success', 2000);
        await updateS3Status();
    } catch (err) {
        console.error('S3 sync error:', err);
        showToast(`Sync Error: ${err.message}`);
        if (btn) btn.classList.remove('disabled');
    }
}

// Settings > Backup's folder. Changed, the backup already in the old folder can be moved along
// (copied within the bucket, so nothing is uploaded again); otherwise the next backup starts
// afresh in the new folder, uploading everything again.
async function changeS3Folder() {
    const input = document.getElementById('s3-folder');
    if (!input) return;
    const folder = input.value.trim();
    const current = input.dataset.saved || '';
    if (!folder || folder === current) {
        input.value = current;
        return;
    }
    // Which folders the bucket has, to know whether there's a backup to move and the new one is free
    let folders = null;
    try {
        const response = await fetch('/api/sync/s3/folders');
        if (response.ok) folders = (await response.json()).folders;
    } catch { }
    let move = false;
    if (folders?.includes(folder)) {
        if (!confirm(`"${folder}" already has a backup in it, perhaps another server's.\n\n` +
            `Back up into it anyway? The two would mix, and the backup in "${current}" stays where it is.`)) {
            input.value = current;
            return;
        }
    } else if (!folders || folders.includes(current)) {
        if (confirm(`Move the backup from "${current}" to "${folder}"?\n\nIt's copied within the bucket, so nothing ` +
            `is uploaded again, then removed from "${current}".\n\nOK moves it. Cancel gives the choice of starting ` +
            `afresh in "${folder}" instead.`)) {
            move = true;
        } else if (!confirm(`Back up into "${folder}" without moving the old backup?\n\nThe next backup uploads ` +
            `everything again, and the old backup stays in "${current}" until you delete it.`)) {
            input.value = current;
            return;
        }
    }
    try {
        const response = await fetch('/api/sync/s3/folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folder, move })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        input.value = input.dataset.saved = data.folder;
        showToast(move ? 'Moving the backup...' : 'Backup folder changed', 'success', 2500);
        await updateS3Status();
    } catch (err) {
        input.value = current;
        showToast(`Couldn't change the folder: ${err.message}`);
    }
}

// Stops the backup or restore going on; what's done so far stays done
async function cancelS3Sync() {
    const btn = document.getElementById('btn-s3-cancel');
    if (btn) btn.classList.add('disabled');
    try {
        const response = await fetch('/api/sync/s3/cancel', { method: 'POST' });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || `HTTP ${response.status}`);
        }
        await updateS3Status();
    } catch (err) {
        console.error('S3 cancel error:', err);
        showToast(`Couldn't cancel: ${err.message}`);
        if (btn) btn.classList.remove('disabled');
    }
}

async function loadS3RestoreFolders() {
    const select = document.getElementById('s3-restore-folder');
    const startBtn = document.getElementById('btn-s3-restore-start');
    if (!select) return;
    s3FoldersLoaded = true;
    select.innerHTML = '<option value="">Loading folders...</option>';
    select.disabled = true;
    startBtn?.classList.add('disabled');
    try {
        const response = await fetch('/api/sync/s3/folders');
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to list folders');
        select.innerHTML = '';
        if (data.folders.length === 0) {
            select.innerHTML = '<option value="">No folders found in the bucket</option>';
            return;
        }
        for (const folder of data.folders) {
            const opt = document.createElement('option');
            opt.value = folder;
            opt.textContent = folder;
            select.appendChild(opt);
        }
        select.disabled = false;
        loadS3RestoreOptions();
    } catch (err) {
        console.error('S3 folder list error:', err);
        select.innerHTML = '<option value="">Couldn\'t read the bucket</option>';
        s3FoldersLoaded = false;
        showToast(`Restore Error: ${err.message}`);
    }
}

// What a backup can bring back, ticked by default. Library folders are named as they are here.
const S3_MEDIA_LABELS = { music: 'Music', pictures: 'Photos', videos: 'Videos', '': 'Other files' };
const S3_DATA_GROUPS = [
    { id: 'meals', label: 'Calendar, meals and items', hint: 'Meals on the calendar, the meal plan, items, the shopping list, family and their games' },
    { id: 'inventory', label: 'Inventory', hint: 'Categories, items, their numbers, locations and pictures' },
    { id: 'tags', label: 'Tags and photos', hint: 'Tags, favourites, photo rotations and deleted photos' },
    { id: 'settings', label: 'Settings', hint: 'Integrations, smart home, mail, slideshow and the rest' },
    { id: 'history', label: 'Play history', hint: '' },
    { id: 'lookups', label: 'Saved lookups', hint: "Album art, lyrics and YouTube matches already found, so they aren't looked up again" },
];

async function loadS3RestoreOptions() {
    const folder = document.getElementById('s3-restore-folder')?.value;
    const el = document.getElementById('s3-restore-options');
    const startBtn = document.getElementById('btn-s3-restore-start');
    if (!el) return;
    startBtn?.classList.add('disabled');
    el.innerHTML = folder ? '<p class="settings-hint">Reading the backup...</p>' : '';
    if (!folder) return;
    try {
        const response = await fetch(`/api/sync/s3/backup?folder=${encodeURIComponent(folder)}`);
        const backup = await response.json();
        if (!response.ok) throw new Error(backup.error || 'Failed to read the backup');
        if (document.getElementById('s3-restore-folder')?.value !== folder) return; // another folder was picked since
        const tick = (kind, value, label, hint) => `
            <label class="settings-check">
                <input type="checkbox" data-kind="${kind}" value="${escapeAttr(value)}" checked onchange="updateS3RestoreButton()">
                <span>${escapeHtml(label)}${hint ? ` <span class="settings-hint">${escapeHtml(hint)}</span>` : ''}</span>
            </label>`;
        const media = backup.media.map(m => tick('media', m.section, S3_MEDIA_LABELS[m.section] ?? m.section,
            `${m.files.toLocaleString()} file${m.files === 1 ? '' : 's'}, ${fmtBytes(m.bytes)}`)).join('');
        const data = backup.data
            ? S3_DATA_GROUPS.filter(g => backup.data.groups.includes(g.id)).map(g => tick('data', g.id, g.label, g.hint)).join('')
            : '<p class="settings-hint">This backup has no data, only files. Back up that server again to include it.</p>';
        // Off by default: it changes this server's name, and two servers backing up into one folder clash
        const takeOver = !backup.data ? '' : `
            <h4>Afterwards</h4>
            <label class="settings-check">
                <input type="checkbox" id="s3-restore-take-over" onchange="updateS3RestoreButton()">
                <span>Carry on as that server, backing up into "${escapeHtml(folder)}"
                    <span class="settings-hint">For moving to a new machine: this server takes the old one's name.
                        Stop the old one backing up first, or the two will back up over each other.</span></span>
            </label>`;
        el.innerHTML = `
            <h4>Files</h4>${media || '<p class="settings-hint">No files in this backup.</p>'}
            <h4>Data${backup.data ? ` <span class="settings-hint">backed up ${escapeHtml(new Date(backup.data.backedUpAt).toLocaleString())}</span>` : ''}</h4>${data}${takeOver}`;
        updateS3RestoreButton();
    } catch (err) {
        console.error('S3 backup read error:', err);
        el.innerHTML = `<p class="settings-hint">Couldn't read the backup: ${escapeHtml(err.message)}</p>`;
    }
}

const s3RestoreChoices = kind => [...document.querySelectorAll(`#s3-restore-options input[data-kind="${kind}"]:checked`)].map(i => i.value);

const s3RestoreTakeOver = () => !!document.getElementById('s3-restore-take-over')?.checked;

function updateS3RestoreButton() {
    const any = s3RestoreChoices('media').length || s3RestoreChoices('data').length || s3RestoreTakeOver();
    document.getElementById('btn-s3-restore-start')?.classList.toggle('disabled', !any);
}

let s3RestartBootId = null; // the server's bootId while it restarts after a restore, to reload once it's back

async function startS3Restore() {
    const folder = document.getElementById('s3-restore-folder')?.value;
    const media = s3RestoreChoices('media');
    const data = s3RestoreChoices('data');
    const takeOver = s3RestoreTakeOver();
    if (!folder || (!media.length && !data.length && !takeOver)) return;
    const steps = [];
    if (media.length) steps.push(`download the files ticked from "${folder}" (files here with a different size are overwritten)`);
    if (data.length) steps.push(`replace this server's ${S3_DATA_GROUPS.filter(g => data.includes(g.id)).map(g => g.label.toLowerCase()).join(', ')} with the backup's`);
    if (takeOver) steps.push(`give this server the old one's name, so it carries on backing up into "${folder}"`);
    if (data.length || takeOver) steps.push('restart');
    if (!confirm(`This will ${steps.join(', and ')}. Go ahead?`)) return;
    try {
        const response = await fetch('/api/sync/s3/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folder, media, data, takeOver })
        });
        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || 'Failed to start restore');
        }
        showToast('Restore started', 'success', 2000);
        startS3StatusPolling();
        await updateS3Status();
    } catch (err) {
        console.error('S3 restore error:', err);
        showToast(`Restore Error: ${err.message}`);
    }
}




// Update functions
// The server checks GitHub daily; the page polls its cached answer to show the badges.
const UPDATE_POLL_INTERVAL = 15 * 60 * 1000;
let updateInfo = null;

async function checkForUpdates(refresh = false) {
    const statusText = document.getElementById('update-status-text');
    const checkBtn = document.getElementById('btn-update-check');
    if (refresh && statusText) statusText.textContent = 'Checking...';
    if (checkBtn) checkBtn.disabled = true;
    try {
        const res = await fetch(`/api/updates/check${refresh ? '?refresh=1' : ''}`);
        if (!res.ok) throw new Error('Check failed');
        updateInfo = await res.json();
    } catch (err) {
        console.error('Update check failed:', err);
        if (statusText) statusText.textContent = 'Check failed';
        return;
    } finally {
        if (checkBtn) checkBtn.disabled = false;
    }
    renderUpdateInfo();
}

function renderUpdateInfo() {
    const info = updateInfo;
    if (!info) return;
    const available = !!info.available;

    for (const id of ['update-badge-logo', 'update-badge-tab']) {
        const el = document.getElementById(id);
        if (el) el.style.display = available ? '' : 'none';
    }
    const menuItem = document.getElementById('btn-update-available');
    if (menuItem) menuItem.style.display = available ? '' : 'none';

    const updateBtn = document.getElementById('btn-update-now');
    if (updateBtn) updateBtn.disabled = !available || !info.supported || info.applying;

    const channelSelect = document.getElementById('update-channel-select');
    if (channelSelect) {
        channelSelect.value = info.channel || 'stable';
        channelSelect.disabled = !info.supported || info.applying;
    }

    const autoInput = document.getElementById('update-auto-input');
    if (autoInput) {
        autoInput.checked = info.autoUpdate !== false;
        autoInput.disabled = !info.supported;
    }

    const statusText = document.getElementById('update-status-text');
    if (statusText) {
        if (!info.supported) statusText.textContent = 'Updates are not available in the packaged .exe build';
        else if (info.applying) statusText.textContent = 'An update is in progress...';
        else if (info.error) statusText.textContent = `Check failed: ${info.error}`;
        else if (!info.checkedAt) statusText.textContent = 'Not checked yet';
        else if (info.switching) statusText.textContent = `Update to switch to ${info.channel === 'dev' ? 'Dev' : 'Stable'}`
            + (info.behind ? ` (${info.behind} new change${info.behind !== 1 ? 's' : ''})` : '');
        else if (available) statusText.textContent = `${info.behind} new change${info.behind !== 1 ? 's' : ''} available`;
        else statusText.textContent = `Up to date (checked ${new Date(info.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
    }

    const list = document.getElementById('update-commit-list');
    if (list) {
        const commits = available ? (info.commits || []) : [];
        list.style.display = commits.length ? '' : 'none';
        list.innerHTML = commits.map(c => `<li><code>${escapeHtml(c.hash)}</code>${escapeHtml(c.subject)}</li>`).join('')
            + (info.behind > commits.length ? `<li>…and ${info.behind - commits.length} more</li>` : '');
    }
}

async function setUpdateChannel(channel) {
    const statusText = document.getElementById('update-status-text');
    if (statusText) statusText.textContent = 'Checking...';
    try {
        const res = await fetch('/api/updates/channel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ channel })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        updateInfo = data;
    } catch (err) {
        showToast(`Couldn't change channel: ${err.message}`, 'error', 5000);
    }
    renderUpdateInfo();
}

async function setAutoUpdate(enabled) {
    try {
        const res = await fetch('/api/updates/auto', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        updateInfo = data;
        showToast(enabled ? 'Updates will install automatically on startup' : 'Automatic updates turned off', 'success', 2500);
    } catch (err) {
        showToast(`Couldn't change the setting: ${err.message}`, 'error', 5000);
    }
    renderUpdateInfo();
}

function openUpdatesSettings() {
    openSettings('updates');
}

async function performUpdate() {
    const updateBtn = document.getElementById('btn-update-now');
    const progressContainer = document.getElementById('update-progress-container');
    const progressText = document.getElementById('update-progress-text');
    const progressBar = document.getElementById('update-progress-bar');
    const setProgress = (message, pct) => {
        if (message && progressText) progressText.textContent = message;
        if (pct != null && progressBar) progressBar.style.width = `${pct}%`;
    };

    if (!confirm('Download the update and restart the server? Playback on this server will stop briefly.')) return;

    if (updateBtn) updateBtn.disabled = true;
    if (progressContainer) progressContainer.style.display = 'block';
    setProgress('Starting update...', 5);

    let oldBootId = updateInfo?.bootId;
    try {
        const response = await fetch('/api/updates/apply', { method: 'POST' });
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let complete = false;

        while (!complete) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const events = buffer.split('\n\n');
            buffer = events.pop(); // keep any partial event for the next chunk
            for (const evt of events) {
                if (!evt.startsWith('data: ')) continue;
                const data = JSON.parse(evt.slice(6));
                if (data.error) throw new Error(data.error);
                setProgress(data.message, data.progress);
                if (data.bootId) oldBootId = data.bootId;
                if (data.complete) complete = true;
            }
        }
        if (!complete) throw new Error('The server stopped responding before the update finished');

        // Wait for the replacement server (a different bootId) before reloading
        setProgress('Restarting server...', 95);
        const deadline = Date.now() + 120000;
        while (Date.now() < deadline) {
            await new Promise(r => setTimeout(r, 1500));
            try {
                const res = await fetch('/api/updates/check', { cache: 'no-store' });
                if (!res.ok) continue;
                const info = await res.json();
                if (info.bootId && info.bootId !== oldBootId) {
                    setProgress('Updated — reloading...', 100);
                    showToast('Update complete — reloading...', 'success', 3000);
                    setTimeout(() => window.location.reload(), 800);
                    return;
                }
            } catch (e) { /* server still down */ }
        }
        throw new Error('The server did not come back after restarting — check logs/server.log');
    } catch (err) {
        console.error('Update failed:', err);
        setProgress(`Failed: ${err.message}`);
        showToast(`Update failed: ${err.message}`, 'error', 8000);
        if (updateBtn) updateBtn.disabled = false;
    }
}

checkForUpdates();
setInterval(() => { if (!document.hidden) checkForUpdates(); }, UPDATE_POLL_INTERVAL);

// Smart Home tab: switch the TP-Link plugs and Twinkly lights found on the network (see
// lib/smart-home on the server). While the tab is showing, their states are re-read every few seconds.
const SMARTHOME_POLL_MS = 10000;
let smartHomePlugs = [];
let smartHomeTimer = null;
let smartHomeDragging = false; // a brightness slider is mid-drag, so don't redraw under it

const PLUG_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0Z"></path><path d="M12 18v4"></path></svg>`;
const LIGHTS_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M9 18h6M10 22h4"></path><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V18h6v-1.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2Z"></path></svg>`;
const deviceIcon = p => p.type === 'twinkly' ? LIGHTS_ICON : PLUG_ICON;

async function showSmartHome() {
    setAppView('smarthome');
    if (!smartHomePlugs.length) document.getElementById('smarthome-status').textContent = 'Looking for plugs...';
    await refreshSmartHome();
}

async function refreshSmartHome() {
    clearTimeout(smartHomeTimer);
    if (appView !== 'smarthome') return;
    if (!document.hidden) {
        const heatingLoad = Promise.all([loadHeating(), loadAppliances()]);
        try {
            const res = await fetch('/api/smart-home/plugs?live=1');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || res.statusText);
            smartHomePlugs = data.plugs || [];
            await heatingLoad; // so "no plugs" isn't shown above the heating
            if (!smartHomeDragging) renderSmartHome();
        } catch (err) {
            document.getElementById('smarthome-status').textContent = `Couldn't load plugs: ${err.message}`;
        }
    }
    if (appView === 'smarthome') smartHomeTimer = setTimeout(refreshSmartHome, SMARTHOME_POLL_MS);
}

// What's wrong with a plug that can't be switched right now, or '' if nothing is.
function plugProblem(p) {
    if (!p.supported) return p.reason;
    if (p.online === false) return p.needsLogin ? p.error : `Offline: ${p.error || 'no reply'}`;
    return '';
}

function plugStatusLine(p) {
    const problem = plugProblem(p);
    if (problem) return escapeHtml(problem);
    const watts = p.outlets.length === 1 && typeof p.outlets[0].power === 'number' ? `${Math.round(p.outlets[0].power * 10) / 10} W` : '';
    const power = !watts ? '' : !p.hasEnergy ? ` · ${watts}`
        : ` · <button type="button" class="plug-power" onclick="openPlugEnergy(${smartHomePlugs.indexOf(p)})"
            title="Energy history" aria-label="${watts}. Energy history for ${escapeHtml(p.name)}">${watts}</button>`;
    const units = p.members?.length ? ` · ${p.members.length + 1} units` : '';
    return `${escapeHtml(p.brand)}${units}${power}`;
}

// A string of coloured bulbs hanging from a drooping wire, drawn wide and cropped to the section's width.
// Each 150-unit span of wire is a quadratic curve whose control point sits midway, so x is linear in t.
const BANNER_HEIGHT = 48;
const LIGHT_COLOURS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899'];
function lightsBannerSvg() {
    const width = 2400, span = 150, top = 8, sag = 16;
    const wireY = x => { const t = (x % span) / span; return top + 4 * sag * t * (1 - t); };
    let wire = `M0 ${top}`;
    for (let x = 0; x < width; x += span) wire += ` Q${x + span / 2} ${top + 2 * sag} ${x + span} ${top}`;
    let bulbs = '';
    for (let x = 15, n = 0; x < width; x += 30, n++) {
        const y = wireY(x), colour = LIGHT_COLOURS[n % LIGHT_COLOURS.length];
        const tilt = (n % 2 ? 1 : -1) * 10, delay = -((n * 0.73) % 2.4).toFixed(2);
        bulbs += `<g transform="rotate(${tilt} ${x} ${y})">
            <circle class="bulb-glow" cx="${x}" cy="${y + 13}" r="11" fill="${colour}" style="animation-delay:${delay}s"></circle>
            <rect class="bulb-cap" x="${x - 3}" y="${y - 1}" width="6" height="6" rx="1"></rect>
            <ellipse class="bulb" cx="${x}" cy="${y + 13}" rx="5" ry="8" fill="${colour}"></ellipse>
            <ellipse cx="${x - 1.8}" cy="${y + 10}" rx="1.3" ry="2.6" fill="#fff" opacity="0.55"></ellipse></g>`;
    }
    return `<svg viewBox="0 0 ${width} ${BANNER_HEIGHT}" height="${BANNER_HEIGHT}" width="100%" preserveAspectRatio="xMinYMid slice">
        <defs><filter id="bulb-glow-blur" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="4"></feGaussianBlur></filter></defs>
        <path class="lights-wire" d="${wire}"></path>${bulbs}</svg>`;
}

// A power strip of UK sockets, each with a rocker switch whose LED glows while any plug is on.
function plugsBannerSvg() {
    const width = 2400, pitch = 64;
    let sockets = '';
    for (let x = 14, n = 0; x < width; x += pitch, n++) {
        const delay = -((n * 0.61) % 3).toFixed(2);
        sockets += `<g transform="translate(${x} 10)">
            <rect class="socket" width="34" height="28" rx="4"></rect>
            <rect class="socket-slot" x="15.5" y="5" width="3" height="7" rx="0.5"></rect>
            <rect class="socket-slot" x="6" y="17" width="7" height="3" rx="0.5"></rect>
            <rect class="socket-slot" x="21" y="17" width="7" height="3" rx="0.5"></rect>
            <rect class="socket" x="38" y="5" width="10" height="18" rx="2"></rect>
            <circle class="socket-led-glow" cx="43" cy="10" r="5" style="animation-delay:${delay}s"></circle>
            <circle class="socket-led" cx="43" cy="10" r="1.8"></circle></g>`;
    }
    return `<svg viewBox="0 0 ${width} ${BANNER_HEIGHT}" height="${BANNER_HEIGHT}" width="100%" preserveAspectRatio="xMinYMid slice">
        <defs><filter id="socket-led-blur" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="2.5"></feGaussianBlur></filter></defs>
        <rect class="plug-strip" x="-10" y="4" width="${width + 20}" height="40" rx="8"></rect>${sockets}</svg>`;
}

// A line of electricity pylons with current pulsing along the sagging cables between them.
function energyBannerSvg() {
    const width = 2400, pitch = 220, ground = 46, sag = 8;
    const arms = [[-15, 12], [15, 12], [-11, 21], [11, 21]];
    // Legs taper from 9 units either side at the ground to 2 at the top (y = 4)
    const leg = (x, y, side) => x + side * (2 + 7 * (y - 4) / (ground - 4));
    let towers = '', wires = '';
    for (let x = 40; x < width + pitch; x += pitch) {
        const brace = (y1, y2) => `M${leg(x, y1, -1)} ${y1}L${leg(x, y2, 1)} ${y2}M${leg(x, y1, 1)} ${y1}L${leg(x, y2, -1)} ${y2}`;
        towers += `<path d="M${leg(x, ground, -1)} ${ground}L${x - 2} 4L${x} 1L${x + 2} 4L${leg(x, ground, 1)} ${ground}
            M${x - 15} 12H${x + 15}M${x - 11} 21H${x + 11}${brace(12, 21)}${brace(21, 30)}${brace(30, ground)}
            ${arms.map(([dx, y]) => `M${x + dx} ${y}v3`).join('')}"></path>`;
        for (const [dx, y] of arms) wires += `M${x - pitch + dx} ${y + 3}Q${x - pitch / 2 + dx} ${y + 3 + 2 * sag} ${x + dx} ${y + 3}`;
    }
    return `<svg viewBox="0 0 ${width} ${BANNER_HEIGHT}" height="${BANNER_HEIGHT}" width="100%" preserveAspectRatio="xMinYMid slice">
        <path class="energy-ground" d="M0 ${ground + 0.5}H${width}"></path>
        <path class="energy-wire" d="${wires}"></path><path class="energy-flow" d="${wires}"></path>
        <g class="energy-pylon">${towers}</g></svg>`;
}

function renderSmartHome() {
    const status = document.getElementById('smarthome-status');
    const shown = smartHomePlugs.filter(p => !p.hidden);
    status.textContent = shown.length || heating.rooms.length || applianceState.appliances.length ? '' : smartHomePlugs.length
        ? 'All plugs are hidden. Show them again from Manage Plugs.'
        : 'No plugs found yet. Use Manage Plugs to search the network.';
    const lights = shown.filter(p => p.type === 'twinkly');
    const plugs = shown.filter(p => p.type !== 'twinkly');
    document.getElementById('smarthome-plugs').hidden = !plugs.length;
    const plugsBanner = document.getElementById('smarthome-plugs-banner');
    if (plugs.length && !plugsBanner.innerHTML) plugsBanner.innerHTML = plugsBannerSvg();
    plugsBanner.classList.toggle('on', plugs.some(p => p.outlets.some(o => o.on)));
    document.getElementById('smarthome-grid').innerHTML = plugs.map(plugCard).join('');
    document.getElementById('smarthome-lights').hidden = !lights.length;
    document.getElementById('smarthome-lights-grid').innerHTML = lights.map(plugCard).join('');
    const banner = document.getElementById('smarthome-lights-banner');
    if (lights.length && !banner.innerHTML) banner.innerHTML = lightsBannerSvg();
    banner.classList.toggle('on', lights.some(p => p.outlets.some(o => o.on)));
}

// Heating: the rooms of a tado° home (see lib/smart-home/tado.js). The server keeps their states
// for a few minutes, as tado limits how often it can be asked, so polling it here costs nothing.
// Taps on − and + are gathered and sent together once they stop.
const HEAT_MIN = 5, HEAT_MAX = 25, HEAT_SEND_DELAY = 1200;
let heating = { configured: false, rooms: [] };
const heatBusy = new Map(); // room id -> a change waiting to be sent, or being sent

const HEAT_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M14 14.76V4.5a2 2 0 0 0-4 0v10.26a4 4 0 1 0 4 0Z"></path><path d="M12 9v7"></path></svg>`;
const heatText = v => typeof v === 'number' ? `${v.toFixed(1)}°` : '–';

async function loadHeating() {
    try {
        const res = await fetch('/api/tado/rooms');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        // A room mid-change keeps what's shown for it until the change has been made
        if (!heatBusy.size) heating = data;
    } catch (err) {
        heating = { ...heating, error: err.message };
    }
    if (!heatBusy.size) renderHeating();
}

// When a change made here or in the tado app ends: today's time, or the day too if later.
function heatClock(iso) {
    const d = new Date(iso);
    const today = d.toDateString() === new Date().toDateString();
    return today ? clockTime(d) : `${d.toLocaleDateString([], { weekday: 'short' })} ${clockTime(d)}`;
}

function heatingBannerSvg() {
    const width = 2400, pitch = 120;
    let radiators = '';
    for (let x = 12, n = 0; x < width; x += pitch, n++) {
        let fins = '';
        for (let f = 0; f < 8; f++) fins += `<rect class="radiator-fin" x="${x + f * 11}" y="20" width="8" height="25" rx="3"></rect>`;
        let waves = '';
        for (const dx of [18, 41, 64]) {
            const delay = -(((n * 3 + dx) * 0.37) % 2.4).toFixed(2);
            waves += `<path class="heat-wave" d="M${x + dx} 17c-3-2.5 3-4.5 0-7s3-4.5 0-7" style="animation-delay:${delay}s"></path>`;
        }
        radiators += `${fins}<rect class="radiator-pipe" x="${x - 4}" y="24" width="94" height="3" rx="1.5"></rect>
            <rect class="radiator-pipe" x="${x - 4}" y="38" width="94" height="3" rx="1.5"></rect>${waves}`;
    }
    return `<svg viewBox="0 0 ${width} ${BANNER_HEIGHT}" height="${BANNER_HEIGHT}" width="100%" preserveAspectRatio="xMinYMid slice">${radiators}</svg>`;
}

function renderHeating() {
    const section = document.getElementById('smarthome-heating');
    section.hidden = !heating.configured && !heating.signedOut;
    if (section.hidden) return;
    const connect = '<button type="button" class="btn-control btn-small" onclick="openPlugSettings()">Connect tado°</button>';
    document.getElementById('smarthome-heating-status').innerHTML = heating.signedOut
        ? `tado° has signed this device out. ${connect}`
        : heating.error ? `${escapeHtml(heating.error)}${heating.needsLogin ? ` ${connect}` : ''}`
        : heating.rooms.length ? '' : 'No rooms found in this tado° home.';
    document.getElementById('smarthome-heating-grid').innerHTML = heating.rooms.map(heatCard).join('');
    const banner = document.getElementById('smarthome-heating-banner');
    if (heating.rooms.length && !banner.innerHTML) banner.innerHTML = heatingBannerSvg();
    banner.classList.toggle('on', heating.rooms.some(r => r.on && r.heating > 0));
}

function heatCard(r, i) {
    const details = [r.humidity != null ? `${Math.round(r.humidity)}% humidity` : '', r.on && r.heating ? `Heating ${r.heating}%` : ''];
    const status = !r.online ? 'Offline' : r.openWindow ? 'Window open' : details.filter(Boolean).join(' · ') || 'tado°';
    const plan = r.manual ? (r.until ? `Until ${heatClock(r.until)}` : 'Until changed')
        : r.next ? `Schedule: ${r.next.on ? heatText(r.next.target) : 'off'} at ${heatClock(r.next.at)}` : 'On schedule';
    const off = r.online ? '' : 'disabled';
    return `
        <div class="plug-card heat-card ${r.on && r.heating > 0 ? 'on' : ''} ${r.online ? '' : 'unavailable'}">
            <div class="plug-card-head">
                <div class="plug-card-icon">${HEAT_ICON}</div>
                <div class="plug-card-title">
                    <div class="plug-card-name">${escapeHtml(r.name)}</div>
                    <div class="plug-card-status">${escapeHtml(status)}</div>
                </div>
                <div class="heat-now" title="Temperature in the room">${heatText(r.temperature)}</div>
            </div>
            <div class="heat-target">
                <button type="button" class="heat-step" onclick="stepHeating(${i}, -0.5)" ${off}
                    aria-label="Lower ${escapeHtml(r.name)}">−</button>
                <div class="heat-target-value ${r.on ? '' : 'off'}">${r.on ? heatText(r.target) : 'Off'}<span>${r.on ? 'Heating to' : 'Not heating'}</span></div>
                <button type="button" class="heat-step" onclick="stepHeating(${i}, 0.5)" ${off}
                    aria-label="Raise ${escapeHtml(r.name)}">+</button>
            </div>
            <div class="heat-actions">
                <span class="heat-plan">${escapeHtml(plan)}</span>
                ${r.on ? `<button type="button" class="btn-control btn-small" onclick="turnOffHeating(${i})" ${off}>Off</button>` : ''}
                ${r.manual ? `<button type="button" class="btn-control btn-small" onclick="resumeHeating(${i})" ${off}
                    title="Go back to following the tado° schedule">Resume schedule</button>` : ''}
            </div>
        </div>`;
}

// − and + move the target half a degree; from off, either turns the room on at what its schedule wants next.
function stepHeating(i, delta) {
    const r = heating.rooms[i];
    if (!r) return;
    const target = r.on ? (r.target ?? 20) + delta : (r.next?.on && r.next.target) || 20;
    Object.assign(r, { on: true, target: Math.min(HEAT_MAX, Math.max(HEAT_MIN, target)), manual: true });
    renderHeating();
    clearTimeout(heatBusy.get(r.id));
    heatBusy.set(r.id, setTimeout(() => heatingRequest(r, '', { on: true, target: r.target }), HEAT_SEND_DELAY));
}

function turnOffHeating(i) {
    const r = heating.rooms[i];
    if (!r) return;
    clearTimeout(heatBusy.get(r.id));
    Object.assign(r, { on: false, target: null, manual: true });
    renderHeating();
    heatingRequest(r, '', { on: false });
}

function resumeHeating(i) {
    const r = heating.rooms[i];
    if (r) heatingRequest(r, '/resume');
}

async function heatingRequest(r, path, body = {}) {
    const mark = {};
    heatBusy.set(r.id, mark);
    let failed = false;
    try {
        const res = await fetch(`/api/tado/rooms/${encodeURIComponent(r.id)}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        // Unless another tap has come in since
        if (heatBusy.get(r.id) === mark) {
            const i = heating.rooms.findIndex(x => x.id === r.id);
            if (i >= 0) heating.rooms[i] = data.room;
        }
    } catch (err) {
        failed = true;
        showToast(`Couldn't change ${r.name}: ${err.message}`, 'error', 5000);
    }
    if (heatBusy.get(r.id) !== mark) return;
    heatBusy.delete(r.id);
    if (failed) await loadHeating(); // show what it's really doing
    else renderHeating();
}

// Appliances: everything on a Home Connect account (Bosch, Siemens...: dishwashers, ovens, washers,
// dryers, fridges, coffee machines, hoods, hobs, robots...; see lib/smart-home/homeconnect.js). The server keeps them up to date from Home Connect's event
// stream, so polling it here costs nothing. Cards are only redrawn when something has changed, so
// a program being picked isn't interrupted. What can be set for a program (temperature, spin,
// timer, delay) is asked for the first time that program is picked. Settings (a fridge's
// temperature, a hood's light...) are changed as soon as they're picked.
let applianceState = { configured: false, appliances: [] };
let appliancesShown = '';
const applianceChoice = new Map(); // id -> { program, options: { key: value } }
const applianceBusy = new Set(); // ids with a request on the way
const applianceOptions = new Map(); // `${id} ${program}` -> [option] | 'loading'
const applianceMoreOpen = new Set(); // ids with More settings open

const APPLIANCE_ICONS = {
    Dishwasher: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="2" width="16" height="20" rx="2"></rect><path d="M4 7h16"></path><path d="M8 4.5h.01M11 4.5h.01"></path><circle cx="12" cy="14.5" r="4"></circle></svg>`,
    Oven: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 8h18"></path><path d="M7 5.5h.01M10 5.5h.01M14 5.5h3"></path><rect x="6.5" y="11" width="11" height="7" rx="1"></rect></svg>`,
    Washer: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="2" width="16" height="20" rx="2"></rect><path d="M4 6.5h16"></path><path d="M7.5 4.3h.01M10.5 4.3h.01"></path><circle cx="12" cy="14" r="4.5"></circle><path d="M9.5 14.5c1-.8 2-.8 3 0s2 .8 3 0"></path></svg>`,
    Dryer: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="2" width="16" height="20" rx="2"></rect><path d="M4 6.5h16"></path><path d="M7.5 4.3h.01M10.5 4.3h.01"></path><circle cx="12" cy="14" r="4.5"></circle><path d="M10.5 12.5c.8.8-.8 2.2 0 3M13.5 12.5c.8.8-.8 2.2 0 3"></path></svg>`,
    Fridge: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="5" y="2" width="14" height="20" rx="2"></rect><path d="M5 9h14"></path><path d="M8 5v1.5M8 12v3"></path></svg>`,
    CoffeeMaker: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M17 8h1a3 3 0 0 1 0 6h-1"></path><path d="M3 8h14v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><path d="M7 2v2M10 2v2M13 2v2"></path></svg>`,
    Hood: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 2h6v6H9z"></path><path d="M9 8 3 15h18l-6-7"></path><path d="M3 15v2h18v-2"></path><path d="M8 20h.01M12 20h.01M16 20h.01"></path></svg>`,
    Hob: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="2" y="3" width="20" height="18" rx="2"></rect><circle cx="8" cy="9" r="2.5"></circle><circle cx="16" cy="9" r="2.5"></circle><circle cx="8" cy="16" r="2"></circle><circle cx="16" cy="16" r="2"></circle></svg>`,
    CleaningRobot: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="9"></circle><circle cx="12" cy="12" r="3"></circle><path d="M5.5 8h13"></path></svg>`,
    CookProcessor: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 10h12l-1.5 8h-9Z"></path><path d="M5 22h14"></path><path d="M8 18v4M16 18v4"></path><path d="M9 10V6a3 3 0 0 1 6 0v4"></path></svg>`,
    Appliance: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="3" width="16" height="18" rx="2"></rect><path d="M4 8h16"></path><circle cx="12" cy="14.5" r="3"></circle></svg>`,
};
const APPLIANCE_ICON_FOR = {
    WasherDryer: 'Washer', FridgeFreezer: 'Fridge', Refrigerator: 'Fridge', Freezer: 'Fridge', WineCooler: 'Fridge',
    WarmingDrawer: 'Oven', Microwave: 'Oven',
};
const applianceIcon = a => APPLIANCE_ICONS[APPLIANCE_ICON_FOR[a.type] || a.type] || APPLIANCE_ICONS.Appliance;
const APPLIANCE_STATES = {
    Inactive: 'Idle', Ready: 'Ready', DelayedStart: 'Waiting to start', Run: 'Running', Pause: 'Paused',
    ActionRequired: 'Needs attention', Finished: 'Finished', Error: 'Error', Aborting: 'Stopping',
};

async function loadAppliances() {
    try {
        const res = await fetch('/api/appliances');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (!applianceBusy.size) applianceState = data;
    } catch (err) {
        applianceState = { ...applianceState, error: err.message };
    }
    if (!applianceBusy.size) renderAppliances();
}

// Bubbles along the banner, rising while an appliance is running
function appliancesBannerSvg() {
    const width = 2400;
    let bubbles = '';
    for (let x = 10, n = 0; x < width; x += 26, n++) {
        const r = 3 + ((n * 7) % 5);
        const y = 30 + ((n * 13) % 14);
        const delay = -((n * 0.71) % 3).toFixed(2);
        bubbles += `<circle class="bubble" cx="${x}" cy="${y}" r="${r}" style="animation-delay:${delay}s"></circle>`;
    }
    return `<svg viewBox="0 0 ${width} ${BANNER_HEIGHT}" height="${BANNER_HEIGHT}" width="100%" preserveAspectRatio="xMinYMid slice">${bubbles}</svg>`;
}

function renderAppliances(force = false) {
    // Not under an open program list
    if (!force && document.activeElement?.closest?.('#smarthome-appliances-grid select')) return;
    const key = JSON.stringify(applianceState) + [...applianceBusy].join() + [...applianceOptions.keys()].join();
    if (!force && key === appliancesShown) return;
    appliancesShown = key;
    const section = document.getElementById('smarthome-appliances');
    section.hidden = !applianceState.configured && !applianceState.signedOut;
    if (section.hidden) return;
    const connect = '<button type="button" class="btn-control btn-small" onclick="openPlugSettings()">Connect Home Connect</button>';
    const list = applianceState.appliances || [];
    document.getElementById('smarthome-appliances-status').innerHTML = applianceState.signedOut
        ? `Home Connect has signed this device out. ${connect}`
        : applianceState.error ? `${escapeHtml(applianceState.error)}${applianceState.needsLogin ? ` ${connect}` : ''}`
        : list.length ? '' : 'No appliances found on this Home Connect account.';
    document.getElementById('smarthome-appliances-grid').innerHTML = list.map(applianceCard).join('');
    const banner = document.getElementById('smarthome-appliances-banner');
    if (list.length && !banner.innerHTML) banner.innerHTML = appliancesBannerSvg();
    banner.classList.toggle('on', list.some(a => a.connected && a.operation === 'Run'));
}

function applianceLeft(ms) {
    const mins = Math.max(0, Math.round(ms / 60000));
    return mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min left` : `${mins} min left`;
}

function applianceStatus(a) {
    if (!a.connected) return 'Offline';
    const state = !a.on && !a.busy ? 'Off' : APPLIANCE_STATES[a.operation] || a.operation || 'Connected';
    const doors = a.openDoors.length ? `${a.openDoors.join(', ')} door open` : a.door === 'Open' ? 'Door open' : '';
    const battery = a.battery != null ? `Battery ${a.battery}%${a.charging ? ', charging' : ''}` : '';
    return [state, doors, battery, a.brand || ''].filter(Boolean).join(' · ');
}

// The big line on a running card, and the smaller one beside it
function applianceRunLines(a) {
    if (a.startsAt) return [`Starts at ${heatClock(a.startsAt)}`, 'Waiting to start'];
    if (a.endsAt) return [`Done at ${heatClock(a.endsAt)}`, applianceLeft(a.endsAt - Date.now())];
    if (a.operation === 'DelayedStart') return ['Waiting to start', ''];
    // An oven with no timer: how hot it is, and how long it's been on
    if (a.type === 'Oven' && a.cavity != null) {
        return [`${a.cavity}°C`, a.startedAt ? `On for ${applianceLeft(Date.now() - a.startedAt).replace(' left', '')}` : 'Now'];
    }
    return [APPLIANCE_STATES[a.operation] || 'Running', ''];
}

// The program chosen on a card: the last picked, else the one selected on the appliance, else the first
function applianceProgram(a) {
    const c = applianceChoice.get(a.id) || {};
    return a.programs.some(p => p.key === c.program) ? c.program
        : a.programs.some(p => p.key === a.selected) ? a.selected : a.programs[0].key;
}

async function loadApplianceOptions(a, program) {
    const key = `${a.id} ${program}`;
    if (applianceOptions.has(key)) return;
    applianceOptions.set(key, 'loading');
    try {
        const res = await fetch(`/api/appliances/${encodeURIComponent(a.id)}/programs/${encodeURIComponent(program)}/options`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        applianceOptions.set(key, data.options || []);
    } catch {
        applianceOptions.set(key, []); // started with the program's own settings
    }
    renderAppliances(true);
}

function applianceOptionSelect(a, i, o) {
    const chosen = applianceChoice.get(a.id)?.options?.[o.key];
    const value = o.choices.some(c => c.value === chosen) ? chosen : o.default;
    // Delays show the clock time they come to
    const label = c => !c.seconds ? c.label
        : `${c.label} (${o.delay === 'finish' ? 'done ' : ''}${clockTime(new Date(Date.now() + c.seconds * 1000))})`;
    return `<label class="appliance-option"><span>${escapeHtml(o.label)}</span>
        <select data-option="${escapeHtml(o.key)}" onchange="chooseApplianceOption(${i}, this)" ${!a.connected || applianceBusy.has(a.id) ? 'disabled' : ''}>
            ${o.choices.map(c => `<option value="${escapeHtml(c.value)}" ${c.value === value ? 'selected' : ''}>${escapeHtml(label(c))}</option>`).join('')}
        </select></label>`;
}

// A setting, changed as soon as it's picked: a switch for on/off ones, a list for the rest
function applianceSetting(a, i, s) {
    const off = !a.connected || applianceBusy.has(a.id) ? 'disabled' : '';
    if (s.kind === 'toggle') {
        const on = s.value === 'true';
        return `<button type="button" class="plug-switch appliance-toggle ${on ? 'on' : ''}" data-setting="${escapeHtml(s.key)}"
            onclick="changeApplianceSetting(${i}, this.dataset.setting, ${!on})" ${off} aria-pressed="${on}">
            <span class="plug-switch-label">${escapeHtml(s.label)}</span><span class="plug-switch-state">${on ? 'On' : 'Off'}</span></button>`;
    }
    return `<label class="appliance-option"><span>${escapeHtml(s.label)}</span>
        <select data-setting="${escapeHtml(s.key)}" onchange="this.blur(); changeApplianceSetting(${i}, this.dataset.setting, this.value)" ${off}>
            ${s.choices.map(c => `<option value="${escapeHtml(c.value)}" ${c.value === s.value ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
        </select></label>`;
}

// Main settings on the card itself, the rest folded away under More settings
function applianceSettings(a, i) {
    if (!a.connected || !a.settings.length) return '';
    const group = list => {
        const lists = list.filter(s => s.kind !== 'toggle'), toggles = list.filter(s => s.kind === 'toggle');
        return `${lists.length ? `<div class="appliance-start">${lists.map(s => applianceSetting(a, i, s)).join('')}</div>` : ''}
            ${toggles.length ? `<div class="appliance-toggles">${toggles.map(s => applianceSetting(a, i, s)).join('')}</div>` : ''}`;
    };
    const main = a.settings.filter(s => s.main), more = a.settings.filter(s => !s.main);
    return `${main.length ? group(main) : ''}
        ${more.length ? `<details class="appliance-more" ${applianceMoreOpen.has(a.id) ? 'open' : ''} ontoggle="toggleApplianceMore(${i}, this.open)">
            <summary>${main.length ? 'More settings' : 'Settings'}</summary>${group(more)}</details>` : ''}`;
}

function toggleApplianceMore(i, open) {
    const a = applianceState.appliances[i];
    if (!a) return;
    if (open) applianceMoreOpen.add(a.id);
    else applianceMoreOpen.delete(a.id);
}

function changeApplianceSetting(i, key, value) {
    const a = applianceState.appliances[i];
    if (a) applianceRequest(a, 'settings', { key, value });
}

function applianceCard(a, i) {
    const busy = applianceBusy.has(a.id);
    const off = !a.connected || busy ? 'disabled' : '';
    const running = a.connected && a.busy;
    let middle = '';
    if (running) {
        const [when, left] = applianceRunLines(a);
        const details = [a.program, ...a.details].filter(Boolean).join(' · ');
        middle = `
            <div class="appliance-run">
                <div class="appliance-program">${escapeHtml(details || 'Program')}</div>
                <div class="appliance-when">${escapeHtml(when)}<span>${escapeHtml(left)}</span></div>
                ${typeof a.progress === 'number' ? `<div class="appliance-progress" role="progressbar" aria-valuenow="${a.progress}"
                    aria-valuemin="0" aria-valuemax="100"><div style="width:${a.progress}%"></div></div>` : ''}
            </div>`;
    } else if (a.connected && a.on && a.programs.length) {
        const program = applianceProgram(a);
        const options = applianceOptions.get(`${a.id} ${program}`);
        if (!options) loadApplianceOptions(a, program);
        const ready = Array.isArray(options);
        middle = `
            <div class="appliance-start">
                <label class="appliance-option wide"><span>Program</span>
                    <select data-program onchange="chooseApplianceProgram(${i}, this.value)" ${off}>
                        ${a.programs.map(p => `<option value="${escapeHtml(p.key)}" ${p.key === program ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
                    </select></label>
                ${ready ? options.map(o => applianceOptionSelect(a, i, o)).join('') : '<span class="appliance-hint"><span class="spinner"></span></span>'}
            </div>
            <div class="appliance-go">
                <span class="appliance-hint">${a.remoteStart ? '' : `Press Remote Start on the ${escapeHtml(a.name)} to start it from here.`}</span>
                <button type="button" class="btn-control primary" onclick="startAppliance(${i})" ${off || (a.remoteStart && ready ? '' : 'disabled')}>Start</button>
            </div>`;
    }
    return `
        <div class="plug-card appliance-card ${running ? 'on' : ''} ${a.connected ? '' : 'unavailable'}">
            <div class="plug-card-head">
                <div class="plug-card-icon">${applianceIcon(a)}</div>
                <div class="plug-card-title">
                    <div class="plug-card-name">${escapeHtml(a.name)}</div>
                    <div class="plug-card-status">${escapeHtml(applianceStatus(a))}</div>
                </div>
                ${running && a.type === 'Oven' && a.cavity != null && (a.endsAt || a.startsAt) ? `<div class="heat-now" title="Temperature in the oven">${a.cavity}°</div>` : ''}
                ${a.connected && a.canPower && !running ? `<button type="button" class="plug-switch appliance-power ${a.on ? 'on' : ''}" onclick="powerAppliance(${i}, ${!a.on})"
                    ${off} aria-pressed="${a.on}" aria-label="Power for ${escapeHtml(a.name)}"><span class="plug-switch-state">${a.on ? 'On' : 'Off'}</span></button>` : ''}
            </div>
            ${middle}
            ${a.alerts.length ? `<div class="appliance-alerts">${a.alerts.map(t => `<span class="${t.level}">${escapeHtml(t.text)}</span>`).join('')}</div>` : ''}
            ${running ? `<div class="heat-actions"><span class="heat-plan"></span>
                ${a.homeProgram ? `<button type="button" class="btn-control btn-small" onclick="sendApplianceHome(${i})" ${off}>Send Home</button>` : ''}
                <button type="button" class="btn-control btn-small" onclick="stopAppliance(${i})" ${off}>Stop</button></div>` : ''}
            ${applianceSettings(a, i)}
            ${a.error && a.connected ? `<div class="appliance-hint">${escapeHtml(a.error)}</div>` : ''}
        </div>`;
}

// Picking another program shows its own settings; ones chosen before carry over where they fit
function chooseApplianceProgram(i, program) {
    const a = applianceState.appliances[i];
    if (!a) return;
    applianceChoice.set(a.id, { ...applianceChoice.get(a.id), program });
    document.activeElement?.blur?.();
    renderAppliances(true);
}

function chooseApplianceOption(i, select) {
    const a = applianceState.appliances[i];
    if (!a) return;
    const c = applianceChoice.get(a.id) || {};
    applianceChoice.set(a.id, { ...c, options: { ...c.options, [select.dataset.option]: select.value } });
    select.blur();
}

function startAppliance(i) {
    const a = applianceState.appliances[i];
    if (!a) return;
    const card = document.querySelectorAll('#smarthome-appliances-grid .appliance-card')[i];
    const program = card.querySelector('select[data-program]').value;
    const options = Object.fromEntries([...card.querySelectorAll('select[data-option]')].map(el => [el.dataset.option, el.value]));
    applianceRequest(a, 'start', { program, options });
}

// A cleaning robot back to its dock
function sendApplianceHome(i) {
    const a = applianceState.appliances[i];
    if (a?.homeProgram) applianceRequest(a, 'start', { program: a.homeProgram });
}

function stopAppliance(i) {
    const a = applianceState.appliances[i];
    if (a && confirm(`Stop ${a.name}? The program will be cancelled.`)) applianceRequest(a, 'stop');
}

function powerAppliance(i, on) {
    const a = applianceState.appliances[i];
    if (a) applianceRequest(a, 'power', { on });
}

async function applianceRequest(a, action, body = {}) {
    applianceBusy.add(a.id);
    renderAppliances(true);
    try {
        const res = await fetch(`/api/appliances/${encodeURIComponent(a.id)}/${action}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        const i = applianceState.appliances.findIndex(x => x.id === a.id);
        if (i >= 0) applianceState.appliances[i] = data.appliance;
    } catch (err) {
        showToast(`Couldn't change ${a.name}: ${err.message}`, 'error', 5000);
    }
    applianceBusy.delete(a.id);
    renderAppliances(true);
}

// Energy tab: smart meter readings (Bright app login, see lib/smart-home/glow.js). They move
// half-hourly at most and arrive late, so while the tab is showing they're only re-read every few minutes.
const ENERGY_REFRESH_MS = 5 * 60 * 1000;
let energyTimer = null;

function showEnergy() {
    setAppView('energy');
    refreshEnergy();
}

async function refreshEnergy() {
    clearTimeout(energyTimer);
    if (appView !== 'energy') return;
    if (!document.hidden) await loadEnergy();
    if (appView === 'energy') energyTimer = setTimeout(refreshEnergy, ENERGY_REFRESH_MS);
}
const ENERGY_ICONS = {
    electricity: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M13 2 4 14h7l-1 8 9-12h-7Z"></path></svg>`,
    gas: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-3 2-5 5-5 8a7 7 0 0 0 7 7Z"></path></svg>`,
};
const pounds = pence => `£${(pence / 100).toFixed(2)}`;
const kwhText = kwh => `${kwh < 10 ? kwh.toFixed(2) : kwh.toFixed(1)} kWh`;
const clockTime = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

async function loadEnergy({ refresh = false } = {}) {
    // The meter readings take a few seconds to come back, so say so until the first lot arrive
    // (later refreshes leave the last readings showing instead)
    if (!document.getElementById('smarthome-energy-grid').innerHTML) {
        document.getElementById('energy-status').innerHTML =
            '<div class="energy-loading"><span class="spinner"></span>Reading your smart meter…</div>';
    }
    let checkLogin = false; // only offered when the login or its account is the problem
    try {
        const res = await fetch(`/api/energy${refresh ? '?refresh=1' : ''}`);
        checkLogin = [401, 404].includes(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        renderEnergy(data);
    } catch (err) {
        renderEnergy({ configured: true, error: err.message, checkLogin });
    }
}

function renderEnergy(data) {
    const section = document.getElementById('smarthome-energy');
    const grid = document.getElementById('smarthome-energy-grid');
    document.getElementById('btn-energy-tariff-test').hidden = true; // until there's a tariff and history to test against
    section.hidden = !data.configured;
    document.getElementById('energy-status').textContent = data.configured ? ''
        : 'No smart meter set up yet. Press Bright Login to add the login from your Bright app.';
    if (!data.configured) return;
    const banner = document.getElementById('smarthome-energy-banner');
    if (!banner.innerHTML) banner.innerHTML = energyBannerSvg();
    if (data.error) {
        grid.innerHTML = `<div class="plug-card unavailable"><div class="plug-card-status">Couldn't get meter readings: ${escapeHtml(data.error)}</div>
            ${data.checkLogin ? '<button type="button" class="btn-control btn-small" onclick="openPlugSettings()">Check Bright Login</button>'
                : '<button type="button" class="btn-control btn-small" onclick="this.disabled = true; refreshEnergy()">Try Again</button>'}</div>`;
        return;
    }
    grid.innerHTML = data.fuels.map(energyCard).join('') || '<div class="smarthome-status">No meter readings yet.</div>';
    energyData = data;
    document.getElementById('btn-energy-tariff-test').hidden = !data.fuels.some(tariffTestUsage);
}

// A round top for a chart's scale and the step between its gridlines, e.g. 13.2 -> { max: 15, step: 5 }
function niceScale(peak, lines = 3) {
    const raw = Math.max(peak, 0.1) / lines;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
    return { max: step * Math.ceil(Math.max(peak, 0.1) / step), step };
}

const shortDate = date => new Date(`${date}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });

// Percentage change from a year earlier, or null when there's nothing to compare with
const yearChange = m => m.lastYear?.kwh ? Math.round((m.kwh / m.lastYear.kwh - 1) * 100) : null;

const dayTitle = d => `${new Date(`${d.date}T12:00:00`).toLocaleDateString([], { weekday: 'short' })} ${shortDate(d.date)}`;

// One bar per day (or other period, given its title) on a kWh scale. label(d, i) gives the text under each bar;
// dense squeezes a month's worth in.
function energyDailyPlot(f, days, ariaLabel, label, dense = false, title = dayTitle) {
    const cost = pence => f.hasCost ? ` · ${pounds(pence)}` : '';
    const scale = niceScale(Math.max(...days.map(d => d.kwh), 0));
    const ticks = Array.from({ length: Math.round(scale.max / scale.step) + 1 }, (_, i) => scale.max - i * scale.step);
    const bars = days.map((d, i) => {
        return `<div class="energy-day" title="${title(d)}: ${kwhText(d.kwh)}${cost(d.pence)}">
            <div class="energy-day-bar"><span style="height:${d.kwh ? Math.max(1, (d.kwh / scale.max) * 100) : 0}%"></span></div>
            <div class="energy-day-label">${label(d, i)}</div></div>`;
    }).join('');
    return `
            <div class="energy-plot" role="img" aria-label="${ariaLabel}">
                <div class="energy-scale">${ticks.map(v => `<span>${+v.toFixed(2)}</span>`).join('')}</div>
                <div class="energy-plot-area">
                    <div class="energy-gridlines">${ticks.map(() => '<i></i>').join('')}</div>
                    <div class="energy-week ${dense ? 'dense' : ''}">${bars}</div>
                </div>
            </div>`;
}

const costText = (f, pence) => f.hasCost ? ` · ${pounds(pence)}` : '';

// "▼ 12% less than usual by this time: the 7-day average was 4.20 kWh", comparing what's been used so far with
// how much the earlier periods (those with readings) had used by the same point, their byNow
function energySoFarComparison(kwh, earlier, unit, when) {
    const used = earlier.filter(p => p.kwh > 0);
    const average = used.length ? used.reduce((sum, p) => sum + p.byNow, 0) / used.length : 0;
    const change = average ? Math.round((kwh / average - 1) * 100) : null;
    const text = !used.length ? 'Not enough history to compare yet'
        : change === null ? `Nothing to compare ${when} yet`
            : `${change === 0 ? 'Same as' : `${Math.abs(change)}% ${change > 0 ? 'more than' : 'less than'}`} usual ${when}: the ${used.length}-${unit} average was ${kwhText(average)}`;
    return `<div class="energy-compare ${change > 0 ? 'up' : change < 0 ? 'down' : ''}">${text}</div>`;
}

// Small bars of each period's total, the latest highlighted. mark(p) can give a { kwh, text } to draw a line
// across a bar at that height: where the same month came to a year earlier, or where a day was by this time.
function energyTotalsBars(f, periods, title, label, { dense = false, mark = () => null } = {}) {
    const marks = periods.map(mark);
    const peak = Math.max(...periods.map(p => p.kwh), ...marks.map(m => m?.kwh || 0), 0.001);
    return `<div class="energy-week ${dense ? 'dense' : ''}">${periods.map((p, i) => {
        const latest = i === periods.length - 1;
        const m = marks[i];
        return `<div class="energy-day ${latest ? 'today' : ''}" title="${title(p)}: ${kwhText(p.kwh)}${costText(f, p.pence)}${m ? `&#10;${m.text}` : ''}">
            <div class="energy-day-bar tall"><span style="height:${Math.max(2, (p.kwh / peak) * 100)}%"></span>${
                m ? `<i class="energy-last-year" style="bottom:${(m.kwh / peak) * 100}%"></i>` : ''}</div>
            <div class="energy-day-label">${label(p, latest)}</div></div>`;
    }).join('')}</div>`;
}

const energyMarkLegend = text => `<span><i class="energy-last-year"></i>${text}</span>`;

const monthName = (month, style = 'long') => new Date(`${month}-15T12:00:00`).toLocaleDateString([], { month: style });

function energyFigures(f, total) {
    return `
                <div class="energy-figures">
                    <span class="energy-big">${kwhText(total.kwh)}</span>
                    ${f.hasCost ? `<span class="energy-cost">${pounds(total.pence)}</span>` : ''}
                </div>`;
}

// One card per fuel: today against the last 7 days and this week against the last 7 weeks, then last month
function energyCard(f) {
    const name = f.fuel === 'gas' ? 'Gas' : 'Electricity';
    const status = f.today.dataTo ? `Readings up to ${clockTime(f.today.dataTo)} today` : 'No readings for today yet';
    return `
        <div class="plug-card energy-card energy-${f.fuel}">
            <div class="plug-card-head">
                <div class="plug-card-icon">${ENERGY_ICONS[f.fuel] || ENERGY_ICONS.electricity}</div>
                <div class="plug-card-title">
                    <div class="plug-card-name">${name}</div>
                    <div class="plug-card-status">${status}</div>
                </div>
            </div>
            ${energyTariff(f)}
            <div class="energy-panes">${energyTodayPane(f)}${energyThisWeekPane(f)}${energyMonthPane(f, name)}</div>
        </div>`;
}

const penceText = p => `${+p.toFixed(3)}p`;

// --- Test a Tariff: the last 12 months' use (up to last month) priced on the current tariff and on a
// standing charge and unit rate typed in, per fuel and together ---
let energyData = null; // the last summary shown

// What a fuel's months are priced from: the months with readings, their kWh and days, and the current
// charges. A multi-rate tariff's split between its rates isn't known, so its unit rate is the average
// the bills worked out at (cost less the standing charge, over the kWh), else the rates' plain average.
function tariffTestUsage(f) {
    const t = f.tariff;
    if (!t || !t.rates.length || t.standingCharge == null) return null;
    const months = (f.months || []).filter(m => m.kwh > 0);
    if (!months.length) return null;
    const daysIn = key => new Date(+key.slice(0, 4), +key.slice(5, 7), 0).getDate();
    const kwh = months.reduce((s, m) => s + m.kwh, 0);
    const days = months.reduce((s, m) => s + daysIn(m.month), 0);
    let rate = t.rates[0].rate;
    let estimated = false;
    if (t.rates.length > 1) {
        const billed = months.reduce((s, m) => s + m.pence, 0);
        rate = f.hasCost && billed > 0 ? Math.max(0, (billed - t.standingCharge * days) / kwh)
            : t.rates.reduce((s, r) => s + r.rate, 0) / t.rates.length;
        estimated = true;
    }
    return { months, kwh, days, standing: t.standingCharge, rate, estimated,
        from: months[0].month, to: months[months.length - 1].month };
}

const tariffTestCost = (u, standing, rate) => ({ units: u.kwh * rate, standing: u.days * standing, total: u.kwh * rate + u.days * standing });

function openTariffTest() {
    const fuels = (energyData?.fuels || []).map(f => ({ f, u: tariffTestUsage(f) })).filter(x => x.u);
    const body = document.getElementById('tariff-test-body');
    if (!fuels.length) {
        body.innerHTML = '<p class="settings-hint">There isn\'t a tariff or enough meter history to compare with yet.</p>';
    } else {
        const monthLabel = key => `${monthName(key, 'short')} ${key.slice(0, 4)}`;
        body.innerHTML = fuels.map(({ f, u }) => {
            const name = f.fuel === 'gas' ? 'Gas' : 'Electricity';
            const period = `${monthLabel(u.from)} – ${monthLabel(u.to)}${u.months.length < 12 ? ` (only ${u.months.length} months of readings)` : ''}`;
            return `
                <div class="tariff-test-fuel" data-fuel="${escapeAttr(f.fuel)}">
                    <div class="tariff-test-head">
                        <h3>${ENERGY_ICONS[f.fuel] || ENERGY_ICONS.electricity}${name}</h3>
                        <span class="settings-hint">${kwhText(u.kwh)} over ${u.days} days, ${period}</span>
                    </div>
                    <div class="tariff-test-inputs">
                        <label>Standing charge <span class="settings-hint">p/day</span>
                            <input type="number" inputmode="decimal" min="0" step="0.01" data-field="standing" value="${+u.standing.toFixed(3)}"
                                oninput="renderTariffTestResults()"></label>
                        <label>Unit rate <span class="settings-hint">p/kWh</span>
                            <input type="number" inputmode="decimal" min="0" step="0.01" data-field="rate" value="${+u.rate.toFixed(3)}"
                                oninput="renderTariffTestResults()"></label>
                    </div>
                    <p class="settings-hint">Now: ${penceText(u.standing)}/day and ${penceText(u.rate)}/kWh${
                        u.estimated ? ' (the average of your rates, as your bills worked out, since how much was on each isn\'t known)' : ''}</p>
                    <div class="tariff-test-result"></div>
                </div>`;
        }).join('') + '<div id="tariff-test-total" class="tariff-test-total"></div>';
        tariffTestFuels = fuels;
        renderTariffTestResults();
    }
    document.getElementById('tariff-test-modal').style.display = 'flex';
    body.querySelector('input')?.focus();
}

let tariffTestFuels = [];

function closeTariffTest() {
    document.getElementById('tariff-test-modal').style.display = 'none';
}

// "£12.34 cheaper" / "£12.34 dearer" / "The same", for new minus current in pence
function tariffTestDifference(diff, current) {
    if (Math.abs(diff) < 0.5) return '<span class="tariff-test-diff">The same</span>';
    const pct = current ? ` (${Math.abs(Math.round(diff / current * 100))}%)` : '';
    return `<span class="tariff-test-diff ${diff < 0 ? 'cheaper' : 'dearer'}">${pounds(Math.abs(diff))} a year ${diff < 0 ? 'cheaper' : 'dearer'}${pct}</span>`;
}

function renderTariffTestResults() {
    let current = 0, next = 0, complete = true;
    for (const { f, u } of tariffTestFuels) {
        const el = document.querySelector(`#tariff-test-body .tariff-test-fuel[data-fuel="${f.fuel}"]`);
        if (!el) continue;
        const read = field => { const v = parseFloat(el.querySelector(`[data-field="${field}"]`).value); return Number.isFinite(v) && v >= 0 ? v : null; };
        const standing = read('standing'), rate = read('rate');
        const now = tariffTestCost(u, u.standing, u.rate);
        const out = el.querySelector('.tariff-test-result');
        if (standing === null || rate === null) {
            out.innerHTML = '<p class="settings-hint">Enter a standing charge and unit rate to compare.</p>';
            complete = false;
            continue;
        }
        const then = tariffTestCost(u, standing, rate);
        current += now.total;
        next += then.total;
        const perMonth = p => pounds(p / u.months.length);
        out.innerHTML = `
            <table class="tariff-test-table">
                <thead><tr><th></th><th class="num">Current</th><th class="num">New</th></tr></thead>
                <tbody>
                    <tr><td>Units</td><td class="num">${pounds(now.units)}</td><td class="num">${pounds(then.units)}</td></tr>
                    <tr><td>Standing charges</td><td class="num">${pounds(now.standing)}</td><td class="num">${pounds(then.standing)}</td></tr>
                    <tr class="total"><td>Total</td><td class="num">${pounds(now.total)}</td><td class="num">${pounds(then.total)}</td></tr>
                    <tr><td>Per month</td><td class="num">${perMonth(now.total)}</td><td class="num">${perMonth(then.total)}</td></tr>
                </tbody>
            </table>
            ${tariffTestDifference(then.total - now.total, now.total)}`;
    }
    const total = document.getElementById('tariff-test-total');
    if (total) {
        total.hidden = tariffTestFuels.length < 2 || !complete;
        total.innerHTML = `<span>Both together: ${pounds(current)} now, ${pounds(next)} on the new charges</span>
            ${tariffTestDifference(next - current, current)}`;
    }
}

// The tariff on the meter: its unit rate (or each rate of a multi-rate one, such as day and night) and
// the standing charge, which the costs shown include
function energyTariff(f) {
    const t = f.tariff;
    if (!t || (!t.rates.length && t.standingCharge == null)) return '';
    const multi = t.rates.length > 1;
    const rates = t.rates.map((r, i) => `
        <div><span>${multi ? `Rate ${r.tier ?? i + 1}` : 'Unit rate'}</span><b>${penceText(r.rate)}/kWh</b>${
            r.ratePerM3 != null ? `${penceText(r.ratePerM3)}/m³` : ''}</div>`).join('');
    // A month's worth is this month's: its number of days at the daily charge
    const now = new Date();
    const monthDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const standing = t.standingCharge != null ? `
        <div><span>Standing charge</span><b>${penceText(t.standingCharge)}/day</b>${f.hasCost ? 'included in costs' : ''}</div>
        <div><span>Standing charge per month</span><b>${pounds(t.standingCharge * monthDays)}</b>${
            now.toLocaleDateString([], { month: 'long' })}, ${monthDays} days</div>` : '';
    const kind = multi ? `${t.rates.length}-rate tariff` : t.type === 'flatrate' ? 'Single rate, all day' : 'Tariff';
    return `
            <div class="energy-tariff">
                <div class="energy-section-label">${kind}${t.from ? `, since ${shortDate(t.from)}` : ''}</div>
                <div class="energy-totals">${rates}${standing}</div>
            </div>`;
}

const periodAverage = periods => {
    const used = periods.filter(p => p.kwh > 0);
    return used.length ? { kwh: used.reduce((s, p) => s + p.kwh, 0) / used.length, pence: used.reduce((s, p) => s + p.pence, 0) / used.length } : { kwh: 0, pence: 0 };
};

// Today so far beside each of the 7 days before it; the line on each day's bar is where it had got to by this time
function energyTodayPane(f) {
    const weekday = d => new Date(`${d.date}T12:00:00`).toLocaleDateString([], { weekday: 'short' }).slice(0, 2);
    const days = [...f.recentDays, { date: '', ...f.today }];
    const by = f.today.dataTo ? `by ${clockTime(f.today.dataTo)}` : 'by this time';
    const average = periodAverage(f.recentDays);
    const yesterday = f.recentDays[f.recentDays.length - 1];
    return `
            <div class="energy-pane">
                <div class="energy-pane-title">Today vs the last ${f.recentDays.length} days</div>
                ${energyFigures(f, f.today)}
                ${f.today.dataTo ? energySoFarComparison(f.today.kwh, f.recentDays, 'day', 'by this time') : '<div class="energy-compare">No readings for today yet</div>'}
                <div class="energy-section-label energy-legend">Daily totals${f.today.dataTo ? energyMarkLegend(by) : ''}</div>
                ${energyTotalsBars(f, days, d => d.date ? `${weekday(d)} ${shortDate(d.date)}` : 'Today so far', (d, latest) => latest ? 'Today' : weekday(d),
                    { mark: d => d.date && f.today.dataTo && d.kwh ? { kwh: d.byNow, text: `${by[0].toUpperCase()}${by.slice(1)}: ${kwhText(d.byNow)}` } : null })}
                <div class="energy-totals">
                    <div><span>Daily average</span><b>${kwhText(average.kwh)}</b>${f.hasCost ? pounds(average.pence) : ''}</div>
                    <div><span>Yesterday</span><b>${kwhText(yesterday.kwh)}</b>${f.hasCost ? pounds(yesterday.pence) : ''}</div>
                </div>
            </div>`;
}

// This week so far (from Monday) beside each of the 7 weeks before it, marked where they'd got to by the same point
function energyThisWeekPane(f) {
    const weeks = [...f.weeks, { ...f.thisWeek, to: '' }];
    const average = periodAverage(f.weeks);
    const lastWeek = f.weeks[f.weeks.length - 1];
    return `
            <div class="energy-pane">
                <div class="energy-pane-title">This week vs the last ${f.weeks.length} weeks</div>
                ${energyFigures(f, f.thisWeek)}
                ${energySoFarComparison(f.thisWeek.kwh, f.weeks, 'week', 'by this point in the week')}
                <div class="energy-section-label energy-legend">Weekly totals, from Monday${energyMarkLegend('by the same point')}</div>
                ${energyTotalsBars(f, weeks, w => w.to ? `${shortDate(w.from)} – ${shortDate(w.to)}` : `This week so far, from ${shortDate(w.from)}`,
                    (w, latest) => latest ? 'This' : shortDate(w.from),
                    { mark: w => w.to && w.kwh ? { kwh: w.byNow, text: `By the same point: ${kwhText(w.byNow)}` } : null })}
                <div class="energy-totals">
                    <div><span>Weekly average</span><b>${kwhText(average.kwh)}</b>${f.hasCost ? pounds(average.pence) : ''}</div>
                    <div><span>Last week</span><b>${kwhText(lastWeek.kwh)}</b>${f.hasCost ? pounds(lastWeek.pence) : ''}</div>
                </div>
            </div>`;
}

// The last 30 days day by day, compared with the 30 before them, then the calendar months' totals
function energyMonthPane(f, name) {
    if (!f.last30?.length) return '';
    const total = f.last30.reduce((sum, d) => ({ kwh: sum.kwh + d.kwh, pence: sum.pence + d.pence }), { kwh: 0, pence: 0 });
    const days = f.last30.filter(d => d.kwh > 0);
    const average = days.length ? { kwh: total.kwh / days.length, pence: total.pence / days.length } : { kwh: 0, pence: 0 };
    const busiest = days.reduce((top, d) => d.kwh > top.kwh ? d : top, { kwh: 0 });
    const first = f.last30[0].date, last = f.last30[f.last30.length - 1].date;
    // Every 7th day labelled, counting back from yesterday
    const dayLabel = (d, i) => (f.last30.length - 1 - i) % 7 ? '' : +d.date.slice(8);
    const change = f.previous30?.kwh ? Math.round((total.kwh / f.previous30.kwh - 1) * 100) : null;
    const compare = change === null ? '<div class="energy-compare">Not enough history to compare yet</div>'
        : `<div class="energy-compare ${change > 0 ? 'up' : change < 0 ? 'down' : ''}">${change === 0 ? 'Same as' : `${Math.abs(change)}% ${change > 0 ? 'more than' : 'less than'}`} the 30 days before, ${kwhText(f.previous30.kwh)}</div>`;
    return `
            <div class="energy-pane wide">
                <div class="energy-pane-title">Last 30 days, ${shortDate(first)} – ${shortDate(last)}</div>
                ${energyFigures(f, total)}
                ${compare}
                ${energyDailyPlot(f, f.last30, `${name} use per day over the last 30 days`, dayLabel, true)}
                ${f.months?.length ? `<div class="energy-section-label energy-legend">Monthly totals, last ${f.months.length} months
                    ${f.months.some(m => m.lastYear) ? energyMarkLegend('a year earlier') : ''}</div>
                ${energyTotalsBars(f, f.months, m => `${monthName(m.month)} ${m.month.slice(0, 4)}`, m => monthName(m.month, 'short').slice(0, 3), {
                    dense: true,
                    mark: m => {
                        const change = yearChange(m);
                        return change === null ? null : { kwh: m.lastYear.kwh, text: `A year earlier: ${kwhText(m.lastYear.kwh)}${costText(f, m.lastYear.pence)} (${change > 0 ? '+' : ''}${change}%)` };
                    },
                })}` : ''}
                <div class="energy-totals">
                    <div><span>Daily average</span><b>${kwhText(average.kwh)}</b>${f.hasCost ? pounds(average.pence) : ''}</div>
                    <div><span>Busiest day</span><b>${kwhText(busiest.kwh)}</b>${busiest.date ? shortDate(busiest.date) : ''}</div>
                    <div><span>This month so far</span><b>${kwhText(f.month.kwh)}</b>${f.hasCost ? pounds(f.month.pence) : ''}</div>
                </div>
            </div>`;
}

function plugCard(p) {
    const i = smartHomePlugs.indexOf(p);
    const single = p.outlets.length === 1;
    const anyOn = p.outlets.some(o => o.on);
    const outletBtn = (o, label) => `
        <button type="button" class="plug-switch ${o.on ? 'on' : ''}" data-plug="${i}" data-outlet="${escapeHtml(o.id)}"
            onclick="togglePlugOutlet(this)" ${p.online === false ? 'disabled' : ''} aria-pressed="${o.on}">
            <span class="plug-switch-label">${label}</span><span class="plug-switch-state">${o.on ? 'On' : 'Off'}</span>
        </button>
        ${typeof o.brightness === 'number' ? `
        <label class="plug-brightness" title="Brightness">
            <input type="range" min="1" max="100" step="1" value="${o.brightness}" data-plug="${i}"
                oninput="previewPlugBrightness(this)" onchange="setPlugBrightness(this)" ${p.online === false ? 'disabled' : ''}
                aria-label="Brightness of ${escapeHtml(p.name)}">
            <span class="plug-brightness-value">${o.brightness}%</span>
        </label>` : ''}`;
    return `
        <div class="plug-card ${anyOn ? 'on' : ''} ${p.supported && p.online !== false ? '' : 'unavailable'}">
            <div class="plug-card-head">
                <div class="plug-card-icon">${deviceIcon(p)}</div>
                <div class="plug-card-title">
                    <div class="plug-card-name">${escapeHtml(p.name)}</div>
                    <div class="plug-card-status">${plugStatusLine(p)}</div>
                </div>
                ${p.hasTimers && p.online !== false ? (spans => spans
                    ? `<button type="button" class="plug-card-timers dials" onclick="openPlugTimers(${i})"
                        title="${scheduleSpansText(spans)} · Timers" aria-label="Timers for ${escapeHtml(p.name)}. ${scheduleSpansText(spans)}">${scheduleDialsSvg(spans)}</button>`
                    : `<button type="button" class="plug-card-timers" onclick="openPlugTimers(${i})"
                        title="Timers" aria-label="Timers for ${escapeHtml(p.name)}">${TIMER_ICON}</button>`)(scheduledOnToday(p.schedules)) : ''}
            </div>
            ${p.supported && p.outlets.length ? `<div class="plug-card-outlets ${single ? 'single' : ''}">
                ${p.outlets.map((o, n) => outletBtn(o, single ? 'Power' : escapeHtml(o.name || `Outlet ${n + 1}`))).join('')}
                ${p.hasScenes ? `
                <button type="button" class="plug-scene" onclick="openPlugScenes(${i})" ${p.online === false ? 'disabled' : ''}
                    aria-label="Scenes for ${escapeHtml(p.name)}">
                    ${SCENE_ICON}<span class="plug-scene-name">${anyOn && p.scene ? escapeHtml(p.scene) : 'Choose a scene'}</span><span aria-hidden="true">›</span>
                </button>` : ''}
            </div>` : ''}
            ${p.needsLogin ? '<button type="button" class="btn-control btn-small" onclick="openPlugSettings()">Set TP-Link Login</button>' : ''}
        </div>`;
}

// Energy history: clicking a plug's power reading shows what it has used today, over the last 30 days
// and over the last 12 months, from the totals the plug keeps itself.
let plugEnergy = null; // { plug, energy, error }

async function openPlugEnergy(i) {
    const plug = smartHomePlugs[i];
    if (!plug) return;
    const state = plugEnergy = { plug, energy: null, error: null };
    document.getElementById('plug-energy-name').textContent = plug.name;
    document.getElementById('plug-energy-modal').style.display = 'flex';
    renderPlugEnergy();
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(plug.id)}/energy`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        state.energy = data.energy;
    } catch (err) {
        state.error = err.message;
    }
    if (plugEnergy === state) renderPlugEnergy();
}

function closePlugEnergy() {
    document.getElementById('plug-energy-modal').style.display = 'none';
    plugEnergy = null;
}

function renderPlugEnergy() {
    const body = document.getElementById('plug-energy-body');
    const { energy, error } = plugEnergy;
    const message = error ? `Couldn't read the energy history: ${escapeHtml(error)}`
        : !energy ? 'Reading the energy history...'
            : ![...energy.days, ...energy.months].some(p => p.kwh > 0) ? 'This plug has no energy history yet.' : '';
    if (message) {
        body.innerHTML = `<div class="smarthome-status">${message}</div>`;
        return;
    }
    const { hours, days, months } = energy;
    const f = { hasCost: false };
    const sum = periods => ({ kwh: periods.reduce((s, p) => s + p.kwh, 0) });
    const hourText = h => `${String(h).padStart(2, '0')}:00`;
    const pane = (title, total, plot) => `
        <div class="energy-pane">
            <div class="energy-pane-title">${title}</div>
            ${energyFigures(f, total)}
            ${plot}
        </div>`;
    body.innerHTML =
        pane('Today', days[days.length - 1], hours ? energyDailyPlot(f, hours, 'Use per hour today',
            h => h.hour % 6 ? '' : hourText(h.hour), true, h => `${hourText(h.hour)} – ${hourText((h.hour + 1) % 24)}`) : '')
        + pane('Last 30 days', sum(days), energyDailyPlot(f, days, 'Use per day over the last 30 days',
            // Every 7th day labelled, counting back from today
            (d, i) => (days.length - 1 - i) % 7 ? '' : +d.date.slice(8), true))
        + pane('Last 12 months', sum(months), energyDailyPlot(f, months, 'Use per month over the last 12 months',
            m => monthName(m.month, 'short').slice(0, 3), true, m => `${monthName(m.month)} ${m.month.slice(0, 4)}`));
}

// A plug with Confirm ticked in its settings asks before it's switched, dimmed or its scene changed
const confirmPlugControl = (p, question) => !p.confirm || confirm(question);

async function togglePlugOutlet(btn) {
    const p = smartHomePlugs[+btn.dataset.plug];
    const outlet = p?.outlets.find(o => o.id === btn.dataset.outlet);
    if (!outlet) return;
    const on = !outlet.on;
    const what = outlet.name && outlet.name !== p.name && p.outlets.length > 1 ? `${p.name} (${outlet.name})` : p.name;
    if (!confirmPlugControl(p, `Turn ${what} ${on ? 'on' : 'off'}?`)) return;
    outlet.on = on; // show it straight away; the reply has the real state
    renderSmartHome();
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(p.id)}/outlets/${encodeURIComponent(outlet.id)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ on })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        const i = smartHomePlugs.findIndex(x => x.id === p.id);
        if (i >= 0) smartHomePlugs[i] = data.plug;
    } catch (err) {
        outlet.on = !on;
        showToast(`Couldn't switch ${p.name}: ${err.message}`, 'error', 5000);
    }
    renderSmartHome();
}

function previewPlugBrightness(input) {
    smartHomeDragging = true;
    input.nextElementSibling.textContent = `${input.value}%`;
}

async function setPlugBrightness(input) {
    smartHomeDragging = false;
    const p = smartHomePlugs[+input.dataset.plug];
    if (!p) return;
    if (!confirmPlugControl(p, `Set ${p.name} to ${input.value}%?`)) { renderSmartHome(); return; }
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(p.id)}/brightness`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: +input.value })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        const i = smartHomePlugs.findIndex(x => x.id === p.id);
        if (i >= 0) smartHomePlugs[i] = data.plug;
    } catch (err) {
        showToast(`Couldn't dim ${p.name}: ${err.message}`, 'error', 5000);
    }
    renderSmartHome();
}

// Scenes dialog for Twinkly lights: pick one of the movies uploaded from the Twinkly app, the
// playlist, a built-in effect or a plain colour (see "Scenes" in lib/smart-home/twinkly.js).
// Choosing one also turns the lights on.
const SCENE_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2a2 2 0 0 0-1.5 3.3A1.6 1.6 0 0 1 12 22Z"></path>
    <circle cx="7.5" cy="11" r="1.2"></circle><circle cx="10.5" cy="7" r="1.2"></circle><circle cx="15.5" cy="7.5" r="1.2"></circle></svg>`;
const SCENE_COLOURS = ['#ff0000', '#ff6a00', '#ffc800', '#00ff3c', '#00c8ff', '#0040ff', '#a000ff', '#ff0090', '#ffffff', '#ffb46b'];
let plugScenes = null; // { plug, scenes, busy, error }

const hexToRgb = hex => ({ red: parseInt(hex.slice(1, 3), 16), green: parseInt(hex.slice(3, 5), 16), blue: parseInt(hex.slice(5, 7), 16) });
const rgbToHex = c => `#${[c.red, c.green, c.blue].map(v => v.toString(16).padStart(2, '0')).join('')}`;

async function openPlugScenes(i) {
    const plug = smartHomePlugs[i];
    if (!plug) return;
    const state = plugScenes = { plug, scenes: null, busy: false, error: null };
    document.getElementById('plug-scenes-name').textContent = plug.name;
    document.getElementById('plug-scenes-modal').style.display = 'flex';
    renderPlugScenes();
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(plug.id)}/scenes`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        state.scenes = data.scenes;
    } catch (err) {
        state.error = err.message;
    }
    if (plugScenes === state) renderPlugScenes();
}

function closePlugScenes() {
    document.getElementById('plug-scenes-modal').style.display = 'none';
    plugScenes = null;
}

// { kind: 'movie' | 'playlist' | 'effect', id } or { kind: 'color', color }
async function choosePlugScene(choice) {
    const state = plugScenes;
    if (!state || state.busy) return;
    if (!confirmPlugControl(state.plug, `Change the scene on ${state.plug.name}?`)) return;
    state.busy = true;
    renderPlugScenes();
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(state.plug.id)}/scene`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(choice)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (data.scenes) state.scenes = data.scenes;
        const i = smartHomePlugs.findIndex(x => x.id === state.plug.id);
        if (i >= 0) { smartHomePlugs[i] = data.plug; renderSmartHome(); }
    } catch (err) {
        showToast(`Couldn't change the scene: ${err.message}`, 'error', 5000);
    } finally {
        state.busy = false;
        if (plugScenes === state) renderPlugScenes();
    }
}

function choosePlugSceneColour(hex) {
    choosePlugScene({ kind: 'color', color: hexToRgb(hex) });
}

function renderPlugScenes() {
    const body = document.getElementById('plug-scenes-body');
    const state = plugScenes;
    if (!body || !state) return;
    const s = state.scenes;
    if (!s) {
        body.innerHTML = `<div class="smarthome-status">${state.error ? `Couldn't read the scenes: ${escapeHtml(state.error)}` : 'Reading the scenes...'}</div>`;
        return;
    }
    const disabled = state.busy ? 'disabled' : '';
    const option = (kind, item, current) => `
        <button type="button" class="scene-option ${current ? 'current' : ''}" ${disabled} aria-pressed="${current}"
            onclick='choosePlugScene(${JSON.stringify({ kind, id: item.id })})'>${escapeHtml(item.name)}</button>`;
    const section = (title, content) => `<div class="plug-timers-section"><h4>${title}</h4>${content}</div>`;
    let html = s.mode === 'off' ? '<div class="settings-hint">The lights are off. Choosing a scene turns them on.</div>' : '';

    html += section('Movies', `<div class="scene-options">${s.movies.map(m =>
        option('movie', m, s.mode === 'movie' && (m.id === null || m.id === s.movie))).join('')}</div>`);

    if (s.playlist.length) {
        html += section('Playlist', `
            <button type="button" class="btn-control btn-small ${s.mode === 'playlist' ? 'primary' : ''}" ${disabled}
                onclick='choosePlugScene({"kind":"playlist"})'>${s.mode === 'playlist' ? 'Playing playlist' : 'Play Playlist'}</button>
            <div class="scene-options">${s.playlist.map(m =>
                option('playlist', m, s.mode === 'playlist' && m.id === s.playlistEntry)).join('')}</div>`);
    }

    if (s.effects.length) {
        html += section('Effects', `<div class="scene-options">${s.effects.map(m =>
            option('effect', m, s.mode === 'effect' && m.id === s.effect)).join('')}</div>`);
    }

    const colour = s.color ? rgbToHex(s.color) : '#ffb46b';
    html += section('Colour', `
        <div class="scene-colours">
            ${SCENE_COLOURS.map(c => `<button type="button" class="scene-swatch ${s.mode === 'color' && c === colour ? 'current' : ''}"
                style="background:${c}" ${disabled} onclick="choosePlugSceneColour('${c}')" aria-label="Colour ${c}"></button>`).join('')}
            <label class="scene-swatch scene-custom ${s.mode === 'color' && !SCENE_COLOURS.includes(colour) ? 'current' : ''}" title="Any colour"
                style="background:${colour}"><input type="color" value="${colour}" ${disabled}
                onchange="choosePlugSceneColour(this.value)" aria-label="Any colour"></label>
        </div>`);

    html += `<div class="settings-hint">Scenes sent to the lights from the ${escapeHtml(state.plug.brand)} app appear under Movies.${
        state.plug.members?.length ? ' Paired units change too, where they have the same scene.' : ''}</div>`;
    body.innerHTML = html;
}

// Timers dialog: the countdown and schedules kept on the device itself (see "Timers" in
// lib/smart-home/index.js), so they run even when AMMUI isn't.
const TIMER_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="13" r="8"></circle><path d="M12 9v4l2.5 2.5M9 2h6"></path></svg>`;
const COUNTDOWN_CHOICES = [15, 30, 60, 120, 240, 480];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // days are kept Sunday first; shown Monday first
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
let plugTimers = null; // { plug, timers, editing: rule id | 'new' | null, busy }
let plugTimersTick = null;

const clockText = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const durationText = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;

function daysText(days) {
    if (!days) return 'Once';
    const key = days.map(d => d ? 1 : 0).join('');
    if (key === '1111111') return 'Every day';
    if (key === '0111110') return 'Weekdays';
    if (key === '1000001') return 'Weekends';
    return WEEK_ORDER.filter(d => days[d]).map(d => DAY_NAMES[d]).join(', ');
}

function scheduleTimeText(rule) {
    if (!rule.at) return clockText(rule.minute);
    const name = rule.at.type === 'sunrise' ? 'Sunrise' : 'Sunset';
    return rule.at.offset ? `${name} ${rule.at.offset > 0 ? '+' : '−'}${Math.abs(rule.at.offset)} min` : name;
}

// When today's schedules leave the device on, as [start, end] minutes after midnight, or null
// if it has no fixed-time schedules to go by. A day starts in the state the last earlier
// schedule left it in, looking back up to a week. Sunrise/sunset and one-off rules are left out.
function scheduledOnToday(schedules, now = new Date()) {
    const rules = (schedules || []).filter(r => r.enabled && !r.at && r.days);
    if (!rules.length) return null;
    const eventsOn = day => rules.filter(r => r.days[day]).sort((a, b) => a.minute - b.minute);
    const today = now.getDay();
    let start = null;
    for (let back = 1; back <= 7; back++) {
        const earlier = eventsOn((today - back + 7) % 7);
        if (earlier.length) { start = earlier[earlier.length - 1].on ? 0 : null; break; }
    }
    const spans = [];
    for (const r of eventsOn(today)) {
        if (r.on && start === null) start = r.minute;
        else if (!r.on && start !== null) {
            if (r.minute > start) spans.push([start, r.minute]);
            start = null;
        }
    }
    if (start !== null) spans.push([start, 1440]);
    return spans;
}

// A 12-hour clock face for the current half of the day, labelled AM or PM, shaded where the
// device is scheduled on, with a hand at the current time.
function scheduleDialsSvg(spans, now = new Date()) {
    const r = 12, cx = 14, cy = 14, nowMin = now.getHours() * 60 + now.getMinutes();
    const from = nowMin < 720 ? 0 : 720;
    const point = (m, radius = r) => {
        const a = (m / 720) * 2 * Math.PI;
        return [(cx + radius * Math.sin(a)).toFixed(2), (cy - radius * Math.cos(a)).toFixed(2)];
    };
    const shading = spans.map(([s, e]) => [Math.max(s, from), Math.min(e, from + 720)])
        .filter(([s, e]) => e > s)
        .map(([s, e]) => {
            if (e - s >= 720) return `<circle class="dial-on" cx="${cx}" cy="${cy}" r="${r}"></circle>`;
            const [x1, y1] = point(s - from), [x2, y2] = point(e - from);
            return `<path class="dial-on" d="M${cx} ${cy}L${x1} ${y1}A${r} ${r} 0 ${e - s > 360 ? 1 : 0} 1 ${x2} ${y2}Z"></path>`;
        }).join('');
    const ticks = [0, 180, 360, 540].map(m => {
        const [x1, y1] = point(m, r - 2.5), [x2, y2] = point(m);
        return `<line class="dial-tick" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"></line>`;
    }).join('');
    const [hx, hy] = point(nowMin - from, r - 1.5);
    return `<svg class="schedule-dials" width="28" height="38" viewBox="0 0 28 38" aria-hidden="true">
        <circle class="dial-face" cx="${cx}" cy="${cy}" r="${r}"></circle>${shading}${ticks}
        <line class="dial-hand" x1="${cx}" y1="${cy}" x2="${hx}" y2="${hy}"></line><circle class="dial-hub" cx="${cx}" cy="${cy}" r="1.6"></circle>
        <text class="dial-label" x="${cx}" y="36">${from ? 'PM' : 'AM'}</text></svg>`;
}

function scheduleSpansText(spans) {
    if (!spans.length) return 'Scheduled off all day today';
    return `Scheduled on today ${spans.map(([s, e]) => `${clockText(s)}–${e === 1440 ? '24:00' : clockText(e)}`).join(', ')}`;
}

function openPlugTimers(i) {
    const plug = smartHomePlugs[i];
    if (!plug) return;
    plugTimers = { plug, timers: null, editing: null, busy: false };
    document.getElementById('plug-timers-name').textContent = plug.name;
    document.getElementById('plug-timers-modal').style.display = 'flex';
    renderPlugTimers();
    plugTimersRequest('GET', 'timers');
    clearInterval(plugTimersTick);
    plugTimersTick = setInterval(updateCountdownText, 15000);
}

function closePlugTimers() {
    document.getElementById('plug-timers-modal').style.display = 'none';
    clearInterval(plugTimersTick);
    plugTimers = null;
}

// Sends a change (or the first read) and shows the timers the device replies with.
async function plugTimersRequest(method, path, body) {
    const state = plugTimers;
    if (!state || state.busy) return false;
    state.busy = true;
    renderPlugTimers();
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(state.plug.id)}/${path}`, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        state.timers = data.timers;
        state.error = null;
        // Keep the card's dials in step
        const card = smartHomePlugs.find(x => x.id === state.plug.id);
        if (card) { card.schedules = data.timers.schedules; renderSmartHome(); }
        return true;
    } catch (err) {
        if (state.timers) showToast(`Couldn't change the timers: ${err.message}`, 'error', 5000);
        else state.error = err.message;
        return false;
    } finally {
        state.busy = false;
        if (plugTimers === state) renderPlugTimers();
    }
}

function countdownLeftText(c) {
    const left = Math.max(1, Math.round((c.endsAt - Date.now()) / 60000));
    const at = new Date(c.endsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `Turns ${c.on ? 'on' : 'off'} in ${durationText(left)} (at ${at})`;
}

function updateCountdownText() {
    const el = document.getElementById('plug-countdown-left');
    const c = plugTimers?.timers?.countdown;
    if (!el || !c) return;
    if (c.endsAt <= Date.now()) plugTimersRequest('GET', 'timers');
    else el.textContent = countdownLeftText(c);
}

function renderPlugTimers() {
    const body = document.getElementById('plug-timers-body');
    const state = plugTimers;
    if (!body || !state) return;
    const { timers, busy } = state;
    if (!timers) {
        body.innerHTML = `<div class="smarthome-status">${state.error ? `Couldn't read the timers: ${escapeHtml(state.error)}` : 'Reading the timers...'}</div>`;
        return;
    }
    const { limits } = timers;
    const disabled = busy ? 'disabled' : '';
    let html = '';

    if (limits.countdown) {
        const c = timers.countdown;
        html += `<div class="plug-timers-section"><h4>Countdown</h4>${c ? `
            <div class="plug-timers-row">
                <span id="plug-countdown-left" class="plug-timers-countdown">${countdownLeftText(c)}</span>
                <button type="button" class="btn-control btn-small ghost" onclick="cancelPlugCountdown()" ${disabled}>Cancel</button>
            </div>` : `
            <div class="plug-timers-row">
                <select id="plug-countdown-action" class="plug-timers-input" aria-label="Action">
                    <option value="off" ${state.plug.outlets.some(o => o.on) ? 'selected' : ''}>Turn off</option>
                    <option value="on" ${state.plug.outlets.some(o => o.on) ? '' : 'selected'}>Turn on</option>
                </select>
                <span>in</span>
                <select id="plug-countdown-minutes" class="plug-timers-input" aria-label="After">
                    ${COUNTDOWN_CHOICES.map(m => `<option value="${m}" ${m === 60 ? 'selected' : ''}>${durationText(m)}</option>`).join('')}
                </select>
                <button type="button" class="btn-control btn-small primary" onclick="startPlugCountdown()" ${disabled}>Start</button>
            </div>`}</div>`;
    }

    const full = timers.schedules.length >= limits.maxSchedules;
    html += `<div class="plug-timers-section"><h4>Schedule</h4>
        ${timers.schedules.length ? '' : '<div class="plug-timers-empty">No schedules yet.</div>'}
        ${timers.schedules.map(r => state.editing === r.id ? scheduleForm(r, limits, busy) : `
            <div class="plug-schedule ${r.enabled ? '' : 'off'}">
                ${limits.onePerAction ? '' : `<input type="checkbox" ${r.enabled ? 'checked' : ''} ${disabled}
                    onchange="togglePlugSchedule('${escapeHtml(r.id)}', this.checked)" aria-label="Enabled">`}
                <span class="plug-schedule-time">${escapeHtml(scheduleTimeText(r))}</span>
                <span class="plug-schedule-what"><b>${r.on ? 'On' : 'Off'}</b> · ${daysText(r.days)}</span>
                <button type="button" class="btn-control btn-small ghost" onclick="editPlugSchedule('${escapeHtml(r.id)}')" ${disabled}>Edit</button>
                <button type="button" class="btn-control btn-small ghost" onclick="deletePlugSchedule('${escapeHtml(r.id)}')" ${disabled}
                    aria-label="Delete">✕</button>
            </div>`).join('')}
        ${state.editing === 'new' ? scheduleForm(null, limits, busy) : full ? '' : `
            <button type="button" class="btn-control btn-small" onclick="editPlugSchedule('new')" ${disabled}>Add Schedule</button>`}
        </div>
        <div class="settings-hint">${limits.onePerAction
            ? 'These lights keep one daily on time and one daily off time.'
            : 'Kept on the plug, so they run even when AMMUI is off.'} Timers set in the ${escapeHtml(state.plug.brand)} app show here too.</div>`;
    body.innerHTML = html;
}

function scheduleForm(rule, limits, busy) {
    const on = rule ? rule.on : true;
    const days = rule?.days || [true, true, true, true, true, true, true];
    return `
        <div class="plug-schedule-form">
            <div class="plug-timers-row">
                <select id="plug-schedule-action" class="plug-timers-input" aria-label="Action">
                    <option value="on" ${on ? 'selected' : ''}>Turn on</option>
                    <option value="off" ${on ? '' : 'selected'}>Turn off</option>
                </select>
                <span>at</span>
                <input type="time" id="plug-schedule-time" class="plug-timers-input" value="${rule && !rule.at ? clockText(rule.minute) : ''}" required>
            </div>
            ${limits.days ? `<div class="plug-schedule-days" role="group" aria-label="Days">
                ${WEEK_ORDER.map(d => `<label class="plug-day" title="${DAY_NAMES[d]}">
                    <input type="checkbox" data-day="${d}" ${days[d] ? 'checked' : ''}><span>${DAY_LETTERS[d]}</span></label>`).join('')}
            </div>` : ''}
            <div class="plug-timers-row end">
                <button type="button" class="btn-control btn-small ghost" onclick="editPlugSchedule(null)">Cancel</button>
                <button type="button" class="btn-control btn-small primary" onclick="savePlugSchedule()" ${busy ? 'disabled' : ''}>Save</button>
            </div>
        </div>`;
}

function startPlugCountdown() {
    plugTimersRequest('POST', 'countdown', {
        on: document.getElementById('plug-countdown-action').value === 'on',
        minutes: +document.getElementById('plug-countdown-minutes').value
    });
}

function cancelPlugCountdown() {
    plugTimersRequest('POST', 'countdown', { on: false, minutes: 0 });
}

function editPlugSchedule(id) {
    if (!plugTimers) return;
    plugTimers.editing = id;
    renderPlugTimers();
}

async function savePlugSchedule() {
    const time = document.getElementById('plug-schedule-time').value;
    if (!time) return showToast('Pick a time', 'error');
    const [h, m] = time.split(':').map(Number);
    const rule = { on: document.getElementById('plug-schedule-action').value === 'on', minute: h * 60 + m };
    const dayBoxes = [...document.querySelectorAll('#plug-timers-body .plug-schedule-days input')];
    if (dayBoxes.length) {
        rule.days = [0, 1, 2, 3, 4, 5, 6].map(d => dayBoxes.find(b => +b.dataset.day === d).checked);
        if (!rule.days.some(Boolean)) return showToast('Pick at least one day', 'error');
    }
    if (plugTimers.editing !== 'new') rule.id = plugTimers.editing;
    if (await plugTimersRequest('POST', 'schedules', rule)) editPlugSchedule(null);
}

function togglePlugSchedule(id, enabled) {
    plugTimersRequest('POST', 'schedules', { id, enabled });
}

function deletePlugSchedule(id) {
    plugTimersRequest('DELETE', `schedules/${encodeURIComponent(id)}`);
}

function openPlugSettings() {
    openSettings('smarthome');
}

// Devices → Smart Home: everything found, with names, hiding and the TP-Link login.
let managedPlugs = [];

async function loadPlugSettings() {
    const list = document.getElementById('manage-plug-list');
    if (!managedPlugs.length) list.innerHTML = '<div class="empty-state-mini">Loading...</div>';
    try {
        const [plugsRes, accountRes] = await Promise.all([fetch('/api/smart-home/plugs?live=1'), fetch('/api/smart-home/account')]);
        managedPlugs = (await plugsRes.json()).plugs || [];
        const account = await accountRes.json();
        document.getElementById('tplink-username').value = account.username || '';
        const password = document.getElementById('tplink-password');
        password.value = '';
        password.placeholder = account.hasPassword ? 'Saved (leave blank to keep)' : '';
        loadGlowAccount();
        loadTadoAccount();
        loadHomeConnectAccount();
    } catch (err) {
        list.innerHTML = `<div class="empty-state-mini">Couldn't load plugs: ${escapeHtml(err.message)}</div>`;
        return;
    }
    renderPlugList();
}

function renderPlugList() {
    const list = document.getElementById('manage-plug-list');
    if (!managedPlugs.length) {
        list.innerHTML = '<div class="empty-state-mini">No plugs found yet. Press Seek to search the network.</div>';
        return;
    }
    list.innerHTML = managedPlugs.map((p, i) => {
        const paired = p.members?.length ? `paired with ${p.members.join(', ')}` : '';
        const details = [p.brand, p.model, p.ip, paired].filter(Boolean).map(escapeHtml).join(' · ');
        const state = plugProblem(p) || (p.online ? 'Connected' : '');
        return `
            <div class="manage-item ${p.hidden ? 'item-disabled' : ''}">
                <div class="manage-item-icon">${deviceIcon(p)}</div>
                <div class="manage-item-info">
                    <div class="manage-item-name-row">
                        <span class="manage-item-name">${escapeHtml(p.name)}</span>
                        <button class="btn-rename" onclick="renamePlug(${i})" title="Rename plug">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                        </button>
                    </div>
                    <span class="manage-item-host">${details}</span>
                    ${state ? `<span class="manage-item-host plug-state ${p.supported && p.online ? 'ok' : ''}">${escapeHtml(state)}</span>` : ''}
                </div>
                <div class="manage-item-actions">
                    <div class="toggle-group" style="display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center;">
                        <label class="plug-confirm-toggle" title="Ask before this plug is switched from the app">
                            <input type="checkbox" ${p.confirm ? 'checked' : ''} onchange="togglePlugConfirm(${i}, this.checked)"> Confirm
                        </label>
                        <button class="btn-toggle ${p.hidden ? 'btn-enable' : 'btn-disable'}" onclick="togglePlugHidden(${i})"
                            title="Show or hide this plug on the Controls tab">${p.hidden ? 'Show' : 'Hide'}</button>
                    </div>
                    <button class="btn-delete" onclick="forgetPlug(${i})" title="Remove this plug">Forget</button>
                </div>
            </div>`;
    }).join('');
}

async function updatePlug(i, changes) {
    const p = managedPlugs[i];
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(p.id)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(changes)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        managedPlugs[i] = data.plug;
        renderPlugList();
        if (appView === 'smarthome') refreshSmartHome();
    } catch (err) {
        showToast(`Couldn't update ${p.name}: ${err.message}`, 'error', 5000);
    }
}

function renamePlug(i) {
    const p = managedPlugs[i];
    const name = prompt('Name for this plug (blank for its own name):', p.customName || p.name);
    if (name !== null) updatePlug(i, { name });
}

function togglePlugHidden(i) {
    updatePlug(i, { hidden: !managedPlugs[i].hidden });
}

function togglePlugConfirm(i, on) {
    updatePlug(i, { confirm: on });
}

async function forgetPlug(i) {
    const p = managedPlugs[i];
    if (!confirm(`Forget ${p.name}? If it's still on the network it will be found again.`)) return;
    try {
        const res = await fetch(`/api/smart-home/plugs/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || res.statusText);
        managedPlugs.splice(i, 1);
        renderPlugList();
        if (appView === 'smarthome') refreshSmartHome();
    } catch (err) {
        showToast(`Couldn't forget ${p.name}: ${err.message}`, 'error', 5000);
    }
}

async function seekPlugs(btn) {
    btn.disabled = true;
    const label = btn.lastChild;
    const original = label.textContent;
    label.textContent = ' Seeking...';
    try {
        const res = await fetch('/api/smart-home/discover', { method: 'POST' });
        if (!res.ok) throw new Error(res.statusText);
        await loadPlugSettings();
    } catch (err) {
        showToast(`Search failed: ${err.message}`, 'error', 5000);
    } finally {
        btn.disabled = false;
        label.textContent = original;
    }
}

async function saveTplinkAccount(btn) {
    const status = document.getElementById('tplink-status');
    btn.disabled = true;
    status.textContent = 'Connecting...';
    try {
        const res = await fetch('/api/smart-home/account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: document.getElementById('tplink-username').value,
                password: document.getElementById('tplink-password').value,
            })
        });
        if (!res.ok) throw new Error((await res.json()).error || res.statusText);
        await loadPlugSettings();
        const tapo = managedPlugs.filter(p => p.type === 'tapo' && p.supported);
        const connected = tapo.filter(p => p.online).length;
        status.textContent = tapo.length ? `Connected to ${connected} of ${tapo.length} Tapo plug${tapo.length !== 1 ? 's' : ''}` : 'Saved';
        if (appView === 'smarthome') refreshSmartHome();
    } catch (err) {
        status.textContent = `Failed: ${err.message}`;
    } finally {
        btn.disabled = false;
    }
}

async function loadGlowAccount() {
    try {
        const account = await (await fetch('/api/energy/account')).json();
        document.getElementById('glow-username').value = account.username || '';
        const password = document.getElementById('glow-password');
        password.value = '';
        password.placeholder = account.hasPassword ? 'Saved (leave blank to keep)' : '';
    } catch (err) {
        document.getElementById('glow-status').textContent = `Couldn't load: ${err.message}`;
    }
}

async function saveGlowAccount(btn) {
    const status = document.getElementById('glow-status');
    btn.disabled = true;
    status.textContent = 'Connecting...';
    try {
        const res = await fetch('/api/energy/account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: document.getElementById('glow-username').value,
                password: document.getElementById('glow-password').value,
            })
        });
        if (!res.ok) throw new Error((await res.json()).error || res.statusText);
        await loadGlowAccount();
        status.textContent = 'Connected';
        if (appView === 'energy') loadEnergy();
    } catch (err) {
        status.textContent = `Failed: ${err.message}`;
    } finally {
        btn.disabled = false;
        loadConfiguredTabs(); // the login is kept even if connecting failed
    }
}

// Fuel Finder (Settings → Integrations): the client id and secret the Petrol tab reads prices with
async function loadFuelFinderAccount() {
    try {
        const account = await (await fetch('/api/fuel/account')).json();
        document.getElementById('fuel-finder-client-id').value = account.clientId || '';
        const secret = document.getElementById('fuel-finder-client-secret');
        secret.value = '';
        secret.placeholder = account.hasSecret ? 'Client secret saved (leave blank to keep)' : 'Client secret';
    } catch (err) {
        document.getElementById('fuel-finder-status').textContent = `Couldn't load: ${err.message}`;
    }
}

async function saveFuelFinderAccount(btn) {
    const status = document.getElementById('fuel-finder-status');
    btn.disabled = true;
    status.textContent = 'Connecting...';
    try {
        const res = await fetch('/api/fuel/account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                clientId: document.getElementById('fuel-finder-client-id').value,
                clientSecret: document.getElementById('fuel-finder-client-secret').value,
            })
        });
        if (!res.ok) throw new Error((await res.json()).error || res.statusText);
        await loadFuelFinderAccount();
        status.textContent = 'Connected';
        if (appView === 'petrol') refreshPetrol();
    } catch (err) {
        status.textContent = `Failed: ${err.message}`;
    } finally {
        btn.disabled = false;
        loadConfiguredTabs(); // the login is kept even if connecting failed
    }
}

function openFuelFinderSettings() {
    openSettings('integrations');
    document.getElementById('fuel-finder-settings').scrollIntoView({ block: 'center' });
}

// Petrol tab: a map of the petrol stations around this device with the price of one fuel on each,
// and the same stations listed cheapest first. Prices come from the government's Fuel Finder scheme
// through the server (lib/fuel-prices.js). Forecourts update them within half an hour of a change.
const PETROL_FUELS = { E10: 'Unleaded', E5: 'Super unleaded', B7_STANDARD: 'Diesel', B7_PREMIUM: 'Premium diesel' };
const PETROL_REFRESH_MS = 5 * 60 * 1000;
const PETROL_LOADING_RETRY_MS = 5000;
const PETROL_STALE_DAYS = 7; // a price unchanged for longer than this may no longer be right
const METRES_PER_MILE = 1609.34;
let petrolFuel = PETROL_FUELS[localStorage.getItem('petrolFuel')] ? localStorage.getItem('petrolFuel') : 'E10';
let petrolRadius = Number(localStorage.getItem('petrolRadius')) || 5;
let petrolPlace = null; // { lat, lon, source: 'device' | 'saved' | 'last' }
let petrolData = null;
let petrolTimer = null;
let petrolMap = null;
let petrolLayer = null; // the station pins
let petrolHere = null; // { dot, circle }
let petrolFitted = ''; // the place and radius the map was last fitted to
const petrolPins = new Map(); // station id -> marker
let petrolSelected = null; // the station whose history shows along the bottom
let petrolHistory = null; // its /api/fuel/history reply

function showPetrol() {
    setAppView('petrol');
    setPetrolFuel(petrolFuel, false);
    document.getElementById('petrol-radius').value = String(petrolRadius);
    petrolMap?.invalidateSize();
    setPetrolPicking(false);
    if (petrolPlace && petrolPlace.source !== 'picked') refreshPetrol();
    else locatePetrol();
}

function setPetrolFuel(fuel, redraw = true) {
    petrolFuel = fuel;
    try { localStorage.setItem('petrolFuel', fuel); } catch { /* not kept; fine */ }
    document.querySelectorAll('#petrol-fuels [data-fuel]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.fuel === fuel);
        btn.setAttribute('aria-selected', btn.dataset.fuel === fuel ? 'true' : 'false');
    });
    if (redraw && petrolData?.stations) renderPetrol(petrolData);
    if (redraw) drawPetrolHistory();
}

function setPetrolRadius(miles) {
    petrolRadius = Number(miles) || 5;
    try { localStorage.setItem('petrolRadius', String(petrolRadius)); } catch { /* not kept; fine */ }
    refreshPetrol();
}

function devicePosition(fresh) {
    return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
        pos => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        reject, { timeout: 15000, maximumAge: fresh ? 0 : 10 * 60 * 1000 }));
}

// Where this device is: the browser's location if it'll share it, else the location in the
// slideshow settings, else wherever it was last found
async function locatePetrol(fresh = false) {
    setPetrolPicking(false);
    const status = document.getElementById('petrol-status');
    status.innerHTML = '<div class="energy-loading"><span class="spinner"></span>Finding where this device is…</div>';
    let place = null;
    let why = '';
    if (!window.isSecureContext) why = 'the browser only shares its location over HTTPS';
    else if (!navigator.geolocation) why = 'this browser can\'t share its location';
    else {
        try {
            place = { ...await devicePosition(fresh), source: 'device' };
        } catch (err) {
            why = err.code === 1 ? 'the browser wasn\'t allowed to share its location' : err.message;
        }
    }
    if (!place) {
        try {
            const sky = (await (await fetch('/api/settings/general')).json()).slideshowSky;
            if (typeof sky?.lat === 'number' && typeof sky?.lon === 'number') place = { lat: sky.lat, lon: sky.lon, source: 'saved' };
        } catch { /* fall through */ }
    }
    if (!place) {
        try {
            const last = JSON.parse(localStorage.getItem('petrolPlace'));
            if (typeof last?.lat === 'number' && typeof last?.lon === 'number') place = { lat: last.lat, lon: last.lon, source: 'last' };
        } catch { /* none */ }
    }
    if (!place) {
        document.getElementById('petrol-body').hidden = true;
        status.textContent = `Couldn't find where this device is: ${why}. Allow it to share its location, or set one under Settings → Slideshow ("Seen from").`;
        return;
    }
    if (place.source === 'device') {
        try { localStorage.setItem('petrolPlace', JSON.stringify({ lat: place.lat, lon: place.lon })); } catch { /* not kept; fine */ }
    } else if (why) {
        showToast(`Using ${place.source === 'saved' ? 'the location from the slideshow settings' : 'where this device was last found'}: ${why}`, 'info', 4000);
    }
    petrolPlace = place;
    refreshPetrol();
}

async function refreshPetrol() {
    clearTimeout(petrolTimer);
    if (appView !== 'petrol' || !petrolPlace) return;
    if (!document.hidden) await loadPetrol();
    if (appView === 'petrol') petrolTimer = setTimeout(refreshPetrol, petrolData?.loading ? PETROL_LOADING_RETRY_MS : PETROL_REFRESH_MS);
}

async function loadPetrol() {
    const { lat, lon } = petrolPlace;
    try {
        const pick = petrolPlace.source === 'picked' ? '&pick=1' : '';
        const res = await fetch(`/api/fuel?lat=${lat}&lon=${lon}&miles=${petrolRadius}${pick}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        petrolData = data;
    } catch (err) {
        petrolData = { configured: true, error: err.message, stations: petrolData?.stations, updated: petrolData?.updated };
    }
    renderPetrol(petrolData);
}

const petrolPrice = p => `${p.toFixed(1)}p`;

// "12 min ago", "3 hours ago", "5 days ago"
function petrolAge(iso) {
    const mins = (Date.now() - new Date(iso)) / 60000;
    if (!(mins >= 0)) return '';
    if (mins < 60) return `${Math.max(1, Math.round(mins))} min ago`;
    if (mins < 48 * 60) return `${Math.round(mins / 60)} hours ago`;
    return `${Math.round(mins / 1440)} days ago`;
}

const petrolIsStale = iso => iso && Date.now() - new Date(iso) > PETROL_STALE_DAYS * 86400000;

function renderPetrol(data) {
    const status = document.getElementById('petrol-status');
    const body = document.getElementById('petrol-body');
    if (!data.configured) {
        body.hidden = true;
        status.textContent = 'Petrol prices aren\'t set up yet. Press Fuel Finder Login to add a free client ID and secret from the government\'s Fuel Finder service.';
        return;
    }
    if (!data.stations) {
        body.hidden = true;
        status.innerHTML = data.loading
            ? '<div class="energy-loading"><span class="spinner"></span>Reading every petrol station in the UK. This only happens the first time and takes a minute or two…</div>'
            : `Couldn't get petrol prices: ${escapeHtml(data.error || 'no reply')}`;
        return;
    }
    status.innerHTML = data.error ? `Couldn't get the latest prices (${escapeHtml(data.error)}), so these may be out of date.` : '';
    body.hidden = false;
    drawPetrolMap(data);
    drawPetrolList(data);
    if (petrolSelected) loadPetrolHistory();
}

// Stations selling the chosen fuel, cheapest first, each banded by where its price sits between the cheapest and dearest
function petrolRanked(data) {
    const selling = data.stations.filter(s => s.prices[petrolFuel] && !s.closed)
        .sort((a, b) => a.prices[petrolFuel].price - b.prices[petrolFuel].price || a.miles - b.miles);
    const prices = selling.map(s => s.prices[petrolFuel].price);
    const min = Math.min(...prices), max = Math.max(...prices);
    return selling.map(s => {
        const t = max > min ? (s.prices[petrolFuel].price - min) / (max - min) : 0;
        return { ...s, band: t <= 0.2 ? 'cheap' : t >= 0.8 ? 'dear' : 'mid' };
    });
}

// Adds the OpenStreetMap background to a Leaflet map (the Petrol tab's and the slideshow's), with a
// message over it when none of the images arrive, as when a network blocks tile.openstreetmap.org.
// Blocked images can also hang without an error, so no image for a while counts too.
const MAP_TILES_WAIT_MS = 15000;

function addMapTiles(map, attribution) {
    const notice = document.createElement('div');
    notice.className = 'map-tiles-error';
    notice.setAttribute('role', 'status');
    notice.textContent = 'Map images can\'t load. Check this device\'s internet connection, and that the network allows tile.openstreetmap.org.';
    notice.hidden = true;
    map.getContainer().appendChild(notice);

    let arrived = false; // an image has loaded since the map last moved
    let timer = null;
    const failed = () => { if (!arrived) notice.hidden = false; };
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution, maxZoom: 18 })
        .on('loading', () => {
            arrived = false;
            clearTimeout(timer);
            timer = setTimeout(failed, MAP_TILES_WAIT_MS);
        })
        .on('tileload', () => {
            arrived = true;
            clearTimeout(timer);
            notice.hidden = true;
        })
        .on('tileerror', failed)
        .on('load', () => clearTimeout(timer))
        .addTo(map);
}

function ensurePetrolMap() {
    if (petrolMap) return;
    petrolMap = L.map('petrol-map', { zoomControl: true, attributionControl: true });
    addMapTiles(petrolMap, '© OpenStreetMap · Prices: Fuel Finder (OGL)');
    petrolLayer = L.layerGroup().addTo(petrolMap);
    petrolMap.on('click', e => { if (petrolPicking) pickPetrolPlace(e.latlng); });
}

// Pick Area: the next click on the map shows the prices around that spot instead of this device.
// It's a one-off: the spot isn't remembered, and Locate (or coming back to the tab) goes back to the device.
let petrolPicking = false;

function setPetrolPicking(on) {
    petrolPicking = on;
    document.getElementById('btn-petrol-pick')?.classList.toggle('primary', on);
    document.getElementById('petrol-map')?.classList.toggle('picking', on);
}

function togglePetrolPick() {
    if (petrolPicking) { setPetrolPicking(false); return; }
    if (!petrolMap || document.getElementById('petrol-body').hidden) {
        showToast('The map isn\'t showing yet', 'info', 3000);
        return;
    }
    setPetrolPicking(true);
    showToast('Click a spot on the map to see the prices around it', 'info', 3000);
}

function pickPetrolPlace({ lat, lng }) {
    setPetrolPicking(false);
    petrolPlace = { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lng * 1e5) / 1e5, source: 'picked' };
    refreshPetrol();
}

document.addEventListener('keydown', e => { if (e.key === 'Escape' && petrolPicking) setPetrolPicking(false); });

function petrolPopup(s) {
    const prices = Object.entries(PETROL_FUELS).filter(([f]) => s.prices[f]).map(([f, label]) => {
        const p = s.prices[f];
        return `<tr class="${f === petrolFuel ? 'current' : ''}"><td>${label}</td><td>${petrolPrice(p.price)}</td>
            <td class="${petrolIsStale(p.updated) ? 'stale' : ''}">${p.updated ? petrolAge(p.updated) : ''}</td></tr>`;
    }).join('');
    const directions = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`;
    return `<div class="petrol-popup">
        <strong>${escapeHtml(s.name)}</strong>
        ${s.brand && s.brand.toLowerCase() !== s.name.toLowerCase() ? `<div>${escapeHtml(s.brand)}</div>` : ''}
        <div class="petrol-popup-address">${escapeHtml([s.address, s.postcode].filter(Boolean).join(', '))}</div>
        <table>${prices}</table>
        <div class="petrol-popup-foot">${s.miles} miles away ·
            <a href="${directions}" target="_blank" rel="noopener">Directions</a></div>
    </div>`;
}

function drawPetrolMap(data) {
    ensurePetrolMap();
    petrolMap.invalidateSize();
    const { lat, lon } = petrolPlace;
    const radius = petrolRadius * METRES_PER_MILE;
    const pinColour = getComputedStyle(document.body).getPropertyValue('--primary').trim() || '#6366f1';
    if (!petrolHere) {
        petrolHere = {
            circle: L.circle([lat, lon], { radius, color: pinColour, weight: 1.5, dashArray: '6 6', fill: false, interactive: false }).addTo(petrolMap),
            dot: L.circleMarker([lat, lon], { radius: 8, fillColor: pinColour, color: '#fff', weight: 2.5, fillOpacity: 1 })
                .bindTooltip('This device').addTo(petrolMap),
        };
    } else {
        petrolHere.circle.setLatLng([lat, lon]).setRadius(radius);
        petrolHere.dot.setLatLng([lat, lon]);
    }
    petrolHere.dot.setTooltipContent(petrolPlace.source === 'picked' ? 'Picked spot' : 'This device');
    // Fitted to the circle when the place or distance changes, not on every refresh, so panning around stays put
    const view = `${lat},${lon},${petrolRadius}`;
    if (petrolFitted !== view) {
        petrolMap.fitBounds(L.latLng(lat, lon).toBounds(radius * 2), { padding: [10, 10] });
        petrolFitted = view;
    }
    const open = [...petrolPins].find(([, m]) => m.isPopupOpen())?.[0];
    petrolLayer.clearLayers();
    petrolPins.clear();
    // Dearest first so the cheapest are drawn on top where pins overlap
    for (const s of petrolRanked(data).reverse()) {
        const icon = L.divIcon({
            className: 'petrol-pin-icon', iconSize: null,
            html: `<div class="petrol-pin ${s.band}">${petrolPrice(s.prices[petrolFuel].price)}</div>`,
        });
        const pin = L.marker([s.lat, s.lon], { icon, title: s.name, riseOnHover: true }).bindPopup(petrolPopup(s)).addTo(petrolLayer);
        pin.on('click', () => selectPetrolStation(s.id));
        petrolPins.set(s.id, pin);
    }
    if (open) petrolPins.get(open)?.openPopup();
}

function drawPetrolList(data) {
    const ranked = petrolRanked(data);
    const fuel = PETROL_FUELS[petrolFuel].toLowerCase();
    const summary = document.getElementById('petrol-summary');
    const list = document.getElementById('petrol-list');
    const where = petrolPlace.source === 'device' ? '' : petrolPlace.source === 'picked' ? ' of the picked spot' : ' of the saved location';
    if (!ranked.length) {
        summary.textContent = `No stations within ${petrolRadius} miles${where} have a ${fuel} price.`;
        list.innerHTML = '';
        return;
    }
    const average = ranked.reduce((sum, s) => sum + s.prices[petrolFuel].price, 0) / ranked.length;
    const cheapest = ranked[0];
    summary.innerHTML = `<div class="petrol-summary-price">${petrolPrice(cheapest.prices[petrolFuel].price)}</div>
        <div>Cheapest ${fuel} within ${petrolRadius} miles${where}, at ${escapeHtml(cheapest.name)}.
        Average ${petrolPrice(average)} across ${ranked.length} station${ranked.length === 1 ? '' : 's'}.</div>
        ${data.updated ? `<div class="petrol-summary-updated">Prices checked at ${clockTime(data.updated)}</div>` : ''}`;
    list.innerHTML = ranked.map(s => {
        const p = s.prices[petrolFuel];
        const changed = p.updated ? ` · <span class="${petrolIsStale(p.updated) ? 'stale' : ''}">changed ${petrolAge(p.updated)}</span>` : '';
        return `<button type="button" class="petrol-row${s.id === petrolSelected ? ' selected' : ''}" data-id="${escapeAttr(s.id)}" onclick="focusPetrolStation('${escapeAttr(s.id)}')">
            <span class="petrol-row-price ${s.band}">${petrolPrice(p.price)}</span>
            <span class="petrol-row-text">
                <span class="petrol-row-name">${escapeHtml(s.name)}</span>
                <span class="petrol-row-meta">${s.miles} mi${s.supermarket ? ' · supermarket' : ''}${s.motorway ? ' · motorway' : ''}${changed}</span>
            </span>
        </button>`;
    }).join('');
}

function focusPetrolStation(id) {
    selectPetrolStation(id);
    const pin = petrolPins.get(id);
    if (!pin) return;
    petrolMap.setView(pin.getLatLng(), Math.max(petrolMap.getZoom(), 15));
    pin.openPopup();
}

// --- The chosen station's price day by day, in a strip along the bottom ---
function selectPetrolStation(id) {
    if (petrolSelected !== id) petrolHistory = null;
    const opening = !petrolSelected;
    petrolSelected = id;
    document.querySelectorAll('#petrol-list .petrol-row').forEach(row => row.classList.toggle('selected', row.dataset.id === id));
    drawPetrolHistory();
    if (opening) petrolMap?.invalidateSize(); // the map gets shorter
    loadPetrolHistory();
}

function closePetrolHistory() {
    petrolSelected = null;
    petrolHistory = null;
    document.querySelectorAll('#petrol-list .petrol-row.selected').forEach(row => row.classList.remove('selected'));
    drawPetrolHistory();
    petrolMap?.invalidateSize();
}

async function loadPetrolHistory() {
    const id = petrolSelected;
    try {
        const res = await fetch(`/api/fuel/history/${encodeURIComponent(id)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (petrolSelected === id) petrolHistory = data;
    } catch (err) {
        if (petrolSelected === id) petrolHistory = { id, error: err.message };
    }
    if (petrolSelected === id) drawPetrolHistory();
}

const PETROL_HISTORY_MIN_DAYS = 14;
const PETROL_HISTORY_MAX_DAYS = 90;
const petrolDayMs = day => Date.parse(`${day}T00:00:00Z`);
const petrolDayAdd = (day, n) => new Date(petrolDayMs(day) + n * 86400000).toISOString().slice(0, 10);
const petrolDayLabel = (day, weekday) => new Date(petrolDayMs(day)).toLocaleDateString(undefined,
    { timeZone: 'UTC', day: 'numeric', month: 'short', ...(weekday ? { weekday: 'short' } : {}) });

// The changes ([[day, price], ...]) carried forward into one price per day up to today; days before the first are null
function petrolDailyPrices(changes, today) {
    const span = Math.round((petrolDayMs(today) - petrolDayMs(changes[0][0])) / 86400000) + 1;
    const n = Math.min(PETROL_HISTORY_MAX_DAYS, Math.max(PETROL_HISTORY_MIN_DAYS, span));
    const days = [];
    let i = 0, price = null;
    for (let k = n - 1; k >= 0; k--) {
        const day = petrolDayAdd(today, -k);
        const before = price;
        while (i < changes.length && changes[i][0] <= day) price = changes[i++][1];
        days.push({ day, price, changed: before !== null && price !== before });
    }
    return days;
}

function drawPetrolHistory() {
    const box = document.getElementById('petrol-history');
    box.hidden = !petrolSelected;
    if (!petrolSelected) return;
    const station = petrolData?.stations?.find(s => s.id === petrolSelected);
    const name = escapeHtml(station?.name || petrolHistory?.name || '');
    const fuel = PETROL_FUELS[petrolFuel];
    const head = extra => `<div class="petrol-history-head"><strong>${name}</strong><span>${fuel}, day by day</span>${extra || ''}
        <button type="button" class="petrol-history-close" onclick="closePetrolHistory()" title="Close" aria-label="Close">×</button></div>`;
    if (!petrolHistory || petrolHistory.id !== petrolSelected) {
        box.innerHTML = head() + '<div class="petrol-history-chart"><span class="spinner"></span></div>';
        return;
    }
    if (petrolHistory.error) { box.innerHTML = head(`<span>Couldn't load: ${escapeHtml(petrolHistory.error)}</span>`); return; }
    const changes = petrolHistory.history[petrolFuel];
    if (!changes?.length) { box.innerHTML = head(`<span>No ${fuel.toLowerCase()} price here.</span>`); return; }

    const days = petrolDailyPrices(changes, petrolHistory.today);
    const known = days.filter(d => d.price !== null);
    const prices = known.map(d => d.price);
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const first = known[0], last = known[known.length - 1];
    const diff = last.price - first.price;
    const trend = known.length < 2 ? '' : diff === 0 ? `No change since ${petrolDayLabel(first.day)}`
        : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff).toFixed(1)}p since ${petrolDayLabel(first.day)}`;
    const range = lo === hi ? '' : ` · Low ${petrolPrice(lo)}, high ${petrolPrice(hi)}`;
    const since = days[0].price === null ? ` · Kept from ${petrolDayLabel(first.day)}` : '';
    box.innerHTML = head(`<span>${trend}${range}${since}</span>`) + '<div class="petrol-history-chart"></div>';

    const chart = box.querySelector('.petrol-history-chart');
    const W = chart.clientWidth, H = chart.clientHeight;
    const pad = { l: 46, r: 8, t: 24, b: 18 };
    // Some room above and below, and at least 4p tall so a penny's change isn't drawn as a cliff
    const mid = (lo + hi) / 2, half = Math.max(2, (hi - lo) / 2 * 1.15);
    const yMin = mid - half, yMax = mid + half;
    const step = (W - pad.l - pad.r) / days.length;
    const x = i => pad.l + i * step;
    const y = p => pad.t + (yMax - p) / (yMax - yMin) * (H - pad.t - pad.b);

    // A step line: each day's price held flat across that day
    const start = days.findIndex(d => d.price !== null);
    let line = '';
    for (let i = start; i < days.length; i++) line += `${i === start ? 'M' : 'L'}${x(i)},${y(days[i].price)}H${x(i + 1)}`;
    const area = `${line}V${H - pad.b}H${x(start)}Z`;
    const ticks = [yMin + (yMax - yMin) * 0.15, mid, yMax - (yMax - yMin) * 0.15];
    const grid = ticks.map(t => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/>
        <text class="axis" x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">${t.toFixed(1)}p</text>`).join('');
    const labelEvery = Math.ceil(days.length / Math.max(2, Math.floor((W - pad.l) / 70)));
    const xLabels = days.map((d, i) => (days.length - 1 - i) % labelEvery ? '' :
        `<text class="axis" x="${x(i) + step / 2}" y="${H - 4}" text-anchor="middle">${petrolDayLabel(d.day)}</text>`).join('');
    const marks = days.map((d, i) => d.changed ? `<circle class="change" cx="${x(i)}" cy="${y(d.price)}" r="3.5"/>` : '').join('');
    chart.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${fuel} price at ${name} each day">
            ${grid}<path class="area" d="${area}"/><path class="line" d="${line}"/>${marks}${xLabels}
            <g class="hover" visibility="hidden"><line class="cross" y1="${pad.t}" y2="${H - pad.b}"/><circle class="dot" r="4.5"/></g>
            <rect x="${pad.l}" y="0" width="${Math.max(0, W - pad.l - pad.r)}" height="${H}" fill="transparent"/>
        </svg><div class="petrol-history-tip" hidden></div>`;

    // Hover (or touch) for any day's price
    const svg = chart.querySelector('svg'), hover = svg.querySelector('.hover'), tip = chart.querySelector('.petrol-history-tip');
    const cross = hover.querySelector('.cross'), dot = hover.querySelector('.dot');
    const hide = () => { hover.setAttribute('visibility', 'hidden'); tip.hidden = true; };
    const show = e => {
        const d = days[Math.floor((e.clientX - svg.getBoundingClientRect().left - pad.l) / step)];
        if (!d || d.price === null) { hide(); return; }
        const cx = x(days.indexOf(d)) + step / 2;
        cross.setAttribute('x1', cx);
        cross.setAttribute('x2', cx);
        dot.setAttribute('cx', cx);
        dot.setAttribute('cy', y(d.price));
        hover.setAttribute('visibility', 'visible');
        tip.innerHTML = `${petrolDayLabel(d.day, true)} · <strong>${petrolPrice(d.price)}</strong>`;
        tip.style.left = `${Math.min(Math.max(cx, 70), W - 70)}px`;
        tip.hidden = false;
    };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', hide);
}

window.addEventListener('resize', () => { if (appView === 'petrol' && petrolSelected) drawPetrolHistory(); });

// Health tab: everything Google Health has for each family member, read by the server
// (lib/google-health.js). A tab for each person, and a Family tab first with today's steps as a
// leaderboard and everyone's day side by side. A person's tab has their day at a glance, then
// activity, heart, sleep, workouts, body, and food and water, each shown only when there's data.
// Each person links their own Google account from their tab: Google's sign-in opens in a new tab and
// lands on google.com with a code in the address, which is pasted back here.
const HEALTH_REFRESH_MS = 15 * 60 * 1000;
const HEALTH_COLOURS = { steps: 'var(--primary)', activity: '#22c55e', heart: '#ef4444', sleep: '#8b5cf6', body: '#0ea5e9', food: '#f59e0b' };
const SLEEP_STAGES = [
    { keys: ['DEEP'], name: 'Deep', colour: '#4338ca' },
    { keys: ['LIGHT', 'ASLEEP'], name: 'Light', colour: '#818cf8' },
    { keys: ['REM'], name: 'REM', colour: '#22d3ee' },
    { keys: ['AWAKE', 'RESTLESS'], name: 'Awake', colour: '#f59e0b' },
];
// Heart rate zones (time in zone, zone limits) and active zone minutes' zones
const HEART_ZONES = [
    { key: 'LIGHT', name: 'Light', colour: '#94a3b8' },
    { key: 'MODERATE', name: 'Moderate', colour: '#22c55e' },
    { key: 'VIGOROUS', name: 'Vigorous', colour: '#f59e0b' },
    { key: 'PEAK', name: 'Peak', colour: '#ef4444' },
];
const AZM_ZONES = [
    { key: 'fatBurn', name: 'Fat burn', colour: '#f59e0b' },
    { key: 'cardio', name: 'Cardio', colour: '#f97316' },
    { key: 'peak', name: 'Peak', colour: '#ef4444' },
];
let healthData = null;
let healthTimer = null;
let healthTab = null; // 'family' or a person's id
try { healthTab = localStorage.getItem('healthTab'); } catch { /* not kept; fine */ }
const healthLinking = new Map(); // person id -> 'callback' (waiting for Google to come back here) or 'paste'

function showHealth() {
    setAppView('health');
    refreshHealth();
}

async function refreshHealth(force = false) {
    clearTimeout(healthTimer);
    if (appView !== 'health') return;
    if (!document.hidden || force) await loadHealth(force);
    if (appView === 'health') healthTimer = setTimeout(refreshHealth, HEALTH_REFRESH_MS);
}

async function loadHealth(force) {
    const status = document.getElementById('health-status');
    if (!healthData || force) status.textContent = 'Reading from Google Health...';
    try {
        const res = await fetch(`/api/health${force ? '?refresh=1' : ''}`);
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
        healthData = await res.json();
        renderHealth(healthData);
    } catch (err) {
        status.textContent = `Couldn't read health figures: ${err.message}`;
    }
}

function selectHealthTab(id) {
    healthTab = id;
    try { localStorage.setItem('healthTab', id); } catch { /* not kept; fine */ }
    if (healthData) renderHealth(healthData);
    document.getElementById('health-view').scrollTop = 0;
}

// ─── Formatting ──────────────────────────────────────────────────────────────

const healthNumber = (v, digits = 0) => v == null ? '–' : Number(v).toLocaleString([], { maximumFractionDigits: digits, minimumFractionDigits: digits });
const healthToday = p => p.days?.[p.days.length - 1] || {};
const healthHours = mins => mins == null ? '–' : mins < 60 ? `${Math.round(mins)}m` : `${Math.floor(mins / 60)}h ${String(Math.round(mins % 60)).padStart(2, '0')}m`;
const healthDayLabel = date => new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'narrow' });
const healthWhen = iso => new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const healthWords = s => s ? s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()) : '';
const healthPace = secPerKm => secPerKm ? `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, '0')} /km` : null;
const healthAverage = list => {
    const vals = list.filter(v => v != null && v > 0);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
};
const healthHas = (days, key) => days.some(d => d[key] != null && d[key] !== 0);
// The latest day with a reading of key: { date, value } or null
const healthLatest = (days, key) => {
    for (let i = days.length - 1; i >= 0; i--) if (days[i][key] != null) return { date: days[i].date, value: days[i][key] };
    return null;
};
const healthStageMinutes = (night, stage) => stage.keys.reduce((t, k) => t + (night.stages[k] || 0), 0);
const healthAgo = date => {
    const today = healthData?.people.find(p => p.days)?.days.at(-1)?.date;
    return date === today ? 'today' : shortDate(date);
};

// ─── Rendering ───────────────────────────────────────────────────────────────

function renderHealth(data) {
    const status = document.getElementById('health-status');
    const tabs = document.getElementById('health-tabs');
    const body = document.getElementById('health-body');
    if (!data.configured) {
        status.textContent = "Google Health isn't set up yet. Press Google Health Setup to add your Google Cloud client.";
        tabs.hidden = true;
        body.innerHTML = '';
        return;
    }
    if (!data.people.length) {
        status.textContent = 'Add the family in Settings → Family first, then link each person to their Google account on their tab here.';
        tabs.hidden = true;
        body.innerHTML = '';
        return;
    }
    status.textContent = '';
    if (healthTab !== 'family' && !data.people.some(p => p.id === healthTab)) healthTab = 'family';
    tabs.hidden = false;
    tabs.innerHTML = [{ id: 'family', name: 'Family' }, ...data.people].map(p => {
        const unlinked = p.id !== 'family' && !(p.connected && p.days);
        return `<button type="button" role="tab" class="${p.id === healthTab ? 'active' : ''}${unlinked ? ' health-tab-unlinked' : ''}"
            aria-selected="${p.id === healthTab}" onclick="selectHealthTab('${escapeHtml(p.id)}')"
            ${unlinked ? 'title="Not linked to Google Health yet"' : ''}>${escapeHtml(p.name)}</button>`;
    }).join('');
    if (healthTab === 'family') {
        body.innerHTML = healthFamily(data.people);
        return;
    }
    const p = data.people.find(x => x.id === healthTab);
    body.innerHTML = p.connected && p.days ? healthPerson(p) : healthLinkCard(p);
}

// Family: today's steps as a leaderboard, then everyone's day side by side
function healthFamily(people) {
    const linked = people.filter(p => p.connected && p.days);
    if (!linked.length) {
        return `<div class="plug-card"><div class="plug-card-status">Nobody is linked to Google Health yet. Pick a person's tab above to link their Google account.</div></div>`;
    }
    const ranked = linked.map(p => ({ p, steps: healthToday(p).steps || 0 })).sort((a, b) => b.steps - a.steps);
    const top = Math.max(ranked[0].steps, 1);
    const board = ranked.map((r, i) => `
        <button type="button" class="health-leader" onclick="selectHealthTab('${escapeHtml(r.p.id)}')">
            <span class="health-rank">${i + 1}</span>
            <span class="health-leader-name">${escapeHtml(r.p.name)}</span>
            <span class="health-leader-bar"><span style="width:${Math.max(1, (r.steps / top) * 100)}%"></span></span>
            <span class="health-leader-steps">${healthNumber(r.steps)}</span>
        </button>`).join('');
    const columns = [
        { name: 'Steps', get: p => healthNumber(healthToday(p).steps) },
        { name: 'Distance', get: p => healthToday(p).distanceKm != null ? `${healthNumber(healthToday(p).distanceKm, 1)} km` : '–' },
        { name: 'Active zone', get: p => healthToday(p).activeZoneMinutes != null ? `${healthNumber(healthToday(p).activeZoneMinutes)} min` : '–' },
        { name: 'Calories', get: p => healthNumber(healthToday(p).kcal) },
        { name: 'Resting HR', get: p => { const r = healthLatest(p.days, 'restingHeartRate'); return r ? `${healthNumber(r.value)} bpm` : '–'; } },
        { name: 'Sleep', get: p => healthHours(p.sleep?.at(-1)?.minutesAsleep) },
        { name: '7-day steps', get: p => healthNumber(p.days.slice(-7).reduce((s, d) => s + (d.steps || 0), 0)) },
    ];
    const unlinked = people.filter(p => !(p.connected && p.days));
    return `
        <div class="health-leaders"><div class="energy-pane-title">Steps today</div>${board}</div>
        <div class="plug-card health-section">
            <div class="health-section-title">Everyone today</div>
            <div class="health-table-wrap"><table class="health-table">
                <thead><tr><th></th>${columns.map(c => `<th>${c.name}</th>`).join('')}</tr></thead>
                <tbody>${linked.map(p => `<tr onclick="selectHealthTab('${escapeHtml(p.id)}')">
                    <th>${escapeHtml(p.name)}</th>${columns.map(c => `<td>${c.get(p)}</td>`).join('')}</tr>`).join('')}</tbody>
            </table></div>
            ${unlinked.length ? `<div class="energy-section-label">Not linked yet: ${unlinked.map(p => escapeHtml(p.name)).join(', ')}</div>` : ''}
        </div>`;
}

// Daily bars on their own scale, the last one (today, or last night) highlighted
function healthBars(items, { value, title, label = d => healthDayLabel(d.date) }) {
    const peak = Math.max(...items.map(d => value(d) || 0), 1);
    return `<div class="energy-week health-bars">${items.map((d, i) => {
        const v = value(d) || 0;
        return `<div class="energy-day ${i === items.length - 1 ? 'today' : ''}" title="${escapeHtml(title(d))}">
            <div class="energy-day-bar"><span style="height:${v ? Math.max(2, (v / peak) * 100) : 0}%"></span></div>
            <div class="energy-day-label">${label(d)}</div></div>`;
    }).join('')}</div>`;
}

// A bar split into parts ([{ name, colour, value }]) with a legend under it; fmt formats each value
function healthSplitBar(parts, fmt) {
    const shown = parts.filter(s => s.value > 0);
    if (!shown.length) return '';
    return `
        <div class="health-split-bar">${shown.map(s =>
            `<span style="flex:${s.value};background:${s.colour}" title="${s.name}: ${fmt(s.value)}"></span>`).join('')}</div>
        <div class="health-split-legend">${shown.map(s =>
            `<span><i style="background:${s.colour}"></i>${s.name} ${fmt(s.value)}</span>`).join('')}</div>`;
}

// "▲ 12% more than the 7-day average". upIsGood says which way is good news (green).
function healthCompare(now, earlier, what, upIsGood = true) {
    const avg = healthAverage(earlier);
    if (now == null || !avg) return '';
    const change = Math.round((now / avg - 1) * 100);
    const text = change === 0 ? `Same as the ${what} average` : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than the ${what} average`;
    const good = change === 0 ? '' : (change > 0) === upIsGood ? 'good' : 'bad';
    return `<div class="energy-compare health-compare ${change > 0 ? 'up' : change < 0 ? 'down' : ''} ${good}">${text}</div>`;
}

// A pane: title, big figure (with an optional figure on the right), then whatever else
function healthPane(colour, title, big, side, ...rest) {
    return `
        <div class="energy-pane" style="--energy-colour:${colour}">
            <div class="energy-pane-title">${title}</div>
            ${big != null ? `<div class="energy-figures"><span class="energy-big">${big}</span>${side ? `<span class="energy-cost">${side}</span>` : ''}</div>` : ''}
            ${rest.filter(Boolean).join('')}
        </div>`;
}

// One topic (Activity, Heart...) as a card of panes; left out when it has nothing in it
function healthSection(title, colour, panes, footer = '') {
    const inner = panes.filter(Boolean).join('');
    if (!inner && !footer) return '';
    return `
        <div class="plug-card health-section" style="--energy-colour:${colour}">
            <div class="health-section-title">${title}</div>
            ${inner ? `<div class="energy-panes">${inner}</div>` : ''}
            ${footer}
        </div>`;
}

const healthTile = (label, value, unit, sub = '') => value == null ? '' : `
    <div class="health-stat"><span class="health-stat-value">${value}${unit ? ` <small>${unit}</small>` : ''}</span>
        <span class="health-stat-label">${label}</span>${sub ? `<span class="health-stat-sub">${sub}</span>` : ''}</div>`;

function healthPerson(p) {
    const status = p.error ? `Couldn't update: ${p.error}` : `Updated ${clockTime(p.updated)}`;
    const missing = p.missing?.length ? `<div class="energy-section-label">Not available (not recorded, or not allowed when linking): ${escapeHtml(p.missing.join(', '))}</div>` : '';
    return `
        <div class="plug-card health-card">
            <div class="plug-card-head">
                ${healthAvatar(p.name)}
                <div class="plug-card-title">
                    <div class="plug-card-name">${escapeHtml(p.name)}</div>
                    <div class="plug-card-status">${escapeHtml(status)}</div>
                </div>
                <button type="button" class="btn-control btn-small health-unlink" onclick="unlinkHealth('${p.id}', this)"
                    title="Stop reading ${escapeHtml(p.name)}'s figures from Google Health">Unlink</button>
            </div>
            ${healthTodayTiles(p)}
            ${missing}
        </div>
        ${healthLastDay(p)}
        ${healthActivity(p)}
        ${healthHeart(p)}
        ${healthSleep(p)}
        ${healthWorkouts(p)}
        ${healthBody(p)}
        ${healthFood(p)}`;
}

function healthTodayTiles(p) {
    const t = healthToday(p);
    const night = p.sleep?.at(-1);
    const resting = healthLatest(p.days, 'restingHeartRate');
    const tiles = [
        healthTile('Steps', t.steps != null ? healthNumber(t.steps) : null),
        healthTile('Distance', t.distanceKm != null ? healthNumber(t.distanceKm, 1) : null, 'km'),
        healthTile('Floors', t.floors != null ? healthNumber(t.floors) : null),
        healthTile('Calories', t.kcal != null ? healthNumber(t.kcal) : null, 'kcal', t.activeKcal != null ? `${healthNumber(t.activeKcal)} active` : ''),
        healthTile('Active zone', t.activeZoneMinutes != null ? healthNumber(t.activeZoneMinutes) : null, 'min'),
        healthTile('Sitting', t.sedentaryMinutes != null ? healthHours(t.sedentaryMinutes) : null),
        healthTile('Resting HR', resting ? healthNumber(resting.value) : null, 'bpm'),
        healthTile('Sleep', night ? healthHours(night.minutesAsleep) : null, '', night ? 'last night' : ''),
        healthTile('Water', t.waterMl ? healthNumber(t.waterMl) : null, 'ml'),
    ].join('');
    return tiles ? `<div class="health-stats health-today">${tiles}</div>` : '';
}

// The last 24 hours on one chart: steps each hour (bars, right scale), heart rate (average line in
// its low–high band, left scale) and time asleep shaded. The plot is an SVG stretched to the card
// (x in minutes, y 0–100); the labels are HTML on top, so they stay readable at any width.
function healthLastDay(p) {
    const d = p.lastDay;
    if (!d || (!d.heart?.length && !d.steps?.length)) return '';
    const start = new Date(d.start).getTime();
    const span = new Date(d.end).getTime() - start;
    const minuteOf = iso => ((new Date(iso).getTime() - start) / span) * 1440;
    const pct = m => `${Math.max(0, Math.min(100, (m / 1440) * 100))}%`;
    const hourMs = 3600000;
    const windowMin = d.heartWindowMinutes || 10;

    // Heart rate scale: whole tens around the readings, with ticks every 10, 20 or 40 bpm
    const heart = d.heart || [];
    let hrLow = 40, hrHigh = 120;
    if (heart.length) {
        hrLow = Math.floor(Math.min(...heart.map(h => h.min ?? h.avg)) / 10) * 10;
        hrHigh = Math.ceil(Math.max(...heart.map(h => h.max ?? h.avg)) / 10) * 10;
        if (hrHigh - hrLow < 30) hrHigh = hrLow + 30;
    }
    const hrY = bpm => 100 - ((bpm - hrLow) / (hrHigh - hrLow)) * 100;
    const step = [10, 20, 40].find(s => (hrHigh - hrLow) / s <= 5) || 40;
    const hrTicks = [];
    for (let v = Math.ceil(hrLow / step) * step; v <= hrHigh; v += step) hrTicks.push(v);

    const steps = d.steps || [];
    const stepPeak = Math.max(...steps.map(s => s.steps || 0), 1);
    const stepY = n => 100 - (n / stepPeak) * 92; // bars stop a little under the top

    // Heart rate in runs, broken where a reading is missing (watch off) rather than drawn across
    const runs = [];
    let last = null;
    for (const h of heart) {
        const m = minuteOf(h.start) + windowMin / 2;
        if (!last || m - last > windowMin * 1.6) runs.push([]);
        runs[runs.length - 1].push({ m, ...h });
        last = m;
    }
    const band = runs.filter(r => r.length > 1 && r.every(h => h.min != null && h.max != null)).map(r =>
        `<polygon class="health-24h-band" points="${[...r.map(h => `${h.m},${hrY(h.max)}`), ...r.slice().reverse().map(h => `${h.m},${hrY(h.min)}`)].join(' ')}"/>`).join('');
    const line = runs.map(r => r.length > 1
        ? `<polyline class="health-24h-line" points="${r.map(h => `${h.m},${hrY(h.avg)}`).join(' ')}"/>`
        : `<line class="health-24h-line" x1="${r[0].m - 2}" x2="${r[0].m + 2}" y1="${hrY(r[0].avg)}" y2="${hrY(r[0].avg)}"/>`).join('');

    // Asleep: each night (in the main sleep list) that overlaps the 24 hours
    const sleeps = (p.sleep || []).filter(n => new Date(n.end).getTime() > start && new Date(n.start).getTime() < start + span);
    const sleepRects = sleeps.map(n => {
        const a = Math.max(0, minuteOf(n.start)), b = Math.min(1440, minuteOf(n.end));
        return `<rect class="health-24h-sleep" x="${a}" y="0" width="${b - a}" height="100"><title>Asleep ${clockTime(n.start)}–${clockTime(n.end)}</title></rect>`;
    }).join('');

    const bars = steps.map(s => {
        const m = minuteOf(s.start);
        return `<rect class="health-24h-steps" x="${m + 4}" y="${stepY(s.steps)}" width="52" height="${100 - stepY(s.steps)}"/>`;
    }).join('');
    const grid = hrTicks.map(v => `<line class="health-24h-grid" x1="0" x2="1440" y1="${hrY(v)}" y2="${hrY(v)}"/>`).join('');

    // One hover target per hour, saying what's in it
    const hourTitle = i => {
        const from = start + i * hourMs;
        const s = steps.find(x => Math.abs(new Date(x.start).getTime() - from) < 60000);
        const hs = heart.filter(h => { const t = new Date(h.start).getTime(); return t >= from && t < from + hourMs; });
        const bits = [`${clockTime(new Date(from).toISOString())}–${clockTime(new Date(from + hourMs).toISOString())}`];
        if (s) bits.push(`${healthNumber(s.steps)} steps`);
        if (hs.length) {
            const lo = Math.min(...hs.map(h => h.min ?? h.avg)), hi = Math.max(...hs.map(h => h.max ?? h.avg));
            const avg = Math.round(hs.reduce((t, h) => t + h.avg, 0) / hs.length);
            bits.push(`heart ${avg} bpm average (${lo}–${hi})`);
        }
        return bits.join(' · ');
    };
    const hover = Array.from({ length: 24 }, (_, i) =>
        `<rect class="health-24h-hover" x="${i * 60}" y="0" width="60" height="100"><title>${escapeHtml(hourTitle(i))}</title></rect>`).join('');

    // Hour labels every 3 hours, on the hour in local time
    const hourLabels = [];
    for (let t = start; t <= start + span; t += hourMs) {
        if (new Date(t).getHours() % 3 === 0) {
            const m = ((t - start) / span) * 1440;
            hourLabels.push(`<span style="left:${pct(m)}">${String(new Date(t).getHours()).padStart(2, '0')}:00</span>`);
        }
    }
    const hrLabels = heart.length ? hrTicks.map(v => `<span style="top:${hrY(v)}%">${v}</span>`).join('') : '';
    const stepLabels = steps.length ? [stepPeak, Math.round(stepPeak / 2)].map(v => `<span style="top:${stepY(v)}%">${healthNumber(v)}</span>`).join('') : '';

    const totalSteps = steps.reduce((t, s) => t + (s.steps || 0), 0);
    const hrMin = heart.length ? Math.min(...heart.map(h => h.min ?? h.avg)) : null;
    const hrMax = heart.length ? Math.max(...heart.map(h => h.max ?? h.avg)) : null;
    const legend = [
        heart.length ? `<span><i class="health-24h-key-line"></i>Heart rate (bpm)</span>` : '',
        steps.length ? `<span><i style="background:${HEALTH_COLOURS.steps};opacity:.45"></i>Steps each hour</span>` : '',
        sleeps.length ? `<span><i style="background:${HEALTH_COLOURS.sleep};opacity:.3"></i>Asleep</span>` : '',
    ].filter(Boolean).join('');

    const chart = `
        <div class="health-24h">
            <div class="health-24h-plot">
                <div class="health-24h-axis left">${hrLabels}</div>
                <svg viewBox="0 0 1440 100" preserveAspectRatio="none" aria-label="Heart rate and steps over the last 24 hours">
                    ${sleepRects}${grid}${bars}${band}${line}${hover}
                </svg>
                <div class="health-24h-axis right">${stepLabels}</div>
            </div>
            <div class="health-24h-hours">${hourLabels.join('')}</div>
            <div class="health-split-legend">${legend}</div>
        </div>`;
    const pane = healthPane(HEALTH_COLOURS.heart, 'Heart rate and steps',
        steps.length ? `${healthNumber(totalSteps)} <small>steps</small>` : null,
        hrMin != null ? `heart ${hrMin}–${hrMax} bpm` : '',
        chart);
    return healthSection('Last 24 hours', HEALTH_COLOURS.heart, [pane]);
}

function healthActivity(p) {
    const days = p.days;
    const t = healthToday(p);
    const week = days.slice(-7);
    const sum = key => week.reduce((s, d) => s + (d[key] || 0), 0);
    const steps = healthHas(days, 'steps') && healthPane(HEALTH_COLOURS.steps, 'Steps', healthNumber(t.steps),
        t.distanceKm != null ? `${healthNumber(t.distanceKm, 1)} km` : '',
        healthCompare(t.steps, days.slice(-8, -1).map(d => d.steps), '7-day'),
        healthBars(days, { value: d => d.steps, title: d => `${shortDate(d.date)}: ${healthNumber(d.steps)} steps, ${healthNumber(d.distanceKm, 1)} km` }),
        `<div class="energy-section-label">Last 7 days: ${healthNumber(sum('steps'))} steps · ${healthNumber(sum('distanceKm'), 1)} km</div>`);
    const azm = healthHas(days, 'activeZoneMinutes') && healthPane(HEALTH_COLOURS.activity, 'Active zone minutes', healthNumber(t.activeZoneMinutes), 'today',
        t.activeZoneParts ? healthSplitBar(AZM_ZONES.map(z => ({ ...z, value: t.activeZoneParts[z.key] })), v => `${v}m`) : '',
        healthBars(days, { value: d => d.activeZoneMinutes, title: d => `${shortDate(d.date)}: ${healthNumber(d.activeZoneMinutes)} active zone minutes` }),
        `<div class="energy-section-label">Last 7 days: ${healthNumber(sum('activeZoneMinutes'))} minutes</div>`);
    const levels = t.activeMinutes && Object.entries(t.activeMinutes).filter(([, v]) => v > 0);
    const calories = healthHas(days, 'kcal') && healthPane(HEALTH_COLOURS.food, 'Calories burned', healthNumber(t.kcal),
        t.activeKcal != null ? `${healthNumber(t.activeKcal)} active` : '',
        healthCompare(t.kcal, days.slice(-8, -1).map(d => d.kcal), '7-day'),
        healthBars(days, { value: d => d.kcal, title: d => `${shortDate(d.date)}: ${healthNumber(d.kcal)} kcal${d.activeKcal != null ? `, ${healthNumber(d.activeKcal)} active` : ''}` }),
        levels?.length ? `<div class="energy-section-label">Active today: ${levels.map(([k, v]) => `${healthWords(k)} ${healthHours(v)}`).join(' · ')}</div>` : '');
    const climbing = (healthHas(days, 'floors') || healthHas(days, 'elevationM')) && healthPane(HEALTH_COLOURS.body, 'Floors climbed',
        healthNumber(t.floors), t.elevationM != null ? `${healthNumber(t.elevationM)} m up` : '',
        healthBars(days, { value: d => d.floors, title: d => `${shortDate(d.date)}: ${healthNumber(d.floors)} floors, ${healthNumber(d.elevationM)} m` }));
    const sitting = healthHas(days, 'sedentaryMinutes') && healthPane('#64748b', 'Time sitting', healthHours(t.sedentaryMinutes), 'today',
        healthCompare(t.sedentaryMinutes, days.slice(-8, -1).map(d => d.sedentaryMinutes), '7-day', false),
        healthBars(days, { value: d => d.sedentaryMinutes, title: d => `${shortDate(d.date)}: ${healthHours(d.sedentaryMinutes)} sitting` }));
    return healthSection('Activity', HEALTH_COLOURS.activity, [steps, azm, calories, climbing, sitting]);
}

function healthHeart(p) {
    const days = p.days;
    const t = healthToday(p);
    const resting = healthLatest(days, 'restingHeartRate');
    const restingPane = resting && healthPane(HEALTH_COLOURS.heart, 'Resting heart rate', `${healthNumber(resting.value)} <small>bpm</small>`, healthAgo(resting.date),
        healthCompare(resting.value, days.slice(0, -1).map(d => d.restingHeartRate), '2-week', false),
        healthBars(days, { value: d => d.restingHeartRate, title: d => `${shortDate(d.date)}: ${d.restingHeartRate ? `${d.restingHeartRate} bpm` : 'no reading'}` }));
    const hrv = healthLatest(days, 'hrvMs');
    const hrvDay = hrv && days.find(d => d.date === hrv.date);
    const hrvPane = hrv && healthPane('#ec4899', 'Heart rate variability', `${healthNumber(hrv.value)} <small>ms</small>`, healthAgo(hrv.date),
        healthCompare(hrv.value, days.slice(0, -1).map(d => d.hrvMs), '2-week'),
        healthBars(days, { value: d => d.hrvMs, title: d => `${shortDate(d.date)}: ${d.hrvMs ? `${d.hrvMs} ms` : 'no reading'}` }),
        hrvDay?.sleepingHeartRate || hrvDay?.hrvDeepSleepMs ? `<div class="energy-section-label">${[
            hrvDay.sleepingHeartRate ? `Sleeping heart rate ${hrvDay.sleepingHeartRate} bpm` : '',
            hrvDay.hrvDeepSleepMs ? `deep sleep HRV ${hrvDay.hrvDeepSleepMs} ms` : ''].filter(Boolean).join(' · ')}</div>` : '');
    const zoneMins = t.heartZoneMinutes;
    const todayPane = (t.heartRateAvg != null || zoneMins) && healthPane(HEALTH_COLOURS.heart, 'Heart rate today',
        t.heartRateAvg != null ? `${healthNumber(t.heartRateAvg)} <small>bpm average</small>` : null,
        t.heartRateMin != null ? `${healthNumber(t.heartRateMin)}–${healthNumber(t.heartRateMax)}` : '',
        zoneMins ? `<div class="energy-section-label">Time in each zone</div>${healthSplitBar(HEART_ZONES.map(z => ({ ...z, value: zoneMins[z.key] || 0 })), healthHours)}` : '',
        p.heartZones ? `<div class="energy-section-label">Zones: ${p.heartZones.filter(z => z.min != null)
            .map(z => `${healthWords(z.zone)} ${z.min}${z.max ? `–${z.max}` : '+'}`).join(' · ')} bpm</div>` : '',
        healthHas(days, 'heartRateAvg') ? healthBars(days, { value: d => d.heartRateAvg, title: d => `${shortDate(d.date)}: average ${healthNumber(d.heartRateAvg)} bpm (${healthNumber(d.heartRateMin)}–${healthNumber(d.heartRateMax)})` }) : '');
    return healthSection('Heart', HEALTH_COLOURS.heart, [restingPane, hrvPane, todayPane]);
}

function healthSleep(p) {
    const nights = p.sleep || [];
    const last = nights.at(-1);
    const days = p.days;
    let lastPane = '';
    if (last) {
        const parts = SLEEP_STAGES.map(st => ({ ...st, value: healthStageMinutes(last, st) }));
        const recent = nights.map(n => ({ ...n, date: n.end.slice(0, 10) }));
        const extra = [
            last.minutesInBed ? `In bed ${healthHours(last.minutesInBed)}` : '',
            last.minutesAwake ? `awake ${healthHours(last.minutesAwake)}` : '',
            last.awakenings ? `${last.awakenings} short awakenings` : '',
        ].filter(Boolean).join(' · ');
        lastPane = healthPane(HEALTH_COLOURS.sleep, "Last night's sleep", healthHours(last.minutesAsleep), `${clockTime(last.start)}–${clockTime(last.end)}`,
            healthCompare(last.minutesAsleep, nights.slice(0, -1).map(n => n.minutesAsleep), 'week'),
            healthSplitBar(parts, healthHours),
            extra ? `<div class="energy-section-label">${extra}</div>` : '',
            recent.length > 1 ? healthBars(recent, { value: n => n.minutesAsleep, title: n => `${shortDate(n.date)}: ${healthHours(n.minutesAsleep)} asleep` }) : '');
    }
    const breathing = healthLatest(days, 'breathingRate');
    const spo2 = healthLatest(days, 'spo2Avg');
    const temp = healthLatest(days, 'skinTempChange');
    const spo2Day = spo2 && days.find(d => d.date === spo2.date);
    const tiles = [
        breathing && healthTile('Breathing rate', healthNumber(breathing.value, 1), 'per min', healthAgo(breathing.date)),
        spo2 && healthTile('Blood oxygen', healthNumber(spo2.value, 1), '%', spo2Day.spo2Low != null ? `${healthNumber(spo2Day.spo2Low)}–${healthNumber(spo2Day.spo2High)}%, ${healthAgo(spo2.date)}` : healthAgo(spo2.date)),
        temp && healthTile('Skin temperature', `${temp.value > 0 ? '+' : ''}${healthNumber(temp.value, 1)}`, '°C', `from usual, ${healthAgo(temp.date)}`),
    ].filter(Boolean).join('');
    const nightPane = tiles && healthPane(HEALTH_COLOURS.sleep, 'While asleep', null, null, `<div class="health-stats">${tiles}</div>`,
        healthHas(days, 'spo2Avg') ? healthBars(days, { value: d => d.spo2Avg ? d.spo2Avg - 85 : null, title: d => `${shortDate(d.date)}: ${d.spo2Avg ? `${d.spo2Avg}% blood oxygen` : 'no reading'}` }) : '');
    return healthSection('Sleep', HEALTH_COLOURS.sleep, [lastPane, nightPane]);
}

function healthWorkouts(p) {
    const list = p.exercise || [];
    if (!list.length) return '';
    const rows = list.map(e => {
        const bits = [
            e.minutes != null ? healthHours(e.minutes) : '',
            e.distanceKm ? `${healthNumber(e.distanceKm, 2)} km` : '',
            healthPace(e.paceSecPerKm) || '',
            e.kcal ? `${healthNumber(e.kcal)} kcal` : '',
            e.heartRateAvg ? `${e.heartRateAvg} bpm avg` : '',
            e.activeZoneMinutes ? `${e.activeZoneMinutes} AZM` : '',
            e.steps ? `${healthNumber(e.steps)} steps` : '',
            e.elevationM ? `${healthNumber(e.elevationM)} m up` : '',
        ].filter(Boolean);
        return `<div class="health-workout">
            <div class="health-workout-name">${escapeHtml(e.name === e.type ? healthWords(e.type) : e.name)}</div>
            <div class="health-workout-when">${healthWhen(e.start)}</div>
            <div class="health-workout-figures">${bits.map(b => `<span>${b}</span>`).join('')}</div>
        </div>`;
    }).join('');
    const total = list.reduce((s, e) => s + (e.minutes || 0), 0);
    return healthSection(`Workouts <span class="health-section-note">${list.length} in 2 weeks · ${healthHours(total)}</span>`, HEALTH_COLOURS.activity, [],
        `<div class="health-workouts">${rows}</div>`);
}

function healthBody(p) {
    const b = p.body || {};
    const weights = b.weights || [];
    const fats = b.bodyFats || [];
    const w = weights.at(-1);
    const weightPane = w && healthPane(HEALTH_COLOURS.body, 'Weight', `${healthNumber(w.value, 1)} <small>kg</small>`, healthAgo(w.date),
        weights.length > 1 ? `<div class="energy-compare">${(() => {
            const change = w.value - weights[0].value;
            return `${change > 0 ? '+' : ''}${healthNumber(change, 1)} kg since ${shortDate(weights[0].date)}`;
        })()}</div>` : '',
        weights.length > 1 ? (() => {
            // From just under the lightest reading, so a kilo or two shows
            const recent = weights.slice(-30);
            const floor = Math.floor(Math.min(...recent.map(x => x.value))) - 1;
            return healthBars(recent, { value: x => x.value - floor, title: x => `${shortDate(x.date)}: ${x.value} kg`, label: () => '' });
        })() : '');
    const f = fats.at(-1);
    const tiles = [
        f && healthTile('Body fat', healthNumber(f.value, 1), '%', healthAgo(f.date)),
        b.heightCm && healthTile('Height', healthNumber(b.heightCm), 'cm'),
        b.bmi && healthTile('BMI', healthNumber(b.bmi, 1)),
        b.vo2Max && healthTile('Cardio fitness', healthNumber(b.vo2Max.value, 1), 'VO₂ max', [healthWords(b.vo2Max.level), healthAgo(b.vo2Max.date)].filter(Boolean).join(', ')),
    ].filter(Boolean).join('');
    const statsPane = tiles && healthPane(HEALTH_COLOURS.body, 'Body', null, null, `<div class="health-stats">${tiles}</div>`);
    return healthSection('Body', HEALTH_COLOURS.body, [weightPane, statsPane]);
}

function healthFood(p) {
    const days = p.days;
    const t = healthToday(p);
    const water = healthHas(days, 'waterMl') && healthPane('#0ea5e9', 'Water', `${healthNumber(t.waterMl)} <small>ml</small>`, 'today',
        healthBars(days, { value: d => d.waterMl, title: d => `${shortDate(d.date)}: ${healthNumber(d.waterMl)} ml` }));
    const food = healthHas(days, 'foodKcal') && healthPane(HEALTH_COLOURS.food, 'Food logged', `${healthNumber(t.foodKcal)} <small>kcal</small>`, 'today',
        t.carbsG != null || t.fatG != null ? `<div class="energy-section-label">Carbs ${healthNumber(t.carbsG)} g · fat ${healthNumber(t.fatG)} g</div>` : '',
        t.kcal && t.foodKcal ? `<div class="energy-section-label">${t.foodKcal > t.kcal ? `${healthNumber(t.foodKcal - t.kcal)} kcal more eaten than burned` : `${healthNumber(t.kcal - t.foodKcal)} kcal more burned than eaten`} so far</div>` : '',
        healthBars(days, { value: d => d.foodKcal, title: d => `${shortDate(d.date)}: ${healthNumber(d.foodKcal)} kcal logged` }));
    return healthSection('Food & water', HEALTH_COLOURS.food, [water, food]);
}

const healthAvatar = name => `<div class="plug-card-icon health-avatar">${escapeHtml((name.trim()[0] || '?').toUpperCase())}</div>`;

function healthLinkCard(p) {
    const waiting = healthLinking.get(p.id); // 'callback' | 'paste' | undefined
    return `
        <div class="plug-card health-card unavailable">
            <div class="plug-card-head">
                ${healthAvatar(p.name)}
                <div class="plug-card-title">
                    <div class="plug-card-name">${escapeHtml(p.name)}</div>
                    <div class="plug-card-status">${escapeHtml(p.error || 'Not linked to Google Health')}</div>
                </div>
            </div>
            ${waiting === 'callback' ? `
                <p class="settings-hint">Sign in with ${escapeHtml(p.name)}'s Google account in the tab that opened and tick every box to allow
                    access. This page updates by itself when it's done.</p>
                <div class="health-link-actions">
                    <button type="button" class="btn-control btn-small" onclick="startHealthLink('${p.id}')">Open Sign-in Again</button>
                    <button type="button" class="btn-control btn-small" onclick="startHealthLink('${p.id}', true)"
                        title="If Google says redirect_uri_mismatch, the callback address isn't added to your Google Cloud client">Paste the Address Instead</button>
                    <button type="button" class="btn-control btn-small" onclick="cancelHealthLink('${p.id}')">Cancel</button>
                </div>` : waiting ? `
                <p class="settings-hint">Sign in with ${escapeHtml(p.name)}'s Google account in the tab that opened and tick every box to allow
                    access. It ends on google.com: copy the whole address from the address bar and paste it here.</p>
                <div class="input-with-button">
                    <input type="text" class="health-code" placeholder="https://www.google.com/?state=...&amp;code=..." autocomplete="off" spellcheck="false">
                    <button type="button" class="btn-control btn-small primary" onclick="finishHealthLink('${p.id}', this)">Link</button>
                </div>
                <div class="health-link-actions">
                    <button type="button" class="btn-control btn-small" onclick="startHealthLink('${p.id}', true)">Open Sign-in Again</button>
                    <button type="button" class="btn-control btn-small" onclick="cancelHealthLink('${p.id}')">Cancel</button>
                </div>` : `
                <div><button type="button" class="btn-control btn-small primary" onclick="startHealthLink('${p.id}')">Link Google Account</button></div>`}
        </div>`;
}

// Google will only send a sign-in back to localhost (or a public domain), so only a browser on the AMMUI
// machine itself has it come straight back; anywhere else the address it lands on is pasted in.
const healthOnThisMachine = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const HEALTH_LINK_CHECK_MS = 3000;
const HEALTH_LINK_WAIT_MS = 15 * 60 * 1000;
let healthLinkTimer = null;

async function startHealthLink(id, paste = false) {
    // The tab is opened straight away (before the fetch) so the browser doesn't block it as a pop-up
    const tab = window.open('', '_blank');
    try {
        const callback = !paste && healthOnThisMachine();
        const res = await fetch(`/api/health/connect/${encodeURIComponent(id)}${callback ? '?callback=1' : ''}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (tab) tab.location.href = data.url;
        else window.open(data.url, '_blank');
        healthLinking.set(id, data.callback ? 'callback' : 'paste');
        if (data.callback) watchHealthLinks(Date.now());
        if (healthData) renderHealth(healthData);
    } catch (err) {
        tab?.close();
        showToast(err.message, 'error');
    }
}

function cancelHealthLink(id) {
    healthLinking.delete(id);
    if (healthData) renderHealth(healthData);
}

// While someone is signing in through the callback: the callback page announces it on a BroadcastChannel
// (same origin only), and in case this page is on another origin (http, another port) it's also checked
async function checkHealthLinks() {
    const waiting = [...healthLinking].filter(([, how]) => how === 'callback').map(([id]) => id);
    if (!waiting.length) return false;
    try {
        const res = await fetch('/api/health');
        if (!res.ok) return true;
        healthData = await res.json();
        for (const id of waiting) {
            if (healthData.people.find(p => p.id === id)?.connected) {
                healthLinking.delete(id);
                showToast(`${healthData.people.find(p => p.id === id).name} is linked to Google Health`, 'success');
            }
        }
        if (appView === 'health') renderHealth(healthData);
    } catch { /* tried again shortly */ }
    return [...healthLinking.values()].includes('callback');
}

function watchHealthLinks(since) {
    clearTimeout(healthLinkTimer);
    healthLinkTimer = setTimeout(async () => {
        if (await checkHealthLinks() && Date.now() - since < HEALTH_LINK_WAIT_MS) watchHealthLinks(since);
    }, HEALTH_LINK_CHECK_MS);
}

try {
    new BroadcastChannel('ammui-health').onmessage = () => checkHealthLinks();
} catch { /* no BroadcastChannel: the regular check still sees it */ }

async function finishHealthLink(id, btn) {
    const input = btn.closest('.health-card').querySelector('.health-code');
    btn.disabled = true;
    try {
        const res = await fetch(`/api/health/connect/${encodeURIComponent(id)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: input.value }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        healthLinking.delete(id);
        showToast('Linked to Google Health', 'success');
        await loadHealth(false);
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        btn.disabled = false;
    }
}

async function unlinkHealth(id, btn) {
    const person = healthData?.people.find(p => p.id === id);
    if (!confirm(`Stop reading ${person ? `${person.name}'s` : 'these'} figures from Google Health?`)) return;
    btn.disabled = true;
    try {
        await fetch(`/api/health/connect/${encodeURIComponent(id)}`, { method: 'DELETE' });
        await loadHealth(false);
    } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
    }
}

// Google Health (Settings → Integrations): the OAuth client the Health tab signs people in with
async function loadGoogleHealthClient() {
    try {
        const client = await (await fetch('/api/health/account')).json();
        document.getElementById('google-health-client-id').value = client.clientId || '';
        if (client.callbackUri) document.getElementById('google-health-callback-uri').textContent = client.callbackUri;
        const secret = document.getElementById('google-health-client-secret');
        secret.value = '';
        secret.placeholder = client.hasSecret ? 'Client secret saved (leave blank to keep)' : 'Client secret';
    } catch (err) {
        document.getElementById('google-health-status').textContent = `Couldn't load: ${err.message}`;
    }
}

async function saveGoogleHealthClient(btn) {
    const status = document.getElementById('google-health-status');
    btn.disabled = true;
    try {
        const res = await fetch('/api/health/account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                clientId: document.getElementById('google-health-client-id').value,
                clientSecret: document.getElementById('google-health-client-secret').value,
            })
        });
        if (!res.ok) throw new Error((await res.json()).error || res.statusText);
        await loadGoogleHealthClient();
        status.textContent = 'Saved. Link each person from the Health tab.';
        if (appView === 'health') refreshHealth(true);
    } catch (err) {
        status.textContent = `Failed: ${err.message}`;
    } finally {
        btn.disabled = false;
        loadConfiguredTabs();
    }
}

function openGoogleHealthSettings() {
    openSettings('integrations');
    document.getElementById('google-health-settings').scrollIntoView({ block: 'center' });
}

// tado°: signing in is done on tado's own site, by opening the link and confirming the code shown,
// while the server waits for it. Checked every few seconds until it's done.
let tadoPairingTimer = null;

async function loadTadoAccount() {
    clearTimeout(tadoPairingTimer);
    const box = document.getElementById('tado-account');
    let account;
    try {
        account = await (await fetch('/api/tado/account')).json();
    } catch (err) {
        box.innerHTML = `<span class="settings-hint">Couldn't load: ${escapeHtml(err.message)}</span>`;
        return;
    }
    renderTadoAccount(account);
    if (account.pairing && !account.pairing.error) tadoPairingTimer = setTimeout(loadTadoAccount, 3000);
}

function renderTadoAccount(a) {
    const box = document.getElementById('tado-account');
    const button = (label, action, primary) =>
        `<button type="button" class="btn-control ${primary ? 'primary' : ''}" onclick="${action}">${label}</button>`;
    if (a.pairing) {
        box.innerHTML = a.pairing.error
            ? `<p class="settings-hint">${escapeHtml(a.pairing.error)}</p>${button('Try Again', 'connectTado(this)', true)}`
            : `<p class="settings-hint">Open tado°'s sign-in page, log in, and confirm the code
                <strong class="tado-code">${escapeHtml(a.pairing.userCode)}</strong>. This page will carry on by itself.</p>
               <div class="tado-buttons">
                   <a class="btn-control primary" href="${escapeHtml(a.pairing.url)}" target="_blank" rel="noopener">Open tado° Sign-in</a>
                   <span class="settings-hint" style="margin:0;"><span class="spinner"></span> Waiting for confirmation…</span>
               </div>`;
        return;
    }
    if (a.connected) {
        const left = a.allowance ? ` · ${a.allowance.remaining} requests left today` : '';
        box.innerHTML = `<div class="tado-buttons">
                <span class="settings-hint plug-state ok" style="margin:0;">Connected to ${escapeHtml(a.homeName || 'your home')} (${escapeHtml(a.generation)})${left}</span>
                ${button('Disconnect', 'disconnectTado()')}
            </div>`;
        return;
    }
    box.innerHTML = `${a.signedOut ? '<p class="settings-hint">tado° has signed this device out; connect again to carry on.</p>' : ''}
        ${button('Connect tado°', 'connectTado(this)', true)}`;
}

async function connectTado(btn) {
    btn.disabled = true;
    try {
        const res = await fetch('/api/tado/connect', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        renderTadoAccount(data);
        // Opened straight away where a new tab can be; the link stays for tablets that block it
        if (data.pairing?.url) window.open(data.pairing.url, '_blank', 'noopener');
        tadoPairingTimer = setTimeout(loadTadoAccount, 3000);
    } catch (err) {
        btn.disabled = false;
        showToast(`Couldn't connect to tado°: ${err.message}`, 'error', 5000);
    }
}

async function disconnectTado() {
    if (!confirm('Disconnect tado°? The heating will stop showing here until it\'s connected again.')) return;
    try {
        const res = await fetch('/api/tado/account', { method: 'DELETE' });
        renderTadoAccount(await res.json());
        heating = { configured: false, rooms: [] };
        if (appView === 'smarthome') renderHeating();
    } catch (err) {
        showToast(`Couldn't disconnect: ${err.message}`, 'error', 5000);
    }
}

// Home Connect: like tado°, signed in on Home Connect's own site with a code, using the client id
// of an application registered at developer.home-connect.com.
let homeConnectPairingTimer = null;

async function loadHomeConnectAccount() {
    clearTimeout(homeConnectPairingTimer);
    const box = document.getElementById('homeconnect-account');
    let account;
    try {
        account = await (await fetch('/api/appliances/account')).json();
    } catch (err) {
        box.innerHTML = `<span class="settings-hint">Couldn't load: ${escapeHtml(err.message)}</span>`;
        return;
    }
    const id = document.getElementById('homeconnect-client-id');
    if (document.activeElement !== id) id.value = account.clientId || '';
    document.getElementById('homeconnect-client-secret').placeholder = account.hasSecret ? 'Saved (leave blank to keep)' : '';
    renderHomeConnectAccount(account);
    if (account.pairing && !account.pairing.error) homeConnectPairingTimer = setTimeout(loadHomeConnectAccount, 3000);
}

function renderHomeConnectAccount(a) {
    const box = document.getElementById('homeconnect-account');
    const button = (label, action, primary) =>
        `<button type="button" class="btn-control ${primary ? 'primary' : ''}" onclick="${action}">${label}</button>`;
    if (a.pairing) {
        box.innerHTML = a.pairing.error
            ? `<p class="settings-hint">${escapeHtml(a.pairing.error)}</p>${button('Try Again', 'connectHomeConnect(this)', true)}`
            : `<p class="settings-hint">Open Home Connect's sign-in page, log in with your Home Connect app account,
                and confirm the code <strong class="tado-code">${escapeHtml(a.pairing.userCode)}</strong>. This page will carry on by itself.</p>
               <div class="tado-buttons">
                   <a class="btn-control primary" href="${escapeHtml(a.pairing.url)}" target="_blank" rel="noopener">Open Home Connect Sign-in</a>
                   <span class="settings-hint" style="margin:0;"><span class="spinner"></span> Waiting for confirmation…</span>
               </div>`;
        return;
    }
    if (a.connected) {
        const names = a.appliances.length ? `: ${a.appliances.join(', ')}` : '';
        box.innerHTML = `<div class="tado-buttons">
                <span class="settings-hint plug-state ok" style="margin:0;">Connected${escapeHtml(names)}</span>
                ${button('Disconnect', 'disconnectHomeConnect()')}
            </div>`;
        return;
    }
    box.innerHTML = `${a.signedOut ? '<p class="settings-hint">Home Connect has signed this device out; connect again to carry on.</p>' : ''}
        ${button('Connect Home Connect', 'connectHomeConnect(this)', true)}`;
}

async function connectHomeConnect(btn) {
    btn.disabled = true;
    try {
        const res = await fetch('/api/appliances/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                clientId: document.getElementById('homeconnect-client-id').value,
                clientSecret: document.getElementById('homeconnect-client-secret').value,
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        document.getElementById('homeconnect-client-secret').value = '';
        renderHomeConnectAccount(data);
        // Opened straight away where a new tab can be; the link stays for tablets that block it
        if (data.pairing?.url) window.open(data.pairing.url, '_blank', 'noopener');
        homeConnectPairingTimer = setTimeout(loadHomeConnectAccount, 3000);
    } catch (err) {
        btn.disabled = false;
        showToast(`Couldn't connect to Home Connect: ${err.message}`, 'error', 5000);
    }
}

async function disconnectHomeConnect() {
    if (!confirm('Disconnect Home Connect? Your appliances will stop showing here until it\'s connected again.')) return;
    try {
        const res = await fetch('/api/appliances/account', { method: 'DELETE' });
        renderHomeConnectAccount(await res.json());
        applianceState = { configured: false, appliances: [] };
        if (appView === 'smarthome') renderAppliances(true);
    } catch (err) {
        showToast(`Couldn't disconnect: ${err.message}`, 'error', 5000);
    }
}

// Stats Modal logic

function switchStatsTab(tab) {
    const tracksBtn = document.getElementById('tab-stats-tracks');
    const albumsBtn = document.getElementById('tab-stats-albums');
    const tracksPanel = document.getElementById('stats-tracks');
    const albumsPanel = document.getElementById('stats-albums');

    if (tab === 'tracks') {
        tracksBtn.classList.add('active');
        albumsBtn.classList.remove('active');
        tracksPanel.classList.add('active');
        albumsPanel.classList.remove('active');
    } else {
        tracksBtn.classList.remove('active');
        albumsBtn.classList.add('active');
        tracksPanel.classList.remove('active');
        albumsPanel.classList.add('active');
    }
}

async function fetchStats() {
    try {
        const res = await fetch('/api/stats');
        if (res.ok) {
            const data = await res.json();
            renderStats(data);
        }
    } catch (err) {
        console.error('Failed to fetch stats:', err);
    }
}

function renderStats(data) {
    const tracksList = document.getElementById('stats-tracks-list');
    const albumsList = document.getElementById('stats-albums-list');

    // One line per entry: rank, title, artist (muted), play count
    const row = (index, title, artist, count, unit = 'plays') => `
            <div class="stats-item">
                <div class="stats-rank">${index + 1}</div>
                <div class="stats-info">
                    <span class="stats-title">${escapeHtml(title)}</span>
                    <span class="stats-subtitle">${escapeHtml(artist || 'Unknown Artist')}</span>
                </div>
                <div class="stats-count" title="${count} ${unit}">${count}</div>
            </div>`;

    if (tracksList) {
        tracksList.innerHTML = data.tracks.map((t, i) => row(i, t.title, t.artist, t.count)).join('');
    }

    if (albumsList) {
        albumsList.innerHTML = data.albums.map((a, i) => row(i, a.album, a.artist, a.count, 'track plays')).join('');
    }
}

// ─── Hidden Photos Review ────────────────────────────────────────────────────

const HIDDEN_PHOTOS_BATCH = 200; // tiles added per scroll step, so thousands of hidden photos stay quick
let hiddenPhotos = [];
let hiddenPhotosRendered = 0;
let hiddenPhotoViewerIndex = -1;
let hiddenPhotosObserver = null;

// Small grid-tile image for a photo: local files go through the thumbnailer, others load as-is
function photoGridThumbUrl(url) {
    if (!url) return null;
    return url.includes('/local-files/') ? `/api/thumb?w=240&uri=${encodeURIComponent(url)}` : mediaUrl(url);
}

// Settings → Hidden Photos
async function loadHiddenPhotos() {
    const grid = document.getElementById('hidden-photos-grid');
    if (!grid) return;
    closeHiddenPhotoViewer();
    document.removeEventListener('keydown', onHiddenPhotosKey);
    grid.innerHTML = '<div class="empty-state">Loading...</div>';
    document.getElementById('hidden-photos-count').textContent = '';
    document.addEventListener('keydown', onHiddenPhotosKey);
    try {
        const res = await fetch('/api/slideshow/hidden');
        if (!res.ok) throw new Error(res.statusText);
        hiddenPhotos = await res.json();
    } catch (e) {
        grid.innerHTML = `<div class="empty-state">Failed to load: ${escapeHtml(e.message)}</div>`;
        return;
    }
    grid.innerHTML = '';
    hiddenPhotosRendered = 0;
    updateHiddenPhotosCount();
    renderMoreHiddenPhotos();

    // Add the next batch of tiles as the bottom of the grid scrolls into view
    if (hiddenPhotosObserver) hiddenPhotosObserver.disconnect();
    hiddenPhotosObserver = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) renderMoreHiddenPhotos();
    }, { root: document.querySelector('#settings-view .manage-list-container'), rootMargin: '600px' });
    hiddenPhotosObserver.observe(document.getElementById('hidden-photos-more'));
}

function leaveHiddenPhotos() {
    closeHiddenPhotoViewer();
    if (hiddenPhotosObserver) { hiddenPhotosObserver.disconnect(); hiddenPhotosObserver = null; }
    document.removeEventListener('keydown', onHiddenPhotosKey);
    document.getElementById('hidden-photos-grid').innerHTML = '';
    hiddenPhotos = [];
}

function updateHiddenPhotosCount() {
    document.getElementById('hidden-photos-count').textContent = `(${hiddenPhotos.length})`;
    const localCount = hiddenPhotos.filter(p => p.isLocal).length;
    const deleteAll = document.getElementById('hidden-photos-delete-all');
    deleteAll.style.display = localCount ? '' : 'none';
    deleteAll.textContent = localCount === hiddenPhotos.length ? 'Delete All' : `Delete All Local (${localCount})`;
    const otherCount = hiddenPhotos.filter(isOtherServerHiddenPhoto).length;
    const forget = document.getElementById('hidden-photos-forget-others');
    forget.style.display = otherCount ? '' : 'none';
    forget.textContent = `Forget Others (${otherCount})`;
    if (hiddenPhotos.length === 0) {
        document.getElementById('hidden-photos-grid').innerHTML = '<div class="empty-state">No hidden photos</div>';
    }
}

function onPhotoGridThumbError(img) {
    const span = document.createElement('span');
    span.className = 'photo-tile-missing';
    span.textContent = 'Unavailable';
    img.replaceWith(span);
}

function hiddenPhotoTileHtml(p, i) {
    const thumb = photoGridThumbUrl(p.url);
    const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const rot = p.manualRotation ? ` style="transform: rotate(${p.manualRotation}deg)"` : '';
    const img = thumb && !p.missing
        ? `<img src="${escAttr(thumb)}" loading="lazy" decoding="async" alt=""${rot} onerror="onPhotoGridThumbError(this)">`
        : `<span class="photo-tile-missing">${p.missing ? 'File missing' : 'Server offline'}</span>`;
    const tip = escAttr(p.server ? `${p.title} (${p.server})` : p.title);
    return `<div class="photo-tile" data-index="${i}" title="${tip}">
        <button class="photo-tile-view" onclick="openHiddenPhotoViewer(+this.parentElement.dataset.index)">${img}</button>
        <div class="photo-tile-actions">
            <button onclick="unhideHiddenPhoto(+this.closest('.photo-tile').dataset.index)" title="Unhide">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
            </button>
            ${p.isLocal ? `<button class="danger" onclick="deleteHiddenPhoto(+this.closest('.photo-tile').dataset.index)" title="Delete file permanently">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
            </button>` : ''}
        </div>
    </div>`;
}

function renderMoreHiddenPhotos() {
    const grid = document.getElementById('hidden-photos-grid');
    if (!grid || hiddenPhotosRendered >= hiddenPhotos.length) return;
    const end = Math.min(hiddenPhotos.length, hiddenPhotosRendered + HIDDEN_PHOTOS_BATCH);
    let html = '';
    for (let i = hiddenPhotosRendered; i < end; i++) html += hiddenPhotoTileHtml(hiddenPhotos[i], i);
    grid.insertAdjacentHTML('beforeend', html);
    hiddenPhotosRendered = end;
}

// Drops a photo from the list after it's been unhidden/deleted; tiles after it shift down one index.
function removeHiddenPhotoAt(index) {
    if (index < 0) return; // modal was closed while the request was in flight
    hiddenPhotos.splice(index, 1);
    const tiles = document.querySelectorAll('#hidden-photos-grid .photo-tile');
    tiles[index]?.remove();
    for (let i = index + 1; i < tiles.length; i++) tiles[i].dataset.index = i - 1;
    hiddenPhotosRendered = tiles[index] ? tiles.length - 1 : tiles.length;
    updateHiddenPhotosCount();
    renderMoreHiddenPhotos();

    if (hiddenPhotoViewerIndex >= 0) {
        if (hiddenPhotos.length === 0) closeHiddenPhotoViewer();
        else showHiddenPhotoInViewer(Math.min(index, hiddenPhotos.length - 1));
    }
}

async function unhideHiddenPhoto(index) {
    const p = hiddenPhotos[index];
    if (!p) return;
    try {
        const res = await fetch('/api/slideshow/unhide', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: p.key })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
        removeHiddenPhotoAt(hiddenPhotos.indexOf(p));
        showToast('Photo unhidden', 'success', 2000);
    } catch (e) {
        showToast('Failed to unhide: ' + e.message, 'error', 4000);
    }
}

async function deleteHiddenPhoto(index) {
    const p = hiddenPhotos[index];
    if (!p || !p.isLocal) return;
    if (!confirm(`Permanently delete "${p.title}"? This cannot be undone.`)) return;
    try {
        const res = await fetch('/api/slideshow/hidden/delete-file', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: p.key })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
        removeHiddenPhotoAt(hiddenPhotos.indexOf(p));
        showToast('Photo deleted', 'success', 2000);
    } catch (e) {
        showToast('Failed to delete: ' + e.message, 'error', 4000);
    }
}

async function deleteAllHiddenPhotos() {
    const count = hiddenPhotos.filter(p => p.isLocal).length;
    if (!count) return;
    const others = hiddenPhotos.length - count;
    const note = others ? `\n\n${others} hidden photo${others === 1 ? '' : 's'} on other servers will be kept.` : '';
    if (!confirm(`Permanently delete ${count} hidden photo${count === 1 ? '' : 's'} from the local library? This cannot be undone.${note}`)) return;
    const btn = document.getElementById('hidden-photos-delete-all');
    btn.disabled = true;
    btn.textContent = 'Deleting...';
    try {
        const res = await fetch('/api/slideshow/hidden/delete-all-local', { method: 'POST' });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || res.statusText);
        showToast(`Deleted ${d.deleted} photo${d.deleted === 1 ? '' : 's'}${d.failed ? `, ${d.failed} failed` : ''}`, d.failed ? 'error' : 'success', 4000);
    } catch (e) {
        showToast('Failed to delete: ' + e.message, 'error', 4000);
    }
    btn.disabled = false;
    loadHiddenPhotos(); // reload whatever is left
}

// The local library's hidden photos are saved by path alone ("/local-files/..."); any other key is another server's
const isOtherServerHiddenPhoto = p => !p.key.startsWith('/');

// Takes every hidden photo on other servers off the list; the photos themselves are left alone
async function forgetNonLocalHiddenPhotos() {
    const count = hiddenPhotos.filter(isOtherServerHiddenPhoto).length;
    if (!count) return;
    if (!confirm(`Forget ${count} hidden photo${count === 1 ? '' : 's'} on other servers?

` +
        `They'll be taken off this list and can show in the slideshow again. Nothing is deleted from those servers, ` +
        `and hidden photos in the local library stay hidden.`)) return;
    const btn = document.getElementById('hidden-photos-forget-others');
    btn.disabled = true;
    try {
        const res = await fetch('/api/slideshow/hidden/forget-non-local', { method: 'POST' });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || res.statusText);
        showToast(`Forgot ${d.forgotten} hidden photo${d.forgotten === 1 ? '' : 's'}`, 'success', 3000);
    } catch (e) {
        showToast('Failed to forget them: ' + e.message, 'error', 4000);
    }
    btn.disabled = false;
    loadHiddenPhotos(); // reload whatever is left
}

function openHiddenPhotoViewer(index) {
    document.getElementById('hidden-photo-viewer').style.display = 'flex';
    showHiddenPhotoInViewer(index);
}

function showHiddenPhotoInViewer(index) {
    const p = hiddenPhotos[index];
    if (!p) return;
    hiddenPhotoViewerIndex = index;
    const img = document.getElementById('hidden-photo-viewer-img');
    const sideways = p.manualRotation === 90 || p.manualRotation === 270;
    img.style.transform = p.manualRotation ? `rotate(${p.manualRotation}deg)` : '';
    img.classList.toggle('sideways', sideways);
    img.src = p.url && !p.missing ? mediaUrl(p.url) : '';
    document.getElementById('hidden-photo-viewer-title').textContent =
        `${index + 1} / ${hiddenPhotos.length} · ${p.title}${p.server ? ` · ${p.server}` : ''}${p.missing ? ' (file missing)' : ''}`;
    document.getElementById('hidden-photo-viewer-delete').style.display = p.isLocal ? '' : 'none';
}

function stepHiddenPhotoViewer(delta) {
    if (!hiddenPhotos.length) return;
    showHiddenPhotoInViewer((hiddenPhotoViewerIndex + delta + hiddenPhotos.length) % hiddenPhotos.length);
}

function closeHiddenPhotoViewer() {
    const viewer = document.getElementById('hidden-photo-viewer');
    if (!viewer) return;
    viewer.style.display = 'none';
    document.getElementById('hidden-photo-viewer-img').removeAttribute('src');
    // Bring the tile last looked at into view in the grid
    if (hiddenPhotoViewerIndex >= 0) {
        while (hiddenPhotosRendered <= hiddenPhotoViewerIndex && hiddenPhotosRendered < hiddenPhotos.length) renderMoreHiddenPhotos();
        document.querySelector(`#hidden-photos-grid .photo-tile[data-index="${hiddenPhotoViewerIndex}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    hiddenPhotoViewerIndex = -1;
}

function onHiddenPhotosKey(e) {
    if (e.target.matches?.('input, textarea')) return;
    const viewing = hiddenPhotoViewerIndex >= 0;
    if (e.key === 'Escape' && viewing) { e.preventDefault(); closeHiddenPhotoViewer(); }
    else if (viewing && e.key === 'ArrowLeft') stepHiddenPhotoViewer(-1);
    else if (viewing && e.key === 'ArrowRight') stepHiddenPhotoViewer(1);
    else if (viewing && (e.key === 'u' || e.key === 'U')) unhideHiddenPhoto(hiddenPhotoViewerIndex);
    else if (viewing && e.key === 'Delete') deleteHiddenPhoto(hiddenPhotoViewerIndex);
}

// Games tab: a five-letter word a day, six guesses. The words are SCOWL's English and British
// lists from a pinned version of the wordlist-english package, which never changes, so every
// device builds the same list, shuffles it the same way and picks the same word for the same
// day, without talking to the server or each other. Players (Server Settings → Games) and
// their games and stats are kept on the server, so they follow a player between devices.
const WORD_SOURCE = 'https://cdn.jsdelivr.net/npm/wordlist-english@1.2.1';
const WORD_ANSWER_SIZES = [10, 20, 35];                    // common words: the daily answers
const WORD_GUESS_SIZES = [...WORD_ANSWER_SIZES, 40, 50, 55, 60, 70]; // also accepted as guesses
// Common, but not wanted as the word of the day (still fine as guesses)
const WORD_NOT_ANSWERS = new Set(['bitch', 'chink', 'enema', 'horny', 'lynch', 'paddy', 'penis', 'prick', 'pussy', 'queer', 'semen', 'spunk', 'whore']);
const WORD_LENGTH = 5;
const WORD_GUESSES = 6;
const WORD_FIRST_DAY = Date.UTC(2026, 0, 1) / 86400000; // puzzle #1
const WORD_KEY_ROWS = ['qwertyuiop', 'asdfghjkl', '+zxcvbnm-']; // + is Enter, - is Backspace
const WORD_REVEAL_MS = WORD_LENGTH * 250 + 250;
const WORD_LETTERS_SHOWN_MS = 5000; // after finishing, before the board is blanked
let wordList = null;   // { answers: [...in daily order], valid: Set }
let gamePlayers = [];     // [{ id, name }]
let gamePlayerId = null;  // who's playing on this device
try { gamePlayerId = localStorage.getItem('gamePlayer'); } catch { }
let wordGame = null;    // the player's game today: { day, guesses, status: playing | won | lost }
let wordStats = null;
let wordTyped = '';
let wordSaving = false;
let wordLoadToken = 0;
let wordMessageTimer = null;

// Days since 1970 for the local calendar date, so the word changes at the device's midnight
const wordToday = () => {
    const d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
};
const wordAnswer = day => {
    const list = wordList.answers;
    return list[((day - WORD_FIRST_DAY) % list.length + list.length) % list.length];
};

// Download the lists (only the first time: the result is kept in localStorage) and work out
// the answers in daily order. Everything here must come out the same on every device.
async function loadWordList() {
    try {
        const cached = JSON.parse(localStorage.getItem('wordList'));
        if (cached?.source === WORD_SOURCE) return cached;
    } catch { }
    const lists = await Promise.all(WORD_GUESS_SIZES.flatMap(size => ['english', 'british'].map(async kind => {
        const res = await fetch(`${WORD_SOURCE}/${kind}-words-${size}.json`);
        if (!res.ok) throw new Error(`${kind}-words-${size}: ${res.statusText}`);
        return { size, words: await res.json() };
    })));
    const common = lists.filter(l => WORD_ANSWER_SIZES.includes(l.size)).flatMap(l => l.words);
    const short = new Set(common.filter(w => /^[a-z]{3,4}$/.test(w)));
    // Plurals and past tenses of shorter common words make poor answers ("cakes", "baked")
    const inflected = w =>
        (w.endsWith('s') && !w.endsWith('ss') && (short.has(w.slice(0, 4)) ||
            (w.endsWith('es') && short.has(w.slice(0, 3))) || (w.endsWith('ies') && short.has(w.slice(0, 2) + 'y')))) ||
        (w.endsWith('ed') && (short.has(w.slice(0, 3)) || short.has(w.slice(0, 4)) ||
            (w.endsWith('ied') && short.has(w.slice(0, 2) + 'y'))));
    const fiveLetter = words => [...new Set(words.filter(w => /^[a-z]{5}$/.test(w)))].sort();
    const answers = fiveLetter(common).filter(w => !inflected(w) && !WORD_NOT_ANSWERS.has(w));
    // Fixed-seed shuffle (mulberry32), so consecutive days aren't alphabetical
    let seed = 0x5eed1e55;
    const rand = () => {
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    for (let i = answers.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [answers[i], answers[j]] = [answers[j], answers[i]];
    }
    const result = { source: WORD_SOURCE, answers, guesses: fiveLetter(lists.flatMap(l => l.words)) };
    try { localStorage.setItem('wordList', JSON.stringify(result)); } catch { }
    return result;
}

// Which game the tab shows (Daily Word, or Linkword in linkword.js), kept for next time
let gameChoice = localStorage.getItem('gameChoice') === 'linkword' ? 'linkword' : 'word';

function showGames() {
    setAppView('games');
    switchGame(gameChoice);
}

function switchGame(name) {
    gameChoice = name;
    try { localStorage.setItem('gameChoice', name); } catch { }
    for (const btn of document.querySelectorAll('.game-switch [data-game]')) {
        btn.classList.toggle('active', btn.dataset.game === name);
        btn.setAttribute('aria-pressed', btn.dataset.game === name);
    }
    document.getElementById('word-game').hidden = name !== 'word';
    document.getElementById('linkword-game').hidden = name !== 'linkword';
    clearTimeout(wordResultsTimer);
    if (name === 'linkword') showLinkword();
    else showWordGame();
    if (slideshow) slideshow.resetIdleTimer();
}

async function showWordGame() {
    const token = ++wordLoadToken;
    try {
        if (!wordList) {
            wordMessage('Loading words...', 0);
            const { answers, guesses } = await loadWordList();
            wordList = { answers, valid: new Set(guesses) };
        }
        const res = await fetch('/api/games/players');
        if (!res.ok) throw new Error(res.statusText);
        gamePlayers = await res.json();
    } catch (err) {
        if (token === wordLoadToken) wordMessage(`Couldn't load the game: ${err.message}`, 0);
        return;
    }
    if (token !== wordLoadToken) return;
    if (!gamePlayers.some(u => u.id === gamePlayerId)) gamePlayerId = null;
    await loadWordGame();
    if (!gamePlayerId) loadWordResults();
}

// Everyone's attempts today: this server's family and players on servers linked over the peer link.
// Only this server's players can be picked to play here; the others are shown, labelled with their
// server, and played only on their own. Colours only, so nobody sees the word. Refreshed every minute.
const WORD_RESULTS_MS = 60 * 1000;
let wordResultsTimer = null;

async function loadWordResults() {
    clearTimeout(wordResultsTimer);
    if (appView !== 'games' || gameChoice !== 'word' || !wordList) return;
    const day = wordToday();
    try {
        const res = await fetch(`/api/games/today?day=${day}`);
        if (res.ok) renderWordResults(day, (await res.json()).players);
    } catch { /* tried again shortly */ }
    if (appView === 'games' && gameChoice === 'word') wordResultsTimer = setTimeout(loadWordResults, WORD_RESULTS_MS);
}

// The last results drawn, to redraw straight away when the player changes: { day, players }
let wordResultsLast = null;

// This server's players are buttons that pick who's playing (there's no separate list of names)
function renderWordResults(day, players) {
    const el = document.getElementById('word-results');
    wordResultsLast = { day, players };
    el.hidden = !players.length;
    if (el.hidden) return;
    const answer = wordAnswer(day);
    const score = p => p.status === 'won' ? `${p.guesses.length}/${WORD_GUESSES}`
        : p.status === 'lost' ? `X/${WORD_GUESSES}` : p.status === 'playing' ? 'Playing' : 'Not yet';
    // This server's family first, then each linked server's, finished games before unfinished
    const order = { won: 0, lost: 1, playing: 2, none: 3 };
    const sorted = [...players].sort((a, b) => (!!a.server - !!b.server) || (a.server || '').localeCompare(b.server || '')
        || order[a.status] - order[b.status] || (a.status === 'won' ? a.guesses.length - b.guesses.length : 0));
    el.innerHTML = sorted.map(p => {
        const inner = `
            <div class="word-result-grid">${p.guesses.map(g => `<div class="word-result-row">${
                wordScore(g, answer).map(s => `<i class="${s}"></i>`).join('')}</div>`).join('')}</div>
            <div class="word-result-name">${escapeHtml(p.name)}</div>
            ${p.server ? `<div class="word-result-server">${escapeHtml(p.server)}</div>` : ''}
            <div class="word-result-score ${p.status}">${score(p)}</div>`;
        const cls = `word-result${!p.server && p.id === gamePlayerId ? ' mine' : ''}${p.server ? ' linked' : ''}`;
        return p.server
            ? `<div class="${cls}" title="${escapeHtml(p.name)} (plays on ${escapeHtml(p.server)}): ${score(p)}">${inner}</div>`
            : `<button type="button" class="${cls}" aria-pressed="${p.id === gamePlayerId}"
                title="${escapeHtml(p.name)}: ${score(p)}${p.id === gamePlayerId ? '' : '. Click to play as them.'}"
                onclick="selectGamePlayer('${escapeHtml(p.id)}')">${inner}</button>`;
    }).join('');
}

// Who's playing, for both games
function selectGamePlayer(id) {
    if (wordSaving) return;
    gamePlayerId = id;
    try { localStorage.setItem('gamePlayer', id); } catch { }
    if (gameChoice === 'linkword') return loadLinkwordGame();
    if (wordResultsLast) renderWordResults(wordResultsLast.day, wordResultsLast.players);
    loadWordGame();
}

// Today's game and stats for the selected player
async function loadWordGame() {
    const token = ++wordLoadToken;
    wordGame = null;
    wordStats = null;
    wordTyped = '';
    wordMessage('', 0);
    renderWord();
    if (!gamePlayerId) return;
    const day = wordToday();
    try {
        const res = await fetch(`/api/games/players/${encodeURIComponent(gamePlayerId)}/game?day=${day}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || res.statusText);
        if (token !== wordLoadToken) return;
        wordGame = { day, guesses: data.guesses, status: data.status };
        wordStats = data.stats;
        renderWord();
        loadWordResults();
    } catch (err) {
        if (token === wordLoadToken) wordMessage(`Couldn't load the game: ${err.message}`, 0);
    }
}

// Colour each letter: right place, elsewhere in the word, or not in it. A repeated letter
// only counts as many times as it's in the answer, right-place matches first.
function wordScore(guess, answer) {
    const result = Array(WORD_LENGTH).fill('absent');
    const left = {};
    for (let i = 0; i < WORD_LENGTH; i++) {
        if (guess[i] === answer[i]) result[i] = 'correct';
        else left[answer[i]] = (left[answer[i]] || 0) + 1;
    }
    for (let i = 0; i < WORD_LENGTH; i++) {
        if (result[i] !== 'correct' && left[guess[i]] > 0) {
            result[i] = 'present';
            left[guess[i]]--;
        }
    }
    return result;
}

const wordOver = () => !!wordGame && wordGame.status !== 'playing';
// A game is on screen and not finished: the idle slideshow mustn't cover it
const gameInProgress = () => appView === 'games'
    && (gameChoice === 'linkword' ? linkwordInProgress() : wordGame?.status === 'playing');

// A message under the title; ms = 0 leaves it showing
function wordMessage(text, ms = 2000) {
    const el = document.getElementById('word-message');
    el.textContent = text;
    clearTimeout(wordMessageTimer);
    wordMessageTimer = null;
    if (ms) wordMessageTimer = setTimeout(() => { el.textContent = wordOver() ? wordEndText() : ''; }, ms);
}

// Doesn't give the word away: a finished board is left for others on the device to see
function wordEndText() {
    if (wordGame.status !== 'won') return 'Out of guesses. A new word tomorrow.';
    const praise = ['Genius!', 'Magnificent!', 'Impressive!', 'Splendid!', 'Great!', 'Phew!'];
    return `${praise[wordGame.guesses.length - 1]} A new word tomorrow.`;
}

function wordKey(key) {
    if (!wordGame || wordSaving) return;
    // Left open past midnight: on to the new day's game
    if (wordGame.day !== wordToday()) return loadWordGame();
    if (wordOver()) return;
    if (key === 'enter') return wordSubmit();
    if (key === 'backspace') wordTyped = wordTyped.slice(0, -1);
    else if (/^[a-z]$/.test(key) && wordTyped.length < WORD_LENGTH) wordTyped += key;
    renderWord();
}

async function wordSubmit() {
    if (wordTyped.length < WORD_LENGTH) return wordShake('Not enough letters');
    if (!wordList.valid.has(wordTyped)) return wordShake('Not in the word list');
    const game = wordGame;
    const guesses = [...game.guesses, wordTyped];
    const status = wordTyped === wordAnswer(game.day) ? 'won' : guesses.length >= WORD_GUESSES ? 'lost' : 'playing';
    wordSaving = true;
    try {
        const res = await fetch(`/api/games/players/${encodeURIComponent(gamePlayerId)}/game`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ day: game.day, guesses, status })
        });
        const data = await res.json();
        if (game !== wordGame) return; // switched player meanwhile
        if (res.status === 409) {
            // Played on another device meanwhile: show that game instead
            Object.assign(wordGame, { guesses: data.guesses, status: data.status });
            wordStats = data.stats;
            wordTyped = '';
            renderWord();
            if (!wordOver()) wordMessage('Updated from another device');
            return;
        }
        if (!res.ok) throw new Error(data.error || res.statusText);
        Object.assign(wordGame, { guesses, status });
        wordStats = data.stats;
        wordTyped = '';
        renderWord(true);
        setTimeout(loadWordResults, WORD_REVEAL_MS); // once the tiles have turned
    } catch (err) {
        if (game === wordGame) wordMessage(`Couldn't save the guess: ${err.message}`, 4000);
    } finally {
        wordSaving = false;
    }
}

function wordShake(text) {
    wordMessage(text);
    const row = document.querySelector(`#word-board .word-row[data-row="${wordGame.guesses.length}"]`);
    if (!row) return;
    row.classList.remove('shake');
    void row.offsetWidth; // restart the animation
    row.classList.add('shake');
}

function renderGamePlayers() {
    const el = document.getElementById('game-players');
    if (!gamePlayers.length) {
        el.innerHTML = `<span class="game-players-label">No players yet.</span>
            <button type="button" class="btn-control btn-small primary" onclick="openGamePlayerSettings()">Add Family</button>`;
        return;
    }
    // Players are picked by clicking their attempts (renderWordResults)
    el.innerHTML = '';
}

function openGamePlayerSettings() {
    openSettings('games');
}

// revealLast flips the tiles of the guess just made, and holds back its keyboard colours till they've turned.
// A finished game shows only the colours, so the letters (and the word) aren't there for others to see.
function renderWord(revealLast = false, showLetters = revealLast || !wordOver()) {
    if (!wordList || gameChoice !== 'word') return; // drawn again when it's switched back to
    if (slideshow) slideshow.resetIdleTimer(); // re-arm once the game ends
    renderGamePlayers();
    const day = wordGame?.day ?? wordToday();
    const answer = wordAnswer(day);
    const guesses = wordGame?.guesses || [];
    document.getElementById('word-number').textContent = `#${day - WORD_FIRST_DAY + 1}`;
    document.getElementById('games-view').classList.toggle('no-player', !wordGame);
    if (!gamePlayerId && gamePlayers.length) wordMessage('Pick who\'s playing to start.', 0);

    const board = document.getElementById('word-board');
    board.innerHTML = '';
    const keyStates = {};
    const rank = { absent: 1, present: 2, correct: 3 };
    guesses.forEach((guess, r) => {
        if (!showLetters || (revealLast && r === guesses.length - 1)) return;
        wordScore(guess, answer).forEach((state, i) => {
            if (!(rank[keyStates[guess[i]]] >= rank[state])) keyStates[guess[i]] = state;
        });
    });
    for (let r = 0; r < WORD_GUESSES; r++) {
        const row = document.createElement('div');
        row.className = 'word-row';
        row.dataset.row = r;
        const guess = guesses[r];
        const score = guess ? wordScore(guess, answer) : null;
        const letters = guess || (r === guesses.length ? wordTyped : '');
        for (let i = 0; i < WORD_LENGTH; i++) {
            const tile = document.createElement('div');
            tile.className = 'word-tile';
            if (showLetters) tile.textContent = letters[i] || '';
            if (letters[i]) tile.classList.add('filled');
            if (score) {
                tile.classList.add(score[i]);
                if (revealLast && r === guesses.length - 1) {
                    tile.classList.add('reveal');
                    tile.style.animationDelay = `${i * 0.25}s`;
                }
            }
            row.appendChild(tile);
        }
        board.appendChild(row);
    }
    renderWordKeyboard(keyStates);

    const s = wordStats;
    document.getElementById('word-stats').textContent = s?.played
        ? `Played ${s.played} · Won ${Math.round(100 * s.won / s.played)}% · Streak ${s.streak} · Best ${s.best}`
        : '';
    if (revealLast) {
        const game = wordGame;
        setTimeout(() => {
            if (appView !== 'games' || game !== wordGame) return;
            if (!wordOver()) return renderWord();
            // Just finished: a few seconds to look at the board (and the word, if missed) before it's blanked
            renderWord(false, true);
            if (game.status === 'lost') wordMessage(`The word was ${wordAnswer(game.day).toUpperCase()}.`, 0);
            setTimeout(() => {
                if (appView === 'games' && game === wordGame) renderWord();
            }, WORD_LETTERS_SHOWN_MS);
        }, WORD_REVEAL_MS);
    } else if (wordOver()) {
        wordMessage(wordEndText(), 0);
    }
}

function renderWordKeyboard(keyStates) {
    const keyboard = document.getElementById('word-keyboard');
    keyboard.innerHTML = '';
    for (const keys of WORD_KEY_ROWS) {
        const row = document.createElement('div');
        row.className = 'word-key-row';
        for (const k of keys) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.tabIndex = -1; // keep focus off the keys so a typed Enter isn't also a click
            btn.className = 'word-key';
            const key = k === '+' ? 'enter' : k === '-' ? 'backspace' : k;
            if (k === '+') {
                btn.textContent = 'Enter';
                btn.classList.add('wide');
            } else if (k === '-') {
                btn.classList.add('wide');
                btn.setAttribute('aria-label', 'Backspace');
                btn.innerHTML = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M21 5H8l-6 7 6 7h13a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1Z"></path><line x1="17" y1="9" x2="11" y2="15"></line><line x1="11" y1="9" x2="17" y2="15"></line></svg>`;
            } else {
                btn.textContent = k;
                if (keyStates[k]) btn.classList.add(keyStates[k]);
            }
            btn.onclick = () => wordKey(key);
            row.appendChild(btn);
        }
        keyboard.appendChild(row);
    }
}

// Physical keyboard, while the tab is showing and nothing else wants the keys
document.addEventListener('keydown', e => {
    if (appView !== 'games' || gameChoice !== 'word' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches?.('input, textarea, select, [contenteditable]')) return;
    if (typeof slideshow !== 'undefined' && slideshow?.isActive) return;
    if ([...document.querySelectorAll('[id$="-modal"]')].some(m => m.style.display === 'flex')) return;
    const key = e.key.toLowerCase();
    if (key === 'enter' || key === 'backspace' || /^[a-z]$/.test(key)) {
        e.preventDefault();
        wordKey(key);
    }
});

// --- Server Settings → Family: the people who play games and eat meals (game players) ---
async function loadGamePlayerSettings() {
    const listEl = document.getElementById('game-players-list');
    if (!listEl) return;
    try {
        const users = await (await fetch('/api/games/players')).json();
        listEl.innerHTML = users.length
            ? users.map(u => `
                <div class="calendar-settings-row">
                    <span class="game-player-name">${escapeHtml(u.name)}</span>
                    <button class="btn-control btn-small" onclick="removeGamePlayer('${escapeHtml(u.id)}', this)"
                        title="Remove this person, their game stats and them from planned meals">Remove</button>
                </div>`).join('')
            : '<span class="settings-hint">No family yet.</span>';
    } catch (err) {
        listEl.innerHTML = '<span class="settings-hint">Could not load the family.</span>';
    }
}

async function addGamePlayer() {
    const input = document.getElementById('game-player-add-name');
    const name = input.value.trim();
    if (!name) return setCalendarSettingsStatus('game-players-status', 'Enter a name first.', true);
    try {
        const res = await fetch('/api/games/players', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to add them');
        input.value = '';
        setCalendarSettingsStatus('game-players-status', `Added ${data.name}.`, false);
        await loadGamePlayerSettings();
    } catch (err) {
        setCalendarSettingsStatus('game-players-status', err.message, true);
    }
}

async function removeGamePlayer(id, btn) {
    const name = btn.closest('.calendar-settings-row')?.querySelector('.game-player-name')?.textContent || 'this person';
    if (!confirm(`Remove ${name}? Their games and stats will be deleted, and they're taken off planned meals.`)) return;
    try {
        const res = await fetch(`/api/games/players/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).error || 'Failed');
        setCalendarSettingsStatus('game-players-status', `Removed ${name}.`, false);
        await loadGamePlayerSettings();
    } catch (err) {
        setCalendarSettingsStatus('game-players-status', `Couldn't remove them: ${err.message}`, true);
    }
}
