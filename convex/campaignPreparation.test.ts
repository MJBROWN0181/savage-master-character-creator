import {convexTest} from 'convex-test';
import {expect,test} from 'vitest';
import {makeFunctionReference as ref} from 'convex/server';
import schema from './schema';
import {newWorld} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
import {newPreparationRecord,recordKinds} from '../campaign-preparation.mjs';
import {newDndCharacter} from '../dnd-model.mjs';
import {createCampaignArchive,readCampaignArchive} from '../campaign-package.mjs';
const modules=import.meta.glob('./**/*.ts');
const q=(name:string)=>ref<'query'>('campaignPreparation:'+name),m=(name:string)=>ref<'mutation'>('campaignPreparation:'+name);
const bq=(name:string)=>ref<'query'>('campaignBuilder:'+name),bm=(name:string)=>ref<'mutation'>('campaignBuilder:'+name),ba=(name:string)=>ref<'action'>('campaignBuilder:'+name);
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
async function setup(withMap=true){
 const t=convexTest(schema,modules),ownerId=await t.run(c=>c.db.insert('users',{})),gmId=await t.run(c=>c.db.insert('users',{})),playerId=await t.run(c=>c.db.insert('users',{})),outsiderId=await t.run(c=>c.db.insert('users',{})),owner=t.withIdentity({subject:ownerId}),gm=t.withIdentity({subject:gmId}),player=t.withIdentity({subject:playerId}),outsider=t.withIdentity({subject:outsiderId});
 const world=newWorld();world.name='Private coast';world.rules.base='dnd5e';world.rules.edition='2024';world.secrets='World secret';
 const worldId=await owner.mutation(ref<'mutation'>('masterBuilder:save'),{world}),campaignId=await owner.mutation(ref<'mutation'>('privateWorkspaces:createCampaign'),{name:'Source preparation',system:'dnd5e'});
 let mapId:any=null,storageId:any=null;
 if(withMap){storageId=await t.run(c=>c.storage.store(new Blob([png],{type:'image/png'})));await t.run(c=>(c.db as any).patch(storageId,{contentType:'image/png'}));mapId=await t.run(c=>c.db.insert('worldMaps',{ownerId,worldId,storageId,name:'Original map',category:'Region',caption:'GM map caption',type:'image/png',size:16,createdAt:0,atlas:newAtlas('original-atlas')}));}
 await owner.mutation(bm('linkWorld'),{campaignId,worldId,expectedWorldRevision:1,expectedCampaignRevision:0});
 const adventureId=await owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId,title:'Prepared adventure'});
 await t.run(async c=>{await c.db.insert('campaignMembers',{campaignId,userId:gmId,role:'gm'});await c.db.insert('campaignMembers',{campaignId,userId:playerId,role:'player'});});
 return {t,ownerId,gmId,playerId,outsiderId,owner,gm,player,outsider,campaignId,worldId,world,adventureId,mapId,storageId};
}
async function prep(s:any,client=s.owner,campaignId=s.campaignId){return client.query(q('getPreparation'),{campaignId});}
function record(kind:any,title:string,extra:any={}){const {id,...base}=newPreparationRecord(kind);return {...base,title,...extra};}
async function saveRecord(s:any,value:any,id?:any,client=s.owner,campaignId=s.campaignId){const current=await prep(s,client,campaignId);return client.mutation(m('saveRecord'),{campaignId,expectedRevision:current.revision,expectedRequesterScope:current.requesterScope,...(id?{id}:{}),record:value});}
async function saveScene(s:any,value:any,id?:any,campaignId=s.campaignId,adventureId=s.adventureId){const current=await prep(s,s.owner,campaignId);return s.owner.mutation(m('saveScene'),{campaignId,expectedRevision:current.revision,expectedRequesterScope:s.ownerId,adventureId,...(id?{id}:{}),scene:value});}
async function saveSession(s:any,value:any,reviewedRecap=false,id?:any){const current=await prep(s);return s.owner.mutation(m('saveSession'),{campaignId:s.campaignId,expectedRevision:current.revision,expectedRequesterScope:s.ownerId,...(id?{id}:{}),session:value,reviewedRecap});}
function selection(current:any){return {includeWorld:true,recordIds:current.records.map((r:any)=>r.id),adventureIds:current.adventures.map((r:any)=>r.id),sceneIds:current.scenes.map((r:any)=>r.id),mapIds:current.maps.map((r:any)=>r.id)};}
async function saveMaster(s:any,extra:any={}){const current=await prep(s);return s.owner.mutation(m('saveMaster'),{campaignId:s.campaignId,expectedRevision:current.revision,expectedRequesterScope:s.ownerId,name:'Private master',selection:selection(current),...extra});}
async function snapshot(s:any,campaignId=s.campaignId){return s.owner.query(bq('exportSnapshot'),{campaignId,characterIds:[]});}

