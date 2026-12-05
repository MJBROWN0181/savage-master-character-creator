// Player play-sheet reads and pending writes.
//
// This file does not change tableTrackerEncounters, tableTrackerCombatants, or
// saveEncounter. saveEncounter replaces every combatant row for an encounter, so
// a player patch on tableTrackerCombatants would disappear on the next Game
// Master save. Pending counters live in tableTrackerPlayerUpdates instead.
//
// Game Master pull-in, not implemented here:
// In tableTracker:saveEncounter, before the accepted snapshot replaces combatant
// rows, for each combatant with a characterId look up tableTrackerPlayerUpdates
// by campaignId + characterId + encounterKey (index by_campaign_character_encounter).
// If that pending row's clientUpdatedAt is greater than the incoming snapshot's
// clientUpdatedAt, copy only bennies, wounds, fatigue, and conditions from the
// pending row onto that combatant and store the pending clientUpdatedAt on the
// combatant. If the snapshot stamp is greater or equal, write the snapshot as
// the Game Master sent it and delete the pending row so an older player stamp
// cannot overlay the new combatant. myCombatant already hides a pending row
// when the combatant clientUpdatedAt is greater.

import {getAuthUserId} from '@convex-dev/auth/server';
import {mutationGeneric as mutation, queryGeneric as query} from 'convex/server';
import {v} from 'convex/values';
import {editError} from './characterEditing';
import {TRACKER_LIMITS} from '../table-tracker.mjs';

const encounterKeyPattern = /^[a-z0-9][a-z0-9-]{7,79}$/;

function cleanLabel(value: unknown) {
  if (typeof value !== 'string') throw new Error('Enter a condition.');
  const label = value.trim().replace(/\s+/g, ' ');
  if (!label) throw new Error('Enter a condition.');
  if (label.length > TRACKER_LIMITS.condition || /[<>]/.test(label)) throw new Error(`Use ${TRACKER_LIMITS.condition} characters or fewer.`);
  return label;
}

function sameLabel(left: string, right: string) {
  return left.toLowerCase() === right.toLowerCase();
}

function requireCounter(value: unknown, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw new Error(`${label} is invalid.`);
  return value;
}

function cleanConditions(values: unknown) {
  if (!Array.isArray(values) || values.length > TRACKER_LIMITS.conditions) throw new Error('Tracker encounter is invalid.');
  const conditions: string[] = [];
  for (const value of values) {
    const label = cleanLabel(value);
    if (conditions.some(item => sameLabel(item, label))) throw new Error('That condition is already listed.');
    conditions.push(label);
  }
  return conditions;
}

async function requirePlayer(ctx: any, campaignId: any, characterId: any, writing: boolean) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error('Sign in to use your play sheet.');
  const campaign = await ctx.db.get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const character = await ctx.db.get(characterId);
  if (!character || character.ownerId !== userId) throw new Error('Choose your own saved character.');
  const member = await ctx.db.query('campaignMembers').withIndex('by_campaign_user', (q: any) => q.eq('campaignId', campaignId).eq('userId', userId)).unique();
  if (!member || member.characterId !== characterId) throw new Error('This character is not attached to you on this campaign.');
  if (writing && campaign.archived) editError('CAMPAIGN_ARCHIVED', 'Restore this archived campaign before editing it.');
  return {userId, campaign};
}

async function combatantFor(ctx: any, campaignId: any, characterId: any, encounterKey?: string) {
  let rows = await ctx.db.query('tableTrackerCombatants').withIndex('by_campaign_character', (q: any) => q.eq('campaignId', campaignId).eq('characterId', characterId)).collect();
  if (encounterKey) rows = rows.filter((row: any) => row.encounterKey === encounterKey);
  rows.sort((a: any, b: any) => b.clientUpdatedAt - a.clientUpdatedAt || String(b.encounterKey).localeCompare(String(a.encounterKey)));
  return rows[0] ?? null;
}

async function pendingFor(ctx: any, campaignId: any, characterId: any, encounterKey: string) {
  return ctx.db.query('tableTrackerPlayerUpdates').withIndex('by_campaign_character_encounter', (q: any) => q.eq('campaignId', campaignId).eq('characterId', characterId).eq('encounterKey', encounterKey)).unique();
}

function viewOf(combatant: any, pending: any) {
  const usePending = !!pending && pending.clientUpdatedAt > combatant.clientUpdatedAt;
  const source = usePending ? pending : combatant;
  return {
    present: true as const,
    campaignId: combatant.campaignId,
    encounterKey: combatant.encounterKey,
    combatantKey: combatant.combatantKey,
    characterId: combatant.characterId,
    bennies: source.bennies,
    wounds: source.wounds,
    fatigue: source.fatigue,
    conditions: source.conditions,
    clientUpdatedAt: source.clientUpdatedAt,
    pending: usePending,
  };
}

export const myCombatant = query({
  args: {campaignId: v.id('campaigns'), characterId: v.id('characters'), encounterKey: v.optional(v.string())},
  handler: async (ctx, args) => {
    await requirePlayer(ctx, args.campaignId, args.characterId, false);
    const combatant = await combatantFor(ctx, args.campaignId, args.characterId, args.encounterKey);
    if (!combatant) return null;
    const pending = await pendingFor(ctx, args.campaignId, args.characterId, combatant.encounterKey);
    return viewOf(combatant, pending);
  },
});

export const saveMine = mutation({
  args: {
    campaignId: v.id('campaigns'),
    characterId: v.id('characters'),
    encounterKey: v.string(),
    expectedClientUpdatedAt: v.number(),
    clientUpdatedAt: v.number(),
    bennies: v.number(),
    wounds: v.number(),
    fatigue: v.number(),
    conditions: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const {userId} = await requirePlayer(ctx, args.campaignId, args.characterId, true);
    if (!encounterKeyPattern.test(args.encounterKey)) throw new Error('Encounter is invalid.');
    const bennies = requireCounter(args.bennies, TRACKER_LIMITS.bennies, 'Bennies');
    const wounds = requireCounter(args.wounds, TRACKER_LIMITS.wounds, 'Wounds');
    const fatigue = requireCounter(args.fatigue, TRACKER_LIMITS.fatigue, 'Fatigue');
    const conditions = cleanConditions(args.conditions);
    if (!Number.isInteger(args.expectedClientUpdatedAt) || !Number.isInteger(args.clientUpdatedAt)) throw new Error('Table time is invalid.');
    const combatant = await combatantFor(ctx, args.campaignId, args.characterId, args.encounterKey);
    if (!combatant) throw new Error('Your Game Master has not added this character to the table.');
    const pending = await pendingFor(ctx, args.campaignId, args.characterId, combatant.encounterKey);
    if (combatant.clientUpdatedAt > args.expectedClientUpdatedAt) return {accepted: false, reason: 'stale', view: viewOf(combatant, pending)};
    const stamp = Math.max(args.clientUpdatedAt, combatant.clientUpdatedAt + 1, (pending?.clientUpdatedAt ?? 0) + 1);
    const data = {campaignId: args.campaignId, characterId: args.characterId, encounterKey: combatant.encounterKey, bennies, wounds, fatigue, conditions, clientUpdatedAt: stamp, updatedBy: userId};
    if (pending) await ctx.db.patch(pending._id, data);
    else await ctx.db.insert('tableTrackerPlayerUpdates', data);
    return {accepted: true, reason: 'stored', view: viewOf(combatant, data)};
  },
});
