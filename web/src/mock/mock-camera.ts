import { abortable, DeviceGate } from '../ble/device-gate';
import type { CameraLink, DeviceHandle, LinkListeners } from '../ble/transport';
import { CMD, LED_KEEP_ALIVE, MANAGEMENT, QUERY, SETTING_LED } from '../protocol/commands';
import { takesSinglePhotos } from '../camera/rules';
import { fragment, Reassembler } from '../protocol/framing';
import { BATTERY_BARS_CHARGING, STATUS, WATCHED_STATUSES } from '../protocol/responses';
import type { Channel } from '../protocol/uuids';

/**
 * A simulated camera that speaks the wire protocol at packet level: it
 * reassembles what is written to it and answers with framed, fragmented
 * notifications, one packet per timer tick, so replies on different
 * characteristics interleave the way they can on air.
 *
 * Behaviour marked ASSUMED is a plausible model, not something measured on
 * hardware.
 */
export interface MockCameraConfig {
  id: string;
  name: string;
  modelId: number;
  modelName: string;
  firmware?: string;
  serial?: string;
  /** Delay before each reply, ms. */
  latencyMs?: number;
  /** Time the GATT connection takes, ms. */
  connectMs?: number;
  /** Time subscribing to notifications takes, ms. Models the user answering the OS pairing prompt. */
  subscribeMs?: number;
  /** A pending GATT connect ignores disconnect() and completes anyway (a browser that does not cancel). */
  uncancellableConnect?: boolean;
  /** Answer the first N hardware-info requests with an error status (camera still booting). */
  hardwareInfoFailures?: number;
  /** Never answer the keep-alive setting. */
  ignoresKeepAlive?: boolean;
  /** Message ids (first payload byte) that are never answered. */
  silentOn?: number[];
  batteryPercent?: number;
  charging?: boolean;
  /** Setting id to option id. */
  settings?: Readonly<Record<number, number>>;
  refusesSettings?: boolean;
  /** Runs on USB alone. `undefined`: this model does not report it. */
  noBattery?: boolean | undefined;
  hot?: boolean;
  cold?: boolean;
  remainingKb?: number;
  remainingVideoS?: number;
  presetId?: number;
  /** What it lists: id and mode, in the groups 1000 to 1002 by the id's family, or a preset that the user named. Undefined: an empty list. */
  presets?: readonly MockPreset[] | undefined;
  /** Refuse a stop while not recording, as a HERO10 does. */
  refusesIdleStop?: boolean;
  /** Accept presets that it doesn't have without changing, as a HERO9 does. */
  acceptsAnyPreset?: boolean;
  recordingForS?: number;
  /** Reject any status query naming the active preset, and preset loads (models a HERO5). */
  rejectsPresets?: boolean;
  /** Reject status registration, forcing the app to poll. */
  noPush?: boolean;
  /** 'error': shutter answers status 1. 'invalid': status 2. 'silent': shutter is never answered. */
  shutterFault?: 'error' | 'invalid' | 'silent' | null;
  /** Time from accepting a start to recording. A stop during it is refused. */
  startDelayMs?: number;
  /** Model without the Camera Management service. */
  noManagement?: boolean;
  /** Go to sleep, dropping the link, without answering the sleep command. */
  sleepsWithoutReply?: boolean;
  /** Never answer anything. */
  mute?: boolean;
  /** The first N connection attempts fail. */
  connectFailures?: number;
  /** The DOMException a failed connection rejects with. */
  connectError?: { name: string; message: string };
  /** Drop the link this long after each successful connect, ms. */
  dropAfterMs?: number;
}

export interface MockPreset {
  id: number;
  mode: number;
  title: number;
  name?: string;
}

const varint = (value: number): number[] => (value < 0x80 ? [value] : [(value & 0x7f) | 0x80, ...varint(Math.floor(value / 0x80))]);
const bytesField = (n: number, bytes: number[]): number[] => [n * 8 + 2, ...varint(bytes.length), ...bytes];