test('all preparation kinds form a typed graph; co-GMs edit while players and outsiders cannot',async()=>{
 const s=await setup(),created=new Map<string,any>();
 for(const kind of recordKinds){const extra:any={body:'PRIVATE BODY '+kind.id,gmNotes:'PRIVATE GM '+kind.id,summary:'PRIVATE SUMMARY',playerText:'Approved party text',visibility:kind.id==='handout'?'party':'gm'};if(kind.id==='encounter')extra.participants=[{recordId:created.get('npc').portableId,count:2,notes:'GM actor notes'},{recordId:created.get('creature').portableId,count:1,notes:''}];created.set(kind.id,await saveRecord(s,record(kind.id,kind.label,extra),undefined,s.gm));}
 const current=await prep(s);expect(current.records).toHaveLength(11);expect(current.isOwner).toBe(true);expect((await prep(s,s.gm)).isOwner).toBe(false);
 const player=await prep(s,s.player);expect(player.records).toEqual([{id:created.get('handout').portableId,kind:'handout',title:'Handout',playerText:'Approved party text'}]);expect(player.scenes).toEqual([]);expect(player.maps).toEqual([]);expect(JSON.stringify(player)).not.toContain('PRIVATE');
 await expect(saveRecord(s,record('lore','Denied'),undefined,s.player)).rejects.toThrow('CAMPAIGN_UNAVAILABLE');await expect(prep(s,s.outsider)).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
 await expect(s.gm.mutation(m('saveRecord'),{campaignId:s.campaignId,expectedRevision:current.revision,expectedRequesterScope:s.ownerId,record:record('lore','Wrong account')})).rejects.toThrow('ACCOUNT_CHANGED');
 await expect(saveRecord(s,record('npc','Bad edition',{statBlock:{system:'dnd5e',edition:'2014',text:'User reference'}}))).rejects.toThrow('edition must match');
 await expect(saveRecord(s,record('encounter','Bad actor',{participants:[{recordId:created.get('item').portableId,count:1,notes:''}]}))).rejects.toThrow('NPCs or creatures');
 await expect(saveRecord(s,record('lore','Dangling',{links:['missing-record']}))).rejects.toThrow('Missing record reference');
 const npc=current.records.find((r:any)=>r.kind==='npc');await saveRecord(s,record('npc','Reviewed reference',{statBlock:{system:'dnd5e',edition:'2024',text:'Descriptive reference only'}}),npc._id);
 const before=await prep(s);await s.owner.mutation(m('archiveRecord'),{campaignId:s.campaignId,expectedRevision:before.revision,id:created.get('handout').id,archived:true});expect((await prep(s,s.player)).records).toEqual([]);
 const archived=await prep(s);await s.owner.mutation(m('archiveRecord'),{campaignId:s.campaignId,expectedRevision:archived.revision,id:created.get('npc').id,archived:true});expect((await snapshot(s)).document.records.find((r:any)=>r.kind==='encounter').participants).toHaveLength(2);
});

test('stale preparation revisions and old clients cannot overwrite newer shared work',async()=>{
 const s=await setup(false),current=await prep(s),args={campaignId:s.campaignId,expectedRevision:current.revision,expectedRequesterScope:s.ownerId};
 const outcomes=await Promise.allSettled(['First','Second'].map(title=>s.owner.mutation(m('saveRecord'),{...args,record:record('lore',title)})));expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(r=>r.status==='rejected')).toHaveLength(1);expect((await prep(s)).records).toHaveLength(1);
 await expect(s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Old client'})).rejects.toThrow('UPDATE_REQUIRED');
 await expect(s.owner.mutation(ref<'mutation'>('campaigns:saveScene'),{adventureId:s.adventureId,title:'Old client',notes:''})).rejects.toThrow('UPDATE_REQUIRED');
 const fresh=await prep(s);await s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Guarded adventure',expectedRevision:fresh.revision,expectedRequesterScope:s.ownerId});expect((await prep(s)).adventures).toHaveLength(2);
});

