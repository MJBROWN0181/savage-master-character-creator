import {getAuthUserId} from '@convex-dev/auth/server';
import {mutationGeneric as mutation,queryGeneric as query,actionGeneric as action,internalQueryGeneric as internalQuery,internalMutationGeneric as internalMutation,makeFunctionReference as ref} from 'convex/server';
import {v} from 'convex/values';
import {validateWorld,ruleSetName} from '../builder-model.mjs';
import {newAtlas,validateAtlas} from '../map-atlas.mjs';
import {validMapHeader} from '../map-files.mjs';
import {CAMPAIGN_LIMITS,validateCampaignDocument,campaignSystemMatches} from '../campaign-model.mjs';
import {characterSystem,validateForEdit,editError} from './characterEditing';
import {preparationGraph,writeRestoredPreparation} from './campaignPreparation';

// Graph data is bounded separately from media. No archive or multi-map binary is
// written to a Convex document; each map and staged binary chunk has its own row.
const GRAPH_BYTES=4*1024*1024,CHUNK_BYTES=2*1024*1024,RESTORE_MS=60*60*1000;
const selection={campaignId:v.id('campaigns'),characterIds:v.array(v.id('characters'))};
const extension:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
const utf8=new TextEncoder();
function bytes(value:any){return utf8.encode(JSON.stringify(value));}
async function digest(value:ArrayBuffer|Uint8Array){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',value as BufferSource))].map(b=>b.toString(16).padStart(2,'0')).join('');}
async function hash(value:any){return digest(bytes(value));}
function fileHash(value:string){if(/^[0-9a-f]{64}$/i.test(value))return value.toLowerCase();return [...atob(value)].map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');}
async function portable(value:string){const h=await digest(utf8.encode('savage-master-portable-v1:'+value));return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;}
function boundedDocument(document:any){validateCampaignDocument(document,{draft:true});for(const character of document.characters)validateForEdit(character.snapshot);if(bytes(document).length>GRAPH_BYTES)throw new Error('This campaign exceeds the 4 MB account restore/export text limit. Choose a smaller campaign.');}
function budget(value:any,state:{size:number}){state.size+=bytes(value).length;if(state.size>GRAPH_BYTES)throw new Error('This campaign exceeds the 4 MB account export text limit. Choose a smaller campaign.');}
async function boundedRows(query:any,limit:number,label:string,state?:{size:number}){const rows:any[]=[];for await(const row of query){if(rows.length>=limit)throw new Error(`This campaign exceeds the ${limit} ${label} limit.`);if(state)budget(row,state);rows.push(row);}return rows;}
async function identity(ctx:any){const id=await getAuthUserId(ctx);if(!id)editError('SIGN_IN_REQUIRED','Sign in to use your private campaign backup.');return id;}
async function ownCampaign(ctx:any,campaignId:any){const ownerId=await identity(ctx),campaign=await ctx.db.get(campaignId);if(!campaign||campaign.ownerId!==ownerId)editError('CAMPAIGN_UNAVAILABLE','Only the campaign owner can link worlds or export a private GM backup.');return {ownerId,campaign};}
function guardRevision(actual:number,expected:number,label:string){if(!Number.isSafeInteger(expected)||expected<0||actual!==expected)editError('CAMPAIGN_CONFLICT',`Your saved ${label} changed. Reload it before trying again.`);}
async function pinned(ctx:any,campaignId:any,state?:{size:number},ownerId?:any){
 const world=await ctx.db.query('campaignWorlds').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)).unique();
 if(world&&state)budget(world,state);
 const maps=await boundedRows(ctx.db.query('campaignMaps').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)),CAMPAIGN_LIMITS.maps,'map',state);
 if(ownerId&&(world&&world.ownerId!==ownerId||maps.some(map=>map.ownerId!==ownerId)))editError('CAMPAIGN_UNAVAILABLE','Campaign backup ownership changed. Reload your campaign.');
 return {world,maps};
}
async function deleteUnreferenced(ctx:any,storageId:any){
 if(await ctx.db.query('worldMaps').withIndex('by_storage',(q:any)=>q.eq('storageId',storageId)).first())return;
 if(await ctx.db.query('campaignMaps').withIndex('by_storage',(q:any)=>q.eq('storageId',storageId)).first())return;
 if(await ctx.db.query('campaignRestoreAssets').withIndex('by_storage',(q:any)=>q.eq('storageId',storageId)).first())return;
 if(await ctx.db.query('campaignMasterParts').withIndex('by_storage',(q:any)=>q.eq('storageId',storageId)).first())return;
 await ctx.storage.delete(storageId);
}
function remapAtlas(atlas:any,id:string,mapping:Map<string,string>){
 const result=structuredClone(atlas);result.id=id;
 if(result.parentMapId){const parent=mapping.get(result.parentMapId);if(!parent)throw new Error('A map parent is missing. Repair the world map links before exporting.');result.parentMapId=parent;}
 for(const marker of result.markers)if(marker.targetMapId){const target=mapping.get(marker.targetMapId);if(!target)throw new Error('A linked map is missing. Repair the world map links before exporting.');marker.targetMapId=target;}
 validateAtlas(result);return result;
}
async function checkedMedia(ctx:any,map:any){
 const info=await ctx.db.system.get(map.storageId);
 if(!info||info.size!==map.size||info.contentType&&info.contentType!==map.type||!extension[map.type])throw new Error(`Original image bytes are missing or changed for ${map.name}. Restore that map before exporting.`);
 return info;
}

