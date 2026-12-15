import test from 'node:test';
import assert from 'node:assert/strict';
import { canShareByLink, shareModeOf } from '../src/lib/link-access.ts';
import { parseBookFrontmatter } from '../src/lib/book-frontmatter.ts';

test('share mode: public wins, then link, then private', () => {
    assert.equal(shareModeOf(true, false), 'public');
    assert.equal(shareModeOf(true, true), 'public');
    assert.equal(shareModeOf(false, true), 'link');
    assert.equal(shareModeOf(false, false), 'private');
});

test('contracts cannot be shared by link', () => {
    assert.ok(canShareByLink('---\nid: c\nplay_mode: card\n---\n# Card'));
    assert.ok(!canShareByLink('---\nid: c\ncontract_source_id: abc\nplay_mode: card\n---\n# Contract'));
    assert.ok(canShareByLink('# No front matter'));
});

test('link_access is read from the front matter', () => {
    assert.equal(parseBookFrontmatter('---\nid: a\nplay_mode: card\nlink_access: true\n---\nx').linkAccess, true);
    assert.equal(parseBookFrontmatter('---\nid: a\nplay_mode: card\nlink_access: false\n---\nx').linkAccess, false);
    assert.equal(parseBookFrontmatter('---\nid: a\nplay_mode: card\n---\nx').linkAccess, undefined);
});

test('a contract being signed opens by UUID; a signed copy and an ordinary private document do not', async () => {
    const { isOpenContract } = await import('../src/lib/server/link-access.ts');
    assert.ok(isOpenContract({ slug: 'contract-1', markdown_content: '---\nid: c\ncontract_source_id: abc\n---\nx' }));
    assert.ok(!isOpenContract({ slug: 'signed-1-2', markdown_content: '---\nid: c\ncontract_source_id: abc\n---\nx' }));
    assert.ok(!isOpenContract({ slug: 'a', markdown_content: '---\nid: a\nplay_mode: card\n---\ncontract_source_id: abc' }));
});

test('contractBook reads the body itself, so callers need not ask for it', async () => {
    const { contractBook } = await import('../src/lib/server/link-access.ts');
    const id = '2172a046-b421-45e0-be7b-3f683214f5cd';
    const fake = (row: any) => {
        const seen: string[] = [];
        return { seen, client: { from: () => ({ select: (c: string) => (seen.push(c), { eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) } };
    };
    const contract = { slug: 'contract-1', markdown_content: '---\nid: c\ncontract_source_id: abc\n---\nx', id };
    const a = fake(contract);
    assert.equal((await contractBook(id, 'id, user_id', a.client))?.id, id);
    assert.ok(/markdown_content/.test(a.seen[0]));
    assert.equal(await contractBook(id, 'id', fake({ ...contract, slug: 'signed-1-2' }).client), null);
    assert.equal(await contractBook(id, 'id', fake({ slug: 'a', markdown_content: '---\nid: a\n---\nx' }).client), null);
    assert.equal(await contractBook('contract-1', 'id', fake(contract).client), null);
});
