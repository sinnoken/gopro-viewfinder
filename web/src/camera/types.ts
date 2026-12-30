import type { HardwareInfo, StatusPatch } from '../protocol/responses';

export type Phase =
  /** First connection or a manual retry is in progress. */
  | 'connecting'
  | 'ready'
  /** Link lost unexpectedly; waiting for, or running, an automatic retry. */
  | 'reconnecting'
  /** Automatic retries are exhausted or the last manual attempt failed. */
  | 'disconnected'
  /** Put to sleep from this app; reconnect manually to wake. */
  | 'sleeping';

export interface CameraSnapshot {
  readonly id: string;
  readonly deviceName: string;
  readonly phase: Phase;
  readonly model: HardwareInfo | null;
  readonly status: Readonly<StatusPatch>;
  readonly recording: boolean;
  /** Epoch ms the current recording started, derived from the camera's duration. */
  readonly recordingSince: number | null;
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
  /** No matching answer within the timeout. */
  | 'timeout'
  /** Camera not connected when the command was issued, or the link dropped mid-command. */
  | 'offline'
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
  | { type: 'connect-failed'; reason: FailureReason; message: string }
  | { type: 'model-known'; model: string }
  | { type: 'preset-status-unsupported' }
  | { type: 'push-unavailable' }
  | { type: 'protocol-error'; reason: string }
  | { type: 'unresponsive' };
