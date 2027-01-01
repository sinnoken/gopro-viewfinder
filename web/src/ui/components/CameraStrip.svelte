<script lang="ts">
  import type { Action } from '../../camera/types';
  import { lowBattery, noBattery as hasNoBattery, shortOfTime } from '../../camera/rules';
  import type { CameraEntry } from '../../fleet/fleet';
  import { formatClock, formatStorage, splitMinutes, UNKNOWN } from '../../lib/format';
  import { NICKNAME_MAX } from '../../lib/storage';
  import { presetName } from '../../protocol/presets';
  import type { Key } from '../dict';
  import { READOUT, readout } from '../../protocol/readout';
  import type { App } from '../app-state.svelte';
  import { t } from '../i18n.svelte';
  import Icon from './Icon.svelte';

  let { entry, app, onpreset, onsleep }: { entry: CameraEntry; app: App; onpreset: (entry: CameraEntry) => void; onsleep: (entry: CameraEntry) => void } = $props();

  /** Video, looping and slo-mo. */
  const VIDEO_MODES = [12, 15, 27];

  let open = $state(false);
  let draftName = $state('');
  /** Demo only: this simulated camera is being held out of range. */
  let dropped = $state(false);

  const snap = $derived(entry.snapshot);
  const status = $derived(snap.status);
  const online = $derived(snap.phase === 'ready');
  const name = $derived(entry.nickname || snap.deviceName);
  const noBattery = $derived(hasNoBattery(status));
  const low = $derived(lowBattery(status));
  const busyKey = $derived(app.cameraBusy[entry.id] ?? null);
  const last = $derived(app.lastSingle[entry.id] ?? null);
  const showLast = $derived(last !== null && app.now - last.at < 8000);
  const detailId = $derived(`detail-${entry.id}`);

  const presetLabel = $derived.by(() => {
    if (!snap.presetStatusSupported) return null;
    if (status.presetId === undefined) return null;
    const known = presetName(status.presetId, snap.presets);
    if (known) return 'text' in known ? known.text : t(`preset.${known.key}` as Key) + (known.number ? ` ${known.number}` : '');
    return t('cam.presetUnknown', { id: status.presetId });
  });

  /** Photo and timelapse modes have settings of their own, which these are not. */
  const videoMode = $derived(status.mode === undefined ? ![1, 2].includes((status.presetId ?? 0) >>> 16) : VIDEO_MODES.includes(status.mode));
  const values = $derived(readout(videoMode ? snap.settings : new Map(), (w) => t(`option.${w}`)));

  const elapsed = $derived(
    snap.recording
      ? formatClock(snap.recordingSince !== null ? (app.now - snap.recordingSince) / 1000 : status.videoDurationS)
      : null,
  );

  const cardAlmostFull = $derived(shortOfTime(status.remainingVideoS));
  const remaining = $derived.by(() => {
    const split = splitMinutes(status.remainingVideoS);
    if (!split) return null;
    return split.hours > 0 ? t('cam.hm', split) : t('cam.m', { minutes: split.minutes });
  });

  const offlineText = $derived.by(() => {
    switch (snap.phase) {
      case 'connecting':
        return t('cam.connecting');
      case 'reconnecting':
        return snap.retryAt !== null
          ? t('cam.reconnectingIn', { seconds: Math.max(0, Math.ceil((snap.retryAt - app.now) / 1000)), attempt: snap.retryAttempt })
          : t('cam.reconnectingNow', { attempt: Math.max(1, snap.retryAttempt) });
      case 'disconnected':
        return t('cam.disconnected');
      case 'sleeping':
        return t('cam.sleeping');
      default:
        return null;
    }
  });

  /** The same without the countdown, which a screen reader would read out every second. */
  const announced = $derived(snap.phase === 'reconnecting' ? t('cam.reconnectingNow', { attempt: Math.max(1, snap.retryAttempt) }) : offlineText);

  function run(action: Action): void {
    void app.run(entry.id, action);
  }

  function toggle(): void {
    open = !open;
    if (open) draftName = entry.nickname;
  }

  function toggleDropout(): void {
    dropped = !dropped;
    app.demoSetUnreachable(entry.id, dropped);
  }

  function saveName(event: SubmitEvent): void {
    event.preventDefault();
    app.rename(entry.id, draftName);
  }
