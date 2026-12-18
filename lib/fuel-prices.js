// Petrol station prices from the UK government's Fuel Finder scheme (The Motor Fuel Price (Open Data)
// Regulations 2025): every forecourt has to publish its pump prices within 30 minutes of a change.
// Reading them needs a free client id and secret from the Fuel Finder developer portal, saved as
// { clientId, clientSecret } in the "fuelFinderAccount" setting.
//
// The API has no search by location, only the whole country in batches of 500. So every station and
// its latest prices are read once and all of them kept, so any place in the UK can be shown straight
// away. Day-by-day history is only kept for stations within KEEP_MILES of the places this device has
// been (the "areas"). After that only changes are asked for ("effective-start-timestamp"): prices
// changed since the last check, at most every quarter of an hour while someone's looking and at
// least once a day when nobody is, and new or closed stations once a day. That's usually one small request. What's kept is saved on
// disk so a restart carries on from there.
// Prices are pence per litre. The API only answers UK addresses (others get 403).
import axios from 'axios';
import fs from 'fs';
import path from 'path';

const API = 'https://www.fuel-finder.service.gov.uk/api/v1';
const BATCH_SIZE = 500;
const MAX_BATCHES = 60;
const BATCH_GAP = 2100; // the API allows about 30 requests a minute, one at a time
const STATIONS_TTL = 24 * 60 * 60 * 1000;
const PRICES_TTL = 15 * 60 * 1000;
const DAILY_REFRESH = 24 * 60 * 60 * 1000; // prices are read at least this often, looked at or not
const DAILY_CHECK = 60 * 60 * 1000; // how often that's checked
const OVERLAP =10 * 60 * 1000; // changes are asked for from a little before the last check
export const KEEP_MILES = 30; // history is kept for stations this close to each area
export const MAX_RADIUS = 20; // so a device can move about 10 miles before it needs a new area
const MAX_AREAS = 4;
const FIRST_LOAD_WAIT = 8000; // a request waits this long for a first read before replying "loading"
export const HISTORY_DAYS = 90; // each area station's daily prices are kept this long
export const FUELS = ['E10', 'E5', 'B7_STANDARD', 'B7_PREMIUM', 'B10', 'HVO'];

let store = null;
let cacheFile = null;
let account = null;
let token = null; // { value, exp }
// { country: true, areas: [{ lat, lon }], stations: { id: station }, stationsAt, pricesAt } (times are when each read began).
// Every station in the country is kept; only those near an area have history.
let data = null;
let loading = null; // the refresh in progress
let lastError = null;

const log = (...args) => console.log('[FUEL]', ...args);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = (message, status) => Object.assign(new Error(message), { status });

export function init({ getSetting, setSetting, cachePath }) {
    store = { getSetting, setSetting };
    cacheFile = cachePath;
    account = getSetting('fuelFinderAccount', null);
    try {
        data = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } catch (e) { /* none yet */ }
    // Saves from before areas were kept are dropped. Saves from before the whole country was kept
    // (no `country`) keep their areas and history, and the next refresh reads every station again.
    if (!Array.isArray(data?.areas) || !data.stations) data = null;
    reconcile();
    // Kept up to date at least once a day even when nobody's looking, so each day's prices make the history
    setInterval(dailyRefresh, DAILY_CHECK).unref?.();
    setTimeout(dailyRefresh, 60000).unref?.();
}

function dailyRefresh() {
    if (!isConfigured() || !data || loading) return;
    if (Date.now() - data.pricesAt < DAILY_REFRESH) return;
    log('Daily price check...');
    refresh().catch(() => { });
}

export const isConfigured = () => !!(account?.clientId && account?.clientSecret);

export function getAccount() {
    return { clientId: account?.clientId || '', hasSecret: !!account?.clientSecret };
}

// The whole login, for copying to another install
export function getCredentials() {
    return isConfigured() ? { clientId: account.clientId, clientSecret: account.clientSecret } : null;
}

// A blank secret keeps the saved one. Signs in straight away so a wrong id or secret shows up here.
export async function setAccount({ clientId, clientSecret }) {
    account = {
        clientId: String(clientId ?? account?.clientId ?? '').trim(),
        clientSecret: clientSecret ? String(clientSecret).trim() : account?.clientSecret || '',
    };
    store.setSetting('fuelFinderAccount', account);
    token = null;
    lastError = null;
    if (isConfigured()) await getToken();
    return getAccount();
}

