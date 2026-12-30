import { OpCancelled, OpQueue, OpTimeout, type Priority } from '../ble/op-queue';
import type { CameraLink, DeviceHandle } from '../ble/transport';
import * as cmd from '../protocol/commands';
import { fragment, Reassembler } from '../protocol/framing';
import {
  decodeStatuses,
  parseHardwareInfo,
  parseResponse,
  parseTlv,
  RESULT_OK,
  STATUS,
  WATCHED_STATUSES,
  type HardwareInfo,
  type Response,
  type StatusPatch,
} from '../protocol/responses';
import { CHANNELS, type Channel } from '../protocol/uuids';
import type {
  Action,
  CameraSnapshot,
  CommandResult,
  ConnectFailure,
  ErrorKind,
  FailureReason,
  Phase,
  SessionEvent,
} from './types';

export const TIMING = {
  /**
   * Deadline for a first or manual connection. Long, because it covers the
   * operating system's pairing prompt, which waits on the user.
   */
  connectFirstMs: 60_000,
  /** Deadline for an automatic retry: the camera is already paired. */
  connectRetryMs: 25_000,
  /** Per-request deadline while initialising a new link. */
  initMs: 4_000,
  commandMs: 4_000,
  shutterMs: 3_000,
  backgroundMs: 2_000,
  keepAliveEveryMs: 3_000,
  pollEveryMs: 2_000,
  /** Delay before automatic retry n (1-based). After the last one the camera is 'disconnected'. */
  backoffMs: [1_000, 2_000, 4_000, 8_000, 15_000, 30_000],
  /** Consecutive silent keep-alive periods after which the link is treated as dead. */
  keepAliveMisses: 3,
  /** Waits between further hardware-info attempts when the first one got no usable answer. */
  hardwareInfoRetryMs: [2_000, 5_000, 10_000],
} as const;

/**
 * Keep-alive is skipped only for models KNOWN to be at or below this id
 * (behavioural spec; the official SDK sends it unconditionally). An unknown
 * model gets keep-alives: a camera that falls asleep is worse than a wasted write.
 */
const KEEP_ALIVE_MIN_MODEL = 50;

export interface SessionHooks {
  onChange(snapshot: CameraSnapshot): void;
  onEvent(event: SessionEvent): void;
  now?: () => number;
}

class WriteFailed extends Error {}
class NoAnswer extends Error {
  constructor() {
    super('camera connected but did not answer');
    this.name = 'NoAnswer';
  }
}

interface Waiter {
  resolve(response: Response): void;
}

/**
 * One camera. Owns its link, its reassembly buffers (one per notify
 * characteristic), its operation queue and its reconnect policy. Nothing in
 * here is shared with any other camera.
 */
