import {convexTest} from 'convex-test';
import {expect,test,vi} from 'vitest';
import {makeFunctionReference as ref} from 'convex/server';
import schema from './schema';
import {newWorld} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
import {newDndCharacter} from '../dnd-model.mjs';
import {newPreparationRecord} from '../campaign-preparation.mjs';
const modules=import.meta.glob('./**/*.ts');
const q=(name:string)=>ref<'query'>('campaignBuilder:'+name),m=(name:string)=>ref<'mutation'>('campaignBuilder:'+name),a=(name:string)=>ref<'action'>('campaignBuilder:'+name);
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
const sha=async(data:Uint8Array)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',data as BufferSource))].map(x=>x.toString(16).padStart(2,'0')).join('');
const native=(name='Owner hero')=>({version:1,system:'dnd5e',character:{...newDndCharacter(),name,notes:'Selected owner secret'}});
async function setup(base='dnd5e',rulesName='',edition='2024'){
 const t=convexTest(schema,modules),ownerId=await t.run(c=>c.db.insert('users',{})),otherId=await t.run(c=>c.db.insert('users',{})),owner=t.withIdentity({subject:ownerId}),other=t.withIdentity({subject:otherId});
 const world=newWorld();world.name='Hidden coast';world.rules.base=base;world.rules.name=rulesName;world.rules.edition=edition;world.secrets='Frozen GM lore';
 const worldId=await owner.mutation(ref<'mutation'>('masterBuilder:save'),{world}),campaignId=await owner.mutation(ref<'mutation'>('privateWorkspaces:createCampaign'),{name:'Owner campaign',system:base});
 return {t,ownerId,otherId,owner,other,world,worldId,campaignId};
}
async function mapFor(s:any,id='original-map',raw=png){
 const storageId=await s.t.run((c:any)=>c.storage.store(new Blob([raw],{type:'image/png'})));await s.t.run((c:any)=>c.db.patch(storageId,{contentType:'image/png'}));
 const atlas=newAtlas(id);atlas.markers.push({id:'hidden-port',x:.5,y:.5,name:'Port',type:'town',layerId:'places',public:false,notes:'Private port',gmNotes:'Hidden map clue',targetMapId:'',worldField:'section:history'});
 const mapId=await s.t.run((c:any)=>c.db.insert('worldMaps',{ownerId:s.ownerId,worldId:s.worldId,storageId,name:'Coast map',category:'Regions',caption:'Private map caption',type:'image/png',size:raw.byteLength,createdAt:0,atlas}));
 return {storageId,mapId,atlas,raw};
}
async function link(s:any,expectedCampaignRevision=0){return s.owner.mutation(m('linkWorld'),{campaignId:s.campaignId,worldId:s.worldId,expectedWorldRevision:1,expectedCampaignRevision});}
async function exported(s:any,characterIds:any[]=[]){return s.owner.query(q('exportSnapshot'),{campaignId:s.campaignId,characterIds});}
async function staged(s:any,doc:any,raw=png,requestId=crypto.randomUUID()){
 const result=await s.owner.mutation(m('startRestore'),{document:doc,requestId,assets:await Promise.all(doc.maps.map(async(map:any)=>({id:map.id,sha256:await sha(raw)})))});
 for(const ticket of result.uploads){for(let index=0;index<Math.ceil(raw.length/ticket.chunkBytes);index++)await s.owner.action(a('uploadRestoreChunk'),{ticket:ticket.ticket,index,bytes:raw.slice(index*ticket.chunkBytes,(index+1)*ticket.chunkBytes).buffer});await s.owner.action(a('finishRestoreAsset'),{ticket:ticket.ticket});}
 return {...result,requestId};
}

