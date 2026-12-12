import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { encodeDocToOra, paintingDataToEncodeDoc } from '../../src/backend/ora.ts';

export async function largeFixture(out, masks, texture = false) {
  const size=4096;
  const nodes=Array.from({length:5},(_,i)=>({
    id:i+1,name:'撤销测试'+(i+1),visible:true,opacity:1,mode:'source-over',clippingMask:false,lockAlpha:false,
    pixels:{rect:{x:800+350*i,y:1800,w:256,h:256},bytes:new Uint8ClampedArray(256*256*4).fill(80+i*40)},
    ...(i<masks?{mask:new Uint8Array(size*size).fill(128+i)}:{})
  }));
  if (texture) {
    // A dense, opaque, deterministic field of varying colours across the entire page.
    const bytes=new Uint8ClampedArray(size*size*4);
    for(let y=0,i=0;y<size;y++)for(let x=0;x<size;x++,i+=4) {
      const grain=((x*13+y*9)^(x>>4)^(y>>3))&31;
      bytes[i]=120+(x>>6)+grain; bytes[i+1]=138+(y>>6)+grain;
      bytes[i+2]=156+((x^y)>>6)+grain; bytes[i+3]=255;
    }
    nodes[0].pixels={rect:{x:0,y:0,w:size,h:size},bytes};
  }
  const file=resolve(out,'history-test-'+masks+(texture?'-texture':'')+'.ora');
  const blob=await encodeDocToOra(paintingDataToEncodeDoc({width:size,height:size,activeId:5,nodes}),{wroteWith:'InkSoul Review'});
  await writeFile(file,Buffer.from(await blob.arrayBuffer()));
  return file;
}
