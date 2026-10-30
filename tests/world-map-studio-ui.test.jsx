// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
import {newAtlas} from '../map-atlas.mjs';
const state=vi.hoisted(()=>({local:[],cloud:[],list:vi.fn(),save:vi.fn(),details:vi.fn(),remove:vi.fn(),finish:vi.fn(),mutations:[]}));
vi.mock('../map-files.mjs',async importOriginal=>({...await importOriginal(),listLocalMaps:(...args)=>state.list(...args),saveLocalMap:(...args)=>state.save(...args),updateLocalMapDetails:(...args)=>state.details(...args),removeLocalMap:(...args)=>state.remove(...args),validateMapFile:vi.fn(async()=>{})}));
vi.mock('../map-atlas-editor.jsx',()=>({MapAtlasEditor:({map})=><div data-atlas={map.atlas.id}/> }));
vi.mock('convex/react',async()=>{const {getFunctionName}=await import('convex/server');return {useQuery:()=>state.cloud,useAction:()=>args=>state.finish(args),useMutation:reference=>async args=>{
  const name=getFunctionName(reference);state.mutations.push({name,args});
  if(name==='worldMaps:uploadUrl')return {url:'https://upload.invalid',ticket:'ticket'};
  if(name==='worldMaps:updateDetails'){const map=state.cloud.find(row=>row._id===args.id);Object.assign(map,{name:args.name,category:args.category,caption:args.caption});}
}};});
import {LocalWorldMaps,AccountWorldMaps} from '../world-map-studio.jsx';
let root;
const row=()=>({id:'local-map',worldKey:'world',name:'Coast',category:'Region',caption:'Original private notes',filename:'coast.png',size:16,type:'image/png',blob:new Blob(['original bytes'],{type:'image/png'}),atlas:newAtlas('stable-atlas')});
beforeEach(()=>{
  state.local=[row()];state.cloud=[];state.mutations=[];state.list.mockReset().mockImplementation(async()=>state.local);state.details.mockReset().mockImplementation(async(key,id,details)=>{Object.assign(state.local.find(map=>map.id===id),details);return details;});state.remove.mockReset().mockImplementation(async id=>{state.local=state.local.filter(map=>map.id!==id);});state.finish.mockReset().mockResolvedValue('account-map');
  state.save.mockReset().mockImplementation(async(worldKey,file,details)=>{state.local.push({...row(),id:'new-map',worldKey,blob:file,...details,atlas:newAtlas('new-atlas')});return 'new-map';});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({storageId:'uploaded-file'})})));vi.stubGlobal('confirm',vi.fn(()=>true));vi.spyOn(URL,'createObjectURL').mockImplementation(()=> 'blob:map');vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
  document.body.innerHTML='<div id="maps-test"></div>';root=createRoot(document.getElementById('maps-test'));
});
afterEach(async()=>{await act(()=>root.unmount());vi.restoreAllMocks();vi.unstubAllGlobals();});
const render=element=>act(async()=>root.render(element));
const button=text=>[...document.querySelectorAll('button')].find(node=>node.textContent===text);
const click=text=>act(async()=>button(text).click());
async function change(label,value){const field=[...document.querySelectorAll('label')].find(node=>node.firstChild?.textContent===label),input=field?.querySelector('input,textarea');expect(input,label).toBeTruthy();const proto=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;await act(()=>{Object.getOwnPropertyDescriptor(proto,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});}
const submit=()=>act(async()=>document.querySelector('.map-details-dialog form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));

test('local map details save without changing original bytes or atlas, and cancel writes nothing',async()=>{
  const blob=state.local[0].blob,atlas=structuredClone(state.local[0].atlas);await render(<LocalWorldMaps worldKey="world" world={{}}/>);await click('Edit map details');await change('Map name','Renamed coast');await change('Map category','Continent');await change('Private map notes','Hidden lighthouse');await submit();
  expect(state.details).toHaveBeenCalledWith('world','local-map',{name:'Renamed coast',category:'Continent',caption:'Hidden lighthouse'});expect(state.local[0].blob).toBe(blob);expect(state.local[0].atlas).toEqual(atlas);expect(document.body.textContent).toContain('Map details saved.');expect(document.querySelector('.map-details-dialog form')).toBeNull();
  await click('Edit map details');await change('Map name','Discarded');await click('Cancel map details');expect(state.details).toHaveBeenCalledTimes(1);expect(state.local[0].name).toBe('Renamed coast');
});

test('failed detail save keeps every edit and retry succeeds',async()=>{
  state.details.mockRejectedValueOnce(new Error('Storage unavailable'));
  await render(<LocalWorldMaps worldKey="world" world={{}}/>);await click('Edit map details');await change('Map name','Retry coast');await change('Private map notes','Keep all notes');await submit();
  expect(document.querySelector('.map-details-dialog input').value).toBe('Retry coast');expect(document.querySelector('.map-details-dialog textarea').value).toBe('Keep all notes');expect(button('Save map details').disabled).toBe(false);expect(state.local[0].name).toBe('Coast');
  await submit();expect(state.local[0].name).toBe('Retry coast');expect(document.querySelector('.map-details-dialog form')).toBeNull();
});

test.each([null,'Storage is temporarily unavailable'])('unexpected rejection %s keeps the selected file and all map upload details retryable',async failure=>{
  state.local=[];state.save.mockRejectedValueOnce(failure);
  await render(<LocalWorldMaps worldKey="world" world={{}}/>);
  const file=new File(['synthetic PNG fixture'],'synthetic.png',{type:'image/png'}),input=document.querySelector('.map-upload-form input[type=file]');
  Object.defineProperty(input,'files',{configurable:true,value:[file]});await act(()=>input.dispatchEvent(new Event('change',{bubbles:true})));
  await change('Map name (optional)','My retry map');await change('Map category (optional)','Synthetic region');await change('Map notes (optional)','Keep these private notes');
  const upload=()=>act(async()=>document.querySelector('.map-studio>.map-upload-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  await upload();
  expect(button('Upload map').disabled).toBe(false);expect(input.files[0]).toBe(file);expect(state.local).toHaveLength(0);
  expect(document.body.textContent).toContain(failure||'Could not store this map. Keep the original file and try again.');
  expect(document.querySelector('input[placeholder="Defaults to the filename"]').value).toBe('My retry map');expect(document.querySelector('input[list="map-categories"]').value).toBe('Synthetic region');expect(document.querySelector('.map-upload-form textarea').value).toBe('Keep these private notes');
  await upload();expect(state.save).toHaveBeenLastCalledWith('world',file,{name:'My retry map',category:'Synthetic region',caption:'Keep these private notes'});expect(state.local).toHaveLength(1);expect(document.body.textContent).toContain('Map saved in this browser.');expect(document.querySelector('input[placeholder="Defaults to the filename"]').value).toBe('');
});

test('null map detail rejection shows recovery text inside the dialog and preserves the draft',async()=>{
  state.details.mockRejectedValueOnce(null);await render(<LocalWorldMaps worldKey="world" world={{}}/>);await click('Edit map details');await change('Map name','Preserved map name');await change('Private map notes','Preserved private notes');await submit();
  expect(document.querySelector('.map-details-dialog [role=status]').textContent).toContain('Could not store this map.');expect(document.querySelector('.map-details-dialog input').value).toBe('Preserved map name');expect(document.querySelector('.map-details-dialog textarea').value).toBe('Preserved private notes');expect(button('Save map details').disabled).toBe(false);
  await submit();expect(state.local[0].name).toBe('Preserved map name');expect(document.querySelector('.map-details-dialog')).toBeNull();
});

test('account map detail edits send only the targeted editable metadata',async()=>{
  const map={...row(),_id:'account-map',url:'https://map.invalid'};delete map.id;state.local=[];state.cloud=[map];const atlas=structuredClone(map.atlas);
  await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);await click('Edit map details');await change('Map name','Account coast');await change('Private map notes','Private account notes');await submit();
  expect(state.mutations).toEqual([{name:'worldMaps:updateDetails',args:{id:'account-map',name:'Account coast',category:'Region',caption:'Private account notes'}}]);expect(map.atlas).toEqual(atlas);expect(button('Save map details')).toBeUndefined();
});

test('map loading and unavailable storage do not claim an empty atlas',async()=>{
  let resolve;state.list.mockImplementationOnce(()=>new Promise(yes=>resolve=yes));await render(<LocalWorldMaps worldKey="world" world={{}}/>);expect(document.body.textContent).toContain('Loading browser maps');expect(document.body.textContent).not.toContain('Your atlas starts here');
  await act(async()=>resolve([]));expect(document.body.textContent).toContain('Your atlas starts here');
  state.list.mockRejectedValueOnce(new Error('Unavailable'));await render(<LocalWorldMaps key="different" worldKey="different" world={{}}/>);expect(document.body.textContent).toContain('Browser map storage is unavailable');expect(document.body.textContent).not.toContain('Your atlas starts here');
});

test('account moves delete only after acknowledgment and cleanup retry does not upload twice',async()=>{
  let acknowledge;state.finish.mockImplementation(()=>new Promise(resolve=>acknowledge=resolve));state.remove.mockRejectedValueOnce(new Error('Blocked storage'));
  await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);await click('Save map to account');expect(state.remove).not.toHaveBeenCalled();expect(state.local).toHaveLength(1);
  await act(async()=>acknowledge('account-map'));expect(document.body.textContent).toContain('The account copy was saved.');expect(button('Finish account move')).toBeDefined();expect(state.local).toHaveLength(1);
  await click('Finish account move');expect(state.finish).toHaveBeenCalledTimes(1);expect(fetch).toHaveBeenCalledTimes(1);expect(state.local).toHaveLength(0);expect(document.body.textContent).toContain('Map moved to your account world.');
});

test('missing account acknowledgment retains browser map and editing controls stay absent in review',async()=>{
  state.finish.mockResolvedValue(undefined);await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);await click('Save map to account');expect(state.remove).not.toHaveBeenCalled();expect(state.local).toHaveLength(1);expect(document.body.textContent).toContain('Could not confirm the account copy');
  await render(<LocalWorldMaps worldKey="world" world={{}} readOnly/>);expect(button('Edit map details')).toBeUndefined();expect(button('Delete map')).toBeUndefined();expect(document.querySelector('.map-upload-form')).toBeNull();
});

test('a browser-copy change while account upload is pending prevents deletion',async()=>{
  let acknowledge;state.finish.mockImplementation(()=>new Promise(resolve=>acknowledge=resolve));
  await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);await click('Save map to account');state.local[0].caption='New writing from another tab';
  await act(async()=>acknowledge('account-map'));expect(state.remove).not.toHaveBeenCalled();expect(state.local[0].caption).toBe('New writing from another tab');expect(document.body.textContent).toContain('Your browser copy changed and has been kept.');
});

test('a known account copy does not start another upload or silently delete the browser copy',async()=>{
  state.cloud=[{...row(),_id:'existing-account-map',url:'https://map.invalid'}];
  await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);await click('Save map to account');expect(state.finish).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();expect(state.remove).not.toHaveBeenCalled();expect(document.body.textContent).toContain('Compare it with the browser copy');
});

