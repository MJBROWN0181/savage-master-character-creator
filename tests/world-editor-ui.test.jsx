// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
import {newWorld,worldBackup} from '../builder-model.mjs';
import {fingerprint} from '../character-editor.mjs';

const state=vi.hoisted(()=>({owner:'owner',authLoading:false,identityLoading:false,record:null,saves:[],loads:[],save:null,load:null,archive:null,restored:null}));
vi.mock('convex/react',async()=>{
  const {getFunctionName}=await import('convex/server');
  return {ConvexReactClient:class{},useConvexAuth:()=>({isAuthenticated:!state.authLoading&&!!state.owner,isLoading:state.authLoading}),useQuery:r=>getFunctionName(r)==='masterBuilder:editorIdentity'?(state.identityLoading?undefined:state.owner):[{_id:'world-id',name:'Cloud world',baseRules:'Savage Worlds',revision:state.record.revision}],useConvex:()=>({query:async(r,args)=>{expect(getFunctionName(r)).toBe('masterBuilder:loadForEdit');state.loads.push(args);return state.load?state.load(args):structuredClone(state.record);}}),useMutation:r=>async args=>{
    expect(getFunctionName(r)).toBe('masterBuilder:saveForEdit');state.saves.push(structuredClone(args));
    if(args.expectedOwnerScope!==state.owner)throw {data:{code:'ACCOUNT_CHANGED'}};
    if(args.id&&args.expectedRevision!==state.record.revision)throw {data:{code:'WORLD_CONFLICT'}};
    if(state.save)return state.save(args);
    state.record={id:args.id||'new-id',ownerScope:state.owner,revision:args.id?state.record.revision+1:1,world:args.world};return {id:state.record.id,revision:state.record.revision,updatedAt:10};
  }};
});
vi.mock('@convex-dev/auth/react',()=>({ConvexAuthProvider:({children})=>children}));
vi.mock('../account.jsx',()=>({CharacterAccount:()=>null}));
vi.mock('../world-map-studio.jsx',()=>({AccountWorldMaps:({worldId})=><div data-account-map={worldId}/>,LocalWorldMaps:()=> <div data-local-map="true"/>}));
vi.mock('../campaign-transfer.jsx',()=>({WorldArchiveTools:props=>{state.archive=props;return <button disabled={props.disabled} onClick={()=>props.onRestore(state.restored)}>Restore archive fixture</button>;}}));
import {ConnectedBuilder} from '../master-builder.jsx';

