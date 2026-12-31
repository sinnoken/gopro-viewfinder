'use strict';
/*
 * Measures what a GoPro answers over Bluetooth. Deliberately shares no code with the app or the web
 * remote: its ids come from GoPro's own open_gopro 0.22.0 package, so a mistake in ours shows up here.
 * One request at a time, every message logged with its time, private values blanked before they are kept.
 */
const uuid = (short) => `b5f9${short}-aa8d-11e3-9046-0002a5d5c51b`;
const CONTROL = 0xfea6;
const MANAGE = uuid('0090');
const CHANNEL = { // name: [write, notify]
  command: ['0072', '0073'], setting: ['0074', '0075'], query: ['0076', '0077'], manage: ['0091', '0092'],
};
/** Statuses the app or the web remote reads. */
const USED_STATUS = {
  1: 'battery present', 2: 'battery bars', 6: 'overheating', 8: 'busy', 10: 'encoding', 13: 'video duration', 19: 'pairing state',
  35: 'remaining video time', 45: 'locate', 54: 'SD remaining', 55: 'preview available', 69: 'AP mode', 70: 'battery percent',
  82: 'ready', 85: 'cold', 89: 'flatmode', 96: 'preset group', 97: 'preset', 114: 'camera control',
};
/** Preset ids the web remote offers. */
const FIXED_PRESETS = [0, 1, 2, 3, 4, 5, 0x10000, 0x10001, 0x10002, 0x10003, 0x20000, 0x20001, 0x20002, 0x30000, 0x40000, 0x50000, 0xa0000, 0xa0001, 0xa0002];
/** Settings both programs show: shutter, ISO, EV, lens, frame rate, resolution, white balance. Some are missing in GoPro's documentation. */
const USED_SETTING = { 145: 'shutter', 102: 'ISO min', 13: 'ISO max', 118: 'EV', 121: 'lens', 229: 'digital lens', 3: 'FPS', 234: 'frame rate', 2: 'resolution', 115: 'white balance' };
const PRIVATE_STATUS = new Set([29, 30, 122]); // Wi-Fi names and the camera's own name
const RESULT = ['ok', 'error', 'invalid parameter'];

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const be = (n, size) => Array.from({ length: size }, (_, i) => Math.floor(n / 256 ** (size - 1 - i)) & 0xff);
const uint = (bytes) => bytes.reduce((n, b) => n * 256 + b, 0);
const now = () => Math.round(performance.now());

const out = { tool: 1, startedAt: new Date().toISOString(), browser: navigator.userAgent, camera: null, gatt: [], read: {}, commands: [], presets: null, rules: {}, connects: [], reconnect: [], sleep: [], presetPushes: null, messages: [] };
let device = null;
let link = null; // { server, write: {}, waiting, push }
let pairedOnce = false;

function say(text) {
  $('log').textContent += `${new Date().toLocaleTimeString('zh-TW', { hour12: false })} ${text}\n`;
  $('log').scrollTop = $('log').scrollHeight;
}
const state = (text) => { $('state').textContent = text; };

// ---- messages --------------------------------------------------------------

function packets(payload) {
  const head = payload.length < 32 ? [payload.length] : [0x20 | (payload.length >> 8), payload.length & 0xff];
  const list = [];
  for (let at = 0, h = head; at < payload.length || !list.length; h = [0x80]) {
    const part = payload.slice(at, at + 20 - h.length);
    list.push(Uint8Array.from([...h, ...part]));
    at += part.length;
  }
  return list;
}

/** Joins the packets of one notify characteristic. */
function joiner(onMessage) {
  let data = null, total = 0, count = 0;
  return (p) => {
    if (p[0] & 0x80) {
      if (!data) return say('⚠ 收到沒有開頭的封包');
      data.push(...p.slice(1)); count += 1;
    } else {
      const kind = (p[0] >> 5) & 3;
      const size = [1, 2, 3, 1][kind];
      total = kind === 0 ? p[0] & 0x1f : kind === 1 ? ((p[0] & 0x1f) << 8) | p[1] : (p[1] << 8) | p[2];
      data = [...p.slice(size)]; count = 1;
    }
    if (data.length >= total) { const m = data.slice(0, total); data = null; onMessage(m, count); }
  };
}

