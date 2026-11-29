// Read windows of 32-bit float GeoTIFFs, such as elevation models, by byte
// range: over HTTP, without downloading the whole file, or from a buffer.
// Enough TIFF for the terrain sites' sources: classic TIFF (not BigTIFF),
// one sample per pixel, in strips or tiles, uncompressed or DEFLATE, with no
// predictor or the floating-point one (3).
import { inflateSync } from 'node:zlib';

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 11: 4, 12: 8, 16: 8 };
const TAGS = {
  256: 'width',
  257: 'height',
  258: 'bitsPerSample',
  259: 'compression',
  273: 'stripOffsets',
  277: 'samplesPerPixel',
  278: 'rowsPerStrip',
  279: 'stripByteCounts',
  317: 'predictor',
  322: 'tileWidth',
  323: 'tileHeight',
  324: 'tileOffsets',
  325: 'tileByteCounts',
  339: 'sampleFormat',
  33550: 'pixelScale',
  33922: 'tiepoint',
  34735: 'geoKeys',
  42113: 'noData'
};
/** GeoKey 1025, GTRasterTypeGeoKey: 1 a pixel is an area, 2 a point. */
const RASTER_TYPE = 1025;

/**
 * A reader of byte ranges from a URL, by HTTP range requests.
 *
 * @param {string} url - The file's URL.
 * @returns {(offset: number, length: number) => Promise<Uint8Array>} The reader.
 */
export const httpReader = (url) => async (offset, length) => {
  const response = await fetch(url, {
    headers: { Range: `bytes=${offset}-${offset + length - 1}` }
  });

  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());

  // A server that ignores Range sends the whole file
  return response.status === 206
    ? bytes
    : bytes.subarray(offset, offset + length);
};

/**
 * A reader of byte ranges from bytes in memory.
 *
 * @param {Uint8Array} bytes - The file.
 * @returns {(offset: number, length: number) => Promise<Uint8Array>} The reader.
 */
export const bufferReader = (bytes) => async (offset, length) =>
  bytes.subarray(offset, offset + length);

/** Undo the floating-point predictor on `rows` rows of `width` floats, big-endian byte planes. */
const unpredictFloats = (bytes, width, rows) => {
  const out = new Float32Array(width * rows);
  const view = new DataView(new ArrayBuffer(4));

  for (let row = 0; row < rows; row++) {
    const start = row * width * 4;

    for (let i = start + 1; i < start + width * 4; i++) {
      bytes[i] = (bytes[i] + bytes[i - 1]) & 255;
    }

    for (let i = 0; i < width; i++) {
      for (let plane = 0; plane < 4; plane++) {
        view.setUint8(plane, bytes[start + plane * width + i]);
      }

      out[row * width + i] = view.getFloat32(0, false);
    }
  }

  return out;
};

/**
 * Opens a GeoTIFF of 32-bit floats for reading windows of it.
 *
 * @param {(offset: number, length: number) => Promise<Uint8Array>} read - Reads a byte range of the file.
 * @returns {Promise<{
 *   width: number,
 *   height: number,
 *   transform: { origin: { x: number, y: number }, cellSize: { x: number, y: number } },
 *   readWindow: (column: number, row: number, width: number, height: number) => Promise<Float32Array>
 * }>} Its size, the map position of its pixels' centres, and a reader of
 * windows, missing pixels as NaN.
 */
