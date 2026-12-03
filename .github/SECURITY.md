# Security Policy

## Reporting a Vulnerability
Do NOT open a public issue. Use the **Report a vulnerability** button on the Security tab (private reporting).

## Security Notes
AirTextPad binds to `0.0.0.0:3000` and is designed for **trusted local networks only**. Do not expose it to the internet or public Wi‑Fi without a firewall/VPN.

## M0 Early Access Security Notes

- Remote clients must authenticate before they receive live text or saved-note events. Keep AirTextPad on a trusted private network.
- Browser socket handshakes are restricted to same-origin local IP or localhost hosts. DNS hostnames are intentionally not accepted by the browser socket-origin check.
- AirTextPad currently uses HTTP on the local network. Passcodes, live text, and notes are **not encrypted in transit**. A person able to monitor the same network may be able to observe traffic. Do not use AirTextPad on public or untrusted Wi-Fi.
- Notes are stored locally in the application's user-data folder. They are not encrypted at rest by this release.
- A malformed notes file is treated as read-only rather than overwritten. Restore by importing a known-good notes backup using the replace option.
- Report suspected vulnerabilities privately using GitHub's **Report a vulnerability** feature.
