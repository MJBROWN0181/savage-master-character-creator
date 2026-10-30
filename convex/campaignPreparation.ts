import {getAuthUserId} from '@convex-dev/auth/server';
import {mutationGeneric as mutation,queryGeneric as query} from 'convex/server';
import {v} from 'convex/values';
import {validateCampaignDocument} from '../campaign-model.mjs';
import {PREPARATION_LIMITS,newPreparationRecord,newScene,newSession,projectPlayerRecord,clonePreparationGraph} from '../campaign-preparation.mjs';
import {ruleSetName} from '../builder-model.mjs';
import {editError} from './characterEditing';

const GRAPH_BYTES=4*1024*1024,PART_BYTES=900000;
const encoder=new TextEncoder();
const extensions:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
function size(value:any){return encoder.encode(JSON.stringify(value)).length;}
function part(value:any){if(size(value)>PART_BYTES)throw new Error('This preparation record exceeds the 900 KB account record limit. Split it into smaller records.');}
async function digest(value:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)))].map(b=>b.toString(16).padStart(2,'0')).join('');}
export async function preparationPortable(value:string){const h=await digest('savage-master-portable-v1:'+value);return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;}
async function rows(query:any,limit:number,label:string,budget:{size:number}){const result:any[]=[];for await(const row of query){if(result.length>=limit)throw new Error(`This campaign exceeds the ${limit} ${label} limit.`);budget.size+=size(row);if(budget.size>GRAPH_BYTES)throw new Error('This campaign exceeds the 4 MB account preparation text limit. Choose a smaller campaign.');result.push(row);}return result;}
function validate(document:any){validateCampaignDocument(document,{draft:true});if(size(document)>GRAPH_BYTES)throw new Error('This campaign exceeds the 4 MB account preparation text limit. Choose a smaller campaign.');for(const record of document.records)part(record);}
export async function preparationAccess(ctx:any,campaignId:any,gm=false){
 const requesterScope=await getAuthUserId(ctx);if(!requesterScope)editError('SIGN_IN_REQUIRED','Sign in to use campaign preparation.');
 const campaign=await ctx.db.get(campaignId);if(!campaign)editError('CAMPAIGN_UNAVAILABLE','Campaign not found.');
 const member=await ctx.db.query('campaignMembers').withIndex('by_campaign_user',(q:any)=>q.eq('campaignId',campaignId).eq('userId',requesterScope)).unique();
 const isOwner=campaign.ownerId===requesterScope,isGM=isOwner||member?.role==='gm';
 if(!isOwner&&!member||gm&&!isGM)editError('CAMPAIGN_UNAVAILABLE','Campaign preparation access denied.');
 return {requesterScope,campaign,isGM,isOwner};
}
export function preparationGuard(campaign:any,expectedRevision:any,expectedRequesterScope?:any,requesterScope?:any){
 if(expectedRequesterScope!==undefined&&expectedRequesterScope!==requesterScope)editError('ACCOUNT_CHANGED','Your account changed. Keep your draft and reopen this campaign.');
 if(expectedRevision===undefined)editError('UPDATE_REQUIRED','Update the app before editing this campaign preparation. Your device draft is still here.');
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||(campaign.revision??0)!==expectedRevision)editError('CAMPAIGN_CONFLICT','Campaign preparation changed. Keep your draft and reload the saved preparation.');
 if(campaign.archived)editError('CAMPAIGN_ARCHIVED','Restore this archived campaign before editing its preparation.');
}
export async function advancePreparation(ctx:any,campaign:any){const revision=(campaign.revision??0)+1;await ctx.db.patch(campaign._id,{revision,preparationVersion:2,updatedAt:Date.now()});return revision;}

