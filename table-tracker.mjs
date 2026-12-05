// Table tracker rules: docs/table-tracker.md

export const TRACKER_VERSION = 1;
export const CONDITION_PRESETS = Object.freeze(['Shaken', 'Stunned', 'Distracted', 'Vulnerable', 'Entangled', 'Bound', 'Fatigued']);
export const TRACKER_LIMITS = Object.freeze({
  title: 80,
  name: 80,
  characterName: 120,
  condition: 40,
  conditions: 16,
  combatants: 40,
  encounters: 20,
  bennies: 99,
  wounds: 99,
  fatigue: 99,
  initiative: 99,
  round: 9999,
});
const COUNTERS = new Set(['bennies', 'wounds', 'fatigue']);

export function storageKey(campaignId) {
  return `sm-table-tracker-v1:${campaignId}`;
}

export function createClock(read = Date.now) {
  let last = 0;
  return () => {
    const next = Math.max(Number(read()) || 0, last + 1);
    last = next;
    return next;
  };
}

export function createIds(random) {
  const part = () => {
    if (random) return Math.floor(random() * 0xffffffff).toString(16).padStart(8, '0');
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  };
  return {
    encounter: () => `enc-${part()}${part()}`,
    combatant: () => `cbt-${part()}${part()}`,
  };
}

function fail(message) {
  throw new Error(message);
}

function requireKey(value, label) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{7,79}$/.test(value)) fail(`${label} is invalid.`);
  return value;
}

function requireCharacterId(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 80 || /[\s<>]/.test(value)) fail('Choose a character linked to this campaign.');
  return value;
}

function requireText(value, max, emptyMessage) {
  if (typeof value !== 'string') fail(emptyMessage);
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) fail(emptyMessage);
  if (text.length > max || /[<>]/.test(text)) fail(`Use ${max} characters or fewer.`);
  return text;
}

function requireInt(value, min, max, label) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) fail(`${label} is invalid.`);
  return value;
}

function cleanCondition(value) {
  if (typeof value !== 'string') fail('Enter a condition.');
  const label = value.trim().replace(/\s+/g, ' ');
  if (!label) fail('Enter a condition.');
  if (label.length > TRACKER_LIMITS.condition || /[<>]/.test(label)) fail(`Use ${TRACKER_LIMITS.condition} characters or fewer.`);
  return label;
}

function renumber(combatants) {
  return [...combatants]
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || a.combatantKey.localeCompare(b.combatantKey))
    .map((row, order) => ({...row, order}));
}

function sameLabel(left, right) {
  return left.toLowerCase() === right.toLowerCase();
}

export function emptyDocument(campaignId) {
  return {version: TRACKER_VERSION, campaignId, activeEncounterKey: '', encounters: [], pending: {}};
}

export function validateEncounterSnapshot(input) {
  if (!input || typeof input !== 'object') fail('Tracker encounter is invalid.');
  const encounterKey = requireKey(input.encounterKey, 'Encounter');
  const title = requireText(input.title, TRACKER_LIMITS.title, 'Enter an encounter title.');
  const round = requireInt(input.round, 1, TRACKER_LIMITS.round, 'Round');
  const clientUpdatedAt = requireInt(input.clientUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 'Update time');
  if (!Array.isArray(input.combatants) || input.combatants.length > TRACKER_LIMITS.combatants) fail('Tracker encounter is invalid.');
  const seenKeys = new Set();
  const seenCharacters = new Set();
  const combatants = input.combatants.map(row => {
    if (!row || typeof row !== 'object') fail('Tracker encounter is invalid.');
    const combatantKey = requireKey(row.combatantKey, 'Combatant');
    if (seenKeys.has(combatantKey)) fail('Tracker encounter is invalid.');
    seenKeys.add(combatantKey);
    const source = (row.source === 'character' || row.source === 'named') ? row.source : fail('Tracker encounter is invalid.');
    const characterId = row.characterId ? requireCharacterId(row.characterId) : null;
    if (source === 'character' && !characterId) fail('Choose a character linked to this campaign.');
    if (source === 'named' && characterId) fail('Tracker encounter is invalid.');
    if (characterId && seenCharacters.has(characterId)) fail('That character is already in this encounter.');
    if (characterId) seenCharacters.add(characterId);
    const conditions = [];
    if (!Array.isArray(row.conditions) || row.conditions.length > TRACKER_LIMITS.conditions) fail('Tracker encounter is invalid.');
    for (const condition of row.conditions) {
      const label = cleanCondition(condition);
      if (conditions.some(item => sameLabel(item, label))) fail('That condition is already listed.');
      conditions.push(label);
    }
    return {
      combatantKey,
      characterId,
      name: requireText(row.name, source === 'character' ? TRACKER_LIMITS.characterName : TRACKER_LIMITS.name, 'Enter a creature name.'),
      source,
      initiative: requireInt(row.initiative, -TRACKER_LIMITS.initiative, TRACKER_LIMITS.initiative, 'Initiative'),
      order: requireInt(row.order, 0, TRACKER_LIMITS.combatants, 'Turn order'),
      bennies: requireInt(row.bennies, 0, TRACKER_LIMITS.bennies, 'Bennies'),
      wounds: requireInt(row.wounds, 0, TRACKER_LIMITS.wounds, 'Wounds'),
      fatigue: requireInt(row.fatigue, 0, TRACKER_LIMITS.fatigue, 'Fatigue'),
      conditions,
    };
  });
  const activeCombatantKey = input.activeCombatantKey === '' ? '' : requireKey(input.activeCombatantKey, 'Turn');
  if (activeCombatantKey && !seenKeys.has(activeCombatantKey)) fail('The current turn does not match a combatant.');
  return {encounterKey, title, round, activeCombatantKey, clientUpdatedAt, combatants: renumber(combatants)};
}

