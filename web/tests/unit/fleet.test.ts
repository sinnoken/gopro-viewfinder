import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIMING } from '../../src/camera/session';
import { Fleet } from '../../src/fleet/fleet';
import { loadNicknames, memoryStore } from '../../src/lib/storage';
import type { MockCameraConfig } from '../../src/mock/mock-camera';
import { MockTransport } from '../../src/mock/mock-transport';
import { sent } from './helpers';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const cam = (letter: string, extra: Partial<MockCameraConfig> = {}): MockCameraConfig => ({
  id: `cam-${letter}`,
  name: `GoPro 000${letter}`,
  modelId: 62,
  modelName: 'HERO12 Black',
  ...extra,
});

async function fleetOf(known: MockCameraConfig[], pool: MockCameraConfig[] = [], store = memoryStore()) {
  const transport = new MockTransport({ known, pool });
  const onChange = vi.fn();
  const fleet = new Fleet({ transport, store, onChange });
  await fleet.restoreKnown();
  await vi.advanceTimersByTimeAsync(1_000 + Math.max(0, ...known.map((k) => (k.latencyMs ?? 40) * 6)));
  return { fleet, transport, onChange, store };
}

describe('group commands', () => {
  it('writes the shutter to every camera at once; a slow camera delays nobody', async () => {
    // Regression: one global queue made every camera wait for the slowest.
    const { fleet, transport } = await fleetOf([cam('a'), cam('b', { latencyMs: 2_500 }), cam('c'), cam('d')]);
    const start = Date.now();
    const pending = fleet.runAll({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(1);
    for (const id of ['cam-a', 'cam-b', 'cam-c', 'cam-d']) {
      const write = transport.camera(id)!.received.findLast((m) => m.payload[0] === 0x01)!;
      expect(write.at - start).toBeLessThanOrEqual(1);
    }
    await vi.advanceTimersByTimeAsync(200);
    // The three fast cameras are already rolling while the slow one has yet to answer.
    expect(['cam-a', 'cam-c', 'cam-d'].map((id) => transport.camera(id)!.encoding)).toEqual([true, true, true]);
    await vi.advanceTimersByTimeAsync(3_000);
    const group = await pending;
    expect(group.okCount).toBe(4);
    expect(group.total).toBe(4);
    expect(group.ackSpreadMs).toBeGreaterThan(2_000);
  });

  it('reports each camera on its own: ok, failed with code, timed out, offline', async () => {
    const { fleet, transport } = await fleetOf([
      cam('a'),
      cam('b', { shutterFault: 'error' }),
      cam('c', { shutterFault: 'silent' }),
      cam('d'),
    ]);
    transport.camera('cam-d')!.setUnreachable(true);
    const pending = fleet.runAll({ kind: 'shutter', on: true });
    await vi.advanceTimersByTimeAsync(TIMING.shutterMs + 100);
    const group = await pending;
    expect(group.results.map((r) => [r.letter, r.outcome, r.code])).toEqual([
      ['A', 'ok', undefined],
      ['B', 'failed', 1],
      ['C', 'timeout', undefined],
      ['D', 'offline', undefined],
    ]);
    expect(group.okCount).toBe(1);
    expect(group.total).toBe(4);
    expect(fleet.lastGroup).toBe(group);
    expect(fleet.log.filter((e) => e.level === 'error' && e.key.startsWith('log.cmd.')).map((e) => e.key).sort()).toEqual([
      'log.cmd.failed',
      'log.cmd.offline',
      'log.cmd.timeout',
    ]);
    fleet.dispose();
  });

  it('counts zero cameras as an empty result rather than a success', async () => {
    const { fleet } = await fleetOf([]);
    const group = await fleet.runAll({ kind: 'shutter', on: true });
    expect(group).toMatchObject({ okCount: 0, total: 0, ackSpreadMs: null });
  });
});

describe('stable ids', () => {
  it('a command addressed to one camera still reaches it after an earlier camera is removed', async () => {
    // Regression: array indexes shifted on removal and retargeted queued commands.
    const { fleet, transport } = await fleetOf([cam('a'), cam('b', { latencyMs: 400 }), cam('c')]);
    const first = fleet.run('cam-b', { kind: 'wifi', on: true }); // in flight
    const queued = fleet.run('cam-b', { kind: 'locate', on: true }); // queued behind it
    fleet.remove('cam-a');
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await first).cameraId).toBe('cam-b');
    expect((await queued).outcome).toBe('ok');
    expect(sent(transport.camera('cam-b')!).filter((m) => /^command:1[67]/.test(m))).toEqual(['command:17 01 01', 'command:16 01 01']);
    expect(sent(transport.camera('cam-c')!).some((m) => m.startsWith('command:16') || m.startsWith('command:17'))).toBe(false);
    expect(fleet.cameras.map((c) => [c.id, c.letter])).toEqual([['cam-b', 'B'], ['cam-c', 'C']]);
  });

  it('answers offline for an id that is no longer in the fleet', async () => {
    const { fleet, transport } = await fleetOf([cam('a'), cam('b')]);
    fleet.remove('cam-a');
    transport.camera('cam-b')!.received.length = 0;
    expect(await fleet.run('cam-a', { kind: 'shutter', on: true })).toMatchObject({ cameraId: 'cam-a', outcome: 'offline' });
    expect(sent(transport.camera('cam-b')!)).toEqual([]);
    fleet.dispose();
  });

  it('does not bring a removed camera back on the next visit', async () => {
    const { fleet, transport } = await fleetOf([cam('a'), cam('b')]);
    fleet.remove('cam-a');
    expect((await transport.knownDevices()).map((d) => d.id)).toEqual(['cam-b']);
    fleet.dispose();
  });

  it('keeps the entry when a camera disconnects', async () => {
    const { fleet, transport } = await fleetOf([cam('a'), cam('b')]);
    transport.camera('cam-a')!.setUnreachable(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(fleet.cameras.map((c) => [c.letter, c.snapshot.phase])).toEqual([['A', 'reconnecting'], ['B', 'ready']]);
    fleet.dispose();
  });
});

describe('adding cameras', () => {
  it('adds from the chooser, reuses freed letters and reports cancel', async () => {
    const { fleet } = await fleetOf([cam('a'), cam('b')], [cam('x'), cam('y')]);
    fleet.remove('cam-a');
    expect(await fleet.add()).toBe('added');
    expect(await fleet.add()).toBe('added');
    expect(fleet.cameras.map((c) => [c.id, c.letter])).toEqual([['cam-b', 'B'], ['cam-x', 'A'], ['cam-y', 'C']]);
    expect(await fleet.add()).toBe('cancelled');
    fleet.dispose();
  });

  it('does not add the same camera twice', async () => {
    const config = cam('a');
    const transport = new MockTransport({ known: [config], pool: [] });
    const fleet = new Fleet({ transport, store: memoryStore(), onChange: () => {} });
    expect(await fleet.restoreKnown()).toBe(1);
    expect(await fleet.restoreKnown()).toBe(0);
    expect(fleet.cameras).toHaveLength(1);
    fleet.dispose();
  });
});

describe('nicknames', () => {
  it('persists, trims and removes nicknames', async () => {
    const store = memoryStore();
    const { fleet } = await fleetOf([cam('a')], [], store);
    fleet.rename('cam-a', '  車頭 \u0007 ');
    expect(fleet.cameras[0]!.nickname).toBe('車頭');
    expect(JSON.parse(store.get('multicam-remote:nicknames')!)).toEqual({ 'cam-a': '車頭', 'serial:Ccam-a': '車頭' });
    fleet.rename('cam-a', '   ');
    expect(fleet.cameras[0]!.nickname).toBe('');
    fleet.dispose();
  });

  it('restores nicknames for a later visit and uses them in results', async () => {
    const store = memoryStore({ 'multicam-remote:nicknames': JSON.stringify({ 'cam-a': '安全帽' }) });
    const { fleet } = await fleetOf([cam('a')], [], store);
    const pending = fleet.runAll({ kind: 'hilight' });
    await vi.advanceTimersByTimeAsync(500);
    expect((await pending).results[0]).toMatchObject({ name: '安全帽', outcome: 'failed' });
    fleet.dispose();
  });

  it('follows the serial number when the browser hands out a new id', async () => {
    const store = memoryStore();
    const first = await fleetOf([cam('a', { serial: 'C3531' })], [], store);
    first.fleet.rename('cam-a', '車頭');
    first.fleet.remove('cam-a');
    expect(JSON.parse(store.get('multicam-remote:nicknames')!)).toEqual({ 'serial:C3531': '車頭' });
    const again = await fleetOf([cam('z', { serial: 'C3531' })], [], store);
    expect(again.fleet.cameras[0]!.nickname).toBe('車頭');
    again.fleet.dispose();
  });

  it.each([
    ['新名字', '新名字'],
    ['', ''],
  ])('a rename to "%s" before the camera answered beats the name under its serial number', async (name, expected) => {
    const store = memoryStore({ 'multicam-remote:nicknames': JSON.stringify({ 'cam-a': '舊', 'serial:C3531': '舊' }) });
    const fleet = new Fleet({ transport: new MockTransport({ known: [cam('a', { serial: 'C3531' })] }), store, onChange: () => {} });
    await fleet.restoreKnown();
    fleet.rename('cam-a', name);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fleet.cameras[0]!.snapshot.phase).toBe('ready');
    expect(fleet.cameras[0]!.nickname).toBe(expected);
    expect(loadNicknames(store).get('serial:C3531') ?? '').toBe(expected);
    fleet.dispose();
  });

  it.each([
    ['not json', '{oops'],
    ['an array', '["a"]'],
    ['wrong value types', '{"cam-a": 5, "cam-b": null}'],
    ['a string', '"hello"'],
  ])('survives stored data that is %s', async (_n, raw) => {
    const { fleet } = await fleetOf([cam('a')], [], memoryStore({ 'multicam-remote:nicknames': raw }));
    expect(fleet.cameras[0]!.nickname).toBe('');
    fleet.dispose();
  });

  it('survives a store that throws', async () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem() {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    const { browserStore } = await import('../../src/lib/storage');
    const { fleet } = await fleetOf([cam('a')], [], browserStore());
    expect(() => fleet.rename('cam-a', 'x')).not.toThrow();
    expect(fleet.cameras[0]!.nickname).toBe('x');
    vi.unstubAllGlobals();
    fleet.dispose();
  });
});

describe('log', () => {
  it('records timestamped entries, newest first, and can be cleared', async () => {
    const { fleet } = await fleetOf([cam('a')]);
    expect(fleet.log.map((e) => e.key)).toEqual(['log.connected', 'log.added']);
    expect(fleet.log[0]).toMatchObject({ letter: 'A', cameraName: 'GoPro 000a', level: 'info' });
    expect(fleet.log[0]!.at).toBeGreaterThan(0);
    fleet.clearLog();
    expect(fleet.log).toEqual([]);
    fleet.dispose();
  });

  it('caps its length', async () => {
    const transport = new MockTransport({ known: [cam('a')] });
    const fleet = new Fleet({ transport, store: memoryStore(), onChange: () => {}, logLimit: 5 });
    await fleet.restoreKnown();
    await vi.advanceTimersByTimeAsync(1_000);
    for (let i = 0; i < 10; i++) {
      const p = fleet.run('cam-a', { kind: 'wifi', on: true });
      await vi.advanceTimersByTimeAsync(200);
      await p;
    }
    expect(fleet.log).toHaveLength(5);
    fleet.dispose();
  });
});
