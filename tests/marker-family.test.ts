// {{MarkdownUI…}} works as {{MarkdownAI…}} does, is told apart from it, and keeps its name when a value is saved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanFields, setFieldInMarkdown, scanCalcMarkers } from '../src/lib/signature/fields.ts';
import {
    changeableSignKinds,
    isComplete,
    markerFamilies,
    signChangeableInMarkdown,
    signSlotInMarkdown,
    signSlotKinds,
    signatureImageUrls,
    stampSlotInMarkdown
} from '../src/lib/signature/markers.ts';
import { isVerifyDocument } from '../src/lib/signature/contract.ts';
import { dbPages, fieldStore, fieldView, insertPage } from '../src/lib/hyperbook-db.ts';
import { evaluateCalcs } from '../src/lib/signature/calc.ts';

test('every field kind is read in the MarkdownUI family too, and says which family it is', () => {
    const md = [
        'A {{MarkdownUIinput}} B {{MarkdownAIinput}} C {{MarkdownUIinputConfirm:date}}',
        '{{MarkdownUIcheck=x}} {{MarkdownUIradio}} {{MarkdownUIslider:0,10=3}} {{MarkdownUIimg}}',
        '{{MarkdownUIbutton:mailto}} {{MarkdownUIskill:pdfmake="Make a PDF"}}',
        '{{MarkdownUIselect}}',
        '- One',
        '- Two=x',
        '{{/MarkdownUIselect}}',
        '| a |',
        '|---|',
        '| {{MarkdownUIcalc=1+1}} |',
        '`{{MarkdownUIinput}}`'
    ].join('\n');
    const f = scanFields(md);
    assert.deepEqual(f.map((x) => `${x.family}:${x.kind}${x.confirm ? 'C' : ''}`), [
        'UI:input', 'AI:input', 'UI:inputC', 'UI:check', 'UI:radio', 'UI:slider', 'UI:img', 'UI:button', 'UI:skill', 'UI:select', 'UI:calc'
    ]);
    assert.equal(f.find((x) => x.kind === 'select')!.selected, 1);
    assert.equal(f.find((x) => x.kind === 'check')!.checked, true);
    assert.equal(isVerifyDocument('Name: {{MarkdownUIinput}}'), true);
});

test('a select block may close in either family, but only in its own version', () => {
    assert.equal(scanFields('{{MarkdownUIselect}}\n- a\n{{/MarkdownAIselect}}')[0]?.family, 'UI');
    assert.equal(scanFields('{{MarkdownUIselectConfirm}}\n- a\n{{/MarkdownUIselect}}').length, 0);
});

test('a saved value keeps the family the field was written in', () => {
    const md = '{{MarkdownUIinput:date}} {{MarkdownAIinput}} {{MarkdownUIcheck}} {{MarkdownUIslider:1,5}} {{MarkdownUIimg}}\n{{MarkdownUIradio}} x\n{{MarkdownUIradio}} y';
    let out = setFieldInMarkdown(md, 0, '2026-12-19')!;
    out = setFieldInMarkdown(out, 1, 'Taro')!;
    out = setFieldInMarkdown(out, 2, true)!;
    out = setFieldInMarkdown(out, 3, '4')!;
    out = setFieldInMarkdown(out, 4, 'https://x.test/a.png')!;
    out = setFieldInMarkdown(out, 6, true)!;
    assert.equal(out, '{{MarkdownUIinput:date=2026/12/19}} {{MarkdownAIinput=Taro}} {{MarkdownUIcheck=x}} {{MarkdownUIslider:1,5=4}} {{MarkdownUIimg=https://x.test/a.png}}\n{{MarkdownUIradio}} x\n{{MarkdownUIradio=x}} y');
});

test('calc in the MarkdownUI family: recalculated, and a confirmed one stays MarkdownUI', () => {
    const md = '| a | b |\n|---|---|\n| {{MarkdownUIinput=2}} | {{MarkdownUIcalcConfirm=A2*3}} |\n| {{MarkdownUIcalc=B2+1}} | |';
    assert.deepEqual(scanCalcMarkers(md).map((c) => c.family), ['UI', 'UI']);
    assert.deepEqual([...evaluateCalcs(md).values()].map(String).sort(), ['6', '7']);
    const calcIndex = scanFields(md).findIndex((f) => f.kind === 'calc' && f.confirm);
    const confirmed = setFieldInMarkdown(md, calcIndex, 'A2*3')!;
    assert.match(confirmed, /\{\{MarkdownUIcalcConfirm:A2\*3\}\}/);
    assert.deepEqual(scanCalcMarkers(confirmed).map((c) => `${c.family}:${c.field}`), ['UI:false', 'UI:true']);
});

