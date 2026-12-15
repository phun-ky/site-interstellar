import {
  contours,
  gridValueAt,
  hillshadeGrid,
  joinSegments,
  type GridInterface,
  type GridPositionInterface
} from '@interstellar-tools/maps';
import type { Radians } from '@interstellar-tools/types';

import {
  barycentric,
  fromMesh,
  linesBetween,
  makeProjector,
  squareIndex,
  toMesh,
  unzoomPoint,
  zoomPoint,
  type CameraType,
  type GridLinesType,
  type GridSquaresType,
  type SectionType,
  type ZoomType
} from './terrain-math';

export type TerrainColorsType = {
  background: string;
  grid: string;
  contour: string;
  indexContour: string;
  marker: string;
  /** Ground steeper than the slope limit. */
  steep: string;
  profile: string;
  text: string;
  font: string;
};

export type MarkerType = { name: string; position: GridPositionInterface };

/** Every fifth contour from the base, drawn bolder, as on topographic maps. */
const isIndex = (level: number, interval: number) =>
  Math.round(level / interval) % 5 === 0;
/** The height at a grid position, from the nearest cell. */
const heightAt = (
  grid: GridInterface,
  { row, column }: GridPositionInterface
) =>
  gridValueAt(
    grid,
    Math.min(grid.rows - 1, Math.max(0, Math.round(row))),
    Math.min(grid.columns - 1, Math.max(0, Math.round(column)))
  );
/** A marker's leader line and label, from the point it marks. */
const drawMarker = (
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  name: string,
  colors: TerrainColorsType
): void => {
  const lead = 44;

  context.save();
  context.strokeStyle = colors.marker;
  context.fillStyle = colors.marker;
  context.lineWidth = 1.5;
  context.beginPath();
  context.arc(x, y, 2.5, 0, Math.PI * 2);
  context.fill();
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(x, y - lead);
  context.stroke();
  context.font = colors.font;

  const width = context.measureText(name).width + 16;

  context.fillStyle = colors.background;
  context.fillRect(x - width / 2, y - lead - 24, width, 22);
  context.strokeRect(x - width / 2, y - lead - 24, width, 22);
  context.fillStyle = colors.text;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(name, x, y - lead - 13);
  context.restore();
};
/**
 * A profile's line on the ground, and dots at its ends: a dot alone while
 * it has one end. Drawn over everything, so nearer ground doesn't hide it.
 * A straight one is sampled, so it follows the ground in 3D; a path, such
 * as a route, goes through its points.
 */
const drawProfile = (
  context: CanvasRenderingContext2D,
  toCanvas: (position: GridPositionInterface) => { x: number; y: number },
  path: GridPositionInterface[],
  colors: TerrainColorsType
): void => {
  const [a, b] = path;

  if (!a) return;

  context.save();
  context.strokeStyle = colors.profile;
  context.fillStyle = colors.profile;
  context.lineWidth = 2;
  context.beginPath();

  const line =
    path.length === 2
      ? Array.from({ length: 65 }, (_, i) => ({
          row: a.row + ((b!.row - a.row) * i) / 64,
          column: a.column + ((b!.column - a.column) * i) / 64
        }))
      : path;

  for (const position of line) {
    const { x, y } = toCanvas(position);

    context.lineTo(x, y);
  }

  context.stroke();

  for (const end of [a, ...(b ? [path.at(-1)!] : [])]) {
    const { x, y } = toCanvas(end);

    context.beginPath();
    context.arc(x, y, 4, 0, Math.PI * 2);
    context.fill();
  }

  context.restore();
};
/**
 * Lines on the ground in the marker colour, over everything: marked areas'
 * outlines, such as a landing ellipse, dashed, and routes, solid.
 */
const drawLines = (
  context: CanvasRenderingContext2D,
  toCanvas: (position: GridPositionInterface) => { x: number; y: number },
  lines: GridPositionInterface[][],
  colors: TerrainColorsType,
  dashed: boolean
): void => {
  context.save();
  context.strokeStyle = colors.marker;
  context.lineWidth = dashed ? 1.5 : 2;
  context.lineJoin = 'round';
  context.setLineDash(dashed ? [6, 4] : []);

  for (const outline of lines) {
    context.beginPath();

    for (const position of outline) {
      const { x, y } = toCanvas(position);

      context.lineTo(x, y);
    }

    context.stroke();
  }

  context.restore();
};