test('scenes retain title-only defaults, validate branches and map/record refs, and reorder atomically',async()=>{
 const s=await setup(),location=await saveRecord(s,record('location','Harbor',{mapId:(await prep(s)).maps[0].id})),first=await saveScene(s,{title:'Arrival'}),second=await saveScene(s,{title:'Discovery',notes:'GM preparation',locationId:location.portableId,recordIds:[location.portableId],nextSceneIds:[first.portableId],mapId:(await prep(s)).maps[0].id});
 await saveScene(s,{title:'Arrival',nextSceneIds:[second.portableId]},first.id);const before=await prep(s);expect(before.scenes.find((r:any)=>r.id===first.portableId).status).toBe('prepared');
 const result=await s.owner.mutation(m('reorderScenes'),{campaignId:s.campaignId,adventureId:s.adventureId,expectedRevision:before.revision,sceneIds:[second.id,first.id],expectedRequesterScope:s.ownerId});expect(result.revision).toBe(before.revision+1);expect((await prep(s)).scenes.map((r:any)=>r.title)).toEqual(['Discovery','Arrival']);
 await expect(s.owner.mutation(m('reorderScenes'),{campaignId:s.campaignId,adventureId:s.adventureId,expectedRevision:result.revision,sceneIds:[first.id]})).rejects.toThrow('every scene');
 await expect(saveScene(s,{title:'Broken branch',nextSceneIds:['missing-scene']})).rejects.toThrow('Missing scene reference');
 await expect(saveScene(s,{title:'Broken map',mapId:'missing-map'})).rejects.toThrow('Missing map reference');
 await expect(saveScene(s,{title:'Broken location',locationId:'missing-record'})).rejects.toThrow('Missing location reference');
 expect((await s.owner.query(ref<'query'>('campaigns:workspace'),{campaignId:s.campaignId})).scenes.map((row:any)=>row.title)).toEqual(['Discovery','Arrival']);
 const beforeArchive=await prep(s);await s.owner.mutation(m('archiveRecord'),{campaignId:s.campaignId,id:location.id,archived:true,expectedRevision:beforeArchive.revision});expect((await snapshot(s)).document.scenes.find((row:any)=>row.id===second.portableId).recordIds).toContain(location.portableId);
});

test('Table branches resolve untouched legacy scenes through stable response-only portable IDs',async()=>{
 const s=await setup(false),legacySave=ref<'mutation'>('campaigns:saveScene'),workspace=ref<'query'>('campaigns:workspace');
 const first=await s.owner.mutation(legacySave,{adventureId:s.adventureId,title:'Legacy first',notes:'Private first scene'}),second=await s.owner.mutation(legacySave,{adventureId:s.adventureId,title:'Untouched legacy target',notes:'Private target scene'}),untouched=await s.t.run(c=>c.db.get(second));
 expect(untouched).not.toHaveProperty('portableId');
 const current=await prep(s),target=current.scenes.find((row:any)=>row._id===second);await saveScene(s,{title:'Legacy first',nextSceneIds:[target.id]},first);
 const table=await s.owner.query(workspace,{campaignId:s.campaignId}),byPortableId=new Map(table.scenes.map((row:any)=>[row.portableId,row._id])),linked=table.scenes.find((row:any)=>row._id===first);
 expect(table.scenes.every((row:any)=>typeof row.portableId==='string')).toBe(true);expect(byPortableId.get(linked.preparation.nextSceneIds[0])).toBe(second);expect(table.scenes.find((row:any)=>row._id===second).portableId).toBe(target.id);
 expect((await s.gm.query(workspace,{campaignId:s.campaignId})).scenes.find((row:any)=>row._id===second).portableId).toBe(target.id);expect((await s.owner.query(workspace,{campaignId:s.campaignId})).scenes.find((row:any)=>row._id===second).portableId).toBe(target.id);
 expect(await s.t.run(c=>c.db.get(second))).toEqual(untouched);expect((await s.player.query(workspace,{campaignId:s.campaignId})).scenes).toEqual([]);
});