function* tlv(bytes) {
  for (let i = 0; i + 2 <= bytes.length;) {
    const id = bytes[i], len = bytes[i + 1];
    if (i + 2 + len > bytes.length) return;
    yield { id, at: i + 2, value: bytes.slice(i + 2, i + 2 + len) };
    i += 2 + len;
  }
}

/** The message with private values set to zero. The rest, lengths included, stays as received. */
function scrub(channel, m) {
  const copy = [...m];
  if (channel === 'command' && m[0] === 0x3c && m[1] === 0) {
    let at = 2;
    for (let field = 0; at < m.length; field += 1) { const len = m[at]; if (field >= 4) copy.fill(0, at + 1, at + 1 + len); at += 1 + len; }
  }
  if (channel === 'query' && [0x13, 0x53, 0x93].includes(m[0])) {
    for (const s of tlv(m.slice(2))) if (PRIVATE_STATUS.has(s.id)) copy.fill(0, s.at + 2, s.at + 2 + s.value.length);
  }
  return copy;
}

function keep(dir, channel, m, count) {
  // Preset messages can hold names the owner made up: their decoded, name-free form is kept instead.
  const presets = channel === 'query' && m[0] === 0xf5 && dir === 'in';
  out.messages.push({ t: now(), dir, channel, packets: count, hex: presets ? `f5 ${hex([m[1]])} (${m.length} bytes)` : hex(scrub(channel, m)) });
}

function onMessage(channel, m, count) {
  keep('in', channel, m, count);
  const w = link?.waiting;
  if (w && w.channel === channel && w.match(m)) { link.waiting = null; w.done(m); } else link?.pushes.push({ t: now(), channel, m });
}

/** Sends one request and waits for its answer, one at a time. Never throws: the outcome is the measurement. */
let line = Promise.resolve();
let lastAsk = 0;
const ask = (channel, payload, options) => (line = line.then(() => { lastAsk = now(); return exchange(channel, payload, options); }));

async function exchange(channel, payload, { match = (m) => m[0] === payload[0], timeout = 5000 } = {}) {
  if (!link?.write[channel]) return { result: 'no channel' };
  const started = now();
  const answer = new Promise((done) => { link.waiting = { channel, match, done }; });
  keep('out', channel, payload, packets(payload).length);
  try {
    for (const p of packets(payload)) await link.write[channel].writeValueWithResponse(p);
  } catch (e) {
    if (link) link.waiting = null;
    return { result: `write failed: ${e.name}`, ms: now() - started };
  }
  const m = await Promise.race([answer, sleep(timeout).then(() => null)]);
  if (link) link.waiting = null;
  if (!m) return { result: link ? 'no answer' : 'link lost', ms: now() - started };
  return { result: RESULT[m[1]] ?? `code ${m[1]}`, ms: now() - started, m };
}

const command = (...bytes) => ask('command', bytes);
async function statuses(ids = []) {
  const r = await ask('query', [0x13, ...ids]);
  const values = {};
  if (r.m && r.m[1] === 0) for (const s of tlv(r.m.slice(2))) values[s.id] = !s.value.length ? null /* answered, but the camera has no such value */ : PRIVATE_STATUS.has(s.id) ? '(private)' : s.value.length > 8 ? hex(s.value) : uint(s.value);
  return { ...r, values };
}
const status = async (id) => (await statuses([id])).values[id];

