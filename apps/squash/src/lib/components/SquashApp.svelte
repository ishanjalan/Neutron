<script lang="ts">
	import Header from '#lib/components/Header.svelte';
	import { Footer } from '@neutron/ui';
	import DropZone from '#lib/components/DropZone.svelte';
	import DraggableVideoList from '#lib/components/DraggableVideoList.svelte';
	import AdvancedSettings from '#lib/components/AdvancedSettings.svelte';
	import KeyboardShortcuts from '#lib/components/KeyboardShortcuts.svelte';
	import PerformanceMonitor from '#lib/components/PerformanceMonitor.svelte';
	import OnboardingModal from '#lib/components/OnboardingModal.svelte';
	import { Toast, toast, ConfirmModal, SEOSection, RelatedTools } from '@neutron/ui';
	import { squashSEO } from '#lib/seo-content.ts';
	import {
		SIZE_TARGETS,
		LENGTH_TABLE_PROFILES,
		minutesThatFit,
		formatMinutes,
		type SizeTarget,
	} from '#lib/size-targets.ts';
	import { resolve } from '$app/paths';
	import { squashRelated } from '#lib/related-tools.ts';
	import { videos, QUALITY_PRESETS } from '#lib/stores/videos.svelte.ts';
	import {
		Download,
		Trash2,
		Film,
		Keyboard,
		Activity,
		Clipboard,
		AlertTriangle,
	} from 'lucide-svelte';
	import { downloadAllAsZip, downloadVideo } from '#lib/utils/download.ts';
	import { preloadEncoder, checkBrowserSupport } from '#lib/utils/compress.ts';
	import { formatBytes } from '@neutron/utils';
	import { fade } from 'svelte/transition';
	import { onMount } from 'svelte';

	// Set on the per-platform landing pages (e.g. /compress-video-for-discord).
	let { target }: { target?: SizeTarget } = $props();

	const siteUrl = 'https://ishanjalan.github.io/Squash';
	const seo = $derived(target ? { intro: target.intro, faqs: target.faqs } : squashSEO);
	const breadcrumbs = $derived(
		target
			? [
					{ name: 'Squash', item: `${siteUrl}/` },
					{ name: `Compress video for ${target.platform}`, item: `${siteUrl}/${target.slug}` },
				]
			: undefined
	);

	let showClearConfirm = $state(false);
	let showShortcuts = $state(false);
	let showPerformance = $state(false);
	let showOnboarding = $state(false);
	let browserSupported = $state(true);
	let browserError = $state('');

	const hasVideos = $derived(videos.items.length > 0);
	const completedCount = $derived(videos.items.filter((i) => i.status === 'completed').length);
	const downloadableVideos = $derived(
		videos.items.filter((i) => i.status === 'completed' && i.compressedBlob)
	);
	const pendingCount = $derived(videos.items.filter((i) => i.status === 'pending').length);
	const errorCount = $derived(videos.items.filter((i) => i.status === 'error').length);
	const totalSaved = $derived(
		videos.items
			.filter((i) => i.status === 'completed' && i.compressedSize)
			.reduce((acc, i) => acc + (i.originalSize - (i.compressedSize || 0)), 0)
	);

	const savingsPercent = $derived(
		videos.items.length > 0
			? Math.round(
					(totalSaved /
						videos.items
							.filter((i) => i.status === 'completed')
							.reduce((acc, i) => acc + i.originalSize, 0)) *
						100
				) || 0
			: 0
	);

	function showNotification(message: string, type: 'success' | 'error' | 'info' = 'info') {
		if (type === 'success') {
			toast.success(message);
		} else if (type === 'error') {
			toast.error(message);
		} else {
			toast.info(message);
		}
	}

	async function handleDownload() {
		const results = downloadableVideos;
		if (results.length === 1) {
			downloadVideo(results[0]);
		} else if (results.length > 1) {
			await downloadAllAsZip(results);
			showNotification(`Downloaded ${results.length} videos as ZIP`, 'success');
		}
	}

	// Clipboard paste support
	async function handlePaste(e: ClipboardEvent) {
		const items = e.clipboardData?.items;
		if (!items) return;

		const videoFiles: File[] = [];
		for (const item of items) {
			if (item.type.startsWith('video/')) {
				const file = item.getAsFile();
				if (file) {
					videoFiles.push(file);
				}
			}
		}

		if (videoFiles.length > 0) {
			e.preventDefault();
			const newItems = await videos.addFiles(videoFiles);
			if (newItems.length > 0) {
				// Don't auto-compress - let user set trim/settings first
				showNotification(
					`Added ${newItems.length} video(s) — click Compress when ready`,
					'success'
				);
			}
		}
	}

	// Comprehensive keyboard shortcuts
	function handleKeydown(e: KeyboardEvent) {
		// Don't trigger shortcuts when typing in inputs
		if (
			e.target instanceof HTMLInputElement ||
			e.target instanceof HTMLTextAreaElement ||
			e.target instanceof HTMLSelectElement
		) {
			return;
		}

		const isMod = e.metaKey || e.ctrlKey;

		// Cmd/Ctrl + Shift + D - Download compressed videos
		if (isMod && e.shiftKey && e.key.toLowerCase() === 'd') {
			e.preventDefault();
			void handleDownload();
			return;
		}

		// Escape - Clear all videos or close modals
		if (e.key === 'Escape') {
			if (showShortcuts) {
				showShortcuts = false;
			} else if (showPerformance) {
				showPerformance = false;
			} else if (hasVideos) {
				showClearConfirm = true;
			}
			return;
		}

		// ? - Show keyboard shortcuts
		if (e.key === '?' || (e.shiftKey && e.key === '/')) {
			e.preventDefault();
			showShortcuts = true;
			return;
		}

		// Quality presets (1-5)
		const presetKeys: { [key: string]: keyof typeof QUALITY_PRESETS } = {
			'1': 'tiny',
			'2': 'web',
			'3': 'social',
			'4': 'high',
			'5': 'lossless',
		};

		if (presetKeys[e.key]) {
			e.preventDefault();
			videos.updateSettings({ quality: presetKeys[e.key] });
			showNotification(`Quality: ${QUALITY_PRESETS[presetKeys[e.key]].label}`, 'info');
			return;
		}

		// Format shortcuts (M, W, A)
		if (e.key.toLowerCase() === 'm' && !isMod) {
			e.preventDefault();
			videos.updateSettings({ outputFormat: 'mp4' });
			showNotification('Format: MP4', 'info');
			return;
		}

		if (e.key.toLowerCase() === 'w' && !isMod) {
			e.preventDefault();
			videos.updateSettings({ outputFormat: 'webm' });
			showNotification('Format: WebM', 'info');
			return;
		}

		// P - Toggle performance monitor
		if (e.key.toLowerCase() === 'p' && !isMod) {
			e.preventDefault();
			showPerformance = !showPerformance;
			return;
		}
	}

	// Check browser support and preload encoder on mount
	onMount(() => {
		// Landing pages preselect their size for this visit only — don't overwrite
		// the visitor's saved settings, and put the previous value back on leave.
		const previousTarget = videos.settings.targetSizeMB;
		if (target) {
			videos.updateSettings({ targetSizeMB: target.targetMB }, { persist: false });
		}

		// Check browser compatibility
		const support = checkBrowserSupport();
		if (!support.supported) {
			browserSupported = false;
			browserError = support.reason || 'WebCodecs not supported';
		}

		// Show onboarding for first-time users
		if (!localStorage.getItem('squash-onboarding-seen')) {
			showOnboarding = true;
		}

		// Preload WebCodecs capabilities after a short delay
		setTimeout(() => {
			preloadEncoder().then((loaded) => {
				if (loaded) {
					console.log('WebCodecs encoder ready');
				}
			});
		}, 500);

		return () => {
			if (target) videos.updateSettings({ targetSizeMB: previousTarget }, { persist: false });
		};
	});

	function dismissOnboarding(dontShowAgain: boolean) {
		if (dontShowAgain) {
			localStorage.setItem('squash-onboarding-seen', 'true');
		}
		showOnboarding = false;
	}
