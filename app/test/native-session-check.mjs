// Real app session + codec, injected file transport. Native OS I/O is covered
// separately by Rust tests and the packaged WebView2 acceptance script.
import assert from 'node:assert/strict';
import { checkNoGalleryImport } from './nostore-import-check.mjs';

export async function checkNativeFileSession() {
  await checkNoGalleryImport();
  const {session}=await import('../src/session-state.ts');
  const {decodeOraToPainting}=await import('../src/backend/ora.ts');
  const {isEditLocked}=await import('../src/edit-lock.ts');
  const original=(await decodeOraToPainting(await session.encodeCurrentOra())).data;
  const initialHome=session.home;
  let selected=null,fail=false,onClose=null,stored=new Blob(['existing destination']);
  const fileHandle={name:'saved.ora',getFile:async()=>new File([stored],'saved.ora',{lastModified:123}),createWritable:async()=>{
    let pending;return{write:async b=>{pending=b;},close:async()=>{if(fail)throw new Error('injected write failure');stored=pending;onClose?.();}};
  }};
  globalThis.showSaveFilePicker=async()=>selected;
  assert.equal(await session.saveFileAs(),false);
  assert.equal(session.home,initialHome);assert.equal(session.dirty,true);
  selected=fileHandle;fail=true;
  assert.equal(await session.saveFileAs(),false);assert.equal(session.home,initialHome);assert.equal(session.dirty,true);
  assert.equal(await stored.text(),'existing destination');
  fail=false;assert.equal(await session.saveFileAs(),true);
  assert.equal(session.home.kind,'file');assert.equal(session.home.handle,fileHandle);assert.equal(session.dirty,false);assert.equal(isEditLocked(),false);
  assert.deepEqual((await decodeOraToPainting(stored)).data,original);
  session.markEdited();selected=null;const beforeCancel=session.home;
  assert.equal(await session.saveFileAs(),false);assert.equal(session.home,beforeCancel);assert.equal(session.dirty,true);
  // A late document event cannot be cleared by completion of an older snapshot.
  onClose=()=>session.markEdited();await session.save();assert.equal(session.dirty,true);
  onClose=null;await session.save();assert.equal(session.dirty,false);
  session.markEdited();fail=true;const savedBefore=stored;
  await session.save();assert.equal(session.dirty,true);assert.equal(stored,savedBefore);
  assert.deepEqual((await decodeOraToPainting(await session.encodeCurrentOra())).data,original);
  fail=false;selected=fileHandle;
  // Repeated save commands must not launch overlapping dialogs or writes.
  let releasePicker;globalThis.showSaveFilePicker=()=>new Promise(r=>{releasePicker=r;});
  const first=session.saveFileAs();assert.equal(await session.saveFileAs(),false);
  releasePicker(null);assert.equal(await first,false);assert.equal(session.dirty,true);
  // Saving a transient artwork from the Web toolbar must use the same completion
  // checks as Save As, including the last await when reading the modification time.
  const loaded=await decodeOraToPainting(await session.encodeCurrentOra());
  const reset=()=>session.adoptAsTransient(loaded,'untitled');
  reset();
  window.top=window.self; // simulate a top-level tab with file-system access
  let pickerCount=0;
  globalThis.showSaveFilePicker=()=>{pickerCount++;return new Promise(r=>{releasePicker=r;});};
  const stalled=session.saveAndPush();
  assert.equal(session.saving,true);
  await session.save();assert.equal(pickerCount,1);
  releasePicker(null);await stalled;
  assert.equal(session.saving,false);assert.equal(session.dirty,true);
  const unsaved=session.home;
  globalThis.showSaveFilePicker=async()=>fileHandle;
  fail=true;await session.save();
  assert.equal(session.home,unsaved);assert.equal(session.dirty,true);
  fail=false;
  onClose=()=>session.markEdited();
  await session.saveAndPush();
  assert.equal(session.home.handle,fileHandle);assert.equal(session.dirty,true);
  assert.equal(session.needsCloseConfirmation(),true);
  onClose=null;await session.save();assert.equal(session.dirty,false);
  reset();
  const late={...fileHandle,getMtime:async()=>{session.markEdited();return 456;}};
  globalThis.showSaveFilePicker=async()=>late;
  await session.save();assert.equal(session.home.lastSeenMtime,456);assert.equal(session.dirty,true);
  // A late callback from the old artwork may never adopt the new artwork.
  reset();let replacement;
  globalThis.showSaveFilePicker=async()=>fileHandle;
  onClose=()=>{reset();replacement=session.home;};
  await session.save();assert.equal(session.home,replacement);assert.equal(session.dirty,true);
  onClose=null;
  let writeCalled=false;
  globalThis.showSaveFilePicker=async()=>{reset();replacement=session.home;return{...fileHandle,createWritable(){writeCalled=true;throw Error('late write');}};};
  await session.save();assert.equal(writeCalled,false);assert.equal(session.home,replacement);assert.equal(session.dirty,true);
  delete globalThis.showSaveFilePicker;
}
