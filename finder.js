/* =========================================================
   VISEUR INTELLIGENT — « Trouver mon cadrage »
   1. Analyse la scène (3, 2, 1…)
   2. Repère le meilleur sujet : détection d'objets (personnes, animaux,
      objets…) sur le téléphone, sinon carte de « saillance » (zone la plus
      graphique : contrastes, couleurs, lignes).
   3. Propose 3 cadrages notés sur 100 (serré, règle des tiers, large) selon
      les bords, la place du sujet, l'horizon et le zoom ; tu choisis d'un tap.
      Le cadre jaune te guide, le capteur vérifie que le téléphone est droit.
   4. Zoome sur le cadre, donne un conseil de lumière, déclenche.
   5. Enregistre aussi « ce que je vois » pour la comparaison Vu / Pris.
   Tout tourne sur le téléphone : aucune image n'est envoyée.
   ========================================================= */
const TFJS_URL='https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
const COCO_URL='https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js';
const COCO_FR={person:'personne',bicycle:'vélo',car:'voiture',motorcycle:'moto',airplane:'avion',bus:'bus',train:'train',truck:'camion',boat:'bateau','traffic light':'feu tricolore','fire hydrant':'borne incendie','stop sign':'panneau stop','parking meter':'parcmètre',bench:'banc',bird:'oiseau',cat:'chat',dog:'chien',horse:'cheval',sheep:'mouton',cow:'vache',elephant:'éléphant',bear:'ours',zebra:'zèbre',giraffe:'girafe',backpack:'sac à dos',umbrella:'parapluie',handbag:'sac à main',tie:'cravate',suitcase:'valise',frisbee:'frisbee',skis:'skis',snowboard:'snowboard','sports ball':'ballon',kite:'cerf-volant','baseball bat':'batte','baseball glove':'gant',skateboard:'skate',surfboard:'planche de surf','tennis racket':'raquette',bottle:'bouteille','wine glass':'verre',cup:'tasse',fork:'fourchette',knife:'couteau',spoon:'cuillère',bowl:'bol',banana:'banane',apple:'pomme',sandwich:'sandwich',orange:'orange',broccoli:'brocoli',carrot:'carotte','hot dog':'hot-dog',pizza:'pizza',donut:'donut',cake:'gâteau',chair:'chaise',couch:'canapé','potted plant':'plante',bed:'lit','dining table':'table',toilet:'toilettes',tv:'écran',laptop:'ordinateur',mouse:'souris',remote:'télécommande',keyboard:'clavier','cell phone':'téléphone',microwave:'micro-ondes',oven:'four',toaster:'grille-pain',sink:'évier',refrigerator:'frigo',book:'livre',clock:'horloge',vase:'vase',scissors:'ciseaux','teddy bear':'peluche','hair drier':'sèche-cheveux',toothbrush:'brosse à dents'};
const CLASS_WEIGHT={person:1.6,dog:1.4,cat:1.4,bird:1.3,horse:1.3};

const finder={active:false,phase:'idle',mode:null,target:null,prevDet:null,lostSince:0,centeredSince:0,timer:null,run:0};
let detector=null,detectorPromise=null;
const grid=document.createElement('canvas');

function loadScript(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.crossOrigin='anonymous';s.onload=res;s.onerror=rej;document.head.append(s)})}
function loadDetector(){
  if(!detectorPromise)detectorPromise=(async()=>{
    if(!window.tf)await loadScript(TFJS_URL);
    if(!window.cocoSsd)await loadScript(COCO_URL);
    detector=await cocoSsd.load({base:'lite_mobilenet_v2'});
    return detector;
  })().catch(()=>{detectorPromise=null;return null});
  return detectorPromise;
}
window.loadDetector=loadDetector;

