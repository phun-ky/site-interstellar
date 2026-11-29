import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

import {
  collectErrors,
  lockOn,
  nextFrames,
  openApp,
  readApp,
  recordFrames
} from './helpers';

const dialog = (page: Page) => page.locator('#terrainView');
const status = (page: Page) => page.locator('#terrainStatus');
/** Opens the focus view on a body: locked on it, it is in the middle. */
const focus = async (page: Page, id: string): Promise<void> => {
  await lockOn(page, id);
  await page.waitForTimeout(1200);

  const box = await page.locator('#spaceCanvas').boundingBox();

  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(page.locator('#focusView')).toBeVisible();
  await expect
    .poll(() => readApp(page, (app) => app.FOCUSED_CELESTIAL_BODY?.id))
    .toBe(id);
};
/** Opens the terrain view from the focus view, and waits for its heights. */
const openTerrain = async (page: Page): Promise<void> => {
  await page.locator('#focusTerrain').click();
  await expect(dialog(page)).toBeVisible();
  await expect(status(page)).toBeEmpty();
  await nextFrames(page);
};
/** A checksum of the terrain canvas, and how many pixels aren't background. */
const readCanvas = (page: Page) =>
  page.locator('#terrainCanvas').evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const { data } = canvas
      .getContext('2d')!
      .getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    let drawn = 0;

    for (let i = 0; i < data.length; i += 4) {
      sum = (sum * 31 + data[i]! + data[i + 1]! * 3 + data[i + 2]! * 7) >>> 0;

      if (data[i]! + data[i + 1]! + data[i + 2]! > 60) drawn++;
    }

    return { sum, drawn };
  });

test.beforeEach(async ({ page }) => {
  await recordFrames(page);
  await openApp(page);
});

test.describe('on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('opens from Earth’s focus view on Meteor Crater, drawn in 3D', async ({
    page
  }) => {
    const errors = collectErrors(page);

    await focus(page, 'earth');
    await openTerrain(page);

    await expect(page.locator('#terrainTitle')).toHaveText('Meteor Crater');
    await expect(page.locator('#terrainKind')).toHaveText(/Impact crater/);
    await expect(page.locator('#terrainFacts')).toContainText(
      'Highest point1,748.1 m'
    );
    await expect(page.locator('#terrainFacts')).toContainText(
      'Lowest point1,562.7 m'
    );
    await expect(page.locator('#terrainMarks')).toContainText('Crater centre');
    await expect(page.locator('#terrainCanvas')).toHaveAttribute(
      'aria-label',
      /3D terrain of Meteor Crater, 4 km by 4 km/
    );
    expect((await readCanvas(page)).drawn).toBeGreaterThan(5000);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => window.__violations)).toEqual([]);
  });

  test('turns, tilts, switches to the 2D map and reads a place under the pointer', async ({
    page
  }) => {
    await focus(page, 'earth');
    await openTerrain(page);

    const start = await readCanvas(page);

    await page.locator('#terrainTurnLeft').click();
    await nextFrames(page);

    const turned = await readCanvas(page);

    expect(turned.sum).not.toBe(start.sum);

    await page.locator('#terrainReset').click();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).toBe(start.sum);

    await page.getByLabel('2D map').check();
    await nextFrames(page);
    await expect(page.locator('#terrainTurnLeft')).toBeDisabled();
    expect((await readCanvas(page)).sum).not.toBe(start.sum);

    const canvas = await page.locator('#terrainCanvas').boundingBox();

    await page.mouse.move(
      canvas!.x + canvas!.width / 2,
      canvas!.y + canvas!.height / 2
    );
    await expect(page.locator('#terrainPointer')).toHaveText(
      /^35\.0\d{3}° N, 111\.0\d{3}° W · 1,\d{3}(\.\d)? m$/
    );
  });

  test('turning contours off and changing the interval redraw it', async ({
    page
  }) => {
    await focus(page, 'earth');
    await openTerrain(page);

    const before = await readCanvas(page);

    await page.locator('label[for="terrainContours"]').click();
    await expect(page.locator('#terrainContours')).not.toBeChecked();
    await nextFrames(page);

    const without = await readCanvas(page);

    expect(without.sum).not.toBe(before.sum);

    await page.locator('label[for="terrainContours"]').click();
    await page.locator('#terrainInterval').selectOption('50');
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);
  });

  test('Escape closes the terrain view only, back on its button', async ({
    page
  }) => {
    await focus(page, 'earth');
    await openTerrain(page);
    await page.keyboard.press('Escape');

    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('#focusView')).toBeVisible();
    await expect(page.locator('#focusTerrain')).toBeFocused();
  });

  test('the Moon and Mars open on their landing sites', async ({ page }) => {
    for (const [id, title, mark] of [
      ['moon', 'Tranquility Base', 'Eagle'],
      ['mars', 'Jezero Crater', 'Octavia E. Butler Landing']
    ]) {
      await focus(page, id!);
      await openTerrain(page);
      await expect(page.locator('#terrainTitle')).toHaveText(title!);
      await expect(page.locator('#terrainMarks')).toContainText(mark!);
      expect((await readCanvas(page)).drawn).toBeGreaterThan(5000);
      await page.locator('.mc-terrain-close').click();
      await expect(dialog(page)).toBeHidden();
      await page.locator('#focusClose').click();
      await page.waitForTimeout(1200);
    }
  });

  test('a body without terrain sites has no Terrain scan button', async ({
    page
  }) => {
    await focus(page, 'venus');
    await expect(page.locator('#focusTerrain')).toBeHidden();
  });

  test('has no accessibility violations', async ({ page }) => {
    await focus(page, 'earth');
    await openTerrain(page);

    const { violations } = await new AxeBuilder({ page })
      .include('#terrainView')
      .withTags([
        'wcag2a',
        'wcag2aa',
        'wcag21a',
        'wcag21aa',
        'wcag22aa',
        'best-practice'
      ])
      .analyze();

    expect(
      violations.map(
        ({ id, nodes }) =>
          `${id}: ${nodes.map(({ target }) => target.join(' ')).join(', ')}`
      )
    ).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('stacks the terrain over its options, with no page scroll sideways', async ({
    page
  }) => {
    // The Lock menu is in the Systems sheet here
    await page.locator('#systemsToggle').click();
    await page.selectOption('#lockOn', 'earth');
    await page.locator('#systemsToggle').click();
    await page.waitForTimeout(1200);

    const map = await page.locator('#spaceCanvas').boundingBox();

    await page.touchscreen.tap(
      map!.x + map!.width / 2,
      map!.y + map!.height / 2
    );
    await expect(page.locator('#focusView')).toBeVisible();
    await openTerrain(page);

    const canvas = await page.locator('#terrainCanvas').boundingBox();

    expect(canvas!.width).toBeGreaterThan(300);
    expect(canvas!.y).toBeLessThan(200);
    expect(
      await dialog(page).evaluate((element) => element.scrollWidth)
    ).toBeLessThanOrEqual(390);
  });
});
