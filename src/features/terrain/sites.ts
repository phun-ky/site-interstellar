import {
  cellToMap,
  createGrid,
  equirectangular,
  inverseEquirectangular,
  inverseMercator,
  mapToCell,
  mercator,
  type GeoTransformInterface,
  type GridInterface,
  type GridPositionInterface
} from '@interstellar-tools/maps';
import type { Radians } from '@interstellar-tools/types';

import SITES_JSON from './sites.json';

/**
 * A terrain site the terrain view shows: a grid of heights round a place on
 * a body, made by `scripts/terrain/make-sites.mjs`, which says where each
 * comes from.
 */
export type TerrainSiteType = {
  id: string;
  /** The body it is on, by id. */
  body: string;
  name: string;
  /** What it is, such as "Impact crater". */
  kind: string;
  /** What heights are measured from, such as "sea level". */
  heightReference: string;
  rows: number;
  columns: number;
  /** Size of a cell on the ground, in m. */
  cellSize: { x: number; y: number };
  /** The lowest height, and the step between stored heights, in m. */
  min: number;
  step: number;
  /** The map the grid lies on: R in m, angles in radians. */
  projection: {
    name: 'mercator' | 'equirectangular';
    R: number;
    lambda0?: number;
    phi1?: number;
  };
  /** Where the grid's cells' centres lie on that map. */
  transform: GeoTransformInterface;
  /** Places to mark, in degrees. */
  markers: { name: string; latitude: number; longitude: number }[];
  /**
   * Areas to mark, such as a landing ellipse: the centre in degrees, the
   * long and short axes in m, and the long one's turn, in degrees clockwise
   * from north, or null where it isn't published.
   */
  ellipses?: {
    name: string;
    latitude: number;
    longitude: number;
    length: number;
    width: number;
    azimuth: number | null;
  }[];
  credit: { text: string; url: string };
};

export const TERRAIN_SITES = SITES_JSON as TerrainSiteType[];

/** The stored value of a missing cell. */
const MISSING = 65535;
const DEG = Math.PI / 180;
const PROJECTIONS = {
  mercator: { forward: mercator, inverse: inverseMercator },
  equirectangular: { forward: equirectangular, inverse: inverseEquirectangular }
};

/**
 * A site's grid of heights, from its stored file's bytes.
 *
 * @param {TerrainSiteType} site - The site.
 * @param {ArrayBuffer} buffer - Its `.u16` file: Uint16 steps from `min`, little-endian.
 * @returns {GridInterface} The heights, in m, missing cells NaN.
 */
export const decodeHeights = (
  { rows, columns, cellSize, min, step }: TerrainSiteType,
  buffer: ArrayBuffer
): GridInterface => {
  // shortcut: read in the platform's byte order, little-endian in every
  // browser the site supports; use a DataView if a big-endian one turns up
  const steps = new Uint16Array(buffer);

  return createGrid({
    rows,
    columns,
    values: Float64Array.from(steps, (q) =>
      q === MISSING ? NaN : min + q * step
    ),
    cellSize
  });
};

/**
 * Loads a site's heights, from the web root as `src/assets` is copied there.
 *
 * @param {TerrainSiteType} site - The site.
 * @returns {Promise<GridInterface>} Its heights.
 */
export const loadHeights = async (
  site: TerrainSiteType
): Promise<GridInterface> => {
  const response = await fetch(`terrain/${site.id}.u16`);

  if (!response.ok) {
    throw new Error(`Terrain ${site.id}: HTTP ${response.status}`);
  }

  return decodeHeights(site, await response.arrayBuffer());
};

/**
 * Where a latitude and longitude falls on a site's grid.
 *
 * @param {TerrainSiteType} site - The site.
 * @param {number} latitude - In degrees, north positive.
 * @param {number} longitude - In degrees, east positive.
 * @returns {GridPositionInterface} Its row and column, fractional; off the grid if outside it.
 */
export const siteCell = (
  { projection, transform }: TerrainSiteType,
  latitude: number,
  longitude: number
): GridPositionInterface => {
  const { name, R, ...options } = projection;

  return mapToCell(
    transform,
    PROJECTIONS[name].forward(
      (latitude * DEG) as Radians,
      (longitude * DEG) as Radians,
      R,
      options as { lambda0?: Radians; phi1?: Radians }
    )
  );
};

/**
 * The latitude and longitude of a place on a site's grid.
 *
 * @param {TerrainSiteType} site - The site.
 * @param {GridPositionInterface} position - Its row and column, fractional.
 * @returns {{ latitude: number, longitude: number }} In degrees.
 */
export const siteCoordinates = (
  { projection, transform }: TerrainSiteType,
  position: GridPositionInterface
): { latitude: number; longitude: number } => {
  const { name, R, ...options } = projection;
  const { x, y } = cellToMap(transform, position);
  const { phi, lambda } = PROJECTIONS[name].inverse(
    x,
    y,
    R,
    options as { lambda0?: Radians; phi1?: Radians }
  );

  return { latitude: phi / DEG, longitude: lambda / DEG };
};
