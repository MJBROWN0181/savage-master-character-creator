import React from 'react';
import './builder-tool-nav.css';
export function BuilderToolNav({active='world',disabled=false}){return <nav className="builder-tool-switch" aria-label="Builder tools">{[['world','World builder','/builder'],['creatures','Creature builder','/builder?tool=creatures']].map(([id,label,href])=><a key={id} href={href} aria-current={active===id?'page':undefined} aria-disabled={disabled||undefined} onClick={e=>{if(disabled)e.preventDefault();}}>{label}</a>)}</nav>;}
