<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    open,
    onclose,
    label,
    children,
  }: { open: boolean; onclose: () => void; label: string; children: Snippet } = $props();

  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  aria-label={label}
  onclose={() => open && onclose()}
  onclick={(event) => {
    // A click on the backdrop lands on the dialog element itself.
    if (event.target === dialog) onclose();
  }}
>
  {#if open}
    <div class="body">{@render children()}</div>
  {/if}
</dialog>

<style>
  .body {
    padding: var(--s-4);
    display: grid;
    gap: var(--s-4);
  }
</style>