/** Loads a mode and waits until the camera is in it: "busy" may still be 0 right after the answer. */
async function load(id) {
  const r = await command(0x40, 4, ...be(id, 4));
  r.activeMs = r.result === 'ok' ? await until(97, id, 4000) : null;
  await until(8, 0);
  return r;
}
/** Standard video, or the camera's own choice of video mode where that is refused. False: no video mode. */
async function toVideo() {
  if ((await load(0)).activeMs !== null) return true;
  await command(0x3e, 2, ...be(1000, 2)); await until(8, 0);
  return (await until(96, 1000, 4000)) !== null;
}
async function toPhoto() {
  await command(0x3e, 2, ...be(1001, 2)); await until(8, 0);
  return (await until(96, 1001, 4000)) !== null;
}

/** Waits until a status has a value; returns the milliseconds it took, or null. */
async function until(id, wanted, timeout = 8000) {
  const t = now();
  while (now() - t < timeout) { if ((await status(id)) === wanted) return now() - t; await sleep(150); }
  return null;
}

// ---- protobuf, just enough to read ------------------------------------------

function proto(bytes) {
  const fields = [];
  const varint = (i) => { let v = 0, s = 1, b; do { b = bytes[i++]; v += (b & 0x7f) * s; s *= 128; } while (b & 0x80 && i < bytes.length); return [v, i]; };
  for (let i = 0; i < bytes.length;) {
    let tag; [tag, i] = varint(i);
    const kind = tag & 7, no = Math.floor(tag / 8); let v;
    if (kind === 0) [v, i] = varint(i);
    else if (kind === 2) { let n; [n, i] = varint(i); v = bytes.slice(i, i + n); i += n; } else if (kind === 5) { v = bytes.slice(i, i + 4); i += 4; } else if (kind === 1) { v = bytes.slice(i, i + 8); i += 8; } else break;
    fields.push([no, v]);
  }
  return fields;
}
const all = (f, no) => f.filter(([n]) => n === no).map(([, v]) => v);
const one = (f, no) => all(f, no)[0];

function readPresets(m) {
  return all(proto(m.slice(2)), 1).map((g) => {
    const group = proto(g);
    return {
      group: one(group, 1),
      presets: all(group, 2).map((x) => { const p = proto(x); return { id: one(p, 1), flatmode: one(p, 2), title: one(p, 3), userDefined: Boolean(one(p, 5)), fixed: Boolean(one(p, 9)) }; }),
    };
  });
}

// ---- connection --------------------------------------------------------------

async function withTimeout(promise, ms) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), ms); })]); } finally { clearTimeout(timer); }
}

/** One attempt, timed step by step. */
async function connect(why, timeout = 25000) {
  const steps = {}; const t0 = now(); let t = t0;
  const step = async (name, p) => { const v = await withTimeout(p, timeout); steps[name] = now() - t; t = now(); return v; };
  const rec = { why, pairing: $('pairing').value, ok: false, steps };
  out.connects.push(rec);
  try {
    const server = await step('connect', device.gatt.connect());
    const next = { server, write: {}, waiting: null, pushes: [] };
    const service = await step('service', server.getPrimaryService(CONTROL));
    let manage = null;
    try { manage = await server.getPrimaryService(MANAGE); } catch { say('這台沒有相機管理服務'); }
    for (const [name, [w, n]] of Object.entries(CHANNEL)) {
      const from = name === 'manage' ? manage : service;
      if (!from) continue;
      const notify = await from.getCharacteristic(uuid(n));
      const write = await from.getCharacteristic(uuid(w));
      const join = joiner((m, count) => onMessage(name, m, count));
      notify.oncharacteristicvaluechanged = () => { const v = notify.value; join([...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)]); };
      await step(`subscribe ${name}`, notify.startNotifications());
      next.write[name] = write;
    }
    link = next;
    if (!out.gatt.length) out.gatt = await inventory([service, manage].filter(Boolean));
    // The camera may need a moment before it answers: GoPro says to ask for hardware info until it does.
    let hw; let tries = 0;
    do { hw = await command(0x3c); tries += 1; if (hw.result !== 'ok') await sleep(500); } while (hw.result !== 'ok' && link && tries < 8);
    steps.answers = now() - t; t = now(); rec.hardwareInfoTries = tries;
    if (hw.result !== 'ok') throw new Error(`hardware info: ${hw.result}`);
    if (!out.camera) out.camera = hardware(hw.m);
    const mode = $('pairing').value;
    if (mode === 'always' || (mode === 'once' && !pairedOnce)) { const r = await pairingComplete(); rec.pairingComplete = r.result; pairedOnce ||= r.result === 'ok'; }
    rec.pairingState = await status(19);
    rec.ok = true;
  } catch (e) {
    rec.error = `${e.name}: ${e.message}`;
    link = null;
    device.gatt.disconnect();
  }
  rec.ms = now() - t0;
  say(rec.ok ? `連上，${rec.ms} 毫秒` : `連不上（${rec.ms} 毫秒）：${rec.error}`);
  refresh();
  return rec;
}

