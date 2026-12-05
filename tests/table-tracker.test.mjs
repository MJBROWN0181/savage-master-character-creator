import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyDecision,createClock,createIds,emptyDocument,ingestRemote,mergeEncounter,openEncounter,pendingEncounters,readStored,storageKey,updateEncounter,validateEncounterSnapshot,writeStored} from '../table-tracker.mjs';

function random(){let n=0;return ()=>((n+=1)%997)/1000;}
function harness(campaignId='campaign-1'){
  const now=createClock(()=>1_700_000_000_000);
  const ids=createIds(random());
  let doc=emptyDocument(campaignId);
  const act=(command)=>updateEncounter(doc,doc.activeEncounterKey,command,now,ids);
  return {get doc(){return doc;},now,ids,start(title='Gate'){doc=openEncounter(doc,title,now,ids);return doc;},act(command){doc=act(command);return doc;},encounter(){return doc.encounters.find(row=>row.encounterKey===doc.activeEncounterKey);}};
}
function memory(){const values=new Map();return {getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),values};}

test('manual turn order advances the round only after the last combatant and steps back',()=>{
  const table=harness();table.start();
  table.act({type:'addNamed',name:'Wolf'});
  table.act({type:'addNamed',name:'Bandit'});
  table.act({type:'addNamed',name:'Scout'});
  assert.equal(table.encounter().round,1);
  assert.equal(table.encounter().activeCombatantKey,'');
  table.act({type:'nextTurn'});
  assert.equal(table.encounter().combatants.find(row=>row.combatantKey===table.encounter().activeCombatantKey).name,'Wolf');
  table.act({type:'nextTurn'});
  table.act({type:'nextTurn'});
  assert.equal(table.encounter().combatants.find(row=>row.combatantKey===table.encounter().activeCombatantKey).name,'Scout');
  assert.equal(table.encounter().round,1);
  table.act({type:'nextTurn'});
  assert.equal(table.encounter().round,2);
  assert.equal(table.encounter().combatants.find(row=>row.combatantKey===table.encounter().activeCombatantKey).name,'Wolf');
  table.act({type:'previousTurn'});
  assert.equal(table.encounter().round,1);
  assert.equal(table.encounter().combatants.find(row=>row.combatantKey===table.encounter().activeCombatantKey).name,'Scout');
  const first=table.encounter().combatants[0].combatantKey;
  table.act({type:'nextTurn'});
  while(table.encounter().activeCombatantKey!==first||table.encounter().round!==1)table.act({type:'previousTurn'});
  const stuck=table.encounter().clientUpdatedAt;
  table.act({type:'previousTurn'});
  assert.equal(table.encounter().round,1);
  assert.equal(table.encounter().activeCombatantKey,first);
  assert.equal(table.encounter().clientUpdatedAt,stuck);
});

test('reorder keeps the acting combatant and initiative sort puts the higher value first',()=>{
  const table=harness();table.start();
  table.act({type:'addNamed',name:'Wolf'});
  table.act({type:'addNamed',name:'Bandit'});
  table.act({type:'addNamed',name:'Scout'});
  table.act({type:'setInitiative',combatantKey:table.encounter().combatants[0].combatantKey,initiative:4});
  table.act({type:'setInitiative',combatantKey:table.encounter().combatants[1].combatantKey,initiative:9});
  table.act({type:'setInitiative',combatantKey:table.encounter().combatants[2].combatantKey,initiative:4});
  assert.deepEqual(table.encounter().combatants.map(row=>row.name),['Wolf','Bandit','Scout']);
  table.act({type:'nextTurn'});
  const acting=table.encounter().activeCombatantKey;
  table.act({type:'move',combatantKey:table.encounter().combatants[1].combatantKey,direction:-1});
  assert.deepEqual(table.encounter().combatants.map(row=>row.name),['Bandit','Wolf','Scout']);
  assert.equal(table.encounter().activeCombatantKey,acting);
  table.act({type:'sortByInitiative'});
  assert.deepEqual(table.encounter().combatants.map(row=>row.name),['Bandit','Wolf','Scout']);
  table.act({type:'move',combatantKey:table.encounter().combatants[2].combatantKey,direction:-1});
  table.act({type:'sortByInitiative'});
  assert.deepEqual(table.encounter().combatants.map(row=>[row.name,row.initiative]),[['Bandit',9],['Scout',4],['Wolf',4]]);
});

