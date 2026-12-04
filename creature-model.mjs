import {ruleSets,foundationIssues as worldFoundationIssues,ruleSetName} from './builder-model.mjs';
export {ruleSets,ruleSetName};
export const foundationIssues=c=>worldFoundationIssues(c).map(message=>message.replace('your world','your creature'));
export const creatureDraftKey='savage-master-creature-draft-v1';
const uid=()=>crypto.randomUUID();
export const creatureField=(label='',value='',multiline=false)=>({id:uid(),label,value,multiline});
export const creatureGroup=(label='',fields=[])=>({id:uid(),label,fields:fields.map(f=>typeof f==='string'?creatureField(f):f)});
export const creatureAbility=()=>({id:uid(),name:'',category:'Trait',text:'',gmNotes:''});
export function newCreature(){return {version:1,uid:uid(),name:'',rules:{base:'',name:'',edition:'',approach:'',notes:''},starterApplied:false,groups:[],abilityHeading:'Abilities & actions',abilities:[],gmNotes:'',links:{worlds:[],campaigns:[]}};}
export function starterGroups(base){
  const identity=creatureGroup('Identity & appearance',['Creature type','Size','Role',creatureField('Appearance','',true)]);
  const lore=creatureGroup('Lore & ecology',[creatureField('Habitat','',true),creatureField('Behavior','',true),creatureField('Adventure hooks','',true)]);
  const templates={
    savageWorlds:[creatureGroup('Attributes',['Agility','Smarts','Spirit','Strength','Vigor']),creatureGroup('Defenses & movement',['Pace','Parry','Toughness','Armor','Wounds','Extra / Wild Card']),creatureGroup('Skills & gear',[creatureField('Skills','',true),creatureField('Equipment','',true)])],
    dnd5e:[creatureGroup('Core statistics',['Armor Class','Initiative','Hit Points','Speed','Challenge Rating','Proficiency Bonus']),creatureGroup('Ability scores',['Strength','Dexterity','Constitution','Intelligence','Wisdom','Charisma']),creatureGroup('Defenses & senses',[creatureField('Saving throws','',true),creatureField('Skills','',true),creatureField('Resistances & vulnerabilities','',true),creatureField('Immunities','',true),'Senses','Languages'])],
    pathfinder2e:[creatureGroup('Level & perception',['Level','Traits','Perception','Senses','Languages',creatureField('Skills','',true)]),creatureGroup('Attribute modifiers',['Strength','Dexterity','Constitution','Intelligence','Wisdom','Charisma']),creatureGroup('Defenses & movement',['Armor Class','Fortitude','Reflex','Will','Hit Points','Immunities','Weaknesses','Resistances','Speed'])],
  };
  return [identity,...(templates[base]||[creatureGroup('Your statistics',['Statistic','Movement','Defense'])]),lore];
}
export function creatureIssues(c){return [...foundationIssues(c),...(!c.name.trim()?['Give your creature a name.']:[]),...(c.groups.some(g=>!g.label.trim()||g.fields.some(f=>!f.label.trim()))?['Name every section and statistic field.']:[]),...(c.abilities.some(a=>!a.name.trim()||!a.text.trim())?['Give every ability a name and description.']:[])];}
export function validateCreature(c,{draft=false}={}){
  const fail=()=>{throw Error('Invalid creature data.');};
  const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const keys=(x,names)=>record(x)&&Object.keys(x).length===names.length&&Object.keys(x).every(k=>names.includes(k));
  const text=(x,max)=>typeof x==='string'&&x.length<=max,id=x=>text(x,100)&&/^[a-zA-Z0-9_-]+$/.test(x);
  if(!keys(c,['version','uid','name','rules','starterApplied','groups','abilityHeading','abilities','gmNotes','links'])||c.version!==1||!id(c.uid)||!text(c.name,160)||typeof c.starterApplied!=='boolean'||!text(c.abilityHeading,160)||!text(c.gmNotes,30000)||JSON.stringify(c).length>400000||new TextEncoder().encode(JSON.stringify(c)).length>800000)fail();
  if(!keys(c.rules,['base','name','edition','approach','notes'])||!text(c.rules.base,40)||!(draft&&c.rules.base===''||ruleSets.some(r=>r.id===c.rules.base))||!text(c.rules.name,160)||!text(c.rules.edition,200)||!text(c.rules.approach,200)||!text(c.rules.notes,10000))fail();
  if(!Array.isArray(c.groups)||c.groups.length>30||!Array.isArray(c.abilities)||c.abilities.length>100)fail();
  const ids=new Set();let fields=0;
  const unique=value=>{if(!id(value)||ids.has(value))fail();ids.add(value);};
  for(const g of c.groups){if(!keys(g,['id','label','fields'])||!text(g.label,160)||!Array.isArray(g.fields)||g.fields.length>100)fail();unique(g.id);fields+=g.fields.length;for(const f of g.fields){if(!keys(f,['id','label','value','multiline'])||!text(f.label,160)||!text(f.value,10000)||typeof f.multiline!=='boolean')fail();unique(f.id);}}
  if(fields>300)fail();
  for(const a of c.abilities){if(!keys(a,['id','name','category','text','gmNotes'])||!text(a.name,160)||!text(a.category,100)||!text(a.text,10000)||!text(a.gmNotes,10000))fail();unique(a.id);}
  if(!keys(c.links,['worlds','campaigns']))fail();
  for(const list of [c.links.worlds,c.links.campaigns])if(!Array.isArray(list)||list.length>20||list.some(x=>!id(x))||new Set(list).size!==list.length)fail();
  if(!draft&&creatureIssues(c).length)throw Error(creatureIssues(c).join(' '));
  return c;
}
export function creatureBackup(creature){validateCreature(creature,{draft:true});const copy=structuredClone(creature);copy.links={worlds:[],campaigns:[]};return {version:1,kind:'savage-master-creature',creature:copy};}
export function readCreatureBackup(value){if(!value||value.version!==1||value.kind!=='savage-master-creature')throw Error('Choose a Savage Master creature JSON backup.');const c=structuredClone(validateCreature(value.creature,{draft:true}));c.links={worlds:[],campaigns:[]};return c;}
export function moveRow(rows,id,delta){const index=rows.findIndex(r=>r.id===id),target=index+delta;if(index<0||target<0||target>=rows.length)return rows;const result=[...rows];[result[index],result[target]]=[result[target],result[index]];return result;}
