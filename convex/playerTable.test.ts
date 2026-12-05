import {convexTest} from 'convex-test';
import {expect, test} from 'vitest';
import {makeFunctionReference as ref} from 'convex/server';
import schema from './schema';
import {validateEncounterSnapshot} from '../table-tracker.mjs';

const modules = import.meta.glob('./**/*.ts');
const mine = ref<'query'>('playerTable:myCombatant');
const save = ref<'mutation'>('playerTable:saveMine');
const gmRead = ref<'query'>('tableTracker:combatantByCharacter');
const gmSave = ref<'mutation'>('tableTracker:saveEncounter');

async function table() {
  const t = convexTest(schema, modules);
  const gmId = await t.run(ctx => ctx.db.insert('users', {email:'gm@test.example'}));
  const playerId = await t.run(ctx => ctx.db.insert('users', {email:'player@test.example'}));
  const otherId = await t.run(ctx => ctx.db.insert('users', {email:'other@test.example'}));
  const campaignId = await t.run(ctx => ctx.db.insert('campaigns', {ownerId:gmId, name:'River', system:'savageWorlds', updatedAt:1}));
  const characterId = await t.run(ctx => ctx.db.insert('characters', {ownerId:playerId, name:'Mara', setting:'core', snapshot:{version:1, character:{name:'Mara'}}, updatedAt:1}));
  await t.run(ctx => ctx.db.insert('campaignMembers', {campaignId, userId:playerId, role:'player', characterId}));
  await t.run(ctx => ctx.db.insert('tableTrackerEncounters', {
    campaignId, encounterKey:'enc-aaaaaaaa', title:'Ambush', round:1, activeCombatantKey:'cbt-bbbbbbbb', clientUpdatedAt:10, updatedAt:10, updatedBy:gmId,
  }));
  await t.run(ctx => ctx.db.insert('tableTrackerCombatants', {
    campaignId, encounterKey:'enc-aaaaaaaa', combatantKey:'cbt-bbbbbbbb', characterId, name:'Mara', source:'character', initiative:6, order:0, bennies:3, wounds:1, fatigue:0, conditions:['Shaken'], clientUpdatedAt:10,
  }));
  return {t, gmId, playerId, otherId, campaignId, characterId, gm:t.withIdentity({subject:gmId}), player:t.withIdentity({subject:playerId}), other:t.withIdentity({subject:otherId})};
}

test('a player reads only their combatant and a newer pending update overlays it', async () => {
  const {t, player, gm, other, campaignId, characterId} = await table();
  await expect(gm.query(mine, {campaignId, characterId})).rejects.toThrow('own saved character');
  await expect(other.query(mine, {campaignId, characterId})).rejects.toThrow('own saved character');
  await expect(player.query(gmRead, {campaignId, characterId})).rejects.toThrow('Campaign access denied.');
  const first = await player.query(mine, {campaignId, characterId});
  expect(first).toMatchObject({bennies:3, wounds:1, conditions:['Shaken'], pending:false, encounterKey:'enc-aaaaaaaa'});
  const saved = await player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:10, clientUpdatedAt:20, bennies:2, wounds:4, fatigue:1, conditions:['Shaken', 'On fire']});
  expect(saved.accepted).toBe(true);
  expect(saved.view).toMatchObject({bennies:2, wounds:4, fatigue:1, conditions:['Shaken', 'On fire'], pending:true, clientUpdatedAt:20});
  const combatant = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(combatant.map(row => row.bennies)).toEqual([3]);
  expect(combatant[0].conditions).toEqual(['Shaken']);
  expect(await player.query(mine, {campaignId, characterId})).toMatchObject({bennies:2, wounds:4, pending:true});
});

