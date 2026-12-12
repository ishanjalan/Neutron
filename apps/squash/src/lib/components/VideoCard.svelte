<script lang="ts">
	import { estimates } from '#lib/stores/estimates.svelte.ts';
	import {
		videos,
		type VideoItem,
		type OutputFormat,
		type Rotation,
		getEffectiveDuration,
	} from '#lib/stores/videos.svelte.ts';
	import { downloadVideo } from '#lib/utils/download.ts';
	import {
		reprocessVideo,
		cancelCompression,
		getOutputFilename,
		getCapabilitiesSync,
	} from '#lib/utils/compress.ts';
	import { formatBytes, clickOutside } from '@neutron/utils';
	import { formatDuration, formatETA, formatTimeInput, parseTimeInput } from '#lib/utils/format.ts';
	import {
		Download,
		X,
		AlertCircle,
		Check,
		Loader2,
		ArrowRight,
		ChevronDown,
		RotateCcw,
		Play,
		SplitSquareHorizontal,
		Gpu,
		Scissors,
		RotateCw,
		GripVertical,
	} from 'lucide-svelte';
	import { fade, scale, slide } from 'svelte/transition';
	import VideoComparison from './VideoComparison.svelte';
	import TrimTimeline from './TrimTimeline.svelte';
	import { toast } from '@neutron/ui';

	let { item }: { item: VideoItem } = $props();

	let showFormatMenu = $state(false);
	let showPreview = $state(false);
	let showComparison = $state(false);
	let showTrimUI = $state(false);
	let trimStartInput = $state('');
	let trimEndInput = $state('');

	// Check codec availability from cached capabilities
	const av1Available = $derived(() => {
		const caps = getCapabilitiesSync();
		return caps?.supportedVideoCodecs.includes('av1') ?? false;
	});

	const hevcAvailable = $derived(() => {
		const caps = getCapabilitiesSync();
		return caps?.supportedVideoCodecs.includes('hevc') ?? false;
	});

	const vp9Available = $derived(() => {
		const caps = getCapabilitiesSync();
		return caps?.supportedVideoCodecs.includes('vp9') ?? false;
	});

	const savings = $derived(
		item.compressedSize ? Math.round((1 - item.compressedSize / item.originalSize) * 100) : 0
	);

	const isPositiveSavings = $derived(savings > 0);

	// Estimated file size for pending items
	const estimatedSize = $derived(
		item.status === 'pending'
			? item.losslessTrim &&
				(item.trimStart !== undefined || item.trimEnd !== undefined) &&
				item.duration
				? Math.round((item.originalSize * getEffectiveDuration(item)) / item.duration)
				: videos.settings.targetSizeMB
					? videos.settings.targetSizeMB * 1024 * 1024
					: (estimates.bytesFor(item, videos.settings) ?? 0)
			: 0
	);

	// Effective duration (considering trim)
	const effectiveDuration = $derived(getEffectiveDuration(item));

	// Whether item has custom trim settings
	const hasTrim = $derived(item.trimStart !== undefined || item.trimEnd !== undefined);

	// Rotation only shows on the thumbnail until the file has been processed
	const previewRotation = $derived(item.status === 'pending' ? (item.rotation ?? 0) : 0);

	function rotate() {
		const next = (((item.rotation ?? 0) + 90) % 360) as Rotation;
		// A rotated video has to be re-encoded, so it can't be a copied cut
		videos.updateItem(item.id, { rotation: next || undefined, losslessTrim: undefined });
	}

	function setLosslessTrim(on: boolean) {
		videos.updateItem(item.id, { losslessTrim: on || undefined });
	}

	// Initialize trim inputs when showing UI
	$effect(() => {
		if (showTrimUI && item.duration) {
			trimStartInput = formatTimeInput(item.trimStart || 0);
			trimEndInput = formatTimeInput(item.trimEnd ?? item.duration ?? 0);
		}
	});

	const availableFormats: { value: OutputFormat; label: string; color: string }[] = [
		{ value: 'mp4', label: 'MP4', color: 'from-orange-500 to-red-500' },
		{ value: 'webm', label: 'WebM', color: 'from-green-500 to-emerald-500' },
		{ value: 'hevc', label: 'HEVC', color: 'from-blue-500 to-cyan-500' },
		{ value: 'av1', label: 'AV1', color: 'from-purple-500 to-pink-500' },
	];

	function handleTrimUpdate() {
		const start = parseTimeInput(trimStartInput);
		const end = parseTimeInput(trimEndInput);
		const maxDuration = item.duration || 0;

		const newStart = start !== null ? Math.max(0, Math.min(start, maxDuration)) : undefined;
		const newEnd = end !== null ? Math.max(0, Math.min(end, maxDuration)) : undefined;

		// Validate: start must be before end
		if (newStart !== undefined && newEnd !== undefined && newStart >= newEnd) {
			return; // Invalid range
		}

		videos.updateItem(item.id, {
			trimStart: newStart,
			trimEnd: newEnd,
		});
	}

	function clearTrim() {
		videos.updateItem(item.id, {
			trimStart: undefined,
			trimEnd: undefined,
			losslessTrim: undefined,
		});
		showTrimUI = false;
	}

	// Drag-out to save functionality
	function handleDragStart(e: DragEvent) {
		if (!item.compressedBlob || !item.compressedUrl) return;

		// Set the download URL for native drag-out-to-save
		const filename = getOutputFilename(item.name, item.outputFormat);
		const mimeType = item.outputFormat === 'webm' ? 'video/webm' : 'video/mp4';

		// Chrome/Edge support DownloadURL
		e.dataTransfer?.setData('DownloadURL', `${mimeType}:${filename}:${item.compressedUrl}`);

		// Also set text/plain as fallback
		e.dataTransfer?.setData('text/plain', item.compressedUrl);

		// Set drag image
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'copy';
		}
	}

	function handleRemove() {
		videos.removeItem(item.id);
	}

	function handleDownload() {
		downloadVideo(item);
	}

	async function handleFormatChange(format: OutputFormat) {
		showFormatMenu = false;
		if (format !== item.outputFormat) {
			toast.info(`Re-compressing as ${format.toUpperCase()}...`);
			videos.updateItem(item.id, { outputFormat: format });
			await reprocessVideo(item.id);
		}
	}

	async function handleRetry() {
		await reprocessVideo(item.id);
	}

	function getCurrentFormatColor() {
		const format = availableFormats.find((f) => f.value === item.outputFormat);
		return format?.color || 'from-gray-500 to-gray-600';
	}