function hardware(m) {
  const f = []; for (let at = 2; at < m.length; at += 1 + m[at]) f.push(m.slice(at + 1, at + 1 + m[at]));
  const text = (b) => new TextDecoder().decode(Uint8Array.from(b ?? [])).replace(/\0/g, '').trim();
  return { modelId: uint(f[0] ?? []), modelName: text(f[1]), firmware: text(f[3]) };
}

async function inventory(services) {
  const list = [];
  for (const s of services) for (const c of await s.getCharacteristics()) list.push({ service: s.uuid.slice(4, 8), characteristic: c.uuid.slice(4, 8), can: ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter((k) => c.properties[k]) });
  return list;
}

async function pairingComplete() {
  const r = await ask('manage', [3, 1, 0x08, 0, 0x12, 5, ...new TextEncoder().encode('Probe')], { match: (m) => m[0] === 3 && m[1] === 0x81 });
  if (r.m) r.result = one(proto(r.m.slice(2)), 1) === 1 ? 'ok' : `result ${one(proto(r.m.slice(2)), 1)}`;
  return r;
}

function onDrop() { link?.waiting?.done(null); link = null; say('藍牙已斷線'); refresh(); }

function refresh() {
  state(link ? `已連線：${out.camera?.modelName ?? ''} ${out.camera?.firmware ?? ''}` : '未連線');
  for (const id of ['read', 'control', 'rules', 'photo', 'button', 'reconnect', 'sleep', 'presets', 'drop']) $(id).disabled = !link || busy;
  $('connect').disabled = busy; $('save').disabled = !out.camera;
}

// ---- 1. reading ----------------------------------------------------------------

async function read() {
  const r = out.read;
  const note = (name, x, extra = {}) => { r[name] = { result: x.result, ms: x.ms, ...extra }; say(`${name}: ${x.result}`); };
  let x = await command(0x51); note('api version', x, { version: x.m?.[1] === 0 ? hex(x.m.slice(2)) : null });
  x = await command(0x0e); note('get date', x);
  x = await command(0x10); note('get local date', x);
  const s = await statuses(); note('all statuses', s, { values: s.values, count: Object.keys(s.values).length });
  // Asked one by one too: a camera may leave a status out of the full list.
  r.usedStatuses = {};
  for (const [id, name] of Object.entries(USED_STATUS)) { const q = await statuses([Number(id)]); r.usedStatuses[id] = { name, result: q.result, value: q.values[id] ?? null, inFullList: (s.values[id] ?? null) !== null }; }
  say(`用到的狀態：${Object.values(r.usedStatuses).filter((u) => u.value !== null).length} / ${Object.keys(USED_STATUS).length} 有值`);
  for (const [name, id] of [['all settings', 0x12], ['available options', 0x32]]) {
    x = await ask('query', [id]); const got = {};
    if (x.m?.[1] === 0) for (const v of tlv(x.m.slice(2))) (got[v.id] ??= []).push(uint(v.value));
    note(name, x, { values: got });
  }
  x = await ask('query', [0x52, ...Object.keys(USED_SETTING).map(Number)]); note('register settings', x);
  const told = new Map(x.m?.[1] === 0 ? [...tlv(x.m.slice(2))].map((v) => [v.id, v.value]) : []);
  r.usedSettings = {};
  for (const [id, name] of Object.entries(USED_SETTING)) {
    const q = await ask('query', [0x12, Number(id)]); const v = q.m?.[1] === 0 ? [...tlv(q.m.slice(2))][0]?.value : null;
    r.usedSettings[id] = { name, result: q.result, value: v?.length ? uint(v) : null, inRegistration: Boolean(told.get(Number(id))?.length) };
  }
  x = await ask('query', [0x72, ...Object.keys(USED_SETTING).map(Number)]); note('unregister settings', x);
  x = await ask('query', [0xf5, 0x72], { match: (m) => m[0] === 0xf5 && m[1] === 0xf2 });
  if (x.m) { x.result = 'ok'; out.presets = readPresets(x.m); }
  note('available presets', x, { count: out.presets?.reduce((n, g) => n + g.presets.length, 0) ?? 0 });
  x = await ask('query', [0x53, ...Object.keys(USED_STATUS).map(Number)]); note('register statuses', x);
  x = await ask('query', [0x73, ...Object.keys(USED_STATUS).map(Number)]); note('unregister statuses', x);
  x = await ask('setting', [0x5b, 1, 0x42]); note('keep alive', x);
}

