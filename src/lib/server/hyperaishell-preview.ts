import { env } from '$env/dynamic/private';
import { adminClient } from '$lib/server/signatures';
import { hyperAiShellForPage, type HyperAiShellPage } from '$lib/server/hyperaishell';

/**
 * The signed-in author's HyperAIShell server and ticket for the editor previews (home and Workspace), made exactly
 * as for a saved Card page. The pages get it with their data, so it is set before the Card's scripts run, as on a Card page.
 */
export function previewHyperAiShell(userId: string | undefined): Promise<HyperAiShellPage | null> {
    if (!userId) return Promise.resolve(null);
    return hyperAiShellForPage(adminClient, userId, 'preview', env.SECRET_DB_KEY).catch(() => null);
}
