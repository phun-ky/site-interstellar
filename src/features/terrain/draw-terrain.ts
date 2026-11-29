import {
  contours,
  gridValueAt,
  hillshadeGrid,
  joinSegments,
  type GridInterface,
  type GridPositionInterface
} from '@interstellar-tools/maps';
import type { Radians } from '@interstellar-tools/types';

import { makeProjector, type CameraType } from './terrain-math';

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
  context.ellipse(x, y, 9, 4.5, 0, 0, Math.PI * 2);
  context.stroke();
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

export type Draw3dOptionsType = {
  /** The heights, and a coarser mesh of them, `factor` cells to a mesh cell. */
  grid: GridInterface;
  mesh: GridInterface;
  factor: number;
  range: { min: number; max: number };
  camera: CameraType;
  showGrid: boolean;
  /** Contour levels, in m, or none. */
  levels: number[];
  interval: number;
  markers: MarkerType[];
  colors: TerrainColorsType;
};

/**
 * Draws the terrain as a 3D mesh, painted far to near, so nearer ground
 * hides what is behind it, contour lines with it.
 *
 * @param {CanvasRenderingContext2D} context - The canvas's context, in CSS pixels.
 * @param {{ width: number, height: number }} size - The canvas's size, in CSS pixels.
 * @param {Draw3dOptionsType} options - What to draw.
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
    levels,
    interval,
    markers,
    colors
  }: Draw3dOptionsType
): void => {
  const project = makeProjector(grid, range, camera, size);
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
    context.fillStyle = colors.background;
    context.fill();

    if (showGrid) {
      context.strokeStyle = colors.grid;
      context.lineWidth = 0.75;
      context.stroke();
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
};

export type Draw2dOptionsType = {
  grid: GridInterface;
  /** The shaded relief, drawn once per site: see {@link shadeRelief}. */
  relief: HTMLCanvasElement | OffscreenCanvas;
  levels: number[];
  interval: number;
  markers: MarkerType[];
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
 * bolder), the markers and a scale bar.
 *
 * @param {CanvasRenderingContext2D} context - The canvas's context, in CSS pixels.
 * @param {{ width: number, height: number }} size - The canvas's size, in CSS pixels.
 * @param {Draw2dOptionsType} options - What to draw.
 */
export const drawTerrain2d = (
  context: CanvasRenderingContext2D,
  size: { width: number; height: number },
  { grid, relief, levels, interval, markers, colors }: Draw2dOptionsType
): void => {
  const { scale, left, top } = fit2d(grid, size);
  // A grid position's place on the canvas: cells' centres are half a cell in
  const toCanvas = ({ row, column }: GridPositionInterface) => ({
    x: left + (column + 0.5) * grid.cellSize.x * scale,
    y: top + (row + 0.5) * grid.cellSize.y * scale
  });

  context.fillStyle = colors.background;
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingEnabled = true;
  context.drawImage(
    relief,
    left,
    top,
    grid.columns * grid.cellSize.x * scale,
    grid.rows * grid.cellSize.y * scale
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

  for (const { name, position } of markers) {
    const { x, y } = toCanvas(position);

    drawMarker(context, x, y, name, colors);
  }

  // Scale bar, bottom left
  const length = scaleBarLength(grid.columns * grid.cellSize.x);
  const barX = left;
  const barY = top + grid.rows * grid.cellSize.y * scale + 16;

  context.strokeStyle = colors.text;
  context.fillStyle = colors.text;
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(barX, barY - 4);
  context.lineTo(barX, barY);
  context.lineTo(barX + length * scale, barY);
  context.lineTo(barX + length * scale, barY - 4);
  context.stroke();
  context.font = colors.font;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillText(
    length >= 1000 ? `${length / 1000} km` : `${length} m`,
    barX + length * scale + 8,
    barY - 2
  );
};
