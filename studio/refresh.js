// Import a fresh *graph*, including the relative dependencies of render.js.
// A query on only the entry module would reuse the previous face and rig.
export async function prepareAvatar(canvas,id,release){
  if(!/^[a-f0-9]{32}$/.test(release))throw Error('Invalid release');
  const prefix='r'+release+'/';
  const base=new URL('../'+prefix+'studio/',import.meta.url);
  const [render,motion,profiles]=await Promise.all([
    import(new URL('render.js',base)),import(new URL('physics.js',base)),import(new URL('avatars.js',base))
  ]);
  const surface=canvas.cloneNode(false);
  const model=await render.createModel(surface,id,{prefix,staged:true});
  try{
    await model.select(id);
    return {canvas:surface,model,motion,projection:render.projection,
      commit(previous,view){
        // Read the live motion *after* the download, on the very frame
        // being replaced. No camera, voice, media track or timer is copied.
        // Detach mutable state before the staged render. Drop the old face
        // projection closure, but preserve references such as nearest -> arm.
        const state=structuredClone({...previous,trackedHead:null});
        const rig=Object.assign(new motion.Rig(),state,{profile:profiles.avatarFor(id)});
        // The first render can happen while paused, before the next step.
        rig.adoptSolvers();
        surface.width=canvas.width;
        surface.height=canvas.height;
        if(rig.settings)model.render(rig,view);
        model.activate();
        canvas.replaceWith(surface);
        return rig;
      }};
  }catch(error){
    model.dispose();
    throw error;
  }
}
