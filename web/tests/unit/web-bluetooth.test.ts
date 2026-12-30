import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkListeners } from '../../src/ble/transport';
import { WebBluetoothDevice } from '../../src/ble/web-bluetooth';
import { fakeDevice } from './fake-gatt';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const listeners = (): LinkListeners & { packets: number[][]; drops: number } => {
  const l = {
    packets: [] as number[][],
    drops: 0,
    onPacket: (_c: unknown, p: Uint8Array) => void l.packets.push([...p]),
    onDisconnect: () => void (l.drops += 1),
  };
  return l;
};
const NOTIFY_73 = 'b5f90073-aa8d-11e3-9046-0002a5d5c51b';

describe('WebBluetoothDevice against a fake BluetoothDevice with one shared GATT server', () => {
  it('has no timeout of its own: a slow first subscription (the pairing prompt) still connects', async () => {
    const fake = fakeDevice({ subscribeMs: 45_000 });
    const handle = new WebBluetoothDevice(fake.device, false);
    const pending = handle.connect(listeners(), new AbortController().signal);
    await vi.advanceTimersByTimeAsync(46_000);
    const link = await pending;
    await link.write('command', Uint8Array.of(1, 0x18));
    expect(fake.stats.writes).toEqual([{ uuid: 'b5f90072-aa8d-11e3-9046-0002a5d5c51b', bytes: [1, 0x18] }]);
  });

  it.each([
    ['is seen', 1_000, 1_000],
    ['is never seen: tries anyway after 6 s', Infinity, 6_000],
  ])('a restored device is connected once it %s', async (_n, seenAfterMs, connectsAfterMs) => {
    const fake = fakeDevice({ seenAfterMs });
    const pending = new WebBluetoothDevice(fake.device, true).connect(listeners(), new AbortController().signal);
    await vi.advanceTimersByTimeAsync(connectsAfterMs - 1);
    expect(fake.stats).toMatchObject({ scanning: true, connectCalls: 0 });
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(fake.stats).toMatchObject({ scanning: false, connectCalls: 1 });
  });

  it('abort while waiting for a restored device ends the scan at once', async () => {
    const fake = fakeDevice({ seenAfterMs: Infinity });
    const abort = new AbortController();
    const outcome = new WebBluetoothDevice(fake.device, true).connect(listeners(), abort.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort(new Error('gave up'));
    expect(await outcome).toEqual(new Error('gave up'));
    expect(fake.stats).toMatchObject({ scanning: false, connectCalls: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('abort cancels a pending GATT connect and rejects promptly', async () => {
    const fake = fakeDevice({ connectMs: 30_000 });
    const handle = new WebBluetoothDevice(fake.device, false);
    const abort = new AbortController();
    const outcome = handle.connect(listeners(), abort.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1_000);
    abort.abort(new Error('gave up'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await outcome).toEqual(new Error('gave up'));
    expect(fake.stats.disconnectCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.gatt.connected).toBe(false);
  });

  it('abort during the subscription phase disconnects and rejects', async () => {
    const fake = fakeDevice({ subscribeMs: 30_000 });
    const abort = new AbortController();
    const outcome = new WebBluetoothDevice(fake.device, false).connect(listeners(), abort.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    abort.abort(new Error('gave up'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await outcome).toEqual(new Error('gave up'));
    expect(fake.gatt.connected).toBe(false);
  });

  it('a late connect from an aborted attempt cannot disconnect the attempt that replaced it', async () => {
    // The browser does not cancel gatt.connect(); attempt 1 "completes" after attempt 2 has taken over.
    const fake = fakeDevice({ connectMs: 20_000, cancellable: false });
    const handle = new WebBluetoothDevice(fake.device, false);
    const abort1 = new AbortController();
    const first = handle.connect(listeners(), abort1.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(15_000);
    abort1.abort(new Error('timeout'));
    await vi.advanceTimersByTimeAsync(0);
    await first;

    const l2 = listeners();
    const second = handle.connect(l2, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(10_000);
    const link = await second;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fake.gatt.connected).toBe(true);
    expect(l2.drops).toBe(0);
    await expect(link.write('command', Uint8Array.of(1, 0x18))).resolves.toBeUndefined();
  });

  it('a late connect with nobody left to use it is disconnected rather than leaked', async () => {
    const fake = fakeDevice({ connectMs: 20_000, cancellable: false });
    const abort = new AbortController();
    const first = new WebBluetoothDevice(fake.device, false).connect(listeners(), abort.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    abort.abort(new Error('removed'));
    await first;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fake.gatt.connected).toBe(false);
  });

  it("closing an old link never disconnects a newer one, even through a different wrapper of the same device", async () => {
    const fake = fakeDevice();
    const l1 = listeners();
    const pendingOld = new WebBluetoothDevice(fake.device, false).connect(l1, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(100);
    const oldLink = await pendingOld;
    fake.drop();
    expect(l1.drops).toBe(1);

    const l2 = listeners();
    const pendingNew = new WebBluetoothDevice(fake.device, false).connect(l2, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(100);
    const newLink = await pendingNew;

    oldLink.close();
    expect(fake.gatt.connected).toBe(true);
    expect(l2.drops).toBe(0);
    fake.notify(NOTIFY_73, [2, 0x18, 0]);
    expect(l2.packets).toEqual([[2, 0x18, 0]]);
    expect(l1.packets).toEqual([]); // the old link no longer listens
    newLink.close();
    expect(fake.gatt.connected).toBe(false);
    expect(l2.drops).toBe(0); // close() is silent
  });

  it('attempts on one device never overlap', async () => {
    const fake = fakeDevice({ connectMs: 1_000 });
    const handle = new WebBluetoothDevice(fake.device, false);
    const abort1 = new AbortController();
    const first = handle.connect(listeners(), abort1.signal).catch(() => 'aborted');
    const second = handle.connect(listeners(), new AbortController().signal);
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.stats.connectCalls).toBe(1); // the second has not started
    abort1.abort(new Error('x'));
    expect(await first).toBe('aborted');
    await vi.advanceTimersByTimeAsync(1_100);
    await second;
    expect(fake.gatt.connected).toBe(true);
  });

  it('reports an unexpected disconnect once and rejects later writes', async () => {
    const fake = fakeDevice();
    const l = listeners();
    const pending = new WebBluetoothDevice(fake.device, false).connect(l, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(100);
    const link = await pending;
    fake.drop();
    fake.drop();
    expect(l.drops).toBe(1);
    await expect(link.write('command', Uint8Array.of(1, 5))).rejects.toThrow();
  });
});
