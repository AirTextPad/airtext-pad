const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const os = require('os');
const crypto = require('crypto');
const qrcodeTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');
const packageMeta = require('./package.json');
const { SocketAccessRegistry } = require('./lib/socket-access');
const { loadJsonArraySync, writeFileAtomically, writeEnvValuesSync } = require('./lib/storage');
const { createNoteId, sanitizeNotePayload, normalizeNoteList } = require('./lib/notes');
const { validateHostSettings } = require('./lib/host-settings');
const { isAllowedSocketOrigin } = require('./lib/origin');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    maxHttpBufferSize: 1_000_000,
    perMessageDeflate: false,
    allowRequest: (request, callback) => callback(null, isAllowedSocketOrigin(request))
});
const socketAccess = new SocketAccessRegistry();
const NETWORK_POLL_MS = 4000;
const DEFAULT_PORT = 3000;
const AUTH_MAX_ATTEMPTS = 5;
const AUTH_LOCK_MS = 60000;
const AUTH_STATE_TTL_MS = AUTH_LOCK_MS * 2;
const MAX_LIVE_TEXT = 20000;
const MAX_NOTE_TITLE = 60;
const MAX_NOTE_CONTENT = 50000;
const MAX_IMPORT_NOTES = 1000;
const MAX_TOTAL_NOTE_CHARS = 2_000_000;
const MAX_IMPORT_PAYLOAD_BYTES = 750_000;
const LIVE_MIN_INTERVAL_MS = 40;
const authAttemptState = new Map();

let serverReadyResolve;
let serverReadyReject;
const serverReady = new Promise((resolve, reject) => {
    serverReadyResolve = resolve;
    serverReadyReject = reject;
});

function logInfo(message, meta = {}) {
    console.log(`[AirTextPad] ${message}`, Object.keys(meta).length ? meta : '');
}

function logWarn(message, meta = {}) {
    console.warn(`[AirTextPad] ${message}`, Object.keys(meta).length ? meta : '');
}

function getAppStoragePath() {
    if (process.versions.electron) {
        try {
            const { app: electronApp } = require('electron');
            const userPath = electronApp.getPath('userData');
            if (!fs.existsSync(userPath)) fs.mkdirSync(userPath, { recursive: true });
            return userPath;
        } catch (error) {
            logWarn('storage_path_unavailable', { error: String(error?.message || error) });
        }
    }
    return __dirname;
}

const STORAGE_PATH = getAppStoragePath();
const DATA_FILE = path.join(STORAGE_PATH, 'notes.json');
const ENV_FILE = path.join(STORAGE_PATH, '.env');

// Load environment variables from storage path
require('dotenv').config({ path: ENV_FILE });

let accessPasscode = (process.env.ACCESS_PASSCODE || process.env.ACCESS_PASSWORD || '').trim();
function normalizePort(value, fallback = DEFAULT_PORT) {
    const nextPort = Number(value);
    return Number.isInteger(nextPort) && nextPort >= 1024 && nextPort <= 65535 ? nextPort : fallback;
}

let preferredPort = normalizePort(process.env.PORT, DEFAULT_PORT);
let autoShowQr = String(process.env.AUTO_SHOW_QR || 'false').toLowerCase() === 'true';
let requireRemoteAuth = String(process.env.REQUIRE_REMOTE_AUTH || 'true').toLowerCase() === 'true';
let port = preferredPort;
let portFallbackActive = false;
let listenAttempt = 0;

app.disable('x-powered-by');
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
});
app.use(express.static(path.join(__dirname, 'public')));

let currentText = "";
let liveRevision = 0;
let notes = [];
let storageHealthy = true;
let saveWriteChain = Promise.resolve();

try {
    notes = loadJsonArraySync(DATA_FILE);
    if (!notes.every((note) => note && typeof note === 'object' && !Array.isArray(note)
        && typeof note.id === 'string' && typeof note.title === 'string'
        && typeof note.content === 'string' && typeof note.date === 'string')) {
        throw new TypeError('Stored notes contain an invalid record.');
    }
} catch (error) {
    storageHealthy = false;
    notes = [];
    logWarn('notes_read_failed_read_only', { error: String(error?.message || error) });
}

