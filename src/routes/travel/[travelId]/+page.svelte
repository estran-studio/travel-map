<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { pushState, replaceState } from '$app/navigation';
	import type { LngLatBoundsLike } from 'maplibre-gl';
	import TravelMap from '$lib/TravelMap.svelte';
	import Journal from '$lib/Journal.svelte';
	import PhotoLightbox from '$lib/PhotoLightbox.svelte';
	import Sidebar, { type Panel } from '$lib/Sidebar.svelte';
	import OptionsDrawer, { type Layers } from '$lib/OptionsDrawer.svelte';
	import { buildStory, chapterSummaries, loadTravel, travelYears, type Day } from '$lib/travel';
	import type { Travel } from '$lib/types/travel-dataset';

	let travel = $state.raw<Travel | null>(null);
	let year = $state<number | null>(null);
	let error = $state<string | null>(null);

	let hidden = $state.raw<ReadonlySet<string>>(new Set());
	let layers = $state<Layers>({ photos: true, routes: true, focusChapter: true });

	const story = $derived(travel ? buildStory(travel, year, hidden) : null);
	const years = $derived(travel ? travelYears(travel) : []);
	const summaries = $derived(travel ? chapterSummaries(travel) : []);

	// Panels float over the map: wide screens get a side drawer, narrow ones a bottom sheet.
	const RAIL = 56;
	const DRAWER = 400;
	let width = $state(1280);
	let height = $state(800);
	const wide = $derived(width >= 1024);
	let panel = $state<Panel | null>('journal');
	const SHEET = 0.56;
	const inset = $derived(
		wide
			? { left: RAIL + (panel ? DRAWER + 24 : 0), bottom: 0 }
			: { left: 0, bottom: RAIL + (panel ? Math.round(height * SHEET) : 0) }
	);

	let activeDay = $state.raw<Day | null>(null);
	let focus = $state.raw<LngLatBoundsLike>([0, 0, 0, 0]);
	// The open photo lives in the history entry (`page.state`) so Back closes the viewer;
	// `linkedPhoto` covers a page opened straight on a shared `?photo=` link.
	let linkedPhoto = $state<number | null>(null);
	let pushedViewer = false;
	const lightbox = $derived<number | null>(page.state.photo ?? linkedPhoto);
	let hovered = $state<number | null>(null);
	let journal = $state<Journal>();
	let focusTimer: ReturnType<typeof setTimeout>;

	const activeChapter = $derived(
		lightbox !== null
			? story!.photos[lightbox].chapter
			: layers.focusChapter
				? (activeDay?.chapter ?? null)
				: null
	);

	function onActiveDay(day: Day | null) {
		activeDay = day;
		// Let fast scrolling settle before moving the map.
		clearTimeout(focusTimer);
		focusTimer = setTimeout(() => (focus = day?.bounds ?? story!.bounds), 250);
	}

	/** Current URL with the year and photo reflected in the query string. */
	function shareUrl(photo: number | null): string {
		const url = new URL(page.url);
		if (year === null) url.searchParams.delete('year');
		else url.searchParams.set('year', String(year));
		if (photo === null) url.searchParams.delete('photo');
		else url.searchParams.set('photo', String(photo));
		return url.href;
	}

	function openPhoto(index: number) {
		if (lightbox === null) {
			pushState(shareUrl(index), { photo: index });
			pushedViewer = true;
		} else {
			// Browsing inside the viewer must not stack history entries: Back closes it.
			replaceState(shareUrl(index), { photo: index });
		}
	}

	function closeLightbox() {
		const last = lightbox!;
		if (pushedViewer && page.state.photo !== undefined) {
			history.back();
		} else {
			linkedPhoto = null;
			replaceState(shareUrl(null), {});
		}
		pushedViewer = false;
		journal?.reveal(last);
	}

	const STORAGE_KEY = 'travel-map:view';

	/** Chapters of the shown year that would remain visible with this hidden set. */
	const visibleIn = (set: ReadonlySet<string>, forYear: number | null) =>
		summaries.filter((c) => (forYear === null || c.year === forYear) && !set.has(c.id)).length;

	function toggleChapter(id: string) {
		const next = new Set(hidden);
		if (!next.delete(id)) next.add(id);
		// An empty map has nothing to frame: the last visible chapter stays.
		if (visibleIn(next, year) === 0) return;
		resetView(next);
	}

	/** `ids` = show only these chapters of the shown year; `null` = show every chapter. */
	function onlyChapters(ids: string[] | null) {
		const keep = new Set(ids ?? []);
		const inYear = summaries.filter((c) => year === null || c.year === year);
		resetView(ids ? new Set(inYear.filter((c) => !keep.has(c.id)).map((c) => c.id)) : new Set());
	}

	/** Applies a new set of hidden chapters and re-frames the map on what remains. */
	function resetView(nextHidden: ReadonlySet<string>) {
		hidden = nextHidden;
		activeDay = null;
		hovered = null;
		clearTimeout(focusTimer);
		focus = story!.bounds;
	}

	function onYear(next: number | null) {
		year = next;
		// Chapters hidden in another year must not leave this one empty.
		if (visibleIn(hidden, next) === 0) hidden = new Set();
		linkedPhoto = null;
		replaceState(shareUrl(null), {});
		activeDay = null;
		hovered = null;
		clearTimeout(focusTimer);
		focus = story!.bounds;
	}

	/** Remembers the options between visits. */
	function restoreView() {
		try {
			const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
			if (!saved) return;
			layers = { ...layers, ...saved.layers };
			const known = new Set(summaries.map((c) => c.id));
			const ids: string[] = (saved.hidden ?? []).filter((id: string) => known.has(id));
			if (ids.length < known.size) hidden = new Set(ids);
		} catch {
			// Unreadable storage: start from the defaults.
		}
	}

	$effect(() => {
		if (!travel) return;
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ layers, hidden: [...hidden] }));
	});

	onMount(async () => {
		try {
			travel = await loadTravel(page.params.travelId!);
			restoreView();
			const wanted = Number(page.url.searchParams.get('year'));
			if (years.includes(wanted)) year = wanted;
			const photo = page.url.searchParams.get('photo');
			if (photo !== null && story!.photos[Number(photo)]) linkedPhoto = Number(photo);
			if (!wide) panel = 'journal';
			focus = story!.bounds;
		} catch (err) {
			console.error('Error loading travel data:', err);
			error = err instanceof Error ? err.message : 'Failed to load travel data';
		}
	});
