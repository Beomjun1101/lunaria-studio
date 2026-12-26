import test from 'node:test';
import assert from 'node:assert/strict';
import {createVts} from '../studio/vts.js';
import {setupVtsFace,vtsPose} from '../studio/vts-face.js';
import {rest} from '../studio/physics.js';

const protocol={apiName:'VTubeStudioPublicAPI',apiVersion:'1.0'};
const sample={defaultParameters:[{name:'FaceAngleX',value:15.2}]};

function harness(t){
  t.mock.timers.enable({apis:['setInterval','setTimeout']});
  const sockets=[],states=[],messages=[],frames=[];
  class Fake {
    sent=[];
    constructor(url){this.url=url;sockets.push(this);}
    send(text){this.sent.push(JSON.parse(text));}
    close(){this.closed=true;}
    respond(data,request=this.sent.at(-1),override={}){
      this.onmessage({data:JSON.stringify({...protocol,requestID:request.requestID,
        messageType:request.messageType.replace(/Request$/,'Response'),data,...override})});
    }
    count(type){return this.sent.filter(m=>m.messageType===type+'Request').length;}
  }
  const create=()=>createVts({WebSocket:Fake,onFrame:frame=>frames.push(frame),
    onStatus:(mode,note)=>{states.push(mode);messages.push(note);}});
  const client=create();
  t.after(()=>client.stop());
  function open(){
    client.start();
    const ws=sockets.at(-1);
    ws.onopen();
    return ws;
  }
  function authorize(){
    const ws=open();
    ws.respond({authenticationToken:'session-only'});
    ws.respond({authenticated:true});
    return ws;
  }
  return {Fake,client,sockets,states,messages,frames,open,authorize,create,tick:ms=>t.mock.timers.tick(ms)};
}

test('VTS remains opt-in and limits requests to authorization and standard tracking input',t=>{
  const {client,sockets,messages,states,frames,authorize,tick}=harness(t);
  assert.equal(client.active,false);
  assert.equal(sockets.length,0);
  const ws=authorize();
  client.start();
  assert.equal(sockets.length,1);
  assert.equal(ws.url,'ws://localhost:8001');
  const [grant,auth]=ws.sent;
  assert.deepEqual(Object.keys(grant.data).sort(),['pluginDeveloper','pluginName']);
  assert.deepEqual(auth.data,{...grant.data,authenticationToken:'session-only'});
  assert.equal(client.active,true);
  ws.respond({found:false});
  tick(140);
  assert.equal(ws.count('InputParameterList'),0);
  ws.respond({found:true});
  ws.respond({...sample,customParameters:[{name:'FaceAngleX',value:0}],modelName:'private'});
  tick(32);
  ws.respond(sample);
  assert.deepEqual(states,['connecting','authorizing','looking','live']);
  assert.ok(messages.every(note=>/[가-힣]/.test(note)&&!note.includes('session-only')));
  assert.deepEqual(frames,[{FaceAngleX:15.2},{FaceAngleX:15.2}]);
  assert.deepEqual(ws.sent.map(m=>m.messageType),['AuthenticationTokenRequest','AuthenticationRequest',
    'FaceFoundRequest','FaceFoundRequest','InputParameterListRequest','InputParameterListRequest']);
  assert.equal(new Set(ws.sent.map(m=>m.requestID)).size,ws.sent.length);
  for(const m of ws.sent){
    assert.equal(m.apiName,protocol.apiName);
    assert.equal(m.apiVersion,protocol.apiVersion);
    assert.match(m.requestID,/^[ -~]{1,64}$/);
    if(m!==auth)assert.ok(!JSON.stringify(m).includes('session-only'));
    if(m!==auth&&m!==grant)assert.equal(m.data,undefined);
  }
  client.stop();
  client.stop();
  assert.equal(states.at(-1),'off');
  assert.equal(client.active,false);
  assert.equal(frames.at(-1),null);
  assert.equal(ws.closed,true);
});

