import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectLine } from '../../src/ble/connect-line';
import { TIMING } from '../../src/camera/session';
import { Fleet } from '../../src/fleet/fleet';
import { memoryStore } from '../../src/lib/storage';
import type { MockCameraConfig } from '../../src/mock/mock-camera';
import { MockTransport } from '../../src/mock/mock-transport';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const NEVER = 60 * 60_000;
const cam = (letter: string, extra: Partial<MockCameraConfig> = {}): MockCameraConfig => ({ id: letter, name: `GoPro ${letter}`, modelId: 62, modelName: 'HERO12 Black', connectMs: 1_000, ...extra });
async function fleetOf(...known: MockCameraConfig[]) {
  const transport = new MockTransport({ known, pool: [] });
  const fleet = new Fleet({ transport, store: memoryStore(), onChange: () => {} });
  await fleet.restoreKnown();
  const phase = (id: string) => fleet.cameras.find((c) => c.id === id)!.snapshot.phase;
  const logged = (key: string) => fleet.log.filter((e) => e.key === key);
  return { fleet, phase, logged, camera: (id: string) => transport.camera(id)! };
}

describe('the line', () => {
  it('lets one in at a time, urgent ones first, and forgets who gave up waiting', async () => {
    const line = new ConnectLine();
    const never = new AbortController().signal;
    const order: string[] = [];
    const leave = await line.enter(never);
    const enter = (name: string, urgent = false, signal = never) => line.enter(signal, urgent).then((l) => (order.push(name), l), () => (order.push(`${name} gave up`), () => {}));
    const gone = new AbortController();
    const a = enter('a'), b = enter('b', false, gone.signal), c = enter('c', true), d = enter('d', true);
    gone.abort(new Error('x'));
    await b;
    leave();
    leave(); // giving the place up twice must not let two in
    (await c)();
    (await d)();
    (await a)();
    expect(order).toEqual(['b gave up', 'c', 'd', 'a']);
    (await line.enter(never))();
  });
});

describe('several cameras', () => {
  it('connects them one after another', async () => {
    const { phase } = await fleetOf(cam('a'), cam('b'), cam('c'));
    await vi.advanceTimersByTimeAsync(1_050);
    expect(phase('b')).toBe('connecting');
    await vi.advanceTimersByTimeAsync(2_500);
    expect(['a', 'b', 'c'].map(phase)).toEqual(['ready', 'ready', 'ready']);
  });

  it('a camera waiting for the system to pair it holds up nobody', async () => {
    const { phase } = await fleetOf(cam('a', { subscribeMs: 40_000 }), cam('b'));
    await vi.advanceTimersByTimeAsync(3_000);
    expect([phase('a'), phase('b')]).toEqual(['connecting', 'ready']);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(phase('a')).toBe('ready');
  });

  it('a camera that is off costs the others one turn; the wait does not count against them', async () => {
    const { phase } = await fleetOf(cam('off', { connectMs: NEVER }), cam('b', { connectMs: TIMING.reachFirstMs - 1_000 }));
    await vi.advanceTimersByTimeAsync(2 * TIMING.reachFirstMs);
    expect(phase('b')).toBe('ready');
  });

  it('stops trying a camera out of reach while others are connected, until it is asked to', async () => {
    const { fleet, phase, logged, camera } = await fleetOf(cam('off', { connectMs: NEVER }), cam('b'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect([phase('off'), phase('b')]).toEqual(['disconnected', 'ready']);
    expect(logged('log.connectFailed')).toHaveLength(TIMING.silentAttempts);
    expect(logged('log.retryGaveWay')).toHaveLength(1);
    camera('off').config.connectMs = 1_000;
    void fleet.retry('off');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(phase('off')).toBe('ready');
  });

  it('keeps trying as before when it is the only camera', async () => {
    const { logged } = await fleetOf(cam('off', { connectMs: NEVER }));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(logged('log.connectFailed').length).toBe(TIMING.backoffMs.length + 1);
    expect(logged('log.retryGaveWay')).toHaveLength(0);
  });

  it('never gives up on a camera that is recording and has to be stopped', async () => {
    const { fleet, phase, camera, logged } = await fleetOf(cam('a'), cam('b'));
    await vi.advanceTimersByTimeAsync(4_000);
    void fleet.run('a', { kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(3_000);
    camera('a').config.connectMs = NEVER;
    camera('a').dropLink();
    await vi.advanceTimersByTimeAsync(500);
    void fleet.runAll({ kind: 'shutter', on: false });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(phase('a')).toBe('reconnecting');
    expect(logged('log.retryGaveWay')).toHaveLength(0);
    camera('a').config.connectMs = 1_000;
    await vi.advanceTimersByTimeAsync(TIMING.owedStopRetryMs + TIMING.reachRetryMs + 5_000);
    expect(camera('a').encoding).toBe(false);
    expect(phase('b')).toBe('ready');
  });
});
