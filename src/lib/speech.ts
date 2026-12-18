// Reading aloud: the text is read in short pieces, one after another.
// One long utterance stalls in Chrome after about 15 seconds and loses its end event, so the button
// no longer knew it was speaking; short pieces keep it in step, and stop() drops the rest at once.

const MAX_CHUNK = 200;

export function splitForSpeech(text: string): string[] {
    const sentences = text.split(/(?<=[。．！？!?\n]|[.](?=\s))/u).map(s => s.trim()).filter(Boolean);
    const chunks: string[] = [];
    let current = '';
    for (const sentence of sentences) {
        // A sentence longer than a piece is cut at a comma or space, or else where it must be
        for (let rest = sentence; rest; ) {
            if (current && (current + ' ' + rest).length > MAX_CHUNK) {
                chunks.push(current);
                current = '';
            }
            if (rest.length <= MAX_CHUNK) {
                current = current ? current + ' ' + rest : rest;
                rest = '';
            } else {
                const head = rest.slice(0, MAX_CHUNK);
                const cut = Math.max(head.lastIndexOf('、'), head.lastIndexOf(','), head.lastIndexOf(' '));
                const at = cut > MAX_CHUNK / 2 ? cut + 1 : MAX_CHUNK;
                chunks.push(rest.slice(0, at).trim());
                rest = rest.slice(at).trim();
            }
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

export function createSpeaker(onChange: (speaking: boolean) => void) {
    // Each reading has its own number, so the events of one that was stopped change nothing
    let session = 0;

    function setSpeaking(value: boolean) {
        onChange(value);
    }

    function stop() {
        session++;
        if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
        setSpeaking(false);
    }

    function speak(text: string, lang: string) {
        if (typeof window === 'undefined' || !window.speechSynthesis) return;
        stop();
        const chunks = splitForSpeech(text);
        if (!chunks.length) return;
        const mine = session;
        setSpeaking(true);

        const next = (i: number) => {
            if (mine !== session) return;
            if (i >= chunks.length) {
                setSpeaking(false);
                return;
            }
            const utterance = new SpeechSynthesisUtterance(chunks[i]);
            utterance.lang = lang;
            utterance.onend = () => next(i + 1);
            utterance.onerror = (event) => {
                if (mine !== session) return;
                console.error('[TTS] SpeechSynthesisUtterance error:', event.error);
                stop();
            };
            window.speechSynthesis.speak(utterance);
        };
        // A slight delay after cancel() avoids engine sync bugs in Chrome/macOS
        setTimeout(() => next(0), 50);
    }

    return { speak, stop };
}
