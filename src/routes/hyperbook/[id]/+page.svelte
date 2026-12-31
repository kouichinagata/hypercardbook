<script lang="ts">
    import { isCardMarkdown } from '$lib/play-mode';
    import { onMount } from 'svelte';
    import { hyperAiShellScript, setHyperAiShell } from '$lib/hyperaishell';
    import Book from '$lib/components/Book.svelte';
    import { resolveActivePluginIds } from '$lib/plugins';
    import Card from '$lib/components/Card.svelte';
    import SecretDocument from '$lib/components/SecretDocument.svelte';
    import { parseBookFrontmatter } from '$lib/book-frontmatter';
    import { page } from '$app/state';
    import SignNavigator from '$lib/signature/SignNavigator.svelte';
    import { aiRequestHeaders } from '$lib/ai-model';
    import type { SkillRunResult } from '$lib/signature/skill-vars';
    import { hasFields } from '$lib/signature/fields';
    import { changeableSignKinds, hasSignMarkers } from '$lib/signature/markers';

    let { data } = $props();

    // The author's HyperAIShell server and ticket: htmx and window.hyperAiShell.fetch add it to requests to that server.
    // On first load the page's HTML sets it (hyperAiShellScript below); this sets it when the app moves here
    $effect.pre(() => { setHyperAiShell(data.hyperAiShell); });

    let isCard = $derived(isCardMarkdown(data.markdown) || (!data.markdown.includes('play_mode: book') && !/Page\s*\d+:/i.test(data.markdown) && !/(?:^|\n)\s*\*\*\*\s*(?:\n|$)/.test(data.markdown)));
    let activePluginIds = $derived(resolveActivePluginIds(data.session?.user?.user_metadata));
    
    // Signing and fields work as on the card page: anyone with the link signs your / MarkdownAIverify slots; `my` is the owner's (logged in)
    let markdown = $state(data.markdown);
    $effect(() => { markdown = data.markdown; });
    let version = $state<number | null>(null);
    let isOwner = $state(false);
    const signUrl = `/hypercard/${encodeURIComponent(data.id)}/sign`;

    onMount(async () => {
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
        // New / Delete page buttons are saved on the server too
        editPage: async (action: 'new' | 'delete', page: number) => {
            const res = await fetch(signUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(data.shareTicket ? { 'x-paperobo-share': data.shareTicket } : {}) },
                body: JSON.stringify({ pageAction: action, page })
            });
            const out = await res.json();
            if (!res.ok) throw new Error(out.error || (action === 'new' ? 'Could not add the page.' : 'Could not delete the page.'));
            version = out.version;
            return out.markdown as string;
        }
    };

    async function fillField(index: number, value: string | boolean) {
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

    let currentLanguage = $state('ja');
    let currentIndex = $state(data.initialPageIndex ?? -1);

    onMount(() => {
        const savedLang = localStorage.getItem('reader-lang');
        if (savedLang) {
            currentLanguage = savedLang;
        } else if (data.session?.user?.user_metadata?.language) {
            currentLanguage = data.session.user.user_metadata.language;
        } else {
            const browserLang = navigator.language || 'en';
            currentLanguage = browserLang.startsWith('ja') ? 'ja' :
                              browserLang.startsWith('fr') ? 'fr' :
                              browserLang.startsWith('es') ? 'es' :
                              browserLang.startsWith('zh') ? 'zh' : 'en';
        }
    });
</script>

<!-- Runs before the Card's own scripts (see $lib/hyperaishell) -->
<svelte:head>{@html hyperAiShellScript(data.hyperAiShell)}</svelte:head>

{#if parseBookFrontmatter(data.markdown).secret}
    <SecretDocument {markdown} docRef={data.id} backUrl={data.isEmbed ? '' : data.backUrl} {signer} onMarkdownChange={(next: string) => (markdown = next)} />
{:else if isCard}
    <Card
        markdown={data.markdown} 
        id={data.id} 
        backUrl={data.backUrl} 
        isEmbed={data.isEmbed} 
        activePluginIds={activePluginIds}
    />
{:else}
    <Book {markdown} id={data.id} backUrl={data.isEmbed ? '' : data.backUrl} activePluginIds={activePluginIds} language={currentLanguage} currentUserId={data.currentUserId} bind:currentIndex onMarkdownChange={(next: string) => (markdown = next)} {signer} />
{/if}

{#if !isCard && page.url.searchParams.get('sign') === '1'}
    <SignNavigator />
{/if}
