// Maps the play sheet onto the table tracker. Combatant rows stay Game Master
// owned. Player edits are pending labels and counters compared by clientUpdatedAt.
// A pending row shows only while its stamp is newer than the combatant row.

import {makeFunctionReference as ref} from 'convex/server';
import {CONDITION_PRESETS, TRACKER_LIMITS, createClock} from './table-tracker.mjs';

export {CONDITION_PRESETS, TRACKER_LIMITS};
export const COUNTER_MAX = TRACKER_LIMITS.bennies;
export const CONDITION_EFFECTS = Object.freeze({
  Shaken: 'Free actions only until you recover.',
  Stunned: 'You cannot act until you recover.',
  Distracted: '−2 on Trait rolls until it passes.',
  Vulnerable: 'Foes get +2 to affect you until it passes.',
  Entangled: 'You cannot move, and you are Distracted.',
  Bound: 'You cannot move. You can only try to break free.',
  Fatigued: 'Separate from the Fatigue counter.',
});

export const SAVED_NOTICE = 'Saved';
export const SAVING_NOTICE = 'Saving…';
export const FAILED_NOTICE = 'Could not save. Your last saved table state is restored.';
export const CONFLICT_NOTICE = 'Your Game Master updated the table. Their change is kept.';
export const OPENING_NOTICE = 'Opening your table state…';
export const OPEN_FAILED_NOTICE = 'Could not open your table state.';
export const WAITING_NOTICE = 'Your Game Master has not added this character to the table yet.';

export function freshLiveState() {
  return {present:true, encounterKey:'local', combatantKey:'', clientUpdatedAt:0, bennies:3, wounds:0, fatigue:0, conditions:[]};
}

export function absentLiveState() {
  return {present:false, encounterKey:'', combatantKey:'', clientUpdatedAt:0, bennies:0, wounds:0, fatigue:0, conditions:[]};
}

function clampInt(value, max, fallback) {
  return Number.isInteger(value) ? Math.min(max, Math.max(0, value)) : fallback;
}

function sameLabel(left, right) {
  return left.toLowerCase() === right.toLowerCase();
}

export function cleanConditionLabel(value) {
  if (typeof value !== 'string') return '';
  const label = value.trim().replace(/\s+/g, ' ');
  if (!label || label.length > TRACKER_LIMITS.condition || /[<>]/.test(label)) return '';
  return label;
}

export function normalizeLiveState(input) {
  const source = input && typeof input === 'object' ? input : {};
  const conditions = [];
  for (const value of Array.isArray(source.conditions) ? source.conditions : []) {
    const label = cleanConditionLabel(value);
    if (label && !conditions.some(item => sameLabel(item, label)) && conditions.length < TRACKER_LIMITS.conditions) conditions.push(label);
  }
  return {
    present: source.present !== false,
    encounterKey: typeof source.encounterKey === 'string' ? source.encounterKey : '',
    combatantKey: typeof source.combatantKey === 'string' ? source.combatantKey : '',
    clientUpdatedAt: clampInt(source.clientUpdatedAt, Number.MAX_SAFE_INTEGER, 0),
    bennies: clampInt(source.bennies, COUNTER_MAX, 0),
    wounds: clampInt(source.wounds, COUNTER_MAX, 0),
    fatigue: clampInt(source.fatigue, COUNTER_MAX, 0),
    conditions,
  };
}

export function viewToLiveState(view) {
  if (!view) return absentLiveState();
  return normalizeLiveState({...view, present:true});
}

export function incapacitated(state) {
  return (state?.wounds || 0) > 3;
}

