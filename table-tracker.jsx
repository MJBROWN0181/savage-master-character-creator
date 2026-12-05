import React,{useEffect,useRef,useState} from 'react';
import {useMutation,useQuery} from 'convex/react';
import {makeFunctionReference as ref} from 'convex/server';
import {CONDITION_PRESETS,TRACKER_LIMITS,createClock,createIds,ingestRemote,openEncounter,pendingEncounters,readStored,selectEncounter,updateEncounter,wireEncounter,writeStored,applyDecision} from './table-tracker.mjs';
import './table-tracker.css';

const references={load:ref('tableTracker:load'),linkedCharacters:ref('tableTracker:linkedCharacters'),saveEncounter:ref('tableTracker:saveEncounter')};
const counterWords={bennies:['bennie','Bennies'],wounds:['wound','Wounds'],fatigue:['fatigue','Fatigue']};

function omitKey(pending,key){const next={...pending};delete next[key];return next;}
function trackerMessage(error){
  if(error?.data?.code==='CAMPAIGN_ARCHIVED')return 'This campaign is archived. Restore it before changing the tracker.';
  const clean=String(error?.data?.message||error?.message||'').replace(/\[CONVEX[^\]]*\]/g,'').replace(/Called by client/g,'').replace(/Server Error/g,'').replace(/Uncaught Error:/g,'').trim();
  return clean||'Saved on this device. The campaign copy could not be updated yet.';
}
function useOnline(){
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'?true:navigator.onLine);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};},[]);
  return online;
}

