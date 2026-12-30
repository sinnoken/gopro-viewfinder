<script lang="ts">
  import type { Action } from '../../camera/types';
  import { PRESET_GROUP, type PresetGroupName } from '../../protocol/commands';
  import { PRESETS, type PresetFamily } from '../../protocol/presets';
  import { t } from '../i18n.svelte';
  import Modal from './Modal.svelte';

  let {
    open,
    title,
    onpick,
    onclose,
  }: { open: boolean; title: string; onpick: (action: Action) => void; onclose: () => void } = $props();

  const groups = Object.keys(PRESET_GROUP) as PresetGroupName[];
  const families: PresetFamily[] = ['video', 'photo', 'timelapse', 'max', 'quality'];
</script>

<Modal {open} {onclose} label={title}>
  <h2>{title}</h2>

  <section>
    <h3>{t('preset.groups')}</h3>
    <div class="grid">
      {#each groups as group (group)}
        <button class="btn solid" type="button" onclick={() => onpick({ kind: 'presetGroup', id: PRESET_GROUP[group] })}>
          {t(`preset.group.${group}`)}
        </button>
      {/each}
    </div>
  </section>

  {#each families as family (family)}
    <section>
      <h3>{t(`preset.family.${family}`)}</h3>
      <div class="grid">
        {#each PRESETS.filter((p) => p.family === family) as preset (preset.id)}
          <button class="btn" type="button" onclick={() => onpick({ kind: 'preset', id: preset.id })}>
            {t(`preset.${preset.key}`)}
          </button>
        {/each}
      </div>
    </section>
  {/each}

  <p class="note">{t('preset.note')}</p>
  <button class="btn" type="button" onclick={onclose}>{t('preset.close')}</button>
</Modal>

<style>
  h2 {
    font-size: 1.25rem;
    line-height: 1.25;
  }
  h3 {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink-2);
    margin-bottom: var(--s-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
    gap: var(--s-2);
  }
  .note {
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
</style>