test('a newer Game Master stamp hides the pending row and saveEncounter still replaces combatants', async () => {
  const {t, player, gm, gmId, campaignId, characterId} = await table();
  await player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:10, clientUpdatedAt:15, bennies:1, wounds:2, fatigue:0, conditions:['Bound']});
  await t.run(async ctx => {
    const row = await ctx.db.query('tableTrackerCombatants').unique();
    await ctx.db.patch(row!._id, {bennies:8, wounds:0, conditions:[], clientUpdatedAt:30});
    const encounter = await ctx.db.query('tableTrackerEncounters').unique();
    await ctx.db.patch(encounter!._id, {clientUpdatedAt:30, updatedBy:gmId});
  });
  expect(await player.query(mine, {campaignId, characterId})).toMatchObject({bennies:8, wounds:0, conditions:[], pending:false, clientUpdatedAt:30});
  const stale = await player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:15, clientUpdatedAt:40, bennies:0, wounds:0, fatigue:0, conditions:[]});
  expect(stale).toMatchObject({accepted:false, reason:'stale', view:{bennies:8, clientUpdatedAt:30}});
  const encounter = validateEncounterSnapshot({
    encounterKey:'enc-aaaaaaaa', title:'Ambush', round:1, activeCombatantKey:'cbt-bbbbbbbb', clientUpdatedAt:50,
    combatants:[{combatantKey:'cbt-bbbbbbbb', characterId, name:'Mara', source:'character', initiative:6, order:0, bennies:7, wounds:0, fatigue:0, conditions:[]}],
  });
  expect((await gm.mutation(gmSave, {campaignId, encounter})).accepted).toBe(true);
  const rows = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(rows).toHaveLength(1);
  expect(rows[0].bennies).toBe(7);
  expect(rows[0].clientUpdatedAt).toBe(50);
  expect(await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect())).toHaveLength(0);
  expect(await player.query(mine, {campaignId, characterId})).toMatchObject({bennies:7, pending:false, clientUpdatedAt:50});
});

test('an accepted save copies a newer pending row and drops an older or equal one', async () => {
  const {t, gm, playerId, campaignId, characterId} = await table();
  const snapshot = (stamp: number, bennies: number, name = 'Mara') => {
    const encounter = validateEncounterSnapshot({
    encounterKey:'enc-aaaaaaaa', title:'Ambush', round:1, activeCombatantKey:'cbt-bbbbbbbb', clientUpdatedAt:stamp,
    combatants:[
      {combatantKey:'cbt-bbbbbbbb', characterId, name, source:'character', initiative:6, order:0, bennies, wounds:0, fatigue:0, conditions:['Distracted']},
      {combatantKey:'cbt-cccccccc', characterId:null, name:'Wolf', source:'named', initiative:4, order:1, bennies:9, wounds:2, fatigue:1, conditions:['Bound']},
    ],
    });
    return {...encounter, combatants:encounter.combatants.map(row => {
      if (row.characterId) return row;
      const {characterId: _dropped, ...rest} = row;
      return rest;
    })};
  };
  async function pending(encounterKey: string, stamp: number, bennies: number) {
    await t.run(ctx => ctx.db.insert('tableTrackerPlayerUpdates', {
      campaignId, characterId, encounterKey, bennies, wounds:4, fatigue:2, conditions:['On fire'], clientUpdatedAt:stamp, updatedBy:playerId,
    }));
  }
  await pending('enc-aaaaaaaa', 40, 1);
  expect((await gm.mutation(gmSave, {campaignId, encounter:snapshot(20, 7)})).accepted).toBe(true);
  const copied = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(copied.find(row => row.name === 'Mara')).toMatchObject({bennies:1, wounds:4, fatigue:2, conditions:['On fire'], initiative:6, clientUpdatedAt:40});
  expect(copied.find(row => row.name === 'Wolf')).toMatchObject({bennies:9, wounds:2, fatigue:1, conditions:['Bound'], clientUpdatedAt:20});
  expect(await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect())).toHaveLength(1);

  await t.run(async ctx => { for (const row of await ctx.db.query('tableTrackerPlayerUpdates').collect()) await ctx.db.delete(row._id); });
  await pending('enc-aaaaaaaa', 25, 6);
  expect((await gm.mutation(gmSave, {campaignId, encounter:snapshot(30, 8, 'Mara')})).accepted).toBe(true);
  const older = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(older.find(row => row.name === 'Mara')).toMatchObject({bennies:8, wounds:0, fatigue:0, conditions:['Distracted'], clientUpdatedAt:30});
  expect(await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect())).toHaveLength(0);

  await pending('enc-aaaaaaaa', 60, 5);
  expect((await gm.mutation(gmSave, {campaignId, encounter:snapshot(60, 3)})).accepted).toBe(true);
  const equal = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(equal.find(row => row.name === 'Mara')).toMatchObject({bennies:3, wounds:0, conditions:['Distracted'], clientUpdatedAt:60});
  expect(await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect())).toHaveLength(0);

  await pending('enc-dddddddd', 90, 4);
  expect((await gm.mutation(gmSave, {campaignId, encounter:snapshot(70, 2)})).accepted).toBe(true);
  const ignored = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(ignored.find(row => row.name === 'Mara')).toMatchObject({bennies:2, clientUpdatedAt:70});
  expect(ignored.find(row => row.name === 'Wolf')).toMatchObject({bennies:9, conditions:['Bound']});
  const leftover = await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect());
  expect(leftover).toHaveLength(1);
  expect(leftover[0]).toMatchObject({encounterKey:'enc-dddddddd', bennies:4, clientUpdatedAt:90});
});

