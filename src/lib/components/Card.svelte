<script lang="ts">
    import { onDestroy, onMount, tick, untrack } from 'svelte';
    import { browser } from '$app/environment';
    import './markdown-verify.css';
    import './verify-fields.css';
    import SignaturePad from '$lib/signature/SignaturePad.svelte';
    import SkillDialog from '$lib/signature/SkillDialog.svelte';
    import { usesVerify } from '$lib/signature/contract';
    import { cardStyles, renderCardHtml } from '$lib/card-html';
    import { VerifyView, type VerifySigner } from '$lib/signature/verify-view.svelte';
    import { RemoteCalcTables } from '$lib/signature/remote-calc.svelte';
    import { watchScripts } from '$lib/card-scripts';
    import { createSpeaker } from '$lib/speech';
    import { startPageTranslation, type PageTranslation } from '$lib/translate';

    let {
        markdown = '',
        id = '',
        showNewTab = true,
        isEmbed = false,
        isMiniApp = false,
        backUrl = '/',
        activePluginIds = [],
        currentUserId = 'global',
        onMarkdownChange = undefined,
        signer = undefined
    }: {
        markdown?: string; id?: string; showNewTab?: boolean; isEmbed?: boolean; isMiniApp?: boolean; backUrl?: string;
        activePluginIds?: string[]; currentUserId?: string;
        onMarkdownChange?: (markdown: string) => void;
        // Who may sign which slot, and how (see VerifySigner)
        signer?: VerifySigner;
    } = $props();

    // The same id on the server and while hydrating: if the body is already in the page now, the server rendered it
    // and the browser ran its scripts; a body mounted in the browser gets its scripts run by watchScripts
    const bodyId = $props.id();
    const renderedByServer = browser && !!document.querySelector(`[data-card-body="${bodyId}"]`);
    let bodyEl = $state<HTMLElement | null>(null);

    $effect(() => {
        if (bodyEl) return watchScripts(bodyEl, renderedByServer);
    });

    // Iframe postMessage connection states
    let iframeSource: MessageEventSource | null = null;
    let iframeOrigin = '';
    const mermaidScriptUrl = 'https://cdn.jsdelivr.net/npm/mermaid@12.3.0/dist/mermaid.min.js';

    // iframe や直接アクセス時は非表示にするための判定
    let showBackBtn = $derived(
        browser && 
        backUrl && 
        (window.self === window.top) && 
        (window.history.length > 1) && 
        document.referrer !== ''
    );

    // Extract frontmatter-free raw markdown text
    let cleanMarkdownText = $derived.by(() => {
        if (!markdown) return '';
        return markdown.replace(/^---\s*[\s\S]*?\s*---/, '').trim();
    });

    let cardLocalStyles = $derived(markdown ? cardStyles(markdown) : '');

    let cardUserStyles = $derived(cardLocalStyles);

    $effect(() => {
        if (!browser) return;
        let styleEl = document.getElementById('card-dynamic-styles');
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'card-dynamic-styles';
            document.head.appendChild(styleEl);
        }
        // In embedded contexts (workspace, home modal, iframe embed) the host page owns
        // <body>/<html>, so rewrite those selectors to the card's own container to avoid
        // leaking author-provided CSS (e.g. `body { padding: 40px }`) onto the host layout.
        const cssToApply = isEmbed
            ? cardUserStyles.replace(/(^|[\s,{}])(html|body)(?=[\s,{.:#\[]|$)/gi, '$1.card-reader-container')
            : cardUserStyles;
        styleEl.textContent = cssToApply;
        console.log('[Card.svelte style element] Applied styles to #card-dynamic-styles, length:', cssToApply.length);

        return () => {
            const el = document.getElementById('card-dynamic-styles');
            if (el) el.remove();
        };
    });

    function loadScriptOnce(src: string) {
        return new Promise<void>((resolve, reject) => {
            const scriptTag = 'scr' + 'ipt';
            const existing = document.querySelector(`${scriptTag}[src="${src}"]`) as HTMLScriptElement | null;
            if (existing) {
                if (existing.dataset.loaded === 'true') {
                    resolve();
                    return;
                }
                existing.addEventListener('load', () => resolve(), { once: true });
                existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), {
                    once: true
                });
                return;
            }

            const script = document.createElement(scriptTag) as HTMLScriptElement;
            script.src = src;
            script.async = true;
            script.addEventListener(
                'load',
                () => {
                    script.dataset.loaded = 'true';
                    resolve();
                },
                { once: true }
            );
            script.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), {
                once: true
            });
            document.head.appendChild(script);
        });
    }

    function drawPendingDiagrams() {
        const mermaid = (window as any).mermaid;
        if (!mermaid) return;
        const pending = [...document.querySelectorAll('.mermaid:not([data-processed="true"])')].filter((el) => el.getClientRects().length > 0);
        if (pending.length > 0) mermaid.init(undefined, pending);
    }

    onMount(() => {
        if (!browser) return;

        void loadScriptOnce(mermaidScriptUrl).then(() => {
            (window as any).mermaid.initialize({
                startOnLoad: false,
                theme: cardThemeColor === 'black' ? 'dark' : 'default',
            });
            // The body may have rendered before the script arrived, so draw the diagrams now
            drawPendingDiagrams();
        }).catch((error) => {
            console.error('Mermaid script could not be loaded:', error);
        });
        // A Card swapped in by htmx (see hooks.server.ts) may bring diagrams of its own
        document.addEventListener('htmx:afterSwap', drawPendingDiagrams);

        const handleMessage = (event: MessageEvent) => {
            if (!event.data || typeof event.data !== 'object') return;

            const { type, payload } = event.data;

            if (type === 'PAPE_READY') {
                console.log('[HyperCard] Received PAPE_READY from iframe');
                iframeSource = event.source;
                iframeOrigin = event.origin;

                // Send HCB_INIT_BOOK to iframe (treating this card as a single-page book)
                if (iframeSource) {
                    (iframeSource as any).postMessage({
                        type: 'HCB_INIT_BOOK',
                        payload: {
                            title: cardTitle,
                            totalPages: 1,
                            pages: [cleanMarkdownText],
                            location: 'content',
                            viewMode: 'single',
                            currentPageIndex: 0,
                            visiblePageIndices: [0]
                        }
                    }, iframeOrigin);
                    console.log(`[HyperCard] Sent HCB_INIT_BOOK to iframe as a single-page card`);
                }
            }
        };

        window.addEventListener('message', handleMessage);
        
        return () => {
            window.removeEventListener('message', handleMessage);
            document.removeEventListener('htmx:afterSwap', drawPendingDiagrams);
        };
    });

    // Text to Speech states & methods
    let isSpeaking = $state(false);

    // Pressing 🔊 again stops the reading
    const speaker = createSpeaker((speaking) => { isSpeaking = speaking; });

    async function handleToggleSpeak() {
        if (!browser || !window.speechSynthesis) return;
        
        if (isSpeaking) {
            speaker.stop();
            return;
        }
        
        let textToSpeak = cardBodyHtml.replace(/<[^>]*>/g, '').trim();
        if (!textToSpeak) return;

        // While the card is translated, the translation is read in its own language
        let lang = 'ja-JP';
        if (translation) {
            try {
                textToSpeak = await translation.translateText(textToSpeak);
                lang = translation.locale;
            } catch (error) {
                console.error('[TTS] Could not translate the text to read:', error);
            }
        }
        speaker.speak(textToSpeak, lang);
    }

    // 🇺🇳 Translate: pressing it again shows the original text
    let translation = $state<PageTranslation | null>(null);
    let isTranslating = $state(false);

    async function handleToggleTranslate() {
        if (!browser || !bodyEl || isTranslating) return;
        if (translation) {
            translation.stop();
            translation = null;
            return;
        }
        isTranslating = true;
        try {
            const result = await startPageTranslation(bodyEl);
            if (typeof result === 'string') alert(result);
            else translation = result;
        } finally {
            isTranslating = false;
        }
    }

    onDestroy(() => {
        if (browser) speaker.stop();
        translation?.stop();
    });

    $effect(() => {
        // Cancel speaking if markdown changes (only markdown is tracked: reading isSpeaking here would stop every reading as it starts)
        const _ = markdown;
        untrack(() => {
            if (browser && isSpeaking) speaker.stop();
        });
    });

    // Parse Card values
    let cardTitle = $derived.by(() => {
        const fmMatch = markdown.match(/^---\s*([\s\S]*?)\s*---/);
        if (fmMatch) {
            const fmLines = fmMatch[1].split('\n');
            for (let line of fmLines) {
                const parts = line.split(':');
                if (parts.length >= 2 && parts[0].trim() === 'title') {
                    return parts.slice(1).join(':').trim();
                }
            }
        }
        return 'Untitled Card';
    });

    let cardSlug = $derived.by(() => {
        const fmMatch = markdown.match(/^---\s*([\s\S]*?)\s*---/);
        if (fmMatch) {
            const fmLines = fmMatch[1].split('\n');
            for (let line of fmLines) {
                const parts = line.split(':');
                if (parts.length >= 2 && parts[0].trim() === 'id') {
                    return parts.slice(1).join(':').trim().replace(/[^a-zA-Z0-9_\-]/g, '');
                }
            }
        }
        return '';
    });

    let cardThemeColor = $derived.by(() => {
        const fmMatch = markdown.match(/^---\s*([\s\S]*?)\s*---/);
        if (fmMatch) {
            const fmLines = fmMatch[1].split('\n');
            for (let line of fmLines) {
                const parts = line.split(':');
                if (parts.length >= 2 && parts[0].trim() === 'theme_color') {
                    return parts.slice(1).join(':').trim();
                }
            }
        }
        return 'white';
    });

    // Fields, signature slots and what happens when they are used: shared with Book
    // The documents an XLOOKUP reads by URL, read in the browser as the formulas name them
    const remote = new RemoteCalcTables(() => id);
    $effect(() => remote.load(markdown || ''));
    const verify = new VerifyView(() => ({ markdown, signer, onMarkdownChange, remote: remote.get }));

    // A document to sign gets the business-document theme and the styled fields; a card with fields only gets neither
    let verifyDoc = $derived(usesVerify(markdown));

    // Fields are numbered on the whole Markdown, as the server does
    let cardBodyHtml = $derived(markdown ? renderCardHtml(verify.renderFields(), { slots: (md) => verify.renderSlots(md) }) : '');

    // Trigger mermaid rendering when card content updates
    $effect(() => {
        const _trigger = cardBodyHtml;
        import('svelte').then(({ tick }) => {
            tick().then(() => {
                if (browser && (window as any).mermaid) {
                    try {
                        // Skip diagrams inside a hidden pane (they would be measured as 0x0); the host re-renders when shown
                        const mermaidDivs = [...document.querySelectorAll('.mermaid:not([data-processed="true"])')].filter((el) => el.getClientRects().length > 0);
                        if (mermaidDivs.length > 0) {
                            (window as any).mermaid.init(undefined, mermaidDivs);
                        }
                    } catch (e) {
                        console.error("Card Mermaid render error:", e);
                    }
                }
            });
        });
    });

    function normalizePath(url: string): string {
        if (!url) return '';
        const trimmed = url.trim();
        if (trimmed.startsWith('books/') && !trimmed.startsWith('/')) {
            return '/' + trimmed;
        }
        return trimmed;
    }



    let hasPublishedHtml = $state(false);

    $effect(() => {
        if (!browser) return;
        const targetSlug = cardSlug || id;
        if (targetSlug && currentUserId) {
            const publishedUrl = `/published/${currentUserId}/${targetSlug}.html`;
            // A file on another domain answers with a redirect, which is not followed here (it would need CORS)
            fetch(publishedUrl, { redirect: 'manual' })
                .then(res => {
                    if (res.ok || res.type === 'opaqueredirect') {
                        hasPublishedHtml = true;
                    }
                })
                .catch(err => {
                    console.error('Failed to check published HTML:', err);
                });
        }
    });

    function handleOpenPublishedHtml() {
        const targetSlug = cardSlug || id;
        if (targetSlug && currentUserId) {
            const publishedUrl = `/published/${currentUserId}/${targetSlug}.html`;
            window.open(publishedUrl, '_blank');
        }
    }
