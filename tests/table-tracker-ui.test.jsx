// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
import {CampaignTable} from '../campaigns.jsx';
import {CampaignTableTracker,TableTracker} from '../table-tracker.jsx';
import {createClock,createIds,emptyDocument,openEncounter,storageKey,updateEncounter,writeStored} from '../table-tracker.mjs';

function memory(){const values=new Map();return {getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value))};}
function random(){let n=0;return ()=>((n+=1)%997)/1000;}
const playerData={name:'The Lantern Coast',system:'savageWorlds',isGM:false,party:[],adventures:[{_id:'a',title:'The First Voyage'}],scenes:[],journals:[]};
let root;
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  document.body.innerHTML='<div id="test-root"></div>';
  root=createRoot(document.getElementById('test-root'));
  localStorage.setItem('savage-master-character-v1','CHARACTER SENTINEL');
});
afterEach(async()=>{await act(()=>root.unmount());expect(localStorage.getItem('savage-master-character-v1')).toBe('CHARACTER SENTINEL');vi.restoreAllMocks();vi.unstubAllGlobals();});
const button=text=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===text||node.getAttribute('aria-label')===text);
async function click(text){const node=button(text);expect(node,text).toBeTruthy();await act(async()=>node.click());}
async function type(name,value){const node=document.querySelector(`[name="${name}"]`);const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;await act(()=>{setter.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));});}
function render(props){return act(async()=>root.render(<TableTracker campaignId="campaign-1" characters={[{characterId:'character-ada',name:'Ada'}]} remote={{encounters:[]}} save={async encounter=>({accepted:true,reason:'stored',encounter:encounter.encounter})} storage={memory()} online {...props}/>));}

test('players do not receive the table tracker',()=>{
  const html=renderToStaticMarkup(<CampaignTable data={playerData} adventure="a" onOpenTracker={()=>{}}/>);
  expect(html).not.toContain('Open table tracker');
  expect(html).not.toContain('Table tracker');
  expect(html).not.toContain('Bennies');
  const gm=renderToStaticMarkup(<CampaignTable data={{...playerData,isGM:true}} adventure="a" onOpenTracker={()=>{}}/>);
  expect(gm).toContain('Open table tracker');
  expect(renderToStaticMarkup(<CampaignTableTracker isGM={false} campaignId="campaign-1"/>)).toBe('');
});

test('a Game Master sets turn order, bennies, wounds, fatigue, and conditions',async()=>{
  const save=vi.fn(async args=>({accepted:true,reason:'stored',encounter:args.encounter}));
  const storage=memory();
  await render({save,storage});
  await click('Start encounter');
  await type('creature','Wolf');
  await click('Add creature');
  await type('creature','Bandit');
  await click('Add creature');
  await click('Add bennie for Wolf');
  await click('Add wound for Wolf');
  await click('Add fatigue for Wolf');
  await click('Shaken');
  const custom=document.querySelector('input[name^="condition-"]');
  const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
  await act(()=>{setter.call(custom,'On fire');custom.dispatchEvent(new Event('input',{bubbles:true}));});
  await click('Add condition');
  await click('Next turn');
  await click('Next turn');
  await click('Next turn');
  expect(document.body.textContent).toContain('Round 2');
  expect(document.body.textContent).toContain('Acting: Wolf');
  const wolf=document.querySelector('.is-active');
  expect(wolf.textContent).toContain('Wolf');
  expect(wolf.textContent).toContain('Shaken');
  expect(wolf.textContent).toContain('On fire');
  expect(save).toHaveBeenCalled();
  const stored=JSON.parse(storage.getItem(storageKey('campaign-1')));
  const saved=stored.encounters[0].combatants.find(row=>row.name==='Wolf');
  expect(saved).toMatchObject({bennies:1,wounds:1,fatigue:1});
  expect(saved.conditions).toEqual(['Shaken','On fire']);
  expect(stored.encounters[0].round).toBe(2);
  const select=document.querySelector('[name="character"]');
  const selectSetter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;
  await act(()=>{selectSetter.call(select,'character-ada');select.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(document.body.textContent).toContain('Ada');
  expect(document.body.textContent).toContain('Player character');
  await act(async()=>{});
});

test('offline edits stay on the device and sync the latest snapshot when online',async()=>{
  const save=vi.fn(async args=>({accepted:true,reason:'stored',encounter:args.encounter}));
  const storage=memory();
  await render({save,storage,online:false});
  await click('Start encounter');
  await type('creature','Wolf');
  await click('Add creature');
  await click('Add bennie for Wolf');
  expect(save).not.toHaveBeenCalled();
  expect(document.querySelector('.table-tracker-status').textContent).toContain('You are offline');
  const pending=JSON.parse(storage.getItem(storageKey('campaign-1')));
  expect(Object.keys(pending.pending)).toEqual([pending.activeEncounterKey]);
  expect(pending.encounters[0].combatants[0]).toMatchObject({name:'Wolf',bennies:1});
  await render({save,storage,online:true,remote:{encounters:[]}});
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].encounter.combatants[0]).toMatchObject({name:'Wolf',bennies:1});
});

