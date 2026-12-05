import React,{useEffect,useReducer} from 'react';
import {CORE_CONDITIONS,CORE_CONDITION_IDS} from './play-live-state.mjs';
import {tablePace} from './play-sheet-model.mjs';
import './play-sheet.css';

const FATIGUE = [{level:0, label:'None'}, {level:1, label:'Fatigued'}, {level:2, label:'Exhausted'}];

export function PlaySheet({sheet, live, status, notice, onAction}) {
  const pace = tablePace(sheet.pace, live);
  const extras = live.conditions.filter(id => !CORE_CONDITION_IDS.includes(id));
  const paceText = pace.down
    ? 'Incapacitated. Pace 0 until you recover.'
    : pace.penalty
      ? `Trait rolls −${pace.penalty}. Pace now ${pace.pace}.`
      : 'No Wound or Fatigue penalty.';
  return <main className="play-sheet">
    <a className="play-back" href={sheet.backHref || '/campaigns'}>Back to campaign</a>
    <header>
      <span className="sm-kicker">Play sheet</span>
      <h1>{sheet.name}</h1>
      {sheet.concept ? <p>{sheet.concept}</p> : null}
    </header>
    <section aria-label="Pace, Parry, and Toughness">
      <div className="play-derived">
        <div><span>Pace</span><strong>{sheet.pace}</strong></div>
        <div><span>Parry</span><strong>{sheet.parry}</strong></div>
        <div><span>Toughness</span><strong>{sheet.toughness}{sheet.armor ? ` (${sheet.armor})` : ''}</strong>{sheet.armor ? <small>{sheet.armor} armor</small> : null}</div>
      </div>
      <p className="play-run">Run {sheet.runDie}</p>
    </section>
    <section aria-label="Attributes and skills">
      <h2>Attributes</h2>
      <ul className="play-traits">{sheet.attributes.map(attribute => <li key={attribute.id}><span>{attribute.name}</span><strong>{attribute.die}</strong></li>)}</ul>
      <h2>Skills</h2>
      {sheet.skills.length
        ? <ul className="play-traits">{sheet.skills.map(skill => <li key={skill.id}><span>{skill.name}</span><strong>{skill.die}</strong></li>)}</ul>
        : <p>No trained skills on this character.</p>}
    </section>
    <section aria-label="Bennies, Wounds, Fatigue, and conditions">
      <h2>Bennies</h2>
      <div className="play-bennies">
        <button type="button" className="play-hit" onClick={() => onAction({type:'spendBenny'})} disabled={live.bennies <= 0}>Spend</button>
        <strong aria-label="Current Bennies">{live.bennies}</strong>
        <button type="button" className="play-hit" onClick={() => onAction({type:'gainBenny'})} disabled={live.bennies >= 20}>Gain</button>
      </div>
      <p>Spend one when you use it. Gain one when your Game Master hands you one.</p>
      <h2>Wounds</h2>
      <div className="play-wounds" role="group" aria-label="Wounds">
        {[0,1,2,3].map(wounds => <button type="button" className="play-hit" key={wounds} aria-pressed={live.wounds === wounds} aria-label={wounds === 1 ? '1 Wound' : wounds + ' Wounds'} onClick={() => onAction({type:'setWounds', wounds})}>{wounds}</button>)}
      </div>
      <button type="button" className="play-hit play-down" aria-pressed={live.incapacitated} onClick={() => onAction({type:'setIncapacitated', incapacitated:!live.incapacitated})}>Incapacitated</button>
      <h2>Fatigue</h2>
      <div className="play-fatigue" role="group" aria-label="Fatigue">
        {FATIGUE.map(item => <button type="button" className="play-hit" key={item.level} aria-pressed={live.fatigue === item.level} onClick={() => onAction({type:'setFatigue', fatigue:item.level})}>{item.label}</button>)}
      </div>
      <p className="play-pace-now">{paceText}</p>
      <h2>Conditions</h2>
      <div className="play-conditions">
        {CORE_CONDITIONS.map(condition => <button type="button" className="play-hit play-condition" key={condition.id} aria-pressed={live.conditions.includes(condition.id)} onClick={() => onAction({type:'toggleCondition', id:condition.id})}><strong>{condition.name}</strong><small>{condition.effect}</small></button>)}
        {extras.map(id => <button type="button" className="play-hit play-condition" key={id} aria-pressed="true" onClick={() => onAction({type:'toggleCondition', id})}><strong>{id}</strong><small>Marked on the table</small></button>)}
      </div>
    </section>
    <p className={'play-status play-status-' + status} role="status" aria-live="polite">{notice}</p>
  </main>;
}

export function ConnectedPlaySheet({sheet, session}) {
  const [, redraw] = useReducer(value => value + 1, 0);
  useEffect(() => session.subscribe(redraw), [session]);
  useEffect(() => { session.load(); }, [session]);
  const view = session.view();
  if (!view.ready) return <main className="play-sheet"><p role="status">{view.notice}</p></main>;
  return <PlaySheet sheet={sheet} live={view.state} status={view.status} notice={view.notice} onAction={action => session.act(action)}/>;
}
