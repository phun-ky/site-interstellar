// Make the terrain view's sites: a window of an elevation model round each,
// averaged down to SIZE × SIZE cells, written as heights in
// src/assets/terrain/<id>.u16 and described in src/features/terrain/sites.json.
// The site ships these files and loads nothing from the sources.
//
// Heights are Uint16 steps from the site's lowest height, `min + q × step`,
// little-endian, row 0 at the north; 65535 is a missing cell.
//
// Usage: node scripts/terrain/make-sites.mjs [id ...]
import {
  cellToMap,
  equirectangular,
  inverseEquirectangular,
  inverseMercator,
  mapToCell,
  mercator
} from '@interstellar-tools/maps';

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { httpReader, openTiff } from './tiff.mjs';

/** Cells along each side of a site's grid. */
const SIZE = 256;
const MISSING = 65535;
const SITES_JSON = 'src/features/terrain/sites.json';
const ASSETS = 'src/assets/terrain';
const DEG = Math.PI / 180;
const PROJECTIONS = {
  mercator: { forward: mercator, inverse: inverseMercator },
  equirectangular: { forward: equirectangular, inverse: inverseEquirectangular }
};
const AWS_TERRAIN =
  'https://s3.amazonaws.com/elevation-tiles-prod/geotiff/{z}/{x}/{y}.tif';
/**
 * Terrain Tiles on AWS at one zoom, as one raster: 2^z × 512 pixels a side
 * on the Web Mercator map.
 */
const awsTiles = async (zoom) => {
  const R = 6378137;
  const tile = 512;
  const side = 2 ** zoom * tile;
  const cell = (2 * Math.PI * R) / side;
  const tiles = new Map();
  const open = (x, y) => {
    const key = `${x}/${y}`;

    if (!tiles.has(key)) {
      const url = AWS_TERRAIN.replace('{z}', zoom)
        .replace('{x}', x)
        .replace('{y}', y);

      tiles.set(key, openTiff(httpReader(url)));
    }

    return tiles.get(key);
  };

  return {
    width: side,
    height: side,
    transform: {
      origin: { x: -Math.PI * R + cell / 2, y: Math.PI * R - cell / 2 },
      cellSize: { x: cell, y: cell }
    },
    readWindow: async (column, row, w, h) => {
      const out = new Float32Array(w * h);

      for (let ty = Math.floor(row / tile); ty * tile < row + h; ty++) {
        for (let tx = Math.floor(column / tile); tx * tile < column + w; tx++) {
          const c0 = Math.max(column, tx * tile);
          const r0 = Math.max(row, ty * tile);
          const c1 = Math.min(column + w, (tx + 1) * tile);
          const r1 = Math.min(row + h, (ty + 1) * tile);
          const part = await (
            await open(tx, ty)
          ).readWindow(c0 - tx * tile, r0 - ty * tile, c1 - c0, r1 - r0);

          for (let r = r0; r < r1; r++) {
            out.set(
              part.subarray((r - r0) * (c1 - c0), (r - r0 + 1) * (c1 - c0)),
              (r - row) * w + (c0 - column)
            );
          }
        }
      }

      return out;
    }
  };
};
/**
 * The sites. `window` is the source pixels read round `centre`, averaged by
 * `window / SIZE`; `bounds` are the source's own edges, in degrees, as its
 * label or catalogue gives them, to check the projection against.
 */
