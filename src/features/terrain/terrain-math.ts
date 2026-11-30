import {
  createGrid,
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

/**
 * The highlighted area round a marked place: 4 × 4 grid squares, centred on
 * the crossing of grid lines nearest it, cut at the mesh's edges.
 *
 * @param {GridPositionInterface} position - The place, in mesh rows and columns.
 * @param {GridLinesType} lines - The grid lines.
 * @param {{ rows: number, columns: number }} mesh - The mesh's size.
 * @returns {{ row0: number, row1: number, column0: number, column1: number }} The area's edges, in mesh rows and columns.
 */
export const markerArea = (
  position: GridPositionInterface,
  { origin, step }: GridLinesType,
  mesh: { rows: number; columns: number }
): { row0: number; row1: number; column0: number; column1: number } => {
  const span = (axis: 'row' | 'column', count: number) => {
    const crossing = Math.round((position[axis] - origin[axis]) / step[axis]);

    return [
      Math.max(0, origin[axis] + (crossing - 2) * step[axis]),
      Math.min(count - 1, origin[axis] + (crossing + 2) * step[axis])
    ];
  };
  const [row0, row1] = span('row', mesh.rows);
  const [column0, column1] = span('column', mesh.columns);

  return { row0: row0!, row1: row1!, column0: column0!, column1: column1! };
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
 * A vertical exaggeration that makes the relief about a fifth of the
 * terrain's width, between 1 and 20: flat ground needs more to show.
 *
 * @param {TerrainStatsType} stats - The terrain's figures.
 * @returns {number} The exaggeration, a whole number.
 */
export const autoExaggeration = ({
  min,
  max,
  width,
  height
}: TerrainStatsType): number => {
  const relief = max - min;

  if (!(relief > 0)) return 1;

  return Math.min(
    20,
    Math.max(1, Math.round((Math.max(width, height) * 0.2) / relief))
  );
};
