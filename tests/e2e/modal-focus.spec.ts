import { expect, test } from '@playwright/test';

async function readActiveFocusStyle(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    const cs = el ? getComputedStyle(el) : null;
    return {
      tag: el?.tagName ?? null,
      ariaLabel: el?.getAttribute('aria-label') ?? null,
      id: el?.id ?? null,
      pointerFocus: el?.hasAttribute('data-pointer-focus') ?? false,
      outlineStyle: cs?.outlineStyle ?? null,
      boxShadow: cs?.boxShadow ?? null,
      borderColor: cs?.borderColor ?? null,
      backgroundColor: cs?.backgroundColor ?? null,
    };
  });
}

test.describe('Modal & mobile menu focus visibility', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
  });

  test('mobile drawer hides focus ring on tap (even after prior typing) and shows ring on keyboard focus', async ({
    page,
  }) => {
    await page.goto('/');
    const menuTrigger = page.getByRole('button', { name: 'Open menu' });
    await expect(menuTrigger).toBeVisible();

    // 1. Fresh tap open: close button receives focus for AT/keyboard continuity, with no visible ring or hover border
    await menuTrigger.tap();
    await page.waitForFunction(
      () =>
        document
          .querySelector('.menu-trigger')
          ?.getAttribute('aria-expanded') === 'true',
    );
    const tapOpen = await readActiveFocusStyle(page);
    expect(tapOpen.ariaLabel).toBe('Close menu');
    expect(tapOpen.pointerFocus).toBe(true);
    expect(tapOpen.outlineStyle).toBe('none');
    expect(tapOpen.boxShadow).toBe('none');
    expect(tapOpen.borderColor).toBe('rgba(0, 0, 0, 0)');

    // 2. Tap close: focus returns to menu trigger without a visible focus ring
    await page
      .locator('#mobile-nav-drawer')
      .getByRole('button', { name: 'Close menu' })
      .tap();
    await page.waitForFunction(
      () =>
        !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement)
          .open,
    );
    const tapClose = await readActiveFocusStyle(page);
    expect(tapClose.ariaLabel).toBe('Open menu');
    expect(tapClose.pointerFocus).toBe(true);
    expect(tapClose.outlineStyle).toBe('none');
    expect(tapClose.boxShadow).toBe('none');

    // 3. Prior keyboard event followed by touch tap still suppresses the focus ring on open
    await page.keyboard.press('a');
    await menuTrigger.tap();
    await page.waitForFunction(
      () =>
        document
          .querySelector('.menu-trigger')
          ?.getAttribute('aria-expanded') === 'true',
    );
    const tapAfterKey = await readActiveFocusStyle(page);
    expect(tapAfterKey.ariaLabel).toBe('Close menu');
    expect(tapAfterKey.pointerFocus).toBe(true);
    expect(tapAfterKey.outlineStyle).toBe('none');
    expect(tapAfterKey.boxShadow).toBe('none');

    // 4. Transitioning from tap to keyboard (Tab) immediately shows the focus ring on the next control
    await page.keyboard.press('Tab');
    const afterTab = await readActiveFocusStyle(page);
    expect(afterTab.pointerFocus).toBe(false);
    expect(afterTab.outlineStyle).toBe('solid');
    expect(afterTab.boxShadow).not.toBe('none');

    // 5. Escape closes drawer and restores keyboard focus ring on Open menu
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () =>
        !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement)
          .open,
    );
    const afterEsc = await readActiveFocusStyle(page);
    expect(afterEsc.ariaLabel).toBe('Open menu');
    expect(afterEsc.pointerFocus).toBe(false);
    expect(afterEsc.outlineStyle).toBe('solid');
    expect(afterEsc.boxShadow).not.toBe('none');

    // 6. Keyboard open (Enter) immediately shows focus ring on Close menu
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () =>
        document
          .querySelector('.menu-trigger')
          ?.getAttribute('aria-expanded') === 'true',
    );
    const keyboardOpen = await readActiveFocusStyle(page);
    expect(keyboardOpen.ariaLabel).toBe('Close menu');
    expect(keyboardOpen.pointerFocus).toBe(false);
    expect(keyboardOpen.outlineStyle).toBe('solid');
    expect(keyboardOpen.boxShadow).not.toBe('none');
  });

  test('shared Dialog suppresses focus ring on pointer-opened Close button but keeps ring for text inputs and keyboard opens', async ({
    page,
  }) => {
    await page.goto('/meals');

    // Tap "New Meal": autofocus lands on text input — focus ring stays visible for typing
    await page.getByRole('button', { name: 'New Meal' }).tap();
    const newMealInput = page.locator('#new-meal-name');
    await expect(newMealInput).toBeVisible();
    const inputFocus = await readActiveFocusStyle(page);
    expect(inputFocus.id).toBe('new-meal-name');
    expect(inputFocus.pointerFocus).toBe(false);
    expect(inputFocus.outlineStyle).toBe('solid');

    await page
      .locator('dialog[open]')
      .getByRole('button', { name: 'Close' })
      .tap();
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    // Navigate to Sync & Backup page via mobile drawer tap: H1 receives focus with no visible ring
    await page.getByRole('button', { name: 'Open menu' }).tap();
    await page.waitForFunction(
      () =>
        document
          .querySelector('.menu-trigger')
          ?.getAttribute('aria-expanded') === 'true',
    );
    await page
      .locator('#mobile-nav-drawer')
      .getByRole('link', { name: 'Sync & Backup' })
      .tap();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Sync & Backup' }),
    ).toBeVisible();
    await page.waitForFunction(
      () =>
        !(document.getElementById('mobile-nav-drawer') as HTMLDialogElement)
          .open,
    );
    await page.waitForFunction(
      () => document.activeElement?.id === 'sync-page-title',
    );
    const syncTapFocus = await readActiveFocusStyle(page);
    expect(syncTapFocus.id).toBe('sync-page-title');
    expect(syncTapFocus.pointerFocus).toBe(true);
    expect(syncTapFocus.outlineStyle).toBe('none');
    expect(syncTapFocus.boxShadow).toBe('none');

    // Pressing Tab immediately restores keyboard focus ring on next control
    await page.keyboard.press('Tab');
    const syncAfterTab = await readActiveFocusStyle(page);
    expect(syncAfterTab.pointerFocus).toBe(false);
    expect(syncAfterTab.outlineStyle).toBe('solid');
  });
});