export const load=query({args:{campaignId:v.id('campaigns')},handler:async(ctx,{campaignId})=>{
 const {ownerId,campaign}=await ownCampaign(ctx,campaignId),link=await pinned(ctx,campaignId,undefined,ownerId);
 const maps=await Promise.all(link.maps.map(async m=>({id:m.portableId,name:m.name,category:m.category,caption:m.caption,type:m.type,size:m.size,atlas:m.atlas,url:await ctx.storage.getUrl(m.storageId)})));
 return {campaignId,ownerScope:ownerId,revision:campaign.revision??0,worldId:link.world?.sourceWorldId??null,worldRevision:link.world?.sourceRevision??null,world:link.world?.world??null,maps,limits:{documentBytes:GRAPH_BYTES,chunkBytes:CHUNK_BYTES}};
}});

export const linkWorld=mutation({args:{campaignId:v.id('campaigns'),worldId:v.id('worldBuilds'),expectedWorldRevision:v.number(),expectedCampaignRevision:v.number()},handler:async(ctx,args)=>{
 const {ownerId,campaign}=await ownCampaign(ctx,args.campaignId),world=await ctx.db.get(args.worldId);
 if(campaign.archived)editError('CAMPAIGN_ARCHIVED','Restore this archived campaign before linking a world.');
 if(!world||world.ownerId!==ownerId)editError('WORLD_UNAVAILABLE','Choose a world saved to your account.');
 guardRevision(world.revision??0,args.expectedWorldRevision,'world');guardRevision(campaign.revision??0,args.expectedCampaignRevision,'campaign');
 validateWorld(world.world);
 const campaignBase=campaign.rulesProfile?.base||campaign.system;
 if(!campaignBase||world.world.rules.base!==campaignBase)editError('SYSTEM_MISMATCH','Choose a world with exactly the same game system as this campaign.');
 if(campaign.rulesProfile&&['base','name','edition'].some(key=>campaign.rulesProfile[key]!==world.world.rules[key]))editError('SYSTEM_MISMATCH','Choose a world with exactly the same game and edition profile as this campaign.');
 const previous=await pinned(ctx,args.campaignId,undefined,ownerId);
 if(previous.world&&['base','name','edition'].some(key=>previous.world.world.rules[key]!==world.world.rules[key]))editError('SYSTEM_MISMATCH','The linked rules profile changed. Create a separate campaign for a different game or edition.');
 const state={size:bytes(world.world).length},maps=await boundedRows(ctx.db.query('worldMaps').withIndex('by_world',q=>q.eq('worldId',args.worldId)),CAMPAIGN_LIMITS.maps,'map',state);
 if(maps.reduce((sum,m)=>sum+m.size,0)>CAMPAIGN_LIMITS.assetBytes)throw new Error('This world exceeds the 200 MB map limit.');
 const mapping=new Map<string,string>();for(const map of maps){if(map.ownerId!==ownerId)throw new Error('Map ownership changed. Reload the world.');mapping.set(map.atlas?.id||String(map._id),await portable(String(map._id)));await checkedMedia(ctx,map);}
 const copy=structuredClone(world.world);copy.mapKey=await portable(String(world._id));
 const prepared=maps.map(map=>({...map,portableId:mapping.get(map.atlas?.id||String(map._id))!,atlas:remapAtlas(map.atlas||newAtlas(String(map._id)),mapping.get(map.atlas?.id||String(map._id))!,mapping)}));
 const canonicalMaps=prepared.map(map=>({id:map.portableId,name:map.name,category:map.category,caption:map.caption,type:map.type,size:map.size,atlas:map.atlas,assetPath:`assets/maps/${map.portableId}.${extension[map.type]}`}));
 const linkedRules=campaign.rulesProfile||{base:copy.rules.base,name:copy.rules.name,edition:copy.rules.edition,setting:''};
 boundedDocument({version:1,kind:'savage-master-campaign',id:campaign.portableId||await portable(String(campaign._id)),name:campaign.name,rules:linkedRules,world:copy,adventures:[],scenes:[],records:[],sessions:[],characters:[],maps:canonicalMaps});
 if(campaign.preparationVersion===2){const current=await preparationGraph(ctx,campaign);try{boundedDocument({...current.document,rules:linkedRules,world:copy,maps:canonicalMaps});}catch{editError('PREPARATION_LINK_CONFLICT','This world replacement would leave preparation links missing or exceed the campaign limit. Keep the pinned world or update those record and scene links first.');}}
 if(previous.world)await ctx.db.delete(previous.world._id);
 for(const map of previous.maps)await ctx.db.delete(map._id);
 await ctx.db.insert('campaignWorlds',{ownerId,campaignId:args.campaignId,sourceWorldId:args.worldId,sourceRevision:world.revision??0,world:copy,linkedAt:Date.now()});
 for(const map of prepared)await ctx.db.insert('campaignMaps',{ownerId,campaignId:args.campaignId,storageId:map.storageId,portableId:map.portableId,name:map.name,category:map.category,caption:map.caption,type:map.type,size:map.size,atlas:map.atlas});
 const revision=(campaign.revision??0)+1;await ctx.db.patch(args.campaignId,{revision,portableId:campaign.portableId||await portable(String(args.campaignId)),updatedAt:Date.now()});
 for(const map of previous.maps)await deleteUnreferenced(ctx,map.storageId);
 return {campaignId:args.campaignId,revision,worldRevision:world.revision??0};
}});

