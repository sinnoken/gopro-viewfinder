import { describe, expect, it } from 'vitest';
import { fragment, Reassembler } from '../../src/protocol/framing';

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const bytes = (n: number, seed = 0): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff);

function reassemble(packets: Uint8Array[]): Uint8Array {
  const r = new Reassembler();
  let out: Uint8Array | null = null;
  for (const p of packets) {
    const res = r.push(p);
    if (res.kind === 'message') out = res.payload;
    else expect(res.kind).toBe('partial');
  }
  if (!out) throw new Error('incomplete');
  return out;
}

describe('fragment', () => {
  it('prefixes a short payload with a 5-bit length (shutter on = 03 01 01 01)', () => {
    expect(fragment(Uint8Array.of(0x01, 0x01, 0x01)).map(hex)).toEqual(['03 01 01 01']);
  });

  it('never exceeds 20 bytes per packet and marks continuations with bit 7', () => {
    const packets = fragment(bytes(25));
    expect(packets.map((p) => p.length)).toEqual([20, 7]);
    expect(packets[0]![0]).toBe(25);
    expect(packets[1]![0]! & 0x80).toBe(0x80);
  });

  it('uses the 13-bit header from 32 bytes and the 16-bit header from 8192', () => {
    const p13 = fragment(bytes(300));
    expect([p13[0]![0], p13[0]![1]]).toEqual([0x20 | (300 >> 8), 300 & 0xff]);
    const p16 = fragment(bytes(9000));
    expect([p16[0]![0], p16[0]![1], p16[0]![2]]).toEqual([0x40, 9000 >> 8, 9000 & 0xff]);
  });

  it('rejects payloads beyond 16 bits of length', () => {
    expect(() => fragment(new Uint8Array(0x10000))).toThrow(RangeError);
  });

  it.each([0, 1, 19, 20, 31, 32, 37, 300, 8191, 8192, 9000])('round-trips %i bytes', (n) => {
    const payload = bytes(n, n);
    expect(hex(reassemble(fragment(payload)))).toBe(hex(payload));
  });
});

describe('Reassembler', () => {
  it('accepts continuation packets that carry a sequence counter in the low bits', () => {
    const r = new Reassembler();
    expect(r.push(Uint8Array.of(0x20, 22, ...bytes(18))).kind).toBe('partial');
    const done = r.push(Uint8Array.of(0x81, ...bytes(4, 9)));
    expect(done.kind).toBe('message');
  });

  it('keeps two characteristics apart when their packets interleave', () => {
    // Regression: the original shared one buffer across cameras and characteristics.
    const a = bytes(50, 1);
    const b = bytes(45, 2);
    const pa = fragment(a);
    const pb = fragment(b);
    const ra = new Reassembler();
    const rb = new Reassembler();
    const got: Record<string, Uint8Array> = {};
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      for (const [name, r, p] of [['a', ra, pa[i]], ['b', rb, pb[i]]] as const) {
        if (!p) continue;
        const res = r.push(p);
        if (res.kind === 'message') got[name] = res.payload;
      }
    }
    expect(hex(got.a!)).toBe(hex(a));
    expect(hex(got.b!)).toBe(hex(b));
  });

  it('demonstrates that a shared buffer would corrupt interleaved messages', () => {
    const shared = new Reassembler();
    const pa = fragment(bytes(50, 1));
    const pb = fragment(bytes(45, 2));
    const kinds = [pa[0]!, pb[0]!, pa[1]!, pb[1]!, pa[2]!, pb[2]!].map((p) => shared.push(p).kind);
    expect(kinds).toContain('error');
  });

  it('reports a continuation with no start instead of throwing', () => {
    expect(new Reassembler().push(Uint8Array.of(0x80, 1, 2))).toEqual({ kind: 'error', reason: 'orphan-continuation' });
  });

  it('reports overflow and recovers on the next start packet', () => {
    const r = new Reassembler();
    r.push(Uint8Array.of(0x20, 25, ...bytes(18)));
    expect(r.push(Uint8Array.of(0x80, ...bytes(19)))).toEqual({ kind: 'error', reason: 'overflow' });
    expect(r.push(Uint8Array.of(0x02, 0x01, 0x00)).kind).toBe('message');
  });

  it('drops a stale partial message when a new start packet arrives', () => {
    const r = new Reassembler();
    r.push(Uint8Array.of(0x20, 40, ...bytes(18)));
    const res = r.push(Uint8Array.of(0x02, 0x18, 0x00));
    expect(res).toEqual({ kind: 'message', payload: Uint8Array.of(0x18, 0x00) });
  });

  it('handles empty packets, truncated and reserved headers', () => {
    const r = new Reassembler();
    expect(r.push(new Uint8Array(0)).kind).toBe('error');
    expect(r.push(Uint8Array.of(0x20))).toEqual({ kind: 'error', reason: 'truncated-header' });
    expect(r.push(Uint8Array.of(0x60, 1))).toEqual({ kind: 'error', reason: 'reserved-header' });
  });
});
