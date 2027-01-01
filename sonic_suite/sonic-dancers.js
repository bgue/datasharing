/* ============================================================
   Sonic Suite: the person, the dancers and the border (sonic-dancers.js)
   Drawing only. Used by the play screen (sonic-playroom.js).
   person(c, x, y, size, u, m, colour, { dim, big })   one line draws a person; u = how far through the round, m = stick man 0 to Picasso 1
   read(hits, late, even)                              how somebody played -> how their dancer moves. hits: a step each, 0 nothing, 1 low, 2 middle, 3 high
   floor(c, [[x, y, w, h]], dancers, beat, m, size)    everybody on the floor, shrinking until they fit. A dancer: { hits, q, seed, tall, col, now }
   glow(c, w, h, u, colour), border(c, w, h, u, colour)   four sides are four bars, a piece for every beat
   ============================================================ */
(function () {
'use strict';
const circ=(x,y,r,a0,a1,n=24)=>Array.from({length:n+1},(_,i)=>{const a=a0+(a1-a0)*i/n;return[x+r*Math.cos(a),y+r*Math.sin(a)]}),H=Math.PI/2;
// a line through points; m bends it from straight (0) to flowing (1)
function curve(p,m){const o=[];for(let i=0;i<p.length-1;i++){const a=p[i-1]||p[i],b=p[i],c=p[i+1],d=p[i+2]||c;for(let k=0;k<12;k++){const t=k/12,q=t*t,r=q*t,h1=2*r-3*q+1,h2=-2*r+3*q,h3=r-2*q+t,h4=r-q,e=t*t*(3-2*t);o.push([0,1].map(j=>(b[j]*h1+c[j]*h2+(c[j]-a[j])*.5*h3+(d[j]-b[j])*.5*h4)*m+(b[j]+(c[j]-b[j])*t)*(1-m)))}}o.push(p[p.length-1]);return o}
function even(p,n){const L=[0];for(let i=1;i<p.length;i++)L.push(L[i-1]+Math.hypot(p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]));const T=L[L.length-1]||1,o=[];let j=0;for(let k=0;k<n;k++){const t=T*k/(n-1);while(j<L.length-2&&L[j+1]<t)j++;const f=L[j+1]==L[j]?0:(t-L[j])/(L[j+1]-L[j]);o.push([p[j][0]+(p[j+1][0]-p[j][0])*f,p[j][1]+(p[j+1][1]-p[j][1])*f])}return o}
const N=120,S=[100,98],E1=[78,116],L1=[56,134],E2=[122,116],L2=[144,134],HP=[100,172],KR=[118,212],FR=[134,250],TR=[152,250],KL=[82,212],FL=[66,250],TL=[48,250];
// each bar: its lines as [stick man points, Picasso points], one for one, and whether it is always round
const BARS=[
 [[circ(100,46,26,H,5*H,10),[[100,88],[82,82],[68,64],[62,40],[72,18],[96,7],[122,12],[138,32],[136,58],[122,78],[104,88]],1]],
 [[[[100,72],S,E1,L1,L1,L1,E1,E1,S,S,E2,E2,L2,L2,L2,E2,S,[100,130],[100,150],HP],
   [[104,88],[88,100],[58,106],[36,130],[34,160],[58,172],[82,164],[62,150],[60,138],[80,122],[112,108],[142,104],[164,74],[168,40],[180,34],[188,70],[178,104],[140,130],[130,156],[126,180]]]],
 [[[HP,KR,FR,FR,TR,FR,FR,KR,HP,KL,FL,FL,TL,FL,FL,KL,HP],
   [[126,180],[146,206],[150,236],[142,268],[174,280],[150,286],[122,280],[124,240],[106,206],[94,232],[80,262],[72,284],[30,282],[54,268],[54,234],[68,200],[84,164]]]],
 [[circ(90,41,3,0,4*H,4),[[70,42],[80,33],[93,40],[82,48],[70,42]]],[circ(110,41,3,0,4*H,4),[[110,24],[122,17],[132,27],[120,33],[110,24]]],
  [[[100,46],[100,47],[100,48],[100,49],[100,50]],[[98,8],[103,30],[90,52],[86,58],[102,60]]],[[[88,54],[91,58],[95,60],[100,61],[105,60],[109,58],[112,54]],[[88,72],[98,67],[104,71],[114,66],[104,77],[94,76],[88,72]]],
  [[[99,122],[100,122],[101,122]],[[80,130],[104,136],[134,124]]],[[[99,140],[100,140],[101,140]],[[84,148],[106,154],[130,142]]]]];
const pts=(q,m)=>q[0].map((a,i)=>[a[0]+(q[1][i][0]-a[0])*m,a[1]+(q[1][i][1]-a[1])*m]),mix=(q,m)=>even(curve(pts(q,m),q[2]?1:m),N);
// a person, drawn up to u (0-1 of the round)
function person(c,x,y,k,u,m,col,o={}){c.save();c.translate(x,y);c.scale(k,k);c.lineCap=c.lineJoin='round';let tip=null;
 const plane=(p,cl,a)=>{if(a<=0)return;c.globalAlpha=a*m*(o.dim||1);c.fillStyle=cl;c.beginPath();p.forEach((q,i)=>i?c.lineTo(...q):c.moveTo(...q));c.fill();c.globalAlpha=1};
 if(m>.05){const hd=mix(BARS[0][0],m),b=v=>Math.max(0,Math.min(1,v*4)),t=pts(BARS[1][0],m);plane(hd,col,.55*b(u-.75));plane(hd.slice(N/2),'#fff',.2*b(u-.75));plane([t[1],t[2],t[8],t[6],t[19],t[18],t[17],t[11],t[10],t[1]],col,.6*b(u-.75));plane([t[10],t[11],t[17],t[18],t[19]],'#fff',.13*b(u-.75))}
 BARS.forEach((lines,bi)=>{const f=u*4-bi;if(f<=0)return;const each=1/lines.length;lines.forEach((q,li)=>{const g=Math.min(1,(f-li*each)/each);if(g<=0)return;const p=mix(q,m),n=Math.max(1,Math.floor(g*(N-1)));c.strokeStyle=col;c.globalAlpha=o.dim||1;c.lineWidth=bi==3?3.6:5.2;c.beginPath();for(let i=0;i<=n;i++)i?c.lineTo(...p[i]):c.moveTo(...p[i]);c.stroke();if(g<1&&u<1)tip=p[n]})});
 if(tip&&!o.dim){c.globalAlpha=1;c.fillStyle='#fff';c.beginPath();c.arc(tip[0],tip[1],o.big||6,0,7);c.fill()}c.restore()}
// ---- the dancers. Each one dances the round it came from. hits: 16 steps, 0 nothing, 1 low, 2 middle, 3 high ----
const clampd=(v,a,b)=>Math.max(a,Math.min(b,v)),rnd=n=>{const x=Math.sin(n*127.1+31.7)*43758.5453;return x-Math.floor(x)};
// how somebody played -> how their dancer moves, all 0 to 1
function read(hits,late,even){const on=hits.map((h,i)=>h?i:-1).filter(i=>i>=0),n=on.length||1,L=hits.length;let hit=0,same=0;for(let i=0;i<L-16;i++)if(hits[i]||hits[i+16]){hit++;same+=hits[i]==hits[i+16]}
 return{off:on.filter(i=>i%4).length/n,late,formal:clampd((hit?same/hit:0)*.8+(1-on.filter(i=>i%2).length/n)*.2-.1,0,1),busy:clampd(n/(L*.75),0,1),even}}
// hip across, crouch, lean, left hand, right hand, left foot, right foot
const MOVES={1:[[-3,4,1,[-9,4],[8,6],[-8,0],[5,0]],[3,4,-1,[-8,6],[9,4],[-5,0],[8,0]],[0,7,0,[-10,1],[10,1],[-9,0],[9,0]],[-4,2,3,[-7,8],[11,-3],[-5,0],[9,-6]],[4,2,-3,[-11,-3],[7,8],[-9,-6],[5,0]]],
 2:[[0,1,0,[-2,-3],[2,-3],[-5,0],[5,0]],[2,2,2,[-9,-1],[5,-7],[-4,0],[7,0]],[-2,2,-2,[-5,-7],[9,-1],[-7,0],[4,0]],[0,0,0,[-11,0],[11,0],[-6,0],[6,0]],[-3,3,4,[-10,6],[9,-6],[-8,0],[3,-4]]],
 3:[[0,-1,0,[-8,-11],[8,-11],[-4,0],[4,0]],[2,0,2,[-6,7],[7,-13],[-5,0],[5,-3]],[-2,0,-2,[-7,-13],[6,7],[-5,-3],[5,0]],[3,1,4,[-11,-6],[10,-9],[-9,-3],[4,0]],[-3,1,-4,[-10,-9],[11,-6],[-4,0],[9,-3]]]},REST=[0,1,0,[-6,8],[6,8],[-5,0],[5,0]];
const blend=(a,b,t)=>a.map((v,i)=>Array.isArray(v)?[v[0]+(b[i][0]-v[0])*t,v[1]+(b[i][1]-v[1])*t]:v+(b[i]-v)*t);
function poseAt(D,i){const h=D.hits[i];if(!h)return REST;const q=D.q,k=q.formal>.6?[0,1,2,3][(i/4|0)%(h==1?3:4)]:Math.floor(rnd(D.seed+i*(1-q.formal*.7)|0)*5)%5;let p=MOVES[h][k];const g=.75+q.even*.5-q.busy*.2+(h==1?.1:0);p=p.map((v,n)=>Array.isArray(v)?[v[0]*(n<5?g:1),v[1]*(n<5?g:g*.9)]:v*g);if(q.formal>.6)p=p.map((v,n)=>n==2?0:n==3||n==4?[Math.round(v[0]/5)*5,Math.round(v[1]/6)*6]:v);return p}
function mini(c,x,y,z,beat,m,col,D,dim){const q=D.q,W=D.hits.length,t=((beat*4-q.late*1.3)%W+W)%W,i=Math.floor(t);let a=-1,b=-1;for(let k=0;k<W;k++){const j=(i-k+W)%W;if(D.hits[j]){if(a<0)a=j;else{b=j;break}}}
 if(a<0)a=b=0;if(b<0)b=a;const age=(t-a+W)%W,spd=q.formal>.6?.35:.8+q.late*1.6,e=1-Math.pow(1-Math.min(1,age/spd),3),over=q.formal>.6?0:Math.sin(Math.min(1,age/4)*Math.PI*2)*(1-Math.min(1,age/4))*1.6;let p=blend(poseAt(D,b),poseAt(D,a),e);if(age>5)p=blend(p,REST,Math.min(1,(age-5)/3));if(dim){const on=D.hits.map((h,k)=>h?k:-1).filter(k=>k>=0);p=poseAt(D,on[D.seed%on.length]||0)}
 const sway=Math.sin(beat*Math.PI+(dim?0:D.seed))*(dim?1.3:(1-q.formal)*1.6),hx=p[0]+sway+(!dim&&D.hits[a]&&a%4?over*q.off*2:0),jump=!dim&&D.hits[a]&&a%4?Math.sin(Math.min(1,age/1.6)*Math.PI)*q.off*3.5:0,tall=D.tall,hy=-16*tall+p[1],sx=p[0]*.3+p[2]-q.late*3.2+over*.4,sy=hy-12*tall+q.late*1.2,spin=!dim&&q.even>.75&&q.off>.35&&a%16>11&&age<2?Math.cos(age*Math.PI):1;
 c.save();c.translate(x,y-jump*z);c.scale(z*(Math.abs(spin)<.15?.15:spin),z);c.globalAlpha=dim?.38:1;c.lineCap=c.lineJoin='round';c.strokeStyle=c.fillStyle=col;c.lineWidth=Math.max(2.2,1.3/z);
 const ln=v=>{const w=z<.6?v:even(curve(v,m),12);c.beginPath();w.forEach((u,n)=>n?c.lineTo(...u):c.moveTo(...u));c.stroke()};ln([[hx,hy],[(hx+sx)/2+m*p[2]*.6,(hy+sy)/2],[sx,sy]]);
 [[3,-1],[4,1]].forEach(([n,d])=>{const H=[sx+p[n][0],sy+2+p[n][1]];ln([[sx,sy+2],[(sx+H[0])/2+d*2.2,(sy+2+H[1])/2+2],H])});[[5,-1],[6,1]].forEach(([n,d])=>{const F=[p[n][0],p[n][1]];ln([[hx,hy],[(hx+F[0])/2+d*(1.5+p[1]*.5),(hy+F[1])/2],F])});
 c.beginPath();c.ellipse(sx+p[2]*.3-q.late,sy-7,5-m*.6,5+m*1.4,p[2]*.05-q.late*.25,0,7);c.stroke();if(m>.4){c.globalAlpha*=.5;c.beginPath();c.ellipse(sx+p[2]*.3-q.late,sy-7,4.4,6.4,0,-Math.PI/2,Math.PI/2);c.fill()}c.restore()}
// they shrink until everybody fits
function floor(c,areas,list,beat,m,big){let z=big+.05,A;do{z-=.05;A=areas.map(([x,y,w,h])=>({x,y,w,h,cols:Math.max(1,Math.floor(w/(31*z))),rows:Math.max(1,Math.floor(h/(45*z)))}))}while(z>.3&&A.reduce((s,a)=>s+a.cols*a.rows,0)<list.length);
 const spots=[],most=Math.max(...A.map(a=>a.rows*a.cols));for(let i=0;i<most;i++)A.forEach(a=>{if(i<a.rows*a.cols){const row=Math.floor(i/a.cols),col=i%a.cols;spots.push([a.x+(col+.5+(row%2?.12:-.12)*(a.cols>1))*a.w/a.cols,a.y+a.h-row*Math.min(a.h/a.rows,52*z)])}});
 list.map((d,i)=>[d,spots[list.length-1-i]]).filter(v=>v[1]).sort((a,b)=>a[1][1]-b[1][1]).forEach(([d,[x,y]])=>{d.spot=[x,y,z];mini(c,x,y,d.now?Math.max(z,Math.min(.95,z*1.45)):z,beat,d.m==null?m:d.m,d.col,d,!d.now)})}
// the border is the round: four sides are four bars, four pieces each, one lit on every beat
function side(w,h,i,r,n){const W=w-i,T=h-i,q=H/2,arc=(x,y,a,b)=>circ(x,y,r,a,b,6);return[[...arc(i+r,i+r,-3*q,-2*q),...arc(W-r,i+r,-2*q,-q)],[...arc(W-r,i+r,-q,0),...arc(W-r,T-r,0,q)],[...arc(W-r,T-r,q,2*q),...arc(i+r,T-r,2*q,3*q)],[...arc(i+r,T-r,3*q,4*q),...arc(i+r,i+r,4*q,5*q)]][n]}
function pieces(w,h,f){for(let n=0;n<4;n++){const p=even(side(w,h,9,20,n),201),g=Math.ceil(2.5/((n%2?h:w)/200));for(let q=0;q<4;q++)f(n*4+q,n,p.slice(q*50+(q?g:1),q*50+51-(q<3?g:1)))}}
// soft light behind everything
function glow(c,w,h,u,col){const now=Math.floor(u*16),f=u*16%1;pieces(w,h,(k,n,p)=>{if(k>now)return;const hit=k==now?1-f*.6:0,d=34+hit*34,x0=Math.min(...p.map(z=>z[0])),x1=Math.max(...p.map(z=>z[0])),y0=Math.min(...p.map(z=>z[1])),y1=Math.max(...p.map(z=>z[1])),g=n==0?c.createLinearGradient(0,0,0,d):n==1?c.createLinearGradient(w,0,w-d,0):n==2?c.createLinearGradient(0,h,0,h-d):c.createLinearGradient(0,0,d,0);
 [[0,.5],[.35,.2],[.7,.05],[1,0]].forEach(([t,v])=>{c.globalAlpha=1;g.addColorStop(t,col+Math.round(255*Math.min(1,v*(1+hit*.7))).toString(16).padStart(2,'0'))});c.fillStyle=g;n==0?c.fillRect(x0,0,x1-x0,d):n==1?c.fillRect(w-d,y0,d,y1-y0):n==2?c.fillRect(x0,h-d,x1-x0,d):c.fillRect(0,y0,d,y1-y0)})}
function border(c,w,h,u,col){const now=Math.floor(u*16),f=u*16%1;c.lineCap=c.lineJoin='round';pieces(w,h,(k,n,p)=>{const go=(wd,cl,al)=>{c.lineWidth=wd;c.strokeStyle=cl;c.globalAlpha=al;c.beginPath();p.forEach((z,i)=>i?c.lineTo(...z):c.moveTo(...z));c.stroke()};if(k>now)return go(3,'#475569',.7);const hit=k==now?1-f*.6:0;go(7+hit*4,col,1);if(hit)go(4,'#fff',hit*.9)});c.globalAlpha=1}
window.SonicDancers={person,read,floor,glow,border,rnd,clampd};
})();