test('Only named, finite numeric input values are passed to the rig',t=>{
  const {authorize,frames}=harness(t);
  const ws=authorize();
  ws.respond({found:true});
  const names=['FaceAngleX','FaceAngleY','FaceAngleZ','FacePositionX','FacePositionY',
    'EyeOpenLeft','EyeOpenRight','EyeLeftX','EyeLeftY','EyeRightX','EyeRightY',
    'MouthSmile','MouthOpen','Brows','BrowLeftY','BrowRightY','MouthX','CheekPuff'];
  const entries=names.map((name,i)=>({name,value:i-6}));
  ws.respond({defaultParameters:[...entries,{name:'TongueOut',value:1},{name:'MousePositionX',value:1},null,
    {name:'EyeOpenLeft',value:'1'},{name:'EyeRightY',value:false},{name:'FacePositionX',value:Infinity},
    {name:'__proto__',value:6},{name:'Other',value:3}]});
  assert.deepEqual(frames,[Object.fromEntries(entries.map(({name,value})=>[name,value]))]);
});

test('Polling is bounded for fast and slow responses with one outstanding request of each kind',t=>{
  const {authorize,tick}=harness(t);
  const ws=authorize();
  let i=2;
  for(let time=0;time<1000;time++){
    while(i<ws.sent.length){
      const req=ws.sent[i++];
      ws.respond(req.messageType==='FaceFoundRequest'?{found:true}:sample,req);
    }
    tick(1);
  }
  assert.equal(ws.count('InputParameterList'),32);
  assert.equal(ws.count('FaceFound'),8);
  tick(1000);
  assert.equal(ws.count('InputParameterList'),33);
  assert.equal(ws.count('FaceFound'),9);
});

test('An old measurement cannot cross face loss or be reused on reacquisition',t=>{
  const {authorize,tick,frames,states}=harness(t);
  const ws=authorize();
  ws.respond({found:true});
  ws.respond(sample);
  tick(32);
  const old=ws.sent.at(-1);
  tick(108);ws.respond({found:false});
  tick(140);ws.respond({found:false});
  tick(140);ws.respond({found:true});
  const fresh=ws.sent.at(-1);
  assert.equal(fresh.messageType,'InputParameterListRequest');
  assert.notEqual(fresh.requestID,old.requestID);
  ws.respond(sample,old);
  assert.deepEqual(frames,[{FaceAngleX:15.2},null]);
  ws.respond(sample,fresh);
  assert.deepEqual(states,['connecting','authorizing','looking','live','looking','live']);
  assert.equal(frames.length,3);
});

test('The abandoned input timeout cannot terminate a newly acquired face',t=>{
  const {authorize,tick,client,frames}=harness(t);
  const ws=authorize();
  ws.respond({found:true}); // First input request will never receive a reply.
  tick(140);
  ws.respond({found:false});
  tick(140);
  ws.respond({found:true});
  ws.respond(sample);
  tick(1560); // 1840 ms since the abandoned request, before the active requests expire.
  assert.equal(client.active,true);
  assert.deepEqual(frames.at(-1),{FaceAngleX:15.2});
});

test('Duplicate and unrelated replies and old socket callbacks cannot change a new session',t=>{
  const {open,states,client,frames,tick}=harness(t);
  const ws=open(),first=ws.sent[0],grant={authenticationToken:'test-token'};
  ws.respond(grant,first,{requestID:'foreign'});
  assert.equal(ws.sent.length,1);
  ws.respond(grant,first);
  ws.respond(grant,first);
  assert.equal(ws.sent.length,2);
  const {onmessage,onclose,onopen}=ws;
  client.stop();
  const second=open();
  onopen();onmessage({data:'bad'});onclose();
  tick(2000);
  assert.equal(second.sent.length,1);
  assert.equal(second.sent[0].messageType,'AuthenticationTokenRequest');
  assert.equal(states.at(-1),'authorizing');
  assert.equal(frames.length,0);
  assert.equal(client.active,true);
});

test('Approval stays in this client only and is discarded upon rejection',t=>{
  const {client,open,authorize,create,sockets,tick,messages}=harness(t);
  authorize();client.stop();
  const ws=open();
  assert.equal(ws.sent[0].messageType,'AuthenticationRequest');
  ws.respond({authenticated:false,reason:'foreign confidential message'});
  tick(120000);
  assert.equal(client.active,false);
  assert.equal(sockets.length,2);
  const next=open();
  assert.equal(next.sent[0].messageType,'AuthenticationTokenRequest');
  next.respond({authenticationToken:'test-token'});
  next.respond({authenticated:true});
  client.stop();
  const fresh=create();
  fresh.start();
  sockets.at(-1).onopen();
  assert.equal(sockets.at(-1).sent[0].messageType,'AuthenticationTokenRequest');
  fresh.stop();
  assert.ok(!messages.join(' ').includes('confidential'));
});

