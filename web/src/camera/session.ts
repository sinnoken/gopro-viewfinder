import { ConnectLine } from '../ble/connect-line';
import { OpCancelled, OpTimeout } from '../ble/op-queue';
import type { DeviceHandle } from '../ble/transport';
import * as cmd from '../protocol/commands';
import { isRecording, NEW_RECORDING_MS, recordingIsNewer, takesSinglePhotos } from './rules';
import { parsePresets, type OfferedPreset } from '../protocol/presets';
import { WATCHED_SETTINGS } from '../protocol/readout';
import {
  decodeStatuses,
  parseHardwareInfo,
  parseTlv,
  RESULT_INVALID,
  RESULT_OK,
  STATUS,
  WATCHED_STATUSES,
  type HardwareInfo,
  type Response,
  type StatusPatch,
} from '../protocol/responses';
import { LinkExchange, noLink, WriteFailed, type SendOptions } from './link-exchange';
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
  /** Part of these deadlines in which the camera itself must be reached. Nobody else can connect meanwhile. */
  reachFirstMs: 20_000,
  reachRetryMs: 15_000,
  /** Attempts in a row that may run out of time while other cameras are connected. */
  silentAttempts: 2,
  /** Per-request deadline while initialising a new link. */
  initMs: 4_000,
  commandMs: 4_000,
  shutterMs: 3_000,
  backgroundMs: 2_000,
  keepAliveEveryMs: 3_000,
  pollEveryMs: 2_000,
  /** For a camera that doesn't push its settings. They are for reading, so nothing waits for them. */
  settingsEveryMs: 10_000,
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
  /** The camera reports a photo about 3.3 s after the command; its own self-timer may add 10 s. */
  photoStartMs: 15_000,
  /** Checks whether a mode was taken, and the pause between them. A HERO9 accepts modes that it doesn't have. */
  presetChecks: 6,
  presetCheckEveryMs: 300,
  /** Checks after a refused stop: a HERO10 refuses one while it is still saving, which took it 1.6 s. */
  refusedStopChecks: 8,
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

/** For a camera that knows no presets. */
const WITHOUT_PRESET = WATCHED_STATUSES.filter((id) => id !== STATUS.ACTIVE_PRESET && id !== STATUS.MODE);

export interface SessionHooks {
  /** Shared by all cameras of the page. */
  line?: ConnectLine;
  /** Whether any other camera is connected now. */
  othersConnected?(): boolean;
  onChange(snapshot: CameraSnapshot): void;
  onEvent(event: SessionEvent): void;
  now?: () => number;
}

class NoAnswer extends Error {
  constructor() {
    super('camera connected but did not answer');
    this.name = 'NoAnswer';
  }
}

/**
 * One camera: its connection and reconnect policy, its state, and the promise
 * that a stop asked for is delivered. Talking over the link is LinkExchange's
 * job. Nothing in here is shared with any other camera.
 */
export class CameraSession {
  readonly id: string;
  readonly #device: DeviceHandle;
  readonly #hooks: SessionHooks;
  readonly #now: () => number;
  /** The current link. Compare it to tell whether it is still the same one after a wait. */
  #link: LinkExchange | null = null;
  /** Incremented per link so callbacks from an old link are ignored. */
  #epoch = 0;
  #disposed = false;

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
  /** Retries of requests that initialisation went ahead without. */
  readonly #backgroundTimers = new Set<ReturnType<typeof setTimeout>>();
  #keepAliveMisses = 0;
  /** True once this link has answered a keep-alive: only then is silence meaningful. */
  #keepAliveAnswered = false;
  #lastFailure: ConnectFailure | null = null;
  /** The operator ended the automatic retries: only a manual retry may connect again. */
  #retryHeld = false;
  /** Attempts in a row in which the camera could not be reached in time. */
  #silentAttempts = 0;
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
  #delivery: { link: LinkExchange; era: number } | null = null;
  readonly #line: ConnectLine;
  #presets: readonly OfferedPreset[] | null = null;
  /** A photo was asked for: runs until the camera is seen taking it, and is 'taking' from then to the end. */
  #photo: ReturnType<typeof setTimeout> | 'taking' | null = null;
  #settings: ReadonlyMap<number, number> = new Map();
  #settingsTimer: ReturnType<typeof setInterval> | null = null;
  #connecting: Promise<void> | null = null;
  #connectAbort: AbortController | null = null;
  /** The running attempt. Once superseded it ends without a report or a retry of its own. */
  #attempt = { superseded: false };

