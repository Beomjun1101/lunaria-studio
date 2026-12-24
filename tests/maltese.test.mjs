import test from 'node:test';
import assert from 'node:assert/strict';
import {paths} from '../studio/render.js';
import {maltesePaths,drawMaltese,knitPoint} from '../studio/maltese.js';
import {Rig,rest} from '../studio/physics.js';

test('The Maltese sweater hangs past the ribs without pinching or flaring at the crop',()=>{
  const rig=new Rig();
  rig.step(rest,1/32,0,{avatar:1,breath:0});
  // Left silhouette of the 730px knit, sampled at mesh rows 20 to 35.
  // Transparent margins must be excluded when measuring garment width.
  const outline=[49,53,61,73,89,94,100,106,108,105,98,82,68,59,54,45];
  const widths=outline.map((edge,i)=>{
    const v=(i+20)/56,u=edge/730;
    const l=knitPoint(rig,u,v),r=knitPoint(rig,1-u,v);
    assert.ok(Math.abs(l.x+r.x-1104)<.01);
    const cable=knitPoint(rig,.3,v);
    assert.ok(Math.abs(cable.x-402)<10);
    return r.x-l.x;
  });
  const waist=Math.min(...widths);
  assert.ok(waist>widths[0]*.85&&waist<widths[0]*.93);
  assert.ok(widths.at(-1)>waist&&widths.at(-1)<waist*1.11);
  assert.ok(widths.every((w,i)=>!i||Math.abs(w-widths[i-1])<21));
  assert.ok(knitPoint(rig,.5,.5).y>1240);
});

test('Lifting one Maltese sleeve moves the lace without pulling the waist or opposite side',()=>{
  const rig=new Rig();
  rig.step(rest,1/32,0,{avatar:1,breath:0});
  const sample=()=>[[.95,.285],[.91,.39],[.84,.5],[.05,.285],[.5,.27]]
    .map(([u,v])=>knitPoint(rig,u,v));
  const before=sample();
  Object.assign(rig.arms[1],{raise:1,tilt:1.6});
  const after=sample();
  assert.ok(before[0].y-after[0].y>30);
  assert.ok(after[0].x-before[0].x<45);
  assert.ok(Math.hypot(after[1].x-before[1].x,after[1].y-before[1].y)<1);
  assert.deepEqual(before.slice(2),after.slice(2));
});

test('Maltese assets are unique and in the authenticated model registry',()=>{
  assert.equal(new Set(Object.values(maltesePaths)).size,13);
  assert.equal(maltesePaths.long,undefined);
  for(const [id,file] of Object.entries(maltesePaths)){
    assert.match(file,/^maltese\/[a-z]+$/);
    assert.equal(paths[id],file);
  }
});

test('Maltese hair and ears stay inside Cubism sampling bounds during head turns',()=>{
  const rig=new Rig();
  for(let i=0;i<60;i++){
    rig.step({...rest,yaw:Math.sin(i/10),roll:Math.cos(i/9)},1/32,i/32,{avatar:1},[]);
    const head=(x,y)=>{
      assert.ok(x>=0&&x<=1378&&y>=0&&y<=1142);
      return rig.head(x,y);
    };
    const visit=(id,w,h,project)=>{
      for(let i=0;i<=w;i+=2)for(let j=0;j<=h;j+=2){
        const {x,y}=project(i/w,j/h);
        assert.ok(Number.isFinite(x+y),id);
      }
    };
    drawMaltese(visit,rig,head,false);
    drawMaltese(visit,rig,head,true);
  }
});

