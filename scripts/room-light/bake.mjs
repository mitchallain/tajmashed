// PROTOTYPE (TODO.md, photorealism item 7): path-traces the indirect light in the shed onto a coarse
// grid. Preview with ?bounce after packing and rebuilding.
//
//   node scripts/room-light/dump.mjs shed.json     (needs a server: WEB=port, see chrome.mjs)
//   RAYS=8192 node scripts/room-light/bake.mjs shed.json room.f32  (LIST=1 names the filled points)
//   node scripts/room-light/pack.mjs room.f32
//   FURNACE=1 RAYS=32 node scripts/room-light/bake.mjs shed.json  (white furnace check, no file)
//
// Per grid point and light: irradiance E(n) = a + b.n as 12 floats (a rgb, bx rgb, by rgb, bz rgb), for one
// unit of each light. Fine grid: sky radiance, ground radiance, bulb intensity (bounces only, no direct
// light). Coarse grid: 15 sun directions (SUN_S x SUN_K), bounces only. File order: fine shut, fine
// open, sun shut, sun open; x fastest, then y, then z.
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {readFileSync,writeFileSync} from 'node:fs';
import {FINE,COARSE,centre,SUN_K,SUN_S} from '../../src/scene/roomGrid.ts';
import {sunArc} from '../../src/scene/sunArc.ts';
const PITCH=0.415,PEAK=2.74+2.12*PITCH;
// FURNACE=1 checks the tracer: everything white, sky and ground both 1, so sky + ground must be PI everywhere
const FURNACE=!!process.env.FURNACE;
const GLASS=FURNACE?1:0.85, DEPTH=FURNACE?5000:24;
// lighting.ts aims the sun from 22 m away at (0,0,1), not the origin.
const suns = SUN_S.flatMap(([s, f]) => SUN_K.map(k => {
  const { azim, elev } = sunArc(k, s, f, { elev: 0, azim: 0 });
  const x = Math.sin(azim) * Math.cos(elev), y = Math.sin(elev), z = Math.cos(azim) * Math.cos(elev) - 1 / 22;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
}));
const BULB=[0,PEAK-0.85,-0.15];
function load(open,angle){
 const meshes=JSON.parse(readFileSync(workerData.shed)).filter(m=>m.tri);
 const T=[],A=[];
 const hinge=[[-1.816,1.75],[-0.244,1.75]];
 for(const m of meshes){
  if(m.leaf>=0&&(m.col.length||m.albedo[1]<0.01))continue; // wreaths
  if(m.em>0||m.name===''&&m.tri.length/9===24&&m.metal===0.65)continue; // bulb and shade: the light goes through them in the app too
  const glass=m.tr;const n=m.tri.length/9;
  for(let i=0;i<n;i++){const t=m.tri.slice(i*9,i*9+9);
   if(m.leaf>=0&&open){const h=hinge[m.leaf],a=(m.leaf?1:-1)*angle,c=Math.cos(a),s=Math.sin(a);for(let k=0;k<3;k++){const x=t[k*3]-h[0],z=t[k*3+2]-h[1];t[k*3]=h[0]+x*c+z*s;t[k*3+2]=h[1]-x*s+z*c}}
   T.push(...t);
   let al=m.col.length?m.col.slice(i*3,i*3+3).map((v,k)=>v*m.albedo[k]):m.albedo;
   if(glass)A.push(-1,0,0);else A.push(...al.map(v=>FURNACE?1:Math.min(v,0.85)));
  }}
 return build(new Float32Array(T),new Float32Array(A));
}
function build(T,A){const n=T.length/9;const idx=new Uint32Array(n).map((_,i)=>i);const C=new Float32Array(n*3);
 for(let i=0;i<n;i++)for(let k=0;k<3;k++)C[i*3+k]=(T[i*9+k]+T[i*9+3+k]+T[i*9+6+k])/3;
 const B=[],N=[];// bounds, [left/start,count]
 const rec=(s,e)=>{const id=N.length/2;N.push(0,0);const lo=[9e9,9e9,9e9],hi=[-9e9,-9e9,-9e9],cl=[9e9,9e9,9e9],ch=[-9e9,-9e9,-9e9];
  for(let q=s;q<e;q++){const i=idx[q];for(let k=0;k<3;k++){for(let v=0;v<3;v++){const x=T[i*9+v*3+k];if(x<lo[k])lo[k]=x;if(x>hi[k])hi[k]=x}const c=C[i*3+k];if(c<cl[k])cl[k]=c;if(c>ch[k])ch[k]=c}}
  B.push(...lo,...hi);
  if(e-s<=4){N[id*2]=s;N[id*2+1]=e-s;return id}
  // binned SAH
  let best=1e30,bk=-1,bs=0;const NB=12;
  for(let k=0;k<3;k++){const w=ch[k]-cl[k];if(w<1e-6)continue;const cnt=new Array(NB).fill(0),bl=Array.from({length:NB},()=>[9e9,9e9,9e9,-9e9,-9e9,-9e9]);
   for(let q=s;q<e;q++){const i=idx[q],b=Math.min(NB-1,Math.floor((C[i*3+k]-cl[k])/w*NB));cnt[b]++;const bb=bl[b];for(let a=0;a<3;a++)for(let v=0;v<3;v++){const x=T[i*9+v*3+a];if(x<bb[a])bb[a]=x;if(x>bb[a+3])bb[a+3]=x}}
   const area=b=>{const x=b[3]-b[0],y=b[4]-b[1],z=b[5]-b[2];return x<0?0:x*y+y*z+z*x};
   const mer=(a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.min(a[2],b[2]),Math.max(a[3],b[3]),Math.max(a[4],b[4]),Math.max(a[5],b[5])];
   const R=[];let acc=[9e9,9e9,9e9,-9e9,-9e9,-9e9],c=0;for(let b=NB-1;b>0;b--){acc=mer(acc,bl[b]);c+=cnt[b];R[b]=c*area(acc)}
   acc=[9e9,9e9,9e9,-9e9,-9e9,-9e9];c=0;for(let b=0;b<NB-1;b++){acc=mer(acc,bl[b]);c+=cnt[b];if(c===0||c===e-s)continue;const v=c*area(acc)+R[b+1];if(v<best){best=v;bk=k;bs=b}}}
  let m;
  if(bk<0)m=(s+e)>>1;else{const w=ch[bk]-cl[bk];let i=s,j=e-1;while(i<=j){const b=Math.min(NB-1,Math.floor((C[idx[i]*3+bk]-cl[bk])/w*NB));if(b<=bs)i++;else{const t=idx[i];idx[i]=idx[j];idx[j]=t;j--}}m=i}
  rec(s,m);const r=rec(m,e);N[id*2]=r;N[id*2+1]=0;return id};
 rec(0,n);
 // triangles in order, edges
 const E=new Float32Array(n*9),G=new Float32Array(n*3),AL=new Float32Array(n*3);
 for(let q=0;q<n;q++){const i=idx[q]*9;for(let k=0;k<3;k++){E[q*9+k]=T[i+k];E[q*9+3+k]=T[i+3+k]-T[i+k];E[q*9+6+k]=T[i+6+k]-T[i+k];AL[q*3+k]=A[idx[q]*3+k]}
  const [a,b,c,d,e,f]=E.subarray(q*9+3,q*9+9);let x=b*f-c*e,y=c*d-a*f,z=a*e-b*d;const l=Math.hypot(x,y,z)||1;G[q*3]=x/l;G[q*3+1]=y/l;G[q*3+2]=z/l}
 return {B:new Float32Array(B),N:new Uint32Array(N),E,G,AL};
}
const stack=new Uint32Array(128);
let hitT=0,hitI=-1,through=1;
// nearest solid hit; glass on the way counts in `through`. any: stop at first solid
function trace(S,ox,oy,oz,dx,dy,dz,tmax,any){const {B,N,E,AL}=S;const ix=1/(dx||1e-9),iy=1/(dy||1e-9),iz=1/(dz||1e-9);let sp=0;stack[sp++]=0;hitT=tmax;hitI=-1;const gl=[];
 while(sp){const id=stack[--sp],b=id*6;
  const x0=(B[b]-ox)*ix,x1=(B[b+3]-ox)*ix,y0=(B[b+1]-oy)*iy,y1=(B[b+4]-oy)*iy,z0=(B[b+2]-oz)*iz,z1=(B[b+5]-oz)*iz;
  const tn=Math.max(Math.min(x0,x1),Math.min(y0,y1),Math.min(z0,z1),0),tf=Math.min(Math.max(x0,x1),Math.max(y0,y1),Math.max(z0,z1),hitT);
  if(tn>tf)continue;const cnt=N[id*2+1];
  if(!cnt){stack[sp++]=N[id*2];stack[sp++]=id+1;continue}
  for(let q=N[id*2],e=q+cnt;q<e;q++){const i=q*9,ax=E[i+3],ay=E[i+4],az=E[i+5],bx=E[i+6],by=E[i+7],bz=E[i+8];
   const px=dy*bz-dz*by,py=dz*bx-dx*bz,pz=dx*by-dy*bx,det=ax*px+ay*py+az*pz;if(det>-1e-12&&det<1e-12)continue;const inv=1/det;
   const tx=ox-E[i],ty=oy-E[i+1],tz=oz-E[i+2],u=(tx*px+ty*py+tz*pz)*inv;if(u<0||u>1)continue;
   const qx=ty*az-tz*ay,qy=tz*ax-tx*az,qz=tx*ay-ty*ax,v=(dx*qx+dy*qy+dz*qz)*inv;if(v<0||u+v>1)continue;
   const t=(bx*qx+by*qy+bz*qz)*inv;if(t<1e-4||t>=hitT)continue;
   if(AL[q*3]<0){gl.push(t);continue}
   hitT=t;hitI=q;if(any)return false}
 }
 through=1;for(const t of gl)if(t<hitT)through*=GLASS;return hitI<0}
