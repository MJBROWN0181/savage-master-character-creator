import React,{useEffect,useReducer,useState} from 'react';
import {CONDITION_EFFECTS,CONDITION_PRESETS,incapacitated} from './play-live-state.mjs';
import {tablePace} from './play-sheet-model.mjs';
import './play-sheet.css';

function fatigueCaption(level) {
  if (level <= 0) return 'None';
  if (level === 1) return 'Fatigued';
  return 'Exhausted';
}

export function PlaySheet({sheet, live, status, notice, onAction}) {
  const [custom, setCustom] = useState('');
  const pace = tablePace(sheet.pace, live);
  const preset = new Set(CONDITION_PRESETS.map(label => label.toLowerCase()));
  const extras = live.conditions.filter(label => !preset.has(label.toLowerCase()));
  const locked = !live.present;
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
        <button type="button" className="play-hit" onClick={() => onAction({type:'spendBenny'})} disabled={locked || live.bennies <= 0}>Spend</button>
        <strong aria-label="Current Bennies">{live.bennies}</strong>
        <button type="button" className="play-hit" onClick={() => onAction({type:'gainBenny'})} disabled={locked || live.bennies >= 99}>Gain</button>
      </div>
      <p>Spend one when you use it. Gain one when your Game Master hands you one.</p>
      <h2>Wounds</h2>
      <div className="play-bennies">
        <button type="button" className="play-hit" aria-label="Fewer wounds" onClick={() => onAction({type:'changeWounds', delta:-1})} disabled={locked || live.wounds <= 0}>−</button>
        <strong aria-label="Current Wounds">{live.wounds}</strong>
        <button type="button" className="play-hit" aria-label="More wounds" onClick={() => onAction({type:'changeWounds', delta:1})} disabled={locked || live.wounds >= 99}>+</button>
      </div>
      {incapacitated(live) ? <p className="play-down-note">Incapacitated</p> : null}
      <h2>Fatigue</h2>
      <div className="play-bennies">
        <button type="button" className="play-hit" aria-label="Less fatigue" onClick={() => onAction({type:'changeFatigue', delta:-1})} disabled={locked || live.fatigue <= 0}>−</button>
        <strong aria-label="Current Fatigue">{live.fatigue}</strong>
        <button type="button" className="play-hit" aria-label="More fatigue" onClick={() => onAction({type:'changeFatigue', delta:1})} disabled={locked || live.fatigue >= 99}>+</button>
      </div>
      <p>{fatigueCaption(live.fatigue)}. The Fatigue counter is separate from the Fatigued condition.</p>
      <p className="play-pace-now">{paceText}</p>
      <h2>Conditions</h2>
      <div className="play-conditions">
        {CONDITION_PRESETS.map(label => <button type="button" className="play-hit play-condition" key={label} aria-pressed={live.conditions.some(item => item.toLowerCase() === label.toLowerCase())} disabled={locked} onClick={() => onAction({type:'toggleCondition', label})}><strong>{label}</strong><small>{CONDITION_EFFECTS[label]}</small></button>)}
        {extras.map(label => <button type="button" className="play-hit play-condition" key={label} aria-pressed="true" disabled={locked} onClick={() => onAction({type:'toggleCondition', label})}><strong>{label}</strong><small>Marked on the table</small></button>)}
      </div>
      <form className="play-custom" onSubmit={event => { event.preventDefault(); if (locked) return; onAction({type:'addCondition', label:custom}); setCustom(''); }}>
        <label>Other condition<input value={custom} maxLength={40} disabled={locked} onChange={event => setCustom(event.target.value)}/></label>
        <button type="submit" className="play-hit" disabled={locked || !custom.trim()}>Add</button>
      </form>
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