/** Each grid square's share of some ground, such as steep: see `squareShares`. */
export type SharesType = { squares: GridSquaresType; shares: Float64Array };

/** How much of a grid square's ground is visible ground's light wash at most, in %. */
const SEEN_TINT = 28;
/** A viewpoint: a ring round a dot, in the text colour. */
const drawViewpoint = (
  context: CanvasRenderingContext2D,
  { x, y }: { x: number; y: number },
  colors: TerrainColorsType
): void => {
  context.save();
  context.strokeStyle = colors.text;
  context.fillStyle = colors.text;
  context.lineWidth = 2;
  context.beginPath();
  context.arc(x, y, 7, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.arc(x, y, 2.5, 0, Math.PI * 2);
  context.fill();
  context.restore();
};

/**
 * A section to highlight: a marked place's, the selected one, or the one
 * under the pointer, by its edges on the full grid.
 */
export type SectionDrawType = {
  edges: SectionType;
  style: 'marked' | 'selected' | 'hover';
};

/** Where a point on the canvas falls on the full grid, or null off the terrain. */
export type PickType = (point: {
  x: number;
  y: number;
}) => GridPositionInterface | null;

/** Each kind of section's colour, and how strongly it tints the ground, in %. */
const SECTION_STYLES = {
  marked: { color: 'marker', tint: 25 },
  selected: { color: 'indexContour', tint: 25 },
  hover: { color: 'text', tint: 12 }
} as const;

/** A line on the mesh: from (row, column) to (row, column). */
type MeshLineType = [number, number, number, number];

export type Draw3dOptionsType = {
  /** The heights, and a coarser mesh of them, `factor` cells to a mesh cell. */
  grid: GridInterface;
  mesh: GridInterface;
  factor: number;
  range: { min: number; max: number };
  camera: CameraType;
  showGrid: boolean;
  lines: GridLinesType;
  /** Contour levels, in m, or none. */
  levels: number[];
  interval: number;
  markers: MarkerType[];
  sections: SectionDrawType[];
  /** The grid squares' steep ground, or none. */
  steep: SharesType | null;
  /** The grid squares' ground seen from the viewpoint, or none. */
  seen: SharesType | null;
  viewpoint: GridPositionInterface | null;
  /** Each mesh square's mean sunlight, 0 to 1, or none: unlit. */
  light: SharesType | null;
  /** The profile's ends, on the full grid: none, one or two. */
  profile: GridPositionInterface[];
  /** Marked areas' outlines, on the full grid. */
  outlines: GridPositionInterface[][];
  /** Routes driven, on the full grid. */
  routes: GridPositionInterface[][];
  zoom: ZoomType;
  colors: TerrainColorsType;
};

/**
 * Draws the terrain as a 3D mesh, painted far to near, so nearer ground
 * hides what is behind it, contour lines and sections with it.
 *
 * @param {CanvasRenderingContext2D} context - The canvas's context, in CSS pixels.
 * @param {{ width: number, height: number }} size - The canvas's size, in CSS pixels.
 * @param {Draw3dOptionsType} options - What to draw.
 * @returns {PickType} Where a point on the canvas falls on the terrain as drawn: the nearest ground there.
 */
export const drawTerrain3d = (
  context: CanvasRenderingContext2D,
  size: { width: number; height: number },
  {
    grid,
    mesh,
    factor,
    range,
    camera,
    showGrid,
    lines,
    levels,
    interval,
    markers,
    sections,
    steep,
    seen,
    viewpoint,
    light,
    profile,
    outlines: areaOutlines,
    routes,
    zoom,
    colors
  }: Draw3dOptionsType
): PickType => {
  const areas = sections.map(({ edges, style }) => {
    const { color, tint } = SECTION_STYLES[style];
    const from = toMesh({ row: edges.row0, column: edges.column0 }, factor);
    const to = toMesh({ row: edges.row1, column: edges.column1 }, factor);

    return {
      row0: from.row,
      row1: to.row,
      column0: from.column,
      column1: to.column,
      color: colors[color],
      tint
    };
  });
  const fitted = makeProjector(grid, range, camera, size);
  const project = (position: GridPositionInterface, z: number) => {
    const point = fitted(position, z);

    return { ...zoomPoint(point, size, zoom), depth: point.depth };
  };
  // A mesh cell's centre, as a position on the full grid
  const offset = (factor - 1) / 2;
  const meshPoint = (row: number, column: number) =>
    project(
      { row: row * factor + offset, column: column * factor + offset },
      mesh.values[row * mesh.columns + column]!
    );
  const points = Array.from({ length: mesh.rows * mesh.columns }, (_, i) =>
    meshPoint(Math.floor(i / mesh.columns), i % mesh.columns)
  );
  // Contour segments, by the mesh square they cross
  const bySquare = new Map<number, { level: number; ends: number[][] }[]>();

  for (const { level, segments } of contours(mesh, levels)) {
    for (const [a, b] of segments) {
      const square =
        Math.floor((a.row + b.row) / 2) * mesh.columns +
        Math.floor((a.column + b.column) / 2);
      const ends = [a, b].map(({ row, column }) => {
        const { x, y } = project(
          { row: row * factor + offset, column: column * factor + offset },
          level
        );

        return [x, y];
      });

      if (!bySquare.has(square)) bySquare.set(square, []);

      bySquare.get(square)!.push({ level, ends });
    }
  }

  const squares: { index: number; depth: number }[] = [];

  for (let row = 0; row < mesh.rows - 1; row++) {
    for (let column = 0; column < mesh.columns - 1; column++) {
      const corners = [
        row * mesh.columns + column,
        row * mesh.columns + column + 1,
        (row + 1) * mesh.columns + column + 1,
        (row + 1) * mesh.columns + column
      ];

      if (corners.some((i) => Number.isNaN(points[i]!.y))) continue;

      squares.push({
        index: row * mesh.columns + column,
        depth: corners.reduce((sum, i) => sum + points[i]!.depth, 0)
      });
    }
  }

  squares.sort((a, b) => b.depth - a.depth);
  context.fillStyle = colors.background;
  context.fillRect(0, 0, size.width, size.height);
  context.lineJoin = 'round';

  for (const { index } of squares) {
    const corners = [
      points[index]!,
      points[index + 1]!,
      points[index + mesh.columns + 1]!,
      points[index + mesh.columns]!
    ];

    context.beginPath();
    context.moveTo(corners[0]!.x, corners[0]!.y);

    for (const { x, y } of corners.slice(1)) context.lineTo(x, y);

    context.closePath();

    const row = Math.floor(index / mesh.columns);
    const column = index % mesh.columns;
    // A point in the square, `u` east and `v` south of its north-west corner,
    // 0 to 1, between its corners as drawn
    const at = (u: number, v: number) => {
      const [nw, ne, se, sw] = corners;

      return {
        x:
          (nw!.x + (ne!.x - nw!.x) * u) * (1 - v) +
          (sw!.x + (se!.x - sw!.x) * u) * v,
        y:
          (nw!.y + (ne!.y - nw!.y) * u) * (1 - v) +
          (sw!.y + (se!.y - sw!.y) * u) * v
      };
    };
    const strokeLines = (drawn: MeshLineType[]) => {
      context.beginPath();

      for (const [row0, column0, row1, column1] of drawn) {
        const from = at(column0 - column, row0 - row);
        const to = at(column1 - column, row1 - row);

        context.moveTo(from.x, from.y);
        context.lineTo(to.x, to.y);
      }

      context.stroke();
    };
    const outlines: { line: string; drawn: MeshLineType[] }[] = [];
    // Mixed, not see-through: overlapping see-through pieces show seams
    const mix = (color: string, percent: number, under: string) =>
      `color-mix(in srgb, ${color} ${percent}%, ${under})`;
    // The square cut by the grid lines through it, each piece with its
    // ground: tinted by its grid square's share of steep ground, and lit by
    // its share of ground seen
    const cuts = (from: number, origin: number, step: number) =>
      steep || seen
        ? [
            from,
            ...linesBetween(origin, step, from, from + 1).filter(
              (line) => line > from && line < from + 1
            ),
            from + 1
          ]
        : [from, from + 1];
    // Sunlit, the square's ground goes from dark to the contour teal
    const centre = { row: row + 0.5, column: column + 0.5 };
    const sunlight = light
      ? light.shares[squareIndex(light.squares, centre)]!
      : 0;
    const base = light
      ? mix(
          colors.contour,
          6 + Math.round(sunlight * 25) * 2,
          colors.background
        )
      : colors.background;
    const rowCuts = cuts(row, lines.origin.row, lines.step.row);
    const columnCuts = cuts(column, lines.origin.column, lines.step.column);
    const cut = rowCuts.slice(1).flatMap((bottom, i) =>
      columnCuts.slice(1).map((right, j) => {
        const top = rowCuts[i]!;
        const left = columnCuts[j]!;
        const middle = { row: (top + bottom) / 2, column: (left + right) / 2 };
        const shareOf = (data: SharesType | null) =>
          data ? data.shares[squareIndex(data.squares, middle)]! : 0;
        const steepShare = shareOf(steep);
        const seenShare = shareOf(seen);
        const ground = steepShare
          ? mix(colors.steep, Math.round(steepShare * 70), base)
          : base;

        return {
          top,
          bottom,
          left,
          right,
          ground: seenShare
            ? mix(colors.text, Math.round(seenShare * SEEN_TINT), ground)
            : ground
        };
      })
    );
    // Cut only where the ground differs: most squares are one colour
    const pieces = cut.every(({ ground }) => ground === cut[0]!.ground)
      ? [
          {
            top: row,
            bottom: row + 1,
            left: column,
            right: column + 1,
            ground: cut[0]!.ground
          }
        ]
      : cut;
    // Part of the square, filled and outlined in one colour, so the pieces'
    // smoothed edges don't show the dark ground between them
    const paint = (
      top: number,
      bottom: number,
      left: number,
      right: number,
      style: string
    ) => {
      context.beginPath();

      for (const [r, c] of [
        [top, left],
        [top, right],
        [bottom, right],
        [bottom, left]
      ] as const) {
        const { x, y } = at(c - column, r - row);

        context.lineTo(x, y);
      }

      context.closePath();
      context.fillStyle = style;
      context.strokeStyle = style;
      context.lineWidth = 1;
      context.fill();
      context.stroke();
    };
    // A square wholly in a section is filled with it, edge to edge, as a
    // square's smoothed edges would otherwise show a seam over its neighbour
    const whole = areas.findLast(
      (a) =>
        row >= a.row0 &&
        row + 1 <= a.row1 &&
        column >= a.column0 &&
        column + 1 <= a.column1
    );
    const under = (ground: string) =>
      whole ? mix(whole.color, whole.tint, ground) : ground;

    context.fillStyle = under(pieces[0]!.ground);
    context.fill();

    if (whole || pieces[0]!.ground !== colors.background) {
      context.strokeStyle = context.fillStyle;
      context.lineWidth = 1;
      context.stroke();
    }

    if (pieces.length > 1) {
      for (const piece of pieces) {
        paint(
          piece.top,
          piece.bottom,
          piece.left,
          piece.right,
          under(piece.ground)
        );
      }
    }

    for (const area of areas) {
      const top = Math.max(row, area.row0);
      const bottom = Math.min(row + 1, area.row1);
      const left = Math.max(column, area.column0);
      const right = Math.min(column + 1, area.column1);

      if (top >= bottom || left >= right) continue;

      for (const piece of pieces) {
        const t = Math.max(top, piece.top);
        const b = Math.min(bottom, piece.bottom);
        const l = Math.max(left, piece.left);
        const r = Math.min(right, piece.right);

        if (t < b && l < r) {
          paint(t, b, l, r, mix(area.color, area.tint, piece.ground));
        }
      }

      const drawn: MeshLineType[] = [];

      for (const edge of [area.row0, area.row1]) {
        if (edge >= row && edge <= row + 1)
          drawn.push([edge, left, edge, right]);
      }

      for (const edge of [area.column0, area.column1]) {
        if (edge >= column && edge <= column + 1) {
          drawn.push([top, edge, bottom, edge]);
        }
      }

      if (drawn.length) outlines.push({ line: area.color, drawn });
    }

    if (showGrid) {
      context.strokeStyle = colors.grid;
      context.lineWidth = 0.75;
      strokeLines([
        ...linesBetween(lines.origin.row, lines.step.row, row, row + 1).map(
          (r): MeshLineType => [r, column, r, column + 1]
        ),
        ...linesBetween(
          lines.origin.column,
          lines.step.column,
          column,
          column + 1
        ).map((c): MeshLineType => [row, c, row + 1, c]),
        // The plot's edge
        ...(row === 0 ? [[row, column, row, column + 1] as MeshLineType] : []),
        ...(row === mesh.rows - 2
          ? [[row + 1, column, row + 1, column + 1] as MeshLineType]
          : []),
        ...(column === 0
          ? [[row, column, row + 1, column] as MeshLineType]
          : []),
        ...(column === mesh.columns - 2
          ? [[row, column + 1, row + 1, column + 1] as MeshLineType]
          : [])
      ]);
    }

    for (const { line, drawn } of outlines) {
      context.strokeStyle = line;
      context.lineWidth = 1.5;
      strokeLines(drawn);
    }

    for (const { level, ends } of bySquare.get(index) ?? []) {
      const index5 = isIndex(level, interval);

      context.strokeStyle = index5 ? colors.indexContour : colors.contour;
      context.lineWidth = index5 ? 1.6 : 1;
      context.beginPath();
      context.moveTo(ends[0]![0]!, ends[0]![1]!);
      context.lineTo(ends[1]![0]!, ends[1]![1]!);
      context.stroke();
    }
  }

  for (const { name, position } of markers) {
    const { x, y } = project(position, heightAt(grid, position));

    if (Number.isFinite(x) && Number.isFinite(y)) {
      drawMarker(context, x, y, name, colors);
    }
  }

  const onGround = (position: GridPositionInterface) =>
    project(position, heightAt(grid, position));

  drawLines(context, onGround, areaOutlines, colors, true);
  drawLines(context, onGround, routes, colors, false);
  drawProfile(context, onGround, profile, colors);

  if (viewpoint) drawViewpoint(context, onGround(viewpoint), colors);

  return (point) => {
    // The nearest square under the point: the last painted
    for (let i = squares.length - 1; i >= 0; i--) {
      const { index } = squares[i]!;
      const nw = points[index]!;
      const ne = points[index + 1]!;
      const se = points[index + mesh.columns + 1]!;
      const sw = points[index + mesh.columns]!;

      // Its two triangles, with their corners' places in the square
      for (const [corners, places] of [
        [
          [nw, ne, se],
          [
            [0, 0],
            [1, 0],
            [1, 1]
          ]
        ],
        [
          [nw, se, sw],
          [
            [0, 0],
            [1, 1],
            [0, 1]
          ]
        ]
      ] as const) {
        const weights = barycentric(point, [...corners]);

        if (!weights) continue;

        const [u, v] = [0, 1].map((axis) =>
          weights.reduce((sum, w, k) => sum + w * places[k]![axis]!, 0)
        );

        return fromMesh(
          {
            row: Math.floor(index / mesh.columns) + v!,
            column: (index % mesh.columns) + u!
          },
          factor
        );
      }
    }

    return null;
  };
};

export type Draw2dOptionsType = {
  grid: GridInterface;
  /** The shaded relief, drawn once per site: see {@link shadeRelief}. */
  relief: HTMLCanvasElement | OffscreenCanvas;
  steep: SharesType | null;
  seen: SharesType | null;
  viewpoint: GridPositionInterface | null;
  profile: GridPositionInterface[];
  outlines: GridPositionInterface[][];
  routes: GridPositionInterface[][];
  /** The 3D view's mesh, which the grid lines follow, as there. */
  mesh: GridInterface;
  factor: number;
  showGrid: boolean;
  lines: GridLinesType;
  levels: number[];
  interval: number;
  markers: MarkerType[];
  sections: SectionDrawType[];
  zoom: ZoomType;
  colors: TerrainColorsType;
};

/**
 * Shaded relief of a grid, as an image a cell to a pixel: dark to the teal
 * of `color`. Lit from the north-west, or by `sunlight`, the Sun's light on
 * each cell, as the terrain view works it out.
 *
 * @param {GridInterface} grid - Heights in m.
 * @param {[number, number, number]} color - The lit colour, as RGB.
 * @param {GridInterface} [sunlight] - Light on each cell, 0 to 1.
 * @returns {OffscreenCanvas} The image.
 */
export const shadeRelief = (
  grid: GridInterface,
  color: [number, number, number],
  sunlight?: GridInterface
): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(grid.columns, grid.rows);
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(grid.columns, grid.rows);
  const shade =
    sunlight ??
    hillshadeGrid(
      grid,
      ((315 * Math.PI) / 180) as Radians,
      ((45 * Math.PI) / 180) as Radians
    );

  shade.values.forEach((v, i) => {
    // The edge has no hillshade: show it as level ground lit at 45°
    const light = Number.isNaN(grid.values[i]!)
      ? 0
      : Number.isNaN(v)
        ? Math.SQRT1_2
        : v;

    image.data.set(
      [
        color[0] * light * 0.55,
        color[1] * light * 0.55,
        color[2] * light * 0.55,
        255
      ],
      i * 4
    );
  });
  context.putImageData(image, 0, 0);

  return canvas;
};