export function TableTracker({isGM=true,campaignId,archived=false,onClose,remote,characters=[],save,storage,online=true,now,ids,syncUnavailable=false}){
  if(!isGM)return null;
  const store=storage||localStorage;
  const clock=useRef(now||createClock());
  const keys=useRef(ids||createIds());
  const [doc,setDoc]=useState(()=>readStored(store,campaignId));
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const [creatureName,setCreatureName]=useState('');
  const [encounterTitle,setEncounterTitle]=useState('');
  const [custom,setCustom]=useState({});
  const [initiativeDraft,setInitiativeDraft]=useState({});
  const docRef=useRef(doc);
  const mounted=useRef(true);
  const saveRef=useRef(save);
  saveRef.current=save;
  docRef.current=doc;
  const remoteStamp=remote?.encounters?remote.encounters.map(row=>`${row.encounterKey}:${row.clientUpdatedAt}`).join('|'):remote===null?'unavailable':'loading';

  async function flush(current,pushes){
    if(!saveRef.current||syncUnavailable||archived)return;
    for(const encounter of pushes){
      try{
        const result=await saveRef.current({campaignId,encounter:wireEncounter(encounter)});
        const apply=latest=>{
          const local=latest.encounters.find(row=>row.encounterKey===encounter.encounterKey);
          if(!local||local.clientUpdatedAt!==encounter.clientUpdatedAt)return latest;
          if(!result||result.accepted!==true&&result.accepted!==false)return latest;
          const next=result.accepted?{...latest,pending:omitKey(latest.pending,encounter.encounterKey)}:applyDecision(latest,{action:'pull',encounter:result.encounter});
          writeStored(store,next);
          docRef.current=next;
          return next;
        };
        if(!mounted.current){apply(readStored(store,campaignId));continue;}
        setDoc(latest=>apply(latest));
        setStatus(result?.accepted?'Saved to the campaign.':'A newer table update was already saved. This device is showing that version.');
      }catch(caught){if(mounted.current)setStatus(trackerMessage(caught));}
    }
  }
  const flushRef=useRef(flush);
  flushRef.current=flush;

  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    if(!remote?.encounters)return;
    const current=readStored(store,campaignId);
    const merged=ingestRemote(current,remote.encounters);
    writeStored(store,merged.document);
    docRef.current=merged.document;
    setDoc(merged.document);
    if(!online){if(Object.keys(merged.document.pending).length)setStatus('You are offline. Changes stay on this device until you reconnect.');return;}
    if(!archived&&!syncUnavailable&&merged.pushes.length)void flushRef.current(merged.document,merged.pushes);
  },[remoteStamp,online,archived,campaignId,syncUnavailable,store]);

  function commit(next){
    writeStored(store,next);
    docRef.current=next;
    setDoc(next);
    setError('');
    if(!online){setStatus('You are offline. Changes stay on this device until you reconnect.');return;}
    if(syncUnavailable||remote===undefined||archived){setStatus(archived?'This campaign is archived. Restore it before changing the tracker.':'Saved on this device.');return;}
    setStatus('Saved on this device.');
    const pushes=pendingEncounters(next);
    if(pushes.length)void flush(next,pushes);
  }
  function run(produce,editing=true){
    if(editing&&archived){setError('This campaign is archived. Restore it before changing the tracker.');return false;}
    try{
      const next=produce(docRef.current);
      if(next!==docRef.current)commit(next);
      return true;
    }catch(caught){setError(caught.message);return false;}
  }
  function edit(command){return run(current=>updateEncounter(current,current.activeEncounterKey,command,clock.current,keys.current));}
  const active=doc.encounters.find(row=>row.encounterKey===doc.activeEncounterKey)||null;
  const acting=active?.combatants.find(row=>row.combatantKey===active.activeCombatantKey);
  const linked=(characters||[]).filter(character=>!active?.combatants.some(row=>row.characterId===character.characterId));

  return <section className="table-tracker" aria-label="Table tracker">
    <div className="table-tracker-heading"><div><span className="sm-kicker">Behind the screen</span><h2>Table tracker</h2></div>{onClose&&<button type="button" className="secondary" onClick={onClose}>Hide table tracker</button>}</div>
    <p>Only a Game Master can see this tracker. Set initiative, move combatants into the order you want, then step the turn. Changes stay on this device and update the campaign when you are online.</p>
    {archived&&<p>This campaign is archived. Restore it before changing the tracker.</p>}
    {syncUnavailable&&<p>Campaign sync is unavailable. Changes stay on this device.</p>}
    <p className="table-tracker-status" role="status">{status}</p>
    {error&&<p role="alert">{error}</p>}
    {doc.encounters.length>0&&<div className="table-tracker-toolbar"><label>Encounter<select name="encounter" value={doc.activeEncounterKey} onChange={event=>run(current=>selectEncounter(current,event.target.value),false)}>{doc.encounters.map(row=><option key={row.encounterKey} value={row.encounterKey}>{row.title}</option>)}</select></label></div>}
    <fieldset disabled={archived}>
      <div className="table-tracker-toolbar">
        <form onSubmit={event=>{event.preventDefault();if(run(current=>openEncounter(current,encounterTitle,clock.current,keys.current)))setEncounterTitle('');}}>
          <label>Encounter title<input name="title" value={encounterTitle} maxLength={TRACKER_LIMITS.title} onChange={event=>setEncounterTitle(event.target.value)}/></label>
          <button type="submit">Start encounter</button>
        </form>
      </div>
      {active&&<>
        <div className="table-tracker-turns">
          <p>Round {active.round}. {acting?`Acting: ${acting.name}`:'No one is acting yet.'}</p>
          <button type="button" onClick={()=>edit({type:'previousTurn'})} disabled={!active.combatants.length}>Previous turn</button>
          <button type="button" onClick={()=>edit({type:'nextTurn'})} disabled={!active.combatants.length}>Next turn</button>
          <button type="button" onClick={()=>edit({type:'sortByInitiative'})} disabled={active.combatants.length<2}>Sort by initiative</button>
        </div>
        <p>Higher initiative acts first after you sort. You can also move a combatant earlier or later.</p>
        <div className="table-tracker-add">
          {characters?.length?<label>Add a player character<select name="character" value="" onChange={event=>{const characterId=event.target.value;if(!characterId)return;const character=characters.find(row=>row.characterId===characterId);if(character)edit({type:'addCharacter',characterId,name:character.name});}}><option value="">Choose a linked character</option>{linked.map(character=><option key={character.characterId} value={character.characterId}>{character.name}</option>)}</select></label>:<p>No player characters are linked to this campaign yet.</p>}
          <form onSubmit={event=>{event.preventDefault();if(edit({type:'addNamed',name:creatureName}))setCreatureName('');}}>
            <label>Creature name<input name="creature" value={creatureName} maxLength={TRACKER_LIMITS.name} onChange={event=>setCreatureName(event.target.value)}/></label>
            <button type="submit">Add creature</button>
          </form>
        </div>
        {active.combatants.length?<ol className="table-tracker-list">{active.combatants.map((row,index)=><li key={row.combatantKey}><article className={row.combatantKey===active.activeCombatantKey?'table-tracker-combatant is-active':'table-tracker-combatant'} aria-current={row.combatantKey===active.activeCombatantKey?'true':undefined}>
          <header><div><h3>{row.name}</h3><small>{row.source==='character'?'Player character':'Creature'} · Order {index+1}</small></div>{row.combatantKey===active.activeCombatantKey&&<span className="table-tracker-badge">Acting</span>}</header>
          <label className="table-tracker-initiative">Initiative<input type="number" name={`initiative-${row.combatantKey}`} inputMode="numeric" min={-TRACKER_LIMITS.initiative} max={TRACKER_LIMITS.initiative} value={initiativeDraft[row.combatantKey]??String(row.initiative)} onChange={event=>{const value=event.target.value;if(value!==''&&value!=='-'&&!/^-?\d+$/.test(value))return;setInitiativeDraft(prev=>({...prev,[row.combatantKey]:value}));if(/^-?\d+$/.test(value))edit({type:'setInitiative',combatantKey:row.combatantKey,initiative:Number(value)});}} onBlur={()=>setInitiativeDraft(prev=>{const next={...prev};delete next[row.combatantKey];return next;})}/></label>
          <div className="table-tracker-counters">
            <button type="button" className="table-tracker-step" onClick={()=>edit({type:'move',combatantKey:row.combatantKey,direction:-1})} disabled={index===0}>Move earlier</button>
            <button type="button" className="table-tracker-step" onClick={()=>edit({type:'move',combatantKey:row.combatantKey,direction:1})} disabled={index===active.combatants.length-1}>Move later</button>
            {Object.entries(counterWords).map(([field,[single,label]])=><div className="table-tracker-counter" key={field}><span>{label}</span><button type="button" className="table-tracker-step" aria-label={`Remove ${single} for ${row.name}`} disabled={row[field]<=0} onClick={()=>edit({type:'adjust',combatantKey:row.combatantKey,field,delta:-1})}>−</button><strong>{row[field]}</strong><button type="button" className="table-tracker-step" aria-label={`Add ${single} for ${row.name}`} disabled={row[field]>=TRACKER_LIMITS[field]} onClick={()=>edit({type:'adjust',combatantKey:row.combatantKey,field,delta:1})}>+</button></div>)}
          </div>
          <div className="table-tracker-conditions" role="group" aria-label={`Conditions for ${row.name}`}>
            {CONDITION_PRESETS.map(preset=>{const pressed=row.conditions.some(label=>label.toLowerCase()===preset.toLowerCase());return <button type="button" key={preset} aria-pressed={pressed} onClick={()=>edit({type:pressed?'removeCondition':'addCondition',combatantKey:row.combatantKey,label:preset})}>{preset}</button>;})}
            {row.conditions.filter(label=>!CONDITION_PRESETS.some(preset=>preset.toLowerCase()===label.toLowerCase())).map(label=><button type="button" key={label} onClick={()=>edit({type:'removeCondition',combatantKey:row.combatantKey,label})}>Remove {label}</button>)}
          </div>
          <form className="table-tracker-custom" onSubmit={event=>{event.preventDefault();const label=custom[row.combatantKey]||'';if(edit({type:'addCondition',combatantKey:row.combatantKey,label}))setCustom(prev=>({...prev,[row.combatantKey]:''}));}}>
            <label>Custom condition<input name={`condition-${row.combatantKey}`} value={custom[row.combatantKey]||''} maxLength={TRACKER_LIMITS.condition} onChange={event=>setCustom(prev=>({...prev,[row.combatantKey]:event.target.value}))}/></label>
            <button type="submit">Add condition</button>
          </form>
          <button type="button" className="secondary" onClick={()=>edit({type:'removeCombatant',combatantKey:row.combatantKey})}>Remove {row.name}</button>
        </article></li>)}</ol>:<p>Add the player characters at your table, or name a creature.</p>}
      </>}
    </fieldset>
  </section>;
}