export function validateDocument(input, campaignId) {
  if (!input || input.version !== TRACKER_VERSION || input.campaignId !== campaignId || !Array.isArray(input.encounters)) return emptyDocument(campaignId);
  const encounters = [];
  for (const row of input.encounters.slice(0, TRACKER_LIMITS.encounters)) {
    try { encounters.push(validateEncounterSnapshot(row)); } catch { /* Drop one corrupt encounter and keep the rest. */ }
  }
  const pending = {};
  if (input.pending && typeof input.pending === 'object') {
    for (const encounter of encounters) {
      if (input.pending[encounter.encounterKey] === encounter.clientUpdatedAt) pending[encounter.encounterKey] = encounter.clientUpdatedAt;
    }
  }
  const activeEncounterKey = encounters.some(row => row.encounterKey === input.activeEncounterKey) ? input.activeEncounterKey : (encounters[0]?.encounterKey || '');
  return {version: TRACKER_VERSION, campaignId, activeEncounterKey, encounters, pending};
}

export function readStored(storage, campaignId) {
  try {
    const raw = storage.getItem(storageKey(campaignId));
    if (!raw) return emptyDocument(campaignId);
    return validateDocument(JSON.parse(raw), campaignId);
  } catch {
    return emptyDocument(campaignId);
  }
}

export function writeStored(storage, document) {
  storage.setItem(storageKey(document.campaignId), JSON.stringify(document));
}

export function wireEncounter(encounter) {
  const snapshot = validateEncounterSnapshot(encounter);
  return {
    ...snapshot,
    combatants: snapshot.combatants.map(row => {
      if (!row.characterId) {
        const {characterId, ...rest} = row;
        return rest;
      }
      return row;
    }),
  };
}

function touch(encounter, now, patch) {
  const stamped = Number(now()) || 0;
  const clientUpdatedAt = Math.max(stamped, (encounter.clientUpdatedAt || 0) + 1);
  return validateEncounterSnapshot({...encounter, ...patch, clientUpdatedAt});
}

function findCombatant(encounter, combatantKey) {
  return renumber(encounter.combatants).find(row => row.combatantKey === combatantKey) || null;
}

function blankCombatant(combatantKey, name, source, characterId) {
  return {combatantKey, characterId, name, source, initiative: 0, order: TRACKER_LIMITS.combatants, bennies: 0, wounds: 0, fatigue: 0, conditions: []};
}

