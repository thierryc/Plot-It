// Browser-only pacing for long XyloDraw strokes. The program and all of its
// record boundaries remain intact. Public V1 callers use the default session.
import type { ExecutablePlan } from './types.js';
import { PlotterError } from './types.js';
import type { Feeder } from './feeder.js';

/** EBB 3.1.7 can reuse a slot's old step data during a servo command.
 * Only grow a window we can populate entirely with actual movement. Use
 * single-slot mode for every pen operation, including pause and recovery.
 */
export class WebSerialBuffer {
  private saved?: number;
  private current?: number;
  private maximum = 1;

  constructor(private device: Feeder) {}

  private async query(index: 2 | 3): Promise<number> {
    const response = await this.device.protocol.request('QU,' + index);
    const slots = Number(response.split(',').pop());
    if (!Number.isSafeInteger(slots) || slots < 1 || slots > 32)
      throw new PlotterError('protocol', 'Invalid controller buffer size.');
    return slots;
  }

  private async use(slots: number) {
    if (this.current === slots) return;
    this.current = undefined;
    await this.device.protocol.request('CU,4,' + slots);
    if (await this.query(3) !== slots)
      throw new PlotterError('protocol', 'Could not verify controller buffer size.');
    this.current = slots;
  }

  async initialize() {
    this.maximum = await this.query(2);
    const original = await this.query(3);
    if (original > this.maximum) throw new PlotterError('protocol', 'Inconsistent controller buffer sizes.');
    this.saved = this.current = original;
    await this.single();
  }

  // Called only after idle and the native position have been checked.
  async beginStroke(plan: ExecutablePlan, index: number) {
    let count = 0, ms = 0;
    for (const move of plan.records.slice(index, index + this.maximum)) {
      if (move.kind !== 'motor' || !move.penDown || move.native || (count && move.restBefore)) break;
      if (move.fromSteps.m1 === move.toSteps.m1 && move.fromSteps.m2 === move.toSteps.m2) break;
      if (ms + move.durationMs > 300) break;
      count++;
      ms += move.durationMs;
    }
    // Don't pay for a round trip on dots, short marks or isolated slow moves.
    if (count >= 8) await this.use(count);
  }

  async single() {
    if (this.saved === undefined) throw new PlotterError('protocol','Cannot confirm the original queue.');
    await this.use(1);
  }

  async finish() {
    if (this.saved !== undefined) await this.use(this.saved);
  }
}