test('world linkage is owned, same-system, revision guarded and edition preserving',async()=>{
 const s=await setup();
 await expect(s.other.mutation(m('linkWorld'),{campaignId:s.campaignId,worldId:s.worldId,expectedWorldRevision:1,expectedCampaignRevision:0})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
 await expect(s.owner.mutation(m('linkWorld'),{campaignId:s.campaignId,worldId:s.worldId,expectedWorldRevision:0,expectedCampaignRevision:0})).rejects.toThrow('CAMPAIGN_CONFLICT');
 const foreign=await s.other.mutation(ref<'mutation'>('masterBuilder:save'),{world:s.world});
 await expect(s.owner.mutation(m('linkWorld'),{campaignId:s.campaignId,worldId:foreign,expectedWorldRevision:1,expectedCampaignRevision:0})).rejects.toThrow('WORLD_UNAVAILABLE');
 await s.t.run(c=>c.db.patch(s.campaignId,{system:'savageWorlds'}));await expect(link(s)).rejects.toThrow('SYSTEM_MISMATCH');
 await s.t.run(c=>c.db.patch(s.campaignId,{system:'dnd5e'}));expect(await link(s)).toMatchObject({revision:1,worldRevision:1});
 const loaded=await s.owner.query(q('load'),{campaignId:s.campaignId});expect(loaded).toMatchObject({revision:1,worldId:s.worldId,worldRevision:1,ownerScope:s.ownerId,world:{secrets:'Frozen GM lore'}});
 await expect(link(s)).rejects.toThrow('CAMPAIGN_CONFLICT');
 await s.t.run(c=>c.db.patch(s.worldId,{world:{...s.world,rules:{...s.world.rules,edition:'2014'}}}));await expect(link(s,1)).rejects.toThrow('SYSTEM_MISMATCH');
});

test('owner linked-world load resolves original pinned images without changing source or campaign records',async()=>{
 const s=await setup(),original=await mapFor(s);await link(s);
 const records=()=>s.t.run(async c=>Promise.all([c.db.get(s.campaignId),c.db.get(s.worldId),c.db.get(original.mapId),c.db.query('campaignWorlds').collect(),c.db.query('campaignMaps').collect()]));
 const before=await records(),snapshot=await exported(s),loaded=await s.owner.query(q('load'),{campaignId:s.campaignId});
 const {assetPath,...map}=snapshot.document.maps[0];
 expect(loaded.maps).toEqual([{...map,url:await s.t.run(c=>c.storage.getUrl(original.storageId))}]);expect(loaded.maps[0].url).toEqual(expect.any(String));
 expect(loaded.world).toEqual(snapshot.document.world);expect(loaded).toMatchObject({worldId:s.worldId,worldRevision:1,revision:1,ownerScope:s.ownerId});
 expect(await s.t.run(async c=>Array.from(new Uint8Array(await (await c.storage.get(original.storageId))!.arrayBuffer())))).toEqual(Array.from(png));
 expect(await records()).toEqual(before);expect(await exported(s)).toEqual(snapshot);
});

test('linked-world image load remains owner-only for unauthenticated, co-GM, player and unrelated users',async()=>{
 const s=await setup();await mapFor(s);await link(s);
 const gmId=await s.t.run(c=>c.db.insert('users',{})),playerId=await s.t.run(c=>c.db.insert('users',{}));
 await s.t.run(async c=>{await c.db.insert('campaignMembers',{campaignId:s.campaignId,userId:gmId,role:'gm'});await c.db.insert('campaignMembers',{campaignId:s.campaignId,userId:playerId,role:'player'});});
 await expect(s.t.query(q('load'),{campaignId:s.campaignId})).rejects.toThrow('SIGN_IN_REQUIRED');
 for(const client of [s.other,s.t.withIdentity({subject:gmId}),s.t.withIdentity({subject:playerId})])await expect(client.query(q('load'),{campaignId:s.campaignId})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
 expect((await s.owner.query(q('load'),{campaignId:s.campaignId})).maps[0].url).toEqual(expect.any(String));
});

test('linked-world load rejects inconsistent pinned ownership before returning private image references',async()=>{
 const s=await setup();await mapFor(s);await link(s);
 const pin=await s.t.run(c=>c.db.query('campaignWorlds').unique()),map=await s.t.run(c=>c.db.query('campaignMaps').unique());
 await s.t.run(c=>c.db.patch(pin!._id,{ownerId:s.otherId}));await expect(s.owner.query(q('load'),{campaignId:s.campaignId})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
 await s.t.run(async c=>{await c.db.patch(pin!._id,{ownerId:s.ownerId});await c.db.patch(map!._id,{ownerId:s.otherId});});
 await expect(s.owner.query(q('load'),{campaignId:s.campaignId})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
});

test('missing pinned image bytes leave world and map reference available with a null URL',async()=>{
 const s=await setup(),original=await mapFor(s);await link(s);
 const before=await s.owner.query(q('load'),{campaignId:s.campaignId});await s.t.run(c=>c.storage.delete(original.storageId));
 const after=await s.owner.query(q('load'),{campaignId:s.campaignId});
 expect(after).toEqual({...before,maps:before.maps.map((map:any)=>({...map,url:null}))});
 await expect(exported(s)).rejects.toThrow('Original image bytes are missing');
});

test.each([
 ['dnd5e','Dungeons & Dragons','2024'],
 ['savageWorlds','Savage Worlds','Adventure Edition'],
 ['pathfinder2e','Pathfinder','Remaster'],
])('first %s world links after complete preparation without changing existing content',async(base,rulesName,edition)=>{
 const s=await setup(base,rulesName,edition),original=await mapFor(s),pq=ref<'query'>('campaignPreparation:getPreparation'),pm=(name:string)=>ref<'mutation'>('campaignPreparation:'+name);
 const current=()=>s.owner.query(pq,{campaignId:s.campaignId}),guard=async()=>({campaignId:s.campaignId,expectedRevision:(await current()).revision,expectedRequesterScope:s.ownerId});
 const adventureId=await s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Prepared before its world'});
 const {id:recordDraftId,...location}=newPreparationRecord('location');
 const record=await s.owner.mutation(pm('saveRecord'),{...await guard(),record:{...location,title:'Private harbor',summary:'Prepared summary',body:'Complete location body',gmNotes:'Private location secret',playerText:'Reviewed harbor description',tags:['coast'],fields:location.fields.map((field:any)=>({...field,value:'Prepared '+field.label}))}});
 const seed=await s.owner.mutation(pm('saveScene'),{...await guard(),adventureId,scene:{title:'Seed scene',purpose:'Introduce the harbor',notes:'Private seed notes',playerText:'Arrival description',position:0,status:'prepared'}});
 const scene=await s.owner.mutation(pm('saveScene'),{...await guard(),adventureId,scene:{title:'Linked preparation',purpose:'Investigate the harbor',notes:'Private preparation remains intact',playerText:'Read this to the party',position:1,status:'deferred',locationId:record.portableId,recordIds:[record.portableId],nextSceneIds:[seed.portableId],mapId:''}});
 const session=await s.owner.mutation(pm('saveSession'),{...await guard(),reviewedRecap:true,session:{title:'Session before world',date:'2026-10-18',notes:'Actual private outcomes',recap:'Reviewed public recap',published:true,adventureId:(await current()).adventures[0].id,sceneIds:[seed.portableId,scene.portableId]}});
 const before=await exported(s),revision=(await current()).revision,rowsBefore=await s.t.run(async c=>Promise.all([c.db.get(adventureId),c.db.get(record.id),c.db.get(seed.id),c.db.get(scene.id),c.db.get(session.id),c.db.get(original.mapId),c.db.get(s.worldId)]));
 expect(before.document).toMatchObject({version:2,world:null,rules:{base,name:'',edition:''},maps:[]});
 expect(await link(s,revision)).toMatchObject({revision:revision+1,worldRevision:1});
 const after=await exported(s);
 expect(after.document.rules).toEqual({base,name:rulesName,edition,setting:''});expect(after.document.world.rules).toMatchObject({base,name:rulesName,edition});expect(after.document.world.secrets).toBe(s.world.secrets);
 for(const field of ['id','name','version','adventures','records','scenes','sessions','characters'])expect(after.document[field]).toEqual(before.document[field]);
 expect(await s.t.run(async c=>Promise.all([c.db.get(adventureId),c.db.get(record.id),c.db.get(seed.id),c.db.get(scene.id),c.db.get(session.id),c.db.get(original.mapId),c.db.get(s.worldId)]))).toEqual(rowsBefore);
 expect(after.document.maps).toHaveLength(1);const copied=after.document.maps[0];expect(copied).toMatchObject({name:'Coast map',category:'Regions',caption:'Private map caption',type:'image/png',size:png.byteLength,atlas:{...original.atlas,id:copied.id}});expect(after.maps[0].url).toBeTruthy();
 const pinned=await s.t.run(c=>c.db.query('campaignMaps').withIndex('by_campaign',q=>q.eq('campaignId',s.campaignId)).unique());expect(pinned).toMatchObject({storageId:original.storageId,portableId:copied.id});
 const bytes=await s.t.run(async c=>(await c.storage.get(pinned!.storageId))!.arrayBuffer());expect(new Uint8Array(bytes)).toEqual(original.raw);
 await expect(s.owner.mutation(m('validateExport'),{campaignId:s.campaignId,characterIds:[],expectedStamp:after.stamp,expectedOwnerScope:s.ownerId})).resolves.toBe(true);
});

test.each(['name','edition'])('first-world linking still rejects an explicit campaign %s mismatch without writes',async(field)=>{
 const s=await setup();await s.t.run(c=>c.db.patch(s.campaignId,{rulesProfile:{base:'dnd5e',name:'',edition:'2024',setting:'',[field]:'Different profile'}}));
 const {id:recordDraftId,...record}=newPreparationRecord('lore');await s.owner.mutation(ref<'mutation'>('campaignPreparation:saveRecord'),{campaignId:s.campaignId,expectedRevision:0,expectedRequesterScope:s.ownerId,record:{...record,title:'Existing preparation',body:'Do not change'}});
 const before=await exported(s),campaign=await s.t.run(c=>c.db.get(s.campaignId));await expect(link(s,1)).rejects.toThrow('SYSTEM_MISMATCH');
 expect((await exported(s)).document).toEqual(before.document);expect(await s.t.run(c=>c.db.get(s.campaignId))).toEqual(campaign);expect(await s.t.run(c=>c.db.query('campaignWorlds').collect())).toEqual([]);expect(await s.t.run(c=>c.db.query('campaignMaps').collect())).toEqual([]);
});

test('first-world rules adoption still rejects incompatible prepared stat blocks without writes',async()=>{
 const s=await setup(),{id:recordDraftId,...record}=newPreparationRecord('npc');
 await s.owner.mutation(ref<'mutation'>('campaignPreparation:saveRecord'),{campaignId:s.campaignId,expectedRevision:0,expectedRequesterScope:s.ownerId,record:{...record,title:'NPC with unversioned reference',statBlock:{system:'dnd5e',edition:'',text:'Private reference for the existing rules'}}});
 const before=await exported(s),campaign=await s.t.run(c=>c.db.get(s.campaignId));await expect(link(s,1)).rejects.toThrow('PREPARATION_LINK_CONFLICT');
 expect((await exported(s)).document).toEqual(before.document);expect(await s.t.run(c=>c.db.get(s.campaignId))).toEqual(campaign);expect(await s.t.run(c=>c.db.query('campaignWorlds').collect())).toEqual([]);expect(await s.t.run(c=>c.db.query('campaignMaps').collect())).toEqual([]);
});

test('world replacement still rejects a scene-only map reference without changing pinned content',async()=>{
 const s=await setup();await mapFor(s);await link(s);const adventureId=await s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Scene map guard'}),beforeScene=await exported(s);
 await s.owner.mutation(ref<'mutation'>('campaignPreparation:saveScene'),{campaignId:s.campaignId,adventureId,expectedRevision:2,expectedRequesterScope:s.ownerId,scene:{title:'Only scene uses this map',notes:'Retain this linked scene',mapId:beforeScene.document.maps[0].id}});
 const replacement=await s.owner.mutation(ref<'mutation'>('masterBuilder:save'),{world:{...s.world,mapKey:crypto.randomUUID(),name:'No-map replacement'}}),before=await exported(s),campaign=await s.t.run(c=>c.db.get(s.campaignId));
 await expect(s.owner.mutation(m('linkWorld'),{campaignId:s.campaignId,worldId:replacement,expectedWorldRevision:1,expectedCampaignRevision:3})).rejects.toThrow('PREPARATION_LINK_CONFLICT');
 expect((await exported(s)).document).toEqual(before.document);expect(await s.t.run(c=>c.db.get(s.campaignId))).toEqual(campaign);
});

test('linked world text, atlas and original bytes are pinned independently of later world edits and map deletion',async()=>{
 const s=await setup(),original=await mapFor(s);await link(s);const before=await exported(s),loadedBefore=await s.owner.query(q('load'),{campaignId:s.campaignId});
 expect(before.document.world.secrets).toBe('Frozen GM lore');expect(before.document.maps[0].atlas.id).toBe(before.document.maps[0].id);expect(before.maps[0].url).toBeTruthy();
 await s.owner.mutation(ref<'mutation'>('masterBuilder:saveForEdit'),{id:s.worldId,expectedOwnerScope:s.ownerId,expectedRevision:1,world:{...s.world,secrets:'New private lore'}});
 await s.owner.mutation(ref<'mutation'>('worldMaps:updateAtlas'),{id:original.mapId,atlas:{...original.atlas,publicTitle:'Changed original'}});
 await s.owner.mutation(ref<'mutation'>('worldMaps:remove'),{id:original.mapId});
 expect(await s.t.run(async c=>(await c.storage.get(original.storageId))!==null)).toBe(true);
 const after=await exported(s);expect(after.document).toEqual(before.document);expect(after.stamp).toBe(before.stamp);
 expect(await s.owner.query(q('load'),{campaignId:s.campaignId})).toEqual(loadedBefore);
 expect(await s.owner.mutation(m('validateExport'),{campaignId:s.campaignId,characterIds:[],expectedStamp:before.stamp,expectedOwnerScope:s.ownerId})).toBe(true);
});

test('pinned map parents and target references are portable and consistent',async()=>{
 const s=await setup(),parent=await mapFor(s,'raw-parent'),child=await mapFor(s,'raw-child');
 await s.t.run(c=>c.db.patch(child.mapId,{atlas:{...child.atlas,parentMapId:parent.atlas.id,markers:[{...child.atlas.markers[0],targetMapId:parent.atlas.id}]}}));await link(s);
 const {document}=await exported(s),childCopy=document.maps.find((r:any)=>r.atlas.parentMapId),parentCopy=document.maps.find((r:any)=>!r.atlas.parentMapId);
 expect(childCopy.atlas.parentMapId).toBe(parentCopy.id);expect(childCopy.atlas.markers[0].targetMapId).toBe(parentCopy.id);
 expect(JSON.stringify(document)).not.toContain('raw-parent');
});

test('only owner-selected same-system native characters enter a GM backup; journals and player sources never enter it',async()=>{
 const s=await setup();await link(s);
 const mine=await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{snapshot:native(),expectedOwnerScope:s.ownerId}),player=await s.other.mutation(ref<'mutation'>('characters:saveForEdit'),{snapshot:native('Other player'),expectedOwnerScope:s.otherId});
 await s.t.run(async c=>{await c.db.insert('campaignMembers',{campaignId:s.campaignId,userId:s.otherId,role:'gm',characterId:player.id});await c.db.insert('privateJournals',{ownerId:s.otherId,campaignId:s.campaignId,kind:'gm',text:'OTHER PRIVATE JOURNAL',updatedAt:0});await c.db.insert('privateJournals',{ownerId:s.ownerId,campaignId:s.campaignId,kind:'gm',text:'OWNER UNSELECTED JOURNAL',updatedAt:0});});
 expect((await s.other.query(ref<'query'>('campaigns:workspace'),{campaignId:s.campaignId})).isOwner).toBe(false);
 await expect(s.other.query(q('exportSnapshot'),{campaignId:s.campaignId,characterIds:[player.id]})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
 await expect(exported(s,[player.id])).rejects.toThrow('CHARACTER_UNAVAILABLE');
 const selected=await exported(s,[mine.id]),raw=JSON.stringify(selected.document);expect(selected.document.characters[0].snapshot).toEqual(native());
 const otherSystemCampaign=await s.owner.mutation(ref<'mutation'>('privateWorkspaces:createCampaign'),{name:'Pathfinder table',system:'pathfinder2e'});await expect(s.owner.query(q('exportSnapshot'),{campaignId:otherSystemCampaign,characterIds:[mine.id]})).rejects.toThrow('SYSTEM_MISMATCH');
 for(const secret of ['OTHER PRIVATE JOURNAL','OWNER UNSELECTED JOURNAL','Other player',String(s.ownerId),String(s.campaignId),String(mine.id),'ownerId','storageId'])expect(raw).not.toContain(secret);
 const sw=await s.t.run(c=>c.db.insert('characters',{ownerId:s.ownerId,name:'Wrong game',snapshot:{version:1,character:{}},updatedAt:0}));await expect(exported(s,[sw])).rejects.toThrow('INVALID_CHARACTER');
});

test('final validation rejects scene changes, selected character changes, account changes and lost ownership',async()=>{
 const s=await setup();await link(s);const hero=await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{snapshot:native(),expectedOwnerScope:s.ownerId}),first=await exported(s,[hero.id]);
 const check=(stamp:string,client=s.owner)=>client.mutation(m('validateExport'),{campaignId:s.campaignId,characterIds:[hero.id],expectedStamp:stamp,expectedOwnerScope:s.ownerId});
 await expect(s.t.mutation(m('validateExport'),{campaignId:s.campaignId,characterIds:[hero.id],expectedStamp:first.stamp,expectedOwnerScope:s.ownerId})).rejects.toThrow('SIGN_IN_REQUIRED');
 await expect(check(first.stamp,s.other)).rejects.toThrow('ACCOUNT_CHANGED');
 await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{id:hero.id,expectedRevision:1,expectedOwnerScope:s.ownerId,snapshot:native('Updated owner hero')});await expect(check(first.stamp)).rejects.toThrow('EXPORT_CHANGED');
 const sameBytes=await exported(s,[hero.id]);await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{id:hero.id,expectedRevision:2,expectedOwnerScope:s.ownerId,snapshot:native('Updated owner hero')});await expect(check(sameBytes.stamp)).rejects.toThrow('EXPORT_CHANGED');
 const second=await exported(s,[hero.id]);await s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'A later adventure'});await expect(check(second.stamp)).rejects.toThrow('EXPORT_CHANGED');
 await s.t.run(c=>c.db.patch(s.campaignId,{ownerId:s.otherId}));await expect(check(second.stamp)).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
});

