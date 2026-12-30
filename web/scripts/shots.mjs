// Screenshot helper for visual review. Usage: node scripts/shots.mjs <baseUrl> <outDir> [name-prefix]
import { chromium } from '@playwright/test';

const [base, out, prefix = ''] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const sizes = [
  ['390x844', { width: 390, height: 844 }],
  ['1280x800', { width: 1280, height: 800 }],
];

for (const scheme of ['light', 'dark']) {
  for (const [label, viewport] of sizes) {
    const context = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: label === '390x844' });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}?demo=1`);
    await page.getByTestId('camera-D').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-phase="ready"]').length === 4);
    await page.screenshot({ path: `${out}/${prefix}${label}-${scheme}-1-idle.png` });

    // Camera D drops out, then everything is told to record.
    await page.getByTestId('camera-D').getByRole('button', { expanded: false }).click();
    await page.getByTestId('demo-dropout').click();
    await page.getByTestId('camera-D').getByRole('button', { expanded: true }).click();
    await page.getByTestId('record-all').click();
    await page.getByTestId('group-result').getByText('3/4').waitFor();
    await page.getByTestId('camera-D').getByTestId('help').waitFor();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${out}/${prefix}${label}-${scheme}-2-recording.png` });

    await page.getByTestId('camera-A').getByRole('button', { expanded: false }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/${prefix}${label}-${scheme}-3-detail.png`, fullPage: label === '390x844' });

    if (label === '390x844') {
      await page.getByTestId('open-log').click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${out}/${prefix}${label}-${scheme}-4-log.png` });
    }
    await page.goto(`${base}?demo=1&scenario=empty`);
    await page.getByTestId('add-camera').waitFor();
    await page.screenshot({ path: `${out}/${prefix}${label}-${scheme}-5-empty.png` });
    if (errors.length) console.log(label, scheme, 'console errors:', errors);
    await context.close();
  }
}
await browser.close();
