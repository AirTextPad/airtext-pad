'use strict';

function isAllowedSocketOrigin(request) {
    const origin = request?.headers?.origin;
    if (!origin) return true;

    try {
        const parsed = new URL(origin);
        const host = String(request?.headers?.host || '').toLowerCase();
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
            && Boolean(host)
            && parsed.host.toLowerCase() === host;
    } catch (_) {
        return false;
    }
}

module.exports = { isAllowedSocketOrigin };