const HEADERS = { Accept: 'application/json', 'User-Agent': 'AMMUI' };

function apiError(err) {
    const status = err.response?.status;
    if (status === 403) return fail('Fuel Finder refused the request. It only answers from UK internet addresses, and needs a valid client id and secret.', 403);
    const body = err.response?.data;
    const msg = body?.message || body?.error_description || body?.error || err.message;
    return fail(typeof msg === 'string' ? msg : err.message, status);
}

// The token reply is { data: { access_token, expires_in } }; the OAuth-standard flat form is accepted too
async function getToken() {
    if (token && Date.now() < token.exp - 60000) return token.value;
    token = null;
    let reply;
    try {
        reply = (await axios.post(`${API}/oauth/generate_access_token`,
            { client_id: account.clientId, client_secret: account.clientSecret },
            { headers: { ...HEADERS, 'Content-Type': 'application/json' }, timeout: 20000 })).data;
    } catch (err) {
        const e = apiError(err);
        if (e.status === 400 || e.status === 401) throw fail('Fuel Finder refused the client id and secret', 401);
        throw e;
    }
    const t = reply?.data || reply;
    if (!t?.access_token) throw fail('Fuel Finder didn\'t send a sign-in token', 502);
    token = { value: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
    return token.value;
}

async function getBatch(what, n, since) {
    const params = { 'batch-number': n };
    if (since) params['effective-start-timestamp'] = since;
    for (let attempt = 0; ; attempt++) {
        const auth = `Bearer ${await getToken()}`; // a refused login isn't retried
        try {
            const reply = await axios.get(`${API}/${what}`, { params, headers: { ...HEADERS, Authorization: auth }, timeout: 60000 });
            const body = reply.data;
            return Array.isArray(body) ? body : body?.data || body?.items || [];
        } catch (err) {
            const status = err.response?.status;
            // Past the last batch (or when nothing has changed) some deployments answer 404 rather than an empty list
            if (status === 404 && (n > 1 || since)) return [];
            if (status === 401 && attempt === 0) { token = null; continue; }
            if ((status === 429 || status >= 500 || !status) && attempt < 3) { await sleep(status === 429 ? 60000 : 5000 * (attempt + 1)); continue; }
            throw apiError(err);
        }
    }
}

// Every batch; with `since` (ms), only what's changed from then
async function getAll(what, since) {
    // UTC. Were it taken as UK time instead, that only asks for up to an hour more.
    const stamp = since ? new Date(since - OVERLAP).toISOString().slice(0, 19).replace('T', ' ') : null;
    const all = [];
    for (let n = 1; n <= MAX_BATCHES; n++) {
        if (n > 1) await sleep(BATCH_GAP);
        const batch = await getBatch(what, n, stamp);
        all.push(...batch);
        if (batch.length < BATCH_SIZE) break;
    }
    return all;
}

const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
const inUk = (lat, lon) => lat > 49 && lat < 61.5 && lon > -9 && lon < 2.5;

// Some coordinates arrive swapped or with the longitude's sign lost; fixed only when that lands in the UK
function fixLocation(lat, lon) {
    if (inUk(lat, lon)) return [lat, lon];
    for (const [a, b] of [[lon, lat], [lat, -lon], [lon, -lat]]) if (inUk(a, b)) return [a, b];
    return null;
}

const MILES_PER_DEGREE = 69.09;
function miles(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * rad / 2) ** 2
        + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
    return 2 * Math.asin(Math.sqrt(a)) / rad * MILES_PER_DEGREE;
}

const isLocal = (s, areas) => areas.some(a => miles(a.lat, a.lon, s.lat, s.lon) <= KEEP_MILES);

