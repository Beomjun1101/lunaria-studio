import {cape} from './wardrobe.js';
import {maltesePaths,makeMaltese,drawMaltese} from './maltese.js';
import {clamp, ease, express, rest} from './physics.js';
import {loadLunaria,bindLunaria} from './lunaria.js';
import {makeFace} from './face.js';
import {handSprites} from './hands.js';
import {proportions,fitRig,fitLayers,headroom} from './proportions.js';

export const paths = {
  head:'sapphire/head-base', torso:'sapphire/torso-base', hairBack:'sapphire/hair-back',
  lockL:'hair/front-lock-left', lockR:'hair/front-lock-right',
  earL:'wardrobe/earring-left', earR:'wardrobe/earring-right',
  drop:'sapphire/drop', irisL:'eyes/iris-left', irisR:'eyes/iris-right'
};
for (const name of handSprites) paths[name] = 'hands/' + name;
for (const name of ['neutral','barely-open','parted','ah-medium','ah','smile','o-medium','o']) {
  paths[name] = 'mouth/' + name;
}
const initialPaths={...paths};
const commonHands=Object.fromEntries(handSprites.map(key=>[key,paths[key]]));
// Maltese uses a different palm and two knitted sleeve sections. Leave
// the asset manifest intact, but only decode the shared gestures until
// a Lunaria portrait actually needs its own palm and sleeve.
const sharedHands=Object.fromEntries(Object.entries(commonHands).filter(([key])=>key!=='palm'&&key!=='sleeve'));
const malteseHands=[...Object.keys(sharedHands),'pad','upper','lower'];
const portrait=Object.fromEntries(Object.entries(paths).filter(([key])=>!(key in sharedHands)));
export function pathsFor(id){
  return id==='maltese'?{...commonHands,...maltesePaths}:initialPaths;
}
Object.assign(paths,maltesePaths);
async function loadParts(source=initialPaths,prefix='') {
  const images = {};
  await Promise.all(Object.entries(source).map(async ([name,path]) => {
    const image = new Image();
    image.src = prefix+'parts/' + path + '.png';
    await image.decode();
    images[name] = image;
  }));
  return images;
}