test('missing original bytes and record limits fail explicitly without truncating exports',async()=>{
 const s=await setup(),map=await mapFor(s);await link(s);await s.t.run(c=>c.storage.delete(map.storageId));await expect(exported(s)).rejects.toThrow('Original image bytes are missing');
 const b=await setup();await b.t.run(async c=>{for(let i=0;i<101;i++)await c.db.insert('adventures',{campaignId:b.campaignId,title:'Adventure '+i,updatedAt:0});});await expect(exported(b)).rejects.toThrow('100 adventure limit');
});

test('restore creates new owned copies atomically, remaps IDs and preserves original sources, journals and characters',async()=>{
 const s=await setup();await mapFor(s);const adventureId=await s.owner.mutation(ref<'mutation'>('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Original adventure'});await s.owner.mutation(ref<'mutation'>('campaigns:saveScene'),{adventureId,title:'Original scene',notes:'Frozen scene secret'});await link(s,2);
 const hero=await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{snapshot:native(),expectedOwnerScope:s.ownerId}),snapshot=await exported(s,[hero.id]),restore=await staged(s,snapshot.document),result=await s.owner.mutation(m('restore'),{jobId:restore.jobId,document:snapshot.document});
 expect(result).toMatchObject({characterRestore:'source-files-only'});expect(result.campaignId).not.toBe(s.campaignId);expect(result.worldId).not.toBe(s.worldId);
 expect(await s.owner.mutation(m('restore'),{jobId:restore.jobId,document:snapshot.document})).toEqual(result);
 expect(await s.t.run(c=>c.db.query('campaignRestoreAssets').withIndex('by_job',q=>q.eq('jobId',restore.jobId)).collect())).toEqual([]);
 const acknowledged=await s.owner.mutation(m('startRestore'),{document:snapshot.document,requestId:restore.requestId,assets:[{id:snapshot.document.maps[0].id,sha256:await sha(png)}]});expect(acknowledged).toMatchObject({complete:true,campaignId:result.campaignId,worldId:result.worldId,uploads:[]});
 await expect(s.owner.mutation(m('startRestore'),{document:snapshot.document,requestId:restore.requestId,assets:[{id:snapshot.document.maps[0].id,sha256:'0'.repeat(64)}]})).rejects.toThrow('different archive');
 const copied=await s.owner.query(q('exportSnapshot'),{campaignId:result.campaignId,characterIds:[]});expect(copied.document.id).not.toBe(snapshot.document.id);expect(copied.document.world.secrets).toBe('Frozen GM lore');expect(copied.document.scenes[0].notes).toBe('Frozen scene secret');expect(copied.document.maps[0].id).not.toBe(snapshot.document.maps[0].id);expect(copied.document.adventures[0].id).not.toBe(snapshot.document.adventures[0].id);
 expect((await exported(s,[hero.id])).document).toEqual(snapshot.document);expect(await s.t.run(c=>c.db.query('characters').collect())).toHaveLength(1);expect(await s.t.run(c=>c.db.query('privateJournals').collect())).toHaveLength(0);
 await expect(s.other.mutation(m('restore'),{jobId:restore.jobId,document:snapshot.document})).rejects.toThrow('RESTORE_UNAVAILABLE');
});

