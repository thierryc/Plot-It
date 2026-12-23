import { expect, it } from 'vitest';
import { EbbProtocol, compileJob, defaultPen, machineProfile, motorCommand, PlotterSession } from './index.js';
import { VirtualClock, VirtualEbb } from './virtual/index.js';

const loops = Array.from({length: 721}, (_,n) => {
  const t = n * Math.PI / 360;
  return {x: 100 + 49 * Math.cos(t) + 6 * Math.cos(13*t), y: 100 + 49 * Math.sin(t) + 6 * Math.sin(13*t)};
});

function fixture(web = true, future = false, firmware: '3.1.7'|'3.1.6' = '3.1.7', size = 1) {
  const profile = machineProfile('xylodraw',90,8);
  const plan = compileJob([{tool:'pencil',points:loops}], {
    profile, firmware, speed:80,travelSpeed:135,acceleration:200,travelAcceleration:400,
    maxPenDownMm:0,returnToOrigin:true,cornering:.127,pen:defaultPen,drawingMode:'profiled',backend:'sm'
  });
  const clock = new VirtualClock();
  const board = new VirtualEbb(clock,{firmware,futureReplies:future,fifoCapacity:size,fragmentBytes:1,replyDelayMs:1});
  const port = board.createTransport();
  const hook = {after:(_cmd:string)=>{}};
  const session = new PlotterSession({...port,write:async bytes=>{
    const cmd=String.fromCharCode(...bytes).trim();
    await port.write(bytes);
    hook.after(cmd);
  }},clock,profile,web?'web-serial':undefined);
  return {session,board,plan,clock,hook};
}

async function interrupted(during: number, web: boolean, future=false) {
  const {session,board,plan,clock,hook}=fixture(web,future);
  const before=JSON.stringify(plan);
  let drawing=0;
  hook.after=cmd=>{
    if(!board.penUp && cmd.startsWith('SM,') && ++drawing===during) clock.advance(54.37);
  };
  await session.connect();
  await session.setOrigin();
  expect(await session.run(plan)).toBe('finished');
  expect(JSON.stringify(plan)).toBe(before);
  expect(board.commands.filter(c=>c.startsWith('SM,'))).toEqual(plan.records.flatMap(r=>r.kind==='motor'?[motorCommand(r)]:[]));
  expect(board.position).toEqual({m1:0,m2:0});
  expect(board.penUp).toBe(true);
  expect(board.queued).toBe(0);
  expect(board.motorsOn).toBe(false);
  expect(board.droppedTraceEntries).toBe(0);
  let slots=1, biggest=1;
  for (const cmd of board.commands) {
    if (cmd.startsWith('CU,4,')) { slots=Number(cmd.split(',')[2]); biggest=Math.max(slots,biggest); }
    if (cmd.startsWith('SP,')) expect(slots).toBe(1);
  }
  if(web)expect(biggest).toBeGreaterThan(1);
  else expect(biggest).toBe(1);
  let end=0,idle=0;
  for (const e of board.trace) {
    if (e.penUp || !e.command.startsWith('SM,'))continue;
    if(e.phase==='started' && end)idle+=e.timeMs-end;
    if(e.phase==='completed')end=e.timeMs;
  }
  await session.disconnect();
  return idle;
}

it.each([false,true])('keeps exact motion and bridges a delayed browser acknowledgement (future %s)',async future=>{
  const basic=await interrupted(0,false,future), buffered=await interrupted(0,true,future);
  for (const n of [150,350,620]) {
    const previous=(await interrupted(n,false,future))-basic;
    const current=(await interrupted(n,true,future))-buffered;
    console.log({future,n,previous,current});
    expect(previous).toBeGreaterThan(5);
    expect(current).toBeLessThan(1e-6);
  }
},30000);

