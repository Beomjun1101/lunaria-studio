const clamp=x=>Math.max(0,Math.min(1,x));
const follow=(value,target,dt,seconds)=>target+(value-target)*Math.exp(-dt/seconds);

// Read short windows of the original microphone signal on the studio's
// render clock. Only the resulting mouth pose leaves this module.
export class SpeechMouth {
  constructor(analyser,sampleRate){
    // About 40 ms at common microphone rates. Disable FFT smoothing here
    // so we can give the jaw and lip rounding different response times.
    analyser.fftSize=2**Math.round(Math.log2(sampleRate*.04));
    analyser.smoothingTimeConstant=0;
    this.analyser=analyser;
    this.binHz=sampleRate/analyser.fftSize;
    this.bins=new Float32Array(Math.min(analyser.frequencyBinCount,Math.ceil(8500/this.binHz)));
    this.reset();
  }

  reset(){
    this.jaw=this.round=this.onset=this.hold=0;
    this.floor=.0007;
    this.peak=.036;
  }

  read(dt,muted=false){
    dt=Number.isFinite(dt)?Math.max(0,Math.min(.12,dt)):1/32;
    let rumble=0,vowel=0,voice=0,hiss=0,peak=0,peakBin=0;
    const {bins,binHz}=this;
    if(!muted){
      this.analyser.getFloatFrequencyData(bins);
      for(let i=1;i<bins.length;i++){
        const db=bins[i];
        if(!Number.isFinite(db)||db< -120)continue;
        const power=10**(Math.min(db,0)/10),hz=i*binHz;
        if(hz<85)rumble+=power;
        else if(hz>4200)hiss+=power;
        else{
          voice+=power;
          if(hz<650)vowel+=power;
          if(power>peak){peak=power;peakBin=i;}
        }
      }
    }
    // A voice has energy beyond its strongest peak. Avoid treating hum,
    // broad breath noise and short impacts as a sustained vowel.
    let secondaryDb=-Infinity;
    if(peak>0){
      for(let i=Math.ceil(250/binHz);i*binHz<=4200&&i<bins.length;i++){
        if(Math.abs(i-peakBin)>2&&Number.isFinite(bins[i]))
          secondaryDb=Math.max(secondaryDb,bins[i]);
      }
    }
    const secondary=10**(Math.min(0,secondaryDb)/10);
    const level=Math.sqrt(voice*6.5);
    const voiced=voice>rumble*.65+hiss*.8 && vowel>voice*.075 &&
      peak>voice*.053 && secondary>voice*.005;
    const threshold=Math.max(.0018,this.floor*(this.hold>0?1.55:2.3));
    const sound=voiced&&level>threshold;
    if(!sound&&!this.hold){
      const ambient=Math.min(.018,level);
      this.floor=follow(this.floor,ambient,dt,ambient>this.floor?.42:.16);
    }
    // Confirm onset on consecutive windows, then bridge a short consonant
    // or breath without repeatedly closing and reopening the mouth.
    this.onset=sound?this.onset+Math.min(.032,dt):0;
    if(sound&&(this.hold>0||this.onset>=.04))this.hold=.095;
    else this.hold=Math.max(0,this.hold-dt);
    const speaking=this.hold>0;
    const active=speaking&&sound;
    this.peak=Math.max(active?level:0,follow(this.peak,.022,dt,.96));
    const loudness=clamp((level-this.floor)/Math.max(.012,this.peak-this.floor));
    const jaw=active?.09+.70*Math.sqrt(loudness):speaking?.10:0;
    const round=active?(.04+.43*clamp((vowel/voice-.31)/.66))*Math.sqrt(loudness):0;
    this.jaw=follow(this.jaw,jaw,dt,jaw>this.jaw?.042:.056);
    this.round=follow(this.round,round,dt,.073);
    if(!speaking&&this.jaw<.008)this.jaw=this.round=0;
    return {jaw:this.jaw,round:this.round,speaking};
  }
}