test('Rejected and malformed messages close safely without retries or exposing raw server errors',t=>{
  const {open,sockets,client,tick,messages}=harness(t);
  const failures=[
    ws=>ws.respond({message:'private' },undefined,{messageType:'APIError'}),
    ws=>ws.respond({authenticationToken:'x'.repeat(65)}),
    ws=>ws.respond({authenticationToken:'sensitive\nvalue'}),
    ws=>ws.respond({},undefined,{apiName:'other'}),
    ws=>ws.respond({},undefined,{apiVersion:1}),
    ws=>ws.respond({},undefined,{messageType:'AuthenticationResponse'}),
    ws=>ws.onmessage({data:'not JSON'}),
    ws=>ws.onmessage({data:new ArrayBuffer(1)}),
    ws=>ws.onmessage({data:' '.repeat(1024*1024+1)}),
    ws=>ws.onerror(),
    ws=>ws.onclose()
  ];
  for(const fail of failures){
    const ws=open();
    fail(ws);
    assert.ok(ws.closed&&!client.active);
  }
  tick(120000);
  assert.equal(sockets.length,failures.length);
  assert.ok(!messages.join(' ').includes('private'));
});

test('Connect, approval and data requests expire and manual stop clears all timers',t=>{
  const {client,open,authorize,states,frames,tick}=harness(t);
  client.start();
  tick(7000);
  assert.equal(client.active,false);
  open();
  tick(61000);
  assert.equal(client.active,false);
  const ws=authorize();
  ws.respond({found:true});
  ws.respond(sample);
  tick(32); // The next parameter request is sent and left unanswered.
  tick(3000);
  assert.equal(states.at(-1),'off');
  assert.equal(frames.at(-1),null);
  const next=open();
  next.respond({authenticated:true});
  client.stop();
  const count=states.length;
  tick(120000);
  assert.equal(states.length,count);
  assert.equal(next.sent.length,2);
});

test('Strings cannot grant access or signal a face, and custom parameters never substitute for defaults',t=>{
  const {client,open,authorize,frames}=harness(t);
  let ws=open();
  ws.respond({authenticationToken:'test-token'});
  ws.respond({authenticated:'true'});
  assert.ok(ws.closed&&!client.active);
  ws=authorize();
  ws.respond({found:'true'});
  assert.equal(ws.count('InputParameterList'),0);
  assert.ok(ws.closed&&!client.active);
  ws=open();
  ws.respond({authenticated:true});
  ws.respond({found:true});
  ws.respond({defaultParameters:[{name:'FaceAngleX',value:'3.5'}],customParameters:sample.defaultParameters});
  assert.ok(ws.closed&&!client.active);
  assert.deepEqual(frames,[]);
});

test('Unsupported socket construction and failed sends end cleanly',t=>{
  const states=[];
  const blocked=createVts({WebSocket:class {constructor(){throw Error();}},
    onStatus:state=>states.push(state),onFrame:()=>assert.fail()});
  blocked.start();
  assert.equal(blocked.active,false);
  assert.deepEqual(states,['connecting','off']);
  const {client,sockets,tick}=harness(t);
  client.start();
  const ws=sockets.at(-1);
  ws.send=()=>{throw Error();};
  ws.onopen();
  tick(65000);
  assert.ok(ws.closed&&!client.active);
  assert.equal(sockets.length,1);
});

test('VTS angles, eye and mouth values become bounded round-trip rig channels without a hand pose',()=>{
  const pose=vtsPose({FaceAngleX:72,FaceAngleY:15,FaceAngleZ:-9,FacePositionX:9,FacePositionY:4,
    EyeRightX:-.8,EyeLeftX:.2,EyeLeftY:.33,EyeOpenLeft:-.5,EyeOpenRight:1.5,Brows:.75,BrowLeftY:.125,
    MouthSmile:.875,MouthOpen:4,hands:[{}],shoulderLift:1});
  assert.deepEqual([pose.yaw,pose.pitch,pose.roll,pose.x,pose.y],[1,-.5,-.3,.55,-.4]);
  assert.deepEqual([pose.closedL,pose.closedR,pose.browL,pose.browR],[1,0,-.75,.5]);
  assert.ok(Math.abs(pose.gazeX+.3)<1e-6);
  assert.deepEqual([pose.gazeY,pose.jaw,pose.smile,pose.frown],[-.33,1,.75,0]);
  assert.ok(!('hands' in pose)&&!('shoulderLift' in pose));
  const invalid=vtsPose({EyeOpenRight:NaN,MouthOpen:Infinity,FaceAngleY:null});
  assert.deepEqual(invalid,{});
});

