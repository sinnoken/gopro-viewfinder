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
  Outcome,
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
  /**
   * Slow pace while a stop is owed: for reconnecting to a camera known to be
   * recording once the backoff schedule runs out, and for sending the stop
   * again on a link that stays up.
   */
  owedStopRetryMs: 30_000,
  /** Unconfirmed stops in a row, on one link, before the link itself is suspected. */
  owedStopAttempts: 3,
  /** A recording that began this long after the stop was pressed is a new one. Covers whole-second durations and latency. */
  newRecordingMs: 3_000,
  /** How long to wait for a usable duration when a recording camera reports 0. */
  durationWaitMs: 2_500,
  /** A single write pending for this long means the link no longer carries commands, even if pushes arrive. */
  writeStuckMs: 9_000,
  /** A link that drops this soon after a sleep command means the camera went to sleep. */
  sleepGraceMs: 15_000,
  /** Longest wait for the camera to acknowledge "pairing complete"; nothing depends on the answer. */
  pairingMs: 1_000,
  /** Status checks, and the pause between them, when a stop's acknowledgement is ambiguous. */
  stopChecks: 3,
  stopCheckEveryMs: 300,
  /** This long after a start, "not encoding" may only mean "not yet". */
  startSettleMs: 2_000,
  /** Pause before a stop is repeated to a camera that may still be starting. */
  startingStopRetryMs: 700,
  /** Waits between further hardware-info attempts when the first one got no usable answer. */
  hardwareInfoRetryMs: [2_000, 5_000, 10_000],
  /** Waits between further tries to register for status pushes when the camera did not answer. */
  registerRetryMs: [3_000, 10_000, 30_000],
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

interface SendOptions {
  label: string;
  priority: Priority;
  timeoutMs: number;
  supersedes?: string;
  /** Runs right before the first packet goes to the radio; not at all if the operation is dropped earlier. */
  onWrite?: () => void;
  /** Runs when the browser has confirmed every packet of the request. `late`: the operation had already ended. */
  onWritten?: (late: boolean) => void;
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
    management: new Reassembler(),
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
  /** Registration went unanswered, which says nothing about whether the camera supports it. */
  #registerUnanswered = false;
  #retryAttempt = 0;
  #retryAt: number | null = null;
  #lastError: ErrorKind | null = null;

  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  #pollTimer: ReturnType<typeof setInterval> | null = null;
  #hardwareInfoTimer: ReturnType<typeof setTimeout> | null = null;
  #registerTimer: ReturnType<typeof setTimeout> | null = null;
  #keepAliveMisses = 0;
  /** True once this link has answered a keep-alive: only then is silence meaningful. */
  #keepAliveAnswered = false;
  /** When the last packet of any kind arrived on this link. */
  #lastPacketAt = 0;
  #packetsSeen = 0;
  #lastFailure: ConnectFailure | null = null;
  /** The operator ended the automatic retries: only a manual retry may connect again. */
  #retryHeld = false;
  /** A sleep command handed to the radio, until something shows the camera is staying awake. */
  #sleepSent: { at: number; written: boolean } | null = null;
  /** A start was handed to the radio and no status has reported on encoding since. */
  #startUnconfirmed = false;
  #startWrittenAt = 0;
  #startCheckTimer: ReturnType<typeof setTimeout> | null = null;
  /** See CameraSnapshot.stopPending. */
  #stopWanted = false;
  /** When the operator pressed the stop that is wanted. */
  #stopWantedAt = 0;
  /** This stop has already cost one link: do not keep reconnecting to a camera that answers everything else. */
  #stopCostLink = false;
  /** Changes whenever a stop is settled or voided, so that one still in progress cannot revive itself. */
  #stopEra = 0;
  /** The running delivery of an owed stop, if any. */
  #delivery: { link: CameraLink; era: number } | null = null;
  /** When the write now in the browser's hands was started. */
  #writingSince: number | null = null;
  /** Shutter commands written on this link whose answer has not arrived: a later answer may be theirs. */
  #shutterUnanswered = 0;
  #connecting: Promise<void> | null = null;
  #connectAbort: AbortController | null = null;
  /** The running attempt. Once superseded it ends without a report or a retry of its own. */
  #attempt = { superseded: false };

  constructor(device: DeviceHandle, hooks: SessionHooks) {
    this.id = device.id;
    this.#device = device;
    this.#hooks = hooks;
    this.#now = hooks.now ?? Date.now;
  }

