import {getAuthUserId} from '@convex-dev/auth/server';
import {mutationGeneric as mutation, queryGeneric as query} from 'convex/server';
import {v} from 'convex/values';
import {editError} from './characterEditing';
import {TRACKER_LIMITS, validateEncounterSnapshot} from '../table-tracker.mjs';

const combatantValidator = {
  combatantKey: v.string(),
  characterId: v.optional(v.id('characters')),
  name: v.string(),
  source: v.union(v.literal('character'), v.literal('named')),
  initiative: v.number(),
  order: v.number(),
  bennies: v.number(),
  wounds: v.number(),
  fatigue: v.number(),
  conditions: v.array(v.string()),
};

async function requireGm(ctx: any, campaignId: any, writing: boolean) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error('Sign in to use the table tracker.');
  const campaign = await ctx.db.get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const member = await ctx.db.query('campaignMembers').withIndex('by_campaign_user', (q: any) => q.eq('campaignId', campaignId).eq('userId', userId)).unique();
  if (campaign.ownerId !== userId && member?.role !== 'gm') throw new Error('Campaign access denied.');
  if (writing && campaign.archived) editError('CAMPAIGN_ARCHIVED', 'Restore this archived campaign before editing it.');
  return {userId, campaign};
}

async function combatantRows(ctx: any, campaignId: any, encounterKey: string) {
  return ctx.db.query('tableTrackerCombatants').withIndex('by_campaign_encounter', (q: any) => q.eq('campaignId', campaignId).eq('encounterKey', encounterKey)).collect();
}

async function readEncounter(ctx: any, row: any) {
  const combatants = await combatantRows(ctx, row.campaignId, row.encounterKey);
  return validateEncounterSnapshot({
    encounterKey: row.encounterKey,
    title: row.title,
    round: row.round,
    activeCombatantKey: row.activeCombatantKey,
    clientUpdatedAt: row.clientUpdatedAt,
    combatants: combatants.map((item: any) => ({
      combatantKey: item.combatantKey,
      characterId: item.characterId ?? null,
      name: item.name,
      source: item.source,
      initiative: item.initiative,
      order: item.order,
      bennies: item.bennies,
      wounds: item.wounds,
      fatigue: item.fatigue,
      conditions: item.conditions,
    })),
  });
}

function sameSnapshot(left: any, right: any) {
  return JSON.stringify(validateEncounterSnapshot(left)) === JSON.stringify(validateEncounterSnapshot(right));
}

export const load = query({
  args: {campaignId: v.id('campaigns')},
  handler: async (ctx, {campaignId}) => {
    await requireGm(ctx, campaignId, false);
    const rows = await ctx.db.query('tableTrackerEncounters').withIndex('by_campaign', (q: any) => q.eq('campaignId', campaignId)).collect();
    const encounters = [];
    for (const row of rows) encounters.push(await readEncounter(ctx, row));
    encounters.sort((a, b) => b.clientUpdatedAt - a.clientUpdatedAt || a.encounterKey.localeCompare(b.encounterKey));
    return {encounters};
  },
});

export const linkedCharacters = query({
  args: {campaignId: v.id('campaigns')},
  handler: async (ctx, {campaignId}) => {
    await requireGm(ctx, campaignId, false);
    const members = await ctx.db.query('campaignMembers').withIndex('by_campaign_user', (q: any) => q.eq('campaignId', campaignId)).collect();
    const seen = new Set<string>();
    const characters = [];
    for (const member of members) {
      if (!member.characterId || seen.has(String(member.characterId))) continue;
      const character = await ctx.db.get(member.characterId);
      if (!character) continue;
      seen.add(String(member.characterId));
      characters.push({characterId: member.characterId, name: character.name});
    }
    characters.sort((a, b) => a.name.localeCompare(b.name) || String(a.characterId).localeCompare(String(b.characterId)));
    return characters;
  },
});

export const combatantByCharacter = query({
  args: {campaignId: v.id('campaigns'), characterId: v.id('characters'), encounterKey: v.optional(v.string())},
  handler: async (ctx, args) => {
    await requireGm(ctx, args.campaignId, false);
    let rows = await ctx.db.query('tableTrackerCombatants').withIndex('by_campaign_character', (q: any) => q.eq('campaignId', args.campaignId).eq('characterId', args.characterId)).collect();
    if (args.encounterKey) rows = rows.filter((row: any) => row.encounterKey === args.encounterKey);
    rows.sort((a: any, b: any) => b.clientUpdatedAt - a.clientUpdatedAt || String(b.encounterKey).localeCompare(String(a.encounterKey)));
    const row = rows[0];
    if (!row) return null;
    const encounter = await ctx.db.query('tableTrackerEncounters').withIndex('by_campaign_key', (q: any) => q.eq('campaignId', args.campaignId).eq('encounterKey', row.encounterKey)).unique();
    if (!encounter) return null;
    return {
      campaignId: args.campaignId,
      encounterKey: row.encounterKey,
      encounterTitle: encounter.title,
      round: encounter.round,
      active: encounter.activeCombatantKey === row.combatantKey,
      combatantKey: row.combatantKey,
      characterId: row.characterId,
      name: row.name,
      source: row.source,
      initiative: row.initiative,
      order: row.order,
      bennies: row.bennies,
      wounds: row.wounds,
      fatigue: row.fatigue,
      conditions: row.conditions,
      clientUpdatedAt: row.clientUpdatedAt,
    };
  },
});

