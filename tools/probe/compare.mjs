// node compare.mjs results/*.json > protocol-matrix.md
import { readFileSync } from 'node:fs';

const spec = JSON.parse(readFileSync(new URL('spec.json', import.meta.url), 'utf8'));
const runs = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')));
if (!runs.length) { console.error('用法：node compare.mjs 結果.json …'); process.exit(1); }
// Several files of one camera and firmware make one column; for a value found twice the later file wins.
const cams = new Map();
for (const r of runs) {
  const name = `${r.camera.modelName} ${r.camera.firmware}`;
  const c = cams.get(name) ?? { read: {}, commands: new Map(), presets: null, reconnect: [], sleep: [], connects: [], rules: {}, presetPushes: null, messages: [] };
  Object.assign(c.read, r.read); Object.assign(c.rules, r.rules); r.commands.forEach((x) => c.commands.set(x.name, x));
  c.presets = r.presets ?? c.presets; c.presetPushes = r.presetPushes ?? c.presetPushes; c.reconnect.push(...r.reconnect); c.sleep.push(...r.sleep); c.connects.push(...r.connects); c.messages.push(...r.messages);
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
// Every answer the camera gave, held against GoPro's own specification (spec.json)
const KIND = { 0x13: 'statuses', 0x53: 'statuses', 0x93: 'statuses', 0x12: 'settings', 0x52: 'settings', 0x92: 'settings', 0x32: 'settings' };
function conformity(c) {
  const r = { codes: new Set(), broken: 0, statuses: { ok: new Set(), size: new Set(), value: new Set(), extra: new Set() }, settings: { ok: new Set(), size: new Set(), value: new Set(), extra: new Set() } };
  for (const { dir, channel, hex } of c.messages) {
    if (dir !== 'in' || channel === 'manage' || hex.startsWith('f5')) continue; // those two are protobuf
    const m = hex.split(' ').map((x) => parseInt(x, 16));
    if (!(m[1] <= 2)) r.codes.add(`0x${m[0].toString(16)}→${m[1]}`);
    const kind = channel === 'query' && m[1] === 0 && KIND[m[0]]; if (!kind) continue;
    for (let i = 2; i < m.length;) {
      const id = m[i], len = m[i + 1], v = m.slice(i + 2, i + 2 + len); i += 2 + len;
      if (len === undefined || v.length !== len) { r.broken += 1; break; }
      if (!len) continue; // the camera has no such value
      const s = spec[kind][id], n = v.reduce((a, b) => a * 256 + b, 0);
      if (!s) r[kind].extra.add(id); else if (s.size && s.size !== len) r[kind].size.add(`${id}（${len}，規格 ${s.size}）`); else if (s.values && !s.values.includes(n)) r[kind].value.add(`${id}=${n}`); else r[kind].ok.add(id);
    }
  }
  return r;
}
const checked = new Map(list.map((c) => [c, conformity(c)]));
const found = (set) => ([...set].join('、') || '無');
const SPEC = { '回覆格式錯誤': (r) => String(r.broken), '規格外的結果代碼': (r) => found(r.codes) };
for (const [kind, label] of [['statuses', '狀態'], ['settings', '設定']]) Object.assign(SPEC, {
  [`${label}：符合規格的個數`]: (r) => String(r[kind].ok.size), [`${label}：長度不符`]: (r) => found(r[kind].size), [`${label}：值不在規格內`]: (r) => found(r[kind].value), [`${label}：規格沒寫`]: (r) => found(r[kind].extra) });
table(`與規格比對（${spec.source}）`, '項目', Object.keys(SPEC).map((k) => [k]), (c, k) => c.messages.length ? SPEC[k](checked.get(c)) : null);
table('查詢', '項目', union((c) => Object.keys(c.read).filter((k) => !k.startsWith('used'))).map((k) => [k]), (c, k) => c.read[k] && word(c.read[k].result));
table('用到的狀態', '狀態', union((c) => Object.keys(c.read.usedStatuses ?? {})).map((id) => [id, `${id} ${list.find((c) => c.read.usedStatuses?.[id]).read.usedStatuses[id].name}`]),
  (c, id) => { const s = c.read.usedStatuses?.[id]; return s && (s.value === null ? '✕ 沒有' : s.inFullList ? '✓' : '✓ 只有單獨問才有'); });
table('用到的設定', '設定', union((c) => Object.keys(c.read.usedSettings ?? {})).map((id) => [id, `${id} ${list.find((c) => c.read.usedSettings?.[id]).read.usedSettings[id].name}`]),
  (c, id) => { const s = c.read.usedSettings?.[id]; return s && (s.value === null ? '✕ 沒有' : s.inRegistration ? '✓' : '✓ 但不會推送'); });
const rec = (k) => (c) => c.rules.recording && (c.rules.recording[k] === null ? '沒有' : typeof c.rules.recording[k] === 'number' ? String(c.rules.recording[k]) : word(c.rules.recording[k]));
const RULES = {
  '重複送「配對完成」': (c) => c.rules['repeated pairing complete'] && `${word(c.rules['repeated pairing complete'].result)}，狀態 ${c.rules['repeated pairing complete'].state}`,
  '沒在錄影時送停止': (c) => c.rules['stop while not recording'] && word(c.rules['stop while not recording'].result),
  '錄影中再送開拍': (c) => c.rules['start again while recording'] && word(c.rules['start again while recording'].result),
  '開拍後幾毫秒回報錄影（10）': rec('encodingOnMs'), '開拍後幾毫秒開始計秒（13）': rec('firstSecondMs'), '錄 5 秒收到幾次計秒': rec('durationPushes'),
  '停止後幾毫秒回報結束（10）': rec('encodingOffMs'), '停止後幾毫秒計秒歸零（13）': rec('durationZeroMs'), '還在存檔時再送停止': rec('stopAgain'),
  '重複停止後沒有又開始錄': (c) => ({ true: '✓', false: '✕ 又在錄' })[c.rules['still off after a repeated stop']],
  ...Object.fromEntries([200, 500, 900].map((ms) => [`開拍後約 ${ms} 毫秒就停`, (c) => { const s = c.rules['stop soon after start']?.filter((x) => x.gap === ms); return s?.length && `${s.filter((x) => x.stopped).length}/${s.length} 停下（實際 ${s.map((x) => x.sentAfterMs).join('、')}）`; }])),
  '可以預覽（55）：待機／錄影中': (c) => { const p = c.rules['preview available']; return p && [p.idle, p.recording].map((v) => v ?? '沒有').join('／'); },
  '開拍後先回報過「沒在錄」': (c) => { const t = c.rules.recording?.timeline; return t && (t.some(([, id, v], i) => id === 10 && v === 0 && t.slice(i).some(([, d, w]) => d === 10 && w === 1)) ? '會' : '不會'); },
  '拍照時看得到狀態 10': (c) => { const p = c.rules.photo; if (!p) return null; const on = p.timeline.find(([, id, v]) => id === 10 && v === 1), off = on && p.timeline.find(([ms, id, v]) => id === 10 && v === 0 && ms >= on[0]); return on ? `✓ 閃 ${off ? off[0] - on[0] : '?'} 毫秒` : '✕ 看不到'; },
  '拍照後幾毫秒回報結束（10）': (c) => { const p = c.rules.photo; return p && 'doneMs' in p ? (p.doneMs === null ? '沒有等到' : String(p.doneMs)) : null; },
  '在機身按快門會主動通知': (c) => { const b = c.rules['shutter button on the camera']; return b && ([1, 0].every((v) => b.timeline.some(([, id, x]) => id === 10 && x === v)) ? '✓' : '✕ 沒有'); },
  '新增、刪除模式時的通知': (c) => {
    const p = c.presetPushes; if (!p) return null; if (!p.pushes.length) return '沒有通知';
    const whole = p.pushes.filter((x) => p.before.every((g) => x.groups.some((h) => h.group === g.group))).length;
    return `${p.pushes.length} 次，${whole === p.pushes.length ? '都是整份' : whole ? `${whole} 次是整份` : '都只有一部分'}`;
  },
  '換模式時推送設定幾次': (c) => c.rules['settings pushed on a mode change']?.toString(),
};
table('共用規則', '規則', list.some((c) => Object.keys(c.rules).length) ? Object.keys(RULES).map((k) => [k]) : [], (c, k) => RULES[k](c));
table('指令', '指令', union((c) => [...c.commands.keys()].filter((k) => !k.startsWith('preset 0x'))).map((k) => [k]), (c, k) => { const x = c.commands.get(k); return x && word(x.result) + effect(x); });
table('模式', 'id', union((c) => [...c.commands.keys()].filter((k) => k.startsWith('preset 0x'))).map((k) => [k, k.slice(7)]), (c, k) => { const x = c.commands.get(k); return x && `${word(x.result)}${effect(x)}${x.offered ? '，相機有列出' : ''}`; });
const modes = [['idle always', '待機，每次送配對完成'], ['idle once', '待機，只送一次'], ['idle never', '待機，不送'], ['rec always', '錄影中，每次送'], ['rec once', '錄影中，只送一次'], ['rec never', '錄影中，不送']];
table('斷線後重連', '做法', list.some((c) => c.reconnect.length) ? modes : [], (c, k) => {
  const [kind, pairing] = k.split(' '); const r = c.reconnect.filter((x) => x.pairing === pairing && x.recording === (kind === 'rec'));
  if (!r.length) return null;
  const ok = r.filter((x) => x.ok).map((x) => x.ms).sort((a, b) => a - b);
  return `${ok.length}/${r.length}${ok.length ? `，中位 ${(ok[ok.length >> 1] / 1000).toFixed(1)} 秒` : ''}`;
});
table('休眠後喚醒', '項目', list.some((c) => c.sleep.length) ? [['wake', '再連線']] : [], (c) => c.sleep.map((s) => `${s.wokeOk ? '✓' : '✕'} ${s.seconds} 秒後，${s.tries?.length > 1 ? (s.wokeOk ? `第 ${s.tries.length} 次才連上，共 ` : `試 ${s.tries.length} 次，共 `) : ''}${(s.wakeMs / 1000).toFixed(1)} 秒`).join('；') || null);
