import {validateExtendedSettings} from './extended-settings';
import { penTimingSettings } from './pen-control';
import type { MotionPlan } from './motion-plan';
import type { PlotSettings, Point } from './model';
import type { PlotProgress } from './plotter-core';
import type { PlotSignal } from './plot-signals';
import type { PowerStatus } from './ebb-power';
import { pathOptimizationSettings } from './path-optimization';
import {validateRepeat,validatePreparedJob,validatePlan,digest,type PreparedJob,type Capabilities,type Checkpoint} from '@thierryc/plotter-core';
import {initialState} from './model';
import {motionPlanFromProgram} from './motion-plan';
import {coreOptions} from './core-settings';

import { validatePencilCommand, type PencilCommand, type PencilPaper, type PencilSetupStatus } from '@thierryc/plotter-core';

import type { PaperArea, PaperPositionCommand } from './paper-loading-position';

export const NETWORK_VERSION = 1;
export const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
export const DEFAULT_MAX_EVENTS = 100_000;
export const MAX_FRAME_BYTES = 64 * 1024;
export interface JobEnvelope { version: 1|2; requestId: string; plan: MotionPlan; prepared?:PreparedJob }
export type JobStatus = 'pending' | 'starting' | 'running' | 'pausing' | 'paused' | 'tool-change' | 'stopping' | 'returning' | 'finished' | 'stopped' | 'failed' | 'interrupted';
export interface JobRecord extends JobEnvelope { id: string; status: JobStatus; createdAt: string; startRequestId?: string; error?: string;checkpoint?:Checkpoint;copy?:number;remainingMs?:number }
export interface NetworkSnapshot {
  epoch: string; revision: number; timestamp: number; connected: boolean; connecting: boolean;
  firmware: string | null; jobId: string | null; status: JobStatus | 'idle';
  progress: PlotProgress; position: Point | null; positionTimestamp: number | null;
  origin: 'unset' | 'automatic' | 'explicit'; originProfile: PlotSettings['profile'] | null;
  motorsOn: boolean; canAdjustPen: boolean; error?: string;
  connectionPolicy?: 'manual' | 'auto'; connectionDesired?: boolean;
  signal?: PlotSignal | null;
  pencilSetup?: PencilSetupStatus | null;
  power?: PowerStatus; elapsedMs?: number;
  capabilities?:Capabilities|null;checkpoint?:Checkpoint;
}
export const CONTROL_ACTIONS = ['start', 'pause', 'resume', 'continue', 'stop', 'cancel', 'pen', 'set-origin', 'return-origin', 'engage', 'release', 'relax', 'invalidate-origin', 'diagnostics', 'check-power', 'connect-ebb', 'disconnect-ebb','home','clear-checkpoint','jog','pencil-setup'] as const;
export type ControlAction = typeof CONTROL_ACTIONS[number];
export interface ControlRequest { version: 1; requestId: string; action: ControlAction | 'claim' | 'release-control' | 'prepare-update' | 'cancel-update' | 'paper-loading-position'; jobId?: string; percent?: number; settings?: PlotSettings; profile?: PlotSettings['profile'];delta?:Point; pencil?: PencilCommand; paper?: PencilPaper; paperPosition?: PaperPositionCommand; paperArea?: PaperArea; keepMotors?: boolean }
export interface ControlResult { type: 'result'; requestId: string; ok: boolean; error?: string; value?: unknown }
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
export const terminalStatus = (status: string) => ['finished', 'stopped', 'failed', 'interrupted'].includes(status);
function requireValue(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function number(value: unknown, min: number, max: number) { return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max; }
function point(value: unknown): value is Point {
  return !!value && typeof value === 'object' && number((value as Point).x, -1_000_000, 1_000_000) && number((value as Point).y, -1_000_000, 1_000_000);
}
export function validateSettings(value: unknown): PlotSettings {
  requireValue(value && typeof value === 'object', 'Missing plot settings'); const s = value as PlotSettings;
  requireValue(['axidraw', 'nextdraw', 'xylodraw'].includes(s.profile), 'Unsupported machine profile');
  requireValue(s.machineRotation === undefined || [0, 90, 180, 270].includes(s.machineRotation), 'Invalid machine rotation');
  for (const key of ['speed', 'travelSpeed', 'drawAcceleration', 'travelAcceleration'] as const) requireValue(number(s[key], Number.MIN_VALUE, 100_000), `Invalid ${key}`);
  for (const key of ['penUp', 'penDown'] as const) requireValue(number(s[key], 0, 100), `Invalid ${key}`);
  for (const key of ['cornering', 'margin', 'maxPenDownMm'] as const) requireValue(number(s[key], 0, 1_000_000), `Invalid ${key}`);
  requireValue(typeof s.returnToOrigin === 'boolean' && typeof s.pauseOnToolChange === 'boolean', 'Invalid execution flags');
  requireValue(s.resolution===undefined||s.resolution===8||s.resolution===16,'Invalid resolution');
  requireValue(s.drawingMode===undefined||['profiled','constant'].includes(s.drawingMode),'Invalid drawing mode');
  requireValue(s.motionPreference===undefined||['auto','compatibility','scurve'].includes(s.motionPreference),'Invalid backend preference');
  requireValue(s.handling===undefined||['custom','technical','handwriting','sketching'].includes(s.handling),'Invalid handling');
  for(const key of ['drawingJerk','travelJerk'] as const)requireValue(s[key]===undefined||number(s[key],1,1e9),`Invalid ${key}`);
  requireValue(s.motionFirmware===undefined||/^\d+\.\d+\.\d+$/.test(s.motionFirmware),'Invalid firmware target');
  validateExtendedSettings(s);
  validateRepeat({copies:s.copies??1,intervalMs:s.repeatIntervalMs??0,requireContinue:s.repeatRequireContinue??false});
  requireValue(['preserve', 'nearest', 'reversible'].includes(s.reorderMode), 'Invalid path ordering'); pathOptimizationSettings(s); return {...s,...penTimingSettings(s)};
}
/** Network inputs are untrusted even on a trusted LAN. No arbitrary serial commands. */
export function validateJob(value: unknown, limits: { maxEvents?: number } = {}): JobEnvelope {
  requireValue(value && typeof value === 'object', 'Invalid job'); const job = value as JobEnvelope;
  requireValue([1,2].includes(job.version) && isId(job.requestId), 'Unsupported job version or request ID');
  if(job.version===2&&!job.plan){const prepared=validatePreparedJob(job.prepared),o=prepared.options;const settings:PlotSettings={...initialState.settings,profile:o.profile.id.startsWith('nextdraw-')?'nextdraw':o.profile.id.startsWith('axidraw')?'axidraw':o.profile.id as 'xylodraw',axidrawHardwareModel:o.profile.id==='axidraw-a3'?'v3-a3':'v3-a4',nextdrawModel:o.profile.id.split('-')[1] as PlotSettings['nextdrawModel'],nextdrawServo:o.profile.servoKind??'brushless',machineRotation:o.profile.rotation,resolution:o.profile.motorMode===1?16:8,motionPreference:o.backend==='t3'?'scurve':'compatibility',motionFirmware:o.firmware,motionStrategy:o.motionStrategy??'standard',workloadMode:o.workloadCheckpoints?'periodic':'continuous',workloadLimits:o.workloadCheckpoints,dynamicCurveAcceleration:o.dynamicCurveAcceleration,dynamicAnticipationMm:o.dynamicAnticipationMm,speed:o.speed,travelSpeed:o.travelSpeed,drawAcceleration:o.acceleration,travelAcceleration:o.travelAcceleration,cornering:o.cornering,maxPenDownMm:o.maxPenDownMm,returnToOrigin:o.returnToOrigin,drawingMode:o.drawingMode,handling:o.handling??'custom',curveToleranceMm:o.curveToleranceMm,drawingJerk:o.drawingJerk,travelJerk:o.travelJerk,penUp:o.pen.up,penDown:o.pen.down,penTimingModel:o.pen.timingModel,penRateRaise:o.pen.raiseRate,penRateLower:o.pen.lowerRate,penDelayUpMs:o.pen.upDelayMs,penDelayDownMs:o.pen.downDelayMs,servoTimeoutMs:o.pen.servoTimeoutMs??60000,penReloadWaitMs:o.pen.reloadWaitMs,synchronizedB3:o.pen.synchronizedB3??false,varyClosedStarts:prepared.repeat.varyClosedStarts??false,pathRandomSeed:prepared.repeat.seed??1,startAtMm:prepared.startAtMm??0,copies:prepared.repeat.copies,repeatIntervalMs:prepared.repeat.intervalMs,repeatRequireContinue:prepared.repeat.requireContinue};job.plan=motionPlanFromProgram(prepared.program,settings,prepared.paths,prepared.layers);}
  const p = job.plan; requireValue(p && typeof p === 'object', 'Missing plan'); requireValue(!!p.executable,'Legacy event-only plans must be prepared again from source geometry'); p.settings=validateSettings(p.settings);
  if(job.version===2){const prepared=validatePreparedJob(job.prepared);requireValue(!!p.executable&&digest(p.executable)===digest(prepared.program)&&digest(coreOptions(p.settings))===digest(prepared.options),'Preview/program identity mismatch');requireValue(prepared.repeat.copies===(p.settings.copies??1)&&prepared.repeat.intervalMs===(p.settings.repeatIntervalMs??0)&&prepared.repeat.requireContinue===(p.settings.repeatRequireContinue??false),'Repeat snapshot mismatch');}
  else {requireValue(p.settings.motionPreference!=='scurve'&&p.executable?.backend!=='t3','Version-1 jobs require the SM backend');if(p.executable)validatePlan(p.executable);}
  requireValue(Array.isArray(p.events) && p.events.length > 0 && p.events.length <= (limits.maxEvents ?? DEFAULT_MAX_EVENTS), 'Invalid event count');
  requireValue(Array.isArray(p.passes) && p.passes.length > 0 && p.passes.length <= p.events.length, 'Invalid pen passes');
  let duration = 0; let previous: Point | null = null; let penDown = false;
  for (const e of p.events) {
    requireValue(e && ['xy', 'pen', 'tool'].includes(e.kind), 'Invalid motion event');
    requireValue(point(e.from) && point(e.to), 'Invalid coordinates');
    requireValue(number(e.start, 0, 365 * 86400) && Math.abs(e.start - duration) < 1e-6, 'Discontinuous event time');
    requireValue(number(e.duration, 0, 86400) && number(e.initialSpeed, 0, 100_000) && number(e.acceleration, -100_000, 100_000), 'Invalid motion rates');
    requireValue(typeof e.penDown === 'boolean' && typeof e.tool === 'string' && e.tool.length <= 256, 'Invalid pen event');
    if (previous) requireValue(Math.hypot(e.from.x - previous.x, e.from.y - previous.y) < 1e-6, 'Discontinuous motion path');
    if (e.kind === 'xy') {
      requireValue(e.penDown === penDown, 'Motion pen state does not match pen commands');
      requireValue(e.duration > 0, 'Zero-duration motion');
      const length = Math.hypot(e.to.x - e.from.x, e.to.y - e.from.y);
      const distance = e.initialSpeed * e.duration + .5 * e.acceleration * e.duration ** 2;
      requireValue(e.initialSpeed + e.acceleration * e.duration >= -1e-6 && Math.abs(distance - length) < Math.max(1e-5, length * 1e-6), 'Inconsistent motion acceleration');
    } else {
      requireValue(Math.hypot(e.to.x - e.from.x, e.to.y - e.from.y) < 1e-6 && e.initialSpeed === 0 && e.acceleration === 0, 'Pen event moves axes');
      if (e.kind === 'pen') penDown = e.penDown;
      else requireValue(!penDown && !e.penDown && e.duration === 0 && Math.hypot(e.from.x, e.from.y) < 1e-6, 'Tool change requires pen up at origin');
    }
    duration += e.duration; previous = e.to;
  }
  requireValue(number(p.duration, 0, 365 * 86400) && Math.abs(p.duration - duration) < 1e-6, 'Invalid plan duration');
  // The planner's initial pen-up preparation precedes the first pass range.
  let end = p.events[0]?.kind === 'pen' && !p.events[0].penDown ? 1 : 0;
  for (const pass of p.passes) {
    requireValue(pass && typeof pass.tool === 'string' && pass.tool.length <= 256 && Number.isInteger(pass.startEvent) && Number.isInteger(pass.endEvent), 'Invalid pass');
    requireValue(pass.startEvent === end && pass.endEvent > pass.startEvent && pass.endEvent <= p.events.length, 'Invalid pass range');
    // The validated plan clock may come directly from integer milliseconds;
    // summing fractional event seconds can finish a few ulps below that endpoint.
    requireValue(number(pass.start, 0, p.duration) && number(pass.end, pass.start, p.duration), 'Invalid pass time'); end = pass.endEvent;
    const first = p.events[pass.startEvent]!, last = p.events[pass.endEvent - 1]!;
    requireValue(Math.abs(first.start - pass.start) < 1e-6 && Math.abs(last.start + last.duration - pass.end) < 1e-6, 'Pass time does not match events');
    requireValue(p.events.slice(pass.startEvent, pass.endEvent).every(e => e.tool === pass.tool), 'Pass tool does not match events');
    if (pass !== p.passes[0]) requireValue(first.kind === 'tool', 'Missing explicit pen change');
  }
  requireValue(end === p.events.length, 'Passes do not cover the job');
  if (p.pens !== undefined) requireValue(Array.isArray(p.pens) && p.pens.length <= p.passes.length + 1000 && p.pens.every(pen => pen && /^#[a-fA-F0-9]{6}$/.test(pen.color) && typeof pen.name === 'string' && pen.name.length <= 256 && Array.isArray(pen.sources) && pen.sources.length <= 1000 && pen.sources.every(source => typeof source === 'string' && source.length <= 256) && typeof pen.included === 'boolean'), 'Invalid pen metadata');
  return job;
}
export function validateControl(value: unknown, options: { allowUpdateReservation?: boolean; allowLocalSetup?: boolean } = {}): ControlRequest {
  requireValue(value && typeof value === 'object', 'Invalid control request'); const request = value as ControlRequest;
  requireValue(request.version === 1 && isId(request.requestId), 'Invalid control version or ID');
  requireValue([...CONTROL_ACTIONS, 'claim', 'release-control', ...(options.allowUpdateReservation ? ['prepare-update', 'cancel-update'] : []), ...(options.allowLocalSetup ? ['paper-loading-position'] : [])].includes(request.action), 'Unsupported control');
  if (request.action === 'paper-loading-position') {
    validateSettings(request.settings);
    const area = request.paperArea, command = request.paperPosition;
    requireValue(area && number(area.width, 1, 1000) && number(area.height, 1, 1000), 'Invalid paper area');
    requireValue(command && (command.action === 'read' ||
      command.action === 'jog' && point(command.delta) && Math.hypot(command.delta.x, command.delta.y) <= 25 ||
      command.action === 'move' && point(command.destination)), 'Invalid paper position command');
    if (command.action !== 'read') requireValue(command.confirmedPosition === undefined ||
      point(command.confirmedPosition), 'Invalid paper position confirmation');
  }
  if (request.action === 'pencil-setup' && validatePencilCommand(request.pencil).action === 'start') {
    validateSettings(request.settings);
    requireValue(request.paper && number(request.paper.width, 1, 1000) &&
      number(request.paper.height, 1, 1000) && number(request.paper.margin, 0, 1000), 'Invalid pencil setup paper');
  }
  if (request.action === 'start') {
    requireValue(isId(request.jobId), 'Invalid job ID');
    requireValue(request.keepMotors === undefined || options.allowLocalSetup && typeof request.keepMotors === 'boolean',
      'Only local setup can retain the origin after a drawing');
  }
  if (request.action === 'pen') requireValue(number(request.percent, 0, 100), 'Invalid pen height');
  if (request.action === 'pen' && request.settings !== undefined) validateSettings(request.settings);
  if (request.action === 'disconnect-ebb') validateSettings(request.settings);
  if (['return-origin', 'release', 'relax'].includes(request.action)) validateSettings(request.settings);
  if(request.action==='home'){if(request.settings)validateSettings(request.settings);else requireValue(isId(request.jobId),'Home requires settings or a prepared job ID');}
  if (request.action==='set-origin'&&request.settings)validateSettings(request.settings);
  if(request.action==='jog'){requireValue(point(request.delta)&&Math.abs(request.delta.x)<=10&&Math.abs(request.delta.y)<=10,'Invalid jog');validateSettings(request.settings);}
  if (request.action === 'set-origin') requireValue(['axidraw', 'nextdraw', 'xylodraw'].includes(request.profile!), 'Invalid machine profile');
  return request;
}
