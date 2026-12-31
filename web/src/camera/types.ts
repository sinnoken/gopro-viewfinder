import type { OfferedPreset } from '../protocol/presets';
import type { HardwareInfo, StatusPatch } from '../protocol/responses';

export type Phase =
  /** First connection or a manual retry is in progress. */
  | 'connecting'
  | 'ready'
  /** Link lost unexpectedly; waiting for, or running, an automatic retry. */
  | 'reconnecting'
  /** Automatic retries are exhausted, or the operator stopped them. */
  | 'disconnected'
  /** Put to sleep from this app; reconnect manually to wake. */
  | 'sleeping';

export interface CameraSnapshot {
  readonly id: string;
  readonly deviceName: string;
  readonly phase: Phase;
  readonly model: HardwareInfo | null;
  readonly status: Readonly<StatusPatch>;
  /** Setting id to option id: shutter, ISO and so on. Empty until the camera told them. */
  readonly settings: ReadonlyMap<number, number>;
  /** The camera's last word. While it is not connected this is the state before the link dropped. */
  readonly recording: boolean;
  /** Not connected, and it was recording (or had just been told to) when last heard from. */
  readonly mayStillRecord: boolean;
  /** The operator asked for a stop that no camera answer has confirmed. Sent again until one does. */
  readonly stopPending: boolean;
  /** Whether a stop makes sense now: connected, or possibly recording out of reach. */
  readonly stoppable: boolean;
  /** Epoch ms the current recording started, derived from the camera's duration. */
  readonly recordingSince: number | null;
  /** What the camera offers; null while it didn't tell. */
  readonly presets: readonly OfferedPreset[] | null;
  /** False when the camera rejected the active-preset status (e.g. HERO5). */
  readonly presetStatusSupported: boolean;
  readonly retryAttempt: number;
  readonly retryAt: number | null;
  readonly lastError: ErrorKind | null;
  /** Why the most recent connection attempt failed; null once connected. */
  readonly lastFailure: ConnectFailure | null;
}

/** Coarse cause of a failed connection, used to pick guidance for the operator. */
export type FailureReason =
  /** Out of range, powered off, or a stale bond: the browser's NetworkError. */
  | 'network'
  /** Pairing or authentication refused or missing. */
  | 'auth'
  /** The browser's NotSupportedError, typically stale pairing data on the camera. */
  | 'unsupported'
  /** The attempt ran out of time. */
  | 'timeout'
  /** Connected, but the camera answered nothing at all. */
  | 'no-answer'
  | 'other';

export interface ConnectFailure {
  readonly reason: FailureReason;
  /** Raw error text, for the log. */
  readonly detail: string;
}

export type ErrorKind = 'connect-failed' | 'init-failed' | 'link-lost' | 'unresponsive';

export type Outcome =
  | 'ok'
  /** Camera answered with a non-zero status code. */
  | 'failed'
  /** Accepted, but the camera's own status shows that nothing came of it. */
  | 'ignored'
  /** No matching answer within the timeout. */
  | 'timeout'
  /** Camera not connected when the command was issued, or the link dropped mid-command. */
  | 'offline'
  /** A stop for a camera that is out of reach: it will be sent when the camera is back. */
  | 'queued'
  /** Overtaken by a stop before it was sent or answered. */
  | 'cancelled'
  /** The write itself failed. */
  | 'error';

export interface CommandResult {
  readonly cameraId: string;
  readonly outcome: Outcome;
  /** Status code from the camera when outcome is 'failed'. */
  readonly code?: number;
  /** Time from issue to resolution, ms. */
  readonly elapsedMs: number;
}

export type Action =
  | { kind: 'shutter'; on: boolean }
  | { kind: 'hilight' }
  | { kind: 'wifi'; on: boolean }
  | { kind: 'locate'; on: boolean }
  | { kind: 'sleep' }
  | { kind: 'preset'; id: number }
  | { kind: 'presetGroup'; id: number };

export type SessionEvent =
  | { type: 'connected'; model: string | null }
  | { type: 'link-lost' }
  | { type: 'retry-scheduled'; attempt: number; delayMs: number }
  | { type: 'retry-exhausted' }
  /** Given up early, so that the attempts don't get in the way of cameras that are connected. */
  | { type: 'retry-gave-way' }
  /** `known`: it was connected before, so pairing is fine and the next attempt will do. */
  | { type: 'connect-failed'; reason: FailureReason; message: string; known: boolean }
  | { type: 'model-known'; model: string }
  | { type: 'preset-status-unsupported' }
  | { type: 'push-unavailable' }
  | { type: 'push-restored' }
  | { type: 'protocol-error'; reason: string }
  | { type: 'unresponsive' }
  | { type: 'retry-stopped' }
  /** What came of a photo: the camera was seen taking it, or not. */
  | { type: 'photo'; seen: boolean }
  /** Outcome of sending an unconfirmed stop again. */
  | { type: 'owed-stop'; ok: boolean }
  /** An unconfirmed stop was dropped: the running recording began after the operator asked for it. */
  | { type: 'owed-stop-void' };