export const saveEncounter = mutation({
  args: {
    campaignId: v.id('campaigns'),
    encounter: v.object({
      encounterKey: v.string(),
      title: v.string(),
      round: v.number(),
      activeCombatantKey: v.string(),
      clientUpdatedAt: v.number(),
      combatants: v.array(v.object(combatantValidator)),
    }),
  },
  handler: async (ctx, {campaignId, encounter}) => {
    const {userId} = await requireGm(ctx, campaignId, true);
    const members = await ctx.db.query('campaignMembers').withIndex('by_campaign_user', (q: any) => q.eq('campaignId', campaignId)).collect();
    const linked = new Set(members.filter((member: any) => member.characterId).map((member: any) => String(member.characterId)));
    const combatants = [];
    for (const row of encounter.combatants) {
      const stillLinked = row.characterId && linked.has(String(row.characterId)) && await ctx.db.get(row.characterId);
      if (row.characterId && !stillLinked) {
        const {characterId, ...rest} = row;
        combatants.push({...rest, source: 'named'});
      } else combatants.push(row);
    }
    const snapshot = validateEncounterSnapshot({...encounter, combatants});
    const existing = await ctx.db.query('tableTrackerEncounters').withIndex('by_campaign_key', (q: any) => q.eq('campaignId', campaignId).eq('encounterKey', snapshot.encounterKey)).unique();
    if (existing && existing.clientUpdatedAt > snapshot.clientUpdatedAt) return {accepted: false, reason: 'stale', encounter: await readEncounter(ctx, existing)};
    if (existing && existing.clientUpdatedAt === snapshot.clientUpdatedAt) {
      const current = await readEncounter(ctx, existing);
      if (sameSnapshot(current, snapshot)) return {accepted: true, reason: 'stored', encounter: current};
      return {accepted: false, reason: 'same-clock', encounter: current};
    }
    const count = (await ctx.db.query('tableTrackerEncounters').withIndex('by_campaign', (q: any) => q.eq('campaignId', campaignId)).collect()).length;
    if (!existing && count >= TRACKER_LIMITS.encounters) throw new Error('This campaign already has the maximum number of encounters.');
    const header = {
      campaignId,
      encounterKey: snapshot.encounterKey,
      title: snapshot.title,
      round: snapshot.round,
      activeCombatantKey: snapshot.activeCombatantKey,
      clientUpdatedAt: snapshot.clientUpdatedAt,
      updatedAt: Date.now(),
      updatedBy: userId,
    };
    if (existing) await ctx.db.patch(existing._id, header);
    else await ctx.db.insert('tableTrackerEncounters', header);
    const pendingStamps = new Map<string, number>();
    for (const combatant of snapshot.combatants) {
      if (!combatant.characterId) continue;
      const pending = await ctx.db.query('tableTrackerPlayerUpdates').withIndex('by_campaign_character_encounter', (q: any) => q.eq('campaignId', campaignId).eq('characterId', combatant.characterId).eq('encounterKey', snapshot.encounterKey)).unique();
      if (!pending) continue;
      if (pending.clientUpdatedAt > snapshot.clientUpdatedAt) {
        combatant.bennies = pending.bennies;
        combatant.wounds = pending.wounds;
        combatant.fatigue = pending.fatigue;
        combatant.conditions = pending.conditions;
        pendingStamps.set(combatant.combatantKey, pending.clientUpdatedAt);
      } else await ctx.db.delete(pending._id);
    }
    for (const prior of await combatantRows(ctx, campaignId, snapshot.encounterKey)) await ctx.db.delete(prior._id);
    for (const combatant of snapshot.combatants) {
      const data: any = {
        campaignId,
        encounterKey: snapshot.encounterKey,
        combatantKey: combatant.combatantKey,
        name: combatant.name,
        source: combatant.source,
        initiative: combatant.initiative,
        order: combatant.order,
        bennies: combatant.bennies,
        wounds: combatant.wounds,
        fatigue: combatant.fatigue,
        conditions: combatant.conditions,
        clientUpdatedAt: pendingStamps.get(combatant.combatantKey) ?? snapshot.clientUpdatedAt,
      };
      if (combatant.characterId) data.characterId = combatant.characterId;
      await ctx.db.insert('tableTrackerCombatants', data);
    }
    return {accepted: true, reason: 'stored', encounter: snapshot};
  },
});
