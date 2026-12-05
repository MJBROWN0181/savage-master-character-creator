import {convexTest} from 'convex-test';
import {expect,test} from 'vitest';
import {makeFunctionReference as ref} from 'convex/server';
import schema from './schema';
import {createClock,createIds,emptyDocument,openEncounter,updateEncounter,wireEncounter} from '../table-tracker.mjs';

const modules=import.meta.glob('./**/*.ts');
const load=ref<'query'>('tableTracker:load');
const linked=ref<'query'>('tableTracker:linkedCharacters');
const byCharacter=ref<'query'>('tableTracker:combatantByCharacter');
const save=ref<'mutation'>('tableTracker:saveEncounter');

let ident=0;
function random(){return ()=>((ident+=1)%997)/1000;}
function build(characterId:string|null,name='Ada'){
  const now=createClock(()=>1_700_000_000_000),ids=createIds(random());
  let doc=openEncounter(emptyDocument('local'),'Gate',now,ids);
  doc=characterId?updateEncounter(doc,doc.activeEncounterKey,{type:'addCharacter',characterId,name},now,ids):updateEncounter(doc,doc.activeEncounterKey,{type:'addNamed',name},now,ids);
  const wolf=doc.encounters[0].combatants[0].combatantKey;
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'adjust',combatantKey:wolf,field:'bennies',delta:1},now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'adjust',combatantKey:wolf,field:'bennies',delta:1},now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'adjust',combatantKey:wolf,field:'wounds',delta:1},now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'addCondition',combatantKey:wolf,label:'Shaken'},now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'addNamed',name:'Wolf'},now,ids);
  return wireEncounter(doc.encounters[0]);
}

test('players cannot read or write the table tracker and a Game Master can read one character',async()=>{
  const t=convexTest(schema,modules);
  const gmId=await t.run(c=>c.db.insert('users',{email:'tracker-gm@test.example'}));
  const playerId=await t.run(c=>c.db.insert('users',{email:'tracker-player@test.example'}));
  const coGmId=await t.run(c=>c.db.insert('users',{email:'tracker-cogm@test.example'}));
  const gm=t.withIdentity({subject:gmId}),player=t.withIdentity({subject:playerId}),coGm=t.withIdentity({subject:coGmId});
  const campaignId=await gm.mutation(ref<'mutation'>('privateWorkspaces:createCampaign'),{name:'Tracker table',system:'savageWorlds'});
  const characterId=await t.run(c=>c.db.insert('characters',{ownerId:playerId,name:'Ada',snapshot:{},updatedAt:0}));
  const token=await gm.mutation(ref<'mutation'>('campaigns:invite'),{campaignId});
  await player.mutation(ref<'mutation'>('campaigns:join'),{token,characterId});
  await t.run(c=>c.db.insert('campaignMembers',{campaignId,userId:coGmId,role:'gm'}));
  const encounter=build(characterId,'Ada');
  await expect(t.query(load,{campaignId})).rejects.toThrow('Sign in');
  await expect(player.query(load,{campaignId})).rejects.toThrow('access denied');
  await expect(player.query(linked,{campaignId})).rejects.toThrow('access denied');
  await expect(player.query(byCharacter,{campaignId,characterId})).rejects.toThrow('access denied');
  await expect(player.mutation(save,{campaignId,encounter})).rejects.toThrow('access denied');
  const saved=await gm.mutation(save,{campaignId,encounter});
  expect(saved.accepted).toBe(true);
  const read=await gm.query(byCharacter,{campaignId,characterId});
  expect(read).toMatchObject({name:'Ada',characterId,bennies:2,wounds:1,fatigue:0,conditions:['Shaken'],source:'character',round:1,active:false});
  expect(JSON.stringify(read)).not.toContain('Wolf');
  expect(await coGm.query(byCharacter,{campaignId,characterId,encounterKey:encounter.encounterKey})).toMatchObject({bennies:2,encounterKey:encounter.encounterKey});
  const loaded=await gm.query(load,{campaignId});
  expect(loaded.encounters).toHaveLength(1);
  expect(loaded.encounters[0].combatants.map((row:any)=>row.name)).toEqual(['Ada','Wolf']);
  expect(await gm.query(linked,{campaignId})).toEqual([{characterId,name:'Ada'}]);
  const rows=await t.run(c=>c.db.query('tableTrackerCombatants').collect());
  expect(rows).toHaveLength(2);
  expect(rows.find((row:any)=>row.name==='Ada')).toMatchObject({bennies:2,wounds:1,fatigue:0,conditions:['Shaken']});
});

