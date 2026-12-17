const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
// Branche un bouton sans planter si l'Ã©lÃ©ment manque (ex. ancienne page encore en cache)
const $h = s => $(s) || {};
const DB_NAME = 'frame-studio-db', STORE = 'photos';
let db, stream, facing = 'environment', currentRatio = '3:4', timerSeconds = 0, gridOn = true, flashOn = false, hwZoom = false;
let editSource = null, editPreviewSource = null, currentFrame = 'none', referenceUrl = null, renderQueued = false;
const DEFAULTS = {brightness:100,contrast:100,highlights:0,shadows:0,fade:0,saturate:100,warmth:0,hue:0,grain:0,vignette:0,glow:0};
const adjustments = {...DEFAULTS};
const libraryUrls = [];

/* ---------- Utilitaires ---------- */
function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('show'),2300)}
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const canvasToBlob = (c,q=.94) => new Promise(r=>c.toBlob(r,'image/jpeg',q));
function storageGet(k){try{return localStorage.getItem(k)}catch(e){return null}}
function storageSet(k,v){try{localStorage.setItem(k,v)}catch(e){}}
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
const isStandalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

/* ---------- Base de données locale (IndexedDB) ---------- */
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:'id',autoIncrement:true});req.onsuccess=()=>{db=req.result;resolve(db)};req.onerror=()=>reject(req.error)})}
function dbRequest(mode,fn){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,mode),store=tx.objectStore(STORE),req=fn(store);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function addPhoto(blob,name='FRAME',extra={}){
  if(!db){toast('Stockage local indisponible');return}
  // Safari range mal les Blob venant d'un <input> : on les recopie en ArrayBuffer.
  const buf = await blob.arrayBuffer();
  const rec={data:buf,type:blob.type||'image/jpeg',name,date:Date.now()};
  if(extra.seenBlob){rec.seen=await extra.seenBlob.arrayBuffer();rec.crop=extra.crop;rec.label=extra.label||''}
  await dbRequest('readwrite',s=>s.add(rec));
  await refreshLibrary();toast('Photo enregistrée dans ta bibliothèque');
}
const photoBlob = p => p.blob || new Blob([p.data],{type:p.type||'image/jpeg'});
async function getPhotos(){return (await dbRequest('readonly',s=>s.getAll())).sort((a,b)=>b.date-a.date)}
async function refreshLibrary(){
  if(!db)return;
  const photos=await getPhotos();
  const label=photos.length+' photo'+(photos.length>1?'s':'');
  $('#libraryCount').textContent=label;$('#photoCount').textContent=label;
  libraryUrls.splice(0).forEach(u=>URL.revokeObjectURL(u));
  const grid=$('#libraryGrid'),recent=$('#recentStrip');grid.innerHTML='';recent.innerHTML='';
  if(!photos.length){grid.innerHTML='<div class="empty-state">Aucune photo pour le moment.<br>Prends une photo ou importe une image.</div>';recent.innerHTML='<div class="empty-state compact">Tes photos apparaîtront ici.</div>';return}
  photos.forEach((p,i)=>{
    const blob=photoBlob(p),url=URL.createObjectURL(blob);libraryUrls.push(url);
    const wrap=document.createElement('div');wrap.className='library-photo-wrap';
    const img=document.createElement('img');img.src=url;img.alt=p.name;wrap.append(img);
    const del=document.createElement('button');del.className='photo-delete';del.textContent='×';del.title='Supprimer';
    del.onclick=()=>deletePhoto(p);
    if(p.seen){const b=document.createElement('span');b.className='seen-badge';b.textContent='◎ CADRÉ';wrap.append(b)}
    wrap.append(del);img.onclick=()=>openViewer(p,url);grid.append(wrap);
    if(i<5){const r=document.createElement('img');r.className='recent-thumb';r.src=url;r.alt=p.name;r.onclick=()=>openViewer(p,url);recent.append(r)}
  });
}

/* ---------- Navigation ---------- */
async function deletePhoto(p){if(!confirm('Supprimer cette photo ?'))return false;await dbRequest('readwrite',s=>s.delete(p.id));refreshLibrary();toast('Photo supprimée');return true}
async function shareBlob(blob,name){
  const file=new File([blob],name,{type:'image/jpeg'});
  if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file]});return}catch(e){if(e.name==='AbortError')return}}
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
}

