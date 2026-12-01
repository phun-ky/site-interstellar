import {
  J2000_UTC,
  MILLISECONDS_PER_DAY,
  MOONS,
  PLANETS
} from '@interstellar-tools/constants';
import {
  applyMatrix3,
  computeAngle,
  rot1,
  subsolarPoint
} from '@interstellar-tools/equations';

import {
  getEclipticPosition,
  OBLIQUITY
} from '../celestial-bodies/utils/orbit-orientation';

import { sunInSky, type SkyPlaceType } from './terrain-math';

/** The Sun at a place and moment, and how long a solar day is there. */
export type SunType = SkyPlaceType & {
  /** The body's solar day, from noon to noon, in Earth days. */
  day: number;
};

const BODIES = [...PLANETS, ...MOONS];
const ECLIPTIC_TO_ICRF = rot1(OBLIQUITY);

/**
 * The Sun seen from a place on a planet or moon at a moment. The body is
 * turned by its IAU rotation model, and lit from where its orbit, or its
 * planet's orbit for a moon, puts it at the moment, as on the map.
 *
 * @param {string} bodyId - The body, by id, such as `'mars'`.
 * @param {{ latitude: number, longitude: number }} place - The place, in degrees, longitude east.
 * @param {Date} date - The moment, on or after 1972-01-01.
 * @returns {SunType | null} The Sun's height, direction, the local solar
 *   time and the solar day; `null` for a body without a rotation model or
 *   an orbit, or a moment its model doesn't cover.
 *
 * @example
 * ```ts
 * sunAt('mars', { latitude: 18.4447, longitude: 77.4508 }, landing);
 * ```
 */
export const sunAt = (
  bodyId: string,
  place: { latitude: number; longitude: number },
  date: Date
): SunType | null => {
  const body = BODIES.find(({ id }) => id === bodyId);
  const iau = body && 'rotation' in body ? body.rotation?.iau : undefined;
  // A moon is lit from where its planet is
  const orbiter = MOONS.some(({ id }) => id === bodyId)
    ? PLANETS.find(({ id }) => id === body?.parent)
    : body;
  const orbit = orbiter && 'orbit' in orbiter ? orbiter.orbit : undefined;

  if (!body || !iau || !orbit || !('period' in orbit)) return null;

  const days = (date.getTime() - J2000_UTC.getTime()) / MILLISECONDS_PER_DAY;
  const position = getEclipticPosition({
    ...orbit,
    angle: computeAngle(orbit, { value: days, unit: 'd' })
  });

  if (!position) return null;

  const [x, y, z] = applyMatrix3(ECLIPTIC_TO_ICRF, position);

  try {
    const subsolar = subsolarPoint(iau, [-x, -y, -z], date);
    const turn = body.rotation!.period.value;
    const year = orbit.period.value;

    return {
      ...sunInSky(place, subsolar),
      day: 1 / (1 / turn - 1 / year)
    };
  } catch {
    // Before 1972, which the rotation models don't cover
    return null;
  }
};
