<script lang="ts">
  import type { Action } from '../camera/types';
  import type { CameraEntry } from '../fleet/fleet';
  import { App } from './app-state.svelte';
  import Blocked from './components/Blocked.svelte';
  import CameraStrip from './components/CameraStrip.svelte';
  import Deck from './components/Deck.svelte';
  import Icon from './components/Icon.svelte';
  import InstallButton from './components/InstallButton.svelte';
  import LogPanel from './components/LogPanel.svelte';
  import Modal from './components/Modal.svelte';
  import PresetDialog from './components/PresetDialog.svelte';
  import { commonPresets } from '../protocol/presets';
  import { i18n, t } from './i18n.svelte';
  import { pwa } from './pwa.svelte';

  const app = new App();

  let logOpen = $state(false);
  /** null = closed, 'all' = every camera, otherwise one camera. */
  let sleepTarget = $state.raw<'all' | CameraEntry | null>(null);
  /** null = closed, 'all' = every camera, otherwise one camera. */
  let presetTarget = $state.raw<'all' | CameraEntry | null>(null);

  $effect(() => app.mount());
  $effect(() => pwa.mount());
  $effect(() => {
    document.documentElement.lang = i18n.lang === 'en' ? 'en' : 'zh-Hant-TW';
  });

  const errorCount = $derived(app.log.filter((e) => e.level === 'error').length);
  const usable = $derived(app.availability === 'ok');

  /** Null while no camera tells what it offers. */
  const offered = $derived.by(() => {
    const target = presetTarget;
    if (target === null) return null;
    if (target !== 'all') return app.cameras.find((c) => c.id === target.id)?.snapshot.presets ?? null;
    return commonPresets(app.cameras.filter((c) => c.snapshot.phase === 'ready').map((c) => c.snapshot.presets));
  });

  function openPresets(target: 'all' | CameraEntry): void {
    presetTarget = target;
    app.readPresets();
  }

  function pickPreset(action: Action): void {
    const target = presetTarget;
    presetTarget = null;
    if (target === 'all') void app.runAll(action);
    else if (target) void app.run(target.id, action);
  }

  const sleepOne = $derived(sleepTarget === 'all' ? null : sleepTarget);
  const sleepTitle = $derived(sleepOne ? t('confirm.sleepOneTitle', { letter: sleepOne.letter }) : t('confirm.sleepTitle', { count: app.readyCount }));

  function confirmSleep(): void {
    const target = sleepTarget;
    sleepTarget = null;
    if (target === 'all') void app.runAll({ kind: 'sleep' });
    else if (target) void app.run(target.id, { kind: 'sleep' });
  }
</script>

