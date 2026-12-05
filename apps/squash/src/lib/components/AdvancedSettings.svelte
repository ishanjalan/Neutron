<script lang="ts">
	import {
		videos,
		QUALITY_PRESETS,
		RESOLUTION_OPTIONS,
		FRAME_RATE_OPTIONS,
		AUDIO_BITRATE_OPTIONS,
		SIZE_PRESETS,
		type OutputFormat,
		type Resolution,
		type MaxFrameRate,
		type AudioCodec,
	} from '#lib/stores/videos.svelte.ts';
	import {
		reprocessAllVideos,
		processVideos,
		initWebCodecs,
		usesLosslessTrim,
	} from '#lib/utils/compress.ts';
	import { getRecommendedCodecs, type WebCodecsCapabilities } from '#lib/utils/webcodecs.ts';
	import { Settings2, RefreshCw, ChevronDown, ChevronUp, Volume2, Info, Play } from 'lucide-svelte';
	import { slide } from 'svelte/transition';
	import { onMount } from 'svelte';
	import { Tooltip, QualitySlider, type QualityEstimate } from '@neutron/ui';
	import { estimates } from '#lib/stores/estimates.svelte.ts';
	import { estimateKey, QUALITY_KEYS } from '#lib/utils/estimate.ts';
	import { clickOutside } from '@neutron/utils';

	let supportedVideoCodecs = $state<WebCodecsCapabilities['supportedVideoCodecs'] | null>(null);

	onMount(async () => {
		const capabilities = await initWebCodecs();
		supportedVideoCodecs = capabilities.supportedVideoCodecs;
	});

	function formatUnavailable(format: OutputFormat): boolean {
		return supportedVideoCodecs?.includes(getRecommendedCodecs(format).video) === false;
	}

	const formats: {
		value: OutputFormat;
		label: string;
		desc: string;
		requiresHardware?: boolean;
	}[] = [
		{ value: 'mp4', label: 'MP4', desc: 'H.264 • Universal compatibility' },
		{ value: 'webm', label: 'WebM', desc: 'VP9 • Modern browsers' },
		{ value: 'hevc', label: 'HEVC', desc: 'H.265 • Better compression', requiresHardware: true },
		{ value: 'av1', label: 'AV1', desc: 'Best compression • Newest', requiresHardware: true },
	];

	const audioCodecs: { value: AudioCodec; label: string; desc: string }[] = [
		{ value: 'aac', label: 'Auto', desc: 'Re-encode' },
		{ value: 'copy', label: 'Keep Original', desc: 'No re-encode' },
		{ value: 'none', label: 'Remove', desc: 'No audio' },
	];

	// Older saved settings may hold opus/mp3, which are now handled as Auto
	const isAutoAudio = (codec: AudioCodec) => codec !== 'copy' && codec !== 'none';

	const qualityStops = QUALITY_KEYS.map((key) => ({
		key,
		label: QUALITY_PRESETS[key].label,
		hint: QUALITY_PRESETS[key].desc,
	}));

	const sizePresets = Object.entries(SIZE_PRESETS).map(([key, value]) => ({
		key,
		...value,
	}));

	let isExpanded = $state(false);
	let isProcessing = $state(false);
	let targetSizeInput = $state('');
	let showSizePresets = $state(false);

	const pendingVideos = $derived(videos.items.filter((i) => i.status === 'pending'));
	const hasPendingVideos = $derived(pendingVideos.length > 0);
	const completedVideos = $derived(videos.items.filter((i) => i.status === 'completed'));
	const isAnyProcessing = $derived(videos.items.some((i) => i.status === 'processing'));
	const hasTargetSize = $derived(videos.settings.targetSizeMB !== undefined);
	const selectedFormatUnavailable = $derived(formatUnavailable(videos.settings.outputFormat));
	const selectedFormatLabel = $derived(
		formats.find((format) => format.value === videos.settings.outputFormat)?.label
	);
	const checkingFormats = $derived(supportedVideoCodecs === null);
	const cannotCompress = $derived(
		pendingVideos.every(
			(item) => !usesLosslessTrim(item) && (checkingFormats || formatUnavailable(item.outputFormat))
		)
	);
	const cannotRecompress = $derived(
		(checkingFormats || selectedFormatUnavailable) &&
			completedVideos.every((item) => !usesLosslessTrim(item))
	);

	// The slider's size predictions are about one video: the first waiting one, else the first.
	const sliderItem = $derived(
		pendingVideos[0] ?? videos.items.find((i) => i.status === 'completed') ?? videos.items[0]
	);
	const canEstimate = $derived(
		!!sliderItem &&
			!hasTargetSize &&
			!isAnyProcessing &&
			!sliderItem.losslessTrim &&
			!checkingFormats &&
			!formatUnavailable(sliderItem.outputFormat)
	);

	$effect(() => {
		const item = sliderItem;
		const settings = videos.settings;
		if (item && canEstimate) estimates.ensure(item, settings);
		else if (isAnyProcessing) estimates.stop();
	});

	const estimating = $derived(
		canEstimate &&
			(!estimates.current ||
				(estimates.current.status === 'running' &&
					estimates.current.key === estimateKey(sliderItem, videos.settings) &&
					estimates.current.bytes?.[videos.settings.quality] === undefined))
	);

	// Scale the sampled video's result to everything waiting, so a batch shows a total
	const sliderEstimates = $derived.by((): Record<string, QualityEstimate | undefined> => {
		const current = estimates.current;
		if (!canEstimate || !current?.bytes || current.status === 'failed') return {};
		if (current.key !== estimateKey(sliderItem, videos.settings)) return {};
		const scope = pendingVideos.length > 0 ? pendingVideos : [sliderItem];
		const totalOriginal = scope.reduce((sum, v) => sum + v.originalSize, 0);
		const out: Record<string, QualityEstimate> = {};
		for (const key of QUALITY_KEYS) {
			const bytes = current.bytes[key];
			if (bytes === undefined) continue;
			const ratio = bytes / sliderItem.originalSize;
			out[key] = {
				bytes: Math.round(ratio * totalOriginal),
				savedPercent: Math.round((1 - ratio) * 100),
			};
		}
		return out;
	});
	const estimateScope = $derived(
		pendingVideos.length > 1 ? `for all ${pendingVideos.length} videos` : undefined
	);

	// Initialize target size input when it changes
	$effect(() => {
		if (videos.settings.targetSizeMB !== undefined) {
			targetSizeInput = videos.settings.targetSizeMB.toString();
		}
	});

	function handlePresetClick(key: keyof typeof QUALITY_PRESETS) {
		// Clear target size when selecting a quality preset
		videos.updateSettings({ quality: key, targetSizeMB: undefined });
		targetSizeInput = '';
		showSizePresets = false;
	}

	function handleFormatChange(format: OutputFormat) {
		videos.updateSettings({ outputFormat: format });
	}

	function handleTargetSizeChange() {
		const value = parseFloat(targetSizeInput);
		if (!isNaN(value) && value > 0) {
			videos.updateSettings({ targetSizeMB: value });
		} else {
			videos.updateSettings({ targetSizeMB: undefined });
		}
	}

	function handleSizePresetClick(sizeMB: number) {
		videos.updateSettings({ targetSizeMB: sizeMB });
		targetSizeInput = sizeMB.toString();
		showSizePresets = false;
	}

	function clearTargetSize() {
		videos.updateSettings({ targetSizeMB: undefined });
		targetSizeInput = '';
	}

	function handleFrameRateChange(maxFrameRate: MaxFrameRate) {
		videos.updateSettings({ maxFrameRate });
	}

	function handleResolutionChange(resolution: Resolution) {
		videos.updateSettings({ resolution });
	}

	function handleAudioCodecChange(codec: AudioCodec) {
		videos.updateSettings({ audioCodec: codec });
	}

	function handleAudioBitrateChange(bitrate: (typeof AUDIO_BITRATE_OPTIONS)[number]['value']) {
		videos.updateSettings({ audioBitrate: bitrate });
	}

	async function handleCompressAll() {
		if (hasPendingVideos) {
			isProcessing = true;
			await processVideos(pendingVideos.map((i) => i.id));
			isProcessing = false;
		}
	}

	async function handleRecompressAll() {
		isProcessing = true;
		await reprocessAllVideos();
		isProcessing = false;
	}
