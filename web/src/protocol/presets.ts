/**
 * Factory preset ids. The high 16 bits are the family and the low 16 bits the
 * preset within it, so these must stay HEXADECIMAL: photo is 0x00010000
 * (65536), not 10000. The official SDK's test data has 65536 and 131072 as the
 * current photo and timelapse presets (statuses 94 and 95). Ids differ between
 * models, so what a camera offers comes from the camera itself (parsePresets);
 * this table is for one that doesn't tell.
 */
export type PresetFamily = 'video' | 'photo' | 'timelapse' | 'max' | 'quality';

export const PRESETS = [
  { id: 0, key: 'standard', family: 'video' },
  { id: 1, key: 'activity', family: 'video' },
  { id: 2, key: 'cinematic', family: 'video' },
  { id: 3, key: 'sloMo', family: 'video' },
  { id: 4, key: 'ultraSloMo', family: 'video' },
  { id: 5, key: 'basic', family: 'video' },
  { id: 0x00010000, key: 'photo', family: 'photo' },
  { id: 0x00010001, key: 'liveBurst', family: 'photo' },
  { id: 0x00010002, key: 'burst', family: 'photo' },
  { id: 0x00010003, key: 'nightPhoto', family: 'photo' },
  { id: 0x00020000, key: 'timeWarp', family: 'timelapse' },
  { id: 0x00020001, key: 'timeLapse', family: 'timelapse' },
  { id: 0x00020002, key: 'nightLapse', family: 'timelapse' },
  { id: 0x00030000, key: 'maxVideo', family: 'max' },
  { id: 0x00040000, key: 'maxPhoto', family: 'max' },
  { id: 0x00050000, key: 'maxTimewarp', family: 'max' },
  { id: 0xa0000, key: 'highestQuality', family: 'quality' },
  { id: 0xa0001, key: 'standardQuality', family: 'quality' },
  { id: 0xa0002, key: 'basicQuality', family: 'quality' },
] as const satisfies readonly { id: number; key: string; family: PresetFamily }[];

export type PresetDef = (typeof PRESETS)[number];

const BY_ID = new Map<number, PresetDef>(PRESETS.map((p) => [p.id, p]));

export function findPreset(id: number | undefined): PresetDef | null {
  return id === undefined ? null : (BY_ID.get(id) ?? null);
}

/** One preset as the camera lists it. */
export interface OfferedPreset {
  readonly id: number;
  readonly group: number;
  /** See StatusPatch.mode. */
  readonly mode: number;
  readonly title: number;
  readonly titleNumber: number;
  readonly userDefined: boolean;
  readonly customName: string;
}

/** NotifyPresetStatus { 1: groups { 1: id, 2: presets { 1: id, 2: mode, 3: title, 4: title number, 5: user defined, 10: name } } } */
export function parsePresets(body: Uint8Array): OfferedPreset[] {
  const out: OfferedPreset[] = [];
  for (const group of messages(readFields(body), 1)) {
    for (const p of messages(group, 2)) {
      const id = number(p, 1);
      if (id === undefined) continue;
      out.push({
        id,
        group: number(group, 1) ?? 0,
        mode: number(p, 2) ?? 0,
        title: number(p, 3) ?? 0,
        titleNumber: number(p, 4) ?? 0,
        userDefined: number(p, 5) === 1,
        customName: new TextDecoder().decode(p.findLast((f) => f.field === 10 && typeof f.value !== 'number')?.value as Uint8Array | undefined),
      });
    }
  }
  return out;
}

/** EnumPresetTitle, as far as HERO9, 10 and 12 use it for their own presets. */
const TITLES: Readonly<Record<number, string>> = {
  0: 'activity', 1: 'standard', 2: 'cinematic', 3: 'photo', 4: 'liveBurst', 5: 'burst', 6: 'nightPhoto', 7: 'timeWarp', 8: 'timeLapse', 9: 'nightLapse',
  10: 'video', 11: 'sloMo', 58: 'basic', 59: 'ultraSloMo', 76: 'starTrail', 77: 'lightPainting', 78: 'lightTrail',
};
export const TITLE_KEYS = Object.values(TITLES);

/** What to call a preset: the user's own name for it, or a dictionary key with the number that tells equal ones apart. */
export function presetName(id: number, offered: readonly OfferedPreset[] | null): { text: string } | { key: string; number: number } | null {
  const preset = offered?.find((p) => p.id === id);
  if (preset?.customName) return { text: preset.customName };
  const key = (preset && TITLES[preset.title]) ?? findPreset(id)?.key;
  return key ? { key, number: preset?.userDefined ? preset.titleNumber : 0 } : null;
}

/** What every camera offers. The user's own presets are left out: the same id is something else on another camera. Null when no camera tells. */
export function commonPresets(lists: readonly (readonly OfferedPreset[] | null)[]): OfferedPreset[] | null {
  const [first, ...others] = lists.filter((l) => l !== null);
  return first ? first.filter((p) => !p.userDefined && others.every((l) => l.some((q) => q.id === p.id && !q.userDefined))) : null;
}

// ---- just enough protobuf --------------------------------------------------

type Field = { field: number; value: number | Uint8Array };

const number = (fields: readonly Field[], field: number): number | undefined => {
  const value = fields.findLast((f) => f.field === field)?.value;
  return typeof value === 'number' ? value : undefined;
};
const messages = (fields: readonly Field[], field: number): Field[][] =>
  fields.flatMap((f) => (f.field === field && typeof f.value !== 'number' ? [readFields(f.value)] : []));

/** Like parseTlv: keeps what was read before a damaged tail, never throws. */
function readFields(bytes: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  const varint = (): number => {
    let value = 0;
    for (let factor = 1; i < bytes.length; factor *= 128) {
      const b = bytes[i++]!;
      value += (b & 0x7f) * factor;
      if (b < 0x80) return value;
    }
    return NaN;
  };
  while (i < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const type = tag % 8;
    if (type === 0) {
      const value = varint();
      if (Number.isNaN(value)) break;
      out.push({ field, value });
    } else if (type === 2) {
      const length = varint();
      const end = i + length;
      if (!(end <= bytes.length)) break;
      out.push({ field, value: bytes.subarray(i, end) });
      i = end;
    } else if (type === 1) i += 8;
    else if (type === 5) i += 4;
    else break;
  }
  return out;
}
