import { loadAlpineMasksNode } from '/Users/a2238/Documents/workbench/mobile-piston/src/game/world/maskLoaderNode';
const masks = await loadAlpineMasksNode();
function sample(mask: Uint8Array, x: number, y: number): number { return mask[Math.round(y)*masks.width + Math.round(x)] ?? 0; }
const pts = process.argv.slice(2).map(s=>s.split(',').map(Number));
for (let i=0;i+1<pts.length;i++){
  const [x1,y1]=pts[i],[x2,y2]=pts[i+1];
  const n=Math.ceil(Math.hypot(x2-x1,y2-y1));
  let a=0,d=0,arr='';
  for(let k=0;k<=n;k++){const t=k/Math.max(1,n);const x=x1+(x2-x1)*t,y=y1+(y2-y1)*t; const av=sample(masks.asphalt,x,y), dv=sample(masks.dirt,x,y); if(av)a++; if(dv)d++; arr+=(av?'A':dv?'D':'.');}
  console.log(`${x1},${y1} -> ${x2},${y2} len=${n} asphalt=${a} dirt=${d} ${arr}`);
}
