/**
 * A stand-in for navigator.bluetooth, injected into the page so the real
 * WebBluetoothTransport code path runs end to end in the browser. It is a
 * test double for the browser API, not a model of a camera.
 */
export function installFakeBluetooth(): void {
  const base = (short: string): string => `b5f9${short}-aa8d-11e3-9046-0002a5d5c51b`;
  const record = { connects: 0, requestOptions: null as unknown, characteristics: [] as string[], writes: [] as { uuid: string; bytes: number[] }[] };
  (window as unknown as { __fakeBle: typeof record }).__fakeBle = record;

  const frame = (payload: number[]): number[][] => {
    const packets: number[][] = [];
    let header = payload.length <= 31 ? [payload.length] : [0x20 | (payload.length >> 8), payload.length & 0xff];
    let rest = payload;
    do {
      const room = 20 - header.length;
      packets.push([...header, ...rest.slice(0, room)]);
      rest = rest.slice(room);
      header = [0x80];
    } while (rest.length);
    return packets;
  };
  const text = (s: string): number[] => [s.length, ...new TextEncoder().encode(s)];

  let encoding = 0;
  const statusTlv = (): number[] => [2, 1, 3, 6, 1, 0, 8, 1, 0, 10, 1, encoding, 13, 4, 0, 0, 0, 0, 54, 4, 0, 0x98, 0x96, 0x80, 69, 1, 0, 70, 1, 77, 85, 1, 0, 97, 4, 0, 0, 0, 2];

  class Characteristic extends EventTarget {
    value: DataView | null = null;
    properties = { write: true, writeWithoutResponse: false, notify: true };
    constructor(readonly uuid: string, readonly peers: Map<string, Characteristic>) {
      super();
    }
    async startNotifications(): Promise<this> {
      return this;
    }
    emit(bytes: number[]): void {
      this.value = new DataView(Uint8Array.from(bytes).buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
    async writeValueWithResponse(data: BufferSource): Promise<void> {
      if (!device.gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
      const bytes = [...new Uint8Array(data instanceof ArrayBuffer ? data : (data as ArrayBufferView).buffer)];
      record.writes.push({ uuid: this.uuid, bytes });
      const payload = bytes.slice(1); // requests in this app fit one packet with a 5-bit header
      const id = payload[0]!;
      const notifyUuid = this.uuid.replace(/(00\d)(\d)-/, (_m, a: string, b: string) => `${a}${Number(b) + 1}-`);
      const notify = this.peers.get(notifyUuid)!;
      let reply: number[] = [id, 0];
      if (id === 0x3c) reply = [id, 0, 4, 0, 0, 0, 62, ...text('HERO12 Black'), 4, 0, 0, 0, 5, ...text('H23.01.02.32.00'), ...text('C3500000000000'), ...text('ssid'), ...text('mac')];
      if (id === 0x53 || id === 0x13) reply = [id, 0, ...statusTlv()];
      if (id === 0x01) encoding = payload[2]!;
      frame(reply).forEach((packet, i) => setTimeout(() => notify.emit(packet), 10 + i * 5));
      if (id === 0x01) frame([0x93, 0, 10, 1, encoding]).forEach((p) => setTimeout(() => this.peers.get(base('0077'))!.emit(p), 60));
    }
  }

  const peers = new Map<string, Characteristic>();
  let pending: { promise: Promise<unknown>; cancel: () => void } | null = null;
  const control = { blocked: false };
  const server = {
    getPrimaryService: async (service: number | string) => {
      if (service !== 0xfea6 && service !== base('0090')) throw new DOMException('no such service', 'NotFoundError');
      return {
        getCharacteristic: async (uuid: string) => {
          record.characteristics.push(uuid);
          if (!peers.has(uuid)) peers.set(uuid, new Characteristic(uuid, peers));
          return peers.get(uuid)!;
        },
      };
    },
  };
  const device = new (class extends EventTarget {
    id = 'fake-device-id';
    name = 'GoPro 9999';
    // One GATT server for the device, as in a browser: a single shared pending
    // connect, and disconnect() acts on whatever connection or attempt exists.
    gatt = {
      connected: false,
      connect: (): Promise<unknown> => {
        record.connects += 1;
        if (device.gatt.connected) return Promise.resolve(server);
        if (pending) return pending.promise;
        let cancel = (): void => {};
        const promise = new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pending = null;
            if (control.blocked) return reject(new DOMException('Connection attempt failed.', 'NetworkError'));
            device.gatt.connected = true;
            resolve(server);
          }, 30);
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
      disconnect: () => {
        pending?.cancel();
        if (!device.gatt.connected) return;
        device.gatt.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      },
    };
  })();
  // The camera goes away: the link drops and, while blocked, reconnecting fails.
  Object.assign(window, {
    __fakeBleDrop: () => {
      if (!device.gatt.connected) return;
      device.gatt.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
    __fakeBleBlock: (value: boolean) => {
      control.blocked = value;
    },
  });

  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      getAvailability: async () => true,
      requestDevice: async (options: unknown) => {
        record.requestOptions = options;
        return device;
      },
    },
  });
}
