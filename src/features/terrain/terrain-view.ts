import {
  contourLevels,
  gridValueAt,
  type GridInterface
} from '@interstellar-tools/maps';

import {
  drawTerrain2d,
  drawTerrain3d,
  fit2d,
  shadeRelief,
  type MarkerType,
  type TerrainColorsType
} from './draw-terrain';
import {
  loadHeights,
  siteCell,
  siteCoordinates,
  TERRAIN_SITES,
  type TerrainSiteType
} from './sites';
import {
  autoExaggeration,
  downsample,
  niceInterval,
  terrainStats,
  toMesh,
  type CameraType,
  type GridLinesType,
  type TerrainStatsType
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

type LoadedType = {
  site: TerrainSiteType;
  grid: GridInterface;
  mesh: GridInterface;
  factor: number;
  stats: TerrainStatsType;
  markers: MarkerType[];
  relief: OffscreenCanvas | null;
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
  const exaggeration = make<HTMLInputElement>(
    'input',
    '',
    '',
    'terrainExaggeration'
  );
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
      ['terrainContours', 'Contour lines']
    ]
      .map(
        ([id, label]) =>
          `<div class="int toggle-controls"><input type="checkbox" checked name="${id}" id="${id}" class="int toggle"><label class="int toggle-label" for="${id}"><span class="int">${label}</span><span class="int toggle-state" aria-hidden="true"></span></label></div>`
      )
      .join('')
  );
  exaggeration.type = 'range';
  exaggeration.min = '1';
  exaggeration.max = '20';
  exaggeration.step = '1';
  exaggerationOut.htmlFor.add('terrainExaggeration');
  pad.append(
    make('legend', 'Turn and tilt'),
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
    layers,
    control('Grid size', gridSize),
    control('Contour interval', interval),
    control('Vertical exaggeration', exaggeration, exaggerationOut),
    pad
  );

  canvas.setAttribute('role', 'img');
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
const currentGridSize = (loaded: LoadedType) =>
  state.gridSize || niceInterval(loaded.stats.width, 20);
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

  if (state.view === '3d') {
    drawTerrain3d(context, size, {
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
      colors
    });
  } else {
    loaded.relief ??= shadeRelief(loaded.grid, toRgb(colors.contour));
    drawTerrain2d(context, size, {
      grid: loaded.grid,
      relief: loaded.relief,
      mesh: loaded.mesh,
      factor: loaded.factor,
      showGrid: state.showGrid,
      lines: gridLines(loaded),
      levels,
      interval,
      markers: loaded.markers,
      colors
    });
  }
};
const schedule = (): void => {
  if (!state.frame) state.frame = requestAnimationFrame(render);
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
    'terrainTiltDown',
    'terrainReset'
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
  byId<HTMLElement>('terrainPointer').textContent = is3d
    ? 'Drag the terrain to turn and tilt it.'
    : 'Point at the map to read a place.';

  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name="terrainView"]'
  )) {
    input.checked = input.value === state.view;
  }

  if (loaded) {
    const { stats, site } = loaded;

    byId('terrainCanvas').setAttribute(
      'aria-label',
      `${is3d ? '3D terrain' : '2D contour map'} of ${site.name}, ${distance(stats.width)} by ${distance(stats.height)}, heights ${metres(stats.min)} to ${metres(stats.max)} above ${site.heightReference}.`
    );
  }

  schedule();
};
/** Fills the interval menu and the info column for a newly loaded site. */
const describe = ({ site, stats, grid, markers }: LoadedType): void => {
  const interval = byId<HTMLSelectElement>('terrainInterval');
  const gridSize = byId<HTMLSelectElement>('terrainGridSize');
  const relief = stats.max - stats.min;
  const auto = niceInterval(relief);
  const facts = byId('terrainFacts');
  const fact = (term: string, value: string) => {
    const row = make('div');

    row.append(make('dt', term), make('dd', value));

    return row;
  };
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
    new Option(`Auto (${distance(niceInterval(stats.width, 20))})`, '0'),
    ...GRID_SIZES.filter(
      (v) => stats.width / v >= 4 && stats.width / v <= 80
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
    })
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
      mesh: downsample(grid, factor),
      factor,
      stats,
      markers,
      relief: null
    };
    state.camera = { ...DEFAULT_CAMERA, exaggeration: autoExaggeration(stats) };
    state.interval = 0;
    state.gridSize = 0;
    describe(state.loaded);
    status.textContent = '';
    update();
  } catch (error) {
    if (state.loading === site.id) {
      status.textContent = `Couldn’t load ${site.name}: ${(error as Error).message}`;
    }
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

  let drag: { x: number; y: number } | null = null;

  root.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;

    if (target.name === 'terrainView') state.view = target.value as '3d' | '2d';

    if (target.name === 'terrainSite') {
      const site = TERRAIN_SITES.find(({ id }) => id === target.value);

      if (site) {
        // The address names the site, to share or come back to
        history.replaceState(null, '', `?site=${site.id}`);
        void loadSite(site);
      }
    }

    if (target.id === 'terrainGrid') {
      state.showGrid = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainContours') {
      state.showContours = (target as HTMLInputElement).checked;
    }

    if (target.id === 'terrainInterval') state.interval = Number(target.value);

    if (target.id === 'terrainGridSize') state.gridSize = Number(target.value);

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
    schedule();
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (state.view !== '3d') return;

    drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (drag) {
      turn((event.clientX - drag.x) * 0.01, (event.clientY - drag.y) * 0.005);
      drag = { x: event.clientX, y: event.clientY };

      return;
    }

    const loaded = state.loaded;

    if (state.view !== '2d' || !loaded) return;

    // Where the pointer is, back through the 2D map's placement
    const rect = canvas.getBoundingClientRect();
    const { scale, left, top } = fit2d(loaded.grid, rect);
    const row =
      (event.clientY - rect.top - top) / (loaded.grid.cellSize.y * scale) - 0.5;
    const column =
      (event.clientX - rect.left - left) / (loaded.grid.cellSize.x * scale) -
      0.5;
    const cell = { row: Math.round(row), column: Math.round(column) };

    if (
      cell.row < 0 ||
      cell.column < 0 ||
      cell.row >= loaded.grid.rows ||
      cell.column >= loaded.grid.columns
    ) {
      pointer.textContent = 'Point at the map to read a place.';

      return;
    }

    pointer.textContent = `${coordinates(siteCoordinates(loaded.site, { row, column }))} · ${metres(gridValueAt(loaded.grid, cell.row, cell.column))}`;
  });

  const endDrag = () => {
    drag = null;
  };

  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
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
  const asked = new URLSearchParams(location.search).get('site');
  const site =
    TERRAIN_SITES.find(({ id }) => id === asked) ?? TERRAIN_SITES[0]!;

  createTerrainView();

  for (const input of document.querySelectorAll<HTMLInputElement>(
    'input[name="terrainSite"]'
  )) {
    input.checked = input.value === site.id;
  }

  update();
  void loadSite(site);
};
