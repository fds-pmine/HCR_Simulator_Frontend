import { expect, test } from '@playwright/test';

test('Open Stage edits code locally and preserves blocks on failed imports', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const posts: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST') posts.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Open Stage/ }).click();
  await expect(page.getByTestId('simulator-canvas')).toHaveAttribute('data-render-state', 'ready');
  await expect(page.locator('.target-toggle,.result-section,.arm-dock')).toHaveCount(0);
  const code = page.getByRole('button', { name: 'Copy / paste code' });
  const text = page.getByRole('textbox');
  const blocks = page.locator('.blocklyBlockCanvas .blocklyDraggable');
  await expect(blocks).toHaveCount(0);
  await code.click();
  await page.evaluate(() => navigator.clipboard.writeText('Y78Z70B76 X120 R2{E80 W100}'));
  await page.getByRole('button', { name: 'Paste', exact: true }).click();
  await expect(text).toHaveValue(/X120/);
  await page.getByRole('button', { name: 'Load blocks' }).click();
  await expect(blocks).toHaveCount(7);
  await expect(page.getByTestId('simulation-status')).toHaveText('Idle');
  await code.click();
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await text.inputValue());
  await text.fill('E110');
  await page.getByRole('button', { name: 'Replace blocks' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(blocks).toHaveCount(7);
  await page.getByTestId('step-button').click();
  await expect(page.getByTestId('simulation-status')).toHaveText('Paused');
  await expect(code).toBeDisabled();
  await page.getByTestId('resume-button').click();
  await expect(page.getByTestId('simulation-status')).toHaveText('Completed');
  await expect(page.getByTestId('servo-angle-X')).toHaveText('120.0°');
  await expect(page.getByTestId('servo-angle-E')).toHaveText('80.0°');
  await expect(page.getByTestId('executed-command-count')).toHaveText('8');
  expect(posts).toEqual([]);
});

test('desktop Open Stage connects without moving and sends only checked programs at hardware speed', async ({ page }) => {
  const runs: unknown[] = [];
  await page.exposeFunction('recordRun', (steps: unknown) => runs.push(steps));
  await page.addInitScript(() => {
    Object.assign(window, { hcrArm: {
      available: true,
      getAddress: async () => ({ ok: true, value: 'arm.local' }),
      onProgress: () => () => {},
      check: async () => ({ ok: true, value: { runtime: 'test' } }),
      readAngles: async () => ({ ok: true, value: { X: 90, Y: 90, Z: 90, B: 90, E: 50 } }),
      run: async (steps: unknown) => {
        await (window as Window & { recordRun: (steps: unknown) => Promise<void> }).recordRun(steps);
        return { ok: true, value: { aborted: false } };
      },
    } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Open Stage/ }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('ARM').click();
  const send = button('Send to ARM');
  await expect(send).toBeDisabled();
  await button('Connect').click();
  await expect(page.locator('.arm-dock')).toContainText('E 50.0°');
  const emptyStage = page.getByRole('checkbox', { name: /Empty workspace/ });
  await expect(emptyStage).not.toBeChecked();
  await button('Copy / paste code').click();
  await page.getByRole('dialog').getByRole('textbox').fill('Y78 Z70 B76 X120');
  await button('Load blocks').click();
  await page.getByTestId('test-button').click();
  await expect(page.getByTestId('simulation-status')).toHaveText('Completed');
  await send.click();
  await expect(page.locator('.arm-dock [role="alert"]')).toContainText('would contact the head');
  expect(runs).toEqual([]);
  await emptyStage.check();
  await expect(page.locator('.arm-dock [role="alert"]')).toHaveCount(0);
  expect(runs).toEqual([]);
  await send.click();
  await expect.poll(() => runs.length).toBe(1);
  expect(runs[0]).toMatchObject([
    { type: 'home' },
    { axis: 'Y', value: 78 }, { axis: 'Z', value: 70 }, { axis: 'B', value: 76 },
    { axis: 'X', value: 120, durationMs: 500 },
  ]);
  await button('Connect').click();
  await expect(emptyStage).not.toBeChecked();
  await button('Copy / paste code').click();
  await page.getByRole('dialog').getByRole('textbox').fill('X120 E80');
  await button('Replace blocks').click();
  await send.click();
  await expect.poll(() => runs[1]).toEqual([
    { type: 'home', durationMs: 1500 },
    { type: 'move', axis: 'X', value: 120, durationMs: 500 },
    { type: 'move', axis: 'E', value: 80, durationMs: 500 },
  ]);
});