function programFor(gl) {
  const program = gl.createProgram();
  const attach = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  };
  attach(gl.VERTEX_SHADER, `
    attribute vec4 positionUV;
    uniform vec4 viewport;
    varying vec2 uv;
    void main() {
      gl_Position = vec4(positionUV.xy * viewport.xy + viewport.zw, 0., 1.);
      uv = positionUV.zw;
    }`);
  attach(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec2 uv;
    uniform sampler2D img;
    uniform float opacity;
    void main() {
      vec4 color = texture2D(img, uv);
      float alpha = clamp((color.a - 0.03) / 0.95, 0., 1.);
      gl_FragColor = vec4(color.rgb * (alpha / max(0.005,color.a)), alpha)*opacity;
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  return program;
}

// A software WebGL driver can be much slower than the 2D mesh renderer,
// especially with two 1080p surfaces. Decide before binding a context to
// the live canvas. Only the boolean is retained, never the renderer name.
let softwareOnly;
function preferCanvas(){
  if(softwareOnly!==undefined)return softwareOnly;
  softwareOnly=false;
  let probe;
  try{
    const surface=document.createElement('canvas');
    surface.width=surface.height=1;
    probe=surface.getContext('webgl2')||surface.getContext('webgl');
    const ext=probe?.getExtension?.('WEBGL_debug_renderer_info');
    if(ext)softwareOnly=/swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render driver/i.test(
      probe.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  }catch{}finally{
    try{probe?.getExtension?.('WEBGL_lose_context')?.loseContext();}catch{}
  }
  return softwareOnly;
}

// Older studio tabs gate preview resizing on this object after a live
// avatar refresh. Keep that API inert until those tabs are reloaded.
const fixedBudget=Object.freeze({scale:1,update:()=>false});

// The studio, transparent window and shared window use different viewports
// but the same solved vertices. Project once and stream a single packed
// buffer to each GL context. Never retain a projection callback or a pose.
class Geometry {
  data=new Float32Array(4*12288);
  layers=[];
  grids=new Map();
  reset(){
    this.ready=false;
    this.length=this.count=0;
  }
  grid(cols,rows){
    const id=cols*1000+rows;
    if(this.grids.has(id))return this.grids.get(id);
    const uv=new Float32Array((cols+1)*(rows+1)*2);
    const indices=new Uint16Array(cols*rows*6);
    let i=0,j=0;
    for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
      uv[i++]=x/cols;
      uv[i++]=y/rows;
      if(x===cols||y===rows)continue;
      const a=y*(cols+1)+x,b=a+cols+1;
      indices[j++]=a;indices[j++]=b;indices[j++]=a+1;
      indices[j++]=b;indices[j++]=b+1;indices[j++]=a+1;
    }
    const grid={uv,indices};
    this.grids.set(id,grid);
    return grid;
  }
  draw=(key,cols,rows,project,opacity=1)=>{
    if(opacity<=0)return;
    const grid=this.grid(cols,rows);
    const layer=this.layers[this.count]??={};
    this.count++;
    layer.key=key;layer.opacity=opacity;layer.grid=grid;
    layer.offset=this.length*4;
    const {uv}=grid;
    const size=this.length+uv.length*2;
    if(size>this.data.length){
      const next=new Float32Array(Math.max(size,2*this.data.length));
      next.set(this.data);
      this.data=next;
    }
    const out=this.data;
    for(let i=0,j=this.length;i<uv.length;i+=2,j+=4){
      const u=uv[i],v=uv[i+1],p=project(u,v);
      out[j]=p.x;out[j+1]=p.y;out[j+2]=u;out[j+3]=v;
    }
    this.length=size;
  };
}

function renderer(canvas, parts) {
  if(preferCanvas()&&canvas.getContext('2d',{willReadFrequently:true}))return canvasRenderer(canvas,parts);
  // All silhouettes come from filtered alpha textures. Draw order handles
  // occlusion, so neither a depth buffer nor multisample render targets
  // are needed for the full-resolution studio and OBS canvases.
  const options={alpha:true,premultipliedAlpha:true,depth:false,stencil:false,antialias:false};
  const modern = canvas.getContext('webgl2',options);
  const gl = modern || canvas.getContext('webgl',options);
  if (!gl) return canvasRenderer(canvas,parts);
  const program = programFor(gl);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  const attributes = gl.getAttribLocation(program,'positionUV');
  gl.enableVertexAttribArray(attributes);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  const viewport = gl.getUniformLocation(program,'viewport');
  const opacityLocation=gl.getUniformLocation(program,'opacity');
  // A turned face is compressed more horizontally than vertically.
  // Sample along that axis rather than blurring fine lashes in both.
  const filter=modern&&gl.getExtension('EXT_texture_filter_anisotropic');
  const samples=filter&&Math.min(4,gl.getParameter(filter.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
  const textures = {};
  const meshes = new Map();

  function bind(key) {
    if (textures[key]) {
      gl.bindTexture(gl.TEXTURE_2D,textures[key]);
      if (key === 'face'||key==='dogFace') {
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,parts[key]);
        // At broadcast scale a mouth can be only a few pixels tall. Keep
        // the filtered levels in sync on every paint, including speech.
        if(modern)gl.generateMipmap(gl.TEXTURE_2D);
      }
      return;
    }
    textures[key] = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,textures[key]);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,parts[key]);
    if (modern) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      if(samples&&(key==='dogFace'||key==='fringe')){
        gl.texParameterf(gl.TEXTURE_2D,filter.TEXTURE_MAX_ANISOTROPY_EXT,samples);
      }
    }
  }

  let gestures;
  function submit(batch,maltese) {
    // Warm every possible gesture on the first paint of each avatar,
    // including on new or restored output contexts. A sudden wave must
    // never have to upload its hand texture or build its mipmap chain.
    const next=maltese?malteseHands:handSprites;
    if(gestures!==next){
      for(const key of next)if(!textures[key])bind(key);
      gestures=next;
    }
    gl.bufferData(gl.ARRAY_BUFFER,batch.data.subarray(0,batch.length),gl.STREAM_DRAW);
    for(let i=0;i<batch.count;i++){
      const {key,opacity,grid,offset}=batch.layers[i];
      bind(key);
      gl.uniform1f(opacityLocation,opacity);
      gl.vertexAttribPointer(attributes,4,gl.FLOAT,false,0,offset);
      if(!meshes.has(grid)){
        const elements=gl.createBuffer();
        meshes.set(grid,elements);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elements);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,grid.indices,gl.STATIC_DRAW);
      }else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,meshes.get(grid));
      gl.drawElements(gl.TRIANGLES,grid.indices.length,gl.UNSIGNED_SHORT,0);
    }
  }

  function begin(x,y,scale,bottom) {
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if(bottom<canvas.height){
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0,canvas.height-bottom,canvas.width,bottom);
    }
    gl.uniform4f(viewport,2*scale/canvas.width,-2*scale/canvas.height,
      x*2/canvas.width - 1,1-y*2/canvas.height);
  }
  return {begin,submit};
}

