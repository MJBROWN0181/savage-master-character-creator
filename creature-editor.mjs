import {fingerprint} from './character-editor.mjs';
import {validateCreature} from './creature-model.mjs';

// Account authority lives in the browser envelope, never in a portable v1 creature.
export function creatureBinding(value,creature,ownerScope){
  return value?.version===1&&value.ownerScope===ownerScope&&typeof value.id==='string'&&value.id.length>0&&
    Number.isSafeInteger(value.baseRevision)&&value.baseRevision>=0&&typeof value.baselineFingerprint==='string'&&
    value.draftFingerprint===fingerprint(creature)?{...value}:null;
}
export function editorCreature(record,ownerScope,id){
  if(!record||record.ownerScope!==ownerScope||record.id!==id||!Number.isSafeInteger(record.revision)||record.revision<0)throw Error('Invalid account creature.');
  const creature=structuredClone(record.creature);validateCreature(creature);
  return creature;
}
export function creatureEditorMessage(error){
  return ({CREATURE_CONFLICT:'Your account copy changed. Your device draft is still here.',ACCOUNT_CHANGED:'Your account changed. This draft has not been copied to the new account.',CREATURE_UNAVAILABLE:'Creature not found in this account. Your device draft is still here.',INVALID_CREATURE_LINK:'A linked world or campaign is unavailable. Remove its link or choose one you can access. Your draft is still here.',UPDATE_REQUIRED:'Reload your account creature before saving. Your device draft is still here.',SIGN_IN_REQUIRED:'Sign in to open or save your account creature.'})[error?.data?.code]||'Could not confirm your account request. Your device draft is still here. Check your connection.';
}
export class CreatureEditor {
  constructor(config){this.config=config;this.owner=undefined;this.observedIdentity=false;this.binding=null;this.verified=false;this.pending=false;this.conflict=false;this.generation=0;this.status=config.initialStatus||'';}
  emit(){this.config.onChange?.();}
  snapshot(){return structuredClone(this.config.snapshot());}
  current(generation,owner){return this.generation===generation&&this.owner===owner&&this.config.owner()===owner;}
  mark(status){this.status=status;this.emit();}
  setOwner(owner){
    if(owner===this.owner&&(this.observedIdentity||owner===undefined))return;
    const first=!this.observedIdentity;
    if(owner!==undefined)this.observedIdentity=true;
    const hadBinding=!!this.binding||!!this.config.initialBinding;
    this.owner=owner;this.generation++;this.pending=false;this.conflict=false;this.verified=false;
    this.binding=first&&owner?creatureBinding(this.config.initialBinding,this.snapshot(),owner):null;
    this.config.initialBinding=null;
    if(hadBinding&&!this.binding)this.persist();
    if(!first)this.status=owner===undefined?'Checking your account. Your device draft is still here.':'Your account changed. Your device draft is still here. Save a new copy to keep it in this account.';
    this.emit();
  }
  persist(){
    if(this.binding)this.binding={...this.binding,draftFingerprint:fingerprint(this.snapshot())};
    const saved=this.config.persist(this.binding);
    if(saved===false)this.status='Browser storage could not be saved. Your working draft is still here; download a backup.';
    return saved!==false;
  }
  changed(){this.status='Changes on this device';this.persist();this.emit();}
  clear(){this.generation++;this.binding=null;this.verified=false;this.pending=false;this.conflict=false;this.status='Changes on this device';this.config.initialBinding=null;this.emit();}
  dispose(){this.generation++;this.pending=false;}
  isDirty(){return !this.binding||this.binding.baselineFingerprint!==fingerprint(this.snapshot());}
  available(){
    if(this.pending||this.config.busy?.())return false;
    if(this.config.online?.()===false){this.mark('You are offline. Your device draft is still here. Reconnect before opening or saving an account creature.');return false;}
    if(this.owner===undefined){this.mark('Checking your account. Wait before saving or opening a creature.');return false;}
    if(!this.owner){this.mark('Sign in to open or save your account creature. You can also download a backup.');return false;}
    return true;
  }
  async verifyBinding(){
    if(!this.binding||this.verified||!this.available())return;
    const binding=this.binding,generation=this.generation,owner=this.owner;
    this.pending=true;this.mark('Checking your account creature.');
    try{
      const record=await this.config.load(binding.id);
      if(!this.current(generation,owner)||this.binding?.id!==binding.id)return;
      const creature=editorCreature(record,owner,binding.id);this.pending=false;
      // Never replace a restored draft's base revision with a newer query result.
      if(record.revision!==binding.baseRevision){this.verified=true;this.conflict=true;this.mark(creatureEditorMessage({data:{code:'CREATURE_CONFLICT'}}));return;}
      if(fingerprint(creature)!==binding.baselineFingerprint){this.binding=null;this.persist();this.mark('This device draft is not linked to the account copy. Save a new copy after reviewing it.');return;}
      this.verified=true;this.mark(this.isDirty()?'Changes on this device':'Creature saved privately to your account.');
    }catch(error){if(this.current(generation,owner)){this.pending=false;this.mark(creatureEditorMessage(error));}}
  }
  async open(id){
    if(!this.available())return;
    const generation=++this.generation,owner=this.owner,start=fingerprint(this.snapshot());
    this.pending=true;this.mark('Opening your account creature.');
    try{
      const record=await this.config.load(id);
      if(!this.current(generation,owner))return;
      const creature=editorCreature(record,owner,id);
      this.pending=false;
      if(fingerprint(this.snapshot())!==start){this.mark('Your device draft changed while this creature was loading. Review it before opening the account creature again.');return;}
      if(!this.config.confirmReplace(creature)){this.mark('Opening cancelled. Your device draft is still here.');return;}
      if(!this.current(generation,owner)||fingerprint(this.snapshot())!==start)return;
      this.config.apply(creature);
      this.binding={version:1,id,ownerScope:owner,baseRevision:record.revision,baselineFingerprint:fingerprint(creature),draftFingerprint:fingerprint(creature)};
      this.verified=true;this.conflict=false;
      this.status='Creature loaded from your account.';this.persist();this.emit();
    }catch(error){if(this.current(generation,owner)){this.pending=false;this.mark(creatureEditorMessage(error));}}
  }
  keepDraft(){this.mark(this.conflict?'Your account copy changed. Your device draft is still here.':'Your device draft is still here.');}
  async save(){
    if(!this.available())return;
    const generation=this.generation,owner=this.owner;
    if(this.binding&&!this.verified){await this.verifyBinding();if(!this.current(generation,owner)||this.pending||this.binding&&!this.verified)return;}
    if(this.conflict){this.mark(creatureEditorMessage({data:{code:'CREATURE_CONFLICT'}}));return;}
    let creature;
    try{creature=this.snapshot();validateCreature(creature);}catch(error){this.mark(error.message);return;}
    if(!this.binding&&!this.config.confirmNewCopy(creature)){this.mark('Your device draft is still here. No account copy was created.');return;}
    if(!this.current(generation,owner))return;
    const binding=this.binding;
    this.pending=true;this.mark('Saving your creature to your account.');
    try{
      const saved=await this.config.save({...(binding?{id:binding.id,expectedRevision:binding.baseRevision}:{}),expectedOwnerScope:owner,creature});
      if(!this.current(generation,owner))return;
      if(!saved||typeof saved.id!=='string'||binding&&saved.id!==binding.id||!Number.isSafeInteger(saved.revision)||saved.revision<0)throw Error('Invalid save acknowledgment');
      this.pending=false;
      this.binding={version:1,id:saved.id,ownerScope:owner,baseRevision:saved.revision,baselineFingerprint:fingerprint(creature),draftFingerprint:fingerprint(this.snapshot())};
      this.verified=true;this.status=this.isDirty()?'Changes on this device':'Creature saved privately to your account.';
      this.persist();this.emit();
    }catch(error){if(this.current(generation,owner)){this.pending=false;this.conflict=error?.data?.code==='CREATURE_CONFLICT';this.mark(creatureEditorMessage(error));}}
  }
}