function toStation(s, old) {
    const loc = s.location || {};
    const at = fixLocation(num(loc.latitude), num(loc.longitude));
    if (!s.node_id || !at || s.permanent_closure === true) return null;
    return {
        id: s.node_id,
        name: String(s.trading_name || s.brand_name || 'Petrol station').trim(),
        brand: String(s.brand_name || '').trim(),
        address: [loc.address_line_1, loc.address_line_2, loc.city].map(x => String(x || '').trim()).filter(Boolean).join(', '),
        postcode: String(loc.postcode || '').trim().toUpperCase(),
        phone: s.public_phone_number || '',
        lat: at[0], lon: at[1],
        motorway: !!s.is_motorway_service_station,
        supermarket: !!s.is_supermarket_service_station,
        closed: !!s.temporary_closure,
        prices: old?.prices || {},
        history: old?.history || {},
    };
}

// Adds, updates or (when closed for good or unplaceable) drops stations
function applyStations(stations, list) {
    for (const s of list) {
        const st = toStation(s, stations[s.node_id]);
        if (st) stations[st.id] = st;
        else delete stations[s.node_id];
    }
}

// History is only kept near an area; stations outside them lose theirs (e.g. when an old area is dropped)
function pruneHistory(stations, areas) {
    for (const st of Object.values(stations)) {
        if (st.history && Object.keys(st.history).length && !isLocal(st, areas)) st.history = {};
    }
}

// Pence per litre; a few forecourts send pounds. Anything else implausible is left out.
function cleanPrice(p) {
    let v = num(p);
    if (v > 0.5 && v < 3.5) v *= 100;
    return v >= 50 && v <= 350 ? Math.round(v * 10) / 10 : null;
}

// The UK date a price took effect on, as YYYY-MM-DD (today when the time is missing or unreadable)
function ukDay(when) {
    const d = when ? new Date(when) : new Date();
    return (isNaN(d) ? new Date() : d).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
}

// One price a day per fuel, the last one seen for that day: { E10: [['2026-11-13', 139.9], ...] }, oldest first.
// History only goes back to when this server started watching (plus the day each price then on show began).
function recordHistory(st, type, price, when) {
    st.history ||= {};
    const days = st.history[type] ||= [];
    const day = ukDay(when);
    const i = days.findIndex(([d]) => d >= day);
    if (i === -1) days.push([day, price]);
    else if (days[i][0] === day) days[i][1] = price;
    else days.splice(i, 0, [day, price]);
    const cutoff = ukDay(Date.now() - HISTORY_DAYS * 86400000);
    while (days.length > 1 && days[1][0] <= cutoff) days.shift(); // the one before the cutoff stays, as the price on that day
}

const timeOf = when => { const t = when ? Date.parse(when) : NaN; return isNaN(t) ? 0 : t; };

// Only the fuels listed for a station change; the others keep their last price.
// A reply can hold more than one record for the same fuel (and an older one can come after a newer one),
// so a price only replaces one that took effect no later than it does.
function applyPrices(stations, list, areas) {
    let count = 0;
    for (const p of list) {
        const st = stations[p.node_id];
        if (!st) continue;
        for (const fp of p.fuel_prices || []) {
            const type = String(fp.fuel_type || '').toUpperCase();
            const price = cleanPrice(fp.price);
            if (!FUELS.includes(type)) continue;
            if (price === null) { delete st.prices[type]; continue; }
            const effective = fp.price_change_effective_timestamp || fp.price_last_updated || null;
            const old = st.prices[type];
            if (!old || timeOf(effective) >= timeOf(old.effective || old.updated)) {
                st.prices[type] = { price, updated: fp.price_last_updated || effective, effective };
            }
            if (isLocal(st, areas)) recordHistory(st, type, price, effective);
            count++;
        }
    }
    return count;
}

// Saves from before the check above can show an older price than the latest day in the history; that day's price is taken
function reconcile() {
    for (const st of Object.values(data?.stations || {})) {
        for (const [type, p] of Object.entries(st.prices || {})) {
            const last = st.history?.[type]?.at(-1);
            if (last && last[0] > ukDay(p.effective || p.updated) && last[1] !== p.price) {
                st.prices[type] = { price: last[1], updated: `${last[0]}T12:00:00Z`, effective: `${last[0]}T12:00:00Z` };
            }
        }
    }
}

function save() {
    try {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify(data));
    } catch (err) {
        log(`Couldn't save the prices: ${err.message}`);
    }
}

const covers = (area, lat, lon, radius) => miles(area.lat, area.lon, lat, lon) + radius <= KEEP_MILES;

