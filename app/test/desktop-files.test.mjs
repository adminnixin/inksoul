import { describe, it, eq, assert } from './runner.mjs';
import { createDesktopFileHandle } from '../src/desktop-files.ts';
import { writeHandleBlob } from '../src/local-file-session.ts';
import { projectCapacity,PROJECT_LIMIT,MIB } from "../src/project-size.ts";

const info = (revision='original') => ({id:'opaque-grant',name:'绘画 空格.ora',path:'C:\\art\\绘画 空格.ora',exists:true,readOnly:false,modifiedMs:123,revision});
function packet(metadata, text) {
  const h=new TextEncoder().encode(JSON.stringify(metadata)), b=new TextEncoder().encode(text);
  const out=new Uint8Array(4+h.length+b.length);new DataView(out.buffer).setUint32(0,h.length,true);out.set(h,4);out.set(b,4+h.length);return out.buffer;
}
describe('native file adapter',()=>{
  it('matches the desktop ceiling at 256 MiB and distinguishes the very first excess byte',async()=>{
    eq(PROJECT_LIMIT,268435456);
    eq(projectCapacity(200*MIB).close,false);
    eq(projectCapacity(205*MIB).close,true);
    eq(projectCapacity(255*MIB).left,1);
    eq(projectCapacity(PROJECT_LIMIT).over,false);
    eq(projectCapacity(PROJECT_LIMIT+1).over,true);
    assert(projectCapacity(PROJECT_LIMIT+1).used>256);
    const h=createDesktopFileHandle(info(),async()=>{throw new Error('should not touch the native writer');});
    const w=await h.createWritable();
    for (const size of [1,PROJECT_LIMIT-1,PROJECT_LIMIT]) await w.write({size});
    for (const size of [0,PROJECT_LIMIT+1]){
      let err;try{await w.write({size});}catch(e){err=e;}
      assert(err?.message.includes('256 MiB'));
    }
  });
  it('binary read preserves Unicode filename, timestamp and bytes',async()=>{
    const handle=createDesktopFileHandle(info(),async()=>packet(info(),'project data'));
    const file=await handle.getFile();eq(file.name,info().name);eq(file.lastModified,123);eq(await file.text(),'project data');
  });
  it('write happens only on close and carries a grant and revision, never a path',async()=>{
    const calls=[];const handle=createDesktopFileHandle(info(),async(...args)=>{calls.push(args);return info('saved');});
    const writer=await handle.createWritable();await writer.write(new Blob(['new bytes']));eq(calls.length,0);
    await writer.close();eq(calls.length,1);eq(calls[0][0],'desktop_write_file');
    eq(new TextDecoder().decode(calls[0][1]),'new bytes');
    eq(calls[0][2].headers['x-inksoul-file'],'opaque-grant');eq(calls[0][2].headers['x-inksoul-revision'],'original');
    assert(!JSON.stringify(calls).includes('C:\\\\art'));
    let failed=false;try{await writer.close();}catch{failed=true;}assert(failed);
  });
  it('checkpoint reads cannot silently acknowledge an outside edit with identical mtime',async()=>{
    let current=info();const writes=[];
    const handle=createDesktopFileHandle(info(),async(command,args,opts)=>{
      if(command==='desktop_read_file')return packet(current,'data');
      if(command==='desktop_file_status')return current;
      writes.push(opts.headers);return current;
    });
    await handle.getFile();current=info('external-same-mtime');await handle.getFile();
    assert(await handle.checkForChanges());
    const writer=await handle.createWritable();await writer.write(new Blob(['data']));await writer.close();
    eq(writes[0]['x-inksoul-revision'],'original','backend will reject this stale revision');
  });
  it('explicit conflict approval acknowledges only the version that was inspected',async()=>{
    let current=info('external');let written;
    const handle=createDesktopFileHandle(info(),async(command,args,opts)=>{
      if(command==='desktop_file_status')return current;
      written=opts.headers['x-inksoul-revision'];return current;
    });
    assert(await handle.checkForChanges());handle.acceptExternalChanges();current=info('changed-again');
    const writer=await handle.createWritable();await writer.write(new Blob(['data']));await writer.close();
    eq(written,'external','a later outside write must still conflict');
  });
  it('read-only denial and write errors are surfaced without a fallback download',async()=>{
    let calls=0;const handle=createDesktopFileHandle(info(),async()=>{calls++;return {...info(),readOnly:true};});
    let denied=false;try{await writeHandleBlob(handle,new Blob(['x']));}catch(e){denied=/read-only/.test(e.message);}assert(denied);eq(calls,1);
    const broken=createDesktopFileHandle(info(),async()=>{throw new Error('disk unavailable');});
    const writer=await broken.createWritable();await writer.write(new Blob(['x']));
    let failed=false;try{await writer.close();}catch(e){failed=/disk unavailable/.test(e.message);}assert(failed);
  });
  it('truncated native read is rejected before constructing a document',async()=>{
    const handle=createDesktopFileHandle(info(),async()=>new ArrayBuffer(2));
    let failed=false;try{await handle.getFile();}catch{failed=true;}assert(failed);
  });
});
