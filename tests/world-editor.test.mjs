import test from 'node:test';
import assert from 'node:assert/strict';
import {newWorld} from '../builder-model.mjs';
import {fingerprint} from '../character-editor.mjs';
import {WorldEditor} from '../world-editor.mjs';

const world=(name='Device world')=>({...newWorld(),name,rules:{base:'original',name:'My table rules',edition:'1',approach:'',notes:''},secrets:'Private entire draft',customFields:[{id:'field',label:'Unfinished story',value:'Do not lose this'}]});
const binding=(draft,baseline=draft,baseRevision=3)=>({version:1,id:'world-id',ownerScope:'owner',baseRevision,baselineFingerprint:fingerprint(baseline),draftFingerprint:fingerprint(draft)});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function fixture({draft=world(),initialBinding=null,record=null}={}){
  const f={draft,owner:'owner',record:record||{id:'world-id',ownerScope:'owner',revision:3,world:structuredClone(draft)},saves:[],loads:[],copies:0,replacements:0,consent:true,replace:true,persisted:[],storage:true};
  f.editor=new WorldEditor({initialBinding,snapshot:()=>f.draft,owner:()=>f.owner,persist:m=>{if(f.storage)f.persisted.push({world:structuredClone(f.draft),editor:structuredClone(m)});return f.storage;},apply:w=>{f.draft=w;f.replacements++;},load:async id=>{f.loads.push(id);return f.load?f.load(id):structuredClone(f.record);},save:async args=>{f.saves.push(structuredClone(args));if(f.save)return f.save(args);return {id:args.id||'new-id',revision:args.id?args.expectedRevision+1:1};},confirmNewCopy:()=>{f.copies++;return f.consent;},confirmReplace:()=>f.replace,online:()=>f.online!==false});
  f.editor.setOwner(f.owner);return f;
}

test('dirty restored revision stays at its original base and conflicts preserve the complete draft until replacement is confirmed',async()=>{
  const baseline=world('Original account world'),draft={...baseline,name:'Device edits',secrets:'Changed secrets'},saved={...baseline,name:'Other device',history:'A newer timeline'};
  const f=fixture({draft,initialBinding:binding(draft,baseline),record:{id:'world-id',ownerScope:'owner',revision:4,world:saved}}),before=fingerprint(f.draft);
  await f.editor.save();assert.equal(f.editor.binding.baseRevision,3);assert.equal(f.editor.conflict,true);assert.equal(f.saves.length,0);assert.equal(fingerprint(f.draft),before);
  f.editor.keepDraft();f.replace=false;await f.editor.open('world-id');assert.equal(fingerprint(f.draft),before);assert.equal(f.editor.binding.baseRevision,3);
  f.replace=true;await f.editor.open('world-id');assert.deepEqual(f.draft,saved);assert.equal(f.editor.binding.baseRevision,4);assert.equal(f.editor.conflict,false);
});

test('verified restored dirty draft saves its own revision and full contents without a new-copy decision',async()=>{
  const baseline=world('Account'),draft={...baseline,premise:'Later device writing'},f=fixture({draft,initialBinding:binding(draft,baseline),record:{id:'world-id',ownerScope:'owner',revision:3,world:baseline}});
  await f.editor.save();assert.equal(f.copies,0);assert.deepEqual(f.saves[0],{id:'world-id',expectedRevision:3,expectedOwnerScope:'owner',world:draft});assert.equal(f.editor.binding.baseRevision,4);assert.equal(f.persisted.at(-1).editor.draftFingerprint,fingerprint(draft));
});

test('unmatched or foreign-account metadata never authorizes an update and a new copy requires review',async()=>{
  for(const corrupt of ['draft','owner']){
    const draft=world(),metadata=binding(draft);metadata[corrupt==='draft'?'draftFingerprint':'ownerScope']='different';
    const f=fixture({draft,initialBinding:metadata});f.consent=false;await f.editor.save();assert.equal(f.saves.length,0);assert.equal(f.editor.binding,null);
    f.consent=true;await f.editor.save();assert.equal(f.saves.length,1);assert.equal(f.saves[0].id,undefined);assert.equal(f.saves[0].expectedRevision,undefined);assert.equal(f.saves[0].expectedOwnerScope,'owner');
  }
});

