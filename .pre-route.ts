import { readFileSync } from 'node:fs';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
const pkg:any=loadAlpineWorldPackage();
const g:any=JSON.parse(readFileSync('docs/world/verify/pre-v4/graph.json','utf8'));
const plen=(p:any[])=>p.slice(1).reduce((s,q,i)=>s+Math.hypot(q.x-p[i].x,q.y-p[i].y),0);
const elen=new Map<any,number>(); for(const e of g.edges) elen.set(e,plen(e.points));
const ni=new Map<string,number>(g.nodes.map((n:any,i:number)=>[n.id,i]));
const arcs:any[]=[]; const out:number[][]=g.nodes.map(()=>[]);
for(const e of g.edges){const a=ni.get(e.a)!,b=ni.get(e.b)!; out[a].push(arcs.length); arcs.push({e,from:a,to:b,len:elen.get(e)}); if(!e.oneWay){out[b].push(arcs.length); arcs.push({e,from:b,to:a,len:elen.get(e)});}}
const PEN=1e6;
function sp(from:string,to:string,avoid:any=null){const s=ni.get(from),t=ni.get(to); if(s===undefined||t===undefined) return null; if(s===t)return{chain:[],last:null}; const N=arcs.length; const dist=new Float64Array(N).fill(Infinity),prev=new Int32Array(N).fill(-1),done=new Uint8Array(N);
 const banned=(a:any)=>avoid&&a.from===s&&a.e===avoid;
 for(const ai of out[s]){if(banned(arcs[ai]))continue; dist[ai]=arcs[ai].len;}
 let goal=-1;
 for(let it=0;it<N;it++){let u=-1,best=Infinity; for(let i=0;i<N;i++) if(!done[i]&&dist[i]<best){best=dist[i];u=i;} if(u===-1)break; done[u]=1; const a=arcs[u]; if(a.to===t){goal=u;break;} for(const ni2 of out[a.to]){if(done[ni2]||banned(arcs[ni2]))continue; const na=arcs[ni2]; const c=best+na.len+(na.e===a.e?PEN:0); if(c<dist[ni2]-1e-9){dist[ni2]=c;prev[ni2]=u;}}}
 if(goal===-1){ if(avoid)return sp(from,to,null); return null;}
 const chain:any[]=[]; for(let u=goal;u!==-1;u=prev[u])chain.push(arcs[u]); chain.reverse(); return {chain,last:chain[chain.length-1]?.e};
}
const ev=pkg.events.find((e:any)=>e.id===(process.argv[2]??'rimba-lumpur'));
const closed=ev.closed===true||ev.kind==='circuit'; const via=ev.route.via; const segs:[string,string][]=[]; for(let i=0;i+1<via.length;i++)segs.push([via[i],via[i+1]]); if(closed)segs.push([via[via.length-1],via[0]]);
let carry:any=null; let tot=0;
for(const [a,b] of segs){const r=sp(a,b,carry)!; const len=r.chain.reduce((s:number,c:any)=>s+c.len,0); tot+=len; console.log(`${a}->${b} ${Math.round(len)}px: ${r.chain.map((c:any)=>c.e.id).join(',')}`); carry=r.last;}
console.log('total',Math.round(tot));
