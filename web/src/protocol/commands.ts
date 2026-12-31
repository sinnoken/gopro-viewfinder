import type { Channel } from './uuids';

/**
 * Command builders. Each returns the unframed payload (no length header),
 * the channel to write it to, and the id the camera echoes in its reply.
 *
 * Ids verified against open_gopro/models/constants/constants.py (CmdId,
 * QueryCmdId) and settings.py (LED = 91), except where marked UNVERIFIED.
 */
export interface Request {
  readonly channel: Channel;
  readonly payload: Uint8Array;
  /** First byte of the matching response on the notify characteristic. */
  readonly responseId: number;
}

export const CMD = {
  SET_SHUTTER: 0x01,
  SLEEP: 0x05,
  /** UNVERIFIED: not present in the official SDK constants; taken from the behavioural spec. */
  LOCATE: 0x16,
  SET_WIFI_AP: 0x17,
  TAG_HILIGHT: 0x18,
  GET_HARDWARE_INFO: 0x3c,
  LOAD_PRESET_GROUP: 0x3e,
  LOAD_PRESET: 0x40,
} as const;

export const QUERY = {
  GET_SETTING: 0x12,
  GET_STATUS: 0x13,
  REGISTER_SETTING: 0x52,
  REGISTER_STATUS: 0x53,
  SETTING_PUSH: 0x92,
  STATUS_PUSH: 0x93,
  /** Protobuf: feature and action take the places of id and result. */
  FEATURE: 0xf5,
  GET_PRESETS: 0x72,
  PRESETS: 0xf2,
} as const;

/** Setting 91 (LED) written with the special value 66 is the BLE keep-alive. */
export const SETTING_LED = 0x5b;
export const LED_KEEP_ALIVE = 0x42;

export const PRESET_GROUP = { video: 1000, photo: 1001, timelapse: 1002 } as const;
export type PresetGroupName = keyof typeof PRESET_GROUP;

const command = (...bytes: number[]): Request => ({
  channel: 'command',
  payload: Uint8Array.from(bytes),
  responseId: bytes[0]!,
});
const flag = (on: boolean): number => (on ? 1 : 0);

export const setShutter = (on: boolean): Request => command(CMD.SET_SHUTTER, 1, flag(on));
export const sleep = (): Request => command(CMD.SLEEP);
export const setLocate = (on: boolean): Request => command(CMD.LOCATE, 1, flag(on));
export const setWifiAp = (on: boolean): Request => command(CMD.SET_WIFI_AP, 1, flag(on));
export const tagHilight = (): Request => command(CMD.TAG_HILIGHT);
export const getHardwareInfo = (): Request => command(CMD.GET_HARDWARE_INFO);

export function loadPresetGroup(group: number): Request {
  assertUint(group, 0xffff, 'preset group');
  return command(CMD.LOAD_PRESET_GROUP, 2, group >> 8, group & 0xff);
}

export function loadPreset(preset: number): Request {
  assertUint(preset, 0xffffffff, 'preset');
  return command(
    CMD.LOAD_PRESET,
    4,
    (preset >>> 24) & 0xff,
    (preset >>> 16) & 0xff,
    (preset >>> 8) & 0xff,
    preset & 0xff,
  );
}

export const keepAlive = (): Request => ({
  channel: 'settings',
  payload: Uint8Array.of(SETTING_LED, 1, LED_KEEP_ALIVE),
  responseId: SETTING_LED,
});

/** Protobuf ids on the management channel (FeatureId / ActionId in the official SDK). */
export const MANAGEMENT = { FEATURE: 0x03, SET_PAIRING_STATE: 0x01, SET_PAIRING_STATE_RSP: 0x81 } as const;

/**
 * "Pairing complete": tells the camera to leave its pairing screen. The
 * official SDK sends it after every connect. Protobuf RequestPairingFinish:
 * field 1 (varint) result = SUCCESS (0); field 2 (string) phoneName, which must
 * not be empty but has no effect.
 */
export function pairingComplete(): Request {
  const name = new TextEncoder().encode('Multicam');
  return {
    channel: 'management',
    payload: Uint8Array.of(MANAGEMENT.FEATURE, MANAGEMENT.SET_PAIRING_STATE, 0x08, 0x00, 0x12, name.length, ...name),
    responseId: MANAGEMENT.FEATURE,
  };
}

function query(id: number, statusIds: readonly number[]): Request {
  for (const s of statusIds) assertUint(s, 0xff, 'status id');
  return { channel: 'query', payload: Uint8Array.of(id, ...statusIds), responseId: id };
}

/** No ids means "all statuses". */
export const getStatuses = (ids: readonly number[] = []): Request => query(QUERY.GET_STATUS, ids);
export const registerStatuses = (ids: readonly number[] = []): Request => query(QUERY.REGISTER_STATUS, ids);

/** The presets that this camera offers. An empty RequestGetPresetStatus: just once, no pushes. */
export const getPresets = (): Request => ({ channel: 'query', payload: Uint8Array.of(QUERY.FEATURE, QUERY.GET_PRESETS), responseId: QUERY.FEATURE });

export const getSettings = (ids: readonly number[]): Request => query(QUERY.GET_SETTING, ids);
export const registerSettings = (ids: readonly number[]): Request => query(QUERY.REGISTER_SETTING, ids);

function assertUint(value: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${what} out of range: ${value}`);
  }
}
