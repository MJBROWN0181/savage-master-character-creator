import {convexTest} from 'convex-test';
import {expect,test} from 'vitest';
import {makeFunctionReference as ref} from 'convex/server';
import schema from './schema';
import {newWorld} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
import {newPreparationRecord} from '../campaign-preparation.mjs';
import {newDndCharacter} from '../dnd-model.mjs';
import {createCampaignArchive,readCampaignArchive} from '../campaign-package.mjs';

const modules=import.meta.glob('./**/*.ts');
const q=(name:string)=>ref<'query'>(name),m=(name:string)=>ref<'mutation'>(name),a=(name:string)=>ref<'action'>(name);
const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
const excluded=['OWNER CHARACTER SOURCE ONLY','PLAYER CHARACTER SOURCE ONLY','CO-GM CHARACTER SOURCE ONLY','OWNER JOURNAL ONLY','PLAYER JOURNAL ONLY','CO-GM JOURNAL ONLY','OLD PRIVATE SESSION OUTCOME','OLD PUBLISHED SESSION RECAP','OLD UNPUBLISHED SESSION RECAP'];
const personalTables=['characters','campaignMembers','campaignInvites','privateJournals','campaignSessions'] as const;
async function personalState(t:any){return t.run(async(c:any)=>Object.fromEntries(await Promise.all(personalTables.map(async name=>[name,await c.db.query(name).collect()]))));}
async function preparation(s:any,campaignId=s.campaignId){return s.owner.query(q('campaignPreparation:getPreparation'),{campaignId});}
async function exportSnapshot(s:any,campaignId=s.campaignId,characterIds:any[]=[]){return s.owner.query(q('campaignBuilder:exportSnapshot'),{campaignId,characterIds});}
async function guarded(s:any,campaignId=s.campaignId){return {campaignId,expectedRevision:(await preparation(s,campaignId)).revision,expectedRequesterScope:s.ownerId};}
async function participate(s:any,campaignId:any){
 for(const role of ['owner','player']){
  const token=await s.owner.mutation(m('campaigns:invite'),{campaignId});
  await s[role].mutation(m('campaigns:join'),{token,characterId:s.characterIds[role]});
 }
 // Co-GM promotion has no public mutation; seed that supported persisted role.
 await s.t.run((c:any)=>c.db.insert('campaignMembers',{campaignId,userId:s.gmId,role:'gm',characterId:s.characterIds.gm}));
 for(const [role,kind,text] of [['owner','gm',excluded[3]],['player','player',excluded[4]],['gm','gm',excluded[5]]])await s[role].mutation(m('privateWorkspaces:saveJournal'),{campaignId,kind,text});
 await s.owner.mutation(m('campaigns:invite'),{campaignId}); // Outstanding invite must also stay in the source.
}
async function setup(){
 const t=convexTest(schema,modules),ownerId=await t.run(c=>c.db.insert('users',{})),playerId=await t.run(c=>c.db.insert('users',{})),gmId=await t.run(c=>c.db.insert('users',{}));
 const s:any={t,ownerId,playerId,gmId,owner:t.withIdentity({subject:ownerId}),player:t.withIdentity({subject:playerId}),gm:t.withIdentity({subject:gmId}),characterIds:{}};
 for(const [role,marker] of [['owner',excluded[0]],['player',excluded[1]],['gm',excluded[2]]]){
  const saved=await s[role].mutation(m('characters:saveForEdit'),{expectedOwnerScope:s[role+'Id'],snapshot:{version:1,system:'dnd5e',character:{...newDndCharacter(),name:role+' disposable hero',notes:marker}}});
  s.characterIds[role]=saved.id;
 }
 const world=newWorld();world.name='Reusable exclusion-test world';world.rules.base='dnd5e';world.rules.edition='2024';world.secrets='INTENDED WORLD PREPARATION';
 const worldId=await s.owner.mutation(m('masterBuilder:save'),{world});
 const parent=newAtlas('exclusion-region'),child=newAtlas('exclusion-town');child.parentMapId=parent.id;
 child.markers.push({id:'intended-private-map-clue',x:.5,y:.5,name:'Reusable map clue',type:'town',layerId:'places',public:false,notes:'Reusable map annotation',gmNotes:'INTENDED ATLAS PREPARATION',targetMapId:parent.id,worldField:'section:secrets'});
 for(const [name,atlas] of [['Region',parent],['Town',child]] as const){
  const storageId=await t.run(c=>c.storage.store(new Blob([png],{type:'image/png'})));await t.run(c=>(c.db as any).patch(storageId,{contentType:'image/png'}));
  await t.run(c=>c.db.insert('worldMaps',{ownerId,worldId,storageId,name,category:name,caption:'Reusable map',size:png.length,type:'image/png',createdAt:0,atlas}));
 }
 s.campaignId=await s.owner.mutation(m('privateWorkspaces:createCampaign'),{name:'Disposable populated source',system:'dnd5e'});
 await s.owner.mutation(m('campaignBuilder:linkWorld'),{campaignId:s.campaignId,worldId,expectedWorldRevision:1,expectedCampaignRevision:0});
 const adventureId=await s.owner.mutation(m('campaigns:addAdventure'),{campaignId:s.campaignId,title:'Reusable adventure'}),map=(await preparation(s)).maps.find((row:any)=>row.name==='Town');
 const {id:unused,...location}=newPreparationRecord('location');
 const record=await s.owner.mutation(m('campaignPreparation:saveRecord'),{...await guarded(s),record:{...location,title:'Reusable harbor',body:'INTENDED LIBRARY PREPARATION',mapId:map.id}});
 const scene=await s.owner.mutation(m('campaignPreparation:saveScene'),{...await guarded(s),adventureId,scene:{title:'Reusable arrival',notes:'INTENDED SCENE PREPARATION',status:'played',locationId:record.portableId,recordIds:[record.portableId],mapId:map.id}});
 for(const published of [true,false])await s.owner.mutation(m('campaignPreparation:saveSession'),{...await guarded(s),reviewedRecap:published,session:{adventureId:(await preparation(s)).adventures[0].id,title:published?'Old published history':'Old private history',date:'2026-10-18',notes:excluded[6],recap:published?excluded[7]:excluded[8],published,sceneIds:[scene.portableId]}});
 await participate(s,s.campaignId);
 return s;
}
async function restoreArchive(s:any){
 const source=await exportSnapshot(s,s.campaignId,[s.characterIds.owner]);
 const archive=await readCampaignArchive(await createCampaignArchive(source.document as any,()=>new Blob([png],{type:'image/png'})));
 expect(archive.document.characters).toHaveLength(1);expect(JSON.stringify(archive.document.characters)).toContain(excluded[0]);
 const priorCharacters=await s.t.run((c:any)=>c.db.query('characters').collect());
 const job=await s.owner.mutation(m('campaignBuilder:startRestore'),{document:archive.document,requestId:crypto.randomUUID(),assets:archive.document.maps.map(map=>({id:map.id,sha256:archive.manifest.files.find(file=>file.path===map.assetPath)!.sha256}))});
 for(const upload of job.uploads){const map=archive.document.maps.find(map=>map.id===upload.mapId)!;await s.owner.action(a('campaignBuilder:uploadRestoreChunk'),{ticket:upload.ticket,index:0,bytes:await archive.assets.get(map.assetPath)!.arrayBuffer()});await s.owner.action(a('campaignBuilder:finishRestoreAsset'),{ticket:upload.ticket});}
 const restored=await s.owner.mutation(m('campaignBuilder:restore'),{jobId:job.jobId,document:archive.document});
 expect(restored.characterRestore).toBe('source-files-only');
 expect(await s.t.run((c:any)=>c.db.query('characters').collect())).toEqual(priorCharacters);
 expect((await exportSnapshot(s,restored.campaignId)).document.characters).toEqual([]);
 expect((await preparation(s,restored.campaignId)).sessions).toHaveLength(2);
 await participate(s,restored.campaignId);
 return restored.campaignId;
}