/* ---------- Analyse ---------- */
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
// Coordonnées « visibles » normalisées (0..1 dans le viseur à zoom 1, déjà retournées en mode selfie)
function toVisible(b,r){let u=(b[0]-r.sx)/r.cw,v=(b[1]-r.sy)/r.ch;const w=b[2]/r.cw,h=b[3]/r.ch;if(facing==='user')u=1-u-w;return{u,v,w,h}}
function cropFromBox(b,cls){
  const n=clamp(Math.max(b.w,b.h)*1.4,.34,1);
  return{cu:b.u+b.w/2,cv:b.v+b.h*(cls==='person'?.42:.5),n};
}
function pickDetection(dets,r,prev){
  let best=null,bs=0;
  for(const d of dets){
    const b=toVisible(d.bbox,r);
    const ix=Math.min(1,b.u+b.w)-Math.max(0,b.u),iy=Math.min(1,b.v+b.h)-Math.max(0,b.v),area=Math.max(0,ix)*Math.max(0,iy);
    if(area<.012||area>.9)continue;
    const cx=b.u+b.w/2,cy=b.v+b.h/2;
    let s=d.score*Math.sqrt(area)*(CLASS_WEIGHT[d.class]||1)*(1-.4*Math.hypot(cx-.5,cy-.5));
    if(prev){if(d.class!==prev.cls)s*=.5;else s*=1+2*Math.exp(-((cx-prev.bx)**2+(cy-prev.by)**2)/.02)}
    if(s>bs){bs=s;best={box:b,cls:d.class}}
  }
  return best;
}
function sampleGrid(r){
  const gw=72,gh=Math.round(72/r.target);grid.width=gw;grid.height=gh;
  const g=grid.getContext('2d',{willReadFrequently:true});
  g.save();if(facing==='user'){g.translate(gw,0);g.scale(-1,1)}g.drawImage($('#video'),r.sx,r.sy,r.cw,r.ch,0,0,gw,gh);g.restore();
  return{gw,gh,d:g.getImageData(0,0,gw,gh).data};
}
// Carte de la scène : saillance (contrastes, couleurs, lignes) + ligne d'horizon
function sceneMap(r){
  const {gw,gh,d}=sampleGrid(r),N=gw*gh,L=new Float32Array(N);
  for(let i=0;i<N;i++)L[i]=.299*d[i*4]+.587*d[i*4+1]+.114*d[i*4+2];
  const W=gw+1,integ=()=>new Float32Array(W*(gh+1));
  const sumOf=(I,x0,y0,w,h)=>I[(y0+h)*W+x0+w]-I[y0*W+x0+w]-I[(y0+h)*W+x0]+I[y0*W+x0];
  // Moyenne locale des couleurs (chaque point comparé à son voisinage, pas à toute l'image)
  const IR=integ(),IG=integ(),IB=integ();
  for(let y=0;y<gh;y++){let a=0,b=0,c=0;for(let x=0;x<gw;x++){const i=y*gw+x,k=(y+1)*W+x+1;a+=d[i*4];b+=d[i*4+1];c+=d[i*4+2];IR[k]=IR[k-W]+a;IG[k]=IG[k-W]+b;IB[k]=IB[k-W]+c}}
  const rad=9,grad=new Float32Array(N),col=new Float32Array(N);let mG=1,mC=1;
  for(let y=1;y<gh-1;y++)for(let x=1;x<gw-1;x++){
    const i=y*gw+x,gx=L[i+1]-L[i-1],gy=L[i+gw]-L[i-gw];
    const x0=Math.max(0,x-rad),y0=Math.max(0,y-rad),w=Math.min(gw,x+rad+1)-x0,h=Math.min(gh,y+rad+1)-y0,a=w*h;
    grad[i]=Math.abs(gx)+Math.abs(gy);
    col[i]=Math.abs(d[i*4]-sumOf(IR,x0,y0,w,h)/a)+Math.abs(d[i*4+1]-sumOf(IG,x0,y0,w,h)/a)+Math.abs(d[i*4+2]-sumOf(IB,x0,y0,w,h)/a);
    if(grad[i]>mG)mG=grad[i];if(col[i]>mC)mC=col[i];
  }
  const S=new Float32Array(N),I=integ();
  for(let y=0;y<gh;y++){let row=0;for(let x=0;x<gw;x++){const i=y*gw+x;S[i]=.5*grad[i]/mG+.5*col[i]/mC;row+=S[i];I[(y+1)*W+x+1]=I[y*W+x+1]+row}}
  // Horizon : une ligne horizontale nette qui traverse presque toute l'image
  let horizon=null,hb=0;
  for(let y=Math.max(2,Math.round(gh*.15));y<Math.min(gh-3,gh*.85);y++){
    let c=0;
    for(let x=1;x<gw-1;x++){for(let k=-1;k<=1;k++){const i=(y+k)*gw+x,gy=Math.abs(L[i+gw]-L[i-gw]),gx=Math.abs(L[i+1]-L[i-1]);if(gy>14&&gy>1.5*gx){c++;break}}}
    const f=c/(gw-2);if(f>hb){hb=f;horizon=(y+.5)/gh}
  }
  if(hb<.55)horizon=null;
  return{gw,gh,d,S,grad,mG,horizon,sum:(x0,y0,w,h)=>sumOf(I,x0,y0,w,h)};
}
function mapRegion(m,cu,cv,nw,nh){
  const x0=clamp(Math.round((cu-nw/2)*m.gw),0,m.gw),x1=clamp(Math.round((cu+nw/2)*m.gw),0,m.gw);
  const y0=clamp(Math.round((cv-nh/2)*m.gh),0,m.gh),y1=clamp(Math.round((cv+nh/2)*m.gh),0,m.gh);
  return x1>x0&&y1>y0?{sum:m.sum(x0,y0,x1-x0,y1-y0),cells:(x1-x0)*(y1-y0)}:{sum:0,cells:0};
}
// Sujet trouvé par la saillance (quand la détection ne reconnaît rien)
function saliencySubject(m,prev){
  const {gw,gh,d,S,grad,mG}=m;
  let best=null,bs=-1;
  for(const n of [.38,.48,.6,.75]){
    const ww=Math.round(n*gw),hh=Math.round(n*gh);
    for(let y0=0;y0+hh<=gh;y0+=2)for(let x0=0;x0+ww<=gw;x0+=2){
      const cu=(x0+ww/2)/gw,cv=(y0+hh/2)/gh;
      let s=m.sum(x0,y0,ww,hh)/Math.pow(ww*hh,.78);
      if(prev)s*=1+.35*Math.exp(-((cu-prev.cu)**2+(cv-prev.cv)**2)/.015);
      if(s>bs){bs=s;best={cu,cv,n,x0,y0,ww,hh}}
    }
  }
  // Centre de gravité et étendue du sujet dans la zone retenue
  let thr=0,cnt=0;for(let y=best.y0;y<best.y0+best.hh;y++)for(let x=best.x0;x<best.x0+best.ww;x++){thr+=S[y*gw+x];cnt++}thr=thr/cnt*1.3;
  let sw=0,sx=0,sy=0,sxx=0,syy=0;
  for(let y=best.y0;y<best.y0+best.hh;y++)for(let x=best.x0;x<best.x0+best.ww;x++){const s=S[y*gw+x]-thr;if(s>0){sw+=s;sx+=s*(x+.5);sy+=s*(y+.5);sxx+=s*(x+.5)**2;syy+=s*(y+.5)**2}}
  let cu=best.cu,cv=best.cv,w=best.n/1.6,h=best.n/1.6;
  if(sw>0){const mx=sx/sw,my=sy/sw;cu=mx/gw;cv=my/gh;w=clamp(3.5*Math.sqrt(Math.max(0,sxx/sw-mx*mx))/gw,.08,best.n);h=clamp(3.5*Math.sqrt(Math.max(0,syy/sw-my*my))/gh,.08,best.n)}
  // Nom du sujet, deviné d'après les couleurs et les lignes de la zone
  let R=0,G=0,B=0,E=0,c=0;
  for(let y=best.y0;y<best.y0+best.hh;y++)for(let x=best.x0;x<best.x0+best.ww;x++){const i=y*gw+x;R+=d[i*4];G+=d[i*4+1];B+=d[i*4+2];E+=grad[i]/mG;c++}
  R/=c;G/=c;B/=c;E/=c;const lum=.299*R+.587*G+.114*B,sat=Math.max(R,G,B)-Math.min(R,G,B);
  let label='sujet principal';
  if(G>R*1.08&&G>B*1.05)label='végétation';
  else if(B>R*1.12&&lum>140&&E<.18)label='ciel';
  else if(E>.22&&sat<45)label='architecture';
  else if(E>.22)label='détails graphiques';
  else if(lum>175)label='zone lumineuse';
  return{box:{u:cu-w/2,v:cv-h/2,w,h},cls:null,label};
}

