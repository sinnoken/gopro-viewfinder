/**
 * Open GoPro BLE packet framing. Pure functions and one small stateful
 * accumulator; no DOM, no Bluetooth.
 *
 * First packet of a message: bit 7 clear, bits 6..5 select the header type
 *   00 general  : 5-bit length in the same byte
 *   01 extended : 13-bit length (5 bits + next byte)
 *   10 extended : 16-bit length in the next two bytes
 * Continuation packets: bit 7 set, the remaining bits carry no length.
 * (Official reference: open_gopro/parsers/response.py, accumulate().)
 */

export const MAX_PACKET = 20;
const CONT_MASK = 0x80;
const HDR_MASK = 0x60;
const LEN5_MASK = 0x1f;

/** Split one message payload into packets of at most `maxPacket` bytes. */
export function fragment(payload: Uint8Array, maxPacket: number = MAX_PACKET): Uint8Array[] {
  if (maxPacket < 4) throw new RangeError('maxPacket must be at least 4');
  const len = payload.length;
  let header: number[];
  if (len <= LEN5_MASK) header = [len];
  else if (len < 0x2000) header = [0x20 | (len >> 8), len & 0xff];
  else if (len <= 0xffff) header = [0x40, len >> 8, len & 0xff];
  else throw new RangeError(`payload of ${len} bytes is too long`);

  const packets: Uint8Array[] = [];
  let offset = 0;
  do {
    const room = maxPacket - header.length;
    const chunk = payload.subarray(offset, offset + room);
    const packet = new Uint8Array(header.length + chunk.length);
    packet.set(header, 0);
    packet.set(chunk, header.length);
    packets.push(packet);
    offset += chunk.length;
    header = [CONT_MASK];
  } while (offset < len);
  return packets;
}

export type PushResult =
  | { kind: 'partial' }
  | { kind: 'message'; payload: Uint8Array }
  | { kind: 'error'; reason: 'empty' | 'orphan-continuation' | 'overflow' | 'reserved-header' | 'truncated-header' };

/**
 * Accumulates the packets of ONE notify characteristic of ONE camera.
 * Never share an instance: interleaved packets from another characteristic
 * or camera would corrupt the message.
 */
export class Reassembler {
  #buffer: Uint8Array | null = null;
  #filled = 0;

  /** True while a message is partly received. */
  get pending(): boolean {
    return this.#buffer !== null;
  }

  reset(): void {
    this.#buffer = null;
    this.#filled = 0;
  }

  push(packet: Uint8Array): PushResult {
    if (packet.length === 0) return { kind: 'error', reason: 'empty' };
    const first = packet[0]!;
    let body: Uint8Array;

    if (first & CONT_MASK) {
      if (this.#buffer === null) return { kind: 'error', reason: 'orphan-continuation' };
      body = packet.subarray(1);
    } else {
      // A start packet always begins a new message, dropping any stale partial one.
      let total: number;
      const type = (first & HDR_MASK) >> 5;
      if (type === 0) {
        total = first & LEN5_MASK;
        body = packet.subarray(1);
      } else if (type === 1) {
        if (packet.length < 2) return this.#fail('truncated-header');
        total = ((first & LEN5_MASK) << 8) | packet[1]!;
        body = packet.subarray(2);
      } else if (type === 2) {
        if (packet.length < 3) return this.#fail('truncated-header');
        total = (packet[1]! << 8) | packet[2]!;
        body = packet.subarray(3);
      } else {
        return this.#fail('reserved-header');
      }
      this.#buffer = new Uint8Array(total);
      this.#filled = 0;
    }

    const buffer = this.#buffer!;
    if (this.#filled + body.length > buffer.length) return this.#fail('overflow');
    buffer.set(body, this.#filled);
    this.#filled += body.length;
    if (this.#filled < buffer.length) return { kind: 'partial' };
    this.reset();
    return { kind: 'message', payload: buffer };
  }

  #fail(reason: 'overflow' | 'reserved-header' | 'truncated-header'): PushResult {
    this.reset();
    return { kind: 'error', reason };
  }
}
