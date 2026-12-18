// 🇺🇳 Translate: the page is translated in the browser itself (Chrome's built-in Translator and
// LanguageDetector APIs), so the document is never sent anywhere.
// It goes into the browser's language, or into English when the page is already in it.
// The text of the page is swapped in place, and swapped back when the translation stops.

import { LANGUAGES } from '$lib/languages';

type TranslatorLike = { translate(text: string): Promise<string>; destroy?: () => void };
type TranslatorApi = {
    availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
    create(options: { sourceLanguage: string; targetLanguage: string }): Promise<TranslatorLike>;
};
type DetectorApi = {
    create(): Promise<{ detect(text: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>; destroy?: () => void }>;
};

export interface PageTranslation {
    /** The language the page is translated into, as a speech locale (e.g. ja-JP) */
    locale: string;
    /** Translates a piece of text the same way (used to read the translation aloud) */
    translateText(text: string): Promise<string>;
    /** Puts the original text back */
    stop(): void;
}

// The translator's language codes: the base language, but Chinese keeps its script
function toTranslatorCode(tag: string): string {
    const lower = (tag || 'en').toLowerCase();
    const base = lower.split(/[-_]/)[0];
    if (base === 'zh') return /hant|-tw|-hk|-mo/.test(lower) ? 'zh-Hant' : 'zh';
    return base;
}

function languageName(code: string): string {
    try {
        return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code;
    } catch {
        return code;
    }
}

function toLocale(code: string): string {
    if (code === 'zh') return 'zh-CN';
    if (code === 'zh-Hant') return 'zh-TW';
    const match = LANGUAGES.find(l => l.code.toLowerCase() === code.toLowerCase())
        || LANGUAGES.find(l => l.code.split('-')[0].toLowerCase() === code.toLowerCase());
    return match ? match.locale : code;
}

// Some browsers have the API but never answer (no translation model): give up after a while
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), ms);
        promise.then(
            (value) => { clearTimeout(timer); resolve(value); },
            (error) => { clearTimeout(timer); reject(error); }
        );
    });
}

const SKIP_SELECTOR = 'script, style, noscript, code, pre, textarea, svg, math, [translate="no"], .notranslate';

/**
 * Starts translating everything inside root, including what appears there later (a page turn).
 * Returns an English message for the person when it can't.
 */
export async function startPageTranslation(root: HTMLElement, fallbackSource = 'en'): Promise<PageTranslation | string> {
    const g = globalThis as unknown as { Translator?: TranslatorApi; LanguageDetector?: DetectorApi };
    if (!g.Translator) {
        return "Translation isn't available in this browser. It uses the built-in translator of Chrome 138 or later.";
    }

    const userLanguage = toTranslatorCode(typeof navigator !== 'undefined' ? navigator.language : 'en');

    // The page's language: detected from its text, else the one the document says
    let source = toTranslatorCode(fallbackSource);
    if (g.LanguageDetector) {
        try {
            const detector = await withTimeout(g.LanguageDetector.create(), 10_000);
            const [top] = await withTimeout(detector.detect((root.innerText || '').slice(0, 2000)), 10_000);
            detector.destroy?.();
            if (top && top.detectedLanguage && top.detectedLanguage !== 'und' && top.confidence >= 0.5) {
                source = toTranslatorCode(top.detectedLanguage);
            }
        } catch (error) {
            console.warn('[Translate] Language detection failed:', error);
        }
    }

    const target = source.split('-')[0] === userLanguage.split('-')[0] ? 'en' : userLanguage;
    if (source.split('-')[0] === target.split('-')[0]) {
        return `This page is already in ${languageName(target)}.`;
    }

    let translator: TranslatorLike;
    try {
        const availability = await withTimeout(g.Translator.availability({ sourceLanguage: source, targetLanguage: target }), 10_000);
        if (availability === 'unavailable') {
            return `This browser can't translate ${languageName(source)} into ${languageName(target)}.`;
        }
        translator = await g.Translator.create({ sourceLanguage: source, targetLanguage: target });
    } catch (error) {
        console.error('[Translate] Could not start the translator:', error);
        if (error instanceof Error && error.message === 'timeout') {
            return "The browser's translator didn't respond. It may not be set up in this browser.";
        }
        return `Could not start translating ${languageName(source)} into ${languageName(target)}.`;
    }

    const cache = new Map<string, Promise<string>>();
    const translateCached = (text: string) => {
        let result = cache.get(text);
        if (!result) {
            result = translator.translate(text);
            cache.set(text, result);
        }
        return result;
    };

    // The text nodes that show a translation, with what they said before
    const records = new Map<Text, { original: string; translated: string }>();
    const queue: Text[] = [];
    let alive = true;
    let running = false;

    function consider(node: Text) {
        if (!alive) return;
        const record = records.get(node);
        if (record && node.data === record.translated) return; // our own change
        if (!/\p{L}/u.test(node.data)) return;
        if (node.parentElement?.closest(SKIP_SELECTOR)) return;
        queue.push(node);
        void pump();
    }

    function collect(node: Node) {
        if (node.nodeType === Node.TEXT_NODE) {
            consider(node as Text);
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let current = walker.nextNode(); current; current = walker.nextNode()) consider(current as Text);
    }

    async function pump() {
        if (running) return;
        running = true;
        while (alive && queue.length) {
            const node = queue.shift()!;
            if (!node.isConnected) continue;
            const text = node.data;
            const [, lead, core, trail] = text.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
            try {
                const out = await translateCached(core);
                if (!alive || node.data !== text) continue;
                const translated = lead + out + trail;
                records.set(node, { original: text, translated });
                node.data = translated;
            } catch (error) {
                console.error('[Translate] Could not translate:', error);
            }
        }
        running = false;
    }

    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.type === 'characterData') consider(mutation.target as Text);
            else mutation.addedNodes.forEach(collect);
        }
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    collect(root);

    return {
        locale: toLocale(target),
        async translateText(text: string) {
            const lines = await Promise.all(text.split('\n').map(line => (/\p{L}/u.test(line) ? translateCached(line.trim()) : Promise.resolve(line))));
            return lines.join('\n');
        },
        stop() {
            alive = false;
            observer.disconnect();
            queue.length = 0;
            for (const [node, record] of records) {
                if (node.isConnected && node.data === record.translated) node.data = record.original;
            }
            records.clear();
            translator.destroy?.();
        }
    };
}
