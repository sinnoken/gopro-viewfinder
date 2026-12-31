import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMING } from '../../src/camera/session';
import type { CommandResult } from '../../src/camera/types';
import { ready, rig, sent } from './helpers';

/** What was measured on HERO9, 10 and 12 (tools/probe) and is not in the documentation. */
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const VIDEO = { id: 0, mode: 12, title: 1 };
const PHOTO = { id: 0x10000, mode: 16, title: 3 };

async function settled(run: Promise<CommandResult>, ms = 4_000): Promise<string> {
  await vi.advanceTimersByTimeAsync(ms);
  return (await run).outcome;
}

describe('modes', () => {
  it('come from the camera, and are asked for again when the menu opens', async () => {
    const { session, camera } = await ready({ presets: [VIDEO] });
    expect(session.snapshot.presets).toMatchObject([VIDEO]);
    camera.config.presets = [VIDEO, PHOTO];
    session.readPresets();
    await vi.advanceTimersByTimeAsync(500);
    expect(session.snapshot.presets).toMatchObject([VIDEO, PHOTO]);
  });

  it('are not asked for on models before HERO9', async () => {
    const { session, camera } = await ready({ modelId: 50 });
    session.readPresets();
    await vi.advanceTimersByTimeAsync(500);
    expect(sent(camera).filter((m) => m.startsWith('query:f5'))).toEqual([]);
    expect(session.snapshot.presets).toBeNull();
  });

  it('a HERO9 says ok to one it does not have: that is no success', async () => {
    const { session } = await ready({ presets: [VIDEO, PHOTO], acceptsAnyPreset: true });
    expect(await settled(session.run({ kind: 'preset', id: 0x30000 }))).toBe('ignored');
    expect(await settled(session.run({ kind: 'preset', id: PHOTO.id }))).toBe('ok');
    expect(await settled(session.run({ kind: 'preset', id: PHOTO.id }))).toBe('ok'); // it is there already
  });
});

describe('a stop that a HERO10 refuses', () => {
  it('is fine when it was not recording', async () => {
    const { session } = await ready({ refusesIdleStop: true });
    expect(await settled(session.run({ kind: 'shutter', on: false }))).toBe('ok');
    expect(session.snapshot.stopPending).toBe(false);
  });

  it('still counts as refused while the camera goes on recording', async () => {
    const { session } = await ready({ recordingForS: 5, shutterFault: 'invalid' });
    expect(await settled(session.run({ kind: 'shutter', on: false }))).toBe('failed');
  });
});

describe('a photo', () => {
  it('is no recording, and is reported once the camera was seen taking it', async () => {
    const { session, events, snapshots } = await ready({ presetId: PHOTO.id });
    expect(await settled(session.run({ kind: 'shutter', on: true }), 1_000)).toBe('ok');
    expect(events.some((e) => e.type === 'photo')).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(events).toContainEqual({ type: 'photo', seen: true });
    expect(snapshots.some((s) => s.status.encoding)).toBe(true);
    expect(snapshots.some((s) => s.recording)).toBe(false);
    await vi.advanceTimersByTimeAsync(TIMING.photoStartMs);
    expect(events.filter((e) => e.type === 'photo')).toHaveLength(1);
  });

  it('that nobody saw is uncertain, not failed', async () => {
    const { session, camera, events } = await ready({ presetId: PHOTO.id });
    expect(await settled(session.run({ kind: 'shutter', on: true }), 1_000)).toBe('ok');
    camera.dropLink();
    expect(events).toContainEqual({ type: 'photo', seen: false });
  });

  it('is not waited for in a video mode', async () => {
    const { session, events } = await ready();
    await settled(session.run({ kind: 'shutter', on: true }), TIMING.photoStartMs + 1_000);
    expect(events.some((e) => e.type === 'photo')).toBe(false);
    expect(session.snapshot.recording).toBe(true);
  });
});

describe('connecting again', () => {
  it('says whether the camera was connected before: then pairing is not the problem', async () => {
    const { session, camera, events } = await ready();
    camera.config.connectFailures = 1;
    camera.dropLink();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(events.filter((e) => e.type === 'connect-failed')).toMatchObject([{ known: true }]);
    expect(session.snapshot.phase).toBe('ready');

    const first = rig({ connectFailures: 1 });
    void first.session.start();
    await vi.advanceTimersByTimeAsync(500);
    expect(first.events).toContainEqual(expect.objectContaining({ type: 'connect-failed', known: false }));
  });
});