function saveToFile({ allowRecovery = false } = {}) {
    if (!storageHealthy && !allowRecovery) {
        return Promise.reject(new Error('Notes storage is read-only until a valid backup is restored.'));
    }
    const payload = JSON.stringify(notes, null, 2);
    const writeTask = saveWriteChain.then(() => writeFileAtomically(DATA_FILE, payload));
    saveWriteChain = writeTask.catch((err) => logWarn('notes_write_failed', { error: String(err?.message || err) }));
    return writeTask.then(() => { storageHealthy = true; });
}

function getTotalNoteChars(list) {
    return list.reduce((total, note) => total + String(note.title || '').length + String(note.content || '').length, 0);
}

function generatePasscode() {
    return String(crypto.randomInt(100000, 1000000));
}

function emitAck(ack, payload) {
    if (typeof ack === 'function') ack(payload);
}

function emitWriteError(ack) {
    emitAck(ack, { ok: false, message: 'Unable to save changes to disk.' });
}

function normalizePasscode(value, fallback = '') {
    const passcode = String(value ?? '');
    return /^\d{4,32}$/.test(passcode) ? passcode : fallback;
}

function sanitizeLiveText(value) {
    if (typeof value === 'string') return value.slice(0, MAX_LIVE_TEXT);
    if (typeof value === 'number' || typeof value === 'boolean') return String(value).slice(0, MAX_LIVE_TEXT);
    return '';
}

function getAuthStateKey(socket) {
    return String(socket.handshake.address || 'unknown');
}

function cleanExpiredAuthAttempts() {
    const now = Date.now();
    for (const [key, value] of authAttemptState.entries()) {
        if (!value.lockUntil && now - Number(value.updatedAt || 0) > AUTH_STATE_TTL_MS) {
            authAttemptState.delete(key);
            continue;
        }
        if (value.lockUntil && value.lockUntil < now - AUTH_STATE_TTL_MS) {
            authAttemptState.delete(key);
        }
    }
}

function writeEnvValue(key, value) {
    try {
        writeEnvValuesSync(ENV_FILE, { [key]: value });
        return true;
    } catch (error) {
        logWarn('env_write_failed', { key, error: String(error?.message || error) });
        return false;
    }
}

accessPasscode = normalizePasscode(accessPasscode, generatePasscode());
writeEnvValue('ACCESS_PASSWORD', accessPasscode);

function getNetworkSnapshot() {
    const networkInterfaces = os.networkInterfaces();
    const candidates = [];

    for (const [name, interfaces] of Object.entries(networkInterfaces)) {
        for (const iface of interfaces || []) {
            if (iface.family !== 'IPv4' || iface.internal) continue;
            candidates.push({ name, address: iface.address });
        }
    }

    if (!candidates.length) {
        return { primaryIP: 'localhost', addresses: ['localhost'] };
    }

    const preferred = candidates.find((item) => /wi-?fi|wireless|wlan|wl/i.test(item.name))
        || candidates.find((item) => item.address.startsWith('192.168.'))
        || candidates.find((item) => item.address.startsWith('10.'))
        || candidates.find((item) => item.address.startsWith('172.'))
        || candidates[0];

    const addresses = [preferred.address, ...candidates.map((item) => item.address)]
        .filter((value, index, arr) => arr.indexOf(value) === index);

    return { primaryIP: preferred.address, addresses };
}

let networkState = getNetworkSnapshot();

async function buildNetworkPayload() {
    const url = `http://${networkState.primaryIP}:${port}/?view=live`;
    return {
        localIP: networkState.primaryIP,
        port,
        preferredPort,
        portFallbackActive,
        qrCode: await QRCode.toDataURL(url),
        addresses: networkState.addresses,
        passcodeEnabled: requireRemoteAuth && Boolean(accessPasscode)
    };
}

async function broadcastNetworkState() {
    const payload = await buildNetworkPayload();
    socketAccess.broadcast('network-updated', payload);
}

