import test from 'node:test';
import assert from 'node:assert/strict';
import {Eyelids} from '../studio/eyelids.js';
import {BlinkGate,ExpressionMixer,rest} from '../studio/physics.js';

const aspect=16/9,open={closedL:0,closedR:0},shut={closedL:1,closedR:1};

// Synthetic unmirrored camera landmarks. The lid gaps are fractions of
// the eye width in 3D, before the head turns and the image is normalized.
function face(l=.3,r=.3,{ratio=aspect,roll=0,yaw=0,width=.06}={}){
  const points=[];
  function eye(center,gap,corners,top,bottom){
    function project(u,v){
      const x=u*width*Math.cos(yaw),y=v*width;
      return {x:center+x*Math.cos(roll)-y*Math.sin(roll),
        y:.4+(x*Math.sin(roll)+y*Math.cos(roll))*ratio,z:u*width*Math.sin(yaw),visibility:0};
    }
    points[corners[0]]=project(-.5,0);
    points[corners[1]]=project(.5,0);
    for(let i=0;i<3;i++){
      points[top[i]]=project((i-1)*.16,-gap/2);
      points[bottom[i]]=project((i-1)*.16,gap/2);
    }
  }
  eye(.57,l,[362,263],[385,386,387],[380,374,373]);
  eye(.43,r,[33,133],[160,159,158],[144,145,153]);
  return points;
}

test('Weak paired contour edges return one blink, normal aperture changes keep both eyes open',()=>{
  for(const width of [.16,.25,.33])for(const yaw of [0,.4])for(const hz of [5,7,15]){
    for(const [gap,score] of [
      [.5,.22],[.55,.3],[.55,.4], ...Array.from({length:12},(_,i)=>[.72+.16*i/11,.19])
    ]){
      const lids=new Eyelids(),gate=new BlinkGate(),mixer=new ExpressionMixer();
      let hits=0;
      for(let i=0;i<10;i++){
        const t=i*1000/hz,v=i===6?score:.05,w=width*(i===6?gap:1);
        const pose=lids.measure(face(w,w,{yaw,roll:.15}),aspect,{closedL:v,closedR:v,yaw},t);
        const p=mixer.restingEyes(gate.sample({...rest,...pose,yaw},t,true,t));
        if(i===7&&Math.min(p.closedL,p.closedR)===1)hits++;
        if(gap>.7)assert.ok(Math.max(p.closedL,p.closedR)<.01);
      }
      assert.equal(hits,gap<.7?1:0,[width,yaw,hz,gap,score].join(' '));
    }
  }
});

test('The anatomical left eye in the raw camera image controls only closedL',()=>{
  const lids=new Eyelids();
  assert.deepEqual(lids.measure(face(),aspect,open,0),open);
  assert.deepEqual(lids.measure(face(.035,.3),aspect,{closedL:.1,closedR:.02},32),{closedL:1,closedR:0});
  assert.deepEqual(lids.measure(face(.3,.04),aspect,undefined,64),{closedL:0,closedR:1});
  assert.deepEqual(lids.measure(face(.02,.02),aspect,open,96),shut);
  assert.deepEqual(lids.measure(face(),aspect,open,128),open);
});

test('Different resting apertures, camera aspect ratios, roll and yaw preserve symmetric half-blinks',()=>{
  const lids=new Eyelids();
  const resting={closedL:.19,closedR:.03};
  assert.deepEqual(lids.measure(face(.19,.36),aspect,resting,0),open);
  let time=0;
  for(const ratio of [4/3,16/9,9/16])for(const yaw of [0,.85,-.87]){
    const sample=face(.095,.18,{ratio,roll:.6,yaw,width:.043});
    const {closedL,closedR}=lids.measure(sample,ratio,{},time+=35);
    assert.ok(closedL>.4&&closedL<.65);
    assert.ok(Math.abs(closedL-closedR)<1e-8);
  }
  assert.deepEqual(lids.measure(face(.19,.36),aspect,resting,time+35),open);
});

test('Slow closures are monotonic, a held wink stays closed, and reset fits a new performer',()=>{
  for(const fps of [10,32,60]){
    const lids=new Eyelids();
    let last=0;
    for(let n=0;n<fps*5;n++){
      const gap=.32*(1-Math.min(1,n/fps));
      const {closedL,closedR}=lids.measure(face(gap,.32),aspect,open,n*1000/fps);
      assert.ok(closedL>=last-1e-8&&closedL<=1&&closedR===0);
      if(n>=fps)assert.equal(closedL,1);
      last=closedL;
    }
    lids.reset();
    assert.deepEqual(lids.measure(face(.16,.18),aspect,open,0),open);
  }
});

