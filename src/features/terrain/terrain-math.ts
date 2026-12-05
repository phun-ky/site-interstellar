import {
  slopeGrid,
  type GridInterface,
  type GridPositionInterface
} from '@interstellar-tools/maps';

/**
 * Grid lines, in the 3D view's mesh rows and columns: through `origin`,
 * `step` apart, so a step is the same distance on the ground both ways.
 */
export type GridLinesType = {
  origin: GridPositionInterface;
  step: { row: number; column: number };
};

/** A position on the full grid, in mesh rows and columns (see `downsample`). */
export const toMesh = (
  { row, column }: GridPositionInterface,
  factor: number
): GridPositionInterface => ({
  row: (row - (factor - 1) / 2) / factor,
  column: (column - (factor - 1) / 2) / factor
});

/** A position in mesh rows and columns, on the full grid: `toMesh`'s inverse. */
export const fromMesh = (
  { row, column }: GridPositionInterface,
  factor: number
): GridPositionInterface => ({
  row: row * factor + (factor - 1) / 2,
  column: column * factor + (factor - 1) / 2
});

/**
 * The lines from `from` to `to`, both included, of a set `step` apart
 * through `origin`.
 *
 * @param {number} origin - A line.
 * @param {number} step - The distance between lines, > 0.
 * @param {number} from - The first place to look.
 * @param {number} to - The last place to look.
 * @returns {number[]} The lines, in order.
 */
export const linesBetween = (
  origin: number,
  step: number,
  from: number,
  to: number
): number[] => {
  const lines: number[] = [];

  for (
    let k = Math.ceil((from - origin) / step);
    origin + k * step <= to;
    k++
  ) {
    lines.push(origin + k * step);
  }

  return lines;
};

/** A section's edges, in mesh rows and columns. */
export type SectionType = {
  row0: number;
  row1: number;
  column0: number;
  column1: number;
};

/**
 * A section of the grid round a place: `size` × `size` grid squares, cut at
 * the mesh's edges. An even size is centred on the crossing of grid lines
 * nearest the place, an odd one on the square it is in.
 *
 * @param {GridPositionInterface} position - The place, in mesh rows and columns.
 * @param {GridLinesType} lines - The grid lines.
 * @param {{ rows: number, columns: number }} mesh - The mesh's size.
 * @param {number} size - Grid squares a side, a whole number ≥ 1.
 * @returns {SectionType} Its edges.
 */
export const sectionArea = (
  position: GridPositionInterface,
  { origin, step }: GridLinesType,
  mesh: { rows: number; columns: number },
  size: number
): SectionType => {
  const span = (axis: 'row' | 'column', count: number) => {
    const first = Math.round(
      (position[axis] - origin[axis]) / step[axis] - size / 2
    );

    return [
      Math.max(0, origin[axis] + first * step[axis]),
      Math.min(count - 1, origin[axis] + (first + size) * step[axis])
    ];
  };
  const [row0, row1] = span('row', mesh.rows);
  const [column0, column1] = span('column', mesh.columns);

  return { row0: row0!, row1: row1!, column0: column0!, column1: column1! };
};

/**
 * Where a point lies in a triangle, as weights of its corners.
 *
 * @param {{ x: number, y: number }} point - The point.
 * @param {{ x: number, y: number }[]} triangle - Its three corners.
 * @returns {[number, number, number] | null} The weights, summing to 1, or null if outside it.
 */
export const barycentric = (
  { x, y }: { x: number; y: number },
  [a, b, c]: { x: number; y: number }[]
): [number, number, number] | null => {
  const d = (b!.y - c!.y) * (a!.x - c!.x) + (c!.x - b!.x) * (a!.y - c!.y);

  if (Math.abs(d) < 1e-9) return null;

  const wa = ((b!.y - c!.y) * (x - c!.x) + (c!.x - b!.x) * (y - c!.y)) / d;
  const wb = ((c!.y - a!.y) * (x - c!.x) + (a!.x - c!.x) * (y - c!.y)) / d;
  const wc = 1 - wa - wb;

  return wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9 ? [wa, wb, wc] : null;
};