// Browsers with GPU rendering disabled still use the same animated joints.
function canvasRenderer(canvas,parts) {
  const main=canvas.getContext('2d');
  const blend=document.createElement('canvas');
  const layer=blend.getContext('2d',{willReadFrequently:softwareOnly});
  let scale,originX,originY,clipBottom;
  let clipped=false;
  function begin(x,y,zoom,bottom) {
    if(clipped)main.restore();
    clipped=bottom<canvas.height;
    clipBottom=Math.min(bottom,canvas.height);
    scale=zoom;
    originX=x;
    originY=y;
    main.resetTransform();
    main.clearRect(0,0,canvas.width,canvas.height);
    if(clipped){
      main.save();
      main.beginPath();
      main.rect(0,0,canvas.width,bottom);
      main.clip();
    }
  }

  function draw(key,cols,rows,project,opacity=1) {
    if(opacity<=0)return;
    const image=parts[key];
    const {width,height}=image;
    // A crossfade applies to the completed silhouette, not to overlapping
    // patch edges, otherwise the palm develops a grid while changing pose.
    const ctx=opacity<1?layer:main;
    if(ctx===layer){
      if(blend.width!==canvas.width)blend.width=canvas.width;
      if(blend.height!==canvas.height)blend.height=canvas.height;
      layer.resetTransform();
      layer.clearRect(0,0,canvas.width,canvas.height);
    }
    if(key==='shadow'||key==='sleeve'&&cols===3)cols=rows=1;
    // The nose bulges symmetrically across the centre of the face. A
    // four-corner curvature test can miss it on one side of a shared edge,
    // leaving a crack where its neighbour subdivides. Use matching, even
    // rows and columns here so both patches always agree on the endpoints.
    // Approximation error falls quadratically with cell size. Grow the
    // grid with the square root of zoom, within 6×6 to 20×20 patches.
    // At a sharp turn, adaptive strips on the bang tips can split at
    // different places. Use the same regular grid for hair and shadow.
    const fringe=key==='fringe'||key==='fringeShadow';
    // Matched sleeve rows prevent seams at the elbow in Canvas 2D.
    const sleeve=key==='upper'||key==='lower';
    const faceGrid=sleeve?(scale>.65?10:8):fringe?2*clamp(Math.round(Math.sqrt(88*scale)),4,14):
      key==='dogFace'?2*clamp(Math.round(Math.sqrt(32*scale)),3,10):0;
    // The seam and the cables bend at different rates. Subdividing only
    // one side of a shared edge can cut a slit just beneath the lace.
    const knitGrid=key==='knit'?clamp(Math.ceil(Math.sqrt(34*scale)),3,8):0;
    // A full-width strip cannot follow two shoulders that move differently.
    // Fit small affine patches to all four corners instead. Sample past each
    // edge so even a diagonal wrist has no uncovered anti-aliased pixels.
    function patch(u,v,du,dv,a,b,c,d) {
      const w=du*width,h=dv*height;
      const error=Math.hypot(a.x+d.x-b.x-c.x,a.y+d.y-b.y-c.y)*.25;
      if(!faceGrid && !knitGrid && error*scale>.72 && (du*cols>1 || dv*rows>1)){
        if(du*cols>1 && (du*cols>=dv*rows||dv*rows<=1)){
          const l=project(u+du/2,v),r=project(u+du/2,v+dv);
          patch(u,v,du/2,dv,a,l,c,r);
          patch(u+du/2,v,du/2,dv,l,b,r,d);
        }else{
          const l=project(u,v+dv/2),r=project(u+du,v+dv/2);
          patch(u,v,du,dv/2,a,b,l,r);
          patch(u,v+dv/2,du,dv/2,l,r,c,d);
        }
        return;
      }
      const xx=(b.x-a.x+d.x-c.x)/(2*w),xy=(b.y-a.y+d.y-c.y)/(2*w);
      const yx=(c.x-a.x+d.x-b.x)/(2*h),yy=(c.y-a.y+d.y-b.y)/(2*h);
      const edge=.66/scale+error;
      const ex=Math.min(.25*w,edge/Math.max(.01,Math.hypot(xx,xy)));
      const ey=Math.min(.25*h,edge/Math.max(.01,Math.hypot(yx,yy)));
      const x0=Math.max(0,u*width-ex),y0=Math.max(0,v*height-ey);
      const sw=Math.min(width,(u+du)*width+ex)-x0,sh=Math.min(height,(v+dv)*height+ey)-y0;
      ctx.setTransform(xx*scale,xy*scale,yx*scale,yy*scale,
        originX+(a.x+b.x+c.x+d.x)*.25*scale,originY+(a.y+b.y+c.y+d.y)*.25*scale);
      ctx.drawImage(image,x0,y0,sw,sh,x0-u*width-w/2,y0-v*height-h/2,sw,sh);
    }
    // Keep subdivision budgets low on software-only renderers. Gentle
    // slopes need only a few samples, curved seams refine recursively.
    const nx=knitGrid?knitGrid*2:faceGrid||Math.ceil(cols/8);
    const ny=knitGrid?knitGrid*4+2:faceGrid||Math.ceil(rows/5);
    let prev=Array.from({length:nx+1},(_,i)=>project(i/nx,0));
    for(let j=0;j<ny;j++){
      // The lower hem continues past the portrait. Skip hidden rows
      // once the entire waist has cleared the output boundary.
      if(knitGrid && j>=ny/2 && prev.every(p=>originY+p.y*scale>clipBottom+4))break;
      const next=Array.from({length:nx+1},(_,i)=>project(i/nx,(j+1)/ny));
      for(let i=0;i<nx;i++)patch(i/nx,j/ny,1/nx,1/ny,prev[i],prev[i+1],next[i],next[i+1]);
      prev=next;
    }
    if(ctx===layer){
      main.save();
      main.resetTransform();
      main.globalAlpha=opacity;
      main.drawImage(blend,0,0);
      main.restore();
    }
  }
  return {begin,draw};
}

