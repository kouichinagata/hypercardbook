// The formula of a {{MarkdownAIcalc}} field: + - * / with brackets, comparisons (= <> < > <= >=), numbers, "text",
// cell references (B2, $B$2) and ranges (D2:D5, D:D for a whole column) as in Excel, and SUM AVERAGE MAX MIN COUNT ROUND ROUNDUP
// ROUNDDOWN ABS IF XLOOKUP. XLOOKUP(A5,A2:A4,C2:C4) looks in the formula's own cells; XLOOKUP(A2,"URL",1,A2:A100,C2:C100) in
// table 1 of the Card or Book at the URL (see RemoteTables).
// A formula has no spaces. Errors are shown as Excel shows them: #DIV/0! #REF! #VALUE! #NAME? #NUM!, and #CYCLE! for a
// formula that refers to itself. See calc.ts for the cells of a Markdown table.

export type CalcError = { error: string };
/** A cell or formula value: a number, a text, TRUE / FALSE, an empty cell (null), or an error */
export type CalcValue = number | string | boolean | null | CalcError;

type Node =
    | { t: 'num'; v: number }
    | { t: 'str'; v: string }
    | { t: 'ref'; col: number; row: number }
    | { t: 'range'; c1: number; r1: number; c2: number; r2: number }
    | { t: 'neg'; a: Node }
    | { t: 'bin'; op: string; a: Node; b: Node }
    | { t: 'fn'; name: string; args: Node[] }
    | { t: 'err'; e: string };

/** Reads a cell of the table: column 0 = A, row 1 = the table's first line */
export type CellReader = (col: number, row: number) => CalcValue;

/**
 * The cells of table `table` (1 = the first) of the Card or Book at `url`, as rows of values (row 1 first, column A first);
 * null when it cannot be read, undefined while it is being read (the formula then shows nothing until it is).
 */
export type RemoteTables = (url: string, table: number) => CalcValue[][] | null | undefined;

// The reader the evaluation passes around, with the documents at URLs
type Reader = CellReader & { remote?: RemoteTables };
// A value being read from a URL: shown as nothing (formatValue gives the error text, '')
const PENDING = '';

// A cell may be absolute ($B$2, $B2, B$2): $ only matters when a template DB copies a formula to another row
const TOKEN = /(\d+(?:\.\d+)?|\.\d+)|("[^"]*")|(\$?[A-Za-z]+\$?\d+(?::\$?[A-Za-z]+\$?\d+)?)|(\$?[A-Za-z]+:\$?[A-Za-z]+)|([A-Za-z][A-Za-z0-9]*)(?=\()|(#REF!)|(<=|>=|<>|[-+*/=<>(),])/y;

export const isError = (v: unknown): v is CalcError => typeof v === 'object' && v !== null && !Array.isArray(v) && 'error' in v;
const err = (error: string): CalcError => ({ error });

function cellOf(ref: string): { col: number; row: number } {
    const m = ref.replace(/\$/g, '').match(/^([A-Za-z]+)(\d+)$/)!;
    return { col: colOf(m[1]), row: Number(m[2]) };
}

/** A column's number: A = 0 */
function colOf(letters: string): number {
    let col = 0;
    for (const ch of letters.replace(/\$/g, '').toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
    return col - 1;
}

function tokenize(src: string): string[] | null {
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < src.length) {
        const m = TOKEN.exec(src);
        if (!m) return null;
        tokens.push(m[0]);
    }
    return tokens;
}