/** How far a view is zoomed in, and how far it is moved, in CSS pixels. */
export type ZoomType = { zoom: number; x: number; y: number };

export const NO_ZOOM: ZoomType = { zoom: 1, x: 0, y: 0 };

const MAX_ZOOM = 16;

/** A point on the canvas as zoomed: about the canvas's middle, then moved. */
export const zoomPoint = (
  point: { x: number; y: number },
  size: { width: number; height: number },
  { zoom, x, y }: ZoomType
): { x: number; y: number } => ({
  x: size.width / 2 + x + (point.x - size.width / 2) * zoom,
  y: size.height / 2 + y + (point.y - size.height / 2) * zoom
});

/** `zoomPoint`'s inverse: where a point on the canvas was before the zoom. */
export const unzoomPoint = (
  point: { x: number; y: number },
  size: { width: number; height: number },
  { zoom, x, y }: ZoomType
): { x: number; y: number } => ({
  x: size.width / 2 + (point.x - size.width / 2 - x) / zoom,
  y: size.height / 2 + (point.y - size.height / 2 - y) / zoom
});

/**
 * Zooms a view by `factor`, keeping the canvas point `at` where it is,
 * between no zoom and 16 times. Back at no zoom, it's centred again.
 *
 * @param {ZoomType} view - The view.
 * @param {{ width: number, height: number }} size - The canvas's size, in CSS pixels.
 * @param {{ x: number, y: number }} at - The point to keep in place.
 * @param {number} factor - How much to zoom by: above 1 in, below 1 out.
 * @returns {ZoomType} The zoomed view.
 */
export const zoomAbout = (
  view: ZoomType,
  size: { width: number; height: number },
  at: { x: number; y: number },
  factor: number
): ZoomType => {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * factor));

  if (zoom === 1) return NO_ZOOM;

  const scale = zoom / view.zoom;
  const ax = at.x - size.width / 2;
  const ay = at.y - size.height / 2;

  return {
    zoom,
    x: ax - (ax - view.x) * scale,
    y: ay - (ay - view.y) * scale
  };
};

export type TerrainStatsType = {
  min: number;
  max: number;
  minAt: GridPositionInterface;
  maxAt: GridPositionInterface;
  /** Mean slope, in degrees, over the cells that have one. */
  meanSlope: number;
  /** Width east–west and height north–south, in m. */
  width: number;
  height: number;
};

/**
 * The lowest and highest heights and where they are, the mean slope, and
 * the ground the grid covers.
 *
 * @param {GridInterface} grid - Heights in m.
 * @returns {TerrainStatsType} Its figures; `min` and `max` are NaN if every cell is missing.
 */
export const terrainStats = (grid: GridInterface): TerrainStatsType => {
  let min = NaN;
  let max = NaN;
  let minIndex = 0;
  let maxIndex = 0;

  grid.values.forEach((v, i) => {
    if (Number.isNaN(v) || v === grid.noData) return;

    if (!(v >= min)) [min, minIndex] = [v, i];

    if (!(v <= max)) [max, maxIndex] = [v, i];
  });

  let sum = 0;
  let n = 0;

  for (const s of slopeGrid(grid).values) {
    if (Number.isFinite(s)) {
      sum += s;
      n++;
    }
  }

  const at = (i: number) => ({
    row: Math.floor(i / grid.columns),
    column: i % grid.columns
  });

  return {
    min,
    max,
    minAt: at(minIndex),
    maxAt: at(maxIndex),
    meanSlope: n ? ((sum / n) * 180) / Math.PI : NaN,
    width: grid.columns * grid.cellSize.x,
    height: grid.rows * grid.cellSize.y
  };
};