test('an archived campaign can still open another saved encounter',async()=>{
  const storage=memory();
  const now=createClock(()=>1_700_000_000_000),ids=createIds(random());
  let doc=openEncounter(emptyDocument('campaign-1'),'Gate',now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'addNamed',name:'Wolf'},now,ids);
  doc=openEncounter(doc,'Bridge',now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'addNamed',name:'Spider'},now,ids);
  writeStored(storage,doc);
  await render({storage,archived:true,remote:{encounters:doc.encounters},save:vi.fn(async args=>({accepted:true,reason:'stored',encounter:args.encounter}))});
  const select=document.querySelector('[name="encounter"]');
  const fieldset=document.querySelector('.table-tracker fieldset');
  expect(select.disabled).toBe(false);
  expect(fieldset.disabled).toBe(true);
  expect(fieldset.contains(select)).toBe(false);
  expect(fieldset.contains(document.querySelector('[name="creature"]'))).toBe(true);
  const gate=doc.encounters.find(row=>row.title==='Gate');
  const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;
  await act(()=>{setter.call(select,gate.encounterKey);select.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(document.body.textContent).toContain('Wolf');
  expect(document.body.textContent).not.toContain('Spider');
});

test('campaign sync failure keeps the tracker on this device',async()=>{
  vi.spyOn(console,'error').mockImplementation(()=>{});
  await act(async()=>root.render(<CampaignTableTracker isGM campaignId="campaign-1"/>));
  expect(document.body.textContent).toContain('Table tracker');
  expect(document.body.textContent).toContain('Campaign sync is unavailable');
  expect(document.body.textContent).not.toContain('Convex');
  await click('Start encounter');
  await type('creature','Wolf');
  await click('Add creature');
  expect(document.body.textContent).toContain('Wolf');
  expect(localStorage.getItem(storageKey('campaign-1'))).toContain('Wolf');
  localStorage.removeItem(storageKey('campaign-1'));
});

test('a newer campaign copy replaces the queued device copy',async()=>{
  const save=vi.fn(async args=>({accepted:true,reason:'stored',encounter:args.encounter}));
  const storage=memory();
  const now=createClock(()=>1_700_000_000_000),ids=createIds(random());
  let doc=openEncounter(emptyDocument('campaign-1'),'Gate',now,ids);
  doc=updateEncounter(doc,doc.activeEncounterKey,{type:'addNamed',name:'Wolf'},now,ids);
  writeStored(storage,doc);
  const remote={...doc.encounters[0],round:4,clientUpdatedAt:doc.encounters[0].clientUpdatedAt+50,combatants:[]};
  await render({save,storage,remote:{encounters:[remote]}});
  expect(document.body.textContent).toContain('Round 4');
  expect(document.body.textContent).not.toContain('Wolf');
  expect(save).not.toHaveBeenCalled();
});
