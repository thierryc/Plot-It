import { expect, it } from 'vitest';
import { defaultPen, machineProfile, nativeEqual, pencilCorners, pencilPaths, PlotterSession, toNative, type NativePoint, type PlotOptions } from './index.js';
import { VirtualClock, VirtualEbb } from './virtual/index.js';

const paper = { width: 120, height: 150, margin: 5 };
const corner = 'top-left';
const id = 'pencil-test';
const profile = machineProfile('axidraw', 0, 8);
const pen = { ...defaultPen, up: 60, down: 48 };
const options: PlotOptions = {
  profile, pen, speed: 35, travelSpeed: 60, acceleration: 200, travelAcceleration: 300,
  cornering: 0, maxPenDownMm: 0, returnToOrigin: false, drawingMode: 'profiled', backend: 'sm',
};

it.each([0, 90, 180, 270] as const)('mirrors a closed, right-angle test into all paper corners at rotation %i', rotation => {
  for (const selected of pencilCorners) {
    const { rectangle, spiral } = pencilPaths(paper, machineProfile('axidraw', rotation), selected);
    expect(spiral[0]).toEqual(rectangle[0]);
    expect(spiral.at(-1)).toEqual(spiral[0]);
    for (let i = 1; i < spiral.length; i++) {
      const a = spiral[i - 1]!, b = spiral[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
      expect(selected.endsWith('right') ? b.x > paper.width / 2 : b.x < paper.width / 2).toBe(true);
      expect(selected.startsWith('bottom') ? b.y > paper.height / 2 : b.y < paper.height / 2).toBe(true);
    }
  }
  expect(() => pencilPaths({ ...paper, width: 500 }, profile, corner)).toThrow(/travel/);
});

it('settles live heights, holds on release while moving, nudges Up and stops raised', async () => {
  const clock = new VirtualClock(), board = new VirtualEbb(clock);
  const session = new PlotterSession(board.createTransport(), clock, profile);
  await session.connect();
  await session.setOrigin();
  let sequence = 0, down = false, raises = 0;
  let releaseHeight: number | null = null, releaseAt = 0, releasedMotion = 0, raised = false;
  let phase = '';
  const input = () => session.controlPencilSetup({ action: 'input', id, corner, down, raises, sequence: ++sequence });
  const tick = () => { void input(); clock.schedule(200, tick); };
  clock.schedule(200, tick);
  session.subscribe(event => {
    if (session.pencilSetup?.phase === 'hovering' && phase === '') {
      expect(board.penUp).toBe(true);
      phase = 'hover';
      down = true;
      void input();
    }
    const height = session.pencilSetup?.height;
    if (event.kind === 'pencil-setup' && phase === 'hover' && height != null && height <= 58.5) {
      releaseHeight = height;
      releaseAt = clock.now();
      phase = 'released';
      // An out-of-order heartbeat from before the release must not lower again.
      down = false;
      void input();
      void session.controlPencilSetup({ action: 'input', id, corner, down: true, raises, sequence: sequence - 1 });
    }
    if (phase === 'released' && event.phase === 'acknowledged' && event.command?.startsWith('SM,')) {
      expect(height).toBe(releaseHeight);
      releasedMotion++;
      if (clock.now() - releaseAt > 500) {
        raises++;
        phase = 'raising';
        void input();
      }
    }
    if (phase === 'raising' && event.kind === 'pencil-setup' && height === releaseHeight! + .5) {
      raised = true;
      phase = 'done';
      void session.controlPencilSetup({ action: 'stop', id, recordHeight: true });
    }
  });
  const terminal = new Promise<void>(resolve => {
    session.subscribe(() => { if (['stopped', 'failed'].includes(session.pencilSetup?.phase ?? '')) resolve(); });
  });
  await session.controlPencilSetup({ action: 'start', id, corner }, paper, options);
  // Bound the synthetic test even if a regression skips a transition.
  clock.schedule(12000, () => void session.controlPencilSetup({ action: 'stop', id }));
  await terminal;
  expect(releaseHeight).toBe(58.5);
  expect(releasedMotion).toBeGreaterThan(0);
  expect(raised).toBe(true);
  expect(session.pencilSetup).toMatchObject({ phase: 'stopped', height: 60, recordedHeight: 59 });
  expect(board.penUp).toBe(true);
  expect(session.origin.source).toBe('explicit');

  const beforeReturn = board.trace.length;
  await session.returnToOrigin(options);
  expect(board.position).toEqual({ m1: 0, m2: 0 });
  expect(board.trace.slice(beforeReturn).filter(event => event.command.startsWith('SM,') && event.phase === 'started')
    .every(event => event.penUp)).toBe(true);
});

it('stops and lifts when the controlling surface disappears', async () => {
  const clock = new VirtualClock(), board = new VirtualEbb(clock, { firmware: '3.1.7' });
  const session = new PlotterSession(board.createTransport(), clock, profile);
  await session.connect();
  await session.setOrigin();
  const terminal = new Promise<void>(resolve => {
    session.subscribe(() => { if (['stopped', 'failed'].includes(session.pencilSetup?.phase ?? '')) resolve(); });
  });
  await session.controlPencilSetup({ action: 'start', id, corner: 'bottom-right' }, paper, options);
  await terminal;
  expect(session.pencilSetup).toMatchObject({ phase: 'stopped', height: pen.up, error: expect.stringMatching(/lost its controls/) });
  expect(board.penUp).toBe(true);
  expect(board.queued).toBe(0);
  expect(session.pencilSetup?.recordedHeight).toBeUndefined();
});

it.each([false, true])('checks the spiral start before lowering after a late Down press (position mismatch=%s)', async mismatch => {
  const clock = new VirtualClock();
  const start = toNative(pencilPaths(paper, profile, corner).spiral[0]!, profile);
  let sequence = 0, hoverLapComplete = false, corrupt = mismatch;
  let pressedAt: NativePoint | undefined;
  const downWrites: Array<{ position: NativePoint; queued: number }> = [];
  const board = new VirtualEbb(clock, { onCommand(command, device) {
    if (hoverLapComplete && !pressedAt && command.startsWith('SM,') && !nativeEqual(device.position, start)) {
      pressedAt = { ...device.position };
      void input();
    }
    if (command === 'QS' && corrupt && session.pencilSetup?.phase === 'spiral') {
      device.position.m1++;
      corrupt = false;
    }
    if (command.startsWith('SP,0,')) downWrites.push({ position: { ...device.position }, queued: device.queued });
  } });
  const session = new PlotterSession(board.createTransport(), clock, profile);
  const input = () => session.controlPencilSetup({ action: 'input', id, corner, down: !!pressedAt, raises: 0, sequence: ++sequence });
  const tick = () => { void input(); clock.schedule(200, tick); };
  await session.connect();
  await session.setOrigin();
  clock.schedule(200, tick);
  const terminal = new Promise<void>(resolve => {
    session.subscribe(event => {
      const status = session.pencilSetup;
      if (event.kind === 'position' && status?.phase === 'hovering') hoverLapComplete = true;
      if (status?.phase === 'stopped' || status?.phase === 'failed') resolve();
      if (status?.phase === 'spiral' && status.height !== null && status.height < pen.up)
        void session.controlPencilSetup({ action: 'stop', id });
    });
  });
  await session.controlPencilSetup({ action: 'start', id, corner }, paper, options);
  clock.schedule(12000, () => void session.controlPencilSetup({ action: 'stop', id }));
  await terminal;
  expect(pressedAt).toBeDefined();
  expect(board.penUp).toBe(true);
  if (mismatch) {
    expect(session.pencilSetup).toMatchObject({ phase: 'failed', error: expect.stringMatching(/compiled endpoint/) });
    expect(downWrites).toEqual([]);
  } else {
    expect(session.pencilSetup?.phase).toBe('stopped');
    expect(downWrites).toEqual([{ position: start, queued: 0 }]);
  }
  await session.disconnect();
});
