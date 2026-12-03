'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadJsonArraySync, writeFileAtomically, writeEnvValuesSync } = require('../lib/storage');

function withTempDir(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airtextpad-m0-'));
    try { return run(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('missing note file loads as empty but corrupt or wrong-shaped data is rejected', () => {
    withTempDir((dir) => {
        const file = path.join(dir, 'notes.json');
        assert.deepEqual(loadJsonArraySync(file), []);
        fs.writeFileSync(file, '{broken');
        assert.throws(() => loadJsonArraySync(file), /not valid JSON/);
        fs.writeFileSync(file, '{}');
        assert.throws(() => loadJsonArraySync(file), /must contain a JSON array/);
    });
});

test('atomic writes replace complete contents and remove temporary files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airtextpad-m0-'));
    try {
        const file = path.join(dir, 'notes.json');
        fs.writeFileSync(file, '[{"id":"old"}]');
        await writeFileAtomically(file, '[{"id":"new"}]');
        assert.equal(fs.readFileSync(file, 'utf8'), '[{"id":"new"}]');
        assert.deepEqual(fs.readdirSync(dir), ['notes.json']);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('environment settings update atomically, deduplicate keys, and reject line injection', () => {
    withTempDir((dir) => {
        const file = path.join(dir, '.env');
        fs.writeFileSync(file, '# keep\nPORT=3000\nPORT=3001\nOTHER=value\n');
        writeEnvValuesSync(file, { PORT: '4000', ACCESS_PASSWORD: '654321' });
        const content = fs.readFileSync(file, 'utf8');
        assert.match(content, /# keep/);
        assert.match(content, /PORT=4000/);
        assert.equal((content.match(/^PORT=/gm) || []).length, 1);
        assert.match(content, /OTHER=value/);
        assert.match(content, /ACCESS_PASSWORD=654321/);
        assert.throws(() => writeEnvValuesSync(file, { PORT: '3000\nINJECTED=yes' }), /Invalid environment setting/);
    });
});
