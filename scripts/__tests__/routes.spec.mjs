import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { makeRoute, simplify } from '../terrain/make-routes.mjs';

/** About 1 m a step east at the equator of a body this size, in degrees. */
const RADIUS = 180 / Math.PI;

describe('simplify', () => {
  test('leaves out points within the tolerance, and keeps a corner', () => {
    // East 4 m with 0.5 m of jitter, then 4 m north
    const points = [
      [0, 0],
      [1, 0.5],
      [2, -0.5],
      [3, 0.5],
      [4, 0],
      [4, 2],
      [4, 4]
    ];

    assert.deepEqual(simplify(points, 1, RADIUS), [
      [0, 0],
      [4, 0],
      [4, 4]
    ]);
  });
});

describe('makeRoute', () => {
  test('joins the drives in the order driven, as latitude and longitude', () => {
    // 10 m sides, past the 2 m the route may stray
    const drive = (sol, start, coordinates) => ({
      geometry: { type: 'LineString', coordinates },
      properties: { sol, SCLK_START: start }
    });
    const route = makeRoute(
      {
        features: [
          drive(20, 200, [
            [10, 0],
            [10, 10]
          ]),
          drive(14, 100, [
            [0, 0],
            [10, 0]
          ])
        ]
      },
      {
        features: [
          { properties: { dist_total_m: 2 } },
          { properties: { dist_total_m: 4 } }
        ]
      },
      RADIUS
    );

    assert.deepEqual(route, {
      driven: 4,
      sols: [14, 20],
      points: [
        [0, 0],
        [0, 10],
        [10, 10]
      ]
    });
  });
});
