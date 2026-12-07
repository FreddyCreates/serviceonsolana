// Procedural decorative network, not a financial visualization. Canvas fallback is CSS.
export function mountScene(canvas){
 const ctx=canvas.getContext('2d');if(!ctx)return;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');let frame=0,w=0,h=0;
 function draw(ms){const rect=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2);if(rect.width!==w||rect.height!==h){w=rect.width;h=rect.height;canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);}ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);const time=reduced.matches?0:ms/1000,cx=w*.72,cy=h*.53,r=Math.min(w*.27,h*.44),pts=[];
 for(let i=0;i<64;i++){const z=1-2*(i+.5)/64,a=i*2.399963+time*.14,k=Math.sqrt(1-z*z),x=k*Math.cos(a),y=k*Math.sin(a),depth=1.4+.3*z;pts.push({x:cx+x*r/depth,y:cy+(y*.73+z*.25)*r/depth,z});}
 for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++){const a=pts[i],b=pts[j],dist=Math.hypot(a.x-b.x,a.y-b.y);if(dist<r*.27){ctx.strokeStyle='rgba(112,242,198,'+(.12*(1-dist/(r*.27)))+')';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}}
 for(const p of pts){ctx.fillStyle='rgba(142,255,211,'+(.28+.22*(p.z+1))+')';ctx.beginPath();ctx.arc(p.x,p.y,1.2+(.5*(p.z+1)),0,Math.PI*2);ctx.fill();}
 for(let j=0;j<3;j++){ctx.strokeStyle='rgba(151,180,255,.13)';ctx.beginPath();ctx.ellipse(cx,cy,r*(1+j*.12),r*.24,time*.04+j*Math.PI/3,0,Math.PI*2);ctx.stroke();}
 if(!document.hidden&&!reduced.matches)frame=requestAnimationFrame(draw);
 }
 function restart(){cancelAnimationFrame(frame);draw(performance.now());}document.addEventListener('visibilitychange',restart);reduced.addEventListener?.('change',restart);new ResizeObserver(()=>{if(reduced.matches)restart();}).observe(canvas);restart();
}
export function paintChart(canvas,samples){const ctx=canvas.getContext('2d');if(!ctx)return;const {width:w,height:h}=canvas.getBoundingClientRect(),d=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);const left=55,right=w-10,top=18,bottom=h-26;ctx.font='11px system-ui';ctx.fillStyle='#93a6b8';if(samples.length<2){ctx.textAlign='center';ctx.fillText('Waiting for two actual observations',w/2,h/2);return;}const prices=samples.map(s=>s.price),lo=Math.min(...prices),hi=Math.max(...prices),pad=Math.max((hi-lo)*.12,hi*.0005),min=lo-pad,max=hi+pad,t0=samples[0].at,t1=samples.at(-1).at;const x=s=>left+(right-left)*(s.at-t0)/(t1-t0),y=s=>bottom-(bottom-top)*(s.price-min)/(max-min);
 for(let i=0;i<5;i++){const yy=top+(bottom-top)*i/4;ctx.strokeStyle='#263745';ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(right,yy);ctx.stroke();ctx.textAlign='right';ctx.fillText((max-(max-min)*i/4).toFixed(2),left-6,yy+4);}
 ctx.beginPath();samples.forEach((s,i)=>i?ctx.lineTo(x(s),y(s)):ctx.moveTo(x(s),y(s)));ctx.strokeStyle='#8cf9cb';ctx.lineWidth=2;ctx.stroke();const last=samples.at(-1);ctx.fillStyle='#8cf9cb';ctx.beginPath();ctx.arc(x(last),y(last),4,0,Math.PI*2);ctx.fill();ctx.fillStyle='#93a6b8';ctx.textAlign='left';ctx.fillText(new Date(t0).toLocaleTimeString(),left,bottom+19);ctx.textAlign='right';ctx.fillText(new Date(t1).toLocaleTimeString(),right,bottom+19);
}
