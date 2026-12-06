<script lang="ts">
    // The dialog of a skill button ({{MarkdownAIskill:name="prompt"}}): the log of the run on top (progress as it happens, then
    // the result), the prompt below. The Skill runs as soon as the dialog opens; Run again runs it with the prompt as edited.
    // Apply hands the result over (see VerifyView.applySkill); nothing is changed before that.
    import { onDestroy, onMount, tick } from 'svelte';
    import type { SkillRunResult } from './skill-vars';

    let {
        skill,
        variable,
        prompt: initialPrompt,
        run,
        apply,
        onclose
    }: {
        skill: string;
        variable: string | null;
        prompt: string;
        run: (prompt: string, signal: AbortSignal) => Promise<Response>;
        apply: (result: SkillRunResult) => Promise<void>;
        onclose: () => void;
    } = $props();

    type Entry = { kind: 'status' | 'text' | 'error' | 'run'; text: string };

    // svelte-ignore state_referenced_locally
    let prompt = $state(initialPrompt);
    let log = $state<Entry[]>([]);
    let running = $state(false);
    let applying = $state(false);
    let result = $state<SkillRunResult | null>(null);
    let logEl: HTMLDivElement;
    let controller: AbortController | null = null;

    onMount(() => start());
    onDestroy(() => controller?.abort());

    async function add(kind: Entry['kind'], text: string) {
        const last = log[log.length - 1];
        // AI text arrives in pieces: they make one entry
        if (kind === 'text' && last?.kind === 'text') last.text += text;
        else log.push({ kind, text });
        await tick();
        if (logEl) logEl.scrollTop = logEl.scrollHeight;
    }

    async function start() {
        const text = prompt.trim();
        if (!text || running) return;
        controller?.abort();
        controller = new AbortController();
        const signal = controller.signal;
        running = true;
        result = null;
        await add('run', `Run: ${text}`);
        try {
            const res = await run(text, signal);
            if (!res.ok || !res.body) {
                const out = await res.json().catch(() => ({}));
                await add('error', out.error || 'Could not run the Skill.');
                return;
            }
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let pending = '';
            const line = async (raw: string) => {
                if (!raw.trim()) return;
                let event: any;
                try {
                    event = JSON.parse(raw);
                } catch {
                    return;
                }
                if (event.type === 'status') await add('status', event.text);
                else if (event.type === 'text') await add('text', event.text);
                else if (event.type === 'error') await add('error', event.error);
                else if (event.type === 'result') {
                    result = { markdown: event.markdown ?? null, value: event.value ?? null, token: event.token, version: event.version };
                    await add('status', 'Done. Press Apply to use the result.');
                }
            };
            while (true) {
                const { value, done } = await reader.read();
                pending += decoder.decode(value, { stream: !done });
                let at: number;
                while ((at = pending.indexOf('\n')) >= 0) {
                    await line(pending.slice(0, at));
                    pending = pending.slice(at + 1);
                }
                if (done) break;
            }
            await line(pending);
            if (!result && !signal.aborted && log[log.length - 1]?.kind !== 'error') await add('error', 'The Skill stopped without a result. Change the prompt and run it again.');
        } catch (err) {
            if (!signal.aborted) await add('error', err instanceof Error ? err.message : 'Could not run the Skill.');
        } finally {
            if (controller?.signal === signal) running = false;
        }
    }

    async function doApply() {
        if (!result || running || applying) return;
        applying = true;
        try {
            await apply(result);
        } catch (err) {
            await add('error', err instanceof Error ? err.message : 'Could not apply the result.');
        } finally {
            applying = false;
        }
    }

    function close() {
        controller?.abort();
        onclose();
    }

    function keydown(e: KeyboardEvent) {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            start();
        }
    }
</script>

<div class="skill-overlay" role="presentation">
    <div class="skill-dialog" role="dialog" aria-modal="true" aria-label={`Skill: ${skill}`}>
        <div class="skill-title">
            <span>▶ {variable ? `${variable} = ` : ''}{skill}</span>
            {#if running}<span class="skill-running">Running…</span>{/if}
        </div>
        <div class="skill-log" bind:this={logEl} aria-live="polite">
            {#each log as entry, i (i)}
                <div class="skill-entry skill-{entry.kind}">{entry.text}</div>
            {/each}
            {#if result}
                {#if result.markdown !== null}
                    <details class="skill-result" open={variable === null}>
                        <summary>Updated document ({result.markdown.length.toLocaleString('en-US')} characters)</summary>
                        <pre>{result.markdown}</pre>
                    </details>
                {/if}
                {#if variable && result.value !== null}
                    <details class="skill-result" open>
                        <summary>Value for {variable}</summary>
                        <pre>{result.value}</pre>
                    </details>
                {/if}
            {/if}
        </div>
        <textarea class="skill-prompt" rows="3" bind:value={prompt} onkeydown={keydown} placeholder="Prompt" aria-label="Prompt"></textarea>
        <div class="skill-actions">
            <button type="button" onclick={close}>Close</button>
            <button type="button" onclick={start} disabled={running || !prompt.trim()}>Run again</button>
            <button type="button" class="skill-apply" onclick={doApply} disabled={!result || running || applying}>{applying ? 'Applying…' : 'Apply'}</button>
        </div>
    </div>
</div>

<style>
    .skill-overlay {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(0, 0, 0, 0.45);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
    }
    .skill-dialog {
        background: #fff;
        color: #111;
        border-radius: 12px;
        padding: 16px;
        width: min(760px, 100%);
        max-height: calc(100vh - 32px);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .skill-title {
        display: flex;
        justify-content: space-between;
        font-weight: 600;
    }
    .skill-running {
        font-weight: 400;
        color: #666;
    }
    .skill-log {
        flex: 1;
        min-height: 200px;
        max-height: 55vh;
        overflow: auto;
        border: 1px solid #ddd;
        border-radius: 8px;
        padding: 8px 10px;
        background: #fafafa;
        font-size: 13px;
        line-height: 1.5;
    }
    .skill-entry {
        white-space: pre-wrap;
        word-break: break-word;
        margin: 2px 0;
    }
    .skill-run {
        font-weight: 600;
        margin-top: 8px;
    }
    .skill-status {
        color: #555;
    }
    .skill-error {
        color: #b00020;
    }
    .skill-result {
        margin-top: 8px;
    }
    .skill-result pre {
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 30vh;
        overflow: auto;
        background: #fff;
        border: 1px solid #e5e5e5;
        border-radius: 6px;
        padding: 8px;
        font-size: 12px;
    }
    .skill-prompt {
        width: 100%;
        box-sizing: border-box;
        border: 1px solid #bbb;
        border-radius: 8px;
        padding: 8px;
        font: inherit;
        resize: vertical;
    }
    .skill-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
    }
    .skill-actions button {
        padding: 6px 14px;
        border: 1px solid #888;
        border-radius: 6px;
        background: #f3f3f3;
        color: #222;
        cursor: pointer;
    }
    .skill-actions button:disabled {
        opacity: 0.5;
        cursor: default;
    }
    .skill-actions .skill-apply {
        background: #2563eb;
        border-color: #2563eb;
        color: #fff;
    }
</style>
