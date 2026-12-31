// HyperAIShell (hsh) API: an author publishes their own hsh server (ahsh, through their own tunnel) for others to use
// from the author's Cards. The author saves the server URL and the API key made by `aapikey` in Settings. Only the
// SHA-256 of the key is kept, encrypted, in the author's app_metadata (the user cannot write it).
// When anyone opens the author's Card, the page gets a ticket signed with it, never the key: the browser then calls the
// author's server directly, and ahsh checks the ticket. HyperCardBook is involved only while the page is rendered.
import { createHash, createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptSecret, encryptSecret } from './secret-crypto.ts';

export const TICKET_SECONDS = 60 * 60;

type Stored = { url: string; hash: string };
export type HyperAiShellPage = { url: string; ticket: string };

const context = (userId: string) => `hyperaishell:${userId}`;

/** https://host[:port][/path] without a trailing slash, or null. http is accepted for a server on this machine only. */
export function normalizeServerUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 500) return null;
    let u: URL;
    try {
        u = new URL(value.trim());
    } catch {
        return null;
    }
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

export function keyHash(key: string): string {
    return createHash('sha256').update(key).digest('hex');
}

/** t1.{base64url JSON {exp, card}}.{base64url HMAC-SHA256 keyed with the key's SHA-256 (hex)}: what ahsh checks */
export function makeTicket(hash: string, card: string, now = Date.now(), seconds = TICKET_SECONDS): string {
    const body = Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + seconds, card })).toString('base64url');
    return `t1.${body}.${createHmac('sha256', hash).update(body).digest('base64url')}`;
}

export function sealSettings(userId: string, url: string, key: string, secret: string): Stored {
    return { url, hash: encryptSecret(keyHash(key), context(userId), secret) };
}

function openSettings(userId: string, stored: unknown, secret: string): { url: string; hash: string } | null {
    const s = stored as Partial<Stored> | null | undefined;
    if (!s || typeof s.url !== 'string' || typeof s.hash !== 'string') return null;
    try {
        return { url: s.url, hash: decryptSecret(s.hash, context(userId), secret) };
    } catch {
        return null;
    }
}

/** What a Card page of `ownerId` gets (`secret`: SECRET_DB_KEY): the owner's server URL and a fresh ticket, or null when none is set */
export async function hyperAiShellForPage(admin: () => SupabaseClient, ownerId: string, cardId: string, secret: string | undefined): Promise<HyperAiShellPage | null> {
    if (!secret || !/^[0-9a-f-]{36}$/i.test(ownerId)) return null;
    const { data, error } = await admin().auth.admin.getUserById(ownerId);
    if (error || !data.user) return null;
    const settings = openSettings(ownerId, data.user.app_metadata?.hyperaishell, secret);
    return settings ? { url: settings.url, ticket: makeTicket(settings.hash, cardId) } : null;
}