io.on('connection', async (socket) => {
    const clientAddress = String(socket.handshake.address || '');
    const isLocalClient = clientAddress === '::1'
        || clientAddress === '127.0.0.1'
        || clientAddress === '::ffff:127.0.0.1';
    const isRemoteAuthEnabled = () => requireRemoteAuth && Boolean(accessPasscode);
    let isAuthorized = isLocalClient || !isRemoteAuthEnabled();
    const emitInitData = async () => {
        const networkPayload = await buildNetworkPayload();
        socket.emit('init-data', {
            currentText,
            liveRevision,
            notes,
            ...networkPayload,
            appVersion: packageMeta.version || '1.0.0',
            canManageHost: isLocalClient,
            hostPasscode: isLocalClient ? (accessPasscode || '') : '',
            preferredPort,
            autoShowQr,
            requireRemoteAuth,
            storageReadOnly: !storageHealthy
        });
    };
    socketAccess.register(socket, { isLocalClient, authorized: isAuthorized, initialize: emitInitData });
    if (isAuthorized) socket.emit('network-updated', await buildNetworkPayload());
    logInfo('client_connected', { id: socket.id, address: clientAddress });

    socket.emit('auth-required', { required: !isAuthorized });
    if (isAuthorized) {
        socket.emit('auth-success');
        await emitInitData();
    }

    socket.on('auth-passcode', async (value) => {
        cleanExpiredAuthAttempts();
        const stateKey = getAuthStateKey(socket);
        const now = Date.now();
        const authState = authAttemptState.get(stateKey) || { attempts: 0, lockUntil: 0, updatedAt: now };
        if (!authAttemptState.has(stateKey) && authAttemptState.size >= 5000) {
            const oldest = authAttemptState.keys().next().value;
            if (oldest !== undefined) authAttemptState.delete(oldest);
        }
        if (authState.lockUntil > now) {
            socket.emit('auth-failed', {
                message: `Too many attempts. Retry in ${Math.ceil((authState.lockUntil - now) / 1000)}s.`
            });
            return;
        }
        const submitted = typeof value === 'string' ? value : String(value ?? '');
        if (!isRemoteAuthEnabled() || (/^\d{4,32}$/.test(submitted) && submitted === accessPasscode)) {
            authAttemptState.delete(stateKey);
            isAuthorized = true;
            socketAccess.authorize(socket, true);
            socket.emit('auth-success');
            await emitInitData();
            return;
        }
        authState.attempts += 1;
        authState.updatedAt = now;
        if (authState.attempts >= AUTH_MAX_ATTEMPTS) {
            authState.attempts = 0;
            authState.lockUntil = now + AUTH_LOCK_MS;
        }
        authAttemptState.set(stateKey, authState);
        socket.emit('auth-failed', {
            message: authState.lockUntil > now
                ? `Too many attempts. Retry in ${Math.ceil((authState.lockUntil - now) / 1000)}s.`
                : 'Incorrect passcode'
        });
        logWarn('auth_failed', { id: socket.id, address: clientAddress });
    });

    const requireAuth = (handler) => (...args) => {
        if (!socketAccess.isAuthorized(socket)) {
            socket.emit('auth-required', { required: true });
            return;
        }
        handler(...args);
    };

    socket.on('request-network-refresh', requireAuth(async () => {
        networkState = getNetworkSnapshot();
        await broadcastNetworkState();
    }));

    let lastLiveUpdateAt = 0;
    socket.on('update-live', requireAuth((payload, ack) => {
        const now = Date.now();
        if (now - lastLiveUpdateAt < LIVE_MIN_INTERVAL_MS) {
            if (typeof ack === 'function') ack({ ok: false, reason: 'rate_limited', rev: liveRevision });
            return;
        }
        lastLiveUpdateAt = now;
        const incoming = typeof payload === 'object' && payload !== null ? payload : { text: payload };
        const incomingRev = Number(incoming.rev || 0);
        if (incomingRev && incomingRev < liveRevision) {
            if (typeof ack === 'function') ack({ ok: false, reason: 'stale_revision', rev: liveRevision });
            socket.emit('sync-live', { text: currentText, rev: liveRevision });
            logWarn('live_update_stale', { id: socket.id, incomingRev, liveRevision });
            return;
        }
        const nextText = sanitizeLiveText(incoming.text);
        if (nextText === currentText) {
            if (typeof ack === 'function') ack({ ok: true, rev: liveRevision });
            return;
        }
        currentText = nextText;
        liveRevision += 1;
        socketAccess.broadcast('sync-live', { text: nextText, rev: liveRevision }, socket);
        if (typeof ack === 'function') ack({ ok: true, rev: liveRevision });
        logInfo('live_update', { id: socket.id, rev: liveRevision, payloadSize: nextText.length });
    }));

    socket.on('save-note', requireAuth(async (d, ack) => {
        const safe = sanitizeNotePayload(d);
        if (notes.length >= MAX_IMPORT_NOTES || getTotalNoteChars(notes) + safe.title.length + safe.content.length > MAX_TOTAL_NOTE_CHARS) {
            emitAck(ack, { ok: false, message: 'Notes storage limit reached. Remove or export notes before adding more.' });
            return;
        }
        const newId = createNoteId();
        const n = { id: newId, title: safe.title, content: safe.content, date: new Date().toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) };
        try {
            notes.unshift(n);
            await saveToFile();
            socketAccess.broadcast('note-created', n);
            socket.emit('note-saved-id', newId);
            emitAck(ack, { ok: true, id: newId });
        } catch (error) {
            notes = notes.filter((note) => note.id !== newId);
            emitWriteError(ack);
        }
    }));

    socket.on('edit-note', requireAuth(async (d, ack) => {
        const safe = sanitizeNotePayload(d);
        const noteId = d && typeof d === 'object' ? d.id : undefined;
        const i = notes.findIndex(x => String(x.id) === String(noteId));
        if (i !== -1) {
            const previous = { ...notes[i] };
            const currentTotal = getTotalNoteChars(notes) - String(previous.title || '').length - String(previous.content || '').length;
            if (currentTotal + safe.title.length + safe.content.length > MAX_TOTAL_NOTE_CHARS) {
                emitAck(ack, { ok: false, message: 'Notes storage limit reached.' });
                return;
            }
            notes[i].title = safe.title;
            notes[i].content = safe.content;
            try {
                await saveToFile();
                socketAccess.broadcast('note-updated', notes[i]);
                emitAck(ack, { ok: true, id: notes[i].id });
            } catch (error) {
                notes[i] = previous;
                emitWriteError(ack);
            }
            return;
        }
        emitAck(ack, { ok: false, message: 'Note not found.' });
    }));

    socket.on('delete-note', requireAuth(async (id, ack) => {
        const targetId = String(id ?? '');
        if (!notes.some((note) => String(note.id) === targetId)) {
            emitAck(ack, { ok: false, message: 'Note not found.' });
            return;
        }
        const previousNotes = notes;
        notes = notes.filter(x => String(x.id) !== targetId);
        try {
            await saveToFile();
            socketAccess.broadcast('note-deleted', { id: targetId });
            emitAck(ack, { ok: true, id: targetId });
        } catch (error) {
            notes = previousNotes;
            emitWriteError(ack);
        }
    }));

    socket.on('import-notes', requireAuth(async (payload, ack) => {
        let payloadBytes = 0;
        try { payloadBytes = Buffer.byteLength(JSON.stringify(payload ?? {}), 'utf8'); } catch (_) { payloadBytes = MAX_IMPORT_PAYLOAD_BYTES + 1; }
        if (payloadBytes > MAX_IMPORT_PAYLOAD_BYTES || !Array.isArray(payload?.notes) || payload.notes.length > MAX_IMPORT_NOTES) {
            emitAck(ack, { ok: false, message: 'Import file is too large or contains too many notes.' });
            return;
        }
        const incomingNotes = normalizeNoteList(payload.notes);
        if (!incomingNotes.length) {
            emitAck(ack, { ok: false, message: 'No valid notes found in import file.' });
            return;
        }

        const previousNotes = notes;
        const mode = payload?.mode === 'replace' ? 'replace' : 'merge';
        if (getTotalNoteChars(incomingNotes) > MAX_TOTAL_NOTE_CHARS) {
            emitAck(ack, { ok: false, message: 'Imported notes exceed the total storage limit.' });
            return;
        }
        if (mode === 'replace') {
            notes = incomingNotes;
        } else {
            const existingIds = new Set(notes.map((note) => String(note.id)));
            const uniqueIncoming = incomingNotes.map((note) => {
                if (!existingIds.has(String(note.id))) return note;
                return { ...note, id: createNoteId() };
            });
            notes = [...uniqueIncoming, ...notes].slice(0, MAX_IMPORT_NOTES);
        }

        if (getTotalNoteChars(notes) > MAX_TOTAL_NOTE_CHARS) {
            notes = previousNotes;
            emitAck(ack, { ok: false, message: 'Combined notes exceed the total storage limit.' });
            return;
        }

        try {
            await saveToFile({ allowRecovery: mode === 'replace' });
            socketAccess.broadcast('notes-updated', notes);
            emitAck(ack, { ok: true, imported: incomingNotes.length, total: notes.length });
        } catch (error) {
            notes = previousNotes;
            emitWriteError(ack);
        }
    }));

    socket.on('update-host-settings', requireAuth(async (payload) => {
        if (!isLocalClient) {
            socket.emit('host-settings-updated', {
                success: false,
                message: 'Host settings can only be changed on this computer.'
            });
            return;
        }
        let settings;
        try {
            settings = validateHostSettings(payload);
        } catch (error) {
            socket.emit('host-settings-updated', { success: false, message: error.message });
            return;
        }

        const nextPasscode = settings.passcode;
        const nextPreferredPort = normalizePort(settings.port, preferredPort);
        const nextAutoShowQr = settings.autoShowQr;
        const nextRequireRemoteAuth = settings.requireRemoteAuth;
        const portUpdated = nextPreferredPort !== preferredPort;

        try {
            writeEnvValuesSync(ENV_FILE, {
                PORT: String(nextPreferredPort),
                ACCESS_PASSWORD: nextPasscode,
                AUTO_SHOW_QR: String(nextAutoShowQr),
                REQUIRE_REMOTE_AUTH: String(nextRequireRemoteAuth)
            });
        } catch (error) {
            logWarn('host_settings_write_failed', { error: String(error?.message || error) });
            socket.emit('host-settings-updated', {
                success: false,
                message: 'Unable to save host settings. No settings were changed.'
            });
            return;
        }

        preferredPort = nextPreferredPort;
        accessPasscode = nextPasscode;
        autoShowQr = nextAutoShowQr;
        requireRemoteAuth = nextRequireRemoteAuth;
        await socketAccess.enforceRemoteAuthentication(nextRequireRemoteAuth && Boolean(nextPasscode));
        await emitInitData();
        await broadcastNetworkState();
        socket.emit('host-settings-updated', { success: true, portUpdated });
    }));

    socket.on('disconnect', () => {
        socketAccess.remove(socket);
        logInfo('client_disconnected', { id: socket.id, address: clientAddress });
    });
});

