import React,{useEffect,useMemo,useState} from 'react';
import {campaignDestinations,destinationGuide} from './campaign-destinations.mjs';
import './campaign-destinations.css';

const text=value=>typeof value==='string'?value:'';
export function CampaignDestinations({rules={},name=''}){
  const profile={base:text(rules?.base),name:text(rules?.name),edition:text(rules?.edition),setting:text(rules?.setting)},campaignName=text(name);
  const context=JSON.stringify([campaignName,profile]);
  const [destination,setDestination]=useState(campaignDestinations[0].id),[status,setStatus]=useState(''),[attempt,setAttempt]=useState(0);
  const prepared=useMemo(()=>{try{return {guide:destinationGuide(destination,{rules:profile,name:campaignName})};}catch{return {error:'Could not prepare these setup instructions. Your campaign and downloaded files are unchanged.'};}},[destination,context,attempt]);
  useEffect(()=>{setDestination(campaignDestinations[0].id);setStatus('');},[context]);
  function download(){
    if(!prepared.guide)return;
    let url;
    try{
      url=URL.createObjectURL(new Blob([prepared.guide.markdown],{type:'text/markdown;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download=(campaignName.trim()||'campaign').replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,80)+'-'+destination+'-setup.md';document.body.append(a);a.click();a.remove();
      setStatus('Setup guide download requested. It contains instructions and campaign name/rules only.');
    }catch{setStatus('Could not download the setup guide. Try again; your campaign files are unchanged.');}
    finally{if(url)setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }
  const guide=prepared.guide;
  return <details className="campaign-destinations"><summary>Take your campaign to a VTT</summary><p>Choose a destination for readable setup instructions. Keep the private campaign ZIP from the archive tools alongside this guide.</p>
    <label className="destination-choice"><span>Destination</span><select value={destination} onChange={e=>{setDestination(e.target.value);setStatus('');}}>{campaignDestinations.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    {guide?<><h3>{guide.name}: readable/manual setup</h3><p>{guide.summary}</p><h4>Files to use</h4><ul>{guide.files.map((file,index)=><li key={index}>{file}</li>)}</ul><h4>Setup steps</h4><ol>{guide.steps.map((step,index)=><li key={index}>{step}</li>)}</ol><h4>Limits to review</h4><ul>{guide.limitations.map((limit,index)=><li key={index}>{limit}</li>)}</ul>{guide.links.length>0&&<nav aria-label={guide.name+' official help'}><h4>Official help</h4><ul>{guide.links.map(link=><li key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a></li>)}</ul></nav>}<button type="button" className="secondary" onClick={download}>Download setup guide Markdown</button></>:<><p role="alert">{prepared.error}</p><button type="button" className="secondary" onClick={()=>setAttempt(value=>value+1)}>Try preparing guide again</button></>}
    <p className="destination-status" role="status" aria-live="polite">{status}</p>
  </details>;
}