test('cancelling Escape keeps unsaved map metadata and makes no storage request',async()=>{
  await render(<LocalWorldMaps worldKey="world" world={{}}/>);await click('Edit map details');await change('Private map notes','Keep this unsaved note');confirm.mockReturnValue(false);
  await act(()=>document.querySelector('.map-details-dialog').dispatchEvent(new Event('cancel',{cancelable:true})));
  expect(confirm).toHaveBeenCalledWith('Discard unsaved map detail changes?');expect(document.querySelector('.map-details-dialog textarea').value).toBe('Keep this unsaved note');expect(state.details).not.toHaveBeenCalled();expect(document.querySelector('.map-details-dialog')).not.toBeNull();
});


test('account map removal keeps the open detail draft and Cancel reachable without recreating it',async()=>{
  const map={...row(),_id:'account-map',url:'https://map.invalid'};delete map.id;state.local=[];state.cloud=[map];
  await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);await click('Edit map details');await change('Map name','Keep my renamed coast');await change('Map category','Keep my category');await change('Private map notes','Keep every private detail');
  state.cloud=[];await render(<AccountWorldMaps worldId="account-world" worldKey="world" world={{}}/>);
  expect(document.querySelector('.map-details-dialog')).not.toBeNull();expect(document.querySelector('.map-details-dialog input').value).toBe('Keep my renamed coast');expect(document.querySelectorAll('.map-details-dialog input')[1].value).toBe('Keep my category');expect(document.querySelector('.map-details-dialog textarea').value).toBe('Keep every private detail');expect(document.body.textContent).toContain('This map is no longer available in the library.');expect(button('Save map details').disabled).toBe(true);expect(button('Cancel map details').disabled).toBe(false);
  await submit();expect(state.mutations).toEqual([]);expect(state.details).not.toHaveBeenCalled();expect(state.finish).not.toHaveBeenCalled();expect(state.remove).not.toHaveBeenCalled();
  await click('Cancel map details');expect(document.querySelector('.map-details-dialog')).toBeNull();expect(state.mutations).toEqual([]);
});
