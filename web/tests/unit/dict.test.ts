import { describe, expect, it } from 'vitest';
import { PRESETS } from '../../src/protocol/presets';
import { DICT, translate } from '../../src/ui/dict';

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('dictionary', () => {
  it('has the same keys and placeholders in both languages', () => {
    expect(Object.keys(DICT.en).sort()).toEqual(Object.keys(DICT['zh-TW']).sort());
    for (const key of Object.keys(DICT.en) as (keyof typeof DICT.en)[]) {
      expect(placeholders(DICT.en[key]), key).toEqual(placeholders(DICT['zh-TW'][key]));
    }
  });

  it('names every preset', () => {
    for (const p of PRESETS) expect(DICT.en).toHaveProperty(`preset.${p.key}`);
  });

  it('resolves nested action keys and falls back to the key itself', () => {
    expect(translate('zh-TW', 'log.cmd.failed', { action: 'action.shutterOn', code: 2 })).toBe('開拍：相機拒絕（代碼 2）');
    expect(translate('en', 'no.such.key')).toBe('no.such.key');
    expect(translate('en', 'cam.unit', {})).toBe('Cam ');
  });

  it('treats markup in parameters as plain characters', () => {
    expect(translate('en', 'log.connected', { model: '<img onerror=x>' })).toBe('Connected (<img onerror=x>)');
  });
});
