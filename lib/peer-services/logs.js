// The peer link's logs service: a linked server can read this one's recent log, to see what's going
// wrong on a machine in another house. Read-only, and refused unless it's been switched on here
// (Settings → Peer Link), as logs name files, devices and addresses.
//
// On the server connected to (logsServiceRouter, at /peer/v1/logs):
//   GET /entries?run=&after= -> { run, logs: [{ id, type, timestamp, category, message }] }
// `run` is this start of the server, and `after` the id of the last line already had from it: only
// newer ones are sent. With another run (the server has restarted since), everything it has is.
import crypto from 'crypto';
import express from 'express';

export const LOGS_SERVICE = 'logs';
export const LOGS_SERVICE_VERSION = 1;

const MAX_ENTRIES = 1000;
const MAX_MESSAGE = 4000;
const TYPES = new Set(['log', 'warn', 'error']);
const run = crypto.randomUUID();

// Addresses in error messages can carry a key or a password, which aren't for anyone else
export const maskSecrets = text => text
    .replace(/([?&][\w-]*(?:key|token|secret|password|passwd|signature|credential|auth)[\w-]*=)[^&\s"']+/gi, '$1***')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+@/gi, '$1***@')
    .replace(/\b(Bearer|Basic) [A-Za-z0-9+/=._~-]{8,}/g, '$1 ***');

const cut = text => text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…` : text;

// enabled() -> whether this server lets others see its log; entries() -> its lines, oldest first
export function logsServiceRouter({ enabled, entries }) {
    const router = express.Router();
    router.get('/entries', (req, res) => {
        if (!enabled()) return res.status(403).json({ error: 'That server isn\'t sharing its logs', code: 'LOGS_OFF' });
        const after = req.query.run === run ? Number(req.query.after) || 0 : 0;
        res.json({
            run,
            logs: entries().filter(l => l.id > after).slice(-MAX_ENTRIES).map(l => ({
                id: l.id, type: l.type, timestamp: l.timestamp, category: l.category, message: cut(maskSecrets(String(l.message))),
            })),
        });
    });
    return router;
}

// The connecting side: a linked server's log lines, newer than `after` if it's still on the same run.
// What comes back is checked, as it's shown in this server's pages.
export async function peerLogs(peers, id, { run: lastRun, after } = {}) {
    const data = await peers.service(id, LOGS_SERVICE).getJson('/entries', { run: lastRun, after }, { timeout: 15000 });
    const logs = (Array.isArray(data.logs) ? data.logs.slice(-MAX_ENTRIES) : [])
        .filter(l => Number.isInteger(l?.id) && /^[\d :.-]{19,23}$/.test(l.timestamp))
        .map(l => ({
            id: l.id, type: TYPES.has(l.type) ? l.type : 'log', timestamp: l.timestamp,
            category: String(l.category || 'GENERAL').slice(0, 40), message: cut(String(l.message ?? '')),
        }));
    return { run: String(data.run || '').slice(0, 64), logs };
}
