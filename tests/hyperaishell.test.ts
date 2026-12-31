import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { hyperAiShellForPage, keyHash, makeTicket, normalizeServerUrl, sealSettings } from '../src/lib/server/hyperaishell.ts';
import { isServerRequest } from '../src/lib/hyperaishell.ts';

const SECRET = randomBytes(32).toString('base64');
const OWNER = '11111111-2222-3333-4444-555555555555';

// The check ahsh (hsh's scripts/ahsh) does with the SHA-256 it keeps in ~/.hsh/ahsh.key
function ahshAccepts(ticket: string, stored: string, now = Date.now()): boolean {
    const [prefix, body, sig] = ticket.split('.');
    if (prefix !== 't1' || sig !== createHmac('sha256', stored).update(body).digest('base64url')) return false;
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).exp * 1000 >= now;
}

test('normalizeServerUrl accepts https (and http only on this machine)', () => {
    assert.equal(normalizeServerUrl('https://hsh.example.com/'), 'https://hsh.example.com');
    assert.equal(normalizeServerUrl(' https://hsh.example.com/api/ '), 'https://hsh.example.com/api');
    assert.equal(normalizeServerUrl('http://127.0.0.1:8765'), 'http://127.0.0.1:8765');
    assert.equal(normalizeServerUrl('http://hsh.example.com'), null);
    assert.equal(normalizeServerUrl('https://u:p@hsh.example.com'), null);
    assert.equal(normalizeServerUrl('https://hsh.example.com/?a=1'), null);
    assert.equal(normalizeServerUrl('javascript:alert(1)'), null);
    assert.equal(normalizeServerUrl(42), null);
});

test('a ticket is what ahsh accepts, for an hour, and only with the same key', () => {
    const key = 'hsh_' + randomBytes(24).toString('hex');
    const stored = createHash('sha256').update(key).digest('hex');
    assert.equal(keyHash(key), stored);
    const now = Date.now();
    const ticket = makeTicket(keyHash(key), 'card-1', now);
    assert.ok(ahshAccepts(ticket, stored, now + 59 * 60 * 1000));
    assert.ok(!ahshAccepts(ticket, stored, now + 61 * 60 * 1000));
    assert.ok(!ahshAccepts(ticket, keyHash('another key'), now));
    assert.ok(!ticket.includes(key) && !ticket.includes(stored));
});

test('a Card page of the owner gets the URL and a ticket; nothing without settings', async () => {
    const key = 'hsh_test';
    const metadata = { hyperaishell: sealSettings(OWNER, 'https://hsh.example.com', key, SECRET) };
    assert.ok(!JSON.stringify(metadata).includes(keyHash(key)));
    const admin = (app_metadata: object) => () => ({ auth: { admin: { getUserById: async () => ({ data: { user: { app_metadata } }, error: null }) } } }) as any;
    const page = await hyperAiShellForPage(admin(metadata), OWNER, 'card-1', SECRET);
    assert.equal(page?.url, 'https://hsh.example.com');
    assert.ok(ahshAccepts(page!.ticket, keyHash(key)));
    assert.equal(await hyperAiShellForPage(admin({}), OWNER, 'card-1', SECRET), null);
    assert.equal(await hyperAiShellForPage(admin(metadata), 'global', 'card-1', SECRET), null);
    assert.equal(await hyperAiShellForPage(admin(metadata), OWNER, 'card-1', undefined), null);
    // Saved for another user: the encryption context does not match
    const other = { hyperaishell: sealSettings('99999999-2222-3333-4444-555555555555', 'https://x.example.com', key, SECRET) };
    assert.equal(await hyperAiShellForPage(admin(other), OWNER, 'card-1', SECRET), null);
});

test('isServerRequest matches the author server only', () => {
    const base = 'https://markdown.hypercardbook.org/hypercard/x';
    assert.ok(isServerRequest('https://hsh.example.com/run/asysinfo', 'https://hsh.example.com', base));
    assert.ok(isServerRequest('https://hsh.example.com/api/run/a', 'https://hsh.example.com/api', base));
    assert.ok(!isServerRequest('https://hsh.example.com/apix/run/a', 'https://hsh.example.com/api', base));
    assert.ok(!isServerRequest('http://127.0.0.1:8765/run/a', 'https://hsh.example.com', base));
    assert.ok(!isServerRequest('https://evil.example.com/run/a', 'https://hsh.example.com', base));
    assert.ok(!isServerRequest('/run/a', 'https://hsh.example.com', base));
});
