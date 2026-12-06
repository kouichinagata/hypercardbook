// What a skill button's Skill returned ({{MarkdownAIskill:…}}), and how a `ret = ` button hands its value to the Card's
// JavaScript: MarkdownAI.vars.ret, and a `markdownai:skill` event on the document with { name, value }.
//   document.addEventListener('markdownai:skill', (e) => { if (e.detail.name === 'ret') use(e.detail.value); });
//   _hyperscript: on markdownai:skill(name, value) from document if name is 'ret' … end

/** markdown: the updated full document (null: unchanged). value: for a `ret = ` button. token / version: see skillApplyToken */
export type SkillRunResult = { markdown: string | null; value: string | null; token?: string; version?: number };

/** A JSON text becomes its value (an object, an array, a number …); any other text stays a string */
export function skillValue(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

export function deliverSkillValue(name: string, text: string) {
    const value = skillValue(text);
    const w = window as unknown as { MarkdownAI?: { vars?: Record<string, unknown> } };
    w.MarkdownAI ??= {};
    w.MarkdownAI.vars ??= {};
    w.MarkdownAI.vars[name] = value;
    document.dispatchEvent(new CustomEvent('markdownai:skill', { detail: { name, value } }));
}
