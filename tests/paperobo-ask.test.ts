import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../static/js/paperobo-ask.v1.js', import.meta.url), 'utf8');

// A MiniApp window inside a parent frame; `posted` records what reached the parent.
function miniApp({ hostname = 'www.hypercardbook.org', framed = true, ancestors }: { hostname?: string; framed?: boolean; ancestors?: string[] } = {}) {
    const listeners = new Set<(event: any) => unknown>();
    const posted: { message: any; origin: string }[] = [];
    const parent = { postMessage: (message: any, origin: string) => posted.push({ message, origin }) };
    const w: any = {
        location: { hostname, ...(ancestors ? { ancestorOrigins: ancestors } : {}) },
        addEventListener: (_: string, fn: any) => listeners.add(fn),
        removeEventListener: (_: string, fn: any) => listeners.delete(fn)
    };
    w.parent = framed ? parent : w;
    // Unref'd so a pending 180s timeout does not keep the test process alive
    const timer = (fn: () => void, ms: number) => setTimeout(fn, ms).unref();
    vm.runInNewContext(source, { window: w, setTimeout: timer, clearTimeout, Promise, Error, Object, String, Math, Date });
    const reply = (data: any, origin = 'https://robo.hypercardbook.org', source: any = parent) => Promise.all([...listeners].map((fn) => fn({ data, origin, source })));
    return { w, posted, reply, listeners };
}

test('the prompt goes only to HyperRobo and the Markdown answer resolves', async () => {
    const app = miniApp();
    const initialListeners = [...app.listeners];
    const answer = app.w.paperobo.ask('# 依頼\nまとめて');
    assert.deepEqual(app.posted.map((p) => p.origin), ['https://robo.hypercardbook.org', 'https://paperobo.hypercardbook.org']);
    const { id, type, prompt } = app.posted[0].message;
    assert.equal(type, 'paperobo:ask');
    assert.equal(prompt, '# 依頼\nまとめて');
    // Replies from another origin, another window or with another id are ignored
    app.reply({ type: 'paperobo:ask:result', id, markdown: 'evil' }, 'https://evil.example');
    app.reply({ type: 'paperobo:ask:result', id, markdown: 'evil' }, undefined, {});
    app.reply({ type: 'paperobo:ask:result', id: 'other', markdown: 'evil' });
    app.reply({ type: 'paperobo:ask:result', id, markdown: '| 名前 | 日時 |' });
    assert.equal(await answer, '| 名前 | 日時 |');
    assert.deepEqual([...app.listeners], initialListeners);
});

test('ask can be called repeatedly', async () => {
    const app = miniApp();
    const first = app.w.paperobo.ask('a');
    const second = app.w.paperobo.ask('b');
    assert.equal(app.posted.length, 4);
    app.reply({ type: 'paperobo:ask:result', id: app.posted[2].message.id, markdown: 'B' });
    app.reply({ type: 'paperobo:ask:result', id: app.posted[0].message.id, markdown: 'A' });
    assert.equal(await first, 'A');
    assert.equal(await second, 'B');
});

test('a plan restriction from HyperRobo rejects ask with its code', async () => {
    const app = miniApp();
    const answer = app.w.paperobo.ask('a');
    app.reply({ type: 'paperobo:ask:result', id: app.posted[0].message.id, error: { code: 'PLAN_REQUIRED', message: 'Pro plan required' } });
    await assert.rejects(answer, { code: 'PLAN_REQUIRED', message: 'Pro plan required' });
});

test('say posts text only to HyperRobo and resolves on ok', async () => {
    const app = miniApp();
    const initialListeners = [...app.listeners];
    const done = app.w.paperobo.say('Hello');
    assert.deepEqual(app.posted.map((p) => p.origin), ['https://robo.hypercardbook.org', 'https://paperobo.hypercardbook.org']);
    const { id, type, text } = app.posted[0].message;
    assert.equal(type, 'paperobo:say');
    assert.equal(text, 'Hello');
    app.reply({ type: 'paperobo:say:result', id, ok: true }, 'https://evil.example');
    app.reply({ type: 'paperobo:say:result', id: 'other', ok: true });
    app.reply({ type: 'paperobo:say:result', id, ok: true });
    assert.equal(await done, undefined);
    assert.deepEqual([...app.listeners], initialListeners);
});

test('say with reply returns the character name and Markdown', async () => {
    const app = miniApp();
    const done = app.w.paperobo.say('Hello', { reply: true });
    const { id, type, text, reply } = app.posted[0].message;
    assert.equal(type, 'paperobo:say');
    assert.equal(text, 'Hello');
    assert.equal(reply, true);
    await app.reply({ type: 'paperobo:say:result', id, ok: true, name: 'Amy', markdown: '**Hello**' });
    const answer = await done;
    assert.equal(answer.name, 'Amy');
    assert.equal(answer.markdown, '**Hello**');
});

