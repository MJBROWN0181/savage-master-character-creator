import React from 'react';
import './creature-links.css';
export function LinkedCreatures({rows=[],worldId,campaignId}){
  const linked=(Array.isArray(rows)?rows:[]).filter(row=>(!worldId||row.worldIds?.includes(worldId))&&(!campaignId||row.campaignIds?.includes(campaignId)));
  return <aside className="linked-creatures"><h3>Your private creature references</h3><p>Reusable creatures from your own library. Links keep them private; keep creature backups separately from world and campaign archives.</p>{linked.length?<ul>{linked.map(row=><li key={row._id}><a href={'/builder?tool=creatures&creature='+encodeURIComponent(row._id)}>{row.name}</a> <small>{row.baseRules}</small></li>)}</ul>:<p>No creatures linked here yet.</p>}<a href="/builder?tool=creatures">Open creature builder</a></aside>;
}
