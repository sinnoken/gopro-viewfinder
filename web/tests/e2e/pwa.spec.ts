import { chromium, expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installFakeBluetooth } from './fake-bluetooth';

/** dist/ served under a sub-path by tests/e2e/static-server.mjs. */
const SUB = 'http://localhost:4175/field/kit/';

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Buffer): string {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

async function swReady(page: Page): Promise<string> {
  return page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
}

function fireInstallPrompt(page: Page, outcome: 'accepted' | 'dismissed'): Promise<boolean> {
  return page.evaluate((result) => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      prompt: () => {
        const w = window as unknown as { __prompted?: number };
        w.__prompted = (w.__prompted ?? 0) + 1;
        return Promise.resolve();
      },
      userChoice: Promise.resolve({ outcome: result }),
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }, outcome);
}

const installButton = (page: Page) => page.getByTestId('install').last();

test.describe('web app manifest', () => {
  test('is complete, relative, and every image is the size it claims', async ({ request, page }) => {
    const response = await request.get(`${SUB}manifest.webmanifest`);
    expect(response.headers()['content-type']).toContain('application/manifest+json');
    const m = await response.json();
    expect(m).toMatchObject({
      id: 'multicam-remote',
      name: 'Multicam Remote',
      short_name: 'Multicam',
      lang: 'zh-Hant-TW',
      start_url: './',
      scope: './',
      display: 'standalone',
      theme_color: '#11161a',
      background_color: '#e2e6e1',
    });
    expect(m.description.length).toBeGreaterThan(10);
    expect(m.start_url).not.toContain('demo');
    expect(m.shortcuts ?? []).toEqual([]);

    const icons = (m.icons as { src: string; sizes: string; purpose: string; type: string }[]).map((i) => `${i.purpose} ${i.sizes}`);
    expect(icons.sort()).toEqual(['any 192x192', 'any 512x512', 'maskable 192x192', 'maskable 512x512']);
    expect((m.screenshots as { form_factor: string }[]).map((s) => s.form_factor).sort()).toEqual(['narrow', 'wide']);

    for (const image of [...m.icons, ...m.screenshots] as { src: string; sizes: string }[]) {
      expect(image.src.startsWith('/'), `${image.src} must be relative`).toBe(false);
      const file = await request.get(new URL(image.src, `${SUB}manifest.webmanifest`).href);
      expect(file.ok(), image.src).toBe(true);
      expect(pngSize(await file.body()), image.src).toBe(image.sizes);
    }

    await page.goto(SUB);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest');
    // Resolved against the sub-path, the start URL and scope stay inside it.
    expect(new URL(m.start_url, `${SUB}manifest.webmanifest`).href).toBe(SUB);
    expect(new URL(m.scope, `${SUB}manifest.webmanifest`).href).toBe(SUB);
  });

  test("passes Chrome's own installability check in a normal profile", async ({}, testInfo) => {
    // Playwright's default contexts are off-the-record, where Chrome refuses every
    // install ("in-incognito") whatever the site does. A persistent profile gives the real verdict.
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
    });
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(SUB);
      await swReady(page);
      await page.reload();
      const cdp = await context.newCDPSession(page);
      const manifest = await cdp.send('Page.getAppManifest');
      expect(manifest.errors).toEqual([]);
      expect(manifest.url).toBe(`${SUB}manifest.webmanifest`);
      const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
      expect(installabilityErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe('install action', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installFakeBluetooth);
  });

  test('uses the browser prompt when there is one, shows manual steps when there is not, and hides once installed', async ({ page }) => {
    await page.goto(SUB);
    await expect(installButton(page)).toBeVisible();
    await expect(page.getByText('裝到主畫面或桌面')).toBeVisible();

    // No prompt captured yet: manual steps.
    await installButton(page).click();
    await expect(page.getByTestId('install-steps')).toContainText('網址列右側');
    await page.getByRole('dialog').getByRole('button', { name: '關閉' }).click();

    // The browser offers a prompt; the page keeps it for its own button.
    expect(await fireInstallPrompt(page, 'dismissed')).toBe(true);
    await installButton(page).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted?: number }).__prompted)).toBe(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(installButton(page)).toBeVisible(); // dismissed: still offered, not nagging

    await fireInstallPrompt(page, 'accepted');
    await installButton(page).click();
    await expect(page.getByTestId('install')).toHaveCount(0);
  });

  test('hides on the appinstalled event', async ({ page }) => {
    await page.goto(SUB);
    await expect(installButton(page)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(page.getByTestId('install')).toHaveCount(0);
  });

  test('is absent when already running as an installed app', async ({ page }) => {
    // Playwright cannot switch Chrome's display mode, so the media query is stubbed.
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query: string) =>
        query.includes('display-mode: standalone')
          ? ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
          : real(query);
    });
    await page.goto(SUB);
    await expect(page.getByTestId('add-camera')).toBeVisible();
    await expect(page.getByTestId('install')).toHaveCount(0);
    expect(await fireInstallPrompt(page, 'accepted')).toBe(true);
    await expect(page.getByTestId('install')).toHaveCount(0);
  });

  test('is absent in the single-file build, which cannot be installed from disk', async ({ page }) => {
    await page.goto(`${pathToFileURL(resolve('dist-single/index.html')).href}?demo=1`);
    await expect(page.getByTestId('add-camera')).toBeVisible();
    await expect(page.getByTestId('install')).toHaveCount(0);
    expect(await page.evaluate(() => navigator.serviceWorker?.getRegistrations().then((r) => r.length).catch(() => 0))).toBe(0);
  });
});

