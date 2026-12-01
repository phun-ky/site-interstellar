import {
  createGrid,
  gridValueAt,
  slopeGrid,
  type GridInterface,
  type GridPositionInterface
} from '@interstellar-tools/maps';

/**
 * A coarser grid, each cell the mean of `factor` × `factor` cells, leaving
 * out missing ones. Cell (r, c) is centred on position
 * `(r × factor + (factor − 1) / 2, c × factor + (factor − 1) / 2)` of `grid`.
 *
 * @param {GridInterface} grid - The grid.
 * @param {number} factor - Cells to a side of each block (a whole number, ≥ 1).
 * @returns {GridInterface} The coarser grid; a partial block at the far edges is left out.
 */
export const downsample = (
  grid: GridInterface,
  factor: number
): GridInterface => {
  const rows = Math.floor(grid.rows / factor);
  const columns = Math.floor(grid.columns / factor);
  const values = new Float64Array(rows * columns);

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let sum = 0;
      let n = 0;

      for (let r = 0; r < factor; r++) {
        for (let c = 0; c < factor; c++) {
          const v =
            grid.values[
              (row * factor + r) * grid.columns + column * factor + c
            ]!;

          if (!Number.isNaN(v) && v !== grid.noData) {
            sum += v;
            n++;
          }
        }
      }

      values[row * columns + column] = n ? sum / n : NaN;
    }
  }

  return createGrid({
    rows,
    columns,
    values,
    cellSize: { x: grid.cellSize.x * factor, y: grid.cellSize.y * factor }
  });
};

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
 * The cells of a grid whose centres lie in a section, as a grid of their own.
 *
 * @param {GridInterface} grid - The grid.
 * @param {SectionType} section - The section, in the grid's rows and columns.
 * @returns {GridInterface} Its cells.
 */
