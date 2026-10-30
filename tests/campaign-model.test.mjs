import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {newWorld} from '../builder-model.mjs';
import {newAtlas} from '../map-atlas.mjs';
import {newDndCharacter} from '../dnd-model.mjs';
import {fresh} from '../pathfinder-model.mjs';
import equipment from '../pathfinder-data/equipment.json' with {type:'json'};
import {CAMPAIGN_LIMITS,newCampaignDocument,validateCampaignDocument,validateCampaignCharacterSnapshot} from '../campaign-model.mjs';

const world=()=>{const w=newWorld();w.name='Étoile — 星';w.rules.base='dnd5e';w.rules.edition='2024';w.secrets='The prince is a dragon.';return w;};
const document=()=>newCampaignDocument(world());
function savageFixtures(){const context=vm.createContext({document:{addEventListener(){}},window:{}});for(const file of ['data.js','settings.js','app.js'])vm.runInContext(readFileSync(new URL('../'+file,import.meta.url),'utf8'),context);return JSON.parse(vm.runInContext('JSON.stringify([null,...Object.keys(SETTINGS)].map(setting=>{app.character=createDefaultCharacter();app.character.setting=setting;app.character.name="Keeper";app.character.gear=Object.values(app.getGearCategories()).flat().map(g=>({...g,qty:1}));return {version:1,character:app.character}}))',context));}
test('canonical world, adventures, scene private/public text, and incomplete draft remain literal',()=>{
 const d=document();d.adventures=[{id:'one',title:'Act I'}];d.scenes=[{id:'gate',adventureId:'one',title:'The gate',notes:'<script>secret()</script>\n& private',playerText:'A quiet gate.'}];assert.equal(validateCampaignDocument(d),d);const source=world();const copy=newCampaignDocument(source);source.secrets='Changed';assert.equal(copy.world.secrets,'The prince is a dragon.');const draft=newCampaignDocument(newWorld());assert.throws(()=>validateCampaignDocument(draft));assert.equal(validateCampaignDocument(draft,{draft:true}),draft);
});
test('current original native Savage Worlds backups accept every actual setting gear catalogue',()=>{
 for(const snapshot of savageFixtures()){assert.equal(validateCampaignCharacterSnapshot(snapshot,'savageWorlds'),snapshot);const d=newCampaignDocument();d.name='Savage';d.rules.base='savageWorlds';d.rules.setting=snapshot.character.setting||'core';d.characters=[{id:'hero',name:snapshot.character.name,system:'savageWorlds',mode:'current',snapshot}];assert.equal(validateCampaignDocument(d),d);}
});
test('completed current D&D and Pathfinder native sources validate without redaction',()=>{
 const c=newDndCharacter();c.name='Aster';c.skills=['Athletics','Perception'];c.notes='Private journal';validateCampaignCharacterSnapshot({version:1,system:'dnd5e',character:c},'dnd5e');
 const p={...fresh(),name:'Keeper',background:'Warrior',boosts:{ancestry:['str','con'],background:['str','dex'],class:['str'],free:['str','dex','con','wis']},inventory:[equipment.find(r=>r.name==='Longsword')],notes:'Private notes'};validateCampaignCharacterSnapshot({version:1,system:'pathfinder2e',character:p},'pathfinder2e');
 const d=document();d.characters=[{id:'aster',name:c.name,system:'dnd5e',mode:'current',snapshot:{version:1,system:'dnd5e',character:c}}];validateCampaignDocument(d);assert.equal(d.characters[0].snapshot.character.notes,'Private journal');
});
test('game and known edition mismatches reject instead of converting',()=>{
 const snapshot=savageFixtures().find(s=>s.character.setting==='pathfinder');const d=document();d.rules.base='pathfinder2e';d.world=null;d.characters=[{id:'hero',name:snapshot.character.name,system:'savageWorlds',mode:'current',snapshot}];assert.throws(()=>validateCampaignDocument(d),/match/);d.rules.base='savageWorlds';d.rules.setting='deadlands';assert.throws(()=>validateCampaignDocument(d),/match/);d.rules.setting='pathfinder';validateCampaignDocument(d);
 const c=newDndCharacter();c.name='Aster';c.skills=['Athletics','Perception'];d.rules.base='dnd5e';d.rules.setting='';d.rules.edition='2014';d.characters=[{id:'hero',name:c.name,system:'dnd5e',mode:'current',snapshot:{version:1,system:'dnd5e',character:c}}];assert.throws(()=>validateCampaignDocument(d),/match/);
});
test('native snapshots reject incomplete, malformed, hidden metadata, and unknown fields',()=>{
 const c=newDndCharacter();assert.throws(()=>validateCampaignCharacterSnapshot({version:1,system:'dnd5e',character:c},'dnd5e'));c.name='Aster';c.skills=['Athletics','Perception'];for(const patch of [{ownerId:'private'},{unexpected:'value'},{script:'alert(1)'}])assert.throws(()=>validateCampaignCharacterSnapshot({version:1,system:'dnd5e',character:{...c,...patch}},'dnd5e'));
 const sw=savageFixtures()[0];sw.character.attributes.vigor=5;assert.throws(()=>validateCampaignCharacterSnapshot(sw,'savageWorlds'));
});
test('strict canonical keys, safe prototype, depth, and unknown schemas reject',()=>{
 for(const alter of [d=>d.version=3,d=>d.id='account-locator',d=>d.storageId='hidden',d=>d.rules.url='https://secret.invalid',d=>d.records=[{}],d=>d.sessions=[{}],d=>Object.defineProperty(d,'__proto__',{value:{polluted:true},enumerable:true}),d=>d.name='x'.repeat(161),d=>d.adventures=[{id:'../escape',title:'Oops'}],d=>d.scenes=[{id:'a',adventureId:'missing',title:'Oops',notes:'',playerText:''}],d=>d.adventures=[{id:'a',title:'A'},{id:'a',title:'B'}]]){const d=document();alter(d);assert.throws(()=>validateCampaignDocument(d));}
 const d=document();let nested={};let node=nested;for(let i=0;i<30;i++)node=node.x={};d.world.playStyle.table=nested;assert.throws(()=>validateCampaignDocument(d),/deeply/);const bad=Object.create({secret:'hidden'});Object.assign(bad,document());assert.throws(()=>validateCampaignDocument(bad));
});
function map(id='map'){return {id,name:'Map',category:'c'.repeat(160),caption:'Artist: me',type:'image/png',size:16,atlas:newAtlas(id),assetPath:`assets/maps/${id}.png`};}
test('atlas parents, target maps, and section/custom world references resolve and geometry validates',()=>{
 const d=document();d.world.customFields=[{id:'moon',label:'Moon',value:'Hidden'}];const a=map('a'),b=map('b');b.atlas.parentMapId='a';a.atlas.markers=[{id:'m',x:.5,y:.2,name:'Moon',type:'Landmark',layerId:'secrets',public:false,notes:'Public',gmNotes:'Secret',targetMapId:'b',worldField:'custom:moon'}];d.maps=[a,b];validateCampaignDocument(d);a.atlas.markers[0].worldField='section:history';validateCampaignDocument(d);a.atlas.markers[0].worldField='custom:missing';assert.throws(()=>validateCampaignDocument(d));a.atlas.markers[0].worldField='';a.atlas.markers[0].x=2;assert.throws(()=>validateCampaignDocument(d));a.atlas.markers[0].x=.5;a.atlas.parentMapId='b';assert.throws(()=>validateCampaignDocument(d),/loop/);a.atlas.parentMapId='missing';assert.throws(()=>validateCampaignDocument(d),/references/);
});
test('map file/count/aggregate and record count limits are enforced at boundaries',()=>{
 const d=document();d.maps=Array.from({length:CAMPAIGN_LIMITS.maps},(_,i)=>map('map-'+i));validateCampaignDocument(d);d.maps.push(map('extra'));assert.throws(()=>validateCampaignDocument(d));d.maps=[map()];d.maps[0].size=CAMPAIGN_LIMITS.mapBytes;validateCampaignDocument(d);d.maps[0].size++;assert.throws(()=>validateCampaignDocument(d));d.maps=Array.from({length:10},(_,i)=>({...map('map-'+i),size:CAMPAIGN_LIMITS.mapBytes}));validateCampaignDocument(d);d.maps.push(map('extra'));assert.throws(()=>validateCampaignDocument(d),/200 MB/);d.maps=[];d.adventures=Array.from({length:101},(_,i)=>({id:'a-'+i,title:'Act'}));assert.throws(()=>validateCampaignDocument(d));
});
test('optional v2 source attribution is informational, exact, portable, and bounded',()=>{
 const d=document();d.version=2;d.provenance={masterUuid:'00000000-0000-4000-8000-000000000001',revision:7,name:'The original master',createdAt:1792296000000};validateCampaignDocument(d);const legacy=structuredClone(d);legacy.version=1;assert.throws(()=>validateCampaignDocument(legacy),/fields/);
 for(const alter of [p=>p.masterUuid='account-master-id',p=>p.revision=0,p=>p.revision=101,p=>p.revision=1.5,p=>p.name='',p=>p.name='x'.repeat(161),p=>p.createdAt=-1,p=>p.createdAt=1.5,p=>p.createdAt=8640000000000001,p=>p.createdAt=Infinity,p=>p.extra='hidden',p=>p.accountId='another-owner',p=>p.masterId='account-master-id']){const copy=structuredClone(d);alter(copy.provenance);assert.throws(()=>validateCampaignDocument(copy));}
});