</script>

<div
	class="glass group relative overflow-hidden rounded-2xl transition-all duration-300 hover:shadow-xl hover:shadow-black/20"
	class:z-30={showFormatMenu}
	in:scale={{ duration: 200, start: 0.95 }}
	out:fade={{ duration: 150 }}
	draggable={item.status === 'completed' && !!item.compressedBlob}
	ondragstart={handleDragStart}
	role={item.status === 'completed' && item.compressedBlob ? 'listitem' : undefined}
>
	<!-- Remove button -->
	<button
		onclick={handleRemove}
		class="bg-surface-700 text-surface-400 absolute -top-2 -right-2 z-10 flex h-6 w-6 items-center justify-center rounded-full opacity-0 shadow-lg transition-all group-hover:opacity-100 hover:bg-red-500 hover:text-white"
		aria-label="Remove video"
	>
		<X class="h-3.5 w-3.5" />
	</button>

	<!-- Thumbnail -->
	<div class="bg-surface-800 relative aspect-video w-full overflow-hidden rounded-t-2xl">
		<!-- svelte-ignore a11y_media_has_caption -->
		{#if previewRotation === 0 || item.compressedUrl}
			<video
				src={item.compressedUrl || item.originalUrl}
				class="h-full w-full object-cover"
				muted
				preload="metadata"
			></video>
		{:else}
			<!-- Show the pending rotation: sideways turns swap the box's width and height -->
			<video
				src={item.originalUrl}
				class="absolute object-contain"
				style={previewRotation === 180
					? 'inset:0;width:100%;height:100%;transform:rotate(180deg)'
					: `left:50%;top:50%;width:56.25%;height:177.78%;transform:translate(-50%,-50%) rotate(${previewRotation}deg)`}
				muted
				preload="metadata"
			></video>
		{/if}

		{#if item.status === 'processing'}
			<div
				class="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm"
			>
				<Loader2 class="mb-2 h-8 w-8 animate-spin text-white" />
				<span class="text-sm font-medium text-white">{item.progress}%</span>
				{#if item.progressStage}
					<span class="mt-1 text-xs text-white/60">{item.progressStage}</span>
				{/if}
			</div>
		{:else}
			<!-- Play button overlay -->
			<button
				onclick={() => (showPreview = true)}
				class="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors hover:bg-black/30"
			>
				<div
					class="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 opacity-0 shadow-lg transition-opacity group-hover:opacity-100"
				>
					<Play class="text-surface-800 ml-0.5 h-5 w-5" fill="currentColor" />
				</div>
			</button>
		{/if}

		<!-- Status badge (top-right) -->
		{#if item.status === 'completed'}
			<div class="absolute top-2 right-2">
				{#if isPositiveSavings}
					<span
						class="flex items-center gap-1 rounded-full bg-green-500 px-2 py-1 text-xs font-bold text-white shadow-lg"
					>
						<Check class="h-3 w-3" />
						-{savings}%
					</span>
					<!-- Confetti for high savings -->
					{#if savings > 50}
						<div class="pointer-events-none absolute inset-0 overflow-visible">
							{#each Array(12) as _, i (i)}
								<div
									class="animate-confetti absolute h-1.5 w-1.5 rounded-full"
									style="
										background: {['#f97316', '#eab308', '#22c55e', '#8b5cf6', '#ec4899'][i % 5]};
										left: {50 + (Math.random() - 0.5) * 60}%;
										top: 50%;
										animation-delay: {Math.random() * 0.4}s;
									"
								></div>
							{/each}
						</div>
					{/if}
				{:else}
					<span class="rounded-full bg-amber-500 px-2 py-1 text-xs font-bold text-white shadow-lg">
						+{Math.abs(savings)}%
					</span>
				{/if}
			</div>
		{:else if item.status === 'pending' && hasTrim}
			<div class="absolute top-2 right-2">
				<span
					class="flex items-center gap-1 rounded-full bg-purple-500/80 px-2 py-1 text-xs font-medium text-white shadow-lg"
				>
					<Scissors class="h-3 w-3" />
					Trimmed
				</span>
			</div>
		{/if}

		<!-- Duration badge (bottom-left) -->
		{#if item.duration}
			<div
				class="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white"
			>
				{#if hasTrim}
					<span class="text-purple-300">{formatDuration(effectiveDuration)}</span>
				{:else}
					{formatDuration(item.duration)}
				{/if}
			</div>
		{/if}

		<!-- Resolution badge (bottom-right) -->
		{#if item.width && item.height}
			<div
				class="absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white"
			>
				{item.width}×{item.height}
			</div>
		{/if}

		<!-- Drag hint for completed items (top-left on hover) -->
		{#if item.status === 'completed' && item.compressedBlob}
			<div
				class="absolute top-2 left-2 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white opacity-0 transition-opacity group-hover:opacity-100"
			>
				<GripVertical class="h-3 w-3" />
				Drag to save
			</div>
		{/if}
	</div>

	<!-- Info section -->
	<div class="p-3">
		<!-- Filename row -->
		<div class="mb-2 flex items-center justify-between gap-2">
			<p class="text-surface-200 truncate text-sm font-medium" title={item.name}>
				{item.name}
			</p>
			<span class="text-surface-400 flex-shrink-0 font-mono text-xs">
				{#if item.status === 'completed' && item.compressedSize}
					{formatBytes(item.compressedSize)}
				{:else if estimatedSize > 0}
					~{formatBytes(estimatedSize)}
				{/if}
			</span>
		</div>

		{#if item.status === 'completed' && item.fit}
			<p class="mb-2 text-xs {item.fit.ok ? 'text-emerald-400' : 'text-amber-400'}">
				{#if item.fit.ok}
					✓ Under {formatBytes(item.fit.targetBytes)}
				{:else}
					Couldn’t get under {formatBytes(item.fit.targetBytes)} — trim the clip, remove audio, or raise
					the target
				{/if}
				{#if item.fit.scaledDown}
					<span class="text-surface-400"> · resized to {item.fit.width}×{item.fit.height}</span>
				{/if}
				{#if item.fit.frameRateCapped}
					<span class="text-surface-400"> · 30 fps</span>
				{/if}
				{#if item.fit.ok && item.fit.feasibility !== 'ok'}
					<span class="text-amber-400"> · tight fit, quality may look soft</span>
				{/if}
			</p>
		{/if}

		<!-- Status-specific content -->
		{#if item.status === 'pending' || (item.status === 'error' && item.outputBufferLimit)}
			<!-- Keep trim controls available after an export hits the buffer limit. -->
			<div class="flex items-center justify-between gap-2">
				<span class="text-surface-500 text-xs">
					{item.format?.toUpperCase()} → {item.outputFormat.toUpperCase()}
				</span>
				<button
					onclick={rotate}
					aria-label="Rotate video 90 degrees clockwise"
					title="Rotate 90° clockwise"
					class="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-all sm:py-1 sm:text-xs {item.rotation
						? 'bg-sky-500/20 text-sky-400'
						: 'text-surface-500 hover:text-surface-300 hover:bg-surface-700/50'}"
				>
					<RotateCw class="h-3.5 w-3.5 sm:h-3 sm:w-3" />
					{item.rotation ? `${item.rotation}°` : 'Rotate'}
				</button>
				{#if item.duration}
					<button
						onclick={() => (showTrimUI = !showTrimUI)}
						class="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-all sm:py-1 sm:text-xs {showTrimUI ||
						hasTrim
							? 'bg-purple-500/20 text-purple-400'
							: 'text-surface-500 hover:text-surface-300 hover:bg-surface-700/50'}"
					>
						<Scissors class="h-3.5 w-3.5 sm:h-3 sm:w-3" />
						{hasTrim ? formatDuration(effectiveDuration) : 'Trim'}
					</button>
				{/if}
			</div>

			<!-- Trim UI (expandable) -->
			{#if showTrimUI && item.duration}
				<div class="mt-3" transition:slide={{ duration: 200 }}>
					<TrimTimeline
						videoUrl={item.originalUrl}
						duration={item.duration}
						trimStart={item.trimStart || 0}
						trimEnd={item.trimEnd ?? item.duration ?? 0}
						onchange={(start, end) => {
							videos.updateItem(item.id, {
								trimStart: start > 0 ? start : undefined,
								trimEnd: end < (item.duration ?? Infinity) ? end : undefined,
							});
						}}
					/>
					{#if hasTrim}
						<label
							class="mt-3 flex cursor-pointer items-start gap-2 text-xs {item.rotation
								? 'opacity-50'
								: ''}"
						>
							<input
								type="checkbox"
								checked={!!item.losslessTrim}
								disabled={!!item.rotation}
								onchange={(e) => setLosslessTrim(e.currentTarget.checked)}
								class="bg-surface-700 border-surface-600 text-accent-start mt-0.5 h-4 w-4 rounded"
							/>
							<span>
								<span class="text-surface-300 font-medium">Fast cut (keeps original quality)</span>
								<span class="text-surface-500 block">
									Copies most of the video untouched, so it’s near-instant with no quality loss.
									Only the first few seconds are re-encoded to keep the cut exact. Quality and size
									settings are skipped.
									{#if item.rotation}Not available while rotated.{/if}
								</span>
							</span>
						</label>
						<button
							onclick={clearTrim}
							class="text-surface-500 mt-2 w-full rounded-lg py-1.5 text-xs transition-colors hover:bg-red-500/10 hover:text-red-400"
							aria-label="Clear trim"
						>
							Reset to full duration
						</button>
					{/if}
				</div>
			{/if}
		{/if}
		{#if item.status === 'processing'}
			<div class="flex items-center gap-3">
				<div class="bg-surface-700 h-1.5 flex-1 overflow-hidden rounded-full">
					<div
						class="from-accent-start to-accent-end h-full rounded-full bg-gradient-to-r transition-all duration-300"
						style="width: {item.progress}%"
					></div>
				</div>
				<button
					onclick={() => cancelCompression(item.id)}
					class="text-surface-400 flex-shrink-0 rounded-lg px-2.5 py-1.5 text-xs transition-colors hover:bg-red-500/10 hover:text-red-400 sm:py-1"
					aria-label="Cancel compression of {item.name}"
				>
					Cancel
				</button>
			</div>
		{:else if item.status === 'error'}
			<div class="space-y-2">
				<!-- Error message -->
				<div class="flex items-start gap-1.5 text-xs text-red-400">
					<AlertCircle class="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
					<span class="break-words">{item.error || 'Compression failed'}</span>
				</div>
				{#if item.retryable !== false}
					<!-- Retry options -->
					<div class="flex items-center justify-between">
						<!-- Format selector for retry -->
						<div class="relative" use:clickOutside={() => (showFormatMenu = false)}>
							<button
								onclick={() => (showFormatMenu = !showFormatMenu)}
								class="flex items-center gap-1 rounded bg-gradient-to-r {getCurrentFormatColor()} px-2 py-0.5 text-xs font-bold text-white uppercase transition-all hover:opacity-90"
							>
								{item.outputFormat.toUpperCase()}
								<ChevronDown class="h-3 w-3" />
							</button>

							{#if showFormatMenu}
								<div
									class="bg-surface-800 absolute bottom-full left-0 z-50 mb-1 min-w-[100px] overflow-hidden rounded-lg shadow-xl ring-1 ring-white/10"
									transition:scale={{ duration: 100, start: 0.95 }}
								>
									{#each availableFormats as format (format.value)}
										{@const isDisabled =
											(format.value === 'mp4' && item.mp4EncoderUnavailable) ||
											(format.value === 'av1' && !av1Available()) ||
											(format.value === 'hevc' && !hevcAvailable()) ||
											(format.value === 'webm' && !vp9Available())}
										{@const isHardwareCodec = format.value === 'av1' || format.value === 'hevc'}
										{@const isAvailable =
											(format.value === 'av1' && av1Available()) ||
											(format.value === 'hevc' && hevcAvailable())}
										<button
											onclick={() => !isDisabled && handleFormatChange(format.value)}
											disabled={isDisabled}
											class="flex w-full items-center gap-2 px-3 py-2 text-xs transition-colors {isDisabled
												? 'cursor-not-allowed opacity-40'
												: 'hover:bg-surface-700'} {item.outputFormat === format.value
												? 'bg-surface-700/50'
												: ''}"
											title={isDisabled
												? format.value === 'webm'
													? 'WebM/VP9 not supported in this browser. Try Chrome, or use MP4.'
													: `${format.label} not available on this device`
												: ''}
										>
											<span
												class="h-2 w-2 rounded-full bg-gradient-to-r {format.color} {isDisabled
													? 'opacity-50'
													: ''}"
											></span>
											<span
												class="font-medium {isDisabled
													? 'text-surface-500 line-through'
													: 'text-surface-300'}">{format.label}</span
											>
											{#if isHardwareCodec && isAvailable}
												<span class="ml-auto text-[9px] text-purple-400">GPU</span>
											{:else if isHardwareCodec && isDisabled}
												<span class="text-surface-500 ml-auto text-[9px]">N/A</span>
											{/if}
										</button>
									{/each}
								</div>
							{/if}
						</div>
						{#if item.mp4EncoderUnavailable}
							{#if vp9Available()}
								<button
									onclick={() => handleFormatChange('webm')}
									class="bg-surface-700 text-surface-100 hover:bg-surface-600 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors sm:py-1.5 sm:text-xs"
								>
									Compress as WebM
								</button>
							{/if}
						{:else}
							<button
								onclick={handleRetry}
								class="flex items-center gap-1.5 rounded-lg bg-red-500/20 px-4 py-2.5 text-sm font-medium text-red-400 transition-colors hover:bg-red-500/30 sm:py-1.5 sm:text-xs"
							>
								<RotateCcw class="h-4 w-4 sm:h-3 sm:w-3" />
								Retry
							</button>
						{/if}
					</div>
				{/if}
			</div>
		{:else if item.status === 'completed'}
			<!-- Completed: Format selector + actions -->
			<div class="flex items-center justify-between">
				<div class="flex items-center gap-1.5">
					<span class="text-surface-500 text-xs">{item.format}</span>
					<ArrowRight class="text-surface-600 h-3 w-3" />
					<!-- Format dropdown -->
					<div class="relative" use:clickOutside={() => (showFormatMenu = false)}>
						<button
							onclick={() => (showFormatMenu = !showFormatMenu)}
							class="flex items-center gap-1 rounded bg-gradient-to-r {getCurrentFormatColor()} px-2 py-0.5 text-xs font-bold text-white uppercase transition-all hover:opacity-90"
							title="Re-compress as different format"
						>
							<span class="mr-0.5 hidden text-[9px] font-normal opacity-80 sm:inline">as</span>
							{item.outputFormat.toUpperCase()}
							<ChevronDown class="h-3 w-3" />
						</button>

						{#if showFormatMenu}
							<div
								class="bg-surface-800 absolute bottom-full left-0 z-50 mb-1 min-w-[100px] overflow-hidden rounded-lg shadow-xl ring-1 ring-white/10"
								transition:scale={{ duration: 100, start: 0.95 }}
							>
								{#each availableFormats as format (format.value)}
									{@const isDisabled =
										(format.value === 'av1' && !av1Available()) ||
										(format.value === 'hevc' && !hevcAvailable()) ||
										(format.value === 'webm' && !vp9Available())}
									{@const isHardwareCodec = format.value === 'av1' || format.value === 'hevc'}
									{@const isAvailable =
										(format.value === 'av1' && av1Available()) ||
										(format.value === 'hevc' && hevcAvailable())}
									<button
										onclick={() => !isDisabled && handleFormatChange(format.value)}
										disabled={isDisabled}
										class="flex w-full items-center gap-2 px-3 py-2 text-xs transition-colors {isDisabled
											? 'cursor-not-allowed opacity-40'
											: 'hover:bg-surface-700'} {item.outputFormat === format.value
											? 'bg-surface-700/50'
											: ''}"
										title={isDisabled
											? format.value === 'webm'
												? 'WebM/VP9 not supported in this browser. Try Chrome, or use MP4.'
												: `${format.label} not available on this device`
											: ''}
									>
										<span
											class="h-2 w-2 rounded-full bg-gradient-to-r {format.color} {isDisabled
												? 'opacity-50'
												: ''}"
										></span>
										<span
											class="font-medium {isDisabled
												? 'text-surface-500 line-through'
												: 'text-surface-300'}">{format.label}</span
										>
										{#if isHardwareCodec && isAvailable}
											<span class="ml-auto text-[9px] text-purple-400">GPU</span>
										{:else if isHardwareCodec && isDisabled}
											<span class="text-surface-500 ml-auto text-[9px]">N/A</span>
										{/if}
									</button>
								{/each}
							</div>
						{/if}
					</div>

					{#if item.outputFormat === 'hevc' || item.outputFormat === 'av1'}
						<span
							class="inline-flex items-center gap-0.5 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-medium text-purple-400"
						>
							<Gpu class="h-2.5 w-2.5" />
							GPU
						</span>
					{/if}

					{#if item.compressionDuration}
						<span class="text-surface-500 text-[10px]"
							>{(item.compressionDuration / 1000).toFixed(1)}s</span
						>
					{/if}
				</div>

				<!-- Action buttons -->
				<div class="flex items-center gap-1">
					{#if item.compressedUrl}
						<button
							onclick={() => (showComparison = true)}
							class="text-surface-400 hover:bg-surface-700 hover:text-surface-200 flex h-10 w-10 items-center justify-center rounded-lg transition-all sm:h-7 sm:w-7 sm:rounded"
							title="Compare"
						>
							<SplitSquareHorizontal class="h-4 w-4 sm:h-3.5 sm:w-3.5" />
						</button>
					{/if}
					<button
						onclick={handleDownload}
						aria-label="Download video"
						class="from-accent-start to-accent-end flex h-10 items-center gap-1.5 rounded-lg bg-gradient-to-r px-3 text-sm font-medium text-white transition-all hover:opacity-90 sm:h-7 sm:rounded sm:px-2.5 sm:text-xs"
					>
						<Download class="h-4 w-4 sm:h-3.5 sm:w-3.5" />
					</button>
				</div>
			</div>
		{/if}
	</div>
</div>

<!-- Video Preview Modal -->
{#if showPreview}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
		onclick={() => (showPreview = false)}
		onkeydown={(e) => e.key === 'Escape' && (showPreview = false)}
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		transition:fade={{ duration: 150 }}
	>
		<button
			onclick={() => (showPreview = false)}
			class="absolute top-4 right-4 z-10 rounded-full bg-white/10 p-3 text-white backdrop-blur-sm transition-colors hover:bg-white/20"
			aria-label="Close preview"
		>
			<X class="h-6 w-6" />
		</button>
		<!-- svelte-ignore a11y_media_has_caption -->
		<video
			src={item.compressedUrl || item.originalUrl}
			class="max-h-[85vh] max-w-[95vw] rounded-2xl shadow-2xl"
			controls
			autoplay
			onclick={(e) => e.stopPropagation()}
		></video>
	</div>
{/if}

<!-- Video Comparison Modal -->
{#if showComparison && item.compressedUrl && item.compressedSize}
	<VideoComparison
		originalUrl={item.originalUrl}
		compressedUrl={item.compressedUrl}
		originalSize={item.originalSize}
		compressedSize={item.compressedSize}
		onclose={() => (showComparison = false)}
	/>
{/if}
