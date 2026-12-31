import type { MockCameraConfig, MockPreset } from './mock-camera';

/**
 * Demo rigs for ?demo=1. Names, model ids and firmware strings are invented
 * for the simulation; they are not a statement about real cameras.
 */
const list = (text: string): MockPreset[] => text.split(' ').map((p) => p.split('/').map(Number)).map(([id, mode, title]) => ({ id: id!, mode: mode!, title: title! }));
/** id/mode/title as HERO9, 10 and 12 list them, see shared/camera-messages.json. */
const HERO9 = list('0x0/12/1 0x1/12/0 0x2/12/2 0x3/27/11 0x10000/17/3 0x10001/25/4 0x10002/19/5 0x10003/18/6 0x20000/24/7 0x20001/13/8 0x20002/21/9');
const HERO10 = list('0x0/12/1 0x1/12/0 0x2/12/2 0x4/12/59 0x5/12/58 0x10000/16/3 0x10001/25/4 0x10002/19/5 0x10003/18/6 0x20000/24/7 0x20001/13/8 0x20002/26/9');
const HERO12 = list('0x0/12/10 0x10000/16/3 0x10002/19/5 0x10003/18/6 0x20000/24/7 0x20003/29/76 0x20004/30/77 0x20005/31/78 0x20001/13/8 0x20002/26/9');

const A: MockCameraConfig = {
  id: 'mock-a', name: 'GoPro 4821', modelId: 62, modelName: 'HERO12 Black', firmware: 'H23.01.02.32.00',
  batteryPercent: 86, remainingKb: 58_400_000, remainingVideoS: 9_240, presetId: 0, presets: HERO12, latencyMs: 45,
  settings: { 145: 7, 102: 8, 13: 1, 118: 4, 121: 0, 3: 6, 2: 1, 115: 3 },
};
const B: MockCameraConfig = {
  id: 'mock-b', name: 'GoPro 7306', modelId: 58, modelName: 'HERO11 Black', firmware: 'H22.01.02.32.00',
  batteryPercent: 12, remainingKb: 21_900_000, remainingVideoS: 3_480, presetId: 2, presets: HERO10, latencyMs: 80,
  settings: { 145: 7, 102: 8, 13: 1, 118: 5, 121: 4, 3: 6, 2: 1, 115: 3 },
};
const C: MockCameraConfig = {
  id: 'mock-c', name: 'GoPro 1159', modelId: 57, modelName: 'HERO10 Black', firmware: 'H21.01.01.62.00',
  batteryPercent: 54, hot: true, remainingKb: 7_300_000, remainingVideoS: 1_140, presetId: 1, presets: HERO10, refusesIdleStop: true, latencyMs: 650,
  settings: { 145: 0, 102: 8, 13: 3, 118: 4, 121: 0, 3: 8, 2: 100, 115: 0 },
};
// A preset that the user made and named.
const D: MockCameraConfig = {
  id: 'mock-d', name: 'GoPro 0942', modelId: 55, modelName: 'HERO9 Black', firmware: 'HD9.01.01.72.00',
  batteryPercent: 71, charging: true, remainingKb: 118_000_000, remainingVideoS: 18_600, presetId: 123_456, acceptsAnyPreset: true, presets: [...HERO9, { id: 123_456, mode: 12, title: 1, name: '滑雪' }], latencyMs: 60,
  settings: { 145: 57, 102: 8, 13: 4, 118: 6, 121: 8, 3: 1, 2: 9, 115: 4 },
};
const E: MockCameraConfig = {
  id: 'mock-e', name: 'GoPro 3370', modelId: 24, modelName: 'HERO5 Black', firmware: 'HD5.02.02.70.00',
  batteryPercent: 63, cold: true, remainingKb: 14_000_000, rejectsPresets: true, noPush: true, latencyMs: 110,
};
const F: MockCameraConfig = {
  id: 'mock-f', name: 'GoPro 5518', modelId: 65, modelName: 'HERO13 Black', firmware: 'H24.01.02.02.00',
  batteryPercent: 97, remainingKb: 240_000_000, remainingVideoS: 30_000, presetId: 3, latencyMs: 50,
};

export interface Scenario {
  known: MockCameraConfig[];
  pool: MockCameraConfig[];
}

export const SCENARIOS: Record<string, () => Scenario> = {
  /** Four healthy-ish cameras; two more waiting in the simulated chooser. */
  default: () => ({ known: [A, B, C, D].map(clone), pool: [E, F].map(clone) }),
  /** C refuses the shutter, D never answers it. */
  faults: () => ({
    known: [clone(A), clone(B), { ...clone(C), latencyMs: 60, shutterFault: 'error' }, { ...clone(D), shutterFault: 'silent' }],
    pool: [clone(E)],
  }),
  /** B's card is nearly full; it is recording and never answers the shutter. */
  stuck: () => ({ known: [clone(A), { ...clone(B), recordingForS: 600, remainingVideoS: 599, shutterFault: 'silent' }], pool: [] }),
  /** No battery in the cameras, only USB power. A says so; B is a model that only reports 0%. */
  usb: () => ({ known: [{ ...clone(A), batteryPercent: 0, noBattery: true }, { ...clone(B), batteryPercent: 0 }], pool: [] }),
  /** Nothing connected yet. */
  empty: () => ({ known: [], pool: [A, B, E].map(clone) }),
};

function clone(config: MockCameraConfig): MockCameraConfig {
  return { ...config };
}