</script>

<div class="card-reader-container" data-theme-color={['white', 'black', 'blue', 'pink', 'gold'].includes(cardThemeColor) ? cardThemeColor : 'white'} class:embed-mode={isEmbed}>
    {#if !isEmbed && showBackBtn}
        <div class="reader-header-bar">
            <a class="back-btn" href={backUrl} onclick={(e) => { if (window.history.length === 1 || window.opener) { e.preventDefault(); window.close(); } }}>back</a>
        </div>
    {/if}

    <div class="card-webview-frame-wrapper" class:embed-mode={isEmbed}>
        {#if !isEmbed || activePluginIds.includes('reading-aloud') || activePluginIds.includes('translate')}
        <div class="card-action-container" class:embed-mode={isEmbed}>
            {#if activePluginIds.includes('reading-aloud')}
                <button class="card-action-btn" onclick={handleToggleSpeak} title="Read Aloud">
                    {isSpeaking ? '⏸️' : '🔊'}
                </button>
            {/if}
            {#if activePluginIds.includes('translate')}
                <button class="card-action-btn" class:active={!!translation} onclick={handleToggleTranslate} disabled={isTranslating} title={translation ? 'Show Original' : 'Translate'} aria-pressed={!!translation}>
                    🇺🇳
                </button>
            {/if}
            {#if !isEmbed}
                {#if hasPublishedHtml}
                    <button class="card-action-btn" onclick={handleOpenPublishedHtml} title="Show Published HTML">
                        🌏
                    </button>
                {/if}
            {/if}
        </div>
        {/if}

        <div class="card-webview-frame" class:mini-app={isMiniApp} data-theme-color={['white', 'black', 'blue', 'pink', 'gold'].includes(cardThemeColor) ? cardThemeColor : 'white'} style={!['white', 'black', 'blue', 'pink', 'gold'].includes(cardThemeColor) ? `background-color: ${cardThemeColor};` : ''} class:embed-mode={isEmbed}>
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="card-webview-body verify-root markdown-body" class:verify-styled={verifyDoc} data-card-body={bodyId} bind:this={bodyEl} onclick={verify.handleBodyClick} onchange={verify.handleBodyChange} oninput={verify.handleBodyInput}>
                {#if verifyDoc}
                    <div class="markdown-verify">{@html cardBodyHtml}</div>
                {:else}
                    {@html cardBodyHtml}
                {/if}
            </div>
        </div>
    </div>
</div>

{#if verify.signingSlot !== null}
    <SignaturePad
        onsave={(result) => verify.saveSignature(verify.signingSlot!, result)}
        oncancel={() => verify.cancelSigning()}
    />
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
    .card-reader-container {
        width: 100vw;
        height: 100vh;
        background-color: #0b0c10;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }

    .card-reader-container[data-theme-color="white"] {
        background-color: #f4eae1;
    }
    .card-reader-container[data-theme-color="black"] {
        background-color: #0b0c10;
    }

    .reader-header-bar {
        height: 50px;
        display: flex;
        align-items: center;
        padding: 0 20px;
        background-color: rgba(0, 0, 0, 0.4);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        z-index: 100;
    }

    .back-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #ffffff;
        padding: 6px 14px;
        border-radius: 4px;
        cursor: pointer;
        font-size: 13px;
        text-decoration: none;
        transition: all 0.2s;
        font-family: system-ui, sans-serif;
    }

    .back-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        transform: scale(1.02);
    }

    .card-webview-frame-wrapper {
        flex: 1;
        width: 100%;
        display: flex;
        flex-direction: column;
        position: relative;
        overflow-y: auto;
        padding: 0;
        box-sizing: border-box;
    }

    /* Card Action Buttons (Floating Panel) */
    /* Sticky, so the buttons stay in reach while a long card is scrolled (and read aloud) */
    .card-action-container {
        position: sticky;
        top: 20px;
        height: 0;
        align-self: flex-end;
        margin-right: 40px;
        overflow: visible;
        z-index: 100;
        display: flex;
        gap: 8px;
    }

    .card-action-btn.active {
        border-color: rgba(255, 255, 255, 0.6);
        background: rgba(255, 255, 255, 0.2);
    }

    .card-action-btn {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.15);
        background: rgba(255, 255, 255, 0.08);
        color: white;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 16px;
        transition: all 0.2s;
        box-shadow: 0 4px 10px rgba(0, 0, 0, 0.3);
    }

    .card-action-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.18);
        transform: scale(1.05);
    }

    .card-action-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    /* Card WebView Preview Frame */
    .card-webview-frame {
        width: 100%;
        max-width: 100%;
        margin: 0;
        padding: 20px;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 24px;
        box-shadow: none;
        font-family: system-ui, -apple-system, sans-serif;
        border-radius: 0;
    }

    .card-webview-frame[data-theme-color="white"] {
        background-color: #ffffff;
        color: #1a1a1a;
    }

    .card-webview-frame[data-theme-color="black"] {
        background-color: #161616;
        color: #ffffff;
    }

    .card-webview-frame[data-theme-color="blue"] {
        background: linear-gradient(135deg, #0f2b5c 0%, #1e3c72 100%);
        color: #ffffff;
    }

    .card-webview-frame[data-theme-color="pink"] {
        background: linear-gradient(135deg, #ffdeed 0%, #ffb3d1 100%);
        color: #4a4a4a;
    }

    .card-webview-frame[data-theme-color="gold"] {
        background: linear-gradient(135deg, #4e2f15 0%, #2e1605 100%);
        color: #ffd700;
    }

    .card-webview-body {
        font-size: 15px;
        line-height: 1.7;
    }

    :global(.card-webview-body img) {
        max-width: 100%;
        border-radius: 8px;
        box-shadow: 0 4px 10px rgba(0, 0, 0, 0.08);
        display: block;
        margin: 16px auto;
    }

    :global(.card-webview-body .video-container) {
        position: relative;
        padding-bottom: 56.25%;
        height: 0;
        overflow: hidden;
        border-radius: 8px;
        box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
        margin: 16px 0;
    }

    :global(.card-webview-body .video-container iframe) {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        border: none;
    }

    /* Embed / Workspace Preview Adjustments */
    .card-reader-container.embed-mode {
        background-color: transparent !important;
        height: auto !important;
        width: auto !important;
        max-width: none !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible;
        display: block;
    }
    
    .card-webview-frame-wrapper.embed-mode {
        padding: 0;
        overflow: visible;
    }

    .card-action-container.embed-mode {
        top: 20px;
        margin-right: 20px;
    }

    .card-webview-frame.embed-mode {
        box-shadow: none;
        max-width: 100%;
        padding: 20px;
        overflow: visible;
        margin: 0;
        border-radius: 0;
    }

    .card-webview-frame.mini-app {
        padding: 0;
    }
</style>
