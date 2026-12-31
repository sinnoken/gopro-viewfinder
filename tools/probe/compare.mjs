// node compare.mjs results/*.json > protocol-matrix.md
import { readFileSync } from 'node:fs';

const runs = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')));
if (!runs.length) { console.error('用法：node compare.mjs 結果.json …'); process.exit(1); }
// Several files of one camera and firmware make one column; for a value found twice the later file wins.
const cams = new Map();
for (const r of runs) {
  const name = `${r.camera.modelName} ${r.camera.firmware}`;
  const c = cams.get(name) ?? { read: {}, commands: new Map(), presets: null, reconnect: [], sleep: [], connects: [] };
  Object.assign(c.read, r.read); r.commands.forEach((x) => c.commands.set(x.name, x));
  c.presets = r.presets ?? c.presets; c.reconnect.push(...r.reconnect); c.sleep.push(...r.sleep); c.connects.push(...r.connects);
  cams.set(name, c);
}
const names = [...cams.keys()], list = [...cams.values()];
const table = (title, first, rows, cell) => {
  if (!rows.length) return;
  console.log(`\n## ${title}\n\n| ${first} | ${names.join(' | ')} |\n|${'---|'.repeat(names.length + 1)}`);
  for (const [key, label] of rows) {
    const cells = list.map((c) => cell(c, key) ?? '未測');
    console.log(`| ${label ?? key} | ${cells.join(' | ')} |${new Set(cells.filter((x) => x !== '未測')).size > 1 ? ' ⚠' : ''}`);
  }
};
const union = (f) => [...new Set(list.flatMap(f))];
const word = (r) => ({ ok: '✓', error: '✕ 拒絕', 'invalid parameter': '✕ 參數無效', 'no answer': '✕ 沒回應', 'no channel': '✕ 沒有通道' })[r] ?? r;
const effect = (x) => (x.effectMs === null ? '，沒生效' : x.active === false && x.result === 'ok' ? '，沒切過去' : '');

console.log('# GoPro 協議對照表\n\n由 `tools/probe` 的量測結果產生，不要手改。行尾的 ⚠ 表示各台不同。');
table('查詢', '項目', union((c) => Object.keys(c.read).filter((k) => k !== 'usedStatuses')).map((k) => [k]), (c, k) => c.read[k] && word(c.read[k].result));
table('用到的狀態', '狀態', union((c) => Object.keys(c.read.usedStatuses ?? {})).map((id) => [id, `${id} ${list.find((c) => c.read.usedStatuses?.[id]).read.usedStatuses[id].name}`]),
  (c, id) => { const s = c.read.usedStatuses?.[id]; return s && (s.value === null ? '✕ 沒有' : s.inFullList ? '✓' : '✓ 只有單獨問才有'); });
table('指令', '指令', union((c) => [...c.commands.keys()].filter((k) => !k.startsWith('preset 0x'))).map((k) => [k]), (c, k) => { const x = c.commands.get(k); return x && word(x.result) + effect(x); });
table('模式', 'id', union((c) => [...c.commands.keys()].filter((k) => k.startsWith('preset 0x'))).map((k) => [k, k.slice(7)]), (c, k) => { const x = c.commands.get(k); return x && `${word(x.result)}${effect(x)}${x.offered ? '，相機有列出' : ''}`; });
const modes = [['idle always', '待機，每次送配對完成'], ['idle once', '待機，只送一次'], ['idle never', '待機，不送'], ['rec always', '錄影中，每次送'], ['rec once', '錄影中，只送一次'], ['rec never', '錄影中，不送']];
table('斷線後重連', '做法', list.some((c) => c.reconnect.length) ? modes : [], (c, k) => {
  const [kind, pairing] = k.split(' '); const r = c.reconnect.filter((x) => x.pairing === pairing && x.recording === (kind === 'rec'));
  if (!r.length) return null;
  const ok = r.filter((x) => x.ok).map((x) => x.ms).sort((a, b) => a - b);
  return `${ok.length}/${r.length}${ok.length ? `，中位 ${(ok[ok.length >> 1] / 1000).toFixed(1)} 秒` : ''}`;
});
table('休眠後喚醒', '項目', list.some((c) => c.sleep.length) ? [['wake', '再連線']] : [], (c) => c.sleep.map((s) => `${s.wokeOk ? '✓' : '✕'} ${s.seconds} 秒後，${(s.wakeMs / 1000).toFixed(1)} 秒`).join('；') || null);
