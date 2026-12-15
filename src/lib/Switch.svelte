<script lang="ts">
	interface Props {
		checked: boolean;
		label: string;
		hint?: string;
		onChange: (checked: boolean) => void;
	}

	let { checked, label, hint, onChange }: Props = $props();
</script>

<button
	type="button"
	role="switch"
	aria-checked={checked}
	class="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/5"
	onclick={() => onChange(!checked)}
>
	<span class="min-w-0 flex-1">
		<span class="block text-sm text-zinc-100">{label}</span>
		{#if hint}<span class="block text-xs text-zinc-500">{hint}</span>{/if}
	</span>
	<span
		class="relative h-5 w-9 shrink-0 rounded-full transition-colors {checked
			? 'bg-sky-500'
			: 'bg-zinc-700'}"
	>
		<span
			class="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform {checked
				? 'translate-x-4'
				: ''}"
		></span>
	</span>
</button>
