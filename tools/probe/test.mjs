// Runs the probe in Chrome against a pretend camera: node test.mjs (needs web/node_modules)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

/** `opt.stubborn`: the camera refuses reconnections until its pairing screen is opened. */
function fake(opt) {
  const u = (s) => `b5f9${s}-aa8d-11e3-9046-0002a5d5c51b`;
  const cam = (window.cam = { encoding: 0, ap: 0, preset: 65536, locate: 0, writes: [], connects: 0, pairingScreen: true });
  const text = (s) => [s.length, ...new TextEncoder().encode(s)];
  const st = () => ({ 1: [0], 2: [4], 6: [0], 8: [0], 10: [cam.encoding], 13: [0, 0, 0, 0], 19: [4], 29: text('HomeNet').slice(1), 30: text('SecretWifi').slice(1), 35: [0, 0, 9, 9], 45: [cam.locate], 56: [0, 1], 65: [9], 200: [1], 54: [0, 0, 0, 0, 1, 0, 0, 0], 55: [1], 69: [cam.ap], 70: [0], 85: [0], 96: [0, 0, 3, 232 + (cam.preset >>> 16)], 97: [(cam.preset >>> 24) & 255, (cam.preset >>> 16) & 255, (cam.preset >>> 8) & 255, cam.preset & 255], 122: text('Bobs cam').slice(1) });
  class Char extends EventTarget {
    constructor(id, svc) { super(); this.uuid = u(id); this.svc = svc; this.value = null; this.properties = { read: false, write: true, writeWithoutResponse: false, notify: true, indicate: false }; }
    async startNotifications() { return this; }
    send(m) {
      let head = m.length < 32 ? [m.length] : [0x20 | (m.length >> 8), m.length & 255];
      for (let i = 0; i < m.length; head = [0x80]) { const p = m.slice(i, i + 20 - head.length); i += p.length; const b = Uint8Array.from([...head, ...p]); setTimeout(() => { this.value = new DataView(b.buffer); this.oncharacteristicvaluechanged?.(); }, 2); }
    }
    async writeValueWithResponse(b) {
      if (!gatt.connected) throw new DOMException('gone', 'NetworkError');
      const bytes = [...b]; if (bytes[0] & 0x80) { this.buf.push(...bytes.slice(1)); } else { this.long = bytes[0] & 0x20; this.want = this.long ? ((bytes[0] & 31) << 8) | bytes[1] : bytes[0]; this.buf = bytes.slice(this.long ? 2 : 1); }
      if (this.buf.length < this.want) return;
      const m = this.buf; cam.writes.push([this.uuid.slice(4, 8), m]); const back = this.svc[u(({ '0072': '0073', '0074': '0075', '0076': '0077', '0091': '0092' })[this.uuid.slice(4, 8)])];
      const c = this.uuid.slice(4, 8), id = m[0]; let r = [id, 0];
      if (c === '0072') {
        if (id === 0x3c) r = [id, 0, 4, 0, 0, 0, 57, ...text('HERO10 Black'), ...text('board'), ...text('H21.01.01.62.00'), ...text('C3461325601234'), ...text('SecretWifi'), ...text('d43260aabbcc')];
        if (id === 1) { if (cam.preset === 2 && opt.odd) r = [id, 1]; else if (cam.encoding !== m[2]) { cam.encoding = m[2]; clearInterval(cam.timer); let tell; if (m[2] && cam.preset >= 65536 && cam.preset < 131072) setTimeout(() => { cam.encoding = 0; clearInterval(cam.timer); tell(10); }, opt.photoMs ?? 300); cam.seconds = 0; tell = (...ids) => { const s = { 10: [cam.encoding], 13: [0, 0, 0, cam.seconds] }; const on = ids.filter((i) => cam.watch?.includes(i)); if (on.length && gatt.connected) this.svc.query.send([0x93, 0, ...on.flatMap((i) => [i, s[i].length, ...s[i]])]); }; setTimeout(() => tell(10, 13), 20); if (m[2]) cam.timer = setInterval(() => { cam.seconds += 1; tell(13); }, 1000); } }
        if (id === 0x17) cam.ap = m[2]; if (id === 0x16) cam.locate = m[2]; if (id === 0x18 && !cam.encoding) r = [id, 1];
        if (id === 0x3e) { const g = m[2] * 256 + m[3]; setTimeout(() => { cam.preset = { 1000: 0, 1001: 65536, 1002: 131072 }[g]; }, 200); }
        if (id === 0x40) { const p = m.slice(2).reduce((n, x) => n * 256 + x, 0); if (cam.encoding || p > 0x20002) r = [id, 1]; else setTimeout(() => { cam.preset = p; }, 200); } // a moment after the answer, as a real one
        if (id === 5) { cam.drowsy = opt.drowsy; back.send(r); setTimeout(() => gatt.disconnect(), 30); return; }
      }
      if (c === '0076') {
        if (id === 0x13 || id === 0x53) { const s = st(); const ids = m.length > 1 ? m.slice(1) : Object.keys(s).map(Number); r = [id, 0, ...ids.flatMap((i) => (s[i] ? [i, s[i].length, ...s[i]] : [i, 0]))]; }
        if (id === 0x53) cam.watch = m.slice(1); if (id === 0x73) cam.watch = [];
        if (id === 0x12 || id === 0x52) { const known = { 2: 1, 145: 7 }; const ids = m.length > 1 ? m.slice(1) : [2, 145]; r = [id, 0, ...ids.flatMap((i) => (known[i] === undefined ? [i, 0] : [i, 1, known[i]]))]; } if (id === 0x32) r = [id, 0, 2, 1, 9, 2, 1, 4];
        if (id === 0xf5) { const pre = (n, t) => { const x = [8, n, 16, 12, 24, t, 82, 4, ...new TextEncoder().encode('Mine')]; return [18, x.length, ...x]; }; const list = (id) => { const g = [8, 0xe8, 7, ...pre(0, 1), ...pre(1, 0), ...(cam.extra ? pre(9, 0) : [])]; return [0xf5, id, 10, g.length, ...g]; }; r = list(0xf2); if (m[2] === 8) cam.tellPresets = () => back.send(list(0xf3)); if (m[2] === 16) { cam.tellPresets = null; r = [0xf5, 0xf2]; } }
      }
      if (c === '0091') { r = [3, 0x81, 8, 1]; cam.pairingScreen = false; }
      back.send(r);
    }
  }
  const service = (id, ids) => { const cs = {}; for (const i of ids) cs[u(i)] = new Char(i, cs); Object.defineProperty(cs, 'query', { value: cs[u('0077')] }); return { uuid: id, getCharacteristic: async (x) => cs[x], getCharacteristics: async () => Object.values(cs) }; };
  const main = service('0000fea6-0000-1000-8000-00805f9b34fb', ['0072', '0073', '0074', '0075', '0076', '0077']); const manage = service(u('0090'), ['0091', '0092']);
  const device = new EventTarget(); device.name = 'GoPro 1234';
  const gatt = (device.gatt = { connected: false, async connect() { cam.connects += 1; if (cam.drowsy) { cam.drowsy = false; throw new DOMException('Connection attempt failed.', 'NetworkError'); } if (opt.stubborn && !cam.pairingScreen) throw new DOMException('Connection attempt failed.', 'NetworkError'); gatt.connected = true; return gatt; }, disconnect() { if (gatt.connected) { gatt.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); } }, getPrimaryService: async (x) => (x === 0xfea6 ? main : manage) });
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => device } });
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
async function open(opt) {
  const page = await browser.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e)); page.setDefaultTimeout(60_000);
  await page.addInitScript(fake, opt); await page.goto(new URL('index.html', import.meta.url).href);
  const press = async (id) => { await page.click(`#${id}`); await page.waitForFunction(() => !probe.isBusy(), null, { timeout: 170_000 }); };
  return { page, press, errors, out: () => page.evaluate(() => probe.out), cam: () => page.evaluate(() => ({ ...cam })) };
}

