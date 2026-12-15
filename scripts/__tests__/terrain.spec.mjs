import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { deflateSync } from 'node:zlib';

import { average, quantize } from '../terrain/make-sites.mjs';
import { bufferReader, openTiff } from '../terrain/tiff.mjs';

/**
 * A GeoTIFF of 32-bit floats, `width` × `height`, in strips of one row or in
 * tiles, as the terrain sources store them.
 */
const makeTiff = (
  values,
  width,
  height,
  {
    little = true,
    tile = 0,
    compression = 1,
    predictor = 1,
    noData,
    pointRaster = false
  } = {}
) => {
  const blockWidth = tile || width;
  const blockHeight = tile || 1;
  const across = Math.ceil(width / blockWidth);
  const down = Math.ceil(height / blockHeight);
  const blocks = [];

  for (let by = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++) {
      const bytes = new Uint8Array(blockWidth * blockHeight * 4);
      const view = new DataView(bytes.buffer);

      for (let r = 0; r < blockHeight; r++) {
        for (let c = 0; c < blockWidth; c++) {
          const x = bx * blockWidth + c;
          const y = by * blockHeight + r;
          const v =
            x < width && y < height
              ? values[y * width + c + bx * blockWidth]
              : 0;
          const i = r * blockWidth + c;

          if (predictor === 3) {
            // Byte planes, most significant first, then differenced along the row
            const be = new DataView(new ArrayBuffer(4));

            be.setFloat32(0, v, false);

            for (let p = 0; p < 4; p++) {
              bytes[r * blockWidth * 4 + p * blockWidth + c] = be.getUint8(p);
            }
          } else {
            view.setFloat32(i * 4, v, little);
          }
        }

        if (predictor === 3) {
          const start = r * blockWidth * 4;

          for (let k = blockWidth * 4 - 1; k > 0; k--) {
            bytes[start + k] = (bytes[start + k] - bytes[start + k - 1]) & 255;
          }
        }
      }

      blocks.push(compression === 8 ? deflateSync(bytes) : bytes);
    }
  }

  const noDataText = noData === undefined ? null : `${noData}\0`;
  const entries = [
    [256, 3, [width]],
    [257, 3, [height]],
    [258, 3, [32]],
    [259, 3, [compression]],
    [277, 3, [1]],
    [317, 3, [predictor]],
    [339, 3, [3]],
    ...(tile
      ? [
          [322, 3, [tile]],
          [323, 3, [tile]],
          [324, 4, null],
          [325, 4, blocks.map((b) => b.length)]
        ]
      : [
          [273, 4, null],
          [278, 3, [1]],
          [279, 4, blocks.map((b) => b.length)]
        ]),
    [33550, 12, [2, 2, 0]],
    [33922, 12, [0, 0, 0, 1000, 5000, 0]],
    [34735, 3, [1, 1, 0, 1, 1025, 0, 1, pointRaster ? 2 : 1]],
    ...(noDataText
      ? [[42113, 2, [...noDataText].map((ch) => ch.charCodeAt(0))]]
      : [])
  ].sort((a, b) => a[0] - b[0]);
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  // Header, the IFD, then out-of-line values, then the blocks
  const ifdSize = 2 + entries.length * 12 + 4;
  const cursor = 8 + ifdSize;
  const extra = [];
  const blockStart = () => cursor + extra.reduce((n, e) => n + e.length, 0);
  const placed = entries.map(([tag, type, values]) => ({ tag, type, values }));
  const offsetsEntry = placed.find((e) => e.values === null);
  // The block offsets' own array goes out of line when there are more than one
  const n = blocks.length;

  offsetsEntry.values = new Array(n).fill(0);

  const write = (view, at, type, v) =>
    ({
      1: () => view.setUint8(at, v),
      2: () => view.setUint8(at, v),
      3: () => view.setUint16(at, v, little),
      4: () => view.setUint32(at, v, little),
      12: () => view.setFloat64(at, v, little)
    })[type]();
  const outOfLine = new Map();

  for (const e of placed) {
    if (e.values.length * size[e.type] > 4) {
      const bytes = new Uint8Array(e.values.length * size[e.type]);

      outOfLine.set(e, { at: blockStart(), bytes });
      extra.push(bytes);
    }
  }

  let at = blockStart();

  offsetsEntry.values = blocks.map((b) => {
    const offset = at;

    at += b.length;

    return offset;
  });

  const total = at;
  const file = new Uint8Array(total);
  const view = new DataView(file.buffer);

  file.set(little ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);
  view.setUint16(8, placed.length, little);
  placed.forEach((e, k) => {
    const base = 10 + k * 12;
    const far = outOfLine.get(e);

    view.setUint16(base, e.tag, little);
    view.setUint16(base + 2, e.type, little);
    view.setUint32(base + 4, e.values.length, little);

    if (far) {
      view.setUint32(base + 8, far.at, little);
      e.values.forEach((v, i) =>
        write(view, far.at + i * size[e.type], e.type, v)
      );
    } else {
      e.values.forEach((v, i) =>
        write(view, base + 8 + i * size[e.type], e.type, v)
      );
    }
  });
  blocks.forEach((b, k) => file.set(b, offsetsEntry.values[k]));

  return file;
};
const W = 5;
const H = 4;
const VALUES = Array.from({ length: W * H }, (_, i) => i * 1.5 - 7.25);

