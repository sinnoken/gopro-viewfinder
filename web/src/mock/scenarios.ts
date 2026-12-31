import type { MockCameraConfig } from './mock-camera';

/**
 * Demo rigs for ?demo=1. Names, model ids and firmware strings are invented
 * for the simulation; they are not a statement about real cameras.
 */
const A: MockCameraConfig = {
  id: 'mock-a', name: 'GoPro 4821', modelId: 62, modelName: 'HERO12 Black', firmware: 'H23.01.02.32.00',
  batteryPercent: 86, remainingKb: 58_400_000, remainingVideoS: 9_240, presetId: 0, latencyMs: 45,
  settings: { 145: 7, 102: 8, 13: 1, 118: 4, 121: 0, 3: 6, 2: 1, 115: 3 },
};
const B: MockCameraConfig = {
  id: 'mock-b', name: 'GoPro 7306', modelId: 58, modelName: 'HERO11 Black', firmware: 'H22.01.02.32.00',
  batteryPercent: 12, remainingKb: 21_900_000, remainingVideoS: 3_480, presetId: 2, latencyMs: 80,
  settings: { 145: 7, 102: 8, 13: 1, 118: 5, 121: 4, 3: 6, 2: 1, 115: 3 },
};
const C: MockCameraConfig = {
  id: 'mock-c', name: 'GoPro 1159', modelId: 57, modelName: 'HERO10 Black', firmware: 'H21.01.01.62.00',
  batteryPercent: 54, hot: true, remainingKb: 7_300_000, remainingVideoS: 1_140, presetId: 1, latencyMs: 650,
  settings: { 145: 0, 102: 8, 13: 3, 118: 4, 121: 0, 3: 8, 2: 100, 115: 0 },
};
// A preset id outside our table, on purpose: the card must cope with presets the user made.
const D: MockCameraConfig = {
  id: 'mock-d', name: 'GoPro 0942', modelId: 55, modelName: 'HERO9 Black', firmware: 'HD9.01.01.72.00',
  batteryPercent: 71, charging: true, remainingKb: 118_000_000, remainingVideoS: 18_600, presetId: 123_456, latencyMs: 60,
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
