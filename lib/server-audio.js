// The server's own audio outputs as players: Bluetooth speakers paired with it, and anything wired
// (USB, HDMI, headphone socket). mpv does the playing. It also lists the outputs, the same way on
// Windows, Linux and macOS, so its names for them are the ones used to play.
//
// Pairing is left to the operating system. A paired speaker that's switched off or out of range
// drops out of mpv's list: its player stays, shown as offline, until it's back.
import { execFile, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import VirtualRenderer from './virtual-renderer.js';

const IS_WIN = process.platform === 'win32';
// Not plain "mpv" on Windows: that finds mpv.com first, a console wrapper that would be stopped
// without stopping the mpv.exe it started
const MPV = IS_WIN ? 'mpv.exe' : 'mpv';
const SCAN_EVERY_MS = 30 * 1000;
const RESCAN_AFTER_MS = 5 * 1000; // at most this often while someone's looking at an offline speaker
const START_TIMEOUT_MS = 15 * 1000;

// As a system service on Linux, AMMUI isn't told where its user's sound server (PipeWire or
// PulseAudio) is. It's always in the same place.
function mpvEnv() {
    if (process.platform !== 'linux' || process.env.XDG_RUNTIME_DIR) return process.env;
    const dir = `/run/user/${process.getuid()}`;
    return fs.existsSync(dir) ? { ...process.env, XDG_RUNTIME_DIR: dir } : process.env;
}

const run = (file, args) => new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 10000, env: mpvEnv(), maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => err ? reject(err) : resolve(stdout));
});

// `mpv --audio-device=help` lists one output a line:   'wasapi/{guid}' (Speakers (JBL Flip 5))
export function parseDeviceList(text) {
    return text.split(/\r?\n/)
        .map(line => line.match(/^\s+'(.+?)' \((.*)\)\s*$/))
        .filter(Boolean)
        .map(m => ({ name: m[1], description: m[2] }));
}

// Windows' own record of what each output is connected by: endpoint id -> BTHENUM, USB, HDAUDIO...
export function parseEnumerators(text) {
    const found = new Map();
    let id = null;
    for (const line of text.split(/\r?\n/)) {
        const key = line.match(/\\Render\\(\{[^}]+\})\\Properties/i);
        if (key) { id = key[1].toLowerCase(); continue; }
        const value = line.match(/REG_SZ\s+(\S+)/);
        if (value && id) found.set(id, value[1].toUpperCase());
    }
    return found;
}

const MAC = /(?:[0-9a-f]{2}[_:-]){5}[0-9a-f]{2}/i;

