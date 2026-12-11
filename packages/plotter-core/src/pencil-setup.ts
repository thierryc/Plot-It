import { PlotterError, type MachineProfile, type Point } from './types.js';

export const pencilCorners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type PencilCorner = typeof pencilCorners[number];
export interface PencilPaper { width: number; height: number; margin: number }
export type PencilCommand =
  | { action: 'start'; id: string; corner: PencilCorner }
  | { action: 'input'; id: string; corner: PencilCorner; sequence: number; down: boolean; raises: number }
  | { action: 'stop'; id: string; recordHeight?: boolean }
  | { action: 'status'; id: string };
export interface PencilSetupStatus {
  id: string;
  corner: PencilCorner;
  phase: 'positioning' | 'hovering' | 'spiral' | 'stopping' | 'stopped' | 'failed';
  height: number | null;
  recordedHeight?: number;
  error?: string;
}

export const pencilSetupActive = (status: PencilSetupStatus | null | undefined) =>
  !!status && status.phase !== 'stopped' && status.phase !== 'failed';

export const PENCIL_CONTROL_TIMEOUT_MS = 1250;

function isCorner(value: unknown): value is PencilCorner {
  return pencilCorners.some(corner => corner === value);
}

export function validatePencilCommand(value: unknown): PencilCommand {
  const command = value as PencilCommand | undefined;
  if (command && typeof command.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(command.id)) {
    if (command.action === 'status') return command;
    if (command.action === 'stop' && (command.recordHeight === undefined || typeof command.recordHeight === 'boolean')) return command;
    if (command.action === 'start' && isCorner(command.corner)) return command;
    if (command.action === 'input' && isCorner(command.corner) && typeof command.down === 'boolean' &&
        Number.isSafeInteger(command.sequence) && command.sequence > 0 &&
        Number.isSafeInteger(command.raises) && command.raises >= 0) return command;
  }
  throw new PlotterError('invalid-plan', 'Invalid pencil setup command.');
}

export function pencilPaths(paper: PencilPaper, profile: MachineProfile, corner: PencilCorner) {
  const { width, height, margin } = paper;
  const bounds = profile.bounds;
  if (![width, height, margin].every(Number.isFinite) || width <= 0 || height <= 0 ||
      width > 1000 || height > 1000 || margin < 0)
    throw new PlotterError('invalid-plan', 'Pencil Setup needs valid paper dimensions and margins.');

  // Leave room for the rounded native endpoint as well as the paper margin.
  const inset = Math.max(3, margin + 0.5);
  const side = Math.min(10, (width - 2 * inset - 1) / 2, (height - 2 * inset - 1) / 2);
  if (side < 5) throw new PlotterError('invalid-plan', 'The paper margin leaves too little room for four pencil tests.');
  const swapped = profile.rotation === 90 || profile.rotation === 270;
  // Profiles without published travel dimensions use the configured paper.
  if (bounds && (width - inset > (swapped ? bounds.height : bounds.width) ||
                 height - inset > (swapped ? bounds.width : bounds.height)))
    throw new PlotterError('invalid-plan', 'The four paper corners must fit within the plotter’s travel.');

  function place(vertices: ReadonlyArray<readonly [number, number]>): Point[] {
    return vertices.map(([u, v]) => {
      const x = inset + u * side / 10, y = inset + v * side / 10;
      return { x: corner.endsWith('right') ? width - x : x, y: corner.startsWith('bottom') ? height - y : y };
    });
  }
  return {
    rectangle: place([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]),
    // The outward pass occupies the gaps between the inward turns.
    spiral: place([[0, 0], [10, 0], [10, 10], [0, 10], [0, 2], [8, 2], [8, 8],
      [2, 8], [2, 4], [6, 4], [6, 6], [4, 6], [4, 7], [7, 7], [7, 3],
      [1, 3], [1, 9], [9, 9], [9, 1], [0, 1], [0, 0]]),
  };
}

export function pencilHeightStep(height: number, up: number, down: number, raising: boolean): number {
  const target = raising ? up : down;
  const increment = Math.min(0.5, Math.abs(target - height));
  return increment === Math.abs(target - height) ? target :
    Number((height + Math.sign(target - height) * increment).toFixed(8));
}
