import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONFLICT_NOTICE,FAILED_NOTICE,PLAYER_TRACKER_NEEDS,SAVED_NOTICE,TRACKER_BINDING,UNLINKED_NOTICE,applyLiveAction,createBoundLiveStateStore,createMemoryLiveStateStore,createPlaySession,createUnwiredLiveStateStore,freshLiveState,normalizeLiveState,openLiveStateStore} from '../play-live-state.mjs';

test('player actions stay inside core bounds and keep unknown table conditions', () => {
  const start = freshLiveState();
  assert.equal(applyLiveAction(start, {type:'spendBenny'}).bennies, 2);
  const marked = {...start, bennies:0, conditions:['shaken', 'gmMark']};
  assert.equal(applyLiveAction(marked, {type:'spendBenny'}), marked);
  assert.equal(applyLiveAction(start, {type:'setWounds', wounds:9}).wounds, 3);
  assert.equal(applyLiveAction(start, {type:'setFatigue', fatigue:-4}).fatigue, 0);
  const capped = {...start, bennies:20};
  assert.equal(applyLiveAction(capped, {type:'gainBenny'}), capped);
  const shaken = applyLiveAction(start, {type:'toggleCondition', id:'shaken'});
  assert.deepEqual(shaken.conditions, ['shaken']);
  assert.deepEqual(applyLiveAction(shaken, {type:'toggleCondition', id:'shaken'}).conditions, []);
  assert.equal(applyLiveAction(start, {type:'toggleCondition', id:'__proto__'}), start);
  assert.equal(applyLiveAction(start, {type:'toggleCondition', id:'deadlandsFear'}), start);
  const kept = normalizeLiveState({revision:2, bennies:1, wounds:4, incapacitated:'yes', fatigue:2, conditions:['bound', 'bound', 'tableMark', '__proto__']});
  assert.equal(kept.wounds, 3);
  assert.equal(kept.incapacitated, false);
  assert.deepEqual(kept.conditions, ['bound', 'tableMark']);
  assert.deepEqual(applyLiveAction(kept, {type:'toggleCondition', id:'tableMark'}).conditions, ['bound']);
});

test('memory store saves, reloads, and a failed save restores the last state', async () => {
  const backing = new Map();
  const first = createPlaySession(createMemoryLiveStateStore(backing, 'hero'));
  await first.load();
  await first.act({type:'spendBenny'});
  await first.act({type:'setWounds', wounds:2});
  await first.act({type:'toggleCondition', id:'vulnerable'});
  assert.equal(first.view().status, 'saved');
  assert.equal(first.view().notice, SAVED_NOTICE);
  assert.equal(first.view().state.bennies, 2);
  assert.equal(first.view().state.wounds, 2);
  const reloaded = createPlaySession(createMemoryLiveStateStore(backing, 'hero'));
  await reloaded.load();
  assert.equal(reloaded.view().state.bennies, 2);
  assert.equal(reloaded.view().state.wounds, 2);
  assert.deepEqual(reloaded.view().state.conditions, ['vulnerable']);
  assert.equal(reloaded.view().notice, '');

  let failed = false;
  const flaky = createPlaySession({
    linked: true,
    async load() { return freshLiveState(); },
    async commit() { failed = true; throw new Error('offline'); },
  });
  await flaky.load();
  await flaky.act({type:'spendBenny'});
  assert.equal(failed, true);
  assert.equal(flaky.view().status, 'failed');
  assert.equal(flaky.view().notice, FAILED_NOTICE);
  assert.equal(flaky.view().state.bennies, 3);
});

test('queued spends apply in order and a Game Master write wins a conflict', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const queued = createPlaySession({
    linked: true,
    async load() { return freshLiveState(); },
    async commit(_previous, next) {
      calls += 1;
      if (calls === 1) await gate;
      return {linked:true, conflict:false, state:{...next, revision:calls}};
    },
  });
  await queued.load();
  const first = queued.act({type:'spendBenny'});
  const second = queued.act({type:'spendBenny'});
  await Promise.resolve();
  assert.equal(queued.view().status, 'saving');
  release();
  await first;
  await second;
  assert.equal(queued.view().state.bennies, 1);
  assert.equal(queued.view().status, 'saved');

  let server = {...freshLiveState(), bennies:3, revision:4};
  const table = createPlaySession({
    linked: true,
    async load() { return structuredClone(server); },
    async commit(previous) {
      if (previous.revision !== server.revision) return {conflict:true, linked:true, state:structuredClone(server)};
      server = {...server, bennies:server.bennies - 1, revision:server.revision + 1};
      return {conflict:false, linked:true, state:structuredClone(server)};
    },
  });
  await table.load();
  server = {...server, bennies:5, revision:9, conditions:['stunned']};
  await table.act({type:'spendBenny'});
  assert.equal(table.view().status, 'conflict');
  assert.equal(table.view().notice, CONFLICT_NOTICE);
  assert.equal(table.view().state.bennies, 5);
  assert.deepEqual(table.view().state.conditions, ['stunned']);
  assert.equal(server.bennies, 5);
});

test('unwired store does not claim a shared save and does not survive a new session', async () => {
  assert.equal(TRACKER_BINDING, null);
  assert.equal(PLAYER_TRACKER_NEEDS.fields.includes('bennies'), true);
  assert.equal(PLAYER_TRACKER_NEEDS.rules.some(rule => /Game Master change wins/.test(rule)), true);
  assert.throws(() => createBoundLiveStateStore({campaignId:'c', characterId:'h'}), /TRACKER_SCHEMA_UNSET/);
  const store = openLiveStateStore({campaignId:'c', characterId:'h'});
  assert.equal(store.linked, false);
  const session = createPlaySession(store);
  await session.load();
  await session.act({type:'setWounds', wounds:3});
  await session.act({type:'setIncapacitated', incapacitated:true});
  assert.equal(session.view().status, 'unlinked');
  assert.equal(session.view().notice, UNLINKED_NOTICE);
  assert.equal(session.view().state.wounds, 3);
  assert.equal(session.view().state.incapacitated, true);
  const reopened = createPlaySession(openLiveStateStore({campaignId:'c', characterId:'h'}));
  await reopened.load();
  assert.equal(reopened.view().state.wounds, 0);
  assert.equal(reopened.view().state.incapacitated, false);
  const source = readFileSync(new URL('../play-live-state.mjs', import.meta.url), 'utf8');
  assert.equal(source.includes('defineTable'), false);
  assert.equal(source.includes('ctx.db'), false);
});
