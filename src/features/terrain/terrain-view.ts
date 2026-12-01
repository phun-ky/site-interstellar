import { MILLISECONDS_PER_DAY } from '@interstellar-tools/constants';
import {
  contourLevels,
  cropGrid,
  downsampleGrid,
  ellipseCells,
  ellipseOutline,
  gridValueAt,
  hillshadeGrid,
  pathProfile,
  profileStats,
  slopeGrid,
  sunlitGrid,
  viewshedGrid,
  type GridInterface,
  type GridPositionInterface,
  type GroundEllipseInterface
} from '@interstellar-tools/maps';
import type { Radians } from '@interstellar-tools/types';

import {
  drawTerrain2d,
  drawTerrain3d,
  shadeRelief,
  type MarkerType,
  type PickType,
  type SectionDrawType,
  type SharesType,
  type TerrainColorsType
} from './draw-terrain';
import ROUTES_JSON from './routes.json';
import {
  loadHeights,
  siteCell,
  siteCoordinates,
  TERRAIN_SITES,
  type TerrainSiteType
} from './sites';
import { sunAt, type SunType } from './sun';
import {
  fromMesh,
  gridSquares,
  niceInterval,
  NO_ZOOM,
  sectionArea,
  squareMeans,
  squareShares,
  steepness,
  terrainStats,
  toMesh,
  zoomAbout,
  type CameraType,
  type GridLinesType,
  type SectionType,
  type TerrainStatsType,
  type ZoomType
} from './terrain-math';

/** The most mesh cells along a side in the 3D view, to keep turning smooth. */
const MESH_SIDE = 64;
const DEG = Math.PI / 180;
const MIN_PITCH = 10 * DEG;
const MAX_PITCH = 89 * DEG;
const TURN_STEP = 15 * DEG;
const TILT_STEP = 5 * DEG;
/** Grid sizes offered, in m: the round ones that fit the plot. */
const GRID_SIZES = [
  10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000
];
/** Sections' sizes offered to hover and select, in grid squares a side. */
const SECTION_SIZES = [1, 2, 4, 6, 8];
/** Slope limits offered, in degrees: steeper ground is shaded and counted. */
const SLOPE_LIMITS = [5, 10, 15, 20, 25, 30, 35];
const DEFAULT_SLOPE_LIMIT = 15;
/**
 * Viewpoint heights offered, in m above the ground: a rover's mast camera
 * (Perseverance's is about 2 m up), a tower, a drone, an aircraft.
 */
