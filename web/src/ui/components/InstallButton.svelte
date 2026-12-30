<script lang="ts">
  import { t } from '../i18n.svelte';
  import { pwa } from '../pwa.svelte';
  import Icon from './Icon.svelte';
  import Modal from './Modal.svelte';

  let { compact = false }: { compact?: boolean } = $props();
  let manualOpen = $state(false);

  async function install(): Promise<void> {
    if ((await pwa.install()) === 'manual') manualOpen = true;
  }

  const steps = $derived(pwa.platform === 'android' ? 'android' : 'desktop');
</script>

{#if pwa.offerInstall}
  <button class={['btn', { compact }]} type="button" onclick={install} data-testid="install">
    <Icon name="install" /><span>{t('install.action')}</span>
  </button>

  <Modal open={manualOpen} onclose={() => (manualOpen = false)} label={t('install.manualTitle')}>
    <h2>{t('install.manualTitle')}</h2>
    <p>{t('install.manualIntro')}</p>
    <ol data-testid="install-steps">
      <li>{t(`install.${steps}1`)}</li>
      <li>{t(`install.${steps}2`)}</li>
      <li>{t(`install.${steps}3`)}</li>
    </ol>
    <button class="btn" type="button" onclick={() => (manualOpen = false)}>{t('install.close')}</button>
  </Modal>
{/if}

<style>
  h2 {
    font-size: 1.25rem;
    line-height: 1.25;
  }
  ol {
    display: grid;
    gap: var(--s-2);
    padding-inline-start: 1.4rem;
    list-style: decimal;
  }
  .compact {
    white-space: nowrap;
  }
</style>
