<script lang="ts">
  import type { Action } from '../../camera/types';
  import { PRESET_GROUP, type PresetGroupName } from '../../protocol/commands';
  import { findPreset, presetName, PRESETS, type OfferedPreset, type PresetFamily } from '../../protocol/presets';
  import type { Key } from '../dict';
  import { t } from '../i18n.svelte';
  import Modal from './Modal.svelte';

  let {
    open,
    title,
    offered,
    all,
    onpick,
    onclose,
  }: { open: boolean; title: string; offered: readonly OfferedPreset[] | null; all: boolean; onpick: (action: Action) => void; onclose: () => void } = $props();

  const groups = Object.keys(PRESET_GROUP) as PresetGroupName[];
  const families: PresetFamily[] = ['video', 'photo', 'timelapse', 'max', 'quality'];
  const familyOf = (group: number): PresetFamily | 'other' => groups.find((g) => PRESET_GROUP[g] === group) ?? 'other';

  function label(id: number): string {
    // For all cameras the usual name, as they may call the same mode differently
    const name = presetName(id, all && findPreset(id) ? null : offered);
    if (!name) return t('cam.presetUnknown', { id });
    return 'text' in name ? name.text : t(`preset.${name.key}` as Key) + (name.number ? ` ${name.number}` : '');
  }

  /** What the cameras say they have; the usual presets while none does. */
  const sections = $derived(
    [...families, 'other' as const]
      .map((family) => ({ family, ids: offered ? offered.filter((p) => familyOf(p.group) === family).map((p) => p.id) : PRESETS.filter((p) => p.family === family).map((p) => p.id) }))
      .filter((s) => s.ids.length > 0),
  );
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

  {#each sections as { family, ids } (family)}
    <section>
      <h3>{t(`preset.family.${family}`)}</h3>
      <div class="grid">
        {#each ids as id (id)}
          <button class="btn" type="button" onclick={() => onpick({ kind: 'preset', id })}>
            {label(id)}
          </button>
        {/each}
      </div>
    </section>
  {/each}

  <p class="note">{t(offered ? (all ? 'preset.noteAll' : 'preset.noteOne') : 'preset.note')}</p>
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