<div class={['shell', { 'has-deck': usable }]}>
  <header class="top">
    <div class="brand">
      <h1 class="num">{t('app.name')}</h1>
      {#if app.demo}<span class="demo-tag" data-testid="demo-badge">{t('demo.badge')}</span>{/if}
    </div>
    <div class="top-tools">
      <span class="top-install"><InstallButton compact /></span>
      <button
        class="btn icon"
        type="button"
        aria-pressed={app.wakeLock === 'on'}
        disabled={app.wakeLock === 'unsupported'}
        title={t(app.wakeLock === 'unsupported' ? 'header.wakeUnsupported' : app.wakeLock === 'on' ? 'header.wakeOn' : 'header.wakeOff')}
        aria-label={t(app.wakeLock === 'unsupported' ? 'header.wakeUnsupported' : app.wakeLock === 'on' ? 'header.wakeOn' : 'header.wakeOff')}
        onclick={() => app.toggleWakeLock()}
        data-testid="wake"
      >
        <Icon name="screen" />
      </button>
      <button class="btn lang" type="button" onclick={i18n.toggle} aria-label={t('header.lang')} lang={i18n.lang === 'en' ? 'zh-Hant-TW' : 'en'} data-testid="lang">
        {t('header.langShort')}
      </button>
      <button class="btn log-btn" type="button" onclick={() => (logOpen = true)} data-testid="open-log">
        <Icon name="list" /><span class="label">{t('header.log')}</span>
        {#if errorCount > 0}<span class="badge num" aria-hidden="true">{errorCount}</span>{/if}
      </button>
    </div>
  </header>

  {#if pwa.updateWaiting}
    <div class="update" role="status" data-testid="update">
      <p>
        <b>{t('update.ready')}</b>
        {#if app.cameras.length > 0}{t('update.caution')}{/if}
      </p>
      <div>
        <button class="btn" type="button" onclick={() => pwa.updateLater()}>{t('update.later')}</button>
        <button class="btn solid" type="button" onclick={() => pwa.updateNow()} data-testid="update-now">{t('update.now')}</button>
      </div>
    </div>
  {/if}

  {#if app.demo}
    <p class="demo-band">
      <span>{t('demo.banner')}</span>
      <a href={location.pathname}>{t('demo.exit')}</a>
    </p>
  {:else}
    <!-- Remove once RELEASE-CHECKLIST.zh-TW.md has been completed with real cameras. -->
    <p class="demo-band" data-testid="beta"><span>{t('beta.banner')}</span></p>
  {/if}

  <main class="cams">
    {#if app.availability === 'checking'}
      <p class="quiet">{t('blocked.checking')}</p>
    {:else if app.availability !== 'ok'}
      <Blocked reason={app.availability} onrecheck={() => app.checkAvailability()} />
    {:else}
      <div class="cams-head">
        <h2>{t('fleet.title')}</h2>
        {#if app.cameras.length > 0}
          <p class="num count" data-testid="fleet-count">{t('fleet.count', { ready: app.readyCount, total: app.cameras.length })}</p>
        {/if}
      </div>

      {#if app.cameras.length === 0}
        <section class="empty">
          <h3>{t('fleet.emptyTitle')}</h3>
          <ol>
            <li>{t('fleet.emptyStep1')}</li>
            <li>{t('fleet.emptyStep2')}</li>
            <li>{t('fleet.emptyStep3')}</li>
          </ol>
          {#if !app.demo}<a class="btn plain" href="?demo=1">{t('fleet.tryDemo')}</a>{/if}
        </section>
      {:else}
        <ul class="list">
          {#each app.cameras as entry (entry.id)}
            <li><CameraStrip {entry} {app} onpreset={openPresets} onsleep={(e) => (sleepTarget = e)} /></li>
          {/each}
        </ul>
      {/if}

      <div class="add">
        <button class="btn solid add-btn" type="button" onclick={() => app.add()} disabled={app.adding} data-testid="add-camera">
          <Icon name="plus" />{app.adding ? t('fleet.adding') : t('fleet.add')}
        </button>
        <p class="quiet" role="status">{app.notice ? t(app.notice) : t('fleet.addHint')}</p>
      </div>
    {/if}

    {#if usable && pwa.offerInstall}
      <div class="install-row">
        <InstallButton />
        <p class="quiet">{t('install.hint')}</p>
      </div>
    {/if}

    <p class="quiet foot">
      {t('footer.note')}
      <span class="legal">
        <a href="https://github.com/sinnoken/gopro-viewfinder/tree/main/web" target="_blank" rel="noopener">{t('footer.source')}</a>
      </span>
    </p>
  </main>

  {#if usable}
    <aside class="side">
      <div class="deck-wrap">
        <Deck {app} onpreset={() => openPresets('all')} onsleep={() => (sleepTarget = 'all')} />
      </div>
      <div class="side-log">
        <LogPanel entries={app.log} onclear={app.clearLog} />
      </div>
    </aside>
  {/if}
</div>

<Modal open={logOpen} onclose={() => (logOpen = false)} label={t('log.title')}>
  <LogPanel entries={app.log} onclear={app.clearLog} />
  <button class="btn" type="button" onclick={() => (logOpen = false)}>{t('log.close')}</button>
</Modal>

<PresetDialog
  open={presetTarget !== null}
  title={presetTarget === 'all' || presetTarget === null ? t('preset.titleAll') : t('preset.titleOne', { letter: presetTarget.letter })}
  {offered}
  all={presetTarget === 'all'}
  onpick={pickPreset}
  onclose={() => (presetTarget = null)}
/>

<Modal open={sleepTarget !== null} onclose={() => (sleepTarget = null)} label={sleepTitle}>
  <h2 class="confirm-title">{sleepTitle}</h2>
  <p>{t(sleepOne ? 'confirm.sleepOneBody' : 'confirm.sleepBody')}</p>
  <div class="confirm-actions">
    <button class="btn" type="button" onclick={() => (sleepTarget = null)}>{t('confirm.cancel')}</button>
    <button class="btn solid" type="button" onclick={confirmSleep} data-testid="confirm-sleep">{t(sleepOne ? 'cam.sleep' : 'confirm.sleepYes')}</button>
  </div>
</Modal>

<style>
  .shell {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'top' 'update' 'band' 'cams' 'side';
    min-height: 100dvh;
    align-content: start;
  }

  .top {
    grid-area: top;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    padding: var(--s-2) var(--s-3);
    padding-top: max(var(--s-2), env(safe-area-inset-top));
    padding-inline: max(var(--s-3), env(safe-area-inset-left)) max(var(--s-3), env(safe-area-inset-right));
    background: var(--bar);
    color: var(--on-bar);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
  }
  h1 {
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.01em;
    white-space: nowrap;
  }
  .demo-tag {
    padding: 0.1rem 0.45rem;
    border: 1.5px solid currentColor;
    border-radius: 3px;
    font-size: 0.8125rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .top-tools {
    display: flex;
    gap: var(--s-2);
  }
  .top :global(.btn) {
    border-color: var(--on-bar);
    background: transparent;
    color: var(--on-bar);
  }
  .top :global(.btn:hover:not(:disabled)) {
    background: color-mix(in srgb, var(--on-bar) 16%, transparent);
  }
  .top :global(.btn[aria-pressed='true']) {
    background: var(--on-bar);
    color: var(--bar);
  }
  .top :global(.btn[aria-pressed='true']:hover:not(:disabled)) {
    background: var(--on-bar);
  }
  .top :global(.btn:disabled) {
    border-color: color-mix(in srgb, var(--on-bar) 50%, transparent);
    color: color-mix(in srgb, var(--on-bar) 70%, transparent);
  }
  .top :global(.btn:focus-visible) {
    outline-color: var(--on-bar);
  }
  .btn.icon,
  .btn.lang {
    padding: 0;
    width: var(--hit);
  }
  .btn.lang {
    font-family: var(--display);
    font-size: 1.125rem;
  }
  .log-btn {
    padding: 0 var(--s-2);
  }
  @media (max-width: 29.99rem) {
    h1 {
      /* Two lines where the phone has no narrow font. */
      font-size: 1.125rem;
      white-space: normal;
    }
    .log-btn .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  .badge {
    min-width: 1.35rem;
    padding: 0 0.3rem;
    border-radius: 999px;
    background: var(--rec);
    color: var(--on-rec);
    font-size: 0.9375rem;
    line-height: 1.35rem;
    text-align: center;
  }

  .demo-band {
    grid-area: band;
    display: flex;
    gap: var(--s-1) var(--s-3);
    align-items: center;
    justify-content: space-between;
    padding: var(--s-2) var(--s-3) calc(var(--s-2) + 6px);
    /* Hazard-tape edge: the hatch marks this as not the real thing without sitting behind the words. */
    background:
      repeating-linear-gradient(135deg, var(--warn-ink) 0 6px, transparent 6px 12px) bottom / 100% 6px no-repeat,
      var(--warn-bg);
    color: var(--warn-ink);
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.35;
  }
  .demo-band a {
    flex: none;
    color: inherit;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    min-height: var(--hit);
    min-width: var(--hit);
    padding: 0 0.25rem;
    margin: -0.75rem 0;
  }

  .update {
    grid-area: update;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2) var(--s-4);
    padding: var(--s-2) var(--s-3);
    padding-inline: max(var(--s-3), env(safe-area-inset-left)) max(var(--s-3), env(safe-area-inset-right));
    background: var(--plate);
    border-bottom: 2px solid var(--ink);
    font-size: 0.875rem;
  }
  .update p {
    max-width: 60ch;
  }
  .update div {
    display: flex;
    gap: var(--s-2);
  }
  .install-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
    padding-top: var(--s-3);
    border-top: 1px solid var(--rule);
  }
  .top-install {
    display: none;
  }
  @media (min-width: 40rem) {
    .top-install {
      display: contents;
    }
  }

  .cams {
    grid-area: cams;
    display: grid;
    gap: var(--s-3);
    align-content: start;
    padding: var(--s-3);
    padding-inline: max(var(--s-3), env(safe-area-inset-left)) max(var(--s-3), env(safe-area-inset-right));
    min-width: 0;
  }
  .cams-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-3);
  }
  h2 {
    font-size: 1.0625rem;
  }
  .count {
    font-size: 1.125rem;
    font-weight: 600;
  }
  .list {
    display: grid;
    gap: var(--s-2);
  }
  .add {
    display: grid;
    gap: var(--s-1);
    justify-items: start;
  }
  .add-btn {
    min-height: 3rem;
    padding: 0 var(--s-4);
  }
  .quiet {
    font-size: 0.8125rem;
    color: var(--ink-2);
    max-width: 60ch;
  }
  .foot {
    margin-top: var(--s-3);
  }
  .legal {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--s-4);
  }
  .legal a {
    display: inline-flex;
    align-items: center;
    min-height: var(--hit);
    color: inherit;
  }
  .empty {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1.5px dashed var(--ink);
    border-radius: 8px;
    justify-items: start;
  }
  .empty h3 {
    font-size: 1.375rem;
    line-height: 1.2;
  }
  .empty ol {
    display: grid;
    gap: var(--s-2);
    padding-inline-start: 1.4rem;
    list-style: decimal;
    max-width: 58ch;
  }
  .empty ol li::marker {
    font-family: var(--display);
    font-weight: 700;
    font-size: 1.15em;
  }
  .empty a.btn {
    padding-inline: 0;
  }

  /* Phone: the deck is pinned to the bottom edge, inside thumb reach. */
  .side {
    grid-area: side;
    position: sticky;
    bottom: 0;
    z-index: 2;
    align-self: end;
  }
  .deck-wrap {
    padding: var(--s-3);
    padding-inline: max(var(--s-3), env(safe-area-inset-left)) max(var(--s-3), env(safe-area-inset-right));
    padding-bottom: max(var(--s-3), env(safe-area-inset-bottom));
    background: var(--plate);
    border-top: 2px solid var(--ink);
  }
  .side-log {
    display: none;
  }
  .shell.has-deck {
    grid-template-rows: auto auto auto 1fr auto;
  }

  /* A phone on its side: pinned, the deck would leave no room for the cameras. */
  @media (max-height: 30rem) and (max-width: 59.99rem) {
    .side {
      position: static;
    }
  }
  @media (max-width: 22rem) {
    .demo-tag {
      display: none; /* the band below says it too */
    }
  }

  .confirm-title {
    font-size: 1.25rem;
    line-height: 1.3;
    text-wrap: balance;
  }
  .confirm-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s-3);
  }

  /* Laptop: cameras on the left, the deck and a live log in a fixed right column. */
  @media (min-width: 60rem) {
    .shell {
      grid-template-columns: minmax(0, 1fr) 25rem;
      grid-template-areas: 'top top' 'update update' 'band band' 'cams side';
      grid-template-rows: auto auto auto 1fr;
    }
    .shell.has-deck {
      grid-template-rows: auto auto auto 1fr;
    }
    .shell:not(.has-deck) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'top' 'update' 'band' 'cams';
    }
    .top {
      padding-inline: var(--s-5);
    }
    .demo-band {
      padding-inline: var(--s-5);
    }
    .cams {
      padding: var(--s-5);
      gap: var(--s-4);
    }
    .list {
      grid-template-columns: repeat(auto-fill, minmax(26rem, 1fr));
      gap: var(--s-3);
      align-items: start;
    }
    .side {
      position: sticky;
      top: 0;
      bottom: auto;
      align-self: start;
      height: 100dvh;
      display: grid;
      grid-template-rows: auto minmax(0, 1fr);
      border-inline-start: 2px solid var(--ink);
      background: var(--plate);
    }
    .deck-wrap {
      border-top: 0;
      border-bottom: 2px solid var(--ink);
      padding: var(--s-5);
    }
    .side-log {
      display: grid;
      padding: var(--s-5);
      min-height: 0;
      --log-max: 100%;
      overflow: hidden;
    }
    .log-btn {
      display: none;
    }
  }
</style>
