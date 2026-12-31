import type { Availability, Transport } from '../ble/transport';
import { WebBluetoothTransport } from '../ble/web-bluetooth';
import type { Action, CommandResult } from '../camera/types';
import { actionKey, Fleet, type AddOutcome, type CameraEntry, type GroupResult, type LogEntry } from '../fleet/fleet';
import { browserStore, memoryStore, saveNicknames, type KeyValueStore } from '../lib/storage';
import { MockTransport } from '../mock/mock-transport';
import { SCENARIOS } from '../mock/scenarios';
import type { Key } from './dict';

export interface SingleResult {
  readonly actionKey: Key;
  readonly result: CommandResult;
  readonly at: number;
}

function demoStore(): KeyValueStore {
  const store = memoryStore();
  saveNicknames(store, new Map([['mock-a', '車頭'], ['mock-b', '安全帽']]));
  return store;
}

const isStop = (action: Action): boolean => action.kind === 'shutter' && !action.on;

/**
 * The one place UI state lives. Components read these fields and call these
 * methods; all camera logic stays in fleet/ and camera/.
 */
export class App {
  readonly demo: boolean;
  readonly #transport: Transport;
  readonly #fleet: Fleet;
  #flushQueued = false;
  #wakeSentinel: WakeLockSentinel | null = null;

  cameras = $state.raw<CameraEntry[]>([]);
  log = $state.raw<readonly LogEntry[]>([]);
  lastGroup = $state.raw<GroupResult | null>(null);
  availability = $state<Availability | 'checking'>('checking');
  /** Dictionary key of the group action in flight, or null. */
  groupBusy = $state<Key | null>(null);
  /** Camera id → dictionary key of its action in flight. */
  cameraBusy = $state.raw<Readonly<Record<string, Key>>>({});
  lastSingle = $state.raw<Readonly<Record<string, SingleResult>>>({});
  adding = $state(false);
  notice = $state<Key | null>(null);
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  wakeLock = $state<'on' | 'off' | 'unsupported'>('off');
  /** Ticks twice a second for elapsed-time and retry countdown displays. */
  now = $state(Date.now());

  /** Bumped per command, so that one overtaken by a stop does not clear the stop's busy state. */
  #groupToken = 0;
  #cameraToken: Record<string, number> = {};

  /** Some camera could still be recording, connected or not. */
  canStop = $derived(this.cameras.some((c) => c.snapshot.stoppable));
  readyCount = $derived(this.cameras.filter((c) => c.snapshot.phase === 'ready').length);

