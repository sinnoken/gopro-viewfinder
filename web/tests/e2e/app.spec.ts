import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installFakeBluetooth } from './fake-bluetooth';

async function openDemo(page: Page, query = ''): Promise<void> {
  await page.goto(`./?demo=1${query}`);
  await expect(page.getByTestId('demo-badge')).toBeVisible();
}

async function waitReady(page: Page, count: number): Promise<void> {
  await expect(page.locator('[data-phase="ready"]')).toHaveCount(count, { timeout: 10_000 });
}

const strip = (page: Page, letter: string) => page.getByTestId(`camera-${letter}`);
const expand = (page: Page, letter: string) => strip(page, letter).locator('button.head').click();
const result = (page: Page) => page.getByTestId('group-result');

async function openLog(page: Page) {
  const button = page.getByTestId('open-log');
  if (await button.isVisible()) {
    await button.click();
    return page.getByRole('dialog');
  }
  return page.locator('.side-log');
}

test.describe('demo with simulated cameras', () => {
  test('is labelled as a demo and connects four cameras, in Traditional Chinese', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant-TW');
    await expect(page.getByText('示範模式：畫面上都是模擬相機')).toBeVisible();
    await expect(page.getByTestId('fleet-count')).toHaveText('4/4 台已連線');
    await expect(strip(page, 'A')).toContainText('車頭');
    await expect(strip(page, 'A')).toContainText('HERO12 Black');
    await expect(strip(page, 'A').getByTestId('preset')).toHaveText('影片');
    await expect(strip(page, 'B')).toContainText('電量低 12%');
    await expect(strip(page, 'C')).toContainText('過熱');
    await expect(strip(page, 'D').getByTestId('preset')).toHaveText('滑雪'); // the name that the user gave it
  });

  test('record all and stop all are separate controls and report per-camera results', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expect(page.getByTestId('record-all')).toHaveText(/全部開拍/);
    await expect(page.getByTestId('stop-all')).toHaveText(/全部停止/);
    await expect(page.getByText('不是影格同步')).toBeVisible();

    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    await expect(result(page)).toContainText('已開拍');
    for (const letter of ['A', 'B', 'C', 'D']) await expect(strip(page, letter).getByTestId('state')).toContainText(/\d\d:\d\d/);
    await expect(strip(page, 'A').getByTestId('state')).toContainText('00:02', { timeout: 6_000 });

    await page.getByTestId('stop-all').click();
    await expect(result(page)).toContainText('已停止', { timeout: 8_000 });
    await expect(result(page)).toContainText('4/4');
    await expect(strip(page, 'A').getByTestId('state')).toHaveText('待機');
  });

  test('names the cameras that failed: refused and timed out', async ({ page }) => {
    await openDemo(page, '&scenario=faults');
    await waitReady(page, 4);
    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('2/4', { timeout: 8_000 });
    await expect(result(page)).toContainText('已開拍');
    await expect(result(page)).toContainText('GoPro 1159 相機拒絕（代碼 1）');
    await expect(result(page)).toContainText('GoPro 0942 逾時沒有回應');
    await expect(strip(page, 'C').getByTestId('state')).toHaveText('待機');
    const log = await openLog(page);
    await expect(log.getByTestId('log-entry').filter({ hasText: '開拍：逾時沒有回應' })).toHaveCount(1);
  });

  test('a camera that drops out stays listed, retries, can be retried by hand, and counts as failed', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expand(page, 'D');
    await page.getByTestId('demo-dropout').click();
    await expect(strip(page, 'D')).toHaveAttribute('data-phase', 'reconnecting');
    await expect(strip(page, 'D')).toContainText(/已斷線，(\d+ 秒後重試|重新連線中)（第 \d+ 次）/);
    await expect(strip(page, 'D').getByRole('button', { name: '立即重試' })).toBeVisible();
    // It was connected before: no advice about pairing while it is still being tried.
    await expect(strip(page, 'D')).toContainText('第 2 次', { timeout: 8_000 });
    await expect(strip(page, 'D').getByTestId('help')).toHaveCount(0);
    await expect(page.getByTestId('fleet-count')).toHaveText('3/4 台已連線');

    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('3/4', { timeout: 8_000 });
    await expect(result(page)).toContainText('GoPro 0942 未連線');

    // Then plain guidance; the raw browser error is secondary detail in the log.
    await strip(page, 'D').getByRole('button', { name: '停止連線' }).click();
    await expect(strip(page, 'D').getByTestId('help')).toContainText('請確認相機已開機並靠近一點');
    await expect(strip(page, 'D').getByTestId('help')).not.toContainText('NetworkError');

    await page.getByTestId('demo-dropout').click(); // restore signal; this also retries now
    await expect(strip(page, 'D')).toHaveAttribute('data-phase', 'ready', { timeout: 10_000 });
    await expect(page.getByTestId('fleet-count')).toHaveText('4/4 台已連線');
  });

  test('stop all works while another group command is still waiting for an answer', async ({ page }) => {
    await openDemo(page, '&scenario=faults'); // D never answers the shutter
    await waitReady(page, 4);
    await page.getByTestId('record-all').click();
    await expect(page.getByTestId('record-all')).toBeDisabled();
    await expect(page.getByTestId('stop-all')).toBeEnabled();
    await expect(strip(page, 'A').getByTestId('state')).toContainText(/\d\d:\d\d/);
    await page.getByTestId('stop-all').click();
    // A and B stop without waiting for D's record command to time out (3 s).
    await expect(strip(page, 'A').getByTestId('state')).toHaveText('待機', { timeout: 1_500 });
    await expect(strip(page, 'B').getByTestId('state')).toHaveText('待機', { timeout: 1_500 });
    await expect(result(page)).toContainText('已停止', { timeout: 8_000 });
  });

  test('a camera lost while recording says so, and the stop follows when it is back', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    const d = strip(page, 'D');
    await expand(page, 'D');
    await page.getByTestId('demo-dropout').click();
    await expect(d.getByTestId('may-record')).toContainText('這台可能仍在錄影');
    await expect(d.getByRole('button', { name: '取消補送停止' })).toHaveCount(0);

    await page.getByTestId('stop-all').click();
    await expect(result(page)).toContainText('3/4', { timeout: 8_000 });
    await expect(result(page)).toContainText('GoPro 0942 未連線，重新連上後補送停止');
    await expect(d.getByTestId('may-record')).toContainText('若仍在錄影會自動停止');
    await d.getByRole('button', { name: '取消補送停止' }).click();
    await expect(d.getByTestId('may-record')).not.toContainText('自動停止');
    await d.getByRole('button', { name: '停止', exact: true }).click(); // ask again, on this camera alone
    await expect(d.getByTestId('may-record')).toContainText('自動停止');

    await page.getByTestId('demo-dropout').click();
    await expect(d).toHaveAttribute('data-phase', 'ready', { timeout: 10_000 });
    await expect(d.getByTestId('state')).toHaveText('待機');
    const log = await openLog(page);
    await expect(log.getByTestId('log-entry').filter({ hasText: '已補送停止' })).toHaveCount(1);
  });

  test('every card has the same height, whatever its status', async ({ page }) => {
    await openDemo(page); // B: low battery, C: overheating, D: charging
    await waitReady(page, 4);
    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    const heights = await page.locator('article.strip').evaluateAll((cards) => cards.map((c) => c.getBoundingClientRect().height));
    expect(new Set(heights.map(Math.round)).size).toBe(1);
  });

  test('a camera on USB power without a battery is not shown as low', async ({ page }) => {
    await openDemo(page, '&scenario=usb'); // A says that it has no battery; B only reports 0%
    await waitReady(page, 2);
    for (const id of ['A', 'B']) {
      await expect(strip(page, id)).toContainText('無電池');
      await expect(strip(page, id)).not.toContainText('0%');
      await expect(strip(page, id)).not.toContainText('電量低');
    }
  });

  test('the card shows what the camera is set to, and nothing in a photo mode', async ({ page }) => {
    await openDemo(page); // A: video; C: photo
    await waitReady(page, 4);
    const all = await page.evaluate(() => [...document.querySelectorAll('[data-testid=readout]')].map((e) => [...e.querySelectorAll('dd')].map((d) => d.textContent)));
    expect(all[0]).toEqual(['1/50', '100–1600', '0', '廣角', '50', '4K', '6500K', '2時34分']);
    expect(all[1]![2]).toBe('−0.5');
  });

  test('a few log entries sit together at the top of a tall panel', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 992 });
    await openDemo(page, '&scenario=usb');
    await waitReady(page, 2);
    const last = (await page.locator('.side-log').getByTestId('log-entry').last().boundingBox())!;
    expect(last.height).toBeLessThan(80);
  });

  test('time left on the card is shown, and warns below ten minutes', async ({ page }) => {
    await openDemo(page, '&scenario=stuck'); // A: 9240 s left; B: 9 min left
    await waitReady(page, 2);
    await expect(strip(page, 'B').getByTestId('time-left')).toHaveText('可錄9分');
    await expect(strip(page, 'B').getByTestId('time-left')).toHaveClass(/low/);
    await expect(strip(page, 'A').getByTestId('time-left')).toHaveText('可錄2時34分');
    await expect(strip(page, 'A').getByTestId('time-left')).not.toHaveClass(/low/);
  });

  test('nothing in the header overlaps on a narrow phone, whatever font it has', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openDemo(page);
    const badge = (await page.getByTestId('demo-badge').boundingBox())!;
    const tools = (await page.getByTestId('wake').boundingBox())!;
    expect(badge.x + badge.width).toBeLessThanOrEqual(tools.x);
  });

  test('a stop that goes unconfirmed on a live link can be cancelled', async ({ page }) => {
    await openDemo(page, '&scenario=stuck'); // B records and never answers the shutter
    await waitReady(page, 2);
    const b = strip(page, 'B');
    await expand(page, 'B');
    await b.getByRole('button', { name: '停止', exact: true }).click();
    await expect(b.getByTestId('stop-pending')).toContainText('停止尚未確認', { timeout: 6_000 });
    await b.getByRole('button', { name: '取消補送停止' }).click();
    await expect(b.getByTestId('stop-pending')).toHaveCount(0);
  });

  test('automatic reconnecting can be stopped, so a switched-off camera is left alone', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expand(page, 'D');
    await page.getByTestId('demo-dropout').click();
    await strip(page, 'D').getByRole('button', { name: '停止連線' }).click();
    await expect(strip(page, 'D')).toHaveAttribute('data-phase', 'disconnected');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(1_500);
    await expect(strip(page, 'D')).toHaveAttribute('data-phase', 'disconnected');
  });

  test('sleep all asks first; cancelling sends nothing', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await page.getByRole('button', { name: '休眠' }).last().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('讓全部 4 台相機休眠？');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(dialog).toBeHidden();
    await waitReady(page, 4);

    await page.getByRole('button', { name: '休眠' }).last().click();
    await page.getByTestId('confirm-sleep').click();
    await expect(page.locator('[data-phase="sleeping"]')).toHaveCount(4, { timeout: 8_000 });
    await expect(result(page)).toContainText('4/4');
    await expect(strip(page, 'A').getByRole('button', { name: '喚醒並連線' })).toBeVisible();
    await expect(page.getByTestId('record-all')).toBeDisabled();
  });

  test('putting one camera to sleep asks only while it records', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expand(page, 'A');
    const a = strip(page, 'A');
    await a.getByRole('button', { name: '開拍' }).click();
    await expect(a.getByTestId('state')).toContainText('錄影中');
    await a.getByRole('button', { name: '休眠' }).click();
    await expect(page.getByRole('dialog')).toContainText('A 機正在錄影，仍要休眠？');
    await page.getByTestId('confirm-sleep').click();
    await expect(a).toHaveAttribute('data-phase', 'sleeping');

    await expand(page, 'B');
    await strip(page, 'B').getByRole('button', { name: '休眠' }).click();
    await expect(strip(page, 'B')).toHaveAttribute('data-phase', 'sleeping');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('single camera: locate, mode change and its own result', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expand(page, 'A');
    const a = strip(page, 'A');
    await a.getByRole('button', { name: '鳴叫', exact: true }).click();
    await expect(a).toContainText('鳴叫中');
    await expect(a.getByTestId('last-result')).toContainText('開始鳴叫：成功');
    await a.getByRole('button', { name: '停止鳴叫' }).click();
    await expect(a).not.toContainText('鳴叫中');

    await a.getByRole('button', { name: '模式' }).click();
    await expect(page.getByRole('dialog')).toContainText('A 機切換模式');
    // What a HERO12 lists, and nothing else
    await expect(page.getByRole('dialog').getByRole('button', { name: '星軌' })).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: '電影' })).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: '夜間縮時' }).click();
    await expect(a.getByTestId('preset')).toHaveText('夜間縮時');
    await expect(strip(page, 'B').getByTestId('preset')).toHaveText('電影'); // only A changed

    // HiLight outside a recording is refused by the simulated camera: shown as a failure, not as "sent".
    await a.getByRole('button', { name: '標記' }).click();
    await expect(a.getByTestId('last-result')).toContainText('標記：相機拒絕（代碼 1）');
  });

  test('all cameras: preset group, Wi-Fi on and off', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await page.getByRole('button', { name: '模式', exact: true }).click();
    // Only what all four have
    await expect(page.getByRole('dialog').getByRole('button', { name: '標準' })).toBeVisible();
    for (const name of ['星軌', '滑雪', '電影']) await expect(page.getByRole('dialog').getByRole('button', { name })).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: '相片', exact: true }).first().click();
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    await expect(result(page)).toContainText('已切換模式');
    for (const letter of ['A', 'B', 'C', 'D']) await expect(strip(page, letter).getByTestId('preset')).toHaveText('相片');

    await page.getByRole('button', { name: 'Wi-Fi 開' }).last().click();
    await expect(result(page)).toContainText('已開 Wi-Fi', { timeout: 8_000 });
    await expect(page.getByText('Wi-Fi 已開')).toHaveCount(4);
    await page.getByRole('button', { name: 'Wi-Fi 關' }).last().click();
    await expect(result(page)).toContainText('已關 Wi-Fi', { timeout: 8_000 });
    await expect(page.getByText('Wi-Fi 已開')).toHaveCount(0);
  });

  test('adds cameras from the chooser, including one that cannot report its mode', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await page.getByTestId('add-camera').click();
    await expect(strip(page, 'E')).toHaveAttribute('data-phase', 'ready', { timeout: 10_000 });
    await expect(strip(page, 'E')).toContainText('HERO5 Black');
    await expect(strip(page, 'E')).toContainText('低溫');
    await expect(strip(page, 'E').getByTestId('preset')).toHaveCount(0);
    await expand(page, 'E');
    await expect(strip(page, 'E')).toContainText('此機型不回報模式');
  });

  test('empty state explains pairing', async ({ page }) => {
    await openDemo(page, '&scenario=empty');
    await expect(page.getByText('還沒有相機')).toBeVisible();
    await expect(page.getByText('偏好設定 → 連線')).toBeVisible();
    await expect(page.getByTestId('record-all')).toBeDisabled();
    await page.getByTestId('add-camera').click();
    await waitReady(page, 1);
  });

  test('event log has timestamps and can be cleared', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    const log = await openLog(page);
    await expect(log.getByTestId('log-entry')).toHaveCount(8);
    await expect(log.getByTestId('log-entry').first().locator('time')).toHaveText(/^\d\d:\d\d:\d\d$/);
    await expect(log.getByTestId('log-entry').filter({ hasText: '已連線（HERO12 Black）' })).toHaveCount(1);
    await log.getByRole('button', { name: '清除紀錄' }).click();
    await expect(log.getByTestId('log-entry')).toHaveCount(0);
    await expect(log).toContainText('目前沒有事件');
  });

  test('nicknames are rendered as text, never as markup', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expand(page, 'C');
    const c = strip(page, 'C');
    const hostile = '<img src onerror=__x=1>'; // within the 24-character nickname limit
    await c.getByLabel('暱稱').fill(hostile);
    await c.getByRole('button', { name: '儲存' }).click();
    await expect(c.locator('.name')).toHaveText(hostile);
    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    const log = await openLog(page);
    await expect(log.getByTestId('log-entry').filter({ hasText: hostile }).first()).toBeVisible();
    expect(await page.locator('img').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
  });

  test('switches to English and remembers it', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await page.getByTestId('lang').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('record-all')).toHaveText(/Record all/);
    await expect(page.getByTestId('fleet-count')).toHaveText('4/4 connected');
    await page.reload();
    await expect(page.getByTestId('record-all')).toHaveText(/Record all/);
    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('recording', { timeout: 8_000 });
  });

  test('is keyboard operable and every control is at least 44 px', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await page.getByTestId('record-all').focus();
    await page.keyboard.press('Enter');
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    await page.getByTestId('stop-all').focus();
    await page.keyboard.press('Space');
    await expect(result(page)).toContainText('已停止', { timeout: 8_000 });

    await strip(page, 'A').locator('button.head').focus();
    await page.keyboard.press('Enter');
    await expect(strip(page, 'A').locator('button.head')).toHaveAttribute('aria-expanded', 'true');

    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, a[href], input')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ text: (el.textContent ?? '').trim().slice(0, 20) || el.getAttribute('aria-label'), r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
        .map(({ text, r }) => `${text} ${Math.round(r.width)}x${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
  });

  test('every on/off pair of controls has an icon on both buttons', async ({ page }) => {
    await openDemo(page);
    await waitReady(page, 4);
    await expand(page, 'A');
    for (const name of ['Wi-Fi 開', 'Wi-Fi 關', '鳴叫', '標記', '休眠']) {
      for (const button of await page.getByRole('button', { name, exact: true }).all()) {
        await expect(button.locator('svg'), name).toHaveCount(1);
      }
    }
  });

  test('wake lock toggle reflects what the browser granted', async ({ page }) => {
    await openDemo(page);
    const wake = page.getByTestId('wake');
    await expect(wake).toHaveAttribute('aria-pressed', 'false');
    await wake.click();
    const granted = await page.evaluate(() => 'wakeLock' in navigator);
    // Headless Chrome may refuse the lock; either way the toggle must not claim more than it got.
    expect(granted).toBe(true);
    const held = await page.evaluate(() => navigator.wakeLock.request('screen').then(() => true, () => false));
    await expect(wake).toHaveAttribute('aria-pressed', String(held));
  });

  for (const lang of ['zh-TW', 'en']) {
    test(`fits its screen in ${lang}: nothing scrolls sideways, spills over or is cut off`, async ({ page }) => {
      await openDemo(page, `&lang=${lang}`);
      await waitReady(page, 4);
      // Camera C is hot already; let every other symbol show too.
      await page.locator('.deck .tools button:has-text("Wi-Fi")').first().click();
      await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
      for (const width of [320, 360, page.viewportSize()!.width]) {
        await page.setViewportSize({ width, height: 800 });
        const spilled = await page.evaluate(() => {
          const out: string[] = [];
          if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('page');
          for (const el of document.querySelectorAll<HTMLElement>('.meters > *, .readout dd, .tools .btn, .demo-band a, .record, .stop')) {
            if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') out.push(`${el.className} ${el.textContent!.trim()}`);
          }
          return out;
        });
        expect(spilled, `${width} px`).toEqual([]);
      }
    });
  }

  test('a phone on its side still shows cameras', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 360 });
    await openDemo(page);
    await waitReady(page, 4);
    const card = (await strip(page, 'A').boundingBox())!;
    const covered = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.side'), { x: card.x + 40, y: card.y + 20 });
    expect(covered).toBe(false);
  });
});

test.describe('without Web Bluetooth', () => {
  test('explains the problem and lists alternatives when the API is missing', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true }));
    await page.goto('./');
    const blocked = page.getByTestId('blocked');
    await expect(blocked).toHaveAttribute('data-reason', 'unsupported');
    await expect(blocked).toContainText('這個瀏覽器不能使用藍牙遙控');
    await expect(blocked).toContainText('Safari');
    await expect(blocked).toContainText('Firefox');
    await expect(blocked).toContainText('Android 手機或平板上的 Chrome、Edge');
    await expect(page.getByTestId('record-all')).toHaveCount(0);
    await blocked.getByRole('link', { name: '用模擬相機看示範' }).click();
    await expect(page.getByTestId('demo-badge')).toBeVisible();
  });

  test('explains an insecure context', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { get: () => false }));
    await page.goto('./');
    await expect(page.getByTestId('blocked')).toHaveAttribute('data-reason', 'insecure-context');
    await expect(page.getByTestId('blocked')).toContainText('HTTPS');
  });

  test('explains a missing or disabled adapter', async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'bluetooth', { value: { getAvailability: async () => false }, configurable: true }),
    );
    await page.goto('./');
    await expect(page.getByTestId('blocked')).toHaveAttribute('data-reason', 'no-adapter');
  });
});

test.describe('Web Bluetooth transport against a fake browser API (not a camera)', () => {
  test('requests the documented services, connects, controls and survives a disconnect', async ({ page }) => {
    await page.addInitScript(installFakeBluetooth);
    await page.goto('./');
    await expect(page.getByTestId('demo-badge')).toHaveCount(0);
    await page.getByTestId('add-camera').click();
    await waitReady(page, 1);
    await expect(strip(page, 'A')).toContainText('GoPro 9999');
    await expect(strip(page, 'A')).toContainText('HERO12 Black');
    await expect(strip(page, 'A')).toContainText('77%');
    await expect(strip(page, 'A').getByTestId('preset')).toHaveText('電影');

    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('1/1', { timeout: 8_000 });
    await expect(strip(page, 'A').getByTestId('state')).toContainText(/\d\d:\d\d/);

    const seen = await page.evaluate(() => (window as unknown as { __fakeBle: { requestOptions: unknown; characteristics: string[]; writes: { uuid: string; bytes: number[] }[] } }).__fakeBle);
    expect(seen.requestOptions).toEqual({
      filters: [{ services: [0xfea6] }],
      optionalServices: ['b5f90090-aa8d-11e3-9046-0002a5d5c51b'],
    });
    expect([...new Set(seen.characteristics)].sort()).toEqual(['72', '73', '74', '75', '76', '77', '91', '92'].map((n) => `b5f900${n}-aa8d-11e3-9046-0002a5d5c51b`));
    expect(seen.writes.find((w) => w.bytes[1] === 0x01)).toEqual({ uuid: 'b5f90072-aa8d-11e3-9046-0002a5d5c51b', bytes: [3, 1, 1, 1] });
    expect(seen.writes[0]!.uuid).toBe('b5f90091-aa8d-11e3-9046-0002a5d5c51b'); // pairing complete comes first
    expect(seen.writes[0]!.bytes.slice(0, 5)).toEqual([14, 0x03, 0x01, 0x08, 0x00]);
    expect(seen.writes[1]).toEqual({ uuid: 'b5f90072-aa8d-11e3-9046-0002a5d5c51b', bytes: [1, 0x3c] });

    await page.evaluate(() => (window as unknown as { __fakeBleDrop: () => void }).__fakeBleDrop());
    await expect(strip(page, 'A')).toHaveAttribute('data-phase', 'reconnecting');
    await expect(strip(page, 'A')).toHaveAttribute('data-phase', 'ready', { timeout: 10_000 });
  });

  test('coming back to the foreground retries a dropped camera at once', async ({ page }) => {
    await page.addInitScript(installFakeBluetooth);
    await page.goto('./');
    await page.getByTestId('add-camera').click();
    await waitReady(page, 1);
    await page.evaluate(() => {
      const w = window as unknown as { __fakeBleBlock: (v: boolean) => void; __fakeBleDrop: () => void };
      w.__fakeBleBlock(true);
      w.__fakeBleDrop();
    });
    // Let the first three automatic retries fail (after 1, 2 and 4 s); the fourth is 8 s away.
    await expect(strip(page, 'A')).toContainText('第 4 次', { timeout: 12_000 });
    await expect(strip(page, 'A').getByTestId('help')).toHaveCount(0); // it was connected before, so its pairing is fine
    await page.evaluate(() => {
      (window as unknown as { __fakeBleBlock: (v: boolean) => void }).__fakeBleBlock(false);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(strip(page, 'A')).toHaveAttribute('data-phase', 'ready', { timeout: 2_500 });
  });
});

test.describe('builds', () => {
  test('the PWA build serves a manifest and registers a service worker', async ({ page, request }) => {
    await page.goto('./');
    const manifest = await request.get('./manifest.webmanifest');
    expect(manifest.ok()).toBe(true);
    const json = await manifest.json();
    expect(json.name).toBe('Multicam Remote');
    expect(json.icons.length).toBeGreaterThanOrEqual(3);
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), { timeout: 10_000 }).toBe(true);
  });

  test('the single-file build runs from file:// with no network', async ({ page }) => {
    const file = resolve('dist-single/index.html');
    expect(existsSync(file)).toBe(true);
    const requests: string[] = [];
    page.on('request', (r) => {
      if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) requests.push(r.url());
    });
    await page.goto(`${pathToFileURL(file).href}?demo=1`);
    await waitReady(page, 4);
    await page.getByTestId('record-all').click();
    await expect(result(page)).toContainText('4/4', { timeout: 8_000 });
    expect(requests).toEqual([]);
  });
});
