/**
 * Factory preset ids, from the behavioural spec. UNVERIFIED against the
 * official repository: Open GoPro treats presets as dynamic and reports them
 * per camera through a protobuf query, which is out of scope here. Custom
 * presets therefore show as "Preset <id>" rather than failing.
 */
export type PresetFamily = 'video' | 'photo' | 'timelapse' | 'max' | 'quality';

export interface PresetDef {
  readonly id: number;
  readonly key: string;
  readonly family: PresetFamily;
}

export const PRESETS: readonly PresetDef[] = [
  { id: 0, key: 'standard', family: 'video' },
  { id: 1, key: 'activity', family: 'video' },
  { id: 2, key: 'cinematic', family: 'video' },
  { id: 3, key: 'sloMo', family: 'video' },
  { id: 4, key: 'ultraSloMo', family: 'video' },
  { id: 5, key: 'basic', family: 'video' },
  { id: 10000, key: 'photo', family: 'photo' },
  { id: 10001, key: 'liveBurst', family: 'photo' },
  { id: 10002, key: 'burst', family: 'photo' },
  { id: 10003, key: 'nightPhoto', family: 'photo' },
  { id: 20000, key: 'timeWarp', family: 'timelapse' },
  { id: 20001, key: 'timeLapse', family: 'timelapse' },
  { id: 20002, key: 'nightLapse', family: 'timelapse' },
  { id: 30000, key: 'maxVideo', family: 'max' },
  { id: 40000, key: 'maxPhoto', family: 'max' },
  { id: 50000, key: 'maxTimewarp', family: 'max' },
  { id: 0xa0000, key: 'highestQuality', family: 'quality' },
  { id: 0xa0001, key: 'standardQuality', family: 'quality' },
  { id: 0xa0002, key: 'basicQuality', family: 'quality' },
];

const BY_ID = new Map(PRESETS.map((p) => [p.id, p]));

export function findPreset(id: number | undefined): PresetDef | null {
  return id === undefined ? null : (BY_ID.get(id) ?? null);
}