</script>

<div class="glass relative mb-6 rounded-2xl sm:mb-8" class:z-30={showSizePresets}>
	<!-- Main settings row -->
	<div class="p-4 sm:p-6">
		<div class="flex flex-wrap items-center gap-3 sm:gap-4">
			<!-- Quality: one slider from smallest file to best picture, with predicted sizes -->
			<QualitySlider
				stops={qualityStops}
				value={videos.settings.quality}
				onchange={(key) => handlePresetClick(key as keyof typeof QUALITY_PRESETS)}
				estimates={sliderEstimates}
				{estimateScope}
				{estimating}
				disabled={hasTargetSize}
				disabledNote="Using the target size"
			/>

			<!-- Resolution sits beside quality: it is the other thing that decides file size -->
			<label class="flex flex-col gap-1.5">
				<span class="text-surface-500 text-[10px] tracking-wider uppercase">Resolution</span>
				<select
					value={videos.settings.resolution}
					onchange={(e) => handleResolutionChange(e.currentTarget.value as Resolution)}
					class="bg-surface-800/50 text-surface-200 focus-visible:ring-accent-start rounded-lg px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
					title={hasTargetSize
						? 'With a target size, “Original” lets Squash lower the resolution automatically when the file wouldn’t otherwise look good at that size.'
						: 'Lowering the resolution shrinks the file a lot. 1080p is plenty for most uses.'}
				>
					{#each RESOLUTION_OPTIONS as option (option.value)}
						<option value={option.value}>
							{option.label}{option.pixels ? ` · ${option.pixels}` : ''}
						</option>
					{/each}
				</select>
			</label>

			<!-- OR divider -->
			<div class="text-surface-600 hidden items-center gap-2 self-center sm:flex">
				<div class="bg-surface-700 h-8 w-px"></div>
				<span class="text-xs font-medium">or</span>
				<div class="bg-surface-700 h-8 w-px"></div>
			</div>

			<!-- Target Size - Compact dropdown style -->
			<div class="flex flex-col gap-1.5">
				<span class="text-surface-500 hidden text-[10px] tracking-wider uppercase sm:block"
					>Target Size</span
				>
				<div class="relative" use:clickOutside={() => (showSizePresets = false)}>
					<button
						onclick={() => (showSizePresets = !showSizePresets)}
						class="flex items-center gap-1.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-all sm:py-1.5 {hasTargetSize
							? 'bg-accent-start shadow-accent-start/30 text-white shadow-md'
							: 'text-surface-400 hover:text-surface-200 hover:bg-surface-700/50'}"
					>
						{hasTargetSize ? `${videos.settings.targetSizeMB} MB` : 'Select...'}
						<ChevronDown class="h-3.5 w-3.5" />
					</button>

					{#if showSizePresets}
						<div
							class="bg-surface-800 absolute top-full left-0 z-50 mt-2 w-48 overflow-hidden rounded-xl shadow-xl ring-1 ring-white/10"
							transition:slide={{ duration: 150 }}
						>
							<!-- Custom input -->
							<div class="border-surface-700/50 border-b p-3">
								<div class="flex items-center gap-2">
									<input
										type="text"
										class="bg-surface-700 border-surface-600 text-surface-200 placeholder-surface-500 focus:ring-accent-start focus:border-accent-start flex-1 rounded-lg border px-3 py-1.5 text-sm focus:ring-1 focus:outline-none"
										placeholder="Custom MB"
										bind:value={targetSizeInput}
										onkeydown={(e) => {
											if (e.key === 'Enter') {
												handleTargetSizeChange();
												showSizePresets = false;
											}
										}}
									/>
									<button
										onclick={() => {
											handleTargetSizeChange();
											showSizePresets = false;
										}}
										class="bg-accent-start hover:bg-accent-start/80 rounded-lg px-2 py-1.5 text-xs font-medium text-white"
									>
										Set
									</button>
								</div>
							</div>
							<!-- Presets -->
							<div class="p-1.5">
								{#each sizePresets as preset (preset.key)}
									<button
										onclick={() => handleSizePresetClick(preset.sizeMB)}
										class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-all {videos
											.settings.targetSizeMB === preset.sizeMB
											? 'bg-accent-start/20 text-accent-start'
											: 'text-surface-300 hover:bg-surface-700'}"
									>
										<span class="text-base">{preset.icon}</span>
										<span class="flex-1 text-left">{preset.label}</span>
										<span class="text-surface-500 text-xs">{preset.sizeMB} MB</span>
									</button>
								{/each}
							</div>
							{#if hasTargetSize}
								<div class="border-surface-700/50 border-t p-2">
									<button
										onclick={clearTargetSize}
										class="text-surface-500 hover:text-surface-300 w-full px-3 py-1.5 text-xs transition-colors"
									>
										Clear target size
									</button>
								</div>
							{/if}
						</div>
					{/if}
				</div>
			</div>

			<!-- Active mode indicator -->
			{#if hasTargetSize}
				<p class="text-accent-start hidden self-center text-xs sm:block">
					→ Compressing to {videos.settings.targetSizeMB} MB
				</p>
			{/if}

			<!-- Subtle divider -->
			<div class="bg-surface-700/50 hidden h-5 w-px sm:block"></div>

			<!-- Output Format - Inline -->
			<div
				class="flex gap-1"
				role="group"
				aria-label="Output format"
				aria-describedby={selectedFormatUnavailable ? 'output-format-availability' : undefined}
			>
				{#each formats as format (format.value)}
					{@const unavailable = formatUnavailable(format.value)}
					{@const isDisabled = unavailable || checkingFormats}
					<button
						onclick={() => handleFormatChange(format.value)}
						disabled={isDisabled}
						aria-pressed={videos.settings.outputFormat === format.value}
						class="relative rounded-lg px-3 py-2.5 text-sm font-medium transition-all sm:py-1.5 {isDisabled
							? 'text-surface-500 cursor-not-allowed'
							: videos.settings.outputFormat === format.value
								? 'bg-accent-start shadow-accent-start/30 text-black shadow-md'
								: 'text-surface-400 hover:text-surface-200 hover:bg-surface-700/50'}"
						title={unavailable
							? `${format.label} encoding is unavailable in this browser`
							: format.desc}
					>
						{format.label}
						{#if format.requiresHardware && !isDisabled}
							<span
								class="absolute -top-1.5 -right-1.5 rounded bg-purple-500 px-1 py-0.5 text-[9px] font-bold text-white"
							>
								GPU
							</span>
						{:else if unavailable}
							<span
								class="bg-surface-600 text-surface-400 absolute -top-1.5 -right-1.5 rounded px-1 py-0.5 text-[9px] font-bold"
							>
								N/A
							</span>
						{/if}
					</button>
				{/each}
			</div>

			<!-- Spacer -->
			<div class="flex-1"></div>

			<!-- Advanced toggle -->
			<button
				onclick={() => (isExpanded = !isExpanded)}
				class="text-surface-400 hover:text-surface-200 flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium transition-colors sm:py-1.5"
			>
				<Settings2 class="h-4 w-4" />
				<span class="hidden sm:inline">Advanced</span>
				{#if isExpanded}
					<ChevronUp class="h-3.5 w-3.5" />
				{:else}
					<ChevronDown class="h-3.5 w-3.5" />
				{/if}
			</button>

			<!-- Compress / Re-compress Button -->
			{#if hasPendingVideos}
				<button
					onclick={handleCompressAll}
					disabled={isProcessing || isAnyProcessing || cannotCompress}
					class="from-accent-start to-accent-end shadow-accent-start/30 hover:shadow-accent-start/40 flex items-center gap-2 rounded-xl bg-gradient-to-r px-5 py-3 text-sm font-semibold text-white shadow-lg transition-all hover:scale-105 hover:shadow-xl disabled:opacity-50 disabled:hover:scale-100 sm:py-2"
				>
					{#if isProcessing || isAnyProcessing}
						<RefreshCw class="h-4 w-4 animate-spin" />
						<span>Compressing...</span>
					{:else}
						<Play class="h-4 w-4" />
						<span>Compress ({pendingVideos.length})</span>
					{/if}
				</button>
			{:else if completedVideos.length > 0}
				<button
					onclick={handleRecompressAll}
					disabled={isProcessing || isAnyProcessing || cannotRecompress}
					class="bg-surface-700 text-surface-300 hover:bg-surface-600 flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all disabled:opacity-50 sm:py-2"
				>
					<RefreshCw class="h-4 w-4 {isProcessing || isAnyProcessing ? 'animate-spin' : ''}" />
					<span class="hidden sm:inline"
						>{isProcessing || isAnyProcessing ? 'Working...' : 'Re-compress'}</span
					>
				</button>
			{/if}
		</div>
		{#if checkingFormats}
			<p class="text-surface-300 mt-3 text-sm" role="status">Checking output formats…</p>
		{:else if selectedFormatUnavailable}
			<p id="output-format-availability" class="text-surface-300 mt-3 text-sm" role="status">
				This browser can’t create {selectedFormatLabel} videos.
				{#if !formatUnavailable('webm')}
					Choose WebM to compress here.
				{:else if supportedVideoCodecs?.length}
					Choose an available format to compress here.
				{:else}
					Try compressing in another browser or on another device.
				{/if}
			</p>
		{/if}
	</div>

	<!-- Advanced settings panel -->
	{#if isExpanded}
		<div
			class="border-surface-700/50 bg-surface-900/50 rounded-b-2xl border-t p-4 sm:p-6"
			transition:slide={{ duration: 200 }}
		>
			<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
				<!-- Resolution -->
				<div>
					<!-- Frame rate: only ever lowers the source rate -->
					<div>
						<div class="mb-2 flex items-center gap-2">
							<span class="text-surface-300 text-sm font-medium">Frame rate</span>
							<Tooltip
								content="Cap the frame rate to shrink the file — 30 fps looks smooth for most videos, and 60 fps footage roughly halves in size. It never raises the rate. With a target size, 60 fps sources are capped at 30 automatically."
							/>
						</div>
						<div class="flex flex-wrap gap-1.5" role="group" aria-label="Frame rate">
							{#each FRAME_RATE_OPTIONS as option (option.value)}
								<button
									onclick={() => handleFrameRateChange(option.value)}
									aria-pressed={videos.settings.maxFrameRate === option.value}
									class="rounded-lg px-3 py-1.5 text-sm transition-all {videos.settings
										.maxFrameRate === option.value
										? 'bg-accent-start/20 text-accent-start ring-accent-start/50 ring-1'
										: 'text-surface-400 hover:text-surface-200 hover:bg-surface-700/50'}"
								>
									{option.label}
								</button>
							{/each}
						</div>
					</div>
				</div>

				<!-- Audio -->
				<div>
					<div class="mb-3 flex items-center gap-2">
						<Volume2 class="text-surface-400 h-4 w-4" />
						<span class="text-surface-300 text-sm font-medium">Audio</span>
						<Tooltip
							content="Auto re-encodes audio in the best format for your output (AAC for MP4, Opus for WebM). Keep Original skips re-encoding. Remove drops the audio track entirely — handy for screen recordings and for squeezing into a size limit."
						/>
					</div>
					<div class="grid grid-cols-2 gap-1.5">
						{#each audioCodecs as codec (codec.value)}
							<button
								onclick={() => handleAudioCodecChange(codec.value)}
								class="rounded-lg px-3 py-2 text-left text-sm transition-all {(
									codec.value === 'aac'
										? isAutoAudio(videos.settings.audioCodec)
										: videos.settings.audioCodec === codec.value
								)
									? 'bg-accent-start/20 text-accent-start ring-accent-start/50 ring-1'
									: 'text-surface-400 hover:text-surface-200 hover:bg-surface-700/50'}"
							>
								<div class="font-medium">{codec.label}</div>
								<div class="text-xs opacity-70">{codec.desc}</div>
							</button>
						{/each}
					</div>

					<!-- Audio Bitrate -->
					{#if isAutoAudio(videos.settings.audioCodec)}
						<div class="mt-3">
							<span class="text-surface-500 mb-2 block text-xs">Bitrate</span>
							<div class="flex gap-1">
								{#each AUDIO_BITRATE_OPTIONS as option (option.value)}
									<button
										onclick={() => handleAudioBitrateChange(option.value)}
										class="flex-1 rounded px-2 py-1.5 text-xs transition-all {videos.settings
											.audioBitrate === option.value
											? 'bg-accent-start text-white'
											: 'text-surface-400 hover:text-surface-200 hover:bg-surface-700/50'}"
										title={option.desc}
									>
										{option.label}
									</button>
								{/each}
							</div>
						</div>
					{/if}
				</div>

				<!-- Options -->
				<div>
					<div class="mb-3 flex items-center gap-2">
						<Settings2 class="text-surface-400 h-4 w-4" />
						<span class="text-surface-300 text-sm font-medium">Options</span>
					</div>
					<div class="space-y-3">
						<!-- Remove Location Data -->
						<label class="group flex cursor-pointer items-center gap-3">
							<input
								type="checkbox"
								checked={videos.settings.stripMetadata}
								onchange={(e) => videos.updateSettings({ stripMetadata: e.currentTarget.checked })}
								class="bg-surface-700 border-surface-600 text-accent-start focus:ring-accent-start focus:ring-offset-surface-900 h-5 w-5 rounded"
							/>
							<div>
								<div
									class="text-surface-300 group-hover:text-surface-100 text-sm font-medium transition-colors"
								>
									Remove Location Data
								</div>
								<div class="text-surface-500 text-xs">Strip GPS, camera info, and metadata</div>
							</div>
						</label>
					</div>

					<!-- Info box -->
					<div class="bg-surface-800/50 border-surface-700/50 mt-4 rounded-lg border p-3">
						<div class="flex items-start gap-2">
							<Info class="text-surface-400 mt-0.5 h-4 w-4 flex-shrink-0" />
							<p class="text-surface-500 text-xs">
								{#if videos.settings.outputFormat === 'av1'}
									AV1 offers 30-50% better compression than H.264. Requires modern hardware with AV1
									encoder.
								{:else if videos.settings.outputFormat === 'hevc'}
									HEVC/H.265 offers ~40% better compression than H.264. Wide hardware support on
									modern devices.
								{:else if videos.settings.outputFormat === 'webm'}
									VP9 provides excellent compression for web delivery with wide browser support.
								{:else}
									H.264/MP4 is the most compatible format, playable on virtually all devices.
								{/if}
							</p>
						</div>
					</div>
				</div>
			</div>
		</div>
	{/if}
</div>