test('Blendshapes refine partial blinks and provide a fallback when only the lids are missing',()=>{
  const lids=new Eyelids();
  lids.measure(face(),aspect,open,0);
  const partial=face(.16,.16);
  const result=lids.measure(partial,aspect,{closedL:.66,closedR:.08},30);
  assert.ok(result.closedL>result.closedR+.15&&result.closedR>.3);
  for(const index of [385,386,387])delete partial[index];
  assert.equal(lids.measure(partial,aspect,shut,60).closedL,1);
  assert.equal(lids.measure(partial,aspect,{closedL:NaN},90).closedL,0);
});

test('A brief dropout preserves resting apertures, a long camera gap fits a new user',()=>{
  const lids=new Eyelids();
  lids.measure(face(.38,.36),aspect,open,0);
  const narrow=face(.17,.18);
  const partial=lids.measure(narrow,aspect,undefined,250);
  assert.ok(partial.closedL>.5&&partial.closedR>.5);
  assert.deepEqual(lids.measure(undefined,aspect,shut,1250),open);
  assert.deepEqual(lids.measure(narrow,aspect,open,2000),open);
  assert.deepEqual(lids.measure(face(.015,.18),aspect,open,2031),{closedL:1,closedR:0});
  assert.deepEqual(lids.measure(narrow,aspect,open,2062),open);
});

test('Missing faces, collapsed corners and thin profiles never teach a new resting pose',()=>{
  const lids=new Eyelids();
  lids.measure(face(),aspect,open,0);
  const collapsed=face(0,0);
  collapsed[362]=collapsed[263];
  collapsed[133].x=NaN;
  const covered=face(0,0);
  covered[362].presence=.05;
  covered[33].z=Infinity;
  let time=0;
  for(const points of [undefined,[],collapsed,covered,face(.14,.14,{yaw:1.35}),face(.1,.1,{width:.001})]){
    assert.deepEqual(lids.measure(points,aspect,shut,time+=32),open);
  }
  assert.deepEqual(lids.measure(face(),NaN,shut,time+16),open);
  const drift=face();
  drift[386]=drift[374];
  drift[159].y=NaN;
  assert.deepEqual(lids.measure(drift,aspect,open,time+32),open);
  const recovered=lids.measure(face(.15,.15),aspect,{},time+64);
  assert.ok(recovered.closedL>.5&&recovered.closedR>.5);
});

test('A short bilateral blink can lead the contour by one inference without false winks',()=>{
  const lids=new Eyelids();
  lids.measure(face(),aspect,open,0);
  const peak=lids.measure(face(.265,.264),aspect,{closedL:.68,closedR:.63},66);
  assert.ok(peak.closedL>.95&&peak.closedR>.95);
  assert.deepEqual(lids.measure(face(),aspect,open,120),open);
  assert.deepEqual(lids.measure(face(),aspect,{closedL:.12,closedR:.16},164),open);
  const wink=lids.measure(face(.03,.30),aspect,{closedL:.89,closedR:.12},205);
  assert.equal(wink.closedR,0);
  assert.equal(wink.closedL,1);
});

test('A foreshortened eye follows a corroborated blink in profile',()=>{
  const lids=new Eyelids();
  lids.measure(face(),aspect,open,0);
  const points=face(.02,.02,{yaw:.61});
  points[263]=points[362];
  assert.deepEqual(lids.measure(points,aspect,{...shut,yaw:.61},60),shut);
  assert.deepEqual(lids.measure(points,aspect,{closedL:0,closedR:1,yaw:.61},106),{closedL:0,closedR:1});
});

test('A finite but unreliable far-eye span follows only a corroborated profile blink',()=>{
  for(const [side,corners] of [[1,[362,263]],[-1,[33,133]]]){
    const lids=new Eyelids(),yaw=.73*side;
    lids.measure(face(),aspect,open,0);
    const points=face(.015,.015,{yaw});
    const [a,b]=corners.map(i=>points[i]);
    for(const axis of ['x','y','z'])b[axis]=a[axis]+(b[axis]-a[axis])*.34;
    assert.deepEqual(lids.measure(points,aspect,{yaw,closedL:.31,closedR:.37},40),shut);
    const wink=side===1?{closedL:0,closedR:1}:{closedL:1,closedR:0};
    assert.deepEqual(lids.measure(points,aspect,{yaw,...wink},80),wink);
  }
});
