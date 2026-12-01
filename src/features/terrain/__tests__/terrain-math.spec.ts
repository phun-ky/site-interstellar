import { createGrid } from '@interstellar-tools/maps';

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  downsample,
  ellipseCells,
  ellipseOutline,
  gridSquares,
  barycentric,
  fromMesh,
  linesBetween,
  makeProjector,
  NO_ZOOM,
  pathProfile,
  profile,
  profileFigures,
  sectionArea,
  steepness,
  squareIndex,
  squareMeans,
  squareShares,
  subGrid,
  sunInSky,
  sunlit,
  niceInterval,
  terrainStats,
  toMesh,
  unzoomPoint,
  viewshed,
  zoomAbout,
  zoomPoint
} from '../terrain-math';

const close = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const grid = (rows: number, columns: number, values: number[], cell = 10) =>
  createGrid({ rows, columns, values, cellSize: { x: cell, y: cell } });
/** Rising 1 m a 10 m cell to the east. */
const ramp = grid(
  4,
  4,
  Array.from({ length: 16 }, (_, i) => i % 4)
);

describe('downsample', () => {
  test('takes block means, leaving out missing cells, with larger cells', () => {
    const coarse = downsample(
      grid(4, 4, [1, 3, 10, NaN, 5, 7, NaN, NaN, 0, 0, 2, 2, 0, 0, 2, 2]),
      2
    );

    assert.deepEqual([...coarse.values], [4, 10, 0, 2]);
    assert.deepEqual(coarse.cellSize, { x: 20, y: 20 });
  });

  test('leaves out a partial block at the far edges, and a block with no values is missing', () => {
    const coarse = downsample(grid(3, 3, Array(9).fill(NaN)), 2);

    assert.equal(coarse.rows, 1);
    assert.equal(coarse.columns, 1);
    assert.ok(Number.isNaN(coarse.values[0]!));
  });
});

describe('terrainStats', () => {
  test('finds the extremes, the ground covered and the mean slope', () => {
    const stats = terrainStats(ramp);

    assert.equal(stats.min, 0);
    assert.equal(stats.max, 3);
    assert.deepEqual(stats.minAt, { row: 0, column: 0 });
    assert.deepEqual(stats.maxAt, { row: 0, column: 3 });
    assert.equal(stats.width, 40);
    assert.equal(stats.height, 40);
    close(stats.meanSlope, (Math.atan(0.1) * 180) / Math.PI);
  });

  test('has no extremes or slope without heights', () => {
    const stats = terrainStats(grid(3, 3, Array(9).fill(NaN)));

    assert.ok(Number.isNaN(stats.min));
    assert.ok(Number.isNaN(stats.max));
    assert.ok(Number.isNaN(stats.meanSlope));
  });
});

describe('niceInterval', () => {
  test('rounds to 1, 2, 2.5 or 5 × a power of ten, about 12 lines', () => {
    // Meteor Crater, Tranquility Base and Jezero's relief
    assert.equal(niceInterval(185.4), 20);
    assert.equal(niceInterval(61), 10);
    assert.equal(niceInterval(1104.3), 100);
    assert.equal(niceInterval(30), 2.5);
    assert.equal(niceInterval(0), 1);
    assert.equal(niceInterval(NaN), 1);
  });
});

