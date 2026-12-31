import { describe, expect, it } from 'vitest';
import recorded from '../../../shared/camera-messages.json';
import { isRecording } from '../../src/camera/rules';
import { commonPresets, parsePresets, PRESETS, presetName, TITLE_KEYS } from '../../src/protocol/presets';
import { decodeStatuses, parseHardwareInfo, parseResponse, parseTlv, type StatusPatch } from '../../src/protocol/responses';
import { DICT } from '../../src/ui/dict';

/** What the cameras really sent. The app is tested against the same file. */
const body = (hex: string): Uint8Array => parseResponse(Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)))!.body;
const lists = recorded.presets.map((p) => parsePresets(body(p.hex)));

describe('messages of real cameras', () => {
  it.each(recorded.hardwareInfo)('hardware info of $modelName', ({ hex, ...expected }) => {
    expect(parseHardwareInfo(body(hex))).toMatchObject(expected);
  });

  it.each(recorded.statuses)('all statuses of $camera', ({ hex, camera: _, previewAvailable: _p, ...expected }) => {
    expect(decodeStatuses(parseTlv(body(hex)))).toMatchObject(expected);
  });

  it.each(recorded.recording)('$camera: a $what', ({ what, mode, messages }) => {
    let status: StatusPatch = { mode };
    messages.forEach((hex, second) => {
      status = { ...status, ...decodeStatuses(parseTlv(body(hex))) };
      const over = second === messages.length - 1;
      expect(isRecording(status), hex).toBe(what === 'video' && !over);
      if (what === 'video') expect(status.videoDurationS).toBe(over ? 0 : second);
    });
  });
});

describe('the presets of real cameras', () => {
  it.each(recorded.presets)('$camera', ({ hex, presets }) => {
    expect(parsePresets(body(hex))).toMatchObject(presets);
  });

  it('are named as in the usual table, except where a camera calls its own differently', () => {
    const different = lists.flatMap((list, i) =>
      list.flatMap((p) => {
        const usual = PRESETS.find((q) => q.id === p.id)?.key;
        const name = presetName(p.id, list);
        return name && 'key' in name && name.key !== usual ? [`${recorded.presets[i]!.camera} ${name.key}`] : [];
      }),
    );
    expect(different).toEqual(['HERO12 video', 'HERO12 starTrail', 'HERO12 lightPainting', 'HERO12 lightTrail']);
  });

  it('that all of them have', () => {
    expect(commonPresets(lists)!.map((p) => p.id)).toEqual([0, 0x10000, 0x10002, 0x10003, 0x20000, 0x20001, 0x20002]);
    expect(commonPresets([null, lists[2]!])).toHaveLength(10);
    expect(commonPresets([null])).toBeNull();
    expect(commonPresets([])).toBeNull();
  });

  it('made by the user, encoded by the official package', () => {
    const own = parsePresets(body('f5f20a3108e807121608feffffff07100c1801200228015206e6bb91e99baa121408882710ffffffffffffffffff01180120022801'));
    expect(own.map((p) => presetName(p.id, own))).toEqual([{ text: '滑雪' }, { key: 'standard', number: 2 }]);
    expect(commonPresets([own, own])).toEqual([]);
  });

  it('survive a message that was cut off', () => {
    const whole = body(recorded.presets[0]!.hex);
    for (let n = 0; n < whole.length; n += 1) expect(() => parsePresets(whole.subarray(0, n))).not.toThrow();
  });

  it('all have a name in the dictionary', () => {
    for (const key of TITLE_KEYS) expect(DICT.en).toHaveProperty(`preset.${key}`);
  });
});