test.each(['native populated source','restored archive populated source'])('Tome and two runs exclude all personal/history rows from %s while preserving reusable preparation',async(mode)=>{
 const s=await setup(),campaignId=mode.startsWith('restored')?await restoreArchive(s):s.campaignId;
 const current=await preparation(s,campaignId),before=await personalState(s.t),sourceBefore=await exportSnapshot(s,campaignId);
 // Positive controls ensure the test cannot pass merely because its sensitive fixtures were unattached or empty.
 expect(before.characters).toHaveLength(3);
 expect(before.campaignMembers.filter((row:any)=>row.campaignId===campaignId)).toHaveLength(3);
 expect(before.privateJournals.filter((row:any)=>row.campaignId===campaignId)).toHaveLength(3);
 expect(before.campaignInvites.filter((row:any)=>row.campaignId===campaignId)).toHaveLength(1);
 expect(current.sessions).toHaveLength(2);
 for(const [role,marker] of [['owner',excluded[0]],['player',excluded[1]],['gm',excluded[2]]]){
  const editor=await s[role].query(q('characters:loadForEdit'),{campaignId,expectedSystem:'dnd5e'});expect(editor.id).toBe(s.characterIds[role]);expect(JSON.stringify(editor.snapshot)).toContain(marker);
  const workspace=await s[role].query(q('campaigns:workspace'),{campaignId});expect(workspace.party).toHaveLength(3);expect(workspace.journals).toHaveLength(1);expect(workspace.myCharacter.state).toBe('ready');
 }
 expect((await s.player.query(q('campaignPreparation:getPreparation'),{campaignId})).sessions).toEqual([expect.objectContaining({recap:excluded[7]})]);
 await expect(s.owner.query(q('campaignBuilder:exportSnapshot'),{campaignId,characterIds:[s.characterIds.player]})).rejects.toThrow('CHARACTER_UNAVAILABLE');
 expect(JSON.stringify((await exportSnapshot(s,campaignId,[s.characterIds.owner])).document.characters)).toContain(excluded[0]);
 const master=await s.owner.mutation(m('campaignPreparation:saveMaster'),{...await guarded(s,campaignId),name:'Disposable exclusion Tome',selection:{includeWorld:true,recordIds:current.records.map((row:any)=>row.id),adventureIds:current.adventures.map((row:any)=>row.id),sceneIds:current.scenes.map((row:any)=>row.id),mapIds:current.maps.map((row:any)=>row.id)}});
 const parts=await s.t.run((c:any)=>c.db.query('campaignMasterParts').withIndex('by_revision',(query:any)=>query.eq('revisionId',master.masterRevisionId)).collect());
 expect(parts.map((row:any)=>row.kind).sort()).toEqual(['adventure','map','map','record','scene','world']);
 const forbidden=[...excluded,...before.campaignMembers.map((row:any)=>String(row._id)),...before.privateJournals.map((row:any)=>String(row._id)),...before.characters.map((row:any)=>String(row._id)),...before.campaignInvites.map((row:any)=>row.token)];
 for(const marker of forbidden)expect(JSON.stringify(parts)).not.toContain(marker);
 expect(parts.find((row:any)=>row.kind==='scene').data.status).toBe('prepared');
 const runIds:any[]=[];
 for(const suffix of ['A','B']){
  const run=await s.owner.mutation(m('campaignPreparation:startRun'),{masterRevisionId:master.masterRevisionId,name:'Disposable exclusion run '+suffix,requestId:crypto.randomUUID(),expectedRequesterScope:s.ownerId});runIds.push(run.campaignId);
  const output=await exportSnapshot(s,run.campaignId),workspace=await s.owner.query(q('campaigns:workspace'),{campaignId:run.campaignId}),runPrep=await preparation(s,run.campaignId);
  expect(output.document.characters).toEqual([]);expect(output.document.sessions).toEqual([]);expect(runPrep.sessions).toEqual([]);expect(workspace.party).toEqual([]);expect(workspace.journals).toEqual([]);expect(workspace.myCharacter.state).toBe('NO_CHARACTER');
  for(const marker of forbidden)expect(JSON.stringify(output)).not.toContain(marker);
  expect(output.document.world.secrets).toBe('INTENDED WORLD PREPARATION');expect(output.document.records[0].body).toBe('INTENDED LIBRARY PREPARATION');expect(output.document.scenes[0]).toMatchObject({notes:'INTENDED SCENE PREPARATION',status:'prepared',locationId:output.document.records[0].id,recordIds:[output.document.records[0].id]});
  expect(output.document.maps).toHaveLength(2);const town=output.document.maps.find((row:any)=>row.name==='Town'),region=output.document.maps.find((row:any)=>row.name==='Region');
  expect(town.atlas.parentMapId).toBe(region.id);expect(town.atlas.markers[0]).toMatchObject({targetMapId:region.id,gmNotes:'INTENDED ATLAS PREPARATION'});expect(output.document.records[0].mapId).toBe(town.id);expect(output.document.scenes[0].mapId).toBe(town.id);
  const dbMaps=await s.t.run((c:any)=>c.db.query('campaignMaps').withIndex('by_campaign',(query:any)=>query.eq('campaignId',run.campaignId)).collect());
  for(const map of dbMaps)expect(new Uint8Array(await s.t.run(async(c:any)=>(await c.storage.get(map.storageId)).arrayBuffer()))).toEqual(png);
  await expect(s.owner.query(q('characters:loadForEdit'),{campaignId:run.campaignId,expectedSystem:'dnd5e'})).rejects.toThrow('NO_CHARACTER');
  for(const role of ['player','gm']){
   await expect(s[role].query(q('campaignPreparation:getPreparation'),{campaignId:run.campaignId})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
   await expect(s[role].query(q('campaigns:workspace'),{campaignId:run.campaignId})).rejects.toThrow('Campaign access denied');
   await expect(s[role].query(q('campaignBuilder:exportSnapshot'),{campaignId:run.campaignId,characterIds:[]})).rejects.toThrow('CAMPAIGN_UNAVAILABLE');
  }
  const zip=await readCampaignArchive(await createCampaignArchive(output.document as any,()=>new Blob([png],{type:'image/png'})));expect(zip.document.characters).toEqual([]);expect(zip.document.sessions).toEqual([]);for(const marker of forbidden)expect(JSON.stringify(zip.document)).not.toContain(marker);
 }
 expect(runIds[0]).not.toBe(runIds[1]);
 // These entire tables must be byte-for-byte equivalent, proving both zero run rows and unchanged source rows.
 expect(await personalState(s.t)).toEqual(before);
 expect((await exportSnapshot(s,campaignId)).document).toEqual(sourceBefore.document);
 expect(await s.t.run((c:any)=>c.db.query('campaignMasterParts').withIndex('by_revision',(query:any)=>query.eq('revisionId',master.masterRevisionId)).collect())).toEqual(parts);
 for(const role of ['player','gm']){await expect(s[role].query(q('campaignPreparation:getMaster'),{masterId:master.masterId})).rejects.toThrow('MASTER_UNAVAILABLE');expect(await s[role].query(q('campaignPreparation:listMasters'),{})).toEqual([]);expect((await s[role].query(q('campaigns:list'),{})).some((row:any)=>runIds.includes(row._id))).toBe(false);}
});
