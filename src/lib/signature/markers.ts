// Signature slots in Markdown. Each comes in two versions (my = the owner's, your = the other person's, plain = anyone's):
//   {{MarkdownAIverifyConfirm}} / {{myMarkdownAIverifyConfirm}} / {{your MarkdownAIverifyConfirm}}
//       Signed once: the marker becomes a signed image. When the last one is signed the document is complete and recorded (Verify).
//   {{MarkdownAIverify}} / {{myMarkdownAIverify}} / {{your MarkdownAIverify}}
//       Can be signed again any number of times: the image URL is kept in the marker, {{MarkdownAIverify=https://…/signature.webp}}.
//       It never counts toward completion.
// Each may also be written MarkdownUI… ({{your MarkdownUIverifyConfirm}}): the same slot, of the other family (see
// MarkerFamily in fields.ts). Its signed and stamped images say so too: ![MarkdownUIverify:my](…).
import { scanCalcMarkers, scanFields, type MarkerFamily } from './fields.ts';
export type SignKind = 'any' | 'my' | 'your';

const MARKER = /\{\{\s*((?:my|your\s*)?Markdown(AI|UI)verifyConfirm)\s*\}\}/g;
const CHANGEABLE = /\{\{\s*((?:my|your\s*)?Markdown(AI|UI)verify)(?:\s*=\s*(https?:\/\/[^\s{}()]+))?\s*\}\}/g;
// Fenced code blocks and inline code are never slots
const CODE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g;

function kindOf(name: string): SignKind {
    if (name.startsWith('my')) return 'my';
    if (name.startsWith('your')) return 'your';
    return 'any';
}

/** Replace each unsigned Confirm slot (numbered in order of appearance) with the text returned by `render`. */
export function replaceSignMarkers(markdown: string, render: (slot: number, kind: SignKind, raw: string, family: MarkerFamily) => string): string {
    let slot = 0;
    return markdown
        .split(CODE)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(MARKER, (raw, name: string, family: MarkerFamily) => render(slot++, kindOf(name), raw, family))))
        .join('');
}

// A signed slot is a plain Markdown image: ![MarkdownAIverify:my](https://…/signature.webp) (MarkdownUIverify for a MarkdownUI slot)
const SIGNED = /!\[Markdown(?:AI|UI)verify:(?:my|your|any)\]\((https?:\/\/[^\s()]+)\)/g;

export function signedImageMarkdown(kind: SignKind, url: string, family: MarkerFamily = 'AI'): string {
    return `![Markdown${family}verify:${kind}](${url})`;
}

/** Replace each signed slot with the text returned by `render(url)`. */
export function replaceSignedImages(markdown: string, render: (url: string) => string): string {
    return markdown
        .split(CODE)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(SIGNED, (_m, url: string) => render(url))))
        .join('');
}

/** The document is complete when it has Confirm signatures and no unsigned Confirm slot is left. */
export const isComplete = (markdown: string) => signSlotKinds(markdown).length === 0 && replaceSignedImages(markdown, () => '\0').includes('\0');

/** Kinds of the unsigned Confirm slots in order of appearance */
export function signSlotKinds(markdown: string): SignKind[] {
    const kinds: SignKind[] = [];
    replaceSignMarkers(markdown, (_slot, kind) => (kinds.push(kind), ''));
    return kinds;
}

export function hasSignMarkers(markdown: string): boolean {
    return signSlotKinds(markdown).length > 0;
}

/** Replace the `slot`-th unsigned marker with a signed image link; null when the slot does not exist or is not `kind`. */
export function signSlotInMarkdown(markdown: string, slot: number, kind: SignKind, url: string): string | null {
    let done = false;
    const next = replaceSignMarkers(markdown, (n, k, raw, family) => {
        if (n !== slot || k !== kind) return raw;
        done = true;
        return signedImageMarkdown(kind, url, family);
    });
    return done ? next : null;
}

/** Guests (no login) may sign `your` and `any` slots, never `my` */
export function guestMaySign(kind: SignKind): boolean {
    return kind !== 'my';
}

// A stamp pressed before the signature (stamp + sign mode) is a plain Markdown image placed just before its slot's marker:
//   ![MarkdownAIverify:stamp](https://…/stamp.webp) {{MarkdownAIverifyConfirm}}
// It is not a signed slot: the slot stays open until it is signed (or, in stamp-only mode, it is stamped as a whole).
const STAMPED = /!\[Markdown(?:AI|UI)verify:stamp\]\((https?:\/\/[^\s()]+)\)/g;