const EYE_HEIGHTS = [2, 10, 100, 1000];
const DEFAULT_EYE_HEIGHT = 2;
/** A marked place's section, in grid squares a side. */
const MARKED_SIZE = 4;
const ZOOM_STEP = 1.5;
/** How far Shift and an arrow key move the view, in CSS pixels. */
const PAN_STEP = 40;
/** How far a press can move and still be a click, in CSS pixels. */
const CLICK_SLOP = 4;
const INTERVALS = [1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
const DEFAULT_CAMERA = { yaw: -30 * DEG, pitch: 35 * DEG };
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const metres = (m: number) =>
  Math.abs(m) >= 10000
    ? `${number.format(m / 1000)} km`
    : `${number.format(m)} m`;
/** A length on the ground: km from 1 km. */
const distance = (m: number) =>
  Math.abs(m) >= 1000 ? `${number.format(m / 1000)} km` : metres(m);
const angle = (value: number, positive: string, negative: string) =>
  `${Math.abs(value).toFixed(4)}° ${value < 0 ? negative : positive}`;
const coordinates = ({
  latitude,
  longitude
}: {
  latitude: number;
  longitude: number;
}) => `${angle(latitude, 'N', 'S')}, ${angle(longitude, 'E', 'W')}`;

type ClicksType = 'select' | 'profile' | 'viewpoint';

/**
 * A rover's route at a site, made by `scripts/terrain/make-routes.mjs`:
 * how far it has driven, in m, over which sols, and its points as latitude
 * and longitude, in degrees. Imported here, not with the sites, which the
 * map's page loads too.
 */
type RouteType = {
  name: string;
  driven: number;
  /** The first and last. */
  sols: number[];
  points: number[][];
  credit: { text: string; url: string };
};

const ROUTES = ROUTES_JSON as Record<string, RouteType>;

type LoadedType = {
  site: TerrainSiteType;
  grid: GridInterface;
  mesh: GridInterface;
  factor: number;
  stats: TerrainStatsType;
  markers: MarkerType[];
  /** The body's solar day, in Earth days, or 0 where the Sun can't be placed. */
  solarDay: number;
  /** Slopes, in radians, a cell to a cell. */
  slopes: GridInterface;
  /** The site's rover route, if it has one, on the grid. */
  route: (RouteType & { path: GridPositionInterface[] }) | null;
  /** What's slow to work out, by kind, kept for the inputs it was made from. */
  cache: Record<string, { key: string; value: unknown }>;
  /** Marked areas, such as a landing ellipse, with their outlines. */
  ellipses: {
    name: string;
    length: number;
    width: number;
    latitude: number;
    longitude: number;
    turnPublished: boolean;
    ellipse: GroundEllipseInterface;
    outline: GridPositionInterface[];
  }[];
};

const state = {
  loaded: null as LoadedType | null,
  view: '3d' as '3d' | '2d',
  camera: { ...DEFAULT_CAMERA, exaggeration: 1 } as CameraType,
  showGrid: true,
  /** Grid size, in m; 0 is the automatic size. */
  gridSize: 0,
  showContours: true,
  /** 0 is the automatic interval. */
  interval: 0,
  zoom: NO_ZOOM as ZoomType,
  /** Grid squares a side of the section hovered and selected. */
  sectionSize: 4,
  /** The selected section's edges, on the full grid. */
  selected: null as SectionType | null,
  /** The grid size the selected section was fitted to. */
  selectedGridSize: 0,
  /** The place under the pointer, on the full grid. */
  hover: null as GridPositionInterface | null,
  showSteep: false,
  /** Ground steeper than this, in degrees, is steep. */
  slopeLimit: DEFAULT_SLOPE_LIMIT,
  /** What a click on the terrain does. */
  clicks: 'select' as ClicksType,
  showRoute: true,
  /** Whether the profile is along the route, not between two clicks. */
  profileIsRoute: false,
  showSun: false,
  /** The UTC day the time-of-day slider starts on, in ms; 0 until first lit. */
  sunDay: 0,
  /** How far through the body's solar day from `sunDay`, 0 to 1. */
  sunPart: 0,
  /** Whether to light the ground seen from the viewpoint. */
  showSeen: false,
  /** Where the ground is seen from, on the full grid; null is the first marked place. */
  viewpoint: null as GridPositionInterface | null,
  /** How far above the ground the viewpoint is, in m. */
  eyeHeight: DEFAULT_EYE_HEIGHT,
  /** The profile's ends, on the full grid: none, one or two. */
  profile: [] as GridPositionInterface[],
  /** Whether dragging the 3D view moves it, rather than turning it. */
  dragMoves: false,
  /** Where a point on the canvas is on the terrain, as last drawn. */
  pick: null as PickType | null,
  frame: 0,
  /** Ignores a site that finishes loading after another was picked. */
  loading: ''
};
/** Makes an element with the `int` class, as everything in the HUD has. */
const make = <T extends HTMLElement = HTMLElement>(
  tag: string,
  text = '',
  className = '',
  id = ''
): T => {
  const element = document.createElement(tag) as T;

  element.className = `int${className ? ` ${className}` : ''}`;
  element.textContent = text;

  if (id) element.id = id;

  return element;
};
const byId = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
/** A labelled control inside a label, as a row of the controls column. */
const control = (label: string, input: HTMLElement, extra?: HTMLElement) => {
  const row = make<HTMLLabelElement>('label', '', 'mc-terrain-field');

  row.append(make('span', label), input);

  if (extra) row.append(extra);

  return row;
};
const button = (text: string, id: string, label = '') => {
  const element = make<HTMLButtonElement>(
    'button',
    text,
    'mc-terrain-button',
    id
  );

  element.type = 'button';

  if (label) element.setAttribute('aria-label', label);

  return element;
};
const choices = (
  legend: string,
  name: string,
  options: [value: string, label: string][]
) => {
  const fieldset = make('fieldset', '', 'mc-terrain-choices');

  fieldset.append(make('legend', legend));

  for (const [value, label] of options) {
    const row = make<HTMLLabelElement>('label');
    const input = make<HTMLInputElement>('input');

    input.type = 'radio';
    input.name = name;
    input.value = value;
    row.append(input, make('span', label));
    fieldset.append(row);
  }

  return fieldset;
};
/** The page's view: options, terrain and figures, under the HUD's header. */
const createTerrainView = (): HTMLElement => {
  const root = make('main', '', 'mc-terrain', 'terrainView');
  const head = make('header', '', 'mc-terrain-head');
  const controls = make('section', '', 'mc-terrain-controls');
  const stage = make('div', '', 'mc-terrain-stage');
  const canvas = make<HTMLCanvasElement>(
    'canvas',
    '',
    'mc-terrain-canvas',
    'terrainCanvas'
  );
  const info = make('section', '', 'mc-terrain-info');
  const layers = make('fieldset', '', 'mc-terrain-layers');
  const interval = make<HTMLSelectElement>('select', '', '', 'terrainInterval');
  const gridSize = make<HTMLSelectElement>('select', '', '', 'terrainGridSize');
  const sectionSize = make<HTMLSelectElement>(
    'select',
    '',
    '',
    'terrainSectionSize'
  );
  const slopeLimit = make<HTMLSelectElement>(
    'select',
    '',
    '',
    'terrainSlopeLimit'
  );
  const eyeHeight = make<HTMLSelectElement>(
    'select',
    '',
    '',
    'terrainEyeHeight'
  );
  const exaggeration = make<HTMLInputElement>(
    'input',
    '',
    '',
    'terrainExaggeration'
  );
  const sunDate = make<HTMLInputElement>('input', '', '', 'terrainSunDate');
  const sunTime = make<HTMLInputElement>('input', '', '', 'terrainSunTime');
  const sunTimeOut = make<HTMLOutputElement>(
    'output',
    '',
    '',
    'terrainSunTimeOut'
  );

  sunDate.type = 'date';
  // The rotation models start in 1972
  sunDate.min = '1972-01-01';
  sunDate.max = '2100-12-31';
  sunTime.type = 'range';
  sunTime.min = '0';
  sunTime.max = '1000';
  sunTimeOut.htmlFor.add('terrainSunTime');

  const exaggerationOut = make<HTMLOutputElement>(
    'output',
    '',
    '',
    'terrainExaggerationOut'
  );
  const pad = make('fieldset', '', 'mc-terrain-pad');

  head.append(
    make('p', 'Terrain scan', 'mc-terrain-kind', 'terrainKind'),
    make('h1', '', 'mc-terrain-title', 'terrainTitle')
  );

  layers.append(make('legend', 'Layers'));
  // The HUD's ON/OFF rows, as in Settings. ToggleBox's markup, written out:
  // importing the component would split it, with its CSS, into a chunk the
  // map's page loads too, past its performance budget
  layers.insertAdjacentHTML(
    'beforeend',
    [
      ['terrainGrid', 'Grid lines'],
      ['terrainContours', 'Contour lines'],
      ['terrainSteep', 'Steep ground'],
      ['terrainSeen', 'Visible ground'],
      ['terrainRoute', 'Rover route'],
      ['terrainSun', 'Sunlight']
    ]
      .map(
        ([id, label]) =>
          `<div class="int toggle-controls"><input type="checkbox" name="${id}" id="${id}" class="int toggle"><label class="int toggle-label" for="${id}"><span class="int">${label}</span><span class="int toggle-state" aria-hidden="true"></span></label></div>`
      )
      .join('')
  );
  exaggeration.type = 'range';
  exaggeration.min = '1';
  exaggeration.max = '20';
  exaggeration.step = '1';
  exaggerationOut.htmlFor.add('terrainExaggeration');
  slopeLimit.append(
    ...SLOPE_LIMITS.map(
      (n) => new Option(`${n}°`, String(n), false, n === DEFAULT_SLOPE_LIMIT)
    )
  );
  eyeHeight.append(
    ...EYE_HEIGHTS.map(
      (n) =>
        new Option(
          `${distance(n)} above the ground`,
          String(n),
          false,
          n === DEFAULT_EYE_HEIGHT
        )
    )
  );
  sectionSize.append(
    ...SECTION_SIZES.map(
      (n) => new Option(`${n} × ${n} squares`, String(n), false, n === 4)
    )
  );
  pad.append(
    make('legend', 'Turn, tilt and zoom'),
    button('−', 'terrainZoomOut', 'Zoom out'),
    button('+', 'terrainZoomIn', 'Zoom in'),
    button('◀', 'terrainTurnLeft', 'Turn left'),
    button('▲', 'terrainTiltUp', 'Tilt up'),
    button('▶', 'terrainTurnRight', 'Turn right'),
    button('▼', 'terrainTiltDown', 'Tilt down'),
    button('Reset view', 'terrainReset')
  );

  controls.append(
    make('h2', 'Options', 'mc-terrain-heading'),
    choices(
      'Site',
      'terrainSite',
      TERRAIN_SITES.map(({ id, name, body }) => [
        id,
        `${name}, ${body[0]!.toUpperCase()}${body.slice(1)}`
      ])
    ),
    choices('View', 'terrainView', [
      ['3d', '3D terrain'],
      ['2d', '2D map']
    ]),
    choices('Dragging', 'terrainDrag', [
      ['turn', 'Turns and tilts'],
      ['move', 'Moves']
    ]),
    choices('Clicking', 'terrainClick', [
      ['select', 'Selects a section'],
      ['profile', 'Draws a profile'],
      ['viewpoint', 'Sets the viewpoint']
    ]),
    layers,
    control('Grid size', gridSize),
    control('Section size', sectionSize),
    control('Slope limit', slopeLimit),
    control('Viewpoint height', eyeHeight),
    control('Sun date (UTC)', sunDate),
    control('Time of day', sunTime, sunTimeOut),
    control('Contour interval', interval),
    control('Vertical exaggeration', exaggeration, exaggerationOut),
    pad
  );

  canvas.setAttribute('role', 'img');
  // Focusable, so the arrow keys can move the selected section
  canvas.tabIndex = 0;
  stage.append(
    canvas,
    make('p', '', 'mc-terrain-status', 'terrainStatus'),
    make('p', '', 'mc-terrain-pointer', 'terrainPointer')
  );
  byIdIn(stage, 'terrainStatus').setAttribute('role', 'status');

  const credit = make('p', '', 'mc-terrain-credit', 'terrainCredit');

  info.append(
    make('h2', 'Land mass info', 'mc-terrain-heading'),
    make('dl', '', 'mc-terrain-facts', 'terrainFacts'),
    make('h2', 'Selected section', 'mc-terrain-heading'),
    make('dl', '', 'mc-terrain-facts', 'terrainSection'),
    button('Reset selection', 'terrainSectionReset'),
    make('h2', 'Profile', 'mc-terrain-heading'),
    make('div', '', 'mc-terrain-profile', 'terrainProfileChart'),
    make('dl', '', 'mc-terrain-facts', 'terrainProfile'),
    button('Clear profile', 'terrainProfileClear'),
    button('Profile the route', 'terrainRouteProfile'),
    make('h2', 'Viewpoint', 'mc-terrain-heading'),
    make('dl', '', 'mc-terrain-facts', 'terrainViewpoint'),
    make('h2', 'Sun', 'mc-terrain-heading'),
    make('dl', '', 'mc-terrain-facts', 'terrainSunFacts'),
    make('h2', 'Key items', 'mc-terrain-heading'),
    make('ul', '', 'mc-terrain-marks', 'terrainMarks'),
    credit
  );

  const body = make('div', '', 'mc-terrain-body');

  body.append(controls, stage, info);
  root.append(head, body);
  document.body.append(root);
  wire(root);

  return root;
};
/** An element inside a not yet attached tree, by id. */
const byIdIn = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`#${id}`)!;
/** Reads the HUD's colours, which main.css sets. */
const readColors = (root: HTMLElement): TerrainColorsType => {
  const style = getComputedStyle(root);
  const read = (name: string) => style.getPropertyValue(name).trim();

  return {
    background: read('--int-color-space'),
    grid: read('--int-color-line-strong'),
    contour: read('--int-color-teal'),
    indexContour: read('--int-color-cyan'),
    marker: read('--int-color-amber'),
    steep: read('--int-color-red'),
    profile: read('--int-color-green'),
    text: read('--int-color-text'),
    font: `12px ${style.fontFamily}`
  };
};
const toRgb = (hex: string): [number, number, number] => {
  const value = Number.parseInt(hex.replace('#', ''), 16);

  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};
