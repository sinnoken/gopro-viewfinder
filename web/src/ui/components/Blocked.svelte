<script lang="ts">
  import type { Availability } from '../../ble/transport';
  import { t } from '../i18n.svelte';
  import { pwa } from '../pwa.svelte';

  let { reason, onrecheck }: { reason: Exclude<Availability, 'ok'>; onrecheck: () => void } = $props();

  const prefix = $derived(
    reason === 'insecure-context' ? 'blocked.insecure' : reason === 'no-adapter' ? 'blocked.noAdapter' : 'blocked.unsupported',
  );
</script>

<section class="blocked" data-testid="blocked" data-reason={reason}>
  <h2>{t(`${prefix}Title`)}</h2>
  <p>{t(`${prefix}Body`)}</p>

  {#if reason === 'unsupported'}
    <h3>{t('blocked.alternatives')}</h3>
    <ul>
      <li>{t('blocked.alt1')}</li>
      <li>{t('blocked.alt2')}</li>
      <li>{t('blocked.alt3')}</li>
    </ul>
  {/if}

  {#if pwa.platform === 'ios'}
    <p data-testid="ios-install-note">{t('install.ios')}</p>
  {/if}

  <div class="actions">
    {#if reason !== 'unsupported'}
      <button class="btn solid" type="button" onclick={onrecheck}>{t('blocked.recheck')}</button>
    {/if}
    <a class="btn" href="?demo=1">{t('blocked.demo')}</a>
  </div>
</section>

<style>
  .blocked {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-4);
    background: var(--plate);
    border: 2px solid var(--ink);
    border-radius: 8px;
    max-width: 40rem;
  }
  h2 {
    font-size: 1.375rem;
    line-height: 1.25;
    text-wrap: balance;
  }
  h3 {
    font-size: 0.9375rem;
    margin-top: var(--s-2);
  }
  p,
  li {
    max-width: 62ch;
  }
  ul {
    display: grid;
    gap: var(--s-1);
    padding-inline-start: 1.25rem;
    list-style: square;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    margin-top: var(--s-2);
  }
  a.btn {
    text-decoration: none;
  }
</style>