test('session outcomes stay separate and only an explicitly reviewed recap reaches players',async()=>{
 const s=await setup(false),scene=await saveScene(s,{title:'Prepared possibility',notes:'GM planned possibility'}),current=await prep(s),value={adventureId:current.adventures[0].id,title:'First night',date:'2026-10-18',notes:'PRIVATE ACTUAL OUTCOME',recap:'The party reached the harbor.',published:true,sceneIds:[scene.portableId]};
 await expect(saveSession(s,value)).rejects.toThrow('RECAP_REVIEW_REQUIRED');const saved=await saveSession(s,value,true);
 const party=await prep(s,s.player);expect(party.sessions).toEqual([{id:saved.portableId,title:'First night',date:'2026-10-18',recap:'The party reached the harbor.'}]);expect(JSON.stringify(party)).not.toContain('PRIVATE ACTUAL');expect(JSON.stringify(party)).not.toContain('GM planned');
 await expect(saveSession(s,{...value,recap:'Unreviewed new recap'},false,saved.id)).rejects.toThrow('RECAP_REVIEW_REQUIRED');
 await expect(saveSession(s,{...value,title:'Unreviewed published title'},false,saved.id)).rejects.toThrow('RECAP_REVIEW_REQUIRED');await expect(saveSession(s,{...value,date:'2026-10-19'},false,saved.id)).rejects.toThrow('RECAP_REVIEW_REQUIRED');
 await saveSession(s,{...value,notes:'A later PRIVATE correction'},false,saved.id);expect((await prep(s,s.player)).sessions[0].recap).toBe(value.recap);expect((await prep(s)).scenes[0].notes).toBe('GM planned possibility');
 await expect(saveSession(s,{...value,date:'2026-02-30'},true,saved.id)).rejects.toThrow('session date');
 const otherAdventure=await s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Other adventure',expectedRevision:(await prep(s)).revision});const otherPortable=(await prep(s)).adventures.find((r:any)=>r._id===otherAdventure).id;await expect(saveSession(s,{...value,adventureId:otherPortable},true)).rejects.toThrow('session adventure');
 const frozen=await snapshot(s);await saveSession(s,{...value,published:false},false,saved.id);await expect(s.owner.mutation(bm('validateExport'),{campaignId:s.campaignId,characterIds:[],expectedStamp:frozen.stamp,expectedOwnerScope:s.ownerId})).rejects.toThrow('EXPORT_CHANGED');expect((await prep(s,s.player)).sessions).toEqual([]);
});

