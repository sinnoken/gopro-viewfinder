import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMING } from '../../src/camera/session';
import { Fleet } from '../../src/fleet/fleet';
import { memoryStore } from '../../src/lib/storage';
import { MockTransport } from '../../src/mock/mock-transport';
import { ready, rig, sent } from './helpers';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const keepAlives = (camera: Parameters<typeof sent>[0]): number => sent(camera).filter((m) => m === 'settings:5b 01 42').length;

describe('1. pairing takes time', () => {
  it('a first connection that needs 40 s for the pairing prompt still succeeds', async () => {
    const { session } = rig({ connectMs: 200, subscribeMs: 40_000 });
    void session.start();
    await vi.advanceTimersByTimeAsync(42_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('a manual retry gets the long allowance too', async () => {
    const { session, camera } = await ready();
    camera.setUnreachable(true);
    await vi.advanceTimersByTimeAsync(200);
    camera.setUnreachable(false);
    camera.config.subscribeMs = 40_000;
    void session.retryNow();
    await vi.advanceTimersByTimeAsync(42_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('still gives up on a connection that never completes, and automatic retries give up sooner', async () => {
    const { session, events } = rig({ connectMs: 10 * 60_000 });
    void session.start();
    await vi.advanceTimersByTimeAsync(TIMING.connectFirstMs - 1_000);
    expect(session.snapshot.phase).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1_100);
    expect(session.snapshot.phase).toBe('reconnecting');
    expect(events.filter((e) => e.type === 'connect-failed')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000 + TIMING.connectRetryMs + 200);
    expect(events.filter((e) => e.type === 'connect-failed')).toHaveLength(2);
    expect(TIMING.connectRetryMs).toBeLessThan(TIMING.connectFirstMs);
    session.dispose();
  });
});

describe('2. one GATT server per device', () => {
  it('a connect that outlives its timeout does not kill the attempt that replaces it', async () => {
    // The mock's pending connect ignores cancellation and completes at 70 s, after attempt 2 has started.
    const { session, camera } = rig({ connectMs: 70_000, uncancellableConnect: true });
    void session.start();
    await vi.advanceTimersByTimeAsync(75_000);
    expect(session.snapshot.phase).toBe('ready');
    const shot = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(500);
    expect((await shot).outcome).toBe('ok');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(camera.connected).toBe(true);
  });

  it('a timed-out connect is cancelled, not left running', async () => {
    const { session, camera } = rig({ connectMs: 10 * 60_000 });
    void session.start();
    await vi.advanceTimersByTimeAsync(TIMING.connectFirstMs + 100);
    session.dispose();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(camera.connected).toBe(false);
  });

  it('removing a camera mid-connect and adding it again yields one clean link', async () => {
    const config = { id: 'cam-a', name: 'GoPro 000a', modelId: 62, modelName: 'HERO12 Black', connectMs: 5_000, uncancellableConnect: true };
    const transport = new MockTransport({ pool: [config] });
    const fleet = new Fleet({ transport, store: memoryStore(), onChange: () => {} });
    expect(await fleet.add()).toBe('added');
    await vi.advanceTimersByTimeAsync(1_000);
    fleet.remove('cam-a');
    transport.offer('cam-a');
    expect(await fleet.add()).toBe('added');
    await vi.advanceTimersByTimeAsync(6_000);
    expect(fleet.cameras[0]!.snapshot.phase).toBe('ready');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fleet.cameras[0]!.snapshot.phase).toBe('ready');
    const shot = fleet.run('cam-a', { kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(500);
    expect((await shot).outcome).toBe('ok');
    expect(fleet.log.filter((e) => e.level === 'error')).toEqual([]);
    fleet.dispose();
  });

  it('disposing mid-connect leaves nothing connected', async () => {
    const { session, camera } = rig({ connectMs: 5_000, uncancellableConnect: true });
    void session.start();
    await vi.advanceTimersByTimeAsync(1_000);
    session.dispose();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(camera.connected).toBe(false);
  });
});

describe('3. keep-alive does not depend on hardware info arriving', () => {
  it('keeps the camera awake and fetches the model later when hardware info is refused at first', async () => {
    const { session, camera } = await ready({ hardwareInfoFailures: 1 });
    expect(session.snapshot.phase).toBe('ready');
    expect(session.snapshot.model).toBeNull();
    await vi.advanceTimersByTimeAsync(7_000);
    expect(keepAlives(camera)).toBeGreaterThanOrEqual(2);
    expect(session.snapshot.model?.modelName).toBe('HERO12 Black');
    expect(sent(camera).filter((m) => m === 'command:3c')).toHaveLength(2);
  });

  it('stops retrying hardware info after a few attempts and keeps sending keep-alives', async () => {
    const { session, camera } = await ready({ hardwareInfoFailures: 99 });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent(camera).filter((m) => m === 'command:3c')).toHaveLength(1 + TIMING.hardwareInfoRetryMs.length);
    expect(session.snapshot.phase).toBe('ready');
    expect(keepAlives(camera)).toBeGreaterThan(30);
  });

  it('stops keep-alives once a late hardware info shows a model of 50 or below', async () => {
    const { camera } = await ready({ hardwareInfoFailures: 1, modelId: 24, modelName: 'HERO5 Black', rejectsPresets: true });
    await vi.advanceTimersByTimeAsync(10_000);
    camera.received.length = 0;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(keepAlives(camera)).toBe(0);
  });
});

describe('4. liveness', () => {
  it('does not drop a camera that simply never answers keep-alives', async () => {
    const { session, camera, events } = await ready({ ignoresKeepAlive: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(events.some((e) => e.type === 'unresponsive')).toBe(false);
    expect(keepAlives(camera)).toBeGreaterThan(30);
    const shot = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(500);
    expect((await shot).outcome).toBe('ok');
  });

  it('counts any packet as a sign of life when keep-alive replies stop', async () => {
    const { session, camera } = await ready();
    await vi.advanceTimersByTimeAsync(7_000); // keep-alive replies have been seen
    const shot = session.run({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(500);
    await shot;
    camera.config.ignoresKeepAlive = true; // the recording camera still pushes its duration every second
    await vi.advanceTimersByTimeAsync(60_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(session.snapshot.recording).toBe(true);
  });

  it('still detects a camera that answered before and has now gone completely quiet', async () => {
    const { session, camera, events } = await ready();
    await vi.advanceTimersByTimeAsync(7_000);
    camera.config.mute = true;
    await vi.advanceTimersByTimeAsync(TIMING.keepAliveEveryMs * (TIMING.keepAliveMisses + 1) + TIMING.backgroundMs);
    expect(events).toContainEqual({ type: 'unresponsive' });
    expect(session.snapshot.phase).toBe('reconnecting');
  });
});

describe('5. a camera that stays silent on one request', () => {
  it('degrades to polling when status registration is never answered', async () => {
    const { session, camera, events } = rig({ silentOn: [0x53], batteryPercent: 41 });
    void session.start();
    await vi.advanceTimersByTimeAsync(TIMING.initMs + 1_500);
    expect(session.snapshot.phase).toBe('ready');
    expect(session.snapshot.status.batteryPercent).toBe(41);
    expect(events).toContainEqual({ type: 'push-unavailable' });
    camera.config.batteryPercent = 40;
    await vi.advanceTimersByTimeAsync(TIMING.pollEveryMs + 500);
    expect(session.snapshot.status.batteryPercent).toBe(40);
  });

  it('becomes ready without a model when hardware info is never answered', async () => {
    const { session, camera } = rig({ silentOn: [0x3c], batteryPercent: 77 });
    void session.start();
    await vi.advanceTimersByTimeAsync(TIMING.initMs + 1_500);
    expect(session.snapshot.phase).toBe('ready');
    expect(session.snapshot.model).toBeNull();
    expect(session.snapshot.status.batteryPercent).toBe(77);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(keepAlives(camera)).toBeGreaterThanOrEqual(1);
  });

  it('still fails when nothing at all answers', async () => {
    const { session, events } = rig({ mute: true });
    void session.start();
    await vi.advanceTimersByTimeAsync(TIMING.pairingMs + TIMING.initMs * 3 + 500);
    expect(session.snapshot.phase).toBe('reconnecting');
    expect(session.snapshot.lastError).toBe('init-failed');
    expect(events.some((e) => e.type === 'connected')).toBe(false);
    session.dispose();
  });
});

describe('8. coming back to the foreground', () => {
  it('retries a dropped camera at once and resets the backoff', async () => {
    const { session, camera } = await ready();
    camera.setUnreachable(true);
    await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000 + 1_500); // three failed retries, waiting 8 s for the fourth
    expect(session.snapshot.retryAttempt).toBe(4);
    camera.setUnreachable(false);
    session.resume();
    expect(session.snapshot.retryAttempt).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('also retries a camera whose automatic retries had run out', async () => {
    const { session, camera } = await ready();
    camera.setUnreachable(true);
    await vi.advanceTimersByTimeAsync(TIMING.backoffMs.reduce((a, b) => a + b, 0) + 5_000);
    expect(session.snapshot.phase).toBe('disconnected');
    camera.setUnreachable(false);
    session.resume();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('checks a link that looks connected and notices at once when it is dead', async () => {
    const { session, camera } = await ready({ ignoresKeepAlive: true });
    camera.config.mute = true; // the link died while the page was suspended, with no disconnect event
    session.resume();
    await vi.advanceTimersByTimeAsync(TIMING.backgroundMs + 100);
    expect(session.snapshot.phase).toBe('reconnecting');
  });

  it('leaves a healthy link and a sleeping camera alone', async () => {
    const { session, camera } = await ready();
    const count = camera.connectCount;
    session.resume();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.snapshot.phase).toBe('ready');
    const sleep = session.run({ kind: 'sleep' });
    await vi.advanceTimersByTimeAsync(500);
    await sleep;
    session.resume();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.snapshot.phase).toBe('sleeping');
    expect(camera.connectCount).toBe(count);
  });
});