/** The formula as a tree; null when it cannot be read */
export function parseFormula(src: string): Node | null {
    if (!src || /\s/.test(src)) return null;
    const tokens = tokenize(src);
    if (!tokens) return null;
    let at = 0;
    const peek = () => tokens[at];
    const take = () => tokens[at++];

    function comparison(): Node | null {
        let a = additive();
        while (a && ['=', '<>', '<', '>', '<=', '>='].includes(peek())) {
            const op = take();
            const b = additive();
            if (!b) return null;
            a = { t: 'bin', op, a, b };
        }
        return a;
    }
    function additive(): Node | null {
        let a = term();
        while (a && (peek() === '+' || peek() === '-')) {
            const op = take();
            const b = term();
            if (!b) return null;
            a = { t: 'bin', op, a, b };
        }
        return a;
    }
    function term(): Node | null {
        let a = unary();
        while (a && (peek() === '*' || peek() === '/')) {
            const op = take();
            const b = unary();
            if (!b) return null;
            a = { t: 'bin', op, a, b };
        }
        return a;
    }
    function unary(): Node | null {
        if (peek() === '-') {
            take();
            const a = unary();
            return a && { t: 'neg', a };
        }
        if (peek() === '+') {
            take();
            return unary();
        }
        return primary();
    }
    function primary(): Node | null {
        const tok = take();
        if (tok === undefined) return null;
        if (tok === '(') {
            const a = comparison();
            return a && take() === ')' ? a : null;
        }
        if (/^(\d|\.)/.test(tok)) return { t: 'num', v: Number(tok) };
        if (tok.startsWith('"')) return { t: 'str', v: tok.slice(1, -1) };
        // A reference to a deleted row, as Excel writes it
        if (tok === '#REF!') return { t: 'err', e: tok };
        // A whole column (D:D, B:D): every row, counted when the formula is calculated (see evaluateFormula)
        if (/^\$?[A-Za-z]+:\$?[A-Za-z]+$/.test(tok)) {
            const [p, q] = tok.split(':').map(colOf);
            return { t: 'range', c1: Math.min(p, q), r1: 1, c2: Math.max(p, q), r2: Infinity };
        }
        if (/^\$?[A-Za-z]+\$?\d+:/.test(tok)) {
            const [p, q] = tok.split(':').map(cellOf);
            return { t: 'range', c1: Math.min(p.col, q.col), r1: Math.min(p.row, q.row), c2: Math.max(p.col, q.col), r2: Math.max(p.row, q.row) };
        }
        if (/^\$?[A-Za-z]+\$?\d+$/.test(tok) && peek() !== '(') return { t: 'ref', ...cellOf(tok) };
        if (/^[A-Za-z]/.test(tok) && peek() === '(') {
            take();
            const args: Node[] = [];
            if (peek() === ')') take();
            else {
                for (;;) {
                    const a = comparison();
                    if (!a) return null;
                    args.push(a);
                    const next = take();
                    if (next === ')') break;
                    if (next !== ',') return null;
                }
            }
            return { t: 'fn', name: tok.toUpperCase(), args };
        }
        return null;
    }

    const tree = comparison();
    return tree && at === tokens.length ? tree : null;
}

/**
 * The formula with the rows of its cell references and ranges rewritten (text in "…" and whole columns D:D are left
 * alone; $ stays where it is). `rewrite` gets the two rows as written (the same row twice for a single cell) and which
 * of them are absolute ($), and returns the new ones, or null when the cells are gone: the reference is then written
 * #REF!, as in Excel.
 */
export function rewriteRows(
    src: string,
    rewrite: (r1: number, r2: number, single: boolean, absolute: [boolean, boolean]) => [number, number] | null,
    keepRemote = false
): string {
    // `keepRemote`: the ranges an XLOOKUP reads in another document are left as they are (rows of this document moved)
    const remote = keepRemote ? remoteRangeSpans(src) : [];
    return src.replace(/("[^"]*")|(\$?[A-Za-z]+)(\$?)(\d+)(?::(\$?[A-Za-z]+)(\$?)(\d+))?/g, (m, str, c1, d1, r1, c2, d2, r2, at: number) => {
        if (str || remote.some(([a, b]) => at >= a && at < b)) return m;
        const single = c2 === undefined;
        const out = rewrite(Number(r1), single ? Number(r1) : Number(r2), single, [!!d1, single ? !!d1 : !!d2]);
        if (!out) return '#REF!';
        return single ? `${c1}${d1}${out[0]}` : `${c1}${d1}${out[0]}:${c2}${d2}${out[1]}`;
    });
}

