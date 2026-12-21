import { loadAlpineMasksNode } from './src/game/world/maskLoaderNode';
const m = await loadAlpineMasksNode();
const [x0,y0,x1,y1,stepS] = process.argv.slice(2).map(Number);
const step = stepS ?? 6;
let header='      '; for(let x=x0;x<=x1;x+=step) header += Math.floor(x/step)%10; console.log(header);
for(let y=y0;y<=y1;y+=step){let row=String(y).padStart(4)+'  ';for(let x=x0;x<=x1;x+=step){const d=m.dirt[y*m.width+x],a=m.asphalt[y*m.width+x];row+=d?'d':a?'A':'.';}console.log(row);}