/* ---------- Propositions de cadrage notées ---------- */
const KINDS=[{id:'serre',name:'Serré'},{id:'tiers',name:'Tiers'},{id:'large',name:'Large'}];
const KIND_FULL={serre:'Plan serré',tiers:'Règle des tiers',large:'Plan large'};
const LANDSCAPE=['végétation','ciel','architecture'];
const ANIMALS=['dog','cat','bird','horse','sheep','cow','elephant','bear','zebra','giraffe'];
function makeCrops(sub,m){
  const b=sub.box,cx=b.u+b.w/2,cy=b.v+b.h/2,person=sub.cls==='person',big=Math.max(b.w,b.h);
  // Point fort du sujet : les yeux pour une personne, le centre sinon
  const py=person?(b.h>b.w*1.3?b.v+b.h*.17:b.v+b.h*.38):cy;
  const side=cx<=.5?1:-1; // le sujet va sur le tiers du côté où il est déjà : l'espace s'ouvre vers la scène
  const out=[];
  {const n=clamp(big*1.3,.28,1);out.push({id:'serre',cu:cx,cv:person?b.v+b.h*.42:cy,n})}
  {const n=clamp(Math.max(b.w*2.4,b.h*1.45),.42,1);out.push({id:'tiers',cu:cx+side*n/6,cv:person?py+n/6:cy,n})}
  {const n=clamp(big*3.2,.75,1);let cv=cy;
   if(m.horizon!=null){const ok=[m.horizon+n/6,m.horizon-n/6].filter(c=>b.v>=c-n/2-.02&&b.v+b.h<=c+n/2+.02);if(ok.length)cv=ok.sort((a,c)=>Math.abs(a-cy)-Math.abs(c-cy))[0]}
   out.push({id:'large',cu:cx+side*n/6,cv,n})}
  return out;
}
function scoreCrop(c,sub,m){
  const b=sub.box,n=c.n,x0=c.cu-n/2,y0=c.cv-n/2;
  const ov=(a0,a1,b0,b1)=>Math.max(0,Math.min(a1,b1)-Math.max(a0,b0));
  const view=ov(x0,x0+n,0,1)*ov(y0,y0+n,0,1)/(n*n);                       // part du cadre déjà visible
  const inside=ov(x0,x0+n,b.u,b.u+b.w)*ov(y0,y0+n,b.v,b.v+b.h)/Math.max(1e-4,b.w*b.h); // sujet non coupé
  const all=mapRegion(m,c.cu,c.cv,n,n),inn=mapRegion(m,c.cu,c.cv,n*.64,n*.64);
  const edge=(all.sum-inn.sum)/Math.max(1,all.cells-inn.cells),core=inn.sum/Math.max(1,inn.cells);
  const clutter=clamp((1.5-edge/(core+.01))/.9,0,1);                       // bords calmes = bien
  const a=Math.min(1,b.w*b.h/(n*n)),fill=clamp(a/.05,0,1)*(a>.65?.7:1);  // sujet assez présent
  const quality=n>=.5?1:clamp(1-(.5-n)*2.5,0,1);                         // zoom numérique = moins net
  let hor=1,horOn=false;
  if(m.horizon!=null){const hy=(m.horizon-y0)/n;if(hy>.05&&hy<.95){hor=Math.abs(hy-.5)<.09?.45:(Math.min(Math.abs(hy-1/3),Math.abs(hy-2/3))<.07?1:.8);horOn=hor===1}}
  const kind=sub.cls==='person'?{serre:.9,tiers:1,large:.7}:ANIMALS.includes(sub.cls)?{serre:.95,tiers:1,large:.75}:LANDSCAPE.includes(sub.label)?{serre:.6,tiers:.9,large:1}:{serre:1,tiers:.9,large:.7};
  const q=(.24*clutter+.16*fill+.16*view+.14*quality+.12*hor+.18*kind[c.id])*Math.pow(Math.min(1,inside),1.5);
  const score=Math.round(100*Math.pow(q,2.5)); // écarte les notes : seuls les très bons cadrages dépassent 85
  const pos=[],neg=[];
  if(c.id==='serre'&&fill>.9)pos.push('sujet bien mis en valeur');
  if(c.id!=='serre')pos.push('sujet sur un tiers');
  if(horOn)pos.push('horizon sur un tiers');
  if(clutter>.75)pos.push('bords dégagés');
  if(inside<.9)neg.push('sujet coupé');
  if(hor<.5)neg.push('horizon au milieu');
  if(clutter<.4)neg.push('bords chargés');
  if(quality<.85)neg.push('zoom fort, un peu moins net');
  if(a<.04)neg.push('sujet petit');
  if(view<.8)neg.push('il faudra bien te décaler');
  return{score,why:[...pos.slice(0,2),...neg.slice(0,1)].join(', ')};
}
function updateCrops(sub,m){
  for(const c of makeCrops(sub,m)){
    const s=scoreCrop(c,sub,m),p=finder.crops[c.id];
    if(p){const a=.45;c.cu=p.cu+(c.cu-p.cu)*a;c.cv=p.cv+(c.cv-p.cv)*a;c.n=p.n+(c.n-p.n)*a;s.score=Math.round(p.score+(s.score-p.score)*.35)}
    finder.crops[c.id]={...c,...s,label:sub.label};
  }
  const ids=KINDS.map(k=>k.id),best=ids.reduce((a,b)=>finder.crops[b].score>finder.crops[a].score?b:a);
  finder.best=best;
  // Choix automatique du meilleur, sans sauter d'un cadrage à l'autre pour 1 ou 2 points
  if(!finder.userPick&&(!finder.sel||finder.crops[best].score>finder.crops[finder.sel].score+6))finder.sel=best;
}