async function snapshot(ctx:any,args:{campaignId:any;characterIds:any[]}){
 const {ownerId,campaign}=await ownCampaign(ctx,args.campaignId);
 if(args.characterIds.length>CAMPAIGN_LIMITS.characters||new Set(args.characterIds).size!==args.characterIds.length)throw new Error('Choose up to 50 distinct characters from your account.');
 if(!campaign.system&&!campaign.rulesProfile)editError('CAMPAIGN_SYSTEM_REQUIRED','Choose this campaign’s game system before exporting.');
 const graph=await preparationGraph(ctx,campaign),document:any=graph.document,link={world:graph.world,maps:graph.maps},rules=document.rules,state={size:bytes(document).length};
 const characters:any[]=[],characterRevisions:any[]=[];
 for(const id of [...args.characterIds].sort()){
  const row=await ctx.db.get(id);if(!row||row.ownerId!==ownerId)editError('CHARACTER_UNAVAILABLE','Only your own selected saved characters can be included. A GM role does not grant private character source access.');
  validateForEdit(row.snapshot);const system=characterSystem(row);
  if(!campaignSystemMatches(rules,system,row.snapshot))editError('SYSTEM_MISMATCH','Choose characters for exactly this campaign’s game and edition.');
  budget(row,state);characters.push({id:await portable(String(row._id)),name:row.name,system,mode:'current',snapshot:row.snapshot});characterRevisions.push({id:row._id,revision:row.revision??0,updatedAt:row.updatedAt});
 }
 const maps:any[]=[],resolved:any[]=[],media:any[]=[];
 for(const map of [...link.maps].sort((a,b)=>a.portableId.localeCompare(b.portableId))){
  const info=await checkedMedia(ctx,map),url=await ctx.storage.getUrl(map.storageId);if(!url)throw new Error(`Original image bytes are missing for ${map.name}.`);
  maps.push({id:map.portableId,name:map.name,category:map.category,caption:map.caption,type:map.type,size:map.size,atlas:map.atlas,assetPath:`assets/maps/${map.portableId}.${extension[map.type]}`});
  resolved.push({id:map.portableId,url});media.push({id:map.portableId,storageId:map.storageId,sha256:fileHash(info.sha256),size:info.size,type:info.contentType??map.type});
 }
 document.maps=maps;document.characters=characters;
 boundedDocument(document);
 // Private journals, memberships, invitations and other players' sources are
 // never read into the graph. URLs are confined to this owner-only resolver.
 const stamp=await hash({ownerId,campaignId:campaign._id,revision:campaign.revision??0,document,media,characterRevisions});
 return {document,maps:resolved,stamp,ownerScope:ownerId};
}
export const exportSnapshot=query({args:selection,handler:snapshot});
// A mutation forces a server roundtrip. A cached successful query must never
// authorize delivery after the account goes offline or permission changes.
export const validateExport=mutation({args:{...selection,expectedStamp:v.string(),expectedOwnerScope:v.id('users')},handler:async(ctx,args)=>{
 if(await identity(ctx)!==args.expectedOwnerScope)editError('ACCOUNT_CHANGED','Your account changed. Start the export again.');
 const current=await snapshot(ctx,args);if(current.stamp!==args.expectedStamp)editError('EXPORT_CHANGED','Your campaign or selected character changed. Start the export again.');return true;
}});

