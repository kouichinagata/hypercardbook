import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFormula, formatValue, remoteLookups, validateFormula, type RemoteTables } from '../src/lib/signature/formula.ts';
import { calcUrls, evaluateCalcs, replaceConfirmedCalcs, tableGrids } from '../src/lib/signature/calc.ts';
import { applyChangeableValues, changeableValues, hasConfirmFields, scanFields, setFieldInMarkdown } from '../src/lib/signature/fields.ts';
import { isTemplate, isVerifyDocument } from '../src/lib/signature/contract.ts';
import { addPage, calcResults, deletePage, documentGrids, fieldStore, fieldView, insertPage, updateField } from '../src/lib/hyperbook-db.ts';

const results = (md: string) => [...evaluateCalcs(md).values()];
const f = (src: string) => formatValue(evaluateFormula(src, () => null));

test('formulas: arithmetic, brackets, comparisons and the ten functions', () => {
    assert.equal(f('1+2*3'), '7');
    assert.equal(f('(1+2)*3'), '9');
    assert.equal(f('-2*-3'), '6');
    assert.equal(f('10/4'), '2.5');
    assert.equal(f('0.1+0.2'), '0.3');
    assert.equal(f('1000*20'), '20,000');
    assert.equal(f('-1234567.5'), '-1,234,567.5');
    assert.equal(f('1>=1'), 'TRUE');
    assert.equal(f('1<>1'), 'FALSE');
    assert.equal(f('2=2'), 'TRUE');
    assert.equal(f('SUM(1,2,3)'), '6');
    assert.equal(f('AVERAGE(1,2,3,4)'), '2.5');
    assert.equal(f('MAX(1,5,3)'), '5');
    assert.equal(f('MIN(4,-2,3)'), '-2');
    assert.equal(f('COUNT(1,2,"a")'), '2');
    assert.equal(f('ROUND(2.5)'), '3');
    assert.equal(f('ROUND(-2.5)'), '-3');
    assert.equal(f('ROUND(1.005,2)'), '1.01');
    assert.equal(f('ROUND(1234,-2)'), '1,200');
    assert.equal(f('ROUNDUP(1.21,1)'), '1.3');
    assert.equal(f('ROUNDUP(-1.21,1)'), '-1.3');
    assert.equal(f('ROUNDDOWN(1.29,1)'), '1.2');
    assert.equal(f('ABS(-7)'), '7');
    assert.equal(f('IF(6000>=5000,1,0)'), '1');
    assert.equal(f('IF(1<0,"OK","NG")'), 'NG');
    assert.equal(f('sum(1,2)'), '3');
});

test('formula errors are shown as Excel shows them', () => {
    assert.equal(f('1/0'), '#DIV/0!');
    assert.equal(f('NOPE(1)'), '#NAME?');
    assert.equal(f('"a"+1'), '#VALUE!');
    assert.equal(f('1+'), '#ERROR!');
    assert.equal(validateFormula('B2 * C2'), 'A formula cannot contain spaces.');
    assert.equal(validateFormula('B2*'), 'Check the formula.');
    assert.equal(validateFormula('IF(D2>=5000,1,0)'), null);
});

test('the spec example: row 1 is the header line, as in Excel', () => {
    const md = [
        '| 商品名 | 単価 | 数量 | 金額 |',
        '|---|---:|---:|---:|',
        '| 商品A | 1000 | {{MarkdownAIinput=2}} | {{MarkdownAIcalc=B2*C2}} |',
        '| 商品B | 2000 | {{MarkdownAIinput=3}} | {{MarkdownAIcalc=B3*C3}} |',
        '| 合計 | | | {{MarkdownAIcalc=SUM(D2:D3)}} |'
    ].join('\n');
    assert.deepEqual(results(md), ['2,000', '6,000', '8,000']);
    // A changed input is recalculated, through the other calcs too
    const changed = setFieldInMarkdown(md, 2, '5')!;
    assert.deepEqual(results(changed), ['2,000', '10,000', '12,000']);
});

