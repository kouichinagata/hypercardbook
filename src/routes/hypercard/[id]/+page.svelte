<script lang="ts">
    import Card from '$lib/components/Card.svelte';
    import { DEFAULT_ACTIVE_PLUGIN_IDS } from '$lib/plugins';
    import { onMount } from 'svelte';
    import { page } from '$app/state';
    import SignNavigator from '$lib/signature/SignNavigator.svelte';
    import { hasFields } from '$lib/signature/fields';
    import { postFieldImage } from '$lib/image-compress';
    import { changeableSignKinds, hasSignMarkers } from '$lib/signature/markers';

    let { data } = $props();
    let activePluginIds = $derived(data.session?.user?.user_metadata?.active_plugin_ids || DEFAULT_ACTIVE_PLUGIN_IDS);

    // Signing: anyone with the link signs your / MarkdownAIverify slots; `my` is the owner's (logged in)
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
        // {{MarkdownAIimg}} images are kept in the owner's storage through the server
        uploadImage: (file: File) => postFieldImage(signUrl, file, data.shareTicket ? { 'x-paperobo-share': data.shareTicket } : {})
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
</script>

<svelte:head>
    <!-- Loaded before the Card body so the MiniApp's own scripts can call paperobo.ask() -->
    {#if data.isMiniApp}<script src="/js/paperobo-ask.v1.js"></script>{/if}
</svelte:head>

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

{#if page.url.searchParams.get('sign') === '1'}
    <SignNavigator />
{/if}
