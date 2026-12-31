// HyperAIShell (hsh) API in the browser: the page got the author's server URL and a ticket from our server
// (see $lib/server/hyperaishell). Requests to that server get `Authorization: Bearer <ticket>`: htmx requests on
// their own, and fetch through window.hyperAiShell.fetch. Nothing is added for any other URL (127.0.0.1 on the
// viewer's own machine needs nothing). The Card never holds the author's key.
//
// A Card's scripts run while the browser reads the server's HTML, before this app starts. So the page's HTML first
// runs installHyperAiShell itself (hyperAiShellScript in <svelte:head>), and the app calls the same function when
// it moves to another page: window.hyperAiShell is there whenever a Card's script reads it, even on load.

export type HyperAiShellInfo = { url: string; ticket: string } | null | undefined;

/**
 * Sets window.hyperAiShell ({ url, fetch }) for `info` (null: no server). Installs the htmx hook once.
 * Self-contained (no imports, nothing from outside): hyperAiShellScript sends its source in the page's HTML.
 */
export function installHyperAiShell(info: HyperAiShellInfo): void {
    var w = window as any;
    var api = w.hyperAiShell || (w.hyperAiShell = {});
    var state = api[Symbol.for('hypercardbook.hyperAiShell')] || (api[Symbol.for('hypercardbook.hyperAiShell')] = { info: null });
    state.info = info && info.url && info.ticket ? { url: info.url, ticket: info.ticket } : null;
    api.url = state.info ? state.info.url : null;
    if (state.installed) return;
    state.installed = true;
    // The ticket's header when `requestUrl` is on the author's server: same origin, under its path
    var authorization = function (requestUrl: string): string | null {
        if (!state.info) return null;
        try {
            var target = new URL(requestUrl, w.location.href);
            var server = new URL(state.info.url);
            var root = server.pathname.replace(/\/+$/, '');
            var under = root === '' || target.pathname === root || target.pathname.indexOf(root + '/') === 0;
            return target.origin === server.origin && under ? 'Bearer ' + state.info.ticket : null;
        } catch (e) {
            return null;
        }
    };
    w.document.addEventListener('htmx:configRequest', function (event: any) {
        var detail = event.detail;
        var auth = detail ? authorization(String(detail.path)) : null;
        if (auth) detail.headers['Authorization'] = auth;
    });
    // fetch with the ticket for the author's server; any other URL is a plain fetch
    api.fetch = function (input: any, init?: RequestInit) {
        var url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        var auth = authorization(url);
        if (!auth) return w.fetch(input, init);
        var headers = new Headers(init && init.headers);
        headers.set('Authorization', auth);
        return w.fetch(input, Object.assign({}, init, { headers: headers }));
    };
}

/** The page's server URL and ticket (null when the author has none), when the app opens or moves to a page */
export function setHyperAiShell(info: HyperAiShellInfo): void {
    if (typeof window !== 'undefined') installHyperAiShell(info);
}

/** For <svelte:head>: a script that runs installHyperAiShell while the browser reads the page, before any Card script */
export function hyperAiShellScript(info: HyperAiShellInfo): string {
    var data = JSON.stringify(info && info.url && info.ticket ? { url: info.url, ticket: info.ticket } : null).replace(/</g, '\\u003c');
    return '<' + 'script>(' + installHyperAiShell.toString() + ')(' + data + ');</' + 'script>';
}

/** Editor preview: the signed-in author's ticket, made as for a saved Card page. Ask again after the settings change. */
export async function loadPreviewHyperAiShell(): Promise<void> {
    try {
        const res = await fetch('/api/hyperaishell/ticket');
        setHyperAiShell(res.ok ? await res.json() : null);
    } catch {
        setHyperAiShell(null);
    }
}

// The author's own settings in Settings > API Key, kept in this browser like the other API keys
// (user_*_api_key) and synced with HyperRobo the same way. Our server also keeps it, encrypted, to sign tickets.
const URL_STORAGE = 'user_hyperaishell_url';
const KEY_STORAGE = 'user_hyperaishell_api_key';

export function readHyperAiShellSettings(): { url: string; key: string } {
    try {
        return { url: localStorage.getItem(URL_STORAGE)?.trim() || '', key: localStorage.getItem(KEY_STORAGE)?.trim() || '' };
    } catch {
        return { url: '', key: '' };
    }
}

/** Empty values remove the saved settings */
export function writeHyperAiShellSettings(url: string, key: string): void {
    try {
        if (url && key) {
            localStorage.setItem(URL_STORAGE, url);
            localStorage.setItem(KEY_STORAGE, key);
        } else {
            localStorage.removeItem(URL_STORAGE);
            localStorage.removeItem(KEY_STORAGE);
        }
    } catch {}
}

/** Saves to our server (for tickets). Returns the saved URL, or throws with the server's message. */
export async function saveHyperAiShellOnServer(url: string, key: string): Promise<string> {
    const res = await fetch('/api/hyperaishell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, key })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Could not save.');
    return out.url;
}
