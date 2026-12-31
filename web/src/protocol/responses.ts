/**
 * Response and status parsing. Formats verified against the official SDK:
 * responses are [id, status, ...body]; status bodies are TLV triples
 * (id, length, big-endian value); hardware info layout from
 * open_gopro/api/ble_commands.py (GET_HW_INFO).
 */

/** ErrorCode in the official SDK: 0 success, 1 error, 2 invalid parameter. */
export const RESULT_OK = 0;
export const RESULT_INVALID = 2;

export interface Response {
  readonly id: number;
  readonly status: number;
  readonly body: Uint8Array;
}

export function parseResponse(message: Uint8Array): Response | null {
  if (message.length < 2) return null;
  return { id: message[0]!, status: message[1]!, body: message.subarray(2) };
}

export const STATUS = {
  BATTERY_PRESENT: 1,
  BATTERY_BARS: 2,
  OVERHEATING: 6,
  BUSY: 8,
  ENCODING: 10,
  VIDEO_DURATION: 13,
  REMAINING_VIDEO_TIME: 35,
  LOCATE: 45,
  SD_REMAINING_KB: 54,
  AP_MODE: 69,
  BATTERY_PERCENT: 70,
  COLD: 85,
  MODE: 89,
  ACTIVE_PRESET: 97,
} as const;

/** Battery bars value that means "charging" (InternalBatteryBars.CHARGING). */
export const BATTERY_BARS_CHARGING = 4;

/** Statuses this app displays. */
export const WATCHED_STATUSES: readonly number[] = [
  STATUS.BATTERY_PRESENT,
  STATUS.BATTERY_BARS,
  STATUS.OVERHEATING,
  STATUS.BUSY,
  STATUS.ENCODING,
  STATUS.VIDEO_DURATION,
  STATUS.REMAINING_VIDEO_TIME,
  STATUS.LOCATE,
  STATUS.SD_REMAINING_KB,
  STATUS.AP_MODE,
  STATUS.BATTERY_PERCENT,
  STATUS.COLD,
  STATUS.MODE,
  STATUS.ACTIVE_PRESET,
];

/**
 * Parse TLV triples. Tolerant: a truncated tail ends parsing and keeps what
 * was read; it never throws.
 */
export function parseTlv(body: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  let i = 0;
  while (i + 2 <= body.length) {
    const id = body[i]!;
    const len = body[i + 1]!;
    const start = i + 2;
    if (start + len > body.length) break;
    out.set(id, body.subarray(start, start + len));
    i = start + len;
  }
  return out;
}

/** Big-endian unsigned integer of 0..8 bytes. Returns null when it cannot be represented safely. */
export function readUint(bytes: Uint8Array): number | null {
  if (bytes.length === 0 || bytes.length > 8) return null;
  let value = 0;
  for (const b of bytes) value = value * 256 + b;
  return Number.isSafeInteger(value) ? value : null;
}

/** Decoded view of the statuses this app shows. Every field is optional: cameras differ. */
export interface StatusPatch {
  batteryPresent?: boolean;
  batteryBars?: number;
  charging?: boolean;
  batteryPercent?: number;
  hot?: boolean;
  cold?: boolean;
  busy?: boolean;
  encoding?: boolean;
  videoDurationS?: number;
  remainingVideoS?: number;
  remainingKb?: number;
  apOn?: boolean;
  locating?: boolean;
  /** What the preset does (EnumFlatMode in the official SDK). The preset's id doesn't tell: 0x20002 takes photos on a HERO9, a video on a HERO10. */
  mode?: number;
  presetId?: number;
}

export function decodeStatuses(tlv: Map<number, Uint8Array>): StatusPatch {
  const patch: StatusPatch = {};
  const num = (id: number): number | null => {
    const raw = tlv.get(id);
    return raw ? readUint(raw) : null;
  };
  const bool = (id: number): boolean | null => {
    const n = num(id);
    return n === null ? null : n !== 0;
  };
  let v: number | null;
  let b: boolean | null;
  if ((v = num(STATUS.BATTERY_BARS)) !== null) {
    patch.batteryBars = v;
    patch.charging = v === BATTERY_BARS_CHARGING;
  }
  if ((v = num(STATUS.BATTERY_PERCENT)) !== null) patch.batteryPercent = Math.min(100, v);
  if ((b = bool(STATUS.BATTERY_PRESENT)) !== null) patch.batteryPresent = b;
  if ((b = bool(STATUS.OVERHEATING)) !== null) patch.hot = b;
  if ((b = bool(STATUS.COLD)) !== null) patch.cold = b;
  if ((b = bool(STATUS.BUSY)) !== null) patch.busy = b;
  if ((b = bool(STATUS.ENCODING)) !== null) patch.encoding = b;
  if ((v = num(STATUS.VIDEO_DURATION)) !== null) patch.videoDurationS = v;
  if ((v = num(STATUS.REMAINING_VIDEO_TIME)) !== null) patch.remainingVideoS = v;
  if ((v = num(STATUS.SD_REMAINING_KB)) !== null) patch.remainingKb = v;
  if ((b = bool(STATUS.AP_MODE)) !== null) patch.apOn = b;
  if ((b = bool(STATUS.LOCATE)) !== null) patch.locating = b;
  if ((v = num(STATUS.MODE)) !== null) patch.mode = v;
  if ((v = num(STATUS.ACTIVE_PRESET)) !== null) patch.presetId = v;
  return patch;
}

export interface HardwareInfo {
  modelId: number;
  modelName: string;
  firmware: string;
  serial: string;
}

/**
 * Body of a GET_HARDWARE_INFO response (after id and status):
 * len(4) model_number:u32, len name, len(4) board_type, len firmware,
 * len serial, len ap_ssid, len ap_mac. AP fields are skipped on purpose.
 */
export function parseHardwareInfo(body: Uint8Array): HardwareInfo | null {
  let i = 0;
  const field = (): Uint8Array | null => {
    if (i >= body.length) return null;
    const len = body[i]!;
    if (i + 1 + len > body.length) return null;
    const out = body.subarray(i + 1, i + 1 + len);
    i += 1 + len;
    return out;
  };
  const text = (bytes: Uint8Array): string =>
    new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\0+$/, '');

  const model = field();
  const name = field();
  if (!model || !name) return null;
  const modelId = readUint(model);
  if (modelId === null) return null;
  field(); // board type
  const firmware = field();
  const serial = field();
  return {
    modelId,
    modelName: text(name),
    firmware: firmware ? text(firmware) : '',
    serial: serial ? text(serial) : '',
  };
}
