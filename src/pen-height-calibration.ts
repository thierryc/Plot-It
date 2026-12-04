import type { Layer, Path } from '@thierryc/plotter-core';

const pitch = 3.6, digitHeight = 2.6, digitWidth = 1.7;
const cornerWidth = 31, centerWidth = 48;

// Single-stroke numerals stay legible even where a test height produces no mark.
// The indices describe vertices on a two-column, three-row grid.
const numeral: Record<string, string> = {
  '0': '013540', '2': '013245', '3': '0132354', '4': '023135',
  '1': '135', '5': '102354', '6': '1024532', '7': '015',
  '8': '23102453', '9': '3201354', '.': '45',
};

export interface PenHeightRange {penUp: number; penDown: number}

export function penHeightCalibrationLayers(width: number, height: number, {penUp, penDown}: PenHeightRange, margin = 0): Layer[] {
  if (![penUp, penDown].every(value => Number.isFinite(value) && value >= 0 && value <= 100) || penUp === penDown)
    throw new Error('Set different pen-up and pen-down heights between 0% and 100%.');
  const direction = Math.sign(penDown - penUp);
  // Rounded interior values make the sheet easier to read. Both endpoints stay exact.
  const heights = [penUp];
  for (let value = Math.round(penUp) + 4 * direction; (penDown - value) * direction >= 1; value += 4 * direction)
    heights.push(value);
  heights.push(penDown);
  const rulerHeight = (heights.length - 1) * pitch + digitHeight;
  if (![width, height, margin].every(Number.isFinite) || margin < 0) throw new Error('Invalid calibration sheet dimensions.');
  const inset = Math.max(3, margin + 0.5);
  const w = width - 2 * inset, h = height - 2 * inset;
  // The center can sit between either the left/right or the upper/lower rulers.
  const scale = Math.min(1, (w - 4) / (2 * cornerWidth), (h - 4) / (2 * rulerHeight),
    Math.max((w - 8) / (2 * cornerWidth + centerWidth), (h - 8) / (3 * rulerHeight)));
  if (scale < 0.7) throw new Error('The printable area is too small for five legible pen-height rulers.');

  const right = width - inset - cornerWidth * scale, bottom = height - inset - rulerHeight * scale;
  const center = {x: (width - centerWidth * scale) / 2, y: (height - rulerHeight * scale) / 2};
  const sites = [{x: inset, y: inset}, {x: right, y: inset}, {x: right, y: bottom}, {x: inset, y: bottom}, center];
  function stroke(site: typeof center, vertices: [number, number][]): Path {
    return {tool: '#000000', points: vertices.map(([x, y]) => ({
      x: Number((site.x + x * scale).toFixed(4)), y: Number((site.y + y * scale).toFixed(4)),
    }))};
  }

  const rulers: Path[] = [];
  for (const site of sites) {
    rulers.push(stroke(site, [[12, digitHeight / 2], [12, rulerHeight - digitHeight / 2]]));
    for (const [row, value] of heights.entries()) {
      const top = row * pitch, y = top + digitHeight / 2;
      rulers.push(stroke(site, [[12, y], [row === 0 || row === heights.length - 1 || value % 10 === 0 ? 15 : 14, y]]));
      const label = String(Number(value.toFixed(2)));
      for (const [column, digit] of [...label].entries()) {
        const vertices = [...numeral[digit]!].map(Number).map((n): [number, number] =>
          [column * 1.9 + n % 2 * digitWidth, top + Math.floor(n / 2) * digitHeight / 2]);
        rulers.push(stroke(site, vertices));
      }
    }
  }
  const layers: Layer[] = [{id: 'rulers', name: 'Reference rulers', paths: rulers}];
  for (const reverse of [false, true]) {
    for (const [index, value] of (reverse ? [...heights].reverse() : heights).entries()) {
      const row = reverse ? heights.length - index - 1 : index;
      const y = row * pitch + digitHeight / 2;
      layers.push({
        id: (reverse ? 'repeat-' : 'height-') + value,
        name: (reverse ? 'Center repeat ' : 'Pen height ') + Number(value.toFixed(2)) + '%',
        overrides: {penDown: value},
        paths: (reverse ? [center] : sites).map(site => stroke(site, [[reverse ? 34 : 17, y], [reverse ? centerWidth : cornerWidth, y]])),
      });
    }
  }
  return layers;
}
