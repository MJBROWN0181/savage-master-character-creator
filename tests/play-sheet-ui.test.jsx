// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,test,vi,beforeEach,afterEach} from 'vitest';
import {ConnectedPlaySheet} from '../play-sheet.jsx';
import {CONFLICT_NOTICE,FAILED_NOTICE,SAVED_NOTICE,UNLINKED_NOTICE,createMemoryLiveStateStore,createPlaySession,freshLiveState,openLiveStateStore} from '../play-live-state.mjs';

const sheet = {
  name:'Mara', concept:'River scout', backHref:'/campaigns?campaign=camp&view=table',
  attributes:[{id:'agility', name:'Agility', die:'d8'}, {id:'smarts', name:'Smarts', die:'d6'}, {id:'spirit', name:'Spirit', die:'d6'}, {id:'strength', name:'Strength', die:'d4'}, {id:'vigor', name:'Vigor', die:'d6'}],
  skills:[{id:'notice', name:'Notice', die:'d6'}, {id:'fighting', name:'Fighting', die:'d8'}],
  pace:6, parry:6, toughness:5, armor:2, runDie:'d6',
};
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div id="test-root"></div>';
  root = createRoot(document.getElementById('test-root'));
});
afterEach(async () => { await act(() => root.unmount()); vi.unstubAllGlobals(); });

async function show(session) {
  await act(async () => { root.render(<ConnectedPlaySheet sheet={sheet} session={session}/>); });
  await act(async () => { await session.load(); });
}
function button(label) {
  return [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label || item.textContent.includes(label));
}
async function press(label) {
  const target = button(label);
  expect(target, label).toBeTruthy();
  await act(async () => { target.click(); });
}
function status() { return document.querySelector('.play-status')?.textContent || document.querySelector('[role="status"]')?.textContent; }

test('a player can spend a benny, mark a wound, and see it after reload', async () => {
  const backing = new Map();
  const session = createPlaySession(createMemoryLiveStateStore(backing, 'mara'));
  await show(session);
  expect(document.querySelector('h1').textContent).toBe('Mara');
  expect(document.body.textContent).toContain('Agility');
  expect(document.body.textContent).toContain('d8');
  expect(document.body.textContent).toContain('Notice');
  expect(document.body.textContent).toContain('5 (2)');
  expect(button('Spend').className).toContain('play-hit');
  expect(button('Shaken').className).toContain('play-condition');
  await press('Spend');
  await press('2 Wounds');
  await press('Fatigued');
  await press('Shaken');
  expect(status()).toBe(SAVED_NOTICE);
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('2');
  expect(button('2 Wounds').getAttribute('aria-pressed')).toBe('true');
  expect(button('Shaken').getAttribute('aria-pressed')).toBe('true');
  expect(document.body.textContent).toContain('Trait rolls −3. Pace now 3.');
  await act(() => root.unmount());
  root = createRoot(document.getElementById('test-root'));
  const reloaded = createPlaySession(createMemoryLiveStateStore(backing, 'mara'));
  await show(reloaded);
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('2');
  expect(button('2 Wounds').getAttribute('aria-pressed')).toBe('true');
  expect(button('Shaken').getAttribute('aria-pressed')).toBe('true');
});

test('failed saves restore the last state and a Game Master change wins', async () => {
  const failed = createPlaySession({
    linked:true,
    async load() { return freshLiveState(); },
    async commit() { throw new Error('offline'); },
  });
  await show(failed);
  await press('Spend');
  expect(status()).toBe(FAILED_NOTICE);
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('3');

  let server = {...freshLiveState(), revision:2, conditions:['bound']};
  const table = createPlaySession({
    linked:true,
    async load() { return structuredClone(server); },
    async commit(previous) {
      if (previous.revision !== server.revision) return {conflict:true, linked:true, state:structuredClone(server)};
      return {conflict:false, linked:true, state:previous};
    },
  });
  await show(table);
  server = {...server, bennies:1, revision:8};
  await press('Spend');
  expect(status()).toBe(CONFLICT_NOTICE);
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('1');
  expect(button('Bound').getAttribute('aria-pressed')).toBe('true');
});

test('an unwired table tells the player the change is only on this screen', async () => {
  const session = createPlaySession(openLiveStateStore({campaignId:'camp', characterId:'mara'}));
  await show(session);
  await press('Incapacitated');
  expect(status()).toBe(UNLINKED_NOTICE);
  expect(button('Incapacitated').getAttribute('aria-pressed')).toBe('true');
  expect(document.body.textContent).toContain('Pace 0 until you recover.');
  expect(status()).not.toBe(SAVED_NOTICE);
});
