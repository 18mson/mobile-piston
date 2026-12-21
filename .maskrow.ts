import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
const m = await loadAlpineMasksNode();
const arg=process.argv[2]; if(arg==='cols'){const x=+process.argv[3]; for(let y=+process.argv[4];y<=+process.argv[5];y+=10){let s='';for(let dx=-40;dx<=40;dx+=5){s+=(m.dirt[(y)*m.width+(x+dx)]?'D':m.asphalt[(y)*m.width+(x+dx)]?'A':'.');} console.log('y='+y+' '+s);} }
else {for(const yStr of process.argv.slice(2)){const y=+yStr; let runs:number[][]=[]; let start=-1; for(let x=2280;x<=2480;x++){const d=m.dirt[y*m.width+x],a=m.asphalt[y*m.width+x]; const on=d||a; if(on&&start<0)start=x; if(!on&&start>=0){runs.push([start,x-1]);start=-1;}} console.log('y='+y,runs.map(r=>r.join('-')).join(' '));}}
