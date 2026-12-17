import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPrivateData, normalizeDevlog } from '../src/lib/server/devlog-check.ts';

const entry = (solution: string) => ({ feature: 'Card CSS', problem: 'The layout broke.', cause: '', solution });

test('ordinary technical notes are accepted', () => {
	for (const value of ['Set max-width: 100%. Checked 2026-12-16.', 'Write <b> instead of **text**.', 'Use https:// for images.']) {
		assert.equal(hasPrivateData(entry(value)), false, value);
	}
});

test('contact details, URLs, IDs and secrets are found, every time', () => {
	for (const value of ['a@example.com', '090-1234-5678', 'https://example.com', '123e4567-e89b-12d3-a456-426614174000', 'password: hunter2', 'sk-ant-abcdefghijklmnop1234']) {
		assert.equal(hasPrivateData(entry(value)), true, value);
		assert.equal(hasPrivateData(entry(value)), true, value);
	}
});

test('an entry needs a problem; without a solution it is still open', () => {
	assert.equal(normalizeDevlog({ feature: 'Card', solution: 'x' }), null);
	assert.equal(normalizeDevlog({ feature: 'Card', problem: 'x' })?.solution, '');
});

test('pieces of the tool-call format are removed, HTML is kept', () => {
	const text = normalizeDevlog({ feature: 'Card', problem: 'x', solution: 'Use <b>, not <center>.</solution> </invoke>' });
	assert.equal(text?.solution, 'Use <b>, not <center>.');
});
