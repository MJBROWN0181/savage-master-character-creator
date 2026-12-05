// Player live-state adapter. One file on purpose.
// The Game Master table tracker owns the Convex table. This module does not
// name that table or its columns, and it does not write a second table.
// When docs/table-tracker.md is final, fill TRACKER_BINDING with those exact
// names. Until then the play sheet keeps table changes on this screen only.

export const BENNY_MAX = 20;
export const CORE_CONDITIONS = Object.freeze([
  {id:'shaken', name:'Shaken', effect:'Free actions only until you recover.'},
  {id:'distracted', name:'Distracted', effect:'−2 on Trait rolls until it passes.'},
  {id:'vulnerable', name:'Vulnerable', effect:'Foes get +2 to affect you until it passes.'},
  {id:'stunned', name:'Stunned', effect:'You cannot act until you recover.'},
  {id:'entangled', name:'Entangled', effect:'You cannot move, and you are Distracted.'},
  {id:'bound', name:'Bound', effect:'You cannot move. You can only try to break free.'},
]);
export const CORE_CONDITION_IDS = Object.freeze(CORE_CONDITIONS.map(condition => condition.id));
const conditionId = /^[a-z][a-zA-Z0-9]{0,40}$/;

export const UNLINKED_NOTICE = 'On this screen only. The shared table is not connected yet, so a reload starts from 3 Bennies and no Wounds.';
export const SAVED_NOTICE = 'Saved';
export const SAVING_NOTICE = 'Saving…';
export const FAILED_NOTICE = 'Could not save. Your last saved table state is restored.';
export const CONFLICT_NOTICE = 'Your Game Master updated the table. Their change is kept.';
export const OPENING_NOTICE = 'Opening your table state…';
export const OPEN_FAILED_NOTICE = 'Could not open your table state.';

// Semantic needs for the tracker. These strings are not Convex column names.
export const PLAYER_TRACKER_NEEDS = Object.freeze({
  table: 'Use the single combatant table documented in docs/table-tracker.md. Do not add a second live-state table.',
  read: 'A query the signed-in player can run for their own character, by campaign and by character. Scope it to the active encounter or session when the tracker has one.',
  write: 'A mutation the character owner can call. It may change only that player’s bennies, wounds, incapacitated flag, fatigue, and conditions. If a Game Master write landed after the player’s expected revision, do not apply the player change and return the current row. GM wins.',
  identity: Object.freeze(['campaignId', 'characterId', 'encounterOrSessionId']),
  fields: Object.freeze(['bennies', 'wounds', 'incapacitated', 'fatigue', 'conditions', 'revision']),
  conditionIds: CORE_CONDITION_IDS,
  rules: Object.freeze([
    'bennies is the current count, an integer from 0 through 20',
    'wounds is 0, 1, 2, or 3',
    'incapacitated is a boolean and stays separate from the wound count',
    'fatigue is 0 (none), 1 (fatigued), or 2 (exhausted)',
    'conditions is an array of ids. Preserve ids this sheet does not list.',
    'revision is the conflict token and increases on every accepted write',
    'A Game Master change wins any conflict',
  ]),
});

// Fill from docs/table-tracker.md. Values must be the document’s exact names.
// readQuery and writeMutation are Convex function references ("module:name").
// The other values are that table’s column names.
export const TRACKER_BINDING = null;

function clampInt(value, min, max, fallback) {
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function freshLiveState() {
  return {revision:0, bennies:3, wounds:0, incapacitated:false, fatigue:0, conditions:[]};
}

export function normalizeLiveState(input) {
  const source = input && typeof input === 'object' ? input : {};
  const conditions = [];
  const listed = Array.isArray(source.conditions) ? source.conditions : [];
  for (const id of listed) {
    if (typeof id === 'string' && conditionId.test(id) && !conditions.includes(id)) conditions.push(id);
  }
  return {
    revision: clampInt(source.revision, 0, Number.MAX_SAFE_INTEGER, 0),
    bennies: clampInt(source.bennies, 0, BENNY_MAX, 3),
    wounds: clampInt(source.wounds, 0, 3, 0),
    incapacitated: source.incapacitated === true,
    fatigue: clampInt(source.fatigue, 0, 2, 0),
    conditions,
  };
}

export function applyLiveAction(state, action) {
  const current = normalizeLiveState(state);
  const next = normalizeLiveState(state);
  if (!action || typeof action !== 'object') return state;
  if (action.type === 'spendBenny') {
    if (next.bennies <= 0) return state;
    next.bennies -= 1;
  } else if (action.type === 'gainBenny') {
    if (next.bennies >= BENNY_MAX) return state;
    next.bennies += 1;
  } else if (action.type === 'setWounds') {
    next.wounds = clampInt(action.wounds, 0, 3, current.wounds);
    if (next.wounds === current.wounds) return state;
  } else if (action.type === 'setIncapacitated') {
    next.incapacitated = action.incapacitated === true;
    if (next.incapacitated === current.incapacitated) return state;
  } else if (action.type === 'setFatigue') {
    next.fatigue = clampInt(action.fatigue, 0, 2, current.fatigue);
    if (next.fatigue === current.fatigue) return state;
  } else if (action.type === 'toggleCondition') {
    const id = action.id;
    if (typeof id !== 'string' || !conditionId.test(id)) return state;
    if (!current.conditions.includes(id) && !CORE_CONDITION_IDS.includes(id)) return state;
    next.conditions = current.conditions.includes(id) ? current.conditions.filter(item => item !== id) : [...current.conditions, id];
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
      const stored = normalizeLiveState({...next, revision:(backing.get(key)?.revision || 0) + 1});
      backing.set(key, stored);
      return {linked:true, conflict:false, state:structuredClone(stored)};
    },
  };
}

export function createUnwiredLiveStateStore(initial) {
  let current = normalizeLiveState(initial || freshLiveState());
  return {
    linked: false,
    async load() {
      return structuredClone(current);
    },
    async commit(_previous, next) {
      current = normalizeLiveState({...next, revision:current.revision});
      return {linked:false, conflict:false, state:structuredClone(current)};
    },
  };
}

export function createBoundLiveStateStore() {
  throw new Error('TRACKER_SCHEMA_UNSET');
}

export function openLiveStateStore(scope) {
  if (!TRACKER_BINDING) return createUnwiredLiveStateStore();
  return createBoundLiveStateStore(scope);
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
  async function commit(next) {
    const previous = snapshot;
    snapshot = next;
    status = 'saving';
    notice = SAVING_NOTICE;
    emit();
    try {
      const result = await store.commit(previous, next);
      if (result?.conflict) finish('conflict', CONFLICT_NOTICE, result.state);
      else if (result?.linked === false) finish('unlinked', UNLINKED_NOTICE, result.state);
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
        try {
          const loaded = await store.load();
          finish(store.linked === false ? 'unlinked' : 'saved', store.linked === false ? UNLINKED_NOTICE : '', loaded || freshLiveState());
        } catch {
          finish('failed', OPEN_FAILED_NOTICE, snapshot);
        }
      };
      queue = queue.then(run, run);
      return queue;
    },
    act(action) {
      const run = async () => {
        if (!ready) return;
        const next = applyLiveAction(snapshot, action);
        if (next === snapshot) return;
        await commit(next);
      };
      queue = queue.then(run, run);
      return queue;
    },
  };
}
