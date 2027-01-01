// Triangles of the shed (world space, doors shut) with mean albedo per mesh
import {open,sleep} from './chrome.mjs';import {writeFileSync} from 'node:fs';
if(!process.argv[2])throw Error('usage: dump.mjs shed.json');
const t=await open();
try{await t.go('time=afternoon&quality=low');await sleep(3000);
const r=await t.ev(`(()=>{const T=__tj,out=[];
const cv=document.createElement('canvas');cv.width=cv.height=32;const cx=cv.getContext('2d',{willReadFrequently:true});
const lin=c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
const mean=m=>{if(!m||!m.image)return [1,1,1];cx.drawImage(m.image,0,0,32,32);const d=cx.getImageData(0,0,32,32).data;let s=[0,0,0];for(let i=0;i<d.length;i+=4)for(let k=0;k<3;k++)s[k]+=lin(d[i+k]/255);return s.map(v=>v/1024)};
const memo=new Map();
T.shed.group.updateWorldMatrix(true,true);
T.shed.group.traverse(o=>{if(!o.isMesh||o.isInstancedMesh||!o.visible)return;const m=o.material;if(Array.isArray(m)){out.push({name:'ARRAY '+o.name});return}
let p=o;let leaf=-1;while(p){const i=T.shed.doorLeaves.indexOf(p);if(i>=0)leaf=i;p=p.parent}
if(!memo.has(m))memo.set(m,mean(m.map));const tx=memo.get(m),c=m.color||{r:1,g:1,b:1};
const g=o.geometry,P=g.attributes.position,C=m.vertexColors&&g.attributes.color,ix=g.index;const n=ix?ix.count:P.count;const tri=[],col=[];
const v=T.camera.position.clone();
const flip=o.matrixWorld.determinant()<0; // a mirrored mesh winds the other way
for(let i=0;i<n;i++){const j=flip?i-i%3+[0,2,1][i%3]:i,k=ix?ix.getX(j):j;v.fromBufferAttribute(P,k).applyMatrix4(o.matrixWorld);tri.push(+v.x.toFixed(4),+v.y.toFixed(4),+v.z.toFixed(4));if(C&&i%3===0)col.push(+C.getX(k).toFixed(3),+C.getY(k).toFixed(3),+C.getZ(k).toFixed(3))}
out.push({name:o.name,leaf,tr:!!m.transparent,metal:m.metalness||0,em:(m.emissiveIntensity||0)*(m.emissive?m.emissive.r:0),albedo:[tx[0]*c.r,tx[1]*c.g,tx[2]*c.b].map(v=>+v.toFixed(4)),tri,col})});
return JSON.stringify(out)})()`);
writeFileSync(process.argv[2],r);const o=JSON.parse(r);for(const m of o)console.log(m.name,m.leaf,m.tr,m.metal,m.em,m.albedo?.join(),m.tri?.length/9,m.col?.length?'vc':'');
}finally{t.close()}