test('MarkdownUI signature slots sign into MarkdownUI images; MarkdownAI ones are unchanged', () => {
    const md = '{{myMarkdownUIverifyConfirm}}\n{{your MarkdownAIverifyConfirm}}\n{{your MarkdownUIverifyConfirm}}';
    assert.deepEqual(signSlotKinds(md), ['my', 'your', 'your']);
    let out = signSlotInMarkdown(md, 0, 'my', 'https://x.test/1.webp')!;
    out = signSlotInMarkdown(out, 0, 'your', 'https://x.test/2.webp')!;
    out = stampSlotInMarkdown(out, 0, 'https://x.test/s.webp')!;
    assert.equal(out, '![MarkdownUIverify:my](https://x.test/1.webp)\n![MarkdownAIverify:your](https://x.test/2.webp)\n![MarkdownUIverify:stamp](https://x.test/s.webp) {{your MarkdownUIverifyConfirm}}');
    assert.equal(isComplete(out), false);
    out = signSlotInMarkdown(out, 0, 'your', 'https://x.test/3.webp')!;
    assert.equal(isComplete(out), true);
    assert.deepEqual(signatureImageUrls(out), ['https://x.test/1.webp', 'https://x.test/2.webp', 'https://x.test/s.webp', 'https://x.test/3.webp']);
});

test('a changeable MarkdownUI signature slot keeps its family when signed again', () => {
    const md = '{{your MarkdownUIverify}} {{MarkdownAIverify}}';
    assert.deepEqual(changeableSignKinds(md), ['your', 'any']);
    const once = signChangeableInMarkdown(md, 0, 'your', 'https://x.test/a.webp')!;
    const twice = signChangeableInMarkdown(once, 0, 'your', 'https://x.test/b.webp')!;
    assert.equal(twice, '{{your MarkdownUIverify=https://x.test/b.webp}} {{MarkdownAIverify}}');
    assert.equal(signChangeableInMarkdown(twice, 1, 'any', 'https://x.test/c.webp'), '{{your MarkdownUIverify=https://x.test/b.webp}} {{MarkdownAIverify=https://x.test/c.webp}}');
});

test('markerFamilies tells which families a document uses, mixed or not', () => {
    assert.deepEqual(markerFamilies('{{MarkdownAIinput}}'), ['AI']);
    assert.deepEqual(markerFamilies('{{MarkdownUIinput}} {{MarkdownAIverifyConfirm}}'), ['AI', 'UI']);
    assert.deepEqual(markerFamilies('![MarkdownUIverify:my](https://x.test/a.webp)'), ['UI']);
    assert.deepEqual(markerFamilies('| {{MarkdownUIcalcConfirm:1+1}} |'), ['UI']);
    assert.deepEqual(markerFamilies('`{{MarkdownUIinput}}` plain text'), []);
});

test('a MarkdownUI template DB: new pages and stored values stay MarkdownUI', () => {
    const md = '---\nid: t\ntitle: T\nplay_mode: book\ndb_mode: template\n---\nName: {{MarkdownUIinput}}\n\nJoined: {{MarkdownUIinput:date}}\n\n***\n\n{{MarkdownUIinput=Taro}}\n\n{{MarkdownUIinput:date=2026/01/02}}\n';
    assert.match(dbPages(md)[1], /Name: \{\{MarkdownUIinput=Taro\}\}/);
    const inserted = insertPage(md, 2);
    assert.ok(inserted.ok && inserted.markdown.endsWith('***\n\n{{MarkdownUIinput}}\n\n{{MarkdownUIinput:date}}\n'));
    const view = fieldView(md);
    const stored = fieldStore(md, setFieldInMarkdown(view, 2, 'Hanako')!)!;
    assert.match(stored, /\{\{MarkdownUIinput=Hanako\}\}/);
    assert.doesNotMatch(stored, /MarkdownAI/);
});
