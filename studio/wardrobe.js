// Shoulder pieces are authored in garment coordinates, then attached to
// the same deformer as the bodice. No external texture requests.
export function cape(rose){
  const layer=document.createElement('canvas');
  layer.width=960;layer.height=464;
  const c=layer.getContext('2d');
  c.translate(480,0);
  c.scale(1.12,1.12);
  const edge=rose?'#682c47':'#181333',thread=rose?'#ffdfbd':'#fee7b0';
  const cloth=c.createLinearGradient(0,0,0,300);
  const colors=rose?['#fbc4b7','#c36578','#ea97a0','#853e5a']:['#8885ba','#3f4083','#635dac','#211d4e'];
  colors.forEach((color,i)=>cloth.addColorStop([0,.39,.58,1][i],color));
  function path(d,fill,stroke,width=2){
    const p=new Path2D(d);
    if(fill){c.fillStyle=fill;c.fill(p);}
    if(stroke){c.lineWidth=width;c.strokeStyle=stroke;c.stroke(p);}
    return p;
  }
  const bead=(x,y,r)=>{
    c.beginPath();c.arc(x,y,r,0,Math.PI*2);
    c.fillStyle=thread;c.fill();
    c.beginPath();c.arc(x-r*.25,y-r*.3,r*.53,0,Math.PI*2);
    c.fillStyle='#fff9ee';c.fill();
  };
  for(const side of [1,-1]){
    c.save();
    c.scale(side,1);
    const bottom=rose?'C327 264 263 256 214 245 C121 230 59 175 -1 131':
      'C293 293 130 269 -1 131';
    const cape=path('M-1 119 Q150 113 298 35 Q331 17 352 76 Q394 179 386 255 '+bottom+' Z',cloth,edge,3.6);
    c.save();c.clip(cape);
    for(let j=0;j<11;j++){
      const x=66+j*32;
      const y=129-.0008*x*x;
      path('M'+x+' '+y+' q4 103 50 190 q-24 -115 -22 -204 Z',j%2?'#27163226':'#fff6eb18');
    }
    c.restore();
    c.lineJoin='round';
    path('M0 126 Q154 117 301 43 Q331 27 346 80',null,thread,4);
    path('M0 133 Q155 124 300 51 Q328 36 341 81',null,edge,1.7);
    const hem=rose?'M15 135 C154 239 201 245 382 244':'M13 134 C128 242 291 282 380 245';
    path(hem,null,thread,4);
    c.save();c.translate(0,-8);path(hem,null,thread,1.5);c.restore();
    if(rose){
      for(let j=0;j<6;j++){
        const x=98+46*j,y=130+Math.sin((j+1)/6*Math.PI)*21;
        c.save();c.translate(x,y);c.rotate(-.44+j*.09);
        path('M0 11 Q-20 -3 -7 -8 Q-3 -10 0 -4 Q8 -14 11 -5 Q14 0 0 11',thread);
        c.restore();
      }
      path('M-5 143 Q67 260 77 358 L49 343 L31 377 Q25 247 -12 168',cloth,edge,3);
      path('M0 128 Q105 65 116 122 Q140 208 82 195 Q43 192 0 152',cloth,edge,3);
      path('M13 140 Q104 90 110 125 M12 146 Q73 139 91 173',null,'#ffdfc679',5);
    }else{
      for(let j=0;j<14;j++){
        const x=69+((j*53)%275),y=122+((j*71)%67)+Math.max(0,150-x)*-.42;
        if(j%3===0){
          c.save();c.translate(x,y);
          path('M0 -13 Q2 -2 10 0 Q2 2 0 13 Q-2 2 -10 0 Q-2 -2 0 -13',thread);
          c.restore();
        }else bead(x,y,j%2?2.2:3.2);
      }
    }
    for(let i=1;i<=13;i++){
      const t=i/14;
      bead(36+278*t,139+101*t-148*t*t,2.2);
    }
    c.restore();
  }
  path('M0 103 L34 137 L0 186 L-34 137 Z','#84633f',edge,3);
  path('M0 107 L30 137 L0 181 L-30 137 Z',thread);
  path('M0 115 L22 138 L0 170 L-22 138 Z',rose?'#a82b54':'#3845ac','#fff4de',3);
  path('M0 115 L22 138 L0 146 L-22 138 Z','#ffffff4f');
  path('M0 146 L22 138 L0 170 Z','#ffffff82');
  bead(-6,132,5);
  return layer;
}
