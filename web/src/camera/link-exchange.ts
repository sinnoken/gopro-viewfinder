import { OpCancelled, OpQueue, OpTimeout, type OpOptions } from '../ble/op-queue';
import type { CameraLink } from '../ble/transport';
import * as cmd from '../protocol/commands';
import { fragment, Reassembler } from '../protocol/framing';
import { decodeStatuses, parseResponse, parseTlv, readUint, RESULT_OK, type Response, type StatusPatch } from '../protocol/responses';
import type { Channel } from '../protocol/uuids';

export interface SendOptions extends OpOptions {
  /** Runs right before the first packet goes to the radio; not at all if the operation is dropped earlier. */
  readonly onWrite?: () => void;
  /** Runs when the browser has confirmed every packet of the request. `late`: the operation had already ended. */
  readonly onWritten?: (late: boolean) => void;
}

export interface ExchangeHooks {
  onStatus(patch: StatusPatch): void;
  /** Setting id to option id, for the settings that the message holds. */
  onSettings(values: Map<number, number>): void;
  onProtocolError(reason: string): void;
  /** An operation timed out: a good moment to look at `writingSince`. */
  onTimeout(): void;
}

export class WriteFailed extends Error {}

/**
 * Requests and answers on ONE link: queueing, packets, and matching each answer
 * to its request. Made for a link and thrown away with it, so nothing of an old
 * link can leak into the next.
 */
export class LinkExchange {
  readonly #link: CameraLink;
  readonly #now: () => number;
  readonly #hooks: ExchangeHooks;
  readonly #queue = new OpQueue();
  readonly #reassemblers: Record<Channel, Reassembler> = {
    command: new Reassembler(),
    settings: new Reassembler(),
    query: new Reassembler(),
    management: new Reassembler(),
  };
  readonly #waiters = new Map<string, (response: Response) => void>();
  #writeTail: Promise<void> = Promise.resolve();
  #writingSince: number | null = null;
  #shutterUnanswered = 0;
  #lastPacketAt = 0;
  #packetsSeen = 0;

  constructor(link: CameraLink, now: () => number, hooks: ExchangeHooks) {
    this.#link = link;
    this.#now = now;
    this.#hooks = hooks;
  }

  /** When the write now in the browser's hands was started. */
  get writingSince(): number | null {
    return this.#writingSince;
  }
  /** Shutter commands written whose answer has not arrived: a later answer may be theirs. */
  get shutterUnanswered(): number {
    return this.#shutterUnanswered;
  }
  /** When the last packet of any kind arrived. */
  get lastPacketAt(): number {
    return this.#lastPacketAt;
  }
  /** An answer about pairing alone does not make a camera usable, so those are not counted. */
  get packetsSeen(): number {
    return this.#packetsSeen;
  }

  supports(channel: Channel): boolean {
    return this.#link.supports(channel);
  }

  /** Cancel everything and close the link. */
  close(): void {
    this.#queue.clear();
    this.#waiters.clear();
    this.#link.close();
  }

  async exchange(request: cmd.Request, opts: SendOptions): Promise<Response> {
    const reply = await this.send(request, opts);
    if (!reply) throw new Error('unexpected deduplication');
    return reply;
  }

  /** Resolves with null when `dedupeKey` matched an operation already queued. */
  send(request: cmd.Request, opts: SendOptions): Promise<Response | null> {
    const key = `${request.channel}:${request.responseId}`;
    const operation = this.#queue.enqueue(opts, async (signal) => {
      let answer: (response: Response) => void = () => {};
      const reply = new Promise<Response>((resolve) => (answer = resolve));
      this.#waiters.set(key, answer);
      signal.addEventListener(
        'abort',
        () => {
          if (this.#waiters.get(key) === answer) this.#waiters.delete(key);
        },
        { once: true },
      );
      let first = true;
      for (const packet of fragment(request.payload)) {
        const onWrite = first ? opts.onWrite : undefined;
        first = false;
        await this.#write(request, packet, signal, onWrite);
      }
      opts.onWritten?.(signal.aborted);
      return reply;
    });
    operation.catch((error: unknown) => {
      if (error instanceof OpTimeout) this.#hooks.onTimeout();
    });
    return operation;
  }

  /** One notification, exactly as received. */
  feed(channel: Channel, packet: Uint8Array): void {
    this.#lastPacketAt = this.#now();
    if (channel !== 'management') this.#packetsSeen += 1;
    const result = this.#reassemblers[channel].push(packet);
    if (result.kind === 'partial') return;
    if (result.kind === 'error') return this.#hooks.onProtocolError(`${channel}: ${result.reason}`);
    const response = parseResponse(result.payload);
    if (!response) return this.#hooks.onProtocolError(`${channel}: short message`);
    if (channel === 'query' && response.status === RESULT_OK && isStatusMessage(response.id)) {
      this.#hooks.onStatus(decodeStatuses(parseTlv(response.body)));
    }
    if (channel === 'query' && response.status === RESULT_OK && isSettingMessage(response.id)) {
      const values = new Map<number, number>();
      for (const [id, raw] of parseTlv(response.body)) {
        const option = readUint(raw);
        if (option !== null) values.set(id, option);
      }
      this.#hooks.onSettings(values);
    }
    if (isShutter(channel, response.id)) this.#shutterUnanswered = Math.max(0, this.#shutterUnanswered - 1);
    const key = `${channel}:${response.id}`;
    const answer = this.#waiters.get(key);
    this.#waiters.delete(key);
    answer?.(response);
  }

  /**
   * GATT permits one write at a time per device: chain them, even across
   * aborted operations. The wait can outlast the operation, so `signal` is
   * checked again right before writing: a command already reported as timed out
   * or overtaken must not reach the camera later.
   */
  #write(request: cmd.Request, packet: Uint8Array, signal: AbortSignal, onWrite?: () => void): Promise<void> {
    const write = this.#writeTail.then(async () => {
      signal.throwIfAborted();
      onWrite?.();
      if (isShutter(request.channel, request.responseId)) this.#shutterUnanswered += 1;
      this.#writingSince = this.#now();
      try {
        await this.#link.write(request.channel, packet);
      } catch (error) {
        throw new WriteFailed(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
      } finally {
        this.#writingSince = null;
      }
    });
    this.#writeTail = write.catch(() => {});
    return write;
  }
}

/** What a request on a camera without a link ends with. */
export const noLink = (): OpCancelled => new OpCancelled('cleared');

function isShutter(channel: Channel, id: number): boolean {
  return channel === 'command' && id === cmd.CMD.SET_SHUTTER;
}

function isStatusMessage(id: number): boolean {
  return id === cmd.QUERY.GET_STATUS || id === cmd.QUERY.REGISTER_STATUS || id === cmd.QUERY.STATUS_PUSH;
}

function isSettingMessage(id: number): boolean {
  return id === cmd.QUERY.GET_SETTING || id === cmd.QUERY.REGISTER_SETTING || id === cmd.QUERY.SETTING_PUSH;
}