// Portable references are separate from mutation locators. Both legacy scenes
// and new preparation use this same graph for validation, masters and archives.
export async function preparationGraph(ctx:any,campaign:any){
 const budget={size:0},campaignId=campaign._id;
 const world=await ctx.db.query('campaignWorlds').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)).unique();
 if(world){budget.size+=size(world);if(world.ownerId!==campaign.ownerId)editError('CAMPAIGN_UNAVAILABLE','Linked world ownership changed.');}
 const maps=await rows(ctx.db.query('campaignMaps').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)),50,'map',budget);
 if(maps.some(map=>map.ownerId!==campaign.ownerId))editError('CAMPAIGN_UNAVAILABLE','Linked map ownership changed.');
 const adventures=await rows(ctx.db.query('adventures').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)),100,'adventure',budget);
 const records=await rows(ctx.db.query('campaignRecords').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)),PREPARATION_LIMITS.records,'record',budget);
 const sessions=await rows(ctx.db.query('campaignSessions').withIndex('by_campaign',(q:any)=>q.eq('campaignId',campaignId)),PREPARATION_LIMITS.sessions,'session',budget);
 const scenes:any[]=[],canonicalScenes:any[]=[],canonicalAdventures:any[]=[];
 for(const adventure of adventures){const adventureId=adventure.portableId||await preparationPortable(String(adventure._id));canonicalAdventures.push({id:adventureId,title:adventure.title});const group=await rows(ctx.db.query('scenes').withIndex('by_adventure',(q:any)=>q.eq('adventureId',adventure._id)),500,'scene',budget);if(scenes.length+group.length>500)throw new Error('This campaign exceeds the 500 scene limit.');for(const scene of group){scenes.push(scene);canonicalScenes.push({position:group.indexOf(scene),status:'prepared',purpose:'',locationId:'',recordIds:[],nextSceneIds:[],mapId:'',...scene.preparation,id:scene.portableId||await preparationPortable(String(scene._id)),adventureId,title:scene.title,notes:scene.notes,playerText:scene.playerText||''});}}
 const expanded=campaign.preparationVersion===2||records.length>0||sessions.length>0||scenes.some(scene=>scene.preparation!==undefined);
 const rules=campaign.rulesProfile||{base:campaign.system||'',name:world?.world.rules.name||'',edition:world?.world.rules.edition||'',setting:''};
 const document={version:expanded?2:1,kind:'savage-master-campaign',id:campaign.portableId||await preparationPortable(String(campaignId)),name:campaign.name,rules,world:world?.world??null,adventures:canonicalAdventures,scenes:expanded?canonicalScenes:canonicalScenes.map(({id,adventureId,title,notes,playerText})=>({id,adventureId,title,notes,playerText})),records:records.map(row=>row.data),sessions:sessions.map(row=>row.data),maps:maps.map(map=>({id:map.portableId,name:map.name,category:map.category,caption:map.caption,type:map.type,size:map.size,atlas:map.atlas,assetPath:`assets/maps/${map.portableId}.${extensions[map.type]}`})),characters:[],...(expanded&&campaign.sourceProvenance?{provenance:campaign.sourceProvenance}:{})};
 return {document,records,sessions,scenes,adventures,maps,world,canonicalScenes};
}

