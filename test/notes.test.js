'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeNotePayload, normalizeNoteList, MAX_NOTE_TITLE, MAX_NOTE_CONTENT, MAX_IMPORT_NOTES } = require('../lib/notes');

test('note input is normalized and bounded', () => {
    const note = sanitizeNotePayload({ title: '  Example  ', content: 'x'.repeat(MAX_NOTE_CONTENT + 10) });
    assert.equal(note.title, 'Example');
    assert.equal(note.content.length, MAX_NOTE_CONTENT);
    assert.equal(sanitizeNotePayload({ title: ' ', content: 123 }).title, 'Untitled Note');
    assert.equal(sanitizeNotePayload({ title: 't'.repeat(100), content: null }).title.length, MAX_NOTE_TITLE);
});

test('imports are bounded and duplicate or missing IDs are replaced', () => {
    const notes = normalizeNoteList([
        { id: 'same', title: 'One', content: '1', date: 'today' },
        { id: 'same', title: 'Two', content: '2', date: 'today' },
        { title: 'Three', content: '3' }
    ], { idFactory: (() => { let i = 0; return () => `generated-${++i}`; })(), dateFactory: () => 'now' });

    assert.equal(notes.length, 3);
    assert.equal(notes[0].id, 'same');
    assert.notEqual(notes[1].id, 'same');
    assert.notEqual(notes[1].id, notes[2].id);
    assert.ok(notes.every((note) => typeof note.date === 'string'));
});

test('import count cannot exceed the configured ceiling', () => {
    const input = Array.from({ length: MAX_IMPORT_NOTES + 10 }, (_, i) => ({ id: String(i), title: 'x', content: '' }));
    assert.equal(normalizeNoteList(input).length, MAX_IMPORT_NOTES);
});
