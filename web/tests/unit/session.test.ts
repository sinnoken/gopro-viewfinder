import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMING } from '../../src/camera/session';
import type { MockCamera } from '../../src/mock/mock-camera';
import { fragment } from '../../src/protocol/framing';
import { ready, rig, sent } from './helpers';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('initialisation', () => {
  it('reads hardware info, registers for status pushes and becomes ready', async () => {
    const { session, camera, events } = await ready({ batteryPercent: 86, presetId: 2 });
    const s = session.snapshot;
    expect(s.phase).toBe('ready');
    expect(s.model).toMatchObject({ modelId: 62, modelName: 'HERO12 Black' });
    expect(s.status).toMatchObject({ batteryPercent: 86, presetId: 2, encoding: false, charging: false });
    expect(sent(camera).slice(0, 3)).toEqual(['management:03 01 08 00 12 08 4d 75 6c 74 69 63 61 6d', 'command:3c', 'query:53 01 02 06 08 0a 0d 23 2d 36 45 46 55 59 61']);
    expect(events).toContainEqual({ type: 'connected', model: 'HERO12 Black' });
  });

  it('reassembles a status reply that arrives in several notifications', async () => {
    // 12 statuses need well over one 20-byte packet; the mock sends one packet per timer tick.
    const { session } = await ready({ remainingKb: 58_400_000 });
    expect(session.snapshot.status.remainingKb).toBe(58_400_000);
    expect(session.snapshot.status.remainingVideoS).toBe(7200);
  });

  it('retries registration without the active preset when the camera rejects it (HERO5)', async () => {
    const { session, camera, events } = await ready({ modelId: 24, modelName: 'HERO5 Black', rejectsPresets: true });
    expect(session.snapshot.phase).toBe('ready');
    expect(session.snapshot.presetStatusSupported).toBe(false);
    expect(session.snapshot.status.presetId).toBeUndefined();
    expect(sent(camera)).toContain('query:53 01 02 06 08 0a 0d 23 2d 36 45 46 55');
    expect(events).toContainEqual({ type: 'preset-status-unsupported' });
  });

  it('falls back to polling when registration is refused', async () => {
    const { session, camera, events } = await ready({ noPush: true, batteryPercent: 40 });
    expect(session.snapshot.status.batteryPercent).toBe(40);
    expect(events).toContainEqual({ type: 'push-unavailable' });
    camera.config.batteryPercent = 39;
    await vi.advanceTimersByTimeAsync(TIMING.pollEveryMs + 500);
    expect(session.snapshot.status.batteryPercent).toBe(39);
  });
});

describe('keep-alive', () => {
  it('sends 5B 01 42 on the settings channel every 3 s for model ids above 50', async () => {
    const { camera } = await ready({ modelId: 51 });
    camera.received.length = 0;
    await vi.advanceTimersByTimeAsync(9_500);
    expect(sent(camera)).toEqual(['settings:5b 01 42', 'settings:5b 01 42', 'settings:5b 01 42']);
  });

  it('sends none for model id 50 and below', async () => {
    const { camera } = await ready({ modelId: 50 });
    camera.received.length = 0;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent(camera)).toEqual([]);
  });
});