const key='savage-master-builder-world-v1';
const world=(name='Device world')=>({...newWorld(),name,rules:{base:'savageWorlds',name:'',edition:'Adventure Edition',approach:'House rules',notes:'Full rules notes'},secrets:'All private GM lore',history:'Device timeline',customFields:[{id:'field',label:'Custom story',value:'Retain every word'}]});
const metadata=(draft,baseline=draft,revision=3)=>({version:1,id:'world-id',ownerScope:'owner',baseRevision:revision,baselineFingerprint:fingerprint(baseline),draftFingerprint:fingerprint(draft)});
function store(draft,editor,extra={}){localStorage.setItem(key,JSON.stringify({...worldBackup(draft),step:1,stepVersion:2,...(editor?{editor}:{}),...extra}));}
const deferred=()=>{let resolve;const promise=new Promise(yes=>{resolve=yes;});return {promise,resolve};};
let root;
beforeEach(()=>{
  localStorage.clear();state.owner='owner';state.authLoading=false;state.identityLoading=false;state.record={id:'world-id',ownerScope:'owner',revision:3,updatedAt:1,world:world('Cloud world')};state.saves=[];state.loads=[];state.save=null;state.load=null;state.archive=null;state.restored=null;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('confirm',vi.fn(()=>true));vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
  document.body.innerHTML='<div id="test-root"></div>';root=createRoot(document.getElementById('test-root'));
});
afterEach(async()=>{await act(()=>root.unmount());vi.restoreAllMocks();vi.unstubAllGlobals();});
const render=()=>act(async()=>root.render(<ConnectedBuilder/>));
async function click(text){const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);expect(button,text).toBeTruthy();await act(async()=>button.click());}
async function library(){await act(async()=>document.querySelector('.builder-library button').click());}
async function field(label,value){const input=[...document.querySelectorAll('.builder-field')].find(l=>l.querySelector('span')?.textContent===label)?.querySelector('input,textarea');expect(input,label).toBeTruthy();const setter=Object.getOwnPropertyDescriptor(input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;await act(()=>{setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});}
const status=()=>document.querySelector('.builder-status').textContent;

test('world connector uses protected APIs and cancelling account open keeps the entire browser envelope',async()=>{
  const draft=world();store(draft,null,{accountId:'world-id'});const before=localStorage.getItem(key);await render();confirm.mockReturnValue(false);await library();
  expect(state.loads).toEqual([{id:'world-id'}]);expect(confirm).toHaveBeenCalledWith(expect.stringContaining('replace your entire current world draft'));expect(localStorage.getItem(key)).toBe(before);expect(document.querySelector('.builder-field input').value).toBe(draft.name);expect(state.archive.accountWorldId).toBeNull();expect(state.saves).toHaveLength(0);
});

test('legacy accountId cannot reattach authority and a reviewed new copy omits update locators',async()=>{
  const draft=world();store(draft,null,{accountId:'world-id'});await render();confirm.mockReturnValue(false);await click('Save world to account');expect(state.saves).toHaveLength(0);expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Save a new copy'));
  confirm.mockReturnValue(true);await click('Save world to account');expect(state.saves).toHaveLength(1);expect(state.saves[0]).toEqual({expectedOwnerScope:'owner',world:draft});expect(JSON.parse(localStorage.getItem(key)).editor).toMatchObject({id:'new-id',ownerScope:'owner',baseRevision:1});expect(JSON.parse(localStorage.getItem(key)).accountId).toBeUndefined();
});

test('reloaded dirty world retains its original revision when account list and account query are newer',async()=>{
  const baseline=world('Cloud world'),draft={...baseline,name:'Device edits',secrets:'Newest private draft'};store(draft,metadata(draft,baseline));state.record={...state.record,revision:4,world:{...baseline,history:'Newer account timeline'}};await render();const before=localStorage.getItem(key);await click('Save world to account');
  expect(status()).toContain('Your account copy changed');expect(localStorage.getItem(key)).toBe(before);expect(state.saves).toHaveLength(0);expect(JSON.parse(localStorage.getItem(key)).editor.baseRevision).toBe(3);
  await click('Keep this draft');confirm.mockReturnValue(false);await click('Load latest account version');expect(localStorage.getItem(key)).toBe(before);
  confirm.mockReturnValue(true);await click('Load latest account version');const recovered=JSON.parse(localStorage.getItem(key));expect(recovered.world).toEqual(state.record.world);expect(recovered.editor.baseRevision).toBe(4);
});

test('restored binding verifies baseline then saves full edited world to the same record',async()=>{
  const baseline=world('Cloud world'),draft={...baseline,secrets:'Private later writing'};store(draft,metadata(draft,baseline));state.record.world=baseline;await render();await field('World name','Renamed on this device');await click('Save world to account');
  expect(confirm).not.toHaveBeenCalled();expect(state.loads).toHaveLength(1);expect(state.saves[0]).toMatchObject({id:'world-id',expectedRevision:3,expectedOwnerScope:'owner',world:{name:'Renamed on this device',secrets:'Private later writing',customFields:draft.customFields}});expect(JSON.parse(localStorage.getItem(key)).editor.baseRevision).toBe(4);
});

test('duplicate clicks cannot create duplicate worlds and late save acknowledgment cannot bind another account',async()=>{
  const draft=world();store(draft);await render();const ack=deferred();state.save=()=>ack.promise;
  await act(async()=>{const button=document.querySelector('.builder-toolbar button');button.click();button.click();});expect(state.saves).toHaveLength(1);expect(document.querySelector('.builder-form').disabled).toBe(true);
  state.owner='other-owner';await render();await act(async()=>ack.resolve({id:'late-id',revision:1}));expect(JSON.parse(localStorage.getItem(key)).editor).toBeUndefined();expect(state.archive.accountWorldId).toBeNull();expect(status()).not.toContain('saved privately');expect(document.querySelector('.builder-field input').value).toBe(draft.name);
});

test('a late account-open result after account change preserves the complete local draft',async()=>{
  const draft=world();store(draft);await render();const loaded=deferred();state.load=()=>loaded.promise;await act(async()=>document.querySelector('.builder-library button').click());
  state.owner='other-owner';await render();await act(async()=>loaded.resolve(state.record));expect(confirm).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(key)).world).toEqual(draft);expect(state.archive.accountWorldId).toBeNull();
});

test('JSON and archive imports clear binding and require a reviewed separate account copy',async()=>{
  const original=world('Cloud world');store(original,metadata(original));await render();const imported=world('Imported world'),input=document.querySelector('.builder-import input');Object.defineProperty(input,'files',{configurable:true,value:[{size:1000,text:async()=>JSON.stringify({...worldBackup(imported),accountId:'world-id',editor:metadata(imported)})}]});await act(async()=>input.dispatchEvent(new Event('change',{bubbles:true})));
  expect(JSON.parse(localStorage.getItem(key)).editor).toBeUndefined();expect(state.archive.accountWorldId).toBeNull();confirm.mockReturnValue(false);await click('Save world to account');expect(state.saves).toHaveLength(0);expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Save a new copy'));
  confirm.mockReturnValue(true);state.restored=world('Archive restored world');await click('Restore archive fixture');expect(JSON.parse(localStorage.getItem(key)).world).toEqual(state.restored);expect(JSON.parse(localStorage.getItem(key)).editor).toBeUndefined();
});

