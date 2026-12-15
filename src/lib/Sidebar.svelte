<script lang="ts">
	export type Panel = 'journal' | 'options';

	interface Props {
		panel: Panel | null;
		onPanel: (panel: Panel | null) => void;
		onRecenter: () => void;
	}

	let { panel, onPanel, onRecenter }: Props = $props();

	const items: { id: Panel; label: string; icon: string }[] = [
		{
			id: 'journal',
			label: 'Journal',
			icon: 'M4 5h16M4 12h16M4 19h10'
		},
		{
			id: 'options',
			label: 'Options',
			icon: 'M4 7h9m4 0h3M4 17h3m4 0h9M13 4v6m-6 4v6'
		}
	];
</script>

<!-- A slim rail on large screens, a tab bar under the map on small ones. -->
<nav
	class="absolute z-30 flex items-center justify-around border-white/10 bg-[#101114]/95 backdrop-blur max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-14 max-lg:border-t lg:inset-y-0 lg:left-0 lg:w-14 lg:flex-col lg:justify-start lg:gap-2 lg:border-r lg:py-3"
	aria-label="Panels"
>
	{#each items as item (item.id)}
		<button
			type="button"
			class="flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-xl transition-colors max-lg:w-20 {panel ===
			item.id
				? 'bg-white/12 text-white'
				: 'text-zinc-400 hover:bg-white/6 hover:text-zinc-100'}"
			aria-pressed={panel === item.id}
			aria-label={item.label}
			title={item.label}
			onclick={() => onPanel(panel === item.id ? null : item.id)}
		>
			<svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" d={item.icon} />
			</svg>
			<span class="text-[10px] leading-none lg:hidden">{item.label}</span>
		</button>
	{/each}

	<button
		type="button"
		class="flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-xl text-zinc-400 transition-colors hover:bg-white/6 hover:text-zinc-100 max-lg:w-20 lg:mt-auto"
		aria-label="Show the whole trip"
		title="Show the whole trip"
		onclick={onRecenter}
	>
		<svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				d="M4 9V4h5M20 9V4h-5M4 15v5h5m11-5v5h-5"
			/>
		</svg>
		<span class="text-[10px] leading-none lg:hidden">Fit</span>
	</button>
</nav>