test('staged media uses owner tickets, validates chunk retries and seals complete images',async()=>{
 const s=await setup(),raw=new Uint8Array(2*1024*1024+16);raw.set(png);await mapFor(s,'large-map',raw);await link(s);const {document}=await exported(s),requestId=crypto.randomUUID(),checksums=[{id:document.maps[0].id,sha256:await sha(raw)}],session=await s.owner.mutation(m('startRestore'),{document,requestId,assets:checksums}),ticket=session.uploads[0].ticket;
 expect((await s.owner.mutation(m('startRestore'),{document,requestId,assets:checksums})).jobId).toBe(session.jobId);
 await expect(s.other.action(a('uploadRestoreChunk'),{ticket,index:0,bytes:raw.slice(0,2*1024*1024).buffer})).rejects.toThrow('RESTORE_UNAVAILABLE');
 const args={ticket,index:0,bytes:raw.slice(0,2*1024*1024).buffer};await s.owner.action(a('uploadRestoreChunk'),args);await s.owner.action(a('uploadRestoreChunk'),args);
 const changed=raw.slice(0,2*1024*1024);changed[20]=1;await expect(s.owner.action(a('uploadRestoreChunk'),{...args,bytes:changed.buffer})).rejects.toThrow('different bytes');
 await expect(s.owner.action(a('finishRestoreAsset'),{ticket})).rejects.toThrow('chunks are missing');await s.owner.action(a('uploadRestoreChunk'),{ticket,index:1,bytes:raw.slice(2*1024*1024).buffer});expect(await s.owner.action(a('finishRestoreAsset'),{ticket})).toEqual({ready:true});expect(await s.owner.action(a('finishRestoreAsset'),{ticket})).toEqual({ready:true});
 const sealed:any=await s.t.run(c=>c.db.get(ticket));const stored=await s.t.run(async c=>{const blob=await c.storage.get(sealed.storageId);return {type:blob!.type,bytes:await blob!.arrayBuffer()};});expect(stored.type).toBe('image/png');const storedBytes=new Uint8Array(stored.bytes);expect(await sha(storedBytes)).toBe(await sha(raw));expect(storedBytes.length===raw.length&&storedBytes.every((value,index)=>value===raw[index])).toBe(true);
 const modified={...document,name:'Changed archive'};await expect(s.owner.mutation(m('restore'),{jobId:session.jobId,document:modified})).rejects.toThrow('archive changed');
 expect((await s.t.run(c=>c.db.query('campaigns').collect())).length).toBe(1);await s.owner.mutation(m('restore'),{jobId:session.jobId,document});expect((await s.t.run(c=>c.db.query('campaigns').collect())).length).toBe(2);
});