const currentInterval = (loaded: LoadedType) =>
  state.interval || niceInterval(loaded.stats.max - loaded.stats.min);
/** The finest grid size offered: no finer than the heights are apart. */
const finestGridSize = ({ site: { cellSize } }: LoadedType) =>
  GRID_SIZES.find((v) => v >= Math.max(cellSize.x, cellSize.y)) ??
  GRID_SIZES.at(-1)!;
/** The automatic grid size: about 20 squares across the width on show. */
const autoGridSize = (loaded: LoadedType) =>
  Math.max(
    finestGridSize(loaded),
    niceInterval(loaded.stats.width / state.zoom.zoom, 20)
  );
const currentGridSize = (loaded: LoadedType) =>
  state.gridSize || autoGridSize(loaded);
/**
 * The grid lines, the grid size apart on the ground. They go through the
 * first marked place, so its area is centred on it, or the plot's centre.
 */
const gridLines = (loaded: LoadedType): GridLinesType => {
  const { mesh, factor, markers } = loaded;
  const size = currentGridSize(loaded);

  return {
    origin: markers[0]
      ? toMesh(markers[0].position, factor)
      : { row: (mesh.rows - 1) / 2, column: (mesh.columns - 1) / 2 },
    step: { row: size / mesh.cellSize.y, column: size / mesh.cellSize.x }
  };
};
const render = (): void => {
  state.frame = 0;

  const root = byId('terrainView');
  const canvas = byId<HTMLCanvasElement>('terrainCanvas');
  const loaded = state.loaded;

  if (!root || !canvas || !loaded) return;

  const ratio = globalThis.devicePixelRatio || 1;
  const size = { width: canvas.clientWidth, height: canvas.clientHeight };

  if (canvas.width !== Math.round(size.width * ratio)) {
    canvas.width = Math.round(size.width * ratio);
  }

  if (canvas.height !== Math.round(size.height * ratio)) {
    canvas.height = Math.round(size.height * ratio);
  }

  const context = canvas.getContext('2d');

  if (!context || size.width === 0 || size.height === 0) return;

  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const colors = readColors(root);
  const interval = currentInterval(loaded);
  const levels = state.showContours ? contourLevels(loaded.grid, interval) : [];
  const sections: SectionDrawType[] = [
    ...loaded.markers.map(({ position }) => ({
      edges: sectionEdges(loaded, position, MARKED_SIZE),
      style: 'marked' as const
    })),
    ...(state.selected
      ? [{ edges: state.selected, style: 'selected' as const }]
      : []),
    ...(state.hover && state.clicks === 'select'
      ? [
          {
            edges: sectionEdges(loaded, state.hover, state.sectionSize),
            style: 'hover' as const
          }
        ]
      : [])
  ];
  const gridSize = currentGridSize(loaded);
  const squares = () => gridSquares(gridLines(loaded), loaded.mesh);
  const steep: SharesType | null = state.showSteep
    ? remember(loaded, 'steep', `${state.slopeLimit}:${gridSize}`, () => {
        const limit = (state.slopeLimit * Math.PI) / 180;
        const at = squares();

        return {
          squares: at,
          shares: squareShares(
            loaded.slopes,
            at,
            loaded.factor,
            (s) => s > limit
          )
        };
      })
    : null;
  const seen: SharesType | null = state.showSeen
    ? remember(loaded, 'seenSquares', `${seenKey(loaded)}:${gridSize}`, () => {
        const at = squares();

        return {
          squares: at,
          shares: squareShares(
            seenGround(loaded),
            at,
            loaded.factor,
            (v) => v === 1
          )
        };
      })
    : null;
  const outlines = loaded.ellipses.map(({ outline }) => outline);
  const routes = state.showRoute && loaded.route ? [loaded.route.path] : [];
  const sunlight = state.showSun ? sunlightOf(loaded) : null;
  const light =
    sunlight &&
    remember(loaded, 'lightSquares', sunKey(), () => {
      const squares = gridSquares(
        { origin: { row: 0, column: 0 }, step: { row: 1, column: 1 } },
        loaded.mesh
      );

      return {
        squares,
        shares: squareMeans(sunlight, squares, loaded.factor)
      };
    });

  if (state.view === '3d') {
    state.pick = drawTerrain3d(context, size, {
      grid: loaded.grid,
      mesh: loaded.mesh,
      factor: loaded.factor,
      range: loaded.stats,
      camera: state.camera,
      showGrid: state.showGrid,
      lines: gridLines(loaded),
      levels,
      interval,
      markers: loaded.markers,
      sections,
      steep,
      seen,
      viewpoint: state.showSeen ? viewpointOf(loaded) : null,
      light,
      profile: state.profile,
      outlines,
      routes,
      zoom: state.zoom,
      colors
    });
  } else {
    const relief = remember(
      loaded,
      'relief',
      sunlight ? sunKey() : 'north-west',
      () =>
        shadeRelief(loaded.grid, toRgb(colors.contour), sunlight ?? undefined)
    );

    state.pick = drawTerrain2d(context, size, {
      grid: loaded.grid,
      relief,
      steep,
      seen,
      viewpoint: state.showSeen ? viewpointOf(loaded) : null,
      profile: state.profile,
      outlines,
      routes,
      mesh: loaded.mesh,
      factor: loaded.factor,
      showGrid: state.showGrid,
      lines: gridLines(loaded),
      levels,
      interval,
      markers: loaded.markers,
      sections,
      zoom: state.zoom,
      colors
    });
  }

  writeAddress();
};
/** A value worked out once for its inputs, `key`, and kept until they change. */
const remember = <T>(
  loaded: LoadedType,
  kind: string,
  key: string,
  make: () => T
): T => {
  if (loaded.cache[kind]?.key !== key) {
    loaded.cache[kind] = { key, value: make() };
  }

  return loaded.cache[kind]!.value as T;
};
const viewpointOf = (loaded: LoadedType) =>
  state.viewpoint ?? firstPlace(loaded);
const seenKey = (loaded: LoadedType) => {
  const { row, column } = viewpointOf(loaded);

  return `${row},${column},${state.eyeHeight}`;
};
/** The ground seen from the viewpoint, a cell to a cell. */
const seenGround = (loaded: LoadedType) =>
  remember(loaded, 'seen', seenKey(loaded), () => {
    try {
      return viewshedGrid(
        loaded.grid,
        viewpointOf(loaded),
        state.eyeHeight,
        loaded.site.projection.R
      );
    } catch {
      // On a missing cell there's no ground to stand on: nothing is seen
      return {
        ...loaded.grid,
        values: loaded.grid.values.map((v) =>
          Number.isNaN(v) || v === loaded.grid.noData ? NaN : 0
        )
      };
    }
  });