/** Where the formula writes the two ranges of each XLOOKUP that looks in a document at a URL */
function remoteRangeSpans(src: string): [number, number][] {
    const spans: [number, number][] = [];
    const call = /"[^"]*"|XLOOKUP\(/gi;
    let m: RegExpExecArray | null;
    while ((m = call.exec(src))) {
        if (m[0].startsWith('"')) continue;
        const args: [number, number][] = [];
        let from = call.lastIndex;
        let depth = 0;
        let i = from;
        for (; i < src.length; i++) {
            const ch = src[i];
            if (ch === '"') {
                const close = src.indexOf('"', i + 1);
                i = close < 0 ? src.length : close;
            } else if (ch === '(') depth++;
            else if (ch === ')') {
                if (depth === 0) break;
                depth--;
            } else if (ch === ',' && depth === 0) {
                args.push([from, i]);
                from = i + 1;
            }
        }
        args.push([from, i]);
        if (args.length === 5 && src.slice(args[1][0], args[1][1]).startsWith('"')) spans.push(args[3], args[4]);
    }
    return spans;
}

/** An error message for a formula that cannot be used, or null */
export function validateFormula(src: string): string | null {
    if (/\s/.test(src)) return 'A formula cannot contain spaces.';
    if (/[{}|]/.test(src)) return 'A formula cannot contain { } or |.';
    return parseFormula(src) ? null : 'Check the formula.';
}

/** A value used in arithmetic: an empty cell is 0, TRUE is 1, a number written as text is that number */
function toNumber(v: CalcValue): number | CalcError {
    if (isError(v)) return v;
    if (v === null) return 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number') return v;
    const n = textNumber(v);
    return n === null ? err('#VALUE!') : n;
}

/** The number a text holds (1,000 / -2.5), or null */
export function textNumber(text: string): number | null {
    const t = text.trim().replace(/,/g, '');
    return /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : null;
}

function round(x: number, digits: number, mode: 'near' | 'up' | 'down'): number {
    const f = 10 ** Math.trunc(digits);
    // The product is cleaned first, so 1.005 * 100 is 100.5, not 100.49999999999999
    const scaled = Number((Math.abs(x) * f).toPrecision(15));
    const r = mode === 'near' ? Math.round(scaled) : mode === 'up' ? Math.ceil(scaled) : Math.floor(scaled);
    return (Math.sign(x) * r) / f;
}

/**
 * `rows`: how many rows the cells have (a table's lines, a template DB's pages), for whole columns (D:D).
 * `remote`: the tables of the documents XLOOKUP names by URL; without it such an XLOOKUP is #REF!.
 */
export function evaluateFormula(src: string, read: CellReader, rows = 0, remote?: RemoteTables): CalcValue {
    const tree = parseFormula(src);
    if (!tree) return err('#ERROR!');
    const reader: Reader = Object.assign((col: number, row: number) => read(col, row), { remote });
    return evaluate(withRows(tree, rows), reader);
}

/** An XLOOKUP that looks in a document at a URL: XLOOKUP(value,"URL",table,range,range) */
function isRemoteLookup(node: Node): node is { t: 'fn'; name: string; args: Node[] } {
    return node.t === 'fn' && node.name === 'XLOOKUP' && node.args.length === 5 && node.args[1].t === 'str';
}

/** The tree with each whole column ending at the last row (a range in another document ends at that document's last row) */
function withRows(node: Node, rows: number): Node {
    if (node.t === 'range') return node.r2 === Infinity ? { ...node, r2: rows } : node;
    if (node.t === 'neg') return { ...node, a: withRows(node.a, rows) };
    if (node.t === 'bin') return { ...node, a: withRows(node.a, rows), b: withRows(node.b, rows) };
    if (node.t === 'fn') return { ...node, args: node.args.map((a, i) => (isRemoteLookup(node) && i >= 3 ? a : withRows(a, rows))) };
    return node;
}

/** The documents a formula looks in by URL, with the table and the ranges it reads there */
export function remoteLookups(src: string): { url: string; table: number | null; ranges: { c1: number; r1: number; c2: number; r2: number }[] }[] {
    const out: ReturnType<typeof remoteLookups> = [];
    const walk = (node: Node | null) => {
        if (!node) return;
        if (node.t === 'neg') walk(node.a);
        else if (node.t === 'bin') {
            walk(node.a);
            walk(node.b);
        } else if (node.t === 'fn') {
            if (isRemoteLookup(node)) {
                const [, url, table, look, take] = node.args;
                const ranges = [look, take].flatMap((n) => (n.t === 'range' ? [{ c1: n.c1, r1: n.r1, c2: n.c2, r2: n.r2 }] : n.t === 'ref' ? [{ c1: n.col, r1: n.row, c2: n.col, r2: n.row }] : []));
                out.push({ url: (url as { v: string }).v, table: table.t === 'num' ? table.v : null, ranges });
            }
            node.args.forEach(walk);
        }
    };
    walk(parseFormula(src));
    return out;
}