// Fit outstretched hands in broadcast space without rescaling the avatar
// or feeding a corrected wrist back into the next camera measurement.
export function fitStageArms(arms,settings,width,height,viewport){
  if(settings.avatar!==1||settings.wideArms||!Number.isFinite(settings.placeSize)||
     !arms.some(a=>a.raise>0)||!width||!height)return arms;
  const {x,scale}=viewport??projection(width,height,{broadcast:true},settings);
  const left=-x/scale+23,right=(width-x)/scale-23;
  return arms.map(arm=>{
    if(!arm.raise||arm.wrist.x>left+420&&arm.wrist.x<right-420)return arm;
    const points=arm.landmarks();
    let hi=-Infinity,lo=Infinity;
    for(const p of points){hi=Math.max(hi,p.x);lo=Math.min(lo,p.x);}
    const side=hi>right?1:lo<left?-1:0;
    if(!side)return arm;
    const edge=side>0?right:left,over=side>0?hi-right:left-lo;
    const {elbow,wrist}=arm;
    // Fold at the elbow first. The cuff and all digits share one rigid
    // rotation, preserving both link length and the wrist bend.
    const outward=(wrist.x-elbow.x)*side;
    const turn=-side*Math.min(.98,over/460)*ease((elbow.y-wrist.y+60)/210)*ease((outward+40)/160);
    const c=Math.cos(turn),s=Math.sin(turn);
    const turnX=p=>elbow.x+(p.x-elbow.x)*c-(p.y-elbow.y)*s;
    let residual=0;
    for(const p of points)residual=Math.max(residual,side*(turnX(p)-edge));
    // A near-horizontal palm can still touch the border. Bring the
    // forearm in together, keeping the shoulder seam pinned.
    const dx=-side*residual;
    return Object.assign(Object.create(arm),{
      elbow:{x:elbow.x+dx,y:elbow.y},
      wrist:{x:turnX(wrist)+dx,y:elbow.y+(wrist.x-elbow.x)*s+(wrist.y-elbow.y)*c},
      handAngle:arm.handAngle+turn,forearm:arm.forearm+turn
    });
  });
}