test('seal refuses altered stored bytes even when caller supplies the expected checksum',async()=>{
 const s=await setup();await mapFor(s);await link(s);const {document}=await exported(s),expected=await sha(png),session=await s.owner.mutation(m('startRestore'),{document,requestId:crypto.randomUUID(),assets:[{id:document.maps[0].id,sha256:expected}]}),ticket=session.uploads[0].ticket;
 const altered=png.slice();altered[15]^=1;
 const storageId=await s.t.run(c=>c.storage.store(new Blob([altered],{type:'image/png'})));await s.t.run(c=>(c.db as any).patch(storageId,{contentType:'image/png'}));
 await expect(s.owner.mutation(m('sealRestoreAsset'),{ticket,storageId,sha256:expected})).rejects.toThrow('checksum');
 const asset:any=await s.t.run(c=>c.db.get(ticket));expect(asset.storageId).toBeUndefined();expect(await s.t.run(c=>c.db.query('campaigns').collect())).toHaveLength(1);
});

test('cancel removes only its staged files and invalid or corrupt payloads never create campaigns',async()=>{
 const s=await setup();await mapFor(s);await link(s);const {document}=await exported(s),one=await staged(s,document),two=await staged(s,document);
 const firstAsset=await s.t.run(c=>c.db.query('campaignRestoreAssets').withIndex('by_job',q=>q.eq('jobId',one.jobId)).unique()),secondAsset=await s.t.run(c=>c.db.query('campaignRestoreAssets').withIndex('by_job',q=>q.eq('jobId',two.jobId)).unique());
 await expect(s.other.mutation(m('cancelRestore'),{jobId:one.jobId})).rejects.toThrow('RESTORE_UNAVAILABLE');await s.owner.mutation(m('cancelRestore'),{jobId:one.jobId});expect(await s.t.run(c=>c.storage.get(firstAsset!.storageId!))).toBeNull();expect(await s.t.run(async c=>(await c.storage.get(secondAsset!.storageId!))!==null)).toBe(true);
 await expect(s.owner.mutation(m('startRestore'),{document:{...document,token:'unsafe'},requestId:crypto.randomUUID(),assets:[]})).rejects.toThrow();
 await expect(s.owner.mutation(m('startRestore'),{document:{...document,version:99},requestId:crypto.randomUUID(),assets:[]})).rejects.toThrow();
 await expect(s.owner.mutation(m('startRestore'),{document,requestId:crypto.randomUUID(),assets:[{id:document.maps[0].id,sha256:'0'.repeat(64)}]})).resolves.toBeTruthy();
 const corrupt=await s.owner.mutation(m('startRestore'),{document,requestId:crypto.randomUUID(),assets:[{id:document.maps[0].id,sha256:'0'.repeat(64)}]});await s.owner.action(a('uploadRestoreChunk'),{ticket:corrupt.uploads[0].ticket,index:0,bytes:png.buffer});await expect(s.owner.action(a('finishRestoreAsset'),{ticket:corrupt.uploads[0].ticket})).rejects.toThrow('checksum');
 expect(await s.t.run(c=>c.db.query('campaigns').collect())).toHaveLength(1);
});

