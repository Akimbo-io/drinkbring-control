import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const SCR = process.argv[2];
const img = await loadImage(fs.readFileSync(`${SCR}/g-greygoose-src.png`));
const w = img.width, h = img.height;
const c = createCanvas(w, h); const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0);
const d = ctx.getImageData(0, 0, w, h).data;
const at = (x:number,y:number)=>(y*w+x)*4;
const lum=(i:number)=>(0.299*d[i]+0.587*d[i+1]+0.114*d[i+2])|0;
const corners:[number,number][]=[[0,0],[w-1,0],[0,h-1],[w-1,h-1]];
console.log(`dims ${w}x${h}`);
console.log("corners:", corners.map(([x,y])=>{const i=at(x,y);return `a${d[i+3]}/L${lum(i)}`;}).join("  "));
const transp = corners.filter(([x,y])=>d[at(x,y)+3]<16).length;
const whiteish = corners.filter(([x,y])=>{const i=at(x,y);return d[i]>=224&&d[i+1]>=224&&d[i+2]>=224;}).length;
console.log(`cutout? transparent-corners=${transp} whiteish-corners=${whiteish} -> ${transp>=3?"CUTOUT":"white-bg photo"}`);
const cx=Math.floor(w/2);
console.log("center column (alpha / luminance):");
for(let f=40;f<=100;f+=5){const y=Math.min(h-1,Math.floor(h*f/100));const i=at(cx,y);console.log(`  ${String(f).padStart(3)}%  y=${String(y).padStart(4)}  a=${String(d[i+3]).padStart(3)}  L=${lum(i)}`);}