describe('makeProjector', () => {
  const size = { width: 800, height: 600 };
  const range = { min: 0, max: 3 };

  test('looking straight down with north up, draws the grid as a map', () => {
    const project = makeProjector(
      ramp,
      range,
      { yaw: 0, pitch: Math.PI / 2, exaggeration: 1 },
      size
    );
    const middle = project({ row: 1.5, column: 1.5 }, 1.5);
    const northWest = project({ row: 0, column: 0 }, 0);
    const southEast = project({ row: 3, column: 3 }, 0);

    close(middle.x, 400);
    close(middle.y, 300);
    assert.ok(northWest.x < middle.x && northWest.y < middle.y);
    assert.ok(southEast.x > middle.x && southEast.y > middle.y);
    // Height doesn't move a point seen from straight above
    close(project({ row: 0, column: 0 }, 3).y, northWest.y, 1e-6);
  });

  test('from the south, the north is farther and higher ground is drawn higher', () => {
    const project = makeProjector(
      ramp,
      range,
      { yaw: 0, pitch: Math.PI / 6, exaggeration: 1 },
      size
    );
    const north = project({ row: 0, column: 1.5 }, 0);
    const south = project({ row: 3, column: 1.5 }, 0);

    assert.ok(north.depth > south.depth);
    assert.ok(project({ row: 3, column: 1.5 }, 3).y < south.y);
  });

  test('keeps the terrain inside the canvas at any turn and tilt', () => {
    for (let yaw = 0; yaw < 2 * Math.PI; yaw += 0.3) {
      for (const pitch of [0.2, 0.6, 1.2, Math.PI / 2]) {
        const project = makeProjector(
          ramp,
          range,
          { yaw, pitch, exaggeration: 20 },
          size
        );

        for (const row of [-0.5, 3.5]) {
          for (const column of [-0.5, 3.5]) {
            for (const z of [0, 3]) {
              const { x, y } = project({ row, column }, z);

              assert.ok(x >= 0 && x <= 800 && y >= 0 && y <= 600, `${x}, ${y}`);
            }
          }
        }
      }
    }
  });
});

describe('toMesh', () => {
  test('puts a mesh cell’s centre on its row and column', () => {
    // Mesh cell 3 of factor 4 covers full cells 12 to 15, centred on 13.5
    assert.deepEqual(toMesh({ row: 13.5, column: 1.5 }, 4), {
      row: 3,
      column: 0
    });
  });
});

describe('linesBetween', () => {
  test('gives the lines in a range, ends included, either side of the origin', () => {
    assert.deepEqual(linesBetween(10, 4, 0, 18), [2, 6, 10, 14, 18]);
    assert.deepEqual(linesBetween(10, 4, 3, 5), []);
    assert.deepEqual(linesBetween(0.5, 2.5, 0, 6), [0.5, 3, 5.5]);
  });
});

describe('sectionArea', () => {
  const mesh = { rows: 64, columns: 64 };

  test('is size × size grid squares, centred on the place when the grid goes through it', () => {
    const lines = {
      origin: { row: 31.5, column: 20 },
      step: { row: 3, column: 2.5 }
    };

    assert.deepEqual(sectionArea({ row: 31.5, column: 20 }, lines, mesh, 4), {
      row0: 25.5,
      row1: 37.5,
      column0: 15,
      column1: 25
    });
  });

  test('centres an even size on the nearest crossing, an odd one on the square', () => {
    const lines = {
      origin: { row: 0, column: 0 },
      step: { row: 4, column: 4 }
    };

    // 31.5 is nearest 32, and 9 nearest 8
    assert.deepEqual(sectionArea({ row: 31.5, column: 9 }, lines, mesh, 4), {
      row0: 24,
      row1: 40,
      column0: 0,
      column1: 16
    });
    // 31.5 is in the square from 28 to 32, and 9 in the one from 8 to 12
    assert.deepEqual(sectionArea({ row: 31.5, column: 9 }, lines, mesh, 1), {
      row0: 28,
      row1: 32,
      column0: 8,
      column1: 12
    });
    assert.deepEqual(sectionArea({ row: 31.5, column: 9 }, lines, mesh, 3), {
      row0: 24,
      row1: 36,
      column0: 4,
      column1: 16
    });
  });

  test('is cut at the mesh’s edges', () => {
    const lines = {
      origin: { row: 0, column: 0 },
      step: { row: 8, column: 8 }
    };

    assert.deepEqual(sectionArea({ row: 0, column: 63 }, lines, mesh, 4), {
      row0: 0,
      row1: 16,
      column0: 48,
      column1: 63
    });
  });
});