/* ---------- Visionneuse (avec comparaison Vu / Pris) ---------- */
let viewerPhoto=null;
function openViewer(p,url){
  viewerPhoto=p;$('#viewerImg').src=url;$('#viewerImg').hidden=false;$('#viewerSeen').hidden=true;
  $('#viewerTitle').textContent=new Date(p.date).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+(p.seen?' · CADRÉ':'');
  $('#viewerCaption').textContent=p.label?'Sujet : '+p.label:'';
  $('#viewerCompare').hidden=!p.seen;$('#viewerCompare').classList.remove('on');$('#viewer').hidden=false;
}
function drawSeen(p){
  const img=new Image(),url=URL.createObjectURL(new Blob([p.seen],{type:'image/jpeg'}));
  img.onload=()=>{
    const c=$('#viewerSeen'),x=c.getContext('2d');c.width=img.naturalWidth;c.height=img.naturalHeight;x.drawImage(img,0,0);URL.revokeObjectURL(url);
    const r=p.crop,W=c.width,H=c.height,lw=Math.max(3,W*.006);
    x.fillStyle='#0006';x.fillRect(0,0,W,r.y*H);x.fillRect(0,(r.y+r.h)*H,W,H);x.fillRect(0,r.y*H,r.x*W,r.h*H);x.fillRect((r.x+r.w)*W,r.y*H,W,r.h*H);
    x.strokeStyle='#ffd60a';x.lineWidth=lw;x.strokeRect(r.x*W,r.y*H,r.w*W,r.h*H);
    const fs=W*.065;x.font=`italic 800 ${fs}px -apple-system,sans-serif`;x.fillStyle='#fff';x.shadowColor='#000';x.shadowBlur=fs*.3;
    x.fillText('Ce que je vois',W*.05,fs*1.5);x.font=`italic 800 ${fs*.7}px -apple-system,sans-serif`;
    x.textAlign='right';x.fillText('ce que je prends',Math.min(W*.97,(r.x+r.w)*W),Math.max(fs*2.6,r.y*H-fs*.35));x.shadowBlur=0;
  };img.src=url;
}
$h('#viewerCompare').onclick=()=>{const on=$('#viewerSeen').hidden;if(on)drawSeen(viewerPhoto);$('#viewerSeen').hidden=!on;$('#viewerImg').hidden=on;$('#viewerCompare').classList.toggle('on',on);$('#viewerCaption').textContent=on?'Ce que je vois / ce que je prends':(viewerPhoto.label?'Sujet : '+viewerPhoto.label:'')};
$h('#viewerClose').onclick=()=>{$('#viewer').hidden=true;viewerPhoto=null};
$h('#viewerEdit').onclick=()=>{const p=viewerPhoto;$('#viewer').hidden=true;loadIntoEditor(photoBlob(p))};
$h('#viewerShare').onclick=()=>shareBlob(photoBlob(viewerPhoto),'FRAME-'+viewerPhoto.date+'.jpg');
$h('#viewerDelete').onclick=async()=>{if(await deletePhoto(viewerPhoto))$('#viewer').hidden=true};

function showTab(tab){if(tab!=='camera'&&window.stopFinder)stopFinder();$$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+tab));$$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));window.scrollTo({top:0,behavior:'smooth'});if(tab==='library')refreshLibrary()}
$$('[data-tab]').forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.tab)));
$$('[data-go]').forEach(b=>b.addEventListener('click',()=>showTab(b.dataset.go)));
$h('#settingsBtn').onclick=()=>$('#modal').classList.add('show');$h('#closeModal').onclick=$h('#modalOk').onclick=()=>$('#modal').classList.remove('show');

