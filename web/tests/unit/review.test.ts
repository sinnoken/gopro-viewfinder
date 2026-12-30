import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceHandle } from '../../src/ble/transport';
import { WebBluetoothDevice } from '../../src/ble/web-bluetooth';
import { CameraSession, TIMING } from '../../src/camera/session';
import type { SessionEvent } from '../../src/camera/types';
import { Fleet } from '../../src/fleet/fleet';
import { memoryStore } from '../../src/lib/storage';
import { MockCamera, type MockCameraConfig } from '../../src/mock/mock-camera';
import { MockTransport } from '../../src/mock/mock-transport';
import { loadPreset } from '../../src/protocol/commands';
import { findPreset, PRESETS } from '../../src/protocol/presets';
import { fakeDevice } from './fake-gatt';
import { hex, ready, rig, sent } from './helpers';

/** Regressions from the review of PR #1. Numbers are the review's. */

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const shutters = (camera: MockCamera): string[] => sent(camera).filter((m) => m.startsWith('command:01'));
const ON = 'command:01 01 01';
const OFF = 'command:01 01 00';

/** A mock camera whose writes can be held up, as on a congested radio. */
async function stalling(config: Partial<MockCameraConfig> = {}) {
  const camera = new MockCamera({ id: 'x', name: 'GoPro 1', modelId: 62, modelName: 'HERO12 Black', ...config });
  const radio = { stalled: false, held: [] as (() => void)[], recover: () => {} };
  radio.recover = () => {
    radio.stalled = false;
    for (const release of radio.held.splice(0)) release();
  };
  const device: DeviceHandle = {
    id: camera.id,
    name: camera.name,
    forget: () => camera.forget(),
    connect: async (listeners, signal) => {
      const link = await camera.connect(listeners, signal);
      return {
        supports: (channel) => link.supports(channel),
        close: () => link.close(),
        write: async (channel, packet) => {
          if (radio.stalled) await new Promise<void>((resolve) => radio.held.push(resolve));
          return link.write(channel, packet);
        },
      };
    },
  };
  const events: SessionEvent[] = [];
  const session = new CameraSession(device, { onChange: () => {}, onEvent: (e) => void events.push(e) });
  const started = session.start();
  await wait(1_000);
  await started;
  return { camera, session, radio, events };
}

async function recording(config: Partial<MockCameraConfig> = {}) {
  const r = await ready(config);
  const run = r.session.run({ kind: 'shutter', on: true });
  await wait(500);
  expect((await run).outcome).toBe('ok');
  expect(r.camera.encoding).toBe(true);
  return r;
}

describe('1. preset ids on the wire', () => {
  it.each([
    ['photo', '40 04 00 01 00 00'],
    ['nightPhoto', '40 04 00 01 00 03'],
    ['timeWarp', '40 04 00 02 00 00'],
    ['timeLapse', '40 04 00 02 00 01'],
    ['nightLapse', '40 04 00 02 00 02'],
    ['maxVideo', '40 04 00 03 00 00'],
    ['maxPhoto', '40 04 00 04 00 00'],
    ['maxTimewarp', '40 04 00 05 00 00'],
    ['highestQuality', '40 04 00 0a 00 00'],
  ])('%s', (key, bytes) => {
    expect(hex([...loadPreset(PRESETS.find((p) => p.key === key)!.id).payload])).toBe(bytes);
  });

  it('names the presets the official SDK test data reports for photo and timelapse', () => {
    expect(findPreset(65536)?.key).toBe('photo');
    expect(findPreset(131072)?.key).toBe('timeWarp');
  });
});

describe('2. a command reported as timed out is not sent later', () => {
  it('drops a shutter that was still waiting for the radio', async () => {
    const { camera, session, radio } = await stalling();
    radio.stalled = true;
    const stuck = session.run({ kind: 'hilight' });
    await wait(TIMING.commandMs + 10);
    expect((await stuck).outcome).toBe('timeout');
    const shutter = session.run({ kind: 'shutter', on: true });
    await wait(TIMING.shutterMs + 10);
    expect((await shutter).outcome).toBe('timeout');
    radio.recover();
    await wait(2_000);
    expect(shutters(camera)).toEqual([]);
    expect(camera.encoding).toBe(false);
    session.dispose();
  });
});

