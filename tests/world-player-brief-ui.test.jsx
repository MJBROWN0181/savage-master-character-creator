// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {test,expect,vi,beforeEach,afterEach} from 'vitest';
import {newWorld} from '../builder-model.mjs';
import {WorldPlayerBrief} from '../world-player-brief.jsx';

let root,container,world,blob;
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);document.body.innerHTML='<div id="brief-test"></div>';container=document.getElementById('brief-test');root=createRoot(container);
  world={...newWorld(),name:'Coast',premise:'PUBLIC_PREMISE',history:'SPOILER_HISTORY',secrets:'PRIVATE_GM',customFields:[{id:'secret',label:'Private field',value:'PRIVATE_CUSTOM'}]};world.rules.base='savageWorlds';
  vi.spyOn(URL,'createObjectURL').mockImplementation(value=>{blob=value;return 'blob:player-overview';});vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});vi.stubGlobal('print',vi.fn());blob=null;
});
afterEach(async()=>{await act(()=>root.unmount());vi.restoreAllMocks();vi.unstubAllGlobals();});
const render=()=>act(()=>root.render(<WorldPlayerBrief world={world}/>));
const button=()=>container.querySelector('button');
const approval=()=>container.querySelectorAll('input[type=checkbox]')[container.querySelectorAll('input[type=checkbox]').length-1];
const option=label=>[...container.querySelectorAll('label')].find(node=>node.textContent===label)?.querySelector('input');

test('sharing starts empty and requires review of exact preview before safe standalone download',async()=>{
  await render();const preview=container.querySelector('.player-brief-preview');expect(preview.textContent).not.toContain('PUBLIC_PREMISE');expect(preview.textContent).not.toContain('SPOILER_HISTORY');expect(container.textContent).not.toContain('PRIVATE_GM');expect(container.textContent).not.toContain('PRIVATE_CUSTOM');expect(button().disabled).toBe(true);expect(option('Private GM lore')).toBeUndefined();
  await act(()=>option('World premise').click());expect(preview.textContent).toContain('PUBLIC_PREMISE');expect(button().disabled).toBe(true);
  await act(()=>approval().click());expect(button().disabled).toBe(false);await act(()=>button().click());const html=await blob.text();expect(html).toContain('PUBLIC_PREMISE');expect(html).not.toContain('SPOILER_HISTORY');expect(html).not.toContain('PRIVATE_GM');expect(html).not.toContain('PRIVATE_CUSTOM');expect(globalThis.print).not.toHaveBeenCalled();expect(container.textContent).toContain('Player overview download requested');
});

test('selection changes, world edits and world switches each clear prior sharing approval',async()=>{
  await render();await act(()=>approval().click());expect(button().disabled).toBe(false);
  await act(()=>option('World premise').click());expect(approval().checked).toBe(false);expect(button().disabled).toBe(true);
  await act(()=>approval().click());world={...world,premise:'Edited public premise'};await render();expect(approval().checked).toBe(false);expect(button().disabled).toBe(true);
  await act(()=>approval().click());world={...world,secrets:'Changed GM text'};await render();expect(approval().checked).toBe(false);expect(button().disabled).toBe(true);
  await act(()=>approval().click());world={...world,mapKey:crypto.randomUUID(),name:'Different world'};await render();expect(approval().checked).toBe(false);expect(option('World premise').checked).toBe(false);expect(button().disabled).toBe(true);expect(blob).toBeNull();
});