function evaluate(node: Node, read: CellReader): CalcValue {
    switch (node.t) {
        case 'num':
            return node.v;
        case 'str':
            return node.v;
        case 'ref':
            return read(node.col, node.row);
        case 'range':
            // A range is used only inside a function
            return err('#VALUE!');
        case 'neg': {
            const a = toNumber(evaluate(node.a, read));
            return isError(a) ? a : -a;
        }
        case 'bin':
            return binary(node.op, evaluate(node.a, read), evaluate(node.b, read));
        case 'fn':
            return call(node.name, node.args, read);
        case 'err':
            return err(node.e);
    }
}

function binary(op: string, a: CalcValue, b: CalcValue): CalcValue {
    if (isError(a)) return a;
    if (isError(b)) return b;
    if (['+', '-', '*', '/'].includes(op)) {
        const x = toNumber(a);
        const y = toNumber(b);
        if (isError(x)) return x;
        if (isError(y)) return y;
        if (op === '+') return x + y;
        if (op === '-') return x - y;
        if (op === '*') return x * y;
        return y === 0 ? err('#DIV/0!') : x / y;
    }
    const c = compare(a, b);
    if (op === '=') return c === 0;
    if (op === '<>') return c !== 0;
    if (op === '<') return c < 0;
    if (op === '>') return c > 0;
    if (op === '<=') return c <= 0;
    return c >= 0;
}

/** As Excel: numbers < texts < TRUE / FALSE; texts ignore case; an empty cell is 0 or "" */
function compare(a: CalcValue, b: CalcValue): number {
    const rank = (v: CalcValue) => (typeof v === 'boolean' ? 2 : typeof v === 'string' ? 1 : 0);
    if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
    if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (typeof a === 'string') {
        const x = a.toLowerCase();
        const y = (b as string).toLowerCase();
        return x < y ? -1 : x > y ? 1 : 0;
    }
    return Number(a) - Number(b);
}

/** The numbers of the arguments: a range gives its number cells only; a value given directly counts as a number */
function numbers(args: Node[], read: CellReader): number[] | CalcError {
    const out: number[] = [];
    for (const a of args) {
        if (a.t === 'range') {
            for (let r = a.r1; r <= a.r2; r++) {
                for (let c = a.c1; c <= a.c2; c++) {
                    const v = read(c, r);
                    if (isError(v)) return v;
                    if (typeof v === 'number') out.push(v);
                }
            }
        } else {
            const v = evaluate(a, read);
            if (isError(v)) return v;
            if (typeof v === 'string' && a.t === 'ref') continue;
            const n = toNumber(v);
            if (isError(n)) return n;
            if (v === null && a.t === 'ref') continue;
            out.push(n);
        }
    }
    return out;
}

function call(name: string, args: Node[], read: CellReader): CalcValue {
    const arg = (i: number): CalcValue => (args[i] ? evaluate(args[i], read) : null);
    const num = (i: number) => toNumber(arg(i));
    switch (name) {
        case 'SUM':
        case 'AVERAGE':
        case 'MAX':
        case 'MIN':
        case 'COUNT': {
            if (name !== 'COUNT' && !args.length) return err('#VALUE!');
            if (name === 'COUNT') return countNumbers(args, read);
            const ns = numbers(args, read);
            if (isError(ns)) return ns;
            if (name === 'SUM') return ns.reduce((s, n) => s + n, 0);
            if (name === 'AVERAGE') return ns.length ? ns.reduce((s, n) => s + n, 0) / ns.length : err('#DIV/0!');
            if (!ns.length) return 0;
            return name === 'MAX' ? Math.max(...ns) : Math.min(...ns);
        }
        case 'ROUND':
        case 'ROUNDUP':
        case 'ROUNDDOWN': {
            if (args.length < 1 || args.length > 2) return err('#VALUE!');
            const x = num(0);
            const d = num(1);
            if (isError(x)) return x;
            if (isError(d)) return d;
            return round(x, d, name === 'ROUND' ? 'near' : name === 'ROUNDUP' ? 'up' : 'down');
        }
        case 'ABS': {
            if (args.length !== 1) return err('#VALUE!');
            const x = num(0);
            return isError(x) ? x : Math.abs(x);
        }
        case 'IF': {
            if (args.length < 2 || args.length > 3) return err('#VALUE!');
            const cond = num(0);
            if (isError(cond)) return cond;
            if (cond !== 0) return arg(1) ?? 0;
            return args.length === 3 ? arg(2) ?? 0 : false;
        }
        case 'XLOOKUP':
            return xlookup(args, read as Reader);
        default:
            return err('#NAME?');
    }
}