const files = []; const dir = mkdtempSync(join(tmpdir(), 'probe-'));
try {
  const a = await open({}); await a.press('connect'); await a.press('read'); let o = await a.out();
  assert.deepEqual(o.camera, { modelId: 57, modelName: 'HERO10 Black', firmware: 'H21.01.01.62.00' });
  assert.equal(o.read['all statuses'].values[54], 2 ** 24);
  assert.equal(o.read['all statuses'].values[97], 65536); assert.equal(o.read.usedStatuses[82].value, null); assert.deepEqual(o.presets[0].presets.map((p) => p.id), [0, 1]); assert.equal(o.presets[0].group, 1000);
  assert.ok((await a.cam()).writes.every(([c, m]) => c === '0076' || c === '0091' || c === '0074' || [0x3c, 0x51, 0x0e, 0x10].includes(m[0])), 'reading must not change the camera');
  await a.press('control'); o = await a.out(); const got = (n) => o.commands.find((c) => c.name === n);
  assert.equal(got('hilight, not recording').result, 'error'); assert.equal(got('hilight, recording').result, 'ok'); assert.equal(got('preset 0xa0000').result, 'error'); assert.equal(got('preset 0x1').active, true); assert.equal(got('preset 0x1').offered, true); assert.ok(got('shutter on').effectMs !== null);
  let cam = await a.cam(); assert.equal(cam.encoding, 0, 'left recording'); assert.equal(cam.preset, 65536, 'preset not restored'); assert.equal(cam.ap, 0);
  await a.press('rules'); o = await a.out(); const rec = o.rules.recording;
  assert.equal(o.read.usedSettings[145].value, 7); assert.equal(o.read.usedSettings[118].value, null); assert.equal(o.rules['stop while not recording'].result, 'ok');
  assert.ok(rec.encodingOnMs < 500 && rec.encodingOffMs < 500 && rec.firstSecondMs >= 900 && rec.durationPushes >= 5, JSON.stringify(rec)); assert.equal(o.rules['still off after a repeated stop'], true);
  assert.equal(o.rules.photo.result, 'ok'); assert.ok(rec.timeline.some(([, id, v]) => id === 10 && v === 1));
  assert.equal(o.rules['stop soon after start'].length, 9); assert.ok(o.rules['stop soon after start'].every((x) => x.stopped && x.sentAfterMs >= x.gap && x.sentAfterMs < x.gap + 150));
  cam = await a.cam(); assert.equal(cam.encoding, 0); assert.equal(cam.preset, 65536);
  await a.page.fill('#rounds', '2'); await a.press('reconnect'); await a.page.check('#recording'); await a.press('reconnect'); o = await a.out(); assert.deepEqual(o.reconnect.map((r) => [r.recording, r.ok, r.stillRecording]), [[false, true, 0], [false, true, 0], [true, true, 1], [true, true, 1]]); assert.equal((await a.cam()).encoding, 0);
  await a.page.fill('#asleep', '1'); await a.page.evaluate(() => { document.getElementById('asleep').min = 0; }); await a.press('sleep'); o = await a.out(); assert.equal(o.sleep[0].wokeOk, true); assert.equal(o.sleep[0].tries.length, 1);
  const json = JSON.stringify(o); const hexOf = (s) => [...Buffer.from(s)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
  for (const s of ['SecretWifi', 'HomeNet', 'C3461325601234', 'd43260aabbcc', 'Bobs cam', 'Mine']) assert.ok(!json.includes(s) && !json.includes(hexOf(s)), `leaks ${s}`);
  assert.deepEqual(a.errors, []); files.push(join(dir, 'a.json')); writeFileSync(files[0], json);

  const c = await open({ drowsy: true, photoMs: 6000 }); await c.press('connect'); await c.page.fill('#asleep', '1'); await c.page.evaluate(() => { document.getElementById('asleep').min = 0; }); await c.press('sleep'); o = await c.out();
  assert.equal(o.sleep[0].wokeOk, true); assert.deepEqual(o.sleep[0].tries.map((t) => t.ok), [false, true]); assert.ok(o.sleep[0].tries.every((t) => t.ms >= 0) && o.sleep[0].wakeMs >= 2000);
  await c.press('photo'); o = await c.out(); assert.ok(o.rules.photo.doneMs >= 5900 && o.rules.photo.doneMs < 7500, JSON.stringify(o.rules.photo)); assert.equal((await c.cam()).preset, 65536);
  await c.page.evaluate(() => { document.getElementById('watch').min = 0; }); await c.page.fill('#watch', '3'); await c.page.click('#presets'); await c.page.waitForFunction(() => cam.tellPresets);
  await c.page.evaluate(async () => { cam.extra = true; cam.tellPresets(); await new Promise((r) => setTimeout(r, 1000)); cam.extra = false; cam.tellPresets(); }); await c.page.waitForFunction(() => !probe.isBusy()); o = await c.out();
  assert.deepEqual(o.presetPushes.before, [{ group: 1000, ids: [0, 1] }]); assert.deepEqual(o.presetPushes.pushes.map((p) => p.groups), [[{ group: 1000, ids: [0, 1, 9] }], [{ group: 1000, ids: [0, 1] }]]); assert.deepEqual(o.presetPushes.after, [{ group: 1000, ids: [0, 1] }]); assert.deepEqual([o.presetPushes.answerFields, o.presetPushes.pushes[0].fields], [[1, 2, 3, 10], [1, 2, 3, 10]]);
  assert.equal(await c.page.evaluate(() => cam.tellPresets), null); assert.ok(!JSON.stringify(o).includes('Mine') && !JSON.stringify(o).includes('4d 69 6e 65')); assert.deepEqual(c.errors, []);
  o.camera.modelName = 'HERO9 Black'; const slow = JSON.stringify(o);

  const b = await open({ stubborn: true }); await b.page.selectOption('#pairing', 'once'); await b.press('connect'); await b.page.fill('#rounds', '3'); await b.press('reconnect'); o = await b.out();
  assert.deepEqual(o.reconnect.map((r) => [r.ok, r.attempts, r.pairing]), [[false, 3, 'once']]); assert.equal(await b.page.isEnabled('#connect'), true);
  o.camera.modelName = 'HERO12 Black'; files.push(join(dir, 'b.json')); writeFileSync(files[1], JSON.stringify(o)); files.push(join(dir, 'c.json')); writeFileSync(files[2], slow);
  const md = execFileSync('node', [fileURLToPath(new URL('compare.mjs', import.meta.url)), ...files], { encoding: 'utf8' }); console.log(md);
  for (const line of ['狀態：長度不符 | 56（2，規格 1）', '狀態：值不在規格內 | 65=9', '狀態：規格沒寫 | 200', '設定：規格沒寫 | 145', '回覆格式錯誤 | 0', '待機／錄影中 | 1／1']) assert.ok(md.includes(line), line);
  assert.match(md, /再連線 \|[^|]*\| 未測 \| ✓ 1 秒後，第 2 次才連上/); assert.match(md, /拍照後幾毫秒回報結束（10） \| \d+ \| 未測 \| [67]\d{3}/); assert.match(md, /新增、刪除模式時的通知 \| 未測 \| 未測 \| 2 次，都是整份/);
  assert.match(md, /待機，每次送配對完成 \| 2\/2/); assert.match(md, /待機，只送一次 \| 未測 \| 0\/1/);
  console.log('ALL PASSED');
} finally { await browser.close(); }
