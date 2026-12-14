// MarkdownAI Verify on screen, shared by Card and Book: field and signature slot HTML, and what happens when they are used.
// The host renders `renderFields()` / `renderSlots()` inside an element with the class `verify-root`, wires
// `handleBodyClick` / `handleBodyChange` / `handleBodyInput` to it, and shows <SignaturePad> while `signingSlot` is set.
// Fields and slots are numbered on fieldView(markdown), as the server does (a HyperBook template shows page 1's fields on every page).
import { tick } from 'svelte';
import { isComplete, signSlotKinds, replaceSignMarkers, changeableSignKinds, replaceChangeableSigns, replaceSignedImages, replaceStampImages, type SignKind } from './markers';
import { replaceFieldMarkers, validateInput, hasConfirmFields, scanFields, setFieldInMarkdown, changeableValues, applyChangeableValues, isImageUrl, type FieldMarker } from './fields';
import { validateFormula, type RemoteTables } from './formula';
import { replaceConfirmedCalcs } from './calc';
import { calcResults, deletePage, fieldStore, fieldView, insertPage, pageOfLine } from '../hyperbook-db';
import { aiRequestHeaders } from '../ai-model';
import { deliverSkillValue, type SkillRunResult } from './skill-vars';

// Who may sign which slot, and how: sign() returns the new Markdown (the server has already saved it).
// `changeable`: a {{MarkdownAIverify}} slot (signed again any number of times); `fields`: the changeable field values, saved with the signature.
// canFill / fill do the same for Confirm fields ({{MarkdownAIinputConfirm}} / check / radio): text for an input, a boolean for check / radio.
// fillChangeable saves a changeable field on the server each time it is changed; without it (the workspace) the change stays in the
// Markdown on screen and the host saves it as usual.
export type VerifySigner = {
    canSign: (kind: SignKind) => boolean;
    sign: (slot: number, kind: SignKind, result: { svg: string; changeable?: boolean; fields?: (string | boolean | null)[] }) => Promise<string>;
    canFill?: () => boolean;
    fill?: (index: number, value: string | boolean) => Promise<string>;
    fillChangeable?: (index: number, value: string | boolean) => Promise<string>;
    /** Adds a page after / deletes page `page` (1 = the first) on the server; without it the change stays in the Markdown on screen */
    editPage?: (action: 'new' | 'delete', page: number) => Promise<string>;
    /**
     * A skill button on a document saved on the server: runSkill starts skill button `index` with `prompt` (a stream of
     * SkillEvent lines), applySkill saves the Markdown it returned and gives the saved Markdown back. Without them the Skill
     * runs through /api/run-skill and Apply puts the result into the Markdown on screen (the workspace saves it).
     */
    runSkill?: (index: number, prompt: string, signal: AbortSignal) => Promise<Response>;
    applySkill?: (result: SkillRunResult) => Promise<string>;
};

export type VerifyHost = {
    markdown: string;
    signer?: VerifySigner;
    onMarkdownChange?: (markdown: string) => void;
    /** True in a Book: its New / Delete page buttons work (in a Card they are shown disabled) */
    pages?: boolean;
    /** The tables an XLOOKUP reads in other documents (see RemoteCalcTables) */
    remote?: RemoteTables;
    /** A `secret: true` document: its saved names, and how to save, show or copy one. Without it, secret boxes are disabled */
    secrets?: {
        has: (name: string) => boolean;
        save: (name: string, value: string) => Promise<boolean>;
        reveal: (name: string) => Promise<string | null>;
        copy: (name: string) => Promise<void>;
    };
};

const ROOT = '.verify-root';
const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const okMark = (n: number) => `\u0000OK${n}\u0000`;

/** Now, as 2026/11/22 10:30 (UTC+09:00) */
function sentAt(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    const zone = `${off < 0 ? '-' : '+'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (UTC${zone})`;
}

export class VerifyView {
    // Set in the constructor; the derived values below read it only when they are first used
    #host: () => VerifyHost = () => ({ markdown: '' });

    // {{MarkdownAIverifyConfirm}} signature slots: pending (yellow) -> signed (blue, a plain Markdown image link) / error (red).
    // {{MarkdownAIverify}} slots can be signed again: clicking the signature opens the pad again.
    signingSlot = $state<number | null>(null);
    signingChangeable = $state(false);
    signErrorSlots = $state<number[]>([]);

