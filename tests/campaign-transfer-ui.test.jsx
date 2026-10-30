// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
const state=vi.hoisted(()=>({queries:[],client:{query:vi.fn(),mutation:vi.fn(),action:vi.fn()},linked:null,read:vi.fn(),export:vi.fn(),restoreLocal:vi.fn(),restoreAccount:vi.fn(),archive:vi.fn(),maps:vi.fn()}));
vi.mock('convex/react',async()=>{const {getFunctionName}=await import('convex/server');return {useConvex:()=>state.client,useQuery:(reference,args)=>{const name=getFunctionName(reference);state.queries.push({name,args});if(args==='skip')return undefined;return name==='campaignBuilder:load'?state.linked:[];}};});
vi.mock('../campaign-package.mjs',()=>({readCampaignArchive:(...args)=>state.read(...args)}));
vi.mock('../campaign-transfer.mjs',()=>({archiveWorld:(...args)=>state.archive(...args),exportAccountCampaign:(...args)=>state.export(...args),restoreBrowserWorld:(...args)=>state.restoreLocal(...args),restoreAccountCampaign:(...args)=>state.restoreAccount(...args),transferMessage:error=>error.message,checkTransfer:signal=>{if(signal?.aborted)throw new DOMException('Canceled','AbortError');}}));
vi.mock('../map-files.mjs',()=>({listLocalMaps:(...args)=>state.maps(...args),mapArchiveState:rows=>JSON.stringify(rows)}));
import {WorldArchiveTools,CampaignTransfer,ArchivePreview} from '../campaign-transfer.jsx';
import {CampaignWorldReference} from '../campaign-world-reference.jsx';
import {newWorld,worldSections} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
const world={mapKey:'world',name:'The Lantern Coast'},doc={name:'Archive coast',world,maps:[],adventures:[],scenes:[],records:[],sessions:[],characters:[]};
let root,container,anchor,createUrl,revokeUrl,confirmOriginal;
beforeEach(()=>{
  document.body.innerHTML='<div id="transfer-test"></div>';container=document.getElementById('transfer-test');root=createRoot(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);state.queries=[];state.linked={ownerScope:'owner',revision:1,world:null};
  state.client.query.mockReset();state.client.mutation.mockReset();state.read.mockReset();state.export.mockReset();state.restoreLocal.mockReset();state.restoreAccount.mockReset();state.archive.mockReset();state.maps.mockReset();state.maps.mockResolvedValue([]);
  state.read.mockResolvedValue({document:structuredClone(doc),assets:new Map(),manifest:{}});
  createUrl=URL.createObjectURL;revokeUrl=URL.revokeObjectURL;confirmOriginal=window.confirm;URL.createObjectURL=vi.fn(()=> 'blob:private-archive');URL.revokeObjectURL=vi.fn();anchor=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});window.confirm=vi.fn(()=>false);
});
afterEach(async()=>{await act(()=>root.unmount());anchor.mockRestore();vi.restoreAllMocks();URL.createObjectURL=createUrl;URL.revokeObjectURL=revokeUrl;window.confirm=confirmOriginal;vi.unstubAllGlobals();});
const render=element=>act(()=>root.render(element));
const button=text=>[...container.querySelectorAll('button')].find(b=>b.textContent===text);
async function chooseZip(){const input=container.querySelector('input[type=file]');Object.defineProperty(input,'files',{configurable:true,value:[new File(['zip'],'campaign.zip',{type:'application/zip'})]});await act(()=>input.dispatchEvent(new Event('change',{bubbles:true})));}
test('non-owner campaign view does not query private world metadata or expose private export controls',async()=>{
  await render(<CampaignTransfer data={{campaignId:'joined',isOwner:false,isGM:true}}/>);
  expect(state.queries.every(q=>q.args==='skip')).toBe(true);expect(button('Download private campaign ZIP')).toBeUndefined();expect(container.textContent).toContain('campaign owner');
});
test('inspecting and closing an archive performs no account mutation or character-editor action',async()=>{
  await render(<CampaignTransfer data={{campaignId:'owned',isOwner:true,system:'savageWorlds'}}/>);await chooseZip();
  expect(container.textContent).toContain('Archive coast');expect(button('Restore as a new account campaign')).toBeDefined();expect(state.client.mutation).not.toHaveBeenCalled();expect(state.restoreAccount).not.toHaveBeenCalled();
  await act(()=>button('Close archive preview').click());expect(container.textContent).not.toContain('Archive coast');
});
test('canceling world replacement keeps the archive preview and leaves the current world/maps untouched',async()=>{
  const onRestore=vi.fn();await render(<WorldArchiveTools world={world} onRestore={onRestore}/>);await chooseZip();
  await act(()=>button('Open a new browser world copy').click());expect(window.confirm).toHaveBeenCalled();expect(state.restoreLocal).not.toHaveBeenCalled();expect(onRestore).not.toHaveBeenCalled();expect(container.textContent).toContain('Archive coast');
});
test('a world storage failure does not claim that the restored copy was saved',async()=>{
  window.confirm.mockReturnValue(true);state.restoreLocal.mockResolvedValue({...world,mapKey:'new'});
  await render(<WorldArchiveTools world={world} onRestore={()=>false}/>);await chooseZip();await act(()=>button('Open a new browser world copy').click());
  expect(container.textContent).toContain('could not be saved on this device');expect(container.textContent).toContain('Archive coast');
});
test('double-click export has one operation and only matching own sources can be selected',async()=>{
  let complete;state.export.mockImplementation(()=>new Promise(resolve=>complete=resolve));
  await render(<CampaignTransfer data={{campaignId:'owned',isOwner:true,system:'savageWorlds'}} characters={[{_id:'own',name:'Owned hero',setting:'deadlands'},{_id:'other-game',name:'Other game',setting:'dnd5e'}]}/>);
  expect(container.textContent).toContain('Owned hero');expect(container.textContent).not.toContain('Other game');
  await act(()=>{button('Download private campaign ZIP').click();button('Download private campaign ZIP').click();});expect(state.export).toHaveBeenCalledTimes(1);
  await act(async()=>complete({blob:new Blob(['archive']),document:doc}));expect(anchor).toHaveBeenCalledTimes(1);
});
test('switching campaign cancels pending export and ignores its late download acknowledgment',async()=>{
  let complete;state.export.mockImplementation(()=>new Promise(resolve=>complete=resolve));
  await render(<CampaignTransfer data={{campaignId:'first',isOwner:true,system:'savageWorlds'}}/>);await act(()=>button('Download private campaign ZIP').click());
  const signal=state.export.mock.calls[0][2].signal;await render(<CampaignTransfer data={{campaignId:'second',isOwner:true,system:'savageWorlds'}}/>);expect(signal.aborted).toBe(true);
  await act(async()=>complete({blob:new Blob(['private old campaign']),document:doc}));expect(anchor).not.toHaveBeenCalled();
});
test('archive preview escapes titles and never renders full character source contents',async()=>{
  await render(<ArchivePreview archive={{document:{...doc,name:'<script>title</script>',characters:[{snapshot:{character:{notes:'PRIVATE_CHARACTER_SOURCE'}}}]}}}/>);
  expect(container.querySelector('script')).toBeNull();expect(container.textContent).not.toContain('PRIVATE_CHARACTER_SOURCE');expect(container.textContent).toContain('Character source files stay in this ZIP');
});