test('stale and same-clock writes lose, and only a linked character can be saved',async()=>{
  const t=convexTest(schema,modules);
  const gmId=await t.run(c=>c.db.insert('users',{email:'tracker-owner@test.example'}));
  const playerId=await t.run(c=>c.db.insert('users',{email:'tracker-hero@test.example'}));
  const gm=t.withIdentity({subject:gmId}),player=t.withIdentity({subject:playerId});
  const campaignId=await gm.mutation(ref<'mutation'>('privateWorkspaces:createCampaign'),{name:'Second table',system:'dnd5e'});
  const otherId=await gm.mutation(ref<'mutation'>('privateWorkspaces:createCampaign'),{name:'Other table',system:'pathfinder2e'});
  const characterId=await t.run(c=>c.db.insert('characters',{ownerId:playerId,name:'Ada',setting:'dnd5e',snapshot:{},updatedAt:0}));
  const outsiderId=await t.run(c=>c.db.insert('characters',{ownerId:gmId,name:'Unlinked',snapshot:{},updatedAt:0}));
  const token=await gm.mutation(ref<'mutation'>('campaigns:invite'),{campaignId});
  await player.mutation(ref<'mutation'>('campaigns:join'),{token,characterId});
  const encounter=build(characterId,'Ada');
  await gm.mutation(save,{campaignId,encounter});
  const stale=await gm.mutation(save,{campaignId,encounter:{...encounter,clientUpdatedAt:encounter.clientUpdatedAt-1,round:9}});
  expect(stale.accepted).toBe(false);
  expect(stale.reason).toBe('stale');
  expect(stale.encounter.round).toBe(1);
  const clash=await gm.mutation(save,{campaignId,encounter:{...encounter,title:'Replaced title'}});
  expect(clash).toMatchObject({accepted:false,reason:'same-clock'});
  expect((await gm.query(load,{campaignId})).encounters[0].title).toBe('Gate');
  const repeat=await gm.mutation(save,{campaignId,encounter});
  expect(repeat.accepted).toBe(true);
  expect(await t.run(c=>c.db.query('tableTrackerCombatants').withIndex('by_campaign_encounter',(q:any)=>q.eq('campaignId',campaignId).eq('encounterKey',encounter.encounterKey)).collect())).toHaveLength(2);
  const newer={...encounter,clientUpdatedAt:encounter.clientUpdatedAt+30,round:3,combatants:encounter.combatants.map((row:any)=>row.name==='Ada'?{...row,bennies:5,fatigue:2,conditions:['Distracted']}:row)};
  expect(await gm.mutation(save,{campaignId,encounter:newer})).toMatchObject({accepted:true,reason:'stored'});
  expect(await gm.query(byCharacter,{campaignId,characterId})).toMatchObject({bennies:5,fatigue:2,conditions:['Distracted'],round:3});
  const second=build(null,'Spider');
  await gm.mutation(save,{campaignId,encounter:second});
  expect((await gm.query(load,{campaignId})).encounters).toHaveLength(2);
  expect(await gm.query(byCharacter,{campaignId,characterId,encounterKey:second.encounterKey})).toBeNull();
  await expect(gm.mutation(save,{campaignId,encounter:build(outsiderId,'Unlinked')})).rejects.toThrow('linked to this campaign');
  await expect(gm.mutation(save,{campaignId:otherId,encounter:build(characterId,'Ada')})).rejects.toThrow('linked to this campaign');
  await t.run(c=>c.db.patch(campaignId,{archived:true}));
  expect((await gm.query(load,{campaignId})).encounters).toHaveLength(2);
  await expect(gm.mutation(save,{campaignId,encounter:{...newer,clientUpdatedAt:newer.clientUpdatedAt+1}})).rejects.toThrow('CAMPAIGN_ARCHIVED');
  await expect(player.query(load,{campaignId})).rejects.toThrow('access denied');
});
