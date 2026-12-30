import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpCancelled, OpQueue, OpTimeout } from '../../src/ble/op-queue';

const never = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('OpQueue', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('runs one operation at a time, in order', async () => {
    const q = new OpQueue();
    const order: string[] = [];
    const gate = deferred<void>();
    const a = q.enqueue({ label: 'a', priority: 'normal', timeoutMs: 1000 }, async () => {
      order.push('a:start');
      await gate.promise;
      order.push('a:end');
    });
    const b = q.enqueue({ label: 'b', priority: 'normal', timeoutMs: 1000 }, async () => void order.push('b'));
    await Promise.resolve();
    expect(order).toEqual(['a:start']);
    gate.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(['a:start', 'a:end', 'b']);
  });

  it('lets an urgent operation jump ahead of queued normal and background work', async () => {
    const q = new OpQueue();
    const order: string[] = [];
    const gate = deferred<void>();
    const run = (label: string) => async () => void order.push(label);
    const first = q.enqueue({ label: 'user', priority: 'normal', timeoutMs: 1000 }, () => gate.promise);
    const rest = [
      q.enqueue({ label: 'poll', priority: 'background', timeoutMs: 1000 }, run('poll')),
      q.enqueue({ label: 'keep-alive', priority: 'background', timeoutMs: 1000 }, run('keep-alive')),
      q.enqueue({ label: 'preset', priority: 'normal', timeoutMs: 1000 }, run('preset')),
      q.enqueue({ label: 'shutter', priority: 'urgent', timeoutMs: 1000 }, run('shutter')),
    ];
    expect(q.snapshot()).toEqual(['user', 'shutter', 'preset', 'poll', 'keep-alive']);
    gate.resolve();
    await Promise.all([first, ...rest]);
    expect(order).toEqual(['shutter', 'preset', 'poll', 'keep-alive']);
  });

  it('aborts an in-flight background operation when an urgent one arrives', async () => {
    const q = new OpQueue();
    const background = q.enqueue({ label: 'poll', priority: 'background', timeoutMs: 60_000 }, never);
    const settled = vi.fn();
    background.catch(settled);
    let ran = false;
    await q.enqueue({ label: 'shutter', priority: 'urgent', timeoutMs: 1000 }, async () => void (ran = true));
    expect(ran).toBe(true);
    expect(settled).toHaveBeenCalledWith(expect.any(OpCancelled));
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not abort an in-flight normal operation for an urgent one', async () => {
    const q = new OpQueue();
    const gate = deferred<string>();
    const normal = q.enqueue({ label: 'preset', priority: 'normal', timeoutMs: 1000 }, () => gate.promise);
    const urgent = q.enqueue({ label: 'shutter', priority: 'urgent', timeoutMs: 1000 }, async () => 'shutter');
    gate.resolve('preset');
    await expect(normal).resolves.toBe('preset');
    await expect(urgent).resolves.toBe('shutter');
  });

  it.each(['urgent', 'normal', 'background'] as const)('a stop aborts a running %s operation and goes first', async (priority) => {
    const q = new OpQueue();
    const running = q.enqueue({ label: 'x', priority, timeoutMs: 1000 }, never).catch((e: unknown) => e);
    await Promise.resolve();
    const stop = q.enqueue({ label: 'off', priority: 'stop', timeoutMs: 1000 }, async () => 'off');
    expect(await running).toBeInstanceOf(OpCancelled);
    expect(await stop).toBe('off');
  });

  it('a stop drops the waiting operations it supersedes, and only those', async () => {
    const q = new OpQueue();
    const order: string[] = [];
    const gate = deferred<void>();
    const run = (label: string) => async () => void order.push(label);
    const first = q.enqueue({ label: 'off', priority: 'stop', timeoutMs: 1000 }, () => gate.promise);
    const on = q.enqueue({ label: 'on', priority: 'urgent', timeoutMs: 1000 }, run('on')).catch((e: unknown) => e);
    const tag = q.enqueue({ label: 'tag', priority: 'normal', timeoutMs: 1000 }, run('tag'));
    const off = q.enqueue({ label: 'off', priority: 'stop', timeoutMs: 1000, supersedes: 'on' }, run('off'));
    gate.resolve();
    await Promise.all([first, tag, off]);
    expect(await on).toBeInstanceOf(OpCancelled);
    expect(order).toEqual(['off', 'tag']);
  });

  it('times an operation out and carries on with the next', async () => {
    const q = new OpQueue();
    const stuck = q.enqueue({ label: 'stuck', priority: 'normal', timeoutMs: 500 }, never);
    const next = q.enqueue({ label: 'next', priority: 'normal', timeoutMs: 500 }, async () => 'done');
    const failure = expect(stuck).rejects.toBeInstanceOf(OpTimeout);
    await vi.advanceTimersByTimeAsync(500);
    await failure;
    await expect(next).resolves.toBe('done');
  });

  it('moves on after a timeout even when the operation ignores its abort signal', async () => {
    const q = new OpQueue();
    const stuck = q.enqueue({ label: 'hung write', priority: 'normal', timeoutMs: 300 }, () => new Promise(() => {}));
    const next = q.enqueue({ label: 'next', priority: 'normal', timeoutMs: 300 }, async () => 'done');
    const failure = expect(stuck).rejects.toBeInstanceOf(OpTimeout);
    await vi.advanceTimersByTimeAsync(300);
    await failure;
    await expect(next).resolves.toBe('done');
  });

  it('deduplicates by key while one is queued or running', async () => {
    const q = new OpQueue();
    const gate = deferred<string>();
    const first = q.enqueue({ label: 'ka', priority: 'background', timeoutMs: 1000, dedupeKey: 'ka' }, () => gate.promise);
    await expect(q.enqueue({ label: 'ka', priority: 'background', timeoutMs: 1000, dedupeKey: 'ka' }, async () => 'dup')).resolves.toBeNull();
    gate.resolve('first');
    await expect(first).resolves.toBe('first');
    await expect(q.enqueue({ label: 'ka', priority: 'background', timeoutMs: 1000, dedupeKey: 'ka' }, async () => 'again')).resolves.toBe('again');
  });

  it('rejects everything on clear and stays usable', async () => {
    const q = new OpQueue();
    const running = q.enqueue({ label: 'a', priority: 'normal', timeoutMs: 1000 }, never);
    const waiting = q.enqueue({ label: 'b', priority: 'normal', timeoutMs: 1000 }, async () => 'b');
    const results = Promise.allSettled([running, waiting]);
    q.clear();
    for (const r of await results) {
      expect(r.status).toBe('rejected');
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(OpCancelled);
    }
    expect(q.size).toBe(0);
    await expect(q.enqueue({ label: 'c', priority: 'normal', timeoutMs: 1000 }, async () => 'c')).resolves.toBe('c');
  });

  it('turns a synchronous throw into a rejection', async () => {
    const q = new OpQueue();
    await expect(
      q.enqueue({ label: 'x', priority: 'normal', timeoutMs: 100 }, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });
});