</script>

<svelte:head>
	{#if target}
		<title>{target.title}</title>
		<meta name="description" content={target.description} />
		<meta property="og:url" content="{siteUrl}/{target.slug}" />
		<meta property="og:title" content={target.title} />
		<meta property="og:description" content={target.description} />
		<meta name="twitter:title" content={target.title} />
		<meta name="twitter:description" content={target.description} />
		<meta name="robots" content="index, follow" />
		<link rel="canonical" href="{siteUrl}/{target.slug}" />
	{/if}
</svelte:head>

<svelte:window onkeydown={handleKeydown} onpaste={handlePaste} />

<div class="flex min-h-screen flex-col">
	<Header />

	<!-- Background decoration -->
	<div class="fixed inset-0 -z-10 overflow-hidden">
		<div
			class="from-accent-start/6 to-accent-end/6 absolute -top-1/2 -right-1/4 h-[800px] w-[800px] rounded-full bg-gradient-to-br blur-3xl"
		></div>
		<div
			class="from-accent-end/6 to-accent-start/6 absolute -bottom-1/2 -left-1/4 h-[600px] w-[600px] rounded-full bg-gradient-to-tr blur-3xl"
		></div>
	</div>

	<main class="flex-1 px-4 pt-24 pb-8 sm:px-6 sm:pt-28 sm:pb-12 lg:px-8">
		<div class="mx-auto max-w-7xl">
			<!-- Browser Compatibility Warning -->
			{#if !browserSupported}
				<div
					class="mb-6 flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:p-5"
					in:fade={{ duration: 200 }}
				>
					<AlertTriangle class="h-6 w-6 flex-shrink-0 text-amber-500" />
					<div>
						<h3 class="font-semibold text-amber-400">Browser Not Supported</h3>
						<p class="mt-1 text-sm text-amber-300/80">
							{browserError} Please use <strong>Chrome</strong>, <strong>Edge</strong>, or
							<strong>Safari 16.4+</strong> for the best experience.
						</p>
					</div>
				</div>
			{/if}

			<!-- Hero Section -->
			{#if !hasVideos}
				<div class="mb-8 text-center sm:mb-12" in:fade={{ duration: 300 }}>
					<h1 class="mb-4 text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
						{#if target}
							<span class="gradient-text">{target.heading}</span>
							<span class="text-surface-400"> under {target.limitMB} MB.</span>
						{:else}
							<span class="gradient-text">Compress videos.</span>
							<span class="text-surface-400"> GPU-accelerated.</span>
						{/if}
					</h1>
					<p class="text-surface-500 mx-auto mb-8 max-w-2xl text-base leading-relaxed sm:text-lg">
						Powered by
						<a
							href="https://mediabunny.dev"
							target="_blank"
							rel="noopener"
							class="text-accent-readable underline underline-offset-2 hover:no-underline"
							>Mediabunny</a
						>
						+ WebCodecs. H.264, H.265, VP9, AV1 — all processed locally in your browser.
					</p>

					<!-- Drop Zone - Primary action above the fold -->
					<div class="mx-auto mb-8 max-w-3xl">
						<DropZone onfiles={(files) => videos.addFiles(files)} />
					</div>

					<!-- Clipboard hint -->
					<div class="text-surface-500 flex items-center justify-center gap-2">
						<Clipboard class="h-4 w-4" strokeWidth={1.5} />
						<span class="text-sm"
							>Or press <kbd class="bg-surface-800 text-surface-300 rounded px-2 py-0.5">Cmd+V</kbd>
							to paste from clipboard</span
						>
					</div>
				</div>
			{/if}

			<!-- Stats bar when there are videos -->
			{#if hasVideos}
				<div
					class="glass mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4 sm:mb-8 sm:gap-6 sm:p-6"
					in:fade={{ duration: 200 }}
				>
					<div class="flex flex-wrap items-center gap-4 sm:gap-8">
						<div class="flex items-center gap-3">
							<Film class="text-accent-start h-6 w-6" />
							<span class="text-surface-500 text-base">
								<span class="text-surface-100 text-lg font-semibold">{completedCount}</span>
								of {videos.items.length} compressed
							</span>
							{#if pendingCount > 0}
								<span
									class="bg-surface-700 text-surface-400 rounded-full px-2.5 py-0.5 text-xs font-medium"
									>{pendingCount} pending</span
								>
							{/if}
							{#if errorCount > 0}
								<span
									class="rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-medium text-red-400"
									>{errorCount} failed</span
								>
							{/if}
						</div>
						{#if totalSaved > 0}
							<div class="flex items-center gap-4">
								<div class="text-surface-500 text-base">
									Saved:
									<span class="text-accent-start font-mono text-lg font-semibold"
										>{formatBytes(totalSaved)}</span
									>
								</div>
								<span
									class="rounded-full bg-green-500/10 px-3 py-1 text-sm font-bold text-green-500"
								>
									-{savingsPercent}%
								</span>
							</div>
						{/if}
					</div>
					<div class="flex items-center gap-3">
						<!-- Performance Monitor Toggle -->
						<button
							onclick={() => (showPerformance = !showPerformance)}
							class="bg-surface-800 text-surface-400 hover:bg-surface-700 hover:text-surface-200 flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all {showPerformance
								? 'ring-accent-start/50 text-accent-start ring-1'
								: ''}"
							title="Performance monitor (P)"
						>
							<Activity class="h-4 w-4" />
							<span class="hidden sm:inline">Stats</span>
						</button>

						<!-- Keyboard Shortcuts -->
						<button
							onclick={() => (showShortcuts = true)}
							class="bg-surface-800 text-surface-400 hover:bg-surface-700 hover:text-surface-200 flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all"
							title="Keyboard shortcuts (?)"
						>
							<Keyboard class="h-4 w-4" />
							<span class="hidden sm:inline">Shortcuts</span>
						</button>

						{#if downloadableVideos.length > 0}
							<button
								onclick={handleDownload}
								class="from-accent-start to-accent-end shadow-accent-start/30 hover:shadow-accent-start/40 flex items-center gap-2 rounded-xl bg-gradient-to-r px-5 py-2.5 text-sm font-medium text-white shadow-lg transition-all hover:scale-105 hover:shadow-xl"
							>
								<Download class="h-5 w-5" />
								{downloadableVideos.length === 1 ? 'Download' : 'Download ZIP'}
							</button>
						{/if}
						<button
							onclick={() => (showClearConfirm = true)}
							class="bg-surface-800 text-surface-400 flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium transition-all hover:bg-red-900/20 hover:text-red-400"
							title="Press Escape to clear"
						>
							<Trash2 class="h-5 w-5" />
							<span class="hidden sm:inline">Clear All</span>
						</button>
					</div>
				</div>
			{/if}

			<!-- Settings Panel -->
			{#if hasVideos}
				<AdvancedSettings />
			{/if}

			<!-- Drop Zone (only shown when videos exist, as it's in hero otherwise) -->
			{#if hasVideos}
				<DropZone compact onfiles={(files) => videos.addFiles(files)} />
			{/if}

			<!-- Video List -->
			{#if hasVideos}
				<DraggableVideoList />
			{/if}
		</div>
		{#if target}
			<section class="mx-auto mt-16 max-w-3xl px-4 sm:px-6">
				<h2 class="text-surface-100 mb-3 text-xl font-semibold">
					How long a video fits in {target.targetMB} MB
				</h2>
				<p class="text-surface-500 mb-4 text-sm">{target.headroomNote}</p>
				<div class="glass overflow-hidden rounded-2xl">
					<table class="w-full text-left text-sm">
						<thead class="text-surface-400">
							<tr>
								<th class="px-4 py-3 font-medium">Resolution</th>
								<th class="px-4 py-3 font-medium">Approx. length that fits</th>
							</tr>
						</thead>
						<tbody class="text-surface-200">
							{#each LENGTH_TABLE_PROFILES as profile (profile.label)}
								<tr class="border-surface-800 border-t">
									<td class="px-4 py-3">{profile.label}</td>
									<td class="px-4 py-3">
										{formatMinutes(minutesThatFit(target.targetMB, profile.videoKbps))}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="text-surface-500 mt-2 text-xs">
					Estimates for typical H.264 footage with 128 kbps audio. Fast motion needs more bitrate,
					so it fits less.
				</p>

				<h2 class="text-surface-100 mt-10 mb-3 text-xl font-semibold">
					Tips for {target.platform}
				</h2>
				<ul class="text-surface-400 list-disc space-y-2 pl-5 text-sm">
					{#each target.tips as tip (tip)}
						<li>{tip}</li>
					{/each}
				</ul>
			</section>
		{/if}

		<SEOSection intro={seo.intro} faqs={seo.faqs} {breadcrumbs} />

		<nav class="mx-auto mt-10 max-w-3xl px-4 sm:px-6" aria-label="Compress video for…">
			<h2 class="text-surface-300 mb-3 text-sm font-medium">Compress video for…</h2>
			<ul class="flex flex-wrap gap-2">
				{#each SIZE_TARGETS.filter((t) => t.slug !== target?.slug) as t (t.slug)}
					<li>
						<a
							href={resolve('/[target=target]', { target: t.slug })}
							class="bg-surface-800 text-surface-300 hover:bg-surface-700 rounded-full px-3 py-1.5 text-sm transition"
							>{t.platform} ({t.limitMB} MB)</a
						>
					</li>
				{/each}
				<li>
					<a
						href={resolve('video-to-mp3')}
						class="bg-surface-800 text-surface-300 hover:bg-surface-700 rounded-full px-3 py-1.5 text-sm transition"
						>Video to MP3</a
					>
				</li>
			</ul>
		</nav>
		<RelatedTools tools={squashRelated} />
	</main>

	<Footer currentApp="squash" />
</div>

<!-- Clear All Confirmation Modal -->
<ConfirmModal
	open={showClearConfirm}
	title="Clear all videos?"
	message="This will remove all {videos.items
		.length} videos from the list. This action cannot be undone."
	confirmText="Clear All"
	onconfirm={() => {
		videos.clearAll();
		showClearConfirm = false;
		showNotification('All videos cleared', 'info');
	}}
	oncancel={() => (showClearConfirm = false)}
/>

<!-- Keyboard Shortcuts Modal -->

<KeyboardShortcuts open={showShortcuts} onclose={() => (showShortcuts = false)} />

<!-- Performance Monitor -->

<PerformanceMonitor open={showPerformance} onclose={() => (showPerformance = false)} />

<!-- Onboarding Modal -->
<OnboardingModal open={showOnboarding} onclose={dismissOnboarding} />

<!-- Toast Notifications -->
<Toast />
