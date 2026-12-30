/**
 * Serial operation queue for ONE link: one request and its answer at a time.
 * Cameras never wait on each other. An aborted operation may leave a write in
 * the browser's hands; LinkExchange keeps the next one from overlapping it.
 *
 * Priorities: 'stop' (shutter off) runs before 'urgent' (shutter on), which runs
 * before 'normal' (other user commands), which run before 'background'
 * (keep-alive, polling). An urgent operation also aborts a background operation
 * that is in flight; a stop aborts anything in flight except another stop, so
 * it never waits for a camera that is slow to answer something else. Every
 * operation has a timeout.
 */
export type Priority = 'stop' | 'urgent' | 'normal' | 'background';
const RANK: Record<Priority, number> = { stop: 0, urgent: 1, normal: 2, background: 3 };

function preempts(next: Priority, current: Priority): boolean {
  if (next === 'stop') return current !== 'stop';
  return next === 'urgent' && current === 'background';
}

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
  /** Drop waiting operations with this label: they are overtaken by this one and must not run after it. */
  readonly supersedes?: string;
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
      if (opts.supersedes !== undefined) {
        const overtaken = this.#waiting.filter((e) => e.opts.label === opts.supersedes);
        this.#waiting = this.#waiting.filter((e) => e.opts.label !== opts.supersedes);
        for (const e of overtaken) e.reject(new OpCancelled('preempted'));
      }
      this.#waiting.push({ opts, run, resolve, reject, seq: this.#seq++ } as Entry);
      if (this.#current && preempts(opts.priority, this.#current.entry.opts.priority)) {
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