</script>

<svelte:head>
	{#if story?.travel.name}<title>{story.travel.name} · {__APP_CONFIG__.title}</title>{/if}
</svelte:head>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} />

<div class="relative h-dvh w-full overflow-hidden bg-[#101114] text-zinc-200">
	{#if error}
		<p class="m-auto px-6 pt-[40dvh] text-center text-sm text-red-300">{error}</p>
	{:else if !story}
		<div
			class="absolute top-1/2 left-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-2 border-white/10 border-t-white/60"
			aria-label="Loading"
		></div>
	{:else}
		<div class="absolute inset-0">
			<TravelMap
				{story}
				{focus}
				{activeChapter}
				highlight={lightbox ?? hovered}
				showPhotos={layers.photos}
				showRoutes={layers.routes}
				{inset}
				onOpenPhoto={openPhoto}
			/>
		</div>

		<Sidebar
			{panel}
			onPanel={(next) => (panel = next)}
			onRecenter={() => (focus = [...(story!.bounds as [number[], number[]])] as LngLatBoundsLike)}
		/>

		<!-- Both panels stay mounted (the journal keeps its scroll position); one is shown. -->
		{#each ['journal', 'options'] as const as id (id)}
			<aside
				inert={panel !== id}
				aria-label={id === 'journal' ? 'Journal' : 'Options'}
				class="absolute z-20 overflow-hidden bg-[#101114]/95 shadow-2xl ring-1 ring-white/10 backdrop-blur transition duration-200 max-lg:inset-x-0 max-lg:bottom-14 max-lg:h-[56dvh] max-lg:rounded-t-2xl lg:top-3 lg:bottom-3 lg:left-[68px] lg:w-[400px] lg:rounded-2xl {panel ===
				id
					? 'opacity-100'
					: 'pointer-events-none opacity-0 max-lg:translate-y-6 lg:-translate-x-4'}"
			>
				<button
					type="button"
					class="absolute top-3 right-3 z-20 rounded-full bg-black/30 p-1.5 text-zinc-300 transition-colors hover:bg-white/15 hover:text-white"
					aria-label="Close panel"
					onclick={() => (panel = null)}
				>
					<svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
						<path stroke-linecap="round" d="M6 18 18 6M6 6l12 12" />
					</svg>
				</button>
				{#if id === 'journal'}
					{#key story}
						<Journal
							bind:this={journal}
							{story}
							{year}
							{activeDay}
							{onActiveDay}
							onOpenPhoto={openPhoto}
							onHoverPhoto={(i) => (hovered = i)}
						/>
					{/key}
				{:else}
					<OptionsDrawer
						{years}
						{year}
						{onYear}
						{layers}
						onLayers={(next) => (layers = next)}
						chapters={summaries}
						{hidden}
						onToggleChapter={toggleChapter}
						onOnlyChapters={onlyChapters}
					/>
				{/if}
			</aside>
		{/each}
	{/if}
</div>

{#if story && lightbox !== null}
	<PhotoLightbox
		{story}
		index={lightbox}
		onNavigate={openPhoto}
		onClose={closeLightbox}
	/>
{/if}