test('bennies, wounds, fatigue, and conditions change only the chosen combatant',()=>{
  const table=harness();table.start();
  table.act({type:'addNamed',name:'Wolf'});
  table.act({type:'addNamed',name:'Bandit'});
  const wolf=table.encounter().combatants[0].combatantKey;
  table.act({type:'adjust',combatantKey:wolf,field:'bennies',delta:1});
  table.act({type:'adjust',combatantKey:wolf,field:'bennies',delta:1});
  table.act({type:'adjust',combatantKey:wolf,field:'bennies',delta:-1});
  table.act({type:'adjust',combatantKey:wolf,field:'wounds',delta:1});
  table.act({type:'adjust',combatantKey:wolf,field:'fatigue',delta:1});
  table.act({type:'addCondition',combatantKey:wolf,label:'Shaken'});
  table.act({type:'addCondition',combatantKey:wolf,label:' on fire '});
  assert.throws(()=>table.act({type:'addCondition',combatantKey:wolf,label:'shaken'}),/already listed/);
  table.act({type:'removeCondition',combatantKey:wolf,label:'ON FIRE'});
  table.act({type:'adjust',combatantKey:wolf,field:'bennies',delta:-1});
  const before=table.encounter().clientUpdatedAt;
  table.act({type:'adjust',combatantKey:wolf,field:'bennies',delta:-1});
  assert.equal(table.encounter().clientUpdatedAt,before);
  const saved=table.encounter().combatants[0];
  assert.equal(saved.bennies,0);
  assert.equal(saved.wounds,1);
  assert.equal(saved.fatigue,1);
  assert.deepEqual(saved.conditions,['Shaken']);
  assert.equal(table.encounter().combatants[1].bennies,0);
  assert.deepEqual(table.encounter().combatants[1].conditions,[]);
});

test('previous turn waits until someone is acting, and a later edit stays ahead of that encounter',()=>{
  const table=harness();table.start();
  table.act({type:'addNamed',name:'Wolf'});
  const before=table.encounter();
  table.act({type:'previousTurn'});
  assert.equal(table.encounter().activeCombatantKey,'');
  assert.equal(table.encounter().clientUpdatedAt,before.clientUpdatedAt);
  const ahead={...table.encounter(),clientUpdatedAt:before.clientUpdatedAt+10000};
  const doc=updateEncounter({...table.doc,encounters:[ahead],pending:{[ahead.encounterKey]:ahead.clientUpdatedAt}},ahead.encounterKey,{type:'adjust',combatantKey:ahead.combatants[0].combatantKey,field:'bennies',delta:1},()=>50,table.ids);
  assert.equal(doc.encounters[0].clientUpdatedAt,ahead.clientUpdatedAt+1);
  assert.equal(doc.encounters[0].combatants[0].bennies,1);
});

test('an empty device opens the first saved encounter',()=>{
  const table=harness();table.start('Gate');
  table.act({type:'addNamed',name:'Wolf'});
  const saved=table.encounter();
  const merged=ingestRemote(emptyDocument('campaign-1'),[saved]);
  assert.equal(merged.pushes.length,0);
  assert.equal(merged.document.activeEncounterKey,saved.encounterKey);
  assert.equal(merged.document.encounters[0].combatants[0].name,'Wolf');
});

test('a linked character can use the saved character name length',()=>{
  const table=harness();table.start();
  const name='A'.repeat(120);
  table.act({type:'addCharacter',characterId:'character-hero-1',name});
  assert.equal(table.encounter().combatants[0].name,name);
  assert.throws(()=>table.act({type:'addCharacter',characterId:'character-hero-2',name:'B'.repeat(121)}),/120/);
  assert.throws(()=>table.act({type:'addNamed',name:'C'.repeat(81)}),/80/);
  const kept='N'.repeat(120);
  const named=validateEncounterSnapshot({...table.encounter(),combatants:[{...table.encounter().combatants[0],name:kept,source:'named',characterId:null}]});
  assert.equal(named.combatants[0].name,kept);
  assert.equal(named.combatants[0].source,'named');
});