/* ---------- Horizon du téléphone (capteur de mouvement) ---------- */
let motionOn=false;
function listenMotion(){
  if(motionOn)return;motionOn=true;
  addEventListener('devicemotion',e=>{
    const g=e.accelerationIncludingGravity;if(!g||g.x==null||g.y==null)return;
    if(Math.abs(g.y)<4){finder.tilt=null;return}   // téléphone à plat ou couché : on ne juge pas
    const t=Math.atan2(g.x,Math.abs(g.y))*180/Math.PI;
    finder.tilt=finder.tilt==null?t:finder.tilt+(t-finder.tilt)*.3;
  });
}
function askMotion(){
  try{
    if(typeof DeviceMotionEvent!=='undefined'&&typeof DeviceMotionEvent.requestPermission==='function')DeviceMotionEvent.requestPermission().then(s=>{if(s==='granted')listenMotion()}).catch(()=>{});
    else listenMotion();
  }catch(e){}
}

// Conseil de lumière (+ correction d'exposition proposée)
function lightTip(r,t){
  const {gw,gh,d}=sampleGrid(r),N=gw*gh;
  let sum=0,clip=0,dark=0,R=0,B=0,inS=0,inC=0;
  const x0=(t.cu-t.n/2)*gw,x1=(t.cu+t.n/2)*gw,y0=(t.cv-t.n/2)*gh,y1=(t.cv+t.n/2)*gh;
  for(let i=0;i<N;i++){
    const r_=d[i*4],g_=d[i*4+1],b_=d[i*4+2],l=.299*r_+.587*g_+.114*b_;
    sum+=l;R+=r_;B+=b_;if(l>245)clip++;if(l<20)dark++;
    const x=i%gw,y=(i/gw)|0;if(x>=x0&&x<x1&&y>=y0&&y<y1){inS+=l;inC++}
  }
  const mean=sum/N,warm=(R-B)/N,inside=inC?inS/inC:mean,outside=inC<N?(sum-inS)/(N-inC):mean;
  if(outside-inside>45)return{text:'Contre-jour : j’éclaircis ton sujet',ev:.5};
  if(clip/N>.12)return{text:'Lumière dure : je baisse un peu l’exposition',ev:-.4};
  if(mean<55)return{text:'Lumière faible : reste bien immobile',ev:.4};
  if(warm>18&&mean>80)return{text:'Belle lumière dorée, profites-en ✨',ev:0};
  if(warm<-12)return{text:'Lumière froide et douce, ambiance calme',ev:0};
  if(dark/N>.25)return{text:'Ombres profondes : joue avec les contrastes',ev:0};
  return{text:'Lumière équilibrée, parfait',ev:0};
}