if(!isMainThread){
 const {open,coarse,rays,jobs}=workerData;const S=load(open,workerData.angle);const g=coarse?COARSE:FINE;
 // bases: fine: sky, ground, bulb; coarse: the suns
 const nb=coarse?suns.length:3;
 let seed=workerData.seed;const rnd=()=>{seed=(seed+0x6d2b79f5)|0;let t=Math.imul(seed^(seed>>>15),1|seed);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296};
 for(const job of jobs){const [i,j,k]=job;const P=centre(g,i,j,k);const acc=new Float64Array(nb*12);let back=0;
  const r1=rnd(),r2=rnd();
  for(let s=0;s<rays;s++){const z=1-2*((s+r1)/rays),ph=2*Math.PI*((s*0.6180339887+r2)%1),r=Math.sqrt(1-z*z);let dx=r*Math.cos(ph),dy=z,dz=r*Math.sin(ph);const wx=dx,wy=dy,wz=dz;
   let ox=P[0],oy=P[1],oz=P[2];let tr=1,tg=1,tb=1;
   const add=(b,cr,cg,cb)=>{const o=b*12;acc[o]+=cr;acc[o+1]+=cg;acc[o+2]+=cb;acc[o+3]+=cr*wx;acc[o+4]+=cg*wx;acc[o+5]+=cb*wx;acc[o+6]+=cr*wy;acc[o+7]+=cg*wy;acc[o+8]+=cb*wy;acc[o+9]+=cr*wz;acc[o+10]+=cg*wz;acc[o+11]+=cb*wz};
   for(let d=0;d<DEPTH;d++){
    trace(S,ox,oy,oz,dx,dy,dz,1e9,false);const tgd=dy<0?(0-oy)/dy:1e9;const T0=through;
    if(hitI<0||tgd<hitT){tr*=T0;tg*=T0;tb*=T0;if(!coarse)add(dy>0?0:1,tr,tg,tb);break}
    tr*=T0;tg*=T0;tb*=T0;const q=hitI,t=hitT;
    let nx=S.G[q*3],ny=S.G[q*3+1],nz=S.G[q*3+2];const facing=nx*dx+ny*dy+nz*dz;
    if(facing>0){if(d===0){back++}nx=-nx;ny=-ny;nz=-nz}
    ox+=dx*t+nx*1e-3;oy+=dy*t+ny*1e-3;oz+=dz*t+nz*1e-3;
    tr*=S.AL[q*3];tg*=S.AL[q*3+1];tb*=S.AL[q*3+2];
    // direct light here (radiance per unit of light: / PI)
    if(coarse){for(let u=0;u<nb;u++){const L=suns[u],c=nx*L[0]+ny*L[1]+nz*L[2];if(c>0&&trace(S,ox,oy,oz,L[0],L[1],L[2],1e9,true)){const w=c*through/Math.PI;add(u,tr*w,tg*w,tb*w)}}}
    else{const lx=BULB[0]-ox,ly=BULB[1]-oy,lz=BULB[2]-oz,l=Math.hypot(lx,ly,lz),c=(nx*lx+ny*ly+nz*lz)/l;
     if(c>0&&oz<1.9&&trace(S,ox,oy,oz,lx/l,ly/l,lz/l,l-0.05,true)){const w=c*through*Math.pow(Math.max(l,0.3),-1.6)/Math.PI;add(2,tr*w,tg*w,tb*w)}}
    const pm=Math.max(tr,tg,tb);if(!FURNACE&&d>2){const p=Math.min(0.95,pm*1.5);if(rnd()>=p)break;tr/=p;tg/=p;tb/=p}
    // cosine bounce
    const a=rnd()*2*Math.PI,uu=rnd(),rr=Math.sqrt(uu);let sx,sy,sz;const sg=nz>=0?1:-1,aa=-1/(sg+nz),bb=nx*ny*aa;
    const t1=[1+sg*nx*nx*aa,sg*bb,-sg*nx],t2=[bb,sg+ny*ny*aa,-ny];const ca=rr*Math.cos(a),sa=rr*Math.sin(a),cz=Math.sqrt(1-uu);
    dx=ca*t1[0]+sa*t2[0]+cz*nx;dy=ca*t1[1]+sa*t2[1]+cz*ny;dz=ca*t1[2]+sa*t2[2]+cz*nz;
   }}
  // E(n) = a + b.n :  a = mean*PI, b = 2 PI mean(L w)
  const out=new Float32Array(nb*12);for(let b=0;b<nb;b++)for(let c=0;c<12;c++)out[b*12+c]=acc[b*12+c]/rays*(c<3?Math.PI:2*Math.PI);
  const roof=P[1]>PEAK-0.05-PITCH*Math.abs(P[0]);
  parentPort.postMessage({job,out,bad:back/rays>0.2||roof,inside:!roof&&back/rays>0.2});
 }
}else{
 const [SHED_FILE,OUT]=process.argv.slice(2);if(!SHED_FILE || (!OUT && !FURNACE))throw Error('usage: bake.mjs shed.json room.f32');
 const q=+(process.env.RAYS||1024);const t0=Date.now();
 const {DOOR_MAX_ANGLE}=await import('../../src/scene/yard.ts');
 const run=(open,coarse,rays)=>new Promise((res,rej)=>{const g=coarse?COARSE:FINE,nb=coarse?suns.length:3;const n=g.nx*g.ny*g.nz;const data=new Float32Array(n*nb*12),bad=new Uint8Array(n);
  const jobs=[],inside=[];for(let k=0;k<g.nz;k++)for(let j=0;j<g.ny;j++)for(let i=0;i<g.nx;i++)jobs.push([i,j,k]);
  const W=12;let left=W;for(let w=0;w<W;w++){const wk=new Worker(new URL(import.meta.url),{workerData:{shed:SHED_FILE,open,coarse,rays,angle:DOOR_MAX_ANGLE,seed:w*977+1,jobs:jobs.filter((_,i)=>i%W===w)}});
   wk.on('message',m=>{const [i,j,k]=m.job,id=i+g.nx*(j+g.ny*k);data.set(m.out,id*nb*12);bad[id]=m.bad?1:0;if(m.inside)inside.push(m.job.join())});wk.on('error',rej);wk.on('exit',()=>{if(!--left){
    // fill the bad ones from their neighbours
    let b=bad.slice(),nbad=b.reduce((a,v)=>a+v,0);const bad0=nbad;
    while(nbad){const nx=b.slice();for(let k=0;k<g.nz;k++)for(let j=0;j<g.ny;j++)for(let i=0;i<g.nx;i++){const id=i+g.nx*(j+g.ny*k);if(!b[id])continue;let c=0;const s=new Float64Array(nb*12);
      for(const [x,y,z] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){const I=i+x,J=j+y,K=k+z;if(I<0||J<0||K<0||I>=g.nx||J>=g.ny||K>=g.nz)continue;const o=I+g.nx*(J+g.ny*K);if(b[o])continue;c++;for(let u=0;u<nb*12;u++)s[u]+=data[o*nb*12+u]}
      if(c){for(let u=0;u<nb*12;u++)data[id*nb*12+u]=s[u]/c;nx[id]=0;nbad--}}b=nx}
    console.log(open?'open':'shut',coarse?'sun':'sky',`${bad0}/${n} filled, ${inside.length} of them below the roof`,process.env.LIST?inside.sort().join(' '):'',((Date.now()-t0)/1000).toFixed(1)+'s');res(data)}})}});
 if (FURNACE) {
   for (const open of [false, true]) {
     const d = await run(open, false, q), e = [];
     for (let i = 0; i < d.length; i += 36) e.push((d[i + 1] + d[i + 13]) / Math.PI);
     const mean = e.reduce((a, v) => a + v, 0) / e.length;
     console.log(open ? 'open' : 'shut', '(sky + ground) / PI: mean', mean.toFixed(4),
       'min', Math.min(...e).toFixed(3), 'max', Math.max(...e).toFixed(3));
   }
   process.exit();
 }
 const R={};for(const o of [0,1]){R[`fine${o}`]=await run(!!o,false,q*2);R[`sun${o}`]=await run(!!o,true,q)}
 const all=[R.fine0,R.fine1,R.sun0,R.sun1];const buf=new Float32Array(all.reduce((a,v)=>a+v.length,0));let o=0;for(const a of all){buf.set(a,o);o+=a.length}
 writeFileSync(OUT,Buffer.from(buf.buffer));
 const g=FINE;const at=(R,b,i,j,k)=>[...R.subarray((i+g.nx*(j+g.ny*k))*36+b*12,(i+g.nx*(j+g.ny*k))*36+b*12+3)].map(v=>v.toFixed(3)).join();
 for(const [n,p] of Object.entries({door:[4,3,12],mid:[8,4,7],back:[8,4,0],under:[6,1,0],ceil:[8,12,7],corner:[16,4,0]}))console.log(n,'shut',[0,1,2].map(b=>at(R.fine0,b,...p)).join(' | '),' open',[0,1,2].map(b=>at(R.fine1,b,...p)).join(' | '));
}