/**
 * A round contour interval, 1, 2, 2.5 or 5 × a power of ten, giving about
 * `lines` contours over `relief`.
 *
 * @param {number} relief - Highest less lowest height, in m.
 * @param {number} [lines] - About how many contours. Defaults to 12.
 * @returns {number} The interval, in m.
 *
 * @example
 * ```ts
 * niceInterval(185); // 20
 * ```
 */
export const niceInterval = (relief: number, lines = 12): number => {
  if (!(relief > 0)) return 1;

  const raw = relief / lines;
  const power = 10 ** Math.floor(Math.log10(raw));

  return (
    [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= raw) ?? 10 * power
  );
};

/** How the 3D view looks at the terrain: angles in radians. */
export type CameraType = {
  /** Turn of the terrain, anticlockwise seen from above; 0 has north up the screen. */
  yaw: number;
  /** Angle above the horizon the camera looks down from: π/2 is straight down. */
  pitch: number;
  /** Vertical exaggeration: heights are drawn this many times taller. */
  exaggeration: number;
};

export type ProjectedType = { x: number; y: number; depth: number };

/**
 * An orthographic projection of a grid's terrain onto a canvas, framed to
 * fit at any turn, so turning it doesn't change its size.
 *
 * World axes: x east and y north from the grid's middle, z up from the
 * middle height, in m. The camera looks from the south, `pitch` above the
 * horizon, after the terrain turns by `yaw`.
 *
 * @param {GridInterface} grid - The grid, for its size.
 * @param {{ min: number, max: number }} range - Its lowest and highest heights, in m.
 * @param {CameraType} camera - How to look at it.
 * @param {{ width: number, height: number }} canvas - The space to fit it in, in pixels.
 * @returns {(position: GridPositionInterface, z: number) => ProjectedType} Where a grid position at a height is drawn, and its depth: larger is farther.
 */
export const makeProjector = (
  { rows, columns, cellSize }: GridInterface,
  { min, max }: { min: number; max: number },
  { yaw, pitch, exaggeration }: CameraType,
  canvas: { width: number; height: number }
): ((position: GridPositionInterface, z: number) => ProjectedType) => {
  const halfWidth = (columns * cellSize.x) / 2;
  const halfHeight = (rows * cellSize.y) / 2;
  // Every turn of the grid fits in the circle round its corners
  const radius = Math.hypot(halfWidth, halfHeight);
  const middle = (min + max) / 2;
  const halfRelief = ((max - min) / 2) * exaggeration;
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const scale = Math.min(
    (canvas.width * 0.92) / (2 * radius),
    (canvas.height * 0.88) / (2 * radius * sinP + 2 * halfRelief * cosP)
  );
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  return ({ row, column }, z) => {
    const x = (column - (columns - 1) / 2) * cellSize.x;
    const y = ((rows - 1) / 2 - row) * cellSize.y;
    const up = (z - middle) * exaggeration;
    const turnedX = x * cosY - y * sinY;
    const turnedY = x * sinY + y * cosY;

    return {
      x: canvas.width / 2 + turnedX * scale,
      y: canvas.height / 2 - (turnedY * sinP + up * cosP) * scale,
      depth: turnedY * cosP - up * sinP
    };
  };
};

/**
 * How steep a grid's ground is: its steepest slope, and the share of its
 * cells steeper than a limit.
 *
 * @param {GridInterface} slopes - Slopes in radians, as `slopeGrid` gives.
 * @param {number} limit - The limit, in degrees.
 * @returns {{ steepest: number, share: number }} The steepest slope, in degrees, and the share over the limit, 0 to 1; NaN with no slopes.
 */