/* ---------- Caméra ---------- */
function videoTransform(){const v=Number($('#zoom').value);const scale=hwZoom?1:v;$('#video').style.transform=`scale(${facing==='user'?-scale:scale},${scale})`}
let lensId=null,lenses=[];
async function startCamera(){
  if(!navigator.mediaDevices?.getUserMedia){toast('Caméra en direct indisponible ici : utilise l’appareil photo de l’iPhone.');return}
  try{
    if(stream)stream.getTracks().forEach(t=>t.stop());
    const size={width:{ideal:1920},height:{ideal:2560}};
    stream=await navigator.mediaDevices.getUserMedia({video:lensId?{deviceId:{exact:lensId},...size}:{facingMode:facing,...size},audio:false});
    const video=$('#video');video.srcObject=stream;video.style.display='block';await video.play().catch(()=>{});
    $('#cameraPlaceholder').style.display='none';$('#cameraOverlay').style.display='block';
    $('#cameraStatus').textContent=facing==='user'?'AVANT':'ARRIÈRE';
    hwZoom=!!stream.getVideoTracks()[0].getCapabilities?.().zoom;
    $('#cameraNote').textContent='Astuce : touche « Trouver mon cadrage » et laisse FRAME viser pour toi.';
    applyZoom();refreshLenses();
    if(window.loadDetector)setTimeout(loadDetector,1500); // prépare le viseur intelligent
    return true;
  }catch(e){
    if(lensId){lensId=null;return startCamera()}
    toast(e.name==='NotAllowedError'?'Autorise la caméra : Réglages › Safari › Appareil photo.':'Impossible d’ouvrir la caméra. Vérifie les autorisations.');return false;
  }
}
// Objectifs de l'iPhone (ultra grand-angle, grand-angle, téléobjectif) exposés par Safari
async function refreshLenses(){
  const row=$('#lensRow');
  if(facing!=='environment'){row.hidden=true;return}
  const devices=(await navigator.mediaDevices.enumerateDevices().catch(()=>[])).filter(d=>d.kind==='videoinput'&&d.label);
  lenses=[];
  for(const d of devices){
    const l=d.label.toLowerCase();
    if(/front|avant|facetime/.test(l)||/dual|double|triple/.test(l))continue;
    if(/ultra/.test(l))lenses.push({id:d.deviceId,name:'0,5×',order:0});
    else if(/tele|télé/.test(l))lenses.push({id:d.deviceId,name:'Télé',order:2});
    else if(/back|arrière|rear/.test(l))lenses.push({id:d.deviceId,name:'1×',order:1});
  }
  lenses.sort((a,b)=>a.order-b.order);
  if(lenses.length<2){row.hidden=true;return}
  const current=stream?.getVideoTracks()[0]?.getSettings?.().deviceId;
  row.innerHTML='';
  lenses.forEach(L=>{const b=document.createElement('button');b.textContent=L.name;b.classList.toggle('selected',L.id===current||(!current&&L.order===1));b.onclick=()=>{if(window.stopFinder)stopFinder();lensId=L.id;startCamera()};row.append(b)});
  row.hidden=false;
}
$h('#startCamera').onclick=startCamera;
$h('#switchCamera').onclick=()=>{if(window.stopFinder)stopFinder();facing=facing==='user'?'environment':'user';lensId=null;startCamera()};
function applyZoom(){
  const v=Number($('#zoom').value);
  if(stream&&hwZoom){const track=stream.getVideoTracks()[0],caps=track.getCapabilities();track.applyConstraints({advanced:[{zoom:Math.min(caps.zoom.max,Math.max(caps.zoom.min,v))}]}).catch(()=>{})}
  videoTransform();
  $('#zoomValue').textContent=v.toFixed(1)+'×';$('#zoomLabel').textContent=v.toFixed(1)+'×';
}
$h('#zoom').oninput=applyZoom;
$h('#exposure').oninput=e=>{const v=Number(e.target.value);$('#exposureValue').textContent=(v>0?'+':'')+v.toFixed(1);$('#video').style.filter=v?`brightness(${1+v*.16})`:''};
$$('#ratioOptions button').forEach(b=>b.onclick=()=>{$$('#ratioOptions button').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');currentRatio=b.dataset.ratio;$('#ratioLabel').textContent=currentRatio;const [w,h]=currentRatio.split(':').map(Number);$('#cameraStage').style.aspectRatio=w+'/'+h;$('#cameraStage').style.setProperty('--ar',w/h)});
$h('#gridBtn').onclick=()=>{gridOn=!gridOn;$('.guide-thirds').style.display=gridOn?'block':'none';$('#gridBtn').classList.toggle('on',gridOn);toast(gridOn?'Grille activée':'Grille masquée')};
if($('#gridBtn'))$('#gridBtn').classList.add('on');
$h('#flashBtn').onclick=async()=>{
  const track=stream?.getVideoTracks()[0];
  if(!track||track.getCapabilities?.().torch===undefined){toast('Flash non pris en charge par ce navigateur.');return}
  flashOn=!flashOn;
  try{await track.applyConstraints({advanced:[{torch:flashOn}]});$('#flashBtn').classList.toggle('on',flashOn)}catch(e){flashOn=false;toast('Flash non disponible.')}
};
$h('#timerBtn').onclick=()=>{timerSeconds=timerSeconds===0?3:timerSeconds===3?10:0;$('#timerBtn').innerHTML='◷ <span>'+(timerSeconds?timerSeconds+'s':'Retard.')+'</span>';$('#timerBtn').classList.toggle('on',!!timerSeconds);toast(timerSeconds?'Retardateur : '+timerSeconds+' secondes':'Retardateur désactivé')};
// Zone de l'image vidéo visible dans le viseur (selon le format et le zoom numérique)
function sourceRegion(zoom){
  const v=$('#video'),[rw,rh]=currentRatio.split(':').map(Number),target=rw/rh,sw=v.videoWidth,sh=v.videoHeight;
  let cw=sw,ch=sh;if(sw/sh>target)cw=sh*target;else ch=sw/target;cw/=zoom;ch/=zoom;
  return{sx:(sw-cw)/2,sy:(sh-ch)/2,cw,ch,target,sw,sh};
}
function grabFrame(r,maxW){
  const c=document.createElement('canvas'),x=c.getContext('2d');c.width=Math.min(maxW,Math.round(r.cw));c.height=Math.round(c.width/r.target);
  x.save();if(facing==='user'){x.translate(c.width,0);x.scale(-1,1)}x.drawImage($('#video'),r.sx,r.sy,r.cw,r.ch,0,0,c.width,c.height);x.restore();
  const ev=Number($('#exposure').value);
  if(ev){const f=1+ev*.16,id=x.getImageData(0,0,c.width,c.height),d=id.data;for(let i=0;i<d.length;i+=4){d[i]*=f;d[i+1]*=f;d[i+2]*=f}x.putImageData(id,0,0)}
  return c;
}
async function capture(opts={}){
  if(!stream){toast('Active d’abord la caméra.');return}
  const button=$('#shutter');button.style.transform='scale(.92)';setTimeout(()=>button.style.transform='',130);
  if(timerSeconds&&!opts.auto){const cd=$('#countdown');cd.hidden=false;for(let n=timerSeconds;n>0;n--){cd.textContent=n;await sleep(1000)}cd.hidden=true}
  if(!$('#video').videoWidth){toast('La caméra démarre, réessaie.');return}
  const canvas=grabFrame(sourceRegion(hwZoom?1:Number($('#zoom').value)),2160);
  const flash=document.createElement('div');flash.style.cssText='position:fixed;inset:0;background:#fff;z-index:50;opacity:.8;transition:opacity .3s;pointer-events:none';document.body.append(flash);requestAnimationFrame(()=>flash.style.opacity=0);setTimeout(()=>flash.remove(),350);
  await addPhoto(await canvasToBlob(canvas),'FRAME '+new Date().toLocaleDateString('fr-FR'),opts);
}
$h('#shutter').onclick=()=>capture();
// Appareil photo natif de l'iPhone (meilleure qualité, toujours disponible)
$h('#nativeCamera').onclick=()=>$('#nativeFile').click();
$h('#nativeFile').onchange=async e=>{const f=e.target.files[0];if(f){await addPhoto(f,'FRAME '+new Date().toLocaleDateString('fr-FR'));loadIntoEditor(f)}e.target.value=''};

/* ---------- Poses ---------- */
const poseSeeds=[
['Portrait','Regarde légèrement au-dessus de l’objectif','Tourne doucement le menton vers la lumière.'],['Portrait','Profil près de la fenêtre','Place-toi de trois-quarts face à une lumière douce.'],['Portrait','Main dans les cheveux','Garde une posture détendue et regarde ailleurs.'],['Portrait','Regard par-dessus l’épaule','Tourne le buste puis regarde l’objectif.'],['Portrait','Portrait assis au sol','Plie une jambe et garde les épaules relâchées.'],['Debout','Marche naturelle','Avance lentement pendant la prise de vue.'],['Debout','Une main dans la poche','Transfère ton poids sur une seule jambe.'],['Debout','Dos au mur','Appuie une épaule contre le mur, regard libre.'],['Debout','Regarde le ciel','Laisse tomber les bras et relève légèrement le visage.'],['Debout','Silhouette en contre-jour','Place la lumière derrière toi.'],['Assis','Assis sur une marche','Avant-bras sur les genoux, regard vers le côté.'],['Assis','Sur une chaise à l’envers','Pose les bras sur le dossier et penche-toi légèrement.'],['Assis','Jambes croisées','Garde le dos droit et les mains naturelles.'],['Assis','Regard vers le sol','Incline la tête pour une ambiance plus calme.'],['Duo','Dos à dos','Restez proches et regardez dans des directions opposées.'],['Duo','Marche côte à côte','Avancez sans regarder l’objectif.'],['Duo','Échange de regards','Placez-vous face à face, à courte distance.'],['Duo','Épaule contre épaule','Un regard caméra, l’autre regarde au loin.'],['Créatif','À travers une vitre','Utilise les reflets pour créer une double image.'],['Créatif','Ombre sur le visage','Place-toi près d’une ombre marquée.'],['Créatif','Mouvement flou','Bouge doucement pendant une pose longue simulée.'],['Créatif','Objet au premier plan','Place une fleur ou un objet devant l’objectif.'],['Créatif','Flash direct','Essaie une lumière frontale pour un rendu brut.'],['Créatif','Silhouette dans une porte','Cadre le sujet dans une ouverture.']
];
const variants=['','plan large','plan serré','contre-plongée','plongée','lumière dorée','noir & blanc','en mouvement','reflet','golden hour'];
const poses=[];for(let i=0;i<240;i++){const p=poseSeeds[i%poseSeeds.length],v=variants[Math.floor(i/poseSeeds.length)];poses.push({cat:p[0],title:v?p[1]+' · '+v:p[1],desc:p[2],id:i+1})}
function renderPoses(){
  const q=$('#poseSearch').value.toLowerCase(),cat=$('#poseCategories .selected').dataset.category;
  const filtered=poses.filter(p=>(cat==='Tout'||p.cat===cat)&&(p.title+' '+p.desc+' '+p.cat).toLowerCase().includes(q));
  const grid=$('#poseGrid');grid.innerHTML='';
  filtered.forEach(p=>{const card=document.createElement('div');card.className='pose-card-item';card.innerHTML=`<span class="pose-number">POSE ${String(p.id).padStart(3,'0')} · ${p.cat.toUpperCase()}</span><b></b><p></p><button>Utiliser comme guide ↗</button>`;card.querySelector('b').textContent=p.title;card.querySelector('p').textContent=p.desc;card.querySelector('button').onclick=()=>usePose(p);grid.append(card)});
  if(!filtered.length)grid.innerHTML='<div class="empty-state">Aucune pose trouvée.</div>';
}
function usePose(p){const h=$('#poseHint');h.innerHTML='<b></b><br><span></span>';h.querySelector('b').textContent=p.title;h.querySelector('span').textContent=p.desc;h.hidden=false;h.onclick=null;showTab('camera');toast('Guide : '+p.title)}
$h('#poseSearch').oninput=renderPoses;$$('#poseCategories button').forEach(b=>b.onclick=()=>{$$('#poseCategories button').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');renderPoses()});
$h('#referenceBtn').onclick=()=>{
  if(referenceUrl){URL.revokeObjectURL(referenceUrl);referenceUrl=null;$('#refOverlay').style.backgroundImage='';$('#poseHint').hidden=true;toast('Référence retirée');return}
  const input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=()=>{const f=input.files[0];if(!f)return;referenceUrl=URL.createObjectURL(f);$('#refOverlay').style.backgroundImage=`url("${referenceUrl}")`;toast('Référence ajoutée. Touche ▤ à nouveau pour la retirer.')};input.click();
};

/* ---------- Laboratoire ---------- */
function loadImage(blob){return new Promise((res,rej)=>{const url=URL.createObjectURL(blob),img=new Image();img.onload=()=>res({img,url});img.onerror=rej;img.src=url})}
function downscale(img,max){const r=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*r);c.height=Math.round(img.naturalHeight*r);c.getContext('2d').drawImage(img,0,0,c.width,c.height);return c}
async function loadIntoEditor(blob){
  try{
    const {img,url}=await loadImage(blob);
    editSource=downscale(img,4096);editPreviewSource=downscale(img,1100);URL.revokeObjectURL(url);
    $('#editCanvas').hidden=false;$('.editor-empty').style.display='none';
    $('#saveEdited').disabled=$('#exportEdited').disabled=false;
    showTab('lab');scheduleRender();
  }catch(e){toast('Impossible d’ouvrir cette image.')}
}
$h('#importEdit').onclick=()=>$('#editFile').click();
$h('#editFile').onchange=e=>{const f=e.target.files[0];if(f)loadIntoEditor(f);e.target.value=''};

// Traitement pixel par pixel : fonctionne sur tous les iPhone (pas besoin de ctx.filter).
function processPixels(ctx,w,h,a){
  const id=ctx.getImageData(0,0,w,h),d=id.data;
  const b=a.brightness/100,c=a.contrast/100,sat=a.saturate/100,lift=a.fade*2.2,warm=a.warmth*.9;
  const hl=a.highlights/100,sh=a.shadows/100,glow=a.glow/100,grain=a.grain*2.2,vig=a.vignette/100;
  const th=a.hue*Math.PI/180,cos=Math.cos(th),sin=Math.sin(th);
  const m=[.213+cos*.787-sin*.213,.715-cos*.715-sin*.715,.072-cos*.072+sin*.928,.213-cos*.213+sin*.143,.715+cos*.285+sin*.140,.072-cos*.072-sin*.283,.213-cos*.213-sin*.787,.715-cos*.715+sin*.715,.072+cos*.928+sin*.072];
  const cx=w/2,cy=h/2,maxD=Math.sqrt(cx*cx+cy*cy);
  for(let y=0;y<h;y++){
    const dy=(y-cy)*(y-cy);
    for(let x=0;x<w;x++){
      const i=(y*w+x)*4;let r=d[i],g=d[i+1],bl=d[i+2];
      r*=b;g*=b;bl*=b;
      r=(r-128)*c+128;g=(g-128)*c+128;bl=(bl-128)*c+128;
      let L=(.299*r+.587*g+.114*bl)/255;L=L<0?0:L>1?1:L;
      const tone=hl*L*L*90+sh*(1-L)*(1-L)*90+glow*L*L*L*90;r+=tone;g+=tone;bl+=tone;
      if(a.hue){const nr=m[0]*r+m[1]*g+m[2]*bl,ng=m[3]*r+m[4]*g+m[5]*bl,nb=m[6]*r+m[7]*g+m[8]*bl;r=nr;g=ng;bl=nb}
      const lum=.299*r+.587*g+.114*bl;r=lum+(r-lum)*sat;g=lum+(g-lum)*sat;bl=lum+(bl-lum)*sat;
      r+=warm;g+=warm*.25;bl-=warm;
      if(lift){const k=1-lift/255;r=lift+r*k;g=lift+g*k;bl=lift+bl*k}
      if(vig){const dist=Math.sqrt((x-cx)*(x-cx)+dy)/maxD,f=1-vig*Math.pow(dist,2.2);r*=f;g*=f;bl*=f}
      if(grain){const n=(Math.random()-.5)*grain;r+=n;g+=n;bl+=n}
      d[i]=r;d[i+1]=g;d[i+2]=bl;
    }
  }
  ctx.putImageData(id,0,0);
}
function renderTo(src,out){
  const w=src.width,h=src.height,tmp=document.createElement('canvas');tmp.width=w;tmp.height=h;
  const t=tmp.getContext('2d',{willReadFrequently:true});t.drawImage(src,0,0);processPixels(t,w,h,adjustments);
  const pad=currentFrame==='none'?0:Math.round(Math.min(w,h)*.05);
  const bottom=currentFrame==='white'||currentFrame==='paper'?pad*3.2:pad;
  out.width=w+pad*2;out.height=Math.round(h+pad+bottom);
  const x=out.getContext('2d');
  const colors={white:'#f6f2e9',black:'#090909',paper:'#d7c8aa',film:'#1d1b18'};
  if(pad){x.fillStyle=colors[currentFrame];x.fillRect(0,0,out.width,out.height)}
  x.drawImage(tmp,pad,pad);
  if(currentFrame==='film'){x.fillStyle='#d8c6a5aa';const hole=pad*.38,step=hole*2.4;for(let yy=step/2;yy<out.height-hole;yy+=step){x.fillRect(pad*.3,yy,hole,hole*.7);x.fillRect(out.width-pad*.3-hole,yy,hole,hole*.7)}}
  if($('#dateStamp').checked){
    const d=new Date(),txt=`'${String(d.getFullYear()).slice(2)} ${String(d.getMonth()+1).padStart(2,'0')} ${String(d.getDate()).padStart(2,'0')}`;
    const fs=Math.max(14,w*.035);x.font=`bold ${fs}px ui-monospace,Menlo,monospace`;x.fillStyle='#ff9a3c';x.shadowColor='#ff6a00';x.shadowBlur=fs*.4;
    x.textAlign='right';x.fillText(txt,pad+w-w*.05,pad+h-h*.04);x.shadowBlur=0;
  }
  return out;
}
function scheduleRender(){if(renderQueued||!editPreviewSource)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;renderTo(editPreviewSource,$('#editCanvas'));const c=$('#editCanvas');$('#editorPreview').style.aspectRatio=c.width+'/'+c.height})}
$$('[data-adjust]').forEach(input=>input.oninput=()=>{const key=input.dataset.adjust;adjustments[key]=Number(input.value);input.nextElementSibling.textContent=String(Number(input.value)-(key==='brightness'||key==='contrast'||key==='saturate'?100:0));scheduleRender()});
$h('#resetEdits').onclick=()=>{$$('[data-adjust]').forEach(i=>{i.value=DEFAULTS[i.dataset.adjust];adjustments[i.dataset.adjust]=DEFAULTS[i.dataset.adjust];i.nextElementSibling.textContent='0'});scheduleRender();toast('Réglages réinitialisés')};
$$('.editor-tabs button').forEach(b=>b.onclick=()=>{$$('.editor-tabs button').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');$$('.adjustment-panel').forEach(p=>p.classList.remove('active'));$('#panel-'+b.dataset.panel).classList.add('active')});
$$('[data-frame]').forEach(b=>b.onclick=()=>{currentFrame=b.dataset.frame;$$('[data-frame]').forEach(x=>x.classList.toggle('selected',x===b));scheduleRender()});
$h('#dateStamp').onchange=scheduleRender;
async function renderFull(){toast('Traitement en cours…');await sleep(30);return canvasToBlob(renderTo(editSource,document.createElement('canvas')))}
$h('#exportEdited').onclick=async()=>{if(editSource)shareBlob(await renderFull(),'FRAME-'+Date.now()+'.jpg')};
$h('#saveEdited').onclick=async()=>{if(editSource)addPhoto(await renderFull(),'FRAME EDIT '+new Date().toLocaleDateString('fr-FR'))};

/* ---------- Bibliothèque ---------- */
$h('#importLibrary').onclick=()=>$('#libraryFile').click();
$h('#libraryFile').onchange=async e=>{for(const f of e.target.files)if(f.type.startsWith('image/'))await addPhoto(f,f.name);e.target.value=''};

/* ---------- Installation & démarrage ---------- */
if(isIOS&&!isStandalone&&storageGet('frame-hide-install')!=='1')$h('#installCard').hidden=false;
$h('#hideInstall').onclick=()=>{$('#installCard').hidden=true;storageSet('frame-hide-install','1')};
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
navigator.storage?.persist?.().catch(()=>{});
openDB().then(refreshLibrary).catch(()=>toast('Stockage local indisponible'));
renderPoses();
