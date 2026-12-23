// Dual Hann-windowed delay lines. Vary read velocity at constant output
// sample rate. Crossfade to a fixed delay at unison to avoid comb filtering.
class VoicePitch extends AudioWorkletProcessor {
  static get parameterDescriptors(){
    return [{name:'pitch',defaultValue:0,minValue:-12,maxValue:12,automationRate:'k-rate'},
      {name:'robot',defaultValue:0,minValue:0,maxValue:1,automationRate:'k-rate'}];
  }
  constructor(){
    super();
    this.window=Math.round(sampleRate*.05);
    this.ring=new Float32Array(this.window+32);
    this.pos=0;
    this.phase=.5;
    this.mod=0;
    this.ratio=1;
    this.mix=0;
    this.robot=0;
    this.smooth=1-Math.exp(-1/(sampleRate*.012));
  }
  read(phase) {
    const length=this.ring.length;
    const i=this.pos+length-3-this.window*phase;
    const a=Math.floor(i), k=i-a;
    return this.ring[a%length]*(1-k)+this.ring[(a+1)%length]*k;
  }
  process(inputs,outputs,parameters){
    const src=inputs[0][0], output=outputs[0][0];
    const target=2**(parameters.pitch[0]/12);
    const wet=target===1?0:1;
    for(let i=0;i<output.length;i++){
      this.ring[this.pos]=src?.[i]??0;
      this.ratio+=(target-this.ratio)*this.smooth;
      this.mix+=(wet-this.mix)*this.smooth;
      this.robot+=(parameters.robot[0]-this.robot)*this.smooth;
      this.phase+=(1-this.ratio)/this.window;
      this.phase-=Math.floor(this.phase);
      const a=this.phase, b=a<.5?a+.5:a-.5;
      const w=.5-.5*Math.cos(2*Math.PI*a);
      const pitch=this.read(a)*w+this.read(b)*(1-w);
      this.mod=(this.mod+71/sampleRate)%1;
      output[i]=(pitch*this.mix+this.read(.5)*(1-this.mix))*
        (1-this.robot+this.robot*(.3+Math.sin(2*Math.PI*this.mod)*.85));
      this.pos=(this.pos+1)%this.ring.length;
    }
    return true;
  }
}
registerProcessor('voice-pitch',VoicePitch);