/** The moment the Sun is shown at. */
const sunMoment = (loaded: LoadedType) =>
  new Date(
    state.sunDay + state.sunPart * loaded.solarDay * MILLISECONDS_PER_DAY
  );
/** The key the Sun's light is kept by: the moment, to the minute. */
const sunKey = () =>
  state.loaded ? sunMoment(state.loaded).toISOString().slice(0, 16) : '';
/** The Sun over the plot's centre at the moment shown, or null where it can't be placed. */
const sunOf = (loaded: LoadedType): SunType | null =>
  remember(loaded, 'sun', sunKey(), () =>
    sunAt(
      loaded.site.body,
      siteCoordinates(loaded.site, {
        row: (loaded.grid.rows - 1) / 2,
        column: (loaded.grid.columns - 1) / 2
      }),
      sunMoment(loaded)
    )
  );
/** Which cells the Sun reaches at the moment shown: see `sunlitGrid`. */
const litOf = (loaded: LoadedType, sun: SunType) =>
  remember(loaded, 'lit', sunKey(), () =>
    sunlitGrid(
      loaded.grid,
      (sun.azimuth * DEG) as Radians,
      (sun.elevation * DEG) as Radians,
      loaded.site.projection.R
    )
  );
/**
 * The Sun's light on each cell, 0 to 1: how square on to it the ground
 * is, and none in shadow or with the Sun set. The plot's edge, which has
 * no slope, is lit as level ground.
 */
const sunlightOf = (loaded: LoadedType): GridInterface | null =>
  remember(loaded, 'sunlight', sunKey(), () => {
    const sun = sunOf(loaded);

    if (!sun) return null;

    const rad = Math.PI / 180;
    const lit = litOf(loaded, sun);
    const shade = hillshadeGrid(
      loaded.grid,
      (sun.azimuth * rad) as Radians,
      (Math.max(0, sun.elevation) * rad) as Radians
    );
    const level = Math.max(0, Math.sin(sun.elevation * rad));

    return {
      ...lit,
      values: lit.values.map(
        (on, i) =>
          on * (Number.isNaN(shade.values[i]!) ? level : shade.values[i]!)
      )
    };
  });
