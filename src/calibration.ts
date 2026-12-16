import { penHeightCalibrationLayers, type PenHeightRange } from './pen-height-calibration';
import { makeId, type ArtworkItem, type Paper } from './model';

/** Full-length crossing lines reveal weak contact across the entire surface. */
export function calibrationSheet(paper: Paper, margin: number, spacing = 20): ArtworkItem {
  if (!Number.isFinite(spacing) || spacing < 2 || spacing > 100) throw new Error('Grid spacing must be between 2 and 100 mm.');
  if (!Number.isFinite(margin) || margin < 0) throw new Error('Safe margin must be zero or greater.');
  const inset = margin + .5, width = paper.width - inset * 2, height = paper.height - inset * 2;
  if (![width, height].every(value => Number.isFinite(value) && value >= spacing)) throw new Error('The paper inside the safe margin is too small for this grid spacing.');
  const columns = Math.floor(width / spacing) + 1, rows = Math.floor(height / spacing) + 1;
  if (columns + rows > 2000) throw new Error('Choose larger grid spacing for this paper size.');
  const offsetX = (width - (columns - 1) * spacing) / 2, offsetY = (height - (rows - 1) * spacing) / 2;
  const n = (value: number) => Number(value.toFixed(6));
  const paths = [
    ...Array.from({length: columns}, (_, i) => `<path d="M${n(offsetX + i * spacing)} 0V${n(height)}"/>`),
    ...Array.from({length: rows}, (_, i) => `<path d="M0 ${n(offsetY + i * spacing)}H${n(width)}"/>`)
  ];
  return {id: makeId('calibration'), name: `Surface calibration · ${spacing} mm grid`, markup: paths.join(''),
    viewBox: [0,0,width,height], x: inset, y: inset, width, height, rotation: 0, stroke: '#000000'};
}

const ink = 'http://www.inkscape.org/namespaces/inkscape';

function penHeightGroups(id: string, width: number, height: number, range: PenHeightRange, margin: number): string {
  return penHeightCalibrationLayers(width, height, range, margin).map((layer, i) => {
    const down = layer.overrides?.penDown;
    const label = i + (down === undefined ? '' : '+h' + down) + '+g4 ' + layer.name;
    const paths = layer.paths.map(path => '<path d="M' + path.points.map(p => p.x + ',' + p.y).join(' L') + '"/>');
    return `<g id="${id}-${layer.id}" inkscape:groupmode="layer" inkscape:label="${label}">${paths.join('')}</g>`;
  }).join('');
}

export function penHeightCalibrationSheet(paper: Paper, margin: number, range: PenHeightRange): ArtworkItem {
  const id = makeId('pen-height');
  const {width, height} = paper;
  const groups = penHeightGroups(id, width, height, range, margin);
  return {id, name: 'Pen height calibration',
    markup: `<g xmlns:inkscape="${ink}" data-pen-height-sheet="${width} ${height} ${margin}" data-pen-height-layout="3" data-pen-height-range="${range.penUp} ${range.penDown}" fill="none">${groups}</g>`,
    viewBox: [0, 0, width, height], x: 0, y: 0, width, height, rotation: 0, stroke: '#000000'};
}

/** Regenerate built-in sheets if the active heights changed since insertion or save. */
export function refreshPenHeightSheets(svg: SVGSVGElement, range: PenHeightRange): void {
  if (!svg.querySelector('g[data-pen-height-sheet]')) return;
  const key = `${range.penUp} ${range.penDown}`;
  for (const group of svg.querySelectorAll<SVGGElement>('g[data-pen-height-sheet]')) {
    if (group.dataset.penHeightLayout === '3' && group.dataset.penHeightRange === key) continue;
    const [width, height, margin] = group.dataset.penHeightSheet!.split(' ').map(Number);
    const id = group.closest<SVGGElement>('[data-item-id]')?.dataset.itemId ?? makeId('pen-height');
    group.innerHTML = penHeightGroups(id, width!, height!, range, margin!);
    group.dataset.penHeightLayout = '3';
    group.dataset.penHeightRange = key;
  }
}