function pinnedFixture(){
  const pinned=newWorld();pinned.name='Pinned world <script>unsafe()</script>';pinned.rules={base:'original',name:'PINNED_RULE_NAME',edition:'PINNED_EDITION',approach:'PINNED_APPROACH',notes:'PINNED_RULE_NOTES\nSecond line'};
  for(const [key] of worldSections)pinned[key]='PINNED_LORE_'+key;
  for(const key of Object.keys(pinned.playStyle))pinned.playStyle[key]='PINNED_PLAY_'+key;
  pinned.houseRules=[{id:'house',name:'PINNED_HOUSE_NAME',category:'PINNED_HOUSE_CATEGORY',text:'PINNED_HOUSE_TEXT'}];pinned.customFields=[{id:'custom',label:'PINNED_CUSTOM_LABEL',value:'PINNED_CUSTOM_VALUE'}];
  const atlas=newAtlas('pinned-a');atlas.layers.find(row=>row.id==='secrets').visible=false;atlas.publicTitle='PINNED_PUBLIC_TITLE';atlas.markers=[{id:'private-pin',name:'HIDDEN_PRIVATE_PIN',type:'Landmark',x:.2,y:.3,layerId:'secrets',public:false,notes:'PINNED_LOCATION_NOTES',gmNotes:'PINNED_HIDDEN_GM_NOTES',targetMapId:'pinned-b',worldField:'section:premise'},{id:'public-pin',name:'VISIBLE_PIN',type:'Town',x:.6,y:.6,layerId:'places',public:true,notes:'VISIBLE_LOCATION_NOTES',gmNotes:'VISIBLE_PRIVATE_NOTES',targetMapId:'pinned-b',worldField:'custom:custom'}];atlas.routes=[{id:'route',name:'PINNED_HIDDEN_ROUTE',kind:'travel',layerId:'secrets',public:false,points:[{x:.2,y:.3},{x:.6,y:.6}],factor:2,override:'PINNED_TRAVEL_OVERRIDE'}];
  atlas.layers.push({id:'empty-custom',name:'PINNED_EMPTY_PRIVATE_LAYER',color:'#123456',public:false,visible:false});const child=newAtlas('pinned-b');child.parentMapId='pinned-a';
  return {campaignId:'campaign-a',ownerScope:'owner',isOwner:true,worldRevision:4,world:pinned,maps:[{id:'pinned-a',name:'Pinned coast',category:'World',caption:'PINNED_CAPTION\nPrivate second line',url:'https://example.invalid/a.png',atlas},{id:'pinned-b',name:'Pinned harbor',category:'Town',caption:'PINNED_CHILD_CAPTION',url:'https://example.invalid/b.png',atlas:child}]};
}
test('owner linked reference renders every pinned text field and hidden atlas note with escaped text, without source or storage writes',async()=>{
  const fixture=pinnedFixture(),original=structuredClone(fixture);state.linked={...fixture,revision:2};
  await render(<CampaignTransfer data={{campaignId:fixture.campaignId,isOwner:true,system:'savageWorlds'}}/>);
  const view=container.querySelector('.campaign-world-reference');expect(view).not.toBeNull();
  for(const [key] of worldSections)expect(view.textContent).toContain('PINNED_LORE_'+key);
  for(const key of Object.keys(fixture.world.playStyle))expect(view.textContent).toContain('PINNED_PLAY_'+key);
  for(const value of ['PINNED_RULE_NAME','PINNED_EDITION','PINNED_APPROACH','PINNED_RULE_NOTES','PINNED_HOUSE_NAME','PINNED_HOUSE_CATEGORY','PINNED_HOUSE_TEXT','PINNED_CUSTOM_LABEL','PINNED_CUSTOM_VALUE','PINNED_CAPTION','PINNED_CHILD_CAPTION','HIDDEN_PRIVATE_PIN','PINNED_LOCATION_NOTES','PINNED_HIDDEN_GM_NOTES','PINNED_HIDDEN_ROUTE','PINNED_TRAVEL_OVERRIDE','PINNED_PUBLIC_TITLE'])expect(view.textContent).toContain(value);
  expect(view.textContent).toContain('PINNED_EMPTY_PRIVATE_LAYER · Hidden · Private GM layer');expect(view.textContent).toContain('Hidden on map');expect(view.querySelector('script')).toBeNull();expect(view.textContent).toContain('<script>unsafe()</script>');expect(state.client.query).not.toHaveBeenCalled();expect(state.client.mutation).not.toHaveBeenCalled();expect(state.maps).not.toHaveBeenCalled();expect(fixture).toEqual(original);
});
test('non-owner and co-GM views never expose linked private lore or media even if stale query data is present',async()=>{
  state.linked=pinnedFixture();await render(<CampaignTransfer data={{campaignId:'campaign-a',isOwner:false,isGM:true}}/>);
  expect(container.querySelector('.campaign-world-reference')).toBeNull();expect(container.querySelector('img')).toBeNull();expect(container.textContent).not.toContain('PINNED_');expect(state.queries.every(row=>row.args==='skip')).toBe(true);
  await render(<CampaignWorldReference {...pinnedFixture()} isOwner={false}/>);expect(container.textContent).toBe('');
});
test('pinned atlas opens read-only, navigates its copied maps, and preserves player-preview filtering without saving',async()=>{
  const fixture=pinnedFixture();await render(<CampaignWorldReference {...fixture}/>);await act(()=>button('Open pinned map Pinned coast').click());
  let dialog=container.querySelector('dialog');expect(dialog?.open).toBe(true);expect(dialog.textContent).toContain('Pinned coast');expect(button('Save annotations')).toBeUndefined();expect(button('Add location at center')).toBeUndefined();expect(dialog.textContent).not.toContain('Editing tool');expect(dialog.querySelector('input[type=file]')).toBeNull();expect(dialog.querySelector('input').matches(':disabled')).toBe(true);
  await act(()=>[...dialog.querySelectorAll('.atlas-list-item')].find(row=>row.textContent.includes('VISIBLE_PIN')).click());
  expect([...dialog.querySelectorAll('textarea')].some(row=>row.value==='VISIBLE_PRIVATE_NOTES')).toBe(true);
  const select=dialog.querySelector('.atlas-toolbar select');await act(()=>{select.value='player';select.dispatchEvent(new Event('change',{bubbles:true}));});expect(dialog.textContent).not.toContain('Private GM location notes');expect([...dialog.querySelectorAll('textarea')].some(row=>row.value==='VISIBLE_PRIVATE_NOTES')).toBe(false);
  await act(()=>{select.value='gm';select.dispatchEvent(new Event('change',{bubbles:true}));});await act(()=>button('Open connected map').click());dialog=container.querySelector('dialog');expect(dialog.textContent).toContain('Pinned harbor');await act(()=>button('Open parent map').click());expect(container.querySelector('dialog').textContent).toContain('Pinned coast');await act(()=>button('Close map').click());expect(container.querySelector('dialog')).toBeNull();expect(state.client.mutation).not.toHaveBeenCalled();expect(state.maps).not.toHaveBeenCalled();
});
test('campaign, owner, or pinned-content changes close stale atlas previews while unrelated campaign revisions do not replace pinned lore',async()=>{
  const fixture=pinnedFixture();await render(<CampaignWorldReference {...fixture}/>);await act(()=>button('Open pinned map Pinned coast').click());
  await render(<CampaignWorldReference {...fixture} campaignId="campaign-b"/>);expect(container.querySelector('dialog')).toBeNull();
  await act(()=>button('Open pinned map Pinned coast').click());await render(<CampaignWorldReference {...fixture} campaignId="campaign-b" ownerScope="another-owner"/>);expect(container.querySelector('dialog')).toBeNull();
  await act(()=>button('Open pinned map Pinned coast').click());const changed={...fixture,ownerScope:'another-owner',campaignId:'campaign-b',world:{...fixture.world,premise:'NEW_PINNED_SNAPSHOT'}};await render(<CampaignWorldReference {...changed}/>);expect(container.querySelector('dialog')).toBeNull();expect(container.textContent).toContain('NEW_PINNED_SNAPSHOT');expect(container.textContent).not.toContain('PINNED_LORE_premise');
  await act(()=>button('Open pinned map Pinned coast').click());await render(<CampaignWorldReference {...changed} maps={changed.maps.map(row=>({...row,url:row.url+'?rotated'}))}/>);expect(container.querySelector('dialog')).not.toBeNull();expect(container.textContent).toContain('NEW_PINNED_SNAPSHOT');
  await render(<CampaignWorldReference {...changed} maps={changed.maps.map((row,index)=>index===0?{...row,caption:'RELINKED_MAP_CAPTION'}:row)}/>);expect(container.querySelector('dialog')).toBeNull();expect(container.textContent).toContain('RELINKED_MAP_CAPTION');
});
test('missing, legacy, or failed pinned media keep captions and complete atlas notes accessible without broken previews or writes',async()=>{
  const fixture=pinnedFixture();const legacy={...fixture.maps[1]};delete legacy.url;await render(<CampaignWorldReference {...fixture} maps={[{...fixture.maps[0],url:null},legacy]}/>);
  expect(container.textContent).toContain('Original image is unavailable');expect(container.textContent).toContain('service version');expect(container.textContent).toContain('PINNED_HIDDEN_GM_NOTES');expect(container.querySelector('img')).toBeNull();expect([...container.querySelectorAll('button')].every(row=>row.disabled)).toBe(true);
  await render(<CampaignWorldReference {...fixture}/>);await act(()=>button('Open pinned map Pinned coast').click());await act(()=>container.querySelector('dialog .atlas-source').dispatchEvent(new Event('error')));expect(container.querySelector('dialog')).toBeNull();expect(container.textContent).toContain('image could not be loaded');expect(container.textContent).toContain('PINNED_CAPTION');expect(container.textContent).toContain('PINNED_HIDDEN_GM_NOTES');expect(state.client.mutation).not.toHaveBeenCalled();
});
