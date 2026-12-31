import type { Channel } from '../protocol/uuids';

/** Why the transport cannot be used, or 'ok'. */
export type Availability = 'ok' | 'insecure-context' | 'unsupported' | 'no-adapter';

/** An open GATT session with one camera. Packets are raw, already framed. */
export interface CameraLink {
  /** False when this camera lacks an optional channel. Required channels are always there. */
  supports(channel: Channel): boolean;
  /** Write one packet (<= 20 bytes) to the channel's write characteristic. */
  write(channel: Channel, packet: Uint8Array): Promise<void>;
  /** Close the link. Does not fire the disconnect listener. */
  close(): void;
}

export interface LinkListeners {
  /** Connected to the camera; its services and subscriptions, and maybe a pairing prompt, are still to come. */
  onConnected?(): void;
  /** One notification, exactly as received, from the channel's notify characteristic. */
  onPacket(channel: Channel, packet: Uint8Array): void;
  /** The link dropped without close() being called. */
  onDisconnect(): void;
}

/** A camera the user has granted access to. `id` is stable for the origin. */
export interface DeviceHandle {
  readonly id: string;
  readonly name: string;
  /**
   * Open a link. There is no timeout in here: the caller owns the deadline
   * and cancels through `signal`. On abort the implementation must stop the
   * attempt (disconnecting GATT) and reject promptly.
   *
   * A physical device has one GATT server. Implementations must therefore
   * (a) start an attempt only after earlier attempts on the same device have
   * settled, and (b) make sure a link or attempt that has been superseded can
   * never disconnect the newer one.
   */
  connect(listeners: LinkListeners, signal: AbortSignal): Promise<CameraLink>;
  /** Give the permission for this camera back, so knownDevices() no longer lists it. */
  forget(): Promise<void>;
}

export interface Transport {
  availability(): Promise<Availability>;
  /** Show the chooser. Rejects with a ChooserCancelled error when dismissed. */
  requestDevice(): Promise<DeviceHandle>;
  /** Cameras granted in earlier visits, when the browser can list them. */
  knownDevices(): Promise<DeviceHandle[]>;
}

export class ChooserCancelled extends Error {
  constructor() {
    super('chooser cancelled');
    this.name = 'ChooserCancelled';
  }
}