describe('commands', () => {
  it('reports ok only after the camera answers with status 0', async () => {
    const { session, camera } = await ready({ latencyMs: 200 });
    let result: unknown = null;
    void session.run({ kind: 'shutter', on: true }).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(100);
    expect(sent(camera).at(-1)).toBe('command:01 01 01');
    expect(result).toBeNull(); // written, not yet acknowledged: must not count as success
    await vi.advanceTimersByTimeAsync(200);
    expect(result).toMatchObject({ cameraId: 'cam-1', outcome: 'ok' });
  });

  it.each([
    ['error', 1],
    ['invalid', 2],
  ] as const)('reports failed with the status code when the camera answers %s', async (fault, code) => {
    const { session } = await ready({ shutterFault: fault });
    const pending = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(await pending).toMatchObject({ outcome: 'failed', code });
    expect(session.snapshot.recording).toBe(false);
  });

  it('reports timeout when the camera never answers', async () => {
    const { session } = await ready({ shutterFault: 'silent' });
    const pending = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(TIMING.shutterMs + 10);
    expect(await pending).toMatchObject({ outcome: 'timeout' });
    expect(session.snapshot.phase).toBe('ready');
  });

  it('reports offline without writing when the camera is not connected', async () => {
    const { session, camera } = rig({ connectFailures: 99 });
    void session.start();
    await vi.advanceTimersByTimeAsync(500);
    expect(await session.run({ kind: 'shutter', on: true })).toMatchObject({ outcome: 'offline' });
    expect(camera.received).toEqual([]);
    session.dispose();
  });

  it('reports offline when the link drops while a command is waiting for its answer', async () => {
    const { session, camera } = await ready({ latencyMs: 1_000 });
    const pending = session.run({ kind: 'hilight' });
    await vi.advanceTimersByTimeAsync(100);
    camera.dropLink();
    expect(await pending).toMatchObject({ outcome: 'offline' });
    session.dispose();
  });

  it('sends the shutter ahead of queued work and without waiting for a slow status poll', async () => {
    const { session, camera } = await ready({ noPush: true, latencyMs: 1_500, modelId: 40 });
    camera.received.length = 0;
    // The periodic poll goes out and the slow camera sits on it.
    for (let i = 0; i < 100 && !sent(camera).some((m) => m.startsWith('query:13')); i++) {
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(sent(camera)).toHaveLength(1);
    const preset = session.run({ kind: 'preset', id: 1 });
    const shutter = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(5);
    const after = sent(camera);
    expect(after.at(-1)).toBe('command:01 01 01');
    expect(after.filter((m) => m.startsWith('command:40'))).toEqual([]); // preset still queued behind the shutter
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await shutter).toMatchObject({ outcome: 'ok' });
    expect((await preset).outcome).toBe('failed'); // the mock refuses presets while encoding
    session.dispose();
  });

  it('builds preset and Wi-Fi commands with the documented bytes', async () => {
    const { session, camera } = await ready({ modelId: 40 });
    camera.received.length = 0;
    const all = Promise.all([
      session.run({ kind: 'preset', id: 0x00010001 }),
      session.run({ kind: 'presetGroup', id: 1002 }),
      session.run({ kind: 'wifi', on: true }),
      session.run({ kind: 'locate', on: true }),
    ]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await all).map((r) => r.outcome)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(sent(camera).filter((m) => m.startsWith('command:'))).toEqual(['command:40 04 00 01 00 01', 'command:3e 02 03 ea', 'command:17 01 01', 'command:16 01 01']);
    expect(session.snapshot.status).toMatchObject({ apOn: true, locating: true, presetId: 131073 });
  });
});

describe('recording state', () => {
  it('follows the encoding status and tracks elapsed time from the camera duration', async () => {
    const { session } = await ready();
    const run = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(300);
    await run;
    expect(session.snapshot.recording).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    const s = session.snapshot;
    expect(s.status.videoDurationS).toBeGreaterThanOrEqual(4);
    expect(Date.now() - s.recordingSince!).toBeGreaterThanOrEqual(4_000);
    expect(Date.now() - s.recordingSince!).toBeLessThan(6_500);
  });

  it('is not recording when encoding is 0 even if a stale duration is non-zero', async () => {
    // Regression: the original inferred recording from duration != 0 alone.
    const { session, camera } = await ready();
    const push = Uint8Array.of(0x93, 0, 10, 1, 0, 13, 4, 0, 0, 0, 42);
    for (const p of fragment(push)) camera.emitRaw('query', p);
    expect(session.snapshot.status.videoDurationS).toBe(42);
    expect(session.snapshot.recording).toBe(false);
    expect(session.snapshot.recordingSince).toBeNull();
  });

  it('falls back to duration only when the camera never reported encoding', async () => {
    const { session, camera } = rig();
    void session.start();
    await vi.advanceTimersByTimeAsync(130); // connected, replies not yet in
    for (const p of fragment(Uint8Array.of(0x93, 0, 13, 4, 0, 0, 0, 7))) camera.emitRaw('query', p);
    expect(session.snapshot.status.encoding).toBeUndefined();
    expect(session.snapshot.recording).toBe(true);
    session.dispose();
  });
});