const SITES = [
  {
    id: 'meteor-crater',
    body: 'earth',
    name: 'Meteor Crater',
    kind: 'Impact crater',
    heightReference: 'sea level',
    centre: { latitude: 35.0275, longitude: -111.0225 },
    window: 1024,
    projection: { name: 'mercator', R: 6378137 },
    source: () => awsTiles(14),
    markers: [
      { name: 'Crater centre', latitude: 35.0275, longitude: -111.0225 }
    ],
    credit: {
      text: 'Terrain Tiles on AWS: United States 3DEP (formerly NED) terrain data courtesy of the U.S. Geological Survey',
      url: 'https://registry.opendata.aws/terrain-tiles/'
    }
  },
  {
    id: 'apollo-11',
    body: 'moon',
    name: 'Tranquility Base',
    kind: 'Landing site, Apollo 11',
    heightReference: 'the Moon’s 1737.4 km reference sphere',
    centre: { latitude: 0.6741, longitude: 23.473 },
    window: 1024,
    projection: {
      name: 'equirectangular',
      R: 1737400,
      lambda0: 180 * DEG,
      phi1: 1 * DEG
    },
    bounds: {
      north: 1.2365388,
      south: 0.314609,
      west: 23.3722758,
      east: 23.5115296
    },
    source: async () =>
      openTiff(
        httpReader(
          'https://pds.lroc.im-ldi.com/data/LRO-L-LROC-5-RDR-V1.0/LROLRC_2001/DATA/SDP/NAC_DTM/APOLLO11/NAC_DTM_APOLLO11.TIF'
        )
      ),
    markers: [{ name: 'Eagle', latitude: 0.6741, longitude: 23.473 }],
    credit: {
      text: 'LROC NAC DTM of the Apollo 11 landing site: NASA/GSFC/Arizona State University',
      url: 'https://data.lroc.im-ldi.com/lroc/view_rdr_product/NAC_DTM_APOLLO11'
    }
  },
  {
    id: 'jezero',
    body: 'mars',
    name: 'Jezero Crater',
    kind: 'Landing site, Perseverance',
    heightReference: 'Mars’s 3396.19 km reference sphere',
    centre: { latitude: 18.43, longitude: 77.36 },
    window: 1024,
    projection: { name: 'equirectangular', R: 3396190 },
    bounds: { north: 18.87, south: 18.09, west: 76.98, east: 77.6 },
    source: async () =>
      openTiff(
        httpReader(
          'https://astrogeo-ard.s3-us-west-2.amazonaws.com/mars/mro/ctx/controlled/usgs/K23_062530_1986_XN_18N282W__K23_062319_1986_XN_18N282W/K23_062530_1986_XN_18N282W__K23_062319_1986_XN_18N282W_dtm.tif'
        )
      ),
    markers: [
      {
        name: 'Octavia E. Butler Landing',
        latitude: 18.4447,
        longitude: 77.4508
      }
    ],
    // Perseverance's landing ellipse: 7.7 km × 6.6 km (NASA/JPL, PIA24350),
    // centred at 18.4663° N, 77.4298° E (Cheng et al. 2021,
    // doi:10.1029/2020EA001560). Its turn isn't published, so it's null
    ellipses: [
      {
        name: 'Landing ellipse',
        latitude: 18.4663,
        longitude: 77.4298,
        length: 7700,
        width: 6600,
        azimuth: null
      }
    ],
    credit: {
      text: 'CTX DTM K23_062530 / K23_062319: NASA/JPL/MSSS, USGS Astrogeology Analysis Ready Data',
      url: 'https://stac.astrogeology.usgs.gov/arddocs/data/mars/ctxdtms/'
    }
  }
];

/** Block means of `factor` × `factor` source cells, leaving out missing ones. */
export const average = (values, side, factor) => {
  const out = new Float64Array((side / factor) ** 2);

  for (let row = 0; row < side / factor; row++) {
    for (let column = 0; column < side / factor; column++) {
      let sum = 0;
      let n = 0;

      for (let r = 0; r < factor; r++) {
        for (let c = 0; c < factor; c++) {
          const v = values[(row * factor + r) * side + column * factor + c];

          if (!Number.isNaN(v)) {
            sum += v;
            n++;
          }
        }
      }

      out[row * (side / factor) + column] = n ? sum / n : NaN;
    }
  }

  return out;
};

/** Heights as Uint16 steps from the lowest, missing as 65535. */
export const quantize = (values) => {
  let min = Infinity;
  let max = -Infinity;

  for (const v of values) {
    if (v < min) min = v;

    if (v > max) max = v;
  }

  if (min > max) throw new Error('No heights to quantize');

  const step = max > min ? (max - min) / (MISSING - 1) : 1;
  const steps = Uint16Array.from(values, (v) =>
    Number.isNaN(v) ? MISSING : Math.round((v - min) / step)
  );

  return { min, step, steps };
};

