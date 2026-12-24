// Mono input. Attenuate persistent energy in individual frequency bands,
// never gate a sentence on the overall level of the microphone.
const size=1024,hop=size/2,bins=hop+1;
const windowFn=new Float64Array(size),reverse=new Uint16Array(size);
const cos=new Float64Array(hop),sin=new Float64Array(hop);
for(let i=0;i<size;i++){
  windowFn[i]=Math.sin(Math.PI*(i+.5)/size);
  reverse[i]=(reverse[i>>1]>>1)|((i&1)*hop);
  if(i<hop){
    cos[i]=Math.cos(2*Math.PI*i/size);
    sin[i]=Math.sin(2*Math.PI*i/size);
  }
}

// In-place radix-2 transform. Tables and all scratch buffers are allocated
// outside process(). Normalization is folded into the synthesis window.
function fft(re,im,inverse){
  for(let i=1;i<size;i++){
    const j=reverse[i];
    if(i>=j)continue;
    const a=re[i],b=im[i];re[i]=re[j];im[i]=im[j];re[j]=a;im[j]=b;
  }
  for(let half=1;half<size;half*=2){
    const stride=hop/half;
    for(let start=0;start<size;start+=2*half){
      for(let i=start,k=0;i<start+half;i++,k+=stride){
        const j=i+half,c=cos[k],s=inverse?sin[k]:-sin[k];
        const a=c*re[j]-s*im[j],b=c*im[j]+s*re[j];
        re[j]=re[i]-a;im[j]=im[i]-b;
        re[i]+=a;im[i]+=b;
      }
    }
  }
}

class VoiceNoiseReduction extends AudioWorkletProcessor {
  static get parameterDescriptors(){
    return [{name:'enabled',defaultValue:0,minValue:0,maxValue:1,automationRate:'k-rate'}];
  }
  constructor(){
    super();
    this.input=new Float32Array(size);
    this.re=new Float64Array(size);
    this.im=new Float64Array(size);
    this.output=new Float32Array(hop);
    this.tail=new Float32Array(hop);
    this.dry=new Float32Array(hop);
    this.power=new Float64Array(bins);
    this.energy=new Float64Array(bins);
    this.sum=new Float64Array(bins);
    this.prev=new Float64Array(bins);
    this.older=new Float64Array(bins);
    this.noise=new Float64Array(bins);
    this.gain=new Float64Array(bins).fill(1);
    this.hold=new Float64Array(bins);
    this.block=Math.max(4,Math.round(.18*sampleRate/hop));
    this.hz=sampleRate/size;
    this.decay=Math.exp(-hop/(.13*sampleRate));
    this.close=1-Math.exp(-hop/(.08*sampleRate));
    this.fadeStep=1/(.015*sampleRate);
    this.frames=this.pos=this.mix=this.speechHold=this.fricativeHold=0;
  }

