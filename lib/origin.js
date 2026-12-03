'use strict';

const net = require('node:net');

function isAllowedSocketOrigin(request) {
    const origin = request?.headers?.origin;
    if (!origin) return true;

    try {
        const parsed = new URL(origin);
        const host = String(request?.headers?.host || '').toLowerCase();
        const originHostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
        const isLocalName = originHostname === 'localhost';
        const isIpAddress = net.isIP(originHostname) !== 0;

        // AirTextPad advertises local IP addresses and localhost. Reject DNS
        // hostnames here to prevent a DNS-rebinding website from matching its
        // own attacker-controlled Host header.
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
            && Boolean(host)
            && (isLocalName || isIpAddress)
            && parsed.host.toLowerCase() === host;
    } catch (_) {
        return false;
    }
}

module.exports = { isAllowedSocketOrigin };
