import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMING } from '../../src/camera/session';
import { OPTIONS, readout, SETTING, WATCHED_SETTINGS } from '../../src/protocol/readout';
import { ready, sent } from './helpers';

const S = SETTING;
const of = (...v: [number, number][]) => readout(new Map(v), (w) => w);

describe('what the camera is set to', () => {
  it('has the same option names as the app', () => {
    const app = JSON.parse(readFileSync(new URL('../../../app/src/main/res/raw/go_settings.json', import.meta.url), 'utf8')) as Record<string, { options: Record<string, string> }>;
    for (const id of WATCHED_SETTINGS) expect(OPTIONS[id], `setting ${id}`).toEqual(app[id]!.options);
  });
  // The same cases as the app's ReadoutTest
  it('reads every place', () =>
    expect(of([S.SHUTTER, 8], [S.ISO_MIN, 8], [S.ISO_MAX, 1], [S.EV, 5], [S.LENS, 8], [S.FPS, 8], [S.RESOLUTION, 26], [S.WHITE_BALANCE, 2])).toEqual({ shutter: '1/60', iso: '100–1600', ev: '−0.5', lens: 'leveled', fps: '30', resolution: '5.3K 8:7', whiteBalance: '5500K' }));
  it('leaves out what the camera does not tell, or tells in a way we do not know', () => {
    expect(new Set(Object.values(of()))).toEqual(new Set([null]));
    expect(of([S.SHUTTER, 250]).shutter).toBeNull();
  });
  it('prefers the newer ids', () => expect(of([S.LENS, 0], [S.DIGITAL_LENS, 9], [S.FPS, 5], [S.FRAME_RATE, 1])).toMatchObject({ lens: 'HyperView', fps: '120' }));
  it('joins the ISO limits', () => {
    expect(of([S.ISO_MIN, 2], [S.ISO_MAX, 2]).iso).toBe('400');
    expect(of([S.ISO_MAX, 1]).iso).toBe('1600');
    expect(of([S.ISO_MIN, 8], [S.ISO_MAX, 9]).iso).toBe('auto');
  });
  it('signs the EV', () => expect([0, 3, 4, 7].map((o) => of([S.EV, o]).ev)).toEqual(['+2', '+0.5', '0', '−1.5']));
  it('keeps the resolution short', () => expect([2, 101, 29].map((o) => of([S.RESOLUTION, o]).resolution)).toEqual(['4K', '5.3K', '4K 9:16']));
});

describe('asking for it', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const reads = (camera: Parameters<typeof sent>[0], id: string) => sent(camera).filter((m) => m.startsWith(`query:${id}`)).length;

  it('has it pushed, and reads again when the mode changes', async () => {
    const { session, camera } = await ready({ settings: { 145: 8 } });
    await vi.advanceTimersByTimeAsync(500);
    expect(session.snapshot.settings.get(145)).toBe(8);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(camera, '12')).toBe(0);
    camera.config.settings = { 145: 10 };
    void session.run({ kind: 'preset', id: 1 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(session.snapshot.settings.get(145)).toBe(10);
    session.dispose();
  });
  it('reads it now and then when the camera does not push', async () => {
    const { session, camera } = await ready({ noPush: true, settings: { 145: 8 } });
    await vi.advanceTimersByTimeAsync(1_000);
    camera.config.settings = { 145: 10 };
    await vi.advanceTimersByTimeAsync(TIMING.settingsEveryMs + 1_000);
    expect(session.snapshot.settings.get(145)).toBe(10);
    session.dispose();
  });
  it('a camera that refuses is as usable as before', async () => {
    const { session } = await ready({ refusesSettings: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready' });
    expect(session.snapshot.settings.size).toBe(0);
    session.dispose();
  });
});
