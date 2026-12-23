// Synthetic tracking samples for joint and transition tests.
const fingers = {
  palm:[1,1,1,1,1], peace:[0,1,1,0,0], point:[0,1,0,0,0],
  thumb:[1,0,0,0,0], fist:[0,0,0,0,0], together:[1,1,1,1,1]
};
export function gestureDemo(style,t) {
  if (!style) return [];
  const wave = Math.sin(t*7.2), slow = Math.sin(t*2.6);
  const hand = (side,pose,x,y,angle,back=false)=>({
    style:pose, extended:fingers[pose], facing:back ? -side:side, spread:pose==='together'?0:.9,
    x:side*x, y, angle:side*angle
  });
  const pair = (...args)=>[-1,1].map(side=>hand(side,...args));
  switch(style) {
    case 'flower':return pair('together',.135,.633+.016*slow,.91+.04*slow);
    case 'pat':return [null,hand(1,'together',.57+.19*slow,-.97+.041*Math.cos(t*5.2),-1.56+.11*slow,true)];
    case 'cross':return pair('together',-.29-.23*slow,1.56+.14*slow,-1.03,true);
    case 'heart':return [hand(-1,'together',.49,1.63+.06*slow,-1.12,true),null];
    case 'stretch':return pair('palm',1.87+.25*slow,.38-.88*slow,.44+.34*slow);
    case 'both':return pair('palm',1.18+wave*.12,.8+.12*slow,.49*Math.sin(t*7.2-.6));
    default:return [null,hand(1,style,1.18+(style==='palm'?wave*.18:0),.78+.065*slow,
      .06+(style==='palm'?.53*Math.sin(t*7.2-.6):.09*slow))];
  }
}
