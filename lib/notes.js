'use strict';

const crypto = require('node:crypto');

const MAX_NOTE_TITLE = 60;
const MAX_NOTE_CONTENT = 50000;
const MAX_IMPORT_NOTES = 1000;
const MAX_NOTE_DATE = 80;

function createNoteId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
}

function sanitizeNotePayload(payload = {}) {
    const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const title = String(source.title ?? '').trim().slice(0, MAX_NOTE_TITLE) || 'Untitled Note';
    const content = String(source.content ?? '').slice(0, MAX_NOTE_CONTENT);
    return { title, content };
}

function normalizeNoteList(value, options = {}) {
    const source = Array.isArray(value) ? value.slice(0, MAX_IMPORT_NOTES) : [];
    const idFactory = typeof options.idFactory === 'function' ? options.idFactory : createNoteId;
    const dateFactory = typeof options.dateFactory === 'function'
        ? options.dateFactory
        : () => new Date().toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const seen = new Set();

    return source.map((item) => {
        const safe = sanitizeNotePayload(item);
        const rawId = item && typeof item === 'object' ? String(item.id ?? '').trim() : '';
        let id = rawId;
        if (!id || seen.has(id)) {
            do {
                id = String(idFactory());
            } while (!id || seen.has(id));
        }
        seen.add(id);

        const rawDate = item && typeof item === 'object' ? item.date : '';
        const date = String(rawDate || dateFactory()).slice(0, MAX_NOTE_DATE);
        return { id, title: safe.title, content: safe.content, date };
    });
}

module.exports = {
    MAX_NOTE_TITLE,
    MAX_NOTE_CONTENT,
    MAX_IMPORT_NOTES,
    createNoteId,
    sanitizeNotePayload,
    normalizeNoteList
};
