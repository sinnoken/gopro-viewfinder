<script lang="ts">
  import type { LogEntry } from '../../fleet/fleet';
  import { formatTime } from '../../lib/format';
  import { t } from '../i18n.svelte';
  import Icon from './Icon.svelte';

  let { entries, onclear }: { entries: readonly LogEntry[]; onclear: () => void } = $props();
  // Two panels can exist at once (side column and dialog), so the heading id must be unique.
  const titleId = $props.id();
</script>

<section class="log" aria-labelledby={titleId}>
  <header>
    <h2 id={titleId}>{t('log.title')}</h2>
    <button class="btn" type="button" onclick={onclear} disabled={entries.length === 0}>
      <Icon name="trash" size={18} />{t('log.clear')}
    </button>
  </header>

  {#if entries.length === 0}
    <p class="empty">{t('log.empty')}</p>
  {:else}
    <!-- Focusable so keyboard users can scroll the list. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <ol tabindex="0" aria-labelledby={titleId}>
      {#each entries as entry (entry.seq)}
        <li class={entry.level} data-testid="log-entry">
          <time class="num" datetime={new Date(entry.at).toISOString()}>{formatTime(entry.at)}</time>
          <span class="mark" aria-hidden="true">{entry.level === 'error' ? '✕' : entry.level === 'warn' ? '!' : ''}</span>
          <p>
            {#if entry.level !== 'info'}<span class="visually-hidden">{t(`log.level.${entry.level}`)}: </span>{/if}
            {#if entry.letter}<b class="who"><span class="num">{entry.letter}</span> {entry.cameraName}</b>{' '}{/if}{t(entry.key, entry.params)}
            {#if entry.detail}<small>{entry.detail}</small>{/if}
          </p>
        </li>
      {/each}
    </ol>
  {/if}
</section>

<style>
  .log {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    align-content: start;
    gap: var(--s-3);
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-3);
  }
  h2 {
    font-size: 1.0625rem;
  }
  .empty {
    align-self: start;
    color: var(--ink-2);
    font-size: 0.9375rem;
    max-width: 34ch;
  }
  ol {
    display: grid;
    align-content: start;
    overflow-y: auto;
    max-height: var(--log-max, 50dvh);
    border-top: 1.5px solid var(--ink);
  }
  li {
    display: grid;
    grid-template-columns: 4.6rem 1rem 1fr;
    gap: var(--s-1);
    padding: var(--s-2) 0;
    border-bottom: 1px solid var(--rule);
    font-size: 0.875rem;
    align-items: baseline;
  }
  time {
    font-size: 1rem;
    color: var(--ink-2);
  }
  .mark {
    font-weight: 800;
    text-align: center;
  }
  li.error .mark,
  li.error p {
    color: var(--rec-ink);
  }
  li.warn .mark {
    color: var(--warn-ink);
  }
  li.error p {
    font-weight: 600;
  }
  .who {
    color: var(--ink);
    font-weight: 700;
  }
  .who .num {
    font-size: 1.05em;
  }
  p {
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    font-size: 0.75rem;
    font-weight: 400;
    color: var(--ink-2);
  }
</style>
