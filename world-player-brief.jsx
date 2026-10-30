import React,{useEffect,useState} from 'react';
import {playerBriefSections,projectWorldPlayerBrief,worldPlayerBriefHtml} from './world-player-brief.mjs';
import {downloadBlob} from './map-export.mjs';

export function WorldPlayerBrief({world,disabled=false}){
  const [selected,setSelected]=useState([]),[approval,setApproval]=useState(null),[status,setStatus]=useState('');
  const signature=JSON.stringify({world,selected}),approved=approval===signature,brief=projectWorldPlayerBrief(world,selected);
  useEffect(()=>{setApproval(null);setStatus('');},[signature]);
  useEffect(()=>{setSelected([]);},[world.mapKey]);
  function toggle(key){setSelected(current=>current.includes(key)?current.filter(value=>value!==key):[...current,key]);}
  function download(){
    if(disabled||!approved)return;
    try{
      const html=worldPlayerBriefHtml(world,selected),stem=(brief.title||'my-world').replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,80);
      downloadBlob(new Blob([html],{type:'text/html;charset=utf-8'}),stem+'-player-overview.html');
      setStatus('Player overview download requested. Open the saved file to read it or print a player copy.');
    }catch{setStatus('Could not download the overview. Your world is still here; try again.');}
  }
  return <details className="world-player-brief"><summary>Player overview</summary>
    <p>Make a short handout for your players. Only the world name and rule set are included until you choose sections below.</p>
    <p className="builder-caption">Normal lore can contain spoilers. Read the exact preview before sharing. Private GM lore, custom fields, house rules, foundation notes and maps are always excluded.</p>
    <fieldset disabled={disabled} className="player-brief-options"><legend>Choose lore to include</legend>
      {playerBriefSections.filter(section=>world[section.key].trim()).map(section=><label className="atlas-check" key={section.key}><input type="checkbox" checked={selected.includes(section.key)} onChange={()=>toggle(section.key)}/>{section.label}</label>)}
      {!playerBriefSections.some(section=>world[section.key].trim())&&<p>No lore sections have text yet. You can still share the world name and rule set.</p>}
    </fieldset>
    <div className="player-brief-preview" role="region" aria-label="Player overview preview"><h3>{brief.title}</h3><p>{brief.rules}{brief.edition&&' · '+brief.edition}</p>{brief.sections.map(section=><article key={section.title}><h4>{section.title}</h4><p className="notes">{section.text}</p></article>)}</div>
    <label className="atlas-check"><input type="checkbox" disabled={disabled} checked={approved} onChange={e=>setApproval(e.target.checked?signature:null)}/>I reviewed this exact preview and it is safe for my players.</label>
    <button type="button" className="secondary" disabled={disabled||!approved} onClick={download}>Download player overview</button>
    <p className="builder-caption">The downloaded HTML opens offline. Print that file for players. The workshop's world-reference print includes private GM content.</p>
    <p role="status" aria-live="polite">{status}</p>
  </details>;
}
