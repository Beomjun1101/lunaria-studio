import test from 'node:test';
import assert from 'node:assert/strict';
import {loadCore,loadLunaria,bindLunaria} from '../studio/lunaria.js';
import {driveParameters} from '../studio/cubism-params.js';

function install(t,name,value){
  const original=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,name,original);
    else delete globalThis[name];
  });
}

function scriptHost(t){
  const scripts=[];
  install(t,'Live2DCubismCore',undefined);
  install(t,'document',{
    createElement:name=>{
      assert.equal(name,'script');
      return {remove(){this.removed=true;}};
    },
    head:{appendChild:script=>scripts.push(script)}
  });
  return scripts;
}

test('Concurrent loads share one pinned anonymous script and wait for a usable Core',async t=>{
  const scripts=scriptHost(t);
  const first=loadCore(),second=loadCore();
  assert.equal(scripts.length,1);
  const [script]=scripts;
  assert.equal(script.src,'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js');
  assert.equal(script.integrity,'sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb');
  assert.equal(script.crossOrigin,'anonymous');
  assert.equal(script.referrerPolicy,'no-referrer');
  let calls=0;
  const core=globalThis.Live2DCubismCore={Version:{csmGetVersion(){
    if(++calls===1)throw Error('initializing');
    return calls===2?0:0x05000000;
  }}};
  script.onload();
  assert.equal(await first,core);
  assert.ok(calls>=3);
  assert.equal(await second,core);
  assert.equal(await loadCore(),core);
  assert.equal(scripts.length,1);
});

test('A failed Core load can be retried without reusing a rejected promise',async t=>{
  const scripts=scriptHost(t);
  const first=loadCore();
  scripts[0].onerror();
  await assert.rejects(first,/Core/);
  assert.ok(scripts[0].removed);
  const retry=loadCore();
  const core=globalThis.Live2DCubismCore={Version:{csmGetVersion:()=>1}};
  scripts[1].onload();
  assert.equal(await retry,core);
});

function fixture(t){
  const events=[];
  const moc={_release(){events.push('moc');}};
  const model={
    parameters:{ids:['ParamAngleX'],values:[0],minimumValues:[-30],maximumValues:[30],defaultValues:[0]},
    drawables:{ids:['head','torso'],vertexPositions:[new Float32Array(4),new Float32Array(6)]},
    update(){
      const angle=this.parameters.values[0];
      this.drawables.vertexPositions[0][0]=angle;
      events.push(angle);
    },
    release(){events.push('model');}
  };
  const core={
    Version:{csmGetVersion:()=>1},
    Moc:{prototype:{hasMocConsistency:()=>true},fromArrayBuffer:bytes=>{
      assert.ok(bytes instanceof ArrayBuffer);
      return moc;
    }},
    Model:{fromMoc:input=>{assert.equal(input,moc);return model;}}
  };
  install(t,'Live2DCubismCore',core);
  install(t,'fetch',async (url,options)=>{
    assert.equal(url,'parts/lunaria.moc3');
    assert.equal(options.mode,'same-origin');
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.redirect,'error');
    assert.equal(options.cache,'no-store');
    assert.equal(options.referrerPolicy,'no-referrer');
    return new Response(new Uint8Array([77,79,67,51,1,0,0,0]));
  });
  return {events,model,core};
}

test('Protected model exposes live drawable arrays and releases Core memory in order',async t=>{
  const {events,model}=fixture(t);
  const live=await loadLunaria();
  assert.equal(live.model,model);
  assert.equal(live.mesh('torso'),model.drawables.vertexPositions[1]);
  assert.equal(live.mesh('missing'),undefined);
  const head=live.mesh('head');
  live.update({yaw:.5});
  assert.equal(head[0],15);
  live.update({yaw:-.75});
  assert.equal(head[0],-22.5);
  live.dispose();
  live.dispose();
  live.update({yaw:1});
  assert.equal(live.mesh('head'),undefined);
  assert.deepEqual(events,[0,15,-22.5,'model','moc']);
});

test('An unauthorized or invalid model fails before requesting the external script',async t=>{
  const scripts=scriptHost(t);
  install(t,'fetch',async()=>new Response(null,{status:401}));
  await assert.rejects(loadLunaria(),/접근/);
  globalThis.fetch=async()=>new Response('<html>Login</html>');
  await assert.rejects(loadLunaria(),/손상/);
  assert.equal(scripts.length,0);
});

test('Consistency failure and partial initialization free only allocated resources',async t=>{
  const {events,core,model}=fixture(t);
  core.Moc.prototype.hasMocConsistency=()=>false;
  await assert.rejects(loadLunaria(),/손상/);
  assert.deepEqual(events,[]);
  core.Moc.prototype.hasMocConsistency=()=>true;
  core.Model.fromMoc=()=>null;
  await assert.rejects(loadLunaria(),/손상/);
  assert.deepEqual(events,['moc']);
  core.Model.fromMoc=()=>model;
  model.update=()=>{throw Error('initialization failed');};
  await assert.rejects(loadLunaria(),/initialization failed/);
  assert.deepEqual(events,['moc','model','moc']);
});

test('Live2D uses both intermediate eye states, jaw and portrait coordinates on the same ArtMesh',()=>{
  const ids=['EyeLOpen','EyeLHalf','EyeROpen','EyeRHalf','MouthOpen','MouthHalf'];
  const mesh=new Float32Array(45*41*2);
  for(let y=0;y<=40;y++)for(let x=0;x<=44;x++){
    const j=(45*y+x)*2;
    mesh[j]=(1378*x/44-543)/1576;
    mesh[j+1]=(660-1142*y/40)/1576;
  }
  let calls=0;
  const core={model:{drawables:{ids,opacities:[0,.4,.5,.5,.2,.8]}},
    mesh:id=>id==='Head'?mesh:null,update(){calls++;}};
  const drive=bindLunaria(core);
  const rig={yaw:0,nod:0,roll:0,origin:{x:556,y:469},cos:1,sin:0,bangs:()=>2,pose:{}};
  const frame=drive(rig);
  assert.equal(calls,1);
  assert.equal(frame.pose.closedL,.8);
  assert.equal(frame.pose.closedR,.25);
  assert.ok(Math.abs(frame.pose.jaw-.6)<1e-6);
  for(const [u,v] of [[0,0],[574.5,567],[1378,1142]]){
    const q=frame.head(u,v);
    assert.ok(Math.abs(q.x-u-6)<.001);
    assert.ok(Math.abs(frame.head(u,v,false).x-u-4)<.001);
    assert.ok(Math.abs(frame.head(u,v,true,false).y-v-3)<.001);
    assert.ok(Math.abs(q.y-v-3-(v===1142?6:0))<.001);
  }
  assert.throws(()=>bindLunaria({...core,mesh:()=>null}),/메시/);
});

test('Two wrist targets drive independent Lunaria lift and reach axes',()=>{
  const ids=['ParamArmLA','ParamArmLB','ParamArmRA','ParamArmRB'];
  const values=[0,0,0,0];
  const model={parameters:{ids,values,defaultValues:[0,0,0,0],
    minimumValues:[-1,-.22,-1,-.22],maximumValues:[1,1,1,1]}};
  const arms=[{shoulder:{x:247},wrist:{x:320,y:1085}},
    {shoulder:{x:860},wrist:{x:954.5,y:425}}];
  driveParameters(model,{arms},true);
  assert.deepEqual(values,[0,0,.5,.75]);
});
