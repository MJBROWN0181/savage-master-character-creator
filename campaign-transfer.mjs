import {makeFunctionReference as ref} from 'convex/server';
import {newCampaignDocument,validateCampaignDocument,CAMPAIGN_LIMITS} from './campaign-model.mjs';
import {createCampaignArchive} from './campaign-package.mjs';
import {listLocalMaps,restoreLocalMaps,validateMapFile} from './map-files.mjs';
import {atlasFor} from './map-atlas.mjs';

export function checkTransfer(signal){if(signal?.aborted)throw new DOMException('Campaign transfer canceled.','AbortError');}
export function awaitTransferServer(promise,{signal,timeoutMs=20000}={}){
  checkTransfer(signal);
  return new Promise((resolve,reject)=>{
    let finished=false;
    const finish=(callback,value)=>{if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',aborted);callback(value);};
    const aborted=()=>finish(reject,new DOMException('Campaign transfer canceled.','AbortError'));
    const timer=setTimeout(()=>finish(reject,new Error('Could not confirm current account access. Reconnect and try this transfer again.')),timeoutMs);
    signal?.addEventListener('abort',aborted,{once:true});
    Promise.resolve(promise).then(value=>finish(resolve,value),error=>finish(reject,error));
  });
}
export async function assetHash(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');}
export function transferMessage(error){
  if(error?.name==='AbortError')return 'Transfer canceled. Your existing work is still here.';
  if(error?.data?.message)return error.data.message;
  const message=error?.message||'';
  return message&&!message.includes('[CONVEX')&&!message.includes('Server Error')?message:'Could not finish this transfer. Your existing work is still here. Check your connection and try again.';
}
export async function fetchMapAsset(url,type,signal){
  checkTransfer(signal);
  const response=await fetch(url,{signal,credentials:'omit'});
  if(!response.ok)throw new Error('A map image is unavailable. Keep this archive preview and try again.');
  const length=Number(response.headers.get('content-length'));
  if(length>CAMPAIGN_LIMITS.mapBytes)throw new Error('A map exceeds the 20 MB archive limit.');
  const chunks=[];let total=0;
  if(response.body){
    const reader=response.body.getReader();
    try{while(true){checkTransfer(signal);const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>CAMPAIGN_LIMITS.mapBytes)throw new Error('A map exceeds the 20 MB archive limit.');chunks.push(value);}}
    catch(error){await reader.cancel().catch(()=>{});throw error;}
    finally{reader.releaseLock();}
  }else{
    if(!length)throw new Error('This browser could not safely read a map image. Try a current browser.');
    const bytes=await response.arrayBuffer();if(bytes.byteLength>CAMPAIGN_LIMITS.mapBytes)throw new Error('A map exceeds the 20 MB archive limit.');chunks.push(bytes);
  }
  const blob=new Blob(chunks,{type});await validateMapFile(blob);return blob;
}
export async function collectWorldDocument(world,{accountMaps=[],listMaps=listLocalMaps,signal}={}){
  checkTransfer(signal);const source=structuredClone(world),document=newCampaignDocument(source),assets=new Map();
  const maps=[...await listMaps(source.mapKey),...accountMaps];checkTransfer(signal);
  const ids=new Set();
  for(const row of maps){
    const atlas=structuredClone(atlasFor(row)),id=atlas.id;
    if(ids.has(id))throw new Error('A map is present in both browser and account libraries. Finish moving it before making a complete archive.');
    ids.add(id);const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[row.type];
    const assetPath=`assets/maps/${id}.${extension}`;
    document.maps.push({id,name:row.name,category:row.category||'',caption:row.caption||'',type:row.type,size:row.size,atlas,assetPath});
    assets.set(assetPath,row.blob||{url:row.url,type:row.type});
  }
  validateCampaignDocument(document,{draft:true});return {document,assets};
}
export async function archiveWorld(world,{accountMaps=[],listMaps,signal,onProgress,finalCheck}={}){
  const snapshot=await collectWorldDocument(world,{accountMaps,listMaps,signal});
  const blob=await createCampaignArchive(snapshot.document,async map=>{
    const item=snapshot.assets.get(typeof map==='string'?map:map.assetPath);
    if(!item)throw new Error('A map is missing from this world.');
    return item instanceof Blob?item:fetchMapAsset(item.url,item.type,signal);
  },{signal,onProgress});
  checkTransfer(signal);await finalCheck?.();checkTransfer(signal);return {blob,document:snapshot.document};
}
export async function exportAccountCampaign(client,selection,{signal,onProgress}={}){
  checkTransfer(signal);const snapshot=await client.query(ref('campaignBuilder:exportSnapshot'),selection);checkTransfer(signal);
  const locators=new Map(snapshot.maps.map(map=>[map.id,map.url]));
  const blob=await createCampaignArchive(snapshot.document,map=>{
    const item=typeof map==='string'?snapshot.document.maps.find(row=>row.assetPath===map):map;
    const url=locators.get(item?.id);if(!url)throw new Error('A linked map image is missing.');return fetchMapAsset(url,item.type,signal);
  },{signal,onProgress});
  checkTransfer(signal);
  onProgress?.({phase:'Confirming current account access',completed:0,total:1});
  if(await awaitTransferServer(client.mutation(ref('campaignBuilder:validateExport'),{...selection,expectedStamp:snapshot.stamp,expectedOwnerScope:snapshot.ownerScope}),{signal})!==true)throw new Error('The campaign changed. Build a fresh archive before downloading.');
  checkTransfer(signal);return {blob,document:snapshot.document};
}
export async function restoreBrowserWorld(archive,{signal,storeMaps=restoreLocalMaps}={}){
  checkTransfer(signal);validateCampaignDocument(archive.document,{draft:true});
  if(!archive.document.world)throw new Error('This campaign does not include a world draft. Restore it through Campaigns.');
  const world={...structuredClone(archive.document.world),mapKey:crypto.randomUUID()};
  const maps=[];
  for(const map of archive.document.maps){
    const blob=archive.assets.get(map.assetPath);if(!blob)throw new Error('A required map image is missing.');
    await validateMapFile(blob);checkTransfer(signal);maps.push({...map,blob,filename:map.assetPath.split('/').pop()});
  }
  checkTransfer(signal);await storeMaps(world.mapKey,maps);
  // Once the transaction commits, return the new world even if cancellation
  // arrives. The caller can open the completed copy without losing its maps.
  return world;
}
export async function restoreAccountCampaign(client,archive,{requestId=crypto.randomUUID(),signal,onProgress}={}){
  checkTransfer(signal);validateCampaignDocument(archive.document,{draft:true});
  const assets=[];
  for(const map of archive.document.maps){const blob=archive.assets.get(map.assetPath);if(!blob)throw new Error('A required map image is missing.');assets.push({id:map.id,sha256:await assetHash(blob)});checkTransfer(signal);}
  let jobId;
  try{
    const stage=await client.mutation(ref('campaignBuilder:startRestore'),{document:archive.document,requestId,assets});jobId=stage.jobId;
    if(stage.result)return stage.result;
    if(stage.complete)return {campaignId:stage.campaignId,worldId:stage.worldId??null,characterRestore:'source-files-only'};
    for(const [number,map] of archive.document.maps.entries()){
      checkTransfer(signal);const ticket=stage.uploads.find(row=>row.mapId===map.id),blob=archive.assets.get(map.assetPath);
      if(!ticket)throw new Error('Could not prepare this map for restoration.');
      if(ticket.ready)continue;
      const chunkBytes=ticket.chunkBytes||2*1024*1024;
      for(let offset=0,index=0;offset<blob.size;offset+=chunkBytes,index++){
        checkTransfer(signal);await client.action(ref('campaignBuilder:uploadRestoreChunk'),{ticket:ticket.ticket,index,bytes:await blob.slice(offset,offset+chunkBytes).arrayBuffer()});
        onProgress?.({phase:'Restoring maps',completed:number+(offset+Math.min(chunkBytes,blob.size-offset))/blob.size,total:archive.document.maps.length});
      }
      checkTransfer(signal);await client.action(ref('campaignBuilder:finishRestoreAsset'),{ticket:ticket.ticket});
    }
    checkTransfer(signal);return await client.mutation(ref('campaignBuilder:restore'),{jobId,document:archive.document});
  }catch(error){if(jobId)await client.mutation(ref('campaignBuilder:cancelRestore'),{jobId}).catch(()=>{});throw error;}
}
