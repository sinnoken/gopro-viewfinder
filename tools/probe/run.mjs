// Opens the probe in Chrome, picks the camera by itself and runs the tests.
//   node run.mjs --name 4582 --tests read,reconnect --rounds 5 --pairing always
// tests: read, control, rules, photo, button (somebody presses the camera's shutter), reconnect, reconnect-recording, sleep, presets (somebody adds and deletes a mode on the camera).
// A test named twice runs twice. Needs `npm ci` in web/ and Google Chrome.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const here = fileURLToPath(new URL('.', import.meta.url));
const { chromium } = createRequire(join(here, '../../web/package.json'))('@playwright/test');
const { values: o } = parseArgs({ options: {
  name: { type: 'string', default: 'GoPro' }, tests: { type: 'string', default: 'read' }, rounds: { type: 'string', default: '5' },
  pairing: { type: 'string', default: 'always' }, asleep: { type: 'string', default: '120' }, watch: { type: 'string', default: '120' }, out: { type: 'string', default: join(here, 'results') },
} });
const PRESS = { read: 'read', control: 'control', rules: 'rules', photo: 'photo', button: 'button', reconnect: 'reconnect', 'reconnect-recording': 'reconnect', sleep: 'sleep', presets: 'presets' };
const tests = o.tests.split(',').filter(Boolean);
const unknown = tests.find((t) => !(t in PRESS));
if (unknown) { console.error(`沒有這個測試：${unknown}。可用：${Object.keys(PRESS).join(', ')}`); process.exit(2); }

const context = await chromium.launchPersistentContext(join(tmpdir(), 'gopro-probe-profile'), {
  headless: false, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
});
let code = 1; let timer;
try {
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto(pathToFileURL(join(here, 'index.html')).href);
  let shown = 0;
  const log = async () => { const text = await page.locator('#log').innerText(); process.stdout.write(text.slice(shown)); shown = text.length; };
  timer = setInterval(() => log().catch(() => {}), 1000);

  // Chrome's own device list is answered here, so nobody has to click in it.
  const cdp = await context.newCDPSession(page);
  await cdp.send('DeviceAccess.enable');
  let want = true; let prompt = null; const seen = new Set();
  cdp.on('DeviceAccess.deviceRequestPrompted', ({ id, devices }) => {
    prompt = id; devices.forEach((d) => seen.add(d.name));
    const d = want && devices.find((x) => x.name.includes(o.name));
    if (d) { want = false; cdp.send('DeviceAccess.selectPrompt', { id, deviceId: d.id }).catch(() => {}); }
  });
  if (!await page.evaluate(() => Boolean(navigator.bluetooth))) throw new Error('這個 Chrome 沒有藍牙功能');
  await page.selectOption('#pairing', o.pairing);
  await page.click('#connect');
  for (let i = 0; i < 60 && want && await page.evaluate(() => probe.isBusy()); i += 1) await page.waitForTimeout(500);
  if (want) {
    if (prompt) await cdp.send('DeviceAccess.cancelPrompt', { id: prompt }).catch(() => {});
    await page.waitForTimeout(500); await log();
    throw new Error(`找不到名稱含「${o.name}」的相機。看到的：${[...seen].join('、') || '沒有'}`);
  }
  const idle = (ms) => page.waitForFunction(() => !probe.isBusy(), null, { timeout: ms });
  await idle(120_000); // time to accept the system's pairing window
  if (!await page.evaluate(() => Boolean(probe.out.camera))) { await log(); throw new Error('找到相機但連不上，看上面的紀錄'); }
  code = 0;
  for (const t of tests) {
    if (!await page.isEnabled(`#${PRESS[t]}`)) { console.log(`\n${t}：相機已斷線，略過`); code = 1; continue; }
    await page.fill('#rounds', o.rounds); await page.fill('#asleep', o.asleep); await page.fill('#watch', o.watch); await page.setChecked('#recording', t === 'reconnect-recording');
    await page.click(`#${PRESS[t]}`); await idle(30 * 60_000);
  }
  clearInterval(timer); await log();
  const out = await page.evaluate(() => probe.out);
  out.host = `${process.platform} ${process.arch}`;
  mkdirSync(o.out, { recursive: true });
  const file = join(o.out, `${out.camera.modelName.replace(/\W+/g, '')}-${out.camera.firmware}-${process.platform}-${out.startedAt.slice(0, 19).replace(/\D/g, '')}.json`);
  writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`\n結果：${file}`);
  if (out.reconnect.length) console.log(`重連：${out.reconnect.filter((r) => r.ok).length} / ${out.reconnect.length} 成功`);
} catch (e) { console.error(`\n${e.message}`); code = 1; } finally { clearInterval(timer); await context.close(); }
process.exit(code);
