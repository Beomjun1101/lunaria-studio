import {randomUUID} from 'node:crypto';

// Pure generator. Never reads or updates an existing profile or collection.
export function obsScene(url) {
  const address = new URL(url);
  if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1' ||
      address.username || address.password || !address.port) {
    throw new TypeError('Expected a local read-only preview URL');
  }
  const sceneName = '말티즈';
  const sourceName = '루나리아 · 아바타 전용';
  const width = 1920, height = 1080;
  const source = (id, name, settings) => ({
    name, uuid: randomUUID(), id, versioned_id:id, settings,
    mixers:0, sync:0, flags:0, volume:0, balance:.5, enabled:true,
    muted:true, monitoring_type:0, private_settings:{}, hotkeys:{}
  });
  const avatar = source('browser_source', sourceName, {
    url:address.href, is_local_file:false, local_file:'', width, height,
    fps_custom:true, fps:32, shutdown:false, restart_when_active:false,
    // Presentation is supplied by the local stylesheet under a strict CSP.
    css:'',
    reroute_audio:false, webpage_control_level:0
  });
  const item = {
    name:sourceName, source_uuid:avatar.uuid, visible:true, locked:true,
    id:1, rot:0, pos:{x:0,y:0}, pos_rel:{x:-width/height,y:-1}, align:5,
    scale:{x:1,y:1}, scale_rel:{x:1,y:1}, scale_ref:{x:width,y:height},
    bounds_type:0, bounds_align:0, bounds:{x:0,y:0}, bounds_rel:{x:0,y:0},
    crop_left:0,crop_top:0,crop_right:0,crop_bottom:0,
    scale_filter:'disable', blend_method:'default', blend_type:'normal',
    private_settings:{}
  };
  const scene = source('scene',sceneName,{id_counter:1,items:[item]});
  return {
    name:'Lunaria', version:2, resolution:{x:width,y:height},
    sources:[avatar,scene], groups:[], scene_order:[{name:sceneName}],
    current_scene:sceneName, current_program_scene:sceneName,
    transition_duration:300, transitions:[], quick_transitions:[],
    saved_projectors:[], modules:{}
  };
}
