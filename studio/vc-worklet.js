// Both sides use the AudioContext rate. Only replies from VCClient ever
// enter the playout ring. No local pass-through, including during startup.
const finiteSample=v=>Number.isFinite(v)?Math.max(-1,Math.min(1,v)):0;

class ConvertedVoice extends AudioWorkletProcessor {
  constructor(options){
    super();
    const seconds=options?.processorOptions?.chunkSec;
    // Match the two-second limit negotiated in vcclient.js. Clamping a
    // valid long reply to one second dropped half a syllable on jitter.
    const chunk=Math.round(sampleRate*(Number.isFinite(seconds)&&seconds>0?
      Math.max(.01,Math.min(2,seconds)):.08));
    this.packetSize=Math.round(sampleRate*.01);
    this.packet=new Float32Array(this.packetSize);
    this.used=0;

    // A small lead absorbs jitter without waiting for another full reply.
    this.lead=Math.round(Math.max(sampleRate*.012,Math.min(sampleRate*.024,chunk/4)));
    this.target=chunk+this.lead;
    this.ring=new Float32Array(this.target*2);
    this.head=this.depth=this.wait=0;
    this.ramp=Math.max(1,Math.round(sampleRate*.003));
    this.gain=this.previous=this.anchor=this.blend=0;
    this.port.onmessage=({data})=>this.enqueue(data);
  }

  enqueue(reply){
    if(!(reply instanceof Float32Array)||!reply.length)return;
    const ring=this.ring;
    if(!this.depth)this.wait=this.lead;
    let start=0;
    if(this.depth+reply.length>ring.length){
      // A stalled tab may deliver several old chunks together. Resume near
      // the live edge and blend out of the last converted sample.
      const keep=Math.max(0,this.target-reply.length);
      this.head=(this.head+this.depth-keep)%ring.length;
      this.depth=keep;
      start=Math.max(0,reply.length-this.target);
      this.anchor=this.previous;
      this.blend=this.ramp;
    }
    let tail=(this.head+this.depth)%ring.length;
    for(let i=start;i<reply.length;i++){
      ring[tail++]=finiteSample(reply[i]);
      if(tail===ring.length)tail=0;
    }
    this.depth+=reply.length-start;
  }

  process(inputs,outputs){
    const mic=inputs[0]?.[0],out=outputs[0]?.[0];
    if(!mic?.length)this.used=0;
    else for(let i=0;i<mic.length;i++){
      this.packet[this.used++]=finiteSample(mic[i]);
      if(this.used===this.packetSize){
        this.port.postMessage(this.packet,[this.packet.buffer]);
        this.packet=new Float32Array(this.packetSize);
        this.used=0;
      }
    }
    if(!out)return true;
    const step=1/this.ramp;
    for(let i=0;i<out.length;i++){
      if(!this.depth||this.wait){
        if(this.wait)this.wait--;
        this.gain=this.previous=out[i]=0;
        continue;
      }
      // Fade at both edges of a gap. Normal continuous packets do not
      // reset the envelope or start another buffering period.
      this.gain=Math.min(1,this.gain+step,this.depth*step);
      let value=this.ring[this.head++]*this.gain;
      if(this.head===this.ring.length)this.head=0;
      if(this.blend)value+=(this.anchor-value)*(this.blend--*step);
      this.depth--;
      this.previous=out[i]=value;
    }
    return true;
  }
}

registerProcessor('lunaria-vc',ConvertedVoice);