test('storage failure keeps current trusted target in memory and reports no saved browser draft',async()=>{
  const original=world('Cloud world');state.record.world=original;store(original,metadata(original));await render();await click('Save world to account');const before=localStorage.getItem(key),set=localStorage.setItem.bind(localStorage);Object.defineProperty(localStorage,'setItem',{configurable:true,value:()=>{throw new DOMException('Full','QuotaExceededError');}});
  try{await field('World name','Full working world');expect(document.querySelector('.builder-heading .builder-caption').textContent).toContain('could not be saved');expect(status()).toContain('Browser storage could not be saved');await click('Save world to account');expect(state.saves.at(-1)).toMatchObject({id:'world-id',expectedRevision:4,world:{name:'Full working world'}});expect(status()).not.toContain('World saved');expect(localStorage.getItem(key)).toBe(before);}
  finally{Object.defineProperty(localStorage,'setItem',{configurable:true,value:set});}
});

test('new world clears account binding without altering the previous local map key',async()=>{
  const original=world('Cloud world');store(original,metadata(original));await render();await click('New world');const saved=JSON.parse(localStorage.getItem(key));expect(saved.editor).toBeUndefined();expect(saved.world.name).toBe('');expect(saved.world.mapKey).not.toBe(original.mapKey);expect(state.archive.accountWorldId).toBeNull();expect(document.querySelector('.builder-step-title').textContent).toBe('Rule foundation');
});

test('authenticated identity loading preserves the draft and blocks saving until the owner is known',async()=>{
  const draft=world();store(draft);state.identityLoading=true;await render();await click('Save world to account');expect(status()).toContain('Checking your account');expect(state.saves).toHaveLength(0);expect(confirm).not.toHaveBeenCalled();expect(state.archive.accountWorldId).toBeNull();
  state.identityLoading=false;await render();confirm.mockReturnValue(false);await click('Save world to account');expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Save a new copy'));expect(JSON.parse(localStorage.getItem(key)).world).toEqual(draft);
});
test('initial auth loading keeps a valid dirty binding until the same account identity resolves',async()=>{
  const baseline=world('Cloud world'),draft={...baseline,name:'Unsaved device edits'};state.record.world=baseline;store(draft,metadata(draft,baseline));const before=localStorage.getItem(key);
  state.authLoading=true;await render();expect(localStorage.getItem(key)).toBe(before);expect(state.archive.accountWorldId).toBeNull();
  state.authLoading=false;await render();expect(state.archive.accountWorldId).toBe('world-id');expect(JSON.parse(localStorage.getItem(key)).editor.baseRevision).toBe(3);
  await click('Save world to account');expect(confirm).not.toHaveBeenCalled();expect(state.saves[0]).toMatchObject({id:'world-id',expectedRevision:3,world:draft});
});

test('an import finishing after an account change cannot replace the current draft',async()=>{
  const draft=world();store(draft);await render();const file=deferred(),input=document.querySelector('.builder-import input');Object.defineProperty(input,'files',{configurable:true,value:[{size:1000,text:()=>file.promise}]});await act(async()=>input.dispatchEvent(new Event('change',{bubbles:true})));
  state.owner='other-owner';await render();await act(async()=>file.resolve(JSON.stringify(worldBackup(world('Late imported world')))));expect(confirm).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem(key)).world).toEqual(draft);expect(state.archive.disabled).toBe(false);
});

test('cancelling a JSON import preserves full world, stage and account binding',async()=>{
  const draft=world('Current linked world');state.record.world=draft;store(draft,metadata(draft));await render();const before=localStorage.getItem(key),input=document.querySelector('.builder-import input');confirm.mockReturnValue(false);Object.defineProperty(input,'files',{configurable:true,value:[{size:1000,text:async()=>JSON.stringify(worldBackup(world('Do not open this world')))}]});await act(async()=>input.dispatchEvent(new Event('change',{bubbles:true})));
  expect(localStorage.getItem(key)).toBe(before);expect(state.archive.accountWorldId).toBe('world-id');expect(document.querySelector('.builder-step-title').textContent).toBe('World & lore');expect(state.saves).toHaveLength(0);
});

test('v1 JSON backup retains private world content while excluding browser account authority',async()=>{
  const draft=world('Current linked world');store(draft,metadata(draft));await render();let output;vi.spyOn(URL,'createObjectURL').mockImplementation(blob=>{output=blob;return 'blob:world-backup';});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});await click('Download backup');const backup=JSON.parse(await output.text());
  expect(backup).toEqual(worldBackup(draft));expect(backup.world.secrets).toBe(draft.secrets);expect(backup.editor).toBeUndefined();expect(backup.accountId).toBeUndefined();
});