test('a lagging player clock lands after the encounter, and an unlinked character keeps the snapshot', async () => {
  const {t, gm, player, playerId, campaignId, characterId} = await table();
  const lagged = await player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:10, clientUpdatedAt:1, bennies:1, wounds:4, fatigue:2, conditions:['On fire']});
  expect(lagged.accepted).toBe(true);
  expect(lagged.view.clientUpdatedAt).toBe(11);
  await t.run(async ctx => {
    const row = await ctx.db.query('tableTrackerEncounters').unique();
    if (!row) throw new Error('Encounter missing.');
    await ctx.db.patch(row._id, {clientUpdatedAt:50});
  });
  const behind = await player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:11, clientUpdatedAt:80, bennies:9, wounds:0, fatigue:0, conditions:[]});
  expect(behind).toMatchObject({accepted:false, reason:'stale'});
  await t.run(async ctx => {
    const row = await ctx.db.query('tableTrackerEncounters').unique();
    const pending = await ctx.db.query('tableTrackerPlayerUpdates').unique();
    if (!row || !pending) throw new Error('Rows missing.');
    await ctx.db.patch(row._id, {clientUpdatedAt:10});
    await ctx.db.patch(pending._id, {clientUpdatedAt:40});
  });
  const encounter = validateEncounterSnapshot({
    encounterKey:'enc-aaaaaaaa', title:'Ambush', round:1, activeCombatantKey:'cbt-bbbbbbbb', clientUpdatedAt:20,
    combatants:[{combatantKey:'cbt-bbbbbbbb', characterId, name:'Mara', source:'character', initiative:6, order:0, bennies:7, wounds:0, fatigue:0, conditions:['Distracted']}],
  });
  await t.run(async ctx => {
    const member = await ctx.db.query('campaignMembers').withIndex('by_campaign_user', (q: any) => q.eq('campaignId', campaignId).eq('userId', playerId)).unique();
    if (!member) throw new Error('Member missing.');
    await ctx.db.replace(member._id, {campaignId, userId:playerId, role:'player'});
  });
  const saved = await gm.mutation(gmSave, {campaignId, encounter});
  expect(saved.accepted).toBe(true);
  expect(saved.encounter.combatants.find((row: {name: string}) => row.name === 'Mara')).toMatchObject({source:'named', characterId:null, bennies:7, wounds:0, conditions:['Distracted']});
  const rows = await t.run(ctx => ctx.db.query('tableTrackerCombatants').collect());
  expect(rows.find(row => row.name === 'Mara')).toMatchObject({source:'named', bennies:7, wounds:0, clientUpdatedAt:20});
  expect(rows.find(row => row.name === 'Mara')?.characterId).toBeUndefined();
  const pending = await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect());
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({bennies:1, wounds:4, clientUpdatedAt:40, encounterKey:'enc-aaaaaaaa'});
  await expect(player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:11, clientUpdatedAt:30, bennies:0, wounds:0, fatigue:0, conditions:[]})).rejects.toThrow('not attached');
});

test('players cannot write another character, a missing table row, or an archived campaign', async () => {
  const {t, player, playerId, campaignId, characterId} = await table();
  const foreign = await t.run(ctx => ctx.db.insert('characters', {ownerId:playerId, name:'Other', snapshot:{}, updatedAt:1}));
  await expect(player.query(mine, {campaignId, characterId:foreign})).rejects.toThrow('not attached');
  await expect(player.mutation(save, {campaignId, characterId, encounterKey:'enc-zzzzzzzz', expectedClientUpdatedAt:10, clientUpdatedAt:11, bennies:1, wounds:0, fatigue:0, conditions:[]})).rejects.toThrow('has not added');
  await expect(player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:10, clientUpdatedAt:11, bennies:1, wounds:0, fatigue:0, conditions:['Shaken', 'shaken']})).rejects.toThrow('already listed');
  await t.run(ctx => ctx.db.patch(campaignId, {archived:true}));
  expect(await player.query(mine, {campaignId, characterId})).toMatchObject({bennies:3});
  await expect(player.mutation(save, {campaignId, characterId, encounterKey:'enc-aaaaaaaa', expectedClientUpdatedAt:10, clientUpdatedAt:12, bennies:1, wounds:0, fatigue:0, conditions:[]})).rejects.toThrow('archived');
});