test.each(['other','original'])('custom %s rules restore and export without becoming a native character wildcard',async(base)=>{
 const s=await setup();await link(s);const snapshot=await exported(s),document=structuredClone(snapshot.document);
 document.rules={base,name:'Coastal Tales',edition:'First edition',setting:''};document.world.rules={...document.world.rules,base,name:'Coastal Tales',edition:'First edition'};
 const session=await staged(s,document),result=await s.owner.mutation(m('restore'),{jobId:session.jobId,document});
 const workspace=await s.owner.query(ref<'query'>('campaigns:workspace'),{campaignId:result.campaignId});expect(workspace.system).toBeUndefined();expect(workspace.rulesProfile).toEqual(document.rules);
 const copy=await s.owner.query(q('exportSnapshot'),{campaignId:result.campaignId,characterIds:[]});expect(copy.document.rules).toEqual(document.rules);
 await expect(s.owner.mutation(ref<'mutation'>('campaigns:setSystem'),{campaignId:result.campaignId,system:'dnd5e'})).rejects.toThrow('custom rules');
 const hero=await s.owner.mutation(ref<'mutation'>('characters:saveForEdit'),{snapshot:native(),expectedOwnerScope:s.ownerId});
 await expect(s.owner.query(q('exportSnapshot'),{campaignId:result.campaignId,characterIds:[hero.id]})).rejects.toThrow('SYSTEM_MISMATCH');
 const token=await s.owner.mutation(ref<'mutation'>('campaigns:invite'),{campaignId:result.campaignId});await expect(s.owner.mutation(ref<'mutation'>('campaigns:join'),{token,characterId:hero.id})).rejects.toThrow('custom rules');
 expect(await s.owner.mutation(m('linkWorld'),{campaignId:result.campaignId,worldId:result.worldId,expectedWorldRevision:1,expectedCampaignRevision:1})).toMatchObject({revision:2});
});

