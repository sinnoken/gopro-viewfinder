// Renders public/icon.svg to the PNG sizes the web app manifest needs. Run once; the PNGs are committed assets.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const svg = readFileSync(new URL('../public/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
for (const [name, size] of [['icon-192', 192], ['icon-512', 512], ['icon-maskable-192', 192], ['icon-maskable-512', 512]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: new URL(`../public/${name}.png`, import.meta.url).pathname });
  await page.close();
}
await browser.close();