  analyse(){
    const {re,im,input,power,energy,sum,prev,older,noise,gain,hold,hz}=this;
    for(let i=0;i<size;i++)re[i]=input[i]*windowFn[i];
    im.fill(0);
    fft(re,im,false);
    for(let k=0;k<bins;k++)power[k]=re[k]*re[k]+im[k]*im[k];

    // Require a sound to persist across three windows before learning it.
    // A brief syllable in any one of them cannot raise the noise estimate.
    const ready=++this.frames>=3*this.block;
    const end=this.frames%this.block===0;
    for(let k=0;k<bins;k++){
      const band=(power[Math.max(0,k-1)]+2*power[k]+power[Math.min(hop,k+1)])*.25;
      energy[k]+=.44*(band-energy[k]);
      sum[k]+=band;
      if(end){
        const now=sum[k]/this.block;
        noise[k]=Math.min(now,prev[k],older[k]);
        older[k]=prev[k];prev[k]=now;sum[k]=0;
      }
    }
    if(ready){
      // Look for speech relative to this room, never a fixed dB threshold.
      // Concentrated peaks keep a held vowel protected even after the
      // noise estimate catches up. Exclude mains hum from this decision.
      let current=0,background=0,peak=0;
      const high=Math.min(hop,Math.ceil(3600/hz));
      for(let k=Math.ceil(190/hz);k<=high;k++){
        current+=energy[k];
        background+=noise[k];
        if(k*hz>=210)peak=Math.max(peak,energy[k]);
      }
      // A 96 kHz device puts twice as much broadband energy into each
      // FFT bin. Do not let a fan repeatedly trigger the vowel guard.
      const concentration=.115*Math.max(1,hz/(48000/size));
      const speaking=current>1e-22&&(current>2.65*background||peak>concentration*current);
      const elapsed=hop/sampleRate;
      // A weak final syllable can follow a breath or a short pause.
      this.speechHold=speaking ? .53 : Math.max(0,this.speechHold-elapsed);
      const tailGuard=Math.min(1,this.speechHold/.17);
      // An initial fricative can precede any voiced energy. Compare a
      // whole treble band to this room. Open only the high frequencies
      // for a short interval, leaving steady low frequencies suppressed.
      let treble=0,ambient=0;
      const top=Math.min(hop,Math.ceil(10500/hz));
      for(let k=Math.ceil(4000/hz);k<=top;k++){
        treble+=power[k];
        ambient+=noise[k];
      }
      this.fricativeHold=treble>1.75*ambient+1e-22 ? .07 : Math.max(0,this.fricativeHold-elapsed);
      const highGuard=Math.max(tailGuard,Math.min(1,this.fricativeHold/.035));
      // Distinguish persistent rumble from a low sustained note.
      const low=noise[Math.round(60/hz)];
      const rumble=low>1.12*noise[Math.ceil(120/hz)]&&low>3*noise[Math.round(230/hz)];
      for(let k=0;k<bins;k++){
        const hzHere=k*hz;
        const voice=hzHere>=(rumble?165:80)&&hzHere<=9500;
        // Protect new energy immediately, including weak consonants and
        // harmonics that stand out even during a long, steady vowel.
        const ratio=energy[k]/(noise[k]+1e-24);
        let protect=Math.min(1,Math.max(0,(ratio-1.8)/1.8));
        if(voice){
          const left=energy[Math.max(0,k-4)],right=energy[Math.min(hop,k+4)];
          const contrast=energy[k]/(.5*(left+right)+1e-24);
          protect=Math.max(protect,Math.min(1,Math.max(0,(contrast-2.7)/3)));
        }
        hold[k]=Math.max(protect,hold[k]*this.decay);
        // Even in a band labelled entirely as noise, retain part of the
        // signal. Low rumble can be reduced more than the speech region.
        // Keep the onset of a quiet vowel audible before the detector
        // has enough evidence, leaving the lowest hum bins alone.
        const vowelBand=k>=3&&hzHere>=165&&hzHere<=750;
        const floor=vowelBand ? .76 : voice ? .44 : .28;
        const guard=hzHere>=80&&hzHere<=20000 ? (hzHere>=3500?highGuard:tailGuard)*.94 : 0;
        const target=Math.max(guard,floor+(1-floor)*hold[k]);
        gain[k]+=(target-gain[k])*(target>gain[k] ? .96 : this.close);
      }
      for(let k=0;k<bins;k++){
        // Link adjacent bins so that harmonics don't develop sharp holes.
        const g=Math.max(gain[k],.88*gain[Math.max(0,k-1)],.88*gain[Math.min(hop,k+1)]);
        re[k]*=g;im[k]*=g;
        if(k>0&&k<hop){re[size-k]*=g;im[size-k]*=g;}
      }
    }

    fft(re,im,true);
    // Two half-overlapping sine windows sum to unity after synthesis.
    for(let i=0;i<hop;i++){
      // Removing cancelling bands can raise a peak above full scale.
      // Round only the final 2% on the wet path. Dry bypass stays exact.
      const wet=this.tail[i]+re[i]*windowFn[i]/size;
      const excess=Math.abs(wet)-.98;
      this.output[i]=excess>0 ? Math.sign(wet)*(.98+excess/(1+50*excess)) : wet;
      this.tail[i]=re[i+hop]*windowFn[i+hop]/size;
      this.dry[i]=input[i];
      input[i]=input[i+hop];
    }
  }

  process(inputs,outputs,parameters){
    const src=inputs[0]?.[0],out=outputs[0]?.[0];
    if(!out)return true;
    const target=parameters.enabled[0]>=.5?1:0;
    for(let i=0;i<out.length;i++){
      const p=this.pos,x=src?.[i];
      this.input[hop+p]=Number.isFinite(x)?x:0;
      // Equal 1024-sample delay on both paths. A live toggle crossfades
      // the same syllable, without duplicating or skipping any samples.
      this.mix+=Math.max(-this.fadeStep,Math.min(this.fadeStep,target-this.mix));
      out[i]=this.dry[p]+this.mix*(this.output[p]-this.dry[p]);
      if(++this.pos===hop){this.analyse();this.pos=0;}
    }
    return true;
  }
}
registerProcessor('lunaria-noise',VoiceNoiseReduction);