async function jobForOwner(ctx:any,jobId:any,allowComplete=false){const ownerId=await identity(ctx),job=await ctx.db.get(jobId);if(!job||job.ownerId!==ownerId)editError('RESTORE_UNAVAILABLE','Restore session not found for your account.');if(job.state==='complete'){if(!allowComplete)throw new Error('This restore is already complete.');}else if(job.expiresAt<Date.now())throw new Error('Restore session expired. Cancel it and try again.');return job;}
async function assetForOwner(ctx:any,ticket:any){const ownerId=await identity(ctx),asset=await ctx.db.get(ticket);if(!asset||asset.ownerId!==ownerId)editError('RESTORE_UNAVAILABLE','Map restore ticket not found for your account.');await jobForOwner(ctx,asset.jobId);return asset;}

export const startRestore=mutation({args:{document:v.any(),requestId:v.string(),assets:v.array(v.object({id:v.string(),sha256:v.string()}))},handler:async(ctx,args)=>{
 const ownerId=await identity(ctx);boundedDocument(args.document);
 if(args.document.maps.length&&!args.document.world)throw new Error('Maps need a world in the campaign archive.');
 if(!args.document.rules.base||['other','original'].includes(args.document.rules.base)&&!args.document.rules.name.trim())throw new Error('Name the campaign’s rules profile before restoring to your account.');
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(args.requestId))throw new Error('Choose a valid restore request ID.');
 const maps=args.document.maps;
 if(args.assets.length!==maps.length||new Set(args.assets.map(a=>a.id)).size!==maps.length||args.assets.some(a=>!maps.some((m:any)=>m.id===a.id)||!/^[0-9a-f]{64}$/.test(a.sha256)))throw new Error('Every map needs its verified SHA-256 archive checksum.');
 const documentHash=await hash(args.document),assetsHash=await hash([...args.assets].sort((a,b)=>a.id.localeCompare(b.id))),old=await ctx.db.query('campaignRestoreJobs').withIndex('by_owner_request',(q:any)=>q.eq('ownerId',ownerId).eq('requestId',args.requestId)).unique();
 let jobId=old?._id;
 if(old){if(old.documentHash!==documentHash||old.assetsHash!==assetsHash)throw new Error('This restore request already belongs to a different archive. Start a new request.');if(old.state==='staging'&&old.expiresAt<Date.now())throw new Error('Restore session expired. Cancel it and start a new request.');}
 else{const expiresAt=Date.now()+RESTORE_MS;jobId=await ctx.db.insert('campaignRestoreJobs',{ownerId,requestId:args.requestId,documentHash,assetsHash,state:'staging',expiresAt});for(const map of maps){const checksum=args.assets.find(a=>a.id===map.id)!;await ctx.db.insert('campaignRestoreAssets',{ownerId,jobId:jobId!,mapId:map.id,sha256:checksum.sha256,size:map.size,type:map.type});}await ctx.scheduler.runAt(expiresAt,ref<'mutation'>('campaignBuilder:cleanupRestore'),{jobId});}
 const uploads=await ctx.db.query('campaignRestoreAssets').withIndex('by_job',q=>q.eq('jobId',jobId!)).collect();
 for(const asset of uploads)if(args.assets.find(a=>a.id===asset.mapId)?.sha256!==asset.sha256)throw new Error('Map checksums changed. Start a new restore request.');
 return {jobId,uploads:uploads.map(a=>({mapId:a.mapId,ticket:a._id,ready:!!a.storageId,chunkBytes:CHUNK_BYTES})),complete:old?.state==='complete',campaignId:old?.campaignId??null,worldId:old?.worldId??null};
}});

