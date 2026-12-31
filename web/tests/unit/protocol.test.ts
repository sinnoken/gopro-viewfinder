import { describe, expect, it } from 'vitest';
import * as cmd from '../../src/protocol/commands';
import { findPreset, PRESETS } from '../../src/protocol/presets';
import {
  decodeStatuses,
  parseHardwareInfo,
  parseResponse,
  parseTlv,
  readUint,
  STATUS,
} from '../../src/protocol/responses';
import { CHARACTERISTICS } from '../../src/protocol/uuids';

const hex = (r: cmd.Request): string => [...r.payload].map((b) => b.toString(16).padStart(2, '0')).join(' ');

describe('command payloads (no length header)', () => {
  it.each([
    ['shutter on', cmd.setShutter(true), '01 01 01', 'command', 0x01],
    ['shutter off', cmd.setShutter(false), '01 01 00', 'command', 0x01],
    ['sleep', cmd.sleep(), '05', 'command', 0x05],
    ['locate on', cmd.setLocate(true), '16 01 01', 'command', 0x16],
    ['locate off', cmd.setLocate(false), '16 01 00', 'command', 0x16],
    ['AP on', cmd.setWifiAp(true), '17 01 01', 'command', 0x17],
    ['AP off', cmd.setWifiAp(false), '17 01 00', 'command', 0x17],
    ['hilight', cmd.tagHilight(), '18', 'command', 0x18],
    ['hardware info', cmd.getHardwareInfo(), '3c', 'command', 0x3c],
    ['keep-alive', cmd.keepAlive(), '5b 01 42', 'settings', 0x5b],
    ['register all', cmd.registerStatuses(), '53', 'query', 0x53],
    ['get some', cmd.getStatuses([2, 70, 97]), '13 02 46 61', 'query', 0x13],
    ['group video', cmd.loadPresetGroup(cmd.PRESET_GROUP.video), '3e 02 03 e8', 'command', 0x3e],
    ['group photo', cmd.loadPresetGroup(cmd.PRESET_GROUP.photo), '3e 02 03 e9', 'command', 0x3e],
    ['group timelapse', cmd.loadPresetGroup(cmd.PRESET_GROUP.timelapse), '3e 02 03 ea', 'command', 0x3e],
    ['preset 0', cmd.loadPreset(0), '40 04 00 00 00 00', 'command', 0x40],
    ['preset liveBurst', cmd.loadPreset(findPreset(0x00010001)!.id), '40 04 00 01 00 01', 'command', 0x40],
    ['pairing complete', cmd.pairingComplete(), '03 01 08 00 12 08 4d 75 6c 74 69 63 61 6d', 'management', 0x03],
    ['preset 0xA0002', cmd.loadPreset(0xa0002), '40 04 00 0a 00 02', 'command', 0x40],
    ['preset max u32', cmd.loadPreset(0xffffffff), '40 04 ff ff ff ff', 'command', 0x40],
  ])('%s', (_name, request, bytes, channel, responseId) => {
    expect(hex(request)).toBe(bytes);
    expect(request.channel).toBe(channel);
    expect(request.responseId).toBe(responseId);
  });

  it('rejects out-of-range arguments', () => {
    expect(() => cmd.loadPreset(-1)).toThrow(RangeError);
    expect(() => cmd.loadPreset(2 ** 32)).toThrow(RangeError);
    expect(() => cmd.loadPresetGroup(70000)).toThrow(RangeError);
    expect(() => cmd.getStatuses([256])).toThrow(RangeError);
  });

  it('maps channels to the 72..77 characteristics', () => {
    expect(CHARACTERISTICS.command.write).toBe('b5f90072-aa8d-11e3-9046-0002a5d5c51b');
    expect(CHARACTERISTICS.command.notify).toBe('b5f90073-aa8d-11e3-9046-0002a5d5c51b');
    expect(CHARACTERISTICS.settings.write).toMatch(/^b5f90074/);
    expect(CHARACTERISTICS.settings.notify).toMatch(/^b5f90075/);
    expect(CHARACTERISTICS.query.write).toMatch(/^b5f90076/);
    expect(CHARACTERISTICS.query.notify).toMatch(/^b5f90077/);
  });
});

