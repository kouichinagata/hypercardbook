<script lang="ts">
    import Card from '$lib/components/Card.svelte';
    import SecretDocument from '$lib/components/SecretDocument.svelte';
    import { parseBookFrontmatter } from '$lib/book-frontmatter';
    import { resolveActivePluginIds } from '$lib/plugins';
    import { onMount } from 'svelte';
    import { hyperAiShellScript, setHyperAiShell } from '$lib/hyperaishell';
    import { page } from '$app/state';
    import SignNavigator from '$lib/signature/SignNavigator.svelte';
    import { aiRequestHeaders } from '$lib/ai-model';
    import type { SkillRunResult } from '$lib/signature/skill-vars';
    import { hasFields, setFieldInMarkdown } from '$lib/signature/fields';
    import { fieldStore, fieldView } from '$lib/hyperbook-db';
    import { changeableSignKinds, hasSignMarkers } from '$lib/signature/markers';

    let { data } = $props();

    // The author's HyperAIShell server and ticket: htmx and window.hyperAiShell.fetch add it to requests to that server.
    // On first load the page's HTML sets it (hyperAiShellScript below); this sets it when the app moves here
    $effect.pre(() => { setHyperAiShell(data.hyperAiShell); });
    let activePluginIds = $derived(resolveActivePluginIds(data.session?.user?.user_metadata));

    // Signing: anyone with the link signs your / MarkdownAIverify slots; `my` is the owner's (logged in)
    let markdown = $state(data.markdown);
    $effect(() => { markdown = data.markdown; });
    let version = $state<number | null>(null);
    let isOwner = $state(false);
    const signUrl = `/hypercard/${encodeURIComponent(data.id)}/sign`;

    onMount(async () => {
        if (data.isSystem) return;
        if (!hasSignMarkers(markdown) && !changeableSignKinds(markdown).length && !hasFields(markdown)) return;
        try {
            const res = await fetch(signUrl);
            if (!res.ok) return;
            const info = await res.json();
            version = info.version;
            isOwner = info.isOwner;
        } catch {}
    });

    const signer = {
        canSign: (kind: string) => version !== null && (kind !== 'my' || isOwner),
        sign: async (slot: number, kind: string, result: { svg: string }) => {
            const res = await fetch(signUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(data.shareTicket ? { 'x-paperobo-share': data.shareTicket } : {}) },
                body: JSON.stringify({ slot, kind, baseVersion: version, ...result })
            });
            const out = await res.json();
            if (!res.ok) throw new Error(out.error || 'sign failed');
            version = out.version;
            return out.markdown as string;
        },
        canFill: () => true,
        // Changeable fields are saved on the server each time they change (this page has no editor to keep them)
        fillChangeable: (index: number, value: string | boolean) => fillField(index, value),
        fill: (index: number, value: string | boolean) => fillField(index, value),
        // A skill button runs the pressing user's own Skill on the server; Apply saves the Markdown it returned
        runSkill: (index: number, prompt: string, signal: AbortSignal) =>
            fetch(signUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...aiRequestHeaders(), ...(data.shareTicket ? { 'x-paperobo-share': data.shareTicket } : {}) },
                body: JSON.stringify({ skill: 'run', index, prompt }),
                signal
            }),
        applySkill: async (result: SkillRunResult) => {
            const res = await fetch(signUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(data.shareTicket ? { 'x-paperobo-share': data.shareTicket } : {}) },
                body: JSON.stringify({ skill: 'apply', markdown: result.markdown, token: result.token, baseVersion: result.version })
            });
            const out = await res.json();
            if (!res.ok) throw new Error(out.error || 'Could not apply the result.');
            version = out.version;
            return out.markdown as string;
        },
    };

    async function fillField(index: number, value: string | boolean) {
        if (data.isSystem) {
            const next = setFieldInMarkdown(fieldView(markdown), index, value);
            if (next === null) throw new Error('That value does not fit the field.');
            return fieldStore(markdown, next) ?? markdown;
        }
        const res = await fetch(signUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(data.shareTicket ? { 'x-paperobo-share': data.shareTicket } : {}) },
            body: JSON.stringify({ field: true, index, value })
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'save failed');
        version = out.version;
        return out.markdown as string;
    }
</script>

<svelte:head>
    <!-- Runs before the Card's own scripts (see $lib/hyperaishell) -->
    {@html hyperAiShellScript(data.hyperAiShell)}
    <!-- Loaded before the Card body so the MiniApp's own scripts can call paperobo.ask() -->
    {#if data.isMiniApp}<script src="/js/paperobo-ask.v1.js"></script>{/if}
</svelte:head>

{#if parseBookFrontmatter(data.markdown).secret}
    <SecretDocument {markdown} docRef={data.id} backUrl={data.isEmbed ? '' : data.backUrl} {signer} onMarkdownChange={(next: string) => (markdown = next)} />
{:else}
<Card
    {markdown}
    id={data.id}
    backUrl={data.backUrl}
    isEmbed={data.isEmbed}
    isMiniApp={data.isMiniApp}
    showNewTab={!data.isEmbed}
    activePluginIds={activePluginIds}
    currentUserId={data.currentUserId}
    onMarkdownChange={(next: string) => (markdown = next)}
    {signer}
/>
{/if}

{#if page.url.searchParams.get('sign') === '1'}
    <SignNavigator />
{/if}