test('row 1 holds data too; numbers with commas count; text is skipped by ranges', () => {
    const md = '| 1,000 | 2 |\n|---|---|\n| x | 3 |\n| {{MarkdownAIcalc=A1*B1}} | {{MarkdownAIcalc=SUM(B1:B2)}} |';
    assert.deepEqual(results(md), ['2,000', '5']);
    // A calc in a sum is its unrounded result
    assert.deepEqual(results('| a |\n|---|\n| 1 |\n| {{MarkdownAIcalc=A2/3}} |\n| {{MarkdownAIcalc=A3*3}} |'), ['0.333333333333333', '1']);
});

test('each table is its own: tables in the middle of a document, and references outside a table', () => {
    const md = [
        '# Title',
        '',
        'Some text.',
        '',
        '| a | b |',
        '|---|---|',
        '| 2 | {{MarkdownAIcalc=A2*10}} |',
        '',
        'More text {{MarkdownAIcalc=1+1}} and {{MarkdownAIcalc=A1}}.',
        '',
        '| a | b |',
        '|---|---|',
        '| 7 | {{MarkdownAIcalc=A2*10}} |',
        '```',
        '| {{MarkdownAIcalc=1+1}} |',
        '```'
    ].join('\n');
    assert.deepEqual(results(md), ['20', '2', '#REF!', '70']);
    assert.deepEqual(results('| a |\n|---|\n| {{MarkdownAIcalc=Z9}} |'), ['#REF!']);
    assert.deepEqual(results('| a | b |\n|---|---|\n| {{MarkdownAIcalc=B2}} | {{MarkdownAIcalc=A2}} |'), ['#CYCLE!', '#CYCLE!']);
});

test('only input values and written numbers are calculated; an unconfirmed Confirm input is empty, a confirmed one is its text', () => {
    const md = '| a | b | c |\n|---|---|---|\n| {{MarkdownAIinputConfirm}} | {{MarkdownAIslider:0,100=50}} | {{MarkdownAIcalc=A2+B2+1}} |';
    assert.deepEqual(results(md), ['1']);
    assert.deepEqual(results(setFieldInMarkdown(md, 0, '4')!), ['5']);
});

test('a Confirm calc and Confirm input start with their = values, which are calculated until Confirm', () => {
    const md = [
        '| Item | Price | Qty | Amount |',
        '|---|---:|---:|---:|',
        '| A | 1000 | {{MarkdownAIinput=2}} | {{MarkdownAIcalc=B2*C2}} |',
        '| B | 2000 | {{MarkdownAIinputConfirm=3}} | {{MarkdownAIcalcConfirm=B3*C3}} |',
        '| Subtotal | | | {{MarkdownAIcalc=SUM(D2:D3)}} |'
    ].join('\n');
    const calc = scanFields(md).filter((x) => x.kind === 'calc');
    assert.deepEqual(calc.map((x) => [x.confirm, x.value]), [[false, 'B2*C2'], [true, 'B3*C3'], [false, 'SUM(D2:D3)']]);
    assert.equal(hasConfirmFields(md), true);
    assert.deepEqual(results(md), ['2,000', '6,000', '8,000']);
    const index = scanFields(md).findIndex((x) => x.kind === 'calc' && x.confirm);
    const confirmed = setFieldInMarkdown(md, index, 'B3*C3')!;
    assert.match(confirmed, /\| \{\{MarkdownAIcalcConfirm:B3\*C3\}\} \|/);
    assert.deepEqual(results(confirmed), ['2,000', '6,000', '8,000']);
});

