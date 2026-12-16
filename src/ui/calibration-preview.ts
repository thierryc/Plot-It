import { penHeightGuide, type PenHeightRange } from '../pen-height-calibration';

/** All labels come from the numeric sheet generator, including the exact end ticks. */
export function calibrationPreview(range: PenHeightRange): string {
  const {ticks, step} = penHeightGuide(range);
  if (!ticks.length) return `<p>${step}</p>`;
  const height = ticks.length * 20;
  const rows = ticks.map((tick, index) => {
    const endpoint = index === 0 || index === ticks.length - 1;
    const label = index === 0 ? 'Start · Up' : endpoint ? 'End · Down' : '';
    return `<g transform="translate(0 ${10 + index * 20})" font-weight="${endpoint ? 650 : 400}">
      <text x="55" y="4" text-anchor="end">${tick}</text>
      <path d="M65 0h${endpoint ? 14 : 9} M86 0h42" stroke="currentColor" stroke-linecap="round" stroke-width="2"/>
      <text x="138" y="4">${label}</text>
    </g>`;
  });
  return `<figure style="margin:8px auto;font-size:12px;line-height:1.4;text-align:left;max-width:260px">
    <figcaption style="margin-bottom:6px"><strong>${step}</strong></figcaption>
    <svg role="img" aria-label="Tick heights from top to bottom: ${ticks.join(', ')}" viewBox="0 0 216 ${height}"
      style="display:block;width:100%;max-width:230px;margin:auto;fill:currentColor;font-size:12px;font-variant-numeric:tabular-nums">
      <path d="M65 10V${height - 10}" stroke="currentColor" stroke-width="2"/>${rows.join('')}
    </svg>
    <div style="margin-top:6px">Find the first continuous line at each corner and in the center.</div>
  </figure>`;
}
