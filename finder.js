/* =========================================================
   VISEUR INTELLIGENT — « Trouver mon cadrage »
   1. Analyse la scène (3, 2, 1…)
   2. Repère le meilleur sujet : détection d'objets (personnes, animaux,
      objets…) sur le téléphone, sinon carte de « saillance » (zone la plus
      graphique : contrastes, couleurs, lignes).
   3. Encadre le sujet en jaune et te guide jusqu'à ce qu'il soit centré.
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
// Carte de saillance + recherche du meilleur cadre carré-relatif
function saliencyCrop(r,prev){
  const {gw,gh,d}=sampleGrid(r),N=gw*gh,L=new Float32Array(N);
  let mr=0,mg=0,mb=0;
  for(let i=0;i<N;i++){const R=d[i*4],G=d[i*4+1],B=d[i*4+2];L[i]=.299*R+.587*G+.114*B;mr+=R;mg+=G;mb+=B}
  mr/=N;mg/=N;mb/=N;
  const W=gw+1,integ=()=>new Float32Array(W*(gh+1));
  const sumOf=(I,x0,y0,w,h)=>I[(y0+h)*W+x0+w]-I[y0*W+x0+w]-I[(y0+h)*W+x0]+I[y0*W+x0];
  // Moyenne locale des couleurs (pour comparer chaque point à son voisinage, pas à toute l'image)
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
  const sum=(x0,y0,w,h)=>sumOf(I,x0,y0,w,h);
  let best=null,bs=-1;
  for(const n of [.38,.48,.6,.75]){
    const ww=Math.round(n*gw),hh=Math.round(n*gh);
    for(let y0=0;y0+hh<=gh;y0+=2)for(let x0=0;x0+ww<=gw;x0+=2){
      const cu=(x0+ww/2)/gw,cv=(y0+hh/2)/gh;
      let s=sum(x0,y0,ww,hh)/Math.pow(ww*hh,.78);
      if(prev)s*=1+.35*Math.exp(-((cu-prev.cu)**2+(cv-prev.cv)**2)/.015);
      if(s>bs){bs=s;best={cu,cv,n,x0,y0,ww,hh}}
    }
  }
  // Recentre le cadre sur le « centre de gravité » du sujet dans la zone retenue
  let thr=0,cnt=0;for(let y=best.y0;y<best.y0+best.hh;y++)for(let x=best.x0;x<best.x0+best.ww;x++){thr+=S[y*gw+x];cnt++}thr=thr/cnt*1.3;
  let sw=0,sx=0,sy=0;for(let y=best.y0;y<best.y0+best.hh;y++)for(let x=best.x0;x<best.x0+best.ww;x++){const s=S[y*gw+x]-thr;if(s>0){sw+=s;sx+=s*(x+.5);sy+=s*(y+.5)}}
  if(sw>0){best.cu=sx/sw/gw;best.cv=sy/sw/gh}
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
  return{cu:best.cu,cv:best.cv,n:best.n,label};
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
function drawBox(t,centered){
  const box=$('#finderBox'),st=$('#cameraStage'),W=st.clientWidth,H=st.clientHeight,z=Number($('#zoom').value);
  const du=.5+(t.cu-.5)*z,dv=.5+(t.cv-.5)*z,s=t.n*z;
  box.style.display='block';box.style.left=((du-s/2)*W)+'px';box.style.top=((dv-s/2)*H)+'px';box.style.width=(s*W)+'px';box.style.height=(s*H)+'px';
  box.classList.toggle('centered',!!centered);$('#finderLabel').textContent='◎ '+t.label;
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
  let res=null;
  if(detector){
    let dets=null;try{dets=await detector.detect($('#video'),10,.45)}catch(e){}
    if(!finder.active||run!==finder.run)return;
    const p=dets&&pickDetection(dets,r,finder.prevDet);
    if(p){res={...cropFromBox(p.box,p.cls),label:COCO_FR[p.cls]||p.cls};finder.prevDet={cls:p.cls,bx:p.box.u+p.box.w/2,by:p.box.v+p.box.h/2};finder.lostSince=0;finder.mode='detect'}
  }
  if(!res){
    if(finder.mode==='detect'&&finder.target){if(!finder.lostSince)finder.lostSince=t0;if(t0-finder.lostSince<1500)res=finder.target}
    if(!res){res=saliencyCrop(r,finder.mode==='saliency'?finder.target:null);finder.mode='saliency';finder.prevDet=null}
  }
  // Lissage pour que le cadre ne tremble pas
  const p=finder.target;
  if(p&&(p.label===res.label||finder.mode==='saliency')){const a=.45;res={...res,cu:p.cu+(res.cu-p.cu)*a,cv:p.cv+(res.cv-p.cv)*a,n:p.n+(res.n-p.n)*a}}
  finder.target=res;
  const dx=res.cu-.5,dy=res.cv-.5,tol=Math.max(.04,.12*res.n),centered=Math.abs(dx)<tol&&Math.abs(dy)<tol;
  drawBox(res,centered);
  if(centered){
    if(!finder.centeredSince)finder.centeredSince=t0;
    setStatus('Centré — ne bouge plus…');
    if(t0-finder.centeredSince>700){lock(run);return}
  }else{
    finder.centeredSince=0;const parts=[];
    if(Math.abs(dx)>=tol)parts.push(dx>0?'vers la droite →':'← vers la gauche');
    if(Math.abs(dy)>=tol)parts.push(dy>0?'vers le bas ↓':'↑ vers le haut');
    setStatus('Vise '+parts.join(' et ')+' (centre le cadre jaune)');
  }
  finder.timer=setTimeout(()=>tick(run),Math.max(40,140-(performance.now()-t0)));
}
async function lock(run){
  finder.phase='lock';const t=finder.target,r=sourceRegion(1);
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
  await capture({auto:true,seenBlob:await canvasToBlob(seen,.88),crop:{x:.5-w/2,y:.5-w/2,w,h:w},label:t.label});
  await sleep(500);$('#finderDev').hidden=true;
  if(run===finder.run)stopFinder(true);
}

/* ---------- Démarrer / arrêter ---------- */
async function startFinder(){
  if(finder.active){stopFinder();return}
  if(!stream&&!(await startCamera()))return;
  const run=++finder.run;
  Object.assign(finder,{active:true,phase:'scan',mode:null,target:null,prevDet:null,lostSince:0,centeredSince:0});
  $('#zoom').value=1;applyZoom();
  $('#poseHint').hidden=true;$('#finderLayer').hidden=false;$('#finderBox').style.display='none';
  $('#finderBtn').classList.add('active');$('#finderBtn').innerHTML='<span>×</span> Arrêter le viseur';
  const load=loadDetector(),count=$('#finderCount');count.hidden=false;
  for(let n=3;n>0;n--){count.textContent=n;setStatus('Recherche de ton cadrage…');await sleep(750);if(run!==finder.run)return}
  await Promise.race([load,sleep(2000)]);if(run!==finder.run)return;
  count.hidden=true;finder.phase='track';tick(run);
}
function stopFinder(keepStatus){
  if(!finder.active)return;
  finder.active=false;finder.phase='idle';finder.run++;clearTimeout(finder.timer);
  $('#finderLayer').hidden=true;$('#finderDev').hidden=true;$('#finderCount').hidden=true;
  $('#finderBtn').classList.remove('active');$('#finderBtn').innerHTML='<span>◎</span> Trouver mon cadrage';
  if(!keepStatus)setStatus('');else setTimeout(()=>{if(!finder.active)setStatus('')},3500);
  if(Number($('#zoom').value)!==1)animateZoom(1,350);
  const e=$('#exposure');if(Number(e.value)!==0){e.value=0;e.dispatchEvent(new Event('input'))}
}
window.stopFinder=stopFinder;
$('#finderBtn').onclick=startFinder;
$('#finderCancel').onclick=()=>stopFinder();
