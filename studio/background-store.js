const images='images',thumbnails='thumbnails';
const formats=new Set(['image/png','image/jpeg','image/webp']);

function checkId(id){
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw new TypeError('Invalid background ID');
}
function checkImage(image){
  if(!(image instanceof Blob)||!image.size||!formats.has(image.type))throw new TypeError('Invalid background image');
}

// Only an active operation owns a connection. Resolve writes when both
// stores have committed, including any quota check at commit time.
function transact(stores,mode,operation){
  return new Promise((resolve,reject)=>{
    const open=globalThis.indexedDB.open('lunaria.backgrounds',1);
    let db,tx,done=false;
    const timer=setTimeout(()=>fail(new Error('Background storage timed out')),6000);
    function finish(error,value){
      if(done)return;
      done=true;
      clearTimeout(timer);
      db?.close();
      if(error)reject(error);
      else resolve(value);
    }
    function fail(error){
      if(done)return;
      try{tx?.abort();}catch{}
      finish(error||new Error('Background storage failed'));
    }
    open.onblocked=()=>fail(new Error('Background storage is blocked'));
    open.onerror=()=>fail(open.error);
    open.onupgradeneeded=()=>{
      tx=open.transaction;
      if(done){tx.abort();return;}
      try{
        open.result.createObjectStore(images);
        const shelf=open.result.createObjectStore(thumbnails,{autoIncrement:true});
        shelf.createIndex('id','id',{unique:true});
      }catch(error){fail(error);}
    };
    open.onsuccess=()=>{
      db=open.result;
      // A blocked or timed-out open cannot be cancelled by the caller.
      if(done){db.close();return;}
      db.onversionchange=()=>db.close();
      db.onclose=()=>fail(new Error('Background storage closed'));
      try{
        tx=db.transaction(stores,mode);
        tx.onabort=()=>finish(tx.error||new Error('Background transaction aborted'));
        tx.onerror=event=>fail(event.target.error);
        const read=operation(tx,fail);
        tx.oncomplete=()=>finish(null,read?.result);
      }catch(error){fail(error);}
    };
  });
}

function update(id,image,thumb){
  return transact([images,thumbnails],'readwrite',(tx,fail)=>{
    const full=tx.objectStore(images);
    const shelf=tx.objectStore(thumbnails);
    if(image)full.put(image,id);
    else full.delete(id);
    // Auto-increment keys order saves even when two tabs share a
    // timestamp. Replacing an ID gives it a new position on the shelf.
    const previous=shelf.index('id').getKey(id);
    previous.onsuccess=()=>{
      try{
        if(previous.result!==undefined)shelf.delete(previous.result);
        if(thumb)shelf.add({id,thumb});
      }catch(error){fail(error);}
    };
  });
}

export function backgroundStore(){
  return {
    async list(){
      const rows=await transact([thumbnails],'readonly',tx=>tx.objectStore(thumbnails).getAll());
      return rows.reverse().map(({id,thumb})=>{
        checkId(id);checkImage(thumb);
        return {id,thumb};
      });
    },
    async get(id){
      checkId(id);
      const image=await transact([images],'readonly',tx=>tx.objectStore(images).get(id));
      if(image===undefined)return null;
      checkImage(image);
      return image;
    },
    async put({id,image,thumb}){
      checkId(id);checkImage(image);checkImage(thumb);
      await update(id,image,thumb);
    },
    async remove(id){
      checkId(id);
      await update(id);
    }
  };
}
