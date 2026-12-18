import { normalizePlayMode } from './play-mode.ts';
export const DOCUMENT_SELECTION_RESULT = 'paperobo:document-selection';
export const CONTENT_KINDS = [
    { kind: 'miniapp', title: 'miniApp' }, { kind: 'robobook', title: 'RoboBook' },
    { kind: 'paperobo', title: 'HyperRobo (AI)' }, { kind: 'scenariobook', title: 'ScenarioBook' }
] as const;
export type SelectionKind = 'card' | 'book' | typeof CONTENT_KINDS[number]['kind'];
export type DocumentSelection = { category: 'card' | 'book' | 'content'; requestId: string; origin: string; limit: number };
export function readDocumentSelection(url: URL, dev = false): DocumentSelection | null {
    const category = url.searchParams.get('paperobo_select');
    const requestId = url.searchParams.get('request_id') || '';
    const origin = url.searchParams.get('paperobo_origin') || '';
    const limit = Number(url.searchParams.get('limit'));
    if (category !== 'card' && category !== 'book' && category !== 'content') return null;
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || !Number.isInteger(limit) || limit < 1 || limit > 4) return null;
    if (origin !== 'https://robo.hypercardbook.org' && origin !== 'https://paperobo.hypercardbook.org' && !(dev && ['http://localhost:5180', 'http://127.0.0.1:5180'].includes(origin))) return null;
    return { category, requestId, origin, limit };
}
export function matchesDocumentSelection(book: { playMode?: string; sourceApp?: string; source_app?: string; isStack?: boolean }, kind: SelectionKind | null): boolean {
    if (!kind || book.isStack || book.playMode === 'stack') return false;
    const source = book.sourceApp || book.source_app;
    const playMode = normalizePlayMode(book.playMode || '');
    const actual = source === 'hypertv' ? 'scenariobook' : ['card','miniapp','robobook','paperobo'].includes(playMode) ? playMode : 'book';
    return actual === kind;
}
export const selectionPublicType = (kind: SelectionKind | null) => kind === 'scenariobook' ? 'hypertv' : kind || 'all';
// The HyperRobo app still names a RoboBook by its old kind, `hyperrobo`: read and send that name at the boundary.
const HYPERROBO_APP_ROBOBOOK_KIND = 'hyperrobo';
export const fromHyperRoboAppKind = (kind: unknown) => kind === HYPERROBO_APP_ROBOBOOK_KIND ? 'robobook' : kind;
export const toHyperRoboAppKind = <T>(kind: T) => kind === 'robobook' ? HYPERROBO_APP_ROBOBOOK_KIND : kind;