export function applyLiveAction(state, action) {
  const current = normalizeLiveState(state);
  if (!current.present || !action || typeof action !== 'object') return state;
  const next = normalizeLiveState(state);
  const step = (field, delta) => {
    const value = clampInt(current[field] + delta, COUNTER_MAX, current[field]);
    if (value === current[field]) return false;
    next[field] = value;
    return true;
  };
  if (action.type === 'spendBenny') {
    if (!step('bennies', -1)) return state;
  } else if (action.type === 'gainBenny') {
    if (!step('bennies', 1)) return state;
  } else if (action.type === 'setWounds') {
    next.wounds = clampInt(action.wounds, COUNTER_MAX, current.wounds);
    if (next.wounds === current.wounds) return state;
  } else if (action.type === 'changeWounds') {
    if (!step('wounds', action.delta)) return state;
  } else if (action.type === 'setFatigue') {
    next.fatigue = clampInt(action.fatigue, COUNTER_MAX, current.fatigue);
    if (next.fatigue === current.fatigue) return state;
  } else if (action.type === 'changeFatigue') {
    if (!step('fatigue', action.delta)) return state;
  } else if (action.type === 'toggleCondition' || action.type === 'addCondition') {
    const label = cleanConditionLabel(action.label);
    if (!label) return state;
    const exists = current.conditions.some(item => sameLabel(item, label));
    if (action.type === 'addCondition') {
      if (exists || current.conditions.length >= TRACKER_LIMITS.conditions) return state;
      next.conditions = [...current.conditions, label];
    } else if (exists) next.conditions = current.conditions.filter(item => !sameLabel(item, label));
    else {
      if (!CONDITION_PRESETS.some(item => sameLabel(item, label)) || current.conditions.length >= TRACKER_LIMITS.conditions) return state;
      next.conditions = [...current.conditions, CONDITION_PRESETS.find(item => sameLabel(item, label))];
    }
  } else return state;
  return next;
}

export function createMemoryLiveStateStore(backing, key) {
  return {
    linked: true,
    async load() {
      return backing.has(key) ? structuredClone(backing.get(key)) : freshLiveState();
    },
    async commit(_previous, next) {
      const stored = normalizeLiveState({...next, clientUpdatedAt:(backing.get(key)?.clientUpdatedAt || 0) + 1});
      backing.set(key, stored);
      return {linked:true, conflict:false, state:structuredClone(stored)};
    },
  };
}

export function createPlayerTableStore(client, {campaignId, characterId}, clock = createClock()) {
  const loadRef = ref('playerTable:myCombatant');
  const saveRef = ref('playerTable:saveMine');
  return {
    linked: true,
    async load() {
      return viewToLiveState(await client.query(loadRef, {campaignId, characterId}));
    },
    async commit(previous, next) {
      if (!next.present || !next.encounterKey) throw new Error(WAITING_NOTICE);
      const result = await client.mutation(saveRef, {
        campaignId,
        characterId,
        encounterKey: next.encounterKey,
        expectedClientUpdatedAt: previous.clientUpdatedAt,
        clientUpdatedAt: clock(),
        bennies: next.bennies,
        wounds: next.wounds,
        fatigue: next.fatigue,
        conditions: next.conditions,
      });
      if (!result?.accepted) return {linked:true, conflict:true, state:viewToLiveState(result?.view)};
      return {linked:true, conflict:false, state:viewToLiveState(result.view)};
    },
  };
}

export function createPlaySession(store) {
  let snapshot = freshLiveState();
  let ready = false;
  let status = 'loading';
  let notice = OPENING_NOTICE;
  let queue = Promise.resolve();
  const listeners = new Set();
  function emit() {
    for (const listener of listeners) listener();
  }
  function finish(nextStatus, nextNotice, nextState) {
    snapshot = normalizeLiveState(nextState);
    ready = true;
    status = nextStatus;
    notice = nextNotice;
    emit();
  }
  function opened(state) {
    const next = normalizeLiveState(state || absentLiveState());
    finish(next.present ? 'saved' : 'waiting', next.present ? '' : WAITING_NOTICE, next);
  }
  async function commit(next) {
    const previous = snapshot;
    snapshot = next;
    status = 'saving';
    notice = SAVING_NOTICE;
    emit();
    try {
      const result = await store.commit(previous, next);
      if (result?.conflict) finish('conflict', CONFLICT_NOTICE, result.state);
      else finish('saved', SAVED_NOTICE, result.state);
    } catch {
      finish('failed', FAILED_NOTICE, previous);
    }
  }
  return {
    view: () => ({ready, state:snapshot, status, notice}),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load() {
      const run = async () => {
        ready = false;
        status = 'loading';
        notice = OPENING_NOTICE;
        emit();
        try { opened(await store.load()); }
        catch { finish('failed', OPEN_FAILED_NOTICE, absentLiveState()); }
      };
      queue = queue.then(run, run);
      return queue;
    },
    act(action) {
      const run = async () => {
        if (!ready || !snapshot.present) return;
        const next = applyLiveAction(snapshot, action);
        if (next === snapshot) return;
        await commit(next);
      };
      queue = queue.then(run, run);
      return queue;
    },
  };
}
