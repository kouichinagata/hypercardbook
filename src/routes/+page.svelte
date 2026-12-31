<script lang="ts">
    import { onMount, tick, onDestroy } from 'svelte';
    import { goto, invalidateAll } from '$app/navigation';
    import { createBrowserClient } from '@supabase/ssr';
    import { env } from '$env/dynamic/public';
    import Bookshelf from '$lib/components/Bookshelf.svelte';
    import AiModelPicker from '$lib/components/AiModelPicker.svelte';
    import { AI_KEYS_CHANGED_EVENT, aiRequestHeaders } from '$lib/ai-model';
    import { loadPreviewHyperAiShell, hyperAiShellScript, setHyperAiShell, readHyperAiShellSettings, saveHyperAiShellOnServer, writeHyperAiShellSettings } from '$lib/hyperaishell';
    import { nextDisabledPluginIds, resolveActivePluginIds } from '$lib/plugins';
    import PublicSearchMenu from '$lib/components/PublicSearchMenu.svelte';
    import { MAX_MINI_APPS } from '$lib/mini-app';
    import { dev } from '$app/environment';
    import { CONTENT_KINDS, DOCUMENT_SELECTION_RESULT, readDocumentSelection, matchesDocumentSelection, selectionPublicType, toHyperRoboAppKind, type DocumentSelection, type SelectionKind } from '$lib/paperobo-document-selection';
    import Book from '$lib/components/Book.svelte';
    import Card from '$lib/components/Card.svelte';
    import { LANGUAGES } from '$lib/languages';
    import { activePromotionFromUser, effectivePlanFromUser } from '$lib/plan';
    import { DDC_CLASSES } from '$lib/ddc';
    import { SKILL_DESCRIPTION_MAX, normalizeSkillName, serializeSkillMd, validateSkill, type SkillFile } from '$lib/skill-md';
    import { driver } from 'driver.js';
    import 'driver.js/dist/driver.css';

    let { data } = $props();

    // Shelf books arrive streamed from the server (see +page.server.ts). The last
    // loaded list stays on screen while a reload is in flight, so nothing flickers.
    let shelfBooks = $state<any[]>([]);
    let booksLoaded = $state(false);
    let booksLoadFailed = $state(false);
    let lastBooksLoadAt = 0;
    // Books removed from the shelf before the server confirmed it (deleting or deleted).
    let hiddenBookIds = $state<string[]>([]);
    $effect(() => {
        const pending = data.books;
        let cancelled = false;
        Promise.resolve(pending).then(
            (list) => {
                if (cancelled) return;
                shelfBooks = list;
                booksLoaded = true;
                booksLoadFailed = false;
                lastBooksLoadAt = Date.now();
            },
            (err) => {
                if (cancelled) return;
                console.error('Failed to load the bookshelf:', err);
                booksLoaded = true;
                booksLoadFailed = shelfBooks.length === 0;
            }
        );
        return () => { cancelled = true; };
    });
    let allBooks = $derived(hiddenBookIds.length ? shelfBooks.filter((b: any) => !hiddenBookIds.includes(b.id)) : shelfBooks);

    // Short status shown while a book is being deleted, then briefly after.
    let shelfNotice = $state<{ text: string; kind: 'busy' | 'done' | 'error' } | null>(null);
    let shelfNoticeTimer: ReturnType<typeof setTimeout> | undefined;
    function showShelfNotice(text: string, kind: 'busy' | 'done' | 'error') {
        clearTimeout(shelfNoticeTimer);
        shelfNotice = { text, kind };
        if (kind !== 'busy') shelfNoticeTimer = setTimeout(() => { shelfNotice = null; }, kind === 'error' ? 5000 : 2500);
    }

    // Initialize Supabase browser client for logout action
    const supabase = createBrowserClient(
        env.PUBLIC_SUPABASE_URL || '',
        env.PUBLIC_SUPABASE_ANON_KEY || ''
    );

    async function handleLogout() {
        const { error } = await supabase.auth.signOut();
        if (error) {
            console.error('Logout error:', error);
        } else {
            window.location.reload();
        }
    }

    // Prompt and Selection states
    let prompt = $state('');
    let isSubmitting = $state(false);
    let selectedBookId = $state('');
    let selectedMode = $state('card'); // 'book' or 'card'
    let textareaEl = $state<HTMLTextAreaElement | null>(null);
    let formEl = $state<HTMLFormElement | null>(null);

    // Web Search toggle
    let webSearchEnabled = $state(false);
    let imageGenEnabled = $state(false);
    // Plan mode: 汎用AIとして相談するだけ。本・Card は作成も更新もしない
    let planMode = $state(false);

    // Plan mode は再読み込み・別タブでも維持する（ユーザーが自分で解除するまで ON のまま）
    const PLAN_MODE_KEY = 'hcb_plan_mode';
    let planModeLoaded = false;
    $effect(() => {
        const on = planMode;
        if (!planModeLoaded) return;
        try { localStorage.setItem(PLAN_MODE_KEY, on ? '1' : '0'); } catch {}
    });
    let showCreateMenu = $state(false);
    let isPaidPlan = $derived(
        ['standard', 'pro', 'enterprise'].includes(effectivePlanFromUser(data.session?.user))
    );
    let isProPlan = $derived(
        ['pro', 'enterprise'].includes(effectivePlanFromUser(data.session?.user))
    );
    let maxStorageBytes = $derived.by(() => {
        const plan = effectivePlanFromUser(data.session?.user);
        if (plan === 'enterprise') return 1 * 1024 * 1024 * 1024; // 1GB
        if (plan === 'pro') return 1 * 1024 * 1024 * 1024; // 1GB
        if (plan === 'standard') return 200 * 1024 * 1024; // 200MB
        return 20 * 1024 * 1024; // 20MB
    });
    let maxStorageText = $derived.by(() => {
        const plan = effectivePlanFromUser(data.session?.user);
        if (plan === 'enterprise') return '1GB';
        if (plan === 'pro') return '1GB';
        if (plan === 'standard') return '200MB';
        return '20MB';
    });

    // Attached files state
    interface AttachedFile {
        id: string;
        type: 'image' | 'text';
        name: string;
        url?: string;
        content?: string;
        status: 'uploading' | 'loading' | 'success' | 'error';
        error?: string;
    }
    let attachedFiles = $state<AttachedFile[]>([]);
    let previewImage = $state<{ url: string; name: string } | null>(null);
    $effect(() => {
        if (!previewImage) return;
        const close = (e: KeyboardEvent) => { if (e.key === 'Escape') previewImage = null; };
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    });
    let fileInputEl = $state<HTMLInputElement | null>(null);

    async function processAndUploadImage(file: File): Promise<string> {
        const compressedBlob = await compressImage(file);
        const sessionUser = data.session?.user;
        const userId = sessionUser?.id || 'guest';

        if (userId !== 'guest') {
            const { data: files, error: listError } = await supabase.storage
                .from('HyperCardBookBucket')
                .list(userId, { limit: 1000 });

            if (listError) {
                console.error('Failed to list storage files:', listError);
            } else if (files) {
                let totalSize = 0;
                for (const f of files) {
                    totalSize += f.metadata?.size || 0;
                }
                const limitBytes = maxStorageBytes;
                if (totalSize + compressedBlob.size > limitBytes) {
                    throw new Error(`Storage limit (${maxStorageText}) reached. Cannot upload.`);
                }
            }
        }
        
        const cleanName = file.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
        const fileName = `${crypto.randomUUID()}_${cleanName}.webp`;
        const filePath = `${userId}/${fileName}`;

        const { error: uploadError } = await supabase.storage
            .from('HyperCardBookBucket')
            .upload(filePath, compressedBlob, {
                contentType: 'image/webp',
                cacheControl: '3600'
            });

        if (uploadError) {
            throw uploadError;
        }

        const { data: publicUrlData } = supabase.storage
            .from('HyperCardBookBucket')
            .getPublicUrl(filePath);

        return publicUrlData.publicUrl;
    }

    async function handleAttachedFilesChange(e: Event) {
        const input = e.target as HTMLInputElement;
        if (!input.files || input.files.length === 0) return;
        
        const files = Array.from(input.files);
        
        for (const file of files) {
            const id = crypto.randomUUID();
            const isImage = file.type.startsWith('image/');
            const type = isImage ? 'image' : 'text';
            
            const newAttached: AttachedFile = {
                id,
                type,
                name: file.name,
                status: isImage ? 'uploading' : 'loading'
            };
            attachedFiles = [...attachedFiles, newAttached];
            
            if (isImage) {
                try {
                    const url = await processAndUploadImage(file);
                    attachedFiles = attachedFiles.map(f => 
                        f.id === id ? { ...f, status: 'success', url } : f
                    );
                } catch (err: any) {
                    console.error('Attached image upload failed:', err);
                    attachedFiles = attachedFiles.map(f => 
                        f.id === id ? { ...f, status: 'error', error: err.message || 'Upload failed' } : f
                    );
                }
            } else {
                const reader = new FileReader();
                reader.onload = (event) => {
                    const content = event.target?.result as string;
                    attachedFiles = attachedFiles.map(f => 
                        f.id === id ? { ...f, status: 'success', content } : f
                    );
                };
                reader.onerror = (err) => {
                    console.error('File read error:', err);
                    attachedFiles = attachedFiles.map(f => 
                        f.id === id ? { ...f, status: 'error', error: 'Failed to read file' } : f
                    );
                };
                reader.readAsText(file);
            }
        }
        
        input.value = '';
    }

    async function removeAttachedFile(id: string) {
        const fileToRemove = attachedFiles.find(f => f.id === id);
        if (!fileToRemove) return;
        
        attachedFiles = attachedFiles.filter(f => f.id !== id);
        
        if (fileToRemove.type === 'image' && fileToRemove.status === 'success' && fileToRemove.url) {
            try {
                const urlParts = fileToRemove.url.split('/HyperCardBookBucket/');
                if (urlParts.length > 1) {
                    const filePath = decodeURIComponent(urlParts[1]);
                    await supabase.storage
                        .from('HyperCardBookBucket')
                        .remove([filePath]);
                }
            } catch (err) {
                console.error('Failed to delete file from storage on removal:', err);
            }
        }
    }

    // Bookshelf theme state
    let uiTheme = $state('dark');

    // Onboarding & Localization states
    let showOnboardingModal = $state(false);

    // One-popover guide on the prompt form, shown until the user keeps "Don't show this again" checked.
    const GUIDE_DONE_KEY = 'hcb_tour_done';
    function maybeShowGuide() {
        if (!data.currentUserId || showOnboardingModal) return;
        const params = new URLSearchParams(window.location.search);
        if (params.has('prompt') || params.has('launch_robo') || params.has('mini_app_select') || documentSelection) return;
        try {
            if (localStorage.getItem(GUIDE_DONE_KEY) === '1') return;
        } catch {
            return;
        }
        const target = document.getElementById('tour-prompt');
        if (!target) return;
        let dontShowAgain = false;
        const guide = driver({
            showProgress: false,
            showButtons: ['next'],
            doneBtnText: 'OK',
            popoverClass: 'hcb-guide-popover',
            steps: [{
                element: target,
                popover: {
                    description:
                        '<p>With AI, you can create in Card mode (web documents) or Book mode (slides and book-style Markdown).</p>' +
                        '<p>Press New without entering a prompt to open the Markdown editor (the Monaco editor in Card mode).</p>',
                    side: 'bottom',
                    align: 'center'
                }
            }],
            onPopoverRender: (popover) => {
                const label = document.createElement('label');
                label.className = 'hcb-guide-dont-show';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = dontShowAgain;
                checkbox.addEventListener('change', () => { dontShowAgain = checkbox.checked; });
                label.append(checkbox, document.createTextNode(" Don't show this again"));
                popover.footer.insertBefore(label, popover.footer.firstChild);
            },
            onDestroyed: () => {
                try {
                    if (dontShowAgain) localStorage.setItem(GUIDE_DONE_KEY, '1');
                    else localStorage.removeItem(GUIDE_DONE_KEY);
                } catch {}
            }
        });
        guide.drive();
    }
    let onboardingNickname = $state('');
    let onboardingLanguage = $state('en');

    function buildInitialBiography(displayName: string): string {
        const name = displayName.trim();
        if (!name) return '';

        return `## About the Author\n\n${name} is an author on HyperCardBook, sharing ideas and stories through interactive books.`;
    }
    
    let currentLanguage = $state('en');

    const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    // The preview calls the author's HyperAIShell server with the same ticket others get from a saved Card.
    // On first load the page's HTML sets it (hyperAiShellScript below); this sets it when the app moves here
    $effect.pre(() => { setHyperAiShell(data.hyperAiShell); });
    onMount(() => {
        try {
            if (localStorage.getItem(PLAN_MODE_KEY) === '1') {
                planMode = true;
            }
        } catch {}
        planModeLoaded = true;
        if (publicBooksList.length === 0 && data.publicBooks?.length) {
            publicBooksList = [...data.publicBooks];
        }
        if (data.hasMorePublic !== undefined) {
            hasMorePublic = data.hasMorePublic;
        }

        const savedTheme = localStorage.getItem('shelf-theme');
        if (savedTheme) {
            uiTheme = savedTheme;
        }
        document.documentElement.setAttribute('data-theme', uiTheme);

        // Determine default language
        const savedLang = localStorage.getItem('reader-lang');
        if (savedLang) {
            currentLanguage = savedLang;
        } else if (data.session?.user?.user_metadata?.language) {
            currentLanguage = data.session.user.user_metadata.language;
        } else {
            const browserLang = (navigator.language || 'en').toLowerCase();
            const matched = LANGUAGES.find(l => browserLang.startsWith(l.code.toLowerCase()) || l.code.toLowerCase().startsWith(browserLang));
            currentLanguage = matched ? matched.code : 'en';
        }

        // Check onboarding trigger (new logins with empty profile data)
        if (data.session?.user) {
            const metadata = data.session.user.user_metadata || {};
            activePluginIds = resolveActivePluginIds(metadata);
            disabledPluginIds = metadata.disabled_plugin_ids || [];
            
            if (!metadata.nickname || !metadata.language) {
                onboardingNickname = metadata.nickname || metadata.full_name || metadata.name || data.session.user.email?.split('@')[0] || '';
                onboardingLanguage = currentLanguage;
                showOnboardingModal = true;
            }
        }

        // Refresh the bookshelf after returning from an editor tab so saved,
        // renamed, recolored, published, or deleted books are shown immediately.
        // Skipped right after a load, and for short blurs such as a confirm() dialog,
        // so the whole shelf is not reloaded over and over.
        let blurredAt = 0;
        const handleWindowBlur = () => { blurredAt = Date.now(); };
        const handleWindowFocus = () => {
            const now = Date.now();
            const awayMs = blurredAt ? now - blurredAt : Infinity;
            blurredAt = 0;
            if (awayMs < 3000 || now - lastBooksLoadAt < 5000 || deletingBookCount > 0) return;
            invalidateAll();
        };
        window.addEventListener('blur', handleWindowBlur);
        window.addEventListener('focus', handleWindowFocus);
        const closeCreateMenu = (event: MouseEvent) => {
            const target = event.target as Element | null;
            if (target?.closest('.create-menu-wrapper')) return;
            showCreateMenu = false;
        };
        const closeCreateMenuOnEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') showCreateMenu = false;
        };
        window.addEventListener('click', closeCreateMenu);
        window.addEventListener('keydown', closeCreateMenuOnEscape);

        // Check launch_robo URL parameter and auto-launch if present
        const urlParams = new URLSearchParams(window.location.search);
        const launchRoboId = urlParams.get('launch_robo');
        if (launchRoboId) {
            // Wait for the streamed shelf before looking the RoboBook up.
            Promise.resolve(data.books).then((books: any[]) => {
                let roboBook = books.find((b: any) => b.id === launchRoboId || b.slug === launchRoboId);
                if (!roboBook && data.publicBooks) {
                    roboBook = data.publicBooks.find((b: any) => b.id === launchRoboId || b.slug === launchRoboId);
                }
                if (roboBook) {
                    openRoboBookView(roboBook);
                }
            }, () => {});
        }

        // PapeRoboの「＋追加」から: ?mini_app_select=1 （MiniAppを本棚から選ぶ）
        const documentRequest = readDocumentSelection(new URL(window.location.href), dev);
        if (documentRequest) {
            documentSelection = documentRequest;
            documentSelectionKind = documentRequest.category === 'content' ? null : documentRequest.category;
            void startMiniAppSelection();
        } else if (urlParams.get('mini_app_select') === '1') {
            void startMiniAppSelection();
        }

        // Launch parameters: ?prompt=...&mode=card|book&run=exec
        const urlPrompt = urlParams.get('prompt');
        const urlMode = urlParams.get('mode');
        if (urlMode === 'card' || urlMode === 'book') {
            selectedMode = urlMode;
        }
        if (urlPrompt?.trim()) {
            prompt = urlPrompt;
            const canExec = urlParams.get('run') === 'exec' && data.currentUserId && !showOnboardingModal;
            if (canExec) {
                launchWorkspace(urlPrompt.trim(), true);
            } else {
                tick().then(() => textareaEl?.focus());
            }
        }

        tick().then(maybeShowGuide);

        // Subscribe to realtime changes on the books table to auto-refresh bookshelf
        // (Removed to prevent high database egress from auto-refreshing markdown content)

        return () => {
            window.removeEventListener('focus', handleWindowFocus);
            window.removeEventListener('blur', handleWindowBlur);
            window.removeEventListener('click', closeCreateMenu);
            window.removeEventListener('keydown', closeCreateMenuOnEscape);
        };
    });

    async function saveOnboarding() {
        if (!onboardingNickname.trim()) {
            alert('Please enter a pen name.');
            return;
        }
        try {
            const metadata = data.session?.user?.user_metadata || {};
            const googleDisplayName = metadata.full_name || metadata.name || onboardingNickname.trim();
            const initialBiography = metadata.author_bio?.trim()
                ? metadata.author_bio
                : buildInitialBiography(googleDisplayName);
            const { error } = await supabase.auth.updateUser({
                data: {
                    nickname: onboardingNickname.trim(),
                    language: onboardingLanguage,
                    author_bio: initialBiography,
                    use_author_bio_in_book: metadata.use_author_bio_in_book ?? true
                }
            });
            if (error) throw error;
            showOnboardingModal = false;
            tick().then(maybeShowGuide);
            currentLanguage = onboardingLanguage;
            localStorage.setItem('reader-lang', onboardingLanguage);
            await invalidateAll();
        } catch (err: any) {
            console.error('Failed to save onboarding settings:', err);
            alert(`Failed to save settings: ${err.message || err}`);
        }
    }

    // PapeRoboへ移動（ログイン状態とAPIキーをURLハッシュで引き継ぐ）
    let logoMenuOpen = $state(false);
    let logoLongPressTimer: ReturnType<typeof setTimeout> | null = null;
    let logoLongPressed = false;

    function buildPapeRoboUrl() {
        let targetUrl = 'https://robo.hypercardbook.org/ai';
        if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
            targetUrl = 'http://localhost:5180/ai';
        }
        const hashParams: string[] = [];
        const session = data.session;
        if (session) {
            hashParams.push(`access_token=${encodeURIComponent(session.access_token)}`);
            hashParams.push(`refresh_token=${encodeURIComponent(session.refresh_token)}`);
        }
        for (const provider of ['openai', 'gemini', 'anthropic']) {
            const key = localStorage.getItem(`user_${provider}_api_key`)?.trim();
            if (key) hashParams.push(`sync_${provider}_api_key=${encodeURIComponent(key)}`);
        }
        const hsh = readHyperAiShellSettings();
        if (hsh.url && hsh.key) hashParams.push(`sync_hyperaishell_url=${encodeURIComponent(hsh.url)}`, `sync_hyperaishell_api_key=${encodeURIComponent(hsh.key)}`);
        return hashParams.length > 0 ? `${targetUrl}#${hashParams.join('&')}` : targetUrl;
    }

    function startLogoPress() {
        logoLongPressed = false;
        if (logoLongPressTimer) clearTimeout(logoLongPressTimer);
        logoLongPressTimer = setTimeout(() => {
            logoLongPressed = true;
            logoMenuOpen = true;
        }, 500);
    }

    function endLogoPress() {
        if (logoLongPressTimer) {
            clearTimeout(logoLongPressTimer);
            logoLongPressTimer = null;
        }
    }

    function handleLogoClick(e: MouseEvent) {
        if (logoLongPressed) {
            logoLongPressed = false;
            e.preventDefault();
            return;
        }
        logoMenuOpen = false;
        window.location.href = buildPapeRoboUrl();
    }

    function openPapeRoboInNewTab() {
        logoMenuOpen = false;
        window.open(buildPapeRoboUrl(), '_blank');
    }

    function toggleTheme() {
        uiTheme = uiTheme === 'dark' ? 'light' : 'dark';
        localStorage.setItem('shelf-theme', uiTheme);
        document.documentElement.setAttribute('data-theme', uiTheme);
    }

    // Handle prompt selection context toggles
    function handlePromptSelect(book: any) {
        if (selectedBookId === book.id) {
            selectedBookId = '';
        } else {
            selectedBookId = book.id;
            selectedMode = book.isCard ? 'card' : 'book';
            tick().then(() => {
                if (textareaEl) {
                    textareaEl.focus();
                }
            });
        }
    }

    // Submit handler
    function handleSubmit(e: SubmitEvent) {
        e.preventDefault();
        if (isSubmitting) return;

        const hasPending = attachedFiles.some(f => f.status === 'uploading' || f.status === 'loading');
        if (hasPending) {
            alert('Please wait for files to finish.');
            return;
        }

        const successFiles = attachedFiles.filter(f => f.status === 'success');
        const images = successFiles.filter(f => f.type === 'image');
        const texts = successFiles.filter(f => f.type === 'text');

        let finalPrompt = prompt.trim();
        if (successFiles.length > 0) {
            finalPrompt += '\n\n<!-- ATTACHMENTS_START -->';
            if (images.length > 0) {
                finalPrompt += '\n### Attached Images\n' + images.map(img => `![${img.name}](${img.url})`).join('\n');
            }
            if (texts.length > 0) {
                finalPrompt += '\n### Attached Texts\n' + texts.map(txt => `📄 ${txt.name}\n\`\`\`content\n${txt.content}\n\`\`\``).join('\n\n');
            }
            finalPrompt += '\n<!-- ATTACHMENTS_END -->';
        }

        launchWorkspace(finalPrompt, false, !finalPrompt && successFiles.length === 0);
    }

    // Store the prompt/options and open the workspace, which runs the prompt on mount
    function launchWorkspace(finalPrompt: string, replaceHistory = false, blank = false) {
        isSubmitting = true;
        try {
            if (blank) {
                sessionStorage.setItem('workspace_blank', '1');
            } else {
                sessionStorage.setItem('workspace_init_prompt', finalPrompt);
            }
            if (planMode) sessionStorage.setItem('workspace_plan_mode', '1');
            sessionStorage.setItem('workspace_web_search', String(webSearchEnabled));
            sessionStorage.setItem('workspace_image_gen', String(imageGenEnabled));
            sessionStorage.setItem('workspace_feature_source', 'home');
        } catch (err) {
            console.error('Failed to store prompt in sessionStorage:', err);
        }
        let targetUrl = `/workspace?mode=${selectedMode}`;
        if (selectedBookId) {
            targetUrl += `&id=${selectedBookId}`;
        }
        goto(targetUrl, { replaceState: replaceHistory });
    }

    // Edit handler
    function handleEditBook(book: any) {
        if (book.isStack) {
            openStackEditMode(book);
        } else if (book.playMode === 'robobook') {
            openRoboBookEditMode(book);
        } else {
            window.open(`/workspace?id=${book.id}`, '_blank');
        }
    }

    // Stack states
    // Hierarchical Stack navigation: ids of the stacks opened from the home shelf (root -> current)
    let stackPathIds = $state<string[]>([]);
    let activeStack = $derived.by(() => {
        const id = stackPathIds[stackPathIds.length - 1];
        return id ? (allBooks.find((b: any) => b.id === id) ?? null) : null;
    });
    let isStackSelectionMode = $state(false);
    let showStackModal = $state(false);
    let stackTitle = $state('HyperStack001');
    let stackDescription = $state('');
    let selectedStackBooks = $state<any[]>([]); // Array of { id, title, isCard }
    let editingStackId = $state(''); // Empty if creating a new stack

    let isRoboBookSelectionMode = $state(false);
    let selectedRoboBookItems = $state<any[]>([]); // Array of { id, title, playMode }
    let selectedRoboBookIds = $derived(selectedRoboBookItems.map(b => b.id));
    let roboBookTitle = $state('RoboBook001');
    let roboBookDescription = $state('');
    let hideHyperbook = $state(false);
    let showRoboBookModal = $state(false);
    let editingRoboBookId = $state('');
    let isRoboBookPublic = $state(false);
    let roboBookPublishedAt = $state<string | null>(null);
    let isSavingRoboBook = $state(false);

    let showRoboBookPublishModal = $state(false);
    let showRoboBookUnpublishModal = $state(false);
    let roboBookConfirmLegal = $state(false);

    function getNextRoboBookDefaultTitle() {
        let maxNum = 0;
        if (allBooks) {
            allBooks.forEach((b: any) => {
                if (b.playMode === 'robobook' && b.title) {
                    const match = b.title.match(/^(?:RoboBook|HyperRobo)(\d+)$/);
                    if (match) {
                        const num = parseInt(match[1], 10);
                        if (num > maxNum) {
                            maxNum = num;
                        }
                    }
                }
            });
        }
        const nextNum = maxNum + 1;
        const padded = String(nextNum).padStart(3, '0');
        return `RoboBook${padded}`;
    }

    function getNextStackDefaultTitle() {
        let maxNum = 0;
        if (allBooks) {
            allBooks.forEach((b: any) => {
                if (b.isStack && b.title) {
                    const match = b.title.match(/^HyperStack(\d+)$/);
                    if (match) {
                        const num = parseInt(match[1], 10);
                        if (num > maxNum) {
                            maxNum = num;
                        }
                    }
                }
            });
        }
        const nextNum = maxNum + 1;
        const padded = String(nextNum).padStart(3, '0');
        return `HyperStack${padded}`;
    }

    let showStackPublishModal = $state(false);
    let stackConfirmLegal = $state(false);
    let isStackPublic = $state(false);
    let stackPublishedAt = $state<string | null>(null);

    // MiniApp selection (opened from PapeRobo with ?mini_app_select=1): pick MiniApps for the PapeRobo list
    let documentSelection = $state<DocumentSelection | null>(null);
    let documentSelectionKind = $state<SelectionKind | null>(null);
    let selectionTitle = $derived(documentSelection ? documentSelection.category === 'card' ? 'HyperCard' : documentSelection.category === 'book' ? 'HyperBook' : 'HyperContent' : 'MiniApp');
    let selectionLimit = $derived(documentSelection?.limit ?? MAX_MINI_APPS);
    function matchesShelfSelection(book: any) { return documentSelection ? matchesDocumentSelection(book, documentSelectionKind) : book.isMiniApp; }
    function changeDocumentKind(kind: SelectionKind) {
        documentSelectionKind = kind; selectedMiniApps = []; pbTypeFilter = selectionPublicType(kind);
        void refreshPublicBooks();
    }
    let isMiniAppSelectionMode = $state(false);
    let showMiniAppModal = $state(false);
    let selectedMiniApps = $state<any[]>([]); // Array of { id, title }
    let isSavingMiniApp = $state(false);
    let miniAppSavedNotice = $state(false);
    let shelfSelecting = $derived(isStackSelectionMode || isMiniAppSelectionMode);
    let shelfSelectedIds = $derived(isMiniAppSelectionMode ? selectedMiniApps.map((b) => b.id) : selectedStackBooks.map((b) => b.id));

    let showPublicSection = $state(false);
    let publicBooksList = $state<any[]>([]);
    let hasMorePublic = $state(true);
    let isLoadingMorePublic = $state(false);
    let publicBooksRequestId = 0;
    let publicBooksAbortController: AbortController | undefined;
    let publicSearchTimerId: number | undefined;

    // Collapsible shelves (golden plates). Default: only Sample Books is closed.
    let collapsedShelves = $state<Record<string, boolean>>({ sample: true });
    function isShelfCollapsed(key: string) {
        // Everything must stay selectable while composing a Stack / RoboBook
        if (isStackSelectionMode || isRoboBookSelectionMode || isMiniAppSelectionMode) return false;
        return !!collapsedShelves[key];
    }
    function toggleShelf(key: string) {
        collapsedShelves[key] = !collapsedShelves[key];
    }

    const PUBLIC_CHUNK_SIZE = 100;

    let myBooksList = $derived(allBooks.filter((b: any) => !b.isSample && !b.isQuarkChoice));
    // Items already inside a stack live in that stack's hierarchy, not on the top shelf
    let topBooksList = $derived(
        isMiniAppSelectionMode
            ? myBooksList.filter((b: any) => matchesShelfSelection(b))
        : isStackSelectionMode || isRoboBookSelectionMode
            ? myBooksList
            : myBooksList.filter((b: any) => !stackedItemIds.has(b.id) && !stackedItemIds.has(b.slug))
    );
    let sampleBooksList = $derived(allBooks.filter((b: any) => b.isSample && (!isMiniAppSelectionMode || matchesShelfSelection(b))));
    let quarksChoiceList = $derived(allBooks.filter((b: any) => b.isQuarkChoice && (!isMiniAppSelectionMode || matchesShelfSelection(b))));

    /* ===== Public Books 絞り込み ===== */
    let pbTypeFilter = $state('all');
    let pbDdcMajor = $state('');
    let pbDdcMinor = $state('');
    let pbTitleQuery = $state('');
    let pbAuthorQuery = $state('');
    let pbDdcMinorOptions = $derived(DDC_CLASSES.find(c => c.code === pbDdcMajor)?.divisions || []);

    const PB_TYPE_FILTERS: { id: string; label: string }[] = [
        { id: 'all', label: 'All' },
        { id: 'book', label: 'Books' },
        { id: 'graphic', label: 'Graphic Books' },
        { id: 'robobook', label: 'RoboBooks' },
        { id: 'paperobo', label: 'HyperRobo (AI)' },
        { id: 'hypertv', label: 'Scenario Books' },
        { id: 'card', label: 'Card' },
        { id: 'miniapp', label: 'MiniApp' }
    ];

    let filteredPublicBooksList = $derived(documentSelection && isMiniAppSelectionMode ? publicBooksList.filter((b: any) => matchesShelfSelection(b)) : publicBooksList);
    let publicChunks = $derived.by(() => {
        const chunks: any[][] = [];
        for (let i = 0; i < filteredPublicBooksList.length; i += PUBLIC_CHUNK_SIZE) {
            chunks.push(filteredPublicBooksList.slice(i, i + PUBLIC_CHUNK_SIZE));
        }
        return chunks;
    });

    async function handleLoadPublicBooks() {
        showPublicSection = true;
        if (hasMorePublic) {
            await loadMorePublicBooks();
        }
    }

    function handlePublicTypeFilter(value: string) {
        pbTypeFilter = value;
        void refreshPublicBooks();
    }

    function handlePublicDdcMajor(value: string) {
        pbDdcMajor = value;
        pbDdcMinor = '';
        void refreshPublicBooks();
    }

    function handlePublicDdcMinor(value: string) {
        pbDdcMinor = value;
        void refreshPublicBooks();
    }

    function handlePublicTitleQuery(value: string) {
        pbTitleQuery = value;
        showPublicSection = true;
        clearTimeout(publicSearchTimerId);
        publicSearchTimerId = window.setTimeout(() => void refreshPublicBooks(), 250);
    }

    function handlePublicAuthorQuery(value: string) {
        pbAuthorQuery = value;
        showPublicSection = true;
        clearTimeout(publicSearchTimerId);
        publicSearchTimerId = window.setTimeout(() => void refreshPublicBooks(), 250);
    }

    async function refreshPublicBooks() {
        showPublicSection = true;
        await loadMorePublicBooks(true);
    }

    async function loadMorePublicBooks(reset = false) {
        if (isLoadingMorePublic && !reset) return;
        if (reset) {
            publicBooksAbortController?.abort();
            publicBooksList = [];
            hasMorePublic = true;
        }

        const requestId = ++publicBooksRequestId;
        const abortController = new AbortController();
        publicBooksAbortController = abortController;
        isLoadingMorePublic = true;
        try {
            const params = new URLSearchParams({
                offset: String(reset ? 0 : publicBooksList.length),
                limit: '100',
                type: pbTypeFilter
            });
            const ddc = pbDdcMinor || pbDdcMajor;
            if (ddc) params.set('ddc', ddc);
            if (pbTitleQuery.trim()) params.set('title', pbTitleQuery.trim());
            if (pbAuthorQuery.trim()) params.set('author', pbAuthorQuery.trim());

            const res = await fetch(`/api/public-books?${params.toString()}`, {
                signal: abortController.signal
            });
            if (requestId !== publicBooksRequestId) return;
            if (res.ok) {
                const result = await res.json();
                const baseBooks = reset ? [] : publicBooksList;
                const existingIds = new Set(baseBooks.map((book: any) => book.id));
                const newBooks = result.books.filter((book: any) => !existingIds.has(book.id));
                publicBooksList = [...baseBooks, ...newBooks];
                hasMorePublic = result.hasMore;
            } else {
                console.error('Failed to load public books:', await res.text());
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            console.error('Error fetching public books:', err);
        } finally {
            if (requestId === publicBooksRequestId) {
                isLoadingMorePublic = false;
            }
        }
    }

    // Stack helper functions
    function toggleStackSelectionMode() {
        isStackSelectionMode = !isStackSelectionMode;
        if (isStackSelectionMode) {
            selectedStackBooks = [];
            stackTitle = getNextStackDefaultTitle();
            stackDescription = '';
            editingStackId = '';
            isStackPublic = false;
            stackPublishedAt = null;
            showStackModal = true;
        } else {
            showStackModal = false;
        }
    }

    function cancelStackSelection() {
        isStackSelectionMode = false;
        showStackModal = false;
        selectedStackBooks = [];
        editingStackId = '';
        stackDescription = '';
        isStackPublic = false;
        stackPublishedAt = null;
    }

    function toggleRoboBookSelectionMode() {
        isRoboBookSelectionMode = !isRoboBookSelectionMode;
        if (isRoboBookSelectionMode) {
            selectedRoboBookItems = [];
            roboBookTitle = getNextRoboBookDefaultTitle();
            roboBookDescription = '';
            hideHyperbook = false;
            editingRoboBookId = '';
            isRoboBookPublic = false;
            roboBookPublishedAt = null;
            showRoboBookModal = true;
        } else {
            showRoboBookModal = false;
        }
    }

    function cancelRoboBookSelection() {
        isRoboBookSelectionMode = false;
        showRoboBookModal = false;
        selectedRoboBookItems = [];
        editingRoboBookId = '';
        roboBookDescription = '';
        hideHyperbook = false;
        isRoboBookPublic = false;
        roboBookPublishedAt = null;
        isSavingRoboBook = false;
    }

    function handleToggleRoboBookSelection(book: any) {
        const isPape = book.playMode === 'paperobo';
        const exists = selectedRoboBookItems.find(b => b.id === book.id);

        if (exists) {
            selectedRoboBookItems = selectedRoboBookItems.filter(b => b.id !== book.id);
        } else {
            if (isPape) {
                selectedRoboBookItems = [
                    ...selectedRoboBookItems.filter(b => b.playMode !== 'paperobo'),
                    { id: book.id, title: book.title, playMode: book.playMode, coverImage: book.coverImage }
                ];
            } else {
                selectedRoboBookItems = [
                    ...selectedRoboBookItems.filter(b => b.playMode === 'paperobo'),
                    { id: book.id, title: book.title, playMode: book.playMode, coverImage: book.coverImage }
                ];
            }
        }
    }

    async function saveRoboBook() {
        if (isSavingRoboBook) return;

        if (selectedRoboBookItems.length !== 2) {
            alert('Please select one HyperRobo character and one HyperBook/Card.');
            return;
        }

        const papeBook = selectedRoboBookItems.find(b => b.playMode === 'paperobo');
        const hyperBook = selectedRoboBookItems.find(b => b.playMode !== 'paperobo');

        if (!papeBook || !hyperBook) {
            alert('Selection must include one HyperRobo character and one HyperBook/Card.');
            return;
        }

        isSavingRoboBook = true;
        const titleText = roboBookTitle.trim() || getNextRoboBookDefaultTitle();
        const roboBookId = editingRoboBookId || `robobook-${Date.now()}`;
        const coverImageUrl = papeBook.coverImage || '';

        const markdown = `---
title: ${titleText}
author: RoboBook
theme_color: black
play_mode: robobook
id: ${roboBookId}
cover_image: ${coverImageUrl}
is_public: ${isRoboBookPublic}
${roboBookPublishedAt ? `published_at: ${roboBookPublishedAt}` : ''}
paperobo_slug: ${papeBook.id}
hyperbook_id: ${hyperBook.id}
description: "${(roboBookDescription || '').replace(/\n/g, ' ').replace(/"/g, '\\"')}"
hide_hyperbook: ${hideHyperbook}
---

# ${titleText}
HyperRobo: ${papeBook.title}
HyperBook: ${hyperBook.title}
`;

        try {
            const response = await fetch('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    markdown, 
                    id: editingRoboBookId ? roboBookId : undefined,
                    is_public: isRoboBookPublic,
                    published_at: roboBookPublishedAt
                })
            });

            if (response.ok) {
                isRoboBookSelectionMode = false;
                showRoboBookModal = false;
                selectedRoboBookItems = [];
                editingRoboBookId = '';
                isRoboBookPublic = false;
                roboBookPublishedAt = null;
                roboBookDescription = '';
                hideHyperbook = false;
                await invalidateAll();
            } else {
                const errData = await response.json();
                alert(`Failed to save RoboBook: ${errData.error}`);
            }
        } catch (err) {
            console.error('Save RoboBook error:', err);
            alert('An error occurred during save.');
        } finally {
            isSavingRoboBook = false;
        }
    }

    function openRoboBookEditMode(book: any) {
        editingRoboBookId = book.id;
        roboBookTitle = book.title;
        isRoboBookPublic = book.is_public || false;
        roboBookPublishedAt = book.published_at || null;
        roboBookDescription = book.description || '';
        hideHyperbook = book.hideHyperbook || false;

        const paperoboSlug = book.paperoboSlug || '';
        const hyperbookId = book.hyperbookId || '';

        let papeBook = allBooks.find((b: any) => b.id === paperoboSlug || b.slug === paperoboSlug);
        if (!papeBook && data.publicBooks) {
            papeBook = data.publicBooks.find((b: any) => b.id === paperoboSlug || b.slug === paperoboSlug);
        }
        let hyperBook = allBooks.find((b: any) => b.id === hyperbookId || b.slug === hyperbookId);
        if (!hyperBook && data.publicBooks) {
            hyperBook = data.publicBooks.find((b: any) => b.id === hyperbookId || b.slug === hyperbookId);
        }

        selectedRoboBookItems = [];
        if (papeBook) {
            selectedRoboBookItems.push({ id: papeBook.id, title: papeBook.title, playMode: papeBook.playMode, coverImage: papeBook.coverImage });
        }
        if (hyperBook) {
            selectedRoboBookItems.push({ id: hyperBook.id, title: hyperBook.title, playMode: hyperBook.playMode, coverImage: hyperBook.coverImage });
        }

        isRoboBookSelectionMode = true;
        showRoboBookModal = true;
    }

    function handleRoboBookPublishBtnClick() {
        if (isRoboBookPublic) {
            showRoboBookUnpublishModal = true;
        } else {
            roboBookConfirmLegal = false;
            showRoboBookPublishModal = true;
        }
    }

    function executeRoboBookPublish() {
        if (!roboBookConfirmLegal) return;
        isRoboBookPublic = true;
        if (!roboBookPublishedAt) {
            roboBookPublishedAt = new Date().toISOString();
        }
        showRoboBookPublishModal = false;
    }

    function executeRoboBookUnpublish() {
        isRoboBookPublic = false;
        showRoboBookUnpublishModal = false;
    }

    async function publishActiveRoboBook() {
        if (!activeRoboBook) return;

        // The shelf does not carry RoboBook bodies; read the current one before rewriting it.
        let newMarkdown = activeRoboBook.markdownContent || '';
        if (!newMarkdown) {
            const { data: row, error } = await supabase
                .from('books')
                .select('markdown_content')
                .eq('id', activeRoboBook.id)
                .single();
            newMarkdown = row?.markdown_content || '';
            if (error || !newMarkdown) {
                console.error('Failed to read RoboBook before publishing:', error);
                alert('Could not read this RoboBook. Please reload and try again.');
                return;
            }
        }
        if (newMarkdown.includes('is_public: false')) {
            newMarkdown = newMarkdown.replace('is_public: false', 'is_public: true');
        } else if (!newMarkdown.includes('is_public:')) {
            newMarkdown = newMarkdown.replace('---\n', '---\nis_public: true\n');
        }

        try {
            const response = await fetch('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    markdown: newMarkdown, 
                    id: activeRoboBook.id,
                    is_public: true,
                    published_at: new Date().toISOString()
                })
            });

            if (response.ok) {
                activeRoboBook.isPublic = true;
                activeRoboBook.markdownContent = newMarkdown;
                activeRoboBook = { ...activeRoboBook };
                await invalidateAll();
                alert('RoboBook has been published successfully.');
            } else {
                const errData = await response.json();
                alert(`Failed to publish: ${errData.error}`);
            }
        } catch (err) {
            console.error('Publish RoboBook error:', err);
            alert('An error occurred during publishing.');
        }
    }

    function handleToggleSelectionWrapper(book: any) {
        if (isMiniAppSelectionMode) {
            handleToggleMiniApp(book);
        } else if (isRoboBookSelectionMode) {
            handleToggleRoboBookSelection(book);
        } else {
            handleToggleSelection(book);
        }
    }

    function handleToggleMiniApp(book: any) {
        if (!matchesShelfSelection(book)) return;
        if (selectedMiniApps.some((b) => b.id === book.id)) {
            selectedMiniApps = selectedMiniApps.filter((b) => b.id !== book.id);
        } else if (selectedMiniApps.length < selectionLimit) {
            selectedMiniApps = [...selectedMiniApps, { id: book.id, title: book.title, playMode: book.playMode, sourceApp: book.sourceApp, isMiniApp: book.isMiniApp }];
        }
    }

    function moveMiniApp(index: number, direction: number) {
        const target = index + direction;
        if (target < 0 || target >= selectedMiniApps.length) return;
        const updated = [...selectedMiniApps];
        const [moved] = updated.splice(index, 1);
        updated.splice(target, 0, moved);
        selectedMiniApps = updated;
    }

    async function startMiniAppSelection() {
        if (!data.currentUserId) {
            alert('Please log in to choose MiniApps.');
            return;
        }
        selectedMiniApps = [];
        miniAppSavedNotice = false;
        if (!documentSelection) try {
            const res = await fetch('/api/mini-apps');
            if (res.ok) {
                const result = await res.json();
                // The shelf may still be streaming in when this runs from a launch URL.
                const books: any[] = booksLoaded ? allBooks : await Promise.resolve(data.books).catch(() => []);
                // The list stores slugs for apps made by PapeRobo; map them to the shelf's book ids.
                selectedMiniApps = (result.items || []).flatMap((item: any) => {
                    const book = books.find((b: any) => b.id === item.ref || b.slug === item.ref);
                    return [{ id: book?.id ?? item.ref, title: book?.title ?? item.title }];
                });
            }
        } catch (err) {
            console.error('Failed to load MiniApp list:', err);
        }
        isMiniAppSelectionMode = true;
        showMiniAppModal = true;
        pbTypeFilter = documentSelection ? selectionPublicType(documentSelectionKind) : 'miniapp';
        if (!documentSelection || documentSelectionKind) void refreshPublicBooks();
    }

    function cancelMiniAppSelection() {
        isMiniAppSelectionMode = false;
        showMiniAppModal = false;
        selectedMiniApps = [];
        documentSelection = null; documentSelectionKind = null;
        pbTypeFilter = 'all';
        showPublicSection = false;
        publicBooksList = [];
        hasMorePublic = true;
    }

    async function saveMiniApps() {
        if (isSavingMiniApp) return;
        isSavingMiniApp = true;
        try {
            if (documentSelection) {
                if (!documentSelectionKind || !window.opener || window.opener.closed) {
                    alert('Please reopen the selection screen from the original HyperRobo chat.');
                    return;
                }
                window.opener.postMessage({ type: DOCUMENT_SELECTION_RESULT, requestId: documentSelection.requestId, kind: toHyperRoboAppKind(documentSelectionKind), refs: selectedMiniApps.map((b) => b.id) }, documentSelection.origin);
                miniAppSavedNotice = true;
                cancelMiniAppSelection();
                window.close();
                return;
            }
            const res = await fetch('/api/mini-apps', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refs: selectedMiniApps.map((b) => b.id) })
            });
            if (!res.ok) {
                const result = await res.json().catch(() => ({}));
                alert(`Failed to save: ${result.error || res.status}`);
                return;
            }
            miniAppSavedNotice = true;
            cancelMiniAppSelection();
            window.close(); // works when HyperRobo opened this tab; otherwise the notice stays
        } catch (err) {
            console.error('Save MiniApps error:', err);
            alert('An error occurred while saving.');
        } finally {
            isSavingMiniApp = false;
        }
    }

    function handleToggleSelection(book: any) {
        // The stack you are in, and the stacks above it, cannot go inside a stack here (it would loop)
        if (stackPathIds.includes(book.id)) return;
        const index = selectedStackBooks.findIndex(b => b.id === book.id);
        if (index > -1) {
            selectedStackBooks = selectedStackBooks.filter(b => b.id !== book.id);
        } else {
            selectedStackBooks = [...selectedStackBooks, { id: book.id, title: book.title, isCard: book.isCard, isStack: book.isStack, playMode: book.playMode }];
        }
    }

    function moveStackItem(index: number, direction: number) {
        const targetIndex = index + direction;
        if (targetIndex < 0 || targetIndex >= selectedStackBooks.length) return;
        
        const updated = [...selectedStackBooks];
        const [moved] = updated.splice(index, 1);
        updated.splice(targetIndex, 0, moved);
        selectedStackBooks = updated;
    }

    function removeStackItem(index: number) {
        selectedStackBooks = selectedStackBooks.filter((_, i) => i !== index);
    }

    // Parse stack markdown links
    function parseStackMarkdown(markdown: string): Array<{ type: 'book' | 'card' | 'stack', id: string, title: string }> {
        const items: Array<{ type: 'book' | 'card' | 'stack', id: string, title: string }> = [];
        if (!markdown) return items;
        const lines = markdown.split('\n');
        lines.forEach(line => {
            const trimmed = line.trim();
            const match = trimmed.match(/^-\s*\[(.*?)\]\((book|card|stack):(.*)\)/);
            if (match) {
                const title = match[1];
                const type = match[2] as 'book' | 'card' | 'stack';
                const id = match[3].trim();
                items.push({ type, id, title });
            }
        });
        return items;
    }

    async function saveStack() {
        if (selectedStackBooks.length === 0) return;
        
        const titleText = stackTitle.trim() || getNextStackDefaultTitle();
        const stackId = editingStackId || `stack-${Date.now()}`;
        // A new stack made while inside a stack goes into that stack
        const parentStack = editingStackId ? null : activeStack;

        const markdown = `---
title: ${titleText}
author: Stack
theme_color: white
play_mode: stack
id: ${stackId}
is_public: ${isStackPublic}
${stackPublishedAt ? `published_at: ${stackPublishedAt}` : ''}
description: "${(stackDescription || '').replace(/\n/g, ' ').replace(/"/g, '\\"')}"
---

${selectedStackBooks.map(b => `- [${b.title}](${b.isStack || b.playMode === 'stack' ? 'stack' : (b.isCard ? 'card' : 'book')}:${b.id})`).join('\n')}
`;

        try {
            const response = await fetch('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    markdown, 
                    id: editingStackId ? stackId : undefined,
                    is_public: isStackPublic,
                    published_at: stackPublishedAt
                })
            });

            if (response.ok) {
                const saved = await response.json();
                if (parentStack && saved?.id) {
                    const parentMarkdown = `${(parentStack.markdownContent || '').replace(/\s+$/, '')}\n- [${titleText}](stack:${saved.id})\n`;
                    const parentResponse = await fetch('/api/save', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ markdown: parentMarkdown, id: parentStack.id })
                    });
                    if (!parentResponse.ok) {
                        const errData = await parentResponse.json().catch(() => ({}));
                        alert(`The stack was saved, but it could not be added to "${parentStack.title}": ${errData.error || parentResponse.statusText}`);
                    }
                }
                isStackSelectionMode = false;
                showStackModal = false;
                selectedStackBooks = [];
                editingStackId = '';
                stackDescription = '';
                await invalidateAll();
            } else {
                const errData = await response.json();
                alert(`Failed to save stack: ${errData.error}`);
            }
        } catch (err) {
            console.error('Save stack error:', err);
            alert('An error occurred during save.');
        }
    }

    async function handleDuplicateStack(book: any) {
        try {
            const originalMarkdown = book.markdownContent || '';
            let newTitle = `${book.title} (Copy)`;
            let newMarkdown = originalMarkdown;
            newMarkdown = newMarkdown.replace(/^title:\s*(.*)$/m, `title: ${newTitle}`);
            newMarkdown = newMarkdown.replace(/^id:\s*(.*)$/m, `id: stack-${Date.now()}`);

            const response = await fetch('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ markdown: newMarkdown })
            });

            if (response.ok) {
                await invalidateAll();
            } else {
                const errData = await response.json();
                alert(`Failed to duplicate stack: ${errData.error}`);
            }
        } catch (err) {
            console.error('Duplicate stack error:', err);
            alert('An error occurred during duplication.');
        }
    }

    function openStackEditMode(book: any) {
        editingStackId = book.id;
        stackTitle = book.title;
        isStackPublic = book.is_public || false;
        stackPublishedAt = book.published_at || null;
        stackDescription = book.description || '';
        
        const subItems = parseStackMarkdown(book.markdownContent || '');
        selectedStackBooks = subItems.map(item => ({
            id: item.id,
            title: item.title,
            isCard: item.type === 'card',
            isStack: item.type === 'stack',
            playMode: item.type
        }));
        
        isStackSelectionMode = true;
        showStackModal = true;
    }

    let showStackUnpublishModal = $state(false);

    function handleStackPublishBtnClick() {
        if (isStackPublic) {
            showStackUnpublishModal = true;
        } else {
            stackConfirmLegal = false;
            showStackPublishModal = true;
        }
    }

    function executeStackPublish() {
        if (!stackConfirmLegal) return;
        isStackPublic = true;
        if (!stackPublishedAt) {
            stackPublishedAt = new Date().toISOString();
        }
        showStackPublishModal = false;
    }

    function executeStackUnpublish() {
        isStackPublic = false;
        showStackUnpublishModal = false;
    }

    function openStackPreview(book: any) {
        const subItems = parseStackMarkdown(book.markdownContent || '');
        const itemIds = subItems.map(item => item.id);
        window.open(`/hyperbookshelf?books=${itemIds.join(',')}&title=${encodeURIComponent(book.title)}`, '_blank');
    }

    // Own stacks open in-page (with the prompt/edit/delete/download icons); others keep the preview
    function handleStackClick(book: any) {
        if (myBooksList.some((b: any) => b.id === book.id)) {
            stackPathIds = [...stackPathIds, book.id];
            selectedBookId = '';
        } else {
            openStackPreview(book);
        }
    }

    function leaveStack() {
        stackPathIds = stackPathIds.slice(0, -1);
        selectedBookId = '';
    }

    // IDs of every item contained in any of the user's own stacks (hidden from the top shelf)
    let stackedItemIds = $derived.by(() => {
        const ids = new Set<string>();
        for (const b of allBooks) {
            if (b.isSample || b.isQuarkChoice || !b.isStack) continue;
            for (const ref of parseStackMarkdown(b.markdownContent || '')) ids.add(ref.id);
        }
        return ids;
    });

    // Derived books to display on the shelf
    let displayedBooks = $derived.by(() => {
        if (!activeStack) {
            return allBooks;
        }
        // While editing a stack, every own item must be selectable
        if (isStackSelectionMode) return myBooksList;

        const subItemRefs = parseStackMarkdown(activeStack.markdownContent || '');
        const matchedBooks: any[] = [];
        subItemRefs.forEach(ref => {
            const found = allBooks.find((b: any) => b.id === ref.id || b.slug === ref.id);
            if (found) {
                matchedBooks.push(found);
            }
        });
        return matchedBooks;
    });

    let selectedStackBookIds = $derived(selectedStackBooks.map(b => b.id));

    // Delete handler
    let deletingBookCount = 0;
    // Removes the book from the shelf at once, then deletes it on the server.
    // On failure the book comes back and the error is shown.
    async function handleDeleteBook(book: any) {
        if (!confirm(`Are you sure you want to delete "${book.title}"?`)) return;

        hiddenBookIds = [...hiddenBookIds, book.id];
        if (selectedBookId === book.id) selectedBookId = '';
        showShelfNotice(`Deleting "${book.title}"…`, 'busy');
        deletingBookCount++;
        try {
            const response = await fetch('/api/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: book.id })
            });

            if (response.ok) {
                showShelfNotice(`Deleted "${book.title}".`, 'done');
                // Refresh in the background (e.g. stacks that listed this book); the shelf is already up to date.
                void invalidateAll();
            } else {
                const errData = await response.json().catch(() => ({}));
                hiddenBookIds = hiddenBookIds.filter((id) => id !== book.id);
                showShelfNotice(`Failed to delete "${book.title}": ${errData.error || response.statusText}`, 'error');
            }
        } catch (err) {
            console.error('Delete book error:', err);
            hiddenBookIds = hiddenBookIds.filter((id) => id !== book.id);
            showShelfNotice(`Failed to delete "${book.title}". Please try again.`, 'error');
        } finally {
            deletingBookCount--;
        }
    }

    // Download handler
    async function handleDownloadBook(book: any) {
        try {
            const { data, error } = await supabase
                .from('books')
                .select('markdown_content')
                .eq('id', book.id)
                .single();

            if (error || !data?.markdown_content) {
                alert('Failed to find download data.');
                return;
            }

            const blob = new Blob([data.markdown_content], { type: 'text/markdown;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${book.title || 'book'}.md`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (err) {
            console.error('Download book error:', err);
            alert('An error occurred during download.');
        }
    }

    // Settings modal states
    let showSettingsModal = $state(false);
    let settingsActiveTab = $state('profile'); // 'profile', 'hypercardbook', 'plugin', 'github', 'apiKey', 'plan'
    let userGeminiApiKey = $state('');
    let userOpenAiApiKey = $state('');
    let userClaudeApiKey = $state('');
    let claudeSaveSuccess = $state(false);
    let geminiSaveSuccess = $state(false);
    // HyperAIShell API: the author's own hsh server (a tunnel URL) and its API key. Saved in this browser like the other keys,
    // and on our server (encrypted) to sign tickets for others who open the author's Cards.
    let hshServerUrl = $state('');
    let hshSavedUrl = $state<string | null>(null);
    let hshApiKey = $state(''); // also in this browser, like the other keys
    let hshMessage = $state('');
    let hshBusy = $state(false);
    let openaiSaveSuccess = $state(false);

    
    // Pricing states
    let currentPlan = $derived(effectivePlanFromUser(data.session?.user));
    let activePromotion = $derived(activePromotionFromUser(data.session?.user));
    let isAdminUser = $derived.by(() => {
        const email = data.session?.user?.email || '';
        const adminList = ['kouichi.nagata@gmail.com'];
        return adminList.includes(email.toLowerCase());
    });
    let activeInputPlan = $state<'standard' | 'pro' | 'enterprise' | null>(null);
    let activationCodeInput = $state('');
    let isActivating = $state(false);
    let activationError = $state('');

    async function handlePlanSwitch(plan: string, code?: string) {
        if (isActivating) return;
        isActivating = true;
        activationError = '';

        try {
            const res = await fetch('/api/plan/activate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ plan, code })
            });

            const result = await res.json();
            if (!res.ok) {
                throw new Error(result.error || 'Failed to activate plan.');
            }

            await supabase.auth.refreshSession();
            window.location.reload();
        } catch (err: any) {
            console.error('Failed to change plan:', err);
            activationError = err.message || 'An unexpected error occurred.';
            alert(activationError);
        } finally {
            isActivating = false;
        }
    }
    
    // User profile states
    let profileNickname = $state('');
    let profileAvatarUrl = $state('');
    let profileAuthorBio = $state('');
    let profileUseAuthorBioInBook = $state(false);
    let profileLanguage = $state('en');
    
    // Config files states
    let profileHypercardbookMd = $state('');

    // GitHub integration states
    let githubToken = $derived(data.session?.user?.user_metadata?.github_token || '');
    let githubOwner = $state('');
    let githubRepo = $state('');
    let githubConnecting = $state(false);
    let githubUserCode = $state('');
    let githubVerifyUrl = $state('');
    let githubDeviceCode = $state('');
    let githubPollInterval: any = null;
    let githubPollSeconds = 5;

    // Skills / Plugins management states
    interface SystemPlugin {
        id: string;
        name: string;
        description: string;
    }

    // Skill ではない組み込みプラグイン（activePluginIds で有効化する）
    const SYSTEM_PLUGINS: SystemPlugin[] = [
        {
            id: 'reading-aloud',
            name: 'Reading aloud',
            description: 'Enable native vocal read-aloud option for pages using browser SpeechSynthesis.'
        },
        {
            id: 'translate',
            name: '🇺🇳 Translate',
            description: "Translate pages into your browser's language (into English when the page is already in it), using the browser's built-in translator."
        }
    ];

    interface SkillListItem {
        name: string;
        description: string;
        enabled: boolean;
    }

    interface BuiltinSkillItem {
        name: string;
        description: string;
        body: string;
    }

    let activePluginIds = $state<string[]>([]);
    // 既定 ON のプラグインのうち、本人が OFF にしたもの
    let disabledPluginIds = $state<string[]>([]);
    let userSkills = $state<SkillListItem[]>([]);
    let builtinSkills = $state<BuiltinSkillItem[]>([]);
    let skillsLoadError = $state('');

    // 編集フォーム（skillOriginalName が空なら新規作成）
    let skillEditorOpen = $state(false);
    let skillReadOnly = $state(false);
    let skillOriginalName = $state('');
    let skillFormName = $state('');
    let skillFormDescription = $state('');
    let skillFormBody = $state('');
    let skillFormFiles = $state<SkillFile[]>([]);
    let skillFormError = $state('');
    let skillFormNotice = $state('');
    let isSavingSkill = $state(false);

    async function loadSkills() {
        skillsLoadError = '';
        try {
            const res = await fetch('/api/skills');
            const body = await res.json();
            if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
            userSkills = (body.skills || []).map((s: any) => ({ name: s.name, description: s.description, enabled: s.enabled }));
            builtinSkills = body.builtin || [];
        } catch (err: any) {
            userSkills = [];
            builtinSkills = [];
            skillsLoadError = err.message || 'Failed to load skills.';
        }
    }

    function resetSkillForm() {
        skillEditorOpen = false;
        skillReadOnly = false;
        skillOriginalName = '';
        skillFormName = '';
        skillFormDescription = '';
        skillFormBody = '';
        skillFormFiles = [];
        skillFormError = '';
        skillFormNotice = '';
        aiInstructionInput = '';
    }

    function newSkill() {
        resetSkillForm();
        skillEditorOpen = true;
    }

    async function openUserSkill(name: string) {
        resetSkillForm();
        skillEditorOpen = true;
        skillOriginalName = name;
        skillFormName = name;
        try {
            const res = await fetch(`/api/skills?name=${encodeURIComponent(name)}`);
            const body = await res.json();
            if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
            skillFormDescription = body.skill.description;
            skillFormBody = body.skill.body;
            skillFormFiles = body.skill.files || [];
        } catch (err: any) {
            skillFormError = err.message || 'Failed to load skill.';
        }
    }

    function openBuiltinSkill(skill: BuiltinSkillItem) {
        resetSkillForm();
        skillEditorOpen = true;
        skillReadOnly = true;
        skillFormName = skill.name;
        skillFormDescription = skill.description;
        skillFormBody = skill.body;
    }

    // 組み込み Skill を同名のユーザー Skill として複製する（同名ならユーザー Skill が優先される）
    function duplicateBuiltinSkill() {
        skillReadOnly = false;
        skillOriginalName = '';
        skillFormNotice = 'Edit and press "Save skill" to create your own copy. It will override the built-in skill.';
    }

    function addSkillFile() {
        skillFormFiles = [...skillFormFiles, { path: 'references/', content: '' }];
    }

    function removeSkillFile(index: number) {
        skillFormFiles = skillFormFiles.filter((_, i) => i !== index);
    }

    async function postSkillEnabled(name: string, enabled: boolean) {
        const res = await fetch('/api/skills', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ skillName: name, enabled })
        });
        if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `HTTP ${res.status}`);
        }
    }

    async function toggleUserSkill(name: string, enabled: boolean) {
        const skill = userSkills.find(s => s.name === name);
        if (!skill) return;
        skill.enabled = enabled;
        try {
            await postSkillEnabled(name, enabled);
        } catch (err: any) {
            skill.enabled = !enabled;
            alert(`Failed to update skill: ${err.message || err}`);
        }
    }

    // 組み込み Skill と Plugins は activePluginIds で有効化し、その場で保存する
    async function toggleActivePlugin(id: string) {
        const previous = activePluginIds;
        const previousDisabled = disabledPluginIds;
        const enabled = !previous.includes(id);
        activePluginIds = enabled ? [...previous, id] : previous.filter(x => x !== id);
        disabledPluginIds = nextDisabledPluginIds({ disabled_plugin_ids: previousDisabled }, id, enabled);
        const { error: updateError } = await supabase.auth.updateUser({
            data: { active_plugin_ids: $state.snapshot(activePluginIds), disabled_plugin_ids: $state.snapshot(disabledPluginIds) }
        });
        if (updateError) {
            activePluginIds = previous;
            disabledPluginIds = previousDisabled;
            alert(`Failed to update plugins: ${updateError.message}`);
        }
    }

    async function saveCurrentSkill() {
        skillFormError = '';
        skillFormNotice = '';
        const doc = {
            name: normalizeSkillName(skillFormName),
            description: skillFormDescription.trim(),
            body: skillFormBody.trim()
        };
        const files = skillFormFiles.map(f => ({ path: f.path.trim(), content: f.content }));
        const validationError = validateSkill(doc, files);
        if (validationError) {
            skillFormError = validationError;
            return;
        }
        if (doc.name !== skillOriginalName && userSkills.some(s => s.name === doc.name)) {
            skillFormError = `A skill named "${doc.name}" already exists.`;
            return;
        }

        isSavingSkill = true;
        try {
            const res = await fetch('/api/skills', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ skillName: doc.name, skillMd: serializeSkillMd(doc), files })
            });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);

            // 名前の変更: 新しい名前で保存できてから古い Skill を削除し、無効状態を引き継ぐ
            if (skillOriginalName && skillOriginalName !== doc.name) {
                const previous = userSkills.find(s => s.name === skillOriginalName);
                await fetch('/api/skills', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ skillName: skillOriginalName })
                });
                if (previous && !previous.enabled) await postSkillEnabled(doc.name, false);
            }

            skillOriginalName = doc.name;
            skillFormName = doc.name;
            skillFormNotice = `Saved. Invoke it with /${doc.name}, or let the AI load it when relevant.`;
            await loadSkills();
        } catch (err: any) {
            skillFormError = err.message || 'Failed to save skill.';
        } finally {
            isSavingSkill = false;
        }
    }

    async function deleteCurrentSkill() {
        if (!skillOriginalName || skillReadOnly) return;
        if (!confirm(`Delete the skill "${skillOriginalName}"?`)) return;
        try {
            const res = await fetch('/api/skills', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ skillName: skillOriginalName })
            });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.error || `HTTP ${res.status}`);
            }
            resetSkillForm();
            await loadSkills();
        } catch (err: any) {
            alert(`Failed to delete skill: ${err.message || err}`);
        }
    }

    // AI Refiner State & Actions
    let aiInstructionInput = $state('');
    let isGeneratingSkill = $state(false);

    async function runAIGenerator() {
        if (!aiInstructionInput.trim()) {
            alert('Please enter instructions for the AI.');
            return;
        }
        isGeneratingSkill = true;
        skillFormError = '';
        skillFormNotice = '';
        try {
            const res = await fetch('/api/generate-skill', {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    ...aiRequestHeaders()
                },
                body: JSON.stringify({
                    name: skillFormName,
                    description: skillFormDescription,
                    skill: skillFormBody,
                    instruction: aiInstructionInput
                })
            });
            if (!res.ok) {
                const errData = await res.json();
                throw new Error(errData.error || 'Failed to generate skill.');
            }
            const data = await res.json();
            skillFormName = normalizeSkillName(data.name || '') || skillFormName;
            skillFormDescription = data.description || skillFormDescription;
            skillFormBody = data.skill || skillFormBody;
            aiInstructionInput = '';
            skillFormNotice = 'AI draft applied. Review it, then press "Save skill".';
        } catch (err: any) {
            console.error(err);
            skillFormError = err.message || 'AI generation failed.';
        } finally {
            isGeneratingSkill = false;
        }
    }
    
    // Upload state in profile
    let isUploadingAvatar = $state(false);
    let avatarFileInputEl = $state<HTMLInputElement | null>(null);

    // API key for the HyperBook DB HTTP Request API: only its first characters are shown again after it is created
    let apiKeyInfo = $state<{ prefix: string; created_at: string } | null>(null);
    let newApiKey = $state('');
    let apiKeyBusy = $state(false);

    async function loadApiKey() {
        newApiKey = '';
        try {
            const res = await fetch('/api/api-keys');
            if (res.ok) apiKeyInfo = (await res.json()).key;
        } catch {}
    }

    async function createApiKey() {
        if (apiKeyInfo && !confirm('Create a new API key? The current key will stop working.')) return;
        apiKeyBusy = true;
        try {
            const res = await fetch('/api/api-keys', { method: 'POST' });
            const out = await res.json();
            if (!res.ok) throw new Error(out.error || 'Could not create an API key.');
            apiKeyInfo = out.key;
            newApiKey = out.apiKey;
        } catch (err) {
            alert(err instanceof Error ? err.message : 'Could not create an API key.');
        }
        apiKeyBusy = false;
    }

    async function deleteApiKey() {
        if (!confirm('Delete the API key? Requests that use it will stop working.')) return;
        apiKeyBusy = true;
        try {
            const res = await fetch('/api/api-keys', { method: 'DELETE' });
            if (!res.ok) throw new Error((await res.json()).error || 'Could not delete the API key.');
            apiKeyInfo = null;
            newApiKey = '';
        } catch (err) {
            alert(err instanceof Error ? err.message : 'Could not delete the API key.');
        }
        apiKeyBusy = false;
    }

    // Account deletion workflow states
    let deleteStep = $state('none'); // 'none', 'warn', 'credentials', 'loading'
    let deleteConfirmEmail = $state('');
    let deleteErrorMsg = $state('');

    // Default configuration constants
    const DEFAULT_HYPERCARDBOOK_MD = `# HyperCardBook Settings
## General
- language: en (English)
- default_theme: dark`;

    async function openSettingsModal() {
        if (!data.session?.user) return;
        const metadata = data.session.user.user_metadata || {};
        
        profileNickname = metadata.nickname || '';
        profileAvatarUrl = metadata.avatar_url || '';
        profileAuthorBio = metadata.author_bio || '';
        profileUseAuthorBioInBook = metadata.use_author_bio_in_book
            ?? Boolean(metadata.author_bio?.trim());
        profileLanguage = metadata.language || currentLanguage || 'en';
        
        profileHypercardbookMd = metadata.hypercardbook_md || DEFAULT_HYPERCARDBOOK_MD;
        
        githubOwner = metadata.github_owner || '';
        githubRepo = metadata.github_repo || '';
        
        activePluginIds = resolveActivePluginIds(metadata);
        disabledPluginIds = metadata.disabled_plugin_ids || [];
        resetSkillForm();
        
        settingsActiveTab = 'profile';
        deleteStep = 'none';
        deleteConfirmEmail = '';
        deleteErrorMsg = '';

        // Skills are stored in Supabase (Pro plan or above)
        if (isProPlan) {
            await loadSkills();
        } else {
            userSkills = [];
            builtinSkills = [];
            skillsLoadError = '';
        }
        
        if (typeof window !== 'undefined') {
            userGeminiApiKey = localStorage.getItem('user_gemini_api_key') || '';
            userOpenAiApiKey = localStorage.getItem('user_openai_api_key') || '';
            userClaudeApiKey = localStorage.getItem('user_anthropic_api_key') || '';
        }
        geminiSaveSuccess = false;
        openaiSaveSuccess = false;
        claudeSaveSuccess = false;
        ({ url: hshServerUrl, key: hshApiKey } = readHyperAiShellSettings());
        hshMessage = '';

        showSettingsModal = true;
        if (data.session) loadApiKey();
        if (data.session) loadHyperAiShell();
    }

    function saveGeminiKey() {
        if (typeof window !== 'undefined') {
            localStorage.setItem('user_gemini_api_key', userGeminiApiKey);
            window.dispatchEvent(new Event(AI_KEYS_CHANGED_EVENT));
            geminiSaveSuccess = true;
            setTimeout(() => { geminiSaveSuccess = false; }, 3000);
        }
    }

    function saveOpenAiKey() {
        if (typeof window !== 'undefined') {
            localStorage.setItem('user_openai_api_key', userOpenAiApiKey);
            openaiSaveSuccess = true;
            setTimeout(() => { openaiSaveSuccess = false; }, 3000);
        }
    }

    function saveClaudeKey() {
        if (typeof window !== 'undefined' && userClaudeApiKey.trim()) {
            userClaudeApiKey = userClaudeApiKey.trim();
            localStorage.setItem('user_anthropic_api_key', userClaudeApiKey);
            window.dispatchEvent(new Event(AI_KEYS_CHANGED_EVENT));
            claudeSaveSuccess = true;
            setTimeout(() => { claudeSaveSuccess = false; }, 3000);
        }
    }

    async function loadHyperAiShell() {
        try {
            const res = await fetch('/api/hyperaishell');
            if (!res.ok) return;
            hshSavedUrl = (await res.json()).url;
            if (!hshServerUrl) hshServerUrl = hshSavedUrl || '';
        } catch {}
    }

    async function saveHyperAiShell() {
        hshBusy = true;
        hshMessage = '';
        try {
            hshApiKey = hshApiKey.trim();
            hshSavedUrl = hshServerUrl = await saveHyperAiShellOnServer(hshServerUrl, hshApiKey);
            writeHyperAiShellSettings(hshServerUrl, hshApiKey);
            void loadPreviewHyperAiShell();
            hshMessage = '✓ Saved. Your Cards can now call this server.';
        } catch (err: any) {
            hshMessage = err.message || String(err);
        }
        hshBusy = false;
    }

    async function removeHyperAiShell() {
        if (!confirm('Remove the HyperAIShell API settings? Your Cards will stop calling your server.')) return;
        hshBusy = true;
        hshMessage = '';
        try {
            const res = await fetch('/api/hyperaishell', { method: 'DELETE' });
            const out = await res.json();
            if (!res.ok) throw new Error(out.error || 'Could not remove.');
            hshSavedUrl = null;
            hshServerUrl = '';
            hshApiKey = '';
            writeHyperAiShellSettings('', '');
            void loadPreviewHyperAiShell();
            hshMessage = '✓ Removed.';
        } catch (err: any) {
            hshMessage = err.message || String(err);
        }
        hshBusy = false;
    }

    function launchPapeRoboSync() {
        let targetUrl = 'https://robo.hypercardbook.org/ai';
        if (typeof window !== 'undefined') {
            if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
                targetUrl = 'http://localhost:5180/ai';
            }
            const session = data.session;
            const params = new URLSearchParams();
            for (const provider of ['openai', 'gemini', 'anthropic']) {
                const key = localStorage.getItem(`user_${provider}_api_key`)?.trim();
                if (key) params.set(`sync_${provider}_api_key`, key);
            }
            const hsh = readHyperAiShellSettings();
            if (hsh.url && hsh.key) {
                params.set('sync_hyperaishell_url', hsh.url);
                params.set('sync_hyperaishell_api_key', hsh.key);
            }
            if (session) {
                params.set('access_token', session.access_token);
                params.set('refresh_token', session.refresh_token);
            }
            window.open(`${targetUrl}#${params.toString()}`, '_blank');
        }
    }


    let isSavingSettings = $state(false);
    async function saveSettings() {
        if (isSavingSettings) return;
        isSavingSettings = true;
        
        try {
            const { error: updateError } = await supabase.auth.updateUser({
                data: {
                    nickname: profileNickname,
                    avatar_url: profileAvatarUrl,
                    author_bio: profileAuthorBio,
                    use_author_bio_in_book: profileUseAuthorBioInBook,
                    language: profileLanguage,
                    hypercardbook_md: profileHypercardbookMd,
                    active_plugin_ids: $state.snapshot(activePluginIds),
                    github_owner: githubOwner,
                    github_repo: githubRepo
                }
            });
            
            if (updateError) throw updateError;
            
            currentLanguage = profileLanguage;
            localStorage.setItem('reader-lang', profileLanguage);
            
            showSettingsModal = false;
            await invalidateAll();
        } catch (err: any) {
            console.error('Failed to save settings:', err);
            alert(`Failed to save settings: ${err.message || err}`);
        } finally {
            isSavingSettings = false;
        }
    }

    async function startGitHubConnect() {
        if (githubConnecting) return;
        githubConnecting = true;
        githubUserCode = '';
        githubVerifyUrl = '';
        githubDeviceCode = '';

        try {
            const res = await fetch('/api/github-auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'start' })
            });
            const result = await res.json();
            if (!res.ok) throw new Error(result.error || 'Failed to start GitHub connection.');

            githubUserCode = result.user_code;
            githubVerifyUrl = result.verification_uri;
            githubDeviceCode = result.device_code;
            githubPollSeconds = result.interval || 5;

            // Start polling
            if (githubPollInterval) clearInterval(githubPollInterval);
            githubPollInterval = setInterval(pollGitHubToken, githubPollSeconds * 1000);
        } catch (err: any) {
            alert(err.message || err);
            githubConnecting = false;
        }
    }

    async function pollGitHubToken() {
        try {
            const res = await fetch('/api/github-auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'poll', deviceCode: githubDeviceCode })
            });
            const result = await res.json();
            if (result.error) {
                if (result.error === 'authorization_pending') {
                    // Still waiting for user interaction, continue polling
                    return;
                }
                if (result.error === 'slow_down') {
                    // Poll interval was too small, increase interval by 5 seconds
                    githubPollSeconds += 5;
                    if (githubPollInterval) clearInterval(githubPollInterval);
                    githubPollInterval = setInterval(pollGitHubToken, githubPollSeconds * 1000);
                    return;
                }
                // Other error (expired_token, access_denied, etc.)
                clearInterval(githubPollInterval);
                githubPollInterval = null;
                githubConnecting = false;
                githubUserCode = '';
                alert(`GitHub Authentication failed: ${result.error_description || result.error}`);
                return;
            }

            if (result.access_token) {
                // Success! Save token using supabase.auth.updateUser
                clearInterval(githubPollInterval);
                githubPollInterval = null;
                githubConnecting = false;
                githubUserCode = '';

                const { error } = await supabase.auth.updateUser({
                    data: {
                        github_token: result.access_token
                    }
                });

                if (error) {
                    alert(`Failed to save token to database: ${error.message}`);
                } else {
                    await invalidateAll();
                }
            }
        } catch (err: any) {
            console.error('Error polling token:', err);
        }
    }

    async function disconnectGitHub() {
        if (!confirm('Are you sure you want to disconnect GitHub?')) return;
        try {
            const { error } = await supabase.auth.updateUser({
                data: {
                    github_token: null,
                    github_owner: null,
                    github_repo: null
                }
            });
            if (error) throw error;
            githubOwner = '';
            githubRepo = '';
            await invalidateAll();
        } catch (err: any) {
            alert(`Failed to disconnect: ${err.message}`);
        }
    }

    $effect(() => {
        if (!showSettingsModal) {
            if (githubPollInterval) {
                clearInterval(githubPollInterval);
                githubPollInterval = null;
            }
            githubConnecting = false;
            githubUserCode = '';
            githubVerifyUrl = '';
            githubDeviceCode = '';
        }
    });

    onDestroy(() => {
        if (githubPollInterval) {
            clearInterval(githubPollInterval);
        }
        clearTimeout(publicSearchTimerId);
        publicBooksAbortController?.abort();
    });

    async function handleAvatarUpload(e: Event) {
        const input = e.target as HTMLInputElement;
        if (!input.files || input.files.length === 0) return;
        const file = input.files[0];
        isUploadingAvatar = true;
        
        try {
            const compressedBlob = await compressImage(file);
            const userId = data.currentUserId || 'guest';

            if (userId !== 'guest') {
                const { data: files, error: listError } = await supabase.storage
                    .from('HyperCardBookBucket')
                    .list(userId, { limit: 1000 });

                if (listError) {
                    console.error('Failed to list storage files:', listError);
                } else if (files) {
                    let totalSize = 0;
                    for (const f of files) {
                        totalSize += f.metadata?.size || 0;
                    }
                    const limitBytes = maxStorageBytes;
                    if (totalSize + compressedBlob.size > limitBytes) {
                        throw new Error(`Storage limit (${maxStorageText}) reached. Cannot upload.`);
                    }
                }
            }

            const fileExt = 'webp';
            const fileName = `avatar_${userId}_${Date.now()}.${fileExt}`;
            const filePath = `${userId}/${fileName}`;
            
            const { error: uploadError } = await supabase.storage
                .from('HyperCardBookBucket')
                .upload(filePath, compressedBlob, {
                    contentType: 'image/webp',
                    upsert: true
                });
                
            if (uploadError) throw uploadError;
            
            const { data: urlData } = supabase.storage
                .from('HyperCardBookBucket')
                .getPublicUrl(filePath);
                
            profileAvatarUrl = urlData.publicUrl;
        } catch (err: any) {
            console.error('Avatar upload failed:', err);
            alert(`Failed to upload avatar: ${err.message || err}`);
        } finally {
            isUploadingAvatar = false;
            input.value = '';
        }
    }

    function startAccountDelete() {
        deleteStep = 'warn';
    }
    
    function acceptDeleteWarning() {
        deleteStep = 'credentials';
    }
    
    async function executeAccountDelete() {
        if (!deleteConfirmEmail.trim()) return;
        
        if (deleteConfirmEmail.toLowerCase() !== data.session?.user?.email?.toLowerCase()) {
            deleteErrorMsg = 'Email address does not match your account.';
            return;
        }

        if (!confirm('Are you sure you want to permanently delete your account? This action is not reversible.')) {
            return;
        }
        
        deleteStep = 'loading';
        deleteErrorMsg = '';
        
        try {
            const response = await fetch('/api/user/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: deleteConfirmEmail
                })
            });
            
            const resData = await response.json();
            
            if (response.ok) {
                alert('Account deleted. Thank you.');
                showSettingsModal = false;
                window.location.href = '/';
            } else {
                throw new Error(resData.error || 'Failed to delete account.');
            }
        } catch (err: any) {
            console.error('Delete account failed:', err);
            deleteErrorMsg = err.message || 'An error occurred during account deletion.';
            deleteStep = 'credentials';
        }
    }

    function compressImage(file: File): Promise<Blob> {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.src = URL.createObjectURL(file);
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    reject(new Error('Canvas context not available'));
                    return;
                }
                const maxDim = 1200;
                let width = img.width;
                let height = img.height;
                if (width > maxDim || height > maxDim) {
                    if (width > height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }
                canvas.width = width;
                canvas.height = height;
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob((blob) => {
                    if (blob) {
                        resolve(blob);
                    } else {
                        reject(new Error('Canvas toBlob failed'));
                    }
                }, 'image/webp', 0.82);
            };
            img.onerror = () => reject(new Error('Failed to load image for compression'));
        });
    }

    let isFreeCallOpen = $state(false);
    let isPromptCallOpen = $state(false);

    async function getFreeCallUrl() {
        const base = 'https://robo.hypercardbook.org';
        let url = `${base}/?public=hVSMUWrz69&iframe=1`;
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
            url += `#access_token=${encodeURIComponent(session.access_token)}&refresh_token=${encodeURIComponent(session.refresh_token)}`;
        }
        return url;
    }

    let isSplitViewOpen = $state(false);
    let activeRoboBook = $state<any>(null);

    let activeHyperBook = $derived.by(() => {
        if (!activeRoboBook) return null;
        const hyperbookId = activeRoboBook.hyperbookId || '';
        let book = allBooks.find((b: any) => b.id === hyperbookId || b.slug === hyperbookId);
        if (!book && data.publicBooks) {
            book = data.publicBooks.find((b: any) => b.id === hyperbookId || b.slug === hyperbookId);
        }
        return book;
    });

    function toggleSplitView() {
        isSplitViewOpen = !isSplitViewOpen;
        if (!isSplitViewOpen) {
            activeRoboBook = null;
        }
    }

    function openRoboBookView(book: any) {
        const urlParams = new URLSearchParams(window.location.search);
        // If already opened via parameter in another tab, launch normally in self
        if (urlParams.has('launch_robo') || urlParams.has('embedded')) {
            activeRoboBook = book;
            isSplitViewOpen = true;
        } else {
            // If clicked from normal bookshelf, open parameter-appended URL in another tab
            const baseUrl = window.location.origin;
            window.open(`${baseUrl}/?launch_robo=${book.id}`, '_blank');
        }
    }

    async function getLeftPaneUrl() {
        if (activeRoboBook) {
            const paperoboSlug = activeRoboBook.paperoboSlug || '';
            let paperoboBook = allBooks.find((b: any) => b.slug === paperoboSlug || b.id === paperoboSlug);
            if (!paperoboBook && data.publicBooks) {
                paperoboBook = data.publicBooks.find((b: any) => b.slug === paperoboSlug || b.id === paperoboSlug);
            }
            let launchUrl = paperoboBook ? paperoboBook.launchUrl : '';
            if (!launchUrl) {
                return await getFreeCallUrl();
            }
            if (launchUrl.includes('?')) {
                launchUrl += '&iframe=1';
            } else {
                launchUrl += '?iframe=1';
            }
            const { data: { session } } = await supabase.auth.getSession();
            if (session) {
                launchUrl += `#access_token=${encodeURIComponent(session.access_token)}&refresh_token=${encodeURIComponent(session.refresh_token)}`;
            }
            return launchUrl;
        }
        return await getFreeCallUrl();
    }

    async function getRightPaneUrl() {
        const { data: { session } } = await supabase.auth.getSession();
        let path = '/hypercard/hypercard-history-perfect?embed=true';

        if (activeRoboBook) {
            const hyperbookId = activeRoboBook.hyperbookId || '';
            const targetBook = allBooks.find((b: any) => b.id === hyperbookId || b.slug === hyperbookId);
            const isCard = targetBook ? targetBook.isCard : false;
            path = isCard ? `/hypercard/${hyperbookId}?embed=true` : `/hyperbook/${hyperbookId}?embed=true`;
        }

        if (session) {
            return `${path}#access_token=${encodeURIComponent(session.access_token)}&refresh_token=${encodeURIComponent(session.refresh_token)}`;
        }
        return path;
    }