export function applyCommand(encounter, command, now, ids) {
  if (!command || typeof command !== 'object') fail('Tracker encounter is invalid.');
  if (command.type === 'setTitle') {
    const title = requireText(command.title, TRACKER_LIMITS.title, 'Enter an encounter title.');
    if (title === encounter.title) return encounter;
    return touch(encounter, now, {title});
  }
  if (command.type === 'addNamed') {
    if (encounter.combatants.length >= TRACKER_LIMITS.combatants) fail('This encounter is full.');
    const combatant = {...blankCombatant(ids.combatant(), requireText(command.name, TRACKER_LIMITS.name, 'Enter a creature name.'), 'named', null), order: encounter.combatants.length};
    return touch(encounter, now, {combatants: [...encounter.combatants, combatant]});
  }
  if (command.type === 'addCharacter') {
    if (encounter.combatants.length >= TRACKER_LIMITS.combatants) fail('This encounter is full.');
    const characterId = requireCharacterId(command.characterId);
    if (encounter.combatants.some(row => row.characterId === characterId)) fail('That character is already in this encounter.');
    const combatant = {...blankCombatant(ids.combatant(), requireText(command.name, TRACKER_LIMITS.characterName, 'Enter a creature name.'), 'character', characterId), order: encounter.combatants.length};
    return touch(encounter, now, {combatants: [...encounter.combatants, combatant]});
  }
  if (command.type === 'removeCombatant') {
    const rows = renumber(encounter.combatants);
    const index = rows.findIndex(row => row.combatantKey === command.combatantKey);
    if (index < 0) return encounter;
    const combatants = rows.filter(row => row.combatantKey !== command.combatantKey).map((row, order) => ({...row, order}));
    let activeCombatantKey = encounter.activeCombatantKey;
    if (activeCombatantKey === command.combatantKey) activeCombatantKey = combatants[index]?.combatantKey || combatants[combatants.length - 1]?.combatantKey || '';
    return touch(encounter, now, {combatants, activeCombatantKey});
  }
  if (command.type === 'setInitiative') {
    const row = findCombatant(encounter, command.combatantKey);
    if (!row) fail('Combatant is invalid.');
    const initiative = requireInt(command.initiative, -TRACKER_LIMITS.initiative, TRACKER_LIMITS.initiative, 'Initiative');
    if (initiative === row.initiative) return encounter;
    return touch(encounter, now, {combatants: encounter.combatants.map(item => item.combatantKey === row.combatantKey ? {...item, initiative} : item)});
  }
  if (command.type === 'move') {
    const rows = renumber(encounter.combatants);
    const index = rows.findIndex(row => row.combatantKey === command.combatantKey);
    const direction = (command.direction === 1 || command.direction === -1) ? command.direction : fail('Turn order is invalid.');
    const target = index + direction;
    if (index < 0 || target < 0 || target >= rows.length) return encounter;
    const next = rows.slice();
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    return touch(encounter, now, {combatants: next.map((row, order) => ({...row, order}))});
  }
  if (command.type === 'sortByInitiative') {
    const current = renumber(encounter.combatants);
    const ranked = [...current].sort((a, b) => b.initiative - a.initiative || a.order - b.order);
    if (ranked.every((row, index) => row.combatantKey === current[index].combatantKey)) return encounter;
    return touch(encounter, now, {combatants: ranked.map((row, order) => ({...row, order}))});
  }
  if (command.type === 'nextTurn' || command.type === 'previousTurn') {
    const rows = renumber(encounter.combatants);
    if (!rows.length) return encounter;
    const index = rows.findIndex(row => row.combatantKey === encounter.activeCombatantKey);
    if (command.type === 'nextTurn') {
      if (index < 0) return touch(encounter, now, {activeCombatantKey: rows[0].combatantKey});
      if (index < rows.length - 1) return touch(encounter, now, {activeCombatantKey: rows[index + 1].combatantKey});
      if (encounter.round >= TRACKER_LIMITS.round) return encounter;
      return touch(encounter, now, {activeCombatantKey: rows[0].combatantKey, round: encounter.round + 1});
    }
    if (index < 0) return encounter;
    if (index > 0) return touch(encounter, now, {activeCombatantKey: rows[index - 1].combatantKey});
    if (encounter.round <= 1) return encounter;
    return touch(encounter, now, {activeCombatantKey: rows[rows.length - 1].combatantKey, round: encounter.round - 1});
  }
  if (command.type === 'adjust') {
    if (!COUNTERS.has(command.field) || (command.delta !== 1 && command.delta !== -1)) fail('Tracker counter is invalid.');
    const row = findCombatant(encounter, command.combatantKey);
    if (!row) fail('Combatant is invalid.');
    const value = Math.min(TRACKER_LIMITS[command.field], Math.max(0, row[command.field] + command.delta));
    if (value === row[command.field]) return encounter;
    return touch(encounter, now, {combatants: encounter.combatants.map(item => item.combatantKey === row.combatantKey ? {...item, [command.field]: value} : item)});
  }
  if (command.type === 'addCondition') {
    const row = findCombatant(encounter, command.combatantKey);
    if (!row) fail('Combatant is invalid.');
    const label = cleanCondition(command.label);
    if (row.conditions.some(item => sameLabel(item, label))) fail('That condition is already listed.');
    if (row.conditions.length >= TRACKER_LIMITS.conditions) fail('This combatant has the maximum number of conditions.');
    return touch(encounter, now, {combatants: encounter.combatants.map(item => item.combatantKey === row.combatantKey ? {...item, conditions: [...item.conditions, label]} : item)});
  }
  if (command.type === 'removeCondition') {
    const row = findCombatant(encounter, command.combatantKey);
    if (!row) fail('Combatant is invalid.');
    const label = cleanCondition(command.label);
    if (!row.conditions.some(item => sameLabel(item, label))) return encounter;
    return touch(encounter, now, {combatants: encounter.combatants.map(item => item.combatantKey === row.combatantKey ? {...item, conditions: item.conditions.filter(condition => !sameLabel(condition, label))} : item)});
  }
  fail('Tracker encounter is invalid.');
}