test('guided lore keeps starting prompts visible and preserves optional writing when collapsed and reloaded',async()=>{
  store(world());await render();
  expect(document.getElementById('world-name').closest('details')).toBeNull();
  for(const id of ['world-premise','world-tone','world-conflicts'])expect(document.getElementById(id).closest('.builder-start')).toBeTruthy();
  expect(document.querySelectorAll('.builder-lore-sections details')).toHaveLength(8);
  expect([...document.querySelectorAll('.builder-lore-sections details')].every(node=>!node.open)).toBe(true);
  await click('Expand optional sections');expect([...document.querySelectorAll('.builder-lore-sections details')].every(node=>node.open)).toBe(true);
  await field('History & timeline','The lighthouse fell in the third winter.');await field('Private GM lore','The keeper still lives below it.');
  await click('Collapse optional sections');const saved=JSON.parse(localStorage.getItem(key));
  expect(saved.world.history).toBe('The lighthouse fell in the third winter.');expect(saved.world.secrets).toBe('The keeper still lives below it.');
  expect([...document.querySelectorAll('.builder-lore-sections details')].every(node=>!node.open)).toBe(true);
  await act(()=>root.unmount());root=createRoot(document.getElementById('test-root'));await render();
  expect(document.getElementById('world-history').value).toBe(saved.world.history);expect(document.getElementById('world-secrets').value).toBe(saved.world.secrets);
  expect(document.querySelector('.builder-lore-heading').textContent).toContain('2 of 11 lore sections have writing');
});

test('review edit links reveal the requested optional section and focus its field',async()=>{
  store(world());await render();await click('05Review world');
  expect(document.activeElement.id).toBe('builder-step-heading');
  await click('Edit history & timeline');expect(document.querySelector('.builder-step-title').textContent).toBe('World & lore');
  expect(document.getElementById('world-history').closest('details').open).toBe(true);expect(document.activeElement.id).toBe('world-history');
  await click('05Review world');await click('Edit custom fields');expect(document.activeElement.id).toBe('custom-field-field');
});

test('incomplete rule and custom rows receive direct repair actions and remain intact until fixed',async()=>{
  const draft=world();draft.houseRules=[{id:'night-rule',name:'',category:'Travel',text:''}];draft.customFields=[{id:'idea',label:'',value:'Unfinished private idea'}];
  store(draft);await render();await click('Save world to account');
  expect(state.saves).toHaveLength(0);expect(document.querySelector('.builder-step-title').textContent).toBe('Review world');
  expect(status()).toContain('Review the fields below');expect(JSON.parse(localStorage.getItem(key)).world).toEqual(draft);
  await click('Custom field 1 needs a label.');expect(document.activeElement.id).toBe('custom-field-idea');await field('Field label','Later idea');
  await click('05Review world');await click('House rule 1 needs a name and description.');expect(document.activeElement.id).toBe('house-rule-night-rule-name');
  await field('Rule name','Night travel');await field('Rule description','Travel after dark costs one extra supply.');await click('Save world to account');
  expect(state.saves).toHaveLength(1);expect(state.saves[0].world.customFields[0]).toMatchObject({label:'Later idea',value:'Unfinished private idea'});
  expect(state.saves[0].world.houseRules[0]).toMatchObject({name:'Night travel',category:'Travel',text:'Travel after dark costs one extra supply.'});
});

test('custom foundations explain their name gate and next-step navigation focuses the heading',async()=>{
  store(newWorld());await render();await act(()=>document.querySelector('input[value="original"]').click());
  expect(document.querySelector('.builder-foundation-help').textContent).toBe('Name your rule set to open the next steps.');
  expect([...document.querySelectorAll('button')].find(button=>button.textContent==='Next: World & lore').disabled).toBe(true);
  await field('Rule set name','Cards of the wild');await click('Next: World & lore');
  expect(document.querySelector('.builder-step-title').textContent).toBe('World & lore');expect(document.activeElement.id).toBe('builder-step-heading');
});

test('final review distinguishes the browser draft from a saved account world and explains campaign linking',async()=>{
  const draft=world();store(draft,null,{step:4});await render();const finish=document.querySelector('.builder-finish');
  expect(finish.textContent).toContain('This world is a browser draft.');expect(finish.querySelector('a').getAttribute('href')).toBe('/campaigns?view=prepare');
  expect(finish.textContent).toContain('Link saved world revision');expect(finish.textContent).toContain('later world edits do not change the campaign automatically');
  await click('Save world to account');expect(document.querySelector('.builder-finish').textContent).toContain('This world is saved privately in your account.');
  expect(state.saves[0].world).toEqual(draft);
});
