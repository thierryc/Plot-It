import type { Layer, Path } from '@thierryc/plotter-core';

const pitch = 3.6, step = 4;
const cornerWidth = 19, centerWidth = 36;

// Single-stroke glyphs on a 3 × 5 grid. Spaces separate pen strokes.
const glyphs: Record<string, string> = {
  '0': '02ec0', '1': '31d', '2': '0286ce', '3': '02ec 68', '4': '068 2e',
  '5': '2068ec', '6': '20ce86', '7': '02c', '8': '602ec68', '9': '8602ec',
  '.': 'cd', '↓': '1d 9db', '+': '68 4a', '-': '68', '%': '2c 03 be', ' ': '',
  S: '2068ec', T: '02 1d', E: '20ce 67', P: 'c0286', O: '02ec0',
};

export interface PenHeightRange {penUp: number; penDown: number}

function tickValues({penUp, penDown}: PenHeightRange): number[] {
  if (![penUp, penDown].every(value => Number.isFinite(value) && value >= 0 && value <= 100) || penUp === penDown)
    return [];
  const direction = Math.sign(penDown - penUp);
  // Rounded interior values make the sheet easier to read. Both endpoints stay exact.
  const heights = [penUp];
  for (let value = Math.round(penUp) + step * direction; (penDown - value) * direction >= 1; value += step * direction)
    heights.push(value);
  heights.push(penDown);
  return heights;
}

const display = (value: number) => String(Number(value.toFixed(2)));

function regularSpan(ticks: number[]) {
  const delta = Math.sign(ticks[1]! - ticks[0]!) * step;
  const start = ticks[1]! - ticks[0]! === delta ? 0 : 1;
  const end = ticks.length - (ticks.at(-1)! - ticks.at(-2)! === delta ? 1 : 2);
  return {start, end, increment: (delta > 0 ? '+' : '') + delta};
}

const invalidRange = 'Set different pen-up and pen-down heights between 0% and 100%.';

export function penHeightGuide(range: PenHeightRange) {
  const values = tickValues(range);
  if (!values.length) return {ticks: [], step: invalidRange};
  const {start, end, increment} = regularSpan(values);
  const span = start === 0 && end === values.length - 1 ? '' : ` from ${values[start]}% to ${values[end]}%`;
  return {
    ticks: values.map(value => display(value) + '%'),
    step: end - start >= 2 ? `${increment} points per tick${span}` : 'Read each height beside its tick.',
  };
}

function legend(ticks: number[], width: number, top: number, clearance: number): Path[] {
  const {start, end, increment} = regularSpan(ticks);
  const span = start === 0 && end === ticks.length - 1 ? '' : `  ${ticks[start]} TO ${ticks[end]}`;
  const lines = end - start < 2 ? [ticks.map(display).join('↓')]
    : [`${display(ticks[0]!)}% TO ${display(ticks.at(-1)!)}%`, `STEP ${increment}${span}`];
  const paths: Path[] = [];
  for (const [row, text] of lines.entries()) {
    let x = (width - (text.length * 6 - 2)) / 2;
    if (x < clearance) return [];
    for (const char of text) {
      for (const line of glyphs[char]!.split(' ').filter(Boolean)) {
        paths.push({tool: '#000000', points: [...line].map(hex => {
          const n = parseInt(hex, 16);
          return {x: x + (n % 3) * 2, y: top + row * 11 + Math.floor(n / 3) * 1.75};
        })});
      }
      x += 6;
    }
  }
  return paths;
}

export function penHeightCalibrationLayers(width: number, height: number, range: PenHeightRange, margin = 0): Layer[] {
  const heights = tickValues(range);
  if (!heights.length) throw new Error(invalidRange);
  const rulerHeight = (heights.length - 1) * pitch;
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
    rulers.push(stroke(site, [[0, 0], [0, rulerHeight]]));
    for (const [row, value] of heights.entries()) {
      const y = row * pitch;
      rulers.push(stroke(site, [[0, y], [row === 0 || row === heights.length - 1 || value % 10 === 0 ? 3 : 2, y]]));
    }
  }
  const layers: Layer[] = [{id: 'rulers', name: 'Reference rulers', paths: rulers}];
  for (const reverse of [false, true]) {
    for (const [index, value] of (reverse ? [...heights].reverse() : heights).entries()) {
      const row = reverse ? heights.length - index - 1 : index;
      const y = row * pitch;
      layers.push({
        id: (reverse ? 'repeat-' : 'height-') + value,
        name: (reverse ? 'Center repeat ' : 'Pen height ') + Number(value.toFixed(2)) + '%',
        overrides: {penDown: value},
        paths: (reverse ? [center] : sites).map(site => stroke(site, [[reverse ? 22 : 5, y], [reverse ? centerWidth : cornerWidth, y]])),
      });
    }
  }
  // Keep the key full size, between the top rulers and clear of the center.
  if (Math.min(w, h) >= 120 && center.y >= inset + 23) {
    const key = legend(heights, width, inset, inset + cornerWidth * scale + 5);
    if (key.length) {
      layers.push({id: 'legend', name: 'Height scale', paths: key,
        overrides: {penDown: (range.penUp + range.penDown) / 2}});
    }
  }
  return layers;
}