// ---- 2. commands -----------------------------------------------------------------

async function control() {
  if ((await status(10)) !== 0) return say('相機正在錄影，先停止再測');
  const list = out.commands; const before = await statuses([69, 97]);
  const add = (name, r, effect = {}) => { list.push({ name, result: r.result, ms: r.ms, ...effect }); say(`${name}: ${r.result}${Object.keys(effect).length ? ` ${JSON.stringify(effect)}` : ''}`); };
  add('hilight, not recording', await command(0x18));
  let r = await command(0x16, 1, 1); add('locate on', r, { status45: await status(45) });
  r = await command(0x16, 1, 0); add('locate off', r, { status45: await status(45) });
  for (const on of [1, 0]) { r = await command(0x17, 1, on); add(`AP ${on ? 'on' : 'off'}`, r, { effectMs: await until(69, on, 12000) }); }
  for (const [name, id] of [['video', 1000], ['photo', 1001], ['timelapse', 1002]]) { r = await command(0x3e, 2, ...be(id, 2)); await until(8, 0); add(`group ${name}`, r, { group: await status(96), preset: await status(97) }); }
  const offered = (out.presets ?? []).flatMap((g) => g.presets.map((p) => p.id));
  if (!out.presets) say('還沒讀過可用模式，只測固定清單');
  for (const id of [...new Set([...offered, ...FIXED_PRESETS])]) { r = await load(id); add(`preset 0x${id.toString(16)}`, r, { offered: offered.includes(id), active: r.activeMs !== null, activeMs: r.activeMs }); }
  if (!await toVideo()) return say('切不到錄影模式，後面不測');
  try {
    r = await command(1, 1, 1); add('shutter on', r, { effectMs: await until(10, 1) });
    add('hilight, recording', await command(0x18));
    add('preset while recording', await command(0x40, 4, ...be(0, 4)));
    await sleep(3000);
  } finally {
    r = await command(1, 1, 0); add('shutter off', r, { effectMs: await until(10, 0, 15000) });
  }
  if (before.values[97] != null) await load(before.values[97]);
  if (before.values[69] != null) await command(0x17, 1, before.values[69]);
}

/** What the camera pushed about the watched statuses since `from`: [ms, status, value]. */
const pushed = (from) => link.pushes.filter((p) => p.t >= from && p.channel === 'query' && p.m[0] === 0x93).flatMap((p) => [...tlv(p.m.slice(2))].map((v) => [p.t - from, v.id, uint(v.value)]));

