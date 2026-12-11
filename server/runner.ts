import {dispatchCompletion,type CompletionEvent} from '@thierryc/plotter-core/client';
import { createServer, type Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, chmod, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { PlotterCore } from '../src/plotter-core';
import { isId, validateControl, validateJob, terminalStatus, type ControlRequest, type ControlResult, type NetworkSnapshot, type JobStatus } from '../src/network-protocol';
import { JobStore } from './jobs';
import { LatestChannel, readFrames } from './ipc';

export interface RunnerOptions { directory: string; socketDirectory: string; core: PlotterCore; maxEvents?: number; connectionPolicy?: 'manual' | 'auto';onCompletion?:(event:CompletionEvent)=>Promise<void> }
export async function startRunner(options: RunnerOptions) {
  const { core } = options, store = new JobStore(options.directory, options.maxEvents);
  await mkdir(options.socketDirectory, { recursive: true, mode: 0o700 });
  // A second runner must not unlink a live socket and acquire the same hardware.
  const { connect } = await import('node:net');
  const controlPath = join(options.socketDirectory, 'control.sock'), telemetryPath = join(options.socketDirectory, 'telemetry.sock');
  const existing = await new Promise<boolean>(resolve => { const socket = connect(controlPath); socket.once('connect', () => { socket.destroy(); resolve(true); }); socket.once('error', () => resolve(false)); });
  if (existing) throw new Error('Another runner owns the control socket');
  const interrupted = await store.recoverInterrupted();
  let recoveryRequired = interrupted > 0;
  const epoch = randomUUID();
  await unlink(controlPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await unlink(telemetryPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
  let jobId: string | null = null, status: NetworkSnapshot['status'] = 'idle', error: string | undefined;
  let position: NetworkSnapshot['position'] = null, positionTimestamp: number | null = null, revision = 0;
  let updateReserved = false;
  let starting = false, task: Promise<void> | null = null, closed = false, manualBusy = false;
  let preparation: Promise<void> | null = null;
  let manualCompletion: Promise<void> | null = null;
  const connectionPolicy = options.connectionPolicy ?? 'manual';
  let connectionDesired = connectionPolicy === 'auto', connecting: Promise<void> | null = null;
  const controls = new Set<Socket>(), channels = new Map<Socket, LatestChannel>();
  let persistence = Promise.resolve();
  const persist = () => {
    if (!jobId || status === 'idle') return;
    const id = jobId, fields = { status: status as JobStatus, ...(error ? { error } : {}),copy:core.progress.copy,remainingMs:core.progress.remainingMs,...(core.completedCheckpoint?{checkpoint:core.completedCheckpoint}:{}) };
    persistence = persistence.then(() => store.update(id, fields)).then(() => undefined).catch(reason => { error = `Could not persist job state: ${String(reason)}`; });
  };
  const snapshot = (): NetworkSnapshot => ({ epoch, revision: ++revision, timestamp: Date.now(), connected: core.connected, connecting: core.connecting, firmware: core.firmwareLabel,
    jobId, status, progress: core.progress, signal: core.executionSignal, pencilSetup: core.pencilSetup, power: core.powerStatus, elapsedMs: core.elapsedMs, capabilities:core.motionCapabilities,checkpoint:core.completedCheckpoint,position, positionTimestamp, origin: core.originStatus,
    originProfile: core.hasOrigin('axidraw') ? 'axidraw' : core.hasOrigin('xylodraw') ? 'xylodraw' : core.hasOrigin('nextdraw')?'nextdraw':null, motorsOn: core.motorsOn, canAdjustPen: core.canAdjustPen, connectionPolicy, connectionDesired, ...(error ? { error: error.slice(0, 4096) } : {}) });
  const publish = () => { const current = snapshot(); for (const channel of channels.values()) channel.publish(current); };
  core.onProgress = progress => {
    const next = progress.state === 'plotting' ? 'running' : progress.state === 'cancelled' ? 'failed' : progress.state;
    if (next !== 'idle' && next !== status) { status = next; publish(); persist(); }
  };
  core.onPosition = observed => { position = observed; positionTimestamp = Date.now(); };
  // XY signals are coalesced by the existing telemetry timer. Publishing
  // every short block here would put JSON/socket work in the motion feeder.
  core.onSignal = signal => { if (signal.kind !== 'xy' && signal.phase === 'settled') publish(); };
  core.onConnectionChange = publish;
  const connectDevice = async () => {
    if (connecting) return connecting;
    if (updateReserved || closed || !connectionDesired || core.connected || core.active || starting || manualBusy) return;
    connecting = core.connect().then(() => { error = undefined; }, reason => { error = (reason as Error).message; throw reason; }).finally(() => { connecting = null; publish(); });
    return connecting;
  };
  const results = new Map<string, { fingerprint: string; promise: Promise<ControlResult> }>();
  async function execute(request: ControlRequest & { clientRequestId?: string }): Promise<unknown> {
    if (closed) throw new Error('Runner is shutting down');
    if (request.action === 'cancel-update') { updateReserved = false; return { ready: true }; }
    if (request.action === 'prepare-update') {
      if (starting || task || core.active || manualBusy || connecting) throw new Error('Wait until all plotter work has settled before updating');
      updateReserved = true;
      return { ready: true };
    }
    if (updateReserved && request.action !== 'disconnect-ebb') throw new Error('Plotter is reserved for an application update');
    if (request.action === 'pencil-setup') {
      if (request.pencil!.action === 'start' && (starting || task || manualBusy || connecting || recoveryRequired))
        throw new Error('Wait until the plotter is idle and the origin is ready.');
      const result = await core.controlPencilSetup(request.pencil!, request.paper, request.settings);
      publish();
      return result;
    }
    if (request.action === 'start') {
      if (request.jobId === jobId) return { jobId, status, duplicate: true };
      if (updateReserved || starting || task || core.active || manualBusy || connecting) throw new Error('Plotter is busy');
      const record = await store.get(request.jobId!);
      // Started jobs are immutable execution identities, including terminal jobs.
      if (record.startRequestId) return { jobId: record.id, status: record.status, duplicate: true };
      if (updateReserved || starting || task || core.active || manualBusy || connecting) throw new Error('Plotter is busy');
      if (!core.connected) throw new Error('EBB is not connected');
      if (recoveryRequired) throw new Error('Interrupted execution: explicitly establish origin before starting a new job');
      starting = true;
      let prepared!: () => void; preparation = new Promise<void>(resolve => { prepared = resolve; });
      try {
        validateJob(record, { maxEvents: options.maxEvents });
        if(record.prepared&&record.prepared.target.firmware!==core.firmwareLabel)throw new Error('Connected firmware differs from the prepared target; prepare again.');
        await persistence;
        await store.update(record.id, { status: 'starting', startRequestId: request.clientRequestId ?? request.requestId });
        if (closed) { await store.update(record.id, { status: 'interrupted' }); throw new Error('Runner shut down during preparation'); }
        jobId = record.id; status = 'starting'; error = undefined; position = null; positionTimestamp = null; publish();
        task = core.plot(record.plan, { keepMotors: request.keepMotors }).catch(reason => {
          status = core.connected ? 'failed' : 'interrupted';
          if (status === 'interrupted') recoveryRequired = true;
          error = (reason as Error).message; publish(); persist();
        }).finally(() => {if(options.onCompletion)dispatchCompletion({version:1,jobDigest:record.prepared?.digest??record.id,state:status,elapsedMs:core.elapsedMs,virtual:false},options.onCompletion); task = null; starting = false; publish(); });
        return { jobId };
      } catch (reason) { starting = false; throw reason; }
      finally { prepared(); preparation = null; }
    }
    if (request.action === 'pause') {
      if (!task || terminalStatus(status) || status === 'stopping' || status === 'returning') throw new Error('No pausable job');
      core.pause(); if (!['paused', 'tool-change'].includes(status)) status = 'pausing'; publish(); return;
    }
    if (request.action === 'resume' || request.action === 'continue') {
      if (!task || !['paused', 'tool-change'].includes(status)) throw new Error('Wait until the plotter is paused');
      core.resume(); return;
    }
    if (request.action === 'stop') {
      if (!task) throw new Error('No active job'); core.stop(); status = 'stopping'; publish(); return;
    }
    if (request.action === 'cancel') {
      if (!task) throw new Error('No active job'); core.cancel(); status = 'stopping'; error = 'Execution was cancelled; origin is uncertain'; publish(); return;
    }
    if (request.action === 'connect-ebb') {
      if (starting || task || core.active || manualBusy || connecting) throw new Error('Wait until the plotter is idle before connecting');
      connectionDesired = true; await connectDevice(); publish(); return;
    }
    if (starting && !task || manualBusy) throw new Error('Plotter is busy preparing or handling a manual command');
    manualBusy = true;
    let settled!: () => void; manualCompletion = new Promise<void>(resolve => { settled = resolve; });
    try {
    if (request.action === 'disconnect-ebb') {
      if (starting || task || core.active || connecting) throw new Error('Wait until the job has stopped before releasing server USB');
      if (core.connected) {
        core.configurePen(request.settings!);
        await core.disengageMotors(request.settings!.penUp);
        await core.disconnect();
      }
      connectionDesired = false; error = undefined;
    }
    else if (request.action === 'pen') {
      // An active plan owns its calibration, including settled pen-change waits.
      if (!core.active && request.settings) core.configurePen(request.settings);
      await core.setPen(request.percent!, true);
    }
    else if (request.action === 'paper-loading-position') {
      if (recoveryRequired) throw new Error('Set the drawing origin before moving the carriage.');
      return await core.paperLoadingPosition(request.paperPosition!, request.paperArea!, request.settings!);
    }
    else if(request.action==='jog')await core.jog(request.delta!,request.settings!);
    else if(request.action==='clear-checkpoint'){core.clearCheckpoint();if(jobId)await store.update(jobId,{checkpoint:undefined});}
    else if(request.action==='home'){let settings=request.settings;if(request.jobId){const record=await store.get(request.jobId);validateJob(record,{maxEvents:options.maxEvents});if(record.prepared?.target.firmware!==core.firmwareLabel)throw new Error('Homing job target differs from connected firmware');settings=record.plan.settings;}core.configurePen(settings!);await core.home();recoveryRequired=false;}
    else if (request.action === 'set-origin') {if(request.settings)core.configurePen(request.settings); await core.setOrigin(request.profile!); recoveryRequired = false; }
    else if (request.action === 'return-origin') await core.returnToOrigin(request.settings!);
    else if (request.action === 'check-power') await core.checkPowerSupply();
    else if (request.action === 'engage') await core.engageMotors();
    else if (request.action === 'release') await core.disengageMotors(request.settings!.penUp);
    else if (request.action === 'relax') { core.configurePen(request.settings!); await core.relax(); recoveryRequired = true; }
    else if (request.action === 'invalidate-origin') core.invalidateOrigin();
    else if (request.action === 'diagnostics') {
      if (core.active || starting) throw new Error('Download diagnostics after plotting has stopped');
      const trace = core.diagnosticJobTrace;
      const diagnostics = { entries: core.diagnosticTrace, penTransitions: core.diagnosticPenTrace, job: trace };
      if (jobId && trace) {
        // Export the complete retained journal via HTTP. Plans and signals
        // must never be truncated to fit the 64 KiB control frame.
        await store.saveDiagnostics(jobId, diagnostics);
        return { download: `/api/v1/jobs/${jobId}/diagnostics` };
      }
      return { entries: diagnostics.entries.slice(-20), penTransitions: diagnostics.penTransitions.slice(-20), job: null };
    } else throw new Error('Unsupported runner command');
    publish();
    } finally { manualBusy = false; settled(); manualCompletion = null; publish(); }
  }
  const controlServer = createServer(socket => {
    if (controls.size >= 4) { socket.destroy(); return; } controls.add(socket);
    let pending = 0;
    socket.on('error', () => undefined); socket.on('close', () => controls.delete(socket));
    readFrames(socket, raw => {
      if (++pending > 16) { socket.destroy(); return; }
      void (async () => {
        let requestId = '';
        try {
          if (raw && typeof raw === 'object' && isId((raw as { requestId?: unknown }).requestId)) requestId = (raw as { requestId: string }).requestId;
          const request = validateControl(raw, { allowUpdateReservation: true, allowLocalSetup: true }) as ControlRequest & { clientRequestId?: string };
          const id = request.clientRequestId ?? requestId;
          const fingerprint = JSON.stringify({ ...request, requestId: undefined, clientRequestId: undefined });
          let entry = results.get(id);
          if (entry && entry.fingerprint !== fingerprint) throw new Error('Control request ID reused for different command');
          if (!entry) {
            const promise = execute(request).then(value => ({ type: 'result' as const, requestId, ok: true, value }), reason => ({ type: 'result' as const, requestId, ok: false, error: (reason as Error).message }));
            entry = { fingerprint, promise }; results.set(id, entry);
            if (results.size > 256) results.delete(results.keys().next().value!);
          }
          const result = { ...await entry.promise, requestId };
          let message = JSON.stringify(result) + '\n';
          if (Buffer.byteLength(message) > 65536) message = JSON.stringify({ type: 'result', requestId, ok: false, error: 'Result exceeds control frame limit' }) + '\n';
          if (!socket.destroyed && socket.writableLength < 65536) socket.write(message); else socket.destroy();
        } catch (reason) { if (!socket.destroyed) socket.write(JSON.stringify({ type: 'result', requestId, ok: false, error: (reason as Error).message }) + '\n'); }
        finally { pending--; }
      })();
    });
  });
  const telemetryServer = createServer(socket => {
    if (channels.size >= 4) { socket.destroy(); return; }
    const channel = new LatestChannel(socket); channels.set(socket, channel);
    socket.on('error', () => undefined); socket.on('close', () => channels.delete(socket)); channel.publish(snapshot());
  });
  await Promise.all([new Promise<void>((resolve, reject) => { controlServer.once('error', reject); controlServer.listen(controlPath, resolve); }), new Promise<void>((resolve, reject) => { telemetryServer.once('error', reject); telemetryServer.listen(telemetryPath, resolve); })]);
  await chmod(controlPath, 0o600); await chmod(telemetryPath, 0o600);
  await connectDevice().catch(() => undefined);
  const persistenceTimer=setInterval(()=>{if(task)persist();},1000);
  const telemetryTimer = setInterval(publish, 200), deviceTimer = setInterval(() => { void connectDevice().catch(() => undefined); }, 5000);
  return { snapshot, async close() {
    closed = true; clearInterval(persistenceTimer); clearInterval(telemetryTimer); clearInterval(deviceTimer);
    await preparation;
    await connecting?.catch(() => undefined);
    if (task) { core.cancel(); await task; }
    await core.finishPencilSetup();
    await manualCompletion;
    await persistence;
    for (const socket of controls) socket.destroy(); for (const socket of channels.keys()) socket.destroy();
    await Promise.all([new Promise<void>(resolve => controlServer.close(() => resolve())), new Promise<void>(resolve => telemetryServer.close(() => resolve()))]);
    if (core.connected) await core.disconnect(); await unlink(controlPath).catch(() => undefined); await unlink(telemetryPath).catch(() => undefined);
  } };
}
