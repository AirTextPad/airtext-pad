'use strict';

class SocketAccessRegistry {
    constructor() {
        this.clients = new Map();
    }

    register(socket, { isLocalClient = false, authorized = false, initialize = null } = {}) {
        if (!socket || !socket.id) {
            throw new TypeError('A connected socket with an id is required.');
        }

        const local = Boolean(isLocalClient);
        const record = {
            socket,
            isLocalClient: local,
            authorized: local || Boolean(authorized),
            initialize: typeof initialize === 'function' ? initialize : null
        };
        this.clients.set(socket.id, record);
        return record;
    }

    setInitializer(socket, initialize) {
        const record = this.clients.get(socket?.id);
        if (!record || record.socket !== socket) return false;
        record.initialize = typeof initialize === 'function' ? initialize : null;
        return true;
    }

    isAuthorized(socket) {
        const record = this.clients.get(socket?.id);
        return Boolean(record && record.socket === socket && record.authorized);
    }

    authorize(socket, authorized = true) {
        const record = this.clients.get(socket?.id);
        if (!record || record.socket !== socket) return false;
        record.authorized = record.isLocalClient || Boolean(authorized);
        return true;
    }

    broadcast(eventName, payload, excludeSocket = null) {
        let delivered = 0;
        for (const record of this.clients.values()) {
            if (!record.authorized || record.socket.connected === false || record.socket === excludeSocket) continue;
            record.socket.emit(eventName, payload);
            delivered += 1;
        }
        return delivered;
    }

    async enforceRemoteAuthentication(required) {
        const mustAuthenticate = Boolean(required);
        for (const record of this.clients.values()) {
            if (record.isLocalClient || record.socket.connected === false) continue;

            if (mustAuthenticate) {
                record.authorized = false;
                record.socket.emit('auth-required', { required: true });
                continue;
            }

            record.authorized = true;
            record.socket.emit('auth-success');
            if (record.initialize) await record.initialize();
        }
    }

    remove(socket) {
        const record = this.clients.get(socket?.id);
        if (!record || record.socket !== socket) return false;
        this.clients.delete(socket.id);
        return true;
    }
}

module.exports = { SocketAccessRegistry };
