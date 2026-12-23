// The classic worker supports the WASM loader's importScripts call.
let detector;
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'load') {
      const {prepare} = await import('./detector.js');
      detector = await prepare();
      self.postMessage({type:'ready'});
      return;
    }
    const pose = detector.infer(data.frame, data.time);
    self.postMessage({type:'pose',pose,time:data.time});
  } catch (error) {
    self.postMessage({type:'error',message:String(error)});
  } finally {
    data.frame?.close();
  }
};
