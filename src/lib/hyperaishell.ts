// HyperAIShell (hsh) API in the browser: the Card page got the author's server URL and a ticket from the server
// (see $lib/server/hyperaishell). Requests to that server get `Authorization: Bearer <ticket>`:
// htmx requests on their own, and fetch through window.hyperAiShell.fetch. Nothing is added for any other URL
// (127.0.0.1 on the viewer's own machine needs nothing). The Card never holds the author's key.

export type HyperAiShellInfo = { url: string; ticket: string } | null | undefined;

/** True when `requestUrl` (resolved against `base`) is on the author's server: same origin, under its path */
export function isServerRequest(requestUrl: string, serverUrl: string, base: string): boolean {
    try {
        const target = new URL(requestUrl, base);
        const server = new URL(serverUrl);
        if (target.origin !== server.origin) return false;
        const root = server.pathname.replace(/\/+$/, '');
        return root === '' || target.pathname === root || target.pathname.startsWith(root + '/');
    } catch {
        return false;
    }
}

let current: HyperAiShellInfo = null;
let installed = false;

function authorization(requestUrl: string): string | null {
    return current && isServerRequest(requestUrl, current.url, window.location.href) ? `Bearer ${current.ticket}` : null;
}

/** The page's server URL and ticket (null when the author has none). Installs the htmx hook and window.hyperAiShell once. */
export function setHyperAiShell(info: HyperAiShellInfo): void {
    if (typeof window === 'undefined') return;
    current = info?.url && info.ticket ? info : null;
    const api = ((window as any).hyperAiShell ??= {});
    api.url = current?.url ?? null;
    if (installed) return;
    installed = true;
    document.addEventListener('htmx:configRequest', (event: Event) => {
        const detail = (event as CustomEvent).detail;
        const auth = detail ? authorization(String(detail.path)) : null;
        if (auth) detail.headers['Authorization'] = auth;
    });
    // fetch with the ticket for the author's server; any other URL is a plain fetch
    api.fetch = (input: RequestInfo | URL, init: RequestInit = {}) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const auth = authorization(url);
        if (!auth) return fetch(input, init);
        const headers = new Headers(init.headers);
        headers.set('Authorization', auth);
        return fetch(input, { ...init, headers });
    };
}
