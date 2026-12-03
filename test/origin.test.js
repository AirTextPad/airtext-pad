'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedSocketOrigin } = require('../lib/origin');

test('accepts same-origin HTTP and HTTPS websocket handshakes', () => {
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'http://192.168.1.12:3000', host: '192.168.1.12:3000' } }), true);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'http://localhost:3000', host: 'localhost:3000' } }), true);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'http://[::1]:3000', host: '[::1]:3000' } }), true);
});

test('rejects cross-origin, malformed, and host-mismatched handshakes', () => {
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'https://attacker.test', host: 'attacker.test' } }), false);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'https://device.local:3000', host: 'device.local:3000' } }), false);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'not a URL', host: 'airtextpad.local:3000' } }), false);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'file://local', host: 'localhost:3000' } }), false);
});

test('allows clients with no Origin header for native and command-line clients', () => {
    assert.equal(isAllowedSocketOrigin({ headers: { host: 'localhost:3000' } }), true);
});
