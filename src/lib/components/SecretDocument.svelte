<script lang="ts">
    import { onMount } from 'svelte';
    import { renderSafeMarkdown, secretParts } from '$lib/secret-doc';

    let { markdown, docRef, backUrl = '' }: { markdown: string; docRef: string; backUrl?: string } = $props();
    let parts = $derived(secretParts(markdown));
    let saved = $state<string[]>([]);
    let inputs = $state<Record<string, string>>({});
    let visible = $state<Record<string, boolean>>({});
    let message = $state('');

    async function call(action: string, name?: string, value?: string) {
        const res = await fetch('/api/secrets', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ref: docRef, name, value })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Request failed.');
        return body;
    }
    async function run(task: () => Promise<void>) {
        message = '';
        try { await task(); } catch (err: any) { message = err.message; }
    }
    const save = (name: string) => run(async () => {
        await call('set', name, inputs[name]);
        saved = [...new Set([...saved, name])];
        inputs[name] = ''; visible[name] = false; message = `Saved ${name}.`;
    });
    const toggle = (name: string) => run(async () => {
        if (visible[name]) { visible[name] = false; inputs[name] = ''; return; }
        inputs[name] = (await call('reveal', name)).value;
        visible[name] = true;
    });
    const copy = (name: string) => run(async () => {
        await navigator.clipboard.writeText(visible[name] ? inputs[name] : (await call('reveal', name)).value);
        message = `Copied ${name}.`;
    });
    const remove = (name: string) => run(async () => {
        if (!confirm(`Delete the saved value of ${name}?`)) return;
        await call('delete', name);
        saved = saved.filter((n) => n !== name);
        inputs[name] = ''; visible[name] = false;
    });

    onMount(() => {
        if (!docRef) { message = 'Save this document first.'; return; }
        run(async () => { saved = (await call('list')).names; });
    });
</script>

<div class="secret-doc">
    {#if backUrl}<a href={backUrl}>← Back</a>{/if}
    <p class="note">Secret document: always private. HTML and scripts do not run here.</p>
    {#if message}<p role="status">{message}</p>{/if}
    {#each parts as part}
        {#if 'name' in part}
            <div class="row">
                <code>${part.name}</code>
                <input type={visible[part.name] ? 'text' : 'password'} autocomplete="new-password" aria-label={part.name}
                    placeholder={saved.includes(part.name) ? '********' : 'Not set'} bind:value={inputs[part.name]} />
                <button type="button" disabled={!inputs[part.name]} onclick={() => save(part.name)}>Save</button>
                {#if saved.includes(part.name)}
                    <button type="button" onclick={() => toggle(part.name)}>{visible[part.name] ? 'Hide' : 'Show'}</button>
                    <button type="button" onclick={() => copy(part.name)}>Copy</button>
                    <button type="button" onclick={() => remove(part.name)}>Delete</button>
                {/if}
            </div>
        {:else}
            {@html renderSafeMarkdown(part.text)}
        {/if}
    {/each}
</div>

<style>
    .secret-doc { max-width: 720px; margin: 0 auto; padding: 16px; background: #fff; color: #222; }
    .note { font-size: 0.8rem; color: #666; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
    .row input { flex: 1; min-width: 160px; padding: 6px; }
</style>
