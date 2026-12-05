// {{MarkdownAIcalc}} in Markdown tables: each formula reads the cells of its own table, as in Excel.
// Row 1 is the table's first line (the header line, as Excel's row 1), the separator line |---| is not counted;
// column A is the first cell. A cell's value is the number written in it, a changeable {{MarkdownAIinput}}'s value,
// or another calc's result; other fields count as empty. See formula.ts for the formula itself.
import { scanCalcMarkers, scanFields, type CalcMarker, type FieldMarker } from './fields.ts';
import { evaluateFormula, formatValue, isError, remoteLookups, textNumber, type CalcValue, type RemoteTables } from './formula.ts';

type Cell = { start: number; end: number };
type Table = { rows: Cell[][] };

const FENCE = /^[ \t]*(```|~~~)/;
const SEPARATOR_ROW = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** The cells of a table line: the outer pipes are dropped, an escaped \| does not split */
function cellsOf(line: string, at: number): Cell[] {
    let s = 0;
    let e = line.replace(/\r$/, '').length;
    while (s < e && /[ \t]/.test(line[s])) s++;
    while (e > s && /[ \t]/.test(line[e - 1])) e--;
    if (line[s] === '|') s++;
    if (e > s && line[e - 1] === '|' && line[e - 2] !== '\\') e--;
    const cells: Cell[] = [];
    let from = s;
    for (let i = s; i <= e; i++) {
        if (i === e || (line[i] === '|' && line[i - 1] !== '\\')) {
            cells.push({ start: at + from, end: at + i });
            from = i + 1;
        }
    }
    return cells;
}

/** The tables of the Markdown, outside code blocks: a line with |, a separator line, then the lines with | that follow */
function tablesOf(markdown: string): Table[] {
    const lines = markdown.split('\n');
    const starts: number[] = [];
    let pos = 0;
    for (const l of lines) {
        starts.push(pos);
        pos += l.length + 1;
    }
    const tables: Table[] = [];
    let fence: string | null = null;
    for (let i = 0; i < lines.length; i++) {
        const f = lines[i].match(FENCE)?.[1];
        if (f) {
            if (fence === null) fence = f;
            else if (fence === f) fence = null;
            continue;
        }
        if (fence !== null) continue;
        const next = lines[i + 1];
        if (!lines[i].includes('|') || next === undefined || !next.includes('-') || !SEPARATOR_ROW.test(next.replace(/\r$/, ''))) continue;
        const rows: Cell[][] = [cellsOf(lines[i], starts[i])];
        let j = i + 2;
        while (j < lines.length && lines[j].includes('|') && lines[j].trim() !== '' && !FENCE.test(lines[j])) {
            rows.push(cellsOf(lines[j], starts[j]));
            j++;
        }
        tables.push({ rows });
        i = j - 1;
    }
    return tables;
}

/**
 * The result of every calc marker that has a formula, by the marker's position in the Markdown (shown as text:
 * 1,234.5 / TRUE / #DIV/0!). Formulas outside a table can use numbers only (a cell reference is #REF!).
 * `remote`: the tables of the documents an XLOOKUP names by URL.
 */
export function evaluateCalcs(markdown: string, remote?: RemoteTables): Map<number, string> {
    const sheet = sheetOf(markdown, remote);
    const results = new Map<number, string>();
    for (const c of sheet.calcs) if (c.formula) results.set(c.start, formatValue(sheet.calcValue(c)));
    return results;
}

/**
 * The values of every table of the Markdown, in order (rows of cells, row 1 = the table's first line), as an XLOOKUP in
 * another document reads them. Its own XLOOKUPs by URL are not followed there (#REF!), so documents never read each other in turn.
 */
export function tableGrids(markdown: string): CalcValue[][][] {
    const sheet = sheetOf(markdown, () => null);
    return sheet.tables.map((t) => t.rows.map((row) => t.rows[0].map((_, col) => (row[col] ? sheet.cellValue(row[col]) : null))));
}

/** The URLs the formulas of the Markdown look in (XLOOKUP(…,"URL",…)), each once */
export function calcUrls(markdown: string): string[] {
    const urls = new Set<string>();
    for (const c of scanCalcMarkers(markdown)) for (const r of remoteLookups(c.formula)) urls.add(r.url);
    return [...urls];
}

/** The calcs and tables of the Markdown, and how their values are worked out */
function sheetOf(markdown: string, remote?: RemoteTables) {
    const calcs = scanCalcMarkers(markdown);
    const fields = scanFields(markdown);
    const tables = tablesOf(markdown);
    const memo = new Map<number, CalcValue>();
    const busy = new Set<number>();

    const locate = (pos: number): Table | null => {
        for (const t of tables) for (const row of t.rows) for (const cell of row) if (pos >= cell.start && pos < cell.end) return t;
        return null;
    };

    function calcValue(c: CalcMarker): CalcValue {
        if (!c.formula) return null;
        const known = memo.get(c.start);
        if (known !== undefined) return known;
        if (busy.has(c.start)) return { error: '#CYCLE!' };
        busy.add(c.start);
        const table = locate(c.start);
        // Outside a table a whole column (D:D) reads one cell, so it is #REF! like any other reference
        const v = evaluateFormula(c.formula, (col, row) => {
            if (!table) return { error: '#REF!' };
            const cells = table.rows[row - 1];
            if (!cells || col < 0 || col >= table.rows[0].length) return { error: '#REF!' };
            return cells[col] ? cellValue(cells[col]) : null;
        }, table ? table.rows.length : 1, remote);
        busy.delete(c.start);
        memo.set(c.start, v);
        return v;
    }

    function cellValue(cell: Cell): CalcValue {
        const inside = (x: { start: number }) => x.start >= cell.start && x.start < cell.end;
        const cellCalcs = calcs.filter(inside);
        const cellFields = fields.filter((f) => inside(f) && f.kind !== 'calc');
        const text = markdown.slice(cell.start, cell.end);
        // A cell holding only a calc has its result as it is (a number stays unrounded, TRUE stays TRUE)
        if (cellCalcs.length === 1 && !cellFields.length && text.trim() === markdown.slice(cellCalcs[0].start, cellCalcs[0].end)) return calcValue(cellCalcs[0]);
        const parts = [...cellCalcs.map((c) => ({ start: c.start, end: c.end, calc: c as CalcMarker | null, field: null as FieldMarker | null })), ...cellFields.map((f) => ({ start: f.start, end: f.end, calc: null, field: f }))].sort((a, b) => a.start - b.start);
        let out = '';
        let at = cell.start;
        for (const p of parts) {
            out += markdown.slice(at, p.start);
            if (p.calc) {
                const v = calcValue(p.calc);
                if (isError(v)) return v;
                out += v === null ? '' : String(v);
            } else if (p.field!.kind === 'input' && !p.field!.confirm) out += p.field!.value ?? '';
            at = p.end;
        }
        out = (out + markdown.slice(at, cell.end)).trim();
        if (out === '') return null;
        return textNumber(out) ?? out;
    }

    return { calcs, tables, calcValue, cellValue };
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** True when the Markdown has a calc marker with a formula */
export function hasCalcs(markdown: string): boolean {
    return scanCalcMarkers(markdown).some((c) => c.formula);
}

/**
 * Each calc marker that is not a field (a confirmed {{MarkdownAIcalcConfirm:…}}) replaced by `render(result)`, or by
 * its result as text. `results` are evaluateCalcs' (or calcResults') results for this Markdown.
 */
export function replaceConfirmedCalcs(markdown: string, results: Map<number, string>, render: (result: string) => string = escape): string {
    let out = '';
    let at = 0;
    for (const c of scanCalcMarkers(markdown)) {
        if (c.field) continue;
        out += markdown.slice(at, c.start) + render(results.get(c.start) ?? '');
        at = c.end;
    }
    return out + markdown.slice(at);
}
