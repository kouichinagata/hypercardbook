import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { hyperAiShellForPage, keyHash, makeTicket, normalizeServerUrl, sealSettings } from '../src/lib/server/hyperaishell.ts';
import { hyperAiShellScript, installHyperAiShell } from '../src/lib/hyperaishell.ts';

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

// A browser for installHyperAiShell: window.location, document (htmx events) and fetch, recording the headers sent
function fakeBrowser() {
    const listeners: Record<string, (event: any) => void> = {};
    const sent: { url: string; auth: string | null }[] = [];
    const w: any = {
        location: { href: 'https://markdown.hypercardbook.org/hypercard/x' },
        document: { addEventListener: (name: string, fn: (event: any) => void) => { listeners[name] = fn; } },
        fetch: async (input: string, init?: RequestInit) => { sent.push({ url: input, auth: new Headers(init?.headers).get('Authorization') }); return new Response('{}'); }
    };
    w.window = w;
    const htmx = (path: string) => { const detail = { path, headers: {} as Record<string, string> }; listeners['htmx:configRequest']({ detail }); return detail.headers['Authorization'] ?? null; };
    return { w, sent, htmx };
}

test('installHyperAiShell adds the ticket to requests to the author server only', async () => {
    const { w, sent, htmx } = fakeBrowser();
    (globalThis as any).window = w;
    try {
        installHyperAiShell({ url: 'https://hsh.example.com/api', ticket: 't1.x.y' });
        assert.equal(w.hyperAiShell.url, 'https://hsh.example.com/api');
        await w.hyperAiShell.fetch('https://hsh.example.com/api/run/a', { method: 'POST' });
        await w.hyperAiShell.fetch('https://hsh.example.com/apix/run/a');
        await w.hyperAiShell.fetch('https://evil.example.com/api/run/a');
        await w.hyperAiShell.fetch('http://127.0.0.1:8765/run/a');
        assert.deepEqual(sent.map((s) => s.auth), ['Bearer t1.x.y', null, null, null]);
        assert.equal(htmx('https://hsh.example.com/api/run/a'), 'Bearer t1.x.y');
        assert.equal(htmx('/run/a'), null);
        // Another page with no server: nothing is added any more
        installHyperAiShell(null);
        assert.equal(w.hyperAiShell.url, null);
        assert.equal(htmx('https://hsh.example.com/api/run/a'), null);
    } finally {
        delete (globalThis as any).window;
    }
});

test('hyperAiShellScript sets window.hyperAiShell when the page HTML is read', async () => {
    const html = hyperAiShellScript({ url: 'https://hsh.example.com', ticket: 't1.</script>' });
    assert.ok(html.startsWith('<script>') && html.endsWith('</script>'));
    const body = html.slice('<script>'.length, -'</script>'.length);
    assert.ok(!body.includes('</script'));
    const { w, sent } = fakeBrowser();
    new Function('window', 'Symbol', 'URL', 'Headers', body)(w, Symbol, URL, Headers);
    assert.equal(w.hyperAiShell.url, 'https://hsh.example.com');
    await w.hyperAiShell.fetch('https://hsh.example.com/run/a');
    assert.equal(sent[0].auth, 'Bearer t1.</script>');
    assert.equal(hyperAiShellScript(null).includes('(null)'), true);
});