/** The rules that the app and the web remote both rely on, each as something measured. */
async function rules() {
  if ((await status(10)) !== 0) return say('相機正在錄影，先停止再測');
  const r = out.rules; const note = (name, value) => { r[name] = value; say(`${name}: ${JSON.stringify(value)}`); };
  const preset = await status(97);
  const watch = [8, 10, 13];
  const settings = Object.keys(USED_SETTING).map(Number);
  if (!await toVideo()) return say('切不到錄影模式，停止測試');
  note('repeated pairing complete', { result: (await pairingComplete()).result, state: await status(19) });
  note('stop while not recording', { result: (await command(1, 1, 0)).result });
  await ask('query', [0x53, ...watch]); await ask('query', [0x52, ...settings]);

  // Does a change of mode push the settings of the new mode, or must they be read again?
  link.pushes.length = 0;
  await toPhoto(); await sleep(1500); await toVideo(); await sleep(1500);
  note('settings pushed on a mode change', link.pushes.filter((p) => p.channel === 'query' && p.m[0] === 0x92).length);

  // A recording, seen through the pushes alone: when does it count as begun and as ended?
  const idlePreview = await status(55);
  link.pushes.length = 0;
  try {
    const t0 = now(); const on = await command(1, 1, 1); await sleep(700);
    note('start again while recording', { result: (await command(1, 1, 1)).result });
    note('preview available', { idle: idlePreview, recording: await status(55) });
    await sleep(4300);
    const t1 = now(); const off = await command(1, 1, 0);
    const again = await command(1, 1, 0); // while HERO10 is still saving
    await until(10, 0, 15000); await sleep(1500);
    const seen = link.pushes.filter((p) => p.channel === 'query' && p.m[0] === 0x93).flatMap((p) => [...tlv(p.m.slice(2))].map((v) => ({ t: p.t, id: v.id, v: uint(v.value) })));
    const first = (id, value, from) => { const p = seen.find((x) => x.id === id && x.v === value && x.t >= from); return p ? p.t - from : null; };
    note('recording', {
      start: on.result, startReplyMs: on.ms, encodingOnMs: first(10, 1, t0), firstSecondMs: first(13, 1, t0),
      timeline: pushed(t0).filter((p) => p[1] !== 13 || p[2] < 2), // every word on busy and encoding, in order: a late "not recording" shows here
      durationPushes: seen.filter((x) => x.id === 13 && x.t < t1).length,
      stop: off.result, stopReplyMs: off.ms, stopAgain: again.result, encodingOffMs: first(10, 0, t1), durationZeroMs: first(13, 0, t1), busyOffMs: first(8, 0, t1),
    });
    note('still off after a repeated stop', (await status(10)) === 0);
    // A stop that comes while the camera is still starting must win
    const soon = [];
    for (const gap of [200, 500, 900, 200, 500, 900, 200, 500, 900]) {
      const t = now(); const on = await command(1, 1, 1); await sleep(Math.max(0, gap - (now() - t)));
      const sentAfterMs = now() - t; const s = await command(1, 1, 0); await sleep(5000);
      const stopped = (await status(10)) === 0; soon.push({ gap, sentAfterMs, start: on.result, result: s.result, stopped });
      if (!stopped) { await command(1, 1, 0); await until(10, 0, 15000); }
    }
    note('stop soon after start', soon);
    const photo = await takePhoto(); if (photo) note('photo', photo);
  } finally {
    if (link) {
      if ((await status(10)) !== 0) { await command(1, 1, 0); await until(10, 0, 15000); }
      await ask('query', [0x73, ...watch]); await ask('query', [0x72, ...settings]);
      if (preset != null) await load(preset);
    }
  }
}

/** One photo, with 8, 10 and 13 registered: does "encoding" show at all, and when is the camera done? Null: no photo mode. */
async function takePhoto(timeout = 15000) {
  if (!await toPhoto()) { say('切不到拍照模式，不測拍照'); return null; } // or this would be a video
  await sleep(1000);
  const t = now(); const shot = await command(1, 1, 1);
  const done = () => { const e = pushed(t).filter(([, id]) => id === 10); const on = e.findIndex(([, , v]) => v === 1); return on < 0 ? null : e.slice(on).find(([, , v]) => v === 0)?.[0] ?? null; };
  while (link && done() === null && now() - t < timeout) await sleep(100);
  if (!link) return null;
  await sleep(500); // what comes along with the end
  return { result: shot.result, replyMs: shot.ms, doneMs: done(), encodingAfter: await status(10), timeline: pushed(t) };
}