function connectedFace(t){
  const {Fake,sockets,tick}=harness(t);
  let now=0;
  const ui={};
  const vts=setupVtsFace(id=>ui[id]??={}, {WebSocket:Fake,performance:{now:()=>now}},()=>{});
  t.after(vts.stop);
  vts.select('maltese');
  ui.vtsToggle.onclick();
  const ws=sockets[0];
  ws.onopen();
  ws.respond({authenticationToken:'session-only'});
  ws.respond({authenticated:true});
  ws.respond({found:true});
  const advance=ms=>{now+=ms;tick(ms);};
  const latest=kind=>ws.sent.findLast(m=>m.messageType===kind+'Request');
  const found=value=>ws.respond({found:value},latest('FaceFound'));
  const frame=values=>ws.respond({defaultParameters:Object.entries(values).map(([name,value])=>({name,value}))},
    latest('InputParameterList'));
  const read=local=>vts.sample(now,local,local?now:-Infinity).live;
  return {advance,frame,found,read,ui,vts,disconnect:()=>ws.onclose()};
}

test('Switching from Maltese to Pingttuk drops old external face data but keeps the panel available',t=>{
  const {frame,vts,ui,read}=connectedFace(t);
  frame({FaceAngleX:24,EyeOpenLeft:0, MouthOpen:1});
  vts.select('maltese');
  assert.equal(vts.active,true);
  vts.select('pingttuk');
  assert.equal(vts.active,false);
  assert.equal(ui.vtsPanel.hidden,false);
  assert.equal(vts.handingOff,false);
  assert.deepEqual(read(rest),rest);
});

test('Partial VTS frames preserve all unmeasured local axes, including one eye and mouth shape',t=>{
  const {frame,read,advance}=connectedFace(t);
  const local=Object.freeze({...rest,yaw:.4,pitch:.3,closedL:.9,closedR:.7,gazeX:.26,gazeY:-.4,
    jaw:.5,round:.73,wide:.51,browL:.7,browR:.2,smile:.3,shoulderShift:.24,hands:[null,{x:.9}]});
  frame({EyeOpenLeft:1,MouthOpen:0,BrowRightY:0,EyeRightY:.5});
  const live=read(local);
  assert.deepEqual(live,{...local,closedL:0,jaw:0,browR:-1,gazeY:-.5});
  assert.equal(live.hands,local.hands);
  advance(32);
  frame({MouthSmile:.5});
  assert.deepEqual(read(local),{...local,smile:0,frown:0});
  advance(32);
  frame({MouthX:.1});
  assert.equal(read(local),local);
});

test('When only VTS is enabled, provide neutral missing channels and return smoothly on loss',t=>{
  const {read,advance,frame,found,vts}=connectedFace(t);
  frame({FaceAngleX:24,EyeOpenLeft:0,MouthOpen:.42});
  assert.deepEqual(read(null),{...rest,yaw:.8,jaw:.42,closedL:1});
  advance(32);frame({FaceAngleX:21});
  assert.deepEqual(read(null),{...rest,yaw:.7});
  advance(108);found(false);
  assert.deepEqual(read(null),{...rest,yaw:.7});
  advance(140);found(true);
  const recovering=read(null).yaw;
  assert.ok(recovering>0&&recovering<.7);
  frame({FaceAngleX:-24,EyeOpenRight:0});
  assert.equal(read(null).yaw,recovering);
  assert.equal(read(null).closedR,1);
  advance(64);
  assert.ok(read(null).yaw<recovering&&read(null).yaw>-.8);
  advance(61);
  assert.equal(read(null).yaw,-.8);
  advance(520);
  assert.deepEqual(read(null),rest);
  vts.stop();
  assert.equal(read(null),null);
});

