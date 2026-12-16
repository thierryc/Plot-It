// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { calibrationSheet, penHeightCalibrationSheet, refreshPenHeightSheets } from './calibration';
import { readSvgScene } from './svg-scene';
import { sanitizeArtworkMarkup, serializeDocument, renderItem } from './svg';
import { penHeightCalibrationLayers, penHeightGuide } from './pen-height-calibration';
import { calibrationPreview } from './ui/calibration-preview';
import { PAPERS } from './model';
describe('surface calibration grid', () => {
  it.each([PAPERS[0]!,PAPERS[1]!,{name:'Custom',width:400,height:400}])('covers $name with uniformly spaced crossing lines inside the margin', paper => {
    const item = calibrationSheet(paper,10,20);
    expect(item.x).toBe(10.5); expect(item.y).toBe(10.5);
    expect(item.x+item.width).toBe(paper.width-10.5); expect(item.y+item.height).toBe(paper.height-10.5);
    const columns = [...item.markup.matchAll(/M([\d.]+) 0V([\d.]+)/g)].map(match => Number(match[1]));
    const rows = [...item.markup.matchAll(/M0 ([\d.]+)H([\d.]+)/g)].map(match => Number(match[1]));
    for (const positions of [columns,rows]) { expect(positions.length).toBeGreaterThan(1); positions.slice(1).forEach((value,i) => expect(value-positions[i]!).toBeCloseTo(20)); }
    expect(columns[0]).toBeCloseTo(item.width-columns.at(-1)!); expect(rows[0]).toBeCloseTo(item.height-rows.at(-1)!);
    expect(item.stroke).toBe('#000000'); expect(item.fillSettings).toBeUndefined();
  });
  it('uses the requested spacing without modifying other artwork or paper', () => {
    const paper = {...PAPERS[0]!}, before = {...paper}; const grid = calibrationSheet(paper,5,10);
    expect(grid.name).toContain('10 mm'); expect(paper).toEqual(before);
  });
  it.each([0,1,101,NaN,Infinity])('rejects unusable spacing %s', spacing => expect(() => calibrationSheet(PAPERS[0]!,10,spacing)).toThrow('spacing'));
  it('explains paper/margin combinations too small for a sheet', () => {
    expect(() => calibrationSheet(PAPERS[0]!,110,20)).toThrow('too small');
    expect(() => calibrationSheet(PAPERS[0]!,-1,20)).toThrow('margin');
  });
});

describe('pen height sheet', () => {
  const range = {penUp: 30.183971774193548, penDown: 60};
  it('preserves each real height in exported and reloaded web artwork', () => {
    const paper = PAPERS[0]!, item = penHeightCalibrationSheet(paper, 10, range);
    item.markup = sanitizeArtworkMarkup(item.markup);
    const xml = serializeDocument([item], paper.width, paper.height);
    const {layers} = readSvgScene(new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement);
    const expected = penHeightCalibrationLayers(paper.width, paper.height, range, 10);
    expect(layers.map(l => l.overrides?.penDown)).toEqual(expected.map(l => l.overrides?.penDown));
    expect(layers.flatMap(l => l.paths.map(p => p.points))).toEqual(expected.flatMap(l => l.paths.map(p => p.points)));
  });
  it.each(PAPERS)('fits the five rulers on $name, including the center repeat', paper => {
    const layers = penHeightCalibrationLayers(paper.width, paper.height, range, 10);
    expect(layers.slice(1, 10).map(l => l.paths.length)).toEqual(Array(9).fill(5));
    expect(layers.filter(l => l.id.startsWith("repeat-")).map(l => l.paths.length)).toEqual(Array(9).fill(1));
    const points = layers.flatMap(l => l.paths.flatMap(p => p.points));
    expect(Math.min(...points.map(p => p.x))).toBeCloseTo(10.5);
    expect(Math.max(...points.map(p => p.x))).toBeCloseTo(paper.width - 10.5);
    expect(Math.min(...points.map(p => p.y))).toBeCloseTo(10.5);
    expect(Math.max(...points.map(p => p.y))).toBeCloseTo(paper.height - 10.5);
  });
  it('regenerates a web sheet at preparation when the current pen settings change', () => {
    const paper = PAPERS[0]!, item = penHeightCalibrationSheet(paper, 10, range);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.innerHTML = renderItem(item);
    refreshPenHeightSheets(svg, {penUp: 62.25, penDown: 50.1});
    const labels = [...svg.querySelectorAll('g[inkscape\\:label]')].map(group => group.getAttribute('inkscape:label'));
    expect(labels).toContain('1+h62.25+g4 Pen height 62.25%');
    expect(labels).toContain('4+h50.1+g4 Pen height 50.1%');
  });
  it.each([
    [range, [30.183971774193548, 34, 38, 42, 46, 50, 54, 58, 60]],
    [{penUp: 62.25, penDown: 50.1}, [62.25, 58, 54, 50.1]],
    [{penUp: 40.1, penDown: 41.2}, [40.1, 41.2]],
  ] as const)('uses both saved endpoints and reverses the center sweep (%j)', (range, heights) => {
    const layers = penHeightCalibrationLayers(210, 297, range);
    expect(layers.slice(1, -1).map(layer => layer.overrides?.penDown)).toEqual([...heights, ...[...heights].reverse()]);
  });
  it('keeps only spines and ticks at each site and plots one 7 mm key at mid height', () => {
    const layers = penHeightCalibrationLayers(210, 297, range, 10);
    expect(layers[0]!.paths).toHaveLength(5 * (1 + 9));
    const keys = layers.filter(l => l.id === 'legend');
    expect(keys).toHaveLength(1);
    expect(keys[0]!.overrides?.penDown).toBe((range.penUp + range.penDown) / 2);
    const points = keys[0]!.paths.flatMap(p => p.points);
    expect(Math.max(...points.map(p => p.y))).toBe(28.5);
    expect(points.every(p => p.x > 30 && p.x < 180)).toBe(true);
  });
  it('leaves small paper text-free and describes the scale in either direction', () => {
    expect(penHeightCalibrationLayers(105, 148, range).some(l => l.id === 'legend')).toBe(false);
    expect(penHeightGuide(range)).toEqual({
      ticks: ['30.18%', '34%', '38%', '42%', '46%', '50%', '54%', '58%', '60%'],
      step: '+4 points per tick from 34% to 58%',
    });
    expect(penHeightGuide({penUp: 60, penDown: 40}).step).toBe('-4 points per tick');
  });
  it('labels every tick in the app even when the paper omits the key', () => {
    const preview = document.createElement('div');
    preview.innerHTML = calibrationPreview(range);
    const rows = [...preview.querySelectorAll('svg g')];
    expect(rows.map(row => row.querySelector('text')?.textContent)).toEqual(penHeightGuide(range).ticks);
    expect(rows[0]?.textContent).toContain('Start');
    expect(rows.at(-1)?.textContent).toContain('End');
  });
  it('rejects a paper too small to read', () => {
    expect(() => penHeightCalibrationLayers(40, 30, range)).toThrow('too small');
  });
});