/* ---------- Affichage ---------- */
function setStatus(text,tip=false){const s=$('#finderStatus');s.textContent=text;s.classList.toggle('tip',tip)}
function placeBox(el,t){
  const st=$('#cameraStage'),W=st.clientWidth,H=st.clientHeight,z=Number($('#zoom').value);
  const du=.5+(t.cu-.5)*z,dv=.5+(t.cv-.5)*z,s=t.n*z;
  el.style.display='block';el.style.left=((du-s/2)*W)+'px';el.style.top=((dv-s/2)*H)+'px';el.style.width=(s*W)+'px';el.style.height=(s*H)+'px';
}
const kindName=id=>KINDS.find(k=>k.id===id).name;
function drawBox(t,centered){
  placeBox($('#finderBox'),t);
  $('#finderBox').classList.toggle('centered',!!centered);
  $('#finderLabel').textContent=t.id?`◎ ${kindName(t.id)} · ${t.score}/100 · ${t.label}`:'◎ '+t.label;
}
function buildPicks(){
  const row=$('#finderPicks');row.innerHTML='';
  for(const k of KINDS){
    const b=document.createElement('button');b.dataset.id=k.id;b.innerHTML='<span></span><b>–</b>';b.onclick=()=>pickCrop(k.id);row.append(b);
    let alt=$('#finderAlt-'+k.id);
    if(!alt){alt=document.createElement('div');alt.className='finder-alt';alt.id='finderAlt-'+k.id;alt.innerHTML='<span></span>';alt.onclick=()=>pickCrop(k.id);$('#finderLayer').insertBefore(alt,$('#finderBox'))}
    alt.style.display='none';
  }
}
function drawPicks(){
  for(const k of KINDS){
    const c=finder.crops[k.id],b=$(`#finderPicks [data-id="${k.id}"]`),alt=$('#finderAlt-'+k.id);if(!c||!b)continue;
    b.classList.toggle('selected',finder.sel===k.id);
    b.querySelector('span').textContent=(finder.best===k.id?'★ ':'')+k.name;b.querySelector('b').textContent=c.score;
    if(finder.sel===k.id)alt.style.display='none';else{placeBox(alt,c);alt.querySelector('span').textContent=`${k.name} ${c.score}`}
  }
  const s=finder.crops[finder.sel];
  $('#finderWhy').textContent=s?`${KIND_FULL[s.id]} : ${s.why}`:'';
}
function pickCrop(id){
  if(!finder.active||finder.phase!=='track')return;
  finder.sel=id;finder.userPick=true;finder.centeredSince=0;
  drawPicks();if(finder.crops[id])drawBox(finder.crops[id],false);
}
function animateZoom(to,ms){
  return new Promise(res=>{const from=Number($('#zoom').value),t0=performance.now();
    // setTimeout plutôt que requestAnimationFrame : continue même si l'écran est ralenti
    const step=()=>{const k=Math.min(1,(performance.now()-t0)/ms),e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;$('#zoom').value=(from+(to-from)*e).toFixed(2);applyZoom();if(finder.active&&finder.target)drawBox(finder.target,true);k<1?setTimeout(step,16):res()};
    step()});
}
function setExposure(ev){const e=$('#exposure');e.value=clamp(Number(e.value)+ev,-2,2);e.dispatchEvent(new Event('input'))}

