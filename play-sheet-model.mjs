// Read-only view of a saved Savage Worlds character, plus the Pace the table
// is using after Wounds and Fatigue. Derived numbers follow the character
// sheet so a player sees the same Pace, Parry, and Toughness they already built.

const FALLBACK_ATTRIBUTES = Object.freeze([
  {id:'agility', name:'Agility'},
  {id:'smarts', name:'Smarts'},
  {id:'spirit', name:'Spirit'},
  {id:'strength', name:'Strength'},
  {id:'vigor', name:'Vigor'},
]);

export function dieLabel(sides) {
  if (!sides) return '—';
  return 'd' + sides;
}

export function sourcesFromCatalog(swade, settings, settingId) {
  if (!swade?.RACES || !swade?.HINDRANCES || !swade?.ATTRIBUTES || !swade?.SKILLS) return null;
  const setting = settingId && settings ? settings[settingId] || null : null;
  const settingHasHuman = setting?.RACES?.some(race => race.name?.toLowerCase() === 'human');
  const coreRaces = settingHasHuman ? swade.RACES.filter(race => race.name?.toLowerCase() !== 'human') : swade.RACES;
  return {
    races: setting?.RACES ? [...setting.RACES, ...coreRaces] : swade.RACES,
    hindrances: setting?.HINDRANCES ? [...swade.HINDRANCES, ...setting.HINDRANCES] : swade.HINDRANCES,
    attributes: swade.ATTRIBUTES,
    skills: swade.SKILLS,
  };
}

export function derivedCombatStats(character, sources) {
  const races = sources?.races || [];
  const hindrances = sources?.hindrances || [];
  const race = races.find(item => item.id === character?.race) || null;
  let pace = 6;
  let runDie = 6;
  const fighting = character?.skills?.fighting || 0;
  const vigor = character?.attributes?.vigor ?? 4;
  let parry = 2 + Math.floor(fighting / 2);
  let toughness = 2 + Math.floor(vigor / 2);
  let size = 0;
  let armorBonus = 0;
  if (race) {
    for (const ability of race.abilities || []) {
      if (ability.type === 'pace_set') pace = ability.value;
      if (ability.type === 'pace_modifier') pace += ability.value;
      if (ability.type === 'run_die') runDie = ability.value;
      if (ability.type === 'toughness_bonus') toughness += ability.value;
      if (ability.type === 'size_modifier') { size += ability.value; toughness += ability.value; }
    }
  }
  const ids = character?.hindrances || [];
  if (ids.includes('small')) { size -= 1; toughness -= 1; }
  if (ids.includes('slowMinor')) { pace = 5; runDie = 4; }
  if (ids.includes('slowMajor')) { pace = 4; runDie = 4; }
  if (ids.includes('elderly') && hindrances.find(item => item.id === 'elderly')?.special) pace -= 1;
  for (const id of ids) {
    const hindrance = hindrances.find(item => item.id === id);
    if (!hindrance?.special) continue;
    if (hindrance.special.paceModifier) pace += hindrance.special.paceModifier;
    if (hindrance.special.paceSet) pace = hindrance.special.paceSet;
    if (hindrance.special.runDie) runDie = hindrance.special.runDie;
  }
  const edges = character?.edges || [];
  if (edges.includes('fleetFooted')) { pace += 2; runDie = 10; }
  if (edges.includes('brawny')) { size += 1; toughness += 1; }
  if (edges.includes('brawler')) toughness += 1;
  const gear = character?.gear || [];
  parry += Math.max(0, ...gear.map(item => item.parryBonus || 0));
  for (const item of gear) if (item.armor) armorBonus = Math.max(armorBonus, item.armor);
  return {pace, runDie, parry, toughness, size, armorBonus};
}

export function tablePace(builtPace, live) {
  const penalty = (live?.wounds || 0) + (live?.fatigue || 0);
  if ((live?.wounds || 0) > 3) return {pace:0, penalty, down:true};
  return {pace:Math.max(1, builtPace - penalty), penalty, down:false};
}

export function playSheetView(snapshot, sources) {
  const character = snapshot?.character;
  if (!character || typeof character !== 'object') throw new Error('Missing character');
  const stats = derivedCombatStats(character, sources);
  const attributes = (sources?.attributes || FALLBACK_ATTRIBUTES).map(attribute => ({
    id: attribute.id,
    name: attribute.name,
    die: dieLabel(character.attributes?.[attribute.id]),
  }));
  const skills = [];
  const seen = new Set();
  for (const skill of sources?.skills || []) {
    seen.add(skill.id);
    const sides = character.skills?.[skill.id] || 0;
    if (sides > 0) skills.push({id:skill.id, name:skill.name, die:dieLabel(sides)});
  }
  for (const [id, sides] of Object.entries(character.skills || {})) {
    if (seen.has(id) || !sides) continue;
    skills.push({id, name:id, die:dieLabel(sides)});
  }
  return {
    name: typeof character.name === 'string' && character.name.trim() ? character.name.trim() : 'Character',
    concept: typeof character.concept === 'string' ? character.concept.trim() : '',
    attributes,
    skills,
    pace: stats.pace,
    parry: stats.parry,
    toughness: stats.toughness,
    armor: stats.armorBonus,
    runDie: dieLabel(stats.runDie),
  };
}

export function playLoadMessage(error) {
  const code = error?.data?.code;
  return ({
    SIGN_IN_REQUIRED: 'Sign in to open your play sheet.',
    NO_CHARACTER: 'This campaign does not have your character attached yet.',
    CAMPAIGN_UNAVAILABLE: 'This campaign is unavailable on this account.',
    CAMPAIGN_SYSTEM_REQUIRED: 'Your Game Master needs to choose Savage Worlds for this campaign.',
    SYSTEM_MISMATCH: 'This play sheet is for Savage Worlds characters.',
    CHARACTER_UNAVAILABLE: 'Your character could not be opened.',
    INVALID_LOCATOR: 'Open the play sheet from your campaign.',
    INVALID_CHARACTER: 'This character needs review before the play sheet can open it.',
  })[code] || 'The play sheet could not be opened. Check your connection and try again.';
}

export function playSheetHref(data) {
  if (data?.system === 'savageWorlds' && data.myCharacter?.state === 'ready' && data.campaignId) {
    return '/play?campaign=' + encodeURIComponent(data.campaignId);
  }
  return '';
}