test('private immutable masters exclude history and create independent runs with safe idempotent retry',async()=>{
 const s=await setup(),lore=await saveRecord(s,record('lore','Original preparation',{body:'Original prep body'})),scene=await saveScene(s,{title:'Possibility',status:'played',notes:'Selected preparation'}),initial=await prep(s);
 await saveSession(s,{adventureId:initial.adventures[0].id,title:'Source history',date:'2026-10-18',notes:'SOURCE PRIVATE OUTCOME',recap:'SOURCE PARTY HISTORY',published:true,sceneIds:[scene.portableId]},true);
 await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{expectedOwnerScope:s.ownerId,snapshot:{version:1,system:'dnd5e',character:{...newDndCharacter(),name:'Original hero',notes:'CHARACTER SOURCE SECRET'}}});await s.t.run(c=>c.db.insert('privateJournals',{ownerId:s.ownerId,campaignId:s.campaignId,kind:'gm',text:'PRIVATE JOURNAL SECRET',updatedAt:0}));await s.owner.mutation(ref<'mutation'>('campaigns:invite'),{campaignId:s.campaignId});
 const current=await prep(s);await expect(s.gm.mutation(m('saveMaster'),{campaignId:s.campaignId,expectedRevision:current.revision,name:'Not owner',selection:selection(current)})).rejects.toThrow('MASTER_UNAVAILABLE');
 const master=await saveMaster(s),parts=await s.t.run(c=>c.db.query('campaignMasterParts').withIndex('by_revision',q=>q.eq('revisionId',master.masterRevisionId)).collect()),sourceText=JSON.stringify(parts);
 for(const secret of ['SOURCE PRIVATE OUTCOME','SOURCE PARTY HISTORY','CHARACTER SOURCE SECRET','PRIVATE JOURNAL SECRET'])expect(sourceText).not.toContain(secret);expect(parts.find(p=>p.kind==='scene')!.data.status).toBe('prepared');
 const requestId=crypto.randomUUID(),args={masterRevisionId:master.masterRevisionId,name:'Independent run one',requestId,expectedRequesterScope:s.ownerId},duplicates=await Promise.all([s.owner.mutation(m('startRun'),args),s.owner.mutation(m('startRun'),args)]);expect(duplicates[0]).toEqual(duplicates[1]);
 const one=duplicates[0],two=await s.owner.mutation(m('startRun'),{...args,name:'Independent run two',requestId:crypto.randomUUID()});expect(one.campaignId).not.toBe(two.campaignId);
 const first=await snapshot(s,one.campaignId),second=await snapshot(s,two.campaignId);expect(first.document.records[0].id).not.toBe(second.document.records[0].id);expect(first.document.maps[0].id).not.toBe(second.document.maps[0].id);expect(first.document.sessions).toEqual([]);expect(first.document.characters).toEqual([]);expect(first.document.scenes[0].status).toBe('prepared');
 const runPrep=await prep(s,s.owner,one.campaignId);expect(runPrep.sourceMaster).toMatchObject({masterId:master.masterId,masterRevisionId:master.masterRevisionId,number:1});await saveRecord(s,record('lore','Changed run',{body:'RUN ONLY'}),runPrep.records[0]._id,s.owner,one.campaignId);expect((await snapshot(s,two.campaignId)).document.records[0].body).toBe('Original prep body');expect(JSON.stringify(await s.t.run(c=>c.db.query('campaignMasterParts').withIndex('by_revision',q=>q.eq('revisionId',master.masterRevisionId)).collect()))).toBe(sourceText);
 await saveRecord(s,record('lore','Revised source',{body:'NEW MASTER BODY'}),lore.id);const revisionTwo=await saveMaster(s,{masterId:master.masterId,expectedMasterRevision:1});expect(revisionTwo.number).toBe(2);expect((await s.owner.query(q('getMaster'),{masterId:master.masterId})).revisions).toHaveLength(2);
 const oldRun=await s.owner.mutation(m('startRun'),{...args,name:'Later old revision run',requestId:crypto.randomUUID()}),newRun=await s.owner.mutation(m('startRun'),{...args,masterRevisionId:revisionTwo.masterRevisionId,name:'New revision run',requestId:crypto.randomUUID()});expect((await snapshot(s,oldRun.campaignId)).document.records[0].body).toBe('Original prep body');expect((await snapshot(s,newRun.campaignId)).document.records[0].body).toBe('NEW MASTER BODY');
 await expect(s.owner.mutation(m('startRun'),{...args,name:'Different retry name'})).rejects.toThrow('different master or run name');await expect(s.outsider.mutation(m('startRun'),args)).rejects.toThrow('ACCOUNT_CHANGED');await expect(s.gm.query(q('getMaster'),{masterId:master.masterId})).rejects.toThrow('MASTER_UNAVAILABLE');
 expect(await s.t.run(c=>c.db.query('campaignMembers').withIndex('by_campaign_user',q=>q.eq('campaignId',one.campaignId)).collect())).toEqual([]);
});

test('world replacement rejects orphaned preparation refs and master maps survive source garbage collection',async()=>{
 const s=await setup(),map=(await prep(s)).maps[0],linked=await saveRecord(s,record('location','Linked harbor',{mapId:map.id}));
 const replacement=await s.owner.mutation(ref<'mutation'>('masterBuilder:save'),{world:{...s.world,mapKey:crypto.randomUUID(),name:'Replacement world'}}),current=await prep(s);
 await expect(s.owner.mutation(bm('linkWorld'),{campaignId:s.campaignId,worldId:replacement,expectedWorldRevision:1,expectedCampaignRevision:current.revision})).rejects.toThrow('PREPARATION_LINK_CONFLICT');expect((await snapshot(s)).document.maps).toHaveLength(1);
 await saveRecord(s,record('location','Linked harbor',{mapId:''}),linked.id);const master=await saveMaster(s);await s.owner.mutation(ref<'mutation'>('worldMaps:remove'),{id:s.mapId});
 await s.owner.mutation(bm('linkWorld'),{campaignId:s.campaignId,worldId:replacement,expectedWorldRevision:1,expectedCampaignRevision:(await prep(s)).revision});expect((await snapshot(s)).document.maps).toEqual([]);expect(await s.t.run(async c=>(await c.storage.get(s.storageId))!==null)).toBe(true);
 const run=await s.owner.mutation(m('startRun'),{masterRevisionId:master.masterRevisionId,name:'Run after original map deletion',requestId:crypto.randomUUID()});expect((await snapshot(s,run.campaignId)).document.maps).toHaveLength(1);
});