/**
 * Where a 2D map of a grid sits on a canvas: the scale, in pixels a metre,
 * and the top-left corner of the grid's outer edge.
 *
 * @param {GridInterface} grid - The grid.
 * @param {{ width: number, height: number }} size - The canvas, in CSS pixels.
 * @returns {{ scale: number, left: number, top: number }} The placement.
 */
export const fit2d = (
  { rows, columns, cellSize }: GridInterface,
  size: { width: number; height: number }
): { scale: number; left: number; top: number } => {
  const width = columns * cellSize.x;
  const height = rows * cellSize.y;
  const scale = Math.min(
    (size.width * 0.92) / width,
    (size.height * 0.88) / height
  );

  return {
    scale,
    left: (size.width - width * scale) / 2,
    top: (size.height - height * scale) / 2
  };
};

/** A round length for a scale bar, about a fifth of `metres`. */
const scaleBarLength = (metres: number) => {
  const raw = metres / 5;
  const power = 10 ** Math.floor(Math.log10(raw));

  return [1, 2, 5, 10].map((m) => m * power).findLast((v) => v <= raw)!;
};

/**
 * Draws the terrain as a 2D map: shaded relief, contour lines (every fifth
 * bolder), grid lines, sections, the markers and a scale bar.
 *
 * @param {CanvasRenderingContext2D} context - The canvas's context, in CSS pixels.
 * @param {{ width: number, height: number }} size - The canvas's size, in CSS pixels.
 * @param {Draw2dOptionsType} options - What to draw.
 * @returns {PickType} Where a point on the canvas falls on the map.
 */