test('listen accepts the parent only and returns state and action results until unregistered', async () => {
    const app = miniApp();
    const actions: (string | undefined)[] = [];
    const unregister = app.w.paperobo.listen(async ({ action }: { action?: string }) => {
        actions.push(action);
        return action ? '**Running**' : '**Stopped**';
    });
    assert.equal(app.w.paperobo.hear, undefined);
    const operation = { type: 'paperobo:hear', id: 'run', action: 'Run' };
    await app.reply(operation, 'https://evil.example');
    await app.reply(operation, undefined, {});
    assert.deepEqual(actions, []);
    assert.equal(app.posted.length, 0);

    await app.reply({ type: 'paperobo:hear', id: 'status' });
    await app.reply(operation);
    assert.deepEqual(actions, [undefined, 'Run']);
    assert.deepEqual(app.posted.map(({ message, origin }) => [message.type, message.id, message.markdown, origin]), [
        ['paperobo:hear:result', 'status', '**Stopped**', 'https://robo.hypercardbook.org'],
        ['paperobo:hear:result', 'run', '**Running**', 'https://robo.hypercardbook.org']
    ]);

    await app.reply({ ...operation, id: 'invalid', action: 'Run now' });
    assert.equal(app.posted.at(-1)?.message.error.code, 'INVALID_ACTION');
    unregister();
    await app.reply({ ...operation, id: 'unregistered' });
    assert.equal(app.posted.at(-1)?.message.error.code, 'NOT_AVAILABLE');
    assert.deepEqual(actions, [undefined, 'Run']);
});

test('say rejects invalid text, outside HyperRobo and plan errors', async () => {
    await assert.rejects(miniApp({ framed: false }).w.paperobo.say('a'), { code: 'NOT_IN_PAPEROBO' });
    const app = miniApp();
    for (const bad of ['', '  ', 'x'.repeat(8001), 42]) await assert.rejects(app.w.paperobo.say(bad), { code: 'INVALID_TEXT' });
    assert.equal(app.posted.length, 0);
    const done = app.w.paperobo.say('ok');
    app.reply({ type: 'paperobo:say:result', id: app.posted[0].message.id, error: { code: 'PLAN_REQUIRED', message: 'Pro plan required' } });
    await assert.rejects(done, { code: 'PLAN_REQUIRED' });
});

test('outside HyperRobo, invalid prompts and HyperRobo errors reject with a code', async () => {
    await assert.rejects(miniApp({ framed: false }).w.paperobo.ask('a'), { code: 'NOT_IN_PAPEROBO' });
    await assert.rejects(miniApp({ ancestors: ['https://www.hypercardbook.org'] }).w.paperobo.ask('a'), { code: 'NOT_IN_PAPEROBO' });
    const app = miniApp();
    for (const bad of ['', '   ', 'x'.repeat(8001), 42]) await assert.rejects(app.w.paperobo.ask(bad), { code: 'INVALID_PROMPT' });
    const answer = app.w.paperobo.ask('ok');
    app.reply({ type: 'paperobo:ask:result', id: app.posted[0].message.id, error: { code: 'RATE_LIMITED', message: 'slow down' } });
    await assert.rejects(answer, { code: 'RATE_LIMITED', message: 'slow down' });
});

test('a Card on the local HyperCardBook talks to the local HyperRobo only', () => {
    const app = miniApp({ hostname: 'localhost', ancestors: ['http://127.0.0.1:5180'] });
    void app.w.paperobo.ask('a');
    assert.deepEqual(app.posted.map((p) => p.origin), ['http://127.0.0.1:5180', 'http://localhost:5180']);
});

test('a Card on the local markdown domain also talks to the local HyperRobo', () => {
    const app = miniApp({ hostname: 'markdown.localhost', ancestors: ['http://127.0.0.1:5180'] });
    void app.w.paperobo.ask('a');
    assert.deepEqual(app.posted.map((p) => p.origin), ['http://127.0.0.1:5180', 'http://localhost:5180']);
});

test('a MiniApp still accepts replies from the legacy parent during migration', async () => {
    const origin = 'https://paperobo.hypercardbook.org';
    const app = miniApp({ ancestors: [origin] });
    const answer = app.w.paperobo.ask('hello');
    await app.reply({ type: 'paperobo:ask:result', id: app.posted[0].message.id, markdown: 'ok' }, origin);
    assert.equal(await answer, 'ok');
});