test('The nape fills behind the jaw and each ear rests just over the bob with a free outer tip',()=>{
  const r=new Rig();
  r.step(rest,1/32,0,{avatar:1});
  const head=(x,y)=>r.head(x,y);
  const layers=[],parts={};
  drawMaltese((key,w,h,project)=>{
    layers.push(key);parts[key]=project;
  },r,head,false);
  assert.deepEqual(layers,['nape']);
  const hem=parts.nape(.5,.94);
  assert.ok(hem.y>r.chin.y+18&&hem.y<r.profile.pendant[1]-40);
  drawMaltese((key,w,h,project)=>{
    layers.push(key);
    parts[key]=project;
    if(key!=='fringe')return;
    for(const u of [.23,.77]){
      const end=project(u,1),mid=project(u,.60);
      assert.ok(Math.abs(end.y-r.chin.y)<20);
      assert.ok(Math.abs(end.x-r.origin.x)<Math.abs(mid.x-r.origin.x)-35);
    }
  },r,head,true);
  assert.deepEqual(layers.slice(-3),['fringe','left','right']);
  assert.ok(!layers.includes('long'));
  for(const [key,side] of [['left',-1],['right',1]]){
    // Match the now lower inner fold to the same height on the hair.
    const fold=parts[key](side<0?.517:.485,.87);
    const outer=parts[key](side<0?.097:.90,.87);
    const temple=parts.fringe(side<0?.027:.973,.50);
    const overlap=side*(temple.x-fold.x);
    assert.ok(Math.abs(temple.y-fold.y)<3);
    assert.ok(overlap>45&&overlap<65);
    const freeEdge=side*(outer.x-temple.x);
    assert.ok(freeEdge>15&&freeEdge<36);
    const pivot=parts[key](side<0?.875:.125,.125);
    const tip=parts[key](side<0?.245:.755,.925);
    const angle=Math.atan2(side*(tip.x-pivot.x),tip.y-pivot.y);
    assert.ok(angle>.30&&angle<.46);
  }
});

test('Maltese ears hold the same roots through a turn while their tips can swing independently',()=>{
  for(const yaw of [-1,0,1]){
    const rig=new Rig(),parts={};
    for(let i=0;i<48;i++)rig.step({...rest,yaw},1/32,i/32,{avatar:1,turn:100,earrings:100});
    const measure=()=>{
      drawMaltese((key,w,h,project)=>{parts[key]=project;},rig,rig.head.bind(rig),true);
      return [parts.left(.875,.125),parts.right(.125,.125),parts.left(.25,.93),parts.right(.75,.93)];
    };
    const baseline=measure();
    rig.earTips[0]+=.25;
    const moved=measure();
    for(const i of [0,1,3])assert.deepEqual(moved[i],baseline[i]);
    assert.ok(Math.hypot(moved[2].x-baseline[2].x,moved[2].y-baseline[2].y)>7);
  }
});

test('Ear tips trail the middle on a turn, lift together on a nod and settle with hair motion off',()=>{
  const idle={...rest,smile:.55};
  // Subtract the rigid projection in the very same pose. A moving head
  // alone must never count as secondary motion.
  function sample(r,earrings){
    const parts={};
    const saved=r.settings.earrings;
    r.settings.earrings=earrings;
    drawMaltese((key,w,h,p)=>{
      if(key!=='left'&&key!=='right')return;
      const left=key==='left';
      parts[key]={root:p(left?.875:.125,.125),mid:p(.5,.5),tip:p(left?.245:.755,.925)};
    },r,r.head.bind(r),true);
    r.settings.earrings=saved;
    return parts;
  }
  function motion(channel){
    const r=new Rig(),frames=[];
    for(let i=-32;i<54;i++){
      const angle=i<0?0:i<8?.95:i<16?-.95:0;
      r.step({...idle,[channel]:angle},1/32,1+i/32,{avatar:1,breath:0,sway:0});
      if(i<0)continue;
      const moving=sample(r,75),fixed=sample(r,0);
      frames.push(['left','right'].map(key=>{
        const a=moving[key],b=fixed[key];
        assert.deepEqual(a.root,b.root);
        return {mid:a.mid.x-b.mid.x,x:a.tip.x-b.tip.x,y:a.tip.y-b.tip.y};
      }));
    }
    for(const tip of frames.at(-1))assert.ok(Math.hypot(tip.x,tip.y)<.1);
    return frames;
  }
  const turns=motion('yaw'),nods=motion('pitch');
  for(const i of [0,1]){
    assert.ok(turns.some(pair=>pair[i].mid>0&&pair[i].x<-2));
    assert.ok(turns.some(pair=>pair[i].x>10));
  }
  assert.ok(turns.some(([l,r])=>l.y>3&&r.y< -3));
  assert.ok(nods.some(([l,r])=>l.y< -1.5&&r.y< -1.5));
  assert.ok(nods.some(([l,r])=>l.y>1.5&&r.y>1.5));
});

