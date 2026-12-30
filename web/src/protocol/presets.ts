/**
 * Factory preset ids. The high 16 bits are the family and the low 16 bits the
 * preset within it, so these must stay HEXADECIMAL: photo is 0x00010000
 * (65536), not 10000. The official SDK's test data has 65536 and 131072 as the
 * current photo and timelapse presets (statuses 94 and 95). Open GoPro has no
 * full table: it reports presets per camera through a protobuf query, which is
 * out of scope here, so custom presets show as "Preset <id>".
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
