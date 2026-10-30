import React,{useEffect,useState} from 'react';
import {ruleSetName,worldSections} from './builder-model.mjs';
import {fingerprint} from './character-editor.mjs';
import {atlasFor} from './map-atlas.mjs';
import {MapAtlasEditor} from './map-atlas-editor.jsx';
import './campaign-world-reference.css';

const playStyleFields=[['experience','Experience & mood'],['resolution','Resolution & uncertainty'],['characters','Character creation'],['advancement','Advancement'],['table','Table expectations']];
function SavedText({label,value}){return typeof value==='string'&&value.trim()?<div className="linked-world-text"><h4>{label}</h4><p>{value}</p></div>:null;}
function AtlasNotes({map,maps,world}){
  const atlas=atlasFor(map),mapName=id=>maps.find(row=>atlasFor(row).id===id)?.name||'Unavailable linked map';
  const layerNote=item=>{const layer=atlas.layers.find(row=>row.id===item.layerId);return `${layer?.name||'Unknown layer'} · ${item.public&&layer?.public?'Player-approved':'GM only'}${layer?.visible?'':' · Hidden on map'}`;};
  const loreName=field=>field.startsWith('section:')?worldSections.find(([key])=>key===field.slice(8))?.[1]:(world.customFields||[]).find(row=>row.id===field.slice(7))?.label;
  return <details className="linked-world-atlas-notes"><summary>Saved atlas notes ({atlas.markers.length} locations, {atlas.routes.length} paths)</summary>
    <p>Includes private notes and annotations on hidden layers. Map previews keep the saved layer visibility.</p>
    <h4>Saved annotation layers</h4><ul>{atlas.layers.map(layer=><li key={layer.id}>{layer.name} · {layer.visible?'Shown':'Hidden'} · {layer.public?'Eligible for player-approved annotations':'Private GM layer'}</li>)}</ul>
    <SavedText label="Player handout title" value={atlas.publicTitle}/>
    {atlas.parentMapId&&<p>Parent map: {mapName(atlas.parentMapId)}</p>}
    <p>{atlas.scale?`Saved scale: ${atlas.scale.distance} ${atlas.scale.unit} between the reference points.`:'No distance scale saved.'} Travel rate: {atlas.travel.rate} per {atlas.travel.period}.</p>
    {atlas.markers.map(marker=><div className="linked-world-annotation" key={marker.id}><h4>{marker.name}</h4><p>{marker.type} · {layerNote(marker)}</p><SavedText label="Player-visible location notes" value={marker.notes}/><SavedText label="Private GM location notes" value={marker.gmNotes}/>{marker.worldField&&<p>World lore: {loreName(marker.worldField)||'Unavailable world field'}</p>}{marker.targetMapId&&<p>Connected map: {mapName(marker.targetMapId)}</p>}</div>)}
    {atlas.routes.map(route=><div className="linked-world-annotation" key={route.id}><h4>{route.name}</h4><p>{route.kind==='border'?'Border / region':'Travel route'} · {layerNote(route)}</p><p>Travel difficulty multiplier: {route.factor}</p><SavedText label="GM travel time override" value={route.override}/></div>)}
    {!atlas.markers.length&&!atlas.routes.length&&<p>No location or path annotations saved.</p>}
  </details>;
}
function PinnedWorldReference({world,worldRevision,maps:rows=[]}){
  const maps=rows.map((row,index)=>({...row,key:String(row.id||row._id||`pinned-map-${index}`)}));
  // Signed image URLs may rotate without changing the pinned content.
  const snapshot=fingerprint({worldRevision,world,maps:maps.map(({url,...map})=>map)});
  const [preview,setPreview]=useState(null),[failed,setFailed]=useState({}),[status,setStatus]=useState('');
  useEffect(()=>{setPreview(null);setFailed({});setStatus('');},[snapshot]);
  const available=map=>typeof map.url==='string'&&!!map.url&&failed[map.key]!==map.url;
  const active=preview?.snapshot===snapshot?maps.find(map=>map.key===preview.key):null;
  function openMap(map){if(map&&available(map)){setStatus('');setPreview({snapshot,key:map.key});}else{setPreview(null);setStatus('That pinned map image is unavailable. Its saved caption and atlas notes remain below.');}}
  function imageFailed(map){setFailed(previous=>({...previous,[map.key]:map.url}));if(active?.key===map.key){setPreview(null);setStatus('That pinned map image could not be loaded. Its saved caption and atlas notes remain below.');}}
  return <details className="campaign-world-reference"><summary>Linked world reference</summary>
    <p className="linked-world-private">Private GM reference · Saved world revision {worldRevision??'unknown'}. This campaign copy is read-only. Later source-world changes do not change it.</p>
    <h3>{world.name||'Untitled linked world'}</h3>
    <div className="linked-world-foundation"><h4>Rules &amp; foundation</h4><p>{ruleSetName({rules:world.rules||{}})}</p><SavedText label="Saved rule-set name" value={world.rules?.name}/><SavedText label="Edition / revision" value={world.rules?.edition}/><SavedText label="Rules approach" value={world.rules?.approach}/><SavedText label="Rule-set notes" value={world.rules?.notes}/></div>
    {worldSections.map(([key,label])=><SavedText key={key} label={label} value={world[key]}/>)}
    {playStyleFields.some(([key])=>world.playStyle?.[key]?.trim())&&<div className="linked-world-group"><h3>Play style</h3>{playStyleFields.map(([key,label])=><SavedText key={key} label={label} value={world.playStyle?.[key]}/>)}</div>}
    {!!world.houseRules?.length&&<div className="linked-world-group"><h3>House rules</h3>{world.houseRules.map(row=><div className="linked-world-text" key={row.id}><h4>{row.name||'Untitled house rule'}</h4>{row.category&&<p className="linked-world-label">{row.category}</p>}<p>{row.text}</p></div>)}</div>}
    {!!world.customFields?.length&&<div className="linked-world-group"><h3>Custom world fields</h3>{world.customFields.map(row=><div className="linked-world-text" key={row.id}><h4>{row.label||'Untitled field'}</h4><p>{row.value||'No text saved.'}</p></div>)}</div>}
    <div className="linked-world-group"><h3>Pinned maps ({maps.length})</h3><p>Original images and annotations copied into this campaign. Opening a map does not edit or share it.</p><p role="status" aria-live="polite">{status}</p>
      <div className="linked-world-maps">{maps.map(map=><article key={map.key} className="linked-world-map"><h4>{map.name||'Untitled map'}</h4><p className="linked-world-label">{map.category||'Map'}</p><SavedText label="Private map notes / caption" value={map.caption}/>
        {available(map)?<><img src={map.url} alt={'Pinned map: '+map.name} loading="lazy" onError={()=>imageFailed(map)}/><button type="button" onClick={()=>openMap(map)}>Open pinned map {map.name}</button></>:<><p>{failed[map.key]===map.url&&map.url?'Image could not be loaded.':Object.hasOwn(map,'url')?'Original image is unavailable.':'Image preview is unavailable from this service version.'} Saved caption and atlas notes are still available.</p><button type="button" disabled>Map image unavailable</button></>}
        <AtlasNotes map={map} maps={maps} world={world}/>
      </article>)}</div>{!maps.length&&<p>No account maps were pinned with this world revision.</p>}
    </div>
    {active&&available(active)&&<div onError={event=>{if(event.target.tagName==='IMG')imageFailed(active);}}><MapAtlasEditor key={snapshot+'|'+active.key} map={active} maps={maps} world={world} readOnly onClose={next=>next?openMap(next):setPreview(null)}/></div>}
  </details>;
}
export function CampaignWorldReference({isOwner,campaignId,ownerScope,world,worldRevision,maps}){
  if(!isOwner||!world)return null;
  return <PinnedWorldReference key={campaignId+'|'+(ownerScope||'')} world={world} worldRevision={worldRevision} maps={maps}/>;
}