test('calc is a field: changeable keeps its formula after =, Confirm keeps it after : and is then not a field', () => {
    const md = 'A {{MarkdownAIcalc=1+1}} B {{MarkdownAIcalcConfirm}}';
    const fields = scanFields(md);
    assert.deepEqual(fields.map((x) => [x.kind, x.confirm, x.value]), [['calc', false, '1+1'], ['calc', true, '']]);
    assert.equal(isVerifyDocument(md), true);
    assert.equal(isTemplate(md), false);
    assert.equal(isTemplate(`---\ndb_mode: template\n---\n${md}`), true);
    assert.equal(hasConfirmFields(md), true);
    assert.equal(setFieldInMarkdown(md, 0, '2*3'), 'A {{MarkdownAIcalc=2*3}} B {{MarkdownAIcalcConfirm}}');
    assert.equal(setFieldInMarkdown(md, 0, ''), 'A {{MarkdownAIcalc}} B {{MarkdownAIcalcConfirm}}');
    assert.equal(setFieldInMarkdown(md, 0, '2 * 3'), null);
    const confirmed = setFieldInMarkdown(md, 1, 'IF(1>=1,10,0)')!;
    assert.equal(confirmed, 'A {{MarkdownAIcalc=1+1}} B {{MarkdownAIcalcConfirm:IF(1>=1,10,0)}}');
    assert.equal(scanFields(confirmed).length, 1);
    assert.equal(hasConfirmFields(confirmed), false);
    assert.deepEqual(results(confirmed), ['2', '10']);
    assert.equal(replaceConfirmedCalcs(confirmed, evaluateCalcs(confirmed)), 'A {{MarkdownAIcalc=1+1}} B 10');
    // A formula with = < > stays whole in the changeable marker too
    assert.deepEqual(scanFields('{{MarkdownAIcalc=IF(A1<>2,1,0)}}')[0].value, 'IF(A1<>2,1,0)');
});

test('changeable formulas are saved with a signature like the other changeable values', () => {
    const md = '{{MarkdownAIinput=2}} {{MarkdownAIcalc=1+1}}';
    assert.deepEqual(changeableValues(md), ['2', '1+1']);
    assert.equal(applyChangeableValues(md, ['2', '3*3']), '{{MarkdownAIinput=2}} {{MarkdownAIcalc=3*3}}');
    assert.equal(applyChangeableValues(md, ['2', '3 * 3']), null);
});

