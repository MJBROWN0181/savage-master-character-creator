import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validMapHeader,validateMapFile,validateMapDetails,MAP_FILE_LIMIT} from '../map-files.mjs';
test('maps accept supported raster headers and reject disguised files and mismatched MIME types',async()=>{
  const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
  assert.equal(validMapHeader(png,'image/png'),true);assert.equal(validMapHeader(png,'image/jpeg'),false);
  assert.equal(validMapHeader(new TextEncoder().encode('<svg>active content</svg>'),'image/png'),false);
  assert.equal(validMapHeader(new TextEncoder().encode('<svg>active content</svg>'),'image/svg+xml'),false);
  await assert.doesNotReject(()=>validateMapFile(new Blob([png],{type:'image/png'})));
  await assert.rejects(()=>validateMapFile(new Blob([png],{type:'application/pdf'})));
  await assert.rejects(()=>validateMapFile({size:MAP_FILE_LIMIT+1}));
});

test('map detail validation bounds editable text and returns only metadata',()=>{
  assert.deepEqual(validateMapDetails({name:'  Coast  ',category:'Region',caption:'Private notes',atlas:{id:'ignored'},blob:'ignored'}),{name:'Coast',category:'Region',caption:'Private notes'});
  for(const details of [null,{name:'',category:'',caption:''},{name:'x'.repeat(161),category:'',caption:''},{name:'Coast',category:'x'.repeat(161),caption:''},{name:'Coast',category:'',caption:'x'.repeat(2001)},{name:'Coast',category:4,caption:''}])assert.throws(()=>validateMapDetails(details));
});

test('a null IndexedDB open error rejects an Error and a deliberate retry can reopen storage',async()=>{
  const original=globalThis.indexedDB;let opens=0;
  globalThis.indexedDB={open(){
    const request={error:null};opens++;
    queueMicrotask(()=>{if(opens===1)request.onerror();else{request.result={transaction(){const transaction={error:null,objectStore(){return {delete(){const operation={result:undefined};queueMicrotask(()=>{operation.onsuccess();transaction.oncomplete();});return operation;}};}};return transaction;}};request.onsuccess();}});
    return request;
  }};
  try{
    const {removeLocalMap}=await import('../map-files.mjs?open-recovery');
    await assert.rejects(removeLocalMap('synthetic-map'),error=>error instanceof Error&&error.message.includes('Browser map storage is unavailable'));
    await assert.doesNotReject(removeLocalMap('synthetic-map'));assert.equal(opens,2);
  }finally{if(original===undefined)delete globalThis.indexedDB;else globalThis.indexedDB=original;}
});

test('a null transaction error leaves a meaningful failure and the next operation can succeed',async()=>{
  const original=globalThis.indexedDB;let fail=true;
  globalThis.indexedDB={open(){
    const request={};request.result={transaction(){
      const transaction={error:null,objectStore(){return {delete(){
        const operation={result:undefined,error:null};
        queueMicrotask(()=>{if(fail){operation.onerror();transaction.onerror();transaction.onabort();}else{operation.onsuccess();transaction.oncomplete();}});return operation;
      }};}};return transaction;
    }};queueMicrotask(()=>request.onsuccess());return request;
  }};
  try{
    const {removeLocalMap}=await import('../map-files.mjs?transaction-recovery');
    await assert.rejects(removeLocalMap('synthetic-map'),error=>error instanceof Error&&error.message.includes('Keep your original file'));
    fail=false;await assert.doesNotReject(removeLocalMap('synthetic-map'));
  }finally{if(original===undefined)delete globalThis.indexedDB;else globalThis.indexedDB=original;}
});