/** Starts the Sun on today, in the plot's mid-afternoon, where it hasn't been set. */
const startSun = (loaded: LoadedType): void => {
  if (state.sunDay) return;

  const now = new Date();

  state.sunDay = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  state.sunPart = 0;

  const start = sunOf(loaded);

  state.sunPart = start
    ? ((((15 - start.localSolarTime) % 24) + 24) % 24) / 24
    : 0;
};
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** A local time in hours as hh:mm. */
const clock = (hours: number) => {
  const minutes = Math.round(hours * 60) % (24 * 60);

  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
/** Fills the Sun's figures: when, where it is in the sky, and how much is in shadow. */
const describeSun = (loaded: LoadedType): void => {
  const out = byId('terrainSunFacts');
  const sun = state.showSun ? sunOf(loaded) : null;

  byId<HTMLOutputElement>('terrainSunTimeOut').value =
    state.sunDay && sun ? `${clock(sun.localSolarTime)} local` : '';

  if (!state.showSun) {
    out.replaceChildren(fact('Sun', 'Turn on Sunlight to light the terrain'));

    return;
  }

  if (!sun) {
    out.replaceChildren(fact('Sun', 'Can’t place the Sun then'));

    return;
  }

  const { values } = sunlightOf(loaded)!;
  const lit = litOf(loaded, sun);
  const all = values.filter((v) => !Number.isNaN(v)).length;
  const dark = lit.values.filter((v) => v === 0).length;

  out.replaceChildren(
    fact(
      'Moment',
      `${sunMoment(loaded).toISOString().slice(0, 16).replace('T', ' ')} UTC`
    ),
    fact('Local solar time', clock(sun.localSolarTime)),
    ...(sun.elevation > 0
      ? [
          fact('Sun height', degrees(sun.elevation)),
          fact(
            'Sun from',
            `${degrees(sun.azimuth)} ${COMPASS[Math.round(sun.azimuth / 45) % 8]}`
          ),
          fact('Ground in shadow', `${number.format((dark / all) * 100)}%`)
        ]
      : [
          fact(
            'Sun height',
            `Set, ${degrees(-sun.elevation)} below the horizon`
          )
        ])
  );
};
const schedule = (): void => {
  if (!state.frame) state.frame = requestAnimationFrame(render);
};
const hint = () =>
  `${
    state.view === '3d' && !state.dragMoves
      ? 'Drag to turn and tilt, Shift-drag to move, scroll to zoom'
      : 'Drag to move, scroll to zoom'
  }, and ${
    {
      select: 'click to select a section',
      profile:
        'click two points for a profile, or press Enter for the selected section’s centre',
      viewpoint:
        'click to set the viewpoint, or press Enter for the selected section’s centre'
    }[state.clicks]
  }.`;
/** A row of figures, as in the info column. */
const fact = (term: string, value: string) => {
  const row = make('div');

  row.append(make('dt', term), make('dd', value));

  return row;
};
/** A section's edges on the full grid: `size` grid squares a side round `at`. */
const sectionEdges = (
  loaded: LoadedType,
  at: GridPositionInterface,
  size: number
): SectionType => {
  const { row0, row1, column0, column1 } = sectionArea(
    toMesh(at, loaded.factor),
    gridLines(loaded),
    loaded.mesh,
    size
  );
  const from = fromMesh({ row: row0, column: column0 }, loaded.factor);
  const to = fromMesh({ row: row1, column: column1 }, loaded.factor);

  return {
    row0: from.row,
    row1: to.row,
    column0: from.column,
    column1: to.column
  };
};
const middle = ({ row0, row1, column0, column1 }: SectionType) => ({
  row: (row0 + row1) / 2,
  column: (column0 + column1) / 2
});
/** Selects the section round a place, at the section size on the grid now. */
const select = (loaded: LoadedType, at: GridPositionInterface): void => {
  state.selected = sectionEdges(loaded, at, state.sectionSize);
  state.selectedGridSize = currentGridSize(loaded);
};
/** Where the page's first section is: the first marked place, or the middle. */
const firstPlace = (loaded: LoadedType): GridPositionInterface =>
  loaded.markers[0]?.position ?? {
    row: (loaded.grid.rows - 1) / 2,
    column: (loaded.grid.columns - 1) / 2
  };
/** Selects the section the page opens on. */
const selectFirst = (loaded: LoadedType): void =>
  select(loaded, firstPlace(loaded));
/** Sets the viewpoint, and shows what it sees. */
const setViewpoint = (place: GridPositionInterface): void => {
  state.viewpoint = place;
  state.showSeen = true;
};
/** Starts a profile at a place, or ends the one started there. */
const addProfileEnd = (place: GridPositionInterface): void => {
  state.profile =
    state.profile.length === 1 ? [state.profile[0]!, place] : [place];
  state.profileIsRoute = false;
};
const degrees = (value: number) => `${number.format(value)}°`;
/** A profile's heights as a line over its length, with the ground below shaded. */
const profileChart = (
  points: { distance: number; height: number }[],
  highest: number,
  lowest: number
) => {
  const length = points.at(-1)!.distance || 1;
  const relief = highest - lowest || 1;
  const line = points
    .filter(({ height }) => Number.isFinite(height))
    .map(
      ({ distance, height }) =>
        `${((distance / length) * 300).toFixed(1)},${(4 + (1 - (height - lowest) / relief) * 92).toFixed(1)}`
    )
    .join(' ');

  return `<svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,100 ${line} 300,100"/><polyline points="${line}" vector-effect="non-scaling-stroke"/></svg>`;
};
/** Fills the viewpoint's figures: where it is, and how much it sees. */
const describeViewpoint = (loaded: LoadedType): void => {
  const out = byId('terrainViewpoint');

  if (!state.showSeen) {
    out.replaceChildren(
      fact(
        'Viewpoint',
        'Turn on Visible ground, or pick Sets the viewpoint under Clicking'
      )
    );

    return;
  }

  const from = viewpointOf(loaded);
  const { values, columns, cellSize } = seenGround(loaded);

  let seen = 0;
  let all = 0;
  let farthest = 0;

  values.forEach((v, i) => {
    if (Number.isNaN(v)) return;

    all++;

    if (v !== 1) return;

    seen++;
    farthest = Math.max(
      farthest,
      Math.hypot(
        (Math.floor(i / columns) - from.row) * cellSize.y,
        ((i % columns) - from.column) * cellSize.x
      )
    );
  });

  out.replaceChildren(
    fact('Where', coordinates(siteCoordinates(loaded.site, from))),
    fact('Eye height', `${distance(state.eyeHeight)} above the ground`),
    fact('Ground seen', `${number.format((seen / all) * 100)}% of the plot`),
    fact('Farthest seen', distance(farthest))
  );
};
/** Fills the profile's chart and figures. */
const describeProfile = (loaded: LoadedType): void => {
  const out = byId('terrainProfile');
  const chart = byId('terrainProfileChart');
  const [from, to] = state.profile;

  byId<HTMLButtonElement>('terrainProfileClear').disabled = !from;

  if (!from || !to) {
    chart.replaceChildren();
    out.replaceChildren(
      fact(
        'Profile',
        from
          ? 'Click where it ends'
          : state.clicks === 'profile'
            ? 'Click where it starts'
            : 'Pick Draws a profile under Clicking, then click two points'
      )
    );

    return;
  }

  const points = pathProfile(loaded.grid, state.profile);
  const { length, rise, highest, lowest, steepestGrade } = profileStats(points);

  // Numbers only, so it's safe as markup
  chart.innerHTML = profileChart(points, highest, lowest);
  out.replaceChildren(
    fact('Length', distance(length)),
    fact('Rise', `${rise < 0 ? '−' : '+'}${metres(Math.abs(rise))}`),
    fact('Highest point', metres(highest)),
    fact('Lowest point', metres(lowest)),
    fact('Steepest grade', degrees(steepestGrade / DEG))
  );
};
/** Fills the selected section's figures. */
const describeSection = (loaded: LoadedType): void => {
  const out = byId('terrainSection');

  if (!state.selected) {
    out.replaceChildren(fact('Section', 'Click the terrain to select one'));

    return;
  }

  const edges = state.selected;
  const rectangle = {
    top: edges.row0,
    bottom: edges.row1,
    left: edges.column0,
    right: edges.column1
  };
  const { min, max, meanSlope } = terrainStats(
    cropGrid(loaded.grid, rectangle)
  );
  const { steepest, share } = steepness(
    cropGrid(loaded.slopes, rectangle),
    state.slopeLimit
  );
  const { cellSize } = loaded.grid;

  out.replaceChildren(
    fact(
      'Size',
      `${distance((edges.column1 - edges.column0) * cellSize.x)} × ${distance((edges.row1 - edges.row0) * cellSize.y)}`
    ),
    fact('Centre', coordinates(siteCoordinates(loaded.site, middle(edges)))),
    fact('Highest point', metres(max)),
    fact('Lowest point', metres(min)),
    fact('Relief', metres(max - min)),
    fact('Mean slope', degrees(meanSlope)),
    fact('Steepest slope', degrees(steepest)),
    fact(`Steeper than ${state.slopeLimit}°`, `${number.format(share * 100)}%`)
  );
};
/** Updates the controls and text to the state, and redraws. */
const update = (): void => {
  const loaded = state.loaded;
  const is3d = state.view === '3d';

  for (const id of [
    'terrainExaggeration',
    'terrainTurnLeft',
    'terrainTurnRight',
    'terrainTiltUp',
    'terrainTiltDown'
  ]) {
    byId<HTMLInputElement>(id).disabled = !is3d;
  }

  byId<HTMLInputElement>('terrainExaggeration').value = String(
    state.camera.exaggeration
  );
  byId<HTMLOutputElement>('terrainExaggerationOut').value =
    `×${state.camera.exaggeration}`;
  byId<HTMLInputElement>('terrainContours').checked = state.showContours;
  byId<HTMLInputElement>('terrainGrid').checked = state.showGrid;
  byId<HTMLInputElement>('terrainSteep').checked = state.showSteep;
  byId<HTMLInputElement>('terrainSeen').checked = state.showSeen;
  byId<HTMLInputElement>('terrainRoute').checked = state.showRoute;
  byId<HTMLInputElement>('terrainSun').checked = state.showSun;
  byId<HTMLInputElement>('terrainRoute').disabled = !loaded?.route;
  byId<HTMLButtonElement>('terrainRouteProfile').disabled = !loaded?.route;
  byId<HTMLSelectElement>('terrainEyeHeight').value = String(state.eyeHeight);
  byId<HTMLSelectElement>('terrainSlopeLimit').value = String(state.slopeLimit);
  byId<HTMLSelectElement>('terrainSectionSize').value = String(
    state.sectionSize
  );
  byId<HTMLElement>('terrainPointer').textContent = hint();

  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name="terrainView"]'
  )) {
    input.checked = input.value === state.view;
  }

  // The 2D map always moves when dragged
  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name="terrainDrag"]'
  )) {
    input.checked = input.value === (state.dragMoves ? 'move' : 'turn');
    input.disabled = !is3d;
  }

  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name="terrainClick"]'
  )) {
    input.checked = input.value === state.clicks;
  }

  const auto = byId<HTMLSelectElement>('terrainGridSize').options[0];

  if (loaded && auto) auto.text = `Auto (${distance(autoGridSize(loaded))})`;

  byId<HTMLSelectElement>('terrainGridSize').value = String(state.gridSize);

  if (loaded) {
    const { stats, site } = loaded;

    // A new grid size, picked or from zooming, fits the selection to it again
    if (state.selected && currentGridSize(loaded) !== state.selectedGridSize) {
      select(loaded, middle(state.selected));
    }

    describeSection(loaded);
    describeProfile(loaded);
    describeMarks(loaded);
    describeViewpoint(loaded);
    describeSun(loaded);
    byId<HTMLInputElement>('terrainSun').disabled = !loaded.solarDay;

    if (state.sunDay) {
      byId<HTMLInputElement>('terrainSunDate').value = new Date(state.sunDay)
        .toISOString()
        .slice(0, 10);
      byId<HTMLInputElement>('terrainSunTime').value = String(
        Math.round(state.sunPart * 1000)
      );
    }

    byId('terrainCanvas').setAttribute(
      'aria-label',
      `${is3d ? '3D terrain' : '2D contour map'} of ${site.name}, ${distance(stats.width)} by ${distance(stats.height)}, heights ${metres(stats.min)} to ${metres(stats.max)} above ${site.heightReference}.`
    );
  }

  schedule();
};
/**
 * Fills the key items: the marked places, and the marked areas with their
 * share of steep ground, which follows the slope limit.
 */
