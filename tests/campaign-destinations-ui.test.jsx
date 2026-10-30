// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';

const state=vi.hoisted(()=>({fail:false,inputs:[]}));
vi.mock('../campaign-destinations.mjs',async importOriginal=>{
  const original=await importOriginal();
  return {...original,destinationGuide:(id,options)=>{state.inputs.push({id,options});if(state.fail)throw Error('Synthetic guide failure');return original.destinationGuide(id,options);}};
});
import {CampaignDestinations} from '../campaign-destinations.jsx';

let root,props;
beforeEach(()=>{
  state.fail=false;state.inputs=[];vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);document.body.innerHTML='<div id="test-root"></div>';root=createRoot(document.getElementById('test-root'));props={name:'River campaign',rules:{base:'savageWorlds',name:'Savage Worlds',edition:'Adventure Edition',setting:'Original setting'}};
  localStorage.setItem('savage-master-character-v1','CHARACTER SENTINEL');
});
afterEach(async()=>{await act(()=>root.unmount());expect(localStorage.getItem('savage-master-character-v1')).toBe('CHARACTER SENTINEL');vi.restoreAllMocks();vi.unstubAllGlobals();});
async function render(next={}){props={...props,...next};await act(()=>root.render(<CampaignDestinations {...props}/>));}
async function select(id){const node=document.querySelector('select'),setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;await act(()=>{setter.call(node,id);node.dispatchEvent(new Event('change',{bubbles:true}));});}
async function click(text){const button=[...document.querySelectorAll('button')].find(node=>node.textContent===text);expect(button,text).toBeTruthy();await act(()=>button.click());}
function captureDownload(){let blob,filename;vi.spyOn(URL,'createObjectURL').mockImplementation(value=>{blob=value;return 'blob:destination-guide';});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(){filename=this.download;});return {blob:()=>blob,filename:()=>filename};}

test('selecting a destination shows concrete manual setup instructions and official help',async()=>{
  await render();expect(document.querySelector('summary').textContent).toBe('Take your campaign to a VTT');expect(document.querySelectorAll('select option')).toHaveLength(11);await select('roll20');expect(document.querySelector('h3').textContent).toContain('Roll20');expect(document.querySelector('h3').textContent).toContain('readable/manual setup');expect(document.querySelector('ol li')).toBeTruthy();expect([...document.querySelectorAll('h4')].map(node=>node.textContent)).toEqual(expect.arrayContaining(['Files to use','Setup steps','Limits to review','Official help']));
  for(const link of document.querySelectorAll('a')){expect(link.href.startsWith('https://')).toBe(true);expect(link.rel).toBe('noopener noreferrer');expect(link.target).toBe('_blank');}
});

test('Markdown download contains only generated instructions and allowlisted campaign name/rules',async()=>{
  await render({records:[{body:'SECRET RECORD SOURCE'}],party:[{name:'SECRET PLAYER'}],characters:[{notes:'SECRET CHARACTER'}],rules:{...props.rules,notes:'SECRET RULE NOTES',secrets:'SECRET WORLD LORE',ownerId:'SECRET ACCOUNT'}});await select('foundry');const output=captureDownload();await click('Download setup guide Markdown');const markdown=await output.blob().text();expect(output.blob().type).toContain('text/markdown');expect(output.filename()).toMatch(/-foundry-setup\.md$/);expect(markdown).toContain('River campaign');expect(markdown).toContain('Adventure Edition');expect(markdown).not.toContain('SECRET');expect(document.querySelector('[role="status"]').textContent).toContain('instructions and campaign name/rules only');expect(state.inputs.at(-1).options).toEqual({name:'River campaign',rules:{base:'savageWorlds',name:'Savage Worlds',edition:'Adventure Edition',setting:'Original setting'}});
});

test('guide generation errors can recover without touching campaign or character source',async()=>{
  state.fail=true;await render();expect(document.querySelector('[role="alert"]').textContent).toContain('Could not prepare');expect(document.querySelector('h3')).toBeNull();state.fail=false;await click('Try preparing guide again');expect(document.querySelector('[role="alert"]')).toBeNull();expect(document.querySelector('h3').textContent).toContain('readable/manual setup');
});

test('download errors leave instructions available for a successful retry',async()=>{
  await render();vi.spyOn(URL,'createObjectURL').mockImplementationOnce(()=>{throw Error('Download blocked');}).mockReturnValue('blob:retry');vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});await click('Download setup guide Markdown');expect(document.querySelector('[role="status"]').textContent).toContain('Could not download');expect(document.querySelector('ol li')).toBeTruthy();await click('Download setup guide Markdown');expect(document.querySelector('[role="status"]').textContent).toContain('download requested');
});

test('changing campaign context resets selection and downloads the current campaign guide',async()=>{
  await render();await select('shard');const output=captureDownload();await click('Download setup guide Markdown');await render({name:'New party campaign',rules:{base:'original',name:'New table rules',edition:'Second draft',setting:''}});expect(document.querySelector('select').value).toBe('foundry');expect(document.querySelector('[role="status"]').textContent).toBe('');await click('Download setup guide Markdown');const markdown=await output.blob().text();expect(markdown).toContain('New party campaign');expect(markdown).toContain('New table rules');expect(markdown).not.toContain('River campaign');expect(markdown).not.toContain('Adventure Edition');
});

test('unknown rules remain readable/manual and never create an automatic-import claim',async()=>{
  await render({rules:{base:'',name:'',edition:'',setting:''}});expect(document.querySelector('h3').textContent).toContain('readable/manual setup');expect(document.querySelectorAll('li').length).toBeGreaterThan(3);expect(document.querySelectorAll('button')).toHaveLength(1);expect(document.querySelector('button').textContent).toBe('Download setup guide Markdown');
});
