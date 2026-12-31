/**
 * What the camera is set to: shutter, ISO and so on. The same values, names and
 * order as in the Android app (quick/Readout.kt); tests/unit/readout.test.ts
 * compares the option names with the app's go_settings.json.
 *
 * These are settings: on "Auto" a camera never reports what it picked. 145,
 * 102, 13, 118 and 115 are missing in GoPro's documentation, yet the cameras
 * report them.
 */
export const SETTING = {
  SHUTTER: 145,
  ISO_MIN: 102,
  ISO_MAX: 13,
  EV: 118,
  DIGITAL_LENS: 229,
  LENS: 121,
  FRAME_RATE: 234,
  FPS: 3,
  RESOLUTION: 2,
  WHITE_BALANCE: 115,
} as const;

export const WATCHED_SETTINGS: readonly number[] = Object.values(SETTING);

export const OPTIONS: Readonly<Record<number, Readonly<Record<number, string>>>> = {
  [SETTING.SHUTTER]: { 0: 'Auto', 3: '1/24', 4: '1/25', 5: '1/30', 6: '1/48', 7: '1/50', 8: '1/60', 10: '1/90', 11: '1/96', 12: '1/100', 13: '1/120', 15: '1/180', 16: '1/192', 17: '1/200', 18: '1/240', 20: '1/360', 21: '1/400', 22: '1/480', 23: '1/960', 24: '1/1920', 25: '1/384', 27: '1/720', 28: '1/800', 29: '1/1600', 30: '1/3200', 31: '1/3840', 32: '1/768', 33: '1/1536', 34: '1/3072', 35: '1/36', 36: '1/72', 37: '1/144', 38: '1/288', 39: '1/576', 40: '1/1152', 41: '1/2304', 42: '1/4608', 43: '1/6144', 44: '1/75', 45: '1/150', 46: '1/300', 47: '1/600', 48: '1/1200', 49: '1/2400', 50: '1/4800', 51: '1/6400', 52: '1/45', 53: '1/1440', 54: '1/2880', 55: '1/5760', 56: '1/7680', 57: 'Auto Cinematic', 58: '1/450', 59: '1/540', 60: '1/900', 61: '1/1080', 62: '1/1800', 63: '1/2160', 64: '1/3600', 65: '1/4320', 66: '1/7200', 67: '1/8640' },
  [SETTING.ISO_MIN]: { 0: '6400', 1: '1600', 2: '400', 3: '3200', 4: '800', 7: '200', 8: '100', 9: 'Auto' },
  [SETTING.ISO_MAX]: { 0: '6400', 1: '1600', 2: '400', 3: '3200', 4: '800', 5: '1200', 6: '1000', 7: '200', 8: '100', 9: 'Auto' },
  [SETTING.EV]: { 0: '2.0', 1: '1.5', 2: '1.0', 3: '0.5', 4: '0.0', 5: '-0.5', 6: '-1.0', 7: '-1.5', 8: '-2.0' },
  [SETTING.DIGITAL_LENS]: { 0: 'Wide', 2: 'Narrow', 3: 'SuperView', 4: 'Linear', 8: 'Linear + Horizon Leveling', 9: 'HyperView', 10: 'Linear + Horizon Lock', 12: 'Ultra SuperView', 13: 'Ultra Wide', 100: 'Ultra HyperView' },
  [SETTING.LENS]: { 0: 'Wide', 2: 'Narrow', 3: 'Superview', 4: 'Linear', 6: 'Narrow', 7: 'Max SuperView', 8: 'Linear + Horizon Leveling', 9: 'HyperView', 10: 'Linear + Horizon Lock', 11: 'Max HyperView', 12: 'Ultra SuperView', 13: 'Ultra Wide', 104: 'Ultra HyperView' },
  [SETTING.FRAME_RATE]: { 0: '240', 1: '120', 2: '100', 5: '60', 6: '50', 8: '30', 9: '25', 10: '24', 13: '200', 15: '400', 16: '360', 17: '300' },
  [SETTING.FPS]: { 0: '240', 1: '120', 2: '100', 3: '90', 4: '80', 5: '60', 6: '50', 7: '48', 8: '30', 9: '25', 10: '24', 11: '15', 12: '12.5', 13: '200' },
  [SETTING.RESOLUTION]: { 1: '4K', 2: '4K SuperView', 4: '2.7K', 5: '2.7K SuperView', 6: '2.7K 4:3', 7: '1440', 8: '1080 SuperView', 9: '1080', 10: '960', 11: '720 SuperView', 12: '720', 13: 'WVGA', 17: '480', 18: '4K 4:3', 21: '5.6K', 24: '5K', 25: '5K 4:3', 26: '5.3K 8:7', 27: '5.3K 4:3', 28: '4K 8:7', 29: '4K 9:16', 30: '1080 9:16', 37: '4K 1:1', 38: '900', 100: '5.3K', 101: '5.3K 16:9', 102: '4K 16:9', 103: '4K 4:3', 104: '2.7K 16:9', 105: '2.7K 4:3', 106: '1080 16:9', 107: '5.3K', 108: '4K', 109: '4K', 110: '1080', 111: '2.7K' },
  [SETTING.WHITE_BALANCE]: { 0: 'Auto', 2: '5500K', 3: '6500K', 4: 'Native', 5: '4000K', 7: '6000K', 8: '2300K', 9: '2800K', 10: '3200K', 11: '4500K', 12: '5000K' },
};