const describeMarks = (loaded: LoadedType) => {
  const { site, grid, slopes, markers, ellipses, route } = loaded;

  byId('terrainMarks').replaceChildren(
    ...markers.map(({ name, position }) => {
      const item = make('li');
      const where = siteCoordinates(site, position);
      const height = gridValueAt(
        grid,
        Math.round(position.row),
        Math.round(position.column)
      );

      item.append(
        make('b', name),
        make('span', coordinates(where)),
        make('span', `Height ${metres(height)}`)
      );

      return item;
    }),
    ...ellipses.map(
      ({
        name,
        length,
        width,
        latitude,
        longitude,
        turnPublished,
        ellipse
      }) => {
        const item = make('li');
        const { share } = steepness(
          ellipseCells(slopes, ellipse),
          state.slopeLimit
        );

        item.append(
          make('b', name),
          make(
            'span',
            `${distance(length)} × ${distance(width)}, centred ${coordinates({ latitude, longitude })}`
          ),
          make(
            'span',
            `${number.format(share * 100)}% steeper than ${state.slopeLimit}°`
          )
        );

        if (!turnPublished) {
          item.append(
            make('span', 'Its turn isn’t published: drawn long side east–west')
          );
        }

        return item;
      }
    ),
    ...(route ? [describeRoute(loaded, route)] : [])
  );
};
/** A route's key item: how far it has gone, and the ground along it. */
const describeRoute = (
  loaded: LoadedType,
  { name, driven, sols, path, credit }: NonNullable<LoadedType['route']>
) => {
  const item = make('li');
  const link = make<HTMLAnchorElement>('a', credit.text);
  // The heights along it don't change, so they're worked out once
  const { rise, highest, lowest, steepest, start } = remember(
    loaded,
    'route',
    name,
    () => {
      const points = pathProfile(loaded.grid, path);
      const { steepestGrade, ...stats } = profileStats(points);

      return {
        ...stats,
        steepest: steepestGrade / DEG,
        start: points[0]!.height
      };
    }
  );
  const source = make('span', 'Route: ');

  link.href = credit.url;
  source.append(link);
  item.append(
    make('b', name),
    make('span', `${distance(driven)} driven, sols ${sols[0]} to ${sols[1]}`),
    make(
      'span',
      `From ${metres(start)} to ${metres(start + rise)}, between ${metres(lowest)} and ${metres(highest)}`
    ),
    make('span', `Steepest grade ${degrees(steepest)}`),
    source
  );

  return item;
};
/** Fills the interval menu and the info column for a newly loaded site. */
const describe = (loaded: LoadedType): void => {
  const { site, stats, grid } = loaded;
  const interval = byId<HTMLSelectElement>('terrainInterval');
  const gridSize = byId<HTMLSelectElement>('terrainGridSize');
  const relief = stats.max - stats.min;
  const auto = niceInterval(relief);
  const facts = byId('terrainFacts');
  const centre = siteCoordinates(site, {
    row: (grid.rows - 1) / 2,
    column: (grid.columns - 1) / 2
  });

  interval.replaceChildren(
    new Option(`Auto (${metres(auto)})`, '0'),
    ...INTERVALS.filter((v) => relief / v >= 3 && relief / v <= 60).map(
      (v) => new Option(metres(v), String(v))
    )
  );
  interval.value = '0';
  gridSize.replaceChildren(
    new Option(`Auto (${distance(autoGridSize(loaded))})`, '0'),
    // From as fine as the heights to 4 squares across
    ...GRID_SIZES.filter(
      (v) => v >= finestGridSize(loaded) && stats.width / v >= 4
    ).map((v) => new Option(distance(v), String(v)))
  );
  gridSize.value = '0';
  byId('terrainKind').textContent = `Terrain scan · ${site.kind}`;
  byId('terrainTitle').textContent = site.name;
  facts.replaceChildren(
    fact(
      'Scanned plot',
      `${distance(stats.width)} × ${distance(stats.height)}`
    ),
    fact(
      'Cell size',
      `${metres(site.cellSize.x)} × ${metres(site.cellSize.y)}`
    ),
    fact('Highest point', metres(stats.max)),
    fact('Lowest point', metres(stats.min)),
    fact('Relief', metres(relief)),
    fact('Mean slope', `${number.format(stats.meanSlope)}°`),
    fact('Heights above', site.heightReference),
    fact('Centre', coordinates(centre))
  );

  const link = make<HTMLAnchorElement>('a', site.credit.text);

  link.href = site.credit.url;
  byId('terrainCredit').replaceChildren(make('span', 'Data: '), link);
};
const loadSite = async (site: TerrainSiteType): Promise<void> => {
  const status = byId('terrainStatus');

  state.loading = site.id;
  status.textContent = `Loading ${site.name}…`;

  try {
    const grid = await loadHeights(site);

    if (state.loading !== site.id) return;

    const factor = Math.max(1, Math.ceil(grid.columns / MESH_SIDE));
    const stats = terrainStats(grid);
    const markers = site.markers
      .map(({ name, latitude, longitude }) => ({
        name,
        position: siteCell(site, latitude, longitude)
      }))
      .filter(
        ({ position: { row, column } }) =>
          row >= 0 &&
          column >= 0 &&
          row <= grid.rows - 1 &&
          column <= grid.columns - 1
      );

    state.loaded = {
      site,
      grid,
      mesh: downsampleGrid(grid, factor),
      factor,
      stats,
      markers,
      solarDay:
        sunAt(site.body, { latitude: 0, longitude: 0 }, new Date())?.day ?? 0,
      slopes: slopeGrid(grid),
      route: ROUTES[site.id]
        ? {
            ...ROUTES[site.id]!,
            // On the plot: a route can run past its edge
            path: ROUTES[site.id]!.points.map(([latitude, longitude]) => {
              const { row, column } = siteCell(site, latitude!, longitude!);

              return {
                row: Math.min(grid.rows - 1, Math.max(0, row)),
                column: Math.min(grid.columns - 1, Math.max(0, column))
              };
            })
          }
        : null,
      cache: {},
      ellipses: (site.ellipses ?? []).map(
        ({ name, latitude, longitude, length, width, azimuth }) => {
          const ellipse = {
            centre: siteCell(site, latitude, longitude),
            semiMajorAxis: length / 2,
            semiMinorAxis: width / 2,
            azimuth: ((azimuth ?? 90) * DEG) as Radians
          };

          return {
            name,
            length,
            width,
            latitude,
            longitude,
            turnPublished: azimuth !== null,
            ellipse,
            outline: ellipseOutline(grid, ellipse)
          };
        }
      )
    };
    state.camera = { ...DEFAULT_CAMERA, exaggeration: 1 };
    state.interval = 0;
    state.gridSize = 0;
    state.zoom = NO_ZOOM;
    state.hover = null;
    state.profile = [];
    state.profileIsRoute = false;
    state.viewpoint = null;
    selectFirst(state.loaded);
    describe(state.loaded);

    // The first site, as a shared address left it
    if (asked?.get('site') === site.id) readAddress(state.loaded, asked);

    asked = null;
    status.textContent = '';
    update();
  } catch (error) {
    if (state.loading === site.id) {
      status.textContent = `Couldn’t load ${site.name}: ${(error as Error).message}`;
    }
  }
};

/** The address the page opened on, until its site has loaded. */
let asked: URLSearchParams | null = null;
let addressTimer = 0;

/**
 * Writes the view to the address, to share or come back to: the site, and
 * what differs from how it opens. Shortly after the last change, as
 * browsers limit how often an address can change.
 */