// The wide view keeps a fixed scale, including during a wave. Pointer
// inversion and broadcast rendering must use the same crop as the preview.
export function projection(w,h,view,settings){
  const zoom=view.zoom??1;
  const extra=headroom(settings);
  // Allow room for wider ears, hair or sleeves at a corner. Keep the
  // existing stage anchor until the enlarged silhouette reaches the edge.
  const shape=proportions(settings);
  const dog=settings.avatar===1;
  const radius=settings.wideArms?1250:shape?
    Math.max(552,(dog?460:520)*shape.width,(dog?502:535)*Math.max(shape.shoulders,shape.bodyWidth)):552;
  const eyeSpan=700*Math.max(1,shape?.width??1);
  // At extreme zoom a narrow window may be smaller than the face itself.
  // Reserve the horizontal range of the eyes and the vertical range from
  // the crown through the mouth, including a little room for head motion.
  const fit=base=>Math.min(base*zoom,w/eyeSpan,h/(670+extra));
  function constrain(x,y,scale){
    const half=Math.min(w/2,scale*radius);
    const center=clamp(x+552*scale,half,w-half);
    // Never expose the cut edge of the bodice. Once the portrait fills
    // the canvas vertically, pan within the headroom of a close-up.
    const waist=h-1440*scale;
    const headroom=clamp(-waist,0,(60+extra)*scale);
    return {
      x:center-552*scale,
      y:clamp(y,Math.max(waist,headroom),h-610*scale),
      scale
    };
  }
  // Portrait windows are positioned by the operating system. Reserve
  // headroom for turns and crop at the lower torso, flush to the bottom.
  // Wide-arm mode still needs the full span of both hands.
  const portrait=view.desktop&&!Number.isFinite(settings.placeSize);
  if(portrait&&!settings.wideArms){
    const scale=Math.min(w/(942+2*(radius-552)),h/(1320+extra));
    return {x:w*.5-552*scale,y:h-1200*scale,scale};
  }
  if(view.broadcast || view.desktop){
    const height=portrait?h:h*.353;
    if(Number.isFinite(settings.placeSize)){
      // At 100%, the 16:9 reference portrait occupies 35.3% of the
      // stage height. Toggling the sidebar changes the available width,
      // not the selected scale. Move the anchor inward to fit the arms
      // before limiting a span too wide even for a centred portrait.
      const span=settings.wideArms?2500:eyeSpan;
      const scale=Math.min(height/1440*clamp(settings.placeSize,.35,2.5),w/span,h/(1440+extra));
      // Maltese has narrower shoulders and ears than the long-haired rig.
      // Let the last part of the bar use that spare room. Keep room for
      // the selected proportions and the full hand span during wide gestures.
      const edge=dog&&!settings.wideArms?Math.max(478,460*(shape?.width??1),
        502*Math.max(shape?.shoulders??1,shape?.bodyWidth??1)):radius;
      const half=Math.min(w/2,scale*edge);
      const anchor=clamp(w*(settings.placeX??.922),half,w-half);
      const bottom=clamp(h*(settings.placeY??1),(1440+extra)*scale,h+830*scale);
      return {x:anchor-552*scale,y:bottom-1440*scale,scale};
    }
    // The native window is already placed and sized by the OS. The OBS
    // browser source instead covers the entire scene, including transparent
    // space around the avatar where the sleeves and hands can move.
    const center=portrait ? .5 : .922;
    const width=portrait?w:w*.138;
    const span=settings.wideArms?2*(1-center)*w/2500:width/1000;
    const base=Math.min(span,height/1440);
    const scale=fit(base);
    const x=(center+(view.x??0))*w-scale*552;
    const y=(1+(view.y??0))*h-scale*1440+
      ((settings.position??7)-7)*.01*Math.min(height,scale*1440);
    return constrain(x,y,scale);
  }
  const scale=fit(Math.min(w/(settings.wideArms?2500:1086+2*(radius-552)),h/(1525+extra)));
  const x=w*.5-scale*552+(view.x??0)*w;
  const y=h-scale*1440+Math.max(0,scale*1525-h)*.925+(view.y??0)*h+
    (settings.position??7)/100*(settings.wideArms?Math.min(h,scale*1525):h);
  return constrain(x,y,scale);
}

