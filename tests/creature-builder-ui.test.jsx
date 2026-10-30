// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
import {newCreature,starterGroups,creatureDraftKey,creatureBackup,creatureAbility} from '../creature-model.mjs';
import {fingerprint} from '../character-editor.mjs';
vi.mock('../account.jsx',()=>({CharacterAccount:()=>null}));
import {CreatureBuilder,CreaturePreview} from '../creature-builder.jsx';
import {LinkedCreatures} from '../creature-links.jsx';
let root,props;
const valid=()=>({...newCreature(),name:'Lantern Moth',rules:{base:'savageWorlds',name:'',edition:'Adventure Edition',approach:'House rules',notes:'PRIVATE RULES'},groups:starterGroups('savageWorlds'),gmNotes:'PRIVATE GM LORE'});
const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
async function click(text){expect(button(text),text).toBeTruthy();await act(async()=>button(text).click());}
const input=label=>[...document.querySelectorAll('label')].find(l=>l.querySelector('span')?.textContent===label)?.querySelector('input,textarea');
async function fill(label,value){const node=input(label);expect(node,label).toBeTruthy();const setter=Object.getOwnPropertyDescriptor(node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;await act(()=>{setter.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));});}
function store(c,step=1,editor){localStorage.setItem(creatureDraftKey,JSON.stringify({version:1,kind:'savage-master-creature-draft',creature:c,step,...(editor?{editor}:{})}));}
const render=()=>act(async()=>root.render(<CreatureBuilder {...props}/>));
beforeEach(()=>{localStorage.clear();localStorage.setItem('savage-master-builder-world-v1','WORLD DRAFT SENTINEL');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('confirm',vi.fn(()=>true));vi.spyOn(navigator,'onLine','get').mockReturnValue(true);document.body.innerHTML='<div id="creature-test"></div>';root=createRoot(document.getElementById('creature-test'));props={};});
afterEach(async()=>{await act(()=>root.unmount());expect(localStorage.getItem('savage-master-builder-world-v1')).toBe('WORLD DRAFT SENTINEL');vi.restoreAllMocks();vi.unstubAllGlobals();});

