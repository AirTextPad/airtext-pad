'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadJsonArraySync(filePath, fileSystem = fs) {
    let source;
    try {
        source = fileSystem.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (error && error.code === 'ENOENT') return [];
        throw error;
    }

    let parsed;
    try {
        parsed = JSON.parse(source);
    } catch (error) {
        const invalid = new Error(`The data file is not valid JSON: ${filePath}`);
        invalid.cause = error;
        throw invalid;
    }

    if (!Array.isArray(parsed)) {
        throw new TypeError(`The data file must contain a JSON array: ${filePath}`);
    }
    return parsed;
}

async function writeFileAtomically(filePath, contents, fileSystem = fs.promises) {
    const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
        await fileSystem.writeFile(temporaryPath, contents, {
            encoding: 'utf8',
            flag: 'wx',
            mode: 0o600
        });
        await fileSystem.rename(temporaryPath, filePath);
    } catch (error) {
        try {
            await fileSystem.unlink(temporaryPath);
        } catch (_) {
            // The temporary file may not have been created or may already be gone.
        }
        throw error;
    }
}

function writeEnvValuesSync(filePath, values, fileSystem = fs) {
    const updates = new Map(Object.entries(values || {}).map(([key, value]) => [key, String(value)]));
    for (const [key, value] of updates) {
        if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || /[\r\n]/.test(value)) {
            throw new TypeError('Invalid environment setting.');
        }
    }

    let source = '';
    try {
        source = fileSystem.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error;
    }

    const seen = new Set();
    const output = [];
    for (const line of source.split(/\r?\n/)) {
        const trimmed = line.trim();
        const separator = line.indexOf('=');
        if (!trimmed || trimmed.startsWith('#') || separator < 1) {
            output.push(line);
            continue;
        }

        const key = line.slice(0, separator).trim();
        if (!updates.has(key)) {
            output.push(line);
            continue;
        }

        if (seen.has(key)) continue;
        output.push(`${key}=${updates.get(key)}`);
        seen.add(key);
    }

    for (const [key, value] of updates) {
        if (!seen.has(key)) output.push(`${key}=${value}`);
    }

    const temporaryPath = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
        fileSystem.writeFileSync(temporaryPath, `${output.join('\n').trimEnd()}\n`, {
            encoding: 'utf8',
            flag: 'wx',
            mode: 0o600
        });
        fileSystem.renameSync(temporaryPath, filePath);
    } catch (error) {
        try {
            fileSystem.unlinkSync(temporaryPath);
        } catch (_) {
            // The temporary file may not have been created or may already be gone.
        }
        throw error;
    }
}

module.exports = { loadJsonArraySync, writeFileAtomically, writeEnvValuesSync };