function ConnectedTracker({campaignId,archived,onClose}){
  const remote=useQuery(references.load,{campaignId});
  const characters=useQuery(references.linkedCharacters,{campaignId});
  const save=useMutation(references.saveEncounter);
  const online=useOnline();
  return <TableTracker campaignId={campaignId} archived={archived} onClose={onClose} remote={remote} characters={characters||[]} save={save} online={online}/>;
}

class TrackerBoundary extends React.Component{
  constructor(props){super(props);this.state={failed:false};}
  static getDerivedStateFromError(){return {failed:true};}
  componentDidUpdate(prev){if(prev.campaignId!==this.props.campaignId&&this.state.failed)this.setState({failed:false});}
  render(){
    if(this.state.failed)return <TableTracker isGM campaignId={this.props.campaignId} archived={this.props.archived} onClose={this.props.onClose} remote={null} characters={[]} syncUnavailable online={typeof navigator==='undefined'?true:navigator.onLine} save={async()=>{throw new Error('Campaign sync is unavailable.');}}/>;
    return this.props.children;
  }
}

export function CampaignTableTracker({isGM,campaignId,archived=false,onClose}){
  if(!isGM)return null;
  return <TrackerBoundary campaignId={campaignId} archived={!!archived} onClose={onClose}><ConnectedTracker campaignId={campaignId} archived={!!archived} onClose={onClose}/></TrackerBoundary>;
}
