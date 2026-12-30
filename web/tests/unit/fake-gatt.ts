/**
 * A BluetoothDevice look-alike with ONE shared GATT server, for exercising
 * WebBluetoothDevice in Node. It models the browser API, not a camera.
 */
export interface FakeGattOptions {
  connectMs?: number;
  /** Delay of the first startNotifications(), where the OS pairing prompt would sit. */
  subscribeMs?: number;
  /** When false, disconnect() does not cancel a pending connect(), which then completes late. */
  cancellable?: boolean;
  /** The camera has no Camera Management service. */
  noManagement?: boolean;
  /** watchAdvertisements() exists, and reports the device after this long. */
  seenAfterMs?: number;
}

export function fakeDevice(options: FakeGattOptions = {}) {
  const { connectMs = 50, subscribeMs = 0, cancellable = true, noManagement = false, seenAfterMs } = options;
  const stats = { disconnectCalls: 0, connectCalls: 0, scanning: false, writes: [] as { uuid: string; bytes: number[] }[] };
  let pending: { promise: Promise<unknown>; cancel: () => void } | null = null;
  let firstSubscribe = true;

  class Characteristic extends EventTarget {
    value: DataView | null = null;
    properties = { write: true };
    constructor(readonly uuid: string) {
      super();
    }
    async startNotifications(): Promise<this> {
      const wait = firstSubscribe ? subscribeMs : 0;
      firstSubscribe = false;
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (!gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
      return this;
    }
    async writeValueWithResponse(data: Uint8Array): Promise<void> {
      if (!gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
      stats.writes.push({ uuid: this.uuid, bytes: [...data] });
    }
  }
  const characteristics = new Map<string, Characteristic>();
  const server = {
    getPrimaryService: async (service: number | string) => {
      if (noManagement && String(service).includes('0090-')) throw new DOMException('No Services matching UUID found.', 'NotFoundError');
      return {
        getCharacteristic: async (uuid: string) => {
          if (!characteristics.has(uuid)) characteristics.set(uuid, new Characteristic(uuid));
          return characteristics.get(uuid)!;
        },
      };
    },
  };

  const target = new EventTarget();
  const gatt = {
    connected: false,
    connect(): Promise<unknown> {
      stats.connectCalls += 1;
      if (gatt.connected) return Promise.resolve(server);
      if (pending) return pending.promise;
      let cancel = (): void => {};
      const promise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending = null;
          gatt.connected = true;
          firstSubscribe = true;
          resolve(server);
        }, connectMs);
        cancel = () => {
          clearTimeout(timer);
          pending = null;
          reject(new DOMException('The user aborted a request.', 'AbortError'));
        };
      });
      promise.catch(() => {});
      pending = { promise, cancel };
      return promise;
    },
    disconnect(): void {
      stats.disconnectCalls += 1;
      if (pending && cancellable) pending.cancel();
      if (gatt.connected) {
        gatt.connected = false;
        target.dispatchEvent(new Event('gattserverdisconnected'));
      }
    },
  };

  const watchAdvertisements = async ({ signal }: { signal: AbortSignal }): Promise<void> => {
    stats.scanning = true;
    signal.addEventListener('abort', () => (stats.scanning = false));
    if (Number.isFinite(seenAfterMs)) setTimeout(() => target.dispatchEvent(new Event('advertisementreceived')), seenAfterMs);
  };
  const device = Object.assign(target, { id: 'fake-id', name: 'GoPro 9999', gatt, ...(seenAfterMs === undefined ? {} : { watchAdvertisements }) });
  return {
    device: device as unknown as BluetoothDevice,
    gatt,
    stats,
    /** The camera walks out of range. */
    drop(): void {
      if (!gatt.connected) return;
      gatt.connected = false;
      target.dispatchEvent(new Event('gattserverdisconnected'));
    },
    notify(uuid: string, bytes: number[]): void {
      const c = characteristics.get(uuid);
      if (!c) return;
      c.value = new DataView(Uint8Array.from(bytes).buffer);
      c.dispatchEvent(new Event('characteristicvaluechanged'));
    },
  };
}