describe('fromMesh', () => {
  test('undoes toMesh', () => {
    assert.deepEqual(fromMesh(toMesh({ row: 13.5, column: 7 }, 4), 4), {
      row: 13.5,
      column: 7
    });
  });
});

describe('subGrid', () => {
  test('takes the cells whose centres are in the section', () => {
    const part = subGrid(
      grid(
        4,
        4,
        Array.from({ length: 16 }, (_, i) => i)
      ),
      { row0: 0.5, row1: 2, column0: -1, column1: 1.5 }
    );

    assert.equal(part.rows, 2);
    assert.equal(part.columns, 2);
    assert.deepEqual([...part.values], [4, 5, 8, 9]);
  });
});

describe('barycentric', () => {
  const triangle = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 }
  ];

  test('weighs the corners of a point inside', () => {
    const [a, b, c] = barycentric({ x: 2, y: 3 }, triangle)!;

    close(a, 0.5);
    close(b, 0.2);
    close(c, 0.3);
  });

  test('is null outside, and for a flat triangle', () => {
    assert.equal(barycentric({ x: 8, y: 8 }, triangle), null);
    assert.equal(
      barycentric({ x: 1, y: 1 }, [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
        { x: 2, y: 2 }
      ]),
      null
    );
  });
});

describe('zoomAbout', () => {
  const size = { width: 200, height: 100 };

  test('keeps the point it zooms about in place, and undoes with unzoomPoint', () => {
    const at = { x: 150, y: 20 };
    const before = unzoomPoint(at, size, NO_ZOOM);
    const view = zoomAbout(NO_ZOOM, size, at, 3);
    const after = zoomPoint(before, size, view);

    assert.equal(view.zoom, 3);
    close(after.x, at.x);
    close(after.y, at.y);

    const back = unzoomPoint(zoomPoint({ x: 7, y: 9 }, size, view), size, view);

    close(back.x, 7);
    close(back.y, 9);
  });

  test('stops between no zoom, centred again, and 16 times', () => {
    const view = zoomAbout(NO_ZOOM, size, { x: 0, y: 0 }, 100);

    assert.equal(view.zoom, 16);
    assert.deepEqual(zoomAbout(view, size, { x: 0, y: 0 }, 0.01), NO_ZOOM);
  });
});

describe('steepness', () => {
  const slopes = grid(1, 4, [0, Math.PI / 12, Math.PI / 4, NaN]);

  test('gives the steepest slope and the share over the limit, leaving out missing cells', () => {
    const { steepest, share } = steepness(slopes, 10);

    close(steepest, 45);
    close(share, 2 / 3);
  });

  test('is NaN with no slopes', () => {
    assert.ok(Number.isNaN(steepness(grid(1, 1, [NaN]), 10).share));
  });
});

describe('gridSquares and squareIndex', () => {
  // Lines 2 apart through 3 over a 10 × 10 mesh: squares from 1 to 9
  const squares = gridSquares(
    { origin: { row: 3, column: 3 }, step: { row: 2, column: 4 } },
    { rows: 10, columns: 10 }
  );

  test('covers the mesh, part squares at its edges included', () => {
    // Rows: -1–1, 1–3, … 7–9; columns: -5–(-1)… cut: -1–3, 3–7, 7–11
    assert.deepEqual(
      { first: squares.first, rows: squares.rows, columns: squares.columns },
      { first: { row: -2, column: -1 }, rows: 5, columns: 3 }
    );
  });

  test('finds a place’s square, and the nearest for one off them', () => {
    assert.equal(squareIndex(squares, { row: 0, column: 0 }), 0);
    assert.equal(squareIndex(squares, { row: 3.5, column: 8 }), 2 * 3 + 2);
    assert.equal(squareIndex(squares, { row: 99, column: -99 }), 4 * 3);
  });
});