export const subGrid = (
  grid: GridInterface,
  { row0, row1, column0, column1 }: SectionType
): GridInterface => {
  const top = Math.max(0, Math.ceil(row0));
  const left = Math.max(0, Math.ceil(column0));
  const rows = Math.min(grid.rows - 1, Math.floor(row1)) - top + 1;
  const columns = Math.min(grid.columns - 1, Math.floor(column1)) - left + 1;

  return createGrid({
    rows,
    columns,
    values: Float64Array.from({ length: rows * columns }, (_, i) =>
      gridValueAt(grid, top + Math.floor(i / columns), left + (i % columns))
    ),
    cellSize: grid.cellSize
  });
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

/**
 * An ellipse on the ground: its centre on the grid, half its axes in m,
 * and its long axis's turn, in degrees clockwise from north.
 */
export type EllipseType = {
  centre: GridPositionInterface;
  a: number;
  b: number;
  azimuth: number;
};

/** A place's distance along an ellipse's axes from its centre, in m. */
const alongAxes = (
  { cellSize }: GridInterface,
  { centre, azimuth }: EllipseType,
  { row, column }: GridPositionInterface
) => {
  const east = (column - centre.column) * cellSize.x;
  const north = (centre.row - row) * cellSize.y;
  const turn = (azimuth * Math.PI) / 180;

  return {
    long: east * Math.sin(turn) + north * Math.cos(turn),
    short: east * Math.cos(turn) - north * Math.sin(turn)
  };
};

/**
 * An ellipse's outline on a grid, as places round it.
 *
 * @param {GridInterface} grid - The grid, for its cells' size.
 * @param {EllipseType} ellipse - The ellipse.
 * @param {number} [points] - How many places. Defaults to 96.
 * @returns {GridPositionInterface[]} The places, the first again at the end.
 */
export const ellipseOutline = (
  { cellSize }: GridInterface,
  { centre, a, b, azimuth }: EllipseType,
  points = 96
): GridPositionInterface[] => {
  const turn = (azimuth * Math.PI) / 180;

  return Array.from({ length: points + 1 }, (_, i) => {
    const t = (2 * Math.PI * i) / points;
    const long = a * Math.cos(t);
    const short = b * Math.sin(t);

    return {
      row:
        centre.row -
        (long * Math.cos(turn) - short * Math.sin(turn)) / cellSize.y,
      column:
        centre.column +
        (long * Math.sin(turn) + short * Math.cos(turn)) / cellSize.x
    };
  });
};

/**
 * A grid with only the cells whose centres are in an ellipse: the rest are
 * missing.
 *
 * @param {GridInterface} grid - The grid.
 * @param {EllipseType} ellipse - The ellipse.
 * @returns {GridInterface} The cells in it.
 */
export const ellipseCells = (
  grid: GridInterface,
  ellipse: EllipseType
): GridInterface =>
  createGrid({
    rows: grid.rows,
    columns: grid.columns,
    cellSize: grid.cellSize,
    values: grid.values.map((v, i) => {
      const { long, short } = alongAxes(grid, ellipse, {
        row: Math.floor(i / grid.columns),
        column: i % grid.columns
      });

      return (long / ellipse.a) ** 2 + (short / ellipse.b) ** 2 <= 1 ? v : NaN;
    })
  });

/** The height at a place between cells, from the four round it. */
const heightBetween = (
  grid: GridInterface,
  { row, column }: GridPositionInterface
) => {
  const r = Math.min(grid.rows - 1, Math.max(0, row));
  const c = Math.min(grid.columns - 1, Math.max(0, column));
  const r0 = Math.min(grid.rows - 2, Math.floor(r));
  const c0 = Math.min(grid.columns - 2, Math.floor(c));
  const v = r - r0;
  const u = c - c0;
  const at = (dr: number, dc: number) => gridValueAt(grid, r0 + dr, c0 + dc);

  return (
    (at(0, 0) * (1 - u) + at(0, 1) * u) * (1 - v) +
    (at(1, 0) * (1 - u) + at(1, 1) * u) * v
  );
};

export type ProfilePointType = { distance: number; height: number };

/**
 * Heights along a straight line on the ground, about a cell apart.
 *
 * @param {GridInterface} grid - Heights in m.
 * @param {GridPositionInterface} from - Where it starts, on the grid.
 * @param {GridPositionInterface} to - Where it ends.
 * @returns {ProfilePointType[]} Each sample's distance from the start, in m, and height.
 */
export const profile = (
  grid: GridInterface,
  from: GridPositionInterface,
  to: GridPositionInterface
): ProfilePointType[] => {
  const rows = to.row - from.row;
  const columns = to.column - from.column;
  const length = Math.hypot(rows * grid.cellSize.y, columns * grid.cellSize.x);
  const steps = Math.max(1, Math.ceil(Math.hypot(rows, columns)));

  return Array.from({ length: steps + 1 }, (_, i) => ({
    distance: (length * i) / steps,
    height: heightBetween(grid, {
      row: from.row + (rows * i) / steps,
      column: from.column + (columns * i) / steps
    })
  }));
};

/**
 * Heights along a path of straight legs, as `profile` gives for each, the
 * distance going on from leg to leg.
 *
 * @param {GridInterface} grid - Heights in m.
 * @param {GridPositionInterface[]} path - Its points, on the grid: two or more.
 * @returns {ProfilePointType[]} Each sample's distance from the start, in m, and height.
 */
export const pathProfile = (
  grid: GridInterface,
  path: GridPositionInterface[]
): ProfilePointType[] => {
  const points: ProfilePointType[] = [];

  let along = 0;

  path.slice(1).forEach((to, i) => {
    const leg = profile(grid, path[i]!, to);

    for (const { distance, height } of i ? leg.slice(1) : leg) {
      points.push({ distance: along + distance, height });
    }

    along += leg.at(-1)!.distance;
  });

  return points;
};

/**
 * A profile's figures: its length, the rise from start to end, its highest
 * and lowest points, and its steepest grade between samples.
 *
 * @param {ProfilePointType[]} points - The profile, as `profile` gives.
 * @returns {{ length: number, rise: number, highest: number, lowest: number, steepest: number }} Lengths and heights in m, the grade in degrees.
 */
export const profileFigures = (points: ProfilePointType[]) => {
  const heights = points.map(({ height }) => height).filter(Number.isFinite);

  let steepest = 0;

  for (let i = 1; i < points.length; i++) {
    const run = points[i]!.distance - points[i - 1]!.distance;
    const climb = Math.abs(points[i]!.height - points[i - 1]!.height);

    if (run > 0 && Number.isFinite(climb)) {
      steepest = Math.max(steepest, (Math.atan(climb / run) * 180) / Math.PI);
    }
  }

  return {
    length: points.at(-1)?.distance ?? 0,
    rise: (points.at(-1)?.height ?? NaN) - (points[0]?.height ?? NaN),
    highest: Math.max(...heights),
    lowest: Math.min(...heights),
    steepest
  };
};

/**
 * The ground seen from a point `height` m above it: 1 where a cell can be
 * seen, 0 where it can't, missing where the grid is. Rays go from the point
 * to every cell on the grid's edge, about half a cell a step, and a cell is
 * seen when nothing nearer on any ray rises above the line to it. The
 * body's curve drops far ground below it.
 *
 * @param {GridInterface} grid - Heights in m.
 * @param {GridPositionInterface} from - The point, on the grid.
 * @param {number} height - How far above the ground the eye is, in m.
 * @param {number} radius - The body's radius, in m.
 * @returns {GridInterface} The ground seen.
 */
export const viewshed = (
  grid: GridInterface,
  from: GridPositionInterface,
  height: number,
  radius: number
): GridInterface => {
  const { rows, columns, cellSize } = grid;
  const seen = new Float64Array(rows * columns);
  const eye = heightBetween(grid, from) + height;
  const edge: GridPositionInterface[] = [];

  for (let column = 0; column < columns; column++) {
    edge.push({ row: 0, column }, { row: rows - 1, column });
  }

  for (let row = 1; row < rows - 1; row++) {
    edge.push({ row, column: 0 }, { row, column: columns - 1 });
  }

  for (const to of edge) {
    const dr = to.row - from.row;
    const dc = to.column - from.column;
    const steps = Math.ceil(Math.hypot(dr, dc) * 2);

    let steepest = -Infinity;

    for (let i = 1; i <= steps; i++) {
      const row = from.row + (dr * i) / steps;
      const column = from.column + (dc * i) / steps;
      const ground = heightBetween(grid, { row, column });

      if (Number.isNaN(ground)) continue;

      const d = Math.hypot(
        ((dr * i) / steps) * cellSize.y,
        ((dc * i) / steps) * cellSize.x
      );
      const angle = (ground - (d * d) / (2 * radius) - eye) / d;

      if (angle >= steepest) {
        seen[Math.round(row) * columns + Math.round(column)] = 1;
      }

      steepest = Math.max(steepest, angle);
    }
  }

  seen[Math.round(from.row) * columns + Math.round(from.column)] = 1;

  return createGrid({
    rows,
    columns,
    cellSize,
    values: seen.map((v, i) => (Number.isNaN(grid.values[i]!) ? NaN : v))
  });
};

/** Where the Sun is in a place's sky, in degrees: see `sunInSky`. */
export type SkyPlaceType = {
  /** Height above the horizon: below 0, it has set. */
  elevation: number;
  /** Direction, clockwise from north. */
  azimuth: number;
  /** Local solar time, in the body's hours: 12 when the Sun is highest. */
  localTime: number;
};

/**
 * Where the Sun is in a place's sky, from where it is overhead on the
 * body. The body is taken as a sphere, and the Sun as far away.
 *
 * @param {{ latitude: number, longitude: number }} place - The place, in degrees, longitude east.
 * @param {{ latitude: number, longitude: number }} subsolar - Where the Sun is overhead, in degrees.
 * @returns {SkyPlaceType} The Sun's height, direction and the local solar time.
 */
export const sunInSky = (
  place: { latitude: number; longitude: number },
  subsolar: { latitude: number; longitude: number }
): SkyPlaceType => {
  const rad = Math.PI / 180;
  const phi = place.latitude * rad;
  const delta = subsolar.latitude * rad;
  // The Sun's hour angle: how far west of the place's meridian it is
  const hour = (place.longitude - subsolar.longitude) * rad;
  const elevation = Math.asin(
    Math.sin(phi) * Math.sin(delta) +
      Math.cos(phi) * Math.cos(delta) * Math.cos(hour)
  );
  const azimuth = Math.atan2(
    -Math.cos(delta) * Math.sin(hour),
    Math.cos(phi) * Math.sin(delta) -
      Math.sin(phi) * Math.cos(delta) * Math.cos(hour)
  );

  return {
    elevation: elevation / rad,
    azimuth: (((azimuth / rad) % 360) + 360) % 360,
    localTime: (((12 + hour / rad / 15) % 24) + 24) % 24
  };
};

/**
 * Which cells the Sun reaches: 1 where it does, 0 in shadow, missing where
 * the grid is. From each cell the line to the Sun is followed a cell at a
 * time until it is higher than any ground, with the ground's height at
 * exactly that point, between cells; a cell is in shadow where ground on
 * the way rises above it. The body's curve drops far ground. With the Sun
 * set, every cell is in shadow.
 *
 * @param {GridInterface} grid - Heights in m.
 * @param {{ elevation: number, azimuth: number }} sun - The Sun's height and direction, in degrees.
 * @param {number} radius - The body's radius, in m.
 * @returns {GridInterface} The cells lit.
 */
export const sunlit = (
  grid: GridInterface,
  { elevation, azimuth }: { elevation: number; azimuth: number },
  radius: number
): GridInterface => {
  const { rows, columns, cellSize, values } = grid;
  const rad = Math.PI / 180;
  const step = Math.min(cellSize.x, cellSize.y);
  const rise = Math.tan(elevation * rad);
  // Per step, in rows and columns: north is up the grid
  const dr = (-Math.cos(azimuth * rad) * step) / cellSize.y;
  const dc = (Math.sin(azimuth * rad) * step) / cellSize.x;

  let highest = -Infinity;

  for (const v of values) if (v > highest) highest = v;

  const lit = Float64Array.from(values, (v, i) => {
    if (Number.isNaN(v)) return NaN;

    if (elevation <= 0) return 0;

    const row0 = Math.floor(i / columns);
    const column0 = i % columns;

    // At exactly d along the ray, not at the nearest cell, which can be
    // farther, or to one side of a mirror-image ray and not the other
    for (let n = 1; ; n++) {
      const row = row0 + dr * n;
      const column = column0 + dc * n;
      const d = n * step;
      const ray = v + d * rise + (d * d) / (2 * radius);

      if (
        row < -0.5 ||
        column < -0.5 ||
        row > rows - 0.5 ||
        column > columns - 0.5
      )
        return 1;

      if (ray > highest) return 1;

      // Missing ground casts no shadow: NaN isn't above the ray
      if (heightBetween(grid, { row, column }) > ray) return 0;
    }
  });

  return createGrid({ rows, columns, cellSize, values: lit });
};