export const openTiff = async (read) => {
  const header = await read(0, 8);
  const order = String.fromCharCode(header[0], header[1]);

  if (order !== 'II' && order !== 'MM') throw new Error('Not a TIFF');

  const little = order === 'II';
  const viewOf = (bytes) =>
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = viewOf(header);

  if (head.getUint16(2, little) !== 42) {
    throw new Error('Only classic TIFF is read here, not BigTIFF');
  }

  const ifd = head.getUint32(4, little);
  const count = viewOf(await read(ifd, 2)).getUint16(0, little);
  const entries = viewOf(await read(ifd + 2, count * 12));
  const tags = {};

  for (let i = 0; i < count; i++) {
    const at = i * 12;
    const name = TAGS[entries.getUint16(at, little)];
    const type = entries.getUint16(at + 2, little);
    const n = entries.getUint32(at + 4, little);
    const size = TYPE_SIZE[type];

    if (!name || !size) continue;

    const bytes =
      n * size <= 4
        ? new Uint8Array(
            entries.buffer.slice(
              entries.byteOffset + at + 8,
              entries.byteOffset + at + 8 + n * size
            )
          )
        : await read(entries.getUint32(at + 8, little), n * size);
    const view = viewOf(bytes);
    const value = (k) =>
      ({
        1: () => view.getUint8(k),
        3: () => view.getUint16(k * 2, little),
        4: () => view.getUint32(k * 4, little),
        11: () => view.getFloat32(k * 4, little),
        12: () => view.getFloat64(k * 8, little),
        16: () => Number(view.getBigUint64(k * 8, little))
      })[type]?.();

    tags[name] =
      type === 2
        ? new TextDecoder().decode(bytes).replace(/\0+$/, '')
        : Array.from({ length: n }, (_, k) => value(k));
  }

  const one = (name, fallback) => tags[name]?.[0] ?? fallback;
  const width = one('width');
  const height = one('height');
  const compression = one('compression', 1);
  const predictor = one('predictor', 1);

  if (one('bitsPerSample') !== 32 || one('sampleFormat') !== 3) {
    throw new Error('Only 32-bit float pixels are read here');
  }

  if (one('samplesPerPixel', 1) !== 1) {
    throw new Error('Only one sample per pixel is read here');
  }

  if (![1, 8, 32946].includes(compression)) {
    throw new Error(`Compression ${compression} is not read here`);
  }

  if (![1, 3].includes(predictor)) {
    throw new Error(`Predictor ${predictor} is not read here`);
  }

  const noData =
    tags.noData === undefined ? NaN : Math.fround(Number(tags.noData));
  const [sx, sy] = tags.pixelScale;
  const [i, j, , x, y] = tags.tiepoint;
  const keys = tags.geoKeys ?? [];

  let pointRaster = false;

  for (let k = 4; k < keys.length; k += 4) {
    if (keys[k] === RASTER_TYPE) pointRaster = keys[k + 3] === 2;
  }

  // The tie point is the corner of its pixel for an area raster, its centre
  // for a point raster: the transform runs between pixels' centres
  const half = pointRaster ? 0 : 0.5;
  const transform = {
    origin: { x: x + (half - i) * sx, y: y - (half - j) * sy },
    cellSize: { x: sx, y: sy }
  };
  const tiled = tags.tileWidth !== undefined;
  const blockWidth = tiled ? one('tileWidth') : width;
  const blockHeight = tiled ? one('tileHeight') : one('rowsPerStrip', height);
  const offsets = tiled ? tags.tileOffsets : tags.stripOffsets;
  const counts = tiled ? tags.tileByteCounts : tags.stripByteCounts;
  const across = Math.ceil(width / blockWidth);
  /** A block's floats, from its stored bytes. */
  const decode = (stored) => {
    const bytes = new Uint8Array(
      compression === 1 ? stored : inflateSync(stored)
    );

    if (predictor === 3) {
      return unpredictFloats(bytes, blockWidth, bytes.length / 4 / blockWidth);
    }

    const view = viewOf(bytes);

    return Float32Array.from({ length: bytes.length / 4 }, (_, k) =>
      view.getFloat32(k * 4, little)
    );
  };
  /** Reads blocks, joining runs stored one after another into one request. */
  const readBlocks = async (indices) => {
    const blocks = new Map();

    let run = [];

    const flush = async () => {
      if (run.length === 0) return;

      const start = offsets[run[0]];
      const end = offsets[run.at(-1)] + counts[run.at(-1)];
      const bytes = await read(start, end - start);

      for (const index of run) {
        blocks.set(
          index,
          decode(
            bytes.slice(
              offsets[index] - start,
              offsets[index] - start + counts[index]
            )
          )
        );
      }

      run = [];
    };

    for (const index of indices) {
      const last = run.at(-1);

      if (
        last !== undefined &&
        offsets[index] !== offsets[last] + counts[last]
      ) {
        await flush();
      }

      run.push(index);
    }

    await flush();

    return blocks;
  };
  const readWindow = async (column, row, w, h) => {
    if (column < 0 || row < 0 || column + w > width || row + h > height) {
      throw new RangeError(
        `Window ${column}, ${row}, ${w} × ${h} is off the ${width} × ${height} raster`
      );
    }

    const firstX = Math.floor(column / blockWidth);
    const lastX = Math.floor((column + w - 1) / blockWidth);
    const firstY = Math.floor(row / blockHeight);
    const lastY = Math.floor((row + h - 1) / blockHeight);
    const indices = [];

    for (let by = firstY; by <= lastY; by++) {
      for (let bx = firstX; bx <= lastX; bx++) indices.push(by * across + bx);
    }

    const blocks = await readBlocks(indices);
    const out = new Float32Array(w * h);

    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const gx = column + c;
        const gy = row + r;
        const block = blocks.get(
          Math.floor(gy / blockHeight) * across + Math.floor(gx / blockWidth)
        );
        const v = block[(gy % blockHeight) * blockWidth + (gx % blockWidth)];

        out[r * w + c] = v === noData ? NaN : v;
      }
    }

    return out;
  };

  return { width, height, transform, readWindow };
};
