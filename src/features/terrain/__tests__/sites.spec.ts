import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import {
  decodeHeights,
  getTerrainSites,
  loadHeights,
  siteCell,
  siteCoordinates,
  TERRAIN_SITES
} from '../sites';

const close = (a: number, b: number, eps: number) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const meteor = getTerrainSites('earth')[0]!;
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('getTerrainSites', () => {
  test('finds a site on each of Earth, the Moon and Mars, and none elsewhere', () => {
    assert.deepEqual(
      ['earth', 'moon', 'mars'].map((body) =>
        getTerrainSites(body).map(({ name }) => name)
      ),
      [['Meteor Crater'], ['Tranquility Base'], ['Jezero Crater']]
    );
    assert.deepEqual(getTerrainSites('venus'), []);
  });
});

describe('decodeHeights', () => {
  test('reads steps from the lowest height, and 65535 as missing', () => {
    const site = { ...meteor, rows: 1, columns: 3 };
    const grid = decodeHeights(
      site,
      Uint16Array.from([0, 65534, 65535]).buffer
    );

    assert.equal(grid.values[0], site.min);
    close(grid.values[1]!, site.min + site.step * 65534, 1e-9);
    assert.ok(Number.isNaN(grid.values[2]!));
    assert.deepEqual(grid.cellSize, site.cellSize);
  });

  test('refuses a file of the wrong size', () => {
    assert.throws(
      () => decodeHeights(meteor, new Uint16Array(10).buffer),
      RangeError
    );
  });
});

describe('loadHeights', () => {
  test('fetches the site’s file from the web root', async () => {
    let asked = '';

    globalThis.fetch = (async (url: string) => {
      asked = url;

      return new Response(new Uint16Array(256 * 256).buffer);
    }) as typeof fetch;

    const grid = await loadHeights(meteor);

    assert.equal(asked, 'terrain/meteor-crater.u16');
    assert.equal(grid.rows, 256);
  });

  test('says which site failed to load', async () => {
    globalThis.fetch = (async () =>
      new Response(null, { status: 404 })) as typeof fetch;

    await assert.rejects(loadHeights(meteor), /meteor-crater: HTTP 404/);
  });
});

describe('siteCell and siteCoordinates', () => {
  test('put each site’s markers on its grid', () => {
    for (const site of TERRAIN_SITES) {
      for (const { latitude, longitude } of site.markers) {
        const { row, column } = siteCell(site, latitude, longitude);

        assert.ok(row >= 0 && row <= site.rows - 1, `${site.id} row ${row}`);
        assert.ok(
          column >= 0 && column <= site.columns - 1,
          `${site.id} column ${column}`
        );
      }
    }

    // Meteor Crater's grid is centred on its marker
    const centre = siteCell(meteor, 35.0275, -111.0225);

    close(centre.row, 127.5, 0.5);
    close(centre.column, 127.5, 0.5);
  });

  test('undo each other, on every site', () => {
    for (const site of TERRAIN_SITES) {
      for (const position of [
        { row: 0, column: 0 },
        { row: 255, column: 255 },
        { row: 17.25, column: 200.5 }
      ]) {
        const { latitude, longitude } = siteCoordinates(site, position);
        const back = siteCell(site, latitude, longitude);

        close(back.row, position.row, 1e-6);
        close(back.column, position.column, 1e-6);
      }
    }
  });
});
