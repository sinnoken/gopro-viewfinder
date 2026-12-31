/// <reference types="web-bluetooth" />
import {
  CHARACTERISTICS,
  REQUIRED_CHANNELS,
  SERVICE_CAMERA_MANAGEMENT,
  SERVICE_CONTROL_QUERY,
  type Channel,
} from '../protocol/uuids';
import { abortable, DeviceGate } from './device-gate';
import {
  ChooserCancelled,
  type Availability,
  type CameraLink,
  type DeviceHandle,
  type LinkListeners,
  type Transport,
} from './transport';

/**
 * Web Bluetooth implementation of the transport. NOT exercised against a real
 * camera in this project's test suite: the automated tests run on the mock.
 */
export class WebBluetoothTransport implements Transport {

  async availability(): Promise<Availability> {
    if (typeof window !== 'undefined' && !window.isSecureContext) return 'insecure-context';
    if (typeof navigator === 'undefined' || !navigator.bluetooth) return 'unsupported';
    try {
      if (typeof navigator.bluetooth.getAvailability === 'function') {
        if (!(await navigator.bluetooth.getAvailability())) return 'no-adapter';
      }
    } catch {
      // Some browsers throw here; requestDevice will report the real problem.
    }
    return 'ok';
  }

  async requestDevice(): Promise<DeviceHandle> {
    let device: BluetoothDevice;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_CONTROL_QUERY] }],
        // Only what is used. In particular not the service that holds the Wi-Fi password.
        optionalServices: [SERVICE_CAMERA_MANAGEMENT],
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') throw new ChooserCancelled();
      throw error;
    }
    return new WebBluetoothDevice(device, false);
  }

  async knownDevices(): Promise<DeviceHandle[]> {
    if (typeof navigator === 'undefined' || typeof navigator.bluetooth?.getDevices !== 'function') return [];
    try {
      const devices = await navigator.bluetooth.getDevices();
      return devices.map((d) => new WebBluetoothDevice(d, true));
    } catch {
      return [];
    }
  }
}

/** One gate per BluetoothDevice object, shared by every wrapper the app ever creates for it. */
const gates = new WeakMap<BluetoothDevice, DeviceGate>();
function gateFor(device: BluetoothDevice): DeviceGate {
  let gate = gates.get(device);
  if (!gate) gates.set(device, (gate = new DeviceGate()));
  return gate;
}

export class WebBluetoothDevice implements DeviceHandle {
  readonly id: string;
  readonly name: string;
  #needsAdvertisement: boolean;

  constructor(
    private readonly device: BluetoothDevice,
    restored: boolean,
  ) {
    this.id = device.id;
    this.name = device.name ?? 'GoPro';
    this.#needsAdvertisement = restored;
  }

  async forget(): Promise<void> {
    try {
      await this.device.forget?.(); // older browsers lack it
    } catch {
      // The camera is off the list either way.
    }
  }

  connect(listeners: LinkListeners, signal: AbortSignal): Promise<CameraLink> {
    const device = this.device;
    const gatt = device.gatt;
    if (!gatt) return Promise.reject(new Error('GATT unavailable on this device'));
    const gate = gateFor(device);

    return gate.run(async (generation) => {
      signal.throwIfAborted();
      /** False once a newer attempt owns the device's GATT server: from then on, hands off. */
      const mine = (): boolean => gate.isCurrent(generation);
      let closed = false;
      const cleanup: Array<() => void> = [];
      const dispose = (): void => {
        for (const fn of cleanup.splice(0)) fn();
      };

      try {
        // A device restored through getDevices() may need to be seen advertising
        // before Chrome will connect to it. Best effort, bounded wait.
        if (this.#needsAdvertisement) {
          await waitForAdvertisement(device, 6000, signal);
          this.#needsAdvertisement = false;
        }

        const connecting = gatt.connect();
        let server: BluetoothRemoteGATTServer;
        try {
          server = await abortable(connecting, signal);
        } catch (error) {
          if (signal.aborted) {
            // disconnect() is how Web Bluetooth cancels a pending connect().
            if (mine()) gatt.disconnect();
            // Should the browser complete it anyway, drop it, unless a newer attempt now owns the server.
            connecting.then(
              () => {
                if (mine() && gatt.connected) gatt.disconnect();
              },
              () => {},
            );
          }
          throw error;
        }
        listeners.onConnected?.();

        const service = await abortable(server.getPrimaryService(SERVICE_CONTROL_QUERY), signal);
        const writers = new Map<Channel, BluetoothRemoteGATTCharacteristic>();

        const open = async (from: BluetoothRemoteGATTService, channel: Channel): Promise<void> => {
          const uuids = CHARACTERISTICS[channel];
          const writer = await abortable(from.getCharacteristic(uuids.write), signal);
          const notify = await abortable(from.getCharacteristic(uuids.notify), signal);
          const onValue = (): void => {
            const view = notify.value;
            if (!view) return;
            // Copy: the browser may reuse the underlying buffer for the next notification.
            listeners.onPacket(channel, new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)));
          };
          notify.addEventListener('characteristicvaluechanged', onValue);
          cleanup.push(() => notify.removeEventListener('characteristicvaluechanged', onValue));
          // The first subscription is where an unpaired camera triggers the OS pairing
          // prompt, so this can legitimately take as long as the user takes.
          await abortable(notify.startNotifications(), signal);
          writers.set(channel, writer);
        };
        for (const channel of REQUIRED_CHANNELS) await open(service, channel);
        try {
          await open(await abortable(server.getPrimaryService(SERVICE_CAMERA_MANAGEMENT), signal), 'management');
        } catch (error) {
          // Optional: older models lack the service. A dead link or an abort is still fatal.
          if (signal.aborted || !gatt.connected) throw error;
        }

        const onGattDisconnect = (): void => {
          dispose();
          if (!closed) {
            closed = true;
            listeners.onDisconnect();
          }
        };
        device.addEventListener('gattserverdisconnected', onGattDisconnect);
        cleanup.push(() => device.removeEventListener('gattserverdisconnected', onGattDisconnect));

        return {
          supports: (channel) => writers.has(channel),
          async write(channel, packet) {
            if (closed) throw new Error('link closed');
            const characteristic = writers.get(channel);
            if (!characteristic) throw new Error(`no ${channel} channel on this camera`);
            const data = packet.slice(); // own ArrayBuffer, not a view
            if (typeof characteristic.writeValueWithResponse === 'function' && characteristic.properties.write) {
              await characteristic.writeValueWithResponse(data);
            } else if (typeof characteristic.writeValueWithoutResponse === 'function') {
              await characteristic.writeValueWithoutResponse(data);
            } else {
              await characteristic.writeValue(data);
            }
          },
          close() {
            if (closed) return;
            closed = true;
            dispose();
            if (mine() && gatt.connected) gatt.disconnect();
          },
        };
      } catch (error) {
        closed = true;
        dispose();
        if (mine() && gatt.connected) gatt.disconnect();
        throw error;
      }
    });
  }
}

/** Returns once the device is seen, the time is up, or scanning is not possible. Rejects when `signal` aborts. */
async function waitForAdvertisement(device: BluetoothDevice, timeoutMs: number, signal: AbortSignal): Promise<void> {
  if (typeof device.watchAdvertisements !== 'function') return;
  const scan = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const done = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      device.addEventListener('advertisementreceived', () => resolve(), { signal: scan.signal });
      device.watchAdvertisements({ signal: scan.signal }).catch(() => resolve());
    });
    await abortable(done, signal);
  } finally {
    clearTimeout(timer);
    scan.abort();
  }
}