test('Ear triangles keep their winding through fast reversals, maximum lift and brief pose loss',()=>{
  const r=new Rig(),settings={avatar:1,damping:0,turn:100,earrings:100,sway:100,front:100,rear:100};
  const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  let elapsed=0;
  for(let i=0;i<128;i++){
    const dt=i%19===0?3/32:1/32;
    const sign=i%16<8?1:-1,tilt=Math.sin(i/3);
    const pose={...rest,yaw:sign,roll:Math.cos(i/4),x:sign,pitch:tilt,y:tilt,
      wide:i%32<16?1:0,smile:1,joy:1,browL:i<64?1:0,browR:i<64?0:1};
    elapsed+=dt;
    r.step(i%29>25?rest:pose,dt,elapsed,settings);
    drawMaltese((key,cols,rows,p)=>{
      if(key!=='left'&&key!=='right')return;
      let prev;
      for(let y=0;y<=rows;y++){
        const row=[];
        for(let x=0;x<=cols;x++){
          const d=row[x]=p(x/cols,y/rows);
          if(!x||!y)continue;
          const a=prev[x-1],b=prev[x],c=row[x-1];
          assert.ok(area(a,b,c)>0&&area(d,c,b)>0,key+' ear frame '+i+' cell '+x+','+y);
        }
        prev=row;
      }
    },r,r.head.bind(r),true);
  }
});

test('The rear bob counters face turns, ignores speech, and follows its own sway control',()=>{
  for(const yaw of [-1,0,1]){
    const r=new Rig();
    const config={avatar:1,breath:0,sway:100,rear:0,front:100,turn:70};
    const nape=()=>{let layer;drawMaltese((_,w,h,p)=>{layer=p;},r,()=>assert.fail('facial deformation'),false);return layer;};
    for(let i=0;i<64;i++)r.step({...rest,yaw},1/32,i/32,config);
    const rear=nape()(.5,.93);
    if(yaw)assert.ok((rear.x-r.origin.x)*yaw < -25);
    const before=nape()(.22,.94);
    r.pose.jaw=1;
    assert.deepEqual(nape()(.22,.94),before);
    assert.equal(Math.abs(r.napeHair.offset(.25,.92).x),0);
    assert.notEqual(r.napeHair.guides[0].chain,r.frontHair.guides[0].chain);
    let max=0;
    for(let i=64;i<128;i++){
      r.step({...rest,yaw},1/32,i/32,{...config,rear:100});
      const {x,y}=r.napeHair.offset(.25,.92);
      assert.ok(Math.hypot(x,y)<20);
      max=Math.max(max,Math.abs(x));
      assert.deepEqual(r.napeHair.offset(.25,0),{x:0,y:0});
    }
    assert.ok(max>1);
  }
});

test('Blush eases in and fades independently of speech for both avatars',()=>{
  for(const avatar of [0,1]){
    const r=new Rig();
    const advance=(i,blush=0,jaw=0)=>r.step({...rest,blush,jaw},1/32,i/32,{avatar});
    advance(0);
    assert.equal(r.pose.blush,0);
    advance(1,1);
    assert.ok(r.pose.blush>0&&r.pose.blush<.17);
    for(let i=2;i<=32;i++)advance(i,1,i%2);
    assert.ok(r.pose.blush>.97);
    advance(33);
    assert.ok(r.pose.blush>.90);
    for(let i=34;i<=128;i++)advance(i,0,i%2);
    assert.ok(r.pose.blush<.01);
  }
});