/** Only the photo, for a camera whose other rules are known. */
async function photo() {
  if ((await status(10)) !== 0) return say('相機正在錄影，先停止再測');
  const preset = await status(97); const watch = [8, 10, 13];
  await ask('query', [0x53, ...watch]);
  try {
    const shot = await takePhoto();
    if (shot) { out.rules.photo = shot; say(`photo: ${JSON.stringify(shot)}`); }
  } finally {
    if (link) { await ask('query', [0x73, ...watch]); if (preset != null) await load(preset); }
  }
}

/** Somebody adds and deletes a mode on the camera: does it tell the whole list, or only what changed? */
async function presetPushes() {
  const seconds = Number($('watch').value);
  const only = (m) => readPresets(m).map((g) => ({ group: g.group, ids: g.presets.map((p) => p.id) })); // never a name
  const fields = (m) => [...new Set(all(proto(m.slice(2)), 1).flatMap((g) => all(proto(g), 2)).flatMap((p) => proto(p).map(([no]) => no)))].sort((a, b) => a - b); // which ones a mode comes with: a push may leave some out
  let answerFields = null;
  const list = async (...options) => { const r = await ask('query', [0xf5, 0x72, ...options], { match: (m) => m[0] === 0xf5 && m[1] === 0xf2 }); if (r.m) answerFields = fields(r.m); return r.m ? only(r.m) : null; };
  const rec = { before: await list(8, 1, 8, 2), answerFields: null, pushes: [], after: null }; rec.answerFields = answerFields;
  if (!rec.before) return say('相機沒有回報模式清單，停止測試');
  out.presetPushes = rec; link.pushes.length = 0;
  const t = now(); let kept = t; let seen = 0;
  say(`請在 ${seconds} 秒內：在相機上新增一個模式，再刪除它`);
  while (link && now() - t < seconds * 1000) {
    await sleep(200);
    const told = link?.pushes.filter((p) => p.channel === 'query' && p.m[0] === 0xf5 && p.m[1] === 0xf3) ?? [];
    for (const p of told.slice(seen)) { const x = { ms: p.t - t, groups: only(p.m), fields: fields(p.m) }; rec.pushes.push(x); say(`通知：${JSON.stringify(x)}`); }
    seen = Math.max(seen, told.length);
    if (link && now() - kept > 30_000) { kept = now(); await ask('setting', [0x5b, 1, 0x42]); }
  }
  if (!link) return;
  await list(0x10, 1, 0x10, 2); // no more pushes. HERO10 answers this with an empty list, so ask again
  rec.after = await list();
  say(`收到 ${rec.pushes.length} 次通知`);
}

/** Somebody uses the camera's own shutter button: does the camera say so without being asked? */
async function button() {
  if (!await toVideo()) return say('切不到錄影模式，停止測試');
  link.pushes.length = 0;
  await ask('query', [0x53, 8, 10, 13]);
  say('請在 30 秒內：按相機快門開始錄影，錄約 5 秒，再按一次停止');
  const t = now(); await sleep(30_000);
  if (!link) return;
  out.rules['shutter button on the camera'] = { timeline: pushed(t).filter((p) => p[1] !== 13 || p[2] < 2) };
  say(`相機主動通知：${JSON.stringify(out.rules['shutter button on the camera'].timeline)}`);
  await ask('query', [0x73, 8, 10, 13]);
}

// ---- 3. and 4. connection behaviour -------------------------------------------------

