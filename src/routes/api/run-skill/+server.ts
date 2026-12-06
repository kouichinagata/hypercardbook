import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { resolveTextAi } from '$lib/server/ai-text';
import { runSkillForButton, skillEventStream } from '$lib/server/skill-run';
import { effectivePlanFromUser, isProPlan } from '$lib/plan';

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PROMPT_MAX = 8000;
const MARKDOWN_MAX = 2_000_000;

// POST /api/run-skill { skill, prompt, variable, markdown }: a skill button ({{MarkdownAIskill:name="prompt"}}) in the workspace,
// where the Markdown on screen is the owner's and is saved by the editor. Streams SkillEvent lines (NDJSON); the dialog's
// Apply puts the result into the Markdown on screen. A shared Card or Book runs its buttons through /hypercard/[id]/sign.
export const POST: RequestHandler = async ({ request, locals }) => {
    const session = locals.session;
    if (!session) return json({ error: 'Log in to use this button.' }, { status: 401 });
    const { skill, prompt, variable, markdown } = await request.json().catch(() => ({}));
    if (
        typeof skill !== 'string' || !SKILL_NAME.test(skill) ||
        typeof prompt !== 'string' || !prompt.trim() || prompt.length > PROMPT_MAX ||
        (variable !== null && variable !== undefined && (typeof variable !== 'string' || !VARIABLE.test(variable))) ||
        typeof markdown !== 'string' || markdown.length > MARKDOWN_MAX
    ) {
        return json({ error: 'Invalid request.' }, { status: 400 });
    }
    let ai;
    try {
        ai = resolveTextAi(request);
    } catch (err: any) {
        return json({ error: err.message }, { status: 500 });
    }
    const pro = isProPlan(effectivePlanFromUser(session.user));
    return skillEventStream(async (emit) => {
        const result = await runSkillForButton({
            supabase: locals.supabase,
            userId: session.user.id,
            pro,
            ai,
            name: skill,
            prompt: prompt.trim(),
            variable: variable || null,
            markdown,
            emit,
            signal: request.signal
        });
        if (result) emit({ type: 'result', ...result });
    });
};
