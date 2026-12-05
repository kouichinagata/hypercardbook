// The tables an XLOOKUP reads in another Card or Book (XLOOKUP(A2,"URL",1,A2:A100,C2:C100)), read in the browser from
// /api/calc/source once per URL while the page is open. Until a table arrives its formulas show nothing; one that cannot be read is #REF!.
import { calcUrls } from './calc';
import type { CalcValue, RemoteTables } from './formula';

export class RemoteCalcTables {
    // By URL: the document's tables, or null when it cannot be read
    #tables = $state<Record<string, CalcValue[][][] | null>>({});
    #asked = new Set<string>();
    #source: () => string;

    /** `source`: the id of the document with the formulas (see calc-source.ts) */
    constructor(source: () => string) {
        this.#source = source;
    }

    /** Reads the documents the formulas of `markdown` look in, each once */
    load(markdown: string) {
        for (const url of calcUrls(markdown)) {
            if (this.#asked.has(url)) continue;
            this.#asked.add(url);
            const query = new URLSearchParams({ url, from: this.#source() });
            // A document opened from PapeRobo is read with the ticket it was opened with
            const share = new URLSearchParams(location.search).get('paperobo_share');
            if (share) query.set('paperobo_share', share);
            fetch(`/api/calc/source?${query}`)
                .then(async (res) => (res.ok ? ((await res.json()).tables as CalcValue[][][]) : null))
                .catch(() => null)
                .then((tables) => (this.#tables = { ...this.#tables, [url]: tables }));
        }
    }

    /** The reader the formulas use (see RemoteTables) */
    get: RemoteTables = (url, table) => {
        if (!(url in this.#tables)) return undefined;
        return this.#tables[url]?.[table - 1] ?? null;
    };
}