const writeAddress = (): void => {
  clearTimeout(addressTimer);
  addressTimer = window.setTimeout(() => {
    const loaded = state.loaded;

    if (!loaded) return;

    const canvas = byId<HTMLCanvasElement>('terrainCanvas');
    const round = (n: number, places = 1) => Number(n.toFixed(places));
    const params = new URLSearchParams({ site: loaded.site.id });
    const { yaw, pitch, exaggeration } = state.camera;
    const { zoom, x, y } = state.zoom;

    if (state.view === '2d') params.set('view', '2d');

    if (state.gridSize) params.set('grid', String(state.gridSize));

    if (state.sectionSize !== 4) {
      params.set('section', String(state.sectionSize));
    }

    if (state.showSteep) params.set('steep', 'on');

    if (state.slopeLimit !== DEFAULT_SLOPE_LIMIT) {
      params.set('slope', String(state.slopeLimit));
    }

    if (
      round(yaw / DEG) !== round(DEFAULT_CAMERA.yaw / DEG) ||
      round(pitch / DEG) !== round(DEFAULT_CAMERA.pitch / DEG) ||
      exaggeration !== 1
    ) {
      params.set(
        'camera',
        [round(yaw / DEG), round(pitch / DEG), exaggeration].join(',')
      );
    }

    // Moved as a share of the canvas, so it fits another screen
    if (zoom !== 1) {
      params.set(
        'zoom',
        [
          round(zoom, 2),
          round(x / canvas.clientWidth, 3),
          round(y / canvas.clientHeight, 3)
        ].join(',')
      );
    }

    if (
      state.selected &&
      JSON.stringify(state.selected) !==
        JSON.stringify(
          sectionEdges(loaded, firstPlace(loaded), state.sectionSize)
        )
    ) {
      const { row, column } = middle(state.selected);

      params.set('select', `${round(row)},${round(column)}`);
    }

    if (!state.showRoute) params.set('route', 'off');

    if (state.profileIsRoute) {
      params.set('profile', 'route');
    } else if (state.profile.length) {
      params.set(
        'profile',
        state.profile
          .flatMap(({ row, column }) => [round(row), round(column)])
          .join(',')
      );
    }

    if (state.showSeen) params.set('visible', 'on');

    if (state.viewpoint) {
      params.set(
        'viewpoint',
        `${round(state.viewpoint.row)},${round(state.viewpoint.column)}`
      );
    }

    if (state.eyeHeight !== DEFAULT_EYE_HEIGHT) {
      params.set('eye', String(state.eyeHeight));
    }

    if (state.showSun) params.set('sun', `${sunKey()}Z`);

    const query = `?${params.toString().replaceAll('%2C', ',').replaceAll('%3A', ':')}`;

    if (query !== location.search) history.replaceState(null, '', query);
  }, 250);
};
/**
 * Puts the view back as an address left it: see `writeAddress`. Anyone can
 * write an address, so every value is checked, and a bad one left out.
 */