test('template DB: a cell is a page\'s field (row = page, column = field), and every page stays a card', () => {
    const md = [
        '---',
        'title: Orders',
        'db_mode: template',
        '---',
        '# Order',
        '',
        'Item: {{MarkdownAIinput}}',
        '',
        'Price: {{MarkdownAIinput=0}}',
        '',
        'Qty: {{MarkdownAIinput=0}}',
        '',
        'Amount: {{MarkdownAIcalc=B1*C1}}',
        '',
        'Total: {{MarkdownAIcalc=SUM(D2:D100)}}',
        '***',
        '# A',
        '',
        '{{MarkdownAIinput=Item A}}',
        '',
        '{{MarkdownAIinput=1,000}}',
        '',
        '{{MarkdownAIinput=2}}',
        '',
        '{{MarkdownAIcalc=B2*C2}}',
        '***',
        '# B',
        '',
        '{{MarkdownAIinput=Item B}}',
        '',
        '{{MarkdownAIinput=2000}}',
        '',
        '{{MarkdownAIinput=3}}',
        ''
    ].join('\n');
    const calcsOf = (m: string) => {
        const view = fieldView(m);
        const r = calcResults(view);
        return scanFields(view).filter((x) => x.kind === 'calc').map((c) => r.get(c.start));
    };
    // Each page's formula is page 1's moved to its row (a relative reference): page 3 holds none, so it is B3*C3 and SUM(D4:D102)
    assert.deepEqual(calcsOf(md), ['0', '8,000', '2,000', '6,000', '6,000', '0']);
    const view = fieldView(md);
    assert.ok(view.split('***')[1].includes('Price: {{MarkdownAIinput=1,000}}'));
    assert.ok(!view.includes('|'));
    // Changing a value on page 2 keeps the stored form and recalculates
    const changed = fieldStore(md, setFieldInMarkdown(view, 7, '5')!)!;
    assert.deepEqual(calcsOf(changed), ['0', '11,000', '5,000', '6,000', '6,000', '0']);
    // A new page after page 1 is row 2 with page 1's formulas moved to row 2; the rows after it move down, as in Excel
    const added = insertPage(md, 1);
    assert.ok(added.ok);
    const a = added.ok ? added.markdown : '';
    assert.ok(a.includes('Total: {{MarkdownAIcalc=SUM(D3:D101)}}'));
    assert.ok(a.includes('{{MarkdownAIcalc=B2*C2}}\n\n{{MarkdownAIcalc=SUM(D4:D102)}}'));
    assert.ok(a.includes('{{MarkdownAIcalc=B3*C3}}'));
    assert.deepEqual(calcsOf(a), ['0', '8,000', '0', '6,000', '2,000', '0', '6,000', '0']);
    // Deleting page 2 moves the rows after it up; a cell on the deleted page becomes #REF!
    const deleted = deletePage(md, 2);
    assert.ok(deleted.ok);
    const d = deleted.ok ? deleted.markdown : '';
    assert.ok(d.includes('Total: {{MarkdownAIcalc=SUM(D2:D99)}}'));
    assert.deepEqual(calcsOf(d), ['0', '6,000', '6,000', '0']);
    const gone = deletePage(md.replace('{{MarkdownAIcalc=B1*C1}}', '{{MarkdownAIcalc=B2}}'), 2);
    assert.ok(gone.ok && gone.markdown.includes('{{MarkdownAIcalc=#REF!}}'));
    assert.equal(calcsOf(gone.ok ? gone.markdown : '')[0], '#REF!');
    // Adding at the end through the HTTP API: the new page's formula is page 1's at its row
    const api = addPage(md, '{{MarkdownAIinput=Item C}}\n{{MarkdownAIinput=10}}\n{{MarkdownAIinput=1}}');
    assert.ok(api.ok);
    assert.ok((api.ok ? api.markdown : '').includes('{{MarkdownAIcalc=B4*C4}}'));
    // calc(1) in the HTTP API sets a page's formula
    assert.ok(updateField(md, 2, 'calc(1)', '{{MarkdownAIcalc=B2*C2*2}}').ok);
});

test('absolute references ($B$2) and whole columns (D:D) in a table', () => {
    assert.equal(validateFormula('SUM($D$2:$D$100)'), null);
    assert.equal(validateFormula('$B2*B$2'), null);
    assert.equal(validateFormula('SUM(D:D)'), null);
    const md = [
        '| Item | Price | Qty | Amount | Total |',
        '|---|---:|---:|---:|---:|',
        '| A | 1000 | {{MarkdownAIinput=2}} | {{MarkdownAIcalc=$B$2*C2}} | {{MarkdownAIcalc=SUM(D:D)}} |',
        '| B | 2000 | 3 | {{MarkdownAIcalc=B3*$C$3}} | {{MarkdownAIcalc=SUM($D$2:$D3)}} |',
        '| C | 500 | 1 | {{MarkdownAIcalc=SUM(D:D)}} | {{MarkdownAIcalc=SUM(B:C)}} |'
    ].join('\n');
    // The header line is text and is skipped; a whole column in its own column refers to itself
    assert.deepEqual(results(md), ['2,000', '#CYCLE!', '6,000', '8,000', '#CYCLE!', '3,506']);
    // Outside a table a whole column is a reference like any other: #REF!
    assert.deepEqual(results('{{MarkdownAIcalc=SUM(D:D)}}'), ['#REF!']);
});

