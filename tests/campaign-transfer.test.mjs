import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getFunctionName} from 'convex/server';
import {newWorld} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
import {newCampaignDocument} from '../campaign-model.mjs';
import {createCampaignArchive,readCampaignArchive} from '../campaign-package.mjs';
import {collectWorldDocument,archiveWorld,restoreBrowserWorld,exportAccountCampaign,restoreAccountCampaign,fetchMapAsset,awaitTransferServer} from '../campaign-transfer.mjs';

const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6r1sAAAAASUVORK5CYII=','base64'));
const image=()=>new Blob([png],{type:'image/png'});
function world(){const w=newWorld();w.name='Coast of lanterns';w.rules.base='savageWorlds';w.secrets='GM_PRIVATE';return w;}
function map(id=crypto.randomUUID()){return {id,name:'A coast',category:'World',caption:'Private source notes',type:'image/png',size:png.length,atlas:newAtlas(id),blob:image()};}

test('world ZIP resolves both browser and account libraries with original bytes and annotations',async()=>{
  const w=world(),browser=map(),account=map();account.atlas.parentMapId=browser.id;
  const {blob}=await archiveWorld(w,{listMaps:async()=>[browser],accountMaps:[account]});
  const archive=await readCampaignArchive(blob);
  assert.equal(archive.document.world.secrets,'GM_PRIVATE');assert.equal(archive.document.maps.length,2);
  assert.equal(archive.document.maps[1].atlas.parentMapId,browser.id);
  for(const file of archive.assets.values())assert.deepEqual(new Uint8Array(await file.arrayBuffer()),png);
});
test('duplicate libraries and missing bytes prevent a complete ZIP rather than silently excluding maps',async()=>{
  const row=map();await assert.rejects(collectWorldDocument(world(),{listMaps:async()=>[row],accountMaps:[row]}),/both browser and account/);
  const bad={...map(),blob:undefined,url:undefined};
  await assert.rejects(archiveWorld(world(),{listMaps:async()=>[bad]}));
});
test('browser restore stages a new library only after validating every image and never changes source identity',async()=>{
  const w=world(),row=map(),source=await archiveWorld(w,{listMaps:async()=>[row]}),archive=await readCampaignArchive(source.blob);
  let writes=0;const restored=await restoreBrowserWorld(archive,{storeMaps:async(key,maps)=>{writes++;assert.notEqual(key,w.mapKey);assert.equal(maps[0].atlas.id,row.id);assert.equal(maps[0].blob.size,png.length);}});
  assert.equal(writes,1);assert.notEqual(restored.mapKey,w.mapKey);assert.equal(archive.document.world.mapKey,w.mapKey);
  const missing={...archive,assets:new Map()};await assert.rejects(restoreBrowserWorld(missing,{storeMaps:async()=>writes++}),/missing/);assert.equal(writes,1);
});
test('canceled browser restore performs no write and retains all caller-owned source data',async()=>{
  const document=newCampaignDocument(world()),control=new AbortController();control.abort();let writes=0;
  await assert.rejects(restoreBrowserWorld({document,assets:new Map()},{signal:control.signal,storeMaps:async()=>writes++}),{name:'AbortError'});assert.equal(writes,0);
});
test('account export always rechecks exact owner and source stamp after ZIP generation',async()=>{
  const document=newCampaignDocument(world()),calls=[];
  const client={query:async(r,args)=>{calls.push([getFunctionName(r),args]);return {document,maps:[],stamp:'source-revision',ownerScope:'account-owner'};},mutation:async(r,args)=>{calls.push([getFunctionName(r),args]);return true;}};
  const result=await exportAccountCampaign(client,{campaignId:'source',characterIds:[]});assert.equal(result.document.name,document.name);
  assert.equal(calls[1][0],'campaignBuilder:validateExport');assert.equal(calls[1][1].expectedStamp,'source-revision');assert.equal(calls[1][1].expectedOwnerScope,'account-owner');
  client.query=async()=>({document,maps:[],stamp:'old',ownerScope:'old-owner'});client.mutation=async()=>false;
  await assert.rejects(exportAccountCampaign(client,{campaignId:'source',characterIds:[]}),/changed/);
});
test('a cached source or successful old query cannot bypass a failing fresh server authorization',async()=>{
  const document=newCampaignDocument(world());let gates=0;
  const client={query:async()=>({document,maps:[],stamp:'cached',ownerScope:'owner'}),mutation:async()=>{gates++;throw new Error('Fresh connection unavailable');}};
  await assert.rejects(exportAccountCampaign(client,{campaignId:'source',characterIds:[]}),/Fresh connection/);assert.equal(gates,1);
});
test('a stalled or canceled server confirmation fails instead of permitting a late download',async()=>{
  await assert.rejects(awaitTransferServer(new Promise(()=>{}),{timeoutMs:5}),/confirm current account/);
  const control=new AbortController(),pending=awaitTransferServer(new Promise(()=>{}),{signal:control.signal});control.abort();await assert.rejects(pending,{name:'AbortError'});
});
test('chunk upload failure cancels only its staging job and does not commit a partial campaign',async()=>{
  const row=map(),source=await archiveWorld(world(),{listMaps:async()=>[row]}),archive=await readCampaignArchive(source.blob),calls=[];
  const client={mutation:async(r,args)=>{const name=getFunctionName(r);calls.push([name,args]);if(name.endsWith('startRestore'))return {jobId:'our-job',uploads:[{mapId:row.id,ticket:'our-ticket',chunkBytes:32}]};return {};},action:async()=>{throw new Error('Connection interrupted');}};
  await assert.rejects(restoreAccountCampaign(client,archive,{requestId:'same-request'}),/interrupted/);
  assert.equal(calls[0][1].requestId,'same-request');assert.equal(calls.at(-1)[0],'campaignBuilder:cancelRestore');assert.equal(calls.at(-1)[1].jobId,'our-job');assert.ok(!calls.some(([name])=>name==='campaignBuilder:restore'));
});
test('idempotent restore acknowledgment returns the original completed copy without new uploads',async()=>{
  const document=newCampaignDocument(world()),result={campaignId:'completed',worldId:'copy',characterRestore:'source-files-only'};let uploads=0;
  const client={mutation:async()=>({jobId:'job',uploads:[],complete:true,campaignId:result.campaignId,worldId:result.worldId}),action:async()=>uploads++};
  assert.deepEqual(await restoreAccountCampaign(client,{document,assets:new Map()},{requestId:'same'}),result);assert.equal(uploads,0);
});
test('map resolver bounds actual stream bytes before allowing an oversized image into an archive',async()=>{
  const original=globalThis.fetch;let canceled=false;
  globalThis.fetch=async()=>({ok:true,headers:new Headers(),body:new ReadableStream({start(c){c.enqueue(new Uint8Array(20*1024*1024+1));},cancel(){canceled=true;}})});
  try{await assert.rejects(fetchMapAsset('https://storage.example/map','image/png'),/20 MB/);assert.equal(canceled,true);}finally{globalThis.fetch=original;}
});