/* ---------- Boucle de suivi ---------- */
async function tick(run){
  if(!finder.active||run!==finder.run||finder.phase!=='track')return;
  const t0=performance.now(),r=sourceRegion(1);
  if(!r.sw){finder.timer=setTimeout(()=>tick(run),150);return}
  let sub=null;
  if(detector){
    let dets=null;try{dets=await detector.detect($('#video'),10,.45)}catch(e){}
    if(!finder.active||run!==finder.run)return;
    const p=dets&&pickDetection(dets,r,finder.prevDet);
    if(p){sub={box:p.box,cls:p.cls,label:COCO_FR[p.cls]||p.cls};finder.prevDet={cls:p.cls,bx:p.box.u+p.box.w/2,by:p.box.v+p.box.h/2};finder.lostSince=0;finder.mode='detect'}
  }
  const m=sceneMap(r);
  if(!sub){
    if(finder.mode==='detect'&&finder.subj){if(!finder.lostSince)finder.lostSince=t0;if(t0-finder.lostSince<1500)sub=finder.subj}
    if(!sub){const ps=finder.mode==='saliency'&&finder.subj?{cu:finder.subj.box.u+finder.subj.box.w/2,cv:finder.subj.box.v+finder.subj.box.h/2}:null;sub=saliencySubject(m,ps);finder.mode='saliency';finder.prevDet=null}
  }
  finder.subj=sub;
  updateCrops(sub,m);
  const t=finder.crops[finder.sel];finder.target=t;
  const dx=t.cu-.5,dy=t.cv-.5,tol=Math.max(.04,.12*t.n),centered=Math.abs(dx)<tol&&Math.abs(dy)<tol;
  const tilt=finder.tilt,level=tilt==null||Math.abs(tilt)<3;
  drawBox(t,centered&&level);drawPicks();
  const ready=finder.userPick||t0-finder.trackStart>2500; // laisse le temps de voir les propositions
  if(centered&&level){
    if(!finder.centeredSince)finder.centeredSince=t0;
    setStatus(ready?'Centré — ne bouge plus…':'Centré — choisis un cadrage ou attends…');
    if(ready&&t0-finder.centeredSince>700){lock(run);return}
  }else{
    finder.centeredSince=0;const parts=[];
    if(Math.abs(dx)>=tol)parts.push(dx>0?'vers la droite →':'← vers la gauche');
    if(Math.abs(dy)>=tol)parts.push(dy>0?'vers le bas ↓':'↑ vers le haut');
    const msg=parts.length?'Vise '+parts.join(' et ')+' (centre le cadre jaune)':'';
    const lv=level?'':`Redresse le téléphone (penché de ${Math.round(Math.abs(tilt))}°)`;
    setStatus([msg,lv].filter(Boolean).join(' · '));
  }
  finder.timer=setTimeout(()=>tick(run),Math.max(40,140-(performance.now()-t0)));
}
async function lock(run){
  finder.phase='lock';$('#finderLayer').classList.add('locked');
  const t=finder.target,r=sourceRegion(1);
  const seen=grabFrame(r,1080),tip=lightTip(r,t);
  setStatus('Centré — cadrage…');
  const z=clamp(1/t.n,1,3);
  if(z>1.08)await animateZoom(z,650);
  if(!finder.active||run!==finder.run)return;
  if(tip.ev)setExposure(tip.ev);
  setStatus(tip.text,true);
  await sleep(1300);if(!finder.active||run!==finder.run)return;
  const zz=Number($('#zoom').value),w=1/zz;
  $('#finderDev').hidden=false;
  await capture({auto:true,seenBlob:await canvasToBlob(seen,.88),crop:{x:.5-w/2,y:.5-w/2,w,h:w},label:`${t.label} — ${KIND_FULL[t.id]} (${t.score}/100)`});
  await sleep(500);$('#finderDev').hidden=true;
  if(run===finder.run)stopFinder(true);
}