</script>

<!-- Runs before the Card's own scripts (see $lib/hyperaishell) -->
<svelte:head>{@html hyperAiShellScript(data.hyperAiShell)}</svelte:head>

{#snippet shelfPlate(key: string, label: string)}
    <button
        type="button"
        class="golden-plate shelf-toggle"
        aria-expanded={!isShelfCollapsed(key)}
        onclick={() => toggleShelf(key)}
    >
        <span>{label}</span>
        <span class="plate-mark">{isShelfCollapsed(key) ? '▶' : '▼'}</span>
    </button>
{/snippet}

<div class="landing-container" data-theme={uiTheme}>
    <!-- Brand Logo and slogan at top left -->
    <div class="header-logo-container">
        <button
            type="button"
            class="header-logo-btn"
            title="Open HyperRobo (long-press for a new tab)"
            onclick={handleLogoClick}
            onpointerdown={startLogoPress}
            onpointerup={endLogoPress}
            onpointerleave={endLogoPress}
            onpointercancel={endLogoPress}
            oncontextmenu={(e) => { e.preventDefault(); logoLongPressed = true; logoMenuOpen = true; }}
        >
            <img src="/markdownai_logo.png" alt="MarkdownAI Logo" class="header-logo-img" />
            <div class="header-logo-text-group">
                <span class="header-company-name">MarkdownAI</span>
                <span class="header-sub-slogan">Markdown is all you need!</span>
            </div>
        </button>
        {#if logoMenuOpen}
            <button type="button" class="header-logo-backdrop" aria-label="Close" onclick={() => (logoMenuOpen = false)}></button>
            <div class="header-logo-menu" role="menu">
                <button type="button" role="menuitem" onclick={openPapeRoboInNewTab}>Open HyperRobo in a new tab</button>
            </div>
        {/if}
    </div>

    <!-- Theme switch and user/login at top right -->
    <div class="theme-switch-container">
        <button class="theme-switch" onclick={toggleTheme}>
            {uiTheme === 'dark' ? '☀️' : '🌙'}
        </button>
        {#if activeStack}
            <button class="theme-switch" onclick={() => openStackPreview(activeStack)} title="Preview (no menu)">🔍</button>
        {/if}
        {#if data.session?.user}
            <div 
                class="user-profile clickable-profile" 
                onclick={openSettingsModal}
                onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { openSettingsModal(); } }}
                role="button"
                tabindex="0"
                title="Settings"
            >
                {#if data.session.user.user_metadata?.avatar_url}
                    <img 
                        src={data.session.user.user_metadata.avatar_url} 
                        alt="User Avatar" 
                        class="user-avatar" 
                        referrerpolicy="no-referrer"
                    />
                {/if}
                <span class="user-name">
                    {data.session.user.user_metadata?.nickname || data.session.user.user_metadata?.full_name || data.session.user.user_metadata?.name || 'User'}
                </span>
            </div>
        {:else}
            <button class="theme-switch login-btn" onclick={() => goto(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)}>
                Login
            </button>
        {/if}
    </div>

    <!-- Prompt input box repositioned slightly higher -->
    <div class="landing-panel">
        <h1 class="title">
            <img src="/favicon.png" alt="HyperCardBook Logo" class="title-logo" />
            HyperCardBook
        </h1>
        <p class="subtitle">Markdown is all you need!</p>

        <form bind:this={formEl} onsubmit={handleSubmit} class="prompt-form" id="tour-prompt">
            <div class="prompt-textarea-wrapper">
                <textarea
                    bind:this={textareaEl}
                    bind:value={prompt}
                    placeholder="Please enter the prompt to create the book."
                    rows="4"
                    disabled={!data.currentUserId || isSubmitting}
                    onkeydown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            formEl?.requestSubmit();
                        }
                    }}
                ></textarea>
                
                <!-- Hidden file input for attachments -->
                <input
                    type="file"
                    accept="image/*,text/plain,text/markdown,.md,.txt"
                    multiple
                    bind:this={fileInputEl}
                    onchange={handleAttachedFilesChange}
                    class="hidden-file-input"
                />

                <!-- Attached files preview container inside the wrapper -->
                {#if attachedFiles.length > 0}
                    <div class="attached-files-preview-bar">
                        {#each attachedFiles as file}
                            <div class="attached-file-badge" class:error={file.status === 'error'}>
                                {#if file.status === 'uploading' || file.status === 'loading'}
                                    <div class="badge-spinner"></div>
                                {:else if file.type === 'image' && file.url}
                                    <button type="button" class="badge-thumb-btn" onclick={() => previewImage = { url: file.url!, name: file.name }} title="Preview image">
                                        <img src={file.url} alt={file.name} class="badge-thumb" />
                                    </button>
                                {:else}
                                    <span class="badge-icon">📄</span>
                                {/if}
                                <span class="badge-name" title={file.name}>{file.name}</span>
                                <button
                                    type="button"
                                    class="badge-remove-btn"
                                    onclick={() => removeAttachedFile(file.id)}
                                    title="Remove attachment"
                                >
                                    ✕
                                </button>
                            </div>
                        {/each}
                    </div>
                {/if}


                <div class="prompt-bottom-row">
                    <div class="prompt-bottom-left">
                        <!-- 1. Attach Button -->
                        <div class="create-menu-wrapper">
                            <button
                                type="button"
                                class="attach-trigger-btn"
                                class:active={webSearchEnabled || imageGenEnabled || planMode}
                                onclick={() => { showCreateMenu = !showCreateMenu; }}
                                disabled={!data.currentUserId || isSubmitting}
                                title="Creation options"
                                aria-haspopup="menu"
                                aria-expanded={showCreateMenu}
                            >
                                ➕
                            </button>
                            {#if showCreateMenu}
                                <div class="create-menu" role="menu">
                                    <button type="button" role="menuitemcheckbox" aria-checked={imageGenEnabled} class:active={imageGenEnabled} onclick={() => { imageGenEnabled = !imageGenEnabled; }}>
                                        <span>🏙️</span> Generate image
                                    </button>
                                    <button type="button" role="menuitemcheckbox" aria-checked={webSearchEnabled} class:active={webSearchEnabled} onclick={() => { webSearchEnabled = !webSearchEnabled; }}>
                                        <span>🔍</span> Internet search
                                    </button>
                                    <button type="button" role="menuitem" onclick={() => { showCreateMenu = false; fileInputEl?.click(); }}>
                                        <span>🗄️</span> Add file
                                    </button>
                                    <button type="button" role="menuitemcheckbox" aria-checked={planMode} class:active={planMode} title={planMode ? 'Plan mode: ON. Books and cards are not changed.' : 'Plan mode: OFF'} onclick={() => { planMode = !planMode; }}>
                                        <span>📝</span> Plan mode
                                    </button>
                                </div>
                            {/if}
                        </div>
                        <AiModelPicker disabled={!data.currentUserId || isSubmitting} imageMode={imageGenEnabled} />
                        <!-- 2. Mode Toggle (Card / Book) -->
                        <div class="mode-toggle-container">
                            <label class="mode-toggle-label">
                                <input type="radio" name="mode" value="card" bind:group={selectedMode} disabled={!data.currentUserId || isSubmitting} />
                                <span>Card</span>
                            </label>
                            <label class="mode-toggle-label">
                                <input type="radio" name="mode" value="book" bind:group={selectedMode} disabled={!data.currentUserId || isSubmitting} />
                                <span>Book</span>
                            </label>
                        </div>
                    </div>

                    <button type="submit" class="submit-btn" disabled={!data.currentUserId || isSubmitting}>
                        {#if isSubmitting}
                            <div class="spinner"></div>
                        {:else}
                            {prompt.trim() || attachedFiles.length > 0 ? 'Run' : 'New'} ⌘↩︎
                        {/if}
                    </button>
                </div>
            </div>
            <!-- Plan Mode Display with ❓ (the public API Card) and 📱 PapeRobo buttons on the right end -->
            <div class="prompt-plan-mode" style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px; margin-bottom: 0;">
                <span>
                    Plan: {currentPlan === 'enterprise' ? 'Enterprise' : currentPlan === 'pro' ? 'Pro' : currentPlan === 'standard' ? 'Standard' : 'Free'}
                </span>
                <div style="display: flex; align-items: center;">
                    <a
                        class="split-view-trigger-btn"
                        href="/hypercard/markdownai-api"
                        target="_blank"
                        rel="noopener"
                        title="MarkdownAI Public API"
                        aria-label="MarkdownAI Public API"
                        style="text-decoration: none;"
                    >
                        ❓
                    </a>
                    <button
                        type="button"
                        class="split-view-trigger-btn"
                        onclick={() => isPromptCallOpen = true}
                        title="Open Split View with HyperRobo"
                    >
                        📱
                    </button>
                </div>
            </div>
        </form>
    </div>



    <!-- 3D wooden bookshelf displayed directly on the landing page -->
    <div class="bookshelf-section">
        {#if shelfNotice}
            <div class="shelf-notice shelf-notice-{shelfNotice.kind}" role={shelfNotice.kind === 'error' ? 'alert' : 'status'} aria-live="polite">
                {#if shelfNotice.kind === 'busy'}<span class="shelf-spinner" aria-hidden="true"></span>{/if}
                <span>{shelfNotice.text}</span>
            </div>
        {/if}
        {#if activeStack}
            <div class="public-books-separator">
                <button type="button" class="theme-switch" onclick={leaveStack}>‹ Back</button>
                <div class="golden-plate no-pointer">{activeStack.title}</div>
            </div>
            {#if !displayedBooks || displayedBooks.length === 0}
                <div class="empty-shelf">
                    <p>There are no books or cards in this stack.</p>
                </div>
            {:else}
                <Bookshelf
                    books={displayedBooks}
                    currentUserId={data.currentUserId ?? 'global'}
                    showActions={true}
                    bind:selectedBookId={selectedBookId}
                    onPromptSelect={handlePromptSelect}
                    onEditBook={handleEditBook}
                    onDeleteBook={handleDeleteBook}
                    onDownloadBook={handleDownloadBook}
                    fromPage="home"
                    showStackBtn={!isMiniAppSelectionMode}
                    showRoboBookBtn={!isMiniAppSelectionMode}
                    isStackSelection={shelfSelecting}
                    selectedStackBookIds={shelfSelectedIds}
                    isRoboBookSelection={isRoboBookSelectionMode}
                    selectedRoboBookIds={selectedRoboBookIds}
                    onToggleSelection={handleToggleSelectionWrapper}
                    onStackClick={handleStackClick}
                    onDuplicateStack={handleDuplicateStack}
                    onToggleStackSelectionMode={toggleStackSelectionMode}
                    onToggleRoboBookSelectionMode={toggleRoboBookSelectionMode}
                    onRoboBookClick={openRoboBookView}
                />
            {/if}
        {:else}
            {#if !booksLoaded}
                <div class="empty-shelf shelf-loading" role="status" aria-live="polite">
                    <span class="shelf-spinner" aria-hidden="true"></span>
                    <p>Loading bookshelf…</p>
                </div>
            {:else if booksLoadFailed}
                <div class="empty-shelf" role="alert">
                    <p>Could not load the bookshelf.</p>
                    <button type="button" class="theme-switch" onclick={() => invalidateAll()}>Retry</button>
                </div>
            {/if}
            <!-- Always render Quark's Choice if available -->
            {#if quarksChoiceList && quarksChoiceList.length > 0}
                <div class="public-books-separator">
                    {@render shelfPlate('quark', "Quark's Choice")}
                </div>
                <Bookshelf
                    books={isShelfCollapsed('quark') ? [] : quarksChoiceList}
                    currentUserId={data.currentUserId ?? 'global'}
                    showActions={true}
                    isPublicShelf={true}
                    bind:selectedBookId={selectedBookId}
                    onPromptSelect={handlePromptSelect}
                    onEditBook={handleEditBook}
                    onDeleteBook={handleDeleteBook}
                    onDownloadBook={handleDownloadBook}
                    fromPage="home"
                    showHyperCardTvBtn={true}
                    onPapeRoboClick={() => window.open(buildPapeRoboUrl(), '_blank', 'noopener')}
                    isStackSelection={shelfSelecting}
                    selectedStackBookIds={shelfSelectedIds}
                    isRoboBookSelection={isRoboBookSelectionMode}
                    selectedRoboBookIds={selectedRoboBookIds}
                    onToggleSelection={handleToggleSelectionWrapper}
                    onStackClick={handleStackClick}
                    onDuplicateStack={handleDuplicateStack}
                    onToggleStackSelectionMode={toggleStackSelectionMode}
                    onToggleRoboBookSelectionMode={toggleRoboBookSelectionMode}
                    onRoboBookClick={openRoboBookView}
                />
            {/if}

            <!-- Render My Books if user has any books -->
            {#if topBooksList && topBooksList.length > 0}
                <div class="public-books-separator">
                    {@render shelfPlate('mine', "My Books")}
                </div>
                <Bookshelf
                    books={isShelfCollapsed('mine') ? [] : topBooksList}
                    currentUserId={data.currentUserId ?? 'global'}
                    showActions={true}
                    bind:selectedBookId={selectedBookId}
                    onPromptSelect={handlePromptSelect}
                    onEditBook={handleEditBook}
                    onDeleteBook={handleDeleteBook}
                    onDownloadBook={handleDownloadBook}
                    fromPage="home"
                    showStackBtn={!isMiniAppSelectionMode}
                    showRoboBookBtn={!isMiniAppSelectionMode}
                    isStackSelection={shelfSelecting}
                    selectedStackBookIds={shelfSelectedIds}
                    isRoboBookSelection={isRoboBookSelectionMode}
                    selectedRoboBookIds={selectedRoboBookIds}
                    onToggleSelection={handleToggleSelectionWrapper}
                    onStackClick={handleStackClick}
                    onDuplicateStack={handleDuplicateStack}
                    onToggleStackSelectionMode={toggleStackSelectionMode}
                    onToggleRoboBookSelectionMode={toggleRoboBookSelectionMode}
                    onRoboBookClick={openRoboBookView}
                />
            {/if}

            <!-- Always render Sample Books (preceded by Sample Books golden plate) -->
            {#if sampleBooksList && sampleBooksList.length > 0}
                <div class="public-books-separator">
                    {@render shelfPlate('sample', "Sample Books")}
                </div>
                <Bookshelf
                    books={isShelfCollapsed('sample') ? [] : sampleBooksList}
                    currentUserId={data.currentUserId ?? 'global'}
                    showActions={true}
                    bind:selectedBookId={selectedBookId}
                    onPromptSelect={handlePromptSelect}
                    onEditBook={handleEditBook}
                    onDeleteBook={handleDeleteBook}
                    onDownloadBook={handleDownloadBook}
                    fromPage="home"
                    showStackBtn={myBooksList.length === 0 && !isMiniAppSelectionMode}
                    showRoboBookBtn={myBooksList.length === 0 && !isMiniAppSelectionMode}
                    isStackSelection={shelfSelecting}
                    selectedStackBookIds={shelfSelectedIds}
                    isRoboBookSelection={isRoboBookSelectionMode}
                    selectedRoboBookIds={selectedRoboBookIds}
                    onToggleSelection={handleToggleSelectionWrapper}
                    onStackClick={handleStackClick}
                    onDuplicateStack={handleDuplicateStack}
                    onToggleStackSelectionMode={toggleStackSelectionMode}
                    onToggleRoboBookSelectionMode={toggleRoboBookSelectionMode}
                    onRoboBookClick={openRoboBookView}
                    showMoreBtn={!showPublicSection}
                    moreDisabled={!hasMorePublic || isLoadingMorePublic}
                    onMoreClick={handleLoadPublicBooks}
                />
            {/if}

            <!-- Render Public Books if showPublicSection is true -->
            {#if showPublicSection}
                {#if isLoadingMorePublic && publicBooksList.length === 0}
                    <div class="public-books-separator">
                        {@render shelfPlate('public-0', 'Public Books')}
                    </div>
                    <div class="empty-shelf">
                        <p>Loading Public Books...</p>
                    </div>
                {:else if filteredPublicBooksList.length === 0}
                    <div class="public-books-separator">
                        {@render shelfPlate('public-0', 'Public Books')}
                    </div>
                    <div class="empty-shelf">
                        <p>No public books match the current filters.</p>
                    </div>
                {:else}
                    {#each publicChunks as chunk, ci (ci)}
                        <div class="public-books-separator">
                            {@render shelfPlate(`public-${ci}`, ci === 0 ? 'Public Books' : `Public Books ${ci + 1}`)}
                        </div>
                        <Bookshelf
                            books={isShelfCollapsed(`public-${ci}`) ? [] : chunk}
                            currentUserId={data.currentUserId ?? 'global'}
                            showActions={true}
                            isPublicShelf={true}
                            bind:selectedBookId={selectedBookId}
                            onPromptSelect={handlePromptSelect}
                            onEditBook={handleEditBook}
                            onDeleteBook={handleDeleteBook}
                            onDownloadBook={handleDownloadBook}
                            fromPage="home"
                            showStackBtn={false}
                            isStackSelection={shelfSelecting}
                            selectedStackBookIds={shelfSelectedIds}
                            isRoboBookSelection={isRoboBookSelectionMode}
                            selectedRoboBookIds={selectedRoboBookIds}
                            onToggleSelection={handleToggleSelectionWrapper}
                            onStackClick={handleStackClick}
                            onDuplicateStack={handleDuplicateStack}
                            onToggleStackSelectionMode={toggleStackSelectionMode}
                            onToggleRoboBookSelectionMode={toggleRoboBookSelectionMode}
                            onRoboBookClick={openRoboBookView}
                            showMoreBtn={ci === publicChunks.length - 1}
                            moreDisabled={!hasMorePublic || isLoadingMorePublic}
                            onMoreClick={handleLoadPublicBooks}
                        />
                    {/each}
                {/if}
            {/if}

            <PublicSearchMenu
                typeFilters={documentSelection ? PB_TYPE_FILTERS.filter(f => f.id === selectionPublicType(documentSelectionKind) || (documentSelectionKind === 'book' && f.id === 'graphic')) : PB_TYPE_FILTERS}
                typeValue={pbTypeFilter}
                onTypeChange={handlePublicTypeFilter}
                ddcClasses={DDC_CLASSES}
                ddcMajor={pbDdcMajor}
                ddcMinor={pbDdcMinor}
                ddcMinorOptions={pbDdcMinorOptions}
                onDdcMajorChange={handlePublicDdcMajor}
                onDdcMinorChange={handlePublicDdcMinor}
                titleQuery={pbTitleQuery}
                onTitleChange={handlePublicTitleQuery}
                authorQuery={pbAuthorQuery}
                onAuthorChange={handlePublicAuthorQuery}
            />
        {/if}
    </div>

    <!-- Stack Editor Popup Panel -->
    {#if showStackModal}
        <div class="stack-popup-panel">
            <div class="stack-popup-header">
                <h3>HyperStack</h3>
                <div class="stack-header-actions" style="display: flex; gap: 8px; align-items: center;">
                    <button 
                        class="stack-publish-btn" 
                        class:is-public={isStackPublic}
                        onclick={handleStackPublishBtnClick} 
                        title={isStackPublic ? 'Unpublish' : 'Publish'}
                        style="background: none; border: none; color: #a0aec0; font-size: 1.1rem; cursor: pointer; padding: 4px;"
                    >
                        {isStackPublic ? '👤' : '👥'}
                    </button>
                    <button class="close-popup-btn" onclick={cancelStackSelection}>✕</button>
                </div>
            </div>
            <div class="stack-popup-body">
                <p class="select-hint">Select HyperBook or HyperCard.</p>
                
                <div class="form-group-stack">
                    <label for="stack-title">Stack Name</label>
                    <input 
                        id="stack-title"
                        type="text" 
                        bind:value={stackTitle} 
                        placeholder="HyperStack001" 
                        class="stack-title-input-field"
                    />
                </div>

                <div class="form-group-stack">
                    <label for="stack-description">Description</label>
                    <textarea 
                        id="stack-description"
                        bind:value={stackDescription} 
                        placeholder="Enter stack description..." 
                        class="stack-title-input-field"
                        rows="2"
                        style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); background: rgba(0,0,0,0.2); color: #fff; font-family: inherit; resize: vertical; box-sizing: border-box;"
                    ></textarea>
                </div>

                <div class="stack-listbox-container">
                    <label class="listbox-label">HyperCard or HyperBook</label>
                    <div class="stack-listbox">
                        {#if selectedStackBooks.length === 0}
                            <div class="empty-listbox">No items selected</div>
                        {:else}
                            <div class="listbox-items">
                                {#each selectedStackBooks as item, idx}
                                    <div class="listbox-item">
                                        <span class="item-title" title={item.title}>{item.title}</span>
                                        <span class="item-badge">{item.isCard ? 'Card' : 'Book'}</span>
                                        <div class="item-controls">
                                            <button 
                                                type="button"
                                                class="control-arrow-btn"
                                                onclick={() => moveStackItem(idx, -1)}
                                                disabled={idx === 0}
                                                title="Move Up"
                                            >
                                                ▲
                                            </button>
                                            <button 
                                                type="button"
                                                class="control-arrow-btn"
                                                onclick={() => moveStackItem(idx, 1)}
                                                disabled={idx === selectedStackBooks.length - 1}
                                                title="Move Down"
                                            >
                                                ▼
                                            </button>
                                            <button 
                                                type="button"
                                                class="control-remove-btn"
                                                onclick={() => removeStackItem(idx)}
                                                title="Delete"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    </div>
                                {/each}
                            </div>
                        {/if}
                    </div>
                </div>
            </div>
            <div class="stack-popup-footer">
                <button class="btn-popup btn-popup-secondary" onclick={cancelStackSelection}>Cancel</button>
                <button class="btn-popup btn-popup-primary" onclick={saveStack} disabled={selectedStackBooks.length === 0}>
                    Save
                </button>
            </div>
        </div>
    {/if}

    <!-- MiniApp selection panel -->
    {#if showMiniAppModal}
        <div class="stack-popup-panel">
            <div class="stack-popup-header">
                <h3>{selectionTitle}</h3>
                <div class="stack-header-actions" style="display: flex; gap: 8px; align-items: center;">
                    <button class="close-popup-btn" onclick={cancelMiniAppSelection} disabled={isSavingMiniApp}>✕</button>
                </div>
            </div>
            <div class="stack-popup-body">
                {#if documentSelection}
                    <p class="select-hint">Select items from the shelf, then press Save to attach them to the HyperRobo chat.</p>
                    {#if documentSelection.category === 'content'}
                        <label class="listbox-label" for="document-content-kind">HyperContent</label>
                        <select id="document-content-kind" value={documentSelectionKind || ''} onchange={(event) => changeDocumentKind(event.currentTarget.value as SelectionKind)} disabled={isSavingMiniApp}>
                            <option value="" disabled>Choose a type</option>
                            {#each CONTENT_KINDS as item}<option value={item.kind}>{item.title}</option>{/each}
                        </select>
                    {/if}
                {:else}
                    <p class="select-hint">Select MiniApps to use in HyperRobo chats.</p>
                    <p class="select-hint">⚠ MiniApps made by others run scripts. Choose only ones you trust.</p>
                {/if}
                <div class="stack-listbox-container">
                    <label class="listbox-label">{selectionTitle} ({selectedMiniApps.length}/{selectionLimit})</label>
                    <div class="stack-listbox">
                        {#if selectedMiniApps.length === 0}
                            <div class="empty-listbox">No items selected</div>
                        {:else}
                            <div class="listbox-items">
                                {#each selectedMiniApps as item, idx (item.id)}
                                    <div class="listbox-item">
                                        <span class="item-title" title={item.title}>{item.title}</span>
                                        <span class="item-badge">{documentSelection ? documentSelectionKind : 'MiniApp'}</span>
                                        <div class="item-controls">
                                            <button type="button" class="control-arrow-btn" onclick={() => moveMiniApp(idx, -1)} disabled={idx === 0} title="Move Up">▲</button>
                                            <button type="button" class="control-arrow-btn" onclick={() => moveMiniApp(idx, 1)} disabled={idx === selectedMiniApps.length - 1} title="Move Down">▼</button>
                                            <button type="button" class="control-remove-btn" onclick={() => handleToggleMiniApp(documentSelection ? item : { ...item, isMiniApp: true })} title="Delete">✕</button>
                                        </div>
                                    </div>
                                {/each}
                            </div>
                        {/if}
                    </div>
                </div>
            </div>
            <div class="stack-popup-footer">
                <button class="btn-popup btn-popup-secondary" onclick={cancelMiniAppSelection} disabled={isSavingMiniApp}>Cancel</button>
                <button class="btn-popup btn-popup-primary" onclick={() => saveMiniApps()} disabled={isSavingMiniApp || Boolean(documentSelection && (!documentSelectionKind || !selectedMiniApps.length))}>
                    {isSavingMiniApp ? 'Saving...' : 'Save'}
                </button>
            </div>
        </div>
    {/if}
    {#if miniAppSavedNotice}
        <div class="stack-popup-panel">
            <div class="stack-popup-body">
                <p class="select-hint">Saved. Return to HyperRobo.</p>
            </div>
            <div class="stack-popup-footer">
                <button class="btn-popup btn-popup-primary" onclick={() => miniAppSavedNotice = false}>OK</button>
            </div>
        </div>
    {/if}

    <!-- RoboBook Save Popup Panel -->
    {#if showRoboBookModal}
        <div class="stack-popup-panel">
            <div class="stack-popup-header">
                <h3>🤖 RoboBook</h3>
                <div class="stack-header-actions" style="display: flex; gap: 8px; align-items: center;">
                    <button 
                        class="stack-publish-btn" 
                        class:is-public={isRoboBookPublic}
                        onclick={handleRoboBookPublishBtnClick} 
                        title={isRoboBookPublic ? 'Unpublish' : 'Publish'}
                        style="background: none; border: none; color: #a0aec0; font-size: 1.1rem; cursor: pointer; padding: 4px;"
                    >
                        {isRoboBookPublic ? '👤' : '👥'}
                    </button>
                    <button class="close-popup-btn" onclick={cancelRoboBookSelection} disabled={isSavingRoboBook}>✕</button>
                </div>
            </div>
            <div class="stack-popup-body">
                <p class="select-hint">Select one HyperRobo character and one HyperBook/Card from the shelf.</p>
                
                <div class="form-group-stack">
                    <label for="robobook-title">RoboBook Name</label>
                    <input 
                        id="robobook-title"
                        type="text" 
                        bind:value={roboBookTitle} 
                        placeholder="RoboBook001" 
                        class="stack-title-input-field"
                        disabled={isSavingRoboBook}
                    />
                </div>

                <div class="form-group-stack">
                    <label for="robobook-description">Description</label>
                    <textarea 
                        id="robobook-description"
                        bind:value={roboBookDescription} 
                        placeholder="Enter description..." 
                        class="stack-title-input-field"
                        disabled={isSavingRoboBook}
                        rows="2"
                        style="width: 100%; padding: 8px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.2); background: rgba(0,0,0,0.2); color: #fff; font-family: inherit; resize: vertical; box-sizing: border-box;"
                    ></textarea>
                </div>

                <div class="form-group-stack" style="display: flex; align-items: center; gap: 8px; margin: 10px 0;">
                    <input 
                        id="robobook-hide-book"
                        type="checkbox" 
                        bind:checked={hideHyperbook} 
                        disabled={isSavingRoboBook}
                        style="width: auto; cursor: pointer; margin: 0;"
                    />
                    <label for="robobook-hide-book" style="margin: 0; cursor: pointer; user-select: none; color: #a0aec0; font-size: 0.85rem;">Hide HyperBook or Card</label>
                </div>

                <div class="stack-listbox-container">
                    <label class="listbox-label">Selected Items</label>
                    <div class="stack-listbox">
                        {#if selectedRoboBookItems.length === 0}
                            <div class="empty-listbox">No items selected</div>
                        {:else}
                            <div class="listbox-items">
                                {#each selectedRoboBookItems as item}
                                    <div class="listbox-item">
                                        <span class="item-title" title={item.title}>{item.title}</span>
                                        <span class="item-badge">{item.playMode === 'paperobo' ? 'HyperRobo' : 'Book'}</span>
                                    </div>
                                {/each}
                            </div>
                        {/if}
                    </div>
                </div>
            </div>
            <div class="stack-popup-footer">
                <button class="btn-popup btn-popup-secondary" onclick={cancelRoboBookSelection} disabled={isSavingRoboBook}>Cancel</button>
                <button class="btn-popup btn-popup-primary" onclick={saveRoboBook} disabled={selectedRoboBookItems.length !== 2 || isSavingRoboBook}>
                    {isSavingRoboBook ? 'Saving...' : 'Save'}
                </button>
            </div>
        </div>
    {/if}

    {#if previewImage}
        <div class="image-preview-overlay" onclick={() => previewImage = null} role="presentation">
            <img src={previewImage.url} alt={previewImage.name} class="image-preview-img" />
        </div>
    {/if}

    <!-- Stack Publish confirmation modal -->
    {#if showStackPublishModal}
        <div class="modal-overlay" onclick={() => showStackPublishModal = false} role="presentation">
            <div class="publish-modal-card" onclick={(e) => e.stopPropagation()} role="presentation">
                <div class="publish-modal-body">
                    <p>Published content is visible to everyone.</p>
                    <p>It may be searchable on Google.</p>
                    <p>Other users can reuse and build upon your work.</p>
                    
                    <label class="publish-confirm-label">
                        <input type="checkbox" bind:checked={stackConfirmLegal} />
                        <span>I confirm that my data is legal and follows the rules.</span>
                    </label>
                </div>
                <div class="publish-modal-footer">
                    <button class="btn-cancel" onclick={() => showStackPublishModal = false}>Cancel</button>
                    <button class="btn-publish" onclick={executeStackPublish} disabled={!stackConfirmLegal}>
                        Publish
                    </button>
                </div>
            </div>
        </div>
    {/if}

    <!-- Stack Unpublish confirmation modal -->
    {#if showStackUnpublishModal}
        <div class="modal-overlay" onclick={() => showStackUnpublishModal = false} role="presentation">
            <div class="publish-modal-card" onclick={(e) => e.stopPropagation()} role="presentation">
                <div class="publish-modal-body">
                    <p>Make this private?</p>
                </div>
                <div class="publish-modal-footer">
                    <button class="btn-cancel" onclick={() => showStackUnpublishModal = false}>Cancel</button>
                    <button class="btn-publish" onclick={executeStackUnpublish}>
                        Make Private
                    </button>
                </div>
            </div>
        </div>
    {/if}

    <!-- RoboBook Publish confirmation modal -->
    {#if showRoboBookPublishModal}
        <div class="modal-overlay" onclick={() => showRoboBookPublishModal = false} role="presentation">
            <div class="publish-modal-card" onclick={(e) => e.stopPropagation()} role="presentation">
                <div class="publish-modal-body">
                    <p>Published content is visible to everyone.</p>
                    <p>It may be searchable on Google.</p>
                    <p>Other users can reuse and build upon your work.</p>
                    
                    <label class="publish-confirm-label">
                        <input type="checkbox" bind:checked={roboBookConfirmLegal} />
                        <span>I confirm that my data is legal and follows the rules.</span>
                    </label>
                </div>
                <div class="publish-modal-footer">
                    <button class="btn-cancel" onclick={() => showRoboBookPublishModal = false}>Cancel</button>
                    <button class="btn-publish" onclick={executeRoboBookPublish} disabled={!roboBookConfirmLegal}>
                        Publish
                    </button>
                </div>
            </div>
        </div>
    {/if}

    <!-- RoboBook Unpublish confirmation modal -->
    {#if showRoboBookUnpublishModal}
        <div class="modal-overlay" onclick={() => showRoboBookUnpublishModal = false} role="presentation">
            <div class="publish-modal-card" onclick={(e) => e.stopPropagation()} role="presentation">
                <div class="publish-modal-body">
                    <p>Make this private?</p>
                </div>
                <div class="publish-modal-footer">
                    <button class="btn-cancel" onclick={() => showRoboBookUnpublishModal = false}>Cancel</button>
                    <button class="btn-publish" onclick={executeRoboBookUnpublish}>
                        Make Private
                    </button>
                </div>
            </div>
        </div>
    {/if}

    {#if showOnboardingModal}
        <div class="modal-overlay">
            <div class="settings-modal-card onboarding-card" onclick={(e) => e.stopPropagation()} role="presentation">
                <div class="modal-header">
                    <h2>Welcome to HyperCardBook</h2>
                </div>
                <div class="modal-body">
                    <p class="onboarding-desc" style="color: #cbd5e1; margin-bottom: 20px; font-size: 14px;">Please set up your pen name and default reading language to get started.</p>
                    <div class="form-group">
                        <label for="onboarding-nickname" style="display: block; margin-bottom: 8px; font-size: 13px; color: #9ca3af;">Pen Name (Nickname)</label>
                        <input id="onboarding-nickname" type="text" bind:value={onboardingNickname} placeholder="e.g., Quark" style="width: 100%; padding: 10px; background: rgba(0, 0, 0, 0.2); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 6px; color: #fff; font-size: 14px; outline: none; box-sizing: border-box;" />
                    </div>
                    <div class="form-group" style="margin-top: 16px;">
                        <label for="onboarding-language" style="display: block; margin-bottom: 8px; font-size: 13px; color: #9ca3af;">Default Reading Language</label>
                        <select id="onboarding-language" bind:value={onboardingLanguage} style="width: 100%; padding: 10px; background: #1f2937; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 6px; color: #fff; font-size: 14px; outline: none; box-sizing: border-box;">
                            {#each LANGUAGES as lang}
                                <option value={lang.code}>{lang.flag} {lang.label}</option>
                            {/each}
                        </select>
                    </div>
                </div>
                <div class="modal-footer" style="margin-top: 24px; display: flex; justify-content: flex-end;">
                    <button class="save-btn" onclick={saveOnboarding} style="background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%); border: none; color: #fff; padding: 10px 20px; border-radius: 6px; font-weight: 600; cursor: pointer; transition: filter 0.2s;">Get Started</button>
                </div>
            </div>
        </div>
    {/if}

    {#if showSettingsModal}
        <div class="modal-overlay" onclick={() => showSettingsModal = false} onkeydown={(e) => e.key === 'Escape' && (showSettingsModal = false)} role="presentation">
            <div class="settings-modal-card" class:pricing-modal={settingsActiveTab === 'plan'} onclick={(e) => e.stopPropagation()} role="presentation">
                <div class="modal-header">
                    <h2>Settings</h2>
                    <button class="close-btn" onclick={() => showSettingsModal = false}>✕</button>
                </div>
                
                <div class="modal-tabs">
                    <button 
                        class="tab-link" 
                        class:active={settingsActiveTab === 'profile'} 
                        onclick={() => settingsActiveTab = 'profile'}
                    >
                        Profile
                    </button>
                    <button 
                        class="tab-link" 
                        class:active={settingsActiveTab === 'hypercardbook'} 
                        onclick={() => settingsActiveTab = 'hypercardbook'}
                    >
                        hypercardbook.md
                    </button>
                    <button
                        class="tab-link"
                        class:active={settingsActiveTab === 'apiKey'}
                        onclick={() => settingsActiveTab = 'apiKey'}
                    >
                        API Key
                    </button>
                    <button
                        class="tab-link"
                        class:active={settingsActiveTab === 'github'}
                        onclick={() => settingsActiveTab = 'github'}
                    >
                        GitHub
                    </button>
                    <button
                        class="tab-link"
                        class:active={settingsActiveTab === 'plugin'}
                        onclick={() => settingsActiveTab = 'plugin'}
                    >
                        Plugin
                    </button>
                    <button 
                        class="tab-link" 
                        class:active={settingsActiveTab === 'plan'} 
                        onclick={() => settingsActiveTab = 'plan'}
                    >
                        Plan
                    </button>
                </div>
                
                <div class="modal-body">
                    {#if settingsActiveTab === 'profile'}
                        <div class="tab-pane">
                            <div class="form-group">
                                <label for="setting-avatar">Avatar</label>
                                <div class="avatar-edit-container">
                                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                                    <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
                                    <img 
                                        src={profileAvatarUrl || '/default-avatar.png'} 
                                        alt="Preview" 
                                        class="avatar-preview clickable-avatar" 
                                        onclick={() => avatarFileInputEl?.click()}
                                        role="button"
                                        tabindex="0"
                                    />
                                    <span class="avatar-google-name">
                                        {data.session?.user?.user_metadata?.full_name || data.session?.user?.user_metadata?.name || ''}
                                    </span>
                                    <input 
                                        type="file" 
                                        accept="image/*" 
                                        bind:this={avatarFileInputEl} 
                                        onchange={handleAvatarUpload} 
                                        class="hidden-file-input" 
                                    />
                                    {#if isUploadingAvatar}
                                        <span class="uploading-status">Uploading...</span>
                                    {/if}
                                </div>
                            </div>
                            
                            <div class="form-group">
                                <label for="setting-nickname">Pen Name</label>
                                <input type="text" id="setting-nickname" bind:value={profileNickname} placeholder="" />
                            </div>
                            
                            <div class="form-group">
                                <label for="setting-language">Default Reading Language</label>
                                <select id="setting-language" bind:value={profileLanguage}>
                                    {#each LANGUAGES as lang}
                                        <option value={lang.code}>{lang.flag} {lang.label}</option>
                                    {/each}
                                </select>
                            </div>
                            
                            <div class="form-group">
                                <div class="biography-label-row">
                                    <label for="setting-bio">Biography</label>
                                    <label class="biography-book-toggle">
                                        <input type="checkbox" bind:checked={profileUseAuthorBioInBook} />
                                        <span>Use this Biography in the author profile at the end of the book.</span>
                                    </label>
                                </div>
                                <textarea id="setting-bio" bind:value={profileAuthorBio} rows="4" placeholder=""></textarea>
                            </div>

                            <div class="form-group">
                                <label for="setting-api-key">HyperBook DB API Key</label>
                                {#if newApiKey}
                                    <input type="text" id="setting-api-key" readonly value={newApiKey} onfocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
                                    <p class="api-key-note">Copy this key now. It will not be shown again. Send it as <code>Authorization: Bearer …</code>.</p>
                                {:else if apiKeyInfo}
                                    <p class="api-key-note" id="setting-api-key">{apiKeyInfo.prefix}… (created {new Date(apiKeyInfo.created_at).toLocaleDateString()})</p>
                                {:else}
                                    <p class="api-key-note" id="setting-api-key">No API key yet.</p>
                                {/if}
                                <div style="display: flex; gap: 8px;">
                                    <button type="button" class="plan-btn free-btn" style="width: auto; padding: 8px 20px;" disabled={apiKeyBusy} onclick={createApiKey}>
                                        {apiKeyInfo ? 'Create New Key' : 'Create API Key'}
                                    </button>
                                    {#if apiKeyInfo}
                                        <button type="button" class="plan-btn free-btn" style="width: auto; padding: 8px 20px;" disabled={apiKeyBusy} onclick={deleteApiKey}>
                                            Delete Key
                                        </button>
                                    {/if}
                                </div>
                            </div>

                            <div class="form-group">
                                <button type="button" class="plan-btn free-btn" style="width: auto; padding: 8px 20px;" onclick={handleLogout}>
                                    Logout
                                </button>
                            </div>

                            <div class="danger-zone">
                                <h3>Delete Account</h3>
                                {#if deleteStep === 'none'}
                                    <button type="button" class="danger-btn" onclick={startAccountDelete}>
                                        Delete...
                                    </button>
                                {:else if deleteStep === 'warn'}
                                    <div class="delete-warning-box">
                                        <p class="warning-text">⚠️ Warning: This action is permanent and cannot be undone. All your books and profile data will be deleted forever.</p>
                                        <button type="button" class="warn-ok-btn" onclick={acceptDeleteWarning}>
                                            OK
                                        </button>
                                    </div>
                                {:else if deleteStep === 'credentials' || deleteStep === 'loading'}
                                    <div class="delete-credentials-box">
                                        <p>Type your email address to confirm deletion.</p>
                                        {#if deleteErrorMsg}
                                            <p class="error-msg">{deleteErrorMsg}</p>
                                        {/if}
                                        <div class="form-group">
                                            <input 
                                                type="email" 
                                                bind:value={deleteConfirmEmail} 
                                                placeholder="Email" 
                                                disabled={deleteStep === 'loading'} 
                                            />
                                        </div>
                                        <div class="delete-actions">
                                            <button 
                                                type="button" 
                                                class="delete-cancel-btn" 
                                                onclick={() => deleteStep = 'none'}
                                                disabled={deleteStep === 'loading'}
                                            >
                                                Cancel
                                            </button>
                                            <button 
                                                type="button" 
                                                class="delete-execute-btn" 
                                                onclick={executeAccountDelete}
                                                disabled={deleteConfirmEmail.toLowerCase() !== data.session?.user?.email?.toLowerCase() || deleteStep === 'loading'}
                                            >
                                                {deleteStep === 'loading' ? 'Deleting...' : 'Delete Account'}
                                            </button>
                                        </div>
                                    </div>
                                {/if}
                            </div>
                        </div>
                    {:else if settingsActiveTab === 'hypercardbook'}
                        <div class="tab-pane">
                            <div class="editor-header">
                                <p>System Prompt</p>
                                <button type="button" class="reset-default-btn" onclick={() => profileHypercardbookMd = DEFAULT_HYPERCARDBOOK_MD}>Reset</button>
                            </div>
                            <textarea class="md-editor-textarea" bind:value={profileHypercardbookMd} rows="15"></textarea>
                        </div>
                    {:else if settingsActiveTab === 'plugin'}
                        <div class="tab-pane plugin-tab-layout">
                            <div class="plugin-main-section">
                                <h4 class="skill-section-title">Skills</h4>
                                {#if !isProPlan}
                                    <p class="skill-hint">Skills are available on the Pro plan or above.</p>
                                {:else if skillsLoadError}
                                    <p class="skill-error">{skillsLoadError}</p>
                                {/if}
                                <div class="plugin-list-wrapper">
                                    <table class="plugin-table">
                                        <thead>
                                            <tr>
                                                <th class="skill-toggle-cell">On</th>
                                                <th>Skill</th>
                                                <th>Description</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {#each userSkills as s (s.name)}
                                                <tr
                                                    class="plugin-row"
                                                    class:selected={skillEditorOpen && !skillReadOnly && skillOriginalName === s.name}
                                                    onclick={() => openUserSkill(s.name)}
                                                >
                                                    <td class="skill-toggle-cell">
                                                        <input
                                                            type="checkbox"
                                                            checked={s.enabled}
                                                            disabled={!isProPlan}
                                                            aria-label="Enable {s.name}"
                                                            onclick={(e) => e.stopPropagation()}
                                                            onchange={(e) => toggleUserSkill(s.name, e.currentTarget.checked)}
                                                        />
                                                    </td>
                                                    <td>{s.name}</td>
                                                    <td class="skill-desc-cell">{s.description}</td>
                                                </tr>
                                            {/each}
                                            {#each builtinSkills as s (s.name)}
                                                <tr
                                                    class="plugin-row"
                                                    class:selected={skillEditorOpen && skillReadOnly && skillFormName === s.name}
                                                    onclick={() => openBuiltinSkill(s)}
                                                >
                                                    <td class="skill-toggle-cell">
                                                        <input
                                                            type="checkbox"
                                                            checked={activePluginIds.includes(s.name)}
                                                            disabled={!isProPlan}
                                                            aria-label="Enable {s.name}"
                                                            onclick={(e) => e.stopPropagation()}
                                                            onchange={() => toggleActivePlugin(s.name)}
                                                        />
                                                    </td>
                                                    <td>{s.name} <span class="skill-badge">Built-in</span></td>
                                                    <td class="skill-desc-cell">{s.description}</td>
                                                </tr>
                                            {/each}
                                        </tbody>
                                    </table>
                                </div>

                                <div class="plugin-actions-row">
                                    <button type="button" class="plugin-action-btn" onclick={newSkill} disabled={!isProPlan}>New</button>
                                    <button type="button" class="plugin-action-btn" onclick={deleteCurrentSkill} disabled={!isProPlan || !skillOriginalName || skillReadOnly}>Delete</button>
                                </div>
                            </div>

                            {#if skillEditorOpen}
                                <div class="plugin-prompt-section skill-editor">
                                    <h4 class="skill-section-title">
                                        {skillReadOnly ? 'Built-in Skill (read only)' : skillOriginalName ? 'Edit Skill' : 'New Skill'}
                                    </h4>

                                    <div class="skill-field">
                                        <label for="skill-name-input">Name</label>
                                        <input
                                            id="skill-name-input"
                                            type="text"
                                            class="plugin-name-input skill-full-width"
                                            bind:value={skillFormName}
                                            placeholder="e.g. polite-tone"
                                            disabled={!isProPlan || skillReadOnly}
                                        />
                                        <span class="skill-hint">Lowercase letters, numbers, and hyphens. Invoke it with /{normalizeSkillName(skillFormName) || 'skill-name'}.</span>
                                    </div>

                                    <div class="skill-field">
                                        <label for="skill-description-input">Description</label>
                                        <textarea
                                            id="skill-description-input"
                                            class="md-editor-textarea skill-full-width"
                                            bind:value={skillFormDescription}
                                            rows="3"
                                            maxlength={SKILL_DESCRIPTION_MAX}
                                            placeholder="What the skill does AND when to use it. e.g. Rewrites text in polite language. Use when asked to make the wording more formal."
                                            disabled={!isProPlan || skillReadOnly}
                                        ></textarea>
                                        <span class="skill-hint">The AI sees only this text when deciding whether to load the skill. {skillFormDescription.length}/{SKILL_DESCRIPTION_MAX}</span>
                                    </div>

                                    <div class="skill-field">
                                        <label for="skill-body-input">Instructions (SKILL.md body)</label>
                                        <textarea
                                            id="skill-body-input"
                                            class="md-editor-textarea skill-full-width"
                                            bind:value={skillFormBody}
                                            rows="10"
                                            placeholder="Markdown instructions the AI follows after loading this skill..."
                                            disabled={!isProPlan || skillReadOnly}
                                        ></textarea>
                                    </div>

                                    {#if !skillReadOnly}
                                        <div class="skill-field">
                                            <span class="skill-field-label">Files</span>
                                            <span class="skill-hint">Optional reference material, assets, or scripts the AI uses only when needed (references/…, assets/…, or scripts/….py|.js — scripts run in an isolated sandbox without network access).</span>
                                            {#each skillFormFiles as file, i}
                                                <div class="skill-file">
                                                    <div class="skill-file-header">
                                                        <input
                                                            type="text"
                                                            class="plugin-name-input skill-file-path"
                                                            bind:value={file.path}
                                                            placeholder="references/guide.md"
                                                            aria-label="File path"
                                                            disabled={!isProPlan}
                                                        />
                                                        <button type="button" class="plugin-action-btn" onclick={() => removeSkillFile(i)} disabled={!isProPlan}>Remove</button>
                                                    </div>
                                                    <textarea
                                                        class="md-editor-textarea skill-full-width"
                                                        bind:value={file.content}
                                                        rows="4"
                                                        aria-label="File content"
                                                        disabled={!isProPlan}
                                                    ></textarea>
                                                </div>
                                            {/each}
                                            <div>
                                                <button type="button" class="plugin-action-btn" onclick={addSkillFile} disabled={!isProPlan}>+ Add file</button>
                                            </div>
                                        </div>

                                        <div class="ai-assistant-pane" style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.2); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px;">
                                            <span style="font-size: 12px; font-weight: 600; color: #c084fc;">AI Skill Generator / Refiner</span>
                                            <div style="display: flex; gap: 8px; width: 100%;">
                                                <input 
                                                    type="text" 
                                                    class="plugin-name-input" 
                                                    bind:value={aiInstructionInput} 
                                                    placeholder="e.g., Create a skill for polite tone, or make it stricter..."
                                                    style="flex: 1; min-width: 0;"
                                                    onkeydown={(e) => e.key === 'Enter' && runAIGenerator()}
                                                    disabled={!isProPlan || isGeneratingSkill}
                                                />
                                                <button 
                                                    type="button" 
                                                    class="plugin-action-btn" 
                                                    onclick={runAIGenerator}
                                                    disabled={!isProPlan || isGeneratingSkill || !aiInstructionInput.trim()}
                                                    style="background: #8b5cf6; border-color: #8b5cf6; color: #ffffff;"
                                                >
                                                    {isGeneratingSkill ? 'Running...' : 'Run'}
                                                </button>
                                            </div>
                                        </div>
                                    {/if}

                                    {#if skillFormError}
                                        <p class="skill-error">{skillFormError}</p>
                                    {/if}
                                    {#if skillFormNotice}
                                        <p class="skill-notice">{skillFormNotice}</p>
                                    {/if}

                                    <div class="plugin-actions-row skill-editor-actions">
                                        {#if skillReadOnly}
                                            <button type="button" class="plugin-action-btn" onclick={duplicateBuiltinSkill} disabled={!isProPlan}>Duplicate to edit</button>
                                        {:else}
                                            <button type="button" class="plugin-action-btn" onclick={resetSkillForm}>Close</button>
                                            <button
                                                type="button"
                                                class="plugin-action-btn"
                                                onclick={saveCurrentSkill}
                                                disabled={!isProPlan || isSavingSkill}
                                                style="background: #8b5cf6; border-color: #8b5cf6; color: #ffffff;"
                                            >
                                                {isSavingSkill ? 'Saving...' : 'Save skill'}
                                            </button>
                                        {/if}
                                    </div>
                                </div>
                            {/if}

                            <div class="plugin-main-section">
                                <h4 class="skill-section-title">Plugins</h4>
                                <div class="plugin-list-wrapper">
                                    <table class="plugin-table">
                                        <thead>
                                            <tr>
                                                <th class="skill-toggle-cell">On</th>
                                                <th>Plugin</th>
                                                <th>Description</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {#each SYSTEM_PLUGINS as p (p.id)}
                                                <tr>
                                                    <td class="skill-toggle-cell">
                                                        <input
                                                            type="checkbox"
                                                            checked={activePluginIds.includes(p.id)}
                                                            disabled={!isProPlan}
                                                            aria-label="Enable {p.name}"
                                                            onchange={() => toggleActivePlugin(p.id)}
                                                        />
                                                    </td>
                                                    <td>{p.name}</td>
                                                    <td class="skill-desc-cell">{p.description}</td>
                                                </tr>
                                            {/each}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    {:else if settingsActiveTab === 'github'}
                        <div class="tab-pane">
                            <h3 style="margin-top: 0; margin-bottom: 8px;">GitHub Integration</h3>
                            <p style="margin: 0 0 16px 0; font-size: 14px; color: #9ca3af;">
                                Connect your repository to push your books as Markdown files directly via the AI assistant. (Requires Standard plan or above)
                            </p>
                            
                            <div class="form-group">
                                <label for="setting-github-owner">GitHub Owner (Username or Organization)</label>
                                <input 
                                    type="text" 
                                    id="setting-github-owner" 
                                    bind:value={githubOwner} 
                                    disabled={!isPaidPlan} 
                                    placeholder="e.g., kouichinagata" 
                                    style="width: 100%; box-sizing: border-box;"
                                />
                            </div>

                            <div class="form-group" style="margin-top: 12px;">
                                <label for="setting-github-repo">GitHub Repository</label>
                                <input 
                                    type="text" 
                                    id="setting-github-repo" 
                                    bind:value={githubRepo} 
                                    disabled={!isPaidPlan} 
                                    placeholder="e.g., my-hyperbooks" 
                                    style="width: 100%; box-sizing: border-box;"
                                />
                            </div>

                            <div class="form-group" style="margin-top: 16px;">
                                <label>GitHub Connection</label>
                                {#if githubToken}
                                    <div style="display: flex; align-items: center; gap: 12px; margin-top: 8px;">
                                        <span style="color: #22c55e; font-weight: 500;">✓ Connected to GitHub</span>
                                        <button 
                                            type="button" 
                                            class="plan-btn" 
                                            style="background: #ef4444; border-color: #ef4444; color: white; padding: 6px 12px; font-size: 14px; width: auto;"
                                            onclick={disconnectGitHub}
                                        disabled={!isPaidPlan}
                                    >
                                        Disconnect
                                    </button>
                                </div>
                            {:else if githubUserCode}
                                <div style="margin-top: 8px; padding: 12px; background: rgba(255,255,255,0.05); border-radius: 6px;">
                                    <p style="margin: 0 0 8px 0; font-size: 14px;">
                                        1. Open <a href={githubVerifyUrl} target="_blank" rel="noopener noreferrer" style="color: #a78bfa; text-decoration: underline;">{githubVerifyUrl}</a> in your browser.
                                    </p>
                                    <p style="margin: 0 0 12px 0; font-size: 14px;">
                                        2. Enter code: <strong style="font-size: 18px; color: #a78bfa; letter-spacing: 1px;">{githubUserCode}</strong>
                                    </p>
                                    <p style="margin: 0; font-size: 12px; color: #9ca3af; display: flex; align-items: center; gap: 6px;">
                                        Waiting for GitHub authorization...
                                    </p>
                                </div>
                            {:else}
                                <button 
                                    type="button" 
                                    class="plan-btn" 
                                    style="margin-top: 8px; background: #24292f; border-color: #24292f; color: white; width: auto; padding: 8px 16px;"
                                    onclick={startGitHubConnect}
                                    disabled={!isPaidPlan || githubConnecting}
                                >
                                        {githubConnecting ? 'Connecting...' : 'Connect to GitHub'}
                                    </button>
                                {/if}
                            </div>
                        </div>
                    {:else if settingsActiveTab === 'apiKey'}
                        <div class="tab-pane">
                            <h3 style="margin-top: 0; margin-bottom: 8px;">API Key Configuration</h3>
                            <p style="margin: 0 0 16px 0; font-size: 14px; color: #9ca3af;">
                                Input your personal API keys to bypass default usage limits. Keys are stored locally in your browser.
                            </p>
                            
                            <!-- Gemini API Key Section -->
                            <div class="form-group" style="border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 20px; margin-bottom: 20px;">
                                <label for="setting-gemini-key">Gemini API Key</label>
                                <div style="display: flex; gap: 8px; margin-top: 8px;">
                                    <input 
                                        type="password" 
                                        id="setting-gemini-key" 
                                        bind:value={userGeminiApiKey} 
                                        placeholder="Enter your Gemini API key"
                                        style="flex: 1;"
                                    />
                                    <button 
                                        type="button" 
                                        class="plan-btn" 
                                        style="width: auto; padding: 0 16px; background: #a78bfa; border-color: #a78bfa; color: white;"
                                        onclick={saveGeminiKey}
                                    >
                                        Save with HyperRobo
                                    </button>
                                </div>
                                <p style="margin: 8px 0 0 0; font-size: 12px; color: #9ca3af; line-height: 1.4;">
                                    For security, your API key is saved only in your local browser and is never stored on our servers.
                                </p>
                                {#if geminiSaveSuccess}
                                    <p style="margin: 8px 0 0 0; font-size: 12px; color: #22c55e;">
                                        ✓ Saved locally! Please synchronize with HyperRobo.
                                    </p>
                                {/if}
                            </div>

                            <!-- Claude API Key Section -->
                            <div class="form-group" style="border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 20px; margin-bottom: 20px;">
                                <label for="setting-claude-key">Anthropic Claude API Key (HyperCardBook AI / HyperRobo)</label>
                                <div style="display: flex; gap: 8px; margin-top: 8px;">
                                    <input
                                        type="password"
                                        id="setting-claude-key"
                                        name="hypercardbook-anthropic-api-key"
                                        autocomplete="off"
                                        bind:value={userClaudeApiKey}
                                        placeholder="Enter your Claude API key"
                                        style="flex: 1;"
                                    />
                                    <button
                                        type="button"
                                        class="plan-btn"
                                        style="width: auto; padding: 0 16px; background: #a78bfa; border-color: #a78bfa; color: white;"
                                        onclick={saveClaudeKey}
                                        disabled={!userClaudeApiKey.trim()}
                                    >
                                        Save with HyperRobo
                                    </button>
                                </div>
                                <p style="margin: 8px 0 0 0; font-size: 12px; color: #9ca3af; line-height: 1.4;">
                                    For security, your API key is saved only in your local browser and is never stored on our servers.
                                </p>
                                {#if claudeSaveSuccess}
                                    <p style="margin: 8px 0 0 0; font-size: 12px; color: #22c55e;">
                                        ✓ Saved locally! Please synchronize with HyperRobo.
                                    </p>
                                {/if}
                            </div>

                            <!-- OpenAI API Key Section -->
                            <div class="form-group">
                                <label for="setting-openai-key">OpenAI API Key (for HyperRobo)</label>
                                <div style="display: flex; gap: 8px; margin-top: 8px;">
                                    <input 
                                        type="password" 
                                        id="setting-openai-key" 
                                        bind:value={userOpenAiApiKey} 
                                        placeholder="Enter your OpenAI API key"
                                        style="flex: 1;"
                                    />
                                    <button 
                                        type="button" 
                                        class="plan-btn" 
                                        style="width: auto; padding: 0 16px; background: #a78bfa; border-color: #a78bfa; color: white;"
                                        onclick={saveOpenAiKey}
                                    >
                                        Save with HyperRobo
                                    </button>
                                </div>
                                <p style="margin: 8px 0 0 0; font-size: 12px; color: #9ca3af; line-height: 1.4;">
                                    For security, your API key is saved only in your local browser and is never stored on our servers.
                                </p>
                                {#if openaiSaveSuccess}
                                    <p style="margin: 8px 0 0 0; font-size: 12px; color: #22c55e;">
                                        ✓ Saved locally! Please synchronize with HyperRobo.
                                    </p>
                                {/if}
                            </div>

                            <!-- HyperAIShell API: the author's own hsh server, for others to use from the author's Cards -->
                            <div class="form-group" style="border-top: 1px solid rgba(255,255,255,0.1); padding-top: 20px; margin-top: 20px;">
                                <label for="setting-hsh-url">HyperAIShell API</label>
                                <p style="margin: 4px 0 8px 0; font-size: 12px; color: #9ca3af; line-height: 1.4;">
                                    Publish your HyperAIShell (hsh) server through your own tunnel, and let others use it from your Cards. Enter the server URL and the API key made by <code>aapikey</code>. The key is saved in this browser and kept encrypted on our server; your Cards get a ticket that expires in an hour, never the key.
                                </p>
                                <input
                                    type="url"
                                    id="setting-hsh-url"
                                    autocomplete="off"
                                    bind:value={hshServerUrl}
                                    placeholder="https://hsh.example.com"
                                    style="width: 100%; box-sizing: border-box;"
                                />
                                <div style="display: flex; gap: 8px; margin-top: 8px;">
                                    <input
                                        type="password"
                                        id="setting-hsh-key"
                                        name="hypercardbook-hyperaishell-api-key"
                                        autocomplete="off"
                                        bind:value={hshApiKey}
                                        placeholder="Enter the API key from aapikey"
                                        style="flex: 1;"
                                    />
                                    <button
                                        type="button"
                                        class="plan-btn"
                                        style="width: auto; padding: 0 16px; background: #a78bfa; border-color: #a78bfa; color: white;"
                                        onclick={saveHyperAiShell}
                                        disabled={hshBusy || !hshServerUrl.trim() || !hshApiKey.trim()}
                                    >
                                        Save
                                    </button>
                                    {#if hshSavedUrl}
                                        <button
                                            type="button"
                                            class="plan-btn"
                                            style="width: auto; padding: 0 16px;"
                                            onclick={removeHyperAiShell}
                                            disabled={hshBusy}
                                        >
                                            Remove
                                        </button>
                                    {/if}
                                </div>
                                {#if hshMessage}
                                    <p style="margin: 8px 0 0 0; font-size: 12px; color: {hshMessage.startsWith('✓') ? '#22c55e' : '#f87171'};">{hshMessage}</p>
                                {/if}
                            </div>

                            <!-- PapeRobo Sync (all saved keys: OpenAI / Gemini / Claude / HyperAIShell) -->
                            <div style="margin-top: 20px; padding: 16px; background: rgba(167, 139, 250, 0.1); border: 1px solid rgba(167, 139, 250, 0.2); border-radius: 6px;">
                                <p style="margin: 0 0 12px 0; font-size: 13px; color: #e9d5ff; line-height: 1.4;">
                                    To sync all saved API keys (OpenAI, Gemini, Claude, HyperAIShell) with HyperRobo, click the button below to launch HyperRobo and store them securely.
                                </p>
                                <button
                                    type="button"
                                    class="plan-btn"
                                    style="width: auto; padding: 8px 16px; background: #7c3aed; border-color: #7c3aed; color: white;"
                                    onclick={launchPapeRoboSync}
                                >
                                    Launch HyperRobo to Sync
                                </button>
                            </div>
                        </div>
                    {:else if settingsActiveTab === 'plan'}
                        <div class="tab-pane plan-tab-pane">
                            <h3 class="plan-tab-title">MarkdownAI Price Plans</h3>
                            {#if activePromotion}
                                <div class="promotion-status-banner">
                                    Promotional {activePromotion.plan} access is active until
                                    {new Date(activePromotion.expiresAt).toLocaleDateString()}.
                                </div>
                            {/if}
                            
                            {#if activationError}
                                <div class="activation-error-banner">{activationError}</div>
                            {/if}
                            
                            <div class="pricing-grid">
                                <!-- Free Plan -->
                                <div class="pricing-card" class:current={currentPlan === 'free'}>
                                    <div class="card-header free-header">Free</div>
                                    <div class="card-price">$0</div>
                                    <ul class="card-features">
                                        <li>All free features of HyperCardBook and HyperRobo</li>
                                        <li>Images up to 20MB</li>
                                        <li>HyperRobo limit: up to 3 minutes</li>
                                        <li>HyperRobo group chat: 2 AIs, up to 3 people</li>
                                    </ul>
                                    <div class="card-action">
                                        {#if currentPlan === 'free' || (!currentPlan && 'free')}
                                            <span class="current-plan-badge">Current Plan</span>
                                        {:else}
                                            <button 
                                                class="plan-btn free-btn" 
                                                onclick={() => handlePlanSwitch('free')}
                                                disabled={isActivating}
                                            >
                                                Switch to Free
                                            </button>
                                        {/if}
                                    </div>
                                </div>
                                
                                <!-- Standard Plan -->
                                <div class="pricing-card" class:current={currentPlan === 'standard'}>
                                    <div class="card-header standard-header">Standard</div>
                                    <div class="card-price">$8</div>
                                    <ul class="card-features">
                                        <li>Everything in Free, plus:</li>
                                        <li>GitHub support</li>
                                        <li>Images up to 200MB</li>
                                        <li>HyperRobo limit: up to 12 minutes</li>
                                        <li>HyperRobo group chat: 4 AIs, up to 5 people</li>
                                    </ul>
                                    <div class="card-action">
                                        {#if currentPlan === 'standard'}
                                            <span class="current-plan-badge">Current Plan</span>
                                        {:else}
                                            {#if isAdminUser}
                                                <button 
                                                    class="plan-btn standard-btn" 
                                                    onclick={() => handlePlanSwitch('standard')}
                                                    disabled={isActivating}
                                                >
                                                    Switch to Standard
                                                </button>
                                            {:else}
                                                {#if activeInputPlan !== 'standard'}
                                                    <button 
                                                        class="plan-btn standard-btn" 
                                                        onclick={() => { activeInputPlan = 'standard'; activationCodeInput = ''; }}
                                                        disabled={isActivating}
                                                    >
                                                        Upgrade
                                                    </button>
                                                {/if}
                                            {/if}
                                        {/if}
                                    </div>
                                    
                                    {#if !isAdminUser && currentPlan !== 'standard' && activeInputPlan === 'standard'}
                                        <div class="code-activation-panel">
                                            <label for="standard-code">Enter activation code</label>
                                            <div class="code-input-row">
                                                <input 
                                                    type="password" 
                                                    id="standard-code" 
                                                    bind:value={activationCodeInput} 
                                                    placeholder="Code" 
                                                />
                                                <button 
                                                    onclick={() => handlePlanSwitch('standard', activationCodeInput)}
                                                    disabled={isActivating || !activationCodeInput.trim()}
                                                >
                                                    Apply
                                                </button>
                                            </div>
                                            <button class="cancel-activation-btn" onclick={() => activeInputPlan = null}>Cancel</button>
                                        </div>
                                    {/if}
                                </div>
                                
                                <!-- Pro Plan -->
                                <div class="pricing-card" class:current={currentPlan === 'pro'}>
                                    <div class="card-header pro-header">Pro</div>
                                    <div class="card-price">$20</div>
                                    <ul class="card-features">
                                        <li>Everything in Standard, plus:</li>
                                        <li>Plugin, Skills support</li>
                                        <li>Images up to 1GB</li>
                                        <li>HyperRobo limit: up to 30 minutes</li>
                                        <li>HyperRobo group chat: 9 AIs, up to 10 people</li>
                                    </ul>
                                    <div class="card-action">
                                        {#if currentPlan === 'pro'}
                                            <span class="current-plan-badge">Current Plan</span>
                                        {:else}
                                            {#if isAdminUser}
                                                <button 
                                                    class="plan-btn pro-btn" 
                                                    onclick={() => handlePlanSwitch('pro')}
                                                    disabled={isActivating}
                                                >
                                                    Switch to Pro
                                                </button>
                                            {:else}
                                                {#if activeInputPlan !== 'pro'}
                                                    <button 
                                                        class="plan-btn pro-btn" 
                                                        onclick={() => { activeInputPlan = 'pro'; activationCodeInput = ''; }}
                                                        disabled={isActivating}
                                                    >
                                                        Upgrade
                                                    </button>
                                                {/if}
                                            {/if}
                                        {/if}
                                    </div>
                                    
                                    {#if !isAdminUser && currentPlan !== 'pro' && activeInputPlan === 'pro'}
                                        <div class="code-activation-panel">
                                            <label for="pro-code">Enter activation code</label>
                                            <div class="code-input-row">
                                                <input 
                                                    type="password" 
                                                    id="pro-code" 
                                                    bind:value={activationCodeInput} 
                                                    placeholder="Code" 
                                                />
                                                <button 
                                                    onclick={() => handlePlanSwitch('pro', activationCodeInput)}
                                                    disabled={isActivating || !activationCodeInput.trim()}
                                                >
                                                    Apply
                                                </button>
                                            </div>
                                            <button class="cancel-activation-btn" onclick={() => activeInputPlan = null}>Cancel</button>
                                        </div>
                                    {/if}
                                </div>
                                
                                <!-- Enterprise Plan -->
                                <div class="pricing-card" class:current={currentPlan === 'enterprise'}>
                                    <div class="card-header enterprise-header">Enterprise</div>
                                    <div class="card-price">Ask</div>
                                    <ul class="card-features">
                                        <li>Everything in Pro, plus:</li>
                                        <li>Custom storage support</li>
                                        <li>Custom server support</li>
                                        <li>User permission management</li>
                                        <li>HyperRobo limit: up to 60 minutes</li>
                                        <li>HyperRobo group chat: unlimited people</li>
                                    </ul>
                                    <div class="card-action">
                                        {#if currentPlan === 'enterprise'}
                                            <span class="current-plan-badge">Current Plan</span>
                                        {:else}
                                            {#if isAdminUser}
                                                <button 
                                                    class="plan-btn enterprise-btn" 
                                                    onclick={() => handlePlanSwitch('enterprise')}
                                                    disabled={isActivating}
                                                >
                                                    Switch to Enterprise
                                                </button>
                                            {:else}
                                                {#if activeInputPlan !== 'enterprise'}
                                                    <button 
                                                        class="plan-btn enterprise-btn" 
                                                        onclick={() => { activeInputPlan = 'enterprise'; activationCodeInput = ''; }}
                                                        disabled={isActivating}
                                                    >
                                                        Contact
                                                    </button>
                                                {/if}
                                            {/if}
                                        {/if}
                                    </div>
                                    
                                    {#if !isAdminUser && currentPlan !== 'enterprise' && activeInputPlan === 'enterprise'}
                                        <div class="code-activation-panel">
                                            <label for="enterprise-code">Enter activation code</label>
                                            <div class="code-input-row">
                                                <input 
                                                    type="password" 
                                                    id="enterprise-code" 
                                                    bind:value={activationCodeInput} 
                                                    placeholder="Code" 
                                                />
                                                <button 
                                                    onclick={() => handlePlanSwitch('enterprise', activationCodeInput)}
                                                    disabled={isActivating || !activationCodeInput.trim()}
                                                >
                                                    Apply
                                                </button>
                                            </div>
                                            <button class="cancel-activation-btn" onclick={() => activeInputPlan = null}>Cancel</button>
                                        </div>
                                    {/if}
                                </div>
                            </div>
                        </div>
                    {/if}
                </div>
                
                <div class="modal-footer">
                    <button type="button" class="cancel-btn" onclick={() => showSettingsModal = false}>Cancel</button>
                    <button type="button" class="save-btn" onclick={saveSettings} disabled={isSavingSettings}>
                        {isSavingSettings ? 'Saving...' : 'Save'}
                    </button>
                </div>
            </div>
        </div>
    {/if}



    <footer class="app-footer">
        <div class="footer-content">
            <span><a href="/published/d9841327-418b-41fd-8657-59c3b7f7fb19/hypercardbook.html" target="_blank" rel="noopener noreferrer" class="footer-link">Open-source project</a> by Koichi Nagata(Quark).</span>
            <span class="footer-separator">&bull;</span>
            <span>MIT License</span>
            <span class="footer-separator">&bull;</span>
            <a href="/privacy" class="footer-link">Privacy Policy</a>
            <span class="footer-separator">&bull;</span>
            <a href="https://github.com/kouichinagata/hypercardbook" target="_blank" rel="noopener noreferrer" class="footer-link">
                <svg class="github-icon" viewBox="0 0 16 16" fill="currentColor">
                    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>
                </svg>
                GitHub Repository
            </a>
            <span class="footer-separator">&bull;</span>
            <button type="button" class="footer-link footer-button" onclick={() => isFreeCallOpen = true}>
                📞Free call
            </button>
        </div>
    </footer>

    {#if isFreeCallOpen}
        <div class="free-call-overlay" onclick={() => isFreeCallOpen = false} onkeydown={(e) => { if (e.key === 'Escape') isFreeCallOpen = false }}>
            <div class="free-call-dialog" onclick={(e) => e.stopPropagation()}>
                <button type="button" class="free-call-close-btn" onclick={() => isFreeCallOpen = false}>✕</button>
                <div class="free-call-iframe-container">
                    {#await getFreeCallUrl() then src}
                        <iframe 
                            {src} 
                            title="Free Call" 
                            class="free-call-iframe"
                            allow="microphone; camera; autoplay"
                        ></iframe>
                    {/await}
                </div>
            </div>
        </div>
    {/if}

    {#if isPromptCallOpen}
        <div 
            style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; z-index: 2000;" 
            onclick={() => isPromptCallOpen = false}
        >
            <div class="free-call-dialog" onclick={(e) => e.stopPropagation()}>
                <button type="button" class="free-call-close-btn" onclick={() => isPromptCallOpen = false}>✕</button>
                <div class="free-call-iframe-container">
                    {#await getFreeCallUrl() then src}
                        <iframe 
                            {src} 
                            title="Free Call" 
                            class="free-call-iframe"
                            allow="microphone; camera; autoplay"
                        ></iframe>
                    {/await}
                </div>
            </div>
        </div>
    {/if}

    <!-- Left-right split view (Experimental) -->
    {#if isSplitViewOpen}
        <div class="split-view-container">
            {#if !activeRoboBook?.hideHyperbook}
                <div class="split-view-header">
                    <!-- Left header -->
                    <div class="header-left-pane">
                        <button type="button" class="back-home-btn" onclick={toggleSplitView}>
                            back
                        </button>
                    </div>
                    <!-- Right header -->
                    <div class="header-right-pane">
                    </div>
                </div>
            {/if}
            <div class="split-view-panes" style={activeRoboBook?.hideHyperbook ? "height: 100% !important;" : ""}>
                <!-- Left: PapeRobo -->
                <div class="split-pane left-pane" class:full-width={activeRoboBook?.hideHyperbook}>
                    {#await getLeftPaneUrl() then src}
                        <iframe 
                            {src} 
                            title="HyperRobo"
                            class="split-iframe"
                            allow="microphone; camera; autoplay"
                            allowtransparency={true}
                            style="background: transparent; color-scheme: normal;"
                        ></iframe>
                    {/await}
                </div>
                <!-- Right: HyperCardBook -->
                <div class="split-pane right-pane" style={activeRoboBook?.hideHyperbook ? "display: none !important;" : ""}>
                    {#if activeHyperBook}
                        {#if activeHyperBook.isCard}
                            <div class="right-pane-card-wrapper">
                                <Card 
                                    markdown={activeHyperBook.markdownContent} 
                                    id={activeHyperBook.id} 
                                    backUrl="" 
                                    isEmbed={true} 
                                    showNewTab={false}
                                    activePluginIds={activePluginIds}
                                />
                            </div>
                        {:else}
                            <Book 
                                markdown={activeHyperBook.markdownContent} 
                                id={activeHyperBook.id} 
                                backUrl="" 
                                activePluginIds={[]} 
                                language="ja"
                                currentUserId={data.currentUserId ?? 'global'}
                            />
                        {/if}
                    {/if}
                </div>
            </div>
        </div>
    {/if}
</div>

<style>
    /* Pricing Plans Styles */
    .plan-tab-pane {
        padding: 10px 5px;
        color: #1f2937;
    }
    .plan-tab-title {
        font-size: 1.5rem;
        font-weight: 700;
        margin-bottom: 25px;
        color: #1f2937;
        text-align: center;
        font-family: 'Outfit', sans-serif;
    }
    .activation-error-banner {
        background-color: #fee2e2;
        border: 1px solid #fca5a5;
        color: #b91c1c;
        padding: 12px;
        border-radius: 8px;
        margin-bottom: 20px;
        text-align: center;
        font-size: 0.95rem;
    }
    .promotion-status-banner {
        background-color: #ecfdf5;
        border: 1px solid #6ee7b7;
        color: #047857;
        padding: 12px;
        border-radius: 8px;
        margin: -10px 0 20px;
        text-align: center;
        font-size: 0.95rem;
    }
    .settings-modal-card.pricing-modal {
        max-width: 1080px;
        width: 95%;
        height: auto;
        max-height: 92vh;
        transition: all 0.3s ease;
    }
    .pricing-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 12px;
        margin-bottom: 12px;
    }
    @media (max-width: 1024px) {
        .pricing-grid {
            grid-template-columns: repeat(2, 1fr);
        }
    }
    @media (max-width: 600px) {
        .pricing-grid {
            grid-template-columns: 1fr;
        }
        .settings-modal-card.pricing-modal {
            max-height: 95vh;
        }
    }
    .pricing-card {
        background: #ffffff;
        border: 1px solid #e5e7eb;
        border-radius: 16px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -1px rgba(0, 0, 0, 0.03);
    }
    .pricing-card:hover {
        transform: translateY(-4px);
        box-shadow: 0 15px 20px -5px rgba(0, 0, 0, 0.1), 0 8px 8px -5px rgba(0, 0, 0, 0.04);
        border-color: #d1d5db;
    }
    .pricing-card.current {
        border: 2.5px solid #0d9488;
        box-shadow: 0 10px 15px -3px rgba(13, 148, 136, 0.15), 0 4px 6px -2px rgba(13, 148, 136, 0.05);
        background: linear-gradient(180deg, #ffffff 0%, #f0fdfa 100%);
    }
    .pricing-card.current:hover {
        border-color: #0f766e;
    }
    .current-plan-badge {
        display: inline-block;
        background-color: #0d9488;
        color: #ffffff;
        font-size: 0.75rem;
        font-weight: 600;
        padding: 4px 12px;
        border-radius: 9999px;
        text-align: center;
        width: 100%;
        box-sizing: border-box;
    }
    .card-header {
        font-size: 1.15rem;
        font-weight: 700;
        margin-bottom: 6px;
        font-family: 'Outfit', sans-serif;
        text-transform: uppercase;
        letter-spacing: 0.05em;
    }
    .free-header { color: #6b7280; }
    .standard-header { color: #ea580c; }
    .pro-header { color: #8b5cf6; }
    .enterprise-header { color: #1f2937; }
    
    .card-price {
        font-size: 2rem;
        font-weight: 800;
        margin-bottom: 10px;
        color: #111827;
        font-family: 'Outfit', sans-serif;
    }
    .card-features {
        list-style: none;
        padding: 0;
        margin: 0 0 12px 0;
        flex-grow: 1;
    }
    .card-features li {
        font-size: 0.82rem;
        color: #4b5563;
        margin-bottom: 6px;
        position: relative;
        padding-left: 20px;
        line-height: 1.4;
        text-align: left;
    }
    .card-features li::before {
        content: "✓";
        position: absolute;
        left: 0;
        color: #10b981;
        font-weight: bold;
    }
    .pricing-card.current .card-features li {
        color: #374151;
    }
    .plan-btn {
        width: 100%;
        padding: 10px 16px;
        border-radius: 8px;
        font-size: 0.9rem;
        font-weight: 600;
        border: none;
        cursor: pointer;
        transition: all 0.2s ease;
        text-align: center;
    }
    .plan-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .free-btn {
        background-color: #f3f4f6;
        color: #374151;
    }
    .free-btn:hover:not(:disabled) {
        background-color: #e5e7eb;
    }
    .standard-btn {
        background-color: #ea580c;
        color: #ffffff;
    }
    .standard-btn:hover:not(:disabled) {
        background-color: #c2410c;
    }
    .pro-btn {
        background-color: #8b5cf6;
        color: #ffffff;
    }
    .pro-btn:hover:not(:disabled) {
        background-color: #7c3aed;
    }
    .enterprise-btn {
        background-color: #1f2937;
        color: #ffffff;
    }
    .enterprise-btn:hover:not(:disabled) {
        background-color: #111827;
    }
    .code-activation-panel {
        margin-top: 16px;
        padding-top: 16px;
        border-top: 1px dashed #e5e7eb;
        display: flex;
        flex-direction: column;
        gap: 8px;
        animation: slideDown 0.25s ease-out;
    }
    .code-activation-panel label {
        font-size: 0.8rem;
        font-weight: 500;
        color: #4b5563;
        text-align: left;
    }
    .code-input-row {
        display: flex;
        gap: 8px;
    }
    .code-input-row input {
        flex-grow: 1;
        padding: 8px 12px;
        border: 1px solid #d1d5db;
        border-radius: 6px;
        font-size: 0.85rem;
        color: #1f2937;
        background: #ffffff;
    }
    .code-input-row button {
        padding: 8px 16px;
        background-color: #10b981;
        color: #ffffff;
        border: none;
        border-radius: 6px;
        font-weight: 600;
        font-size: 0.85rem;
        cursor: pointer;
        transition: background-color 0.2s;
    }
    .code-input-row button:hover:not(:disabled) {
        background-color: #059669;
    }
    .code-input-row button:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .cancel-activation-btn {
        background: none;
        border: none;
        color: #6b7280;
        font-size: 0.75rem;
        cursor: pointer;
        text-align: right;
        padding: 0;
        margin-top: 2px;
        text-decoration: underline;
    }
    .cancel-activation-btn:hover {
        color: #374151;
    }
    
    @keyframes slideDown {
        from {
            opacity: 0;
            transform: translateY(-10px);
        }
        to {
            opacity: 1;
            transform: translateY(0);
        }
    }

    .landing-container {
        --bg-color: #0b0c10;
        --shelf-back-color: #1e130c;
        --text-color: #f5ebe0;
        --shelf-wood-dark: #1f1007;
        --shelf-wood-light: #3a1f0e;
        --shelf-wood-top: #542f17;
        --shelf-shadow: rgba(0, 0, 0, 0.85);
        --card-bg: rgba(255, 255, 255, 0.05);
        --card-border: rgba(255, 255, 255, 0.1);
        --book-cover-bg: #161616;

        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        width: 100%;
        min-height: 100vh;
        background-color: var(--bg-color);
        transition: background 0.4s, color 0.4s;
        box-sizing: border-box;
        overflow-x: hidden;
        padding-bottom: 60px;
    }

    .landing-container[data-theme="light"] {
        --bg-color: #f4eae1;
        --shelf-back-color: #e6ccb2;
        --text-color: #3d2516;
        --shelf-wood-dark: #5c3a21;
        --shelf-wood-light: #8b5a2b;
        --shelf-wood-top: #b07d4f;
        --shelf-shadow: rgba(61, 37, 22, 0.3);
        --card-bg: rgba(0, 0, 0, 0.03);
        --card-border: rgba(0, 0, 0, 0.08);
        --book-cover-bg: #1c1c1c;
    }

    /* --- Theme Switch Button --- */
    .theme-switch-container {
        position: absolute; top: 20px; right: 20px;
        z-index: 1000;
        display: flex;
        gap: 8px;
        align-items: center;
    }

    .user-profile {
        display: flex;
        align-items: center;
        gap: 8px;
        background: var(--card-bg);
        border: 1px solid var(--card-border);
        padding: 0 12px 0 4px;
        height: 34px;
        box-sizing: border-box;
        border-radius: 20px;
        backdrop-filter: blur(10px);
    }

    .user-avatar {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        object-fit: cover;
    }

    .user-name {
        font-size: 11px;
        color: var(--text-color);
        font-weight: 600;
        max-width: 100px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-family: system-ui, sans-serif;
    }

    .theme-switch {
        padding: 8px 16px; border-radius: 20px;
        border: 1px solid var(--text-color);
        background: var(--card-bg); color: var(--text-color);
        cursor: pointer; font-size: 12px; transition: 0.3s;
        backdrop-filter: blur(10px);
        font-family: system-ui, sans-serif;
    }
    .theme-switch-container .theme-switch {
        height: 34px;
        padding: 0 16px;
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: 1px solid var(--card-border);
        background: var(--card-bg);
    }
    .theme-switch:hover {
        opacity: 0.8; transform: scale(1.05);
    }

    /* --- Prompt Input Box --- */
    .landing-panel {
        width: 90%;
        max-width: 500px;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.08);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        padding: 30px;
        border-radius: 16px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
        text-align: center;
        animation: fadeIn 0.5s ease-out forwards;
        margin-top: 60px;
        margin-bottom: 40px;
        box-sizing: border-box;
    }

    .landing-container[data-theme="light"] .landing-panel {
        background: rgba(0, 0, 0, 0.02);
        border: 1px solid rgba(0, 0, 0, 0.08);
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.06);
    }

    .title {
        font-family: 'Outfit', sans-serif;
        font-size: 32px;
        font-weight: 800;
        letter-spacing: -0.02em;
        margin: 0 0 8px 0;
        color: var(--text-color);
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
    }

    .title-logo {
        width: 36px;
        height: 36px;
        object-fit: cover;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    }

    .subtitle {
        font-size: 14px;
        color: var(--text-color);
        opacity: 0.6;
        margin: 0 0 30px 0;
    }

    .prompt-form {
        display: flex;
        flex-direction: column;
        gap: 20px;
    }

    .hidden-file-input {
        display: none !important;
    }

    textarea {
        width: 100%;
        background: transparent;
        border: none;
        color: #ffffff;
        font-size: 14px;
        line-height: 1.5;
        resize: none;
        outline: none;
        box-sizing: border-box;
        padding: 0;
    }

    .landing-container[data-theme="light"] textarea {
        background: transparent;
        border: none;
        color: #3d2516;
    }

    textarea:focus {
        outline: none;
    }

    .prompt-textarea-wrapper {
        width: 100%;
        display: flex;
        flex-direction: column;
        background: rgba(0, 0, 0, 0.3);
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 12px;
        padding: 14px;
        gap: 12px;
        box-sizing: border-box;
    }

    .landing-container[data-theme="light"] .prompt-textarea-wrapper {
        background: rgba(255, 255, 255, 0.9);
        border: 1px solid rgba(0, 0, 0, 0.15);
    }

    .prompt-bottom-left {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    :global(.hcb-guide-popover) {
        color-scheme: light;
    }
    :global(.hcb-guide-popover .driver-popover-description p) {
        margin: 0 0 8px;
    }
    :global(.hcb-guide-popover .driver-popover-footer) {
        justify-content: space-between;
        align-items: center;
    }
    :global(.hcb-guide-dont-show) {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 13px;
        cursor: pointer;
    }
    .mode-toggle-container {
        display: flex;
        background: rgba(0, 0, 0, 0.6);
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 20px;
        padding: 2px;
        gap: 2px;
        z-index: 10;
    }

    .landing-container[data-theme="light"] .mode-toggle-container {
        background: rgba(255, 255, 255, 0.9);
        border: 1px solid rgba(0, 0, 0, 0.15);
    }

    .mode-toggle-label {
        display: flex;
        align-items: center;
        cursor: pointer;
    }

    .mode-toggle-label input {
        display: none;
    }

    .mode-toggle-label span {
        padding: 4px 12px;
        font-size: 11px;
        font-weight: 600;
        border-radius: 16px;
        color: #9ca3af;
        transition: all 0.2s;
        font-family: 'Outfit', sans-serif;
    }

    .mode-toggle-label input:checked + span {
        background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%);
        color: #ffffff;
        box-shadow: 0 2px 6px rgba(139, 92, 246, 0.4);
    }

    @media (max-width: 600px) {
        /* 下段に収めるため、モデル表示（プルダウン・ラベル）を縮め、間隔と Newボタンも詰める（ランディングのみ。workspace は影響なし） */
        .prompt-bottom-left {
            flex: 1 1 auto;
            min-width: 0;
            gap: 4px;
        }
        /* モデル表示は内容に合わせた幅で、上限 130px・幅が足りないときは縮む */
        .prompt-bottom-left :global(.ai-model-select),
        .prompt-bottom-left :global(.ai-model-label) {
            flex: 0 1 auto;
            min-width: 64px;
            max-width: 130px;
            display: inline-block;
            vertical-align: middle;
            box-sizing: border-box;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .prompt-bottom-row .submit-btn {
            flex-shrink: 0;
            min-width: 72px;
            padding: 0 10px;
        }
    }

    .submit-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 36px;
        min-width: 88px;
        padding: 0 16px;
        background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%);
        border: none;
        border-radius: 8px;
        color: #ffffff;
        font-family: 'Outfit', sans-serif;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.2s;
    }

    .submit-btn:hover:not(:disabled) {
        filter: brightness(1.1);
    }

    .submit-btn:disabled {
        opacity: 0.7;
        cursor: not-allowed;
    }

    /* --- Bookshelf Section --- */
    .bookshelf-section {
        width: 90%;
        max-width: 960px;
        display: flex;
        flex-direction: column;
        align-items: center;
        box-sizing: border-box;
    }

    .empty-shelf {
        font-size: 16px;
        opacity: 0.7;
        text-align: center;
        padding: 40px;
        color: var(--text-color);
    }

    .shelf-loading {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
    }

    .shelf-spinner {
        display: inline-block;
        width: 22px;
        height: 22px;
        border: 3px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: shelf-spin 0.8s linear infinite;
        flex-shrink: 0;
    }

    .shelf-notice .shelf-spinner {
        width: 14px;
        height: 14px;
        border-width: 2px;
    }

    @keyframes shelf-spin {
        to { transform: rotate(360deg); }
    }

    .shelf-notice {
        position: fixed;
        left: 50%;
        bottom: 24px;
        transform: translateX(-50%);
        z-index: 2000;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: calc(100vw - 32px);
        padding: 10px 18px;
        border-radius: 999px;
        font-size: 14px;
        color: #fff;
        background: rgba(30, 30, 30, 0.92);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
    }

    .shelf-notice-done { background: rgba(28, 110, 60, 0.95); }
    .shelf-notice-error { background: rgba(170, 40, 40, 0.95); }

    .spinner {
        width: 18px;
        height: 18px;
        border: 2px solid rgba(255, 255, 255, 0.3);
        border-top-color: #ffffff;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
    }

    @keyframes spin {
        to { transform: rotate(360deg); }
    }

    @keyframes fadeIn {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
    }

    .clickable-profile {
        cursor: pointer;
        transition: transform 0.2s, background-color 0.2s;
    }
    .clickable-profile:hover {
        background-color: var(--card-border);
        transform: scale(1.02);
    }
    
    /* --- Modal CSS --- */
    .modal-overlay {
        position: fixed;
        top: 0; left: 0;
        width: 100vw; height: 100vh;
        background: rgba(0, 0, 0, 0.7);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 9999;
        backdrop-filter: blur(4px);
        box-sizing: border-box;
    }
    
    .settings-modal-card {
        background: #12131c;
        border: 1px solid rgba(255, 255, 255, 0.1);
        width: 90%;
        max-width: 600px;
        height: 520px;
        border-radius: 16px;
        display: flex;
        flex-direction: column;
        max-height: 85vh;
        box-shadow: 0 20px 50px rgba(0,0,0,0.5);
        color: #f5ebe0;
        font-family: system-ui, sans-serif;
        overflow: hidden;
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .settings-modal-card {
        background: #ebdcd0;
        border-color: rgba(61, 37, 22, 0.15);
        color: #3d2516;
        box-shadow: 0 10px 30px rgba(61, 37, 22, 0.15);
    }
    
    .modal-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 16px 24px;
        border-bottom: 1px solid rgba(255,255,255,0.08);
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .modal-header {
        border-bottom-color: rgba(61, 37, 22, 0.1);
    }
    .modal-header h2 {
        margin: 0;
        font-size: 18px;
        font-weight: 700;
        font-family: 'Outfit', sans-serif;
    }
    .close-btn {
        background: none;
        border: none;
        color: inherit;
        font-size: 18px;
        cursor: pointer;
        opacity: 0.7;
    }
    .close-btn:hover {
        opacity: 1;
    }
    
    .modal-tabs {
        display: flex;
        border-bottom: 1px solid rgba(255,255,255,0.08);
        background: rgba(0,0,0,0.15);
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .modal-tabs {
        border-bottom-color: rgba(61, 37, 22, 0.1);
        background: rgba(61, 37, 22, 0.03);
    }
    .tab-link {
        flex: 1;
        background: none;
        border: none;
        border-bottom: 2px solid transparent;
        color: inherit;
        padding: 12px 8px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 600;
        opacity: 0.6;
        transition: 0.2s;
        text-align: center;
    }
    .tab-link:hover {
        opacity: 0.9;
    }
    .tab-link.active {
        opacity: 1;
        color: #8b5cf6;
        border-bottom-color: #8b5cf6;
    }
    
    .modal-body {
        padding: 24px;
        overflow-y: auto;
        flex: 1;
        box-sizing: border-box;
    }
    
    .tab-pane {
        display: flex;
        flex-direction: column;
        gap: 16px;
        box-sizing: border-box;
    }
    
    .api-key-note {
        margin: 4px 0 8px;
        font-size: 0.85rem;
        opacity: 0.8;
        word-break: break-all;
    }
    .form-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
        box-sizing: border-box;
        text-align: left;
    }
    .form-group label {
        font-size: 12px;
        font-weight: 600;
        opacity: 0.8;
    }
    .biography-label-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        flex-wrap: wrap;
    }
    .form-group .biography-book-toggle {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-weight: 500;
        cursor: pointer;
        opacity: 0.9;
    }
    .biography-book-toggle input[type="checkbox"] {
        width: 15px;
        height: 15px;
        margin: 0;
        accent-color: #8b5cf6;
        cursor: pointer;
        flex: 0 0 auto;
    }
    .form-group input[type="text"],
    .form-group input[type="email"],
    .form-group input[type="password"],
    .form-group select,
    .form-group textarea {
        background: rgba(0,0,0,0.2);
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 8px;
        padding: 10px 12px;
        color: inherit;
        font-size: 14px;
        outline: none;
        transition: border-color 0.2s;
        box-sizing: border-box;
        width: 100%;
    }
    .form-group select option {
        background: #1f2937;
        color: #fff;
    }
    .landing-container[data-theme="light"] .form-group input[type="text"],
    .landing-container[data-theme="light"] .form-group input[type="email"],
    .landing-container[data-theme="light"] .form-group input[type="password"],
    .landing-container[data-theme="light"] .form-group select,
    .landing-container[data-theme="light"] .form-group textarea {
        background: rgba(255,255,255,0.5);
        border-color: rgba(61, 37, 22, 0.15);
    }
    .landing-container[data-theme="light"] .form-group select option {
        background: #fff;
        color: #000;
    }
    .form-group input:focus, .form-group select:focus, .form-group textarea:focus {
        border-color: #8b5cf6;
    }
    
    .avatar-edit-container {
        display: flex;
        align-items: center;
        gap: 16px;
        box-sizing: border-box;
    }
    .avatar-preview {
        width: 48px;
        height: 48px;
        border-radius: 50%;
        object-fit: cover;
        border: 2px solid rgba(255,255,255,0.1);
    }
    .clickable-avatar {
        cursor: pointer;
        transition: opacity 0.2s, transform 0.2s;
    }
    .clickable-avatar:hover {
        opacity: 0.8;
        transform: scale(1.05);
    }
    .clickable-avatar:active {
        transform: scale(0.95);
    }
    .uploading-status {
        font-size: 12px;
        opacity: 0.7;
    }
    .avatar-upload-btn {
        background: rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.15);
        color: inherit;
        border-radius: 6px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: 0.2s;
    }
    .avatar-upload-btn:hover {
        background: rgba(255,255,255,0.1);
    }
    
    .editor-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 12px;
        opacity: 0.8;
        box-sizing: border-box;
    }
    .reset-default-btn {
        background: none;
        border: none;
        color: #8b5cf6;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
    }
    .reset-default-btn:hover {
        text-decoration: underline;
    }
    .md-editor-textarea {
        font-family: monospace;
        font-size: 13px;
        line-height: 1.5;
        resize: vertical;
    }
    
    .danger-zone {
        border-top: 1px solid rgba(255,255,255,0.08);
        margin-top: 12px;
        padding-top: 16px;
        box-sizing: border-box;
        text-align: left;
    }
    .landing-container[data-theme="light"] .danger-zone {
        border-top-color: rgba(61, 37, 22, 0.1);
    }
    .danger-zone h3 {
        color: #ef4444;
        font-size: 14px;
        margin: 0 0 10px 0;
        font-weight: 700;
    }
    .danger-btn {
        background: rgba(239, 68, 68, 0.15);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #fca5a5;
        border-radius: 8px;
        padding: 8px 16px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.2s;
    }
    .danger-btn:hover {
        background: #ef4444;
        color: #ffffff;
    }
    .landing-container[data-theme="light"] .danger-btn {
        color: #b91c1c;
        border-color: rgba(239, 68, 68, 0.3);
    }
    .landing-container[data-theme="light"] .danger-btn:hover {
        background: #ef4444;
        color: #ffffff;
    }
    
    .delete-warning-box {
        background: rgba(239, 68, 68, 0.1);
        border: 1px solid rgba(239, 68, 68, 0.2);
        padding: 12px 16px;
        border-radius: 8px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        box-sizing: border-box;
    }
    .warning-text {
        color: #fca5a5;
        font-size: 13px;
        line-height: 1.4;
        margin: 0;
    }
    .landing-container[data-theme="light"] .warning-text {
        color: #b91c1c;
    }
    .warn-ok-btn {
        align-self: flex-end;
        background: #ef4444;
        border: none;
        color: white;
        border-radius: 6px;
        padding: 6px 16px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
    }
    
    .delete-credentials-box {
        background: rgba(0,0,0,0.15);
        border: 1px solid rgba(255,255,255,0.05);
        padding: 16px;
        border-radius: 8px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .delete-credentials-box {
        background: rgba(255,255,255,0.4);
        border-color: rgba(61, 37, 22, 0.1);
    }
    .delete-credentials-box p {
        margin: 0;
        font-size: 13px;
        opacity: 0.9;
    }
    .delete-credentials-box .error-msg {
        color: #fca5a5;
        font-weight: 600;
    }
    .landing-container[data-theme="light"] .delete-credentials-box .error-msg {
        color: #b91c1c;
    }
    .delete-actions {
        display: flex;
        justify-content: flex-end;
        gap: 10px;
        margin-top: 4px;
        box-sizing: border-box;
    }
    .delete-cancel-btn {
        background: rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.15);
        color: inherit;
        border-radius: 6px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
    }
    .delete-execute-btn {
        background: #ef4444;
        border: none;
        color: white;
        border-radius: 6px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
    }
    .delete-execute-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }
    
    .modal-footer {
        display: flex;
        justify-content: flex-end;
        gap: 12px;
        padding: 16px 24px;
        border-top: 1px solid rgba(255,255,255,0.08);
        background: rgba(0,0,0,0.1);
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .modal-footer {
        border-top-color: rgba(61, 37, 22, 0.1);
        background: rgba(61, 37, 22, 0.02);
    }
    .modal-footer .cancel-btn {
        background: rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.15);
        color: inherit;
        border-radius: 20px;
        padding: 8px 20px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
    }
    .modal-footer .save-btn {
        background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%);
        border: none;
        color: white;
        border-radius: 20px;
        padding: 8px 20px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(139, 92, 246, 0.3);
    }
    .modal-footer .save-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
        box-shadow: none;
    }

    .prompt-bottom-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        width: 100%;
        margin-top: 8px;
        box-sizing: border-box;
    }

    .attach-trigger-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.15);
        color: #ffffff;
        border-radius: 8px;
        width: 36px;
        height: 36px;
        font-size: 16px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s;
    }

    .attach-trigger-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(255, 255, 255, 0.25);
        transform: scale(1.05);
    }

    .attach-trigger-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .create-menu-wrapper {
        position: relative;
    }

    .create-menu {
        position: absolute;
        left: 0;
        bottom: calc(100% + 8px);
        z-index: 80;
        width: 210px;
        padding: 6px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 10px;
        background: #18191f;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
    }

    .create-menu button {
        display: flex;
        align-items: center;
        gap: 9px;
        width: 100%;
        padding: 9px 10px;
        border: 0;
        border-radius: 7px;
        color: rgba(255, 255, 255, 0.78);
        background: transparent;
        font-size: 13px;
        text-align: left;
        cursor: pointer;
    }

    .create-menu button:hover,
    .create-menu button.active {
        color: #111827;
        background: #f5ebe0;
    }

    .create-menu button span {
        width: 20px;
        text-align: center;
    }

    :global([data-theme="light"]) .create-menu {
        border-color: rgba(17, 24, 39, 0.14);
        background: #fffaf5;
        box-shadow: 0 16px 40px rgba(17, 24, 39, 0.18);
    }

    :global([data-theme="light"]) .create-menu button {
        color: rgba(17, 24, 39, 0.75);
    }

    /* Attached files preview bar */
    .attached-files-preview-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
        margin-bottom: 12px;
        max-height: 120px;
        overflow-y: auto;
        width: 100%;
        box-sizing: border-box;
    }

    .attached-file-badge {
        display: flex;
        align-items: center;
        gap: 6px;
        background: rgba(139, 92, 246, 0.15);
        border: 1px solid rgba(139, 92, 246, 0.35);
        padding: 4px 8px;
        border-radius: 6px;
        font-size: 12px;
        color: #cbd5e1;
        max-width: 180px;
        box-sizing: border-box;
    }

    .landing-container[data-theme="light"] .attached-file-badge {
        background: rgba(139, 92, 246, 0.08);
        border-color: rgba(139, 92, 246, 0.25);
        color: #3d2516;
    }

    .attached-file-badge.error {
        background: rgba(239, 68, 68, 0.1);
        border-color: rgba(239, 68, 68, 0.3);
        color: #fca5a5;
    }

    .badge-thumb {
        width: 20px;
        height: 20px;
        object-fit: cover;
        border-radius: 3px;
        border: 1px solid rgba(255, 255, 255, 0.1);
    }

    .badge-thumb-btn {
        display: flex;
        padding: 0;
        border: none;
        background: none;
        cursor: zoom-in;
    }

    .image-preview-overlay {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.8);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 10000;
        cursor: zoom-out;
    }

    .image-preview-img {
        max-width: 92vw;
        max-height: 92vh;
        object-fit: contain;
        border-radius: 8px;
    }

    .badge-icon {
        font-size: 14px;
    }

    .badge-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex: 1;
    }

    .badge-remove-btn {
        background: none;
        border: none;
        color: #9ca3af;
        cursor: pointer;
        padding: 0 2px;
        font-size: 11px;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: color 0.2s;
    }

    .badge-remove-btn:hover {
        color: #ef4444;
    }

    .badge-spinner {
        width: 12px;
        height: 12px;
        border: 2px solid rgba(139, 92, 246, 0.1);
        border-top-color: #8b5cf6;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
    }

    /* Password change zone styles */
    .password-change-zone {
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        margin-top: 24px;
        padding-top: 16px;
        box-sizing: border-box;
        text-align: left;
    }
    .landing-container[data-theme="light"] .password-change-zone {
        border-top-color: rgba(61, 37, 22, 0.1);
    }
    .password-change-zone h3 {
        color: var(--text-color);
        font-size: 14px;
        margin: 0 0 10px 0;
        font-weight: 700;
        opacity: 0.9;
    }
    .password-change-form {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-width: 320px;
    }
    .form-group-compact input {
        width: 100%;
        background: rgba(0, 0, 0, 0.3);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 8px;
        padding: 10px 12px;
        color: #ffffff;
        font-size: 13px;
        box-sizing: border-box;
        outline: none;
    }
    .landing-container[data-theme="light"] .form-group-compact input {
        background: #ffffff;
        border-color: rgba(0, 0, 0, 0.15);
        color: #3d2516;
    }
    .form-group-compact input:focus {
        border-color: #8b5cf6;
    }
    .password-actions {
        display: flex;
        gap: 8px;
    }
    .save-btn-compact {
        background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%);
        color: #ffffff;
        border: none;
        border-radius: 8px;
        padding: 6px 14px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.2s;
    }
    .save-btn-compact:hover:not(:disabled) {
        filter: brightness(1.1);
    }
    .save-btn-compact:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .error-msg {
        color: #fca5a5;
        font-size: 12px;
        margin: 0;
        text-align: left;
    }
    .landing-container[data-theme="light"] .error-msg {
        color: #ef4444;
    }
    .success-msg {
        color: #a7f3d0;
        font-size: 12px;
        margin: 0;
        text-align: left;
    }
    .landing-container[data-theme="light"] .success-msg {
        color: #059669;
    }
    /* --- Stack View Header --- */
    .stack-view-header {
        width: 90%;
        max-width: 960px;
        margin: 20px auto 0;
        display: flex;
        align-items: center;
        gap: 16px;
        box-sizing: border-box;
    }
    .back-to-home-btn {
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.15);
        color: #ffffff;
        padding: 8px 16px;
        border-radius: 20px;
        font-size: 0.85rem;
        cursor: pointer;
        transition: all 0.2s;
        font-weight: 500;
    }
    .back-to-home-btn:hover {
        background: rgba(255, 255, 255, 0.18);
        transform: translateX(-2px);
    }
    .stack-view-title {
        margin: 0;
        font-size: 1.5rem;
        font-weight: 700;
        color: #ffffff;
        font-family: 'Outfit', sans-serif;
    }
    .landing-container[data-theme="light"] .back-to-home-btn {
        background: rgba(61, 37, 22, 0.06);
        border-color: rgba(61, 37, 22, 0.15);
        color: #3d2516;
    }
    .landing-container[data-theme="light"] .back-to-home-btn:hover {
        background: rgba(61, 37, 22, 0.12);
    }
    .landing-container[data-theme="light"] .stack-view-title {
        color: #3d2516;
    }

    /* --- Stack Editor Popup Panel --- */
    .stack-popup-panel {
        position: fixed;
        right: 24px;
        top: 100px;
        width: 340px;
        background: rgba(26, 18, 11, 0.95);
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 16px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
        z-index: 200;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        backdrop-filter: blur(10px);
        font-family: system-ui, -apple-system, sans-serif;
    }
    .landing-container[data-theme="light"] .stack-popup-panel {
        background: rgba(255, 255, 255, 0.95);
        border-color: rgba(61, 37, 22, 0.15);
        box-shadow: 0 10px 30px rgba(61, 37, 22, 0.15);
    }

    .stack-popup-header {
        padding: 16px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        justify-content: space-between;
        align-items: center;
    }
    .landing-container[data-theme="light"] .stack-popup-header {
        border-bottom-color: rgba(61, 37, 22, 0.08);
    }
    .stack-popup-header h3 {
        margin: 0;
        font-size: 1rem;
        font-weight: 700;
        color: #ffffff;
    }
    .landing-container[data-theme="light"] .stack-popup-header h3 {
        color: #3d2516;
    }
    .close-popup-btn {
        background: none;
        border: none;
        color: #a0aec0;
        font-size: 1.1rem;
        cursor: pointer;
        transition: color 0.2s;
    }
    .close-popup-btn:hover {
        color: #ffffff;
    }
    .landing-container[data-theme="light"] .close-popup-btn:hover {
        color: #3d2516;
    }

    .stack-popup-body {
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 16px;
        max-height: 400px;
        overflow-y: auto;
    }
    .select-hint {
        margin: 0;
        font-size: 0.8rem;
        color: #a78bfa;
        font-weight: 600;
        background: rgba(167, 139, 250, 0.1);
        padding: 8px 12px;
        border-radius: 8px;
        border-left: 3px solid #8b5cf6;
    }
    .form-group-stack {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .form-group-stack label {
        font-size: 0.75rem;
        font-weight: bold;
        color: #a0aec0;
    }
    .landing-container[data-theme="light"] .form-group-stack label {
        color: #718096;
    }
    .stack-title-input-field {
        background: rgba(0, 0, 0, 0.2);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 8px;
        padding: 8px 12px;
        color: #ffffff;
        font-size: 0.85rem;
        outline: none;
    }
    .landing-container[data-theme="light"] .stack-title-input-field {
        background: #f7fafc;
        border-color: rgba(61, 37, 22, 0.15);
        color: #3d2516;
    }
    .stack-title-input-field:focus {
        border-color: #8b5cf6;
    }

    .stack-listbox-container {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .listbox-label {
        font-size: 0.75rem;
        font-weight: bold;
        color: #a0aec0;
    }
    .landing-container[data-theme="light"] .listbox-label {
        color: #718096;
    }
    .stack-listbox {
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(0, 0, 0, 0.15);
        border-radius: 8px;
        min-height: 120px;
        max-height: 220px;
        overflow-y: auto;
        padding: 8px;
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .stack-listbox {
        border-color: rgba(61, 37, 22, 0.08);
        background: #f7fafc;
    }
    .empty-listbox {
        color: #718096;
        font-size: 0.75rem;
        text-align: center;
        padding: 40px 10px;
    }
    .listbox-items {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .listbox-item {
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.06);
        border-radius: 6px;
        padding: 6px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        box-sizing: border-box;
    }
    .landing-container[data-theme="light"] .listbox-item {
        background: #ffffff;
        border-color: rgba(61, 37, 22, 0.08);
    }
    .item-title {
        font-size: 0.8rem;
        color: #ffffff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        flex-grow: 1;
        text-align: left;
    }
    .landing-container[data-theme="light"] .item-title {
        color: #3d2516;
    }
    .item-badge {
        font-size: 0.6rem;
        background: rgba(255, 255, 255, 0.1);
        color: #a0aec0;
        padding: 2px 6px;
        border-radius: 4px;
        flex-shrink: 0;
    }
    .landing-container[data-theme="light"] .item-badge {
        background: rgba(61, 37, 22, 0.06);
        color: #718096;
    }
    .item-controls {
        display: flex;
        gap: 2px;
        align-items: center;
        flex-shrink: 0;
    }
    .control-arrow-btn, .control-remove-btn {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #cbd5e0;
        width: 20px;
        height: 20px;
        border-radius: 4px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 0.65rem;
        padding: 0;
    }
    .landing-container[data-theme="light"] .control-arrow-btn, 
    .landing-container[data-theme="light"] .control-remove-btn {
        background: #f7fafc;
        border-color: rgba(61, 37, 22, 0.1);
        color: #4a5568;
    }
    .control-arrow-btn:hover:not(:disabled), .control-remove-btn:hover {
        background: rgba(255, 255, 255, 0.15);
        color: #ffffff;
    }
    .landing-container[data-theme="light"] .control-arrow-btn:hover:not(:disabled), 
    .landing-container[data-theme="light"] .control-remove-btn:hover {
        background: rgba(61, 37, 22, 0.08);
        color: #000000;
    }
    .control-arrow-btn:disabled {
        opacity: 0.3;
        cursor: not-allowed;
    }

    .stack-popup-footer {
        padding: 16px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        justify-content: flex-end;
        gap: 8px;
    }
    .landing-container[data-theme="light"] .stack-popup-footer {
        border-top-color: rgba(61, 37, 22, 0.08);
    }
    .btn-popup {
        border-radius: 8px;
        padding: 8px 16px;
        font-size: 0.8rem;
        font-weight: 600;
        cursor: pointer;
        border: none;
        transition: all 0.2s;
    }
    .btn-popup-secondary {
        background: rgba(255, 255, 255, 0.08);
        color: #cbd5e0;
        border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .landing-container[data-theme="light"] .btn-popup-secondary {
        background: #e2e8f0;
        color: #4a5568;
        border-color: rgba(61, 37, 22, 0.1);
    }
    .btn-popup-secondary:hover {
        background: rgba(255, 255, 255, 0.15);
    }
    .landing-container[data-theme="light"] .btn-popup-secondary:hover {
        background: #cbd5e0;
    }
    .btn-popup-primary {
        background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%);
        color: #ffffff;
    }
    .btn-popup-primary:hover:not(:disabled) {
        filter: brightness(1.1);
        transform: translateY(-1px);
    }
    .btn-popup-primary:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    @media (max-width: 768px) {
        .stack-popup-panel {
            right: 12px;
            top: auto;
            bottom: 20px;
            width: calc(100% - 24px);
            max-width: 360px;
        }
    }

    /* Publish Modal Styles */
    .publish-modal-card {
        background: #12131c;
        border: 1px solid rgba(255, 255, 255, 0.1);
        width: 90%;
        max-width: 480px;
        border-radius: 12px;
        display: flex;
        flex-direction: column;
        box-shadow: 0 20px 50px rgba(0,0,0,0.5);
        color: #cbd5e1;
        overflow: hidden;
        box-sizing: border-box;
        text-align: left;
        padding: 24px;
        gap: 16px;
        font-family: system-ui, -apple-system, sans-serif;
    }
    
    .landing-container[data-theme="light"] .publish-modal-card {
        background: #f4eae1;
        border-color: rgba(61, 37, 22, 0.15);
        color: #3d2516;
        box-shadow: 0 10px 30px rgba(61, 37, 22, 0.15);
    }
    
    .publish-modal-body {
        font-size: 14px;
        line-height: 1.6;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .publish-modal-body p {
        margin: 0;
    }
    
    .publish-confirm-label {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        margin-top: 14px;
        cursor: pointer;
        user-select: none;
    }

    .publish-confirm-label input {
        margin-top: 3px;
        cursor: pointer;
    }

    .publish-confirm-label span {
        font-size: 13px;
        font-weight: 500;
        opacity: 0.9;
    }
    
    .publish-modal-footer {
        display: flex;
        justify-content: flex-end;
        gap: 12px;
        margin-top: 8px;
    }
    
    .publish-modal-footer button {
        padding: 8px 20px;
        border-radius: 20px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.2s;
        border: none;
    }
    
    .publish-modal-footer .btn-cancel {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.15);
        color: inherit;
    }
    
    .publish-modal-footer .btn-cancel:hover {
        background: rgba(255, 255, 255, 0.12);
    }
    
    .landing-container[data-theme="light"] .publish-modal-footer .btn-cancel {
        background: rgba(0, 0, 0, 0.03);
        border-color: rgba(0, 0, 0, 0.1);
    }
    
    .publish-modal-footer .btn-publish {
        background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%);
        color: #ffffff;
        box-shadow: 0 4px 12px rgba(139, 92, 246, 0.3);
    }
    
    .publish-modal-footer .btn-publish:hover:not(:disabled) {
        filter: brightness(1.1);
    }
    
    .publish-modal-footer .btn-publish:disabled {
        opacity: 0.4;
        cursor: not-allowed;
        box-shadow: none;
    }

    .stack-publish-btn.is-public {
        color: #8b5cf6 !important;
    }

    /* Public Books separator and golden plate styles */
    .public-books-separator {
        width: 100%;
        display: flex;
        justify-content: center;
        margin-top: 50px;
        margin-bottom: 20px;
        box-sizing: border-box;
    }

    .golden-plate {
        background: linear-gradient(135deg, #bf953f 0%, #fcf6ba 25%, #b38728 50%, #fbf5b7 75%, #aa771c 100%);
        border: 2px solid #5d4010;
        border-radius: 4px;
        color: #3d2508;
        font-family: "Georgia", serif;
        font-size: 16px;
        font-weight: bold;
        letter-spacing: 2px;
        text-transform: uppercase;
        padding: 8px 32px;
        box-shadow: 
            inset 0 1px 0 rgba(255,255,255,0.4),
            inset 0 -1px 0 rgba(0,0,0,0.4),
            0 4px 8px rgba(0,0,0,0.3);
        text-shadow: 1px 1px 0px rgba(255,255,255,0.5);
        position: relative;
        text-align: center;
        user-select: none;
    }

    .golden-plate::before {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        right: 2px;
        bottom: 2px;
        border: 1px solid rgba(93, 64, 16, 0.4);
        pointer-events: none;
    }

    .golden-plate.no-pointer {
        cursor: default;
    }

    .golden-plate.shelf-toggle {
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 14px;
    }

    .golden-plate.shelf-toggle .plate-mark {
        font-size: 12px;
        letter-spacing: 0;
    }

    /* Plugin/Skills tab stylings */
    .plugin-tab-layout {
        display: flex;
        flex-direction: column;
        gap: 16px;
        box-sizing: border-box;
    }
    .plugin-main-section {
        display: flex;
        flex-direction: column;
        gap: 12px;
    }
    .plugin-list-wrapper {
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 8px;
        background: rgba(0, 0, 0, 0.2);
        max-height: 180px;
        overflow-y: auto;
    }
    .landing-container[data-theme="light"] .plugin-list-wrapper {
        border-color: rgba(61, 37, 22, 0.15);
        background: rgba(255, 255, 255, 0.4);
    }
    .plugin-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
        text-align: left;
    }
    .plugin-table th, .plugin-table td {
        padding: 8px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    }
    .landing-container[data-theme="light"] .plugin-table th, 
    .landing-container[data-theme="light"] .plugin-table td {
        border-bottom-color: rgba(61, 37, 22, 0.08);
    }
    .plugin-table th {
        font-weight: 600;
        opacity: 0.8;
        background: rgba(0, 0, 0, 0.15);
        position: sticky;
        top: 0;
        z-index: 1;
    }
    .landing-container[data-theme="light"] .plugin-table th {
        background: rgba(61, 37, 22, 0.05);
    }
    .plugin-row {
        cursor: pointer;
        transition: background 0.2s;
    }
    .plugin-row:hover {
        background: rgba(255, 255, 255, 0.05);
    }
    .landing-container[data-theme="light"] .plugin-row:hover {
        background: rgba(61, 37, 22, 0.05);
    }
    .plugin-row.selected {
        background: rgba(139, 92, 246, 0.2) !important;
        color: #c084fc;
    }
    .landing-container[data-theme="light"] .plugin-row.selected {
        background: rgba(139, 92, 246, 0.15) !important;
        color: #8b5cf6;
    }
    .plugin-actions-row {
        display: flex;
        gap: 8px;
    }
    .plugin-action-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.15);
        color: inherit;
        border-radius: 6px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: 0.2s;
    }
    .plugin-action-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.1);
    }
    .plugin-action-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .landing-container[data-theme="light"] .plugin-action-btn {
        background: rgba(61, 37, 22, 0.05);
        border-color: rgba(61, 37, 22, 0.15);
    }
    .landing-container[data-theme="light"] .plugin-action-btn:hover:not(:disabled) {
        background: rgba(61, 37, 22, 0.1);
    }
    .plugin-prompt-section {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .plugin-name-input {
        background: rgba(0, 0, 0, 0.2);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: inherit;
        border-radius: 4px;
        padding: 4px 8px;
        font-size: 13px;
        font-weight: 600;
        width: 200px;
    }
    .landing-container[data-theme="light"] .plugin-name-input {
        background: rgba(255, 255, 255, 0.5);
        border-color: rgba(61, 37, 22, 0.15);
    }
    .skill-section-title {
        margin: 0;
        font-size: 13px;
        font-weight: 600;
    }
    .skill-toggle-cell {
        width: 36px;
        text-align: center;
    }
    .skill-desc-cell {
        max-width: 320px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        opacity: 0.8;
    }
    .skill-badge {
        margin-left: 6px;
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 600;
        background: rgba(139, 92, 246, 0.2);
        color: #c084fc;
    }
    .skill-editor {
        border-top: 1px solid rgba(255, 255, 255, 0.1);
        padding-top: 12px;
        gap: 12px;
    }
    .landing-container[data-theme="light"] .skill-editor {
        border-top-color: rgba(61, 37, 22, 0.15);
    }
    .skill-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        width: 100%;
    }
    .skill-field label,
    .skill-field-label {
        font-size: 12px;
        font-weight: 600;
        opacity: 0.8;
    }
    .skill-full-width {
        width: 100%;
        box-sizing: border-box;
        resize: vertical;
    }
    .skill-hint {
        margin: 0;
        font-size: 11px;
        opacity: 0.65;
    }
    .skill-error {
        margin: 0;
        font-size: 12px;
        color: #f87171;
    }
    .skill-notice {
        margin: 0;
        font-size: 12px;
        color: #34d399;
    }
    .landing-container[data-theme="light"] .skill-notice {
        color: #047857;
    }
    .skill-file {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 8px;
        border: 1px dashed rgba(255, 255, 255, 0.15);
        border-radius: 6px;
    }
    .landing-container[data-theme="light"] .skill-file {
        border-color: rgba(61, 37, 22, 0.2);
    }
    .skill-file-header {
        display: flex;
        gap: 8px;
    }
    .skill-file-path {
        flex: 1;
        min-width: 0;
    }
    .skill-editor-actions {
        justify-content: flex-end;
    }

    /* Header Logo Styles */
    .header-logo-container {
        position: absolute;
        top: 20px;
        left: 20px;
        display: flex;
        align-items: center;
        gap: 10px;
        z-index: 1000;
    }
    .header-logo-btn {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 0;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        -webkit-user-select: none;
        user-select: none;
        -webkit-touch-callout: none;
    }
    .header-logo-backdrop {
        position: fixed;
        inset: 0;
        background: transparent;
        border: 0;
        cursor: default;
        z-index: 1;
    }
    .header-logo-menu {
        position: absolute;
        top: 100%;
        left: 0;
        margin-top: 6px;
        z-index: 2;
        background: var(--card-bg, #1e293b);
        border: 1px solid var(--card-border, rgba(255, 255, 255, 0.2));
        border-radius: 8px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3);
        overflow: hidden;
    }
    .header-logo-menu button {
        display: block;
        padding: 10px 14px;
        border: 0;
        background: none;
        color: var(--text-color);
        font-size: 13px;
        white-space: nowrap;
        cursor: pointer;
    }
    .header-logo-menu button:hover {
        background: rgba(128, 128, 128, 0.2);
    }
    .header-logo-img {
        height: 32px;
        width: 32px;
        border-radius: 50%;
        object-fit: cover;
    }
    .header-logo-text-group {
        display: flex;
        flex-direction: column;
        justify-content: center;
    }
    .header-company-name {
        font-family: 'Outfit', sans-serif;
        font-size: 16px;
        font-weight: 700;
        color: var(--text-color);
        line-height: 1.1;
    }
    .header-sub-slogan {
        font-family: inherit;
        font-size: 10px;
        color: var(--text-color);
        opacity: 0.6;
        font-weight: 400;
    }

    /* App Footer Styles */
    .app-footer {
        width: 100%;
        padding: 12px 0;
        margin-top: 20px;
        border-top: 1px solid var(--card-border);
        background: rgba(15, 23, 42, 0.15);
        display: flex;
        justify-content: center;
        align-items: center;
        z-index: 10;
    }
    .landing-container[data-theme="light"] .app-footer {
        background: rgba(0, 0, 0, 0.02);
    }
    .footer-content {
        display: flex;
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 8px;
        color: var(--text-color);
        font-size: 12px;
        font-style: italic;
        opacity: 0.75;
        text-align: center;
    }
    .footer-separator {
        opacity: 0.5;
    }
    .footer-link {
        color: #8b5cf6;
        text-decoration: none;
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        transition: color 0.2s;
    }
    .github-icon {
        width: 14px;
        height: 14px;
        margin-right: 4px;
        vertical-align: middle;
    }
    .landing-container[data-theme="light"] .footer-link {
        color: #7c3aed;
    }
    .footer-link:hover {
        text-decoration: underline;
    }
    .footer-button {
        background: transparent;
        border: none;
        padding: 0;
        cursor: pointer;
        font-family: inherit;
        font-size: inherit;
    }
    .free-call-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        background: rgba(0, 0, 0, 0.75);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 2000;
        backdrop-filter: blur(4px);
    }
    .free-call-dialog {
        position: relative;
        background: #0f1517;
        width: 100%;
        max-width: 400px;
        height: 100%;
        max-height: 850px;
        border-radius: 24px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.15);
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
        display: flex;
        flex-direction: column;
        animation: dialShow 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    @keyframes dialShow {
        from {
            transform: scale(0.9) translateY(20px);
            opacity: 0;
        }
        to {
            transform: scale(1) translateY(0);
            opacity: 1;
        }
    }
    @media (max-width: 480px), (max-height: 850px) {
        .free-call-dialog {
            width: 100vw;
            height: 100vh;
            max-width: 100%;
            max-height: 100%;
            border-radius: 0;
            border: none;
        }
    }
    .free-call-close-btn {
        position: absolute;
        top: 16px;
        right: 16px;
        background: rgba(0, 0, 0, 0.5);
        border: none;
        color: #fff;
        font-size: 18px;
        width: 32px;
        height: 32px;
        border-radius: 50%;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 2010;
        transition: background-color 0.2s;
    }
    .free-call-close-btn:hover {
        background: rgba(255, 255, 255, 0.2);
    }
    .free-call-iframe-container {
        flex: 1;
        width: 100%;
        height: 100%;
    }
    .free-call-iframe {
        width: 100%;
        height: 100%;
        border: none;
        background: #0f1517;
    }

    /* Styles for split view (Experimental) */
    .split-view-container {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        background: #0b0c10;
        display: flex;
        flex-direction: column;
        z-index: 3000;
    }
    .split-view-header {
        height: 48px;
        display: flex;
        width: 100%;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background-color: #12131c;
        box-sizing: border-box;
    }
    :global([data-theme="light"]) .split-view-header {
        background-color: #ebdcd0;
        border-bottom: 1px solid rgba(61, 37, 22, 0.1);
    }
    .header-left-pane {
        width: 390px;
        flex: 0 0 390px;
        border-right: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        align-items: center;
        padding: 0 16px;
        box-sizing: border-box;
    }
    :global([data-theme="light"]) .header-left-pane {
        border-right: 1px solid rgba(61, 37, 22, 0.1);
    }
    .header-right-pane {
        flex: 1;
        box-sizing: border-box;
    }
    .back-home-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #ffffff;
        padding: 4px 10px;
        border-radius: 4px;
        cursor: pointer;
        font-size: 12px;
        transition: all 0.2s;
        font-family: system-ui, sans-serif;
    }
    .back-home-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        transform: scale(1.02);
    }
    :global([data-theme="light"]) .back-home-btn {
        background: rgba(61, 37, 22, 0.05);
        border: 1px solid rgba(61, 37, 22, 0.1);
        color: #3d2516;
    }
    :global([data-theme="light"]) .back-home-btn:hover {
        background: rgba(61, 37, 22, 0.12);
    }
    .split-view-panes {
        flex: 1;
        display: flex;
        width: 100%;
        height: calc(100% - 48px);
    }
    .split-pane {
        flex: 1;
        height: 100%;
        position: relative;
    }
    .left-pane {
        flex: 0 0 390px;
        width: 390px;
        border-right: 1px solid rgba(255, 255, 255, 0.08);
        background-color: #4a4e4c; /* Dark gray background for dark mode border visibility */
        padding: 20px;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    :global([data-theme="light"]) .left-pane {
        background-color: #ebdcd0;
        border-right: 1px solid rgba(61, 37, 22, 0.1);
    }
    .left-pane .split-iframe {
        width: 100%;
        height: 100%;
        border: none;
        background: transparent; /* Make transparent to display parent gray background */
    }
    .right-pane {
        background-color: #12131c;
    }
    :global([data-theme="light"]) .right-pane {
        background-color: #ebdcd0;
    }
    .right-pane .split-iframe {
        width: 100%;
        height: 100%;
        border: none;
    }
    .toggle-and-split-wrapper {
        display: inline-flex;
        align-items: center;
        gap: 0;
        z-index: 10;
    }
    .split-view-trigger-btn {
        background: transparent;
        border: none;
        font-size: 18px;
        cursor: pointer;
        padding: 4px 8px;
        margin-left: 0;
        transition: transform 0.2s ease-in-out;
        display: inline-flex;
        align-items: center;
        justify-content: center;
    }
    .split-view-trigger-btn:hover {
        transform: scale(1.2);
    }

    /* Styles for hidden book launch layout */
    .left-pane.full-width {
        width: 100% !important;
        flex: 1 !important;
        border-right: none !important;
        padding: 0 !important;
        display: flex;
        justify-content: center; /* Center horizontally */
        align-items: flex-start; /* Align to top vertically */
        background-color: #4a4e4c !important; /* Same background color as HyperRobo */
    }
    .left-pane.full-width .split-iframe {
        width: 390px !important; /* 横幅はスマホサイズに制限 */
        max-width: 100%;
        height: 100%;
        border: none;
        background: transparent !important; /* iframe自体も完全に透過 */
    }
    .header-right-pane {
        flex: 1;
        box-sizing: border-box;
        display: flex;
        justify-content: flex-end;
        align-items: center;
        padding: 0 16px;
    }
    .publish-btn {
        background: #0070f3;
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #ffffff;
        padding: 4px 12px;
        border-radius: 4px;
        cursor: pointer;
        font-size: 12px;
        font-weight: bold;
        transition: all 0.2s;
        font-family: system-ui, sans-serif;
    }
    .publish-btn:hover {
        background: #0060d3;
        transform: scale(1.02);
    }
    :global([data-theme="light"]) .publish-btn {
        background: #0070f3;
        border: 1px solid rgba(61, 37, 22, 0.1);
        color: #ffffff;
    }
    .right-pane-card-wrapper {
        width: 100%;
        height: 100%;
        overflow-y: auto;
        box-sizing: border-box;
    }
    .prompt-plan-mode {
        font-size: 11px;
        font-weight: 600;
        color: #4ade80;
        text-shadow: 0 0 8px rgba(74, 222, 128, 0.6);
        text-align: left;
        margin-top: -12px;
        margin-bottom: 4px;
        margin-left: 4px;
        letter-spacing: 0.02em;
    }
    :global([data-theme="light"]) .prompt-plan-mode {
        color: #16a34a;
        text-shadow: 0 0 6px rgba(22, 163, 74, 0.3);
    }
    .avatar-google-name {
        font-size: 14px;
        font-weight: 500;
        color: var(--text-color);
        opacity: 0.9;
    }
</style>
