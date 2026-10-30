export const MAP_FILE_LIMIT=20*1024*1024;
export const MAP_WORLD_LIMIT=200*1024*1024;
export function mapArchiveState(rows){
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,canonical(value[key])])):value;
  const projected=rows.map(row=>({id:String(row._id||row.id),size:row.size,type:row.type,atlas:row.atlas,name:row.name,category:row.category,caption:row.caption}));
  projected.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  return JSON.stringify(canonical(projected));
}
export function validMapHeader(bytes,type){
  if(bytes.length<16)return false;
  const starts=values=>values.every((v,i)=>bytes[i]===v);
  if(type==='image/png')return starts([137,80,78,71,13,10,26,10]);
  if(type==='image/jpeg')return starts([255,216,255]);
  if(type==='image/webp')return starts([82,73,70,70])&&[87,69,66,80].every((v,i)=>bytes[i+8]===v);
  return false;
}
export async function validateMapFile(file){
  if(file.size>MAP_FILE_LIMIT||!validMapHeader(new Uint8Array(await file.slice(0,16).arrayBuffer()),file.type))throw new Error('Choose a PNG, JPEG, or WebP map up to 20 MB. Export other map formats as an image first.');
}
let database;
function storageError(cause){return new Error('Browser map storage is unavailable. Keep your original file and try again.',{cause});}
function db(){
  return database??=new Promise((resolve,reject)=>{const req=indexedDB.open('savage-master-world-maps',1);req.onupgradeneeded=()=>req.result.createObjectStore('maps',{keyPath:'id'}).createIndex('by_world','worldKey');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);}).catch(error=>{database=undefined;throw storageError(error);});
}
async function operation(mode,action){
  const database=await db();
  return new Promise((resolve,reject)=>{
    let tx,req,result,failure;
    try{tx=database.transaction('maps',mode);req=action(tx.objectStore('maps'));}
    catch(error){reject(storageError(error));return;}
    req.onsuccess=()=>{result=req.result;};req.onerror=()=>{failure=req.error;};
    tx.oncomplete=()=>resolve(result);
    tx.onerror=()=>reject(storageError(tx.error||failure));
    tx.onabort=()=>reject(storageError(tx.error||failure));
  });
}
export function listLocalMaps(worldKey){return operation('readonly',store=>store.index('by_world').getAll(worldKey));}
export async function saveLocalMap(worldKey,file,details){
  await validateMapFile(file);const checked=validateMapDetails(details),rows=await listLocalMaps(worldKey);
  if(rows.length>=50||rows.reduce((sum,r)=>sum+r.size,0)+file.size>MAP_WORLD_LIMIT)throw new Error('This browser world has reached its map limit: 50 maps or 200 MB.');
  const atlas=details.atlas||newAtlas();validateAtlas(atlas);
  return operation('readwrite',store=>store.put({id:crypto.randomUUID(),worldKey,blob:file,size:file.size,type:file.type,filename:file.name,...details,...checked,atlas,createdAt:Date.now()}));
}
export function validateMapDetails(details){
  if(!details||typeof details.name!=='string'||!details.name.trim()||details.name.length>160||typeof details.category!=='string'||details.category.length>160||typeof details.caption!=='string'||details.caption.length>2000)throw new Error('Name your map and keep its notes under 2,000 characters.');
  return {name:details.name.trim(),category:details.category,caption:details.caption};
}
export async function updateLocalMapDetails(worldKey,id,details){
  const next=validateMapDetails(details),database=await db();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('maps','readwrite'),store=tx.objectStore('maps'),request=store.get(id);
    request.onsuccess=()=>{const map=request.result;if(!map||map.worldKey!==worldKey){tx.abort();return;}store.put({...map,...next});};
    tx.oncomplete=()=>resolve(next);
    tx.onerror=()=>reject(new Error('Could not save map details. Your edits are still here.'));
    tx.onabort=()=>reject(new Error('Map not found in this browser world. Your edits are still here.'));
  });
}
export async function updateLocalMap(worldKey,id,atlas){
  validateAtlas(atlas);const database=await db();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('maps','readwrite'),store=tx.objectStore('maps'),request=store.index('by_world').getAll(worldKey);let failure;
    request.onsuccess=()=>{try{const maps=request.result,map=maps.find(row=>row.id===id);if(!map)throw new Error('Map not found.');if(atlas.id!==(map.atlas?.id||map.id))throw new Error('The map identity cannot change.');validateMapParents(atlas.id,atlas,maps);store.put({...map,atlas});}catch(error){failure=error;tx.abort();}};
    tx.oncomplete=()=>resolve(id);
    tx.onerror=()=>reject(new Error('Could not save map annotations. Your edits are still here.'));
    tx.onabort=()=>reject(failure||new Error('Could not save map annotations. Your edits are still here.'));
  });
}
export function removeLocalMap(id){return operation('readwrite',store=>store.delete(id));}
// An archive restores into a new library in one transaction. Existing maps are
// never replaced, even when storage fails part way through the operation.
export async function restoreLocalMaps(worldKey,maps){
  if(typeof worldKey!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(worldKey)||!Array.isArray(maps)||maps.length>50)throw new Error('Choose a new world library with up to 50 maps.');
  let total=0;const identities=new Set();
  for(const map of maps){
    await validateMapFile(map.blob);validateAtlas(map.atlas);
    if(identities.has(map.atlas.id)||typeof map.name!=='string'||!map.name.trim()||map.name.length>160||typeof map.category!=='string'||map.category.length>160||typeof map.caption!=='string'||map.caption.length>2000)throw new Error('Invalid restored map details.');
    identities.add(map.atlas.id);total+=map.blob.size;validateMapParents(map.atlas.id,map.atlas,maps);
  }
  if(total>MAP_WORLD_LIMIT)throw new Error('This archive exceeds the 200 MB browser map limit.');
  const database=await db();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('maps','readwrite'),store=tx.objectStore('maps');
    const existing=store.index('by_world').getAll(worldKey);
    existing.onsuccess=()=>{
      if(existing.result.length){tx.abort();return;}
      for(const map of maps)store.add({id:crypto.randomUUID(),worldKey,blob:map.blob,size:map.blob.size,type:map.blob.type,filename:map.filename||map.name,name:map.name,category:map.category,caption:map.caption,atlas:structuredClone(map.atlas),createdAt:Date.now()});
    };
    tx.oncomplete=()=>resolve(worldKey);
    tx.onerror=()=>reject(new Error('Could not restore the map library. Your existing worlds are unchanged.'));
    tx.onabort=()=>reject(new Error('Could not create a new map library. Your existing worlds are unchanged.'));
  });
}
import {newAtlas,validateAtlas,validateMapParents} from './map-atlas.mjs';