const makeSite = async (site) => {
  const { forward, inverse } = PROJECTIONS[site.projection.name];
  const { R, ...options } = site.projection;
  const source = await site.source();
  const toDeg = ({ phi, lambda }) => ({
    latitude: phi / DEG,
    longitude: lambda / DEG
  });
  const at = (row, column) => {
    const { x, y } = cellToMap(source.transform, { row, column });

    return toDeg(inverse(x, y, R, options));
  };

  if (site.bounds) {
    const nw = at(-0.5, -0.5);
    const se = at(source.height - 0.5, source.width - 0.5);

    for (const [name, got, want] of [
      ['north', nw.latitude, site.bounds.north],
      ['south', se.latitude, site.bounds.south],
      ['west', nw.longitude, site.bounds.west],
      ['east', se.longitude, site.bounds.east]
    ]) {
      if (Math.abs(got - want) > 0.01) {
        throw new Error(`${site.id}: ${name} edge ${got}°, expected ${want}°`);
      }
    }
  }

  const centre = mapToCell(
    source.transform,
    forward(site.centre.latitude * DEG, site.centre.longitude * DEG, R, options)
  );
  const clamp = (v, size) => Math.min(Math.max(v, 0), size - site.window);
  const column = clamp(
    Math.round(centre.column - site.window / 2),
    source.width
  );
  const row = clamp(Math.round(centre.row - site.window / 2), source.height);
  const factor = site.window / SIZE;

  if (!Number.isInteger(factor)) {
    throw new Error(
      `${site.id}: window ${site.window} isn't a multiple of ${SIZE}`
    );
  }

  console.log(`${site.id}: reading ${site.window}² from ${column}, ${row}`);

  const heights = average(
    await source.readWindow(column, row, site.window, site.window),
    site.window,
    factor
  );
  const { min, step, steps } = quantize(heights);
  // The averaged cells' centres: the middle of each block of source pixels
  const origin = cellToMap(source.transform, {
    row: row + (factor - 1) / 2,
    column: column + (factor - 1) / 2
  });
  const transform = {
    origin,
    cellSize: {
      x: source.transform.cellSize.x * factor,
      y: source.transform.cellSize.y * factor
    }
  };
  // Cells' size on the ground at the grid's middle, from the projection
  const mid = (SIZE - 1) / 2;
  const middle = (r, c) => {
    const { x, y } = cellToMap(transform, { row: r, column: c });

    return inverse(x, y, R, options);
  };
  const a = middle(mid, mid);
  const east = middle(mid, mid + 1);
  const south = middle(mid + 1, mid);
  const cellSize = {
    x: R * Math.cos(a.phi) * Math.abs(east.lambda - a.lambda),
    y: R * Math.abs(a.phi - south.phi)
  };
  const missing = steps.filter((q) => q === MISSING).length;

  mkdirSync(ASSETS, { recursive: true });
  writeFileSync(`${ASSETS}/${site.id}.u16`, new Uint8Array(steps.buffer));
  console.log(
    `${site.id}: ${SIZE}² cells of ${cellSize.x.toFixed(2)} × ${cellSize.y.toFixed(2)} m, heights ${min.toFixed(1)} to ${(min + step * (MISSING - 1)).toFixed(1)} m, ${missing} missing`
  );

  return {
    id: site.id,
    body: site.body,
    name: site.name,
    kind: site.kind,
    heightReference: site.heightReference,
    rows: SIZE,
    columns: SIZE,
    cellSize,
    min,
    step,
    projection: site.projection,
    transform,
    markers: site.markers,
    ...(site.ellipses && { ellipses: site.ellipses }),
    credit: site.credit
  };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2);

  let existing = [];

  try {
    existing = JSON.parse(readFileSync(SITES_JSON, 'utf8'));
  } catch {
    // None made yet
  }

  const made = new Map(existing.map((site) => [site.id, site]));

  for (const site of SITES) {
    if (only.length === 0 || only.includes(site.id)) {
      made.set(site.id, await makeSite(site));
    }
  }

  mkdirSync(dirname(SITES_JSON), { recursive: true });
  writeFileSync(
    SITES_JSON,
    `${JSON.stringify(
      SITES.map(({ id }) => made.get(id)).filter(Boolean),
      null,
      2
    )}\n`
  );
}