// mpv's list as { id, audioDevice, name, bluetooth, handsFree }. `id` stays the same for an output
// for good: a Bluetooth speaker's is its address where that's known, as the rest of its name on
// Linux changes with the sound server and the codec.
export function describeOutputs(list, enumerators = new Map()) {
    const byDriver = new Map();
    for (const { name, description } of list) {
        const slash = name.indexOf('/');
        if (slash === -1) continue; // "auto", and a driver's own default
        const driver = name.slice(0, slash);
        if (!byDriver.has(driver)) byDriver.set(driver, []);
        byDriver.get(driver).push({ audioDevice: name, target: name.slice(slash + 1), description });
    }
    // Linux lists the same outputs once for each sound system it has: keep to the best of them.
    // ALSA has a dozen names for each card; sysdefault is the one that takes any kind of audio.
    const driver = ['wasapi', 'coreaudio', 'pipewire', 'pulse', 'alsa'].find(d => byDriver.has(d));
    if (!driver) return [];
    return byDriver.get(driver)
        .filter(o => driver !== 'alsa' || o.target.startsWith('sysdefault:'))
        .map(({ audioDevice, target, description }) => {
            const enumerator = enumerators.get(target.toLowerCase()) || '';
            const mac = target.match(MAC)?.[0].replace(/[^0-9a-f]/gi, '').toLowerCase();
            const bluetooth = driver === 'wasapi' ? enumerator.startsWith('BTH')
                : driver === 'coreaudio' ? !!mac : /^bluez/.test(target);
            // Windows can list a speaker with a microphone twice, the second for phone calls
            const handsFree = enumerator === 'BTHHFENUM' && /hands-?free/i.test(description);
            // "Speakers (JBL Flip 5)", "Headphones (JBL Flip 5 Stereo)" -> "JBL Flip 5"
            const inner = bluetooth && driver === 'wasapi' && description.match(/^[^(]+\((.+)\)$/);
            const name = inner ? inner[1].replace(/ Stereo$/, '') : description || target;
            const id = bluetooth && mac ? `bt-${mac}`
                : crypto.createHash('sha1').update(target).digest('hex').slice(0, 16);
            return { id, audioDevice, name, bluetooth, handsFree };
        });
}

// One running mpv, spoken to over its JSON socket (a named pipe on Windows)
class Mpv {
    constructor(args, { onEvent, onExit }) {
        this.pending = new Map();
        this.nextRequest = 1;
        this.closed = false;
        const id = `ammui-mpv-${process.pid}-${crypto.randomBytes(8).toString('hex')}`;
        // In a folder only this user can open, as whoever has the socket can have mpv run programs
        this.dir = IS_WIN ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'ammui-mpv-'));
        this.address = IS_WIN ? `\\\\.\\pipe\\${id}` : path.join(this.dir, 'socket');
        this.onEvent = onEvent;
        this.onExit = onExit;
        this.child = spawn(MPV, [...args, `--input-ipc-server=${this.address}`],
            { windowsHide: true, stdio: 'ignore', env: mpvEnv() });
        this.stopWithServer = () => this.child.kill();
        process.once('exit', this.stopWithServer);
        this.child.once('error', err => this.close(err.code === 'ENOENT'
            ? new Error('mpv is not installed on the server (see Settings > Tools)') : err));
        this.child.once('exit', () => this.close(new Error('mpv stopped unexpectedly')));
        this.ready = this.connect();
        this.ready.catch(() => { });
    }

    async connect() {
        const until = Date.now() + START_TIMEOUT_MS;
        while (!this.closed && Date.now() < until) {
            try {
                this.socket = await new Promise((resolve, reject) => {
                    const s = net.connect(this.address);
                    s.once('connect', () => { s.off('error', reject); resolve(s); });
                    s.once('error', reject);
                });
                break;
            } catch { await new Promise(r => setTimeout(r, 30)); } // mpv hasn't opened it yet
        }
        if (this.closed || !this.socket) {
            this.socket?.destroy();
            const err = this.closeError || new Error('mpv did not start');
            this.close(err);
            throw err;
        }
        let buffer = '';
        this.socket.setEncoding('utf8');
        this.socket.on('error', () => { });
        this.socket.on('data', chunk => {
            buffer += chunk;
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) {
                try { this.receive(JSON.parse(line)); } catch (err) { console.warn(`[SERVER AUDIO] ${err.message}`); }
            }
        });
    }

    receive(message) {
        if (message.event) return this.closed ? undefined : this.onEvent(message);
        const waiting = this.pending.get(message.request_id);
        if (!waiting) return;
        this.pending.delete(message.request_id);
        if (message.error === 'success') waiting.resolve(message.data);
        else waiting.reject(new Error(`mpv: ${message.error}`));
    }

    async command(command) {
        await this.ready;
        if (this.closed) throw this.closeError;
        const request_id = this.nextRequest++;
        return new Promise((resolve, reject) => {
            this.pending.set(request_id, { resolve, reject });
            this.socket.write(JSON.stringify({ command, request_id }) + '\n');
        });
    }

    close(err = new Error('Playback was stopped')) {
        if (this.closed) return;
        this.closed = true;
        this.closeError = err;
        process.off('exit', this.stopWithServer);
        this.child.kill();
        this.socket?.destroy();
        for (const { reject } of this.pending.values()) reject(err);
        this.pending.clear();
        if (this.dir) fs.rm(this.dir, { recursive: true, force: true }, () => { });
        this.onExit(err);
    }
}