test('double save is synchronously blocked and a late result cannot bind a changed account',async()=>{
  const draft=world(),f=fixture({draft,initialBinding:binding(draft)}),ack=deferred();f.editor.verified=true;f.save=()=>ack.promise;
  const first=f.editor.save(),second=f.editor.save();assert.equal(f.saves.length,1);assert.equal(f.editor.pending,true);
  f.owner='other-owner';f.editor.setOwner(f.owner);ack.resolve({id:'world-id',revision:4});await Promise.all([first,second]);
  assert.equal(f.editor.binding,null);assert.equal(f.editor.pending,false);assert.deepEqual(f.draft,draft);assert.doesNotMatch(f.editor.status,/saved privately/);
  f.save=null;await f.editor.save();assert.equal(f.copies,1);assert.equal(f.saves[1].id,undefined);assert.equal(f.saves[1].expectedOwnerScope,'other-owner');
});

test('opening never replaces work edited while a request was pending or after an account switch',async()=>{
  for(const change of ['draft','account','replacement']){
    const f=fixture(),request=deferred();f.load=()=>request.promise;const opening=f.editor.open('world-id');
    if(change==='account'){f.owner='other-owner';f.editor.setOwner(f.owner);}else{if(change==='replacement')f.editor.clear();f.draft={...f.draft,name:'New current draft',secrets:'Newest private lore'};f.editor.changed();}
    const before=fingerprint(f.draft);request.resolve(f.record);await opening;assert.equal(f.replacements,0);assert.equal(fingerprint(f.draft),before);assert.equal(f.editor.binding,null);
  }
});

test('clearing for import while a save is pending ignores its late acknowledgment',async()=>{
  const draft=world(),f=fixture({draft,initialBinding:binding(draft)}),ack=deferred();f.editor.verified=true;f.save=()=>ack.promise;const saving=f.editor.save();
  f.editor.clear();f.draft=world('Imported separate world');f.editor.changed();ack.resolve({id:'world-id',revision:4});await saving;
  assert.equal(f.draft.name,'Imported separate world');assert.equal(f.editor.binding,null);assert.doesNotMatch(f.editor.status,/saved privately/);
});

test('edits during save retain their complete current draft and the acknowledged baseline stays at the submitted world',async()=>{
  const draft=world(),f=fixture({draft,initialBinding:binding(draft)}),ack=deferred();f.editor.verified=true;f.save=()=>ack.promise;const saving=f.editor.save();
  f.draft={...draft,secrets:'New private lore written during save',customFields:[...draft.customFields,{id:'later',label:'New clue',value:'Keep this too'}]};f.editor.changed();const current=fingerprint(f.draft);ack.resolve({id:'world-id',revision:4});await saving;
  assert.equal(fingerprint(f.draft),current);assert.equal(f.editor.binding.baseRevision,4);assert.equal(f.editor.binding.baselineFingerprint,fingerprint(draft));assert.equal(f.editor.binding.draftFingerprint,current);assert.equal(f.editor.status,'Changes on this device');
});

test('browser storage failure retains a trusted in-memory account target and never reports a saved draft',async()=>{
  const draft=world(),f=fixture({draft,initialBinding:binding(draft)});f.editor.verified=true;f.storage=false;f.draft={...draft,history:'Working changes'};f.editor.changed();await f.editor.save();
  assert.match(f.editor.status,/Browser storage could not be saved/);assert.doesNotMatch(f.editor.status,/World saved/);assert.equal(f.editor.binding.baseRevision,4);
  await f.editor.save();assert.equal(f.saves[1].id,'world-id');assert.equal(f.saves[1].expectedRevision,4);
});

test('same-revision baseline mismatch cannot overwrite account content without a new-copy decision',async()=>{
  const draft=world(),record={id:'world-id',ownerScope:'owner',revision:3,world:world('Unrelated account baseline')},f=fixture({draft,initialBinding:binding(draft),record});f.consent=false;
  await f.editor.save();assert.equal(f.saves.length,0);assert.equal(f.editor.binding,null);assert.equal(f.copies,1);assert.equal(f.draft.name,draft.name);
});

test('offline requests and failed saves preserve full draft contents and original revision',async()=>{
  const draft=world(),f=fixture({draft,initialBinding:binding(draft)});f.online=false;await f.editor.open('world-id');await f.editor.save();assert.equal(f.loads.length,0);assert.equal(f.saves.length,0);
  f.online=true;f.editor.verified=true;f.save=async()=>{throw {data:{code:'WORLD_CONFLICT'}};};await f.editor.save();assert.equal(f.editor.binding.baseRevision,3);assert.equal(f.editor.conflict,true);assert.deepEqual(f.draft,draft);
});