async function reconnect() {
  const recording = $('recording').checked;
  if (recording && !await toVideo()) return say('切不到錄影模式，停止測試'); // in a photo mode there would be nothing to lose
  for (let i = 1; i <= Number($('rounds').value) && link; i += 1) {
    if (recording) { await command(1, 1, 1); if ((await until(10, 1)) === null) { await command(1, 1, 0); return say('沒有開始錄影，停止測試'); } await sleep(2000); }
    device.gatt.disconnect(); link = null;
    await sleep(1500);
    const from = now(); let rec = null, attempts = 0;
    for (let attempt = 1; attempt <= 3 && !rec?.ok; attempt += 1) { attempts = attempt; rec = await connect(`reconnect ${i}.${attempt}${recording ? ' recording' : ''}`); if (!rec.ok) await sleep(2000 * attempt); }
    const found = rec.ok ? await status(10) : null;
    out.reconnect.push({ round: i, recording, pairing: rec.pairing, ok: rec.ok, ms: now() - from, attempts, stillRecording: found, error: rec.error });
    if (rec.ok && recording) { await command(1, 1, 0); await until(10, 0, 15000); }
    if (!rec.ok) say(`連不回來。${recording ? '請按相機快門停止錄影。' : ''}在相機叫出配對畫面，再按「選相機並連線」。`);
  }
}

async function sleepTest() {
  const seconds = Number($('asleep').value);
  const r = await command(5); const t = now();
  while (link && now() - t < 15000) await sleep(100);
  const rec = { result: r.result, droppedAfterMs: link ? null : now() - t, seconds };
  if (link) { device.gatt.disconnect(); link = null; }
  say(`已休眠，${seconds} 秒後再連`);
  await sleep(seconds * 1000);
  const from = now(); rec.tries = [];
  for (let n = 1; n <= 3 && !rec.wokeOk; n += 1) {
    if (n > 1) await sleep(2000 * (n - 1));
    const c = await connect(`wake ${n}`); rec.wokeOk = c.ok; rec.tries.push({ ok: c.ok, ms: c.ms, error: c.error });
  }
  rec.wakeMs = now() - from; out.sleep.push(rec);
  say(`${rec.wokeOk ? '醒來並連上' : '叫不醒'}，試了 ${rec.tries.length} 次`);
}

// ---- page ------------------------------------------------------------------------------

let busy = false;
async function run(name, f) {
  if (busy) return;
  busy = true; refresh(); say(`—— ${name}`);
  try { await f(); } catch (e) { say(`停止：${e.name} ${e.message}`); } finally { busy = false; refresh(); say(`—— ${name}：結束`); }
}

async function choose() {
  const picked = await navigator.bluetooth.requestDevice({ filters: [{ services: [CONTROL] }], optionalServices: [MANAGE] });
  if (picked !== device) { device?.removeEventListener('gattserverdisconnected', onDrop); picked.addEventListener('gattserverdisconnected', onDrop); }
  device = picked;
  await connect('chosen');
}

function save() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  a.download = `${out.camera.modelName.replace(/\W+/g, '')}-${out.camera.firmware}-${out.startedAt.slice(0, 16).replace(/\D/g, '')}.json`;
  a.click();
}

$('connect').onclick = () => run('連線', choose);
$('drop').onclick = () => { device.gatt.disconnect(); };
$('read').onclick = () => run('讀取', read);
$('control').onclick = () => run('指令', control);
$('rules').onclick = () => run('共用規則', rules);
$('photo').onclick = () => run('拍照', photo);
$('presets').onclick = () => run('模式清單通知', presetPushes);
$('button').onclick = () => run('機身快門', button);
$('reconnect').onclick = () => run('重連', reconnect);
$('sleep').onclick = () => run('休眠', sleepTest);
$('save').onclick = save;
if (!navigator.bluetooth) { say('這個瀏覽器不支援 Web Bluetooth，請用 Chrome。'); $('connect').disabled = true; }
// GoPro's own keep-alive while nobody measures, or the camera switches itself off between two tests
setInterval(() => { if (link && !busy && now() - lastAsk > 30_000) void ask('setting', [0x5b, 1, 0x42]); }, 10_000);
window.probe = { out, isBusy: () => busy };