// Brings the saved stations and prices up to date, first reading every station and price when the
// whole country isn't saved yet. `area` (a place this device is at) is added to the areas history is
// kept for, when none covers it. Joins a refresh in progress.
function refresh(area) {
    if (loading) return loading;
    loading = (async () => {
        const started = Date.now();
        const next = data ? { ...data, stations: { ...data.stations } } : { areas: [], stations: {}, stationsAt: 0, pricesAt: 0 };
        if (area && !next.areas.some(a => covers(a, area.lat, area.lon, MAX_RADIUS))) {
            next.areas = [...next.areas, { lat: area.lat, lon: area.lon }].slice(-MAX_AREAS);
            log(`Keeping price history within ${KEEP_MILES} miles of a new area.`);
        }
        const full = !next.country;
        if (full) {
            log('Reading every station and price once...');
            const stations = {};
            applyStations(stations, await getAll('pfs'));
            for (const s of Object.values(stations)) {
                s.prices = next.stations[s.id]?.prices || {};
                s.history = next.stations[s.id]?.history || {};
            }
            next.stations = stations;
            next.stationsAt = started;
            await sleep(BATCH_GAP);
            applyPrices(next.stations, await getAll('pfs/fuel-prices'), next.areas);
            next.pricesAt = started;
            next.country = true;
        } else {
            if (started - next.stationsAt > STATIONS_TTL) {
                applyStations(next.stations, await getAll('pfs', next.stationsAt));
                next.stationsAt = started;
            }
            applyPrices(next.stations, await getAll('pfs/fuel-prices', next.pricesAt), next.areas);
            next.pricesAt = started;
        }
        pruneHistory(next.stations, next.areas);
        data = next;
        lastError = null;
        save();
        if (full) log(`Kept ${Object.keys(next.stations).length} stations in ${Math.round((Date.now() - started) / 1000)}s.`);
    })().catch(err => {
        lastError = err.message;
        log(`Couldn't read prices: ${err.message}`);
        throw err;
    }).finally(() => { loading = null; });
    return loading;
}

// Stations within `radius` miles of lat, lon, nearest first. Until the whole country has been read
// once (and the place isn't in an old save's areas), this waits a little for it, then says it's
// still loading. `pick` is a one-off look somewhere else: it isn't made an area, so it gets no
// history and never pushes out the device's own area.
export async function nearby({ lat, lon, radius = 5, pick = false }) {
    if (!isConfigured()) return { configured: false };
    radius = Math.min(radius, MAX_RADIUS);
    const shown = () => !!data && (data.country || data.areas.some(a => covers(a, lat, lon, radius)));
    const known = shown();
    const newArea = !pick && !data?.areas.some(a => covers(a, lat, lon, MAX_RADIUS));
    const stale = !known || !data.country || newArea || Date.now() - data.pricesAt > PRICES_TTL || Date.now() - data.stationsAt > STATIONS_TTL;
    if (stale) {
        const run = refresh(pick ? null : { lat, lon });
        run.catch(() => { });
        if (!known) {
            const done = await Promise.race([run.then(() => true, () => true), sleep(FIRST_LOAD_WAIT).then(() => false)]);
            if (!shown()) return done ? { configured: true, error: lastError || 'No prices yet' } : { configured: true, loading: true };
        }
    }
    const stations = Object.values(data.stations)
        .map(({ history, ...s }) => ({ ...s, miles: Math.round(miles(lat, lon, s.lat, s.lon) * 10) / 10 }))
        .filter(s => s.miles <= radius && Object.keys(s.prices).length)
        .sort((a, b) => a.miles - b.miles);
    return { configured: true, updated: data.pricesAt, refreshing: !!loading, error: lastError, stations };
}

// One station's daily prices for each fuel (see recordHistory), or null when it isn't kept
export function history(id) {
    const st = data?.stations[id];
    if (!st) return null;
    // Stations saved before history was kept start from the price then on show
    const out = {};
    for (const [type, p] of Object.entries(st.prices)) {
        out[type] = st.history?.[type]?.length ? st.history[type] : [[ukDay(p.updated), p.price]];
    }
    return { id, name: st.name, today: ukDay(), history: out };
}