export const getPreparation=query({args:{campaignId:v.id('campaigns')},handler:async(ctx,{campaignId})=>{
 const access=await preparationAccess(ctx,campaignId),graph=await preparationGraph(ctx,access.campaign);
 const base={campaignId,requesterScope:access.requesterScope,revision:access.campaign.revision??0,isGM:access.isGM,isOwner:access.isOwner,archived:access.campaign.archived??false,rules:graph.document.rules};
 if(!access.isGM)return {...base,records:graph.document.records.map(projectPlayerRecord).filter(Boolean),sessions:graph.document.sessions.filter((s:any)=>s.published).map(({id,title,date,recap}:any)=>({id,title,date,recap})),adventures:[],scenes:[],maps:[],sourceMaster:null};
 const source=access.campaign.sourceMasterRevisionId?await ctx.db.get(access.campaign.sourceMasterRevisionId):null;
 const provenance=access.campaign.sourceProvenance;
 return {...base,records:graph.records.map(row=>({...row.data,_id:row._id})),adventures:graph.adventures.map((row,index)=>({...graph.document.adventures[index],_id:row._id})),scenes:graph.scenes.map((row,index)=>({...graph.canonicalScenes[index],_id:row._id,adventureDbId:row.adventureId})).sort((a,b)=>a.position-b.position),sessions:graph.sessions.map(row=>({...row.data,_id:row._id,adventureDbId:graph.adventures.find(a=>(a.portableId||graph.document.adventures[graph.adventures.indexOf(a)].id)===row.data.adventureId)?._id??null})),maps:graph.maps.map(map=>({id:map.portableId,name:map.name,category:map.category})),sourceMaster:source||provenance?{masterId:source?.masterId??null,masterRevisionId:source?._id??null,number:provenance?.revision??source?.number,name:provenance?.name??source?.name,createdAt:provenance?.createdAt??source?.createdAt,masterUuid:provenance?.masterUuid??null,imported:!source}:null};
}});
const guardArgs={campaignId:v.id('campaigns'),expectedRevision:v.number(),expectedRequesterScope:v.optional(v.id('users'))};
async function edit(ctx:any,args:any){const access=await preparationAccess(ctx,args.campaignId,true);preparationGuard(access.campaign,args.expectedRevision,args.expectedRequesterScope,access.requesterScope);return {...access,graph:await preparationGraph(ctx,access.campaign)};}
function replace(rows:any[],id:string,value:any){const index=rows.findIndex(row=>row.id===id);if(index<0)rows.push(value);else rows[index]=value;}

