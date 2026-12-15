<script lang="ts">
    // A `secret: true` Card / Book: the same MarkdownAI fields as any other (see VerifyView), but nothing in the
    // document runs, and a {{MarkdownAIsecret}} box only sends its value to the server
    import { onMount } from 'svelte';
    import './markdown-verify.css';
    import './verify-fields.css';
    import SignaturePad from '$lib/signature/SignaturePad.svelte';
    import SkillDialog from '$lib/signature/SkillDialog.svelte';
    import { stripFrontmatter } from '$lib/book-frontmatter';
    import { holdTags, renderSecretMarkdown, secretFields } from '$lib/secret-doc';
    import { VerifyView, type VerifySigner } from '$lib/signature/verify-view.svelte';
    import { RemoteCalcTables } from '$lib/signature/remote-calc.svelte';

    let { markdown, docRef, backUrl = '', signer = undefined, onMarkdownChange = undefined }: {
        markdown: string; docRef: string; backUrl?: string;
        signer?: VerifySigner;
        onMarkdownChange?: (markdown: string) => void;
    } = $props();

    // Replaced as a whole when loaded; a save only adds to it, so the boxes being typed in are not drawn again
    let saved = $state.raw(new Set<string>());
    let skill = $state('');
    let hosts = $state<string[]>([]);
    let grant = '';
    let message = $state('');

    async function call(body: object) {
        const res = await fetch('/api/secrets', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, ref: docRef })
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || 'Request failed.');
        return out;
    }

    async function load() {
        try {
            const out = await call({ action: 'list', shown: [...secretFields(markdown).keys()] });
            skill = out.skill;
            hosts = out.hosts;
            grant = out.grant;
            message = out.problem || (out.retype.length ? `The Skill, the hosts or the kind of field changed. Type again: ${out.retype.join(', ')}` : '');
            saved = new Set<string>(out.names);
        } catch (err: any) {
            message = err.message;
        }
    }

    const secrets = {
        has: (name: string) => saved.has(name),
        save: async (name: string, value: string) => {
            try {
                await call({ action: 'set', name, value, grant });
                saved.add(name);
                message = `Saved ${name}.`;
                return true;
            } catch (err: any) {
                message = err.message;
                return false;
            }
        },
        reveal: async (name: string) => {
            try {
                return (await call({ action: 'reveal', name })).value as string;
            } catch (err: any) {
                message = err.message;
                return null;
            }
        },
        copy: async (name: string) => {
            try {
                // The clipboard is asked for at once, with the value to come: Safari allows it only right after the click
                const text = call({ action: 'reveal', name }).then((out) => new Blob([out.value], { type: 'text/plain' }));
                await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
                message = `Copied ${name}.`;
            } catch (err: any) {
                message = err.message;
            }
        }
    };

    const remote = new RemoteCalcTables(() => docRef);
    $effect(() => remote.load(markdown || ''));
    const verify = new VerifyView(() => ({ markdown, signer, onMarkdownChange, pages: true, remote: remote.get, secrets }));

    let html = $derived(renderSecretMarkdown(stripFrontmatter(verify.renderSlots(verify.renderFields(holdTags(verify.view))))));

    onMount(() => {
        if (!docRef) message = 'Save this document first.';
        else load();
    });
</script>

<div class="secret-doc">
    {#if backUrl}<a href={backUrl}>← Back</a>{/if}
    <p class="note">Secret document: always private. HTML and scripts do not run here. A confirmed value is never shown again.</p>
    {#if skill}<p class="note">Saved values can be used by the Skill "{skill}"{hosts.length ? `, which may send them to ${hosts.join(', ')}` : ' (no network access)'}.</p>{/if}
    {#if message}<p role="status">{message}</p>{/if}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="verify-root verify-styled markdown-body" onclick={verify.handleBodyClick} onchange={verify.handleBodyChange} oninput={verify.handleBodyInput}>
        {@html html}
    </div>
</div>

{#if verify.signingSlot !== null}
    <SignaturePad onsave={(result) => verify.saveSignature(verify.signingSlot!, result)} oncancel={() => verify.cancelSigning()} />
{/if}

{#if verify.skillDialog}
    <SkillDialog
        skill={verify.skillDialog.skill}
        variable={verify.skillDialog.variable}
        prompt={verify.skillDialog.prompt}
        run={(prompt, signal) => verify.runSkill(prompt, signal)}
        apply={(result) => verify.applySkill(result)}
        onclose={() => verify.closeSkill()}
    />
{/if}

<style>
    .secret-doc { max-width: 720px; margin: 0 auto; padding: 16px; background: #fff; color: #222; }
    .note { font-size: 0.8rem; color: #666; }
</style>