describe('interleaved notifications', () => {
  it('keeps a command reply intact while a long status push arrives on another characteristic', async () => {
    const { session, camera } = await ready({ modelId: 40 });
    const statusPush = Uint8Array.of(0x93, 0, 70, 1, 33, 54, 8, 0, 0, 0, 0, 0, 0x98, 0x96, 0x80, 13, 4, 0, 0, 0, 0, 97, 4, 0, 1, 0, 0, 10, 1, 0);
    const [q1, q2] = fragment(statusPush);
    const pending = session.run({ kind: 'wifi', on: true });
    await vi.advanceTimersByTimeAsync(1);
    camera.emitRaw('query', q1!);
    camera.emitRaw('command', Uint8Array.of(0x02, 0x17, 0x00)); // the command reply lands mid-push
    camera.emitRaw('query', q2!);
    expect(await pending).toMatchObject({ outcome: 'ok' });
    expect(session.snapshot.status).toMatchObject({ batteryPercent: 33, remainingKb: 10_000_000, presetId: 65536 });
  });

  it('logs a protocol error for garbage instead of throwing', async () => {
    const { session, camera, events } = await ready({ modelId: 40 });
    camera.emitRaw('query', Uint8Array.of(0x85, 1, 2, 3));
    camera.emitRaw('command', new Uint8Array(0));
    camera.emitRaw('command', Uint8Array.of(0x01, 0x01));
    expect(events.filter((e) => e.type === 'protocol-error')).toHaveLength(3);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('ignores an answer with the wrong id', async () => {
    const { session, camera } = await ready({ shutterFault: 'silent', modelId: 40 });
    const pending = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(10);
    camera.emitRaw('command', Uint8Array.of(0x02, 0x18, 0x00)); // a hilight reply is not a shutter reply
    camera.emitRaw('settings', Uint8Array.of(0x02, 0x01, 0x00)); // right id, wrong characteristic
    await vi.advanceTimersByTimeAsync(TIMING.shutterMs);
    expect((await pending).outcome).toBe('timeout');
  });
});

describe('disconnect and reconnect', () => {
  it('keeps the camera, backs off and reconnects on its own', async () => {
    const { session, camera, events } = await ready();
    camera.config.connectFailures = 2;
    camera.dropLink();
    expect(session.snapshot.phase).toBe('reconnecting');
    expect(session.snapshot.retryAttempt).toBe(1);
    expect(session.snapshot.retryAt).toBe(Date.now() + 1_000);
    expect(session.snapshot.model?.modelName).toBe('HERO12 Black'); // last known details stay visible

    await vi.advanceTimersByTimeAsync(1_000 + 200); // attempt 1 fails
    expect(session.snapshot.retryAttempt).toBe(2);
    await vi.advanceTimersByTimeAsync(2_000 + 200); // attempt 2 fails
    expect(session.snapshot.retryAttempt).toBe(3);
    await vi.advanceTimersByTimeAsync(4_000 + 2_000); // attempt 3 succeeds
    expect(session.snapshot.phase).toBe('ready');
    expect(session.snapshot.retryAttempt).toBe(0);
    expect(events.filter((e) => e.type === 'retry-scheduled').map((e) => (e as { delayMs: number }).delayMs)).toEqual([1_000, 2_000, 4_000]);
  });

  it('gives up after the backoff schedule and still allows a manual retry', async () => {
    const { session, camera, events } = await ready();
    camera.setUnreachable(true);
    await vi.advanceTimersByTimeAsync(TIMING.backoffMs.reduce((a, b) => a + b, 0) + 5_000);
    expect(session.snapshot.phase).toBe('disconnected');
    expect(events).toContainEqual({ type: 'retry-exhausted' });

    camera.setUnreachable(false);
    const retry = session.retryNow();
    expect(session.snapshot.phase).toBe('connecting');
    await vi.advanceTimersByTimeAsync(2_000);
    await retry;
    expect(session.snapshot.phase).toBe('ready');
  });

  it('manual retry cancels the scheduled automatic one', async () => {
    const { session, camera } = await ready();
    camera.dropLink();
    const before = camera.connectCount;
    const retry = session.retryNow();
    await vi.advanceTimersByTimeAsync(3_000);
    await retry;
    expect(session.snapshot.phase).toBe('ready');
    expect(camera.connectCount).toBe(before + 1);
  });

  it('retries when the first connection fails', async () => {
    const { session, events } = rig({ connectFailures: 1 });
    void session.start();
    await vi.advanceTimersByTimeAsync(200);
    expect(session.snapshot.phase).toBe('reconnecting');
    expect(session.snapshot.lastError).toBe('connect-failed');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(events.some((e) => e.type === 'connect-failed')).toBe(true);
  });

  it('retries when the link drops in the middle of initialisation', async () => {
    const { session, camera } = rig({ latencyMs: 300 });
    void session.start();
    await vi.advanceTimersByTimeAsync(200);
    camera.dropLink();
    await vi.advanceTimersByTimeAsync(1);
    expect(session.snapshot.phase).toBe('reconnecting');
    expect(session.snapshot.lastError).toBe('init-failed');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('sleep ends in a sleeping state with no automatic reconnect, and wakes on manual retry', async () => {
    const { session, camera } = await ready();
    const before = camera.connectCount;
    const pending = session.run({ kind: 'sleep' });
    await vi.advanceTimersByTimeAsync(300);
    expect(await pending).toMatchObject({ outcome: 'ok' });
    expect(session.snapshot.phase).toBe('sleeping');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(camera.connectCount).toBe(before);
    const retry = session.retryNow();
    await vi.advanceTimersByTimeAsync(2_000);
    await retry;
    expect(session.snapshot.phase).toBe('ready');
  });

  it('stops all timers on dispose', async () => {
    const { session, camera } = await ready();
    session.dispose();
    camera.received.length = 0;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(camera.received).toEqual([]);
    expect(camera.connected).toBe(false);
  });
});

describe('status registration that goes unanswered', () => {
  const registers = (camera: MockCamera) => sent(camera).filter((m) => m.startsWith('query:53')).length;
  const polls = (camera: MockCamera) => sent(camera).filter((m) => m.startsWith('query:13')).length;

  it('is tried again, and polling stops once it works', async () => {
    const { session, camera, events } = rig({ silentOn: [0x53] });
    void session.start();
    await vi.advanceTimersByTimeAsync(TIMING.initMs + 1_500);
    camera.config.silentOn = [];
    await vi.advanceTimersByTimeAsync(TIMING.registerRetryMs[0] + 500);
    expect(events).toContainEqual({ type: 'push-restored' });
    const before = polls(camera);
    camera.set({ batteryPercent: 12 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(polls(camera)).toBe(before);
    expect(session.snapshot.status.batteryPercent).toBe(12);
    session.dispose();
  });

  it('is given up after a few tries, and not repeated for a camera that refuses', async () => {
    const silent = rig({ silentOn: [0x53] });
    void silent.session.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(registers(silent.camera)).toBe(1 + TIMING.registerRetryMs.length);
    silent.session.dispose();
    const refusing = await ready({ noPush: true });
    const before = registers(refusing.camera);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(registers(refusing.camera)).toBe(before);
    refusing.session.dispose();
  });
});

describe('manual retry during an automatic attempt', () => {
  it('starts over at once, without a failure report', async () => {
    const { session, camera, events } = await ready();
    camera.config.connectMs = 24_000; // the automatic attempt hangs
    camera.dropLink();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(session.snapshot.phase).toBe('reconnecting');
    camera.config.connectMs = 100;
    void session.retryNow();
    expect(session.snapshot.phase).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready', retryAttempt: 0 });
    expect(events.some((e) => e.type === 'connect-failed')).toBe(false);
  });

  it('can still be stopped, and coming back to the page does not restart an attempt', async () => {
    const { session, camera } = await ready();
    camera.config.connectMs = 24_000;
    camera.dropLink();
    await vi.advanceTimersByTimeAsync(2_000);
    const before = camera.connectCount;
    session.resume();
    await vi.advanceTimersByTimeAsync(100);
    expect(camera.connectCount).toBe(before);
    void session.retryNow();
    session.stopRetrying();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(session.snapshot.phase).toBe('disconnected');
    expect(camera.connected).toBe(false);
  });
});

describe('a camera that needs a moment to start recording', () => {
  it.each([
    ['before the start is answered', 30],
    ['after the start is answered', 200],
  ])('is stopped by a stop %s', async (_, gap) => {
    const { session, camera } = await ready({ startDelayMs: 900 });
    void session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(gap);
    void session.run({ kind: 'shutter', on: false });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(camera.encoding).toBe(false);
    expect(session.snapshot).toMatchObject({ phase: 'ready', recording: false, stopPending: false });
    session.dispose();
  });

  it('is marked as possibly recording when lost, whatever a poll said meanwhile, and the stop follows', async () => {
    for (let offset = 0; offset < 2_000; offset += 100) {
      const { session, camera } = await ready({ startDelayMs: 700, noPush: true });
      await vi.advanceTimersByTimeAsync(offset);
      void session.run({ kind: 'shutter', on: true });
      await vi.advanceTimersByTimeAsync(740);
      expect(camera.encoding).toBe(true);
      camera.setUnreachable(true);
      expect(session.snapshot.mayStillRecord).toBe(true);
      expect((await session.run({ kind: 'shutter', on: false })).outcome).toBe('queued');
      camera.setUnreachable(false);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(camera.encoding).toBe(false);
      session.dispose();
    }
  });

  it('a start that led to no recording is not held against the camera', async () => {
    const { session, camera } = await ready({ startDelayMs: 60_000 }); // like a photo: never encodes
    void session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(TIMING.startSettleMs + 500);
    camera.dropLink();
    expect(session.snapshot).toMatchObject({ mayStillRecord: false, stoppable: false });
    session.dispose();
  });

  it('a normal stop is reported without delay', async () => {
    const { session } = await ready();
    void session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(300);
    const stop = session.run({ kind: 'shutter', on: false });
    await vi.advanceTimersByTimeAsync(200);
    expect(await stop).toMatchObject({ outcome: 'ok' });
    session.dispose();
  });
});
