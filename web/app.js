import * as THREE from './vendor/three.module.min.js';

const $ = id => document.getElementById(id);
const windInput = $('wind'), freqInput = $('frequency'), faultInput = $('fault');
const number = (v, places = 2) => Number(v).toFixed(places).replace('.', ',');
const signed = (v, places = 2) => (v > 0.00001 ? '+' : '') + number(v, places);
const radians = 180 / Math.PI;
let state = {time:0,x:0,z:1.2,angle:0.12,measured_angle:0.12,fault:false,reserve:false,failed:false,paused:false,wind:0.6,frequency:500,actual_wind:0};
let lastState = state, connected = false, socket, retries = 0, lastSample = -1;
let history = [];
let lastReceived = performance.now();

function setMetric(id, v, unit) {
  $(id).replaceChildren(document.createTextNode(v));
  const tag = document.createElement('span'); tag.textContent = unit; $(id).appendChild(tag);
}
function rangeFill(input) {
  const x = (Number(input.value) - Number(input.min)) / (Number(input.max)-Number(input.min))*100;
  input.style.setProperty('--pct', x + '%');
}
function config() {
  rangeFill(windInput); rangeFill(freqInput);
  const w = Number(windInput.value);
  $('wind-value').textContent = signed(w,1).replace(/^\+/,'') + ' Н';
  $('freq-value').textContent = Number(freqInput.value) + ' Гц';
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({type:'config',wind:w,frequency:Number(freqInput.value),fault:faultInput.checked}));
}
windInput.addEventListener('input',config);freqInput.addEventListener('input',config);faultInput.addEventListener('change',config);
for (const [id,type] of [['pause','pause'],['reset','reset']]) $(id).addEventListener('click',()=>{if(socket?.readyState===WebSocket.OPEN) socket.send(JSON.stringify({type}));});
document.addEventListener('keydown', e => {
  if(e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
  if(e.code === 'Space'){e.preventDefault();$('pause').click();}
  if(e.key.toLowerCase()==='r' || e.key.toLowerCase()==='к') $('reset').click();
});
function statusUI() {
  setMetric('altitude',number(state.z), 'м');
  setMetric('position',signed(state.x), 'м');
  setMetric('pitch',signed(state.angle*radians,1),'°');
  $('time').textContent = number(state.time,2)+' с';
  $('sensor-tag').textContent=state.fault?'СБОЙ':'ИСПРАВЕН';
  $('sensor-tag').className='tag '+(state.fault?'warn':'good');
  $('wind-scene').textContent='ВЕТЕР '+(Math.abs(state.actual_wind)<.01?'—':state.actual_wind>0?'→':'←')+' '+number(Math.abs(state.actual_wind),1)+' Н';
  const dot=$('mode-dot'), label=$('mode-label'), cap=$('mode-caption');
  $('scene-alert').classList.add('hidden');
  if(state.failed){
    dot.className='mode-dot fail';label.textContent='Потеря устойчивости';cap.textContent='Достигнут порог лабораторной работы';
    $('scene-alert').classList.remove('hidden');$('alert-title').textContent='Эксперимент остановлен';
    $('alert-description').textContent='Достигнут порог: высота ≤ 0,2 м или наклон ≥ 60°. Для нового прогона нажмите «Сбросить».';
  } else if(state.paused){
    dot.className='mode-dot warn';label.textContent='На паузе';cap.textContent='Расчёт временно остановлен';
  } else if(state.reserve){
    dot.className='mode-dot warn';label.textContent='Работа на резерве';cap.textContent='Fail-Operational · оценка угла по модели';
  } else if(state.fault){
    dot.className='mode-dot warn';label.textContent='Сбой датчика';cap.textContent='Проверка отклонения показаний';
  } else {
    dot.className='mode-dot';label.textContent='Стабилизация';cap.textContent='Обычный режим управления';
  }
  $('pause-icon').textContent=state.paused?'▶':'Ⅱ';$('pause-label').textContent=state.paused?'Продолжить':'Пауза';
  $('pause').disabled=!connected||state.failed;$('reset').disabled=!connected;
}
function connect(){
  if (document.hidden || (socket && socket.readyState !== WebSocket.CLOSED)) return;
  const scheme=location.protocol==='https:'?'wss:':'ws:';
  socket=new WebSocket(scheme+'//'+location.host+'/ws');
  socket.onopen=()=>{
    connected=true;retries=0;$('conn-dot').className='online';$('connection').textContent='Движок подключён';
    if(!webglFailed)$('loading').classList.add('hidden');config();
  };
  socket.onmessage=event=>{
    let next;
    try{next=JSON.parse(event.data);}catch{return;}
    if(next.time<state.time){history=[];lastSample=-1;}
    lastState=state;state=next;lastReceived=performance.now();
    if(state.time>lastSample+0.07){history.push([state.time,state.angle*radians,state.measured_angle*radians]);lastSample=state.time;}
    while(history.length&&history[0][0]<state.time-8) history.shift();
    if(performance.now()-lastHud>100||state.paused||state.failed){statusUI();drawChart();lastHud=performance.now();}
  };
  socket.onclose=()=>{
    connected=false;$('conn-dot').className='offline';$('connection').textContent='Связь прервана';
    $('pause').disabled=true;$('reset').disabled=true;
    $('loading').classList.remove('hidden');$('loading').querySelector('span').textContent='Переподключение к движку…';
    setTimeout(connect,Math.min(8000,1000*2**Math.min(retries++,3)));
  };
  socket.onerror=()=>socket.close();
}

const chart=$('chart'),ctx=chart.getContext('2d');
function drawChart(){
  const w=chart.clientWidth,h=chart.clientHeight;
  const dpr=Math.min(devicePixelRatio||1,2);
  if(chart.width!==Math.round(w*dpr)||chart.height!==Math.round(h*dpr)){
    chart.width=Math.round(w*dpr);chart.height=Math.round(h*dpr);
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const maxAngle=Math.max(15,...history.flatMap(r=>[Math.abs(r[1]),Math.abs(r[2])]))*1.05;
  ctx.strokeStyle='#e2e9ed';ctx.lineWidth=1;
  for(let i=0;i<5;i++){let y=5+(h-10)*i/4;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
  for(let i=0;i<5;i++){let x=w*i/4;ctx.beginPath();ctx.moveTo(x,4);ctx.lineTo(x,h-4);ctx.stroke();}
  const end=Math.max(8,state.time);const start=end-8;
  for(const [idx,col,lw] of [[2,'#d58846',1.25],[1,'#0d8d90',2]]){
    ctx.strokeStyle=col;ctx.lineWidth=lw;ctx.beginPath();
    history.forEach((v,i)=>{let x=(v[0]-start)/8*w, y=h/2-v[idx]/maxAngle*(h-12)/2;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});
    ctx.stroke();
  }
}
rangeFill(windInput);rangeFill(freqInput);statusUI();drawChart();connect();

const container=$('scene');
let renderer, scene, camera, drone, rotors=[], windStreaks=[], heightLine, sideTarget, renderX=0,renderZ=1.2,renderAngle=0.12;
let frameStart = performance.now(), lastPaint=0, lastHud=0, shadow, frameInterval=33, webglFailed=false;
let sensorChip, sensorHalo, sensorMaterial, sensorAnchor;
const sensorPoint = new THREE.Vector3();
function material(color, roughness=.6, metalness=.05, extra={}){
  const {emissive,emissiveIntensity,map,flatShading} = extra;
  return new THREE.MeshPhongMaterial({color,map:map??null,flatShading:flatShading??false,shininess:Math.max(3, (1-roughness)*45),specular:new THREE.Color().setScalar(.12+metalness*.3),emissive:emissive??0x000000,emissiveIntensity:emissiveIntensity??1});
}
const basic=(color,opacity=1)=>new THREE.MeshBasicMaterial({color,transparent:opacity<1,opacity,depthWrite:opacity===1});
const box=(x,y,z,mat)=>new THREE.Mesh(new THREE.BoxGeometry(x,y,z),mat);
const cyl=(r1,r2,h,mat,segments=32)=>new THREE.Mesh(new THREE.CylinderGeometry(r1,r2,h,segments),mat);
function add(g,m,x=0,y=0,z=0){m.position.set(x,y,z);g.add(m);return m;}
function rod(g,a,b,r,mat) {
  const from=new THREE.Vector3(...a),to=new THREE.Vector3(...b),dir=to.clone().sub(from);
  const m=cyl(r,r,dir.length(),mat,16);m.position.copy(from.clone().add(to).multiplyScalar(.5));m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),dir.normalize());g.add(m);return m;
}
function roundedHexBody(width,length,rim,mat){
  const shape=new THREE.Shape();
  const xy=[[-width*.5,-length*.34],[-width*.31,-length*.5],[width*.31,-length*.5],[width*.5,-length*.34],[width*.5,length*.31],[width*.28,length*.5],[-width*.28,length*.5],[-width*.5,length*.31]];
  xy.forEach(([x,z],i)=>i?shape.lineTo(x,z):shape.moveTo(x,z));shape.closePath();
  const geo=new THREE.ExtrudeGeometry(shape,{depth:rim,bevelEnabled:true,bevelThickness:.016,bevelSize:.024,bevelSegments:3,steps:1});
  geo.rotateX(-Math.PI/2);geo.computeVertexNormals();
  return new THREE.Mesh(geo,mat);
}
function buildDrone(){
  const group=new THREE.Group();
  const matte=material('#273e46',.52,.25), lower=material('#17282c',.48,.3), silver=material('#c9d4d7',.38,.36),
        dark=material('#182629',.62,.12), armMat=material('#344951',.42,.25),
        black=material('#152027',.28,.25), green=material('#5de8af',.3,.05,{emissive:'#27b17b',emissiveIntensity:1.4}),
        amber=material('#ffae60',.4,.15,{emissive:'#ec752e',emissiveIntensity:.7});
  add(group,roundedHexBody(.44,.62,.086,lower),0,-.045,0);
  add(group,roundedHexBody(.42,.56,.05,matte),0,.05,.01);
  add(group,roundedHexBody(.30,.39,.025,silver),0,.12,.02);
  add(group,box(.22,.025,.27,black),0,.168,.02);
  // Visually identified angle sensor. The physics model has a virtual sensor;
  // the highlighted position is deliberately illustrative, not hardware design.
  sensorMaterial=material('#264d48',.42,.15,{emissive:'#247c62',emissiveIntensity:.12});
  add(group,box(.105,.026,.098,lower),0,.19,.035);
  sensorChip=add(group,box(.085,.021,.075,sensorMaterial),0,.215,.035);
  sensorHalo=add(group,new THREE.Mesh(new THREE.TorusGeometry(.081,.007,8,32),new THREE.MeshBasicMaterial({color:'#ff3e39',transparent:true,opacity:.9,depthWrite:false})),0,.232,.035);
  sensorHalo.rotation.x=-Math.PI/2;sensorHalo.visible=false;
  sensorAnchor=new THREE.Object3D();add(group,sensorAnchor,0,.235,.035);
  // Faceted shell, roof panel and cooling details.
  for(let i=0;i<5;i++)add(group,box(.17,.006,.008,armMat),0,.183,.105-i*.043);
  for(const sign of [-1,1]){
    add(group,box(.009,.055,.20,silver),sign*.224,.007,.015);
    for(let i=0;i<4;i++)add(group,box(.013,.012,.014,dark),sign*.232,.018,-.08+i*.035);
    rod(group,[sign*.15,-.04,-.16],[sign*.18,-.15,-.16],.016,black);
    rod(group,[sign*.15,-.04,.16],[sign*.18,-.15,.16],.016,black);
    rod(group,[sign*.18,-.15,-.24],[sign*.18,-.15,.24],.017,black);
    // Small position lamps.
    add(group,box(.065,.015,.022,green),sign*.13,.097,.285);
    add(group,box(.058,.018,.02,amber),sign*.12,.07,-.29);
  }
  const lensBase=add(group,box(.17,.11,.08,lower),0,-.055,.33);
  const lens=cyl(.045,.045,.02,black,32);lens.rotation.x=Math.PI/2;add(group,lens,0,-.05,.378);
  const glass=cyl(.029,.029,.012,material('#526f91',.1,.55),32);glass.rotation.x=Math.PI/2;add(group,glass,0,-.05,.393);
  const mounts=[[-.48,.35],[.48,.35],[-.48,-.35],[.48,-.35]];
  mounts.forEach(([x,z],idx)=>{
    const sign=Math.sign(x), zs=Math.sign(z);
    rod(group,[sign*.16,.033,zs*.18],[x,.025,z],.05,armMat);
    rod(group,[sign*.15,.065,zs*.15],[x,.06,z],.018,silver);
    const pod=cyl(.085,.074,.09,dark,28);add(group,pod,x,.064,z);
    add(group,cyl(.077,.086,.029,silver,28),x,.122,z);
    add(group,cyl(.053,.06,.036,lower),x,.146,z);
    add(group,new THREE.Mesh(new THREE.TorusGeometry(.064,.004,10,40),matte),x,.121,z).rotation.x=Math.PI/2;
    const rotor=new THREE.Group();rotor.position.set(x,.184,z);group.add(rotor);
    add(rotor,cyl(.034,.032,.024,black),0,.012,0);
    // Slightly swept blades: dark solid geometry plus a faint motion disc.
    for(let b=0;b<2;b++){
      const blade=box(.23,.009,.038,black);blade.geometry.translate(.123,0,0);blade.rotation.y=b*Math.PI+.13;rotor.add(blade);
      const tip=box(.045,.006,.038,silver);tip.geometry.translate(.225,.001,0);tip.rotation.y=b*Math.PI+.13;rotor.add(tip);
    }
    const disc=new THREE.Mesh(new THREE.CircleGeometry(.255,64),new THREE.MeshBasicMaterial({color:'#293e42',transparent:true,opacity:.09,side:THREE.DoubleSide,depthWrite:false}));disc.rotation.x=-Math.PI/2;disc.position.y=-.005;rotor.add(disc);
    rotors.push({rotor,dir:idx%2?1:-1});
    // LED on each motor housing.
    const light=add(group,box(.035,.018,.043,z>0?green:amber),x,.064,z+.075*zs);
  });
  group.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  return group;
}
function padTexture(){
  const c=document.createElement('canvas');c.width=c.height=1024;const ctx=c.getContext('2d');
  ctx.fillStyle='#414b4d';ctx.fillRect(0,0,1024,1024);
  const rand=()=>Math.random();
  for(let i=0;i<18000;i++){ctx.fillStyle=rand()<.5?'rgba(255,255,255,.025)':'rgba(0,0,0,.06)';ctx.fillRect(rand()*1024,rand()*1024,1+rand()*2,1+rand()*2);}
  ctx.save();ctx.translate(512,512);
  ctx.strokeStyle='#e1e4dc';ctx.lineWidth=14;ctx.beginPath();ctx.arc(0,0,415,0,Math.PI*2);ctx.stroke();
  ctx.strokeStyle='#e7b967';ctx.lineWidth=13;ctx.setLineDash([48,31]);ctx.beginPath();ctx.arc(0,0,455,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);
  ctx.lineWidth=8;ctx.strokeStyle='#a1b1ac';ctx.beginPath();ctx.arc(0,0,285,0,Math.PI*2);ctx.stroke();
  ctx.fillStyle='#e1e8e4';ctx.font='750 350px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('H',0,2);
  ctx.fillStyle='#e1b979';ctx.font='bold 34px Arial';ctx.fillText('FLIGHT LAB 01',0,335);
  ctx.restore();const texture=new THREE.CanvasTexture(c);texture.colorSpace=THREE.SRGBColorSpace;return texture;
}
function groundTexture(){
  const c=document.createElement('canvas');c.width=c.height=512;const cx=c.getContext('2d');
  cx.fillStyle='#a5afa3';cx.fillRect(0,0,512,512);
  let seed=873;const rng=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  for(let i=0;i<25000;i++){
    const v=rng();cx.fillStyle=v>.5?'rgba(205,205,158,.18)':'rgba(63,80,54,.08)';
    cx.fillRect(rng()*512,rng()*512,1+rng()*3,1+rng()*4);
  }
  const tex=new THREE.CanvasTexture(c);tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.repeat.set(28,28);tex.colorSpace=THREE.SRGBColorSpace;return tex;
}
function buildScene(){
  renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power'});
  renderer.domElement.className='webgl';
  const gl=renderer.getContext();
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  const software=debug && /swiftshader|llvmpipe|software/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  frameInterval=(software||reduced)?110:33;
  renderer.setPixelRatio(software?0.85:Math.min(window.devicePixelRatio,1.25));
  renderer.shadowMap.enabled=false;
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.25;
  container.prepend(renderer.domElement);
  scene=new THREE.Scene();scene.background=new THREE.Color('#a9c6d9');scene.fog=new THREE.Fog('#b9cdd5',14,52);
  camera=new THREE.PerspectiveCamera(36,1,.05,100);
  camera.position.set(1.7,2.25,8.2);
  camera.lookAt(0,.95,0);
  const hemi=new THREE.HemisphereLight('#e1f3ff','#66765a',2.0);scene.add(hemi);
  const sun=new THREE.DirectionalLight('#fff2d6',3.3);sun.position.set(-4.5,8,5);sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-6;sun.shadow.camera.right=6;sun.shadow.camera.top=5;sun.shadow.camera.bottom=-5;sun.shadow.camera.near=.1;sun.shadow.camera.far=25;sun.shadow.normalBias=.018;sun.shadow.bias=-.0002;scene.add(sun);
  const fill=new THREE.DirectionalLight('#a9ccff',.7);fill.position.set(4,4,-3);scene.add(fill);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(90,90),material('#d9e3ce',.96,0,{map:groundTexture()}));ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;scene.add(ground);
  // Circular marked landing site, with an asphalt base and ground markings.
  const padBase=cyl(1.38,1.40,.035,material('#5e6a66',.83,.03),96);add(scene,padBase,0,.012,0);padBase.receiveShadow=true;
  const pad=new THREE.Mesh(new THREE.CircleGeometry(1.32,96),material('#ffffff',.85,0,{map:padTexture()}));pad.rotation.x=-Math.PI/2;add(scene,pad,0,.031,0);pad.receiveShadow=true;
  const apron=new THREE.GridHelper(11,22,'#85908a','#9ca79d');apron.position.y=.008;apron.material.transparent=true;apron.material.opacity=.13;scene.add(apron);
  // Low-poly distant mountains and a line of testing-area fences.
  let seed=263;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  // Irregular triangulated ridges form a layered horizon rather than primitive cones.
  for(let layer=0;layer<3;layer++){
    const width=72,depth=9,cols=34,rows=7;
    const geo=new THREE.PlaneGeometry(width,depth,cols,rows);
    geo.rotateX(-Math.PI/2);
    const pos=geo.attributes.position;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),z=pos.getZ(i),ridge=Math.max(0,1-Math.abs(z)/4.5);
      const hills=2.2+1.25*Math.sin(x*.29+layer*2.7)+.75*Math.sin(x*.69+layer)+.55*Math.cos(x*1.1-layer*2);
      pos.setY(i,Math.max(0,hills*(.62+layer*.20))*ridge+(random()-.5)*.8*ridge);
    }
    pos.needsUpdate=true;geo.computeVertexNormals();
    const mountain=new THREE.Mesh(geo,material(['#899d93','#8fa5a1','#a1b5b4'][layer],1,0,{flatShading:true}));
    mountain.position.set(0,0,-12-layer*8);scene.add(mountain);
  }
  const fence=material('#647e7a',.9);
  for(let j=-13;j<=13;j++){
    add(scene,box(.04,.62,.04,fence),j*.75,.31,-4.3);
    if(j>-13) add(scene,box(.75,.025,.025,fence),j*.75-.375,.40,-4.3);
  }
  for(const x of [-2.0,2.0]){
    const post=add(scene,cyl(.023,.026,.64,material('#e9ddd3',.75)),x,.32,-1.7);post.castShadow=true;
    add(scene,cyl(.04,.04,.027,material('#f19d38',.42,0,{emissive:'#a65711',emissiveIntensity:.3})),x,.655,-1.7);
  }
  // The actual X–Z plane (Three Y represents physical Z).
  // Draw labels, grid and axes on one transparent texture to keep rendering inexpensive.
  const gridCanvas=document.createElement('canvas');gridCanvas.width=1400;gridCanvas.height=640;
  const gc=gridCanvas.getContext('2d');
  gc.fillStyle='rgba(121,205,217,.12)';gc.fillRect(0,0,1400,640);
  const px=x=>(x+3.5)*200, py=z=>640-z*200;
  gc.strokeStyle='rgba(38,113,123,.38)';gc.lineWidth=2;
  for(let x=-3.5;x<=3.5;x+=.5){gc.beginPath();gc.moveTo(px(x),0);gc.lineTo(px(x),640);gc.stroke();}
  for(let z=0;z<=3.2;z+=.5){gc.beginPath();gc.moveTo(0,py(z));gc.lineTo(1400,py(z));gc.stroke();}
  gc.lineWidth=4;gc.strokeStyle='rgba(30,104,121,.78)';gc.strokeRect(2,2,1396,636);
  gc.strokeStyle='rgba(22,108,119,.85)';gc.beginPath();gc.moveTo(px(0),640);gc.lineTo(px(0),6);gc.moveTo(0,636);gc.lineTo(1396,636);gc.stroke();
  gc.fillStyle='#175c6c';gc.font='bold 28px Arial';gc.textAlign='center';gc.textBaseline='middle';
  for(let x=-3;x<=3;x++)gc.fillText(String(x),px(x),py(.16));
  for(let z=1;z<=3;z++)gc.fillText(String(z),px(0)-24,py(z));
  gc.font='bold 31px Arial';gc.fillText('X, м',1325,py(.16));gc.fillText('Z, м',px(0)+52,27);
  gc.setLineDash([12,10]);gc.strokeStyle='rgba(0,125,124,.95)';gc.lineWidth=4;
  gc.beginPath();gc.moveTo(0,py(1.2));gc.lineTo(1400,py(1.2));gc.stroke();gc.setLineDash([]);
  gc.fillStyle='#176e72';gc.font='bold 26px Arial';gc.textAlign='left';gc.fillText('1,2 м',15,py(1.2)-20);
  const gridTexture=new THREE.CanvasTexture(gridCanvas);gridTexture.colorSpace=THREE.SRGBColorSpace;
  const physicsPlane=new THREE.Mesh(new THREE.PlaneGeometry(7,3.2),new THREE.MeshBasicMaterial({map:gridTexture,transparent:true,depthWrite:false,side:THREE.DoubleSide}));
  physicsPlane.position.set(0,1.6,-.035);physicsPlane.renderOrder=1;scene.add(physicsPlane);
  const target=new THREE.Mesh(new THREE.TorusGeometry(.08,.007,8,32),basic('#007c80',.86));target.position.set(0,1.2,.005);scene.add(target);
  drone=buildDrone();drone.scale.setScalar(1.27);scene.add(drone);
  // A low-cost dynamic soft shadow avoids a separate server or GPU shadow pass.
  const sh=document.createElement('canvas');sh.width=sh.height=128;
  const sc=sh.getContext('2d'), gr=sc.createRadialGradient(64,64,5,64,64,64);
  gr.addColorStop(0,'rgba(20,35,28,.32)');gr.addColorStop(.4,'rgba(20,35,28,.21)');gr.addColorStop(1,'rgba(20,35,28,0)');
  sc.fillStyle=gr;sc.fillRect(0,0,128,128);
  shadow=new THREE.Mesh(new THREE.PlaneGeometry(1.8,1.8),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(sh),transparent:true,opacity:.8,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
  shadow.rotation.x=-Math.PI/2;shadow.position.y=.044;scene.add(shadow);
  // Wind streak sprites: stronger, longer and more frequent in stronger wind.
  // Animated waves are a visual encoding of the force, never extra physical gusts.
  const gustCanvas=document.createElement('canvas');gustCanvas.width=512;gustCanvas.height=116;
  const gustContext=gustCanvas.getContext('2d');
  const gradient=gustContext.createLinearGradient(0,0,512,0);
  gradient.addColorStop(0,'rgba(28,114,153,0)');
  gradient.addColorStop(.24,'rgba(44,139,174,.55)');
  gradient.addColorStop(.72,'rgba(20,103,153,.85)');
  gradient.addColorStop(1,'rgba(14,79,128,.95)');
  gustContext.lineCap='round';gustContext.lineJoin='round';
  function gustPath(y,offset){
    gustContext.beginPath();gustContext.moveTo(15+offset,y);
    gustContext.bezierCurveTo(120+offset,y-9,152,y+15,250,y+4);
    gustContext.bezierCurveTo(340,y-12,382,y,474,y);
  }
  for(const [y,offset,width] of [[35,0,9],[61,64,6],[82,112,4]]){
    gustContext.strokeStyle='rgba(232,252,255,.82)';gustContext.lineWidth=width+4;gustPath(y,offset);gustContext.stroke();
    gustContext.strokeStyle=gradient;gustContext.lineWidth=width;gustPath(y,offset);gustContext.stroke();
  }
  gustContext.strokeStyle='#d9faff';gustContext.lineWidth=6;
  gustContext.beginPath();gustContext.moveTo(464,20);gustContext.lineTo(490,35);gustContext.lineTo(464,50);gustContext.stroke();
  const gustTexture=new THREE.CanvasTexture(gustCanvas);gustTexture.colorSpace=THREE.SRGBColorSpace;
  for(let i=0;i<24;i++){
    const gust=new THREE.Sprite(new THREE.SpriteMaterial({map:gustTexture,transparent:true,opacity:.72,depthWrite:false}));
    gust.position.set(-5+random()*10,.35+random()*2.35,-.65+random()*1.3);
    gust.userData.speed=.75+random()*1.4;gust.userData.phase=random()*Math.PI*2;
    gust.userData.baseX=.65+random()*.72;gust.userData.baseY=.14+random()*.09;
    gust.renderOrder=3;scene.add(gust);windStreaks.push(gust);
  }
  const ro=new ResizeObserver(resize);ro.observe(container);resize();
}
function resize(){
  if(!renderer)return;
  const w=container.clientWidth,h=container.clientHeight;
  renderer.setSize(w,h,false);camera.aspect=w/h;
  camera.fov=w<h*.92?44:32;camera.updateProjectionMatrix();drawChart();
}
function animate(now){
  requestAnimationFrame(animate);
  if(!renderer||now-lastPaint<frameInterval)return;
  lastPaint=now;
  const elapsed=Math.min(0.06,(now-frameStart)/1000); frameStart=now;
  const interp=Math.min(1,(now-lastReceived)/40);
  // Only the visual transform is interpolated; all simulation values originate in MuJoCo.
  const targetX=lastState.x+(state.x-lastState.x)*interp;
  const targetZ=lastState.z+(state.z-lastState.z)*interp;
  const targetAngle=lastState.angle+(state.angle-lastState.angle)*interp;
  renderX+=(targetX-renderX)*.28;renderZ+=(targetZ-renderZ)*.28;renderAngle+=(targetAngle-renderAngle)*.28;
  drone.position.set(renderX,renderZ,0);drone.rotation.z=-renderAngle;
  shadow.position.x=renderX;shadow.scale.setScalar(Math.min(2,1+renderZ*.22));shadow.material.opacity=Math.max(.22,.85-renderZ*.18);
  if(!state.paused&&!state.failed&&connected){for(const {rotor,dir} of rotors)rotor.rotation.y+=elapsed*45*dir;}
  // Keep the educational experiment visible if it moves away from the pad.
  const follow=Math.max(-7,Math.min(7,renderX*.60));
  camera.position.x+=(1.7+follow-camera.position.x)*.04;
  camera.lookAt(follow*.9,Math.max(.95,Math.min(2,renderZ-.25)),0);camera.updateMatrixWorld();
  const windAbs=Math.abs(state.actual_wind);
  const direction=state.actual_wind>=0?1:-1;
  windStreaks.forEach((gust,i)=>{
    gust.visible=windAbs>.06&&i<Math.min(24,7+Math.ceil(windAbs*8));
    gust.material.rotation=direction<0?Math.PI:0;
    const pulse=.76+.24*Math.sin(state.time*2.7+gust.userData.phase);
    gust.material.opacity=Math.min(.94,(.48+windAbs*.23)*pulse);
    gust.scale.set(gust.userData.baseX*(.72+windAbs*.47),gust.userData.baseY*(.85+windAbs*.12),1);
    if(connected&&!state.paused&&!state.failed){
      gust.position.x+=elapsed*direction*(.6+windAbs*1.25)*gust.userData.speed;
      if(gust.position.x>5.6)gust.position.x=-5.6;
      if(gust.position.x< -5.6)gust.position.x=5.6;
    }
  });
  const faultVisible=state.fault;
  sensorMaterial.color.set(faultVisible?'#ff3e39':'#325e53');
  sensorMaterial.emissive.set(faultVisible?'#ff2a27':'#2a9c79');
  sensorMaterial.emissiveIntensity=faultVisible?2.1:.28;
  sensorHalo.visible=faultVisible;
  if(faultVisible){
    const pulse=1+.14*Math.sin(state.time*7);
    sensorHalo.scale.setScalar(pulse);
    sensorHalo.material.opacity=.62+.24*Math.sin(state.time*7);
    drone.updateMatrixWorld(true);
    sensorAnchor.getWorldPosition(sensorPoint);
    sensorPoint.project(camera);
    const marker=$('sensor-marker');
    const onScreen=Math.abs(sensorPoint.x)<.95&&sensorPoint.y<.85&&sensorPoint.y>-.95;
    marker.classList.toggle('hidden',!onScreen);
    if(onScreen){
      marker.style.left=((sensorPoint.x+1)*.5*container.clientWidth)+'px';
      marker.style.top=((1-sensorPoint.y)*.5*container.clientHeight)+'px';
    }
  }else $('sensor-marker').classList.add('hidden');
  renderer.render(scene,camera);
}
try{
  buildScene();requestAnimationFrame(animate);
}catch(e){
  webglFailed=true;console.error(e);$('loading').classList.remove('hidden');$('loading').querySelector('span').textContent='Браузер не поддерживает WebGL. Откройте страницу в современном браузере.';
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) connect();
});

// Keep the on-demand deployment awake only while this tab is visible.
(() => {
  const base = '/PhysicalAI-FlightDrone/';
  if (!location.pathname.startsWith(base)) return;
  const heartbeat = () => {
    if (!document.hidden) {
      fetch(base + '_keepalive', { cache: 'no-store' }).catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', heartbeat);
  setInterval(heartbeat, 30_000);
  heartbeat();
})();
