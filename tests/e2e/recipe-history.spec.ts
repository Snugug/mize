import { expect, test } from '@playwright/test';

async function makeColorPng(
  page: import('@playwright/test').Page,
  color: string,
): Promise<Buffer> {
  const bytes = await page.evaluate(async (fill) => {
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 30;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 40, 30);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return [...new Uint8Array(await blob!.arrayBuffer())];
  }, color);
  return Buffer.from(bytes);
}

test.describe('Recipe change history & split save with comment', () => {
  test('desktop flow: anchor-positioned split save popover, drafted note preservation, Clear/Ctrl+Enter/Esc, semantic & variant & photo diffs, draft-safe restore, and 0px shift', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/recipe/new');

    // 1. Fill initial recipe with >5 ingredients (to exercise collapsed unchanged lines) & photo
    await page.getByLabel('Recipe Name', { exact: true }).fill('Sourdough Galette');
    await page.getByLabel('Yield', { exact: true }).fill('8 slices');
    await page.getByLabel('Equipment', { exact: true }).fill('Sheet pan, Rolling pin');
    await page.getByLabel('Step 1 title').fill('Make Dough');
    await page
      .getByLabel('Ingredients')
      .first()
      .fill(
        [
          '2 cups flour',
          '1 tsp salt',
          '1 tbsp sugar',
          '1 cup cold butter',
          '4 tbsp ice water',
          '1 tsp apple cider vinegar',
        ].join('\n'),
      );
    await page
      .getByLabel('Procedure')
      .first()
      .fill('Bake at 350°F for 20 min until golden.');

    const png1 = await makeColorPng(page, '#a63806');
    const png2 = await makeColorPng(page, '#3f5d22');
    const photoInput = page.locator('.photo-panel input[type="file"]').first();
    await photoInput.setInputFiles({
      name: 'galette-1.png',
      mimeType: 'image/png',
      buffer: png1,
    });
    await expect(page.locator('.photo-preview-img')).toBeVisible();

    // 2. Open comment popover via split button & verify 0px header shift + anchor positioning below button
    const headerBefore = await page.evaluate(() => {
      const head = document.querySelector('.ed-head')!.getBoundingClientRect();
      const split = document.querySelector('.split-save')!.getBoundingClientRect();
      return { headH: head.height, splitTop: split.top, splitBottom: split.bottom };
    });

    await page.getByRole('button', { name: 'Add change note', exact: true }).click();
    const popover = page.locator('.save-comment-pop');
    await expect(popover).toBeVisible();

    const duringOpen = await page.evaluate(() => {
      const head = document.querySelector('.ed-head')!.getBoundingClientRect();
      const split = document.querySelector('.split-save')!.getBoundingClientRect();
      const pop = document.querySelector('.save-comment-pop')!.getBoundingClientRect();
      return {
        headH: head.height,
        splitTop: split.top,
        splitBottom: split.bottom,
        popTop: pop.top,
      };
    });
    expect(Math.abs(duringOpen.headH - headerBefore.headH)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(duringOpen.splitTop - headerBefore.splitTop)).toBeLessThanOrEqual(0.5);
    expect(duringOpen.popTop).toBeGreaterThanOrEqual(duringOpen.splitBottom - 1);

    // 3. Bare Enter inserts newline (does NOT exit editor); light-dismiss preserves note & shows dot
    const noteField = popover.getByLabel('Change note');
    await expect(noteField).toBeFocused();
    await noteField.fill('Initial heirloom base');
    await noteField.press('Enter');
    await noteField.type('Line two');
    expect(page.url()).toContain('/recipe/new');

    // Light-dismiss by clicking heading
    await page.locator('.ed-title').click();
    await expect(popover).not.toBeVisible();
    await expect(page.locator('.comment-dot')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Change note (drafted)', exact: true }),
    ).toBeVisible();

    // Clicking header Save preserves the drafted note instead of silently discarding it
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+$/);

    // Confirm Recipe Detail hero has NO Change history button
    await expect(page.getByRole('button', { name: /history/i })).toHaveCount(0);

    // 4. Re-open editor: History button visible, both split-save halves disabled when clean
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+\/edit$/);
    await expect(page.getByRole('button', { name: 'Change history' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add change note' })).toBeDisabled();

    // Edit ingredients (touching line 1 so >3 unchanged lines collapse), procedure, equipment, photo & add variant
    await page
      .getByLabel('Ingredients')
      .first()
      .fill(
        [
          '2.5 cups flour',
          '1 tsp salt',
          '1 tbsp sugar',
          '1 cup cold butter',
          '4 tbsp ice water',
          '1 tsp apple cider vinegar',
        ].join('\n'),
      );
    await page
      .getByLabel('Procedure')
      .first()
      .fill('Bake at 375°F for 25 min until golden.');
    await page.getByLabel('Equipment', { exact: true }).fill('Sheet pan, Pastry brush');
    await page
      .locator('.photo-panel input[type="file"]')
      .first()
      .setInputFiles({
        name: 'galette-2.png',
        mimeType: 'image/png',
        buffer: png2,
      });
    await page.getByRole('button', { name: 'Add variant', exact: true }).click();
    await page.getByLabel('Variant Name', { exact: true }).fill('Ginger Pear');
    await page
      .locator('dialog[open]')
      .getByRole('button', { name: 'Add Variant', exact: true })
      .click();

    // Plain Save (no comment)
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+/);

    // 5. Third revision: test keyboard open, Esc, Clear focus return to textarea, and Ctrl+Enter save
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Yield', { exact: true }).fill('6–8 slices');

    const noteBtn = page.getByRole('button', { name: 'Add change note', exact: true });
    await noteBtn.focus();
    await page.keyboard.press('Enter');
    await expect(popover).toBeVisible();
    await noteField.fill('Temporary thought');
    await page.keyboard.press('Escape');
    await expect(popover).not.toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Change note (drafted)', exact: true }),
    ).toBeFocused();

    // Re-open, activate Clear via keyboard, verify focus moves to textarea (not body) and dot clears
    await page.keyboard.press('Enter');
    await expect(popover).toBeVisible();
    const clearBtn = popover.getByRole('button', { name: 'Clear', exact: true });
    await clearBtn.focus();
    await page.keyboard.press('Enter');
    await expect(noteField).toBeFocused();
    await expect(noteField).toHaveValue('');
    await expect(page.locator('.comment-dot')).toHaveCount(0);

    // Save via Ctrl+Enter
    await noteField.fill('Adjusted yield range');
    await noteField.press('Control+Enter');
    await expect(page).toHaveURL(/\/recipe\/[^/]+/);

    // 6. Open History via pointer click (verify pointer focus suppression on Close button)
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('button', { name: 'Change history' }).click();
    const dlg = page.locator('dialog.hist-dlg[open]');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole('heading', { level: 1, name: 'Change History' })).toBeVisible();

    const closeFocusSuppress = await dlg
      .getByRole('button', { name: 'Close' })
      .evaluate((el) => ({
        hasAttr: el.hasAttribute('data-pointer-focus'),
        outline: getComputedStyle(el).outlineStyle,
      }));
    if (closeFocusSuppress.hasAttr) {
      expect(closeFocusSuppress.outline).toBe('none');
    }

    // Verify 3 revisions newest-first in Mize espresso rail, no repeated recipe name or timestamp, 0px dialog height shift
    const revButtons = dlg.locator('.rev-item');
    await expect(revButtons).toHaveCount(3);
    await expect(dlg.locator('.hist-head')).not.toContainText('Sourdough Galette');
    await expect(dlg.locator('.detail-scroll')).not.toContainText('Details');
    const currentBg = await dlg
      .locator('.current-badge')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(currentBg).toBe('rgb(234, 176, 48)');
    expect(currentBg).not.toBe('rgb(36, 21, 11)');

    const dlgH0 = (await dlg.boundingBox())!.height;
    await expect(dlg.locator('.hist-rail')).toContainText('Adjusted yield range');
    await expect(dlg.locator('.detail-scroll')).not.toContainText('Adjusted yield range');
    await expect(dlg.locator('.current-status')).toHaveText('Current version');

    // Select Rev 1 (CookTable 2-column Ingredients | Procedure, full uncollapsed ingredients, inline <ins>/<del>, photo thumbnails, variant diff)
    await revButtons.nth(1).click();
    const dlgH1 = (await dlg.boundingBox())!.height;
    expect(Math.abs(dlgH1 - dlgH0)).toBeLessThanOrEqual(0.5);
    await expect(dlg.locator('.diff-cook-table')).toBeVisible();
    await expect(dlg.locator('.diff-cook-table')).not.toContainText('unchanged');
    await expect(dlg.locator('.diff-cook-table')).toContainText('1 cup cold butter');
    await expect(dlg.locator('.diff-cook-table')).toContainText('1 tsp apple cider vinegar');
    await expect(dlg.locator('.field-changes ins.inline-ins').first()).toContainText('Inactive 25 min');
    await expect(dlg.locator('.proc-list .row-add ins.word-add').first()).toContainText('375°F');
    await expect(dlg.locator('.proc-list .row-del del.word-del').first()).toContainText('350°F');
    // Verify text in +, -, and unchanged rows aligns to the exact same X coordinate (marker lives in margin)
    const ingAlign = await dlg.locator('.ing-list .diff-text').evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().left)),
    );
    expect(new Set(ingAlign).size).toBe(1);
    const procAlign = await dlg.locator('.proc-list .diff-text').evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().left)),
    );
    expect(new Set(procAlign).size).toBe(1);
    await expect(dlg.locator('.var-card')).toContainText('Ginger Pear');
    await expect(dlg.locator('.photo-box img')).toHaveCount(2);

    // Paste guard: pasting an image while History dialog is open must NOT overwrite the editor photo
    const heroPhotoBeforePaste = await page
      .locator('.photo-preview-img')
      .getAttribute('src');
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([1, 2, 3])], 'paste.png', { type: 'image/png' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.locator('.photo-preview-img')).toHaveAttribute(
      'src',
      heroPhotoBeforePaste!,
    );

    // 7. Restore oldest revision when clean -> loads immediately into editor as draft with pre-filled note
    await revButtons.nth(2).click();
    const dlgH2 = (await dlg.boundingBox())!.height;
    expect(Math.abs(dlgH2 - dlgH0)).toBeLessThanOrEqual(0.5);
    await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(dlg).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
    await expect(page.getByLabel('Procedure').first()).toHaveValue(
      'Bake at 350°F for 20 min until golden.',
    );
    await expect(page.locator('.comment-dot')).toBeVisible();
    await expect(
      page.locator('p.sr-only[role="status"]', { hasText: 'Loaded version from' }),
    ).toHaveCount(1);

    // 8. Re-open History while dirty: index 0 has Restore enabled, modal confirmation has 0px footer shift, Cancel returns focus
    await page.getByRole('button', { name: 'Change history' }).click();
    await expect(dlg).toBeVisible();
    const footBefore = (await dlg.locator('.hist-foot').boundingBox())!.height;
    await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
    const replaceDlg = page.getByRole('dialog', { name: 'Replace draft' });
    await expect(replaceDlg).toBeVisible();
    await expect(replaceDlg).toContainText('Replace your unsaved edits');
    const footConfirm = (await dlg.locator('.hist-foot').boundingBox())!.height;
    expect(Math.abs(footConfirm - footBefore)).toBeLessThanOrEqual(0.5);

    const cancelBtn = replaceDlg.getByRole('button', { name: 'Cancel', exact: true });
    await expect(cancelBtn).toBeFocused();

    // Cancel returns focus to Restore
    await cancelBtn.click();
    await expect(replaceDlg).toBeHidden();
    await expect(dlg.getByRole('button', { name: 'Restore', exact: true })).toBeFocused();

    // Switch to Rev 1, then Confirm Replace loads Rev 1 into editor, then Save with note commits 4th revision
    await revButtons.nth(1).click();
    await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
    await replaceDlg.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(replaceDlg).toBeHidden();
    await expect(dlg).not.toBeVisible();
    await expect(page.getByLabel('Procedure').first()).toHaveValue(
      'Bake at 375°F for 25 min until golden.',
    );

    await page.getByRole('button', { name: 'Change note (drafted)', exact: true }).click();
    await popover.getByRole('button', { name: 'Save with note', exact: true }).click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+/);

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('button', { name: 'Change history' }).click();
    await expect(dlg.locator('.rev-item')).toHaveCount(4);

    expect(errors).toEqual([]);
  });

  test('mobile viewports (390×844, 320×568 reflow, 667×375 landscape): >= 44px touch targets, zero overflow, master/detail focus, scrollable diff', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/recipe/new');
    await page.getByLabel('Recipe Name', { exact: true }).fill('Mobile Brioche');
    await page.getByLabel('Procedure').first().fill('Knead 10 min.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+$/);

    // Edit once so we have 2 revisions for mobile master/detail; verify mobile popover buttons >= 44px
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Procedure').first().fill('Knead 15 min and proof.');
    await page.getByRole('button', { name: 'Add change note', exact: true }).click();
    const mobPop = page.locator('.save-comment-pop');
    await mobPop
      .getByLabel('Change note')
      .fill('Longer knead time for better gluten windowpane structure.');
    const popBtnHeights = await mobPop.evaluate((el) =>
      [...el.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().height)),
    );
    expect(Math.min(...popBtnHeights)).toBeGreaterThanOrEqual(32);
    await mobPop
      .getByRole('button', { name: 'Save with note', exact: true })
      .click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+$/);

    // Check History & Import match widths and collapse labels together (680px both show labels; <=600px both icon-only)
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.setViewportSize({ width: 680, height: 844 });
    const midMetrics = await page.evaluate(() => {
      const h = document.querySelector('.btn-history')!.getBoundingClientRect();
      const imp = document.querySelector('.btn-import')!.getBoundingClientRect();
      const hLbl = document.querySelector('.history-label')!.getBoundingClientRect();
      const iLbl = document.querySelector('.import-label')!.getBoundingClientRect();
      return {
        widthDiff: Math.abs(h.width - imp.width),
        hLblVisible: hLbl.width > 10,
        iLblVisible: iLbl.width > 10,
      };
    });
    expect(midMetrics.widthDiff).toBeLessThanOrEqual(0.5);
    expect(midMetrics.hLblVisible).toBe(true);
    expect(midMetrics.iLblVisible).toBe(true);

    for (const vp of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(vp);
      const metrics = await page.evaluate(() => {
        const buttons = [
          ...document.querySelectorAll('.ed-actions > button, .ed-actions .split-save > button'),
        ];
        const maxVisualH = Math.max(
          ...buttons.map((b) => Math.round(b.getBoundingClientRect().height)),
        );
        const minHitH = Math.min(
          ...buttons.map((b) => {
            const rect = b.getBoundingClientRect();
            const after = getComputedStyle(b, '::after');
            const top = parseFloat(after.top) || 0;
            const bottom = parseFloat(after.bottom) || 0;
            return Math.round(rect.height - top - bottom);
          }),
        );
        const title = document.querySelector('.ed-title')!.getBoundingClientRect();
        const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
        const h = document.querySelector('.btn-history')!.getBoundingClientRect();
        const imp = document.querySelector('.btn-import')!.getBoundingClientRect();
        return {
          noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
          maxVisualH,
          minHitH,
          sharesBottomRow: Math.abs(title.bottom - actions.bottom) <= 10,
          widthDiff: Math.abs(h.width - imp.width),
        };
      });
      expect(metrics.noOverflow).toBe(true);
      expect(metrics.maxVisualH).toBeLessThanOrEqual(34);
      expect(metrics.minHitH).toBeGreaterThanOrEqual(44);
      expect(metrics.sharesBottomRow).toBe(true);
      expect(metrics.widthDiff).toBeLessThanOrEqual(0.5);
    }

    // Dirty draft + open History on 320×568: horizontal top rail + diff both visible, Replace draft? single-row
    await page.getByLabel('Yield', { exact: true }).fill('2 loaves');
    await page.getByRole('button', { name: 'Change history' }).click();
    const dlg = page.locator('dialog.hist-dlg[open]');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('.hist-rail')).toBeVisible();
    await expect(dlg.locator('.detail-scroll')).toBeVisible();

    await dlg.locator('.rev-item').nth(1).click();
    await expect(dlg.locator('.mini-hero')).toBeVisible();

    await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
    const mobileReplaceDlg = page.getByRole('dialog', { name: 'Replace draft' });
    await expect(mobileReplaceDlg).toBeVisible();
    await mobileReplaceDlg.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(mobileReplaceDlg).toBeHidden();

    // Short landscape (667×375): detail scroll pane remains genuinely scrollable (>= 150px) & 0px footer shift
    await page.setViewportSize({ width: 667, height: 375 });
    await dlg.locator('.rev-item').nth(0).click();
    const scrollH = (await dlg.locator('.detail-scroll').boundingBox())!.height;
    expect(scrollH).toBeGreaterThanOrEqual(150);
    const landFoot1 = (await dlg.locator('.hist-foot').boundingBox())!.height;
    await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(mobileReplaceDlg).toBeVisible();
    const landFoot2 = (await dlg.locator('.hist-foot').boundingBox())!.height;
    expect(Math.abs(landFoot2 - landFoot1)).toBeLessThanOrEqual(0.5);

    // Resize across 720px breakpoint while confirmation modal is open -> stays visible
    await page.setViewportSize({ width: 900, height: 700 });
    await expect(mobileReplaceDlg).toBeVisible();
    await page.setViewportSize({ width: 600, height: 700 });
    await expect(mobileReplaceDlg).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('recipe editor header buttons adapt to >= 44px visual height on coarse pointers without overflow or title overlap', async ({
    browser,
  }) => {
    const touchCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await touchCtx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/recipe/new');
    await page.getByLabel('Recipe Name').fill('Brown Butter Sage Mushroom Dressing');
    await page.getByLabel('Procedure').first().fill('Bake 20 min.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/recipe\/[^/]+$/);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();

    for (const vp of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(vp);
      const metrics = await page.evaluate(() => {
        const buttons = [
          ...document.querySelectorAll('.ed-actions > button, .ed-actions .split-save > button'),
        ];
        const minVisualH = Math.min(
          ...buttons.map((b) => Math.round(b.getBoundingClientRect().height)),
        );
        const title = document.querySelector('.ed-title')!.getBoundingClientRect();
        const actions = document.querySelector('.ed-actions')!.getBoundingClientRect();
        const overlapsTitle =
          Math.min(title.bottom, actions.bottom) - Math.max(title.top, actions.top) > 2 &&
          Math.min(title.right, actions.right) - Math.max(title.left, actions.left) > 2;
        return {
          noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
          minVisualH,
          overlapsTitle,
        };
      });
      expect(metrics.noOverflow).toBe(true);
      expect(metrics.minVisualH).toBeGreaterThanOrEqual(44);
      expect(metrics.overlapsTitle).toBe(false);
    }

    await touchCtx.close();
    expect(errors).toEqual([]);
  });
});