</script>

<article
  class={['strip', { rec: online && snap.recording, off: !online }]}
  data-testid="camera-{entry.letter}"
  data-phase={snap.phase}
  aria-label={t('cam.unit', { letter: entry.letter }) + ' ' + name}
>
  <button class="head" type="button" aria-expanded={open} aria-controls={detailId} onclick={toggle}>
    <span class="slate num" aria-hidden="true">{entry.letter}</span>
    <span class="visually-hidden">{t('cam.expand', { letter: entry.letter })}</span>

    <span class="who">
      <span class="title"><span class="name">{name}</span>{#if entry.nickname}<span class="device" title={t('cam.deviceName', { value: snap.deviceName })}>{snap.deviceName}</span>{/if}</span>
      <span class="sub">
        {snap.model?.modelName || t('cam.modelUnknown')}{#if presetLabel}<span class="sep" aria-hidden="true">/</span><span data-testid="preset">{presetLabel}</span>{/if}
      </span>
    </span>

    <span class="state" data-testid="state">
      {#if !online}
        <span class="st-off"><Icon name="unlink" size={18} /></span>
      {:else if snap.recording}
        <span class="st-rec"><span class="dot" aria-hidden="true"></span><span class="visually-hidden">{t('cam.recording')}</span><span class="num clock">{elapsed}</span></span>
      {:else if status.busy}
        <span class="st-idle">{t('cam.busy')}</span>
      {:else}
        <span class="st-idle">{t('cam.standby')}</span>
      {/if}
    </span>

    <span class="meters">
      <span class={['meter', { low }]} title={status.charging ? t('cam.charging') : undefined}>
        {#if noBattery}
          <Icon name="bolt" size={14} /><span>{t('cam.noBattery')}</span>
        {:else if status.batteryPercent === undefined}
          <span class="visually-hidden">{t('cam.batteryUnknown')}</span><span aria-hidden="true">{UNKNOWN}</span>
        {:else}
          <span class="cell" aria-hidden="true"><span style:width="{Math.max(6, status.batteryPercent)}%"></span></span>
          <span class="visually-hidden">{t(low ? 'cam.batteryLow' : 'cam.battery', { percent: status.batteryPercent })}</span>
          <span class="num" aria-hidden="true">{status.batteryPercent}%</span>
          {#if status.charging}<Icon name="bolt" size={14} /><span class="visually-hidden">{t('cam.charging')}</span>{/if}
        {/if}
      </span>
      <span class={['meter', { low: cardAlmostFull }]}>
        <Icon name="card" size={15} />
        <span class="visually-hidden">{t('cam.storage', { value: formatStorage(status.remainingKb) })}</span>
        <span class="num" aria-hidden="true">{formatStorage(status.remainingKb)}</span>
      </span>
      <!-- One fixed place for each condition, so cards keep their height and can be compared at a glance. -->
      <span class="cond temp">
        {#if status.hot || status.cold}
          <span class="chip" title={t(status.hot ? 'cam.hot' : 'cam.cold')}><Icon name={status.hot ? 'hot' : 'cold'} size={16} /><span class="word">{t(status.hot ? 'cam.hot' : 'cam.cold')}</span></span>
        {/if}
      </span>
      <span class="cond">
        {#if online && status.locating}<span title={t('cam.locating')}><Icon name="bell" size={16} /><span class="visually-hidden">{t('cam.locating')}</span></span>{/if}
      </span>
      <span class="cond">
        {#if online && status.apOn}<span title={t('cam.wifiOn')}><Icon name="wifi" size={16} /><span class="visually-hidden">{t('cam.wifiOn')}</span></span>{/if}
      </span>
    </span>

    <span class={['chev', { open }]} aria-hidden="true"><Icon name="chevron" size={18} /></span>
  </button>

  <!-- Every value has its place, also when the camera doesn't tell it, so the eye finds it without looking. -->
  <dl class="readout" data-testid="readout">
    {#each READOUT as key (key)}
      <div><dt>{t(`readout.${key}`)}</dt><dd>{values[key] ?? UNKNOWN}</dd></div>
    {/each}
    <div class={{ low: cardAlmostFull }} data-testid="time-left"><dt>{t('readout.left')}</dt><dd>{remaining ?? UNKNOWN}</dd></div>
  </dl>

  <!-- Live regions stay in the page: one that appears together with its text may not be read out. -->
  <p class="visually-hidden" role="status">{announced}</p>
  {#if offlineText}
    <div class="offline">
      <p><Icon name="unlink" size={18} /><span>{offlineText}</span></p>
      {#if snap.phase !== 'connecting'}
        <button class="btn" type="button" onclick={() => app.retry(entry.id)}>
          <Icon name="retry" size={18} />{snap.phase === 'sleeping' ? t('cam.wake') : t('cam.retry')}
        </button>
      {/if}
      {#if snap.phase === 'reconnecting' || snap.phase === 'connecting'}
        <button class="btn" type="button" onclick={() => app.stopRetrying(entry.id)}>
          <Icon name="close" size={18} />{t('cam.stopRetry')}
        </button>
      {/if}
      {#if snap.mayStillRecord || snap.stopPending}
        <div class="risk" data-testid="may-record">
          <p><Icon name="warn" size={18} /><span>{t(snap.mayStillRecord ? 'cam.mayRecord' : 'cam.recordUnknown')}{#if snap.stopPending}{t('cam.stopPending')}{/if}</span></p>
          {#if snap.stopPending}
            <button class="btn" type="button" onclick={() => app.cancelStop(entry.id)}>{t('cam.stopCancel')}</button>
          {/if}
        </div>
      {/if}
      <!-- Pairing again would harm a camera that only needs another attempt: advice for one that was connected before waits until the attempts are used up. -->
      {#if snap.lastFailure && (snap.phase === 'disconnected' || (snap.phase !== 'sleeping' && !snap.model))}
        <p class="help" data-testid="help">{t(`help.${snap.lastFailure.reason}`)}</p>
      {/if}
    </div>
  {/if}

  {#if online && snap.stopPending}
    <div class="risk online" data-testid="stop-pending">
      <p><Icon name="warn" size={18} /><span>{t('cam.stopUnconfirmed')}</span></p>
      <button class="btn" type="button" onclick={() => app.cancelStop(entry.id)}>{t('cam.stopCancel')}</button>
    </div>
  {/if}

  <div class={['flags', { filled: showLast || busyKey }]} role="status">
    {#if busyKey}
      <span class="flag">{t('cam.result', { action: busyKey, outcome: t('deck.sending') })}</span>
    {:else if showLast && last}
      <span class={['flag', { bad: last.result.outcome !== 'ok' }]} data-testid="last-result">
        <Icon name={last.result.outcome === 'ok' ? 'check' : 'close'} size={16} />
        {t('cam.result', {
          action: last.actionKey,
          outcome: t(`outcome.${last.result.outcome}`, { code: last.result.code ?? 0 }),
        })}
      </span>
    {/if}
  </div>

  {#if open}
    <div class="detail" id={detailId}>
      {#if !online}<p class="stale">{t('cam.lastSeen')}</p>{/if}
      <div class="controls">
        <div class="pair">
          <button class="rec-btn" type="button" disabled={!online || !!busyKey} onclick={() => run({ kind: 'shutter', on: true })}>
            <span class="glyph ring" aria-hidden="true"></span>{t('cam.record')}
          </button>
          <button class="stop-btn" type="button" disabled={!snap.stoppable} onclick={() => run({ kind: 'shutter', on: false })}>
            <span class="glyph square" aria-hidden="true"></span>{t('cam.stop')}
          </button>
        </div>
        <!-- As in the deck for all cameras. What beeping and Wi-Fi offer follows from what the camera reports. -->
        <div class="tools">
          <button class="btn" type="button" disabled={!online || !!busyKey} onclick={() => run({ kind: 'hilight' })}><Icon name="flag" /><span>{t('cam.hilight')}</span></button>
          <button class="btn" type="button" disabled={!online || !!busyKey} onclick={() => onpreset(entry)}><Icon name="modes" /><span>{t('cam.preset')}</span></button>
          <button class="btn" type="button" disabled={!online || !!busyKey} onclick={() => run({ kind: 'locate', on: !status.locating })}><Icon name={status.locating ? 'bellOff' : 'bell'} /><span>{t(status.locating ? 'cam.locateOff' : 'cam.locateOn')}</span></button>
          <button class="btn" type="button" disabled={!online || !!busyKey} onclick={() => run({ kind: 'wifi', on: !status.apOn })}><Icon name={status.apOn ? 'wifiOff' : 'wifi'} /><span>{t(status.apOn ? 'cam.wifiOffBtn' : 'cam.wifiOnBtn')}</span></button>
          <button class="btn" type="button" disabled={!online || !!busyKey} onclick={() => (snap.recording ? onsleep(entry) : run({ kind: 'sleep' }))}><Icon name="moon" /><span>{t('cam.sleep')}</span></button>
        </div>
      </div>

      <div class="about">
        <form class="rename" onsubmit={saveName}>
          <label for="nick-{entry.id}">{t('cam.rename')}</label>
          <input id="nick-{entry.id}" type="text" bind:value={draftName} maxlength={NICKNAME_MAX} placeholder={t('cam.renamePlaceholder')} autocomplete="off" />
          <button class="btn" type="submit">{t('cam.renameSave')}</button>
        </form>
        <div class="last">
          <p class="facts">
            {#if snap.model?.firmware}<span>{t('cam.firmware', { value: snap.model.firmware })}</span>{/if}
            {#if !snap.presetStatusSupported}<span>{t('cam.presetUnsupported')}</span>{/if}
          </p>
          {#if app.demo}
            <button class="btn plain" type="button" onclick={toggleDropout} data-testid="demo-dropout">{dropped ? t('demo.restore') : t('demo.drop')}</button>
          {/if}
          <button class="btn plain" type="button" onclick={() => app.remove(entry.id)}><Icon name="trash" size={18} />{t('cam.remove')}</button>
        </div>
      </div>
    </div>
  {/if}
</article>

<style>
  .strip {
    background: var(--plate);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    overflow: clip;
    container-type: inline-size;
  }
  .strip.rec {
    border-color: var(--rec);
    box-shadow: inset 0 0 0 1.5px var(--rec);
  }
  .strip.off {
    border-style: dashed;
    background: var(--plate-2);
  }

  .head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    grid-template-areas:
      'slate who state chev'
      'slate meters meters meters';
    column-gap: var(--s-3);
    row-gap: 2px;
    align-items: center;
    width: 100%;
    min-height: 4.5rem;
    padding: var(--s-2);
    border: 0;
    background: none;
    text-align: start;
    cursor: pointer;
  }

  /* The slate letter is the camera's identity on set: "A cam", "B cam". */
  .slate {
    grid-area: slate;
    display: grid;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 4px;
    background: var(--slate);
    color: var(--on-slate);
    font-size: 2.5rem;
    font-weight: 700;
    line-height: 1;
  }
  .rec .slate {
    background: var(--rec);
    color: var(--on-rec);
  }
  .off .slate {
    background: repeating-linear-gradient(135deg, transparent 0 5px, var(--rule) 5px 7px);
    color: var(--ink);
    outline: 1.5px dashed var(--ink);
    outline-offset: -1.5px;
  }

  .who {
    grid-area: who;
    min-width: 0;
    display: grid;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: var(--s-2);
    min-width: 0;
  }
  /* The camera's own name gives way first. */
  .device {
    flex: 0 1000 auto;
    min-width: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.25;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sep {
    margin-inline: 0.35em;
    color: var(--rule);
  }

  .state {
    grid-area: state;
    justify-self: end;
    align-self: start;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .st-idle {
    color: var(--ink-2);
  }
  .st-off {
    color: var(--ink);
  }
  .st-rec {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    color: var(--rec-ink);
  }
  .clock {
    font-size: 1.75rem;
    font-weight: 600;
    line-height: 1;
  }
  .dot {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
    background: var(--rec);
    animation: tally 1.2s steps(2, jump-none) infinite;
  }
  @keyframes tally {
    to {
      opacity: 0.25;
    }
  }

  .meters {
    grid-area: meters;
    display: grid;
    grid-template-columns: 5.1rem minmax(5.1rem, 1fr) repeat(3, 1.5rem);
    align-items: center;
    min-height: 1.6rem;
    font-size: 0.875rem;
  }
  .meter {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    white-space: nowrap;
  }
  .meter .num {
    font-size: 1.0625rem;
    font-weight: 500;
  }
  .cell {
    position: relative;
    width: 1.6rem;
    height: 0.8rem;
    border: 1.5px solid currentColor;
    border-radius: 2px;
    padding: 1px;
    margin-inline-end: 2px;
  }
  .cell::after {
    content: '';
    position: absolute;
    inset-inline-end: -4px;
    top: 2px;
    bottom: 2px;
    width: 2px;
    background: currentColor;
  }
  .cell > span {
    display: block;
    height: 100%;
    background: currentColor;
  }
  .meter.low {
    color: var(--rec-ink);
    font-weight: 700;
  }

  .cond {
    display: grid;
    place-items: center;
  }
  .cond > span {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  .chip {
    padding: 0.15rem;
    border-radius: 4px;
    background: var(--warn-bg);
    color: var(--warn-ink);
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
  }
  /* On a phone the symbol alone; its name shows as soon as there is room. */
  .word {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  /* The smallest phones: the numbers and symbols need all the room there is. */
  @container (max-width: 20rem) {
    .meters {
      grid-template-columns: 4.6rem minmax(0, 1fr) repeat(3, 1.4rem);
    }
    .meter > :global(svg:first-child) {
      display: none;
    }
  }
  @container (min-width: 25rem) {
    .meters {
      grid-template-columns: 6rem minmax(6rem, 1fr) 4.5rem repeat(2, 1.75rem);
    }
    .chip {
      padding: 0.2rem 0.45rem;
    }
    .word {
      position: static;
      width: auto;
      height: auto;
      clip-path: none;
    }
  }

  /* Four and four, or all in a row: every value starts right below another one. */
  .readout {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--s-1) var(--s-2);
    margin: 0;
    padding: 0 var(--s-2) var(--s-2);
  }
  .readout div {
    min-width: 0;
  }
  .readout .low dd {
    color: var(--rec-ink);
  }
  .readout dt {
    font-size: 0.6875rem;
    line-height: 1.3;
    color: var(--ink-2);
  }
  .readout dd {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .off .readout dd {
    color: var(--ink-2);
    font-weight: 400;
  }
  @container (max-width: 20rem) {
    /* ISO and lens have the longest values. */
    .readout {
      grid-template-columns: 0.8fr 1.1fr 0.9fr 1.2fr;
      column-gap: var(--s-1);
    }
    .readout dd {
      font-size: 0.75rem;
      line-height: 1.5;
    }
  }
  @container (min-width: 40rem) {
    .readout {
      grid-template-columns: repeat(8, minmax(0, 1fr));
    }
  }

  .chev {
    grid-area: chev;
    display: grid;
    place-items: center;
    width: 1.75rem;
    color: var(--ink-2);
    transition: rotate 0.15s;
  }
  .chev.open {
    rotate: 180deg;
  }

  .offline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2) var(--s-3);
    padding: var(--s-2) var(--s-3);
    border-top: 1.5px dashed var(--ink);
    font-weight: 700;
    font-size: 0.9375rem;
  }
  .offline p {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }

  .risk {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    padding: var(--s-2) var(--s-3);
    border: 2px solid var(--rec);
    border-radius: 6px;
  }
  .risk.online {
    margin: 0 var(--s-3) var(--s-2);
    font-weight: 700;
    font-size: 0.9375rem;
  }
  .risk p {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .offline .help {
    flex-basis: 100%;
    font-weight: 400;
    font-size: 0.875rem;
    max-width: 60ch;
  }

  .flags.filled {
    display: flex;
    padding: 0 var(--s-3) var(--s-3);
  }
  .flag {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.15rem 0.5rem;
    border: 1.5px solid var(--ink-2);
    border-radius: 4px;
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .flag.bad {
    color: var(--rec-ink);
    border-color: var(--rec-ink);
  }

  .detail {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-3) var(--s-2);
    border-top: 1.5px solid var(--ink);
    background: var(--plate-2);
  }
  .stale {
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s-3);
  }
  .controls {
    display: grid;
    gap: var(--s-3);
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

  .rec-btn,
  .stop-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    min-height: 3.25rem;
    border: 0;
    font-weight: 700;
    font-size: 1.0625rem;
    cursor: pointer;
  }
  .rec-btn {
    border-radius: 999px;
    background: var(--rec);
    color: var(--on-rec);
  }
  .stop-btn {
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--slate);
    color: var(--on-slate);
  }
  .rec-btn:disabled,
  .stop-btn:disabled {
    border-color: transparent;
    background: none;
    color: var(--ink-2);
    outline: 1.5px dashed var(--rule);
    outline-offset: -1.5px;
    cursor: not-allowed;
  }
  .glyph {
    width: 1rem;
    height: 1rem;
    flex: none;
  }
  .ring {
    border-radius: 50%;
    background: currentColor;
    box-shadow: 0 0 0 2px var(--rec), 0 0 0 4px currentColor;
    scale: 0.7;
  }
  .rec-btn:disabled .ring {
    box-shadow: none;
  }
  .square {
    background: currentColor;
    border-radius: 2px;
  }

  .about {
    display: grid;
    gap: var(--s-2) var(--s-4);
    padding-top: var(--s-3);
    border-top: 1px solid var(--rule);
  }
  .rename {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: var(--s-2);
    align-items: center;
  }
  .rename label {
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .rename input {
    min-height: var(--hit);
    min-width: 0;
    padding: 0 var(--s-3);
    border: 1.5px solid var(--ink);
    border-radius: 6px;
    background: var(--plate);
  }
  .last {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0 var(--s-2);
  }
  .last .btn {
    padding: 0 var(--s-1);
    font-size: 0.8125rem;
  }
  .facts {
    flex: 1 1 auto;
    display: grid;
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  @container (min-width: 40rem) {
    .controls {
      grid-template-columns: 2fr 3fr;
    }
    .about {
      grid-template-columns: 2fr 3fr;
      align-items: center;
    }
  }

  /* One line, only where the name still gets its share. */
  @container (min-width: 46rem) {
    .meters {
      grid-template-columns: 6rem 6rem 4.5rem repeat(2, 1.75rem);
    }
    .head {
      grid-template-areas: 'slate who meters state chev';
      grid-template-columns: auto minmax(0, 1fr) auto minmax(5.5rem, auto) auto;
    }
    .state {
      align-self: center;
    }
  }
</style>
