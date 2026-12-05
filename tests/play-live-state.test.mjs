import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONFLICT_NOTICE,FAILED_NOTICE,SAVED_NOTICE,applyLiveAction,createMemoryLiveStateStore,createPlaySession,freshLiveState,incapacitated,normalizeLiveState} from '../play-live-state.mjs';
import {validateEncounterSnapshot} from '../table-tracker.mjs';

test('player actions use tracker labels and 0-99 counters', () => {
  const start = freshLiveState();
  assert.equal(applyLiveAction(start, {type:'spendBenny'}).bennies, 2);
  const empty = {...start, bennies:0};
  assert.equal(applyLiveAction(empty, {type:'spendBenny'}), empty);
  assert.equal(applyLiveAction({...start, bennies:99}, {type:'gainBenny'}).bennies, 99);
  assert.equal(applyLiveAction(start, {type:'changeWounds', delta:1}).wounds, 1);
  assert.equal(applyLiveAction({...start, wounds:99}, {type:'changeWounds', delta:1}).wounds, 99);
  assert.equal(incapacitated({wounds:4}), true);
  assert.equal(incapacitated({wounds:3}), false);
  const shaken = applyLiveAction(start, {type:'toggleCondition', label:'shaken'});
  assert.deepEqual(shaken.conditions, ['Shaken']);
  assert.deepEqual(applyLiveAction(shaken, {type:'toggleCondition', label:'Shaken'}).conditions, []);
  assert.equal(applyLiveAction(start, {type:'addCondition', label:'<script>'}), start);
  const marked = applyLiveAction(start, {type:'addCondition', label:' On fire '});
  assert.deepEqual(marked.conditions, ['On fire']);
  assert.equal(applyLiveAction(marked, {type:'addCondition', label:'on fire'}), marked);
  const kept = normalizeLiveState({present:true, clientUpdatedAt:2, bennies:1, wounds:4, fatigue:2, conditions:['Bound', 'bound', 'Table mark', '<bad>']});
  assert.equal(kept.wounds, 4);
  assert.deepEqual(kept.conditions, ['Bound', 'Table mark']);
  assert.doesNotThrow(() => validateEncounterSnapshot({
    encounterKey:'enc-aaaaaaaa', title:'Ambush', round:1, activeCombatantKey:'', clientUpdatedAt:2,
    combatants:[{combatantKey:'cbt-bbbbbbbb', characterId:null, name:'Hero', source:'named', initiative:0, order:0, bennies:kept.bennies, wounds:kept.wounds, fatigue:kept.fatigue, conditions:kept.conditions}],
  }));
});

test('memory store saves and reloads, and a failed save restores the last state', async () => {
  const backing = new Map();
  const first = createPlaySession(createMemoryLiveStateStore(backing, 'hero'));
  await first.load();
  await first.act({type:'spendBenny'});
  await first.act({type:'changeWounds', delta:2});
  await first.act({type:'toggleCondition', label:'Vulnerable'});
  assert.equal(first.view().status, 'saved');
  assert.equal(first.view().notice, SAVED_NOTICE);
  assert.equal(first.view().state.bennies, 2);
  assert.equal(first.view().state.wounds, 2);
  assert.equal(first.view().state.clientUpdatedAt > 0, true);
  const reloaded = createPlaySession(createMemoryLiveStateStore(backing, 'hero'));
  await reloaded.load();
  assert.equal(reloaded.view().state.bennies, 2);
  assert.deepEqual(reloaded.view().state.conditions, ['Vulnerable']);

  const flaky = createPlaySession({
    linked:true,
    async load() { return freshLiveState(); },
    async commit() { throw new Error('offline'); },
  });
  await flaky.load();
  await flaky.act({type:'spendBenny'});
  assert.equal(flaky.view().status, 'failed');
  assert.equal(flaky.view().notice, FAILED_NOTICE);
  assert.equal(flaky.view().state.bennies, 3);
});

test('a newer Game Master stamp replaces the player edit', async () => {
  let server = {...freshLiveState(), bennies:3, clientUpdatedAt:4, conditions:[]};
  const table = createPlaySession({
    linked:true,
    async load() { return structuredClone(server); },
    async commit(previous) {
      if (previous.clientUpdatedAt < server.clientUpdatedAt) return {conflict:true, linked:true, state:structuredClone(server)};
      server = {...server, bennies:server.bennies - 1, clientUpdatedAt:server.clientUpdatedAt + 1};
      return {conflict:false, linked:true, state:structuredClone(server)};
    },
  });
  await table.load();
  server = {...server, bennies:5, clientUpdatedAt:9, conditions:['Stunned']};
  await table.act({type:'spendBenny'});
  assert.equal(table.view().status, 'conflict');
  assert.equal(table.view().notice, CONFLICT_NOTICE);
  assert.equal(table.view().state.bennies, 5);
  assert.deepEqual(table.view().state.conditions, ['Stunned']);
});