export class CameraSession {
  readonly id: string;
  readonly #device: DeviceHandle;
  readonly #hooks: SessionHooks;
  readonly #now: () => number;
  readonly #queue = new OpQueue();
  readonly #reassemblers: Record<Channel, Reassembler> = {
    command: new Reassembler(),
    settings: new Reassembler(),
    query: new Reassembler(),
  };
  readonly #waiters = new Map<string, Waiter>();

  #link: CameraLink | null = null;
  /** Incremented per link so callbacks from an old link are ignored. */
  #epoch = 0;
  #disposed = false;
  #writeTail: Promise<void> = Promise.resolve();

  #phase: Phase = 'connecting';
  #model: HardwareInfo | null = null;
  #status: StatusPatch = {};
  #recordingSince: number | null = null;
  #presetStatusSupported = true;
  #pushRegistered = false;
  #retryAttempt = 0;
  #retryAt: number | null = null;
  #lastError: ErrorKind | null = null;

  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  #pollTimer: ReturnType<typeof setInterval> | null = null;
  #hardwareInfoTimer: ReturnType<typeof setTimeout> | null = null;
  #keepAliveMisses = 0;
  /** True once this link has answered a keep-alive: only then is silence meaningful. */
  #keepAliveAnswered = false;
  /** When the last packet of any kind arrived on this link. */
  #lastPacketAt = 0;
  #packetsSeen = 0;
  #lastFailure: ConnectFailure | null = null;
  #connecting: Promise<void> | null = null;
  #connectAbort: AbortController | null = null;

  constructor(device: DeviceHandle, hooks: SessionHooks) {
    this.id = device.id;
    this.#device = device;
    this.#hooks = hooks;
    this.#now = hooks.now ?? Date.now;
  }

  get snapshot(): CameraSnapshot {
    const s = this.#status;
    // Prefer the encoding flag; fall back to a non-zero duration only when the camera never reported it.
    const recording = s.encoding ?? (s.videoDurationS !== undefined && s.videoDurationS > 0);
    return {
      id: this.id,
      deviceName: this.#device.name,
      phase: this.#phase,
      model: this.#model,
      status: { ...s },
      recording,
      recordingSince: recording ? this.#recordingSince : null,
      presetStatusSupported: this.#presetStatusSupported,
      retryAttempt: this.#retryAttempt,
      retryAt: this.#retryAt,
      lastError: this.#lastError,
      lastFailure: this.#lastFailure,
    };
  }

  /** First connection. Resolves when the attempt ends, successfully or not. */
  start(): Promise<void> {
    return this.#connect('connecting', TIMING.connectFirstMs);
  }

  /** Manual retry: cancels any scheduled retry, resets the backoff and connects now. */
  retryNow(): Promise<void> {
    if (this.#disposed || this.#phase === 'ready') return Promise.resolve();
    this.#clearRetry();
    this.#retryAttempt = 0;
    return this.#connect('connecting', TIMING.connectFirstMs);
  }

  /**
   * The page is visible again. Timers may have been frozen and links may have
   * died unnoticed: retry what is down at once, and probe what looks up.
   */
  resume(): void {
    if (this.#disposed) return;
    if (this.#phase === 'reconnecting' || this.#phase === 'disconnected') void this.retryNow();
    else if (this.#phase === 'ready') void this.#checkLink();
  }

  /** Stop everything and close the link. The session cannot be reused. */
  dispose(): void {
    this.#disposed = true;
    this.#clearRetry();
    this.#connectAbort?.abort(new OpCancelled('cleared'));
    this.#teardownLink();
  }

  async run(action: Action): Promise<CommandResult> {
    const started = this.#now();
    const done = (outcome: CommandResult['outcome'], code?: number): CommandResult => ({
      cameraId: this.id,
      outcome,
      elapsedMs: this.#now() - started,
      ...(code === undefined ? {} : { code }),
    });
    if (this.#phase !== 'ready' || !this.#link) return done('offline');

    const urgent = action.kind === 'shutter';
    try {
      const response = await this.#exchange(requestFor(action), {
        label: action.kind,
        priority: urgent ? 'urgent' : 'normal',
        timeoutMs: urgent ? TIMING.shutterMs : TIMING.commandMs,
      });
      if (response.status !== RESULT_OK) return done('failed', response.status);
      if (action.kind === 'sleep') this.#enterSleep();
      return done('ok');
    } catch (error) {
      if (error instanceof OpTimeout) return done('timeout');
      if (error instanceof OpCancelled) return done('offline');
      return done('error');
    }
  }

  // ---- connection lifecycle -------------------------------------------------

  #connect(phase: Phase, deadlineMs: number): Promise<void> {
    if (this.#disposed) return Promise.resolve();
    if (this.#connecting) return this.#connecting;
    this.#setPhase(phase);
    const attempt = this.#attemptConnect(deadlineMs).finally(() => {
      this.#connecting = null;
    });
    this.#connecting = attempt;
    return attempt;
  }

  async #attemptConnect(deadlineMs: number): Promise<void> {
    this.#teardownLink();
    const epoch = ++this.#epoch;
    const abort = new AbortController();
    this.#connectAbort = abort;
    // The deadline covers connecting and subscribing. On expiry the transport
    // cancels the attempt and settles before any other attempt may start.
    const deadline = setTimeout(() => abort.abort(new OpTimeout('connect')), deadlineMs);
    let link: CameraLink | null = null;
    try {
      try {
        link = await this.#device.connect(
          {
            onPacket: (channel, packet) => {
              if (epoch === this.#epoch) this.#onPacket(channel, packet);
            },
            onDisconnect: () => {
              if (epoch === this.#epoch) this.#onLinkLost('link-lost');
            },
          },
          abort.signal,
        );
      } finally {
        clearTimeout(deadline);
        if (this.#connectAbort === abort) this.#connectAbort = null;
      }
      if (this.#disposed) {
        link.close();
        return;
      }
      this.#link = link;
      this.#packetsSeen = 0;
      this.#keepAliveAnswered = false;
      this.#keepAliveMisses = 0;
      await this.#initialise();
      if (this.#disposed) return;
      if (this.#link !== link) throw new Error('link lost during initialisation');
      this.#retryAttempt = 0;
      this.#retryAt = null;
      this.#lastError = null;
      this.#lastFailure = null;
      this.#startTimers();
      this.#setPhase('ready');
      this.#hooks.onEvent({ type: 'connected', model: this.#model?.modelName ?? null });
    } catch (error) {
      if (this.#disposed) return;
      const during: ErrorKind = link ? 'init-failed' : 'connect-failed';
      this.#teardownLink();
      this.#lastError = during;
      this.#lastFailure = { reason: classify(error), detail: describe(error) };
      this.#hooks.onEvent({ type: 'connect-failed', reason: this.#lastFailure.reason, message: this.#lastFailure.detail });
      this.#scheduleRetry();
    }
  }

  async #initialise(): Promise<void> {
    /** null = the camera did not answer in time. Any other failure aborts initialisation. */
    const ask = async (request: cmd.Request, label: string): Promise<Response | null> => {
      try {
        return await this.#exchange(request, { label, priority: 'normal', timeoutMs: TIMING.initMs });
      } catch (error) {
        if (error instanceof OpTimeout) return null;
        throw error;
      }
    };

    // Hardware info is nice to have. A camera that is still booting may refuse
    // or ignore it; carry on and ask again later.
    const hw = await ask(cmd.getHardwareInfo(), 'hardware-info');
    const parsed = hw?.status === RESULT_OK ? parseHardwareInfo(hw.body) : null;
    if (parsed) this.#model = parsed;

    // Ask for pushes of just the statuses we show. A camera that rejects the
    // active-preset status (HERO5) gets a second try without it. No answer at
    // all is treated like a refusal: fall back to polling.
    this.#presetStatusSupported = true;
    let ids = WATCHED_STATUSES;
    let reply = await ask(cmd.registerStatuses(ids), 'register');
    if (reply && reply.status !== RESULT_OK) {
      ids = ids.filter((id) => id !== STATUS.ACTIVE_PRESET);
      reply = await ask(cmd.registerStatuses(ids), 'register');
      if (reply?.status === RESULT_OK) {
        this.#presetStatusSupported = false;
        this.#hooks.onEvent({ type: 'preset-status-unsupported' });
      }
    }
    this.#pushRegistered = reply?.status === RESULT_OK;

    if (!this.#pushRegistered) {
      const polled = await ask(cmd.getStatuses(WATCHED_STATUSES), 'poll');
      if (polled && polled.status !== RESULT_OK) {
        this.#presetStatusSupported = false;
        this.#hooks.onEvent({ type: 'preset-status-unsupported' });
        await ask(cmd.getStatuses(WATCHED_STATUSES.filter((id) => id !== STATUS.ACTIVE_PRESET)), 'poll');
      }
    }

    // Degrading is for a camera that answers some things. One that answers nothing is not usable.
    if (this.#packetsSeen === 0) throw new NoAnswer();
    if (!this.#pushRegistered) this.#hooks.onEvent({ type: 'push-unavailable' });
  }

  #startTimers(): void {
    if (!this.#keepAliveExempt()) {
      this.#keepAliveTimer = setInterval(() => void this.#keepAlive(), TIMING.keepAliveEveryMs);
    }
    if (!this.#pushRegistered) {
      this.#pollTimer = setInterval(() => void this.#poll(), TIMING.pollEveryMs);
    }
    if (!this.#model) this.#scheduleHardwareInfo(0);
  }

  #keepAliveExempt(): boolean {
    return this.#model !== null && this.#model.modelId <= KEEP_ALIVE_MIN_MODEL;
  }

  /** Background attempts to learn the model after initialisation went ahead without it. */
  #scheduleHardwareInfo(attempt: number): void {
    const delay = TIMING.hardwareInfoRetryMs[attempt];
    if (delay === undefined) return;
    this.#hardwareInfoTimer = setTimeout(async () => {
      this.#hardwareInfoTimer = null;
      const link = this.#link;
      let parsed: HardwareInfo | null = null;
      try {
        const reply = await this.#exchange(cmd.getHardwareInfo(), {
          label: 'hardware-info',
          priority: 'normal',
          timeoutMs: TIMING.commandMs,
        });
        if (reply.status === RESULT_OK) parsed = parseHardwareInfo(reply.body);
      } catch {
        // No answer this time either.
      }
      if (this.#link !== link || this.#phase !== 'ready') return;
      if (!parsed) return this.#scheduleHardwareInfo(attempt + 1);
      this.#model = parsed;
      if (this.#keepAliveExempt() && this.#keepAliveTimer !== null) {
        clearInterval(this.#keepAliveTimer);
        this.#keepAliveTimer = null;
      }
      this.#hooks.onEvent({ type: 'model-known', model: parsed.modelName });
      this.#emit();
    }, delay);
  }

  async #keepAlive(): Promise<void> {
    const sentAt = this.#now();
    try {
      const reply = await this.#send(cmd.keepAlive(), {
        label: 'keep-alive',
        priority: 'background',
        timeoutMs: TIMING.backgroundMs,
        dedupeKey: 'keep-alive',
      });
      if (reply) {
        this.#keepAliveAnswered = true;
        this.#keepAliveMisses = 0;
      }
    } catch (error) {
      if (!(error instanceof OpTimeout)) return; // preempted by a shutter, or link gone
      // Not every model is known to answer the keep-alive, so silence only
      // counts on a link that has answered one before...
      if (!this.#keepAliveAnswered) return;
      // ...and any packet at all since we asked proves the link is alive.
      if (this.#lastPacketAt >= sentAt) {
        this.#keepAliveMisses = 0;
        return;
      }
      if (++this.#keepAliveMisses >= TIMING.keepAliveMisses && this.#phase === 'ready') {
        this.#hooks.onEvent({ type: 'unresponsive' });
        this.#onLinkLost('unresponsive');
      }
    }
  }

  /**
   * Probe a link that looks connected with a status query, which every camera
   * is documented to answer (if only with an error status).
   */
  async #checkLink(): Promise<void> {
    const sentAt = this.#now();
    const link = this.#link;
    try {
      await this.#exchange(cmd.getStatuses([STATUS.ENCODING]), {
        label: 'link-check',
        priority: 'normal',
        timeoutMs: TIMING.backgroundMs,
      });
    } catch (error) {
      if (error instanceof OpCancelled) return;
      if (this.#link !== link || this.#phase !== 'ready') return;
      if (error instanceof OpTimeout && this.#lastPacketAt >= sentAt) return;
      this.#hooks.onEvent({ type: 'unresponsive' });
      this.#onLinkLost('unresponsive');
    }
  }

  async #poll(): Promise<void> {
    const ids = this.#presetStatusSupported
      ? WATCHED_STATUSES
      : WATCHED_STATUSES.filter((id) => id !== STATUS.ACTIVE_PRESET);
    try {
      await this.#send(cmd.getStatuses(ids), {
        label: 'poll',
        priority: 'background',
        timeoutMs: TIMING.backgroundMs,
        dedupeKey: 'poll',
      });
    } catch {
      // Background refresh: the next tick tries again.
    }
  }

  #enterSleep(): void {
    this.#clearRetry();
    this.#teardownLink();
    this.#status = { ...this.#status, encoding: false, busy: false };
    this.#recordingSince = null;
    this.#setPhase('sleeping');
  }

  #onLinkLost(kind: ErrorKind): void {
    if (this.#disposed || this.#phase === 'sleeping') return;
    const wasReady = this.#phase === 'ready';
    this.#teardownLink();
    if (!wasReady) return; // a failing connect attempt reports through its own catch
    this.#lastError = kind;
    this.#hooks.onEvent({ type: 'link-lost' });
    this.#scheduleRetry();
  }

  #scheduleRetry(): void {
    const delay = TIMING.backoffMs[this.#retryAttempt];
    if (delay === undefined) {
      this.#retryAt = null;
      this.#setPhase('disconnected');
      this.#hooks.onEvent({ type: 'retry-exhausted' });
      return;
    }
    this.#retryAttempt += 1;
    this.#retryAt = this.#now() + delay;
    this.#setPhase('reconnecting');
    this.#hooks.onEvent({ type: 'retry-scheduled', attempt: this.#retryAttempt, delayMs: delay });
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      this.#retryAt = null;
      void this.#connect('reconnecting', TIMING.connectRetryMs);
    }, delay);
  }

  #clearRetry(): void {
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#retryAt = null;
  }

  #teardownLink(): void {
    this.#epoch += 1;
    if (this.#keepAliveTimer !== null) clearInterval(this.#keepAliveTimer);
    if (this.#pollTimer !== null) clearInterval(this.#pollTimer);
    if (this.#hardwareInfoTimer !== null) clearTimeout(this.#hardwareInfoTimer);
    this.#keepAliveTimer = this.#pollTimer = this.#hardwareInfoTimer = null;
    this.#queue.clear();
    this.#waiters.clear();
    for (const channel of CHANNELS) this.#reassemblers[channel].reset();
    const link = this.#link;
    this.#link = null;
    this.#writeTail = Promise.resolve();
    link?.close();
  }

  #setPhase(phase: Phase): void {
    this.#phase = phase;
    this.#emit();
  }

  #emit(): void {
    if (!this.#disposed) this.#hooks.onChange(this.snapshot);
  }

  // ---- request / response ---------------------------------------------------

  async #exchange(
    request: cmd.Request,
    opts: { label: string; priority: Priority; timeoutMs: number },
  ): Promise<Response> {
    const reply = await this.#send(request, opts);
    if (!reply) throw new Error('unexpected deduplication');
    return reply;
  }

  /** Resolves with null when `dedupeKey` matched an operation already queued. */
  #send(
    request: cmd.Request,
    opts: { label: string; priority: Priority; timeoutMs: number; dedupeKey?: string },
  ): Promise<Response | null> {
    const key = `${request.channel}:${request.responseId}`;
    return this.#queue.enqueue(opts, async (signal) => {
      const link = this.#link;
      if (!link) throw new OpCancelled('cleared');
      const waiter: Waiter = { resolve: () => {} };
      const reply = new Promise<Response>((resolve) => {
        waiter.resolve = resolve;
      });
      this.#waiters.set(key, waiter);
      signal.addEventListener(
        'abort',
        () => {
          if (this.#waiters.get(key) === waiter) this.#waiters.delete(key);
        },
        { once: true },
      );
      for (const packet of fragment(request.payload)) {
        if (signal.aborted) throw signal.reason;
        await this.#write(link, request.channel, packet);
      }
      return reply;
    });
  }

  /** GATT permits one write at a time per device: chain them, even across aborted operations. */
  #write(link: CameraLink, channel: Channel, packet: Uint8Array): Promise<void> {
    const write = this.#writeTail.then(async () => {
      try {
        await link.write(channel, packet);
      } catch (error) {
        throw new WriteFailed(describe(error));
      }
    });
    this.#writeTail = write.catch(() => {});
    return write;
  }

  #onPacket(channel: Channel, packet: Uint8Array): void {
    this.#lastPacketAt = this.#now();
    this.#packetsSeen += 1;
    const result = this.#reassemblers[channel].push(packet);
    if (result.kind === 'partial') return;
    if (result.kind === 'error') {
      this.#hooks.onEvent({ type: 'protocol-error', reason: `${channel}: ${result.reason}` });
      return;
    }
    const response = parseResponse(result.payload);
    if (!response) {
      this.#hooks.onEvent({ type: 'protocol-error', reason: `${channel}: short message` });
      return;
    }
    if (channel === 'query' && response.status === RESULT_OK && isStatusMessage(response.id)) {
      this.#applyStatuses(decodeStatuses(parseTlv(response.body)));
    }
    const key = `${channel}:${response.id}`;
    const waiter = this.#waiters.get(key);
    if (waiter) {
      this.#waiters.delete(key);
      waiter.resolve(response);
    }
  }

  #applyStatuses(patch: StatusPatch): void {
    const before = this.#status;
    const next = { ...before, ...patch };
    this.#status = next;
    const recording = next.encoding ?? (next.videoDurationS ?? 0) > 0;
    if (!recording) {
      this.#recordingSince = null;
    } else if (patch.videoDurationS !== undefined) {
      this.#recordingSince = this.#now() - patch.videoDurationS * 1000;
    } else if (this.#recordingSince === null) {
      this.#recordingSince = this.#now() - (next.videoDurationS ?? 0) * 1000;
    }
    this.#emit();
  }
}

