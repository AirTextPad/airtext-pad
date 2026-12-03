'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedSocketOrigin } = require('../lib/origin');

test('accepts same-origin HTTP and HTTPS websocket handshakes', () => {
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'http://192.168.1.12:3000', host: '192.168.1.12:3000' } }), true);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'https://example.test', host: 'example.test' } }), true);
});

test('rejects cross-origin, malformed, and host-mismatched handshakes', () => {
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'https://attacker.test', host: 'airtextpad.local:3000' } }), false);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'not a URL', host: 'airtextpad.local:3000' } }), false);
    assert.equal(isAllowedSocketOrigin({ headers: { origin: 'file://local', host: 'localhost:3000' } }), false);
});

test('allows clients with no Origin header for native and command-line clients', () => {
    assert.equal(isAllowedSocketOrigin({ headers: { host: 'localhost:3000' } }), true);
});