describe('squareShares', () => {
  test('gives each grid square the share of its cells that pass', () => {
    // Steep on the east half of a 4 × 4 grid; squares 2 cells a side
    const slopes = grid(
      4,
      4,
      Array.from({ length: 16 }, (_, i) => (i % 4 >= 2 ? Math.PI / 4 : 0))
    );
    const squares = gridSquares(
      { origin: { row: 0, column: 0 }, step: { row: 2, column: 2 } },
      { rows: 4, columns: 4 }
    );

    assert.deepEqual(
      [...squareShares(slopes, squares, 1, (s) => s > Math.PI / 6)],
      [0, 1, 0, 1]
    );
  });
});

describe('ellipseOutline and ellipseCells', () => {
  // 10 m cells; 30 m by 10 m half axes, the long one east–west
  const flat = grid(
    11,
    11,
    Array.from({ length: 121 }, () => 1)
  );
  const ellipse = { centre: { row: 5, column: 5 }, a: 30, b: 10, azimuth: 90 };

  test('puts the outline on the ends of its axes', () => {
    const outline = ellipseOutline(flat, ellipse, 4);

    close(outline[0]!.column, 8);
    close(outline[0]!.row, 5);
    close(outline[1]!.column, 5);
    // The short axis, a quarter turn on: south
    close(outline[1]!.row, 6);
    assert.equal(outline.length, 5);
  });

  test('keeps only the cells inside', () => {
    const inside = ellipseCells(flat, ellipse).values.filter(
      (v) => !Number.isNaN(v)
    );

    // Row 5: columns 2 to 8; rows 4 and 6 touch it at column 5 only
    assert.equal(inside.length, 7 + 1 + 1);
  });
});

describe('profile', () => {
  test('samples heights about a cell apart, between cells', () => {
    // ramp rises 1 m a 10 m cell to the east
    const points = profile(
      ramp,
      { row: 1, column: 0 },
      { row: 1, column: 2.5 }
    );

    assert.equal(points.length, 4);
    close(points.at(-1)!.distance, 25);
    close(points.at(-1)!.height - points[0]!.height, 2.5);
  });
});

describe('pathProfile', () => {
  test('goes on from leg to leg, without the corners twice', () => {
    // East 20 m, rising 2 m, then south 10 m on the level
    const points = pathProfile(ramp, [
      { row: 1, column: 0 },
      { row: 1, column: 2 },
      { row: 2, column: 2 }
    ]);

    assert.deepEqual(
      points.map(({ distance, height }) => [distance, height]),
      [
        [0, 0],
        [10, 1],
        [20, 2],
        [30, 2]
      ]
    );
  });
});

describe('profileFigures', () => {
  test('gives the length, rise, extremes and steepest grade', () => {
    const figures = profileFigures([
      { distance: 0, height: 5 },
      { distance: 10, height: 15 },
      { distance: 20, height: 12 }
    ]);

    assert.deepEqual(
      { ...figures, steepest: Math.round(figures.steepest) },
      { length: 20, rise: 7, highest: 15, lowest: 5, steepest: 45 }
    );
  });
});