describe('openTiff', () => {
  for (const options of [
    {},
    { little: false },
    { compression: 8 },
    { compression: 8, predictor: 3 },
    { tile: 2, compression: 8, predictor: 3 },
    { tile: 4, little: false },
    { tile: 2, compression: 8 }
  ]) {
    test(`reads windows of ${JSON.stringify(options)}`, async () => {
      const tiff = await openTiff(
        bufferReader(makeTiff(VALUES, W, H, options))
      );

      assert.equal(tiff.width, W);
      assert.equal(tiff.height, H);
      assert.deepEqual([...(await tiff.readWindow(0, 0, W, H))], VALUES);
      // A window across blocks
      assert.deepEqual(
        [...(await tiff.readWindow(1, 1, 3, 2))],
        [6, 7, 8, 11, 12, 13].map((i) => VALUES[i])
      );
    });
  }

  test('reads missing pixels as NaN', async () => {
    const values = [...VALUES];

    values[3] = -32767;

    const tiff = await openTiff(
      bufferReader(
        makeTiff(values, W, H, { noData: -32767, compression: 8, predictor: 3 })
      )
    );

    assert.ok(Number.isNaN((await tiff.readWindow(3, 0, 1, 1))[0]));
  });

  test('puts the transform at pixels’ centres, for area and point rasters', async () => {
    const area = await openTiff(bufferReader(makeTiff(VALUES, W, H)));
    const point = await openTiff(
      bufferReader(makeTiff(VALUES, W, H, { pointRaster: true }))
    );

    // Tie point (1000, 5000), 2 m pixels: the corner of pixel 0, 0, or its centre
    assert.deepEqual(area.transform, {
      origin: { x: 1001, y: 4999 },
      cellSize: { x: 2, y: 2 }
    });
    assert.deepEqual(point.transform.origin, { x: 1000, y: 5000 });
  });

  test('refuses a window off the raster, and files it does not read', async () => {
    const tiff = await openTiff(bufferReader(makeTiff(VALUES, W, H)));

    await assert.rejects(tiff.readWindow(4, 0, 2, 1), RangeError);
    await assert.rejects(
      openTiff(bufferReader(new Uint8Array(8))),
      /Not a TIFF/
    );
  });
});

describe('average and quantize', () => {
  test('average takes block means, leaving out missing cells', () => {
    assert.deepEqual(
      [
        ...average(
          [1, 3, 10, NaN, 5, 7, NaN, NaN, 0, 0, 2, 2, 0, 0, 2, 2],
          4,
          2
        )
      ],
      [4, 10, 0, 2]
    );
    assert.ok(Number.isNaN(average([NaN, NaN, NaN, NaN], 2, 2)[0]));
  });

  test('quantize keeps heights to within half a step, and marks missing ones', () => {
    const heights = [-2659.1, -1554.8, NaN, -2000.123];
    const { min, step, steps } = quantize(heights);

    assert.equal(min, -2659.1);
    assert.equal(steps[2], 65535);
    assert.equal(steps[1], 65534);
    heights.forEach((h, i) => {
      if (!Number.isNaN(h))
        assert.ok(Math.abs(min + steps[i] * step - h) <= step / 2 + 1e-9);
    });
    assert.deepEqual(quantize([5, 5]).steps, Uint16Array.from([0, 0]));
    assert.throws(() => quantize([NaN]), /No heights/);
  });
});
