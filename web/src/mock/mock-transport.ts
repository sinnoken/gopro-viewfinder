import { ChooserCancelled, type Availability, type DeviceHandle, type Transport } from '../ble/transport';
import { MockCamera, type MockCameraConfig } from './mock-camera';

/**
 * Simulated cameras behind the real transport interface. `known` stands in
 * for cameras the browser already has permission for; `pool` is what the
 * simulated chooser hands out, one per request.
 */
export class MockTransport implements Transport {
  readonly kind = 'mock' as const;
  readonly #known: MockCamera[];
  readonly #pool: MockCamera[];
  readonly #all = new Map<string, MockCamera>();

  constructor(options: { known?: MockCameraConfig[]; pool?: MockCameraConfig[] } = {}) {
    this.#known = (options.known ?? []).map((c) => new MockCamera(c));
    this.#pool = (options.pool ?? []).map((c) => new MockCamera(c));
    for (const camera of [...this.#known, ...this.#pool]) this.#all.set(camera.id, camera);
  }

  async availability(): Promise<Availability> {
    return 'ok';
  }

  async requestDevice(): Promise<DeviceHandle> {
    const next = this.#pool.shift();
    if (!next) throw new ChooserCancelled();
    next.forgotten = false;
    return next;
  }

  async knownDevices(): Promise<DeviceHandle[]> {
    return this.#known.filter((c) => !c.forgotten);
  }

  /** Put a camera back in the simulated chooser, as when the user picks it again. */
  offer(id: string): void {
    const camera = this.#all.get(id);
    if (camera) this.#pool.unshift(camera);
  }

  camera(id: string): MockCamera | undefined {
    return this.#all.get(id);
  }

  get poolSize(): number {
    return this.#pool.length;
  }
}