describe('viewshed', () => {
  // 3 rows of 10 m cells, flat but for a 10 m wall down column 5
  const wall = grid(
    3,
    11,
    Array.from({ length: 33 }, (_, i) => (i % 11 === 5 ? 10 : 0))
  );
  const row = (seen: { values: ArrayLike<number> }, r: number) =>
    Array.from(seen.values).slice(r * 11, r * 11 + 11);

  test('sees up to and onto a wall, and not behind it', () => {
    const seen = viewshed(wall, { row: 1, column: 0 }, 2, Infinity);

    assert.deepEqual(row(seen, 1), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
  });

  test('sees over it from higher up', () => {
    const seen = viewshed(wall, { row: 1, column: 0 }, 100, Infinity);

    assert.deepEqual(row(seen, 1), Array(11).fill(1));
  });

  test('loses flat ground past the horizon on a small body', () => {
    // From 2 m up, the horizon is √(2Rh) = 20 m away on a 100 m body
    const flat = grid(3, 11, Array(33).fill(0));
    const seen = viewshed(flat, { row: 1, column: 0 }, 2, 100);

    assert.deepEqual(row(seen, 1), [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('squareMeans', () => {
  test('gives each grid square the mean of its cells', () => {
    const squares = gridSquares(
      { origin: { row: 0, column: 0 }, step: { row: 2, column: 2 } },
      { rows: 4, columns: 4 }
    );

    // ramp: columns 0 to 3 are 0 to 3 m
    assert.deepEqual([...squareMeans(ramp, squares, 1)], [0.5, 2.5, 0.5, 2.5]);
  });
});

describe('sunInSky', () => {
  const overhead = { latitude: 0, longitude: 0 };

  test('is overhead under the subsolar point, at noon', () => {
    const sky = sunInSky(overhead, overhead);

    close(sky.elevation, 90);
    close(sky.localTime, 12);
  });

  test('is setting in the west a quarter turn east of it', () => {
    const sky = sunInSky({ latitude: 0, longitude: 90 }, overhead);

    close(sky.elevation, 0);
    close(sky.azimuth, 270);
    close(sky.localTime, 18);
  });

  test('is in the south at noon north of it', () => {
    const sky = sunInSky({ latitude: 40, longitude: 0 }, overhead);

    close(sky.elevation, 50);
    close(sky.azimuth, 180);
  });
});

describe('sunlit', () => {
  // 3 rows of 10 m cells, flat but for a 10 m wall down column 5
  const wall = grid(
    3,
    11,
    Array.from({ length: 33 }, (_, i) => (i % 11 === 5 ? 10 : 0))
  );
  const row = (lit: { values: ArrayLike<number> }) =>
    Array.from(lit.values).slice(11, 22);

  test('casts a wall’s shadow away from a low Sun', () => {
    // From the west, 30° up: the 10 m wall's shadow is 17 m long
    const lit = sunlit(wall, { elevation: 30, azimuth: 270 }, Infinity);

    assert.deepEqual(row(lit), [1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1]);
  });

  test('lights a slope from a Sun above it, at any angle to the grid', () => {
    // 20 × 20 cells of 10 m, rising 8° towards the north-east
    const rising = grid(
      20,
      20,
      Array.from(
        { length: 400 },
        (_, i) =>
          (((i % 20) * 10 + (19 - Math.floor(i / 20)) * 10) / Math.SQRT2) *
          Math.tan((8 * Math.PI) / 180)
      )
    );
    const shaded = (elevation: number) =>
      [...sunlit(rising, { elevation, azimuth: 45 }, Infinity).values].filter(
        (v) => v === 0
      ).length;

    // Rounding each step to the nearest cell, √2 cells away on the
    // diagonal, put 361 of them in shadow
    assert.equal(shaded(10), 0);
    assert.ok(shaded(7) > 300);
  });

  test('casts mirror-image shadows from mirror-image Suns', () => {
    const cone = grid(
      21,
      21,
      Array.from({ length: 441 }, (_, i) =>
        Math.max(0, 40 - 4 * Math.hypot(Math.floor(i / 21) - 10, (i % 21) - 10))
      )
    );

    for (const azimuth of [30, 63.4, 100, 150]) {
      const east = sunlit(cone, { elevation: 8, azimuth }, Infinity).values;
      const west = sunlit(
        cone,
        { elevation: 8, azimuth: -azimuth },
        Infinity
      ).values;

      for (let row = 0; row < 21; row++)
        for (let column = 0; column < 21; column++)
          assert.equal(east[row * 21 + column], west[row * 21 + 20 - column]);
    }
  });

  test('puts everything in shadow with the Sun set', () => {
    const lit = sunlit(wall, { elevation: -5, azimuth: 270 }, Infinity);

    assert.deepEqual(row(lit), Array(11).fill(0));
  });
});
