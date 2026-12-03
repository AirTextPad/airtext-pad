'use strict';

function validateHostSettings(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('Host settings payload is invalid.');
    }

    const passcode = String(payload.passcode ?? '');
    if (!/^\d*$/.test(passcode) || passcode.length > 32) {
        throw new TypeError('Passcode must contain numeric digits only.');
    }

    const port = Number(payload.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new RangeError('Port must be between 1024 and 65535.');
    }

    if (typeof payload.autoShowQr !== 'boolean' || typeof payload.requireRemoteAuth !== 'boolean') {
        throw new TypeError('QR and remote-auth settings must be boolean values.');
    }

    if (payload.requireRemoteAuth && !/^\d{4,}$/.test(passcode)) {
        throw new TypeError('Passcode must contain at least 4 digits when remote authentication is enabled.');
    }

    return {
        passcode,
        port,
        autoShowQr: payload.autoShowQr,
        requireRemoteAuth: payload.requireRemoteAuth
    };
}

module.exports = { validateHostSettings };