  constructor() {
    const params = new URLSearchParams(location.search);
    this.demo = params.get('demo') === '1';
    if (this.demo) {
      const scenario = (SCENARIOS[params.get('scenario') ?? 'default'] ?? SCENARIOS.default!)();
      this.#transport = new MockTransport(scenario);
    } else {
      this.#transport = new WebBluetoothTransport();
    }
    this.#fleet = new Fleet({
      transport: this.#transport,
      // Demo nicknames stay out of the real store.
      store: this.demo ? demoStore() : browserStore(),
      onChange: () => this.#queueFlush(),
    });
    this.wakeLock = 'wakeLock' in navigator ? 'off' : 'unsupported';
  }

  /** Called once from the root component. Returns a cleanup function. */
  mount(): () => void {
    const tick = setInterval(() => (this.now = Date.now()), 500);
    const onVisible = (): void => {
      // The browser releases the wake lock when the page is hidden; take it back.
      if (document.visibilityState !== 'visible') return;
      if (this.wakeLock === 'on' && !this.#wakeSentinel) void this.#acquireWake();
      // Timers may have been frozen and links lost while hidden: check every camera now.
      this.#fleet.resume();
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) this.#fleet.resume();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    void this.checkAvailability().then(() => {
      if (this.availability === 'ok') void this.#fleet.restoreKnown();
    });
    return () => {
      clearInterval(tick);
      clearTimeout(this.#noticeTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      this.#fleet.dispose();
      void this.#wakeSentinel?.release();
    };
  }

  async checkAvailability(): Promise<void> {
    this.availability = await this.#transport.availability();
  }

  async add(): Promise<AddOutcome> {
    this.adding = true;
    this.#say(null);
    try {
      const outcome = await this.#fleet.add();
      if (outcome === 'duplicate') this.#say('fleet.duplicate');
      if (outcome === 'cancelled' && this.demo) this.#say('fleet.demoPoolEmpty');
      return outcome;
    } finally {
      this.adding = false;
    }
  }

  /** Shown for a while beside the add button, then the usual hint returns. */
  #say(notice: Key | null): void {
    clearTimeout(this.#noticeTimer);
    this.notice = notice;
    if (notice) this.#noticeTimer = setTimeout(() => (this.notice = null), 8_000);
  }

  async runAll(action: Action): Promise<void> {
    const key = actionKey(action);
    // A stop never waits for another command; a second stop adds nothing to one already running.
    if (this.groupBusy && (!isStop(action) || this.groupBusy === key)) return;
    const token = ++this.#groupToken;
    this.groupBusy = key;
    try {
      await this.#fleet.runAll(action);
    } finally {
      if (token === this.#groupToken) this.groupBusy = null;
    }
  }

  async run(id: string, action: Action): Promise<void> {
    const key = actionKey(action);
    const busy = this.cameraBusy[id];
    if (busy && (!isStop(action) || busy === key)) return;
    const token = (this.#cameraToken[id] ?? 0) + 1;
    this.#cameraToken[id] = token;
    this.cameraBusy = { ...this.cameraBusy, [id]: key };
    try {
      const result = await this.#fleet.run(id, action);
      if (token === this.#cameraToken[id]) {
        this.lastSingle = { ...this.lastSingle, [id]: { actionKey: key, result, at: Date.now() } };
      }
    } finally {
      if (token === this.#cameraToken[id]) {
        const { [id]: _done, ...rest } = this.cameraBusy;
        this.cameraBusy = rest;
      }
    }
  }

  retry = (id: string): void => void this.#fleet.retry(id);
  readPresets = (): void => this.#fleet.readPresets();
  stopRetrying = (id: string): void => this.#fleet.stopRetrying(id);
  cancelStop = (id: string): void => this.#fleet.cancelStop(id);
  remove = (id: string): void => this.#fleet.remove(id);
  rename = (id: string, name: string): void => this.#fleet.rename(id, name);
  clearLog = (): void => this.#fleet.clearLog();
  dismissGroup = (): void => this.#fleet.dismissGroup();

  /** Demo only: hold a simulated camera out of range, or bring it back. */
  demoSetUnreachable(id: string, value: boolean): void {
    if (!(this.#transport instanceof MockTransport)) return;
    this.#transport.camera(id)?.setUnreachable(value);
    if (!value) this.retry(id);
    this.#queueFlush();
  }

  async toggleWakeLock(): Promise<void> {
    if (this.wakeLock === 'unsupported') return;
    if (this.wakeLock === 'on') {
      this.wakeLock = 'off';
      const sentinel = this.#wakeSentinel;
      this.#wakeSentinel = null;
      await sentinel?.release().catch(() => {});
      return;
    }
    this.wakeLock = 'on';
    await this.#acquireWake();
  }

  async #acquireWake(): Promise<void> {
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      // Switched off again while the browser was still granting it.
      if (this.wakeLock !== 'on' || this.#wakeSentinel) return void sentinel.release().catch(() => {});
      this.#wakeSentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.#wakeSentinel === sentinel) this.#wakeSentinel = null;
      });
    } catch {
      // Refused (battery saver, hidden page): reflect the truth in the toggle.
      this.wakeLock = 'off';
    }
  }

  /** Fleet changes arrive in bursts; copy them into reactive state once per microtask. */
  #queueFlush(): void {
    if (this.#flushQueued) return;
    this.#flushQueued = true;
    queueMicrotask(() => {
      this.#flushQueued = false;
      this.cameras = this.#fleet.cameras;
      this.log = this.#fleet.log;
      this.lastGroup = this.#fleet.lastGroup;
    });
  }
}
