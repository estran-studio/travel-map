<script lang="ts">
	import Switch from './Switch.svelte';
	import type { ChapterSummary } from './travel';

	export interface Layers {
		/** Photo markers on the map. */
		photos: boolean;
		/** Route lines on the map. */
		routes: boolean;
		/** Fade the routes of chapters other than the one being read. */
		focusChapter: boolean;
	}

	interface Props {
		years: number[];
		year: number | null;
		onYear: (year: number | null) => void;
		layers: Layers;
		onLayers: (layers: Layers) => void;
		chapters: ChapterSummary[];
		hidden: ReadonlySet<string>;
		onToggleChapter: (id: string) => void;
		onOnlyChapters: (ids: string[] | null) => void;
	}

	let {
		years,
		year,
		onYear,
		layers,
		onLayers,
		chapters,
		hidden,
		onToggleChapter,
		onOnlyChapters
	}: Props = $props();

	const inYear = $derived(chapters.filter((c) => year === null || c.year === year));
	const visibleCount = $derived(inYear.filter((c) => !hidden.has(c.id)).length);
</script>

<div class="h-full overflow-y-auto overscroll-contain px-4 pt-6 pb-10">
	<h2 class="px-2 text-xl font-semibold tracking-tight text-zinc-50">Options</h2>

	{#if years.length > 1}
		<section class="mt-6">
			<h3 class="px-2 pb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">Year</h3>
			<div class="flex flex-wrap gap-1.5 px-2" role="group" aria-label="Year">
				{#each [null, ...years] as option (option)}
					<button
						type="button"
						class="rounded-full border px-3 py-1 text-xs font-medium tabular-nums transition-colors {year ===
						option
							? 'border-white/80 bg-white text-zinc-900'
							: 'border-white/10 text-zinc-400 hover:border-white/30 hover:text-zinc-100'}"
						aria-pressed={year === option}
						onclick={() => onYear(option)}
					>
						{option ?? 'All'}
					</button>
				{/each}
			</div>
		</section>
	{/if}

	<section class="mt-6">
		<h3 class="px-2 pb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Map</h3>
		<Switch
			label="Photos"
			hint="Thumbnails and photo groups"
			checked={layers.photos}
			onChange={(photos) => onLayers({ ...layers, photos })}
		/>
		<Switch
			label="Routes"
			hint="The road taken"
			checked={layers.routes}
			onChange={(routes) => onLayers({ ...layers, routes })}
		/>
		<Switch
			label="Highlight current chapter"
			hint="Fade the other routes while reading"
			checked={layers.focusChapter}
			onChange={(focusChapter) => onLayers({ ...layers, focusChapter })}
		/>
	</section>

	<section class="mt-6">
		<div class="flex items-center justify-between px-2 pb-1">
			<h3 class="text-xs font-medium tracking-wide text-zinc-500 uppercase">
				Chapters
				<span class="ml-1 text-zinc-600 normal-case">{visibleCount}/{inYear.length}</span>
			</h3>
			<button
				type="button"
				class="text-xs text-sky-400 hover:text-sky-300 disabled:text-zinc-600"
				disabled={visibleCount === inYear.length}
				onclick={() => onOnlyChapters(null)}
			>
				Show all
			</button>
		</div>
		<ul>
			{#each inYear as chapter (chapter.id)}
				{@const shown = !hidden.has(chapter.id)}
				<li class="group flex items-center rounded-lg transition-colors hover:bg-white/5">
					<button
						type="button"
						role="checkbox"
						aria-checked={shown}
						disabled={shown && visibleCount === 1}
						class="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left disabled:opacity-60"
						onclick={() => onToggleChapter(chapter.id)}
					>
						<span
							class="flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 transition-colors"
							style:border-color={chapter.color}
							style:background={shown ? chapter.color : 'transparent'}
						>
							{#if shown}
								<svg class="h-2.5 w-2.5 text-white" fill="none" stroke="currentColor" stroke-width="4" viewBox="0 0 24 24">
									<path stroke-linecap="round" stroke-linejoin="round" d="m5 12 5 5 9-10" />
								</svg>
							{/if}
						</span>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm {shown ? 'text-zinc-100' : 'text-zinc-500'}">
								{chapter.name}
							</span>
							<span class="block text-xs text-zinc-600">{chapter.year} · {chapter.photoCount} photos</span>
						</span>
					</button>
					<button
						type="button"
						class="mr-1 rounded-md px-2 py-1 text-xs text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-zinc-100 focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100"
						onclick={() => onOnlyChapters([chapter.id])}
					>
						Only
					</button>
				</li>
			{/each}
		</ul>
	</section>
</div>