function startServer(targetPort) {
    const attemptId = ++listenAttempt;
    server.listen(targetPort, '0.0.0.0', () => {
        if (attemptId !== listenAttempt) return;
        port = targetPort;
        portFallbackActive = preferredPort !== port;
        qrcodeTerminal.generate(`http://${networkState.primaryIP}:${port}`, { small: true });
        console.log(`[AirTextPad] Listening on port ${port}`);
        if (accessPasscode) console.log('[AirTextPad] Wi-Fi access passcode is enabled.');
        if (typeof serverReadyResolve === 'function') serverReadyResolve(port);
    });
}

server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
        const fallback = port + 1;
        listenAttempt += 1;
        port = fallback;
        portFallbackActive = true;
        console.log(`[AirTextPad] Port in use. Retrying on ${fallback}...`);
        setTimeout(() => startServer(fallback), 200);
        return;
    }
    if (typeof serverReadyReject === 'function') serverReadyReject(err);
    throw err;
});

startServer(preferredPort);

module.exports = { serverReady };

setInterval(async () => {
    const next = getNetworkSnapshot();
    const prevKey = `${networkState.primaryIP}|${networkState.addresses.join(',')}`;
    const nextKey = `${next.primaryIP}|${next.addresses.join(',')}`;

    if (prevKey !== nextKey) {
        networkState = next;
        await broadcastNetworkState();
    }
}, NETWORK_POLL_MS);