test('restore rejects invalid native sources, conflicting request IDs and oversized graph data before writes',async()=>{
 const s=await setup();await link(s);const {document}=await exported(s),requestId=crypto.randomUUID(),session=await staged(s,document,png,requestId);
 await expect(s.owner.mutation(m('startRestore'),{document:{...document,name:'Different archive'},requestId,assets:[]})).rejects.toThrow('different archive');
 const unsafe=structuredClone(document);unsafe.characters=[{id:crypto.randomUUID(),name:'Bad native',system:'dnd5e',mode:'current',snapshot:{version:1,system:'dnd5e',character:{...newDndCharacter(),name:'Bad native',dex:999}}}];
 await expect(s.owner.mutation(m('startRestore'),{document:unsafe,requestId:crypto.randomUUID(),assets:[]})).rejects.toThrow();
 const large=structuredClone(document);large.adventures=[{id:'adventure',title:'Large adventure'}];large.scenes=Array.from({length:150},(_,i)=>({id:'scene-'+i,adventureId:'adventure',title:'Large scene',notes:'a'.repeat(30000),playerText:''}));
 await expect(s.owner.mutation(m('startRestore'),{document:large,requestId:crypto.randomUUID(),assets:[]})).rejects.toThrow('4 MB');
 expect(await s.t.run(c=>c.db.query('campaignRestoreJobs').collect())).toHaveLength(1);await s.owner.mutation(m('cancelRestore'),{jobId:session.jobId});
});

