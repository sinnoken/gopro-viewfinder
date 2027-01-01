<script lang="ts">
  import type { GroupResult } from '../../fleet/fleet';
  import { actionKey } from '../../fleet/fleet';
  import type { App } from '../app-state.svelte';
  import type { Key } from '../dict';
  import { t } from '../i18n.svelte';
  import Icon from './Icon.svelte';

  let { app, onpreset, onsleep }: { app: App; onpreset: () => void; onsleep: () => void } = $props();

  const idle = $derived(app.readyCount === 0);
  const busy = $derived(app.groupBusy !== null);
  const group = $derived(app.lastGroup);

  const bad = $derived(group ? group.results.filter((r) => r.outcome !== 'ok') : []);
  const summaryKey = (g: GroupResult): Key => actionKey(g.action).replace('action.', 'summary.') as Key;
</script>

<section class="deck" aria-labelledby="deck-title">
  <h2 id="deck-title" class="visually-hidden">{t('deck.title')}</h2>

  <div class="result" role="status" aria-live="polite" data-testid="group-result">
    {#if app.groupBusy}
      <p class="line">{t('cam.result', { action: app.groupBusy, outcome: t('deck.sending') })}</p>
    {:else if group}
      <div class="line">
        <p class="tally">
          <span class="num count">{group.okCount}/{group.total}</span>
          <span class="verb">{t(summaryKey(group))}</span>
        </p>
        <button class="dismiss" type="button" onclick={app.dismissGroup} aria-label={t('deck.dismiss')}><Icon name="close" size={18} /></button>
      </div>
      {#if bad.length > 0}
        <ul class="bad-list">
          {#each bad as r (r.cameraId)}
            <li>
              <span class="num tag">{r.letter}</span>
              <span><b>{r.name}</b> {t(`outcome.${r.outcome}`, { code: r.code ?? 0 })}</span>
            </li>
          {/each}
        </ul>
      {:else if group.ackSpreadMs !== null && group.action.kind === 'shutter'}
        <p class="fine">{t('deck.spread', { seconds: (group.ackSpreadMs / 1000).toFixed(2) })}</p>
      {/if}
    {:else if idle}
      <p class="fine">{t('deck.noCameras')}</p>
    {:else}
      <p class="fine">{t('deck.syncNote')}</p>
    {/if}
  </div>

  <div class="shutter">
    <button class="record" type="button" disabled={idle || busy} onclick={() => app.runAll({ kind: 'shutter', on: true })} data-testid="record-all">
      <span class="ring" aria-hidden="true"></span>
      <span>{t('deck.record')}</span>
    </button>
    <button class="stop" type="button" disabled={!app.canStop} onclick={() => app.runAll({ kind: 'shutter', on: false })} data-testid="stop-all">
      <span class="square" aria-hidden="true"></span>
      <span>{t('deck.stop')}</span>
    </button>
  </div>

  <div class="tools">
    <button class="btn" type="button" disabled={idle || busy} onclick={() => app.runAll({ kind: 'hilight' })}><Icon name="flag" /><span>{t('deck.hilight')}</span></button>
    <button class="btn" type="button" disabled={idle || busy} onclick={onpreset}><Icon name="modes" /><span>{t('deck.preset')}</span></button>
    <button class="btn" type="button" disabled={idle || busy} onclick={() => app.runAll({ kind: 'wifi', on: true })}><Icon name="wifi" /><span>{t('deck.wifiOn')}</span></button>
    <button class="btn" type="button" disabled={idle || busy} onclick={() => app.runAll({ kind: 'wifi', on: false })}><Icon name="wifiOff" /><span>{t('deck.wifiOff')}</span></button>
    <button class="btn" type="button" disabled={idle || busy} onclick={onsleep}><Icon name="moon" /><span>{t('deck.sleep')}</span></button>
  </div>

  {#if group && !busy}<p class="fine sync">{t('deck.syncNote')}</p>{/if}
</section>

<style>
  .deck {
    display: grid;
    gap: var(--s-3);
  }

  .result {
    min-height: 2.5rem;
    display: grid;
    align-content: center;
    gap: var(--s-1);
  }
  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    font-weight: 700;
  }
  .tally {
    display: flex;
    align-items: baseline;
    gap: var(--s-2);
  }
  .count {
    font-size: 2.25rem;
    font-weight: 700;
    line-height: 1;
  }
  .verb {
    font-size: 1.125rem;
  }
  .dismiss {
    display: grid;
    place-items: center;
    width: var(--hit);
    height: var(--hit);
    margin: -0.375rem -0.5rem -0.375rem 0;
    border: 0;
    background: none;
    border-radius: 6px;
    cursor: pointer;
  }
  .bad-list {
    display: grid;
    gap: 2px;
    font-size: 0.9375rem;
  }
  .bad-list li {
    display: flex;
    gap: var(--s-2);
    align-items: baseline;
    color: var(--rec-ink);
  }
  .bad-list b {
    color: var(--ink);
  }
  .tag {
    display: inline-grid;
    place-items: center;
    min-width: 1.4rem;
    padding: 0 0.25rem;
    background: var(--slate);
    color: var(--on-slate);
    border-radius: 3px;
    font-weight: 700;
    font-size: 1.05rem;
    line-height: 1.3;
  }
  .fine {
    font-size: 0.8125rem;
    color: var(--ink-2);
    text-wrap: pretty;
  }

  /* Two separate, differently shaped targets: a round-ended red bar to roll, a square-cornered black bar to cut. */
  .shutter {
    display: grid;
    grid-template-columns: 1.35fr 1fr;
    gap: var(--s-3);
  }
  .record,
  .stop {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-3);
    min-height: 4.75rem;
    border: 0;
    font-size: 1.25rem;
    font-weight: 800;
    cursor: pointer;
  }
  .record {
    border-radius: 999px;
    background: var(--rec);
    color: var(--on-rec);
  }
  .stop {
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    background: var(--slate);
    color: var(--on-slate);
  }
  .record:active:not(:disabled),
  .stop:active:not(:disabled) {
    scale: 0.98;
  }
  .record:disabled,
  .stop:disabled {
    border-color: transparent;
    background: none;
    color: var(--ink-2);
    outline: 1.5px dashed var(--rule);
    outline-offset: -1.5px;
    cursor: not-allowed;
  }
  .ring {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 50%;
    border: 3px solid currentColor;
    background: radial-gradient(circle, currentColor 0 48%, transparent 52%);
    flex: none;
  }
  .square {
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 2px;
    background: currentColor;
    flex: none;
  }

  .tools {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--s-2);
  }
  .tools .btn {
    flex-direction: column;
    gap: 2px;
    padding: var(--s-1) 2px;
    min-height: 3.25rem;
    font-size: 0.8125rem;
    text-align: center;
  }
  .sync {
    display: none;
  }
  @media (min-width: 60rem) {
    .sync {
      display: block;
    }
  }
  @media (max-width: 22rem) {
    .record,
    .stop {
      gap: var(--s-2);
      font-size: 1.125rem;
      white-space: nowrap;
    }
  }
</style>