export const saveRecord=mutation({args:{...guardArgs,id:v.optional(v.id('campaignRecords')),record:v.any()},handler:async(ctx,args)=>{
 const {campaign,graph}=await edit(ctx,args),old=args.id?await ctx.db.get(args.id):null;
 if(args.id&&(!old||old.campaignId!==args.campaignId))editError('RECORD_UNAVAILABLE','Preparation record not found in this campaign.');
 const id=old?.portableId||crypto.randomUUID(),data={...(old?.data||newPreparationRecord(args.record.kind)),...args.record,id};if(args.record.id!==undefined&&args.record.id!==id)throw new Error('The record identity cannot change.');
 if(typeof data.title!=='string'||!data.title.trim())throw new Error('Give the preparation record a title.');part(data);graph.document.version=2;graph.document.scenes=graph.canonicalScenes;replace(graph.document.records,id,data);validate(graph.document);
 let rowId=args.id;if(rowId)await ctx.db.patch(rowId,{data,updatedAt:Date.now()});else rowId=await ctx.db.insert('campaignRecords',{campaignId:args.campaignId,portableId:id,data,updatedAt:Date.now()});
 return {id:rowId,portableId:id,revision:await advancePreparation(ctx,campaign)};
}});
export const archiveRecord=mutation({args:{...guardArgs,id:v.id('campaignRecords'),archived:v.boolean()},handler:async(ctx,args)=>{
 const {campaign,graph}=await edit(ctx,args),old=await ctx.db.get(args.id);if(!old||old.campaignId!==args.campaignId)editError('RECORD_UNAVAILABLE','Preparation record not found in this campaign.');
 const data={...old.data,archived:args.archived};replace(graph.document.records,old.portableId,data);validate(graph.document);await ctx.db.patch(args.id,{data,updatedAt:Date.now()});return {revision:await advancePreparation(ctx,campaign),archived:args.archived};
}});
export const saveScene=mutation({args:{...guardArgs,id:v.optional(v.id('scenes')),adventureId:v.id('adventures'),scene:v.any()},handler:async(ctx,args)=>{
 const {campaign,graph}=await edit(ctx,args),adventure=graph.adventures.find(row=>row._id===args.adventureId),old=args.id?await ctx.db.get(args.id):null;
 if(!adventure)editError('SCENE_UNAVAILABLE','Choose an adventure from this campaign.');
 if(args.id&&(!old||old.adventureId!==args.adventureId))editError('SCENE_UNAVAILABLE','Scene not found in this adventure.');
 const id=old?.portableId||await (old?preparationPortable(String(old._id)):Promise.resolve(crypto.randomUUID())),adventureId=graph.document.adventures[graph.adventures.indexOf(adventure)].id;
 const data={...newScene(adventureId,graph.scenes.length),...(old?{title:old.title,notes:old.notes,playerText:old.playerText||''}:{}),...(old?.preparation||{}),...args.scene,id,adventureId};if(typeof data.title!=='string'||!data.title.trim())throw new Error('Give the scene a title.');if(args.scene.id!==undefined&&args.scene.id!==id)throw new Error('The scene identity cannot change.');
 graph.document.version=2;graph.document.scenes=graph.canonicalScenes;replace(graph.document.scenes,id,data);validate(graph.document);
 const {title,notes,playerText,position,status,purpose,locationId,recordIds,nextSceneIds,mapId}=data,fields={portableId:id,title,notes,playerText,preparation:{position,status,purpose,locationId,recordIds,nextSceneIds,mapId},updatedAt:Date.now()};
 let rowId=args.id;if(rowId)await ctx.db.patch(rowId,fields);else rowId=await ctx.db.insert('scenes',{adventureId:args.adventureId,...fields});return {id:rowId,portableId:id,revision:await advancePreparation(ctx,campaign)};
}});
export const reorderScenes=mutation({args:{...guardArgs,adventureId:v.id('adventures'),sceneIds:v.array(v.id('scenes'))},handler:async(ctx,args)=>{
 const {campaign,graph}=await edit(ctx,args),adventure=graph.adventures.find(row=>row._id===args.adventureId),group=graph.scenes.filter(row=>row.adventureId===args.adventureId);
 if(!adventure||args.sceneIds.length!==group.length||new Set(args.sceneIds).size!==group.length||args.sceneIds.some(id=>!group.some(scene=>scene._id===id)))throw new Error('Choose every scene in this adventure exactly once when changing its order.');
 graph.document.version=2;graph.document.scenes=graph.canonicalScenes;
 for(let index=0;index<args.sceneIds.length;index++){const row=group.find(scene=>scene._id===args.sceneIds[index])!,data=graph.canonicalScenes[graph.scenes.indexOf(row)];data.position=index;const {position,status,purpose,locationId,recordIds,nextSceneIds,mapId}=data;await ctx.db.patch(row._id,{portableId:data.id,preparation:{position,status,purpose,locationId,recordIds,nextSceneIds,mapId},updatedAt:Date.now()});}
 validate(graph.document);return {revision:await advancePreparation(ctx,campaign)};
}});
export const saveSession=mutation({args:{...guardArgs,id:v.optional(v.id('campaignSessions')),session:v.any(),reviewedRecap:v.optional(v.boolean())},handler:async(ctx,args)=>{
 const {campaign,graph}=await edit(ctx,args),old=args.id?await ctx.db.get(args.id):null;if(args.id&&(!old||old.campaignId!==args.campaignId))editError('SESSION_UNAVAILABLE','Session not found in this campaign.');
 const id=old?.portableId||crypto.randomUUID(),data={...newSession(),...args.session,id};if(typeof data.title!=='string'||!data.title.trim())throw new Error('Give the session a title.');if(args.session.id!==undefined&&args.session.id!==id)throw new Error('The session identity cannot change.');
 if(data.published&&(!old?.data.published||['title','date','recap'].some(key=>old.data[key]!==data[key]))&&args.reviewedRecap!==true)editError('RECAP_REVIEW_REQUIRED','Review the party recap, title and date, then explicitly approve publishing them. Private session notes are separate.');
 graph.document.version=2;graph.document.scenes=graph.canonicalScenes;replace(graph.document.sessions,id,data);validate(graph.document);
 let rowId=args.id;if(rowId)await ctx.db.patch(rowId,{data,updatedAt:Date.now()});else rowId=await ctx.db.insert('campaignSessions',{campaignId:args.campaignId,portableId:id,data,updatedAt:Date.now()});return {id:rowId,portableId:id,revision:await advancePreparation(ctx,campaign)};
}});