/** The cells of a range of one row or one column (a single cell is one); #VALUE! for anything else */
function vector(node: Node, get: CellReader, rows: number): CalcValue[] | CalcError {
    if (node.t === 'ref') return [get(node.col, node.row)];
    if (node.t !== 'range') return err('#VALUE!');
    const r2 = node.r2 === Infinity ? rows : node.r2;
    if (node.c1 !== node.c2 && node.r1 !== r2) return err('#VALUE!');
    const out: CalcValue[] = [];
    for (let r = node.r1; r <= r2; r++) for (let c = node.c1; c <= node.c2; c++) out.push(get(c, r));
    return out;
}

/**
 * XLOOKUP(value,range,range) in the formula's own cells, or XLOOKUP(value,"URL",table,range,range) in a table of another
 * document: the cell of the second range at the place of the first exact match in the first (text ignores case, as in Excel).
 * #N/A when nothing matches, #VALUE! when the ranges differ in size, #REF! when the document cannot be read.
 */
function xlookup(args: Node[], read: Reader): CalcValue {
    if (args.length !== 3 && args.length !== 5) return err('#VALUE!');
    const key = evaluate(args[0], read);
    if (isError(key)) return key;
    let look: CalcValue[] | CalcError;
    let take: CalcValue[] | CalcError;
    if (args.length === 3) {
        look = vector(args[1], read, 0);
        take = vector(args[2], read, 0);
    } else {
        if (args[1].t !== 'str') return err('#VALUE!');
        const table = toNumber(evaluate(args[2], read));
        if (isError(table)) return table;
        if (!Number.isInteger(table) || table < 1) return err('#VALUE!');
        const cells = read.remote?.(args[1].v, table);
        if (cells === undefined && read.remote) return err(PENDING);
        if (!cells) return err('#REF!');
        const get: CellReader = (col, row) => cells[row - 1]?.[col] ?? null;
        look = vector(args[3], get, cells.length);
        take = vector(args[4], get, cells.length);
    }
    if (isError(look)) return look;
    if (isError(take)) return take;
    if (look.length !== take.length) return err('#VALUE!');
    const at = look.findIndex((v) => !isError(v) && compare(v, key) === 0);
    if (at < 0) return err('#N/A');
    return take[at] ?? 0;
}

/** COUNT: the number cells of ranges and references, and the arguments that are numbers */
function countNumbers(args: Node[], read: CellReader): CalcValue {
    let n = 0;
    for (const a of args) {
        if (a.t === 'range') {
            for (let r = a.r1; r <= a.r2; r++) for (let c = a.c1; c <= a.c2; c++) if (typeof read(c, r) === 'number') n++;
        } else {
            const v = evaluate(a, read);
            if (typeof v === 'number' || (a.t !== 'ref' && typeof v === 'string' && textNumber(v) !== null) || (a.t !== 'ref' && typeof v === 'boolean')) n++;
        }
    }
    return n;
}

/** A value as it is shown: numbers with thousands separators, without the computer's rounding noise */
export function formatValue(v: CalcValue): string {
    if (isError(v)) return v.error;
    if (v === null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'string') return v;
    if (!Number.isFinite(v)) return '#NUM!';
    const clean = Number(v.toPrecision(15));
    const text = String(clean);
    if (/e/i.test(text)) return text;
    const [int, frac] = text.split('.');
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return frac ? `${grouped}.${frac}` : grouped;
}
