import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function scan(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} — ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`));
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe WCAG 2.2 AA, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test('demo: idle, recording with a failure, detail open, dialogs', async ({ page }) => {
      await page.goto('./?demo=1&scenario=faults');
      await expect(page.locator('[data-phase="ready"]')).toHaveCount(4, { timeout: 10_000 });
      expect(await scan(page)).toEqual([]);

      await page.getByTestId('camera-B').locator('button.head').click();
      await page.getByTestId('camera-B').getByTestId('demo-dropout').click();
      await page.getByTestId('record-all').click();
      await expect(page.getByTestId('group-result')).toContainText('1/4', { timeout: 8_000 });
      expect(await scan(page)).toEqual([]);

      await page.getByTestId('camera-A').locator('button.head').click();
      await page.getByTestId('camera-A').getByRole('button', { name: '標記' }).click();
      await expect(page.getByTestId('last-result')).toBeVisible();
      expect(await scan(page)).toEqual([]);

      await page.locator('.deck').getByRole('button', { name: '模式', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await scan(page)).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();

      await page.getByRole('button', { name: '休眠' }).last().click();
      expect(await scan(page)).toEqual([]);
    });

    test('unsupported browser page and empty state', async ({ page }) => {
      await page.goto('./?demo=1&scenario=empty');
      await expect(page.getByText('還沒有相機')).toBeVisible();
      expect(await scan(page)).toEqual([]);
      await page.addInitScript(() => Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true }));
      await page.goto('./?lang=en');
      await expect(page.getByTestId('blocked')).toBeVisible();
      expect(await scan(page)).toEqual([]);
    });
  });
}