describe('3. a sleeping or switched-off camera is left alone', () => {
  it('treats a link that drops before the answer to sleep as asleep', async () => {
    const { session, camera } = await ready({ sleepsWithoutReply: true });
    const connects = camera.connectCount;
    const result = session.run({ kind: 'sleep' });
    await wait(500);
    expect((await result).outcome).toBe('ok');
    expect(session.snapshot.phase).toBe('sleeping');
    session.resume();
    await wait(120_000);
    expect(camera.connectCount).toBe(connects);
  });

  it('also when the link drops only after the sleep command timed out', async () => {
    const { session, camera } = await ready({ silentOn: [0x05] });
    const result = session.run({ kind: 'sleep' });
    await wait(TIMING.commandMs + 10);
    expect((await result).outcome).toBe('timeout');
    const connects = camera.connectCount;
    camera.dropLink();
    await wait(60_000);
    expect(session.snapshot.phase).toBe('sleeping');
    expect(camera.connectCount).toBe(connects);
  });

  it('reconnects as usual when the link drops long after an unanswered sleep, or after another command', async () => {
    const late = await ready({ silentOn: [0x05] });
    void late.session.run({ kind: 'sleep' });
    await wait(TIMING.sleepGraceMs + 1_000);
    late.camera.dropLink();
    expect(late.session.snapshot.phase).toBe('reconnecting');
    late.session.dispose();

    const awake = await ready({ silentOn: [0x05] });
    void awake.session.run({ kind: 'sleep' });
    await wait(TIMING.commandMs + 10);
    void awake.session.run({ kind: 'wifi', on: true });
    await wait(200);
    awake.camera.dropLink();
    expect(awake.session.snapshot.phase).toBe('reconnecting');
    awake.session.dispose();
  });

  it('stops reconnecting on request, also on return to the foreground, until retried by hand', async () => {
    const { session, camera, events } = await ready();
    camera.dropLink();
    const connects = camera.connectCount;
    session.stopRetrying();
    expect(session.snapshot).toMatchObject({ phase: 'disconnected', retryAt: null });
    session.resume();
    await wait(120_000);
    expect(camera.connectCount).toBe(connects);
    expect(events).toContainEqual({ type: 'retry-stopped' });
    void session.retryNow();
    await wait(1_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('can be stopped in the middle of an attempt', async () => {
    const { session, camera } = rig({ connectMs: 20_000 });
    void session.start();
    await wait(1_000);
    session.stopRetrying();
    await wait(60_000);
    expect(session.snapshot.phase).toBe('disconnected');
    expect(camera.connected).toBe(false);
    expect(camera.connectCount).toBe(1);
  });
});

describe('4. a camera lost while recording', () => {
  it('is marked as possibly recording, and an owed stop is delivered after the reconnect', async () => {
    const { session, camera, events } = await recording();
    camera.dropLink();
    expect(session.snapshot).toMatchObject({ mayStillRecord: true, stopPending: false, stoppable: true });
    expect((await session.run({ kind: 'shutter', on: false })).outcome).toBe('queued');
    expect(session.snapshot.stopPending).toBe(true);
    await wait(3_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready', recording: false, mayStillRecord: false, stopPending: false });
    expect(camera.encoding).toBe(false);
    expect(events).toContainEqual({ type: 'owed-stop', ok: true });
  });

  it('is not stopped when nobody asked for it, or when the stop was cancelled', async () => {
    const { session, camera } = await recording();
    camera.dropLink();
    await wait(3_000);
    expect(camera.encoding).toBe(true);
    camera.dropLink();
    await session.run({ kind: 'shutter', on: false });
    session.cancelStop();
    await wait(3_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready', recording: true, stopPending: false });
    expect(shutters(camera)).toEqual([ON]);
  });

  it('a later start voids the owed stop, even one pressed while still disconnected', async () => {
    const { session, camera } = await recording();
    camera.dropLink();
    await session.run({ kind: 'shutter', on: false });
    expect((await session.run({ kind: 'shutter', on: true })).outcome).toBe('offline');
    await wait(3_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready', stopPending: false });
    expect(camera.encoding).toBe(true);
  });

  it('sends nothing when the camera turns out to have stopped by itself', async () => {
    const { session, camera } = await recording();
    camera.dropLink();
    await session.run({ kind: 'shutter', on: false });
    camera.stopByHand();
    await wait(3_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready', stopPending: false });
    expect(shutters(camera)).toEqual([ON]);
  });

  it('does not queue a stop for a camera known to be idle', async () => {
    const { session, camera } = await ready();
    camera.dropLink();
    expect(session.snapshot).toMatchObject({ mayStillRecord: false, stoppable: false });
    expect((await session.run({ kind: 'shutter', on: false })).outcome).toBe('offline');
    expect(session.snapshot.stopPending).toBe(false);
    session.dispose();
  });

  it('counts a start whose effect was never reported as possibly recording', async () => {
    const { session, camera } = await ready({ latencyMs: 400 });
    const start = session.run({ kind: 'shutter', on: true });
    await wait(100);
    camera.dropLink();
    expect((await start).outcome).toBe('offline');
    expect(session.snapshot.mayStillRecord).toBe(true);
    session.dispose();
  });

  it('queues a stop that was in flight when the link dropped', async () => {
    const { session, camera } = await recording({ latencyMs: 300 });
    const stop = session.run({ kind: 'shutter', on: false });
    await wait(50);
    camera.dropLink();
    expect((await stop).outcome).toBe('queued');
    await wait(5_000);
    expect(camera.encoding).toBe(false);
    expect(session.snapshot.stopPending).toBe(false);
  });

  it('keeps looking for the camera past the normal retries while a stop is owed', async () => {
    const { session, camera } = await recording();
    camera.setUnreachable(true);
    await session.run({ kind: 'shutter', on: false });
    await wait(5 * 60_000);
    expect(session.snapshot.phase).toBe('reconnecting');
    camera.setUnreachable(false);
    await wait(TIMING.owedStopRetryMs + 2_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(camera.encoding).toBe(false);
  });

  it('an owed stop still being sent cannot come back after a new start', async () => {
    const { session, camera } = await recording();
    camera.dropLink();
    await session.run({ kind: 'shutter', on: false });
    camera.config.shutterFault = 'silent';
    await wait(1_000 + 1_000); // reconnected, the owed stop is unanswered
    expect(shutters(camera)).toEqual([ON, OFF]);
    const start = session.run({ kind: 'shutter', on: true });
    camera.config.shutterFault = null;
    await wait(20_000);
    expect((await start).outcome).toBe('ok');
    expect(shutters(camera)).toEqual([ON, OFF, ON]);
    expect(session.snapshot.stopPending).toBe(false);
    session.dispose();
  });
});

describe('5. stop overtakes everything', () => {
  it('goes out at once while a slow command waits for its answer', async () => {
    const { session, camera } = await recording({ silentOn: [0x18] });
    const slow = session.run({ kind: 'hilight' });
    await wait(100);
    const stop = session.run({ kind: 'shutter', on: false });
    await wait(200);
    expect((await stop).outcome).toBe('ok');
    expect((await slow).outcome).toBe('cancelled');
    expect(camera.encoding).toBe(false);
  });

  it('drops a start that is still queued instead of letting it run after the stop', async () => {
    const { session, camera } = await ready({ silentOn: [0x18] });
    void session.run({ kind: 'hilight' });
    await wait(10);
    const start = session.run({ kind: 'shutter', on: true });
    const stop = session.run({ kind: 'shutter', on: false });
    await wait(6_000);
    expect((await start).outcome).toBe('cancelled');
    expect((await stop).outcome).toBe('ok');
    expect(shutters(camera)).toEqual([OFF]);
  });

  it("does not take the overtaken start's late answer for its own", async () => {
    const { session, camera } = await ready({ latencyMs: 600 });
    const start = session.run({ kind: 'shutter', on: true });
    await wait(300); // the start's answer is due in 300 ms, the stop's in 600
    let stoppedWhile: boolean | null = null;
    const stop = session.run({ kind: 'shutter', on: false }).then((r) => {
      stoppedWhile = camera.encoding;
      return r;
    });
    await wait(5_000);
    expect((await start).outcome).toBe('cancelled');
    expect((await stop).outcome).toBe('ok');
    expect(stoppedWhile).toBe(false);
  });

  it('a group stop does not wait for a camera that ignores the running group start', async () => {
    const make = (id: string, extra: Partial<MockCameraConfig> = {}): MockCameraConfig => ({ id, name: id, modelId: 62, modelName: 'HERO12 Black', ...extra });
    const transport = new MockTransport({ known: [make('a'), make('b', { shutterFault: 'silent' })] });
    const fleet = new Fleet({ transport, store: memoryStore(), onChange: () => {} });
    await fleet.restoreKnown();
    await wait(1_000);
    const start = fleet.runAll({ kind: 'shutter', on: true });
    await wait(200);
    expect(transport.camera('a')!.encoding).toBe(true);
    const stop = fleet.runAll({ kind: 'shutter', on: false });
    await wait(200);
    expect(transport.camera('a')!.encoding).toBe(false);
    await wait(5_000);
    expect((await start).results.map((r) => r.outcome)).toEqual(['ok', 'cancelled']);
    const group = await stop;
    expect(group.results[0]!.outcome).toBe('ok');
    expect(fleet.lastGroup).toBe(group);
    fleet.dispose();
  });
});

describe('6. pairing complete', () => {
  it('is sent on every connect and clears the pairing screen', async () => {
    const { session, camera } = await ready();
    expect(camera.pairingScreen).toBe(false);
    camera.dropLink();
    await wait(3_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(sent(camera).filter((m) => m.startsWith('management:'))).toHaveLength(2);
  });

  it.each([{ noManagement: true }, { silentOn: [0x03] }])('is not required: %o', async (config) => {
    const { session } = rig(config);
    void session.start();
    await wait(TIMING.pairingMs + 1_000);
    expect(session.snapshot.phase).toBe('ready');
  });

  it('a device without the management service still connects', async () => {
    const connect = async (missing: boolean) => {
      const fake = fakeDevice({ noManagement: missing });
      const pending = new WebBluetoothDevice(fake.device, false).connect({ onPacket() {}, onDisconnect() {} }, new AbortController().signal);
      await wait(100);
      return pending;
    };
    expect((await connect(true)).supports('management')).toBe(false);
    expect((await connect(false)).supports('management')).toBe(true);
  });
});

describe('9. shutter against background requests', () => {
  it('interrupts a hardware-info retry, which then tries again', async () => {
    const { session, camera } = rig({ silentOn: [0x3c] });
    void session.start();
    await wait(TIMING.initMs + 1_000);
    expect(session.snapshot.phase).toBe('ready');
    await wait(TIMING.hardwareInfoRetryMs[0]);
    expect(sent(camera).filter((m) => m === 'command:3c')).toHaveLength(2); // the retry is waiting for an answer
    const shutter = session.run({ kind: 'shutter', on: true });
    await wait(200);
    const result = await shutter;
    expect(result.outcome).toBe('ok');
    expect(result.elapsedMs).toBeLessThan(200);
    camera.config.silentOn = [];
    await wait(TIMING.hardwareInfoRetryMs[0] + 500);
    expect(session.snapshot.model?.modelName).toBe('HERO12 Black');
    session.dispose();
  });
});

describe('second review', () => {
  it('A. a stop does not end a recording that began after it', async () => {
    const make = (id: string, extra: Partial<MockCameraConfig> = {}): MockCameraConfig => ({ id, name: id, modelId: 62, modelName: 'HERO12 Black', ...extra });
    // c has never been reached; when it finally is, its recording is only 5 s old.
    const transport = new MockTransport({ known: [make('a'), make('c', { recordingForS: 5 })] });
    const c = transport.camera('c')!;
    expect(c.encoding).toBe(true);
    c.setUnreachable(true);
    const fleet = new Fleet({ transport, store: memoryStore(), onChange: () => {} });
    await fleet.restoreKnown();
    await wait(1_000);
    void fleet.runAll({ kind: 'shutter', on: false });
    await wait(60 * 60_000);
    c.setUnreachable(false);
    await wait(60_000);
    expect(c.encoding).toBe(true);
    fleet.dispose();
  });

  it('B. a recording camera lost while sleep is being sent is not shown as asleep', async () => {
    const { camera, session, radio } = await stalling();
    void session.run({ kind: 'shutter', on: true });
    await wait(500);
    radio.stalled = true;
    const sleep = session.run({ kind: 'sleep' });
    await wait(1_500);
    camera.setUnreachable(true); // the sleep command never got there
    await wait(500);
    expect(camera.encoding).toBe(true);
    expect((await sleep).outcome).not.toBe('ok');
    expect(session.snapshot).toMatchObject({ mayStillRecord: true, stoppable: true });
    session.dispose();
  });

  it('C. an unconfirmed stop is sent again on a link that stays up', async () => {
    const { camera, session, radio } = await stalling();
    void session.run({ kind: 'shutter', on: true });
    await wait(500);
    radio.stalled = true;
    await wait(3_500); // a keep-alive is stuck in the radio
    void session.run({ kind: 'shutter', on: false });
    await wait(TIMING.shutterMs + 500);
    radio.recover();
    await wait(60_000);
    expect(camera.encoding).toBe(false);
    session.dispose();
  });

  it('C. a link whose writes are stuck is given up, although pushes keep coming', async () => {
    const { camera, session, radio } = await stalling();
    void session.run({ kind: 'shutter', on: true });
    await wait(500);
    radio.stalled = true;
    void session.run({ kind: 'shutter', on: false });
    await wait(60_000);
    expect(camera.connectCount).toBeGreaterThan(1);
    session.dispose();
  });
});

describe('second review, edge cases', () => {
  it('A. tells a recording restarted on the camera from the one the stop was meant for', async () => {
    const restarted = await recording();
    restarted.camera.setUnreachable(true);
    await restarted.session.run({ kind: 'shutter', on: false });
    await wait(60_000);
    restarted.camera.stopByHand();
    restarted.camera.startByHand();
    await wait(60_000);
    restarted.camera.setUnreachable(false);
    await wait(TIMING.owedStopRetryMs + 5_000);
    expect(restarted.session.snapshot).toMatchObject({ phase: 'ready', recording: true, stopPending: false });
    expect(shutters(restarted.camera)).toEqual([ON]);
    expect(restarted.events).toContainEqual({ type: 'owed-stop-void' });

    const same = await recording();
    same.camera.setUnreachable(true);
    await same.session.run({ kind: 'shutter', on: false });
    await wait(10 * 60_000);
    same.camera.setUnreachable(false);
    await wait(TIMING.owedStopRetryMs + 5_000);
    expect(same.camera.encoding).toBe(false);
    expect(same.events).toContainEqual({ type: 'owed-stop', ok: true });
  });

  it('A. a recording begun within moments of the stop is stopped', async () => {
    const { session, camera } = await recording();
    camera.dropLink();
    await session.run({ kind: 'shutter', on: false });
    camera.stopByHand();
    await wait(900);
    camera.startByHand();
    await wait(10_000);
    // Begun within the margin of the stop: too close to call, so the stop wins.
    expect(camera.encoding).toBe(false);
  });

  it('A. leaves a recording alone that began seconds before the link came back', async () => {
    const { session, camera } = await recording();
    camera.setUnreachable(true);
    await session.run({ kind: 'shutter', on: false });
    camera.stopByHand();
    await wait(6_500);
    camera.setUnreachable(false);
    void session.retryNow();
    await wait(100);
    camera.startByHand(); // duration still 0 when the state is read
    await wait(10_000);
    expect(session.snapshot).toMatchObject({ phase: 'ready', recording: true, stopPending: false });
    expect(shutters(camera)).toEqual([ON]);
  });

  it('A. does not chase a camera whose state was never known', async () => {
    const { session, camera } = rig({ connectFailures: 1_000 });
    void session.start();
    await wait(1_000);
    expect((await session.run({ kind: 'shutter', on: false })).outcome).toBe('queued');
    await wait(60 * 60_000);
    expect(session.snapshot.phase).toBe('disconnected');
    expect(camera.connectCount).toBeLessThanOrEqual(1 + TIMING.backoffMs.length);
  });

  it('B. a recording camera that never answers sleep and walks away is still shown as recording', async () => {
    const { session, camera } = await recording({ silentOn: [0x05] });
    const sleep = session.run({ kind: 'sleep' });
    await wait(1_000);
    camera.setUnreachable(true);
    expect((await sleep).outcome).toBe('offline');
    expect(session.snapshot).toMatchObject({ phase: 'reconnecting', mayStillRecord: true, stoppable: true });
    session.dispose();
  });

  it('B. a camera that reported the end of its recording before dropping the link is asleep', async () => {
    const { session, camera } = await recording({ silentOn: [0x05] });
    void session.run({ kind: 'sleep' });
    await wait(200);
    camera.stopByHand(); // stops recording on its way to sleep
    await wait(200);
    const connects = camera.connectCount;
    camera.dropLink();
    await wait(60_000);
    expect(session.snapshot).toMatchObject({ phase: 'sleeping', mayStillRecord: false });
    expect(camera.connectCount).toBe(connects);
  });

  it('B. keeps an owed stop when sleep fails', async () => {
    const { session, camera } = await recording({ silentOn: [0x05] });
    camera.config.shutterFault = 'silent';
    void session.run({ kind: 'shutter', on: false });
    await wait(TIMING.shutterMs + 100);
    void session.run({ kind: 'sleep' });
    await wait(100);
    camera.dropLink();
    expect(session.snapshot.stopPending).toBe(true);
    camera.config.shutterFault = null;
    await wait(5_000);
    expect(camera.encoding).toBe(false);
  });

  it('B. does not claim success for an idle camera when the write never completed', async () => {
    const { camera, session, radio } = await stalling();
    radio.stalled = true;
    const sleep = session.run({ kind: 'sleep' });
    await wait(500);
    camera.dropLink();
    expect((await sleep).outcome).toBe('offline');
    expect(session.snapshot.phase).toBe('sleeping'); // still left alone: it may have got there
  });

  it('C. gives a stuck link up without any stop involved', async () => {
    const { camera, session, radio, events } = await stalling({ recordingForS: 5 });
    radio.stalled = true;
    await wait(20_000); // keep-alives time out while pushes arrive every second
    expect(events).toContainEqual({ type: 'unresponsive' });
    radio.recover();
    await wait(60_000);
    expect(session.snapshot.phase).toBe('ready');
    expect(camera.encoding).toBe(true);
    session.dispose();
  });

  it('C. reconnects once for a camera that ignores only the stop, then keeps asking slowly', async () => {
    const { session, camera, events } = await recording();
    camera.config.shutterFault = 'silent';
    const connects = camera.connectCount;
    void session.run({ kind: 'shutter', on: false });
    await wait(10 * 60_000);
    expect(camera.connectCount).toBe(connects + 1);
    expect(session.snapshot).toMatchObject({ phase: 'ready', stopPending: true });
    expect(events.filter((e) => e.type === 'owed-stop')).toEqual([{ type: 'owed-stop', ok: false }]);
    const stops = shutters(camera).filter((m) => m === OFF).length;
    expect(stops).toBeGreaterThan(10);
    expect(stops).toBeLessThan(30);
    camera.config.shutterFault = null;
    await wait(TIMING.owedStopRetryMs + 5_000);
    expect(camera.encoding).toBe(false);
    expect(session.snapshot.stopPending).toBe(false);
  });

  it('C. stops asking when cancelled', async () => {
    const { session, camera } = await recording();
    camera.config.shutterFault = 'silent';
    void session.run({ kind: 'shutter', on: false });
    await wait(TIMING.shutterMs + 100);
    session.cancelStop();
    await wait(5_000);
    const count = shutters(camera).length;
    await wait(5 * 60_000);
    expect(shutters(camera)).toHaveLength(count);
    expect(session.snapshot.stopPending).toBe(false);
    session.dispose();
  });
});

describe('a stop pressed while the camera is still starting', () => {
  it('is delivered as soon as it has started, not after the slow retry', async () => {
    const { session, camera } = await ready({ startDelayMs: 1_800 });
    void session.run({ kind: 'shutter', on: true });
    await wait(100);
    void session.run({ kind: 'shutter', on: false });
    await wait(5_000);
    expect(camera.encoding).toBe(false);
    expect(session.snapshot).toMatchObject({ recording: false, stopPending: false });
    session.dispose();
  });
});
