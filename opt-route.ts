import { loadAlpineWorldPackage, type RoadEdge } from './src/game/world/worldPackage';
const pkg = loadAlpineWorldPackage();
const g = pkg.graph as any;
const eventId = process.argv[2] ?? 'rimba-lumpur';
const ev = pkg.events.find((e) => e.id === eventId)!;
const closed = ev.closed === true || ev.kind === 'circuit';
const via: string[] = ev.route.via;
const segs: [string,string][] = [];
for (let i=0;i+1<via.length;i++) segs.push([via[i],via[i+1]]);
if (closed) segs.push([via[via.length-1],via[0]]);
const edgeLen = new Map<any,number>();
const nodeIdx = new Map<string,number>();
g.nodes.forEach((n:any,i:number)=>nodeIdx.set(n.id,i));
const edgeRef = new Map<any,number>();
g.edges.forEach((e:any,i:number)=>{edgeLen.set(e,i+1); edgeRef.set(e,i);}); // dummy
const len=(e:any)=>e.points.slice(1).reduce((s:number,p:any,i:number)=>s+Math.hypot(p.x-e.points[i].x,p.y-e.points[i].y),0);
const arcs: {edge:any,from:number,to:number,eid:number}[] = [];
const outArcs: number[][] = g.nodes.map(()=>[]);
g.edges.forEach((e:any,ei:number)=>{
  const a=nodeIdx.get(e.a)!, b=nodeIdx.get(e.b)!;
  outArcs[a].push(arcs.length); arcs.push({edge:e,from:a,to:b,eid:ei});
  if(!e.oneWay){ outArcs[b].push(arcs.length); arcs.push({edge:e,from:b,to:a,eid:ei}); }
});
const arcLen = arcs.map(a=>len(a.edge));
function shortest(from:string,to:string,weights:number[],prevEdgeId:string|null){
  const s=nodeIdx.get(from)!, t=nodeIdx.get(to)!;
  if(s===t) return {cost:0, arcs:[] as number[], lastEdge:null as string|null};
  const N=arcs.length; const dist=new Float64Array(N).fill(Infinity); const prev=new Int32Array(N).fill(-1); const done=new Uint8Array(N);
  for(const ai of outArcs[s]){ const a=arcs[ai]; if(prevEdgeId&&a.edge.id===prevEdgeId) continue; dist[ai]=arcLen[ai]*weights[a.eid]; }
  let goal=-1;
  // simple O(N^2) fine
  for(let it=0;it<N;it++){
    let u=-1,best=Infinity; for(let i=0;i<N;i++) if(!done[i]&&dist[i]<best){best=dist[i];u=i;}
    if(u===-1)break; done[u]=1; const a=arcs[u];
    if(a.to===t){goal=u;break;}
    for(const ni of outArcs[a.to]){ if(done[ni])continue; if(prevEdgeId && a.from===s && false){} const na=arcs[ni];
      if(na.edge.id===a.edge.id) continue; // no immediate U-turn
      const cand=best+arcLen[ni]*weights[na.eid];
      if(cand<dist[ni]-1e-9){dist[ni]=cand;prev[ni]=u;}
    }
  }
  if(goal===-1){ // allow U-turn fallback
    if(prevEdgeId){ return shortest(from,to,weights,null); }
    throw new Error(`no path ${from}->${to}`);
  }
  const chain:number[]=[]; for(let u=goal;u!==-1;u=prev[u]) chain.push(u); chain.reverse();
  const last=arcs[chain[chain.length-1]].edge.id;
  return {cost:dist[goal], arcs:chain, lastEdge:last};
}
// iterative penalty
let weights:number[] = g.edges.map(()=>1);
let bestSolution:any=null; let bestScore=Infinity;
for(let iter=0;iter<40;iter++){
  // compute whole closed route using weights, with seam: legs computed sequentially; first leg avoid previous if closed? We'll treat legs independently except U-turn carry not needed since at via nodes we enforce no same edge as arrival via next leg prevEdge? Actually shortest call from via node: prevEdge = previous leg last edge to ban U-turn at via. For closed, seam between closing and opening requires fixpoint: iterate legs until seam stable or reorder start.
  let parts:any[]=[];
  const solveAll=(seamBan:string|null)=>{
    parts=[]; let carry=seamBan;
    for(const [a,b] of segs){
      const r=shortest(a,b,weights,carry);
      parts.push({a,b,...r});
      carry=r.lastEdge;
    }
    return parts;
  };
  solveAll(null);
  let lastEdge = parts[parts.length-1].lastEdge;
  // try to enforce no U-turn at seam by re-solving opening leg with ban, then recompute rest; up to fixpoint
  for(let pass=0;pass<6;pass++){
    const p=parts[0]; const firstEdge = p.arcs.length?arcs[p.arcs[0]].edge.id:null;
    if(!closed || firstEdge!==lastEdge) break;
    const r0=shortest(segs[0][0],segs[0][1],weights,lastEdge);
    if(r0.arcs.length===0) break;
    // rebuild all legs sequentially with carry starting null but opening forced? easiest: recompute each leg with carry = r0.lastEdge thereafter, and seam again
    parts=[]; let carry=lastEdge;
    // first leg banned seam edge = lastEdge; subsequent need not ban previous? yes ban previous edge if same arrive/leave edge: use carry=r.lastEdge
    for(const [a,b] of segs){ const r=shortest(a,b,weights,carry); parts.push({a,b,...r}); carry=r.lastEdge; }
    const newLast=parts[parts.length-1].lastEdge;
    if(newLast===lastEdge) break; lastEdge=newLast;
  }
  const count = new Array(g.edges.length).fill(0); let total=0, dup=0;
  for(const p of parts) for(const ai of p.arcs){ count[arcs[ai].eid]++; total+=arcLen[ai]; }
  for(let i=0;i<count.length;i++) if(count[i]>1) dup += arcLen[outArcs[0][0]]===0?0: (g.edges[i].points?len(g.edges[i]):0)*(count[i]-1);
  const dupEdges = count.map((c,i)=>c>1?{id:g.edges[i].id,c,len:Math.round(len(g.edges[i]))}:null).filter(Boolean);
  console.log(`iter ${iter} total=${Math.round(total)} dup=${Math.round(dup)} dupEdges=${JSON.stringify(dupEdges)}`);
  const score = total + 20*dup; // penalty weighting
  if(dup===0 || dupEdges.length===0){
    if(total<bestScore){bestScore=total;bestSolution=parts;}
    // if no duplicates stop
    if(dupEdges.length===0) break;
  }
  if(score<bestScore && dupEdges.length===0){bestScore=score;bestSolution=parts;}
  if(dupEdges.length===0) break;
  // update weights: penalize duplicated edges multiplicatively
  for(const de of dupEdges){ const idx=g.edges.findIndex((e:any)=>e.id===de!.id); weights[idx] *= 1.8; }
}
function printParts(parts:any[]){
  for(const p of parts){
    console.log(` ${p.a} -> ${p.b}: ${p.arcs.map((ai:number)=>arcs[ai].edge.id).join(', ')}`);
  }
}
if(bestSolution){ console.log('BEST'); printParts(bestSolution); }
else { console.log('last'); printParts([]); }