function isStatusMessage(id: number): boolean {
  return id === cmd.QUERY.GET_STATUS || id === cmd.QUERY.REGISTER_STATUS || id === cmd.QUERY.STATUS_PUSH;
}

function requestFor(action: Action): cmd.Request {
  switch (action.kind) {
    case 'shutter':
      return cmd.setShutter(action.on);
    case 'hilight':
      return cmd.tagHilight();
    case 'wifi':
      return cmd.setWifiAp(action.on);
    case 'locate':
      return cmd.setLocate(action.on);
    case 'sleep':
      return cmd.sleep();
    case 'preset':
      return cmd.loadPreset(action.id);
    case 'presetGroup':
      return cmd.loadPresetGroup(action.id);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** Map a connection error onto the guidance shown to the operator. Chrome's wording is matched loosely. */
export function classify(error: unknown): FailureReason {
  if (error instanceof OpTimeout) return 'timeout';
  if (error instanceof NoAnswer) return 'no-answer';
  if (!(error instanceof Error)) return 'other';
  if (/auth|pair|bond|encrypt/i.test(error.message) || error.name === 'SecurityError') return 'auth';
  if (error.name === 'NotSupportedError') return 'unsupported';
  if (error.name === 'NetworkError') return 'network';
  return 'other';
}
