import { ConnectLine } from '../ble/connect-line';
import { ChooserCancelled, type DeviceHandle, type Transport } from '../ble/transport';
import { CameraSession } from '../camera/session';
import type { Action, CameraSnapshot, CommandResult, SessionEvent } from '../camera/types';
import type { Key } from '../ui/dict'; // type only: no UI code comes along
import { cleanNickname, loadNicknames, saveNicknames, type KeyValueStore } from '../lib/storage';

export interface CameraEntry {
  /** Stable id from the transport. Everything addresses cameras by this, never by position. */
  readonly id: string;
  /** Slate letter (A, B, C…) kept for as long as the camera stays in the fleet. */
  readonly letter: string;
  readonly nickname: string;
  readonly snapshot: CameraSnapshot;
}

export interface GroupResult {
  readonly action: Action;
  readonly at: number;
  readonly results: readonly (CommandResult & { letter: string; name: string })[];
  readonly okCount: number;
  readonly total: number;
  /** Time between the first and last successful acknowledgement, ms. Not a sync guarantee. */
  readonly ackSpreadMs: number | null;
}

export type LogLevel = 'info' | 'warn' | 'error';
export interface LogEntry {
  readonly seq: number;
  readonly at: number;
  readonly level: LogLevel;
  /** Message key resolved by the UI's dictionary. */
  readonly key: Key;
  readonly params: Readonly<Record<string, string | number>>;
  /** "A", "B"… when the entry concerns one camera. */
  readonly letter?: string;
  readonly cameraName?: string;
  /** Raw technical text shown as secondary detail, e.g. the browser's error message. */
  readonly detail?: string;
}

export type AddOutcome = 'added' | 'duplicate' | 'cancelled' | 'error';

export interface FleetOptions {
  readonly transport: Transport;
  readonly store: KeyValueStore;
  readonly onChange: () => void;
  readonly now?: () => number;
  readonly logLimit?: number;
}

interface Member {
  readonly device: DeviceHandle;
  readonly session: CameraSession;
  readonly letter: string;
  snapshot: CameraSnapshot;
}

export class Fleet {
  readonly #transport: Transport;
  readonly #store: KeyValueStore;
  readonly #onChange: () => void;
  readonly #now: () => number;
  readonly #logLimit: number;
  readonly #members = new Map<string, Member>();
  readonly #line = new ConnectLine();
  /** By browser id, known at once, and by serial number, which outlives a removed permission. */
  readonly #nicknames: Map<string, string>;
  /** Renamed while the serial number was still unknown. */
  readonly #renamedEarly = new Set<string>();
  #log: LogEntry[] = [];
  #seq = 0;
  #lastGroup: GroupResult | null = null;
  #groupSeq = 0;
  #lastGroupSeq = 0;

  constructor(options: FleetOptions) {
    this.#transport = options.transport;
    this.#store = options.store;
    this.#onChange = options.onChange;
    this.#now = options.now ?? Date.now;
    this.#logLimit = options.logLimit ?? 300;
    this.#nicknames = loadNicknames(options.store);
  }

