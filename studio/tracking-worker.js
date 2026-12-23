// The classic worker supports the WASM loader's importScripts call.
let detector;
self.onmessage = async ({data}) => {
  try {
    if (data.type === 'load') {
      detector = await import('./detector.js');
      await detector.prepare();
      self.postMessage({type:'ready'});
      return;
    }
    const pose = detector.infer(data.frame, data.time);
    self.postMessage({type:'pose',pose});
  } catch (error) {
    self.postMessage({type:'error',message:String(error)});
  } finally {
    data.frame?.close();
  }
};