    // {{MarkdownAIimgConfirm}}: an entered image URL waits here, by field number, until its Confirm button is pressed
    pendingImages = $state<Record<number, string>>({});

    // The skill button whose dialog is open (see SkillDialog)
    skillDialog = $state<{ index: number; skill: string; prompt: string; variable: string | null } | null>(null);

    markdown = $derived(this.#hostMarkdown());
    view = $derived(fieldView(this.markdown));
    signKinds = $derived(signSlotKinds(this.view));
    changeableKinds = $derived(changeableSignKinds(this.view));
    // Confirm fields are live until the document is complete (every Confirm slot signed); a field is gone once confirmed.
    // Changeable fields stay live: each change is saved (by the server, or by the host from the Markdown on screen) and again with a signature.
    fieldsLive = $derived(!!this.#signer()?.fill && !!this.#signer()?.canFill?.() && !isComplete(this.markdown));
    changeableLive = $derived(!!this.#host().onMarkdownChange && !!this.#signer()?.canFill?.());
    // Page buttons work where changeable fields do, in a Book; a host that saves fields on the server must save pages there too
    pagesLive = $derived(!!this.#host().pages && this.changeableLive && (!this.#signer()?.fillChangeable || !!this.#signer()?.editPage));

    // Changes are saved one after another, so a slower answer never overwrites a newer one
    #changeableQueue: Promise<void> = Promise.resolve();

    constructor(host: () => VerifyHost) {
        this.#host = host;
    }

    #hostMarkdown() {
        return this.#host().markdown || '';
    }

    #signer() {
        return this.#host().signer;
    }

    /** A changed view back in the stored form */
    #store(view: string, base = this.markdown): string {
        return fieldStore(base, view) ?? base;
    }

    #emit(markdown: string) {
        this.#host().onMarkdownChange?.(markdown);
    }

    async saveSignature(slot: number, result: { svg: string }) {
        const changeable = this.signingChangeable;
        const signer = this.#signer();
        // The changeable fields on screen are saved together with the signature (the Sign button is what saves them)
        const values = changeableValues(this.view);
        try {
            const kind = (changeable ? this.changeableKinds[slot] : this.signKinds[slot]) ?? 'any';
            this.#emit(await signer!.sign(slot, kind, { ...result, ...(changeable ? { changeable: true } : {}), ...(values.length ? { fields: values } : {}) }));
        } catch (err) {
            console.error('Signature failed:', err);
            if (changeable) alert(err instanceof Error ? err.message : 'Could not sign.');
            else this.signErrorSlots = [...this.signErrorSlots, slot];
        }
        this.cancelSigning();
    }

    cancelSigning() {
        this.signingSlot = null;
        this.signingChangeable = false;
    }

    slotIsSignable(slot: number, changeable = false): boolean {
        const kind = changeable ? this.changeableKinds[slot] : this.signKinds[slot];
        const signer = this.#signer();
        return !!signer && !!kind && signer.canSign(kind);
    }

