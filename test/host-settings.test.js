'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateHostSettings } = require('../lib/host-settings');

test('valid host settings are returned as a normalized record', () => {
    assert.deepEqual(validateHostSettings({
        passcode: '123456',
        port: 3000,
        autoShowQr: true,
        requireRemoteAuth: true
    }), {
        passcode: '123456',
        port: 3000,
        autoShowQr: true,
        requireRemoteAuth: true
    });
});

test('host settings reject invalid passcodes, ports, and non-boolean flags', () => {
    const base = { passcode: '1234', port: 3000, autoShowQr: false, requireRemoteAuth: true };
    assert.throws(() => validateHostSettings({ ...base, passcode: '12ab' }), /numeric digits/);
    assert.throws(() => validateHostSettings({ ...base, passcode: '' }), /at least 4 digits/);
    assert.throws(() => validateHostSettings({ ...base, port: 80 }), /between 1024 and 65535/);
    assert.throws(() => validateHostSettings({ ...base, autoShowQr: 'false' }), /must be boolean/);
    assert.throws(() => validateHostSettings({ ...base, passcode: '1'.repeat(33) }), /numeric digits/);
});