test('player characters are added once from a linked character id',()=>{
  const table=harness();table.start();
  table.act({type:'addCharacter',characterId:'character-hero-1',name:'Ada'});
  assert.equal(table.encounter().combatants[0].source,'character');
  assert.equal(table.encounter().combatants[0].characterId,'character-hero-1');
  assert.throws(()=>table.act({type:'addCharacter',characterId:'character-hero-1',name:'Ada'}),/already in this encounter/);
  table.act({type:'addNamed',name:'Wolf'});
  assert.equal(table.encounter().combatants[1].characterId,null);
  assert.equal(table.encounter().combatants[1].source,'named');
});

test('offline edits collapse to one pending snapshot and a newer remote copy wins',()=>{
  const table=harness();table.start('Gate');
  table.act({type:'addNamed',name:'Wolf'});
  table.act({type:'adjust',combatantKey:table.encounter().combatants[0].combatantKey,field:'bennies',delta:1});
  table.act({type:'addCondition',combatantKey:table.encounter().combatants[0].combatantKey,label:'Stunned'});
  assert.deepEqual(pendingEncounters(table.doc).map(row=>row.clientUpdatedAt),[table.encounter().clientUpdatedAt]);
  assert.equal(Object.keys(table.doc.pending).length,1);
  const storage=memory();
  writeStored(storage,table.doc);
  assert.equal(JSON.parse(storage.getItem(storageKey('campaign-1'))).encounters[0].combatants[0].bennies,1);
  const remoteOlder={...table.encounter(),clientUpdatedAt:table.encounter().clientUpdatedAt-5,combatants:[]};
  const pushPlan=ingestRemote(readStored(storage,'campaign-1'),[remoteOlder]);
  assert.equal(pushPlan.pushes.length,1);
  assert.equal(pushPlan.pushes[0].combatants[0].name,'Wolf');
  assert.equal(pushPlan.pushes[0].combatants[0].conditions[0],'Stunned');
  assert.equal(pushPlan.pushes[0].clientUpdatedAt,table.encounter().clientUpdatedAt);
  const remoteNewer=validateEncounterSnapshot({...table.encounter(),round:6,clientUpdatedAt:table.encounter().clientUpdatedAt+20,combatants:[{...table.encounter().combatants[0],bennies:4,conditions:['Bound']}]});
  const pulled=ingestRemote(table.doc,[remoteNewer]);
  assert.deepEqual(pulled.pushes,[]);
  assert.equal(pulled.document.pending[table.encounter().encounterKey],undefined);
  assert.equal(pulled.document.encounters[0].round,6);
  assert.equal(pulled.document.encounters[0].combatants[0].bennies,4);
  const tied=mergeEncounter(table.encounter(),{...remoteNewer,clientUpdatedAt:table.encounter().clientUpdatedAt});
  assert.equal(tied.action,'keep');
  assert.equal(applyDecision(table.doc,tied).pending[table.encounter().encounterKey],undefined);
  const reloaded=readStored(storage,'campaign-1');
  assert.equal(reloaded.encounters[0].title,'Gate');
  storage.setItem(storageKey('campaign-1'),'{');
  assert.deepEqual(readStored(storage,'campaign-1'),emptyDocument('campaign-1'));
});

test('the combatant table keeps explicit fields for a later character read',()=>{
  const schema=readFileSync(new URL('../convex/schema.ts',import.meta.url),'utf8');
  const combatants=schema.slice(schema.indexOf('tableTrackerCombatants'),schema.indexOf('tableTrackerCombatants')+900);
  for(const field of ['campaignId','encounterKey','characterId','bennies','wounds','fatigue','conditions'])assert.match(combatants,new RegExp(field));
  const doc=readFileSync(new URL('../docs/table-tracker.md',import.meta.url),'utf8');
  for(const name of ['tableTrackerEncounters','tableTrackerCombatants','combatantByCharacter','clientUpdatedAt','last-write-wins'])assert.match(doc,new RegExp(name));
  assert.doesNotMatch(doc,/\bAI\b/);
});
