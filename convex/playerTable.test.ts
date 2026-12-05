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
  expect(await t.run(ctx => ctx.db.query('tableTrackerPlayerUpdates').collect())).toHaveLength(1);
  expect(await player.query(mine, {campaignId, characterId})).toMatchObject({bennies:7, pending:false, clientUpdatedAt:50});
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
