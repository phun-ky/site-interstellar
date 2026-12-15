import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { sunAt } from '../sun';

const close = (a: number, b: number, eps: number) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

describe('sunAt', () => {
  test('puts the Sun due south at Meteor Crater’s solar noon on the June solstice', () => {
    const sun = sunAt(
      'earth',
      { latitude: 35.0275, longitude: -111.0225 },
      new Date('2024-06-20T19:26:00Z')
    )!;

    // 90° − (35.03° − 23.44°)
    close(sun.elevation, 78.4, 0.2);
    close(sun.azimuth, 180, 1);
    close(sun.localSolarTime, 12, 0.05);
    close(sun.day, 1, 0.001);
  });

  test('agrees with Mars24 at Perseverance’s landing', () => {
    // Mars24 (Allison & McEwen 2000): Ls 5.65°, local true solar time
    // 15.440 h, the Sun 37.02° up
    const sun = sunAt(
      'mars',
      { latitude: 18.4447, longitude: 77.4508 },
      new Date('2021-02-18T20:55:00Z')
    )!;

    close(sun.localSolarTime, 15.44, 0.02);
    close(sun.elevation, 37.02, 0.2);
    // Afternoon: in the west
    assert.ok(sun.azimuth > 180 && sun.azimuth < 360);
    close(sun.day, 1.0275, 0.0001);
  });

  test('lights the Moon from where the Earth is, a solar day a month', () => {
    const sun = sunAt(
      'moon',
      { latitude: 0.6741, longitude: 23.473 },
      new Date('2025-01-01T00:00:00Z')
    )!;

    close(sun.day, 29.53, 0.01);
  });

  test('is null before the rotation models start, and for a body without one', () => {
    assert.equal(
      sunAt(
        'moon',
        { latitude: 0.6741, longitude: 23.473 },
        new Date('1969-07-20T20:17:00Z')
      ),
      null
    );
    assert.equal(
      sunAt('nowhere', { latitude: 0, longitude: 0 }, new Date()),
      null
    );
  });
});
