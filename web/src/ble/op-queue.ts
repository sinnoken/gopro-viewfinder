/**
 * Serial operation queue for ONE camera. GATT allows one operation at a
 * time per device, so each camera owns a queue; cameras never wait on each
 * other.
 *
 * Priorities: 'urgent' (shutter) runs before 'normal' (other user commands),
 * which run before 'background' (keep-alive, polling). An urgent operation
 * also aborts a background operation that is in flight, so the shutter never
 * waits for a slow status reply. Every operation has a timeout.
 */
export type Priority = 'urgent' | 'normal' | 'background';
const RANK: Record<Priority, number> = { urgent: 0, normal: 1, background: 2 };

export class OpTimeout extends Error {
  constructor(readonly label: string) {
    super(`${label} timed out`);
    this.name = 'OpTimeout';
  }
}
export class OpCancelled extends Error {
  constructor(readonly reason: 'preempted' | 'cleared') {
    super(`operation ${reason}`);
    this.name = 'OpCancelled';
  }
}

export interface OpOptions {
  readonly label: string;
  readonly priority: Priority;
  readonly timeoutMs: number;
  /** Skip enqueueing when an operation with the same key is already waiting or running. */
  readonly dedupeKey?: string;
}

interface Entry<T = unknown> {
  readonly opts: OpOptions;
  readonly run: (signal: AbortSignal) => Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (error: unknown) => void;
  readonly seq: number;
}

export class OpQueue {
  #waiting: Entry[] = [];
  #current: { entry: Entry; abort: AbortController } | null = null;
  #seq = 0;

  get size(): number {
    return this.#waiting.length + (this.#current ? 1 : 0);
  }

  /** Labels in the order they will run, current first. For tests and diagnostics. */
  snapshot(): string[] {
    const labels = this.#sorted().map((e) => e.opts.label);
    return this.#current ? [this.#current.entry.opts.label, ...labels] : labels;
  }

  /**
   * Queue an operation. `run` must reject promptly once `signal` aborts.
   * Resolves with null when deduplicated against a queued operation.
   */
  enqueue<T>(opts: OpOptions, run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    if (opts.dedupeKey !== undefined && this.#has(opts.dedupeKey)) return Promise.resolve(null);
    return new Promise<T | null>((resolve, reject) => {
      this.#waiting.push({ opts, run, resolve, reject, seq: this.#seq++ } as Entry);
      if (opts.priority === 'urgent' && this.#current?.entry.opts.priority === 'background') {
        this.#current.abort.abort(new OpCancelled('preempted'));
      }
      this.#pump();
    });
  }

  /** Reject everything, running or waiting. Used on disconnect. */
  clear(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const e of waiting) e.reject(new OpCancelled('cleared'));
    this.#current?.abort.abort(new OpCancelled('cleared'));
  }

  #has(key: string): boolean {
    return (
      this.#current?.entry.opts.dedupeKey === key || this.#waiting.some((e) => e.opts.dedupeKey === key)
    );
  }

  #sorted(): Entry[] {
    return [...this.#waiting].sort(
      (a, b) => RANK[a.opts.priority] - RANK[b.opts.priority] || a.seq - b.seq,
    );
  }

  #pump(): void {
    if (this.#current) return;
    const next = this.#sorted()[0];
    if (!next) return;
    this.#waiting.splice(this.#waiting.indexOf(next), 1);
    const abort = new AbortController();
    const current = { entry: next, abort };
    this.#current = current;

    const timer = setTimeout(() => abort.abort(new OpTimeout(next.opts.label)), next.opts.timeoutMs);
    const aborted = new Promise<never>((_, reject) => {
      abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true });
    });
    let work: Promise<unknown>;
    try {
      work = next.run(abort.signal);
    } catch (error) {
      work = Promise.reject(error);
    }
    // Racing against the abort guarantees the queue moves on even when `run`
    // ignores its signal (for example a GATT write that never settles).
    work.catch(() => {});
    Promise.race([work, aborted])
      .then(next.resolve, next.reject)
      .finally(() => {
        clearTimeout(timer);
        if (this.#current === current) this.#current = null;
        this.#pump();
      });
  }
}