  get snapshot(): CameraSnapshot {
    const s = this.#status;
    const recording = isRecording(s);
    const reachable = this.#phase === 'ready';
    const away = !reachable && this.#phase !== 'sleeping';
    return {
      id: this.id,
      deviceName: this.#device.name,
      phase: this.#phase,
      model: this.#model,
      status: { ...s },
      recording,
      mayStillRecord: away && (recording || this.#startUnconfirmed),
      stopPending: this.#stopWanted,
      stoppable: reachable || (away && this.#mayBeRecording()),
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

  /** Manual retry: cancels any scheduled retry, gives up a running one, resets the backoff and connects now. */
  retryNow(): Promise<void> {
    if (this.#disposed || this.#phase === 'ready') return Promise.resolve();
    // Already connecting on request: starting over could withdraw the pairing prompt.
    if (this.#connecting && this.#phase === 'connecting') return this.#connecting;
    this.#clearRetry();
    this.#retryHeld = false;
    this.#retryAttempt = 0;
    const running = this.#connecting;
    if (!running) return this.#connect('connecting', TIMING.connectFirstMs);
    this.#attempt.superseded = true;
    this.#connectAbort?.abort(new OpCancelled('cleared'));
    this.#teardownLink();
    this.#setPhase('connecting');
    return running.then(() => {
      // Unless stopRetrying() came in between
      if (!this.#retryHeld) return this.#connect('connecting', TIMING.connectFirstMs);
    });
  }

  /**
   * Stop connecting until the operator asks again. Connecting wakes a camera
   * that was switched off by hand, so there has to be a way to leave it alone.
   */
  stopRetrying(): void {
    if (this.#disposed || (this.#phase !== 'reconnecting' && this.#phase !== 'connecting')) return;
    this.#retryHeld = true;
    this.#clearRetry();
    this.#connectAbort?.abort(new OpCancelled('cleared'));
    this.#teardownLink();
    this.#setPhase('disconnected');
    this.#hooks.onEvent({ type: 'retry-stopped' });
  }

  /** Forget a stop that has not been confirmed. The camera keeps doing whatever it is doing. */
  cancelStop(): void {
    this.#settleStop();
    this.#emit();
  }

  #settleStop(): void {
    this.#stopEra += 1;
    this.#stopWanted = this.#stopCostLink = false;
  }

  /**
   * The page is visible again. Timers may have been frozen and links may have
   * died unnoticed: retry what is down at once, and probe what looks up.
   */
  resume(): void {
    if (this.#disposed) return;
    if (this.#retryHeld || this.#connecting) return;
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
    if (action.kind === 'shutter') {
      if (!action.on) {
        const { outcome, code } = await this.#stop();
        return done(outcome, code);
      }
      // A new take makes an older, unconfirmed stop void, even when this start goes nowhere.
      this.cancelStop();
    }
    if (this.#phase !== 'ready' || !this.#link) return done('offline');

    const start = action.kind === 'shutter';
    let sleepWritten = false;
    let earlierStart = false;
    try {
      const response = await this.#exchange(requestFor(action), {
        label: start ? 'shutter-on' : action.kind,
        priority: start ? 'urgent' : 'normal',
        timeoutMs: start ? TIMING.shutterMs : TIMING.commandMs,
        onWrite: () => {
          this.#sleepSent = action.kind === 'sleep' ? { at: this.#now(), written: false } : null;
          if (start) {
            earlierStart = this.#startUnconfirmed;
            this.#startGoesOut();
          }
        },
        onWritten: (late) => {
          // A slow radio may deliver the start only now
          if (start && this.#status.encoding !== true) this.#startGoesOut();
          if (!late && this.#sleepSent) sleepWritten = this.#sleepSent.written = true;
        },
      });
      if (response.status !== RESULT_OK) {
        if (start) this.#startUnconfirmed = earlierStart; // an earlier one may still take effect
        if (action.kind === 'sleep') this.#sleepSent = null;
        return done('failed', response.status);
      }
      if (action.kind === 'sleep') this.#enterSleep();
      return done('ok');
    } catch (error) {
      if (action.kind === 'sleep') {
        // The write can fail a moment before the browser reports the disconnect.
        if (error instanceof WriteFailed) await pause(TIMING.stopCheckEveryMs);
        // Without a completed write nothing says the command got there.
        if (this.#phaseIs('sleeping')) return done(sleepWritten ? 'ok' : 'offline');
      }
      if (error instanceof OpTimeout) return done('timeout');
      if (error instanceof OpCancelled) return done(error.reason === 'preempted' ? 'cancelled' : 'offline');
      return done('error');
    }
  }

  /** `this.#phase` compared without the narrowing TypeScript carries across an await. */
  #phaseIs(phase: Phase): boolean {
    return this.#phase === phase;
  }

  /** Recording as far as we know, or no way to tell. */
  #mayBeRecording(): boolean {
    const s = this.#status;
    const unknown = s.encoding === undefined && s.videoDurationS === undefined;
    return unknown || isRecording(s) || this.#startUnconfirmed;
  }

  /**
   * Stop recording. If the camera cannot be reached, or the stop goes
   * unanswered while the camera may be recording, remember it: it is sent
   * again, on this link or the next, until it is confirmed, cancelled or
   * overtaken by a start.
   */
  async #stop(pressedAt = this.#now()): Promise<{ outcome: Outcome; code?: number }> {
    if (this.#phase === 'sleeping') return { outcome: 'offline' };
    if (this.#phase !== 'ready' || !this.#link) return { outcome: this.#oweStop(pressedAt) ? 'queued' : 'offline' };
    const era = this.#stopEra;
    const owe = (): boolean => era === this.#stopEra && this.#oweStop(pressedAt);
    try {
      const { response, ambiguous } = await this.#sendStop();
      if (response.status !== RESULT_OK) {
        // A camera that is just starting may refuse the stop and then record.
        if (this.#starting()) owe();
        return { outcome: 'failed', code: response.status };
      }
      if ((ambiguous || this.#starting()) && !(await this.#confirmStopped())) {
        owe();
        return { outcome: 'timeout' };
      }
      if (era === this.#stopEra) {
        this.#settleStop();
        this.#startUnconfirmed = false;
      }
      return { outcome: 'ok' };
    } catch (error) {
      if (this.#disposed || this.#phaseIs('sleeping')) return { outcome: 'offline' };
      if (error instanceof OpCancelled && error.reason === 'preempted') return { outcome: 'cancelled' }; // by a newer stop
      const owed = owe();
      if (error instanceof OpTimeout) return { outcome: 'timeout' };
      if (error instanceof OpCancelled) return { outcome: owed ? 'queued' : 'offline' };
      return { outcome: 'error' };
    }
  }

  /** Remember an undelivered stop. Returns false when the camera is known not to be recording. */
  #oweStop(pressedAt: number): boolean {
    if (!this.#mayBeRecording()) return false;
    this.#stopWanted = true;
    this.#stopWantedAt = pressedAt;
    // Automatic retries had run out: a recording camera that is owed a stop is worth looking for again.
    if (this.#phase === 'disconnected' && !this.#retryHeld && this.#knownRecording()) this.#scheduleRetry();
    else this.#emit();
    if (this.#phase === 'ready') void this.#deliverOwedStop(1);
    return true;
  }

  /** Recording when last heard from, or told to start since. Unlike #mayBeRecording, "no idea" is a no. */
  #knownRecording(): boolean {
    return isRecording(this.#status) || this.#startUnconfirmed;
  }

  /**
   * Start and stop are answered with the same id, so an answer that arrives
   * while an earlier shutter command is still unanswered may belong to that
   * one. `ambiguous` says so.
   */
  async #sendStop(): Promise<{ response: Response; ambiguous: boolean }> {
    let ambiguous = false;
    const response = await this.#exchange(cmd.setShutter(false), {
      label: 'shutter-off',
      priority: 'stop',
      timeoutMs: TIMING.shutterMs,
      supersedes: 'shutter-on',
      onWrite: () => {
        ambiguous = this.#shutterUnanswered > 0;
        this.#sleepSent = null;
      },
    });
    return { response, ambiguous };
  }

  /** A start went out moments ago and the camera has not reported to be encoding yet. */
  #starting(): boolean {
    return this.#startUnconfirmed && this.#now() - this.#startWrittenAt < TIMING.startSettleMs;
  }

  #startGoesOut(): void {
    this.#startUnconfirmed = true;
    this.#startWrittenAt = this.#now();
    this.#scheduleStartCheck();
  }

  /** Once the start had its time, ask what came of it: a status before that proves nothing, and there may be no other. */
  #scheduleStartCheck(): void {
    if (this.#startCheckTimer !== null) clearTimeout(this.#startCheckTimer);
    this.#startCheckTimer = setTimeout(() => {
      this.#startCheckTimer = null;
      if (this.#startUnconfirmed && this.#phase === 'ready') void this.#refreshEncoding();
    }, Math.max(0, this.#startWrittenAt + TIMING.startSettleMs - this.#now()));
  }

  /** Ask the camera itself whether it is still encoding. While it may still be starting, a "no" is asked again. */
  async #confirmStopped(): Promise<boolean> {
    let still = 0;
    for (let first = true; still < TIMING.stopChecks; first = false) {
      if (!first) await pause(TIMING.stopCheckEveryMs);
      const reply = await this.#exchange(cmd.getStatuses([STATUS.ENCODING]), {
        label: 'stop-check',
        priority: 'urgent',
        timeoutMs: TIMING.backgroundMs,
      });
      if (reply.status !== RESULT_OK || decodeStatuses(parseTlv(reply.body)).encoding !== false) still += 1;
      else if (!this.#starting()) return true;
    }
    return false;
  }

  /**
   * Send an owed stop until the camera confirms it. A status saying "not
   * encoding" settles it too. `misses` is how many stops in a row have already
   * gone unconfirmed on this link. After a few, the link is given up once, in
   * case it is at fault; a camera that still does not confirm on the next link
   * is asked again at a slow pace.
   */
  async #deliverOwedStop(misses: number): Promise<void> {
    const link = this.#link;
    const era = this.#stopEra;
    if (!link || (this.#delivery?.link === link && this.#delivery.era === era)) return;
    const mine = { link, era };
    this.#delivery = mine;
    const active = (): boolean => this.#link === link && this.#stopEra === era && this.#phaseIs('ready');
    try {
      while (active()) {
        if (this.#starting()) await pause(TIMING.startingStopRetryMs);
        if (misses > 0) await this.#refreshEncoding();
        if (active() && isRecording(this.#status) && !this.#status.videoDurationS) await pause(TIMING.durationWaitMs);
        if (!active()) return;
        if (this.#recordingIsNewer()) {
          this.#settleStop();
          this.#emit();
          return this.#hooks.onEvent({ type: 'owed-stop-void' });
        }
        const { outcome } = await this.#stop(this.#stopWantedAt);
        if (outcome === 'ok') {
          this.#emit();
          return this.#hooks.onEvent({ type: 'owed-stop', ok: true });
        }
        if (!active()) return;
        misses += 1;
        if (misses < TIMING.owedStopAttempts) continue;
        if (outcome !== 'failed' && !this.#stopCostLink) {
          this.#stopCostLink = true;
          return this.#giveUpLink();
        }
        if (misses === TIMING.owedStopAttempts) this.#hooks.onEvent({ type: 'owed-stop', ok: false });
        await pause(TIMING.owedStopRetryMs);
      }
    } finally {
      if (this.#delivery === mine) this.#delivery = null;
    }
  }

  /** Ask for the encoding state and duration; the answer lands in #status. */
  async #refreshEncoding(): Promise<void> {
    try {
      await this.#exchange(cmd.getStatuses([STATUS.ENCODING, STATUS.VIDEO_DURATION]), {
        label: 'stop-check',
        priority: 'urgent',
        timeoutMs: TIMING.backgroundMs,
      });
    } catch {
      // Go by what is known.
    }
  }

  /**
   * True when the camera's own duration shows that the running recording began
   * after the operator pressed stop, so somebody started it on the camera. A
   * camera that reports no duration gets the benefit of the stop.
   */
  #recordingIsNewer(): boolean {
    if (!isRecording(this.#status) || !this.#status.videoDurationS || this.#recordingSince === null) return false;
    // A start from here that a slow radio delivered after the stop was pressed isn't somebody else's
    return this.#recordingSince > Math.max(this.#stopWantedAt, this.#startWrittenAt) + TIMING.newRecordingMs;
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
    const attempt = (this.#attempt = { superseded: false });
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
      if (this.#disposed || attempt.superseded) {
        link.close();
        return;
      }
      this.#link = link;
      this.#packetsSeen = 0;
      this.#keepAliveAnswered = false;
      this.#keepAliveMisses = 0;
      this.#sleepSent = null;
      this.#shutterUnanswered = 0;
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
      if (this.#startUnconfirmed) this.#scheduleStartCheck();
      if (this.#stopWanted) void this.#deliverOwedStop(0);
    } catch (error) {
      if (this.#disposed) return;
      if (attempt.superseded || this.#retryHeld) return this.#teardownLink(); // retryNow() or stopRetrying() has set the phase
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

    // Leave the pairing screen, as the official SDK does on every connect.
    // Nothing depends on the answer.
    if (this.#link?.supports('management')) {
      try {
        await this.#exchange(cmd.pairingComplete(), {
          label: 'pairing-complete',
          priority: 'normal',
          timeoutMs: TIMING.pairingMs,
        });
      } catch (error) {
        if (error instanceof OpCancelled) throw error;
      }
    }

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
    this.#registerUnanswered = reply === null;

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
      if (this.#registerUnanswered) this.#scheduleRegister(0);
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
      let preempted = false;
      try {
        const reply = await this.#exchange(cmd.getHardwareInfo(), {
          label: 'hardware-info',
          priority: 'background', // the shutter must be able to interrupt it
          timeoutMs: TIMING.commandMs,
        });
        if (reply.status === RESULT_OK) parsed = parseHardwareInfo(reply.body);
      } catch (error) {
        // No answer this time either, or a shutter command took over: that does not use up a try.
        preempted = error instanceof OpCancelled && error.reason === 'preempted';
      }
      if (this.#link !== link || this.#phase !== 'ready') return;
      if (!parsed) return this.#scheduleHardwareInfo(preempted ? attempt : attempt + 1);
      this.#model = parsed;
      if (this.#keepAliveExempt() && this.#keepAliveTimer !== null) {
        clearInterval(this.#keepAliveTimer);
        this.#keepAliveTimer = null;
      }
      this.#hooks.onEvent({ type: 'model-known', model: parsed.modelName });
      this.#emit();
    }, delay);
  }

  /** Background attempts to get pushes after all. Polling goes on until one succeeds; a refusal is final. */
  #scheduleRegister(attempt: number): void {
    const delay = TIMING.registerRetryMs[attempt];
    if (delay === undefined) return;
    this.#registerTimer = setTimeout(async () => {
      this.#registerTimer = null;
      const link = this.#link;
      let next = attempt;
      try {
        const reply = await this.#exchange(cmd.registerStatuses(this.#watched()), {
          label: 'register',
          priority: 'background',
          timeoutMs: TIMING.commandMs,
        });
        if (this.#link !== link || reply.status !== RESULT_OK) return;
        this.#pushRegistered = true;
        if (this.#pollTimer !== null) clearInterval(this.#pollTimer);
        this.#pollTimer = null;
        return this.#hooks.onEvent({ type: 'push-restored' });
      } catch (error) {
        // A shutter command that took over does not use up a try.
        if (!(error instanceof OpCancelled && error.reason === 'preempted')) next += 1;
      }
      if (this.#link === link && this.#phase === 'ready') this.#scheduleRegister(next);
    }, delay);
  }

  #watched(): readonly number[] {
    return this.#presetStatusSupported ? WATCHED_STATUSES : WATCHED_STATUSES.filter((id) => id !== STATUS.ACTIVE_PRESET);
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
        priority: 'background',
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
    try {
      await this.#send(cmd.getStatuses(this.#watched()), {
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
    this.#startUnconfirmed = false;
    this.#settleStop();
    this.#sleepSent = null;
    this.#recordingSince = null;
    this.#setPhase('sleeping');
  }

  #onLinkLost(kind: ErrorKind): void {
    if (this.#disposed || this.#phase === 'sleeping') return;
    const wasReady = this.#phase === 'ready';
    // An idle camera may drop the link before its answer to the sleep command
    // gets through. Reconnecting would wake it again. One that is, or may be,
    // recording is never taken for asleep: it has to stay visible as such. When it
    // is we who give the link up, a command that was never written says nothing.
    const slept = this.#sleepSent;
    if (
      wasReady &&
      slept &&
      (slept.written || kind === 'link-lost') &&
      !this.#mayBeRecording() &&
      this.#now() - slept.at <= TIMING.sleepGraceMs
    ) {
      return this.#enterSleep();
    }
    this.#teardownLink();
    if (!wasReady) return; // a failing connect attempt reports through its own catch
    this.#lastError = kind;
    this.#hooks.onEvent({ type: 'link-lost' });
    this.#scheduleRetry();
  }

  #scheduleRetry(): void {
    const delay = TIMING.backoffMs[this.#retryAttempt] ?? (this.#stopWanted && this.#knownRecording() ? TIMING.owedStopRetryMs : undefined);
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
    if (this.#registerTimer !== null) clearTimeout(this.#registerTimer);
    if (this.#startCheckTimer !== null) clearTimeout(this.#startCheckTimer);
    this.#startCheckTimer = null;
    this.#keepAliveTimer = this.#pollTimer = this.#hardwareInfoTimer = this.#registerTimer = null;
    this.#queue.clear();
    this.#waiters.clear();
    for (const channel of CHANNELS) this.#reassemblers[channel].reset();
    const link = this.#link;
    this.#link = null;
    this.#writeTail = Promise.resolve();
    this.#writingSince = null;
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
    opts: SendOptions,
  ): Promise<Response> {
    const reply = await this.#send(request, opts);
    if (!reply) throw new Error('unexpected deduplication');
    return reply;
  }

  /** Resolves with null when `dedupeKey` matched an operation already queued. */
  #send(
    request: cmd.Request,
    opts: SendOptions & { dedupeKey?: string },
  ): Promise<Response | null> {
    const key = `${request.channel}:${request.responseId}`;
    const operation = this.#queue.enqueue(opts, async (signal) => {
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
      let first = true;
      for (const packet of fragment(request.payload)) {
        const onWrite = first ? opts.onWrite : undefined;
        first = false;
        await this.#write(link, request, packet, signal, onWrite);
      }
      opts.onWritten?.(signal.aborted);
      return reply;
    });
    operation.catch((error: unknown) => {
      if (error instanceof OpTimeout) this.#checkStuckWrite();
    });
    return operation;
  }

  /**
   * A write that never settles blocks every later one, while status pushes may
   * keep arriving and make the link look alive. Give such a link up.
   */
  #checkStuckWrite(): void {
    if (this.#phase !== 'ready' || this.#writingSince === null) return;
    if (this.#now() - this.#writingSince >= TIMING.writeStuckMs) this.#giveUpLink();
  }

  #giveUpLink(): void {
    this.#hooks.onEvent({ type: 'unresponsive' });
    this.#onLinkLost('unresponsive');
  }

  /**
   * GATT permits one write at a time per device: chain them, even across
   * aborted operations. The wait can outlast the operation, so `signal` is
   * checked again right before writing: a command already reported as timed out
   * or overtaken must not reach the camera later.
   */
  #write(
    link: CameraLink,
    request: cmd.Request,
    packet: Uint8Array,
    signal: AbortSignal,
    onWrite?: () => void,
  ): Promise<void> {
    const write = this.#writeTail.then(async () => {
      signal.throwIfAborted();
      onWrite?.();
      if (isShutter(request.channel, request.responseId)) this.#shutterUnanswered += 1;
      this.#writingSince = this.#now();
      try {
        await link.write(request.channel, packet);
      } catch (error) {
        throw new WriteFailed(describe(error));
      } finally {
        if (this.#link === link) this.#writingSince = null;
      }
    });
    this.#writeTail = write.catch(() => {});
    return write;
  }

  #onPacket(channel: Channel, packet: Uint8Array): void {
    this.#lastPacketAt = this.#now();
    // An answer about pairing alone does not make a camera usable.
    if (channel !== 'management') this.#packetsSeen += 1;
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
    if (isShutter(channel, response.id)) this.#shutterUnanswered = Math.max(0, this.#shutterUnanswered - 1);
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
    const notYet = patch.encoding === false && this.#starting();
    if (patch.encoding !== undefined && !notYet) this.#startUnconfirmed = false;
    const recording = isRecording(next);
    if (patch.encoding === false && !notYet && this.#stopWanted) this.#settleStop();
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

/** Prefer the encoding flag; fall back to a non-zero duration only when the camera never reported it. */
function isRecording(s: StatusPatch): boolean {
  return s.encoding ?? (s.videoDurationS ?? 0) > 0;
}

function isShutter(channel: Channel, id: number): boolean {
  return channel === 'command' && id === cmd.CMD.SET_SHUTTER;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
