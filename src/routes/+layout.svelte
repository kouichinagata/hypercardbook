<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate, invalidateAll } from '$app/navigation';
	import { createBrowserClient } from '@supabase/ssr';
	import { env } from '$env/dynamic/public';
	import { dev } from '$app/environment';
	import { isContentHost } from '$lib/content-origin';
	import { saveHyperAiShellOnServer, writeHyperAiShellSettings } from '$lib/hyperaishell';
	import '../app.css';

	let { data, children } = $props();

	// Initialize Supabase browser client
	const supabase = createBrowserClient(
		env.PUBLIC_SUPABASE_URL || '',
		env.PUBLIC_SUPABASE_ANON_KEY || ''
	);

	onMount(() => {
		// The content domains (markdown. and html.hypercardbook.org) never sign in or store API keys: author scripts run there.
		if (isContentHost(window.location.hostname, dev)) return;
		// URLのハッシュからトークンを取得してセッションを同期
		if (typeof window !== 'undefined' && window.location.hash) {
			const hash = window.location.hash.substring(1);
			const params = new URLSearchParams(hash);
			const accessToken = params.get('access_token');
			const refreshToken = params.get('refresh_token');

			// PapeRoboの「AI API設定」から同期されたAPIキーをブラウザに保存する
			let hasSyncedKey = false;
			for (const provider of ['openai', 'gemini', 'anthropic']) {
				const key = params.get(`sync_${provider}_api_key`)?.trim();
				if (key) {
					try {
						localStorage.setItem(`user_${provider}_api_key`, key);
						hasSyncedKey = true;
					} catch (e) {
						console.error('Failed to store synced API key:', e);
					}
				}
			}
			// HyperAIShell API settings from HyperRobo: kept in this browser, and on our server for tickets
			const hshUrl = params.get('sync_hyperaishell_url')?.trim();
			const hshKey = params.get('sync_hyperaishell_api_key')?.trim();
			const syncHsh = hshUrl && hshKey ? () => saveHyperAiShellOnServer(hshUrl, hshKey).catch((e) => console.error('Failed to save synced HyperAIShell API settings:', e)) : null;
			if (hshUrl && hshKey) {
				writeHyperAiShellSettings(hshUrl, hshKey);
				hasSyncedKey = true;
			}
			if (syncHsh && !(accessToken && refreshToken)) syncHsh();
			if (hasSyncedKey && !(accessToken && refreshToken)) {
				window.history.replaceState(null, '', window.location.pathname + window.location.search);
			}

			if (accessToken && refreshToken) {
				supabase.auth.setSession({
					access_token: accessToken,
					refresh_token: refreshToken
				}).then(({ error }) => {
					if (!error) {
						// 履歴からハッシュを取り除いてURLをクリーンにする
						const newUrl = window.location.pathname + window.location.search;
						window.history.replaceState(null, '', newUrl);
						syncHsh?.();
						invalidateAll(); // SvelteKitのデータを再読込してUIを更新
					} else {
						console.error('Failed to set session from hash:', error);
					}
				});
			}
		}

		const { data: { subscription } } = supabase.auth.onAuthStateChange((event, _session) => {
			if (_session?.expires_at !== data.session?.expires_at) {
				invalidate('supabase:auth');
			}
		});

		return () => subscription.unsubscribe();
	});
</script>

<svelte:head>
	<link rel="icon" href="/favicon.png" />
	<title>HyperCardBook</title>
</svelte:head>

{@render children()}