describe('status parsing', () => {
  it('uses the status ids of the official documentation', () => {
    expect(STATUS).toEqual({
      BATTERY_PRESENT: 1, BATTERY_BARS: 2, OVERHEATING: 6, BUSY: 8, ENCODING: 10, VIDEO_DURATION: 13, REMAINING_VIDEO_TIME: 35,
      LOCATE: 45, SD_REMAINING_KB: 54, AP_MODE: 69, BATTERY_PERCENT: 70, COLD: 85, MODE: 89, ACTIVE_PRESET: 97,
    });
  });

  it('parses TLV triples with 1, 4 and 8 byte values', () => {
    const body = Uint8Array.of(70, 1, 55, 13, 4, 0, 0, 1, 44, 54, 8, 0, 0, 0, 0, 3, 0x7b, 0x2c, 0x80, 2, 1, 4, 10, 1, 1);
    const s = decodeStatuses(parseTlv(body));
    expect(s).toMatchObject({
      batteryPercent: 55,
      videoDurationS: 300,
      remainingKb: 0x037b2c80,
      batteryBars: 4,
      charging: true,
      encoding: true,
    });
  });

  it('keeps what it read when the tail is truncated and never throws', () => {
    const s = decodeStatuses(parseTlv(Uint8Array.of(70, 1, 9, 13, 4, 0, 0)));
    expect(s).toEqual({ batteryPercent: 9 });
    expect(parseTlv(Uint8Array.of(70)).size).toBe(0);
    expect(parseTlv(new Uint8Array(0)).size).toBe(0);
  });

  it('ignores unknown ids and zero-length values', () => {
    const s = decodeStatuses(parseTlv(Uint8Array.of(200, 2, 1, 2, STATUS.OVERHEATING, 0, STATUS.COLD, 1, 1)));
    expect(s).toEqual({ cold: true });
  });

  it('only marks charging for battery bars 4', () => {
    expect(decodeStatuses(parseTlv(Uint8Array.of(2, 1, 3))).charging).toBe(false);
  });

  it('reads unsigned integers safely', () => {
    expect(readUint(Uint8Array.of(0xff, 0xff, 0xff, 0xff))).toBe(4294967295);
    expect(readUint(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff))).toBeNull();
    expect(readUint(new Uint8Array(9))).toBeNull();
  });

  it('splits a response into id, status and body', () => {
    expect(parseResponse(Uint8Array.of(0x01, 0x02))).toEqual({ id: 1, status: 2, body: new Uint8Array(0) });
    expect(parseResponse(Uint8Array.of(0x01))).toBeNull();
  });
});

describe('hardware info', () => {
  const text = (s: string): number[] => [s.length, ...new TextEncoder().encode(s)];
  const body = Uint8Array.of(4, 0, 0, 0, 62, ...text('HERO12 Black'), 4, 0, 0, 0, 5, ...text('H23.01.02.32.00'), ...text('C3501324500000'), ...text('GP24500000'), ...text('065747046ceb'));

  it('parses model id, name, firmware and serial', () => {
    expect(parseHardwareInfo(body)).toEqual({
      modelId: 62,
      modelName: 'HERO12 Black',
      firmware: 'H23.01.02.32.00',
      serial: 'C3501324500000',
    });
  });

  it('returns null for a truncated body and tolerates missing tail fields', () => {
    expect(parseHardwareInfo(body.subarray(0, 8))).toBeNull();
    expect(parseHardwareInfo(new Uint8Array(0))).toBeNull();
    expect(parseHardwareInfo(body.subarray(0, 18))).toMatchObject({ modelId: 62, firmware: '' });
  });
});

describe('presets', () => {
  it('has the ids from the spec', () => {
    expect(PRESETS.map((p) => p.id)).toEqual([
      0, 1, 2, 3, 4, 5, 65536, 65537, 65538, 65539, 131072, 131073, 131074, 196608, 262144, 327680, 0xa0000, 0xa0001, 0xa0002,
    ]);
  });
  it('returns null, not a crash, for unknown or missing ids', () => {
    expect(findPreset(123456)).toBeNull();
    expect(findPreset(undefined)).toBeNull();
    expect(findPreset(65537)?.key).toBe('liveBurst');
  });
});