export function openEncounter(document, title, now, ids) {
  if (document.encounters.length >= TRACKER_LIMITS.encounters) fail('This campaign already has the maximum number of encounters.');
  const encounter = validateEncounterSnapshot({
    encounterKey: ids.encounter(),
    title: title?.trim() ? title : 'Encounter',
    round: 1,
    activeCombatantKey: '',
    clientUpdatedAt: now(),
    combatants: [],
  });
  return {
    ...document,
    activeEncounterKey: encounter.encounterKey,
    encounters: [...document.encounters, encounter],
    pending: {...document.pending, [encounter.encounterKey]: encounter.clientUpdatedAt},
  };
}

export function selectEncounter(document, encounterKey) {
  if (!document.encounters.some(row => row.encounterKey === encounterKey)) fail('Encounter not found on this device.');
  if (document.activeEncounterKey === encounterKey) return document;
  return {...document, activeEncounterKey: encounterKey};
}

export function updateEncounter(document, encounterKey, command, now, ids) {
  const current = document.encounters.find(row => row.encounterKey === encounterKey);
  if (!current) fail('Encounter not found on this device.');
  const next = applyCommand(current, command, now, ids);
  if (next === current) return document;
  return {
    ...document,
    encounters: document.encounters.map(row => row.encounterKey === encounterKey ? next : row),
    pending: {...document.pending, [encounterKey]: next.clientUpdatedAt},
  };
}

export function mergeEncounter(local, remote) {
  if (!local && !remote) return {action: 'keep', encounter: null};
  if (!remote) return {action: 'push', encounter: local};
  if (!local) return {action: 'pull', encounter: remote};
  if (local.clientUpdatedAt > remote.clientUpdatedAt) return {action: 'push', encounter: local};
  if (remote.clientUpdatedAt > local.clientUpdatedAt) return {action: 'pull', encounter: remote};
  return {action: 'keep', encounter: remote};
}

export function applyDecision(document, decision) {
  if (!decision.encounter) return document;
  const key = decision.encounter.encounterKey;
  const encounters = document.encounters.some(row => row.encounterKey === key)
    ? document.encounters.map(row => row.encounterKey === key ? decision.encounter : row)
    : [...document.encounters, decision.encounter];
  const pending = {...document.pending};
  if (decision.action === 'push') pending[key] = decision.encounter.clientUpdatedAt;
  else delete pending[key];
  return {...document, encounters, pending};
}

export function pendingEncounters(document) {
  return Object.keys(document.pending).sort().flatMap(key => {
    const encounter = document.encounters.find(row => row.encounterKey === key);
    return encounter && encounter.clientUpdatedAt === document.pending[key] ? [encounter] : [];
  });
}

export function ingestRemote(document, remoteEncounters) {
  const remotes = [];
  for (const row of remoteEncounters || []) {
    try { remotes.push(validateEncounterSnapshot(row)); } catch { /* Ignore a corrupt remote row. */ }
  }
  let next = validateDocument(document, document.campaignId);
  const pushes = [];
  const seen = new Set();
  for (const remote of remotes) {
    seen.add(remote.encounterKey);
    const local = next.encounters.find(row => row.encounterKey === remote.encounterKey) || null;
    const decision = mergeEncounter(local, remote);
    next = applyDecision(next, decision);
    if (decision.action === 'push') pushes.push(decision.encounter);
  }
  for (const key of Object.keys(next.pending)) {
    if (seen.has(key)) continue;
    const local = next.encounters.find(row => row.encounterKey === key);
    if (local && local.clientUpdatedAt === next.pending[key]) pushes.push(local);
  }
  if (!next.encounters.some(row => row.encounterKey === next.activeEncounterKey)) {
    next = {...next, activeEncounterKey: next.encounters[0]?.encounterKey || ''};
  }
  return {document: next, pushes};
}