// The playlist is kept here, as the Browser player's is; mpv only has the track that's playing.
// It runs from play to stop, so a speaker isn't held on to (or kept awake) in between.
export class ServerAudioRenderer extends VirtualRenderer {
    // `output()` is the output's current entry from the scan, or null while it isn't connected
    constructor(device, { output, onOutputs, rescan }) {
        super(device);
        this.output = output;
        this.onOutputs = onOutputs;
        this.rescan = rescan;
        this.mpv = null;
        this.starting = null; // { auto, resolve, reject } until the track is heard, or fails
        this.failures = 0;
    }

    log(command) { console.log(`[COMMAND] Sending ${command} command to ${this.device.friendlyName} (Server audio)`); }

    track(id = this.currentTrackId) { return this.playlist.find(t => String(t.id) === String(id)); }

    requireOutput() {
        const output = this.output();
        if (!output) throw new Error(`${this.device.customName || this.device.friendlyName} isn't connected to the server`);
        return output;
    }

    async load(track, position = 0, { auto = false } = {}) {
        // mpv would open files and much else besides
        if (!/^https?:\/\//i.test(track.uri || '')) throw new Error('Only http addresses can be played');
        const output = this.requireOutput();
        this.starting?.resolve(); // another track was chosen before that one got going

        this.currentTrackId = track.id;
        this.transportState = 'Playing';
        this.position = position;
        this.duration = this._parseTime(track.duration);

        if (this.mpv && this.audioDevice !== output.audioDevice) this.quit();
        if (!this.mpv) {
            this.audioDevice = output.audioDevice;
            const mpv = new Mpv([
                '--no-config', '--load-scripts=no', '--ytdl=no', '--no-terminal', '--idle=yes', '--vid=no',
                '--input-media-keys=no', '--volume-max=100', `--volume=${this.volume}`,
                '--audio-client-name=AMMUI', `--audio-device=${output.audioDevice}`,
            ], {
                onEvent: event => { if (this.mpv === mpv) this.onEvent(event); },
                onExit: err => {
                    if (this.mpv !== mpv) return;
                    this.mpv = null;
                    this.transportState = 'Stopped';
                    this.starting?.reject(err);
                },
            });
            this.mpv = mpv;
            mpv.command(['observe_property', 1, 'audio-device-list']).catch(() => { });
            mpv.command(['observe_property', 2, 'time-pos']).catch(() => { }); // to resume from if it's cut off
        }

        const mpv = this.mpv;
        const starting = this.starting = { auto };
        const heard = new Promise((resolve, reject) => Object.assign(starting, { resolve, reject }));
        const timer = setTimeout(starting.resolve, START_TIMEOUT_MS); // slow to buffer, but no error
        heard.catch(() => { });
        try {
            mpv.command(['set_property', 'pause', false]).catch(() => { });
            mpv.command({ name: 'loadfile', url: track.uri, flags: 'replace', options: { start: String(position) } })
                .then(data => { this.entry = data?.playlist_entry_id; },
                    err => { if (this.mpv === mpv && this.starting === starting) this.fail(err); });
            await heard;
        } finally {
            clearTimeout(timer);
            if (this.starting === starting) this.starting = null;
        }
    }

    onEvent(event) {
        if (event.event === 'property-change' && event.name === 'audio-device-list') {
            if (Array.isArray(event.data)) this.onOutputs(event.data);
        } else if (event.event === 'property-change' && event.name === 'time-pos') {
            if (typeof event.data === 'number' && !this.starting) this.position = Math.max(0, event.data);
        } else if (event.event === 'playback-restart') {
            // An output that can't be opened is reported just after this
            const starting = this.starting;
            if (starting) setTimeout(() => { this.failures = 0; starting.resolve(); }, 200);
        } else if (event.event === 'end-file') {
            // "stop" is a track being replaced by the next one
            if (!['eof', 'error'].includes(event.reason)) return;
            if (event.playlist_entry_id !== undefined && event.playlist_entry_id !== this.entry) return;
            this.trackEnded(event.reason === 'error' ? event.file_error || 'playback failed' : null)
                .catch(err => console.warn(`[SERVER AUDIO] ${this.device.friendlyName}: ${err.message}`));
        }
    }

    async trackEnded(error) {
        const ended = this.track();
        if (!error) {
            this.starting?.resolve();
            return this.next();
        }

        console.warn(`[SERVER AUDIO] "${ended?.title}" on ${this.device.friendlyName}: ${error}`);
        if (/audio output/.test(error)) {
            // The speaker, not the track: the others would fail the same way
            this.fail(new Error(`${this.device.customName || this.device.friendlyName} couldn't be opened for playing`));
            this.rescan();
            return;
        }
        // Someone waiting on this track is told; one reached by itself is skipped, up to a point
        if (this.starting && !this.starting.auto) return this.fail(new Error(`Couldn't play "${ended?.title}" (${error})`));
        this.failures++;
        this.starting?.resolve();
        if (this.failures >= 5) return this.fail(new Error('Too many tracks failed to play'));
        return this.next();
    }

    // Back to stopped, telling anyone waiting for a track to start why (if it's a failure)
    fail(err = null) {
        const starting = this.starting;
        this.quit();
        this.transportState = 'Stopped';
        this.position = 0;
        if (err) starting?.reject(err);
        else starting?.resolve();
    }

    quit() {
        const mpv = this.mpv;
        this.mpv = null;
        mpv?.close();
    }

    // The speaker was switched off or went out of range: keep the place, for Play once it's back
    async outputLost() {
        if (!this.mpv) return;
        console.log(`[SERVER AUDIO] ${this.device.friendlyName} disconnected`);
        const wasActive = this.transportState !== 'Stopped';
        this.starting?.reject(new Error(`${this.device.friendlyName} disconnected`));
        this.quit();
        if (wasActive) this.transportState = 'Paused';
    }

    async updatePosition() {
        const mpv = this.mpv;
        if (!mpv || this.starting) return;
        const get = name => mpv.command(['get_property', name]).catch(() => null); // none between tracks
        const [position, duration] = await Promise.all([get('time-pos'), get('duration')]);
        if (this.mpv !== mpv || this.starting) return;
        if (position !== null) this.position = Math.max(0, position);
        if (duration) this.duration = duration;
    }

    async getPlaylist() {
        this.requireOutput(); // as an unreachable network player does, so the page shows it as offline
        return super.getPlaylist();
    }

    async getCurrentStatus() {
        if (!this.output()) this.rescan();
        this.requireOutput(); // an error is what shows a player as offline
        await this.updatePosition();
        return super.getCurrentStatus();
    }

    async play() {
        this.log('PLAY');
        if (this.mpv && this.transportState === 'Paused') {
            await this.mpv.command(['set_property', 'pause', false]);
            this.transportState = 'Playing';
            return;
        }
        if (this.transportState === 'Playing') return;
        const track = this.track() || this.playlist[0];
        if (track) await this.load(track, this.transportState === 'Paused' ? this.position : 0);
    }

    async pause() {
        this.log('PAUSE');
        if (!this.mpv || this.transportState !== 'Playing') return;
        await this.mpv.command(['set_property', 'pause', true]);
        await this.updatePosition();
        this.transportState = 'Paused';
    }

    async stop() {
        this.log('STOP');
        this.fail();
    }

    async seekId(id) {
        this.log(`SEEK_ID ${id}`);
        const track = this.track(id);
        if (!track) throw new Error('That track is no longer in the playlist');
        await this.load(track);
    }

    async seekTime(seconds) {
        this.log(`SEEK_TIME ${seconds}`);
        if (this.mpv) await this.mpv.command(['seek', seconds, 'absolute']);
        this.position = seconds;
    }

    async step(by) {
        const index = this.playlist.indexOf(this.track());
        const track = index === -1 ? null : this.playlist[index + by];
        if (!track) return this.fail();
        await this.load(track, 0, { auto: true });
    }

    async next() { return this.step(1); }
    async previous() { return this.step(-1); }

    async setVolume(volume) {
        this.log(`SET_VOLUME ${volume}`);
        this.volume = Math.min(100, Math.max(0, Number(volume) || 0));
        if (this.mpv) await this.mpv.command(['set_property', 'volume', this.volume]);
    }

    async clearPlaylist() {
        this.fail();
        await super.clearPlaylist();
    }

    async deleteTrack(id) {
        if (String(this.currentTrackId) === String(id)) this.fail();
        await super.deleteTrack(id);
    }
}

// Keeps a player in `devices` (the server's map, by udn and location) for each output
export default class ServerAudio {
    constructor(devices, saveDevices) {
        this.devices = devices;
        this.saveDevices = saveDevices;
        this.outputs = new Map(); // udn -> output, those connected now
        this.renderers = new Map();
        this.enumerators = new Map();
        this.lastScan = 0;
        this.scanning = null;
        this.missing = false;
    }