export const restoreAssetInfo=internalQuery({args:{ticket:v.id('campaignRestoreAssets')},handler:async(ctx,{ticket})=>{const asset=await assetForOwner(ctx,ticket),chunks=await ctx.db.query('campaignRestoreChunks').withIndex('by_asset',q=>q.eq('assetId',ticket)).collect();return {asset,chunks:chunks.sort((a,b)=>a.index-b.index)};}});
export const attachRestoreChunk=internalMutation({args:{ticket:v.id('campaignRestoreAssets'),index:v.number(),storageId:v.id('_storage'),size:v.number(),sha256:v.string()},handler:async(ctx,args)=>{
 const asset=await assetForOwner(ctx,args.ticket);if(asset.storageId)throw new Error('This map is already ready to restore.');
 const chunks=await ctx.db.query('campaignRestoreChunks').withIndex('by_asset',q=>q.eq('assetId',args.ticket)).collect(),old=chunks.find(c=>c.index===args.index);
 if(old){const info:any=await ctx.db.system.get(old.storageId);if(old.size!==args.size||!info||fileHash(info.sha256)!==args.sha256)throw new Error('A retried map chunk has different bytes. Cancel the restore and retry.');await ctx.storage.delete(args.storageId);return true;}
 const expected=Math.min(CHUNK_BYTES,asset.size-args.index*CHUNK_BYTES);
 if(!Number.isSafeInteger(args.index)||args.index<0||expected<=0||args.size!==expected||chunks.length>=Math.ceil(asset.size/CHUNK_BYTES))throw new Error('Invalid map chunk size or position.');
 await ctx.db.insert('campaignRestoreChunks',{ownerId:asset.ownerId,assetId:args.ticket,index:args.index,storageId:args.storageId,size:args.size});return true;
}});
export const uploadRestoreChunk=action({args:{ticket:v.id('campaignRestoreAssets'),index:v.number(),bytes:v.bytes()},handler:async(ctx,args):Promise<any>=>{
 const {asset}=await ctx.runQuery(ref<'query'>('campaignBuilder:restoreAssetInfo'),{ticket:args.ticket});
 const expected=Math.min(CHUNK_BYTES,asset.size-args.index*CHUNK_BYTES);
 if(!Number.isSafeInteger(args.index)||args.index<0||expected<=0||args.bytes.byteLength!==expected||asset.storageId)throw new Error('Invalid map chunk size or position.');
 const sha256=await digest(args.bytes),storageId=await ctx.storage.store(new Blob([args.bytes],{type:'application/octet-stream'}));
 try{return await ctx.runMutation(ref<'mutation'>('campaignBuilder:attachRestoreChunk'),{ticket:args.ticket,index:args.index,storageId,size:args.bytes.byteLength,sha256});}
 catch(error){await ctx.storage.delete(storageId);throw error;}
}});
export const sealRestoreAsset=internalMutation({args:{ticket:v.id('campaignRestoreAssets'),storageId:v.id('_storage'),sha256:v.string()},handler:async(ctx,args)=>{
 const asset=await assetForOwner(ctx,args.ticket),info=await ctx.db.system.get(args.storageId);
 if(asset.storageId){await ctx.storage.delete(args.storageId);return true;}
 if(!info||info.size!==asset.size||info.contentType&&info.contentType!==asset.type||args.sha256!==asset.sha256||fileHash(info.sha256)!==asset.sha256)throw new Error('Restored map bytes do not match the archive checksum.');
 await ctx.db.patch(args.ticket,{storageId:args.storageId});
 const chunks=await ctx.db.query('campaignRestoreChunks').withIndex('by_asset',q=>q.eq('assetId',args.ticket)).collect();for(const chunk of chunks){await ctx.db.delete(chunk._id);await ctx.storage.delete(chunk.storageId);}return true;
}});
export const finishRestoreAsset=action({args:{ticket:v.id('campaignRestoreAssets')},handler:async(ctx,{ticket}):Promise<any>=>{
 const {asset,chunks}=await ctx.runQuery(ref<'query'>('campaignBuilder:restoreAssetInfo'),{ticket});if(asset.storageId)return {ready:true};
 if(chunks.length!==Math.ceil(asset.size/CHUNK_BYTES)||chunks.some((c:any,i:number)=>c.index!==i))throw new Error('Some map chunks are missing. Upload the map again before restoring.');
 // Storage Blobs can be consumed by their first read in the Convex isolate.
 // Read each chunk once, verify bytes, then give storage a fresh unread Blob.
 const raw=new Uint8Array(asset.size);let offset=0;
 for(const chunk of chunks){const blob=await ctx.storage.get(chunk.storageId);if(!blob||blob.size!==chunk.size)throw new Error('A staged map chunk is missing. Cancel and try again.');const part=new Uint8Array(await blob.arrayBuffer());if(part.byteLength!==chunk.size||offset+part.byteLength>raw.byteLength)throw new Error('A staged map chunk is incomplete. Cancel and try again.');raw.set(part,offset);offset+=part.byteLength;}
 const sha256=await digest(raw);
 if(offset!==asset.size||sha256!==asset.sha256||!validMapHeader(raw.subarray(0,16),asset.type))throw new Error('Restored map bytes do not match the archive checksum or image type.');
 const storageId=await ctx.storage.store(new Blob([raw],{type:asset.type}));
 try{await ctx.runMutation(ref<'mutation'>('campaignBuilder:sealRestoreAsset'),{ticket,storageId,sha256});return {ready:true};}catch(error){await ctx.storage.delete(storageId);throw error;}
}});

