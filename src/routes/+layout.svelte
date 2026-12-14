<script lang="ts">
	import '../app.css';
	import Header from '$lib/Header.svelte';
	import { getFaviconUrl } from '$lib';

	let { children } = $props();
</script>

<svelte:head>
	<title>{__APP_CONFIG__.title}</title>
	<link rel="icon" href={getFaviconUrl()} />
</svelte:head>

<div class="flex min-h-screen flex-col bg-surface-100-800-token">
	<main class="flex-grow">
		{@render children()}
	</main>
</div>
