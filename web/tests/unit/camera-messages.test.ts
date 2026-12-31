import { describe, expect, it } from 'vitest';
import recorded from '../../../shared/camera-messages.json';
import { decodeStatuses, parseHardwareInfo, parseResponse, parseTlv } from '../../src/protocol/responses';

/** What the cameras really sent. The app is tested against the same file. */
const body = (hex: string): Uint8Array => parseResponse(Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)))!.body;

describe('messages of real cameras', () => {
  it.each(recorded.hardwareInfo)('hardware info of $modelName', ({ hex, ...expected }) => {
    expect(parseHardwareInfo(body(hex))).toMatchObject(expected);
  });

  it.each(recorded.statuses)('all statuses of $camera', ({ hex, camera: _, mode: _mode, previewAvailable: _p, ...expected }) => {
    expect(decodeStatuses(parseTlv(body(hex)))).toMatchObject(expected);
  });

  it.each(recorded.recording.filter((r) => r.what === 'video'))('$camera records a video', ({ messages }) => {
    let status = {};
    messages.forEach((hex, second) => {
      status = { ...status, ...decodeStatuses(parseTlv(body(hex))) };
      const over = second === messages.length - 1;
      expect(status).toMatchObject({ encoding: !over, videoDurationS: over ? 0 : second });
    });
  });
});