test('campaign archive/restore lifecycle is recoverable and preserves player history without granting edit access',async()=>{
 const s=await setup(false);await saveRecord(s,record('lore','Preparation'));const before=await prep(s);
 await expect(s.gm.mutation(m('setArchived'),{campaignId:s.campaignId,expectedRevision:before.revision,archived:true})).rejects.toThrow('Only the owner');
 const archived=await s.owner.mutation(m('setArchived'),{campaignId:s.campaignId,expectedRevision:before.revision,archived:true,expectedRequesterScope:s.ownerId});expect((await prep(s)).archived).toBe(true);expect((await prep(s,s.player)).archived).toBe(true);await expect(saveRecord(s,record('lore','Blocked edit'))).rejects.toThrow('CAMPAIGN_ARCHIVED');await expect(s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Blocked',expectedRevision:archived.revision})).rejects.toThrow('CAMPAIGN_ARCHIVED');expect((await snapshot(s)).document.records).toHaveLength(1);
 await s.owner.mutation(m('setArchived'),{campaignId:s.campaignId,expectedRevision:archived.revision,archived:false});await saveRecord(s,record('lore','Restored edit'));expect((await prep(s)).records).toHaveLength(2);
});

test('full v2 ZIP snapshot restores new graph IDs and retained session history while v1 remains compatible',async()=>{
 const s=await setup(),location=await saveRecord(s,record('location','Port',{mapId:(await prep(s)).maps[0].id})),npc=await saveRecord(s,record('npc','Guide')),encounter=await saveRecord(s,record('encounter','Meeting',{links:[location.portableId],participants:[{recordId:npc.portableId,count:2,notes:'GM encounter notes'}]})),scene=await saveScene(s,{title:'Arrival',status:'played',locationId:location.portableId,recordIds:[encounter.portableId],mapId:(await prep(s)).maps[0].id});
 await saveSession(s,{adventureId:(await prep(s)).adventures[0].id,title:'Actual session',date:'2026-10-18',notes:'Private actual history',recap:'Reviewed recap',published:true,sceneIds:[scene.portableId]},true);
 const original=await snapshot(s),zip=await createCampaignArchive(original.document as any,()=>new Blob([png],{type:'image/png'})),archive=await readCampaignArchive(zip);expect(archive.manifest.version).toBe(2);expect(archive.manifest.counts.records).toBe(3);
 const job=await s.owner.mutation(bm('startRestore'),{document:archive.document,requestId:crypto.randomUUID(),assets:archive.document.maps.map(map=>({id:map.id,sha256:archive.manifest.files.find(file=>file.path===map.assetPath)!.sha256}))});
 for(const upload of job.uploads){const map=archive.document.maps.find(map=>map.id===upload.mapId)!;await s.owner.action(ba('uploadRestoreChunk'),{ticket:upload.ticket,index:0,bytes:await archive.assets.get(map.assetPath)!.arrayBuffer()});await s.owner.action(ba('finishRestoreAsset'),{ticket:upload.ticket});}
 const restored=await s.owner.mutation(bm('restore'),{jobId:job.jobId,document:archive.document}),copy=await snapshot(s,restored.campaignId);expect(copy.document.version).toBe(2);expect(copy.document.scenes[0].status).toBe('played');expect(copy.document.sessions[0].notes).toBe('Private actual history');expect(copy.document.sessions[0].sceneIds).toEqual([copy.document.scenes[0].id]);expect(copy.document.records.find((r:any)=>r.kind==='encounter').participants[0].recordId).toBe(copy.document.records.find((r:any)=>r.kind==='npc').id);expect(copy.document.scenes[0].locationId).toBe(copy.document.records.find((r:any)=>r.kind==='location').id);expect(copy.document.records[0].id).not.toBe(original.document.records[0].id);expect(copy.document.scenes[0].mapId).toBe(copy.document.maps[0].id);expect((await snapshot(s)).document).toEqual(original.document);
 const legacy=await setup(false);await legacy.owner.mutation(ref<'mutation'>('campaigns:saveScene'),{adventureId:legacy.adventureId,title:'Legacy title only',notes:''});const old=await snapshot(legacy);expect(old.document.version).toBe(1);expect(Object.keys(old.document.scenes[0]).sort()).toEqual(['adventureId','id','notes','playerText','title']);const oldArchive=await readCampaignArchive(await createCampaignArchive(old.document as any));expect(oldArchive.manifest.version).toBe(1);
});

test('subset masters reject dangling links and oversized rows fail before any writes',async()=>{
 const s=await setup(false),location=await saveRecord(s,record('location','Harbor')),clue=await saveRecord(s,record('clue','Directions',{links:[location.portableId]})),current=await prep(s);
 await expect(saveMaster(s,{selection:{includeWorld:false,recordIds:[clue.portableId],adventureIds:[],sceneIds:[],mapIds:[]}})).rejects.toThrow('Missing record reference');expect(await s.owner.query(q('listMasters'),{})).toEqual([]);
 const large=record('lore','Oversized row',{body:'界'.repeat(30000),gmNotes:'界'.repeat(30000),playerText:'界'.repeat(30000),fields:Array.from({length:50},(_,i)=>({id:'field-'+i,label:'Field',value:'界'.repeat(10000)}))});await expect(saveRecord(s,large)).rejects.toThrow('900 KB');expect((await prep(s)).revision).toBe(current.revision);expect((await prep(s)).records).toHaveLength(2);
});

test('run attribution survives ZIP restore as information without granting private master access',async()=>{
 const s=await setup(false);await saveRecord(s,record('lore','Reusable lore'));const master=await saveMaster(s),run=await s.owner.mutation(m('startRun'),{masterRevisionId:master.masterRevisionId,name:'Attributed run',requestId:crypto.randomUUID()}),original=await snapshot(s,run.campaignId),masterRow:any=await s.t.run(c=>c.db.get(master.masterId));
 expect(original.document.provenance).toMatchObject({masterUuid:masterRow.portableId,revision:1,name:'Private master'});const archive=await readCampaignArchive(await createCampaignArchive(original.document as any));expect(archive.document.provenance).toEqual(original.document.provenance);
 const job=await s.outsider.mutation(bm('startRestore'),{document:archive.document,requestId:crypto.randomUUID(),assets:[]}),restored=await s.outsider.mutation(bm('restore'),{jobId:job.jobId,document:archive.document});
 const copy=await s.outsider.query(bq('exportSnapshot'),{campaignId:restored.campaignId,characterIds:[]});expect(copy.document.provenance).toEqual(original.document.provenance);
 const current=await prep(s,s.outsider,restored.campaignId);expect(current.sourceMaster).toMatchObject({masterId:null,masterRevisionId:null,number:1,name:'Private master',masterUuid:masterRow.portableId,createdAt:original.document.provenance.createdAt,imported:true});
 await expect(s.outsider.query(q('getMaster'),{masterId:master.masterId})).rejects.toThrow('MASTER_UNAVAILABLE');await expect(s.outsider.mutation(m('startRun'),{masterRevisionId:master.masterRevisionId,name:'Unauthorized authority',requestId:crypto.randomUUID()})).rejects.toThrow('MASTER_UNAVAILABLE');
 const importedRow:any=await s.t.run(c=>c.db.get(restored.campaignId));expect(importedRow.sourceMasterId).toBeUndefined();expect(importedRow.sourceMasterRevisionId).toBeUndefined();
 const ownMaster=await s.outsider.mutation(m('saveMaster'),{campaignId:restored.campaignId,expectedRevision:current.revision,name:'Independent imported preparation',selection:selection(current)}),ownRun=await s.outsider.mutation(m('startRun'),{masterRevisionId:ownMaster.masterRevisionId,name:'Own subsequent run',requestId:crypto.randomUUID()}),ownCopy=await s.outsider.query(bq('exportSnapshot'),{campaignId:ownRun.campaignId,characterIds:[]});expect(ownCopy.document.provenance.masterUuid).not.toBe(masterRow.portableId);expect(ownCopy.document.provenance.name).toBe('Independent imported preparation');
});