it('leaves other firmware alone',async()=>{
  const {session,board,plan}=fixture(true,false,'3.1.6');
  await session.connect();
  expect(await session.run(plan)).toBe('finished');
  expect(board.commands.some(c=>c.startsWith('QU,')||c.startsWith('CU,4,'))).toBe(false);
});
it('returns to the incoming queue size after a controlled stop',async()=>{
  const {session,board,plan,hook}=fixture(true,true,'3.1.7',4);
  let fired=false;
  await session.connect();
  hook.after=cmd=>{if(!fired && cmd.startsWith('CU,4,')&&cmd!=='CU,4,1'){fired=true;session.stop();}};
  expect(await session.run(plan)).toBe('stopped');
  expect(fired).toBe(true);
  expect(board.commands.filter(c=>c.startsWith('CU,4,')).at(-1)).toBe('CU,4,4');
  expect(board.penUp).toBe(true);
  expect(board.motorsOn).toBe(false);
});
it('cancels during a stroke without sending motion after the emergency stop',async()=>{
  const {session,board,plan,hook}=fixture();
  await session.connect();
  let count=0;
  hook.after=cmd=>{if(!board.penUp&&cmd.startsWith('SM,')&&++count===60)session.cancel();};
  expect(await session.run(plan)).toBe('cancelled');
  const es=board.commands.indexOf('ES,1');
  expect(es).toBeGreaterThan(0);
  expect(board.commands.slice(es).some(c=>c.startsWith('SM,'))).toBe(false);
  expect(board.penUp).toBe(true);
  expect(board.motorsOn).toBe(false);
  expect(session.origin.recoveryRequired).toBe(true);
});

it('rejects the wrong readback before the first buffered step and recovers safely',async()=>{
  const {session,board,plan,hook}=fixture(true,true);
  await session.connect();
  let changed=false;
  hook.after=cmd=>{
    if(!changed&&cmd.startsWith('CU,4,')&&cmd!=='CU,4,1'){
      changed=true;
      // Simulate a controller silently ignoring the write.
      Object.assign(board,{capacity:1});
    }
  };
  await expect(session.run(plan)).rejects.toThrow(/verify controller/);
  expect(changed).toBe(true);
  expect(board.trace.some(e=>!e.penUp && e.command.startsWith('SM,'))).toBe(false);
  expect(session.origin.recoveryRequired).toBe(true);
  expect(board.motorsOn).toBe(false);
  expect(board.penUp).toBe(true);
});

it('detects a power interruption during continuous buffered motion',async()=>{
  const {session,board,plan,hook}=fixture();
  await session.connect();
  let count=0;
  hook.after=cmd=>{if(!board.penUp&&cmd.startsWith('SM,')&&++count===75)board.losePower();};
  await expect(session.run(plan)).rejects.toThrow();
  expect(session.origin.recoveryRequired).toBe(true);
  expect(board.motorsOn).toBe(false);
  expect(board.queued).toBe(0);
});

it('preserves pause boundaries and waits for an explicit resume',async()=>{
  const {session,board,plan,hook}=fixture();
  await session.connect();
  let waiting=false,count=0,depth=1;
  hook.after=cmd=>{
    if(cmd.startsWith('CU,4,'))depth=Number(cmd.split(',')[2]);
    if(!board.penUp&&cmd.startsWith('SM,')&&++count===45)session.pause();
  };
  let state:unknown;
  session.subscribe(event=>{
    if(event.kind==='state'&&event.state==='paused'){
      waiting=true;
      state=[depth,board.queued,board.penUp];
      session.resume();
    }
  });
  expect(await session.run(plan)).toBe('finished');
  expect(waiting).toBe(true);
  expect(state).toEqual([1,0,true]);
});

it('consumes a prefixed legacy queue terminator without treating it as the next acknowledgement',async()=>{
  const replies=['390,300\r\nOK\r\n','QU,','32\r\nOK\r\n','!rejected\r\n'];
  const protocol=new EbbProtocol({
    read:async()=>replies.length ? new TextEncoder().encode(replies.shift()) : null,
    write:async()=>{},close:async()=>{}
  },new VirtualClock());
  await protocol.request('QC');
  expect(await protocol.request('QU,2')).toBe('QU,32');
  await expect(protocol.request('CU,4,16')).rejects.toThrow(/rejected/);
});
