// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,test,vi,beforeEach,afterEach} from 'vitest';
import {ConnectedPlaySheet} from '../play-sheet.jsx';
import {CONFLICT_NOTICE,FAILED_NOTICE,SAVED_NOTICE,WAITING_NOTICE,absentLiveState,createMemoryLiveStateStore,createPlaySession,freshLiveState} from '../play-live-state.mjs';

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
function status() { return document.querySelector('.play-status')?.textContent || ''; }

test('a player can spend a benny, mark wounds, and see them after reload', async () => {
  const backing = new Map();
  const session = createPlaySession(createMemoryLiveStateStore(backing, 'mara'));
  await show(session);
  expect(document.querySelector('h1').textContent).toBe('Mara');
  expect(document.body.textContent).toContain('Agility');
  expect(document.body.textContent).toContain('d8');
  expect(button('Spend').className).toContain('play-hit');
  expect(button('Shaken').className).toContain('play-condition');
  await press('Spend');
  await press('More wounds');
  await press('More wounds');
  await press('More fatigue');
  await press('Shaken');
  expect(status()).toBe(SAVED_NOTICE);
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('2');
  expect(document.querySelector('[aria-label="Current Wounds"]').textContent).toBe('2');
  expect(button('Shaken').getAttribute('aria-pressed')).toBe('true');
  expect(document.body.textContent).toContain('Trait rolls −3. Pace now 3.');
  await act(() => root.unmount());
  root = createRoot(document.getElementById('test-root'));
  await show(createPlaySession(createMemoryLiveStateStore(backing, 'mara')));
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('2');
  expect(document.querySelector('[aria-label="Current Wounds"]').textContent).toBe('2');
  expect(button('Shaken').getAttribute('aria-pressed')).toBe('true');
});

test('four wounds show Incapacitated without a separate toggle', async () => {
  const session = createPlaySession(createMemoryLiveStateStore(new Map(), 'mara'));
  await show(session);
  for (let i = 0; i < 4; i += 1) await press('More wounds');
  expect(document.body.textContent).toContain('Incapacitated');
  expect(document.body.textContent).toContain('Pace 0 until you recover.');
  expect(button('Incapacitated')).toBeUndefined();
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

  let server = {...freshLiveState(), clientUpdatedAt:2, conditions:['Bound']};
  const table = createPlaySession({
    linked:true,
    async load() { return structuredClone(server); },
    async commit(previous) {
      if (previous.clientUpdatedAt < server.clientUpdatedAt) return {conflict:true, linked:true, state:structuredClone(server)};
      return {conflict:false, linked:true, state:previous};
    },
  });
  await show(table);
  server = {...server, bennies:1, clientUpdatedAt:8};
  await press('Spend');
  expect(status()).toBe(CONFLICT_NOTICE);
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('1');
  expect(button('Bound').getAttribute('aria-pressed')).toBe('true');
});

test('a character the table has not added cannot change counters', async () => {
  const session = createPlaySession({
    linked:true,
    async load() { return absentLiveState(); },
    async commit() { throw new Error('should not save'); },
  });
  await show(session);
  expect(status()).toBe(WAITING_NOTICE);
  expect(button('Spend').disabled).toBe(true);
  await press('Spend');
  expect(document.querySelector('[aria-label="Current Bennies"]').textContent).toBe('0');
});
