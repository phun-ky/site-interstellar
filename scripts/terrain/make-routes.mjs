// Make the terrain view's rover routes: each rover's drives, joined in the
// order driven and simplified to within TOLERANCE m, written by site to
// src/features/terrain/routes.json. The site ships the file and loads
// nothing from the source.
//
// Usage: node scripts/terrain/make-routes.mjs
import { writeFileSync } from 'node:fs';

const ROUTES_JSON = 'src/features/terrain/routes.json';
/** How far the simplified route may stray from the drives, in m. */
const TOLERANCE = 2;
const DEG = Math.PI / 180;
/**
 * Routes, by site: the rover's drives and waypoints as NASA's MMGIS map of
 * the mission publishes them, as GeoJSON in longitude and latitude.
 */
const ROUTES = [
  {
    site: 'jezero',
    name: 'Perseverance’s route',
    radius: 3396190,
    traverse:
      'https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_traverse.json',
    waypoints:
      'https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_waypoints.json',
    credit: {
      text: 'NASA/JPL-Caltech',
      url: 'https://science.nasa.gov/mission/mars-2020-perseverance/location-map/'
    }
  }
];

/**
 * A line's points with those it can do without left out: none of them is
 * more than `tolerance` from the line kept (Ramer–Douglas–Peucker).
 *
 * @param {[number, number][]} points - Longitude and latitude, in degrees.
 * @param {number} tolerance - How far it may stray, in m.
 * @param {number} radius - The body's radius, in m.
 * @returns {[number, number][]} The points kept, the ends always.
 */
export const simplify = (points, tolerance, radius) => {
  const scale = radius * DEG;
  const across = Math.cos((points[0]?.[1] ?? 0) * DEG);
  const xy = points.map(([lon, lat]) => [lon * scale * across, lat * scale]);
  const keep = new Uint8Array(points.length);
  const stack = [[0, points.length - 1]];

  keep[0] = 1;
  keep[points.length - 1] = 1;

  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const length = Math.hypot(bx - ax, by - ay);

    let far = -1;
    let most = tolerance;

    for (let i = a + 1; i < b; i++) {
      const [x, y] = xy[i];
      const d = length
        ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length
        : Math.hypot(x - ax, y - ay);

      if (d > most) [far, most] = [i, d];
    }

    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }

  return points.filter((_, i) => keep[i]);
};

/**
 * A route from a rover's drives: joined in the order driven, simplified.
 *
 * @param {object} traverse - The drives, GeoJSON lines with `sol` and `SCLK_START`.
 * @param {object} waypoints - The waypoints, with `dist_total_m`.
 * @param {number} radius - The body's radius, in m.
 * @returns {{ driven: number, sols: [number, number], points: [number, number][] }} How far it has driven, in m, over which sols, and its points as latitude and longitude.
 */
export const makeRoute = (traverse, waypoints, radius) => {
  const drives = [...traverse.features].sort(
    (a, b) => a.properties.SCLK_START - b.properties.SCLK_START
  );
  const points = drives.flatMap(({ geometry }) =>
    geometry.coordinates.map(([lon, lat]) => [lon, lat])
  );
  const sols = drives.map(({ properties }) => properties.sol);

  return {
    driven: Math.max(
      ...waypoints.features.map(({ properties }) => properties.dist_total_m)
    ),
    sols: [Math.min(...sols), Math.max(...sols)],
    points: simplify(points, TOLERANCE, radius).map(([lon, lat]) => [
      Number(lat.toFixed(6)),
      Number(lon.toFixed(6))
    ])
  };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const routes = {};

  for (const { site, name, radius, traverse, waypoints, credit } of ROUTES) {
    const [drives, stops] = await Promise.all(
      [traverse, waypoints].map(async (url) => {
        const response = await fetch(url);

        if (!response.ok) throw new Error(`${url}: ${response.status}`);

        return response.json();
      })
    );
    const route = makeRoute(drives, stops, radius);

    routes[site] = { name, ...route, credit };
    console.log(
      `${site}: ${route.points.length} points, ${(route.driven / 1000).toFixed(2)} km, sols ${route.sols.join('–')}`
    );
  }

  // A point to a line, as Prettier writes it
  writeFileSync(
    ROUTES_JSON,
    `${JSON.stringify(routes, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]')}\n`
  );
}