export async function createModel(canvas,preferred='lunaria',{prefix='',staged=false}={}) {
  // Opening a Maltese broadcast must not fetch Lunaria's portrait.
  const parts = await loadParts(preferred==='maltese'?sharedHands:initialPaths,prefix);
  function garment(rig,draw){
    const mode=rig.settings.wardrobe;
    if(mode!==1&&mode!==2)return;
    const key=mode===1?'midnight':'rose';
    parts[key]??=cape(mode===2);
    const top=rig.settings.avatar===1?677:639;
    draw(key,32,20,(u,v)=>{
      const pt=rig.torso(143+818*u,top+394*v);
      const sway=rig.waist.angle()*rig.settings.dress/70;
      return {x:pt.x+Math.sin(sway)*48*v*v,y:pt.y+rig.breath*1.3*v*v};
    });
  }
  // The ivory bodice ends at the cap sleeves. The rig supplies both
  // arm segments, so the silhouette remains clear during a high wave.
  let face,previewFace;
  function prepareFace(){
    face=makeFace(parts);
    parts.face=face.canvas;
  }
  if(parts.head)prepareFace();
  const chain = document.createElement('canvas');
  chain.width = 24;
  chain.height = 192;
  const metal = chain.getContext('2d');
  for (let y=12;y<192;y+=24) {
    metal.beginPath();
    metal.ellipse(12,y,6,13,0,0,Math.PI*2);
    metal.lineWidth=5;
    metal.strokeStyle='#967f99';
    metal.stroke();
    metal.lineWidth=2.7;
    metal.strokeStyle='#fff5e8';
    metal.stroke();
  }
  parts.chain = chain;
  // A diffuse contact shadow follows the underside of the jaw in neck
  // coordinates. It softens the join without darkening the hair behind it.
  const shadow=document.createElement('canvas');
  shadow.width=196;
  shadow.height=140;
  const shade=shadow.getContext('2d');
  shade.scale(98,70);
  shade.translate(1,1);
  const falloff=shade.createRadialGradient(0,0,.16,0,0,1);
  falloff.addColorStop(0,'rgba(137,48,65,.29)');
  falloff.addColorStop(.56,'rgba(178,79,89,.16)');
  falloff.addColorStop(1,'rgba(190,97,104,0)');
  shade.fillStyle=falloff;
  shade.fillRect(-1,-1,2,2);
  parts.shadow=shadow;
  const geometry=new Geometry();
  let primary=renderer(canvas,parts);
  let lost=false,driver,live,mirror,disposed=false;
  function status(label){
    if(staged||disposed)return;
    const node=document.getElementById?.('rigStatus');
    if(node)node.textContent=label;
  }
  function fallback(){
    driver=null;
    live?.dispose();
    live=null;
    status('Live2D 연결 실패 · 기본 모션 사용 중');
  }
  let generation=0,requested='';
  function connect(id){
    if(typeof window==='undefined'||id===requested)return;
    requested=id;
    const ticket=++generation;
    live?.dispose();
    live=driver=null;
    status('Live2D 연결 중…');
    return loadLunaria(id,prefix).then(core=>{
      if(ticket!==generation)return core.dispose();
      live=core;
      driver=bindLunaria(core);
      status('Live2D 연결됨');
    }).catch(error=>{
      if(ticket===generation)fallback();
      if(staged)throw error;
    });
  }
  function dropGPU(el){
    if(!el)return;
    const gl=el.getContext('webgl2')||el.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  function releaseMirror(){
    if(mirror)dropGPU(mirror.canvas);
    mirror=null;
  }
  // Render the same solved pose on a dedicated display surface. No studio
  // preview, user-selected background, game, or camera is copied here.
  let shared,sharedHead,sharedRig,sharedFit,sharedShape,sharedArms;
  function releaseShared(){
    if(shared)dropGPU(shared.canvas);
    shared=sharedHead=sharedRig=sharedFit=sharedShape=sharedArms=null;
  }
  function renderShared(rig,target,layout){
    if(lost||disposed||rig!==sharedRig||!sharedHead)throw Error('No avatar frame');
    if(shared&&target!==shared.canvas)throw Error('Unexpected share target');
    shared??={canvas:target,...renderer(target,parts)};
    const scale=Math.min(target.width/2600,target.height/(1570+headroom(rig.settings)));
    const centered={x:target.width/2-552*scale,y:target.height-1440*scale,scale};
    paint(target,layout?{broadcast:true}:{viewport:centered},rig,sharedHead,shared);
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    generation++;
    if(typeof window!=='undefined')window.removeEventListener?.('pagehide',hide);
    canvas.removeEventListener?.('webglcontextlost',onLoss);
    canvas.removeEventListener?.('webglcontextrestored',restore);
    live?.dispose();live=driver=null;
    releaseShared();
    releaseMirror();
    dropGPU(canvas);
  }
  const hide=e=>{if(!e.persisted)dispose();};
  const onLoss=e=>{e.preventDefault();lost=true;};
  const restore=()=>{
    primary=renderer(canvas,parts);
    lost=false;
  };
  if(typeof window!=='undefined')window.addEventListener('pagehide',hide);
  canvas.addEventListener('webglcontextlost',onLoss);
  canvas.addEventListener('webglcontextrestored',restore);

  let dog,active=false;
  async function select(id){
    if(id!=='maltese'&&!face){
      Object.assign(parts,await loadParts(portrait,prefix));
      prepareFace();
    }
    if(id==='maltese'&&!dog){
      Object.assign(parts,await loadParts(maltesePaths,prefix));
      // Split the knit at the elbow with a shared overlap for bends.
      for(const [key,start,end] of [['upper',.16,.63],['lower',.50,1]]){
        const crop=document.createElement('canvas'),img=parts.cuff;
        crop.width=img.width;
        crop.height=Math.round(img.height*(end-start));
        const layer=crop.getContext('2d',{willReadFrequently:softwareOnly});
        const w=crop.width,h=crop.height;
        // Keep a rounded cap on each side of the flexing elbow.
        layer.beginPath();
        // Round the whole seam, tangent to the sides of the puffy
        // sleeve. A clipped rectangle left two square tabs at the elbow.
        if(key==='lower'){
          layer.moveTo(0,h);
          layer.lineTo(0,.32*h);
          layer.bezierCurveTo(0,.11*h,.21*w,0,.53*w,0);
          layer.bezierCurveTo(.83*w,0,w,.12*h,w,.32*h);
          layer.lineTo(w,h);
        }else{
          layer.moveTo(0,0);
          layer.lineTo(0,.68*h);
          layer.bezierCurveTo(0,.89*h,.2*w,h,.49*w,h);
          layer.bezierCurveTo(.8*w,h,w,.89*h,w,.68*h);
          layer.lineTo(w,0);
        }
        layer.closePath();
        layer.clip();
        layer.drawImage(img,0,-Math.round(start*img.height));
        parts[key]=crop;
      }
      dog=makeMaltese(parts,softwareOnly);
      parts.dogFace=dog.face;
    }
    active=id==='maltese';
    const pending=connect(active?'maltese':'lunaria');
    if(staged)await pending;
  }
  function thumbnail(target,style,settings) {
    const shape=proportions(settings);
    if(active)return dog.thumbnail(target,style,shape);
    target.width = 200;
    target.height = 200;
    const ctx = target.getContext('2d');
    if(shape){
      const aspect=shape.width/shape.height;
      ctx.translate(100,100);
      ctx.scale(Math.min(aspect,1),Math.min(1/aspect,1));
      ctx.translate(-100,-100);
    }
    ctx.scale(.215,.215);
    ctx.translate(-233,-194);
    ctx.drawImage(parts.hairBack,-355,-90,2100,2800);
    ctx.drawImage(parts.head,0,0);
    // Keep the live texture intact while regenerating the gallery.
    previewFace??=makeFace(parts);
    ctx.drawImage(previewFace.paint(express(rest,style),false,shape),380,490);
    ctx.drawImage(parts.earL,373,820,90,195);
    ctx.drawImage(parts.earR,932,820,90,195);
  }

  function render(rig,view,target=null,viewport=null) {
    sharedRig=sharedHead=null;
    geometry.reset();
    if(lost||disposed){
      if(staged)throw Error('Renderer unavailable');
      return;
    }
    if(!requested)connect(active?'maltese':'lunaria');
    let frame;
    if(driver){
      try{frame=driver(rig);}catch(error){if(staged)throw error;fallback();}
    }
    const head=frame?.head??rig.head.bind(rig);
    // The eyes, brows, lips and tracking markers sit on the skull.
    // Only the illustrated head layer should inherit the fringe motion.
    const shape=sharedShape=proportions(rig.settings);
    const fit=sharedFit=fitRig(rig,shape);
    const stage=target??(view?.broadcast?canvas:null);
    const arms=fit?.arms??rig.arms;
    sharedArms=stage?fitStageArms(arms,rig.settings,stage.width,stage.height,viewport):arms;
    rig.trackedHead=fit?(u,v)=>fit.marker(head,u,v):(u,v)=>head(u,v,false);
    const pose={...(frame?.pose??rig.pose)};
    pose.gazeX=clamp(pose.gazeX+rig.idleGaze*(1-Math.abs(pose.gazeX)),-1,1);
    if(active)dog.paint(pose,rig,undefined,shape);
    else face.paint(pose,!primary.submit,shape);
    sharedHead=head;
    sharedRig=rig;
    // Both windows share a single face paint and Cubism update. The
    // secondary renderer receives only the avatar layers.
    if(view)paint(canvas,view,rig,head,primary);
    if(target!==mirror?.canvas)releaseMirror();
    if(target){
      mirror??={canvas:target,...renderer(target,parts)};
      paint(target,viewport?{viewport}:{broadcast:true},rig,head,mirror);
    }
  }
  function paint(canvas,view,rig,head,surface){
    const w = canvas.width, h = canvas.height;
    const {x,y,scale}=view.viewport??projection(w,h,view,rig.settings);
    const crop=!!view.viewport||((view.broadcast||view.desktop)&&Number.isFinite(rig.settings.placeSize));
    surface.begin(x,y,scale,crop?Math.round(y+1440*scale):h);
    // The software renderer subdivides in screen space at its own scale.
    if(!surface.submit)return paintLayers(rig,head,surface.draw);
    // Solve the full mesh once per frame regardless of viewport order.
    if(!geometry.ready){
      paintLayers(rig,head,geometry.draw);
      geometry.ready=true;
    }
    surface.submit(geometry,active);
  }
  function paintLayers(rig,head,draw){
    draw=fitLayers(draw,sharedFit);
    const jewelry = rig.settings.jewels/72;
    const dangle = (key, root, angle, width, height, pivot) => {
      const sin = Math.sin(angle), cos = Math.cos(angle);
      draw(key,1,1,(u,v) => {
        const x = (u-.5)*width, y = (v-pivot)*height;
        return {x:root.x+x*cos+y*sin,y:root.y+y*cos-x*sin};
      });
    };

    if(active)drawMaltese(draw,rig,head,false,null,sharedShape);
    else draw('hairBack',32,48,(u,v)=>rig.rear(u*1086,v*1448));
    // Tuck a lowered sleeve under the lace in either resting pose. Follow
    // the moving wrist so the layer does not flip on a camera dropout.
    const under=arm=>Math.max(ease((arm.behind-.27)/.58),
      ease((arm.wrist.y-arm.shoulder.y-470)/155)*
      ease(((arm.wrist.x-arm.shoulder.x)*arm.side+180)/150));
    function costume(key,cols,rows,project,alpha){
      if(!active)return draw(key,cols,rows,project,alpha);
      if(key==='palm')return draw('pad',cols,rows,project,alpha);
      if(key!=='sleeve')return draw(key,cols,rows,project,alpha);
      const upper=rows===10;
      draw(upper?'upper':'lower',8,20,(u,v)=>{
        const t=upper?.16+.47*v:.50+.50*v;
        // Follow the knitted centreline including the bend near the
        // elbow. A straight line between the two ends offsets the seam.
        // The wide cable follows a shallow arc. Most of the taper is
        // in the last ten percent, just above the ribbon on the wrist.
        const centre=.682-.213*ease((t-.20)/.46)-.202*ease((t-.765)/.12);
        const puff=1.23+.43*(1-ease((t-.18)/.32))+.11*ease((t-.74)/.14);
        return project(.5+(u-centre)*puff,upper?v:1-v);
      },alpha);
    }
    function drawArm(arm,back){
      const opacity=back?under(arm):1-under(arm);
      if(opacity>=1)arm.draw(costume);
      else if(opacity>0)arm.draw((key,cols,rows,project,alpha=1)=>
        costume(key,cols,rows,project,alpha*Math.sqrt(opacity)));
    }
    const arms=sharedArms;
    for (const arm of arms){
      arm.drawUpper(costume);
      drawArm(arm,true);
    }
    if(active)drawMaltese(draw,rig,head,true,r=>garment(r,draw),sharedShape,dog.fringeMesh);
    else {
      draw('torso',64,80,(u,v)=>rig.torso(u*1086,v*1448));
      garment(rig,draw);
      draw('shadow',10,14,(u,v)=>rig.frame(552+(u-.5)*143,563+v*92));
      for (let i=0; i<2; i++) {
        draw(i?'lockR':'lockL',7,36,(u,v)=>rig.lock(i,u,v));
      }
      draw('head',44,40,(u,v)=>head(u*1378,v*1142));
      draw('face',32,26,(u,v)=>head(380+u*644,490+v*544,false));
      let previousEnd;
      for (let i=0;i<2&&rig.settings.accessory!==0;i++) {
        const point = rig.pins[i];
        const length = i ? 31 : 47;
        const swing = rig.pin[i].angle() * jewelry * rig.settings.hairpin / 78;
        // Limit the short pendant's inward swing so that the two stones
        // retain clearance, while keeping both chain lengths constant.
        const min = previousEnd ? Math.asin(clamp((previousEnd.x + 16 - point.x)/length,-.72,.72)) : -.68;
        const angle = clamp(swing,min,.68);
        const end = {x:point.x+Math.sin(angle)*length,y:point.y+Math.cos(angle)*length};
        previousEnd = end;
        if(rig.settings.accessory!==2){
          dangle('chain',point,angle,5,length-5,0);
          dangle('drop',end,angle,24,31,.52);
        }
        draw(i?'earR':'earL',4,22,(u,v)=>rig.earring(i,u,v));
      }
    }
    const [left,right]=arms;
    if(rig.nearest===rig.arms[0]){drawArm(right,false);drawArm(left,false);}
    else {drawArm(left,false);drawArm(right,false);}
  }
  function activate(){
    if(!live||!driver||lost||disposed)throw Error('Live2D unavailable');
    staged=false;
    status('Live2D 연결됨');
  }
  return {render,thumbnail,select,releaseMirror,renderShared,releaseShared,dispose,activate,budget:fixedBudget};
}