export const drawTerrain2d = (
  context: CanvasRenderingContext2D,
  size: { width: number; height: number },
  {
    grid,
    relief,
    steep,
    seen,
    viewpoint,
    profile,
    outlines,
    routes,
    mesh,
    factor,
    showGrid,
    lines,
    levels,
    interval,
    markers,
    sections,
    zoom,
    colors
  }: Draw2dOptionsType
): PickType => {
  const { scale, left, top } = fit2d(grid, size);
  // A grid position's place on the canvas: cells' centres are half a cell in
  const toCanvas = ({ row, column }: GridPositionInterface) =>
    zoomPoint(
      {
        x: left + (column + 0.5) * grid.cellSize.x * scale,
        y: top + (row + 0.5) * grid.cellSize.y * scale
      },
      size,
      zoom
    );
  const corner = zoomPoint({ x: left, y: top }, size, zoom);

  context.fillStyle = colors.background;
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingEnabled = true;
  context.drawImage(
    relief,
    corner.x,
    corner.y,
    grid.columns * grid.cellSize.x * scale * zoom.zoom,
    grid.rows * grid.cellSize.y * scale * zoom.zoom
  );

  context.lineJoin = 'round';

  for (const { level, segments } of contours(grid, levels)) {
    const index5 = isIndex(level, interval);

    context.strokeStyle = index5 ? colors.indexContour : colors.contour;
    context.lineWidth = index5 ? 1.6 : 0.9;
    context.beginPath();

    for (const line of joinSegments(segments)) {
      line.forEach((point, i) => {
        const { x, y } = toCanvas(point);

        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
    }

    context.stroke();
  }

  // A mesh row and column's place on the canvas
  const meshToCanvas = (row: number, column: number) =>
    toCanvas(fromMesh({ row, column }, factor));
  const first = meshToCanvas(0, 0);
  const last = meshToCanvas(mesh.rows - 1, mesh.columns - 1);
  // Each grid square tinted by its share of steep ground, and lit by its
  // share of ground seen
  const tintSquares = (data: SharesType, color: string, most: number) => {
    const { lines: squareLines, first, columns } = data.squares;
    const edge = (axis: 'row' | 'column', n: number, count: number) =>
      Math.min(
        count - 1,
        Math.max(0, squareLines.origin[axis] + n * squareLines.step[axis])
      );

    context.fillStyle = color;
    data.shares.forEach((share, k) => {
      if (!share) return;

      const kr = Math.floor(k / columns) + first.row;
      const kc = (k % columns) + first.column;
      const from = meshToCanvas(
        edge('row', kr, mesh.rows),
        edge('column', kc, mesh.columns)
      );
      const to = meshToCanvas(
        edge('row', kr + 1, mesh.rows),
        edge('column', kc + 1, mesh.columns)
      );

      context.globalAlpha = share * most;
      context.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
    });
    context.globalAlpha = 1;
  };

  if (steep) tintSquares(steep, colors.steep, 0.7);

  if (seen) tintSquares(seen, colors.text, SEEN_TINT / 100);

  if (showGrid) {
    context.strokeStyle = colors.grid;
    context.lineWidth = 0.75;
    context.strokeRect(first.x, first.y, last.x - first.x, last.y - first.y);
    context.beginPath();

    for (const at of linesBetween(
      lines.origin.row,
      lines.step.row,
      0,
      mesh.rows - 1
    )) {
      const { y } = meshToCanvas(at, 0);

      context.moveTo(first.x, y);
      context.lineTo(last.x, y);
    }

    for (const at of linesBetween(
      lines.origin.column,
      lines.step.column,
      0,
      mesh.columns - 1
    )) {
      const { x } = meshToCanvas(0, at);

      context.moveTo(x, first.y);
      context.lineTo(x, last.y);
    }

    context.stroke();
  }

  for (const { edges, style } of sections) {
    const { color, tint } = SECTION_STYLES[style];
    const from = toCanvas({ row: edges.row0, column: edges.column0 });
    const to = toCanvas({ row: edges.row1, column: edges.column1 });

    context.fillStyle = colors[color];
    context.globalAlpha = tint / 100;
    context.fillRect(from.x, from.y, to.x - from.x, to.y - from.y);
    context.globalAlpha = 1;
    context.strokeStyle = colors[color];
    context.lineWidth = 1.5;
    context.strokeRect(from.x, from.y, to.x - from.x, to.y - from.y);
  }

  for (const { name, position } of markers) {
    const { x, y } = toCanvas(position);

    drawMarker(context, x, y, name, colors);
  }

  drawLines(context, toCanvas, outlines, colors, true);
  drawLines(context, toCanvas, routes, colors, false);
  drawProfile(context, toCanvas, profile, colors);

  if (viewpoint) drawViewpoint(context, toCanvas(viewpoint), colors);

  // Scale bar, bottom left, for the length on show
  const shown = scale * zoom.zoom;
  const length = scaleBarLength((grid.columns * grid.cellSize.x) / zoom.zoom);
  const barX = left;
  const barY = top + grid.rows * grid.cellSize.y * scale + 16;

  context.strokeStyle = colors.text;
  context.fillStyle = colors.text;
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(barX, barY - 4);
  context.lineTo(barX, barY);
  context.lineTo(barX + length * shown, barY);
  context.lineTo(barX + length * shown, barY - 4);
  context.stroke();
  context.font = colors.font;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillText(
    length >= 1000 ? `${length / 1000} km` : `${length} m`,
    barX + length * shown + 8,
    barY - 2
  );

  return (point) => {
    const { x, y } = unzoomPoint(point, size, zoom);
    const row = (y - top) / (grid.cellSize.y * scale) - 0.5;
    const column = (x - left) / (grid.cellSize.x * scale) - 0.5;

    return row < -0.5 ||
      column < -0.5 ||
      row > grid.rows - 0.5 ||
      column > grid.columns - 0.5
      ? null
      : { row, column };
  };
};