export function stampImageMarkdown(url: string, family: MarkerFamily = 'AI'): string {
    return `![Markdown${family}verify:stamp](${url})`;
}

/** Replace each stamp image with the text returned by `render(url)`. */
export function replaceStampImages(markdown: string, render: (url: string) => string): string {
    return markdown
        .split(CODE)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(STAMPED, (_m, url: string) => render(url))))
        .join('');
}

/** Insert a stamp image (after the stamps already there) just before the `slot`-th unsigned marker; null when the slot does not exist. */
export function stampSlotInMarkdown(markdown: string, slot: number, url: string): string | null {
    let done = false;
    const next = replaceSignMarkers(markdown, (n, _kind, raw, family) => {
        if (n !== slot) return raw;
        done = true;
        return `${stampImageMarkdown(url, family)} ${raw}`;
    });
    return done ? next : null;
}

const ANY_IMAGE = /!\[Markdown(?:AI|UI)verify:(?:my|your|any|stamp)\]\((https?:\/\/[^\s()]+)\)/g;

/** URLs of every signed or stamped image, in order of appearance */
export function signatureImageUrls(markdown: string): string[] {
    const urls: string[] = [];
    markdown.split(CODE).forEach((part, i) => {
        if (i % 2 === 1) return;
        for (const m of part.matchAll(ANY_IMAGE)) urls.push(m[1]);
    });
    return urls;
}

/** The first unsigned slot that `mayFill` accepts (a stamp goes top to bottom, one slot at a time) */
export function nextStampSlot(markdown: string, mayFill: (kind: SignKind) => boolean): { slot: number; kind: SignKind } | null {
    const kinds = signSlotKinds(markdown);
    const slot = kinds.findIndex(mayFill);
    return slot < 0 ? null : { slot, kind: kinds[slot] };
}

/** Replace each changeable slot (numbered in order of appearance) with the text returned by `render`; `url` is null until it is signed. */
export function replaceChangeableSigns(markdown: string, render: (slot: number, kind: SignKind, url: string | null, raw: string, family: MarkerFamily) => string): string {
    let slot = 0;
    return markdown
        .split(CODE)
        .map((part, i) => (i % 2 === 1 ? part : part.replace(CHANGEABLE, (raw, name: string, family: MarkerFamily, url: string | undefined) => render(slot++, kindOf(name), url ?? null, raw, family))))
        .join('');
}

/** Kinds of the changeable slots in order of appearance */
export function changeableSignKinds(markdown: string): SignKind[] {
    const kinds: SignKind[] = [];
    replaceChangeableSigns(markdown, (_slot, kind) => (kinds.push(kind), ''));
    return kinds;
}

const markerName = (kind: SignKind, family: MarkerFamily) => ({ any: '', my: 'my', your: 'your ' })[kind] + `Markdown${family}verify`;

/** Sign (or sign again) the `slot`-th changeable slot; null when the slot does not exist or is not `kind`. */
export function signChangeableInMarkdown(markdown: string, slot: number, kind: SignKind, url: string): string | null {
    let done = false;
    const next = replaceChangeableSigns(markdown, (n, k, _url, raw, family) => {
        if (n !== slot || k !== kind) return raw;
        done = true;
        return `{{${markerName(kind, family)}=${url}}}`;
    });
    return done ? next : null;
}

/**
 * The families written in the document ({{MarkdownAI…}} / {{MarkdownUI…}}), over its fields, signature slots and signed or
 * stamped images. Both may be mixed in one document. For telling later which server handles a document; nothing depends on it yet.
 */
export function markerFamilies(markdown: string): MarkerFamily[] {
    const found = new Set<MarkerFamily>();
    replaceSignMarkers(markdown, (_s, _k, _raw, family) => (found.add(family), ''));
    replaceChangeableSigns(markdown, (_s, _k, _u, _raw, family) => (found.add(family), ''));
    markdown.split(CODE).forEach((part, i) => {
        if (i % 2 === 1) return;
        for (const m of part.matchAll(/!\[Markdown(AI|UI)verify:(?:my|your|any|stamp)\]\(https?:\/\/[^\s()]+\)/g)) found.add(m[1] as MarkerFamily);
    });
    for (const f of scanFields(markdown)) found.add(f.family);
    for (const c of scanCalcMarkers(markdown)) found.add(c.family);
    return (['AI', 'UI'] as const).filter((f) => found.has(f));
}
