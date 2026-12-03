'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SocketAccessRegistry } = require('../lib/socket-access');

function fakeSocket(id) {
    const events = [];
    return {
        id,
        connected: true,
        events,
        emit(name, payload) { events.push({ name, payload }); }
    };
}

test('unauthenticated sockets never receive private broadcasts', () => {
    const access = new SocketAccessRegistry();
    const intruder = fakeSocket('intruder');
    const trusted = fakeSocket('trusted');
    access.register(intruder, { authorized: false });
    access.register(trusted, { authorized: true });

    const delivered = access.broadcast('sync-live', { text: 'private text', rev: 1 });

    assert.equal(delivered, 1);
    assert.deepEqual(intruder.events, []);
    assert.deepEqual(trusted.events, [{ name: 'sync-live', payload: { text: 'private text', rev: 1 } }]);
});

test('authorization can be granted and revoked per socket', () => {
    const access = new SocketAccessRegistry();
    const remote = fakeSocket('remote');
    access.register(remote, { authorized: false });
    assert.equal(access.isAuthorized(remote), false);

    access.authorize(remote, true);
    assert.equal(access.isAuthorized(remote), true);
    access.broadcast('note-created', { id: 'n1' });
    assert.equal(remote.events.length, 1);

    access.authorize(remote, false);
    access.broadcast('note-deleted', { id: 'n1' });
    assert.equal(remote.events.length, 1);
});

test('local clients remain authorized when remote authentication is enforced', async () => {
    const access = new SocketAccessRegistry();
    const local = fakeSocket('local');
    const remote = fakeSocket('remote');
    access.register(local, { isLocalClient: true });
    access.register(remote, { authorized: true });

    await access.enforceRemoteAuthentication(true);

    assert.equal(access.isAuthorized(local), true);
    assert.equal(access.isAuthorized(remote), false);
    assert.deepEqual(remote.events[0], { name: 'auth-required', payload: { required: true } });
});

test('disconnected and excluded sender sockets are not broadcast to', () => {
    const access = new SocketAccessRegistry();
    const source = fakeSocket('source');
    const recipient = fakeSocket('recipient');
    const closed = fakeSocket('closed');
    closed.connected = false;
    access.register(source, { authorized: true });
    access.register(recipient, { authorized: true });
    access.register(closed, { authorized: true });

    assert.equal(access.broadcast('sync-live', {}, source), 1);
    assert.deepEqual(source.events, []);
    assert.equal(recipient.events.length, 1);
    assert.deepEqual(closed.events, []);
});