export const restore=mutation({args:{jobId:v.id('campaignRestoreJobs'),document:v.any()},handler:async(ctx,args)=>{
 const job=await jobForOwner(ctx,args.jobId,true);boundedDocument(args.document);
 if(await hash(args.document)!==job.documentHash)throw new Error('The archive changed during restore. Start a new restore request.');
 if(job.state==='complete')return {campaignId:job.campaignId,worldId:job.worldId??null,characterRestore:'source-files-only'};
 const doc=args.document,assets=await ctx.db.query('campaignRestoreAssets').withIndex('by_job',q=>q.eq('jobId',args.jobId)).collect();
 if(assets.length!==doc.maps.length)throw new Error('Map restore staging is incomplete.');
 for(const map of doc.maps){const asset=assets.find(a=>a.mapId===map.id);if(!asset?.storageId||asset.ownerId!==job.ownerId||asset.size!==map.size||asset.type!==map.type)throw new Error('Map restore staging is incomplete.');const info:any=await ctx.db.system.get(asset.storageId);if(!info||info.size!==map.size||info.contentType&&info.contentType!==map.type||fileHash(info.sha256)!==asset.sha256)throw new Error('Staged map bytes are missing or changed. Upload them again.');}
 if(!doc.rules.base||['other','original'].includes(doc.rules.base)&&!doc.rules.name.trim())throw new Error('Name the campaign’s rules profile before restoring to your account.');
 const now=Date.now(),campaignId=await ctx.db.insert('campaigns',{ownerId:job.ownerId,portableId:crypto.randomUUID(),name:doc.name.trim()||'Restored campaign',...(['savageWorlds','dnd5e','pathfinder2e'].includes(doc.rules.base)?{system:doc.rules.base}:{}),rulesProfile:doc.rules,...(doc.version===2?{preparationVersion:2,...(doc.provenance?{sourceProvenance:doc.provenance}:{})}:{}),archived:false,revision:1,updatedAt:now});
 const mapping=new Map<string,string>();for(const map of doc.maps)mapping.set(map.atlas.id,crypto.randomUUID());
 let worldId:any=null;
 if(doc.world){const world=structuredClone(doc.world);world.mapKey=crypto.randomUUID();worldId=await ctx.db.insert('worldBuilds',{ownerId:job.ownerId,name:world.name,baseRules:ruleSetName(world),world,revision:1,updatedAt:now});await ctx.db.insert('campaignWorlds',{ownerId:job.ownerId,campaignId,sourceWorldId:worldId,sourceRevision:1,world,linkedAt:now});}
 if(doc.maps.length&&!worldId)throw new Error('Maps need a world in the campaign archive.');
 for(const map of doc.maps){const asset=assets.find(a=>a.mapId===map.id)!,id=mapping.get(map.atlas.id)!,atlas=remapAtlas(map.atlas,id,mapping),data={ownerId:job.ownerId,storageId:asset.storageId!,name:map.name,category:map.category,caption:map.caption,type:map.type,size:map.size,atlas};await ctx.db.insert('worldMaps',{...data,worldId,createdAt:now});await ctx.db.insert('campaignMaps',{...data,campaignId,portableId:id});}
 const recordIds=new Map<string,string>(doc.records.map((row:any)=>[row.id,crypto.randomUUID()])),sceneIds=new Map<string,string>(doc.scenes.map((row:any)=>[row.id,crypto.randomUUID()])),portableAdventures=new Map<string,string>(doc.adventures.map((row:any)=>[row.id,crypto.randomUUID()])),mapIds=new Map<string,string>(doc.maps.map((row:any)=>[row.id,mapping.get(row.atlas.id)!]));
 const adventureIds=new Map<string,any>();for(const adventure of doc.adventures){const id=portableAdventures.get(adventure.id)!;adventureIds.set(id,await ctx.db.insert('adventures',{campaignId,portableId:id,title:adventure.title,updatedAt:now}));}
 const restored={...doc,records:doc.records.map((row:any)=>({...row,id:recordIds.get(row.id),links:row.links.map((id:string)=>recordIds.get(id)),mapId:row.mapId?mapIds.get(row.mapId):'',fields:row.fields.map((field:any)=>({...field,id:crypto.randomUUID()})),participants:row.participants.map((participant:any)=>({...participant,recordId:recordIds.get(participant.recordId)}))})),scenes:doc.scenes.map((scene:any)=>({...scene,id:sceneIds.get(scene.id),adventureId:portableAdventures.get(scene.adventureId),...(doc.version===2?{locationId:scene.locationId?recordIds.get(scene.locationId):'',recordIds:scene.recordIds.map((id:string)=>recordIds.get(id)),nextSceneIds:scene.nextSceneIds.map((id:string)=>sceneIds.get(id)),mapId:scene.mapId?mapIds.get(scene.mapId):''}:{})})),sessions:doc.sessions.map((session:any)=>({...session,id:crypto.randomUUID(),adventureId:portableAdventures.get(session.adventureId),sceneIds:session.sceneIds.map((id:string)=>sceneIds.get(id))}))};
 await writeRestoredPreparation(ctx,campaignId,restored,adventureIds,now);
 await ctx.db.patch(args.jobId,{state:'complete',campaignId,...(worldId?{worldId}:{})});
 await clearStaging(ctx,job);
 // The archive retains validated native sources for deliberate local import.
 // No open draft, saved character, member, invite or journal is replaced.
 return {campaignId,worldId,characterRestore:'source-files-only'};
}});