/* ---------- Démarrer / arrêter ---------- */
async function startFinder(){
  if(finder.active){stopFinder();return}
  askMotion(); // doit être appelé tout de suite après le toucher (exigence d'iOS)
  if(!stream&&!(await startCamera()))return;
  const run=++finder.run;
  Object.assign(finder,{active:true,phase:'scan',mode:null,target:null,subj:null,prevDet:null,lostSince:0,centeredSince:0,crops:{},sel:null,best:null,userPick:false});
  $('#zoom').value=1;applyZoom();
  $('#poseHint').hidden=true;$('#finderLayer').hidden=false;$('#finderLayer').classList.remove('locked');$('#finderBox').style.display='none';
  buildPicks();
  $('#finderBtn').classList.add('active');$('#finderBtn').innerHTML='<span>×</span> Arrêter le viseur';
  const load=loadDetector(),count=$('#finderCount');count.hidden=false;
  for(let n=3;n>0;n--){count.textContent=n;setStatus('Recherche de ton cadrage…');await sleep(750);if(run!==finder.run)return}
  await Promise.race([load,sleep(2000)]);if(run!==finder.run)return;
  count.hidden=true;finder.phase='track';finder.trackStart=performance.now();
  $('#finderPicks').hidden=false;$('#finderWhy').hidden=false;
  tick(run);
}
function stopFinder(keepStatus){
  if(!finder.active)return;
  finder.active=false;finder.phase='idle';finder.run++;clearTimeout(finder.timer);
  $('#finderLayer').hidden=true;$('#finderDev').hidden=true;$('#finderCount').hidden=true;
  $('#finderPicks').hidden=true;$('#finderWhy').hidden=true;
  $('#finderBtn').classList.remove('active');$('#finderBtn').innerHTML='<span>◎</span> Trouver mon cadrage';
  if(!keepStatus)setStatus('');else setTimeout(()=>{if(!finder.active)setStatus('')},3500);
  if(Number($('#zoom').value)!==1)animateZoom(1,350);
  const e=$('#exposure');if(Number(e.value)!==0){e.value=0;e.dispatchEvent(new Event('input'))}
}
window.stopFinder=stopFinder;
$h('#finderBtn').onclick=startFinder;
$h('#finderCancel').onclick=()=>stopFinder();