test('template DB: SUM(D:D) is every page\'s total on every page, and $ keeps a row when a formula is copied', () => {
    const md = [
        '---',
        'title: Orders',
        'db_mode: template',
        '---',
        'Item: {{MarkdownAIinput}}',
        '',
        'Price: {{MarkdownAIinput=0}}',
        '',
        'Qty: {{MarkdownAIinput=0}}',
        '',
        'Amount: {{MarkdownAIcalc=B1*C1}}',
        '',
        'Total: {{MarkdownAIcalc=SUM(D:D)}}',
        '',
        'Rate: {{MarkdownAIcalc=B1*$C$2}}',
        '***',
        '{{MarkdownAIinput=Item A}}',
        '',
        '{{MarkdownAIinput=1000}}',
        '',
        '{{MarkdownAIinput=2}}',
        '***',
        '{{MarkdownAIinput=Item B}}',
        '',
        '{{MarkdownAIinput=2000}}',
        '',
        '{{MarkdownAIinput=3}}',
        ''
    ].join('\n');
    const calcsOf = (m: string) => {
        const view = fieldView(m);
        const r = calcResults(view);
        return scanFields(view).filter((x) => x.kind === 'calc').map((c) => r.get(c.start));
    };
    // Every page shows the same total; B?*$C$2 reads page 2's Qty on every page
    assert.deepEqual(calcsOf(md), ['0', '8,000', '0', '2,000', '8,000', '2,000', '6,000', '8,000', '4,000']);
    // A page added at the end is counted, and its formulas keep D:D and $C$2
    const added = addPage(md, '{{MarkdownAIinput=Item C}}\n{{MarkdownAIinput=500}}\n{{MarkdownAIinput=1}}');
    assert.ok(added.ok);
    const a = added.ok ? added.markdown : '';
    assert.ok(a.includes('{{MarkdownAIcalc=B4*C4}}') && a.includes('{{MarkdownAIcalc=B4*$C$2}}'));
    assert.deepEqual(calcsOf(a).filter((_, i) => i % 3 === 1), ['8,500', '8,500', '8,500', '8,500']);
    // Inserting a page above row 2 moves an absolute row too, as inserting a row in Excel
    const inserted = insertPage(md, 1);
    assert.ok(inserted.ok && inserted.markdown.includes('Rate: {{MarkdownAIcalc=B1*$C$3}}'));
    assert.ok(inserted.ok && inserted.markdown.includes('Total: {{MarkdownAIcalc=SUM(D:D)}}'));
});

test('XLOOKUP in the same table: exact match, first match, across or down, text or numbers', () => {
    const md = [
        '| Code | Name | Price |',
        '|---|---|---:|',
        '| A01 | Apple | 120 |',
        '| B02 | Banana | 80 |',
        '| A01 | Again | 999 |',
        '| b02 | {{MarkdownAIcalc=XLOOKUP(A5,A2:A4,C2:C4)}} | {{MarkdownAIcalc=XLOOKUP("Apple",$B$2:$B$4,A2:A4)}} |',
        '| 80 | {{MarkdownAIcalc=XLOOKUP(80,C3:C4,B3:B4)}} | {{MarkdownAIcalc=XLOOKUP("Price",A1:C1,A3:C3)}} |',
        '| Z99 | {{MarkdownAIcalc=XLOOKUP(A7,A2:A4,C2:C4)}} | {{MarkdownAIcalc=XLOOKUP(A7,A2:A4,C2:C3)}} |',
        '| | {{MarkdownAIcalc=XLOOKUP(1,A2:B4,C2:C4)}} | {{MarkdownAIcalc=XLOOKUP(1,A2:A4)}} |'
    ].join('\n');
    // b02 matches B02 (case is ignored); the first A01 wins; a header row can be searched across
    assert.deepEqual(results(md), ['80', 'A01', 'Banana', '80', '#N/A', '#VALUE!', '#VALUE!', '#VALUE!']);
});