test('scheduled expiry cleans abandoned staging without touching completed receipts, campaigns or other jobs',async()=>{
 vi.useFakeTimers();
 try{
  const s=await setup();await mapFor(s);await link(s);const {document}=await exported(s),abandoned=await staged(s,document),complete=await staged(s,document),restored=await s.owner.mutation(m('restore'),{jobId:complete.jobId,document});
  const rawJob:any=await s.t.run(c=>c.db.get(abandoned.jobId)),asset=await s.t.run(c=>c.db.query('campaignRestoreAssets').withIndex('by_job',q=>q.eq('jobId',abandoned.jobId)).unique());
  expect(await s.t.mutation(m('cleanupRestore'),{jobId:abandoned.jobId})).toBe(false);
  await s.t.run(c=>c.db.patch(abandoned.jobId,{expiresAt:Date.now()-1}));expect(await s.t.mutation(m('cleanupRestore'),{jobId:abandoned.jobId})).toBe(true);expect(await s.t.run(c=>c.storage.get(asset!.storageId!))).toBeNull();
  expect(await s.t.run(c=>c.db.get(complete.jobId))).toMatchObject({state:'complete'});expect(await s.owner.mutation(m('restore'),{jobId:complete.jobId,document})).toEqual(restored);
  const pending=await s.owner.mutation(m('startRestore'),{document,requestId:crypto.randomUUID(),assets:[{id:document.maps[0].id,sha256:await sha(png)}]});await s.owner.action(a('uploadRestoreChunk'),{ticket:pending.uploads[0].ticket,index:0,bytes:png.buffer});
  const chunk=await s.t.run(c=>c.db.query('campaignRestoreChunks').unique());
  await s.t.finishAllScheduledFunctions(()=>vi.runAllTimers());expect(await s.t.run(c=>c.db.get(pending.jobId))).toBeNull();expect(await s.t.run(c=>c.storage.get(chunk!.storageId))).toBeNull();expect(await s.t.run(c=>c.db.get(complete.jobId))).toMatchObject({state:'complete'});expect(await s.t.run(c=>c.db.get(restored.campaignId))).not.toBeNull();
  expect(rawJob?.state).toBe('staging');
 }finally{vi.useRealTimers();}
});
