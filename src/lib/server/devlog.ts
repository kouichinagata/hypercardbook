import { env } from '$env/dynamic/private';
import { adminClient } from '$lib/server/signatures';
import type { DevlogText } from '$lib/server/devlog-check';

const MAX_ENTRIES = 50;
// Rewriting an entry sooner than this is the same conversation, not a new occurrence
const SAME_OCCURRENCE = 3_600_000;

export type DevlogEntry = DevlogText & { id: string; times: number; updated_at: string };
export const devlogEnabled = () => env.DEVLOG_ENABLED === 'on';

/** The user's own entries, newest first. Never breaks a chat: without them the AI works as before. */
export async function loadDevlog(userId: string): Promise<DevlogEntry[]> {
	try {
		const { data, error } = await adminClient().from('devlog')
			.select('id, feature, problem, cause, solution, times, updated_at')
			.eq('user_id', userId).order('updated_at', { ascending: false }).limit(MAX_ENTRIES);
		if (error) throw error;
		return data as DevlogEntry[];
	} catch (err) {
		console.error('Failed to load the devlog:', (err as Error).message);
		return [];
	}
}

/** Adds an entry, or rewrites `known` when the same failure came up again. */
export async function saveDevlog(userId: string, text: DevlogText, known?: DevlogEntry): Promise<boolean> {
	try {
		const table = adminClient().from('devlog');
		const again = known && Date.now() - Date.parse(known.updated_at) > SAME_OCCURRENCE;
		const { error } = known
			? await table.update({ ...text, times: known.times + (again ? 1 : 0), updated_at: new Date().toISOString() }).eq('id', known.id).eq('user_id', userId)
			: await table.insert({ ...text, user_id: userId });
		if (error) throw error;
		return true;
	} catch (err) {
		console.error('Failed to save a devlog entry:', (err as Error).message);
		return false;
	}
}
