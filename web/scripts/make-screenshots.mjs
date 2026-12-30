// Captures the two pictures the web app manifest lists (install dialog / store listing).
// They show the demo, and say so on screen. Usage: node scripts/make-screenshots.mjs <baseUrl>
import { chromium } from '@playwright/test';

const [base] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome' });
for (const [name, viewport] of [['narrow', { width: 390, height: 844 }], ['wide', { width: 1280, height: 800 }]]) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(`${base}?demo=1`);
  await page.waitForFunction(() => document.querySelectorAll('[data-phase="ready"]').length === 4);
  await page.getByTestId('record-all').click();
  await page.getByTestId('group-result').getByText('4/4').waitFor();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: new URL(`../public/screenshots/${name}.png`, import.meta.url).pathname });
  await context.close();
}
await browser.close();
