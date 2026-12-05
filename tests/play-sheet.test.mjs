import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {derivedCombatStats,dieLabel,playLoadMessage,playSheetHref,playSheetView,sourcesFromCatalog,tablePace} from '../play-sheet-model.mjs';

function boot() {
  const context = vm.createContext({document:{addEventListener(){}}, window:{}});
  for (const file of ['data.js', 'settings.js', 'app.js']) vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  return {
    app: vm.runInContext('app', context),
    swade: vm.runInContext('SWADE', context),
    settings: vm.runInContext('SETTINGS', context),
  };
}
function sources(bootState, character) {
  return sourcesFromCatalog(bootState.swade, bootState.settings, character.setting);
}
function plain(value) { return JSON.parse(JSON.stringify(value)); }
function expectSheet(bootState) {
  const stats = bootState.app.getDerivedStats();
  assert.deepEqual(plain(derivedCombatStats(bootState.app.character, sources(bootState, bootState.app.character))), plain(stats));
  return stats;
}

test('die labels and table pace follow core wound and fatigue penalties', () => {
  assert.equal(dieLabel(0), '—');
  assert.equal(dieLabel(8), 'd8');
  assert.deepEqual(tablePace(6, {wounds:1, fatigue:1, incapacitated:false}), {pace:4, penalty:2, down:false});
  assert.deepEqual(tablePace(6, {wounds:3, fatigue:2, incapacitated:false}), {pace:1, penalty:5, down:false});
  assert.deepEqual(tablePace(6, {wounds:1, fatigue:0, incapacitated:true}), {pace:0, penalty:1, down:true});
});

test('play sheet derived stats match the character sheet', () => {
  const state = boot();
  const base = expectSheet(state);
  assert.equal(base.pace, 6);
  assert.equal(base.parry, 2);
  assert.equal(base.toughness, 4);
  assert.equal(base.runDie, 6);

  state.app.character = {...state.app.character, race:'aquarian'};
  const aquatic = expectSheet(state);
  assert.equal(aquatic.pace, 5);
  assert.equal(aquatic.runDie, 4);
  assert.equal(aquatic.toughness, 5);

  state.app.character = {...state.app.character, race:'dwarf', hindrances:['small'], edges:['fleetFooted', 'brawny', 'brawler']};
  const mixed = expectSheet(state);
  assert.equal(mixed.pace, 7);
  assert.equal(mixed.runDie, 10);
  assert.ok(mixed.toughness >= 4);

  state.app.character = {...state.app.character, race:null, hindrances:['slowMajor', 'elderly'], edges:[], attributes:{...state.app.character.attributes, vigor:8}, skills:{...state.app.character.skills, fighting:8}, gear:[{id:'shieldMedium', name:'Shield', qty:1, parryBonus:2}, {id:'leatherArmor', name:'Leather', qty:1, armor:1}]};
  const armed = expectSheet(state);
  assert.equal(armed.parry, 8);
  assert.equal(armed.toughness, 6);
  assert.equal(armed.armorBonus, 1);
  assert.equal(armed.pace, 2);

  state.app.character = {...state.app.character, setting:'deadlands', race:state.app.getRaces()[0].id, hindrances:[], edges:[], gear:[]};
  expectSheet(state);
  state.app.character = {...state.app.character, setting:null, race:'saurian', hindrances:['youngMinor'], edges:[]};
  expectSheet(state);
});

test('play sheet lists attribute and skill dice and hides untrained skills', () => {
  const state = boot();
  state.app.character.name = 'Mara';
  state.app.character.concept = ' River scout ';
  state.app.character.attributes = {...state.app.character.attributes, agility:8, vigor:6};
  state.app.character.skills = {...state.app.character.skills, notice:6, fighting:0, customScout:8};
  const view = playSheetView({version:1, character:state.app.character}, sources(state, state.app.character));
  assert.equal(view.name, 'Mara');
  assert.equal(view.concept, 'River scout');
  assert.deepEqual(view.attributes.find(item => item.id === 'agility'), {id:'agility', name:'Agility', die:'d8'});
  assert.equal(view.attributes.find(item => item.id === 'vigor').die, 'd6');
  assert.equal(view.skills.find(item => item.id === 'notice').die, 'd6');
  assert.equal(view.skills.some(item => item.id === 'fighting'), false);
  assert.equal(view.skills.find(item => item.id === 'customScout').die, 'd8');
  assert.throws(() => playSheetView(null), /Missing character/);
});

test('campaign link is only for a ready Savage Worlds character', () => {
  assert.equal(playSheetHref({system:'savageWorlds', campaignId:'camp&1', myCharacter:{state:'ready'}}), '/play?campaign=camp%261');
  assert.equal(playSheetHref({system:'dnd5e', campaignId:'camp', myCharacter:{state:'ready'}}), '');
  assert.equal(playSheetHref({system:'savageWorlds', campaignId:'camp', myCharacter:{state:'NO_CHARACTER'}}), '');
  assert.equal(playLoadMessage({data:{code:'NO_CHARACTER'}}), 'This campaign does not have your character attached yet.');
  assert.match(playLoadMessage({}), /could not be opened/);
});

test('play controls use large tap targets', () => {
  const css = readFileSync(new URL('../play-sheet.css', import.meta.url), 'utf8');
  assert.match(css, /button\.play-hit\s*\{[^}]*min-height:\s*56px/s);
  assert.match(css, /button\.play-condition\s*\{[^}]*min-height:\s*76px/s);
});
