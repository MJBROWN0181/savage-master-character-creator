import {ruleSets, validateWorld, worldSections} from './builder-model.mjs';
import {validateAtlas, validateMapParents} from './map-atlas.mjs';
import {PREPARATION_LIMITS,validatePreparationGraph} from './campaign-preparation.mjs';

export const CAMPAIGN_LIMITS=Object.freeze({maps:50,mapBytes:20*1024*1024,assetBytes:200*1024*1024,adventures:100,scenes:500,records:PREPARATION_LIMITS.records,sessions:PREPARATION_LIMITS.sessions,characters:50,documentBytes:16*1024*1024,characterBytes:200000,files:800,archiveBytes:240*1024*1024,expandedBytes:240*1024*1024,textFileBytes:20*1024*1024});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identifier=/^[A-Za-z0-9_-]{1,120}$/;
const forbidden=new Set(['__proto__','prototype','constructor']);
const sensitive=/^(?:_id|ownerId|ownerScope|userId|accountId|storageId|worldId|campaignId|token|inviteToken|accessToken|refreshToken|password|secretKey|url|assetUrl|downloadUrl|script|macro|javascript|onload|onclick)$/i;
const fail=message=>{throw new Error(message||'Invalid campaign document.');};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const text=(value,max)=>typeof value==='string'&&value.length<=max;
const id=value=>typeof value==='string'&&identifier.test(value)&&!forbidden.has(value);
function keys(value,allowed,required=allowed){if(!record(value)||Object.keys(value).some(k=>!allowed.includes(k))||required.some(k=>!Object.hasOwn(value,k)))fail('Unexpected or missing campaign fields.');}
function safeTree(value,depth=0,seen=new Set()){
 if(depth>20)fail('Campaign data is nested too deeply.');
 if(value===null||typeof value==='string'||typeof value==='boolean')return;
 if(typeof value==='number'){if(!Number.isFinite(value))fail();return;}
 if(typeof value!=='object'||seen.has(value)||!Array.isArray(value)&&!record(value))fail('Campaign data must contain plain JSON values.');
 seen.add(value);
 for(const key of Object.keys(value)){
  if(forbidden.has(key)||sensitive.test(key))fail('Account locators, credentials, URLs, and executable metadata are not portable campaign fields.');
  const descriptor=Object.getOwnPropertyDescriptor(value,key);if(!descriptor||!Object.hasOwn(descriptor,'value'))fail();
  safeTree(descriptor.value,depth+1,seen);
 }
 seen.delete(value);
}
function rows(value,max,fields,visit){if(!Array.isArray(value)||value.length>max)fail('Campaign record limit exceeded.');const ids=new Set();for(const row of value){keys(row,fields);if(!id(row.id)||ids.has(row.id))fail('Campaign IDs must be safe and unique.');ids.add(row.id);visit(row);}return ids;}
function only(value,allowed){keys(value,allowed,[]);}
function validateDndKeys(c){
 only(c,['name','setting','rules','className','species','background','level','concept','notes','scores','method','boosts','skills','expertise','equipment','spells','features','languages','ac','hp','currentHp','tempHp','speed','alignment','subclass','armor','shield','defense','acBonus','weapons','spellbook','slotsUsed','starting','inventory','multiclass','land','grantAbilities','pactSlotsUsed','originFeat','order','speciesLineage','slotTotals','castingAbility','concentration','languageChoices','loadoutFromKit']);
 if(c.setting!=='dnd5e'||c.rules!=='srd-5.2.1'||!text(c.name,120)||!c.name.trim()||!Number.isInteger(c.level)||c.level<1||c.level>20)fail('Invalid native 5e character structure.');
 for(const [field,max] of [['concept',10000],['notes',30000],['equipment',10000],['spells',10000],['features',10000],['languages',2000],['alignment',200],['subclass',200],['className',100],['species',100],['background',100],['method',100]])if(!text(c[field],max))fail('Invalid native 5e character text.');
 for(const field of ['scores','boosts'])if(!Array.isArray(c[field])||c[field].length!==6||c[field].some(n=>!Number.isInteger(n)||n<0||n>20))fail('Invalid native 5e abilities.');
 for(const [field,max] of [['skills',18],['expertise',18],['multiclass',11],['weapons',20],['inventory',200],['spellbook',339],['languageChoices',500]])if(c[field]!==undefined&&(!Array.isArray(c[field])||c[field].length>max))fail('Invalid native 5e choice lists.');
 for(const row of c.multiclass||[])only(row,['className','level','subclass','order','land']);
 if(c.grantAbilities)only(c.grantAbilities,['background','origin','species']);
 for(const row of c.weapons||[])only(row,['name','ability','proficient','twoHanded','attackBonus','damageBonus']);
 for(const row of c.inventory||[])only(row,['name','page','quantity','paidCp']);
 if(c.starting)only(c.starting,['mode','kit','method','gmGold','rolls','count','sides','multiplier','flat']);
 for(const row of c.spellbook||[]){only(row,['name','prepared','grants']);if(row.grants)for(const g of Object.values(row.grants))only(g,['prepared']);}
}
function validatePathfinderKeys(c){
 only(c,['setting','name','ancestry','heritage','background','className','level','advancement','skillAdvances','castingState','conditions','totals','quantities','allowanceCp','boosts','ranks','feats','inventory','spellbook','slots','casting','spellRank','armor','weapon','shield','currentHp','tempHp','notes','equipment','spells','concept']);
 if(c.setting!=='pathfinder2e'||!text(c.name,120)||!c.name.trim()||!Number.isInteger(c.level)||c.level<1||c.level>20)fail('Invalid native Pathfinder character structure.');
 for(const field of ['concept','notes','equipment','spells','background','heritage','className','ancestry'])if(!text(c[field],10000))fail('Invalid native Pathfinder text.');
 for(const field of ['feats','inventory','spellbook'])if(!Array.isArray(c[field])||c[field].length>100)fail('Invalid native Pathfinder choice lists.');
 only(c.boosts,['ancestry','background','class','free']);
 only(c.advancement||{},['5','10','15','20']);
 for(const row of c.skillAdvances||[])only(row,['level','skill']);
 if(c.castingState){const s=c.castingState;only(s,['tradition','mode','focusMax','focusUsed','slots','preparations','cantrips','repertoireRanks']);for(const row of Object.values(s.slots||{}))only(row,['max','used']);for(const row of s.preparations||[])only(row,['spellId','rank','used']);}
 if(c.conditions&&Object.keys(c.conditions).length)fail('Unknown Pathfinder condition fields.');
 // The archive layer loads the native engine only for included sources and
 // compares catalogue records deeply; world-only routes need no catalogues.
}
function validateSavageCharacter(c){
 keys(c,['setting','name','concept','race','heritageChoice','attributes','skills','hindrances','edges','gear','funds','hindrancePointsSpent','bonusRules','languages','notes','powers']);
 if(!text(c.name,120)||!c.name.trim()||!text(c.concept,10000)||!text(c.notes,30000)||![null,'deadlands','rifts','pathfinder','pirates'].includes(c.setting)||c.race!==null&&!id(c.race)||c.heritageChoice!==null&&!id(c.heritageChoice))fail('Invalid Savage Worlds character.');
 const dice=[4,6,8,10,12];keys(c.attributes,['agility','smarts','spirit','strength','vigor']);if(Object.values(c.attributes).some(n=>!dice.includes(n)))fail('Invalid Savage Worlds attributes.');
 const skills=['athletics','commonKnowledge','notice','persuasion','stealth','academics','battle','boating','driving','electronics','faith','fighting','focus','gambling','hacking','healing','intimidation','language','occult','performance','piloting','psionics','repair','research','riding','science','shooting','spellcasting','survival','taunt','thievery','weirdScience'];
 keys(c.skills,skills);if(Object.values(c.skills).some(n=>![0,...dice].includes(n)))fail('Invalid Savage Worlds skills.');
 keys(c.hindrancePointsSpent,['attributes','edges','skills']);if(Object.values(c.hindrancePointsSpent).some(n=>!Number.isInteger(n)||n<0||n>4)||!Number.isFinite(c.funds)||c.funds<0||c.funds>1e9)fail('Invalid Savage Worlds creation values.');
 for(const field of ['hindrances','edges','bonusRules','languages'])if(!Array.isArray(c[field])||c[field].length>100||new Set(c[field]).size!==c[field].length||c[field].some(v=>!id(v)))fail('Invalid Savage Worlds choices.');
 if(!Array.isArray(c.gear)||c.gear.length>200||!Array.isArray(c.powers)||c.powers.length>100)fail();
 for(const g of c.gear){keys(g,['id','name','qty','damage','cost','weight','notes','range','armor','coverage','parryBonus','ap','rof','shots'],['id','name','qty']);if(!id(g.id)||!text(g.name,200)||!Number.isInteger(g.qty)||g.qty<1||g.qty>10000)fail('Invalid Savage Worlds equipment.');for(const k of ['damage','notes','range','coverage'])if(g[k]!==undefined&&!text(g[k],10000))fail();for(const k of ['cost','weight','armor','parryBonus','ap','rof','shots'])if(g[k]!==undefined&&(!Number.isFinite(g[k])||g[k]<0||g[k]>1e9))fail();}
 for(const p of c.powers){keys(p,['id','trapping']);if(!id(p.id)||!text(p.trapping,2000))fail('Invalid Savage Worlds powers.');}
}
// Synchronous portable structure only. Archive creation/reading performs full
// per-engine checks asynchronously; account handlers also use validateForEdit.
export function validateCampaignCharacterSnapshot(snapshot,system){
 safeTree(snapshot);keys(snapshot,['version','system','character'],['version','character']);
 if(snapshot.version!==1||!['savageWorlds','dnd5e','pathfinder2e'].includes(system)||snapshot.system!==undefined&&snapshot.system!==system||system!=='savageWorlds'&&snapshot.system!==system||new TextEncoder().encode(JSON.stringify(snapshot)).length>CAMPAIGN_LIMITS.characterBytes)fail('Invalid native character backup.');
 const c=snapshot.character;
 if(system==='dnd5e')validateDndKeys(c);
 else if(system==='pathfinder2e')validatePathfinderKeys(c);
 else validateSavageCharacter(c);
 return snapshot;
}
export function campaignSystemMatches(rules,system,snapshot){
 if(rules.base!==system)return false;
 if(system==='savageWorlds')return !rules.setting||rules.setting===(snapshot?.character?.setting||'core');
 if(system==='dnd5e')return !rules.edition||/^(?:2024|revised 2024|srd[- ]5\.2\.1)$/i.test(rules.edition.trim());
 return system==='pathfinder2e'&&(!rules.edition||/^(?:remaster|remastered|2e remaster|pathfinder 2e remastered)$/i.test(rules.edition.trim()));
}
export function newCampaignDocument(world=null){
 if(world!==null){safeTree(world);validateWorld(world,{draft:true});}
 return {version:1,kind:'savage-master-campaign',id:crypto.randomUUID(),name:world?.name||'',rules:{base:world?.rules.base||'',name:world?.rules.name||'',edition:world?.rules.edition||'',setting:''},world:world===null?null:structuredClone(world),adventures:[],scenes:[],records:[],sessions:[],maps:[],characters:[]};
}
export function validateCampaignDocument(doc,{draft=false}={}){
 safeTree(doc);const rootFields=['version','kind','id','name','rules','world','adventures','scenes','records','sessions','maps','characters'];keys(doc,doc.version===2?[...rootFields,'provenance']:rootFields,rootFields);
 if(![1,2].includes(doc.version)||doc.kind!=='savage-master-campaign'||!uuid.test(doc.id)||!text(doc.name,160)||!draft&&!doc.name.trim())fail('Choose a valid version 1 or 2 Savage Master campaign document.');
 if(doc.provenance!==undefined){const p=doc.provenance;keys(p,['masterUuid','revision','name','createdAt']);if(!uuid.test(p.masterUuid)||!Number.isSafeInteger(p.revision)||p.revision<1||p.revision>100||!text(p.name,160)||!p.name.trim()||!Number.isSafeInteger(p.createdAt)||p.createdAt<0||p.createdAt>8640000000000000)fail('Invalid portable master attribution. Attribution does not grant access to an account master.');}
 keys(doc.rules,['base','name','edition','setting']);const r=doc.rules;
 if(!text(r.base,40)||!(draft&&r.base===''||ruleSets.some(x=>x.id===r.base))||!text(r.name,160)||!text(r.edition,200)||!text(r.setting,160)||!draft&&['other','original'].includes(r.base)&&!r.name.trim())fail('Invalid campaign rules profile.');
 if(doc.world!==null){validateWorld(doc.world,{draft});if(doc.world.rules.base!==r.base||doc.world.rules.name!==r.name||doc.world.rules.edition!==r.edition)fail('World and campaign rules must match.');}
 const adventures=rows(doc.adventures,CAMPAIGN_LIMITS.adventures,['id','title'],row=>{if(!text(row.title,160)||!draft&&!row.title.trim())fail('Give each adventure a title.');});
 if(doc.version===1){rows(doc.scenes,CAMPAIGN_LIMITS.scenes,['id','adventureId','title','notes','playerText'],row=>{if(!adventures.has(row.adventureId)||!text(row.title,160)||!draft&&!row.title.trim()||!text(row.notes,30000)||!text(row.playerText,30000))fail('Invalid scene or missing adventure.');});if(!Array.isArray(doc.records)||doc.records.length||!Array.isArray(doc.sessions)||doc.sessions.length)fail('This campaign version does not support library or session records yet.');}
 let bytes=0;const atlasIds=new Set();rows(doc.maps,CAMPAIGN_LIMITS.maps,['id','name','category','caption','type','size','atlas','assetPath'],row=>{
  if(!text(row.name,160)||!row.name.trim()||!text(row.category,160)||!text(row.caption,2000)||!Number.isSafeInteger(row.size)||row.size<16||row.size>CAMPAIGN_LIMITS.mapBytes)fail('Invalid campaign map.');
  const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[row.type];if(!ext||row.assetPath!==`assets/maps/${row.id}.${ext}`)fail('Map asset paths must match their identity and type.');
  validateAtlas(row.atlas);if(!id(row.atlas.id)||atlasIds.has(row.atlas.id))fail('Map atlas identities must be unique.');atlasIds.add(row.atlas.id);bytes+=row.size;
  for(const l of row.atlas.layers)if(!id(l.id))fail('Unsafe map layer ID.');
  for(const m of row.atlas.markers)if(!id(m.id)||m.targetMapId&&!id(m.targetMapId)||m.worldField&&!(doc.world&&([...worldSections.map(([field])=>'section:'+field),...doc.world.customFields.map(f=>'custom:'+f.id)].includes(m.worldField))))fail('Invalid map marker reference.');
  for(const route of row.atlas.routes)if(!id(route.id))fail('Unsafe map route ID.');
 });
 if(bytes>CAMPAIGN_LIMITS.assetBytes)fail('Campaign maps exceed the 200 MB limit.');
 for(const map of doc.maps){if(map.atlas.parentMapId&&!atlasIds.has(map.atlas.parentMapId)||map.atlas.markers.some(m=>m.targetMapId&&!atlasIds.has(m.targetMapId)))fail('Campaign map references must resolve inside this archive.');validateMapParents(map.atlas.id,map.atlas,doc.maps);}
 if(doc.version===2)validatePreparationGraph(doc,{draft});
 rows(doc.characters,CAMPAIGN_LIMITS.characters,['id','name','system','mode','snapshot'],row=>{if(!text(row.name,120)||!row.name.trim()||row.mode!=='current')fail('Invalid campaign character source.');validateCampaignCharacterSnapshot(row.snapshot,row.system);if(row.name!==row.snapshot.character.name||!campaignSystemMatches(r,row.system,row.snapshot))fail('Character source must match the campaign game, edition, and setting.');});
 if(new TextEncoder().encode(JSON.stringify(doc)).length>CAMPAIGN_LIMITS.documentBytes)fail('Campaign document is too large.');
 return doc;
}