    start() {
        this.scan();
        setInterval(() => this.scan(), SCAN_EVERY_MS).unref?.();
    }

    scan() {
        this.scanning ||= (async () => {
            try {
                const text = await run(MPV, ['--no-config', '--audio-device=help']);
                this.missing = false;
                await this.update(parseDeviceList(text));
            } catch (err) {
                if (err.code !== 'ENOENT') console.warn(`[SERVER AUDIO] Couldn't list the audio outputs: ${err.message}`);
                else if (!this.missing) console.log('[SERVER AUDIO] mpv not found on PATH - install it to play on speakers connected to this server.');
                this.missing = err.code === 'ENOENT';
            } finally {
                this.lastScan = Date.now();
                this.scanning = null;
            }
        })();
        return this.scanning;
    }

    rescan() { if (Date.now() - this.lastScan > RESCAN_AFTER_MS) this.scan(); }

    async readEnumerators(list) {
        if (!IS_WIN) return;
        const ids = list.filter(d => d.name.startsWith('wasapi/')).map(d => d.name.slice(7).toLowerCase());
        if (ids.every(id => this.enumerators.has(id))) return;
        try {
            this.enumerators = parseEnumerators(await run('reg.exe', ['query',
                'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render',
                '/s', '/v', '{a45c254e-df1c-4efd-8020-67d146a850e0},24']));
        } catch (err) { console.warn(`[SERVER AUDIO] Couldn't tell which outputs are Bluetooth: ${err.message}`); }
    }

