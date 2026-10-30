import {ruleSetName,validateWorld,worldSections} from './builder-model.mjs';

// Only these ordinary lore fields can be deliberately shared. Private lore,
// custom fields, rules notes, house rules and map metadata never enter a brief.
const shareableWorldFields=new Set(['premise','tone','geography','history','cultures','factions','cosmology','magic','dailyLife','conflicts']);
export const playerBriefSections=Object.freeze(worldSections.filter(([key])=>shareableWorldFields.has(key)).map(([key,label])=>Object.freeze({key,label})));

export function projectWorldPlayerBrief(world,selected=[]){
  validateWorld(world,{draft:true});
  if(!Array.isArray(selected)||selected.some(key=>!shareableWorldFields.has(key))||new Set(selected).size!==selected.length)throw new Error('Choose only the listed player overview sections.');
  return {
    title:world.name.trim()||'Untitled world',
    rules:ruleSetName(world),
    edition:world.rules.edition,
    sections:playerBriefSections.filter(section=>selected.includes(section.key)&&world[section.key].trim()).map(section=>({title:section.label,text:world[section.key]})),
  };
}

const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function worldPlayerBriefHtml(world,selected=[]){
  const brief=projectWorldPlayerBrief(world,selected);
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+escape(brief.title)+' — Player overview</title><style>body{font:17px/1.6 system-ui,sans-serif;max-width:48rem;margin:auto;padding:2rem;color:#222;background:#fff}h1,h2{font-family:Georgia,serif;line-height:1.2}p{white-space:pre-wrap;overflow-wrap:anywhere}section{break-inside:avoid}@media print{body{padding:0}}</style></head><body><main><h1>'+escape(brief.title)+'</h1><p>'+escape(brief.rules)+(brief.edition?' · '+escape(brief.edition):'')+'</p>'+brief.sections.map(section=>'<section><h2>'+escape(section.title)+'</h2><p>'+escape(section.text)+'</p></section>').join('')+'</main></body></html>';
}
