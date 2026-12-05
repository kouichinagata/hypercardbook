// A Card's <script> blocks reach the page through {@html}, which leaves them inert. watchScripts() swaps each one for a
// fresh <script> so the browser runs it, as it does on a Card page opened on its own: Cards can use htmx, Web Components
// and other libraries in the workspace Run pane and in a Book, too.
const DONE = 'data-hcb-script';
// External scripts already run on this page: a library (htmx, a component bundle) is loaded once, not on each render
const loadedSources = new Set<string>();
let queue: Promise<void> = Promise.resolve();

function resolved(src: string): string {
    try {
        return new URL(src, document.baseURI).href;
    } catch {
        return src;
    }
}

/** Run one inert script; an external one is awaited, so the scripts after it can use what it defines */
function runScript(inert: HTMLScriptElement): Promise<void> {
    if (!inert.isConnected) return Promise.resolve();
    const src = inert.getAttribute('src');
    if (src) {
        const url = resolved(src);
        if (loadedSources.has(url)) return Promise.resolve();
        loadedSources.add(url);
    }
    const script = document.createElement('script');
    for (const attr of inert.attributes) script.setAttribute(attr.name, attr.value);
    script.setAttribute(DONE, 'ran');
    script.textContent = inert.textContent;
    if (!src) {
        inert.replaceWith(script);
        return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
        script.addEventListener('load', () => resolve(), { once: true });
        script.addEventListener('error', () => resolve(), { once: true });
        inert.replaceWith(script);
    });
}

function runPending(root: HTMLElement) {
    const pending = [...root.querySelectorAll<HTMLScriptElement>(`script:not([${DONE}])`)];
    // Marked at once, so a second change while these load does not queue them again
    for (const script of pending) script.setAttribute(DONE, 'queued');
    queue = queue.then(async () => {
        for (const script of pending) await runScript(script);
        // htmx processes the page when it loads; content put in later has to be handed to it
        const htmx = (window as any).htmx;
        if (root.isConnected && htmx?.process) {
            try {
                htmx.process(root);
            } catch (err) {
                console.error('htmx could not process the Card:', err);
            }
        }
    });
}

/**
 * Run the scripts inside `root` now and whenever its content is rendered again; returns the function that stops watching.
 * `alreadyRan`: the content came from the server and the browser ran its scripts while parsing the page.
 */
export function watchScripts(root: HTMLElement, alreadyRan: boolean): () => void {
    if (alreadyRan) {
        for (const script of root.querySelectorAll<HTMLScriptElement>('script')) {
            script.setAttribute(DONE, 'ran');
            const src = script.getAttribute('src');
            if (src) loadedSources.add(resolved(src));
        }
    }
    runPending(root);
    const observer = new MutationObserver(() => runPending(root));
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
}