  get cameras(): CameraEntry[] {
    return [...this.#members.values()].map((m) => ({
      id: m.session.id,
      letter: m.letter,
      nickname: this.#nicknames.get(m.session.id) ?? '',
      snapshot: m.snapshot,
    }));
  }

  get log(): readonly LogEntry[] {
    return this.#log;
  }

  get lastGroup(): GroupResult | null {
    return this.#lastGroup;
  }

  /** Open the browser's chooser and add the picked camera. */
  async add(): Promise<AddOutcome> {
    let device: DeviceHandle;
    try {
      device = await this.#transport.requestDevice();
    } catch (error) {
      if (error instanceof ChooserCancelled) return 'cancelled';
      this.#write('error', 'log.chooserFailed', { message: error instanceof Error ? error.message : String(error) });
      return 'error';
    }
    if (this.#members.has(device.id)) {
      void this.retry(device.id);
      return 'duplicate';
    }
    this.#adopt(device);
    return 'added';
  }

  /** Re-add cameras the browser already has permission for. Returns how many were added. */
  async restoreKnown(): Promise<number> {
    const devices = await this.#transport.knownDevices();
    let added = 0;
    for (const device of devices) {
      if (this.#members.has(device.id)) continue;
      this.#adopt(device);
      added += 1;
    }
    return added;
  }

  remove(id: string): void {
    const member = this.#members.get(id);
    if (!member) return;
    this.#write('info', 'log.removed', {}, member);
    member.session.dispose();
    void member.device.forget();
    this.#members.delete(id);
    // The browser gives the camera a new id next time; the name stays under its serial number.
    if (serialKey(member.snapshot)) {
      this.#nicknames.delete(id);
      saveNicknames(this.#store, this.#nicknames);
    }
    this.#onChange();
  }

  rename(id: string, nickname: string): void {
    const clean = cleanNickname(nickname);
    const member = this.#members.get(id);
    const serial = member ? serialKey(member.snapshot) : null;
    if (!serial) this.#renamedEarly.add(id);
    for (const key of serial ? [id, serial] : [id]) {
      if (clean) this.#nicknames.set(key, clean);
      else this.#nicknames.delete(key);
    }
    saveNicknames(this.#store, this.#nicknames);
    this.#onChange();
  }

  retry(id: string): Promise<void> {
    return this.#members.get(id)?.session.retryNow() ?? Promise.resolve();
  }

  /** The page came back to the foreground: retry dropped cameras now and probe the rest. */
  resume(): void {
    for (const member of this.#members.values()) member.session.resume();
  }

  /** Ask the cameras again which modes they offer. */
  readPresets(): void {
    for (const member of this.#members.values()) member.session.readPresets();
  }

  /** End automatic reconnecting for one camera until it is retried by hand. */
  stopRetrying(id: string): void {
    this.#members.get(id)?.session.stopRetrying();
  }

  /** Withdraw a stop that is waiting for a camera to come back. */
  cancelStop(id: string): void {
    const member = this.#members.get(id);
    if (!member?.snapshot.stopPending) return;
    member.session.cancelStop();
    this.#write('info', 'log.stopCancelled', {}, member);
  }

  /** Run on one camera, by id. An unknown id resolves as 'offline' rather than hitting another camera. */
  async run(id: string, action: Action): Promise<CommandResult> {
    const member = this.#members.get(id);
    if (!member) return { cameraId: id, outcome: 'offline', elapsedMs: 0 };
    const result = await member.session.run(action);
    this.#logResult(member, action, result);
    this.#onChange();
    return result;
  }

  /**
   * Run on every camera at once. Commands are issued in the same tick, one
   * per camera queue; each result stands alone. Cameras that are not
   * connected are reported as 'offline' so the summary counts them.
   */
  async runAll(action: Action): Promise<GroupResult> {
    const at = this.#now();
    const seq = ++this.#groupSeq;
    const members = [...this.#members.values()];
    const ackTimes: number[] = [];
    const results = await Promise.all(
      members.map(async (member) => {
        const result = await member.session.run(action);
        if (result.outcome === 'ok') ackTimes.push(result.elapsedMs);
        this.#logResult(member, action, result);
        return { ...result, letter: member.letter, name: this.#nameOf(member) };
      }),
    );
    const group: GroupResult = {
      action,
      at,
      results,
      okCount: results.filter((r) => r.outcome === 'ok').length,
      total: results.length,
      ackSpreadMs: ackTimes.length > 1 ? Math.max(...ackTimes) - Math.min(...ackTimes) : null,
    };
    // A stop may overtake a running group command: never show the older result over the newer one.
    if (seq > this.#lastGroupSeq) {
      this.#lastGroupSeq = seq;
      this.#lastGroup = group;
    }
    this.#onChange();
    return group;
  }

  clearLog(): void {
    this.#log = [];
    this.#onChange();
  }

  dismissGroup(): void {
    this.#lastGroup = null;
    this.#onChange();
  }

  dispose(): void {
    for (const member of this.#members.values()) member.session.dispose();
    this.#members.clear();
  }

  // ---------------------------------------------------------------------------

  #adopt(device: DeviceHandle): void {
    const letter = this.#freeLetter();
    const session = new CameraSession(device, {
      now: this.#now,
      line: this.#line,
      othersConnected: () => [...this.#members.values()].some((m) => m.device !== device && m.snapshot.phase === 'ready'),
      onChange: (snapshot) => {
        const member = this.#members.get(device.id);
        if (!member) return;
        const newlyKnown = !serialKey(member.snapshot) && serialKey(snapshot);
        member.snapshot = snapshot;
        if (newlyKnown) this.#matchNickname(member.device.id, newlyKnown);
        this.#onChange();
      },
      onEvent: (event) => {
        const member = this.#members.get(device.id);
        if (member) this.#logEvent(member, event);
      },
    });
    const member: Member = { device, session, letter, snapshot: session.snapshot };
    this.#members.set(device.id, member);
    this.#write('info', 'log.added', {}, member);
    this.#onChange();
    void session.start();
  }

  /** The serial number of a camera became known: bring the names under both keys in line. */
  #matchNickname(id: string, serial: string): void {
    const byId = this.#nicknames.get(id);
    const bySerial = this.#nicknames.get(serial);
    const early = this.#renamedEarly.delete(id);
    if (byId === bySerial) return;
    if (byId) this.#nicknames.set(serial, byId);
    else if (early) this.#nicknames.delete(serial);
    else if (bySerial) this.#nicknames.set(id, bySerial);
    saveNicknames(this.#store, this.#nicknames);
  }

  #freeLetter(): string {
    const used = new Set([...this.#members.values()].map((m) => m.letter));
    for (let i = 0; ; i++) {
      const letter = String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26) + 1) : '');
      if (!used.has(letter)) return letter;
    }
  }

  #nameOf(member: Member): string {
    return this.#nicknames.get(member.session.id) || member.snapshot.deviceName;
  }

  #logEvent(member: Member, event: SessionEvent): void {
    switch (event.type) {
      case 'connected':
        return this.#write('info', 'log.connected', { model: event.model ?? '?' }, member);
      case 'link-lost':
        return this.#write('error', 'log.linkLost', {}, member);
      case 'retry-scheduled':
        return this.#write('warn', 'log.retryScheduled', { attempt: event.attempt, seconds: Math.round(event.delayMs / 1000) }, member);
      case 'retry-exhausted':
        return this.#write('error', 'log.retryExhausted', {}, member);
      case 'retry-gave-way':
        return this.#write('error', 'log.retryGaveWay', {}, member);
      case 'connect-failed':
        if (event.known) return this.#write('warn', 'log.connectAgain', {}, member, event.message);
        return this.#write('error', 'log.connectFailed', { help: `help.${event.reason}` satisfies Key }, member, event.message);
      case 'model-known':
        return this.#write('info', 'log.modelKnown', { model: event.model }, member);
      case 'preset-status-unsupported':
        return this.#write('warn', 'log.presetUnsupported', {}, member);
      case 'push-unavailable':
        return this.#write('warn', 'log.pushUnavailable', {}, member);
      case 'push-restored':
        return this.#write('info', 'log.pushRestored', {}, member);
      case 'protocol-error':
        return this.#write('warn', 'log.protocolError', { reason: event.reason }, member);
      case 'unresponsive':
        return this.#write('error', 'log.unresponsive', {}, member);
      case 'retry-stopped':
        return this.#write('info', 'log.retryStopped', {}, member);
      case 'photo':
        return this.#write(event.seen ? 'info' : 'warn', event.seen ? 'log.photoTaken' : 'log.photoUnsure', {}, member);
      case 'owed-stop':
        return this.#write(event.ok ? 'info' : 'error', event.ok ? 'log.owedStopOk' : 'log.owedStopFailed', {}, member);
      case 'owed-stop-void':
        return this.#write('warn', 'log.owedStopVoid', {}, member);
    }
  }

  #logResult(member: Member, action: Action, result: CommandResult): void {
    const params = { action: actionKey(action), ms: result.elapsedMs, code: result.code ?? 0 };
    if (result.outcome === 'ok') this.#write('info', 'log.cmdOk', params, member);
    else if (result.outcome === 'queued' || result.outcome === 'cancelled') this.#write('warn', `log.cmd.${result.outcome}`, params, member);
    else this.#write('error', `log.cmd.${result.outcome}`, params, member);
  }

  #write(level: LogLevel, key: Key, params: Record<string, string | number>, member?: Member, detail?: string): void {
    const entry: LogEntry = {
      seq: this.#seq++,
      at: this.#now(),
      level,
      key,
      params,
      ...(member ? { letter: member.letter, cameraName: this.#nameOf(member) } : {}),
      ...(detail ? { detail } : {}),
    };
    this.#log = [entry, ...this.#log].slice(0, this.#logLimit);
    this.#onChange();
  }
}

/** Dictionary key naming an action, e.g. 'action.shutterOn'. */
export function actionKey(action: Action): Key {
  switch (action.kind) {
    case 'shutter':
      return action.on ? 'action.shutterOn' : 'action.shutterOff';
    case 'wifi':
      return action.on ? 'action.wifiOn' : 'action.wifiOff';
    case 'locate':
      return action.on ? 'action.locateOn' : 'action.locateOff';
    case 'hilight':
      return 'action.hilight';
    case 'sleep':
      return 'action.sleep';
    case 'preset':
      return 'action.preset';
    case 'presetGroup':
      return 'action.presetGroup';
  }
}

/** Where a camera's nickname is kept besides its browser id. Null until the camera told its serial number. */
function serialKey(snapshot: CameraSnapshot): string | null {
  return snapshot.model?.serial ? `serial:${snapshot.model.serial}` : null;
}