test('Stalled input blends into a live webcam and a late response cannot revive a stale pose',t=>{
  const {read,advance,frame,vts,ui}=connectedFace(t);
  const local={...rest,yaw:-.6,closedR:.74,round:.5,shoulderTilt:.3,hands:[null,null]};
  frame({FaceAngleX:18});
  assert.equal(read(null).yaw,.6);
  advance(32); // A parameter request remains in flight until 311 ms.
  let previous=32;
  for(const time of [125,180,220,251]){
    advance(time-previous);
    previous=time;
    const live=read(local);
    assert.equal(live.closedR,.74);
    assert.equal(live.hands,local.hands);
    assert.equal(live.shoulderTilt,.3);
    if(time===125)assert.equal(live.yaw,.6);
    else if(time===251)assert.equal(live.yaw,-.6);
    else assert.ok(live.yaw<.6&&live.yaw>-.6);
  }
  assert.match(ui.vtsStatus.textContent,/기다리고/);
  advance(60);
  frame({FaceAngleX:30});
  assert.equal(read(local).yaw,-.6);
  assert.equal(vts.lastFace,0);
  advance(32);frame({FaceAngleX:18,EyeOpenLeft:0});
  assert.equal(read(local).yaw,-.6);
  assert.equal(read(local).closedL,1);
  advance(64);
  assert.ok(read(local).yaw>-.6&&read(local).yaw<.6);
  advance(61);
  assert.equal(read(local).yaw,.6);
  vts.select('lunaria');
  assert.equal(read(local),local);
});

test('Losing only yaw eases it back without delaying other live VTS parameters',t=>{
  const {advance,frame,read}=connectedFace(t);
  frame({FaceAngleX:21,FaceAngleY:3});
  assert.equal(read(null).yaw,.7);
  const local={...rest,yaw:-.4};
  advance(32);
  frame({FaceAngleY:9,EyeOpenLeft:0});
  const first=read(local);
  assert.equal(first.yaw,.7);
  assert.equal(first.pitch,-.3);
  assert.equal(first.closedL,1);
  advance(62);
  frame({FaceAngleY:0,EyeOpenLeft:1});
  const mid=read(local);
  assert.ok(mid.yaw>0&&mid.yaw<.3);
  assert.equal(mid.closedL,0);
  advance(63);
  assert.equal(read(local).yaw,-.4);
});

test('A dropped socket hands off to webcam angles without masking new speech, winks or hands',t=>{
  const {frame,read,advance,disconnect,vts}=connectedFace(t);
  frame({FaceAngleX:24,FaceAngleZ:15,EyeOpenLeft:0,MouthOpen:1});
  assert.equal(read(null).yaw,.8);
  advance(32);
  disconnect();
  assert.ok(!vts.connected&&!vts.active);
  const local={...rest,yaw:-.6,roll:-.2,closedR:1,jaw:.1,hands:[null,null]};
  let result=read(local);
  assert.equal(result.yaw,.8);
  assert.equal(result.roll,.5);
  assert.equal(result.hands,local.hands);
  assert.equal(result.closedL,0);
  assert.equal(result.closedR,1);
  assert.equal(result.jaw,.1);
  for(const dt of [31,32,32]){
    advance(dt);
    const last=result;
    result=read(local);
    assert.ok(result.yaw<last.yaw&&result.yaw>local.yaw);
  }
  advance(31);
  assert.deepEqual(read(local),local);
  assert.equal(vts.handingOff,false);
  assert.equal(read(local),local);
});

test('VTS preserves one short eye closure between renders, not a stale one or an old session',t=>{
  const {frame,read,advance,found}=connectedFace(t);
  frame({EyeOpenRight:0});
  advance(32);frame({EyeOpenRight:1,MouthOpen:.4});
  const blink=read(rest);
  assert.equal(blink.closedR,1);
  assert.equal(blink.closedL,0);
  assert.equal(blink.jaw,.4);
  assert.equal(read(rest).closedR,0);
  advance(32);frame({EyeOpenLeft:0});
  advance(128);frame({EyeOpenLeft:1});
  assert.equal(read(rest).closedL,0);
  advance(32);frame({EyeOpenLeft:0});
  found(false);
  assert.equal(read(rest).closedL,0);
});