const be = (value: number, bytes: number): number[] => {
  const out: number[] = [];
  let v = BigInt(Math.max(0, Math.floor(value)));
  for (let i = 0; i < bytes; i++) {
    out.unshift(Number(v & 0xffn));
    v >>= 8n;
  }
  return out;
};
const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];
const field = (bytes: number[]): number[] => [bytes.length, ...bytes];

export class MockCamera implements DeviceHandle {
  readonly id: string;
  readonly name: string;
  readonly config: Required<Omit<MockCameraConfig, 'id' | 'name' | 'shutterFault' | 'dropAfterMs'>> & {
    shutterFault: MockCameraConfig['shutterFault'];
    dropAfterMs: number | null;
  };

  /** Every message the app completed writing, in order. For assertions. */
  readonly received: { channel: Channel; payload: number[]; at: number }[] = [];
  connectCount = 0;

  /**
   * The device's single GATT server. Every connect() call, from any session,
   * lands on this one object, exactly as with a real BluetoothDevice.
   */
  #gatt: { connected: boolean; pending: { promise: Promise<void>; cancel: () => void } | null } = {
    connected: false,
    pending: null,
  };
  /** Everyone subscribed to notifications; a stale subscriber still hears packets, as on a real device. */
  readonly #gate = new DeviceGate();
  #subscribers = new Set<LinkListeners>();
  #onServerDisconnect = new Set<() => void>();
  #timers = new Set<ReturnType<typeof setTimeout>>();
  #ticker: ReturnType<typeof setInterval> | null = null;
  #inbound: Record<Channel, Reassembler> = {
    command: new Reassembler(),
    settings: new Reassembler(),
    query: new Reassembler(),
    management: new Reassembler(),
  };
  #outboundFree: Record<Channel, number> = { command: 0, settings: 0, query: 0, management: 0 };
  #registered = new Set<number>();
  #encoding: boolean;
  #durationS: number;
  /** The moment up to which #durationS counts. The camera keeps recording while out of reach. */
  #countedTo = Date.now();
  #busy = false;
  #starting = false;
  #apOn = false;
  #locating = false;
  /** ASSUMED: the camera shows its pairing screen until it is told that pairing is complete. */
  pairingScreen = true;
  #unreachable = false;
  #ticks = 0;

  constructor(config: MockCameraConfig) {
    this.id = config.id;
    this.name = config.name;
    this.config = {
      modelId: config.modelId,
      modelName: config.modelName,
      firmware: config.firmware ?? 'H00.00.00.00.00',
      serial: config.serial ?? `C${config.id}`,
      latencyMs: config.latencyMs ?? 40,
      connectMs: config.connectMs ?? 120,
      subscribeMs: config.subscribeMs ?? 0,
      uncancellableConnect: config.uncancellableConnect ?? false,
      hardwareInfoFailures: config.hardwareInfoFailures ?? 0,
      ignoresKeepAlive: config.ignoresKeepAlive ?? false,
      silentOn: config.silentOn ?? [],
      batteryPercent: config.batteryPercent ?? 80,
      charging: config.charging ?? false,
      noBattery: config.noBattery,
      settings: config.settings ?? {},
      refusesSettings: config.refusesSettings ?? false,
      hot: config.hot ?? false,
      cold: config.cold ?? false,
      remainingKb: config.remainingKb ?? 60_000_000,
      remainingVideoS: config.remainingVideoS ?? 7_200,
      presetId: config.presetId ?? 0,
      presets: config.presets,
      refusesIdleStop: config.refusesIdleStop ?? false,
      acceptsAnyPreset: config.acceptsAnyPreset ?? false,
      recordingForS: config.recordingForS ?? 0,
      rejectsPresets: config.rejectsPresets ?? false,
      noPush: config.noPush ?? false,
      shutterFault: config.shutterFault ?? null,
      startDelayMs: config.startDelayMs ?? 0,
      noManagement: config.noManagement ?? false,
      sleepsWithoutReply: config.sleepsWithoutReply ?? false,
      mute: config.mute ?? false,
      connectFailures: config.connectFailures ?? 0,
      connectError: config.connectError ?? { name: 'NetworkError', message: 'Connection attempt failed.' },
      dropAfterMs: config.dropAfterMs ?? null,
    };
    this.#durationS = this.config.recordingForS;
    this.#encoding = this.#durationS > 0;
  }

  get connected(): boolean {
    return this.#gatt.connected;
  }
  get encoding(): boolean {
    return this.#encoding;
  }

  // ---- DeviceHandle ---------------------------------------------------------

  /** Honours the DeviceHandle contract the same way the Web Bluetooth implementation does. */
  connect(listeners: LinkListeners, signal: AbortSignal): Promise<CameraLink> {
    return this.#gate.run(async (generation) => {
      signal.throwIfAborted();
      this.connectCount += 1;
      const mine = (): boolean => this.#gate.isCurrent(generation);
      const connecting = this.#gattConnect();
      try {
        await abortable(connecting, signal);
        listeners.onConnected?.();
        if (this.config.subscribeMs > 0) {
          await abortable(new Promise((r) => setTimeout(r, this.config.subscribeMs)), signal);
        }
      } catch (error) {
        if (mine()) this.#gattDisconnect();
        connecting.then(
          () => {
            if (mine()) this.#gattDisconnect();
          },
          () => {},
        );
        throw error;
      }
      if (!this.#gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');

      let closed = false;
      const detach = (): void => {
        this.#onServerDisconnect.delete(onDrop);
        this.#subscribers.delete(listeners);
      };
      const onDrop = (): void => {
        detach();
        if (!closed) {
          closed = true;
          listeners.onDisconnect();
        }
      };
      this.#subscribers.add(listeners);
      this.#onServerDisconnect.add(onDrop);
      return {
        supports: (channel) => channel !== 'management' || !this.config.noManagement,
        write: async (channel, packet) => {
          if (closed || !this.#gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
          if (packet.length > 20) throw new DOMException('Value too long.', 'InvalidModificationError');
          this.#onWrite(channel, packet.slice());
        },
        close: () => {
          if (closed) return;
          closed = true;
          detach();
          if (mine()) this.#gattDisconnect();
        },
      };
    });
  }

  /** Like BluetoothRemoteGATTServer.connect(): one shared connection, one shared pending attempt. */
  #gattConnect(): Promise<void> {
    if (this.#gatt.connected) return Promise.resolve();
    if (this.#gatt.pending) return this.#gatt.pending.promise;
    let cancel = (): void => {};
    const promise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#gatt.pending = null;
        if (this.#unreachable || this.config.connectFailures > 0) {
          if (this.config.connectFailures > 0) this.config.connectFailures -= 1;
          reject(new DOMException(this.config.connectError.message, this.config.connectError.name));
          return;
        }
        this.#gatt.connected = true;
        this.#count();
        this.#registered.clear();
        for (const r of Object.values(this.#inbound)) r.reset();
        this.#ticker = setInterval(() => this.#tick(), 1000);
        if (this.config.dropAfterMs !== null) this.#after(this.config.dropAfterMs, () => this.dropLink());
        resolve();
      }, this.config.connectMs);
      cancel = () => {
        clearTimeout(timer);
        this.#gatt.pending = null;
        reject(new DOMException('The user aborted a request.', 'AbortError'));
      };
    });
    promise.catch(() => {});
    this.#gatt.pending = { promise, cancel };
    return promise;
  }

  /** Like BluetoothRemoteGATTServer.disconnect(): acts on the shared server, whoever calls it. */
  #gattDisconnect(): void {
    if (this.#gatt.pending && !this.config.uncancellableConnect) this.#gatt.pending.cancel();
    this.#serverDown();
  }

  #serverDown(): void {
    if (!this.#gatt.connected) return;
    this.#gatt.connected = false;
    if (this.#ticker !== null) clearInterval(this.#ticker);
    this.#ticker = null;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    for (const fn of [...this.#onServerDisconnect]) fn();
  }

  // ---- test and demo controls ----------------------------------------------

  /** Permission taken back: the browser no longer lists this camera as known. */
  forgotten = false;
  async forget(): Promise<void> {
    this.forgotten = true;
  }

  /** Drop the link as if the camera went out of range. */
  dropLink(): void {
    this.#serverDown();
  }

  /** Stop recording with the button on the camera, in or out of reach. */
  stopByHand(): void {
    this.#setEncoding(false);
  }

  /** Start recording with the button on the camera, in or out of reach. */
  startByHand(): void {
    this.#setEncoding(true);
  }

  /** While true the link is down and every connection attempt fails. */
  setUnreachable(value: boolean): void {
    this.#unreachable = value;
    if (value) this.dropLink();
  }

  /** Change state and push the difference like a real status change. */
  set(patch: Partial<Pick<MockCamera['config'], 'batteryPercent' | 'charging' | 'hot' | 'cold' | 'remainingKb'>>): void {
    Object.assign(this.config, patch);
    this.#push(WATCHED_STATUSES);
  }

  /** Deliver raw packets on a characteristic, for protocol tests. */
  emitRaw(channel: Channel, packet: Uint8Array): void {
    for (const subscriber of [...this.#subscribers]) subscriber.onPacket(channel, packet);
  }

  // ---- simulation -----------------------------------------------------------

  #after(ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      fn();
    }, ms);
    this.#timers.add(timer);
  }

  #count(): void {
    const seconds = Math.floor((Date.now() - this.#countedTo) / 1000);
    this.#countedTo += seconds * 1000;
    if (this.#encoding) this.#durationS += seconds;
  }

  #tick(): void {
    this.#ticks += 1;
    const changed: number[] = [];
    if (this.#encoding) {
      this.#count();
      this.config.remainingKb = Math.max(0, this.config.remainingKb - 5_600);
      this.config.remainingVideoS = Math.max(0, this.config.remainingVideoS - 1);
      changed.push(STATUS.VIDEO_DURATION, STATUS.SD_REMAINING_KB, STATUS.REMAINING_VIDEO_TIME);
    }
    if (!this.config.charging && this.#ticks % (this.#encoding ? 45 : 120) === 0 && this.config.batteryPercent > 1) {
      this.config.batteryPercent -= 1;
      changed.push(STATUS.BATTERY_PERCENT, STATUS.BATTERY_BARS);
    }
    if (changed.length) this.#push(changed);
  }

  #onWrite(channel: Channel, packet: Uint8Array): void {
    const result = this.#inbound[channel].push(packet);
    if (result.kind !== 'message') return;
    const payload = [...result.payload];
    this.received.push({ channel, payload, at: Date.now() });
    if (this.config.mute || payload.length === 0 || this.config.silentOn.includes(payload[0]!)) return;
    this.#after(this.config.latencyMs, () => this.#handle(channel, payload));
  }

  #handle(channel: Channel, payload: number[]): void {
    const id = payload[0]!;
    const reply = (status: number, body: number[] = []): void => this.#notify(channel, [id, status, ...body]);

    if (channel === 'settings') {
      if (this.config.ignoresKeepAlive) return;
      if (id === SETTING_LED && payload[2] === LED_KEEP_ALIVE) reply(0);
      else reply(2);
      return;
    }

    if (channel === 'management') {
      if (id === MANAGEMENT.FEATURE && payload[1] === MANAGEMENT.SET_PAIRING_STATE && payload[3] === 0) {
        this.pairingScreen = false;
        // ResponseGeneric { result: RESULT_SUCCESS (1) }
        this.#notify(channel, [MANAGEMENT.FEATURE, MANAGEMENT.SET_PAIRING_STATE_RSP, 0x08, 0x01]);
      }
      return;
    }

    if (channel === 'query') {
      const ids = payload.slice(1);
      if (id === QUERY.FEATURE) {
        if (this.config.modelId > 50) this.#notify(channel, [QUERY.FEATURE, QUERY.PRESETS, ...this.#presetList(this.config.presets ?? [])]);
        return;
      }
      if (id === QUERY.GET_SETTING || id === QUERY.REGISTER_SETTING) {
        if (this.config.refusesSettings || (id === QUERY.REGISTER_SETTING && this.config.noPush)) return reply(2);
        return reply(0, ids.flatMap((s) => (this.config.settings[s] === undefined ? [s, 0] : [s, 1, this.config.settings[s]!])));
      }
      const wanted = ids.length ? ids : [...WATCHED_STATUSES];
      if (this.config.rejectsPresets && wanted.includes(STATUS.ACTIVE_PRESET)) return reply(2);
      if (id === QUERY.GET_STATUS) return reply(0, this.#tlv(wanted));
      if (id === QUERY.REGISTER_STATUS) {
        if (this.config.noPush) return reply(1);
        for (const s of wanted) this.#registered.add(s);
        return reply(0, this.#tlv(wanted));
      }
      return reply(2);
    }

    switch (id) {
      case CMD.GET_HARDWARE_INFO: {
        const c = this.config;
        if (c.hardwareInfoFailures > 0) {
          c.hardwareInfoFailures -= 1;
          return reply(1);
        }
        return reply(0, [
          ...field(be(c.modelId, 4)),
          ...field(utf8(c.modelName)),
          ...field(be(0x05, 4)),
          ...field(utf8(c.firmware)),
          ...field(utf8(c.serial)),
          ...field(utf8('GP00000000')), // AP SSID: present on the wire, never read by the app
          ...field(utf8('000000000000')),
        ]);
      }
      case CMD.SET_SHUTTER: {
        const fault = this.config.shutterFault;
        if (fault === 'silent') return;
        if (fault === 'error') return reply(1);
        if (fault === 'invalid' || payload.length !== 3) return reply(2);
        if (this.#starting) return reply(1);
        if (payload[2] === 0 && !this.#encoding && this.config.refusesIdleStop) return reply(2);
        if (payload[2] === 1 && !this.#encoding && this.config.startDelayMs > 0) {
          this.#starting = true;
          // Goes on without the link, unlike what #after() schedules
          setTimeout(() => {
            this.#starting = false;
            this.#setEncoding(true);
          }, this.config.startDelayMs);
          return reply(0);
        }
        if (payload[2] === 1 && takesSinglePhotos(this.#mode)) {
          // Measured on HERO10 and 12: encoding comes on after 3.3 s, for a second
          this.#after(3_300, () => this.#setEncoding(true));
          this.#after(4_500, () => this.#setEncoding(false));
          return reply(0);
        }
        this.#setEncoding(payload[2] === 1);
        return reply(0);
      }
      case CMD.TAG_HILIGHT:
        // ASSUMED: a hilight is only accepted while encoding.
        return reply(this.#encoding ? 0 : 1);
      case CMD.SET_WIFI_AP:
        this.#apOn = payload[2] === 1;
        reply(0);
        return this.#push([STATUS.AP_MODE]);
      case CMD.LOCATE:
        this.#locating = payload[2] === 1;
        reply(0);
        return this.#push([STATUS.LOCATE]);
      case CMD.LOAD_PRESET:
      case CMD.LOAD_PRESET_GROUP: {
        // ASSUMED: presets cannot change while encoding.
        if (this.config.rejectsPresets || this.#encoding) return reply(1);
        if (id === CMD.LOAD_PRESET) {
          const wanted = payload.slice(2, 6).reduce((acc, b) => acc * 256 + b, 0);
          if (this.config.presets && !this.config.presets.some((p) => p.id === wanted)) return reply(this.config.acceptsAnyPreset ? 0 : 1);
          this.config.presetId = wanted;
        } else {
          const group = ((payload[2] ?? 0) << 8) | (payload[3] ?? 0);
          this.config.presetId = group === 1001 ? 0x00010000 : group === 1002 ? 0x00020001 : 0;
        }
        reply(0);
        this.#busy = true;
        this.#push([STATUS.BUSY, STATUS.MODE, STATUS.ACTIVE_PRESET]);
        return this.#after(350, () => {
          this.#busy = false;
          this.#push([STATUS.BUSY]);
        });
      }
      case CMD.SLEEP:
        if (!this.config.sleepsWithoutReply) reply(0);
        // ASSUMED: the camera drops the link shortly after acknowledging sleep.
        return this.#after(150, () => {
          this.#encoding = false;
          this.#durationS = 0;
          this.dropLink();
        });
      default:
        return reply(2);
    }
  }

  #setEncoding(on: boolean): void {
    if (on === this.#encoding) return;
    this.#encoding = on;
    this.#durationS = 0;
    this.#countedTo = Date.now();
    this.#push([STATUS.ENCODING, STATUS.VIDEO_DURATION, STATUS.BUSY]);
  }

  get #mode(): number {
    const { presets, presetId } = this.config;
    return presets?.find((p) => p.id === presetId)?.mode ?? [12, 16, 13][presetId >>> 16] ?? 12;
  }

  #presetList(presets: readonly MockPreset[]): number[] {
    return [0, 1, 2].flatMap((family) => {
      const own = presets.filter((p) => (p.name ? 0 : p.id >>> 16) === family);
      if (own.length === 0) return [];
      const list = own.flatMap((p) =>
        bytesField(2, [0x08, ...varint(p.id), 0x10, ...varint(p.mode), 0x18, ...varint(p.title), 0x28, p.name ? 1 : 0, ...(p.name ? bytesField(10, utf8(p.name)) : [])]),
      );
      return bytesField(1, [0x08, ...varint(1000 + family), ...list]);
    });
  }

  #tlv(ids: readonly number[]): number[] {
    const c = this.config;
    const bars = c.charging ? BATTERY_BARS_CHARGING : c.batteryPercent > 66 ? 3 : c.batteryPercent > 33 ? 2 : c.batteryPercent > 10 ? 1 : 0;
    const out: number[] = [];
    for (const id of ids) {
      let value: number[] | null = null;
      switch (id) {
        case STATUS.BATTERY_PRESENT: value = c.noBattery === undefined ? null : [c.noBattery ? 0 : 1]; break;
        case STATUS.BATTERY_BARS: value = [bars]; break;
        case STATUS.OVERHEATING: value = [c.hot ? 1 : 0]; break;
        case STATUS.BUSY: value = [this.#busy ? 1 : 0]; break;
        case STATUS.ENCODING: value = [this.#encoding ? 1 : 0]; break;
        case STATUS.VIDEO_DURATION: value = be(this.#durationS, 4); break;
        case STATUS.REMAINING_VIDEO_TIME: value = be(c.remainingVideoS, 4); break;
        case STATUS.LOCATE: value = [this.#locating ? 1 : 0]; break;
        case STATUS.SD_REMAINING_KB: value = be(c.remainingKb, 8); break;
        case STATUS.AP_MODE: value = [this.#apOn ? 1 : 0]; break;
        case STATUS.BATTERY_PERCENT: value = [c.batteryPercent]; break;
        case STATUS.COLD: value = [c.cold ? 1 : 0]; break;
        case STATUS.MODE: value = [this.#mode]; break;
        case STATUS.ACTIVE_PRESET: value = be(c.presetId, 4); break;
      }
      if (value) out.push(id, value.length, ...value);
    }
    return out;
  }

  #push(ids: readonly number[]): void {
    const registered = ids.filter((id) => this.#registered.has(id));
    if (registered.length === 0 || this.config.mute) return;
    this.#notify('query', [QUERY.STATUS_PUSH, 0, ...this.#tlv(registered)]);
  }

  /** Frame, fragment and deliver one packet per timer tick. */
  #notify(channel: Channel, message: number[]): void {
    // Messages on one characteristic never overlap each other; different
    // characteristics run independently and so interleave.
    const packets = fragment(Uint8Array.from(message));
    const now = Date.now();
    const start = Math.max(now, this.#outboundFree[channel]);
    this.#outboundFree[channel] = start + packets.length * 3;
    packets.forEach((packet, index) => {
      this.#after(start - now + index * 3, () => this.emitRaw(channel, packet));
    });
  }
}
