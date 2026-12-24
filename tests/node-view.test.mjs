import test from 'node:test';
import assert from 'node:assert/strict';
import {collectFaceNodes,drawNodeView,nodeStatus} from '../studio/node-view.js';

function sample(){
  const points=Array.from({length:478},(_,i)=>({x:.3+i/1200,y:.28+(i%6)/60,z:-1,secret:'never'}));
  const eyes=[{x:.62,y:.33},{x:.38,y:.33}];
  const pose={jaw:.21,smile:.06,round:0,secret:'never'};
  const nodes={aspect:4/3,eyes,face:{x:.5,y:.33},blink:{closedL:1,closedR:0},
    features:{mouth:{x:.5,y:.42},nose:{x:.5,y:.36},chin:{x:.5,y:.49}},
    detail:collectFaceNodes(points,eyes,pose)};
  return {points,pose,nodes};
}

// Allow only primitive drawing operations. This catches accidental reads
// from a video or a previously rendered canvas, even in a fallback path.
function recorder(width=640,height=480){
  const calls=[];
  const ctx={canvas:{width,height}};
  for(const name of ['save','restore','setTransform','clearRect','fillRect','fillText','beginPath','closePath',
    'moveTo','lineTo','arc','stroke','fill','clip']){
    ctx[name]=(...args)=>{
      for(const arg of args)assert.ok(Number.isFinite(arg)||typeof arg==='string');
      calls.push([name,...args]);
    };
  }
  return {ctx,calls,select:name=>calls.filter(row=>row[0]===name)};
}

test('Diagnostics only copy selected 2D landmarks and ignore missing or occluded anatomy',()=>{
  const {nodes,points,pose}=sample();
  const detail=structuredClone(nodes.detail);
  assert.doesNotMatch(JSON.stringify(detail),/"z"|secret/);
  assert.deepEqual(detail.eyes[0].iris,{x:points[473].x,y:points[473].y});
  assert.deepEqual(detail.eyes[1].iris,{x:points[468].x,y:points[468].y});
  points[473].x=NaN;
  points[13].presence=.25;
  points[152].y=2;
  assert.equal(nodes.detail.eyes[0].iris.x,detail.eyes[0].iris.x);
  const part=collectFaceNodes(points,[nodes.eyes[0],null],pose);
  assert.equal(part.eyes[0].iris,null);
  assert.equal(part.eyes[1],null);
  assert.ok(part.opening.includes(null)&&part.outline.includes(null));
  const blocked=collectFaceNodes(points,nodes.eyes,{...pose,mouthCovered:true});
  for(const key of ['jaw','smile','round','opening','lips'])assert.ok(!(key in blocked));
  assert.equal(nodeStatus({...nodes,detail:blocked}).mouth,'미인식');
});

test('Eye labels follow the performer, never a held or missing lid, and distinguish mouth shape',()=>{
  const {nodes}=sample();
  assert.deepEqual(nodeStatus(nodes),{left:'감음',right:'뜸',mouth:'벌림',tracked:true});
  nodes.blink={closedL:.56,closedR:.98};
  assert.equal(nodeStatus(nodes).left,'반쯤');
  assert.equal(nodeStatus(nodes).right,'감음');
  nodes.eyes[1]=null;
  assert.equal(nodeStatus(nodes).right,'미인식');
  for(const [jaw,smile,round,expected] of [[0,0,0,'다묾'],[.4,0,0,'크게 벌림'],[0,.5,0,'미소'],[.4,.1,.76,'오므림']]){
    Object.assign(nodes.detail,{jaw,smile,round});
    assert.equal(nodeStatus(nodes).mouth,expected);
  }
  delete nodes.features.mouth;
  assert.equal(nodeStatus(nodes).mouth,'미인식');
  assert.deepEqual(nodeStatus({...nodes,face:null}),nodeStatus(null));
});

test('Only a visible open eye gets an iris, and a missing frame clears the canvas first',()=>{
  const {nodes}=sample(),{ctx,calls,select}=recorder();
  const before=structuredClone(nodes);
  drawNodeView(ctx,nodes);
  assert.deepEqual(nodes,before);
  assert.equal(select('clip').length,1);
  assert.deepEqual(select('fillText').map(row=>row[1]),['왼눈  감음','오른눈  뜸','입  벌림']);
  nodes.detail.eyes[1].lid[2]=null;
  calls.length=0;
  drawNodeView(ctx,nodes);
  assert.equal(select('clip').length,0);
  calls.length=0;
  drawNodeView(ctx,null);
  assert.deepEqual(select('clearRect'),[['clearRect',0,0,640,480]]);
  assert.deepEqual(select('fillRect')[0],['fillRect',0,0,640,480]);
  assert.equal(select('arc').length+select('lineTo').length,0);
  assert.equal(select('fillText').filter(c=>c[1].includes('미인식')).length,3);
  assert.equal(select('save').length,select('restore').length);
});

test('Mirrored and unmirrored arm, hand and face points fit the alignment rectangle without stretching',()=>{
  for(const aspect of [16/9,3/4,4/3])for(const mirror of [true,false]){
    const {ctx,select}=recorder(960,680);
    const {nodes}=sample();
    const arm={shoulder:{x:.75,y:.5},elbow:{x:.83,y:.75},wrist:{x:.78,y:.47}};
    const hand=Array.from({length:21},(_,k)=>({x:.77,y:.48-k*.01}));
    Object.assign(nodes,{aspect,arms:[arm,null],hands:[hand,null]});
    drawNodeView(ctx,nodes,{overlay:true,mirror});
    const w=Math.min(960,680*aspect),h=w/aspect;
    for(const p of [arm.shoulder,arm.elbow,hand[0],hand[20],nodes.features.chin]){
      const x=(960-w)/2+(mirror?1-p.x:p.x)*w,y=(680-h)/2+p.y*h;
      assert.ok(select('arc').some(([,a,b])=>Math.abs(a-x)+Math.abs(b-y)<1e-6));
    }
    assert.equal(select('fillText').length,0);
  }
});