test('rule choice comes first and custom rules require a name before opening later steps',async()=>{
  await render();expect(button('02Creature sheet')||[...document.querySelectorAll('.creature-steps button')][1]).toHaveProperty('disabled',true);
  const radio=[...document.querySelectorAll('.builder-rule-sets label')].find(l=>l.textContent.includes('My own rules')).querySelector('input');await act(()=>radio.click());expect([...document.querySelectorAll('.creature-steps button')][1].disabled).toBe(true);
  await fill('Creature rule set name','Songs of the Moon');expect([...document.querySelectorAll('.creature-steps button')][1].disabled).toBe(false);await act(()=>document.querySelectorAll('.creature-steps button')[1].click());await fill('Creature name','Lunar Moth');
  const saved=JSON.parse(localStorage.getItem(creatureDraftKey));expect(saved.creature.name).toBe('Lunar Moth');expect(saved.creature.rules.name).toBe('Songs of the Moon');expect(saved.creature.groups[0].fields[0].value).toBe('');
});
test('custom statistics and new rule choices preserve existing values across reload',async()=>{
  const c=valid();c.groups[0].fields[0].label='Astral form';c.groups[0].fields[0].value='Made of moonlight';store(c);await render();
  await fill('Astral form value','Made of songs');await act(()=>document.querySelectorAll('.creature-steps button')[0].click());const radio=[...document.querySelectorAll('.builder-rule-sets label')].find(l=>l.textContent.includes('Dungeons')).querySelector('input');await act(()=>radio.click());
  let saved=JSON.parse(localStorage.getItem(creatureDraftKey));expect(saved.creature.groups[0].fields[0]).toMatchObject({label:'Astral form',value:'Made of songs'});
  await act(()=>root.unmount());root=createRoot(document.getElementById('creature-test'));await render();expect(JSON.parse(localStorage.getItem(creatureDraftKey)).creature.groups[0].fields[0].value).toBe('Made of songs');
});
test('backup import discards account authority and account links while preserving creature notes',async()=>{
  const c=valid(),binding={version:1,id:'saved-id',ownerScope:'owner',baseRevision:4,baselineFingerprint:fingerprint(c),draftFingerprint:fingerprint(c)};store(c,1,binding);await render();
  const other=valid();other.name='Imported Light';other.links={worlds:['foreign-world'],campaigns:['foreign-campaign']};const file={size:1000,text:async()=>JSON.stringify({...creatureBackup(other),editor:binding,accountId:'saved-id'})};const target=document.querySelector('.builder-import input');Object.defineProperty(target,'files',{value:[file],configurable:true});await act(async()=>target.dispatchEvent(new Event('change',{bubbles:true})));
  const saved=JSON.parse(localStorage.getItem(creatureDraftKey));expect(saved.editor).toBeUndefined();expect(saved.creature).toMatchObject({name:'Imported Light',gmNotes:'PRIVATE GM LORE',links:{worlds:[],campaigns:[]}});
});
test('duplicate save clicks and late acknowledgments cannot rebind a different account',async()=>{
  const c=valid();store(c);let resolve;const pending=new Promise(yes=>resolve=yes),saves=[];
  props.cloud={authenticated:true,loading:false,ownerScope:'owner',creatures:[],options:{worlds:[],campaigns:[]},save:args=>{saves.push(args);return pending;},load:vi.fn()};await render();
  await act(()=>{button('Save creature to account').click();button('Save creature to account').click();});expect(saves).toHaveLength(1);
  props.cloud={...props.cloud,ownerScope:'other'};await render();await act(()=>resolve({id:'late-id',revision:1}));expect(JSON.parse(localStorage.getItem(creatureDraftKey)).editor).toBeUndefined();expect(JSON.parse(localStorage.getItem(creatureDraftKey)).creature.name).toBe(c.name);
});
test('account conflicts keep the full draft and original revision',async()=>{
  const c=valid(),binding={version:1,id:'saved-id',ownerScope:'owner',baseRevision:1,baselineFingerprint:fingerprint(c),draftFingerprint:fingerprint(c)};store(c,1,binding);
  const save=vi.fn();props.cloud={authenticated:true,loading:false,ownerScope:'owner',creatures:[],options:{worlds:[],campaigns:[]},save,load:async()=>({id:'saved-id',ownerScope:'owner',revision:2,creature:{...c,name:'Newer account copy'}})};await render();await fill('Creature name','Unsaved complete draft');await click('Save creature to account');
  expect(save).not.toHaveBeenCalled();expect(document.querySelector('.builder-status').textContent).toContain('account copy changed');expect(JSON.parse(localStorage.getItem(creatureDraftKey)).editor.baseRevision).toBe(1);expect(JSON.parse(localStorage.getItem(creatureDraftKey)).creature.name).toBe('Unsaved complete draft');await click('Keep this creature draft');expect(JSON.parse(localStorage.getItem(creatureDraftKey)).creature.name).toBe('Unsaved complete draft');
});
test('reference markup escapes custom content and excludes GM-only notes by default',()=>{
  const c=valid();c.groups[0].fields[0].value='<script>alert(1)</script>';c.abilities=[{...creatureAbility(),name:'<img src=x>',text:'A shining dust cloud.',gmNotes:'SECRET ABILITY NOTE'}];
  const html=renderToStaticMarkup(<CreaturePreview creature={c}/>);expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');expect(html).not.toContain('PRIVATE');expect(html).not.toContain('SECRET ABILITY NOTE');expect(renderToStaticMarkup(<CreaturePreview creature={c} includePrivate/>)).toContain('SECRET ABILITY NOTE');
  const links=renderToStaticMarkup(<LinkedCreatures worldId="world" rows={[{_id:'one',name:'Linked',worldIds:['world']},{_id:'two',name:'Not linked',worldIds:['other']}]}/>);expect(links).toContain('>Linked</a>');expect(links).not.toContain('Not linked');
});

test('account library saves and opens reusable creatures with optional links and separate copies',async()=>{
  const c=valid();store(c);const records=new Map(),saves=[];
  const cloud={authenticated:true,loading:false,ownerScope:'owner',creatures:[],options:{worlds:[{id:'world-one',name:'Moonwood'}],campaigns:[{id:'campaign-one',name:'Lantern Road'}]},load:async id=>records.get(id),save:async args=>{
    saves.push(args);const id=args.id||'creature-'+(records.size+1),revision=(records.get(id)?.revision||0)+1;records.set(id,{id,ownerScope:'owner',revision,creature:structuredClone(args.creature)});return {id,revision};
  }};props.cloud=cloud;await render();await act(()=>document.querySelectorAll('.creature-steps button')[3].click());
  for(const label of ['Moonwood','Lantern Road']){const check=[...document.querySelectorAll('label')].find(l=>l.textContent===label).querySelector('input');await act(()=>check.click());}
  await click('Save creature to account');expect(saves[0].creature.links).toEqual({worlds:['world-one'],campaigns:['campaign-one']});expect(JSON.parse(localStorage.getItem(creatureDraftKey)).editor.id).toBe('creature-1');
  cloud.creatures=[{_id:'creature-1',name:c.name,baseRules:'Savage Worlds',worldIds:['world-one'],campaignIds:['campaign-one']}];await render();await click('Duplicate as new');expect(JSON.parse(localStorage.getItem(creatureDraftKey)).editor).toBeUndefined();await click('Save creature to account');expect(saves[1].id).toBeUndefined();expect(records.size).toBe(2);
  await act(()=>document.querySelector('.builder-account').open=true);await click('Lantern MothSavage Worlds');const restored=JSON.parse(localStorage.getItem(creatureDraftKey));expect(restored.creature.name).toBe('Lantern Moth');expect(restored.editor.id).toBe('creature-1');expect(restored.creature.links.worlds).toEqual(['world-one']);
});
