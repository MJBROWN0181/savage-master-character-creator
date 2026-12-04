import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newCreature,starterGroups,creatureField,creatureGroup,creatureAbility,validateCreature,creatureIssues,creatureBackup,readCreatureBackup,moveRow} from '../creature-model.mjs';
const valid=()=>({...newCreature(),name:'Lantern Moth',rules:{base:'original',name:'Moonlight Stories',edition:'Home rules',approach:'Narrative',notes:''}});

test('creatures require a rule foundation and accept arbitrary custom statistics and play styles',()=>{
  const c=newCreature();assert.ok(creatureIssues(c).length);assert.throws(()=>validateCreature(c));
  c.name='Lantern Moth';c.rules.base='original';assert.throws(()=>validateCreature(c),/Name your rule set/);
  c.rules.name='Moonlight Stories';c.rules.approach='Resolve with songs and glass tokens';c.groups=[creatureGroup('Resonance',[creatureField('Moonlight','Three silver notes'),creatureField('Flight','Between remembered places')])];
  c.abilities=[{...creatureAbility(),name:'Wake the Lanterns',category:'Chorus',text:'Spend a verse to light forgotten paths.',gmNotes:'Only a promise can silence the song.'}];
  assert.equal(validateCreature(c),c);c.groups[0].fields=moveRow(c.groups[0].fields,c.groups[0].fields[1].id,-1);assert.equal(c.groups[0].fields[0].label,'Flight');
});
test('starter sheets supply fresh editable labels without invented statistics',()=>{
  const expected={savageWorlds:'Toughness',dnd5e:'Challenge Rating',pathfinder2e:'Fortitude',original:'Statistic'};
  for(const [base,label]of Object.entries(expected)){const a=starterGroups(base),b=starterGroups(base);assert.ok(a.some(g=>g.fields.some(f=>f.label===label)));assert.ok(a.every(g=>g.fields.every(f=>f.value==='')));assert.notEqual(a[0].id,b[0].id);}
  const c=valid();c.groups=starterGroups('savageWorlds');c.groups[0].label='Completely renamed';c.groups[0].fields[0].label='Astral form';c.groups[0].fields[0].value='Neither flesh nor stone';c.rules.base='dnd5e';assert.doesNotThrow(()=>validateCreature(c));assert.equal(c.groups[0].fields[0].value,'Neither flesh nor stone');
  c.groups=[];assert.doesNotThrow(()=>validateCreature(c));
});
test('portable creature backups preserve full private writing but strip account links and authority',()=>{
  const c=valid();c.gmNotes='PRIVATE secret\nwith Unicode 🦋';c.links={worlds:['world-one'],campaigns:['campaign-one']};c.groups=[creatureGroup('',[creatureField('', 'Unfinished draft')])];
  const backup=creatureBackup(c),restored=readCreatureBackup({...backup,editor:{id:'other-account',ownerScope:'foreign',baseRevision:99}});
  assert.equal(restored.gmNotes,c.gmNotes);assert.deepEqual(restored.links,{worlds:[],campaigns:[]});assert.deepEqual(c.links,{worlds:['world-one'],campaigns:['campaign-one']});assert.equal(restored.groups[0].fields[0].value,'Unfinished draft');assert.ok(!Object.hasOwn(restored,'editor'));assert.throws(()=>readCreatureBackup({version:1,kind:'savage-master-world',world:c}));
});
test('creature validation rejects malformed fields, duplicate IDs, executable-shaped imports, and oversized data',()=>{
  const c=valid();c.groups=starterGroups('dnd5e');
  const cases=[x=>x.groups[0].fields[0].value={},x=>x.groups[0].fields[0].multiline='false',x=>x.groups.push(structuredClone(x.groups[0])),x=>x.links.worlds=['a','a'],x=>x.groups[0].fields[0].script='alert(1)',x=>x.ownerId='foreign',x=>x.gmNotes='x'.repeat(30001),x=>x.groups[0].fields[0].value='x'.repeat(10001)];
  for(const mutate of cases){const x=structuredClone(c);mutate(x);assert.throws(()=>validateCreature(x));}
  const polluted=JSON.parse(JSON.stringify(c).replace('"version":1','"version":1,"__proto__":{"polluted":true}'));assert.throws(()=>validateCreature(polluted));assert.equal({}.polluted,undefined);
  c.groups=Array.from({length:30},()=>creatureGroup('Heavy',Array.from({length:10},()=>creatureField('Text','界'.repeat(9500)))));assert.throws(()=>validateCreature(c));
});