/** Option names that are words, for the dictionary. All others are shown as they are. */
export type OptionWord = 'auto' | 'native' | 'wide' | 'narrow' | 'linear' | 'leveled' | 'locked';
const WORDS: Readonly<Record<string, OptionWord>> = {
  Auto: 'auto', 'Auto Cinematic': 'auto', Native: 'native', Wide: 'wide', Narrow: 'narrow', Linear: 'linear',
  'Linear + Horizon Leveling': 'leveled', 'Linear + Horizon Lock': 'locked',
};

/** In the order of the app's strip, around battery and time. */
export const READOUT = ['shutter', 'iso', 'ev', 'lens', 'fps', 'resolution', 'whiteBalance'] as const;
export type ReadoutKey = (typeof READOUT)[number];

/** Setting id to option id, as the camera reports them. */
export type SettingValues = ReadonlyMap<number, number>;

/** null where the camera doesn't tell. `word` translates the few names that are words. */
export function readout(values: SettingValues, word: (w: OptionWord) => string): Record<ReadoutKey, string | null> {
  const name = (id: number): string | null => {
    const option = values.get(id);
    return option === undefined ? null : (OPTIONS[id]?.[option] ?? null);
  };
  const say = (n: string | null): string | null => (n === null ? null : WORDS[n] ? word(WORDS[n]) : n === 'Superview' ? 'SuperView' : n);
  const min = name(SETTING.ISO_MIN), max = name(SETTING.ISO_MAX);
  const ev = name(SETTING.EV)?.replace(/\.0$/, '') ?? null;
  return {
    shutter: say(name(SETTING.SHUTTER)),
    iso: max === null ? say(min) : min === null || min === max || min === 'Auto' || max === 'Auto' ? say(max) : `${min}–${max}`,
    ev: ev === null || ev === '0' ? ev : ev.startsWith('-') ? ev.replace('-', '−') : `+${ev}`,
    lens: say(name(SETTING.DIGITAL_LENS) ?? name(SETTING.LENS)),
    fps: name(SETTING.FRAME_RATE) ?? name(SETTING.FPS),
    // The lens has its own place, and 16:9 is what everybody expects
    resolution: name(SETTING.RESOLUTION)?.replace(/ SuperView$/, '').replace(/ 16:9$/, '') ?? null,
    whiteBalance: say(name(SETTING.WHITE_BALANCE)),
  };
}