export const setArchived=mutation({args:{...guardArgs,archived:v.boolean()},handler:async(ctx,args)=>{
 const access=await preparationAccess(ctx,args.campaignId,true);if(!access.isOwner)editError('CAMPAIGN_UNAVAILABLE','Only the owner can archive or restore a campaign.');
 preparationGuard({...access.campaign,archived:false},args.expectedRevision,args.expectedRequesterScope,access.requesterScope);
 const revision=(access.campaign.revision??0)+1;await ctx.db.patch(args.campaignId,{archived:args.archived,revision,updatedAt:Date.now()});return {revision,archived:args.archived};
}});

async function ownMaster(ctx:any,masterId:any){const ownerId=await getAuthUserId(ctx),master=await ctx.db.get(masterId);if(!ownerId||!master||master.ownerId!==ownerId)editError('MASTER_UNAVAILABLE','Private preparation master not found in your account.');return master;}
export const listMasters=query({args:{},handler:async ctx=>{const ownerId=await getAuthUserId(ctx);if(!ownerId)return [];const result=await ctx.db.query('campaignMasters').withIndex('by_owner',q=>q.eq('ownerId',ownerId)).take(101);if(result.length>100)throw new Error('Your account exceeds the 100 preparation master limit.');return result.map(row=>({id:row._id,name:row.name,latestRevision:row.latestRevision,latestRevisionId:row.latestRevisionId,updatedAt:row.updatedAt}));}});
export const getMaster=query({args:{masterId:v.id('campaignMasters')},handler:async(ctx,{masterId})=>{const master=await ownMaster(ctx,masterId),revisions=await ctx.db.query('campaignMasterRevisions').withIndex('by_master',q=>q.eq('masterId',masterId)).take(101);if(revisions.length>100)throw new Error('This master exceeds the 100 immutable revision limit.');return {id:masterId,requesterScope:master.ownerId,name:master.name,latestRevision:master.latestRevision,revisions:revisions.map(row=>({id:row._id,number:row.number,createdAt:row.createdAt}))};}});
export const saveMaster=mutation({args:{...guardArgs,masterId:v.optional(v.id('campaignMasters')),expectedMasterRevision:v.optional(v.number()),name:v.string(),selection:v.object({includeWorld:v.boolean(),recordIds:v.array(v.string()),adventureIds:v.array(v.string()),sceneIds:v.array(v.string()),mapIds:v.array(v.string())})},handler:async(ctx,args)=>{
 const {campaign,graph,requesterScope,isOwner}=await edit(ctx,args);if(!isOwner)editError('MASTER_UNAVAILABLE','Only the campaign owner can snapshot its world and preparation into a private master.');
 if(!args.name.trim()||args.name.length>160)throw new Error('Give the private master a name under 160 characters.');
 const old=args.masterId?await ownMaster(ctx,args.masterId):null;if(old&&args.expectedMasterRevision!==old.latestRevision)editError('MASTER_CONFLICT','The private master has a newer revision. Reload it before saving a new revision.');
 if(old&&old.latestRevision>=100)throw new Error('This master reached its 100 immutable revision limit. Create another master.');
 if(!old&&(await ctx.db.query('campaignMasters').withIndex('by_owner',(q:any)=>q.eq('ownerId',requesterScope)).take(100)).length>=100)throw new Error('Your account reached its 100 preparation master limit.');
 const {provenance:ignoredProvenance,...source}=graph.document,select=(all:any[],ids:string[],label:string)=>{if(new Set(ids).size!==ids.length||ids.some(id=>!all.some(row=>row.id===id)))throw new Error(`Choose existing, distinct ${label} for this master.`);return all.filter(row=>ids.includes(row.id));};
 const document={...source,version:2,id:crypto.randomUUID(),name:args.name.trim(),world:args.selection.includeWorld?source.world:null,records:select(source.records,args.selection.recordIds,'records'),adventures:select(source.adventures,args.selection.adventureIds,'adventures'),scenes:select(graph.canonicalScenes,args.selection.sceneIds,'scenes').map(scene=>({...scene,status:'prepared'})),maps:select(source.maps,args.selection.mapIds,'maps'),sessions:[],characters:[]};
 if(document.maps.length&&!document.world)throw new Error('Include a world snapshot for the selected maps in the private master.');
 if(!document.rules.base||['other','original'].includes(document.rules.base)&&!document.rules.name.trim())throw new Error('Choose a named rules profile before creating a private master.');validate(document);
 for(const map of document.maps){const original=graph.maps.find(row=>row.portableId===map.id),info:any=original?await ctx.db.system.get(original.storageId):null;if(!info||info.size!==map.size||info.contentType&&info.contentType!==map.type)throw new Error('Original map bytes are missing. Repair the map before saving a master.');}
 const now=Date.now(),number=(old?.latestRevision??0)+1,masterId=old?._id||await ctx.db.insert('campaignMasters',{ownerId:requesterScope,portableId:crypto.randomUUID(),name:args.name.trim(),latestRevision:0,createdAt:now,updatedAt:now});
 const masterRevisionId=await ctx.db.insert('campaignMasterRevisions',{ownerId:requesterScope,masterId,number,version:2,portableId:document.id,name:document.name,rules:document.rules,createdAt:now});
 const write=async(kind:'world'|'map'|'record'|'adventure'|'scene',id:string,data:any,storageId?:any)=>{part(data);await ctx.db.insert('campaignMasterParts',{ownerId:requesterScope,revisionId:masterRevisionId,kind,portableId:id,data,...(storageId?{storageId}:{})});};
 if(document.world)await write('world',document.world.mapKey||crypto.randomUUID(),document.world);for(const map of document.maps)await write('map',map.id,map,graph.maps.find(row=>row.portableId===map.id)!.storageId);for(const record of document.records)await write('record',record.id,record);for(const adventure of document.adventures)await write('adventure',adventure.id,adventure);for(const scene of document.scenes)await write('scene',scene.id,scene);
 await ctx.db.patch(masterId,{name:args.name.trim(),latestRevision:number,latestRevisionId:masterRevisionId,updatedAt:now});return {masterId,masterRevisionId,number};
}});