  constructor(device: DeviceHandle, hooks: SessionHooks) {
    this.id = device.id;
    this.#device = device;
    this.#hooks = hooks;
    this.#now = hooks.now ?? Date.now;
    this.#line = hooks.line ?? new ConnectLine();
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
      settings: this.#settings,
      recording,
      mayStillRecord: away && (recording || this.#startUnconfirmed),
      stopPending: this.#stopWanted,
      stoppable: reachable || (away && this.#mayBeRecording()),
      presets: this.#presets,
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
    this.#retryAttempt = this.#silentAttempts = 0;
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
    const presetBefore = this.#status.presetId;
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
      if (start) this.#watchPhoto();
      if (action.kind === 'preset' && !(await this.#presetTaken(action.id, presetBefore))) return done('ignored');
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
      if (response.status === RESULT_INVALID && !this.#starting() && (await this.#confirmStopped(TIMING.refusedStopChecks))) {
        // A HERO10 has no use for a stop when it isn't recording. That is what was wanted.
        if (era === this.#stopEra) this.#settleStop();
        return { outcome: 'ok' };
      }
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
        ambiguous = (this.#link?.shutterUnanswered ?? 0) > 0;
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
  async #confirmStopped(checks: number = TIMING.stopChecks): Promise<boolean> {
    let still = 0;
    for (let first = true; still < checks; first = false) {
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
        // The duration only matters once the recording could be somebody else's.
        const couldBeNewer = this.#now() - Math.max(this.#stopWantedAt, this.#startWrittenAt) > NEW_RECORDING_MS;
        if (active() && couldBeNewer && isRecording(this.#status) && !this.#status.videoDurationS) await pause(TIMING.durationWaitMs);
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
        // Refused because it is still starting: that is an answer, not a sign of a bad link.
        if (outcome === 'failed' && this.#startUnconfirmed) continue;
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
    return recordingIsNewer(Math.max(this.#stopWantedAt, this.#startWrittenAt), this.#recordingSince);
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
    // The deadlines cover connecting and subscribing, not the wait for other cameras. On expiry
    // the transport cancels the attempt and settles before any other attempt may start.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let reach: ReturnType<typeof setTimeout> | undefined;
    let leaveLine = (): void => {};
    let reached = false;
    let link: LinkExchange | null = null;
    try {
      try {
        const byHand = this.#phase === 'connecting';
        leaveLine = await this.#line.enter(abort.signal, byHand || this.#stopWanted);
        const late = (): void => abort.abort(new OpTimeout('connect'));
        deadline = setTimeout(late, deadlineMs);
        reach = setTimeout(late, byHand ? TIMING.reachFirstMs : TIMING.reachRetryMs);
        const opened = await this.#device.connect(
          {
            onConnected: () => {
              reached = true;
              clearTimeout(reach);
              leaveLine();
            },
            onPacket: (channel, packet) => {
              if (epoch === this.#epoch) this.#link?.feed(channel, packet);
            },
            onDisconnect: () => {
              if (epoch === this.#epoch) this.#onLinkLost('link-lost');
            },
          },
          abort.signal,
        );
        link = new LinkExchange(opened, this.#now, {
          onStatus: (patch) => this.#applyStatuses(patch),
          onSettings: (values) => {
            this.#settings = new Map([...this.#settings, ...values]);
            this.#emit();
          },
          onProtocolError: (reason) => this.#hooks.onEvent({ type: 'protocol-error', reason }),
          onTimeout: () => this.#checkStuckWrite(),
        });
      } finally {
        clearTimeout(deadline);
        clearTimeout(reach);
        leaveLine();
        if (this.#connectAbort === abort) this.#connectAbort = null;
      }
      if (this.#disposed || attempt.superseded) {
        link.close();
        return;
      }
      this.#link = link;
      this.#keepAliveAnswered = false;
      this.#keepAliveMisses = 0;
      this.#sleepSent = null;
      await this.#initialise();
      if (this.#disposed) return;
      if (this.#link !== link) throw new Error('link lost during initialisation');
      this.#retryAttempt = this.#silentAttempts = 0;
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
      this.#hooks.onEvent({ type: 'connect-failed', reason: this.#lastFailure.reason, message: this.#lastFailure.detail, known: this.#model !== null });
      this.#silentAttempts = !reached && this.#lastFailure.reason === 'timeout' ? this.#silentAttempts + 1 : 0;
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
      ids = WITHOUT_PRESET;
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
        await ask(cmd.getStatuses(WITHOUT_PRESET), 'poll');
      }
    }

    // Degrading is for a camera that answers some things. One that answers nothing is not usable.
    if (this.#link?.packetsSeen === 0) throw new NoAnswer();
    if (!this.#pushRegistered) this.#hooks.onEvent({ type: 'push-unavailable' });
  }

  #startTimers(): void {
    if (!this.#keepAliveExempt()) {
      this.#keepAliveTimer = setInterval(() => void this.#keepAlive(), TIMING.keepAliveEveryMs);
    }
    if (!this.#pushRegistered) {
      this.#pollTimer = setInterval(() => void this.#poll(), TIMING.pollEveryMs);
      if (this.#registerUnanswered) this.#retryInBackground(TIMING.registerRetryMs, () => this.#registerAgain());
    }
    if (!this.#model) this.#retryInBackground(TIMING.hardwareInfoRetryMs, () => this.#learnModel());
    void this.#watchSettings();
    this.readPresets();
  }

  /** Ask for pushes of the settings shown on the card; read them now and then from a camera that refuses. */
  async #watchSettings(): Promise<void> {
    const link = this.#link;
    const reply = await this.#link
      ?.send(cmd.registerSettings(WATCHED_SETTINGS), { label: 'settings', priority: 'background', timeoutMs: TIMING.commandMs, dedupeKey: 'settings' })
      .catch(() => null);
    if (this.#link !== link || this.#phase !== 'ready' || reply?.status === RESULT_OK) return;
    this.#readSettings();
    this.#settingsTimer = setInterval(() => this.#readSettings(), TIMING.settingsEveryMs);
  }

  #readSettings(): void {
    void this.#link?.send(cmd.getSettings(WATCHED_SETTINGS), { label: 'settings', priority: 'background', timeoutMs: TIMING.commandMs, dedupeKey: 'settings' }).catch(() => {});
  }

  /** Ask what the camera offers. Presets can be added and removed on the camera, so the menu asks again. */
  readPresets(): void {
    // Older ones may not answer at all, and other requests would have to wait for that
    if (!this.#model || this.#keepAliveExempt()) return;
    const link = this.#link;
    void link
      ?.send(cmd.getPresets(), { label: 'presets', priority: 'background', timeoutMs: TIMING.backgroundMs, dedupeKey: 'presets' })
      .then((reply) => {
        const presets = reply?.status === cmd.QUERY.PRESETS ? parsePresets(reply.body) : [];
        if (this.#link !== link || presets.length === 0) return;
        this.#presets = presets;
        this.#emit();
      })
      .catch(() => {});
  }

  /** The camera's "ok" doesn't mean that it changed the mode, its status does. */
  async #presetTaken(id: number, before: number | undefined): Promise<boolean> {
    const same = (): boolean => this.#status.presetId === before; // else it did change, to this one or already to a later one
    for (let check = 0; this.#presetStatusSupported && before !== id && same(); check += 1) {
      if (check >= TIMING.presetChecks) return false;
      if (check > 0) await pause(TIMING.presetCheckEveryMs);
      try {
        await this.#exchange(cmd.getStatuses([STATUS.ACTIVE_PRESET]), { label: 'preset-check', priority: 'normal', timeoutMs: TIMING.backgroundMs });
      } catch {
        return true; // no way to tell, and the camera did accept it
      }
    }
    return true;
  }

  /** The answer to the command says nothing about the photo: watch the camera take it. Needs pushes, as it only takes a second. */
  #watchPhoto(): void {
    this.#endPhoto();
    if (!this.#pushRegistered || !takesSinglePhotos(this.#status.mode)) return;
    this.#photo = this.#status.encoding ? 'taking' : setTimeout(() => this.#endPhoto(false), TIMING.photoStartMs);
  }

  #endPhoto(seen?: boolean): void {
    if (this.#photo !== null && this.#photo !== 'taking') clearTimeout(this.#photo);
    if (this.#photo !== null && seen !== undefined) this.#hooks.onEvent({ type: 'photo', seen });
    this.#photo = null;
  }

  #keepAliveExempt(): boolean {
    return this.#model !== null && this.#model.modelId <= KEEP_ALIVE_MIN_MODEL;
  }

  /**
   * Repeat a request in the background until `attempt` says it is settled or
   * the delays run out. A shutter command that takes over does not use up a try.
   */
  #retryInBackground(delays: readonly number[], attempt: () => Promise<boolean>, index = 0): void {
    const delay = delays[index];
    if (delay === undefined) return;
    const link = this.#link;
    const timer = setTimeout(async () => {
      this.#backgroundTimers.delete(timer);
      let next = index + 1;
      try {
        if (await attempt()) return;
      } catch (error) {
        if (error instanceof OpCancelled && error.reason === 'preempted') next = index;
      }
      if (this.#link === link && this.#phase === 'ready') this.#retryInBackground(delays, attempt, next);
    }, delay);
    this.#backgroundTimers.add(timer);
  }

  /** Learn the model after initialisation went ahead without it. */
  async #learnModel(): Promise<boolean> {
    const reply = await this.#exchange(cmd.getHardwareInfo(), {
      label: 'hardware-info',
      priority: 'background', // the shutter must be able to interrupt it
      timeoutMs: TIMING.commandMs,
    });
    const parsed = reply.status === RESULT_OK ? parseHardwareInfo(reply.body) : null;
    if (!parsed) return false;
    this.#model = parsed;
    if (this.#keepAliveExempt() && this.#keepAliveTimer !== null) {
      clearInterval(this.#keepAliveTimer);
      this.#keepAliveTimer = null;
    }
    this.readPresets();
    this.#hooks.onEvent({ type: 'model-known', model: parsed.modelName });
    this.#emit();
    return true;
  }

  /** Get pushes after all. Polling goes on until this succeeds; a refusal is final. */
  async #registerAgain(): Promise<boolean> {
    const reply = await this.#exchange(cmd.registerStatuses(this.#watched()), {
      label: 'register',
      priority: 'background',
      timeoutMs: TIMING.commandMs,
    });
    if (reply.status !== RESULT_OK) return true;
    this.#pushRegistered = true;
    if (this.#pollTimer !== null) clearInterval(this.#pollTimer);
    this.#pollTimer = null;
    this.#hooks.onEvent({ type: 'push-restored' });
    return true;
  }

  #watched(): readonly number[] {
    return this.#presetStatusSupported ? WATCHED_STATUSES : WITHOUT_PRESET;
  }

  async #keepAlive(): Promise<void> {
    const sentAt = this.#now();
    try {
      const reply = await this.#link?.send(cmd.keepAlive(), {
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
      if ((this.#link?.lastPacketAt ?? 0) >= sentAt) {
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
      if (error instanceof OpTimeout && (this.#link?.lastPacketAt ?? 0) >= sentAt) return;
      this.#hooks.onEvent({ type: 'unresponsive' });
      this.#onLinkLost('unresponsive');
    }
  }

  async #poll(): Promise<void> {
    try {
      await this.#link?.send(cmd.getStatuses(this.#watched()), {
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
    // Only a camera that has to be stopped is worth trying for ever, and worth the time of the others.
    const mustStop = this.#stopWanted && this.#knownRecording();
    const inTheWay = this.#silentAttempts >= TIMING.silentAttempts && (this.#hooks.othersConnected?.() ?? false);
    const delay = mustStop && inTheWay ? TIMING.owedStopRetryMs : (TIMING.backoffMs[this.#retryAttempt] ?? (mustStop ? TIMING.owedStopRetryMs : undefined));
    if (delay === undefined || (inTheWay && !mustStop)) {
      this.#retryAt = null;
      this.#setPhase('disconnected');
      this.#hooks.onEvent({ type: delay === undefined ? 'retry-exhausted' : 'retry-gave-way' });
      return;
    }
    this.#retryAttempt = Math.min(this.#retryAttempt + 1, TIMING.backoffMs.length);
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
    if (this.#settingsTimer !== null) clearInterval(this.#settingsTimer);
    this.#settingsTimer = null;
    for (const timer of this.#backgroundTimers) clearTimeout(timer);
    this.#backgroundTimers.clear();
    if (this.#startCheckTimer !== null) clearTimeout(this.#startCheckTimer);
    this.#keepAliveTimer = this.#pollTimer = this.#startCheckTimer = null;
    this.#endPhoto(this.#disposed ? undefined : false);
    const link = this.#link;
    this.#link = null;
    link?.close();
  }

  #setPhase(phase: Phase): void {
    this.#phase = phase;
    this.#emit();
  }

  #emit(): void {
    if (!this.#disposed) this.#hooks.onChange(this.snapshot);
  }

  async #exchange(request: cmd.Request, opts: SendOptions): Promise<Response> {
    if (!this.#link) throw noLink();
    return this.#link.exchange(request, opts);
  }

  /**
   * A write that never settles blocks every later one, while status pushes may
   * keep arriving and make the link look alive. Give such a link up.
   */
  #checkStuckWrite(): void {
    const since = this.#link?.writingSince ?? null;
    if (this.#phase === 'ready' && since !== null && this.#now() - since >= TIMING.writeStuckMs) this.#giveUpLink();
  }

  #giveUpLink(): void {
    this.#hooks.onEvent({ type: 'unresponsive' });
    this.#onLinkLost('unresponsive');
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
    if (this.#photo === 'taking' && patch.encoding === false) this.#endPhoto(true);
    else if (this.#photo !== null && patch.encoding) {
      if (this.#photo !== 'taking') clearTimeout(this.#photo);
      this.#photo = 'taking';
    }
    this.#emit();
    // Another mode has settings of its own, and they need not be pushed for the change of mode itself
    if (before.presetId !== undefined && next.presetId !== before.presetId && this.#phase === 'ready') this.#readSettings();
  }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