test('With identical head turns the two sets of attachments and hair physics remain distinct',()=>{
  const rigs=[0,1].map(avatar=>{
    const rig=new Rig();
    for(let i=0;i<64;i++)rig.step({...rest,wide:.85,smile:.84,yaw:Math.sin(i*.1)},1/32,i/32,{avatar});
    return rig;
  });
  const [l,m]=rigs;
  assert.notDeepEqual(l.profile.grid,m.profile.grid);
  assert.notDeepEqual(l.profile.roots,m.profile.roots);
  assert.notDeepEqual(l.profile.bodice,m.profile.bodice);
  assert.notDeepEqual(l.profile.pendant,m.profile.pendant);
  for(const i of [0,1]){
    assert.notDeepEqual(l.pins[i],m.pins[i]);
    assert.notDeepEqual(l.arms[i].wrist,m.arms[i].wrist);
    assert.equal(l.ears[i],0);
    assert.ok(m.ears[i]>.2);
  }
  assert.ok(m.pins[0].x<m.origin.x&&m.pins[1].x>m.origin.x);
  assert.ok(Object.isFrozen(m.profile.arms.left));
});

test('Chestnut strand shares the fringe mesh, with a pinned parting and no folding through turns',()=>{
  const rig=new Rig();
  let maximum=0;
  for(let i=0;i<128;i++){
    const yaw=Math.sin(i/8)*.93,roll=Math.cos(i/12)*.6;
    rig.step({...rest,yaw,roll},1/32,i/32,{avatar:1});
    const layers=[];
    drawMaltese((id,cols,rows,project)=>{
      assert.notEqual(id,'extension');
      if(id==='fringe')layers.push({project,cols,rows});
    },rig,(x,y)=>rig.head(x,y),true);
    assert.equal(layers.length,1);
    const {project,cols,rows}=layers[0];
    const root=project(243/560,52/598),tip=project(152/560,332/598);
    const anchor=rig.crown(...rig.profile.roots.extension);
    assert.ok(Math.hypot(root.x-anchor.x,root.y-anchor.y)<1);
    const eye=rig.head(rig.profile.eyes.left,rig.profile.eyes.y);
    assert.ok(tip.y<eye.y-20);
    assert.ok(tip.x<rig.origin.x);
    const length=Math.hypot(tip.x-root.x,tip.y-root.y);
    assert.ok(length>220&&length<350);
    maximum=Math.max(maximum,Math.abs(rig.extension.angle()));
    const area=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
    for(let x=4;x<=13;x++)for(let y=3;y<22;y++){
      const a=project(x/cols,y/rows),b=project((x+1)/cols,y/rows);
      const c=project(x/cols,(y+1)/rows),d=project((x+1)/cols,(y+1)/rows);
      assert.ok(area(a,b,c)>0&&area(d,c,b)>0);
    }
  }
  assert.ok(maximum>.01);
});

test('A lost head pose never whips the ear tips or unpins the parting',()=>{
  const r=new Rig();
  let previous=0,peak=0;
  for(let i=0;i<180;i++){
    const sign=Math.sign(Math.sin(i/6));
    r.step({...rest,x:sign,yaw:sign,roll:sign},1/32,i/32,
      {avatar:1,damping:0,sway:100,front:100,rear:100,turn:100});
    peak=Math.max(peak,Math.abs(r.earSwing[0]-previous));
    previous=r.earSwing[0];
    const d=r.frontHair.offset(.39,.1);
    assert.equal(Math.hypot(d.x,d.y),0);
    for(const {chain} of r.frontHair.guides){
      for(let j=1;j<chain.points.length;j++){
        const a=chain.points[j-1],b=chain.points[j];
        assert.ok(Math.abs(Math.hypot(a.x-b.x,a.y-b.y)-chain.link)<1e-6);
      }
    }
  }
  assert.ok(peak>.002&&peak<.15);
});