test('XLOOKUP in another document: the URL\'s table, read through RemoteTables', () => {
    const url = 'https://www.hypercardbook.org/hypercard/price-list';
    const tables: Record<string, (string | number | null)[][][]> = {
        [url]: [
            [['Code', 'Price'], ['A01', 120], ['B02', 80]],
            [['x'], [1]]
        ]
    };
    const remote: RemoteTables = (u, t) => (u in tables ? tables[u][t - 1] ?? null : null);
    const md = [
        '| Code | Price |',
        '|---|---:|',
        `| B02 | {{MarkdownAIcalc=XLOOKUP(A2,"${url}",1,A2:A100,B2:B100)}} |`,
        `| A01 | {{MarkdownAIcalcConfirm:XLOOKUP(A3,"${url}",1,A:A,B:B)}} |`,
        `| x | {{MarkdownAIcalc=XLOOKUP(A4,"${url}",2,A1:A2,A1:A2)}} |`,
        `| A01 | {{MarkdownAIcalc=XLOOKUP(A5,"${url}",3,A:A,B:B)}} |`,
        '| A01 | {{MarkdownAIcalc=XLOOKUP(A6,"https://www.hypercardbook.org/hypercard/none",1,A:A,B:B)}} |',
        `| | {{MarkdownAIcalc=XLOOKUP(A2,"${url}",1,A:A,B:B)*2}} |`
    ].join('\n');
    assert.deepEqual([...evaluateCalcs(md, remote).values()], ['80', '120', 'x', '#REF!', '#REF!', '160']);
    // While a document is being read its formulas show nothing; without a reader they are #REF!
    assert.deepEqual([...evaluateCalcs(md, () => undefined).values()][0], '');
    assert.deepEqual([...evaluateCalcs(md).values()][0], '#REF!');
    // The URLs to read, each once, and the ranges a formula reads there
    assert.deepEqual(calcUrls(md), [url, 'https://www.hypercardbook.org/hypercard/none']);
    assert.deepEqual(remoteLookups(`XLOOKUP(A2,"${url}",1,A2:A100,$C$2)`), [{ url, table: 1, ranges: [{ c1: 0, r1: 2, c2: 0, r2: 100 }, { c1: 2, r1: 2, c2: 2, r2: 2 }] }]);
});

test('the tables another document reads: Markdown tables in order, or a template DB\'s pages as one table', () => {
    const card = ['| Code | Qty |', '|---|---|', '| A01 | {{MarkdownAIinput=3}} |', '', '| n |', '|---|', '| {{MarkdownAIcalc=1+1}} |'].join('\n');
    assert.deepEqual(tableGrids(card), [[['Code', 'Qty'], ['A01', 3]], [['n'], [2]]]);
    const db = ['---', 'db_mode: template', '---', 'Name: {{MarkdownAIinput}}', '', 'Price: {{MarkdownAIinput=0}}', '', 'Tax: {{MarkdownAIcalc=B1*0.1}}', '***', '{{MarkdownAIinput=Tea}}', '', '{{MarkdownAIinput=500}}', ''].join('\n');
    assert.deepEqual(documentGrids(db), [[[null, 0, 0], ['Tea', 500, 50]]]);
    // A document's own XLOOKUPs by URL are not followed when another document reads it
    assert.deepEqual(tableGrids('| a |\n|---|\n| {{MarkdownAIcalc=XLOOKUP(1,"/hypercard/x",1,A:A,A:A)}} |'), [[['a'], [{ error: '#REF!' }]]]);
});

test('template DB: rows of this DB moving leave the ranges read in another document as they are', () => {
    const md = ['---', 'db_mode: template', '---', 'Code: {{MarkdownAIinput}}', '', 'Price: {{MarkdownAIcalc=XLOOKUP(A1,"/hypercard/prices",1,A2:A9,B2:B9)}}', '***', '{{MarkdownAIinput=A01}}', ''].join('\n');
    const inserted = insertPage(md, 1);
    assert.ok(inserted.ok && inserted.markdown.includes('Price: {{MarkdownAIcalc=XLOOKUP(A1,"/hypercard/prices",1,A2:A9,B2:B9)}}'));
    // A copy to a new page moves its relative rows, here and in the other document, as Excel copies a formula
    const added = addPage(md, '{{MarkdownAIinput=B02}}');
    assert.ok(added.ok && added.markdown.includes('XLOOKUP(A3,"/hypercard/prices",1,A4:A11,B4:B11)'));
});