test.describe('iPhone and iPad', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });

  test('says plainly that installing would not help, and offers no install action', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true }));
    await page.goto(SUB);
    await expect(page.getByTestId('blocked')).toBeVisible();
    await expect(page.getByTestId('ios-install-note')).toContainText('加入主畫面也沒有用');
    await expect(page.getByTestId('install')).toHaveCount(0);
  });
});

test.describe('service worker under a sub-path', () => {
  test('launches offline after the first load, including fonts and the demo', async ({ page, context }) => {
    await page.goto(SUB);
    expect(await swReady(page)).toBe(SUB);
    // Give the precache a moment to finish; "ready" means active, and install waits for the precache.
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Multicam Remote' })).toBeVisible();
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

    await page.goto(`${SUB}?demo=1`);
    await expect(page.locator('[data-phase="ready"]')).toHaveCount(4, { timeout: 10_000 });
    expect(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('700 20px "Barlow Condensed"')))).toBe(true);
    await context.setOffline(false);
  });

  test('offers an update and never reloads by itself', async ({ page, context }) => {
    await page.goto(`${SUB}?demo=1`);
    await swReady(page);
    await expect(page.locator('[data-phase="ready"]')).toHaveCount(4, { timeout: 10_000 });
    await page.getByTestId('record-all').click();
    await expect(page.getByTestId('group-result')).toContainText('4/4', { timeout: 8_000 });
    await page.evaluate(() => ((window as unknown as { __marker?: number }).__marker = 1));
    await expect(page.getByTestId('update')).toHaveCount(0);

    // The server now hands out a different sw.js: a new version exists.
    await context.addCookies([{ name: 'bump', value: '2', url: SUB }]);
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await expect(page.getByTestId('update')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('update')).toContainText('有新版本可用');
    await expect(page.getByTestId('update')).toContainText('中斷藍牙連線');

    await page.waitForTimeout(1_500);
    expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1); // no reload happened
    await expect(page.locator('[data-phase="ready"]')).toHaveCount(4);
    await expect(page.getByTestId('camera-A').getByTestId('state')).toContainText(/\d\d:\d\d/); // still recording

    await page.getByRole('button', { name: '稍後' }).click();
    await expect(page.getByTestId('update')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
  });

  for (const controlled of [true, false]) {
    test(`applies the update only when asked (${controlled ? 'page controlled by the worker' : 'first visit, not yet controlled'})`, async ({ page, context }) => {
      await page.goto(SUB);
      await swReady(page);
      if (controlled) await page.reload();
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(controlled);
      await page.evaluate(() => ((window as unknown as { __marker?: number }).__marker = 1));
      await context.addCookies([{ name: 'bump', value: controlled ? '3' : '4', url: SUB }]);
      await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
      await page.getByTestId('update-now').click();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __marker?: number }).__marker).catch(() => 1), { timeout: 10_000 }).toBeUndefined();
      await expect(page.getByRole('heading', { name: 'Multicam Remote' })).toBeVisible();
      await expect(page.getByTestId('update')).toHaveCount(0);
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    });
  }
});
