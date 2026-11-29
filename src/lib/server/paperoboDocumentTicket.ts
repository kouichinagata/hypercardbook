import { createHmac, timingSafeEqual } from 'node:crypto';
const uuid = /^[0-9a-f-]{36}$/i;
export type MiniAppConversation = { scope: string; members: string[] };
export function validMiniAppConversation(value: unknown): value is MiniAppConversation {
    if (!value || typeof value !== 'object') return false;
    const { scope, members } = value as MiniAppConversation;
    return typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope) && Array.isArray(members) &&
        members.length > 0 && members.length <= 100 && members.every(id => typeof id === 'string' && uuid.test(id));
}
export type DocumentTicket = { id: string; selectedBy: string; purpose: 'cover' | 'preview'; expires: number; viewer?: string; conversation?: MiniAppConversation };
const mac = (value: string, secret: string) => createHmac('sha256', secret).update('paperobo-preview-v1:' + value).digest('base64url');
export function signDocumentTicket(value: DocumentTicket, secret: string) {
    if (!secret) throw new Error('Integration is not configured.');
    const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
    return payload + '.' + mac(payload, secret);
}
export function verifyDocumentTicket(token: string, secret: string, purpose: DocumentTicket['purpose'], now = Date.now()): DocumentTicket | null {
    if (!secret || token.length > 8192) return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra) return null;
    const expected = Buffer.from(mac(payload, secret)); const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    try {
        const value = JSON.parse(Buffer.from(payload, 'base64url').toString());
        return typeof value.id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value.id) && typeof value.selectedBy === 'string' && value.purpose === purpose && (value.viewer === undefined || (typeof value.viewer === 'string' && /^[0-9a-f-]{36}$/i.test(value.viewer))) && (value.conversation === undefined || (purpose === 'preview' && validMiniAppConversation(value.conversation) && value.conversation.members.includes(value.viewer))) && Number.isFinite(value.expires) && value.expires > now ? value : null;
    } catch { return null; }
}