export const cancelRestore=mutation({args:{jobId:v.id('campaignRestoreJobs')},handler:async(ctx,{jobId})=>{
 const ownerId=await identity(ctx),job=await ctx.db.get(jobId);if(!job||job.ownerId!==ownerId)editError('RESTORE_UNAVAILABLE','Restore session not found for your account.');
 if(job.state==='complete')return {cancelled:false,complete:true};
 await clearStaging(ctx,job);
 await ctx.db.delete(jobId);return {cancelled:true};
}});

async function clearStaging(ctx:any,job:any){
 const assets=await ctx.db.query('campaignRestoreAssets').withIndex('by_job',(q:any)=>q.eq('jobId',job._id)).collect();
 for(const asset of assets){if(asset.ownerId!==job.ownerId)throw new Error('Restore asset ownership is inconsistent.');const chunks=await ctx.db.query('campaignRestoreChunks').withIndex('by_asset',(q:any)=>q.eq('assetId',asset._id)).collect();for(const chunk of chunks){if(chunk.ownerId!==job.ownerId)throw new Error('Restore chunk ownership is inconsistent.');await ctx.db.delete(chunk._id);await ctx.storage.delete(chunk.storageId);}await ctx.db.delete(asset._id);if(asset.storageId)await deleteUnreferenced(ctx,asset.storageId);}
}
export const cleanupRestore=internalMutation({args:{jobId:v.id('campaignRestoreJobs')},handler:async(ctx,{jobId})=>{
 const job=await ctx.db.get(jobId);if(!job||job.state!=='staging'||job.expiresAt>Date.now())return false;
 await clearStaging(ctx,job);await ctx.db.delete(jobId);return true;
}});
