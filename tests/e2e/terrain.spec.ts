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

const status = (page: Page) => page.locator('#terrainStatus');
/** Opens the terrain page on a site, and waits for its heights. */
const openTerrain = async (page: Page, site = ''): Promise<void> => {
  await page.goto(`terrain.html${site ? `?site=${site}` : ''}`);
  await expect(page.locator('#terrainTitle')).not.toBeEmpty();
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

test.describe('on a desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('opens on Meteor Crater, drawn in 3D, with its figures', async ({
    page
  }) => {
    await recordFrames(page);

    const errors = collectErrors(page);

    await openTerrain(page);

    await expect(page).toHaveTitle('Terrain scan · Interstellar');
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

  test('opens on the site the address names, and names the site picked', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');
    await expect(page.locator('#terrainTitle')).toHaveText('Jezero Crater');
    await expect(page.getByLabel('Jezero Crater, Mars')).toBeChecked();

    await page.getByLabel('Tranquility Base, Moon').check();
    await expect(page.locator('#terrainTitle')).toHaveText('Tranquility Base');
    await expect(page.locator('#terrainMarks')).toContainText('Eagle');
    await expect(page).toHaveURL(/terrain\.html\?site=apollo-11$/);
    await expect(status(page)).toBeEmpty();
    expect((await readCanvas(page)).drawn).toBeGreaterThan(5000);
  });

  test('an unknown site opens the first', async ({ page }) => {
    await openTerrain(page, 'olympus-mons');
    await expect(page.locator('#terrainTitle')).toHaveText('Meteor Crater');
  });

  test('turns, tilts, switches to the 2D map and reads a place under the pointer', async ({
    page
  }) => {
    await openTerrain(page);

    const start = await readCanvas(page);

    await page.locator('#terrainTurnLeft').click();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(start.sum);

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
    await openTerrain(page);

    const before = await readCanvas(page);

    await page.locator('label[for="terrainContours"]').click();
    await expect(page.locator('#terrainContours')).not.toBeChecked();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);

    await page.locator('label[for="terrainContours"]').click();
    await page.locator('#terrainInterval').selectOption('50');
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);
  });

  test('the grid size, in metres, redraws both views', async ({ page }) => {
    await openTerrain(page, 'jezero');

    const size = page.locator('#terrainGridSize');

    // Auto, then round sizes from the heights' 80 m spacing to 4 squares
    // across the 20 km plot
    await expect(size.locator('option')).toHaveText([
      'Auto (1 km)',
      '100 m',
      '200 m',
      '250 m',
      '500 m',
      '1 km',
      '2 km',
      '2.5 km'
    ]);

    const before = await readCanvas(page);

    await size.selectOption('2000');
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);

    // The 2D map has the grid too
    await page.getByLabel('2D map').check();
    await nextFrames(page);
    await expect(page.locator('#terrainGrid')).toBeEnabled();

    const map = await readCanvas(page);

    await size.selectOption('500');
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(map.sum);
  });

  test('zooms with the buttons and the wheel, and Reset view undoes it', async ({
    page
  }) => {
    await openTerrain(page);

    const start = await readCanvas(page);

    await page.locator('#terrainZoomIn').click();
    await nextFrames(page);

    const zoomed = await readCanvas(page);

    expect(zoomed.sum).not.toBe(start.sum);

    const canvas = await page.locator('#terrainCanvas').boundingBox();

    await page.mouse.move(canvas!.x + 100, canvas!.y + 100);
    await page.mouse.wheel(0, -300);
    await page.mouse.move(0, 0);
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(zoomed.sum);

    await page.locator('#terrainReset').click();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).toBe(start.sum);
  });

  test('highlights the section under the pointer, and a click selects it', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const section = page.locator('#terrainSection');

    // The landing site's section is selected to begin with
    await expect(section).toContainText('Size');
    await expect(section).toContainText('18.4');

    const centre = await section
      .locator('div', { hasText: 'Centre' })
      .textContent();
    const before = await readCanvas(page);
    const canvas = await page.locator('#terrainCanvas').boundingBox();
    const x = canvas!.x + canvas!.width * 0.4;
    const y = canvas!.y + canvas!.height * 0.45;

    await page.mouse.move(x, y);
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);
    await expect(page.locator('#terrainPointer')).toHaveText(
      /^18\.\d{4}° N, 77\.\d{4}° E · -\d,\d{3}(\.\d)? m$/
    );

    await page.mouse.click(x, y);
    await expect(section.locator('div', { hasText: 'Centre' })).not.toHaveText(
      centre!
    );

    // A bigger section is bigger on the ground
    const size = await section
      .locator('div', { hasText: 'Size' })
      .textContent();

    await page.locator('#terrainSectionSize').selectOption('8');
    await expect(section.locator('div', { hasText: 'Size' })).not.toHaveText(
      size!
    );
  });

  test('the arrow keys move the selected section a grid square', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const centre = page
      .locator('#terrainSection div', { hasText: 'Centre' })
      .locator('dd');
    const before = await centre.textContent();

    await page.locator('#terrainCanvas').focus();
    await page.keyboard.press('ArrowRight');
    await expect(centre).not.toHaveText(before!);
    await page.keyboard.press('ArrowLeft');
    await expect(centre).toHaveText(before!);
  });

  test('Auto grid size follows the zoom, and the selected section with it', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const auto = page.locator('#terrainGridSize option').first();
    const size = page
      .locator('#terrainSection div', { hasText: 'Size' })
      .locator('dd');
    const before = await size.textContent();

    await expect(auto).toHaveText('Auto (1 km)');

    for (let i = 0; i < 4; i++) await page.locator('#terrainZoomIn').click();

    // About 20 squares across a fifth of the plot
    await expect(auto).toHaveText('Auto (200 m)');
    await expect(size).not.toHaveText(before!);

    await page.locator('#terrainReset').click();
    await expect(auto).toHaveText('Auto (1 km)');
    await expect(size).toHaveText(before!);
  });

  test('moves the 3D view by Shift-drag, by choice and by Shift and the arrow keys', async ({
    page
  }) => {
    await openTerrain(page);

    const start = await readCanvas(page);
    const canvas = await page.locator('#terrainCanvas').boundingBox();
    const drag = async () => {
      await page.mouse.move(canvas!.x + 200, canvas!.y + 200);
      await page.mouse.down();
      await page.mouse.move(canvas!.x + 260, canvas!.y + 230, { steps: 4 });
      await page.mouse.up();
      await page.mouse.move(0, 0);
      await nextFrames(page);
    };

    await page.keyboard.down('Shift');
    await drag();
    await page.keyboard.up('Shift');

    const moved = await readCanvas(page);

    expect(moved.sum).not.toBe(start.sum);

    // Moving doesn't turn: Reset view puts it back as it was
    await page.locator('#terrainReset').click();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).toBe(start.sum);

    await page.getByLabel('Moves').check();
    await drag();
    expect((await readCanvas(page)).sum).toBe(moved.sum);

    await page.locator('#terrainReset').click();
    await page.locator('#terrainCanvas').focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(start.sum);
  });

  test('Reset selection goes back to the landing site’s section', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const centre = page
      .locator('#terrainSection div', { hasText: 'Centre' })
      .locator('dd');
    const first = await centre.textContent();
    const canvas = await page.locator('#terrainCanvas').boundingBox();

    await page.mouse.click(
      canvas!.x + canvas!.width * 0.4,
      canvas!.y + canvas!.height * 0.45
    );
    await expect(centre).not.toHaveText(first!);
    await page.locator('#terrainSectionReset').click();
    await expect(centre).toHaveText(first!);
  });

  test('shades steep ground in both views, and counts it in the selected section', async ({
    page
  }) => {
    await openTerrain(page);

    const section = page.locator('#terrainSection');
    const term = section.locator('dt', { hasText: 'Steeper than' });
    const share = section
      .locator('div', { hasText: 'Steeper than' })
      .locator('dd');

    await expect(section).toContainText('Steepest slope');
    await expect(term).toHaveText('Steeper than 15°');

    const before = await readCanvas(page);

    await page.locator('label[for="terrainSteep"]').click();
    await expect(page.locator('#terrainSteep')).toBeChecked();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);

    const at15 = await share.textContent();

    await page.locator('#terrainSlopeLimit').selectOption('5');
    await expect(term).toHaveText('Steeper than 5°');
    await expect(share).not.toHaveText(at15!);

    await page.getByLabel('2D map').check();
    await nextFrames(page);

    const shaded = await readCanvas(page);

    await page.locator('label[for="terrainSteep"]').click();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(shaded.sum);
  });

  test('shows the landing ellipse at Jezero, with its share of steep ground', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const ellipse = page.locator('#terrainMarks li', {
      hasText: 'Landing ellipse'
    });

    await expect(ellipse).toContainText(
      '7.7 km × 6.6 km, centred 18.4663° N, 77.4298° E'
    );
    await expect(ellipse).toContainText('drawn long side east–west');

    const share = ellipse.locator('span', { hasText: 'steeper than' });

    await expect(share).toHaveText(/^[\d.]+% steeper than 15°$/);

    const at15 = await share.textContent();

    await page.locator('#terrainSlopeLimit').selectOption('5');
    await expect(share).toHaveText(/steeper than 5°$/);
    await expect(share).not.toHaveText(at15!);

    // Steep ground is shaded by grid square, so a finer grid shades finer
    await page.locator('label[for="terrainSteep"]').click();
    await nextFrames(page);

    const coarse = await readCanvas(page);

    await page.locator('#terrainGridSize').selectOption('100');
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(coarse.sum);
  });

  test('lights the ground seen from a viewpoint, set by a click or by Enter', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const figures = page.locator('#terrainViewpoint');
    const figure = (term: string) =>
      figures.locator('div', { hasText: term }).locator('dd');
    const percent = async () =>
      Number.parseFloat((await figure('Ground seen').textContent())!);
    const selected = page
      .locator('#terrainSection div', { hasText: 'Centre' })
      .locator('dd');

    await expect(figures).toContainText('Turn on Visible ground');

    const before = await readCanvas(page);

    // From the landing site, 2 m up, to begin with
    await page.locator('label[for="terrainSeen"]').click();
    await expect(figure('Where')).toHaveText('18.4447° N, 77.4508° E');
    await expect(figure('Eye height')).toHaveText('2 m above the ground');
    await expect(figure('Ground seen')).toHaveText(/^[\d.]+% of the plot$/);
    await expect(figure('Farthest seen')).toHaveText(/km$/);
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);

    // Higher up sees more
    const low = await percent();

    await page.locator('#terrainEyeHeight').selectOption('1000');
    await expect(figure('Eye height')).toHaveText('1 km above the ground');
    expect(await percent()).toBeGreaterThan(low);

    // A click sets it, and doesn't select
    const centre = await selected.textContent();
    const canvas = await page.locator('#terrainCanvas').boundingBox();

    await page.getByLabel('Sets the viewpoint').check();
    await page.mouse.click(
      canvas!.x + canvas!.width * 0.4,
      canvas!.y + canvas!.height * 0.45
    );
    await expect(figure('Where')).not.toHaveText('18.4447° N, 77.4508° E');
    await expect(selected).toHaveText(centre!);
    await expect(page).toHaveURL(
      /&visible=on&viewpoint=[\d.]+,[\d.]+&eye=1000$/
    );

    // Enter puts it on the selected section's centre
    await page.locator('#terrainCanvas').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(figure('Where')).toHaveText((await selected.textContent())!);
  });

  test('sees nothing from a viewpoint on a missing cell, and goes on drawing', async ({
    page
  }) => {
    const errors: Error[] = [];

    page.on('pageerror', (error) => errors.push(error));
    // Jezero's one missing cell
    await openTerrain(page, 'jezero&visible=on&viewpoint=90,141');

    const figures = page.locator('#terrainViewpoint');

    await expect(
      figures.locator('div', { hasText: 'Ground seen' }).locator('dd')
    ).toHaveText('0% of the plot');
    expect(errors).toEqual([]);
  });

  test('draws Perseverance’s route at Jezero, and profiles it', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const route = page.locator('#terrainMarks li', {
      hasText: 'Perseverance’s route'
    });
    const figures = page.locator('#terrainProfile');

    await expect(route).toContainText('45.2 km driven, sols 14 to 2022');
    await expect(route).toContainText(/Steepest grade [\d.]+°/);
    await expect(
      route.getByRole('link', { name: 'NASA/JPL-Caltech' })
    ).toHaveAttribute('href', /science\.nasa\.gov/);
    await expect(page.locator('#terrainRoute')).toBeChecked();

    const drawn = await readCanvas(page);

    await page.locator('label[for="terrainRoute"]').click();
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(drawn.sum);
    await page.locator('label[for="terrainRoute"]').click();

    // Its heights, along the whole drive
    await page.locator('#terrainRouteProfile').click();
    await expect(figures.locator('div', { hasText: 'Length' })).toHaveText(
      /^Length[\d.]+ km$/
    );
    await expect(page.locator('#terrainProfileChart polyline')).toHaveCount(1);
    await expect(page).toHaveURL(/&profile=route$/);

    await page.reload();
    await expect(status(page)).toBeEmpty();
    await expect(figures).toContainText('Steepest grade');

    // Meteor Crater has no route
    await page.getByLabel('Meteor Crater, Earth').check();
    await expect(page.locator('#terrainTitle')).toHaveText('Meteor Crater');
    await expect(page.locator('#terrainRoute')).toBeDisabled();
    await expect(page.locator('#terrainRouteProfile')).toBeDisabled();
    await expect(page.locator('#terrainMarks')).not.toContainText('route');
  });

  test('lights the terrain by the Sun at a moment, with its shadows', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const figures = page.locator('#terrainSunFacts');
    const figure = (term: string) =>
      figures.locator('div', { hasText: term }).locator('dd');
    const unlit = await readCanvas(page);

    await expect(figures).toContainText('Turn on Sunlight');

    // Today, in the plot's mid-afternoon
    await page.locator('label[for="terrainSun"]').click();
    await expect(figure('Local solar time')).toHaveText(/^(14:5\d|15:0\d)$/);
    await expect(page.locator('#terrainSunTimeOut')).toHaveText(/ local$/);
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(unlit.sum);

    // A tenth of a sol (2.4 local hours) on, or back on days when 15:00 sits
    // in the last tenth of the slider: the Sun moves, and the shadows with it
    const afternoon = await readCanvas(page);
    const time = page.locator('#terrainSunTime');
    const value = Number(await time.inputValue());
    const later = value <= 900;

    await time.fill(String(later ? value + 100 : value - 100));
    await expect(figure('Local solar time')).toHaveText(
      later ? /^1[78]:\d\d$/ : /^1[23]:\d\d$/
    );
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(afternoon.sum);
    await expect(page).toHaveURL(/&sun=\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
  });

  test('opens on the Sun at Perseverance’s landing, as Mars24 has it, and at night', async ({
    page
  }) => {
    await openTerrain(page, 'jezero&sun=2021-02-18T20:55Z');

    const figure = (term: string) =>
      page.locator('#terrainSunFacts div', { hasText: term }).locator('dd');

    await expect(page.locator('#terrainSun')).toBeChecked();
    await expect(page.locator('#terrainSunDate')).toHaveValue('2021-02-18');
    await expect(figure('Moment')).toHaveText('2021-02-18 20:55 UTC');
    // Mars24 at the landing site: 15:26 local true solar time, the Sun
    // 37.0° up, in the west. The figures are over the plot's centre, 9 km west
    await expect(figure('Local solar time')).toHaveText('15:26');
    await expect(figure('Sun height')).toHaveText(/^37(\.\d)?°$/);
    await expect(figure('Sun from')).toHaveText(/^258\.\d° W$/);
    await expect(figure('Ground in shadow')).toHaveText(/^[\d.]+%$/);

    // Local midnight
    await openTerrain(page, 'jezero&sun=2021-02-19T05:43Z');
    await expect(figure('Sun height')).toHaveText(
      /^Set, [\d.]+° below the horizon$/
    );
  });

  test('draws a profile by two clicks, or Enter at two sections, and clears it', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const figures = page.locator('#terrainProfile');
    const clear = page.locator('#terrainProfileClear');
    const canvas = await page.locator('#terrainCanvas').boundingBox();
    const click = (x: number, y: number) =>
      page.mouse.click(
        canvas!.x + canvas!.width * x,
        canvas!.y + canvas!.height * y
      );
    const centre = page
      .locator('#terrainSection div', { hasText: 'Centre' })
      .locator('dd');
    const selected = await centre.textContent();

    await expect(figures).toContainText('Pick Draws a profile');
    await expect(clear).toBeDisabled();

    await page.getByLabel('Draws a profile').check();
    await click(0.4, 0.45);
    await expect(figures).toContainText('Click where it ends');
    await click(0.6, 0.55);
    await expect(figures).toContainText('Length');
    await expect(figures).toContainText('Rise');
    await expect(figures).toContainText('Steepest grade');
    await expect(page.locator('#terrainProfileChart polyline')).toHaveCount(1);
    // Clicking draws, and doesn't select
    await expect(centre).toHaveText(selected!);

    await clear.click();
    await expect(figures).toContainText('Click where it starts');
    await expect(page.locator('#terrainProfileChart svg')).toHaveCount(0);

    // From section to section, two 1 km grid squares east
    await page.locator('#terrainCanvas').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(figures.locator('div', { hasText: 'Length' })).toHaveText(
      'Length2 km'
    );
  });

  test('keeps the view in the address, and opens on it again', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    const canvas = await page.locator('#terrainCanvas').boundingBox();

    await page.locator('#terrainGridSize').selectOption('500');
    await page.locator('#terrainSectionSize').selectOption('2');
    await page.locator('label[for="terrainSteep"]').click();
    await page.locator('#terrainZoomIn').click();
    await page.mouse.click(
      canvas!.x + canvas!.width * 0.4,
      canvas!.y + canvas!.height * 0.45
    );
    await page.getByLabel('Draws a profile').check();
    await page.mouse.click(
      canvas!.x + canvas!.width * 0.45,
      canvas!.y + canvas!.height * 0.5
    );
    await page.mouse.click(
      canvas!.x + canvas!.width * 0.55,
      canvas!.y + canvas!.height * 0.5
    );
    await expect(page).toHaveURL(
      // eslint-disable-next-line @stylistic/max-len -- one regex, readable as the URL it matches
      /\?site=jezero&grid=500&section=2&steep=on&zoom=1\.5,0,0&select=[\d.]+,[\d.]+&profile=[\d.]+,[\d.]+,[\d.]+,[\d.]+$/
    );

    const section = await page.locator('#terrainSection').textContent();

    await page.reload();
    await expect(status(page)).toBeEmpty();
    await expect(page.locator('#terrainSection')).toHaveText(section!);
    await expect(page.locator('#terrainGridSize')).toHaveValue('500');
    await expect(page.locator('#terrainSectionSize')).toHaveValue('2');
    await expect(page.locator('#terrainSteep')).toBeChecked();
    await expect(page.locator('#terrainProfile')).toContainText('Length');
  });

  test('ignores values in the address it can’t use', async ({ page }) => {
    await page.goto(
      'terrain.html?site=jezero&grid=7&section=99&zoom=a,b,c&select=1e9,-1e9&profile=x'
    );
    await expect(page.locator('#terrainTitle')).toHaveText('Jezero Crater');
    await expect(status(page)).toBeEmpty();
    await expect(page.locator('#terrainGridSize')).toHaveValue('0');
    await expect(page.locator('#terrainSectionSize')).toHaveValue('4');
    // The selection, put back on the plot
    await expect(page.locator('#terrainSection')).toContainText('Size');
    await expect(page.locator('#terrainProfile')).toContainText(
      'Pick Draws a profile'
    );
  });

  test('has no accessibility violations, with every figure showing', async ({
    page
  }) => {
    // Jezero, with its route, ellipse, profile, steep and visible ground
    await openTerrain(page, 'jezero&profile=route&steep=on&visible=on');
    await expect(page.locator('#terrainViewpoint')).toContainText(
      'Ground seen'
    );

    const { violations } = await new AxeBuilder({ page })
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

test.describe('from the map', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the focus view links Earth, the Moon and Mars to their sites, and not Venus', async ({
    page
  }) => {
    await recordFrames(page);
    await openApp(page);

    for (const [id, site] of [
      ['earth', 'meteor-crater'],
      ['moon', 'apollo-11'],
      ['mars', 'jezero'],
      ['venus', '']
    ]) {
      await lockOn(page, id!);
      await page.waitForTimeout(1200);

      const box = await page.locator('#spaceCanvas').boundingBox();

      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect
        .poll(() => readApp(page, (app) => app.FOCUSED_CELESTIAL_BODY?.id))
        .toBe(id);

      const link = page.locator('#focusTerrain');

      if (site) {
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute('href', `terrain.html?site=${site}`);
      } else {
        await expect(link).toBeHidden();
      }

      await page.locator('#focusClose').click();
      await page.waitForTimeout(1200);
    }
  });
});

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: true });

  test('pinching zooms, two fingers move it, and neither selects', async ({
    page
  }) => {
    await openTerrain(page, 'jezero');

    // Real touches, through Chrome, as Playwright has no two-finger gestures
    const cdp = await page.context().newCDPSession(page);
    const box = (await page.locator('#terrainCanvas').boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: [number, number][]
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id }))
      });
    const auto = page.locator('#terrainGridSize option').first();
    const centre = page
      .locator('#terrainSection div', { hasText: 'Centre' })
      .locator('dd');
    const selected = await centre.textContent();

    await expect(auto).toHaveText('Auto (1 km)');
    await touch('touchStart', [
      [x - 20, y],
      [x + 20, y]
    ]);

    for (const d of [40, 80, 120, 160]) {
      await touch('touchMove', [
        [x - d, y],
        [x + d, y]
      ]);
    }

    await touch('touchEnd', []);
    await expect(auto).not.toHaveText('Auto (1 km)');

    const zoomed = await auto.textContent();

    await nextFrames(page);

    const before = await readCanvas(page);

    await touch('touchStart', [
      [x - 50, y],
      [x + 50, y]
    ]);

    for (const dy of [20, 40, 60]) {
      await touch('touchMove', [
        [x - 50, y + dy],
        [x + 50, y + dy]
      ]);
    }

    await touch('touchEnd', []);
    await nextFrames(page);
    expect((await readCanvas(page)).sum).not.toBe(before.sum);
    await expect(auto).toHaveText(zoomed!);
    await expect(centre).toHaveText(selected!);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('stacks the terrain over its options, with no page scroll sideways', async ({
    page
  }) => {
    await openTerrain(page);

    const canvas = await page.locator('#terrainCanvas').boundingBox();

    expect(canvas!.width).toBeGreaterThan(300);
    expect(canvas!.y).toBeLessThan(250);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(390);

    // The figures under it can be scrolled to
    await page.locator('#terrainCredit').scrollIntoViewIfNeeded();
    await expect(page.locator('#terrainCredit')).toBeInViewport();
  });
});
