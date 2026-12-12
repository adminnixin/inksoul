// Compute inverse coordinates independently of production code. For a uniform
// scale or perspective drag, the top left corner of this fixture stays fixed.
// All samples outside the original canvas have full (white) coverage.
export function checkMask(a, b, kind, group, dx, dy, nearest, theta) {
  const w = group ? 507 : 306, h = 399, left = 22, top = 62;
  const scale = 1 + (dx*w+dy*h)/(w*w+h*h);
  const r = dx/w, s = dy/h;
  const sample = (x,y) => x<0 || y<0 || x>=640 || y>=640 ? 255 : a[y*640+x];
  let changed = 0, mismatch = 0, maxError = 0, first = null;
  for (let i=0; i<b.length; i++) {
    const x=i%640, y=Math.floor(i/640);
    let p=x,q=y;
    if (kind==='move') { p-=48; q-=27; }
    if (kind==='scale') { p=left+(x-left+0.5)/scale-0.5; q=top+(y-top+0.5)/scale-0.5; }
    if (kind==='rotation') {
      const cx=left+w/2,cy=top+h/2;
      p=cx+Math.cos(theta)*(x+.5-cx)+Math.sin(theta)*(y+.5-cy)-.5;
      q=cy-Math.sin(theta)*(x+.5-cx)+Math.cos(theta)*(y+.5-cy)-.5;
    }
    if (kind==='perspective') {
      const u=(x-left+0.5)/w, v=(y-top+0.5)/h;
      const t=(1+r+s)/(1+s*u/(1+r)+r*v/(1+s));
      p=left+w*u*t/(1+r)-0.5; q=top+h*v*t/(1+s)-0.5;
    }
    const l=Math.floor(p), m=Math.floor(q), fx=p-l, fy=q-m;
    const expected=nearest ? sample(Math.round(p),Math.round(q)) : Math.round((1-fy)*((1-fx)*sample(l,m)+fx*sample(l+1,m))+fy*((1-fx)*sample(l,m+1)+fx*sample(l+1,m+1)));
    if (a[i]!==b[i]) changed++;
    if (b[i]!==expected) { mismatch++; maxError=Math.max(maxError,Math.abs(b[i]-expected)); first??={x,y,expected,actual:b[i]}; }
  }
  return {changed,mismatch,maxError,first};
}
