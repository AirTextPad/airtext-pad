'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

test('private note and live events do not use global Socket.IO broadcasts', () => {
    assert.doesNotMatch(source, /io\.emit\(['"](?:sync-live|note-created|note-updated|note-deleted|notes-updated)['"]/);
    for (const event of ['sync-live', 'note-created', 'note-updated', 'note-deleted', 'notes-updated']) {
        assert.ok(source.includes(`socketAccess.broadcast('${event}'`), `missing authorized broadcast for ${event}`);
    }
});

test('mutating socket handlers consult the central authorization registry', () => {
    assert.match(source, /if \(!socketAccess\.isAuthorized\(socket\)\)/);
    assert.match(source, /socketAccess\.authorize\(socket, true\)/);
});

test('socket configuration applies origin validation and message size bounds', () => {
    assert.match(source, /allowRequest: \(request, callback\) => callback\(null, isAllowedSocketOrigin\(request\)\)/);
    assert.match(source, /maxHttpBufferSize: 1_000_000/);
});

test('corrupt storage is read-only until explicit replace import recovery', () => {
    assert.match(source, /storageHealthy = false/);
    assert.match(source, /saveToFile\(\{ allowRecovery = false \} = \{\}\)/);
    assert.match(source, /saveToFile\(\{ allowRecovery: mode === 'replace' \}\)/);
});
