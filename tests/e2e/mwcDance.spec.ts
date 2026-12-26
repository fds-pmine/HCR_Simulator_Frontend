import { expect, test } from '@playwright/test';

test('plays the preloaded MWC dance in the Servo workbench', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'hcrArm', {
      get() {
        throw new Error('The dance must not access the desktop arm bridge.');
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Cut to the Beat/ }).click();

  await expect(page.getByRole('heading', { name: /Cut to the Beat/ })).toBeVisible();
  await expect(page.locator('.blocklyBlockCanvas .blocklyDraggable')).toHaveCount(394);
  await expect(page.getByTestId('simulator-canvas')).toHaveAttribute('data-render-state', 'ready');

  const status = page.getByTestId('simulation-status');
  const gripper = page.getByTestId('servo-angle-E');
  await expect(gripper).toHaveText('90.0°');
  await page.getByTestId('step-button').click();
  await expect(status).toHaveText('Paused');
  await page.getByTestId('step-button').click();
  await expect(gripper).toHaveText('71.0°');
  await expect(status).toHaveText('Paused');
  await page.getByTestId('reset-button').click();
  await expect(gripper).toHaveText('90.0°');

  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(status).toHaveText('Running');
  await expect(status).toHaveText('Completed', { timeout: 65_000 });
  for (const axis of ['X', 'Y', 'Z', 'B']) {
    await expect(page.getByTestId(`servo-angle-${axis}`)).toHaveText('90.0°');
  }
  await expect(gripper).toHaveText('90.0°');
});
