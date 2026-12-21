import sharp from 'sharp';
import { loadAlpineWorldPackage } from './src/game/world/worldPackage';
const [x0,y0,w,h,scaleStr]=process.argv.slice(2);
const X=+x0,Y=+y0,W=+w,H=+h,S=+(scaleStr??3);
const pkg=loadAlpineWorldPackage(); const g:any=pkg.graph;
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
let svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${W*S}" height="${H*S}" viewBox="${X} ${Y} ${W} ${H}">`;
for(const e of g.edges){
  const d=e.points.map((p:any,i:number)=>`${i?'L':'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const col=e.layer>0?'#00ffff':e.layer<0?'#ff00ff':e.surface==='asphalt'?'#ffff00':'#ff8800';
  svg+=`<path d="${d}" fill="none" stroke="${col}" stroke-width="1.2" opacity="0.85"/>`;
}
for(const n of g.nodes){ svg+=`<circle cx="${n.x}" cy="${n.y}" r="1.6" fill="#00ff00"/><text x="${n.x+2}" y="${n.y-2}" font-size="7" fill="#fff" stroke="#000" stroke-width="0.6" paint-order="stroke">${esc(n.id)}</text>`; }
for(const ev of pkg.events) for(const cp of ev.checkpoints){ svg+=`<circle cx="${cp.x}" cy="${cp.y}" r="5" fill="none" stroke="#ff0000" stroke-width="1.2"/>`; }
svg+='</svg>';
const base=await sharp('docs/world/reference_topdown.jpg').extract({left:Math.max(0,X),top:Math.max(0,Y),width:Math.min(W,2576-X),height:Math.min(H,1449-Y)}).resize(W*S,H*S,{kernel:'nearest'}).toBuffer();
await sharp(base).composite([{input:Buffer.from(svg)}]).png().toFile(`/private/var/folders/45/4bqncm0j3xb9zpl922h8d07w0000gn/T/opencode/zoom_${X}_${Y}.png`);
console.log('ok');
