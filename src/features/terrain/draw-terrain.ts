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
  toMesh,
  unzoomPoint,
  zoomPoint,
  type CameraType,
  type GridLinesType,
  type SectionType,
  type ZoomType
} from './terrain-math';

export type TerrainColorsType = {
  background: string;
  grid: string;
  contour: string;
  indexContour: string;
  marker: string;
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
      // Mixed, not see-through: overlapping see-through pieces show seams
      fill: `color-mix(in srgb, ${colors[color]} ${tint}%, ${colors.background})`,
      line: colors[color]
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
    // A square wholly in a section is filled with it, edge to edge, as a
    // square's smoothed edges would otherwise show a seam over its neighbour
    const whole = areas.findLast(
      (a) =>
        row >= a.row0 &&
        row + 1 <= a.row1 &&
        column >= a.column0 &&
        column + 1 <= a.column1
    );

    context.fillStyle = whole ? whole.fill : colors.background;
    context.fill();

    if (whole) {
      context.strokeStyle = whole.fill;
      context.lineWidth = 1;
      context.stroke();
    }

    for (const area of areas) {
      const top = Math.max(row, area.row0);
      const bottom = Math.min(row + 1, area.row1);
      const left = Math.max(column, area.column0);
      const right = Math.min(column + 1, area.column1);

      if (top >= bottom || left >= right) continue;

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
      // Outlined in the same colour, so the pieces' smoothed edges don't show
      // the dark ground between them
      context.fillStyle = area.fill;
      context.strokeStyle = area.fill;
      context.lineWidth = 1;
      context.fill();
      context.stroke();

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

      if (drawn.length) outlines.push({ line: area.line, drawn });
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
 * Shaded relief of a grid, lit from the north-west, as an image a cell to a
 * pixel: dark to the teal of `color`.
 *
 * @param {GridInterface} grid - Heights in m.
 * @param {[number, number, number]} color - The lit colour, as RGB.
 * @returns {OffscreenCanvas} The image.
 */
export const shadeRelief = (
  grid: GridInterface,
  color: [number, number, number]
): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(grid.columns, grid.rows);
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(grid.columns, grid.rows);
  const shade = hillshadeGrid(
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