export const steepness = (
  slopes: GridInterface,
  limit: number
): { steepest: number; share: number } => {
  let steepest = NaN;
  let over = 0;
  let n = 0;

  for (const s of slopes.values) {
    if (!Number.isFinite(s)) continue;

    const degrees = (s * 180) / Math.PI;

    n++;

    if (degrees > limit) over++;

    if (!(degrees <= steepest)) steepest = degrees;
  }

  return { steepest, share: n ? over / n : NaN };
};

/** The grid's squares, cut at the mesh's edges: `k` counts squares from the origin. */
export type GridSquaresType = {
  lines: GridLinesType;
  /** The first square's `k`, down and across. */
  first: { row: number; column: number };
  rows: number;
  columns: number;
};

/**
 * The squares the grid lines make over the mesh, the part ones at its
 * edges included.
 *
 * @param {GridLinesType} lines - The grid lines.
 * @param {{ rows: number, columns: number }} mesh - The mesh's size.
 * @returns {GridSquaresType} The squares.
 */
export const gridSquares = (
  lines: GridLinesType,
  mesh: { rows: number; columns: number }
): GridSquaresType => {
  const span = (axis: 'row' | 'column', count: number) => {
    const { origin, step } = lines;
    const first = Math.floor(-origin[axis] / step[axis]);

    return {
      first,
      n: Math.ceil((count - 1 - origin[axis]) / step[axis]) - first
    };
  };
  const rows = span('row', mesh.rows);
  const columns = span('column', mesh.columns);

  return {
    lines,
    first: { row: rows.first, column: columns.first },
    rows: rows.n,
    columns: columns.n
  };
};

/**
 * The index of the square a place on the mesh is in, row by row; a place
 * off the squares counts as in the nearest.
 *
 * @param {GridSquaresType} squares - The squares.
 * @param {GridPositionInterface} position - The place, in mesh rows and columns.
 * @returns {number} The index.
 */
export const squareIndex = (
  { lines: { origin, step }, first, rows, columns }: GridSquaresType,
  position: GridPositionInterface
): number => {
  const k = (axis: 'row' | 'column', n: number) =>
    Math.min(
      n - 1,
      Math.max(
        0,
        Math.floor((position[axis] - origin[axis]) / step[axis]) - first[axis]
      )
    );

  return k('row', rows) * columns + k('column', columns);
};

/**
 * Each grid square's mean of a value of its cells, by its index: every full
 * grid cell with a value counts in the square its centre is in.
 *
 * @param {GridInterface} grid - A full grid of values, such as slopes.
 * @param {GridSquaresType} squares - The squares.
 * @param {number} factor - Full grid cells to a mesh cell.
 * @param {(value: number) => number} [of] - What to take the mean of. Defaults to the value.
 * @returns {Float64Array} Each square's mean; 0 with no cells.
 */
export const squareMeans = (
  grid: GridInterface,
  squares: GridSquaresType,
  factor: number,
  of: (value: number) => number = (value) => value
): Float64Array => {
  const sums = new Float64Array(squares.rows * squares.columns);
  const all = new Float64Array(sums.length);

  grid.values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;

    const k = squareIndex(
      squares,
      toMesh(
        { row: Math.floor(i / grid.columns), column: i % grid.columns },
        factor
      )
    );

    all[k]!++;
    sums[k]! += of(v);
  });

  return sums.map((sum, k) => (all[k] ? sum / all[k]! : 0));
};

/**
 * Each grid square's share of cells that pass a test, by its index: see
 * `squareMeans`.
 *
 * @param {GridInterface} grid - A full grid of values, such as slopes.
 * @param {GridSquaresType} squares - The squares.
 * @param {number} factor - Full grid cells to a mesh cell.
 * @param {(value: number) => boolean} test - Whether a cell counts.
 * @returns {Float64Array} Each square's share, 0 to 1.
 */
export const squareShares = (
  grid: GridInterface,
  squares: GridSquaresType,
  factor: number,
  test: (value: number) => boolean
): Float64Array =>
  squareMeans(grid, squares, factor, (value) => (test(value) ? 1 : 0));