const readAddress = (loaded: LoadedType, params: URLSearchParams): void => {
  const numbers = (key: string, ...counts: number[]) => {
    const values = (params.get(key) ?? '').split(',').map(Number);

    return counts.includes(values.length) && values.every(Number.isFinite)
      ? values
      : null;
  };
  const within = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value));
  const place = ([row, column]: number[]) => ({
    row: within(row!, 0, loaded.grid.rows - 1),
    column: within(column!, 0, loaded.grid.columns - 1)
  });
  const canvas = byId<HTMLCanvasElement>('terrainCanvas');
  const size = { width: canvas.clientWidth, height: canvas.clientHeight };
  const grid = Number(params.get('grid'));
  const section = Number(params.get('section'));
  const limit = Number(params.get('slope'));
  const camera = numbers('camera', 3);
  const zoom = numbers('zoom', 3);
  const selectAt = numbers('select', 2);
  const ends = numbers('profile', 2, 4);
  const viewpoint = numbers('viewpoint', 2);
  const eye = Number(params.get('eye'));

  if (params.get('view') === '2d') state.view = '2d';

  // Only a size the menu offers for this site
  if (
    [...byId<HTMLSelectElement>('terrainGridSize').options].some(
      ({ value }) => Number(value) === grid
    )
  ) {
    state.gridSize = grid;
  }

  if (SECTION_SIZES.includes(section)) state.sectionSize = section;

  if (SLOPE_LIMITS.includes(limit)) state.slopeLimit = limit;

  state.showSteep = params.get('steep') === 'on';

  if (camera) {
    state.camera = {
      yaw: camera[0]! * DEG,
      pitch: within(camera[1]! * DEG, MIN_PITCH, MAX_PITCH),
      exaggeration: within(Math.round(camera[2]!), 1, 20)
    };
  }

  if (zoom) {
    const zoomed = zoomAbout(
      NO_ZOOM,
      size,
      { x: size.width / 2, y: size.height / 2 },
      zoom[0]!
    );

    state.zoom =
      zoomed.zoom === 1
        ? NO_ZOOM
        : { ...zoomed, x: zoom[1]! * size.width, y: zoom[2]! * size.height };
  }

  // After the zoom and grid size, which set the grid it's fitted to
  if (selectAt) select(loaded, place(selectAt));

  if (ends) {
    state.profile = [
      place(ends),
      ...(ends[2] === undefined ? [] : [place(ends.slice(2))])
    ];
  }

  if (params.get('profile') === 'route' && loaded.route) {
    state.profile = loaded.route.path;
    state.profileIsRoute = true;
  }

  state.showRoute = params.get('route') !== 'off';

  state.showSeen = params.get('visible') === 'on';

  if (viewpoint) state.viewpoint = place(viewpoint);

  if (EYE_HEIGHTS.includes(eye)) state.eyeHeight = eye;

  // A moment the rotation models cover, to the minute
  const sun = Date.parse(params.get('sun') ?? '');

  if (
    sun >= Date.UTC(1972, 0, 1) &&
    sun < Date.UTC(2101, 0, 1) &&
    loaded.solarDay
  ) {
    const day = new Date(sun);

    state.sunDay = Date.UTC(
      day.getUTCFullYear(),
      day.getUTCMonth(),
      day.getUTCDate()
    );
    state.sunPart = Math.min(
      1,
      (sun - state.sunDay) / (loaded.solarDay * MILLISECONDS_PER_DAY)
    );
    state.showSun = true;
  }
};
const turn = (yaw: number, pitch: number) => {
  state.camera = {
    ...state.camera,
    yaw: state.camera.yaw + yaw,
    pitch: Math.min(MAX_PITCH, Math.max(MIN_PITCH, state.camera.pitch + pitch))
  };
  schedule();
};
/** Hooks up the controls, the canvas's dragging and pointer readout. */
const wire = (root: HTMLElement): void => {
  const canvas = byIdIn(root, 'terrainCanvas') as HTMLCanvasElement;
  const pointer = byIdIn(root, 'terrainPointer');

  let drag: { x: number; y: number; moved: boolean; pan: boolean } | null =
    null;

  const pan = (dx: number, dy: number) => {
    state.zoom = { ...state.zoom, x: state.zoom.x + dx, y: state.zoom.y + dy };
    schedule();
  };
  const at = (event: { clientX: number; clientY: number }) => {
    const rect = canvas.getBoundingClientRect();

    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const zoomBy = (factor: number, point?: { x: number; y: number }) => {
    const size = { width: canvas.clientWidth, height: canvas.clientHeight };

    state.zoom = zoomAbout(
      state.zoom,
      size,
      point ?? { x: size.width / 2, y: size.height / 2 },
      factor
    );
    update();
  };

  root.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;

    if (target.name === 'terrainView') {
      state.view = target.value as '3d' | '2d';
      state.zoom = NO_ZOOM;
    }

    if (target.name === 'terrainSite') {
      const site = TERRAIN_SITES.find(({ id }) => id === target.value);

      if (site) void loadSite(site);
    }

    if (target.id === 'terrainGrid') {
      state.showGrid = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainContours') {
      state.showContours = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainSteep') {
      state.showSteep = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainRoute') {
      state.showRoute = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainSeen') {
      state.showSeen = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainEyeHeight') {
      state.eyeHeight = Number(target.value);
    }

    if (target.id === 'terrainSun') {
      state.showSun = (target as HTMLInputElement).checked;

      if (state.showSun && state.loaded) startSun(state.loaded);
    }

    // A day picked lights the terrain on it, from the same time of day
    if (target.id === 'terrainSunDate' && state.loaded?.solarDay) {
      const day = Date.parse(`${target.value}T00:00:00Z`);

      if (day >= Date.UTC(1972, 0, 1) && day < Date.UTC(2101, 0, 1)) {
        startSun(state.loaded);
        state.sunDay = day;
        state.showSun = true;
      }
    }

    if (target.id === 'terrainSlopeLimit') {
      state.slopeLimit = Number(target.value);
    }

    if (target.name === 'terrainClick') {
      state.clicks = target.value as ClicksType;
    }

    if (target.id === 'terrainInterval') state.interval = Number(target.value);

    if (target.name === 'terrainDrag')
      state.dragMoves = target.value === 'move';

    if (target.id === 'terrainGridSize') state.gridSize = Number(target.value);

    if (target.id === 'terrainSectionSize') {
      state.sectionSize = Number(target.value);
    }

    // A section size picked fits the selection again, round its middle
    if (state.loaded && state.selected && target.id === 'terrainSectionSize') {
      select(state.loaded, middle(state.selected));
    }

    update();
  });
  byIdIn(root, 'terrainSunTime').addEventListener('input', (event) => {
    if (!state.loaded?.solarDay) return;

    startSun(state.loaded);
    state.sunPart = Number((event.target as HTMLInputElement).value) / 1000;
    state.showSun = true;
    update();
  });
  byIdIn(root, 'terrainExaggeration').addEventListener('input', (event) => {
    state.camera = {
      ...state.camera,
      exaggeration: Number((event.target as HTMLInputElement).value)
    };
    update();
  });
  byIdIn(root, 'terrainTurnLeft').addEventListener('click', () =>
    turn(TURN_STEP, 0)
  );
  byIdIn(root, 'terrainTurnRight').addEventListener('click', () =>
    turn(-TURN_STEP, 0)
  );
  byIdIn(root, 'terrainTiltUp').addEventListener('click', () =>
    turn(0, TILT_STEP)
  );
  byIdIn(root, 'terrainTiltDown').addEventListener('click', () =>
    turn(0, -TILT_STEP)
  );
  byIdIn(root, 'terrainReset').addEventListener('click', () => {
    state.camera = { ...state.camera, ...DEFAULT_CAMERA };
    state.zoom = NO_ZOOM;
    update();
  });
  byIdIn(root, 'terrainZoomIn').addEventListener('click', () =>
    zoomBy(ZOOM_STEP)
  );
  byIdIn(root, 'terrainSectionReset').addEventListener('click', () => {
    if (!state.loaded) return;

    selectFirst(state.loaded);
    update();
  });
  byIdIn(root, 'terrainProfileClear').addEventListener('click', () => {
    state.profile = [];
    state.profileIsRoute = false;
    update();
  });
  byIdIn(root, 'terrainRouteProfile').addEventListener('click', () => {
    if (!state.loaded?.route) return;

    state.profile = state.loaded.route.path;
    state.profileIsRoute = true;
    update();
  });
  byIdIn(root, 'terrainZoomOut').addEventListener('click', () =>
    zoomBy(1 / ZOOM_STEP)
  );
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoomBy(Math.exp(-event.deltaY * 0.0015), at(event));
    },
    { passive: false }
  );
  // A right or middle drag moves the view, so its menu is in the way
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  // Fingers down, by pointer, for pinching and two-finger moving
  const fingers = new Map<number, { x: number; y: number }>();

  let pinch: { middle: { x: number; y: number }; distance: number } | null =
    null;

  const twoFingers = () => {
    const [a, b] = [...fingers.values()];

    return {
      middle: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 },
      distance: Math.hypot(a!.x - b!.x, a!.y - b!.y)
    };
  };
  const lift = (event: PointerEvent) => {
    fingers.delete(event.pointerId);

    if (fingers.size < 2) pinch = null;
  };

  canvas.addEventListener('pointerdown', (event) => {
    fingers.set(event.pointerId, at(event));

    // A second finger starts a pinch, and ends any drag: it won't select
    if (fingers.size >= 2) {
      drag = null;
      pinch = twoFingers();

      return;
    }

    drag = {
      x: event.clientX,
      y: event.clientY,
      moved: false,
      pan:
        state.view === '2d' ||
        state.dragMoves ||
        event.shiftKey ||
        event.button !== 0
    };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, at(event));

    if (pinch && fingers.size >= 2) {
      const next = twoFingers();
      const size = { width: canvas.clientWidth, height: canvas.clientHeight };
      // Zoom about where the fingers were, then follow them
      const zoomed = zoomAbout(
        state.zoom,
        size,
        pinch.middle,
        pinch.distance > 0 ? next.distance / pinch.distance : 1
      );

      state.zoom = {
        ...zoomed,
        x: zoomed.x + next.middle.x - pinch.middle.x,
        y: zoomed.y + next.middle.y - pinch.middle.y
      };
      pinch = next;
      update();

      return;
    }

    if (drag) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;

      if (!drag.moved && Math.hypot(dx, dy) < CLICK_SLOP) return;

      if (drag.pan) pan(dx, dy);
      else turn(dx * 0.01, dy * 0.005);

      drag = { ...drag, x: event.clientX, y: event.clientY, moved: true };

      return;
    }

    const loaded = state.loaded;
    const place = state.pick?.(at(event)) ?? null;

    state.hover = place;
    schedule();

    if (!loaded || !place) {
      pointer.textContent = hint();

      return;
    }

    pointer.textContent = `${coordinates(siteCoordinates(loaded.site, place))} · ${metres(gridValueAt(loaded.grid, Math.round(place.row), Math.round(place.column)))}`;
  });
  canvas.addEventListener('pointerleave', () => {
    state.hover = null;
    pointer.textContent = hint();
    schedule();
  });
  canvas.addEventListener('pointerup', (event) => {
    const place = drag && !drag.moved ? state.pick?.(at(event)) : null;

    drag = null;
    lift(event);

    if (place && state.loaded) {
      if (state.clicks === 'profile') addProfileEnd(place);
      else if (state.clicks === 'viewpoint') setViewpoint(place);
      else select(state.loaded, place);

      update();
    }
  });
  canvas.addEventListener('keydown', (event) => {
    const loaded = state.loaded;
    const move = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1]
    }[event.key];

    if (event.key === 'Enter' && state.clicks !== 'select' && state.selected) {
      if (state.clicks === 'profile') addProfileEnd(middle(state.selected));
      else setViewpoint(middle(state.selected));

      update();

      return;
    }

    if (!loaded || !move || !state.selected) return;

    event.preventDefault();

    // With Shift, the view moves, the opposite way, as the ground would
    if (event.shiftKey) {
      pan(-move[1]! * PAN_STEP, -move[0]! * PAN_STEP);

      return;
    }

    // A grid square, in full grid cells
    const { step } = gridLines(loaded);
    const centre = middle(state.selected);

    select(loaded, {
      row: Math.min(
        loaded.grid.rows - 1,
        Math.max(0, centre.row + move[0]! * step.row * loaded.factor)
      ),
      column: Math.min(
        loaded.grid.columns - 1,
        Math.max(0, centre.column + move[1]! * step.column * loaded.factor)
      )
    });
    update();
  });

  canvas.addEventListener('pointercancel', (event) => {
    drag = null;
    lift(event);
  });
  new ResizeObserver(schedule).observe(canvas);
};

/**
 * Builds the terrain page and loads its site: the one `?site=` names, or
 * the first. Its terrain shows in 3D or as a 2D contour map, with what it
 * covers and its marks.
 *
 * @example
 * ```ts
 * mountTerrainPage(); // on terrain.html?site=jezero
 * ```
 */
export const mountTerrainPage = (): void => {
  asked = new URLSearchParams(location.search);

  const site =
    TERRAIN_SITES.find(({ id }) => id === asked!.get('site')) ??
    TERRAIN_SITES[0]!;

  createTerrainView();

  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name="terrainSite"]'
  )) {
    input.checked = input.value === site.id;
  }

  update();
  void loadSite(site);
};