    /** Save a changeable field's new value; focus stays where the user moved it */
    keepChangeable(index: number, value: string | boolean) {
        const next = setFieldInMarkdown(this.view, index, value);
        if (next === null || next === this.view) return;
        const local = this.#store(next);
        this.#changeableQueue = this.#changeableQueue.then(async () => {
            let saved = local;
            const signer = this.#signer();
            if (signer?.fillChangeable) {
                try {
                    saved = await signer.fillChangeable(index, value);
                } catch (err) {
                    console.error('Saving the field failed:', err);
                    alert(err instanceof Error ? err.message : 'Could not save.');
                    return;
                }
            } else await new Promise((resolve) => setTimeout(resolve, 0));
            const focused = (document.activeElement as HTMLElement | null)?.closest?.('.field-slot')?.getAttribute('data-field');
            this.#emit(saved);
            if (focused == null) return;
            await tick();
            (document.querySelector(`${ROOT} .field-slot[data-field="${focused}"] :is(input, textarea)`) as HTMLElement | null)?.focus();
        });
    }

    /** Show a slider's number while it moves */
    handleBodyInput = (e: Event) => {
        const range = e.target as HTMLInputElement | null;
        if (range?.classList?.contains('field-range')) {
            const out = range.nextElementSibling;
            if (out?.classList.contains('field-range-value')) out.textContent = range.value;
        }
    };

    /** Ask for an image field's URL (only a link is kept): a changeable one keeps it at once, a Confirm one waits for Confirm */
    enterImageUrl(index: number) {
        const field = scanFields(this.view)[index];
        if (field?.kind !== 'img' || !this.#imgLive(field)) return;
        const current = field.confirm ? this.pendingImages[index] ?? field.value ?? '' : field.value ?? '';
        const entered = prompt('Image URL', current);
        if (entered === null) return;
        const url = entered.trim();
        if (!url || url === current) return;
        if (!isImageUrl(url)) {
            alert('Enter an image URL (https://…).');
            return;
        }
        if (field.confirm) this.pendingImages = { ...this.pendingImages, [index]: url };
        else this.keepChangeable(index, url);
    }

    /** The typed value goes to the server and leaves the box; only ******** stays. A confirmed box is then closed */
    async #saveSecret(box: HTMLInputElement) {
        const value = box.value;
        const secrets = this.#host().secrets;
        if (!value || !secrets || !(await secrets.save(box.dataset.name!, value))) return;
        this.#maskSecret(box);
        box.placeholder = '********';
        const buttons = box.parentElement!.querySelectorAll<HTMLButtonElement>('button');
        if (box.dataset.confirm) {
            box.disabled = true;
            buttons.forEach((b) => b.remove());
        } else buttons.forEach((b) => (b.hidden = false));
    }

    #maskSecret(box: HTMLInputElement) {
        box.value = '';
        box.type = 'password';
        const show = box.parentElement!.querySelector('[data-secret="show"]');
        if (show) show.textContent = 'Show';
    }

    async #secretButton(button: HTMLButtonElement) {
        const box = button.parentElement!.querySelector('input')!;
        const secrets = this.#host().secrets;
        if (!secrets) return;
        if (button.dataset.secret === 'confirm') {
            if (!box.value) alert('Enter a value.');
            else if (confirm(`Confirm ${box.dataset.name}? It cannot be shown or changed afterwards.`)) await this.#saveSecret(box);
        } else if (button.dataset.secret === 'copy') await secrets.copy(box.dataset.name!);
        else if (box.type === 'text') this.#maskSecret(box);
        else {
            const value = await secrets.reveal(box.dataset.name!);
            if (value === null) return;
            box.type = 'text';
            box.value = value;
            button.textContent = 'Hide';
        }
    }

    handleBodyChange = (e: Event) => {
        const box = e.target as HTMLInputElement | HTMLTextAreaElement | null;
        if (box?.classList.contains('field-secret')) {
            // A Confirm box is saved by its button only
            if (!box.dataset.confirm) this.#saveSecret(box as HTMLInputElement);
            return;
        }
        const slotEl = box?.closest?.('.field-slot[data-changeable]') as HTMLElement | null;
        if (!box || !slotEl || !this.changeableLive) return;
        const index = Number(slotEl.dataset.field);
        const field = scanFields(this.view)[index];
        if (!field || field.confirm) return;
        if (field.kind === 'check') this.keepChangeable(index, (box as HTMLInputElement).checked);
        else if (field.kind === 'radio') {
            if ((box as HTMLInputElement).checked) this.keepChangeable(index, true);
        } else if (field.kind === 'slider' || field.kind === 'select') {
            if (box.value !== '') this.keepChangeable(index, box.value);
        } else if (field.kind === 'calc') {
            const problem = box.value === '' ? null : validateFormula(box.value);
            if (problem) {
                alert(problem);
                return;
            }
            this.keepChangeable(index, box.value);
        } else {
            const problem = box.value === '' ? null : validateInput(field.input!, box.value);
            if (problem) {
                alert(problem);
                return;
            }
            this.keepChangeable(index, box.value);
        }
    };

    async saveField(index: number, value: string | boolean) {
        try {
            const view = this.view;
            const saved = await this.#signer()!.fill!(index, value);
            // The server's copy does not have the changeable values still on screen: keep them
            const kept = applyChangeableValues(fieldView(saved), changeableValues(view));
            // A confirmed field is gone: images waiting after it move up by the fields that went
            const gone = scanFields(view).length - scanFields(fieldView(saved)).length;
            const pending: Record<number, string> = {};
            for (const [key, url] of Object.entries(this.pendingImages)) {
                const n = Number(key);
                if (n < index) pending[n] = url;
                else if (n > index) pending[n - gone] = url;
            }
            this.pendingImages = pending;
            this.#emit(kept === null ? saved : this.#store(kept, saved));
        } catch (err) {
            console.error('Saving the field failed:', err);
            alert(err instanceof Error ? err.message : 'Could not save.');
        }
    }

    commitField(slotEl: HTMLElement) {
        const index = Number(slotEl.dataset.field);
        const field = scanFields(this.view)[index];
        if (!field) return;
        if (field.kind === 'img') {
            const url = this.pendingImages[index] ?? field.value;
            if (!url) {
                alert('Enter an image URL.');
                return;
            }
            this.saveField(index, url);
            return;
        }
        if (field.kind === 'check') {
            this.saveField(index, (slotEl.querySelector('input') as HTMLInputElement).checked);
        } else if (field.kind === 'slider') {
            this.saveField(index, (slotEl.querySelector('input') as HTMLInputElement).value);
        } else if (field.kind === 'select') {
            const value = (slotEl.querySelector('select') as HTMLSelectElement).value;
            if (value === '') {
                alert('Select an option.');
                return;
            }
            this.saveField(index, value);
        } else if (field.kind === 'radio') {
            // The Confirm button sits on the last option; the selected one is whichever radio of the group is on
            const picked = slotEl.closest(ROOT)?.querySelector(`input[name="${(slotEl.querySelector('input') as HTMLInputElement).name}"]:checked`) as HTMLInputElement | null;
            if (!picked) {
                alert('Select an option.');
                return;
            }
            this.saveField(Number(picked.dataset.field), true);
        } else if (field.kind === 'calc') {
            const value = (slotEl.querySelector('input') as HTMLInputElement).value;
            const problem = value === '' ? 'Enter a formula.' : validateFormula(value);
            if (problem) {
                alert(problem);
                return;
            }
            this.saveField(index, value);
        } else {
            const box = slotEl.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement;
            const problem = validateInput(field.input!, box.value);
            if (problem) {
                alert(problem);
                return;
            }
            this.saveField(index, box.value);
        }
    }

    /** Opens the mail app (to the button's addresses) with the whole Markdown as the body (the YAML frontmatter is not Markdown: left out) */
    openMailto(to: string[]) {
        const body = this.markdown.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').replace(/^\s+/, '');
        const a = document.createElement('a');
        a.href = `mailto:${to.join(',')}?body=${encodeURIComponent(body)}`;
        a.click();
    }

    /** Opens a skill button's dialog, which runs its Skill at once */
    openSkill(index: number) {
        const field = scanFields(this.view)[index];
        if (field?.kind !== 'skill' || !this.changeableLive || this.skillDialog) return;
        this.skillDialog = { index, skill: field.skill!, prompt: field.prompt!, variable: field.variable ?? null };
    }

    closeSkill() {
        this.skillDialog = null;
    }

    /** Runs the open dialog's Skill with `prompt` and the whole document: a stream of SkillEvent lines */
    async runSkill(prompt: string, signal: AbortSignal): Promise<Response> {
        const dialog = this.skillDialog!;
        // Changes still being saved go first, so the Skill reads the document as it is on screen
        await this.#changeableQueue;
        const signer = this.#signer();
        if (signer?.runSkill) return signer.runSkill(dialog.index, prompt, signal);
        return fetch('/api/run-skill', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...aiRequestHeaders() },
            body: JSON.stringify({ skill: dialog.skill, prompt, variable: dialog.variable, markdown: this.markdown }),
            signal
        });
    }

    /**
     * Apply: the document is replaced with the Markdown the Skill returned (if it returned one), then a `ret = ` button's
     * value goes to MarkdownAI.vars.ret with a `markdownai:skill` event, once the new document is on screen
     */
    async applySkill(result: SkillRunResult) {
        const dialog = this.skillDialog!;
        if (result.markdown !== null) {
            const signer = this.#signer();
            this.#emit(signer?.applySkill ? await signer.applySkill(result) : result.markdown);
            await tick();
            // The new document's scripts run after it is rendered
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (dialog.variable && result.value !== null) deliverSkillValue(dialog.variable, result.value);
        this.skillDialog = null;
    }

    /** New: a page right after `page`; Delete: page `page`, once the user says OK */
    async editPage(action: 'new' | 'delete', page: number) {
        if (!page) return;
        if (action === 'delete' && !confirm('Delete this page? This cannot be undone.')) return;
        // Changes still being saved go first, so the page change is made on top of them
        await this.#changeableQueue;
        const signer = this.#signer();
        // Field numbers change with the pages
        this.pendingImages = {};
        try {
            let next: string;
            if (signer?.editPage) next = await signer.editPage(action, page);
            else {
                const done = action === 'new' ? insertPage(this.markdown, page) : deletePage(this.markdown, page);
                if (!done.ok) throw new Error(done.error);
                next = done.markdown;
            }
            this.#emit(next);
        } catch (err) {
            console.error('Changing the page failed:', err);
            alert(err instanceof Error ? err.message : action === 'new' ? 'Could not add the page.' : 'Could not delete the page.');
        }
    }

    handleBodyClick = (e: MouseEvent) => {
        const secretButton = (e.target as HTMLElement | null)?.closest?.('[data-secret]') as HTMLButtonElement | null;
        if (secretButton) {
            this.#secretButton(secretButton);
            return;
        }
        const imgButton = (e.target as HTMLElement | null)?.closest?.('.field-img-url, .field-img-remove') as HTMLButtonElement | null;
        if (imgButton) {
            const slotEl = imgButton.closest('.field-slot') as HTMLElement | null;
            const index = Number(slotEl?.dataset.field);
            const field = scanFields(this.view)[index];
            if (field?.kind !== 'img' || !this.#imgLive(field)) return;
            if (imgButton.classList.contains('field-img-url')) this.enterImageUrl(index);
            else this.keepChangeable(index, '');
            return;
        }
        const skillButton = (e.target as HTMLElement | null)?.closest?.('.field-skill') as HTMLButtonElement | null;
        if (skillButton) {
            this.openSkill(Number(skillButton.dataset.field));
            return;
        }
        const pageButton = (e.target as HTMLElement | null)?.closest?.('.field-page') as HTMLButtonElement | null;
        if (pageButton) {
            const field = scanFields(this.view)[Number(pageButton.dataset.field)];
            if (!field?.page || !this.pagesLive) return;
            this.editPage(field.page, pageOfLine(this.view, field.line));
            return;
        }
        const mail = (e.target as HTMLElement | null)?.closest?.('.field-mailto') as HTMLButtonElement | null;
        if (mail) {
            const slotEl = mail.closest('.field-slot') as HTMLElement | null;
            const index = Number((slotEl ?? mail).dataset.field);
            const field = scanFields(this.view)[index];
            if (field?.kind !== 'button') return;
            // The Confirm version is sent once: it is replaced with "Sent by email to … on …"
            if (field.confirm) {
                if (!this.fieldsLive) return;
                this.openMailto(field.mailto!);
                this.saveField(index, sentAt());
            } else this.openMailto(field.mailto!);
            return;
        }
        const ok = (e.target as HTMLElement | null)?.closest?.('.field-ok') as HTMLElement | null;
        if (ok && this.fieldsLive) {
            // A text field's button sits in its slot; a check box / radio button sits after the label
            const slot = (ok.closest('.field-slot') ?? ok.closest(ROOT)?.querySelector(`.field-slot[data-field="${ok.dataset.field}"]`)) as HTMLElement | null;
            if (slot) this.commitField(slot);
            return;
        }
        const again = (e.target as HTMLElement | null)?.closest?.('[data-cslot]') as HTMLElement | null;
        if (again) {
            if (!this.slotIsSignable(Number(again.dataset.cslot), true)) return;
            this.signingChangeable = true;
            this.signingSlot = Number(again.dataset.cslot);
            return;
        }
        const el = (e.target as HTMLElement | null)?.closest?.('.sign-pending') as HTMLElement | null;
        if (!el || !this.slotIsSignable(Number(el.dataset.slot))) return;
        // The last signature completes the document and locks its fields
        if (this.signKinds.length === 1 && hasConfirmFields(this.view)) {
            alert('Fill in every field before the last signature.');
            return;
        }
        this.signingSlot = Number(el.dataset.slot);
    };

    #sliderHtml(field: FieldMarker, off: string) {
        return `<input class="field-range" type="range" min="${field.range!.min}" max="${field.range!.max}" step="1" value="${field.value}"${off}><output class="field-range-value">${field.value}</output>`;
    }

    #selectHtml(field: FieldMarker, off: string): string {
        const none = field.selected! < 0 ? '<option value="" disabled selected>Select…</option>' : '';
        const options = field.options!.map((o, i) => `<option value="${i}"${i === field.selected ? ' selected' : ''}>${attr(o)}</option>`).join('');
        return `<select class="field-input"${off}>${none}${options}</select>`;
    }

    /** Whether an image field's URL can be set now */
    #imgLive(field: FieldMarker): boolean {
        return field.confirm ? this.fieldsLive : this.changeableLive;
    }

    /**
     * An image field: an Image URL button, or the image as a plain Markdown image (so it looks like any other image)
     * followed by Change and Remove (changeable) or Change and Confirm (a Confirm field's uploaded image)
     */
    #imgHtml(field: FieldMarker): string {
        const n = field.index;
        const off = this.#imgLive(field) ? '' : ' disabled';
        const url = field.confirm ? this.pendingImages[n] ?? field.value ?? '' : field.value ?? '';
        if (!isImageUrl(url)) {
            return `<span class="field-slot field-img" data-field="${n}"><button type="button" class="field-img-url"${off}>Image URL</button></span>`;
        }
        const last = field.confirm ? `<button type="button" class="field-ok"${off}>Confirm</button>` : `<button type="button" class="field-img-remove"${off}>Remove</button>`;
        return `![](${url})<span class="field-slot field-img" data-field="${n}"><button type="button" class="field-img-url"${off}>Change</button>${last}</span>`;
    }

    /** A skill button: the Skill's name, and its prompt (and variable) on hover */
    #skillHtml(field: FieldMarker): string {
        const off = this.changeableLive ? '' : ' disabled';
        const title = `${field.variable ? `${field.variable} = ` : ''}${field.prompt ?? ''}`;
        return `<button type="button" class="field-skill" data-field="${field.index}" title="${attr(title)}"${off}>▶ ${attr(field.skill ?? '')}</button>`;
    }

    /** A calc result, shown as text */
    #calcHtml(result: string | undefined): string {
        return `<span class="field-calc">${attr(result ?? '')}</span>`;
    }

    /** A formula box: a changeable calc keeps its formula in it, a Confirm calc starts with the formula after its `=` (or empty) */
    #formulaHtml(field: FieldMarker, off: string): string {
        return `<input class="field-input field-formula" type="text" value="${attr(field.value ?? '')}" placeholder="B2*C2" spellcheck="false" autocomplete="off"${off}>`;
    }

    #renderChangeableField(field: FieldMarker, results: Map<number, string>): string {
        const off = this.changeableLive ? '' : ' disabled';
        const n = field.index;
        const slot = (inner: string) => `<span class="field-slot" data-field="${n}" data-changeable="1">${inner}</span>`;
        if (field.page) {
            const label = field.page === 'new' ? 'New' : 'Delete';
            return `<button type="button" class="field-page" data-field="${n}" data-page="${field.page}"${this.pagesLive ? '' : ' disabled'}>${label}</button>`;
        }
        if (field.kind === 'skill') return this.#skillHtml(field);
        // Mailto changes nothing, so anyone can use it at any time
        if (field.kind === 'button') return `<button type="button" class="field-mailto" data-field="${n}">Mailto</button>`;
        if (field.kind === 'img') return this.#imgHtml(field);
        if (field.kind === 'calc') return slot(`${this.#formulaHtml(field, off)}${this.#calcHtml(results.get(field.start))}`);
        if (field.kind === 'slider') return slot(this.#sliderHtml(field, off));
        if (field.kind === 'select') return slot(this.#selectHtml(field, off));
        if (field.kind === 'check') return slot(`<input class="field-toggle" type="checkbox"${field.checked ? ' checked' : ''}${off}>`);
        if (field.kind === 'radio') return slot(`<input class="field-toggle" type="radio" name="field-group-${field.group}" data-field="${n}"${field.checked ? ' checked' : ''}${off}>`);
        const spec = field.input!;
        const value = field.value ?? '';
        if (spec.type === 'date') return slot(`<input class="field-input" type="date" value="${attr(value)}"${off}>`);
        if (spec.type === 'time') return slot(`<input class="field-input" type="time" value="${attr(value)}"${off}>`);
        if (spec.type === 'textarea') return slot(`<textarea class="field-input" rows="4"${off}>${attr(value).replace(/\r?\n/g, '&#10;')}</textarea>`);
        const maxlength = spec.length === null ? '' : ` maxlength="${spec.length}"`;
        return slot(`<input class="field-input" type="text" value="${attr(value)}"${maxlength}${spec.type === 'digits' ? ' inputmode="numeric" pattern="[0-9]*"' : ''}${off}>`);
    }

    #secretHtml(field: FieldMarker): string {
        const secrets = this.#host().secrets;
        const has = !!secrets?.has(field.name!);
        const off = !secrets ? ' disabled title="Works in a document with secret: true"' : field.confirm && has ? ' disabled' : '';
        const button = (action: string, label: string, hidden = false) => `<button type="button" class="field-ok" data-secret="${action}"${hidden ? ' hidden' : ''}>${label}</button>`;
        const buttons = !secrets ? '' : field.confirm ? (has ? '' : button('confirm', 'Confirm')) : button('show', 'Show', !has) + button('copy', 'Copy', !has);
        return `<span class="field-slot"><input class="field-input field-secret" type="password" data-name="${field.name}"${field.confirm ? ' data-confirm="1"' : ''} aria-label="${field.name}" autocomplete="new-password" placeholder="${has ? '********' : 'Not set'}"${off}>${buttons}</span>`;
    }

    #renderField(field: FieldMarker, results: Map<number, string>): string {
        if (field.kind === 'secret') return this.#secretHtml(field);
        if (!field.confirm) return this.#renderChangeableField(field, results);
        const off = this.fieldsLive ? '' : ' disabled';
        const n = field.index;
        // A check box or radio is followed by its label, so its Confirm button goes at the end of the label (see placeOkButtons)
        if (field.kind === 'check') {
            return `<span class="field-slot" data-field="${n}"><input class="field-toggle" type="checkbox"${field.checked ? ' checked' : ''}${off}></span>${okMark(n)}`;
        }
        if (field.kind === 'radio') {
            const mark = field.lastInGroup ? okMark(n) : '';
            return `<span class="field-slot" data-field="${n}"><input class="field-toggle" type="radio" name="field-group-${field.group}" data-field="${n}"${field.checked ? ' checked' : ''}${off}></span>${mark}`;
        }
        if (field.kind === 'button') return `<span class="field-slot" data-field="${n}"><button type="button" class="field-mailto"${off}>Mailto</button></span>`;
        if (field.kind === 'img') return this.#imgHtml(field);
        const ok = `<button type="button" class="field-ok"${off}>Confirm</button>`;
        // Its result is shown before Confirm, so what is confirmed can be seen
        if (field.kind === 'calc') return `<span class="field-slot" data-field="${n}">${this.#formulaHtml(field, off)}${this.#calcHtml(results.get(field.start))}${ok}</span>`;
        if (field.kind === 'slider') return `<span class="field-slot" data-field="${n}">${this.#sliderHtml(field, off)}${ok}</span>`;
        if (field.kind === 'select') return `<span class="field-slot" data-field="${n}">${this.#selectHtml(field, off)}${ok}</span>`;
        const spec = field.input!;
        // The value written after `=` is where the box starts
        const value = field.value ?? '';
        let box: string;
        if (spec.type === 'date') box = `<input class="field-input" type="date" value="${attr(value)}"${off}>`;
        else if (spec.type === 'time') box = `<input class="field-input" type="time" value="${attr(value)}"${off}>`;
        else if (spec.type === 'textarea') box = `<textarea class="field-input" rows="4"${off}>${attr(value).replace(/\r?\n/g, '&#10;')}</textarea>`;
        else {
            const maxlength = spec.length === null ? '' : ` maxlength="${spec.length}"`;
            box = `<input class="field-input" type="text" value="${attr(value)}"${maxlength}${spec.type === 'digits' ? ' inputmode="numeric" pattern="[0-9]*"' : ''}${off}>`;
        }
        return `<span class="field-slot" data-field="${n}">${box}<button type="button" class="field-ok"${off}>Confirm</button></span>`;
    }

    /** Move each check box / radio Confirm mark past its label: to the end of the line, or of the table cell */
    #placeOkButtons(md: string): string {
        const off = this.fieldsLive ? '' : ' disabled';
        return md.replace(/\u0000OK(\d+)\u0000([^\r\n|\u0000]*?)([ \t]*)(?=\r?\n|\||\u0000|$)/g, (_m, n, label, tail) => `${label}<button type="button" class="field-ok" data-field="${n}"${off}>Confirm</button>${tail}`);
    }

    #renderSignSlot(slot: number): string {
        if (this.signErrorSlots.includes(slot)) {
            return `<span class="sign-slot sign-error" data-slot="${slot}">sign error</span>`;
        }
        const signable = this.slotIsSignable(slot);
        const title = signable ? 'Click to sign' : 'You cannot sign this slot';
        return `<span class="sign-slot sign-pending" data-slot="${slot}" data-signable="${signable}" title="${title}">✍ sign here</span>`;
    }

    #renderChangeableSlot(slot: number, url: string | null): string {
        const signable = this.slotIsSignable(slot, true);
        if (url) {
            const title = signable ? 'Click to sign again' : 'Signature';
            return `<span class="sign-slot sign-signed${signable ? ' sign-again' : ''}" data-cslot="${slot}" title="${title}"><img src="${attr(url)}" alt="signature"></span>`;
        }
        const title = signable ? 'Click to sign' : 'You cannot sign this slot';
        return `<span class="sign-slot sign-pending" data-cslot="${slot}" data-signable="${signable}" title="${title}">✍ sign here</span>`;
    }

    /** The view (frontmatter included) with every field replaced by its HTML; fields are numbered on the whole view, as the server does */
    renderFields(source: string = this.view): string {
        // Results are calculated on the view as it is; a confirmed calc (not a field) is held by a mark meanwhile
        // (a secret document holds every "<" as \u0002, see holdTags: a formula needs the real one; the positions stay the same)
        const results = calcResults(source.replace(/\u0002/g, '<'), this.#host().remote);
        const confirmed: string[] = [];
        const marked = replaceConfirmedCalcs(source, results, (r) => `\u0000CALC${confirmed.push(r) - 1}\u0000`);
        const byStart = new Map<number, string>();
        const fields = scanFields(source);
        scanFields(marked).forEach((f, i) => {
            const r = results.get(fields[i].start);
            if (r !== undefined) byStart.set(f.start, r);
        });
        const html = this.#placeOkButtons(replaceFieldMarkers(marked, (f) => this.#renderField(f, byStart)));
        return html.replace(/\u0000CALC(\d+)\u0000/g, (_m, n) => this.#calcHtml(confirmed[Number(n)]));
    }

    /** Seals, signatures and signature slots as HTML (slots are numbered in order, so pass the text with the frontmatter removed only) */
    renderSlots(md: string): string {
        // Seals pressed before the signature sit left-aligned in a row of inline boxes, so many of them wrap onto new lines
        let out = replaceStampImages(md, (url) => `<span class="sign-slot sign-stamp"><img src="${attr(url)}" alt="seal"></span>`);
        out = replaceSignedImages(out, (url) => `<span class="sign-slot sign-signed"><img src="${attr(url)}" alt="signature"></span>`);
        out = replaceSignMarkers(out, (slot) => this.#renderSignSlot(slot));
        return replaceChangeableSigns(out, (slot, _kind, url) => this.#renderChangeableSlot(slot, url));
    }
}
