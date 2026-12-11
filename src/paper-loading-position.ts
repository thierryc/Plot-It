import type { MachineProfile, Point } from '@thierryc/plotter-core';

export const PAPER_LOADING_MOVE_TIMEOUT_MS = 1_500_000;

export interface PaperArea { width: number; height: number }
export type PaperPositionCommand =
  | { action: 'read' }
  | { action: 'jog'; delta: Point; confirmedPosition?: Point }
  | { action: 'move'; destination: Point; confirmedPosition?: Point };
export type PaperPositionResult = { position: Point } | { confirmation: Point };

export function paperLoadingLimits(profile: MachineProfile, paper: PaperArea): Point {
  if (!profile.bounds) return { x: paper.width, y: paper.height };
  const swapped = profile.rotation === 90 || profile.rotation === 270;
  return { x: swapped ? profile.bounds.height : profile.bounds.width,
    y: swapped ? profile.bounds.width : profile.bounds.height };
}

export function validPaperPosition(position: Point, limits: Point, tolerance = 0): boolean {
  return [position.x, position.y].every(Number.isFinite) &&
    Math.abs(position.x) <= limits.x + tolerance && Math.abs(position.y) <= limits.y + tolerance;
}

export function paperPositionRequiresConfirmation(position: Point, confirmed?: Point): boolean {
  if (confirmed) return position.x !== confirmed.x || position.y !== confirmed.y;
  return position.x < 0 || position.y < 0;
}