export const startRun=mutation({args:{masterRevisionId:v.id('campaignMasterRevisions'),name:v.string(),requestId:v.string(),expectedRequesterScope:v.optional(v.id('users'))},handler:async(ctx,args)=>{
 const ownerId=await getAuthUserId(ctx);if(!ownerId)editError('SIGN_IN_REQUIRED','Sign in to start a campaign run.');if(args.expectedRequesterScope!==undefined&&args.expectedRequesterScope!==ownerId)editError('ACCOUNT_CHANGED','Your account changed. Start the run again.');
 if(!args.name.trim()||args.name.length>160||!/^[A-Za-z0-9_-]{16,100}$/.test(args.requestId))throw new Error('Name the run and use a valid request ID.');
 const revision=await ctx.db.get(args.masterRevisionId);if(!revision||revision.ownerId!==ownerId)editError('MASTER_UNAVAILABLE','Private master revision not found in your account.');const master=await ownMaster(ctx,revision.masterId);
 const old=await ctx.db.query('campaignRunRequests').withIndex('by_owner_request',(q:any)=>q.eq('ownerId',ownerId).eq('requestId',args.requestId)).unique();if(old){if(old.masterRevisionId!==args.masterRevisionId||old.name!==args.name.trim())throw new Error('This run request belongs to a different master or run name. Start a new request.');return {campaignId:old.campaignId,worldId:old.worldId??null,revision:1};}
 const parts=await rows(ctx.db.query('campaignMasterParts').withIndex('by_revision',(q:any)=>q.eq('revisionId',args.masterRevisionId)),1151,'master part',{size:0});if(parts.some(row=>row.ownerId!==ownerId))editError('MASTER_UNAVAILABLE','Private master part ownership changed.');
 const document={version:revision.version,kind:'savage-master-campaign',id:revision.portableId,name:revision.name,rules:revision.rules,world:parts.find(row=>row.kind==='world')?.data??null,maps:parts.filter(row=>row.kind==='map').map(row=>row.data),records:parts.filter(row=>row.kind==='record').map(row=>row.data),adventures:parts.filter(row=>row.kind==='adventure').map(row=>row.data),scenes:parts.filter(row=>row.kind==='scene').map(row=>row.data),sessions:[],characters:[]};validate(document);
 for(const map of document.maps){const source=parts.find(row=>row.kind==='map'&&row.portableId===map.id),info:any=source?.storageId?await ctx.db.system.get(source.storageId):null;if(!info||info.size!==map.size||info.contentType&&info.contentType!==map.type)throw new Error('A private master map image is missing. Restore that original image before starting a run.');}
 const copy=clonePreparationGraph(document) as any;copy.name=args.name.trim();copy.provenance={masterUuid:master.portableId,revision:revision.number,name:revision.name,createdAt:revision.createdAt};validate(copy);const now=Date.now(),campaignId=await ctx.db.insert('campaigns',{ownerId,portableId:copy.id,name:copy.name,...(['savageWorlds','dnd5e','pathfinder2e'].includes(copy.rules.base)?{system:copy.rules.base}:{}),rulesProfile:copy.rules,preparationVersion:2,revision:1,archived:false,sourceMasterId:revision.masterId,sourceMasterRevisionId:args.masterRevisionId,sourceProvenance:copy.provenance,updatedAt:now});
 let worldId:any=null;if(copy.world){worldId=await ctx.db.insert('worldBuilds',{ownerId,name:copy.world.name,baseRules:ruleSetName(copy.world),world:copy.world,revision:1,updatedAt:now});await ctx.db.insert('campaignWorlds',{ownerId,campaignId,sourceWorldId:worldId,sourceRevision:1,world:copy.world,linkedAt:now});}
 for(let index=0;index<copy.maps.length;index++){const map=copy.maps[index],original=document.maps[index],storageId=parts.find(row=>row.kind==='map'&&row.portableId===original.id)!.storageId;const data={ownerId,storageId,name:map.name,category:map.category,caption:map.caption,type:map.type,size:map.size,atlas:map.atlas};if(worldId)await ctx.db.insert('worldMaps',{...data,worldId,createdAt:now});await ctx.db.insert('campaignMaps',{...data,campaignId,portableId:map.id});}
 const adventureIds=new Map<string,any>();for(const adventure of copy.adventures)adventureIds.set(adventure.id,await ctx.db.insert('adventures',{campaignId,portableId:adventure.id,title:adventure.title,updatedAt:now}));
 await writeRestoredPreparation(ctx,campaignId,copy,adventureIds,now);
 await ctx.db.insert('campaignRunRequests',{ownerId,requestId:args.requestId,masterRevisionId:args.masterRevisionId,name:copy.name,campaignId,...(worldId?{worldId}:{})});return {campaignId,worldId,revision:1};
}});

export async function writeRestoredPreparation(ctx:any,campaignId:any,document:any,adventureIds:Map<string,any>,now:number){
 for(const record of document.records){part(record);await ctx.db.insert('campaignRecords',{campaignId,portableId:record.id,data:record,updatedAt:now});}
 for(const scene of document.scenes){const {position,status,purpose,locationId,recordIds,nextSceneIds,mapId}=scene;await ctx.db.insert('scenes',{adventureId:adventureIds.get(scene.adventureId),portableId:scene.id,title:scene.title,notes:scene.notes,playerText:scene.playerText,...(document.version===2?{preparation:{position,status,purpose,locationId,recordIds,nextSceneIds,mapId}}:{}),updatedAt:now});}
 for(const session of document.sessions){part(session);await ctx.db.insert('campaignSessions',{campaignId,portableId:session.id,data:session,updatedAt:now});}
}
