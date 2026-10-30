import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newWorld} from '../builder-model.mjs';
import {playerBriefSections,projectWorldPlayerBrief,worldPlayerBriefHtml} from '../world-player-brief.mjs';

function fixture(){const world=newWorld();world.name='The Lantern Coast';world.rules={base:'original',name:'Coastal Tales',edition:'First edition',approach:'GM approach',notes:'PRIVATE_FOUNDATION'};world.premise='PUBLIC_PREMISE';world.history='SPOILER_HISTORY';world.secrets='PRIVATE_LORE';world.houseRules=[{id:'rule',name:'PRIVATE_RULE',category:'Private',text:'PRIVATE_RULE_TEXT'}];world.customFields=[{id:'secret',label:'PRIVATE_FIELD',value:'PRIVATE_CUSTOM'}];world.playStyle.table='PRIVATE_TABLE';return world;}

test('player overview starts with title and rules and includes only explicitly selected ordinary lore',()=>{
  assert.deepEqual(playerBriefSections.map(section=>section.key),['premise','tone','geography','history','cultures','factions','cosmology','magic','dailyLife','conflicts']);
  const world=fixture();assert.deepEqual(projectWorldPlayerBrief(world),{title:world.name,rules:'Coastal Tales',edition:'First edition',sections:[]});
  assert.deepEqual(projectWorldPlayerBrief(world,['premise']).sections,[{title:'World premise',text:'PUBLIC_PREMISE'}]);
  const shared=JSON.stringify(projectWorldPlayerBrief(world,playerBriefSections.map(section=>section.key)));
  for(const privateText of ['PRIVATE_LORE','PRIVATE_FOUNDATION','PRIVATE_RULE','PRIVATE_CUSTOM','PRIVATE_FIELD','PRIVATE_TABLE','GM approach'])assert.equal(shared.includes(privateText),false,privateText);
});

test('player projection rejects private, custom and unknown selections and malformed source keys',()=>{
  for(const key of ['secrets','customFields','houseRules','rules','playStyle','constructor','__proto__','unknown'])assert.throws(()=>projectWorldPlayerBrief(fixture(),[key]),/listed player overview/);
  assert.throws(()=>projectWorldPlayerBrief(fixture(),['premise','premise']));
  assert.throws(()=>projectWorldPlayerBrief(fixture(),null));
  assert.throws(()=>projectWorldPlayerBrief({...fixture(),injected:'PRIVATE_UNKNOWN'},[]),/Invalid world/);
});

test('standalone player HTML escapes all author text and contains no script, media or external resource',()=>{
  const world=fixture();world.name='<script>alert("title")</script>';world.rules.name='<img src=x onerror=alert(1)>';world.rules.edition='2026 & "custom"';world.premise='<iframe src="https://example.test"></iframe>\n[Link](javascript:alert(1))';
  const html=worldPlayerBriefHtml(world,['premise']);
  assert.match(html,/&lt;script&gt;alert\(&quot;title&quot;\)&lt;\/script&gt;/);assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.match(html,/2026 &amp; &quot;custom&quot;/);
  assert.doesNotMatch(html,/<script\b|<iframe\b|<img\b|<a\b|<link\b|<form\b/);assert.match(html,/Content-Security-Policy/);assert.match(html,/default-src 'none'/);assert.doesNotMatch(html,/PRIVATE_|SPOILER_HISTORY/);
  assert.equal(world.secrets,'PRIVATE_LORE');
});
