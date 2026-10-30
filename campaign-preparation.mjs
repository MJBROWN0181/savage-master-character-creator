export const PREPARATION_LIMITS=Object.freeze({records:500,sessions:200,links:100,tags:20,fields:50,participants:100,scenes:500,adventures:100});
export const recordKinds=Object.freeze([
 {id:'location',label:'Location',hint:'A town, city, wilderness, dungeon, or landmark.',fields:['Type','Region','Notable places']},
 {id:'npc',label:'NPC',hint:'Someone the party can meet, with motives and connections.',fields:['Role','Motivation','Appearance']},
 {id:'creature',label:'Creature',hint:'A monster, animal, or other encounter actor.',fields:['Type','Habitat','Behavior']},
 {id:'species',label:'Species',hint:'A people, ancestry, or original species in your world.',fields:['Culture','Traits','Homeland']},
 {id:'item',label:'Item',hint:'A treasure, tool, magic item, or story object.',fields:['Type','Appearance','Properties']},
 {id:'deity',label:'Deity',hint:'A god, faith, patron, or cosmic power.',fields:['Domains','Symbols','Followers']},
 {id:'faction',label:'Faction',hint:'An organization, rival power, or community.',fields:['Goals','Resources','Relationships']},
 {id:'clue',label:'Clue',hint:'A discovery that leads to another person, place, or scene.',fields:['Discovery','Meaning','Leads']},
 {id:'lore',label:'Lore',hint:'History, a custom class, a rule reference, or world knowledge.',fields:['Topic','Source']},
 {id:'handout',label:'Handout',hint:'A letter, rumor, notice, or other reviewed player text.',fields:['Format','Origin']},
 {id:'encounter',label:'Encounter',hint:'A prepared challenge with linked actors and quantities.',fields:['Goal','Challenge','Outcome possibilities']},
].map(kind=>Object.freeze({...kind,fields:Object.freeze(kind.fields)})));
const safeId=/^[A-Za-z0-9_-]{1,120}$/;
const unsafe=new Set(['__proto__','prototype','constructor']);
const blocked=/^(?:_id|ownerId|ownerScope|userId|accountId|storageId|worldId|campaignId|token|inviteToken|accessToken|refreshToken|password|secretKey|url|assetUrl|downloadUrl|script|macro|javascript|onload|onclick)$/i;
const fail=message=>{throw new Error(message||'Invalid campaign preparation.');};
const text=(value,max)=>typeof value==='string'&&value.length<=max;
const id=value=>typeof value==='string'&&safeId.test(value)&&!unsafe.has(value);
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
function plain(value,depth=0,seen=new Set()){
 if(depth>20)fail('Preparation data is nested too deeply.');
 if(value===null||typeof value==='string'||typeof value==='boolean')return;
 if(typeof value==='number'){if(!Number.isFinite(value))fail();return;}
 if(typeof value!=='object'||seen.has(value)||!Array.isArray(value)&&!record(value))fail('Preparation must use plain JSON values.');seen.add(value);
 for(const key of Object.keys(value)){if(unsafe.has(key)||blocked.test(key))fail('Preparation cannot contain account locators, credentials, URLs, or executable metadata.');const descriptor=Object.getOwnPropertyDescriptor(value,key);if(!descriptor||!Object.hasOwn(descriptor,'value'))fail();plain(descriptor.value,depth+1,seen);}seen.delete(value);
}
function keys(value,fields){if(!record(value)||Object.keys(value).length!==fields.length||fields.some(field=>!Object.hasOwn(value,field)))fail('Unexpected or missing preparation fields.');}
function validateProvenance(value){keys(value,['masterUuid','revision','name','createdAt']);if(typeof value.masterUuid!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.masterUuid)||!Number.isSafeInteger(value.revision)||value.revision<1||value.revision>100||!text(value.name,160)||!value.name.trim()||!Number.isSafeInteger(value.createdAt)||value.createdAt<0||value.createdAt>8640000000000000)fail('Invalid portable master attribution. Attribution does not grant access to an account master.');}
function ids(value,max=PREPARATION_LIMITS.links){if(!Array.isArray(value)||value.length>max||new Set(value).size!==value.length||value.some(v=>!id(v)))fail('Preparation links must be safe, distinct IDs within their limit.');}
function optional(value){if(value!==''&&!id(value))fail('Invalid optional preparation reference.');}
function unique(rows,max,label){if(!Array.isArray(rows)||rows.length>max)fail(`Campaign ${label} limit exceeded.`);const found=new Set();for(const row of rows){if(!record(row)||!id(row.id)||found.has(row.id))fail(`Campaign ${label} IDs must be safe and unique.`);found.add(row.id);}return found;}
export function newPreparationRecord(kind='lore'){
 const template=recordKinds.find(row=>row.id===kind);if(!template)fail('Choose a known preparation record kind.');
 return {id:crypto.randomUUID(),kind,title:'',summary:'',body:'',gmNotes:'',playerText:'',visibility:'gm',archived:false,tags:[],links:[],fields:template.fields.map(label=>({id:crypto.randomUUID(),label,value:''})),statBlock:null,mapId:'',participants:[]};
}
export function validatePreparationRecord(row,{rules,draft=false}={}){
 plain(row);keys(row,['id','kind','title','summary','body','gmNotes','playerText','visibility','archived','tags','links','fields','statBlock','mapId','participants']);
 if(!id(row.id)||!recordKinds.some(kind=>kind.id===row.kind)||!text(row.title,160)||!draft&&!row.title.trim()||!text(row.summary,2000)||!['gm','party'].includes(row.visibility)||typeof row.archived!=='boolean')fail('Invalid preparation identity or visibility.');
 for(const field of ['body','gmNotes','playerText'])if(!text(row[field],30000))fail('Preparation text exceeds its limit.');
 if(!Array.isArray(row.tags)||row.tags.length>PREPARATION_LIMITS.tags||new Set(row.tags).size!==row.tags.length||row.tags.some(tag=>!text(tag,80)||!tag.trim()))fail('Invalid preparation tags.');
 ids(row.links);optional(row.mapId);unique(row.fields,PREPARATION_LIMITS.fields,'custom field');for(const field of row.fields){keys(field,['id','label','value']);if(!text(field.label,160)||!draft&&!field.label.trim()||!text(field.value,10000))fail('Invalid preparation custom field.');}
 if(row.statBlock!==null){keys(row.statBlock,['system','edition','text']);if(!['savageWorlds','dnd5e','pathfinder2e','other','original'].includes(row.statBlock.system)||!text(row.statBlock.edition,200)||!text(row.statBlock.text,30000))fail('Invalid system-tagged reference stat block.');if(rules&&(row.statBlock.system!==rules.base||row.statBlock.edition!==rules.edition))fail('Reference stat block game and edition must match the campaign rules.');}
 if(!Array.isArray(row.participants)||row.participants.length>PREPARATION_LIMITS.participants||row.kind!=='encounter'&&row.participants.length)fail('Only encounters can contain participants.');const participants=new Set();for(const p of row.participants){keys(p,['recordId','count','notes']);if(!id(p.recordId)||participants.has(p.recordId)||!Number.isSafeInteger(p.count)||p.count<1||p.count>1000||!text(p.notes,2000))fail('Invalid encounter participant.');participants.add(p.recordId);}
 return row;
}
// This allowlist is deliberately smaller than a record. A party visibility
// flag never authorizes private source, mechanics, linked records, or media.
export function projectPlayerRecord(row){validatePreparationRecord(row,{draft:true});return row.visibility==='party'&&!row.archived?{id:row.id,kind:row.kind,title:row.title,playerText:row.playerText}:null;}
export function newScene(adventureId='',position=0){return {id:crypto.randomUUID(),adventureId,title:'',notes:'',playerText:'',position,status:'prepared',purpose:'',locationId:'',recordIds:[],nextSceneIds:[],mapId:''};}
export function newSession(adventureId=''){return {id:crypto.randomUUID(),adventureId,title:'',date:'',notes:'',recap:'',published:false,sceneIds:[]};}
function dateValid(value){if(value==='')return true;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const [year,month,day]=value.split('-').map(Number);if(year<1||month<1||month>12||day<1)return false;const leap=year%4===0&&(year%100!==0||year%400===0);return day<=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1];}
export function validatePreparationGraph(document,{draft=false}={}){
 plain({records:document.records,scenes:document.scenes,sessions:document.sessions});
 const records=unique(document.records,PREPARATION_LIMITS.records,'record'),scenes=unique(document.scenes,PREPARATION_LIMITS.scenes,'scene'),adventures=unique(document.adventures,PREPARATION_LIMITS.adventures,'adventure'),sessions=unique(document.sessions,PREPARATION_LIMITS.sessions,'session'),maps=new Set(document.maps.map(map=>map.id));
 const byId=new Map(document.records.map(row=>[row.id,row]));const reference=(value,set,label)=>{if(value&&!set.has(value))fail(`Missing ${label} reference: ${value}.`);};
 for(const row of document.records){validatePreparationRecord(row,{rules:document.rules,draft});for(const target of row.links)reference(target,records,'record');reference(row.mapId,maps,'map');for(const participant of row.participants){reference(participant.recordId,records,'encounter actor');if(!['npc','creature'].includes(byId.get(participant.recordId)?.kind))fail('Encounter participants must reference NPCs or creatures.');}}
 for(const scene of document.scenes){keys(scene,['id','adventureId','title','notes','playerText','position','status','purpose','locationId','recordIds','nextSceneIds','mapId']);if(!adventures.has(scene.adventureId)||!text(scene.title,160)||!draft&&!scene.title.trim()||!text(scene.notes,30000)||!text(scene.playerText,30000)||!text(scene.purpose,2000)||!Number.isSafeInteger(scene.position)||scene.position<0||scene.position>100000||!['prepared','current','played','deferred'].includes(scene.status))fail('Invalid linked scene.');optional(scene.locationId);optional(scene.mapId);ids(scene.recordIds);ids(scene.nextSceneIds);reference(scene.locationId,records,'location');if(scene.locationId&&byId.get(scene.locationId)?.kind!=='location')fail('Scene locations must reference location records.');reference(scene.mapId,maps,'map');for(const target of scene.recordIds)reference(target,records,'record');for(const target of scene.nextSceneIds)reference(target,scenes,'scene');}
 for(const session of document.sessions){keys(session,['id','adventureId','title','date','notes','recap','published','sceneIds']);if(!adventures.has(session.adventureId)||!text(session.title,160)||!draft&&!session.title.trim()||!dateValid(session.date)||!text(session.notes,30000)||!text(session.recap,30000)||typeof session.published!=='boolean'||session.published&&!session.recap.trim())fail('Invalid session date, outcomes, or reviewed recap.');ids(session.sceneIds);for(const target of session.sceneIds){reference(target,scenes,'session scene');if(document.scenes.find(scene=>scene.id===target)?.adventureId!==session.adventureId)fail('Session scenes must belong to the session adventure.');}}
 return document;
}
export function clonePreparationGraph(document,{newId=()=>crypto.randomUUID()}={}){
 const rootFields=['version','kind','id','name','rules','world','adventures','scenes','records','sessions','maps','characters'];if(document.version===2&&Object.hasOwn(document,'provenance'))rootFields.push('provenance');keys(document,rootFields);plain(document);if(![1,2].includes(document.version))fail('Choose a supported preparation document.');if(Object.hasOwn(document,'provenance'))validateProvenance(document.provenance);
 if(document.version===2)validatePreparationGraph(document,{draft:true});const copy=structuredClone(document),used=new Set(),fresh=()=>{const value=newId();if(!id(value)||used.has(value))fail('New preparation IDs must be safe and unique.');used.add(value);return value;};
 copy.id=fresh();const recordIds=new Map(copy.records.map(row=>[row.id,fresh()])),adventureIds=new Map(copy.adventures.map(row=>[row.id,fresh()])),sceneIds=new Map(copy.scenes.map(row=>[row.id,fresh()])),mapIds=new Map(copy.maps.map(row=>[row.id,fresh()])),atlasIds=new Map(copy.maps.map(row=>[row.atlas.id,mapIds.get(row.id)]));
 if(copy.world)copy.world.mapKey=fresh();
 for(const row of copy.records){row.id=recordIds.get(row.id);row.links=row.links.map(id=>recordIds.get(id));row.mapId=row.mapId?mapIds.get(row.mapId):'';row.participants=row.participants.map(p=>({...p,recordId:recordIds.get(p.recordId)}));row.fields=row.fields.map(field=>({...field,id:fresh()}));}
 for(const row of copy.adventures)row.id=adventureIds.get(row.id);
 for(const row of copy.scenes){row.id=sceneIds.get(row.id);row.adventureId=adventureIds.get(row.adventureId);if(copy.version===2){row.locationId=row.locationId?recordIds.get(row.locationId):'';row.recordIds=row.recordIds.map(id=>recordIds.get(id));row.nextSceneIds=row.nextSceneIds.map(id=>sceneIds.get(id));row.mapId=row.mapId?mapIds.get(row.mapId):'';row.status='prepared';}}
 for(const map of copy.maps){map.id=mapIds.get(map.id);map.atlas.id=atlasIds.get(map.atlas.id);map.atlas.parentMapId=map.atlas.parentMapId?atlasIds.get(map.atlas.parentMapId):'';for(const marker of map.atlas.markers)if(marker.targetMapId)marker.targetMapId=atlasIds.get(marker.targetMapId);map.assetPath=`assets/maps/${map.id}.${{'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[map.type]}`;}
 copy.sessions=[];copy.characters=[];if(copy.version===2)validatePreparationGraph(copy,{draft:true});return copy;
}