    async update(list) {
        await this.readEnumerators(list);
        const outputs = new Map(describeOutputs(list, this.enumerators)
            .map(output => [`uuid:ammui-server-audio-${output.id}`, output]));
        this.outputs = outputs;

        let changed = false;
        for (const [udn, output] of outputs) {
            const existing = this.devices.get(udn);
            if (existing) {
                existing.lastSeen = Date.now();
                if (existing.friendlyName !== output.name) { existing.friendlyName = output.name; changed = true; }
                continue;
            }
            const device = {
                udn,
                location: `server-audio://${udn.slice(5)}`,
                friendlyName: output.name,
                type: 'renderer',
                isRenderer: true,
                isServer: false,
                isServerAudio: true,
                protocol: output.bluetooth ? 'Bluetooth' : 'Server Audio',
                lastSeen: Date.now(),
                // A PC can have a dozen outputs, monitors included, so only Bluetooth speakers are
                // offered as players to begin with. The rest are switched on in Settings > Players.
                disabledPlayer: !output.bluetooth || output.handsFree,
            };
            console.log(`[SERVER AUDIO] Found ${device.protocol} output "${output.name}"`);
            this.devices.set(udn, device);
            this.devices.set(device.location, device);
            changed = true;
        }
        if (changed) this.saveDevices();
        for (const [udn, renderer] of this.renderers) if (!outputs.has(udn)) renderer.outputLost();
    }

    getRenderer(device) {
        const { udn } = device;
        if (!this.renderers.has(udn)) {
            this.renderers.set(udn, new ServerAudioRenderer(device, {
                output: () => this.outputs.get(udn) || null,
                onOutputs: list => this.update(list).catch(err => console.warn(`[SERVER AUDIO] ${err.message}`)),
                rescan: () => this.rescan(),
            }));
        }
        return this.renderers.get(udn);
    }

    async forget(udn) {
        await this.renderers.get(udn)?.stop();
        this.renderers.delete(udn);
    }
}
