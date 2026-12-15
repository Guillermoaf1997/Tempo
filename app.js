/* Tempo · app de running. Planes, entrenos con voz, GPS con la pantalla apagada (app de Android) e historial con mapa. */
'use strict';
const D = window.TEMPO_DATA, ZONAS = D.ZONAS;
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => (n < 10 ? '0' : '') + n;

/* ====== Formatos ====== */
function fmtDur(ms){ const s = Math.max(0, Math.round(ms/1000)), h = Math.floor(s/3600), m = Math.floor(s%3600/60), x = s%60; return h ? h+':'+pad(m)+':'+pad(x) : m+':'+pad(x); }
function fmtPace(s){ s = Math.round(s); return s > 0 && s < 3600 ? Math.floor(s/60)+':'+pad(s%60) : '–:––'; }
function fmtKm(m, dec){ return (m/1000).toFixed(dec == null ? 2 : dec).replace('.', ','); }
function fmtHM(ms){ const m = Math.round(ms/60000); return m < 60 ? m+"'" : Math.floor(m/60)+'h'+pad(m%60); }
function paceOf(ms, m){ return m > 1 ? ms/m : 0; }           // s/km
function fmtDate(t, opt){ return new Date(t).toLocaleDateString('es-ES', opt || {weekday:'short', day:'numeric', month:'short'}); }
function talkPace(s){ s = Math.round(s); const m = Math.floor(s/60), x = s%60; return m+(m === 1 ? ' minuto' : ' minutos')+(x ? ' '+x : ''); }
function talkDur(sec){
  if (sec < 60) return sec+' segundos';
  const m = Math.floor(sec/60), x = sec%60;
  return m+(m === 1 ? ' minuto' : ' minutos')+(x ? ' '+x : '');
}
function talkDist(d){
  if (d >= 1000){ const k = Math.round(d/100)/10; return String(k).replace('.', ',')+(k === 1 ? ' kilómetro' : ' kilómetros'); }
  return d+' metros';
}
function parseTime(str){ // "22:30", "1:45:00" o solo cifras "2230" -> segundos
  str = String(str || '').trim();
  if (/^\d{3,6}$/.test(str)) str = maskDigits(str);
  const p = str.split(':').map(Number);
  if (!p.length || p.some(isNaN)) return 0;
  return p.length === 3 ? p[0]*3600+p[1]*60+p[2] : p.length === 2 ? p[0]*60+p[1] : p[0]*60;
}

/* Escribe los dos puntos solos: 2330 -> 23:30, 14500 -> 1:45:00 (el teclado numérico de Android no tiene «:») */
function maskDigits(v){
  const d = String(v).replace(/\D/g, '').slice(0, 6);
  if (d.length <= 2) return d;
  if (d.length <= 4) return d.slice(0, -2)+':'+d.slice(-2);
  return d.slice(0, -4)+':'+d.slice(-4, -2)+':'+d.slice(-2);
}
document.addEventListener('input', e => { const t = e.target; if (t.dataset && t.dataset.time !== undefined){ const m = maskDigits(t.value); if (m !== t.value) t.value = m; } });

/* ====== Ajustes y datos guardados ====== */
const KEY = 'tempo.v1';
const DEF = {t5k:0, t10k:0, ref:'5k', voice:{km:true, phase:true, pace:true, split:1000, tol:5, duck:true, auto:true, every:0}, awake:false, plan:null, custom:[], battAsked:false, shoes:[], shoeDefault:null, plansDone:0, hr:{max:0, rest:0, address:'', name:''}, sos:{name:'', phone:'', direct:false}, health:{auto:false}, asc:null, body:{kg:0, cm:0, age:0, sex:''}, strava:{id:'', secret:'', access:'', refresh:'', exp:0, athlete:'', auto:false}};
let S;
try { S = Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); S.voice = Object.assign({}, DEF.voice, S.voice); S.hr = Object.assign({}, DEF.hr, S.hr); S.sos = Object.assign({}, DEF.sos, S.sos); S.health = Object.assign({}, DEF.health, S.health); S.strava = Object.assign({}, DEF.strava, S.strava); S.body = Object.assign({}, DEF.body, S.body); } catch(e){ S = JSON.parse(JSON.stringify(DEF)); }
function save(){ try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e){} }

/* Ritmo de 5K en s/km: de tu marca de 5K o, si no, de la de 10K (fórmula de Riegel) */
function pace5k(){
  if (S.ref === '10k' && S.t10k) return S.t10k*Math.pow(0.5, 1.06)/5;
  if (S.t5k) return S.t5k/5;
  if (S.t10k) return S.t10k*Math.pow(0.5, 1.06)/5;
  return 0;
}
function zonePaces(z, P){ if (!z || !P || !ZONAS[z]) return null; return [Math.round(P*ZONAS[z].lo), Math.round(P*ZONAS[z].hi)]; }

const DB = {
  db: null,
  open(){ return this.db ? Promise.resolve(this.db) : new Promise((res, rej) => { const r = indexedDB.open('tempo', 1); r.onupgradeneeded = () => r.result.createObjectStore('runs', {keyPath:'id'}); r.onsuccess = () => { this.db = r.result; res(this.db); }; r.onerror = () => rej(r.error); }); },
  tx(mode, fn){ return this.open().then(db => new Promise((res, rej) => { const t = db.transaction('runs', mode), q = fn(t.objectStore('runs')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); })); },
  all(){ return this.tx('readonly', s => s.getAll()); },
  put(r){ return this.tx('readwrite', s => s.put(r)); },
  del(id){ return this.tx('readwrite', s => s.delete(id)); }
};
let RUNS = [];
async function loadRuns(){
  try { RUNS = (await DB.all()) || []; } catch(e){ RUNS = []; }
  RUNS.sort((a, b) => b.start - a.start);
  for (const r of RUNS) if (!r.best){ r.best = bestEfforts(r); try { await DB.put(r); } catch(e){} }
}

/* ====== Puente con Android (o simulación en el navegador) ====== */
const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const T = NATIVE ? window.Capacitor.registerPlugin('Tempo') : demoTempo();
const APP = NATIVE ? window.Capacitor.registerPlugin('App') : null;

function webSpeak(text){
  try { const u = new SpeechSynthesisUtterance(text); u.lang = 'es-ES'; u.rate = 1.05; speechSynthesis.speak(u); } catch(e){}
}
function demoTempo(){
  const F = +(new URLSearchParams(location.search).get('x') || 1);   // ?x=20 acelera la simulación
  let w = null, st = null, last = 0;
  const V = {work:3.9, rest:1.9, walk:1.4, warm:2.8, cool:2.6, run:3.0};
  const say = t => { if (F === 1 && S.voice.phase) webSpeak(t); };
  function step(){
    const ph = w.phases[st.phaseIdx] || {kind:'run'};
    const v = (V[ph.kind] || 3)*(1+0.06*Math.sin(st.moving/9000));
    const before = st.dist;
    st.moving += 1000; st.dist += v; st.phaseMs += 1000; st.phaseDist += v; st.pace = 1000/v;
    st.head += 0.012; st.lat += v*Math.cos(st.head)/111320; st.lon += v*Math.sin(st.head)/82000;
    if (st.moving % 3000 === 0) st.track.push([+st.lat.toFixed(6), +st.lon.toFixed(6), st.moving, 20+10*Math.sin(st.moving/200000), st.seg]);
    const sp = S.voice.split || 1000;
    if (Math.floor(st.dist/sp) > Math.floor(before/sp)) st.splits.push(st.moving);
    if (!st.done && ph && ((ph.t && st.phaseMs >= ph.t*1000) || (ph.d && st.phaseDist >= ph.d))) next();
  }
  function next(){
    const ph = w.phases[st.phaseIdx];
    st.results.push({label:ph.label, kind:ph.kind, dist:Math.round(st.phaseDist), ms:st.phaseMs});
    st.phaseMs = 0; st.phaseDist = 0;
    if (st.phaseIdx+1 >= w.phases.length){ st.done = true; say('Entreno completado.'); }
    else { st.phaseIdx++; say(w.phases[st.phaseIdx].say); }
  }
  function snap(full){
    const ph = w.phases[st.phaseIdx] || {label:'Carrera libre', kind:'run'};
    const o = {running:true, started:st.started, paused:st.paused, done:st.done, dist:st.dist, moving:st.moving, elapsed:st.moving,
      pace:Math.round(st.pace || 0), phaseIdx:st.phaseIdx, phaseCount:Math.max(1, w.phases.length), phaseLabel:ph.label, phaseKind:ph.kind, phaseT:ph.t || 0, phaseD:ph.d || 0,
      pf:ph.pf || 0, ps:ph.ps || 0, phaseMs:st.phaseMs, phaseDist:st.phaseDist, acc:st.started ? 5 : Math.max(5, Math.round(40-(Date.now()-st.created)/100)), fixAge:500, climb:12, meta:w.meta, splits:st.splits.slice(), laps:st.laps.slice(), auto:false};
    if (full){ o.start = st.start; o.track = st.track.slice(); o.results = st.results.slice(); if (!st.done && w.phases.length) o.results.push({label:ph.label, kind:ph.kind, dist:Math.round(st.phaseDist), ms:st.phaseMs}); }
    return o;
  }
  return {
    async checkPermissions(){ return {location:'granted', notifications:'granted'}; },
    async requestPermissions(){ return {location:'granted', notifications:'granted'}; },
    async gpsEnabled(){ return {on:true}; }, async battery(){ return {free:true}; }, async askBattery(){}, async keepAwake(){}, async openLocationSettings(){},
    async speak({text}){ webSpeak(text); },
    async lap(){ if (st && st.started){ const p = st.laps[st.laps.length-1] || [0, 0]; st.laps.push([st.moving, Math.round(st.dist)]); say('Vuelta '+st.laps.length+'.'); } },
    async share({name, text, mime, b64}){ const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b64 ? Uint8Array.from(atob(b64), c => c.charCodeAt(0)) : text], {type:mime})); a.download = name; a.click(); },
    async prepare({workout}){ w = workout; st = {created:Date.now(), started:false, paused:false, done:false, dist:0, moving:0, phaseIdx:0, phaseMs:0, phaseDist:0, pace:0, splits:[], laps:[], results:[], track:[], lat:42.2128, lon:-8.7525, head:0.3, seg:0}; },
    async go(){ if (!st) return; st.started = true; st.start = Date.now(); last = Date.now(); say((w.phases[0] && w.phases[0].say) || 'Empezamos.'); },
    async state(q){
      if (!st) return {running:false, saved:false};
      if (st.started && !st.paused){ const now = Date.now(); let n = Math.floor((now-last)*F/1000); last += n*1000/F; while (n-- > 0) step(); }
      const o = snap(false);
      if (w.ghostT){ const t = st.moving, gt = w.ghostT, gd = w.ghostD; let i = 0; while (i < gt.length-1 && gt[i+1] < t) i++; o.ghost = Math.round(st.dist-(gd[Math.min(i+1, gd.length-1)])); }
      o.lat = st.lat; o.lon = st.lon; o.hr = 0; o.cad = st.started ? 172 : 0; o.descent = 8;
      if (q && q.from >= 0){ o.pts = st.track.slice(q.from).map(p => [p[0], p[1], p[4]]); o.ptsTotal = st.track.length; }
      return o;
    },
    async pause(){ if (st){ st.paused = true; st.seg++; say('Pausa.'); } },
    async resume(){ if (st){ st.paused = false; last = Date.now(); say('Seguimos.'); } },
    async skip(){ if (st && !st.done) next(); },
    async stop({discard}){ if (!st) return {}; const r = snap(true); st = null; return discard ? {} : r; },
    async recover(){ return {}; }, async clearSaved(){},
    async hrScan(){}, async hrConnect(){}, async hrStop(){}, async hrState(){ return {state:'apagado', bpm:0}; },
    async media(){}, async sos(){ return {sent:false}; }, async call(){},
    async healthStatus(){ return {status:'no', granted:false}; }, async healthAsk(){ return {granted:false}; }, async healthWrite(){},
    async openUrl({url}){ window.open(url, '_blank'); }, async httpForm(){ return {status:0, body:'{}'}; }, async httpGet(){ return {status:0, body:'{}'}; }, async stravaUpload(){ return {status:0, body:'{}'}; },
    addListener(){ return {remove(){}}; }
  };
}
const nsafe = p => { try { if (p && p.catch) p.catch(() => {}); } catch(e){} };

/* ====== Entrenos: de la plantilla a las fases que entiende el motor ====== */
function sayFor(p){
  const amt = p.t ? talkDur(p.t) : p.d ? talkDist(p.d) : '';
  const z = p.z ? ZONAS[p.z] : null;
  const mid = p.pf ? Math.round((p.pf+p.ps)/2) : 0;
  const zfull = z ? z.talk+(mid ? ', sobre '+talkPace(mid) : '') : (mid ? 'a '+talkPace(mid) : '');
  switch (p.kind){
    case 'warm': return p.walk ? 'Camina '+amt+' para calentar.' : 'Calentamiento: '+amt+' suave.';
    case 'cool': return p.walk ? 'Camina '+amt+' para terminar.' : 'Vuelta a la calma: '+amt+' suave.';
    case 'walk': return 'Camina '+amt+'.';
    case 'rest': return (p.walk ? 'Camina ' : 'Recupera trotando ')+amt+'.';
    case 'work': return p.label+'. '+amt+(zfull ? (z ? ' a ' : ' ')+zfull : '')+'.';
    default:
      if (amt && p.hl) return 'Corre '+amt+' en zona 2, con el pulso entre '+p.hl+' y '+p.hh+'.';
      if (!amt && p.hl) return p.label+', pulso entre '+p.hl+' y '+p.hh+'.';
      if (!amt) return p.label+(zfull ? ', '+zfull : '')+'.';
      if (p.label === 'Corre' || (z && p.label === z.name)) return 'Corre '+amt+(zfull ? ', '+zfull : '')+'.';
      return p.label+'. '+amt+(zfull ? ', '+zfull : '')+'.';
  }
}
function compile(sess){
  const P = pace5k()*(sess.soft ? 1.03 : 1);
  return (sess.phases || []).map(p => {
    const zp = p.pf ? [p.pf, p.ps || p.pf] : zonePaces(p.z, P);
    const o = {label:p.label, kind:p.kind, t:p.t || 0, d:p.d || 0, pf:zp ? zp[0] : 0, ps:zp ? zp[1] : 0, z:p.z || null, walk:!!p.walk, test:p.test || 0, hl:p.hl || 0, hh:p.hh || 0};
    if (p.hrz){ const hz = hrZones(); if (hz){ o.hl = hz[p.hrz-1][0]; o.hh = hz[p.hrz-1][1]; o.pf = 0; o.ps = 0; } }
    o.say = sayFor(o);
    return o;
  });
}
function estPace(p, P){
  const zp = zonePaces(p.z, P);
  if (zp) return (zp[0]+zp[1])/2;
  if (p.pf) return (p.pf+(p.ps || p.pf))/2;
  return {walk:600, rest:450, warm:400, cool:420}[p.kind] || (P ? P*1.25 : 380);
}
function estimate(sess){
  const P = pace5k(); let sec = 0, m = 0;
  (sess.phases || []).forEach(p => { const pc = estPace(p, P); if (p.t){ sec += p.t; m += p.t/pc*1000; } else if (p.d){ m += p.d; sec += p.d/1000*pc; } });
  return {sec, m};
}
function phaseLine(p){
  const amt = p.t ? D.fs(p.t) : p.d ? D.fd(p.d) : 'libre';
  const P = pace5k(), zp = p.pf ? [p.pf, p.ps] : zonePaces(p.z, P);
  const z = p.z ? ZONAS[p.z].name : (p.walk || p.kind === 'walk' ? 'Andando' : p.kind === 'rest' ? 'Trote suave' : '');
  return {amt, txt:esc(p.label)+(z && z !== p.label ? ' · '+esc(z) : '')+(zp ? ' <span class="muted num">'+fmtPace(zp[0])+'–'+fmtPace(zp[1])+'</span>' : ''), cls:p.kind === 'rest' || p.kind === 'walk' ? 'rest' : p.kind === 'warm' || p.kind === 'cool' ? 'calm' : ''};
}

/* ====== Planes: progreso ====== */
const planById = id => D.PLANES.find(p => p.id === id);
function curPlan(){ if (!S.plan) return null; const p = planById(S.plan.id); return p ? {p, st:S.plan} : null; }
function nextSess(p, st){ for (let w = 0; w < p.weeks.length; w++) for (let s = 0; s < p.weeks[w].length; s++) if (!st.done[w+'-'+s]) return {w, s}; return null; }
function planDone(p, st){ let n = 0, t = 0; p.weeks.forEach((wk, w) => wk.forEach((x, s) => { t++; if (st.done[w+'-'+s]) n++; })); return {n, t}; }
function markPlan(ref, runId, on){
  const c = curPlan(); if (!c || !ref || ref.plan !== c.p.id) return;
  const k = ref.w+'-'+ref.s;
  if (on === false) delete c.st.done[k]; else c.st.done[k] = runId || true;
  if (c.p.repeat && !nextSess(c.p, c.st)){ c.st.cycle = (c.st.cycle || 0)+1; c.st.done = {}; }
  else if (!c.p.repeat && !nextSess(c.p, c.st) && !c.st.completed && on !== false){ c.st.completed = true; S.plansDone = (S.plansDone || 0)+1; }
  save();
}

/* ====== Interfaz ====== */
let TAB = 'hoy';
function toast(msg){ const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
function sheet(html){ $('#modal').innerHTML = '<div class="sheet" role="dialog" aria-modal="true">'+html+'</div>'; }
function closeSheet(){ $('#modal').innerHTML = ''; }
function go(tab){ TAB = tab; render(); $('#main').scrollTop = 0; }
function render(){
  document.querySelectorAll('.tab').forEach(b => { if (b.dataset.tab === TAB) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (TAB === 'hoy' && S.asc) ascCheck();
  $('#main').innerHTML = VIEWS[TAB]();
  if (TAB === 'historial' && HTAB === 'prog') setTimeout(drawProgress, 0);
  if (TAB === 'ajustes' && NATIVE && $('#hcstate')) T.healthStatus().then(x => { const el = $('#hcstate'); if (el) el.textContent = x.status === 'no' ? 'Este móvil no admite Health Connect.' : x.status === 'instalar' ? 'Falta instalar o actualizar Health Connect.' : x.granted ? 'Conectado ✓' : 'Sin permiso todavía.'; }).catch(() => {});
}
function weekStart(t){ const d = new Date(t); d.setHours(0, 0, 0, 0); const wd = (d.getDay()+6)%7; d.setDate(d.getDate()-wd); return d.getTime(); }
function sessItem(sess, extra, act, cls){
  const e = estimate(sess);
  return '<button class="item '+(cls || '')+'" data-act="'+act+'">'+(extra || '')+'<div class="grow"><div class="t">'+esc(sess.name)+'</div><div class="d">'+esc(sess.desc)+'</div></div><span class="badge grey num">'+Math.round(e.sec/60)+"'</span></button>";
}
function runItem(r){
  return '<button class="item" data-act="run:'+esc(r.id)+'"><div class="grow"><div class="t">'+esc(r.name)+'</div><div class="d">'+fmtDate(r.start)+' · '+fmtDur(r.moving)+' · '+fmtPace(paceOf(r.moving, r.dist))+' /km</div></div><b class="num" style="font-family:var(--font-display);font-weight:400;font-size:1.4rem">'+fmtKm(r.dist)+'</b></button>';
}

let RECOVERED = null;
const VIEWS = {
  hoy(){
    let h = '<div class="top"><span class="kick">'+fmtDate(Date.now(), {weekday:'long', day:'numeric', month:'long'})+'</span><h1>A correr</h1></div>';
    if (RECOVERED) h += '<div class="card warn"><h3>Carrera sin guardar</h3><p class="sub">Android cerró la app durante una carrera de '+fmtKm(RECOVERED.dist || 0)+' km. ¿La guardo?</p><div class="btns"><button class="btn primary" data-act="rec-save">Guardar</button><button class="btn danger" data-act="rec-drop">Descartar</button></div></div>';
    const c = curPlan();
    if (c){
      const n = nextSess(c.p, c.st), dn = planDone(c.p, c.st);
      h += '<div class="card hero"><div class="row"><span class="kick grow">'+esc(c.p.name)+(c.p.repeat ? ' · ciclo '+((c.st.cycle || 0)+1) : '')+'</span><button class="btn ghost sm" data-act="plan:'+c.p.id+'">Ver plan</button></div>';
      if (n){
        const s = c.p.weeks[n.w][n.s], e = estimate(s);
        h += '<p class="muted small">Semana '+(n.w+1)+' de '+c.p.weeks.length+' · sesión '+(n.s+1)+' de '+c.p.weeks[n.w].length+'</p><h2>'+esc(s.name)+'</h2><p class="sub">'+esc(s.desc)+'</p><p class="small muted">≈ '+Math.round(e.sec/60)+' min · '+fmtKm(e.m, 1)+' km</p>'
          +'<div class="bar"><i style="width:'+Math.round(dn.n/dn.t*100)+'%"></i></div><button class="btn primary big" data-act="sess:'+c.p.id+':'+n.w+':'+n.s+'">Empezar</button>'+adaptNotes(c, n, dn);
      } else h += '<h2>¡Plan terminado!</h2><p class="sub">Has hecho las '+dn.t+' sesiones. Elige otro plan cuando quieras.</p><button class="btn" data-act="tab:planes">Ver planes</button>';
      h += '</div>';
    } else {
      if (!S.asc) h += '<div class="card accent"><h3>Elige un plan</h3><p>De cero a 5K, volver a correr, mejorar o bajar marca en 5K y 10K, media maratón o mantenimiento. Te dice cada día qué toca. O prueba Ascenso: programas que suben de nivel contigo.</p><button class="btn primary" data-act="tab:planes">Ver planes</button></div>';
    }
    h += ascCard();
    h += '<div class="btns"><button class="btn big" data-act="free">Carrera libre</button><button class="btn big" data-act="tab:entrenos">Entreno suelto</button></div>';
    const ws = weekStart(Date.now()), week = RUNS.filter(r => r.start >= ws);
    const km = week.reduce((a, r) => a+r.dist, 0), ms = week.reduce((a, r) => a+r.moving, 0);
    h += '<div class="card"><div class="row"><h3 class="grow">Esta semana</h3></div><div class="week">';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    ['L','M','X','J','V','S','D'].forEach((d, i) => {
      const t0 = ws+i*864e5, dayRuns = week.filter(r => r.start >= t0 && r.start < t0+864e5), k = dayRuns.reduce((a, r) => a+r.dist, 0);
      h += '<div>'+d+'<i class="'+(dayRuns.length ? 'on' : '')+(t0 === today.getTime() ? ' today' : '')+'">'+(dayRuns.length ? fmtKm(k, k >= 10000 ? 0 : 1) : '')+'</i></div>';
    });
    h += '</div><div class="stats"><div class="stat"><b>'+fmtKm(km, 1)+'</b><span>km</span></div><div class="stat"><b>'+week.length+'</b><span>carreras</span></div><div class="stat"><b>'+fmtHM(ms)+'</b><span>tiempo</span></div></div>'+(S.body.kg && week.length ? '<p class="small muted">'+week.reduce((a, r) => a+((calories(r, S.body) || {}).total || 0), 0)+' kcal esta semana</p>' : '')+'</div>';
    h += loadCard(true);
    const lw = weekSummary(RUNS, S, ws-7*864e5);
    if (lw) h += '<div class="card"><h3>Tu semana pasada</h3>'+lw.slice(0, 3).map(l => '<p class="small">'+esc(l)+'</p>').join('')+'<button class="btn ghost sm" data-act="htabgo:prog">Ver progreso</button></div>';
    shoeWarnings().forEach(w => { h += '<div class="card warn"><p class="small">'+esc(w)+'</p><button class="btn sm" data-act="tab:ajustes">Ver zapatillas</button></div>'; });
    if (RUNS[0]) h += '<div class="stack"><h3>Última carrera</h3>'+runItem(RUNS[0])+'</div>';
    if (!pace5k()) h += '<div class="card"><p class="small muted">Pon tu marca de 5K o 10K en Ajustes y Tempo te marcará los ritmos de cada entreno y te avisará si vas rápido o lento.</p><button class="btn sm" data-act="tab:ajustes">Poner mi marca</button></div>';
    return h;
  },
  planes(){
    const c = curPlan();
    let h = '<div class="top"><span class="kick">Planes</span><h1>Elige tu objetivo</h1><p class="sub">Cada plan te dice qué toca cada día y la voz te guía durante el entreno.</p></div>';
    h += '<div class="card accent"><h3>Ascenso</h3><p class="small">Programas sin fecha de fin que evolucionan contigo: cada semana suben, mantienen o bajan de nivel según cómo te ha ido. Puedes llevar uno a la vez, además de un plan.</p></div><div class="list">';
    D.ASCENSO.forEach(a => { const on = S.asc && S.asc.id === a.id; h += '<button class="item'+(on ? ' on' : '')+'" data-act="asc:'+a.id+'"><div class="grow"><div class="t">'+esc(a.name)+'</div><div class="d">'+esc(a.sub)+' · '+a.days+' días/sem.</div></div>'+(on ? '<span class="badge">Nivel '+S.asc.level+'</span>' : '<span class="badge grey">Ascenso</span>')+'</button>'; });
    h += '</div><h3>Planes con fecha</h3><div class="list">';
    D.PLANES.forEach(p => {
      const on = c && c.p.id === p.id;
      h += '<button class="item'+(on ? ' on' : '')+'" data-act="plan:'+p.id+'"><div class="grow"><div class="t">'+esc(p.name)+'</div><div class="d">'+esc(p.sub)+' · '+(p.repeat ? 'ciclo de '+p.weeks.length+' semanas' : p.weeks.length+' semanas')+' · '+p.days+' días/sem.</div></div>'+(on ? '<span class="badge">Activo</span>' : '<span class="badge grey">'+esc(p.level)+'</span>')+'</button>';
    });
    return h+'</div>';
  },
  entrenos(){
    let h = '<div class="top"><span class="kick">Entrenos</span><h1>Entreno suelto</h1><p class="sub">Sin plan: elige uno y sal a correr.</p></div>';
    h += '<button class="btn primary big" data-act="free">Carrera libre</button>';
    if (S.custom.length){
      h += '<h3>Tus entrenos</h3><div class="list">';
      S.custom.forEach((s, i) => { h += sessItem(s, '', 'ent:c'+i); });
      h += '</div>';
    }
    h += '<button class="btn" data-act="builder">Crear entreno de series</button><h3>Entrenos</h3><div class="list">';
    D.ENTRENOS.forEach((s, i) => { h += sessItem(s, '', 'ent:'+i); });
    return h+'</div>';
  },
  historial(){
    let h = '<div class="top"><span class="kick">Historial</span><h1>Tus carreras</h1></div>';
    h += '<div class="seg"><button data-act="htab:runs" aria-pressed="'+(HTAB === 'runs')+'">Carreras</button><button data-act="htab:prog" aria-pressed="'+(HTAB === 'prog')+'">Progreso</button><button data-act="htab:logros" aria-pressed="'+(HTAB === 'logros')+'">Logros</button></div>';
    if (HTAB === 'prog') return h+progressView();
    if (HTAB === 'logros') return h+badgesView();
    if (!RUNS.length) return h+'<p class="empty">Aún no hay carreras. La primera que hagas aparecerá aquí con su mapa.</p>';
    const now = new Date(), m0 = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const month = RUNS.filter(r => r.start >= m0), tot = RUNS.reduce((a, r) => a+r.dist, 0);
    h += '<div class="stats"><div class="stat"><b>'+fmtKm(month.reduce((a, r) => a+r.dist, 0), 1)+'</b><span>km este mes</span></div><div class="stat"><b>'+fmtKm(tot, 0)+'</b><span>km en total</span></div><div class="stat"><b>'+RUNS.length+'</b><span>carreras</span></div></div>';
    let cur = '';
    h += '<div class="list">';
    RUNS.forEach(r => {
      const lab = new Date(r.start).toLocaleDateString('es-ES', {month:'long', year:'numeric'});
      if (lab !== cur){ cur = lab; h += '<p class="kick" style="margin-top:8px">'+esc(lab)+'</p>'; }
      h += runItem(r);
    });
    return h+'</div>';
  },
  ajustes(){
    const P = pace5k();
    let h = '<div class="top"><span class="kick">Ajustes</span><h1>Tu ritmo y la voz</h1></div>';
    h += '<div class="card"><h3>Tu marca</h3><p class="small muted">Con ella se calculan los ritmos de cada zona. Pon una carrera o test reciente.</p>'
      +'<div class="seg"><button data-act="ref:5k" aria-pressed="'+(S.ref !== '10k')+'">5K</button><button data-act="ref:10k" aria-pressed="'+(S.ref === '10k')+'">10K</button></div>'
      +'<div class="field"><label class="label" for="mark">Tiempo en '+(S.ref === '10k' ? '10K (escribe 4830 para 48:30)' : '5K (escribe 2330 para 23:30)')+'</label><input class="input num" id="mark" data-time inputmode="numeric" placeholder="mm:ss" value="'+esc(S.ref === '10k' ? (S.t10k ? fmtDur(S.t10k*1000) : '') : (S.t5k ? fmtDur(S.t5k*1000) : ''))+'"></div>'
      +'<button class="btn primary" data-act="mark">Guardar marca</button>';
    if (P){
      h += '<table class="tbl"><tr><th>Zona</th><th class="r">Ritmo /km</th></tr>';
      Object.keys(ZONAS).forEach(z => { const zp = zonePaces(z, P); h += '<tr><td>'+ZONAS[z].name+'</td><td class="r">'+fmtPace(zp[0])+' – '+fmtPace(zp[1])+'</td></tr>'; });
      h += '</table>';
    }
    h += '</div>';
    const v = S.voice;
    const sw = (k, t, d) => '<label class="switch"><input type="checkbox" data-voice="'+k+'"'+(v[k] ? ' checked' : '')+'><span class="grow"><b>'+t+'</b><br><span class="small muted">'+d+'</span></span></label>';
    h += '<div class="card"><h3>Voz</h3>'+sw('km', 'Aviso en cada kilómetro', 'Tiempo total y ritmo del último kilómetro')+sw('phase', 'Cambios de fase', 'Qué toca ahora, cuánto dura y a qué ritmo')+sw('pace', 'Avisos de ritmo', 'Si vas más rápido o más lento que el objetivo')+sw('duck', 'Bajar la música al hablar', 'Spotify, YouTube Music… bajan un momento')
      +'<div class="field"><span class="label">Parciales y aviso cada</span><div class="seg"><button data-act="split:1000" aria-pressed="'+(v.split === 1000)+'">1 km</button><button data-act="split:500" aria-pressed="'+(v.split === 500)+'">500 m</button><button data-act="split:1609" aria-pressed="'+(v.split === 1609)+'">1 milla</button></div></div>'
      +'<div class="field"><span class="label">Aviso también por tiempo</span><div class="seg">'+[[0, 'No'], [5, 'Cada 5 min'], [10, 'Cada 10 min']].map(x => '<button data-act="every:'+x[0]+'" aria-pressed="'+((v.every || 0) === x[0])+'">'+x[1]+'</button>').join('')+'</div></div>'
      +'<div class="field"><span class="label">Margen antes de avisar de ritmo</span><div class="seg">'+[3, 5, 10].map(n => '<button data-act="tol:'+n+'" aria-pressed="'+(v.tol === n)+'">'+n+' s/km</button>').join('')+'</div></div>'
      +'<button class="btn" data-act="testvoice">Probar la voz</button></div>';
    h += '<div class="card"><h3>Durante la carrera</h3>'+sw('auto', 'Pausa automática', 'Se para sola en semáforos y paradas (no en las recuperaciones)')+'<label class="switch"><input type="checkbox" id="awake"'+(S.awake ? ' checked' : '')+'><span class="grow"><b>Pantalla siempre encendida</b><br><span class="small muted">No hace falta: el GPS y la voz siguen con la pantalla apagada. Gasta más batería.</span></span></label>';
    if (NATIVE) h += '<button class="btn" data-act="battery">Que Android no corte la carrera</button><p class="small muted">Algunos móviles cierran apps en segundo plano para ahorrar batería. Permite que Tempo funcione sin restricciones.</p>';
    h += '</div>'+bodyCard()+hrCard()+shoesCard()+(NATIVE ? stravaCard() : '')+sosCard()+(NATIVE ? '<div class="card"><h3>Health Connect</h3><p class="small muted">Guarda tus carreras en la app Salud de Android (Google Fit, Samsung Health y otras las leen de ahí).</p><p class="small" id="hcstate">Comprobando…</p><label class="switch"><input type="checkbox" id="hcauto"'+(S.health.auto ? ' checked' : '')+'><span>Enviar cada carrera al terminar</span></label><button class="btn" data-act="hcask">Conectar Health Connect</button></div>' : '')+'<div class="card"><h3>Tus datos</h3><p class="small muted">Todo se guarda solo en este móvil. Haz una copia de vez en cuando.</p><div class="btns"><button class="btn" data-act="export">Exportar copia</button><button class="btn" data-act="import">Importar copia</button></div><input type="file" id="importf" accept=".json,application/json" hidden></div>';
    h += '<p class="small muted" style="text-align:center">Tempo · mapas de Esri y © OpenStreetMap</p>';
    return h;
  }
};

/* ====== Pulso, fantasma, desnivel real, tiempo y FIT ====== */
/* Zonas de pulso: con pulso en reposo, método de Karvonen; sin él, % del máximo */
function hrZones(){
  const mx = +S.hr.max, rs = +S.hr.rest; if (!mx) return null;
  const pc = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0];
  const at = f => Math.round(rs ? rs+(mx-rs)*f : mx*f);
  return [0, 1, 2, 3, 4].map(i => [at(pc[i]), i === 4 ? mx : at(pc[i+1])-1]);
}
function ghostOf(id){
  const r = RUNS.find(x => x.id === id); if (!r || !r.track || r.track.length < 20) return null;
  const c = cumTrack(r.track), scale = c[c.length-1][0] > 0 ? r.dist/c[c.length-1][0] : 1, t = [], d = [];
  let next = 0;
  c.forEach(p => { if (p[1] >= next){ t.push(Math.round(p[1])); d.push(Math.round(p[0]*scale*10)/10); next = p[1]+5000; } });
  return t.length > 1 ? {t, d} : null;
}
/* Desnivel con un mapa de relieve (Open-Meteo, gratis): mucho más fiable que la altitud del GPS */
async function fetchDem(run){
  if (run.dem || !run.track || run.track.length < 20 || !navigator.onLine) return false;
  const c = cumTrack(run.track), tot = c[c.length-1][0]; if (tot < 300) return false;
  const n = Math.min(100, Math.max(10, Math.round(tot/50))), lat = [], lon = [], dd = [];
  let j = 0;
  for (let i = 0; i < n; i++){ const x = tot*i/(n-1); while (j < c.length-1 && c[j+1][0] < x) j++; const p = run.track[j]; lat.push(p[0].toFixed(5)); lon.push(p[1].toFixed(5)); dd.push(x*run.dist/tot); }
  try {
    const res = await fetch('https://api.open-meteo.com/v1/elevation?latitude='+lat.join(',')+'&longitude='+lon.join(','));
    if (!res.ok) return false;
    const e = (await res.json()).elevation; if (!e || e.length !== n) return false;
    let gain = 0, loss = 0, ref = e[0];
    e.forEach(v => { if (v-ref >= 1){ gain += v-ref; ref = v; } else if (ref-v >= 1){ loss += ref-v; ref = v; } });
    run.dem = {d:dd.map(Math.round), e, gain:Math.round(gain), loss:Math.round(loss)};
    return true;
  } catch(err){ return false; }
}
async function fetchWeather(run){
  if (run.weather || !run.track || !run.track.length || !navigator.onLine) return false;
  const p = run.track[0], day = new Date(run.start).toISOString().slice(0, 10), old = Date.now()-run.start > 80*864e5;
  const url = (old ? 'https://archive-api.open-meteo.com/v1/archive?start_date='+day+'&end_date='+day : 'https://api.open-meteo.com/v1/forecast?past_days=92&forecast_days=1')
    +'&latitude='+p[0].toFixed(3)+'&longitude='+p[1].toFixed(3)+'&hourly=temperature_2m,dew_point_2m&timezone=GMT&timeformat=unixtime';
  try {
    const res = await fetch(url); if (!res.ok) return false;
    const h = (await res.json()).hourly; if (!h || !h.time) return false;
    const mid = (run.start+run.moving/2)/1000; let best = 0;
    h.time.forEach((t, i) => { if (Math.abs(t-mid) < Math.abs(h.time[best]-mid)) best = i; });
    if (Math.abs(h.time[best]-mid) > 3*3600 || h.temperature_2m[best] == null) return false;
    run.weather = {t:h.temperature_2m[best], td:h.dew_point_2m[best]};
    return true;
  } catch(err){ return false; }
}
/* Cuánto frena el calor: regla de temperatura + punto de rocío (en °F) */
function heatPct(t, td){
  if (t == null) return 0;
  const f = (t*9/5+32)+(td == null ? t*9/5+32-15 : td*9/5+32);
  const pts = [[100, 0], [110, 0.5], [120, 1], [130, 2], [140, 3], [150, 4.5], [160, 6], [170, 8], [180, 10], [200, 12]];
  if (f <= 100) return 0;
  for (let i = 1; i < pts.length; i++) if (f <= pts[i][0]){ const a = pts[i-1], b = pts[i]; return (a[1]+(b[1]-a[1])*(f-a[0])/(b[0]-a[0]))/100; }
  return 0.12;
}
/* Coste de correr en cuesta (Minetti): >1 cuesta arriba, <1 cuesta abajo suave */
function gapFactor(grade){ const i = Math.max(-0.3, Math.min(0.3, grade)); return (155.4*i**5-30.4*i**4-43.3*i**3+46.3*i**2+19.5*i+3.6)/3.6; }
function demAt(dem, x){ const d = dem.d, e = dem.e; if (x <= d[0]) return e[0]; for (let i = 1; i < d.length; i++) if (x <= d[i]){ const f = (x-d[i-1])/Math.max(1, d[i]-d[i-1]); return e[i-1]+(e[i]-e[i-1])*f; } return e[e.length-1]; }
/* Ritmo equivalente en llano y a 15 °C para un tramo */
function eqPace(run, pace, from, to){
  let f = 1;
  if (run.dem && to > from) f *= gapFactor((demAt(run.dem, to)-demAt(run.dem, from))/(to-from));
  if (run.weather) f *= 1+heatPct(run.weather.t, run.weather.td);
  return pace/f;
}
/* Archivo FIT (el formato de Garmin y Strava) */
function fitEncode(run){
  const out = [], u8 = v => out.push(v & 255), u16 = v => { u8(v); u8(v >> 8); }, u32 = v => { u16(v & 65535); u16(v >>> 16); }, s32 = v => u32(v >>> 0);
  const ts = ms => Math.round(ms/1000)-631065600, semi = deg => Math.round(deg*2147483648/180);
  const defs = {};
  function def(local, global, fields){ defs[local] = fields; u8(0x40 | local); u8(0); u8(0); u16(global); u8(fields.length); fields.forEach(f => { u8(f[0]); u8(f[1]); u8(f[2]); }); }
  function msg(local, vals){ u8(local); defs[local].forEach((f, i) => { const v = vals[i], sz = f[1]; if (sz === 1) u8(v == null ? 255 : v); else if (sz === 2) u16(v == null ? 65535 : v); else if (f[2] === 0x85) s32(v == null ? 0x7FFFFFFF : v); else u32(v == null ? 0xFFFFFFFF : v); }); }
  const start = run.start, end = run.start+(run.elapsed || run.moving), cnt = cumTrack(run.track || []), tot = cnt.length ? cnt[cnt.length-1][0] : 0, k = tot > 0 ? run.dist/tot : 1;
  def(0, 0, [[0, 1, 0], [1, 2, 0x84], [2, 2, 0x84], [4, 4, 0x86]]); msg(0, [4, 255, 0, ts(start)]);
  def(1, 21, [[253, 4, 0x86], [0, 1, 0], [1, 1, 0]]); msg(1, [ts(start), 0, 0]);
  def(2, 20, [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [5, 4, 0x86], [2, 2, 0x84], [3, 1, 0x02], [4, 1, 0x02]]);
  (run.track || []).forEach((p, i) => msg(2, [ts(start+p[2]), semi(p[0]), semi(p[1]), Math.round(cnt[i][0]*k*100), p[3] ? Math.round((p[3]+500)*5) : null, p[5] || null, p[6] ? Math.round(p[6]/2) : null]));
  msg(1, [ts(end), 0, 4]);
  const tt = Math.round(run.moving), te = Math.round(run.elapsed || run.moving);
  def(3, 19, [[253, 4, 0x86], [2, 4, 0x86], [7, 4, 0x86], [8, 4, 0x86], [9, 4, 0x86], [0, 1, 0], [1, 1, 0]]); msg(3, [ts(end), ts(start), te, tt, Math.round(run.dist*100), 9, 1]);
  def(4, 18, [[253, 4, 0x86], [2, 4, 0x86], [7, 4, 0x86], [8, 4, 0x86], [9, 4, 0x86], [5, 1, 0], [6, 1, 0], [25, 2, 0x84], [26, 2, 0x84], [0, 1, 0], [1, 1, 0], [16, 1, 0x02], [17, 1, 0x02]]);
  msg(4, [ts(end), ts(start), te, tt, Math.round(run.dist*100), 1, 0, 0, 1, 8, 1, run.hrAvg || null, run.hrMax || null]);
  def(5, 34, [[253, 4, 0x86], [0, 4, 0x86], [1, 2, 0x84], [2, 1, 0], [3, 1, 0], [4, 1, 0], [5, 4, 0x86]]);
  msg(5, [ts(end), tt, 1, 0, 26, 1, ts(end)-new Date(end).getTimezoneOffset()*60]);
  const T16 = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
  const crc = (bytes, c) => { c = c || 0; bytes.forEach(b => { let t = T16[c & 0xF]; c = (c >> 4) & 0x0FFF; c = c ^ t ^ T16[b & 0xF]; t = T16[c & 0xF]; c = (c >> 4) & 0x0FFF; c = c ^ t ^ T16[(b >> 4) & 0xF]; }); return c; };
  const hdr = [14, 0x20, 0x08, 0x08, out.length & 255, (out.length >> 8) & 255, (out.length >> 16) & 255, (out.length >>> 24) & 255, 46, 70, 73, 84];
  const hc = crc(hdr); hdr.push(hc & 255, hc >> 8);
  const all = hdr.concat(out), fc = crc(all); all.push(fc & 255, fc >> 8);
  return new Uint8Array(all);
}
function b64(bytes){ let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i+8192)); return btoa(s); }
function healthJson(r){ return JSON.stringify({id:r.id, start:r.start, elapsed:r.elapsed, moving:r.moving, dist:r.dist, climb:r.dem ? r.dem.gain : r.climb, name:r.name, hr:r.hrSamples || []}); }

/* ====== Ascenso: programas que evolucionan ====== */
const ascById = id => D.ASCENSO.find(a => a.id === id);
function ascWeek(){
  const st = S.asc; if (!st) return null;
  const a = ascById(st.id); if (!a) return null;
  let list = a.gen(st.level, st.week);
  if (st.week % 4 === 0) list = list.map(x => D.deload(x));
  return {a, st, list};
}
/* Al cerrar la semana: sube, mantiene o baja el nivel según lo que hiciste */
function ascEvaluate(force){
  const w = ascWeek(); if (!w) return null;
  const {a, st, list} = w, done = Object.keys(st.done).length, age = Date.now()-st.since;
  if (!force && done < list.length && age < 7*864e5) return null;
  const runs = Object.values(st.done).map(id => RUNS.find(r => r.id === id)).filter(Boolean);
  const comp = done/list.length, rp = runs.length ? runs.reduce((x, r) => x+rpeOf(r), 0)/runs.length : 0;
  const pain = runs.some(r => r.pain && r.pain.length);
  let hit = 0, tot = 0;
  runs.forEach(r => (r.results || []).forEach((x, i) => { const ph = (r.phases || [])[i]; if (ph && ph.kind === 'work' && ph.pf && x.dist > 50){ tot++; if (x.ms/x.dist <= ph.ps+(S.voice.tol || 5)) hit++; } }));
  const hitR = tot ? hit/tot : 1;
  let ch = 0, why;
  if (comp < 0.5){ ch = -1; why = 'hiciste '+done+' de '+list.length+' sesiones'; }
  else if (pain){ ch = st.level > 1 ? -1 : 0; why = 'anotaste molestias'; }
  else if (rp >= 8.5){ ch = -1; why = 'las sesiones te costaron mucho (esfuerzo '+rp.toFixed(1).replace('.', ',')+')'; }
  else if (st.week % 4 === 0){ ch = 0; why = 'era semana de descarga'; }
  else if (comp >= 0.66 && rp <= 7.2 && hitR >= 0.7){ ch = 1; why = 'completaste la semana con esfuerzo '+(rp ? rp.toFixed(1).replace('.', ',') : 'cómodo')+(tot ? ' y cumpliste el '+Math.round(hitR*100)+' % de los ritmos' : ''); }
  else { why = rp > 7.2 ? 'te costó bastante: repetimos nivel para asentarlo' : hitR < 0.7 ? 'cumpliste solo el '+Math.round(hitR*100)+' % de los ritmos' : 'faltó alguna sesión'; }
  const from = st.level;
  st.level = Math.max(1, Math.min(12, st.level+ch));
  st.hist = (st.hist || []).concat([{week:st.week, from, to:st.level, why}]).slice(-30);
  st.week++; st.done = {}; st.since = Date.now();
  save();
  return {from, to:st.level, why, ch, name:a.name};
}
function ascCard(){
  const w = ascWeek(); if (!w) return '';
  const {a, st, list} = w, i = list.findIndex((x, k) => !st.done[k]);
  let h = '<div class="card hero"><div class="row"><span class="kick grow">Ascenso · '+esc(a.name)+'</span><button class="btn ghost sm" data-act="asc:'+a.id+'">Ver</button></div>';
  h += '<p class="muted small">Nivel '+st.level+' de 12 · semana '+st.week+(st.week % 4 === 0 ? ' (descarga)' : '')+' · '+Object.keys(st.done).length+' de '+list.length+' hechas</p>';
  if (i >= 0){ const x = list[i], e = estimate(x); h += '<h2>'+esc(x.name)+'</h2><p class="sub">'+esc(x.desc)+'</p><p class="small muted">≈ '+Math.round(e.sec/60)+' min</p><button class="btn primary big" data-act="ascgo:'+i+'">Empezar</button>'; }
  else h += '<p class="sub">Semana completada. Mañana empieza la siguiente con tu nuevo nivel.</p><button class="btn" data-act="ascnext">Pasar ya a la siguiente semana</button>';
  return h+'</div>';
}
function openAsc(id){
  const a = ascById(id), on = S.asc && S.asc.id === id;
  let h = '<div class="row"><span class="kick grow">Ascenso · '+a.days+' días por semana</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>'+esc(a.name)+'</h2><p class="sub">'+esc(a.desc)+'</p>';
  h += '<p class="small muted">Cada semana Tempo mira si completaste las sesiones, el esfuerzo que anotaste al terminar, si cumpliste los ritmos y si hubo molestias. Con eso sube, mantiene o baja tu nivel (1-12). Cada 4.ª semana es de descarga.</p>';
  if (!on){
    h += '<div class="field"><span class="label">Nivel inicial</span><div class="seg">'+[[1, 'Empiezo'], [4, 'Algo de base'], [7, 'Buena base']].map(x => '<button data-act="ascon:'+id+':'+x[0]+'">'+x[1]+'</button>').join('')+'</div></div>';
    const prev = a.gen(4, 1); h += '<h3>Así es una semana (nivel 4)</h3><div class="list">'+prev.map(x => sessItem(x, '', 'noop')).join('')+'</div>';
  } else {
    const w = ascWeek();
    h += '<h3>Semana '+S.asc.week+' · nivel '+S.asc.level+'</h3><div class="list">'+w.list.map((x, k) => sessItem(x, '<span class="tick'+(S.asc.done[k] ? ' on' : '')+'">'+(S.asc.done[k] ? '✓' : k+1)+'</span>', 'ascgo:'+k)).join('')+'</div>';
    if ((S.asc.hist || []).length) h += '<h3>Tu evolución</h3>'+S.asc.hist.slice().reverse().slice(0, 8).map(x => '<p class="small">Semana '+x.week+': nivel '+x.from+(x.to > x.from ? ' → <b style="color:var(--accent)">'+x.to+'</b>' : x.to < x.from ? ' → <b style="color:var(--fast)">'+x.to+'</b>' : ' (se mantiene)')+' · '+esc(x.why)+'</p>').join('');
    h += '<button class="btn danger" data-act="ascoff">Dejar Ascenso</button>';
  }
  sheet(h);
}
let ASC_MSG = null;
function ascCheck(){
  const res = ascEvaluate(false) || ASC_MSG; if (!res) return;
  if ($('#modal').innerHTML || !$('#run').hidden){ ASC_MSG = res; return; }
  ASC_MSG = null;
  const t = res.ch > 0 ? '¡Subes al nivel '+res.to+'!' : res.ch < 0 ? 'Bajas al nivel '+res.to : 'Te mantienes en el nivel '+res.to;
  sheet('<span class="kick">Ascenso · '+esc(res.name)+'</span><h2>'+t+'</h2><p class="sub">Porque '+esc(res.why)+'.</p><p class="small muted">La nueva semana ya está lista en Hoy.</p><button class="btn primary" data-act="close">Vamos</button>');
}

/* ====== Strava ====== */
const STRAVA_REDIRECT = 'tempostrava://localhost/strava';
async function stravaToken(){
  const st = S.strava; if (!st.refresh) throw new Error('Strava no está conectado');
  if (st.access && st.exp*1000 > Date.now()+120000) return st.access;
  const r = await T.httpForm({url:'https://www.strava.com/oauth/token', fields:{client_id:st.id, client_secret:st.secret, grant_type:'refresh_token', refresh_token:st.refresh}});
  const j = JSON.parse(r.body || '{}'); if (!j.access_token) throw new Error('Strava: '+(j.message || r.status));
  st.access = j.access_token; st.refresh = j.refresh_token || st.refresh; st.exp = j.expires_at; save();
  return st.access;
}
async function stravaUpload(run){
  const tok = await stravaToken();
  const r = await T.stravaUpload({token:tok, b64:b64(fitEncode(run)), name:run.name, external:'tempo-'+run.id});
  const j = JSON.parse(r.body || '{}');
  if (r.status >= 400 || j.error){ if (/duplicate/i.test(j.error || '')) return 'dup'; throw new Error(j.error || j.message || 'error '+r.status); }
  for (let i = 0; i < 8 && j.id; i++){
    await new Promise(ok => setTimeout(ok, 2500));
    const q = await T.httpGet({url:'https://www.strava.com/api/v3/uploads/'+j.id, token:tok}), k = JSON.parse(q.body || '{}');
    if (k.activity_id){ run.strava = k.activity_id; await DB.put(run); return k.activity_id; }
    if (k.error){ if (/duplicate/i.test(k.error)) return 'dup'; throw new Error(k.error); }
  }
  return 'pending';
}
function stravaCard(){
  const st = S.strava;
  let h = '<div class="card"><h3>Strava</h3>';
  if (st.refresh){
    h += '<p class="small">Conectado'+(st.athlete ? ' como <b>'+esc(st.athlete)+'</b>' : '')+' ✓</p><label class="switch"><input type="checkbox" id="stauto"'+(st.auto ? ' checked' : '')+'><span>Subir cada carrera al terminar</span></label><button class="btn ghost" data-act="stoff">Desconectar</button>';
  } else {
    h += '<p class="small muted">Para subir carreras directamente, Strava pide que cada persona cree su propia «app» (gratis, 2 minutos):</p><ol class="small" style="margin:0;padding-left:20px"><li>Entra en strava.com/settings/api desde el navegador.</li><li>Nombre: Tempo. Categoría: Training. Sitio web: cualquiera (por ejemplo https://github.com/Guillermoaf1997/Tempo).</li><li>En «Authorization Callback Domain» escribe <b>localhost</b>.</li><li>Copia aquí el Client ID y el Client Secret.</li></ol>'
      +'<button class="btn sm ghost" data-act="stweb">Abrir la página de Strava</button>'
      +'<input class="input num" id="stid" inputmode="numeric" placeholder="Client ID" value="'+esc(st.id)+'"><input class="input" id="stsecret" placeholder="Client Secret" value="'+esc(st.secret)+'" autocomplete="off"><button class="btn primary" data-act="stconnect">Conectar con Strava</button><p class="small muted">Los datos se guardan solo en tu móvil.</p>';
  }
  return h+'</div>';
}
async function stravaCallback(url){
  const m = /[?&]code=([^&]+)/.exec(url), err = /[?&]error=([^&]+)/.exec(url);
  if (err || !m){ toast('Strava: acceso cancelado'); return; }
  try {
    const r = await T.httpForm({url:'https://www.strava.com/oauth/token', fields:{client_id:S.strava.id, client_secret:S.strava.secret, code:decodeURIComponent(m[1]), grant_type:'authorization_code'}});
    const j = JSON.parse(r.body || '{}'); if (!j.refresh_token) throw new Error(j.message || 'sin token');
    if (!/activity:write/.test(url)) toast('Ojo: no diste permiso para subir actividades');
    Object.assign(S.strava, {access:j.access_token, refresh:j.refresh_token, exp:j.expires_at, athlete:j.athlete ? ((j.athlete.firstname || '')+' '+(j.athlete.lastname || '')).trim() : ''}); save();
    toast('Strava conectado'); go('ajustes');
  } catch(e){ toast('Strava: '+(e.message || e)); }
}

/* ====== Progreso, carga, plan adaptable, zapatillas ====== */
let HTAB = 'runs', CHART = 'w', HRFOUND = [], HRL = false;
function loadCard(compact){
  if (!RUNS.length) return '';
  const L = loadState(RUNS), col = {ok:'var(--accent)', low:'var(--slow)', high:'var(--fast)', risk:'var(--danger)', nodata:'var(--muted)'}[L.state];
  const lab = {ok:'Óptima', low:'Baja', high:'Alta', risk:'Muy alta', nodata:'—'}[L.state];
  let h = '<div class="card'+(L.state === 'risk' ? ' warn' : '')+'"><div class="row"><h3 class="grow">Carga y recuperación</h3><span class="badge" style="color:'+col+'">'+lab+'</span></div><p class="small">'+esc(L.txt)+'</p>';
  if (L.jump) h += '<p class="small" style="color:var(--fast)">Esta semana llevas '+fmtKm(L.thisKm, 1)+' km, más de un 30 % por encima de tu media ('+fmtKm(L.prev3, 1)+'). Subir tan rápido es la causa más común de lesión.</p>';
  if (L.hoursHard < 36) h += '<p class="small muted">Tu última sesión dura fue hace '+Math.max(1, Math.round(L.hoursHard))+' h: hoy mejor suave o descanso.</p>';
  if (!compact && L.state !== 'nodata') h += '<div class="stats two"><div class="stat"><b>'+L.acute+'</b><span>carga 7 días</span></div><div class="stat"><b>'+L.chronic+'</b><span>media semanal (4 sem.)</span></div></div><p class="small muted">Carga = minutos × esfuerzo (1-10). Sin esfuerzo anotado se estima por el tipo de sesión.</p>';
  return h+'</div>';
}
function adaptNotes(c, n, dn){
  let h = '';
  const last = RUNS[0], daysOff = last ? (Date.now()-last.start)/864e5 : 0;
  if (dn.n > 0 && daysOff >= 10 && n.w > 0)
    h += '<div class="card warn"><p class="small">Llevas '+Math.floor(daysOff)+' días sin correr. Mejor retomar repitiendo la semana anterior que seguir donde lo dejaste.</p><button class="btn sm" data-act="planback">Repetir semana '+n.w+'</button></div>';
  const rec = RUNS.slice(0, 3).filter(r => r.rpe), avg = rec.length >= 2 ? rec.reduce((a, r) => a+r.rpe, 0)/rec.length : 0;
  const pain = RUNS.filter(r => r.start > Date.now()-5*864e5 && r.pain && r.pain.length).length;
  const L = loadState(RUNS), s = c.p.weeks[n.w][n.s];
  const hard = s.phases.some(p => p.kind === 'work') || estimate(s).sec > 70*60;
  if (hard && (avg >= 8 || L.state === 'risk' || pain)){
    const why = pain ? 'Has anotado molestias estos días' : avg >= 8 ? 'Tus últimas carreras te han costado mucho' : 'Tu carga ha subido demasiado rápido';
    h += '<div class="card warn"><p class="small">'+why+'. Te propongo la versión suave de hoy: menos series y ritmos un 3 % más lentos.</p><button class="btn sm" data-act="soft:'+c.p.id+':'+n.w+':'+n.s+'">Hacer versión suave</button></div>';
  }
  const pr = predict(RUNS.filter(r => r.start > Date.now()-30*864e5), {}), P = pace5k();
  if (pr[5000] && P && pr[5000]/1000 < P*5*0.98)
    h += '<div class="card accent"><p class="small">Tu forma ha mejorado: tus carreras recientes apuntan a un 5K en '+fmtDur(pr[5000])+' (tu marca: '+fmtDur(P*5000)+'). Si actualizas, los ritmos del plan se ajustan.</p><button class="btn sm" data-act="usepred:'+Math.round(pr[5000]/1000)+'">Actualizar ritmos</button></div>';
  return h;
}
/* Versión suave de una sesión: menos series y ritmos algo más lentos */
function softer(sess){
  const ph = JSON.parse(JSON.stringify(sess.phases)), works = ph.filter(p => p.kind === 'work').length;
  let out = ph;
  if (works >= 3){
    const keep = Math.ceil(works*0.7); let seen = 0; out = [];
    for (let i = 0; i < ph.length; i++){
      const p = ph[i];
      if (p.kind === 'work'){ seen++; if (seen > keep) continue; p.label = p.label.replace(/ de \d+$/, ' de '+keep); }
      if (p.kind === 'rest' && seen >= keep) continue;
      out.push(p);
    }
  } else out.forEach(p => { if ((p.kind === 'work' || p.kind === 'run') && p.t > 600) p.t = Math.round(p.t*0.75/60)*60; if ((p.kind === 'work' || p.kind === 'run') && p.d > 3000) p.d = Math.round(p.d*0.75/500)*500; });
  return {name:sess.name+' (suave)', desc:'Versión suave', phases:out, soft:true};
}
function progressView(){
  if (!RUNS.length) return '<p class="empty">Cuando tengas carreras verás aquí tu evolución, récords y predicciones.</p>';
  let h = '<div class="card"><div class="row"><h3 class="grow">Kilómetros</h3><div class="seg" style="width:170px"><button data-act="chart:w" aria-pressed="'+(CHART === 'w')+'">Semanas</button><button data-act="chart:m" aria-pressed="'+(CHART === 'm')+'">Meses</button></div></div><canvas class="chart" id="bars"></canvas></div>';
  h += loadCard(false);
  const ws = weekStart(Date.now()), lw = weekSummary(RUNS, S, ws-7*864e5), tw = weekSummary(RUNS, S, ws);
  if (tw) h += '<div class="card"><h3>Esta semana</h3>'+tw.map(l => '<p class="small">'+esc(l)+'</p>').join('')+'</div>';
  if (lw) h += '<div class="card"><h3>La semana pasada</h3>'+lw.map(l => '<p class="small">'+esc(l)+'</p>').join('')+'</div>';
  const rec = records(RUNS);
  h += '<div class="card"><h3>Récords personales</h3>';
  if (!Object.keys(rec).length) h += '<p class="small muted">Se detectan solos en cada carrera: tu mejor 1K, milla, 5K, 10K, media y maratón.</p>';
  else { h += '<table class="tbl">'; DIST_REC.forEach(d => { const x = rec[d.m]; if (x) h += '<tr><td>'+d.name+'</td><td class="r"><b>'+fmtDur(x.ms)+'</b></td><td class="r muted small">'+fmtPace(x.ms/d.m)+' /km</td><td class="r"><button class="btn ghost sm" data-act="run:'+x.id+'">'+fmtDate(x.start, {day:'numeric', month:'short'})+'</button></td></tr>'; }); h += '</table>'; }
  h += '</div>';
  const pr = predict(RUNS, S);
  if (Object.keys(pr).length){
    h += '<div class="card"><h3>Predicción de tiempos</h3><p class="small muted">Según tus mejores esfuerzos de los últimos 4 meses. Las distancias largas exigen haber entrenado para ellas.</p><table class="tbl">';
    [[5000, '5K'], [10000, '10K'], [21097, 'Media maratón'], [42195, 'Maratón']].forEach(([m, n]) => { if (pr[m]) h += '<tr><td>'+n+'</td><td class="r"><b>'+fmtDur(pr[m])+'</b></td><td class="r muted small">'+fmtPace(pr[m]/m)+' /km</td></tr>'; });
    h += '</table>'+(pr[5000] ? '<button class="btn sm" data-act="usepred:'+Math.round(pr[5000]/1000)+'">Usar el 5K estimado para mis ritmos</button>' : '')+'</div>';
  }
  const pp = painPatterns(RUNS, S.shoes);
  h += '<div class="card"><h3>Molestias</h3>';
  if (!pp.length) h += '<p class="small muted">Sin molestias anotadas en los últimos 60 días. Anótalas al terminar cada carrera para ver si se repiten.</p>';
  else pp.forEach(x => { h += '<p class="small"><b>'+esc(x.zone)+'</b>: '+x.n+(x.n === 1 ? ' vez' : ' veces')+', la última el '+fmtDate(x.last, {day:'numeric', month:'short'})+(x.notes.length ? ' · '+esc(x.notes.join(' · ')) : '')+'</p>'; });
  return h+'</div>';
}
function drawProgress(){
  const c = $('#bars'); if (!c) return;
  const labels = [], vals = [];
  if (CHART === 'w'){
    const ws = weekStart(Date.now());
    for (let i = 11; i >= 0; i--){ const a = ws-i*7*864e5; labels.push(new Date(a).getDate()+'/'+(new Date(a).getMonth()+1)); vals.push(RUNS.filter(r => r.start >= a && r.start < a+7*864e5).reduce((x, r) => x+r.dist, 0)/1000); }
  } else {
    const now = new Date();
    for (let i = 11; i >= 0; i--){ const a = new Date(now.getFullYear(), now.getMonth()-i, 1), b = new Date(now.getFullYear(), now.getMonth()-i+1, 1); labels.push(a.toLocaleDateString('es-ES', {month:'short'}).replace('.', '')); vals.push(RUNS.filter(r => r.start >= a.getTime() && r.start < b.getTime()).reduce((x, r) => x+r.dist, 0)/1000); }
  }
  drawBars(c, labels, vals, 11);
}
function badgesView(){
  const got = badges(RUNS, S);
  return '<p class="sub">'+got.length+' de '+BADGES.length+' logros</p><div class="badges">'+BADGES.map(b => '<div class="bdg'+(got.includes(b.id) ? ' on' : '')+'"><i>'+(got.includes(b.id) ? '★' : '☆')+'</i><span>'+esc(b.name)+'</span></div>').join('')+'</div>';
}
function bodyCard(){
  const b = S.body;
  return '<div class="card"><h3>Tu cuerpo</h3><p class="small muted">Para calcular las calorías. Se guarda solo en tu móvil.</p>'
    +'<div class="row"><div class="field grow"><label class="label" for="bkg">Peso (kg)</label><input class="input num" id="bkg" inputmode="decimal" value="'+(b.kg || '')+'"></div><div class="field grow"><label class="label" for="bcm">Altura (cm)</label><input class="input num" id="bcm" inputmode="numeric" value="'+(b.cm || '')+'"></div><div class="field grow"><label class="label" for="bage">Edad</label><input class="input num" id="bage" inputmode="numeric" value="'+(b.age || '')+'"></div></div>'
    +'<div class="field"><span class="label">Sexo</span><div class="seg"><button data-act="bsex:m" aria-pressed="'+(b.sex === 'm')+'">Hombre</button><button data-act="bsex:f" aria-pressed="'+(b.sex === 'f')+'">Mujer</button></div></div>'
    +'<button class="btn" data-act="bodysave">Guardar</button></div>';
}
function hrCard(){
  const hz = hrZones();
  let h = '<div class="card"><h3>Pulsómetro</h3><p class="small muted">Banda de pecho o pulsera que emita el pulso por Bluetooth (Polar, Garmin HRM, Wahoo, Coospo…). Los relojes Garmin pueden emitirlo activando «Emitir frecuencia cardiaca».</p>';
  h += '<div class="row"><div class="grow"><b>'+(S.hr.name ? esc(S.hr.name) : 'Ninguno')+'</b><br><span class="small muted" id="hrst">'+(S.hr.address ? 'Se conecta solo al empezar cada carrera' : 'Sin aparato')+'</span></div>'+(S.hr.address ? '<button class="btn sm ghost" data-act="hrforget">Olvidar</button>' : '')+'<button class="btn sm" data-act="hrscan">Buscar</button></div>';
  h += '<div class="row"><div class="field grow"><label class="label" for="hrmax">Pulso máximo</label><input class="input num" id="hrmax" inputmode="numeric" placeholder="ej. 190" value="'+(S.hr.max || '')+'"></div><div class="field grow"><label class="label" for="hrrest">En reposo</label><input class="input num" id="hrrest" inputmode="numeric" placeholder="ej. 55" value="'+(S.hr.rest || '')+'"></div></div><button class="btn" data-act="hrsave">Guardar pulso</button>';
  if (hz) h += '<table class="tbl"><tr><th>Zona</th><th class="r">Pulso</th></tr>'+hz.map((z, i) => '<tr><td>Z'+(i+1)+' · '+['Recuperación', 'Fondo', 'Tempo', 'Umbral', 'Máximo'][i]+'</td><td class="r">'+z[0]+' – '+z[1]+'</td></tr>').join('')+'</table>';
  else h += '<p class="small muted">Si no sabes tu máximo, una estimación es 208 − 0,7 × edad.</p>';
  return h+'</div>';
}
function sosCard(){
  return '<div class="card"><h3>SOS</h3><p class="small muted">Con un contacto guardado aparece un botón SOS en la pantalla de carrera: le manda un SMS con tu ubicación o le llama.</p>'
    +'<div class="row"><input class="input grow" id="sosname" placeholder="Nombre" value="'+esc(S.sos.name)+'"><input class="input grow num" id="sosphone" inputmode="tel" placeholder="Teléfono" value="'+esc(S.sos.phone)+'"></div>'
    +'<label class="switch"><input type="checkbox" id="sosdirect"'+(S.sos.direct ? ' checked' : '')+'><span class="grow"><b>Enviar el SMS directamente</b><br><span class="small muted">Sin tener que pulsar enviar en Mensajes (pide permiso de SMS)</span></span></label><button class="btn" data-act="sossave">Guardar contacto</button></div>';
}
function shoeKm(sh){ return (sh.startKm || 0)*1000+RUNS.filter(r => r.shoe === sh.id).reduce((a, r) => a+r.dist, 0); }
function shoeWarnings(){
  return S.shoes.filter(x => !x.retired).map(x => { const k = shoeKm(x)/1000, lim = x.limit || 700; return k >= lim ? 'Tus '+x.name+' llevan '+Math.round(k)+' km: han pasado su límite de '+lim+'. Toca cambiarlas.' : k >= lim*0.9 ? 'Tus '+x.name+' llevan '+Math.round(k)+' de '+lim+' km: ve pensando en unas nuevas.' : ''; }).filter(Boolean);
}
function shoesCard(){
  let h = '<div class="card"><h3>Zapatillas</h3><p class="small muted">Cada carrera suma a las predeterminadas. Te aviso cuando se acerquen a su límite (unos 600-800 km).</p>';
  S.shoes.forEach(x => {
    const k = shoeKm(x)/1000, lim = x.limit || 700, def = S.shoeDefault === x.id;
    h += '<div class="stack" style="gap:6px;opacity:'+(x.retired ? .5 : 1)+'"><div class="row"><b class="grow">'+esc(x.name)+(def ? ' <span class="badge">Predeterminadas</span>' : '')+(x.retired ? ' <span class="badge grey">Retiradas</span>' : '')+'</b><span class="num small">'+Math.round(k)+' / '+lim+' km</span></div><div class="bar"><i style="width:'+Math.min(100, Math.round(k/lim*100))+'%;background:'+(k >= lim ? 'var(--danger)' : k >= lim*0.9 ? 'var(--fast)' : 'var(--accent)')+'"></i></div>'
      +(x.retired ? '' : '<div class="row">'+(def ? '' : '<button class="btn sm" data-act="shoedef:'+x.id+'">Usar por defecto</button>')+'<button class="btn sm ghost" data-act="shoeret:'+x.id+'">Retirar</button></div>')+'</div>';
  });
  h += '<div class="row"><input class="input grow" id="shname" placeholder="Nombre (ej. Pegasus 41)"><input class="input num" id="shlim" style="width:90px" inputmode="numeric" placeholder="700"></div><div class="row"><input class="input num grow" id="shstart" inputmode="numeric" placeholder="Km que ya tienen (opcional)"><button class="btn" data-act="shoeadd">Añadir</button></div>';
  return h+'</div>';
}

/* ====== Hojas: plan, sesión, carrera libre, creador ====== */
function openPlan(id){
  const p = planById(id), c = curPlan(), active = c && c.p.id === id, st = active ? c.st : null, nx = st ? nextSess(p, st) : null;
  let h = '<div class="row"><span class="kick grow">'+esc(p.level)+' · '+p.days+' días por semana</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>'+esc(p.name)+'</h2><p class="sub">'+esc(p.desc)+'</p>';
  h += active ? '<button class="btn danger" data-act="planoff">Dejar este plan</button>' : '<button class="btn primary big" data-act="planon:'+id+'">Empezar este plan</button>';
  if (active && (S.plan.cycle || 0)) h += '<p class="small muted">Vas por el ciclo '+(S.plan.cycle+1)+'.</p>';
  p.weeks.forEach((wk, w) => {
    h += '<h3>Semana '+(w+1)+'</h3><div class="list">';
    wk.forEach((s, k) => {
      const done = st && st.done[w+'-'+k], isNext = nx && nx.w === w && nx.s === k;
      h += sessItem(s, '<span class="tick'+(done ? ' on' : isNext ? ' next' : '')+'">'+(done ? '✓' : k+1)+'</span>', 'sess:'+id+':'+w+':'+k, isNext ? 'on' : '');
    });
    h += '</div>';
  });
  sheet(h);
}
let PENDING = null;   // sesión elegida
function openSess(sess, ref){
  PENDING = {sess, ref};
  const ph = compile(sess), e = estimate(sess);
  const c = curPlan(), planOn = ref && ref.plan && c && c.p.id === ref.plan, done = planOn && c.st.done[ref.w+'-'+ref.s];
  let h = '<div class="row"><span class="kick grow">'+(ref && ref.asc ? 'Ascenso · nivel '+S.asc.level : ref ? esc(planById(ref.plan).name)+' · semana '+(ref.w+1) : 'Entreno')+'</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>'+esc(sess.name)+'</h2><p class="sub">'+esc(sess.desc)+'</p><p class="small muted">≈ '+Math.round(e.sec/60)+' min · '+fmtKm(e.m, 1)+' km</p>';
  h += '<ul class="blocks">'+ph.map(p => { const l = phaseLine(p); return '<li class="'+l.cls+'"><b class="num">'+l.amt+'</b><span>'+l.txt+'</span></li>'; }).join('')+'</ul>';
  if (!pace5k() && ph.some(p => p.z)) h += '<p class="small muted">Sin tu marca de 5K la voz no puede marcarte los ritmos. Ponla en Ajustes.</p>';
  h += '<button class="btn primary big" data-act="start">Empezar</button>';
  if (ref && ref.plan && !planOn) h += '<p class="small muted">Este plan no está activo: la sesión no se marcará como hecha.</p>';
  if (planOn) h += '<button class="btn" data-act="toggledone">'+(done ? 'Desmarcar como hecha' : 'Marcar como hecha sin correr')+'</button>';
  if (ref == null && sess.custom != null) h += '<button class="btn danger" data-act="delcustom:'+sess.custom+'">Borrar este entreno</button>';
  sheet(h);
}
let FREE = {mode:'none', z:'facil', pace:'', hz:1, ghost:''};
function openFree(){
  const P = pace5k();
  let h = '<div class="row"><span class="kick grow">Carrera libre</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>Sal a correr</h2><p class="sub">Sin fases. La voz te dice cada kilómetro y, si quieres, te avisa de tu ritmo.</p>';
  h += '<div class="field"><span class="label">Ritmo objetivo</span><div class="seg"><button data-act="fm:none" aria-pressed="'+(FREE.mode === 'none')+'">Ninguno</button><button data-act="fm:zone" aria-pressed="'+(FREE.mode === 'zone')+'">Zona</button><button data-act="fm:pace" aria-pressed="'+(FREE.mode === 'pace')+'">Ritmo</button><button data-act="fm:hr" aria-pressed="'+(FREE.mode === 'hr')+'">Pulso</button></div></div>';
  if (FREE.mode === 'hr'){
    const hz = hrZones();
    if (!hz) h += '<p class="small muted">Pon tu pulso máximo en Ajustes (y conecta una banda) para usar zonas de pulso.</p>';
    else h += '<div class="chips">'+hz.map((z, i) => '<button class="chip" data-act="fhz:'+i+'" aria-pressed="'+(FREE.hz === i)+'">Z'+(i+1)+' '+z[0]+'-'+z[1]+'</button>').join('')+'</div>'+(S.hr.address ? '' : '<p class="small muted">Sin banda conectada no hay pulso: conéctala en Ajustes.</p>');
  }
  if (FREE.mode === 'zone'){
    if (!P) h += '<p class="small muted">Pon tu marca de 5K en Ajustes para usar zonas.</p>';
    else h += '<div class="chips">'+Object.keys(ZONAS).map(z => { const zp = zonePaces(z, P); return '<button class="chip" data-act="fz:'+z+'" aria-pressed="'+(FREE.z === z)+'">'+ZONAS[z].name+' '+fmtPace(zp[0])+'</button>'; }).join('')+'</div>';
  }
  if (FREE.mode === 'pace') h += '<div class="field"><label class="label" for="fpace">Ritmo por km (escribe 530 para 5:30)</label><input class="input num" id="fpace" data-time inputmode="numeric" placeholder="5:30" value="'+esc(FREE.pace)+'"></div>';
  const past = RUNS.filter(r => r.track && r.track.length > 20).slice(0, 25);
  if (past.length) h += '<div class="field"><label class="label" for="fghost">Correr contra un fantasma</label><select class="input" id="fghost"><option value="">Nadie</option>'+past.map(r => '<option value="'+esc(r.id)+'"'+(FREE.ghost === r.id ? ' selected' : '')+'>'+esc(fmtDate(r.start, {day:'numeric', month:'short'})+' · '+r.name+' · '+fmtKm(r.dist, 1)+' km a '+fmtPace(paceOf(r.moving, r.dist)))+'</option>').join('')+'</select><p class="small muted">La voz te dice en cada km cuántos metros le sacas o te saca. Mejor en la misma ruta.</p></div>';
  h += '<button class="btn primary big" data-act="freego">Empezar</button>';
  sheet(h);
}
function freeSession(){
  const ph = {kind:'run', label:'Carrera libre', t:0, d:0};
  if (FREE.mode === 'zone' && pace5k()) ph.z = FREE.z;
  if (FREE.mode === 'pace'){ const v = parseTime($('#fpace') ? $('#fpace').value : FREE.pace); if (v > 120 && v < 1200){ ph.pf = v-5; ph.ps = v+5; } }
  if (FREE.mode === 'hr'){ const hz = hrZones(); if (hz && hz[FREE.hz]){ ph.hl = hz[FREE.hz][0]; ph.hh = hz[FREE.hz][1]; ph.label = 'Carrera en Z'+(FREE.hz+1); } }
  FREE.ghost = $('#fghost') ? $('#fghost').value : '';
  const g = FREE.ghost ? RUNS.find(r => r.id === FREE.ghost) : null;
  return {name:g ? 'Contra el fantasma' : 'Carrera libre', desc:'', phases:(ph.z || ph.pf || ph.hl) ? [ph] : [], ghostOf:g ? g.id : null};
}
let B = {name:'', warm:10, n:6, wtype:'d', wval:'400', z:'r5k', rest:'90', rwalk:false, cool:5};
function openBuilder(){
  const zones = '<option value="">Sin objetivo</option>'+Object.keys(ZONAS).map(z => '<option value="'+z+'"'+(B.z === z ? ' selected' : '')+'>'+ZONAS[z].name+'</option>').join('');
  const opt = (arr, v) => arr.map(x => '<option value="'+x+'"'+(+v === x ? ' selected' : '')+'>'+(x ? x+' min' : 'No')+'</option>').join('');
  sheet('<div class="row"><span class="kick grow">Crear entreno</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>Series a tu medida</h2>'
    +'<div class="field"><label class="label" for="bname">Nombre</label><input class="input" id="bname" placeholder="Mis series" value="'+esc(B.name)+'"></div>'
    +'<div class="field"><label class="label" for="bwarm">Calentamiento</label><select class="input" id="bwarm">'+opt([0, 5, 10, 15, 20], B.warm)+'</select></div>'
    +'<div class="field"><label class="label" for="bn">Repeticiones</label><input class="input num" id="bn" type="number" min="1" max="30" value="'+B.n+'"></div>'
    +'<div class="field"><span class="label">Cada repetición por</span><div class="seg"><button data-act="bw:d" aria-pressed="'+(B.wtype === 'd')+'">Distancia</button><button data-act="bw:t" aria-pressed="'+(B.wtype === 't')+'">Tiempo</button></div></div>'
    +'<div class="field"><label class="label" for="bval">'+(B.wtype === 'd' ? 'Metros (ej. 400)' : 'Duración (ej. 1:30)')+'</label><input class="input num" id="bval" '+(B.wtype === 't' ? 'data-time ' : '')+'inputmode="numeric" value="'+esc(B.wval)+'"></div>'
    +'<div class="field"><label class="label" for="bz">Ritmo</label><select class="input" id="bz">'+zones+'</select></div>'
    +'<div class="field"><label class="label" for="brest">Recuperación en segundos</label><input class="input num" id="brest" type="number" min="10" max="600" value="'+esc(B.rest)+'"></div>'
    +'<label class="switch"><input type="checkbox" id="brwalk"'+(B.rwalk ? ' checked' : '')+'><span>Recuperar andando</span></label>'
    +'<div class="field"><label class="label" for="bcool">Vuelta a la calma</label><select class="input" id="bcool">'+opt([0, 5, 10], B.cool)+'</select></div>'
    +'<div class="btns"><button class="btn" data-act="bsave">Guardar</button><button class="btn primary" data-act="bgo">Empezar</button></div>');
}
function readBuilder(){
  B = {name:$('#bname').value.trim(), warm:+$('#bwarm').value, n:Math.max(1, Math.min(30, +$('#bn').value || 1)), wtype:B.wtype, wval:$('#bval').value.trim(), z:$('#bz').value, rest:$('#brest').value, rwalk:$('#brwalk').checked, cool:+$('#bcool').value};
  const w = B.wtype === 'd' ? {d:Math.max(50, Math.min(20000, parseInt(B.wval, 10) || 400))} : {t:Math.max(10, parseTime(B.wval.includes(':') ? B.wval : '0:'+B.wval) || 60)};
  const r = Math.max(10, Math.min(600, parseInt(B.rest, 10) || 60));
  const parts = [];
  if (B.warm) parts.push(D.P.warm(B.warm));
  parts.push(D.P.reps(B.n, w, B.z || null, B.rwalk ? {walk:r} : r));
  if (B.cool) parts.push(D.P.cool(B.cool));
  const s = D.S.apply(null, [B.name || (B.n+' × '+(w.d ? D.fd(w.d) : D.fs(w.t)))].concat(parts));
  return s;
}

/* ====== Empezar una carrera ====== */
function waitChoice(html){ return new Promise(res => { sheet(html); WAIT = res; }); }
let WAIT = null;
async function ensureReady(){
  if (!NATIVE) return true;
  let st = await T.checkPermissions();
  if (st.location !== 'granted') st = await T.requestPermissions({permissions:['location', 'notifications']});
  else if (st.notifications !== 'granted' && st.notifications !== 'denied'){ try { await T.requestPermissions({permissions:['notifications']}); } catch(e){} }
  if (st.location !== 'granted'){
    sheet('<h2>Falta el permiso de ubicación</h2><p class="sub">Sin él Tempo no puede medir la distancia. Actívalo en Ajustes de Android → Aplicaciones → Tempo → Permisos → Ubicación → «Permitir solo mientras se usa la app» con «Ubicación precisa».</p><button class="btn primary" data-act="close">Entendido</button>');
    return false;
  }
  try { const a = await T.checkPermissions(); if (a.activity && a.activity !== 'granted' && a.activity !== 'denied' && !S.actAsked){ S.actAsked = true; save(); await T.requestPermissions({permissions:['activity']}); } } catch(e){}
  const g = await T.gpsEnabled();
  if (!g.on){
    const r = await waitChoice('<h2>El GPS está apagado</h2><p class="sub">Enciende la ubicación del móvil para medir la carrera.</p><button class="btn primary" data-choice="gps">Abrir ajustes de ubicación</button><button class="btn" data-choice="no">Cancelar</button>');
    if (r === 'gps') nsafe(T.openLocationSettings());
    return false;
  }
  if (!S.battAsked){
    S.battAsked = true; save();
    const b = await T.battery();
    if (!b.free){
      const r = await waitChoice('<h2>Que no se corte la carrera</h2><p class="sub">Algunos móviles cierran las apps en segundo plano para ahorrar batería y la carrera se cortaría con la pantalla apagada. Permite que Tempo funcione sin restricciones (solo se pregunta una vez; también está en Ajustes).</p><button class="btn primary" data-choice="yes">Permitir</button><button class="btn" data-choice="no">Ahora no</button>');
      if (r === 'yes'){ nsafe(T.askBattery()); return false; }
    }
  }
  return true;
}
async function startSession(sess, ref){
  closeSheet();
  if (!(await ensureReady())) return;
  const phases = compile(sess);
  const meta = {name:sess.name, ref:ref || null, phases:phases.map(p => ({label:p.label, kind:p.kind, t:p.t, d:p.d, pf:p.pf, ps:p.ps, test:p.test, hl:p.hl || 0, hh:p.hh || 0})), ghostOf:sess.ghostOf || null};
  if (S.hr.address) nsafe(T.hrConnect({address:S.hr.address}));
  const w = {meta, phases:phases.map(p => ({label:p.label, kind:p.kind, t:p.t, d:p.d, pf:p.pf, ps:p.ps, say:p.say, hl:p.hl || 0, hh:p.hh || 0})), voice:S.voice};
  const hz = hrZones(); if (hz) w.hrZ = hz.slice(1, 5).map(z => z[0]);
  if (sess.ghostOf){ const g = ghostOf(sess.ghostOf); if (g){ w.ghostT = g.t; w.ghostD = g.d; } }
  try {
    await T.prepare({workout:w});
  } catch(e){
    sheet('<h2>No se pudo empezar</h2><p class="sub">'+esc(e && e.message || e)+'</p><button class="btn" data-act="close">Cerrar</button>');
    return;
  }
  openRun();
}

/* ====== Pantalla de carrera ====== */
let POLL = null, RS = null, RUNMODE = '', OPENED = 0;
const LIVE = {n:0, pts:[], map:null, lines:{}, me:null, on:false, follow:true};
function openRun(){
  $('#run').hidden = false; RUNMODE = ''; OPENED = Date.now();
  if (LIVE.map){ LIVE.map.remove(); } Object.assign(LIVE, {n:0, pts:[], map:null, lines:{}, me:null, on:false, follow:true});
  if (S.awake) nsafe(T.keepAwake({on:true}));
  clearInterval(POLL); POLL = setInterval(poll, 1000); poll();
}
function closeRun(){ if (LIVE.map){ LIVE.map.remove(); LIVE.map = null; } clearInterval(POLL); POLL = null; $('#run').hidden = true; $('#run').innerHTML = ''; RUNMODE = ''; nsafe(T.keepAwake({on:false})); }
async function poll(){
  let s; try { s = await T.state({from:LIVE.n}); } catch(e){ return; }
  if (!s || !s.running){
    if (!$('#run').hidden && (RUNMODE || Date.now()-OPENED > 6000)){ closeRun(); if (!RUNMODE) toast('No se pudo arrancar el GPS'); }
    return;
  }
  if (s.pts && s.pts.length){ s.pts.forEach(p => LIVE.pts.push(p)); LIVE.n = s.ptsTotal || LIVE.n+s.pts.length; }
  RS = s; drawRun(s);
}
function gpsInfo(s){
  const ok = s.acc > 0 && s.acc <= 20 && s.fixAge >= 0 && s.fixAge < 5000, mid = s.acc > 0 && s.acc <= 40 && s.fixAge >= 0 && s.fixAge < 10000;
  return {ok, html:'<i class="'+(ok ? 'ok' : mid ? 'mid' : '')+'"></i>'+(s.acc > 0 && s.fixAge >= 0 && s.fixAge < 10000 ? 'GPS ±'+s.acc+' m' : 'Buscando GPS')};
}
function drawRun(s){
  const R = $('#run'), g = gpsInfo(s);
  if (!s.started){
    if (RUNMODE !== 'wait'){
      RUNMODE = 'wait'; R.className = '';
      R.innerHTML = '<div class="ph"><span class="n grow">'+esc(s.meta && s.meta.name || 'Carrera')+'</span><span class="gps" id="rgps"></span></div>'
        +'<div class="wait"><div class="big" id="wtitle"></div><p class="sub" id="wsub"></p><button class="btn primary big" data-act="go">¡Vamos!</button></div>'
        +'<div class="ctl"><button class="btn" data-act="runcancel" style="grid-column:span 2">Cancelar</button></div>';
    }
    $('#rgps').innerHTML = g.html;
    $('#wtitle').textContent = g.ok ? 'GPS listo' : 'Buscando GPS…';
    $('#wsub').textContent = g.ok ? 'Pulsa cuando empieces a correr. Puedes apagar la pantalla: la voz te guía.' : 'Sal a la calle, a cielo abierto. Puedes empezar ya, pero los primeros metros pueden ser imprecisos.';
    return;
  }
  if (RUNMODE !== 'run'){
    RUNMODE = 'run';
    R.innerHTML = '<div class="ph"><span class="n grow" id="rn"></span><span class="gps" id="rgps"></span><button class="btn sm" data-act="livemap" id="rmapb">Mapa</button>'+(S.sos.phone ? '<button class="btn sm danger" data-act="sos">SOS</button>' : '')+'</div><div class="phname" id="rname"></div>'
      +'<div class="left" id="rleft"></div><div class="pbar"><i id="rbar"></i></div><div id="rmap" class="rmap" hidden></div>'
      +'<div class="target" id="rtarget"></div>'
      +'<div class="grid"><div class="cell"><b id="rtime"></b><span>Tiempo</span></div><div class="cell"><b id="rdist"></b><span>Km</span></div><div class="cell"><b id="rpace"></b><span>Ritmo actual</span></div><div class="cell"><b id="ravg"></b><span>Ritmo medio</span></div>'
      +'<div class="cell" id="chr" hidden><b id="rhr"></b><span id="rhrl">Pulso</span></div><div class="cell" id="ccad" hidden><b id="rcad"></b><span>Cadencia</span></div><div class="cell" id="cghost" hidden><b id="rghost"></b><span>Fantasma</span></div></div>'
      +'<div class="music"><button class="btn sm" data-act="media:prev" aria-label="Canción anterior">⏮</button><button class="btn sm" data-act="media:play" aria-label="Reproducir o pausar">⏯</button><button class="btn sm" data-act="media:next" aria-label="Canción siguiente">⏭</button></div>'
      +'<p class="next" id="rlap"></p><p class="next" id="rnext"></p>'
      +'<div class="ctl"><button class="btn primary big" id="rpause" data-act="pause"></button><button class="btn big" data-act="lap">Vuelta</button><button class="btn big" id="rskip" data-act="skip">Siguiente</button><button class="btn danger big" id="rend" data-act="end">Terminar</button></div>';
  }
  const meta = s.meta || {}, phases = meta.phases || [], free = !phases.length || (phases.length === 1 && !phases[0].t && !phases[0].d);
  R.className = 'k-'+(s.done ? 'run' : s.phaseKind)+(s.paused || s.auto ? ' paused' : '');
  $('#rgps').innerHTML = g.html;
  $('#rn').textContent = free ? (meta.name || 'Carrera libre') : s.done ? 'Entreno completado' : 'Fase '+(s.phaseIdx+1)+' de '+s.phaseCount;
  $('#rname').textContent = s.paused ? 'En pausa' : s.auto ? 'Pausa automática' : s.done ? 'Sigue a tu aire' : s.phaseLabel;
  const laps = s.laps || [];
  if (laps.length){ const l = laps[laps.length-1], ld = s.dist-l[1], lm = s.moving-l[0]; $('#rlap').textContent = 'Vuelta '+(laps.length+1)+' · '+(ld >= 1000 ? fmtKm(ld)+' km' : Math.round(ld)+' m')+' · '+fmtDur(lm)+' · '+fmtPace(paceOf(lm, ld))+' /km'; }
  else $('#rlap').textContent = '';
  let left, lab, frac = 0;
  if (!s.done && s.phaseT){ const r = s.phaseT*1000-s.phaseMs; left = fmtDur(r); lab = 'quedan'; frac = s.phaseMs/(s.phaseT*1000); }
  else if (!s.done && s.phaseD){ const r = Math.max(0, s.phaseD-s.phaseDist); left = r >= 1000 ? fmtKm(r) : Math.round(r)+''; lab = r >= 1000 ? 'km por delante' : 'metros por delante'; frac = s.phaseDist/s.phaseD; }
  else { left = fmtKm(s.dist); lab = 'kilómetros'; frac = 0; }
  $('#rleft').innerHTML = esc(left)+'<small>'+lab+'</small>';
  $('#rbar').style.width = Math.min(100, Math.round(frac*100))+'%';
  $('#rbar').parentNode.style.visibility = frac ? 'visible' : 'hidden';
  $('#rtime').textContent = fmtDur(s.moving);
  const hz = hrZones(), zi = s.hr > 0 && hz ? hz.reduce((a, z, i) => s.hr >= z[0] ? i : a, 0) : -1;
  $('#chr').hidden = !(s.hr > 0 || S.hr.address); $('#rhr').textContent = s.hr > 0 ? s.hr : '–'; $('#rhrl').textContent = s.hr > 0 && zi >= 0 ? 'Pulso · Z'+(zi+1) : (S.hr.address && !s.hr ? 'Pulso (conectando)' : 'Pulso');
  $('#ccad').hidden = !(s.cad > 0); $('#rcad').textContent = s.cad || '–';
  $('#cghost').hidden = s.ghost == null; if (s.ghost != null) $('#rghost').textContent = (s.ghost >= 0 ? '+' : '−')+Math.abs(s.ghost)+' m';
  drawLive(s);
  $('#rdist').textContent = fmtKm(s.dist);
  $('#rpace').textContent = fmtPace(s.pace);
  $('#ravg').textContent = fmtPace(paceOf(s.moving, s.dist));
  const t = $('#rtarget'), tol = S.voice.tol || 5;
  if (s.pf && !s.done){
    const st = !s.pace ? 'none' : s.pace < s.pf-tol ? 'fast' : s.pace > s.ps+tol ? 'slow' : 'in';
    t.className = 'target '+st;
    t.textContent = (st === 'fast' ? 'Vas rápido · ' : st === 'slow' ? 'Vas lento · ' : st === 'in' ? 'En ritmo · ' : 'Objetivo ')+fmtPace(s.pf)+'–'+fmtPace(s.ps)+' /km';
    t.hidden = false;
  } else t.hidden = true;
  const n = phases[s.phaseIdx+1];
  $('#rnext').textContent = s.done || !n ? '' : 'Después: '+n.label+' · '+(n.t ? D.fs(n.t) : n.d ? D.fd(n.d) : '');
  $('#rpause').textContent = s.paused ? 'Seguir' : 'Pausa';
  $('#rpause').className = 'btn big '+(s.paused ? 'primary' : '');
  $('#rskip').hidden = free || s.done;
  $('#rend').style.gridColumn = (free || s.done) ? 'span 2' : '';
}
async function finishRun(discard){
  closeSheet();
  const meta = (RS && RS.meta) || {};
  let r; try { r = await T.stop({discard}); } catch(e){ r = {}; }
  closeRun();
  if (discard){ toast('Carrera descartada'); return; }
  if (!r || !r.start){ toast('La carrera no llegó a empezar'); return; }
  const run = await saveNewRun(buildRun(r, meta));
  nsafe(T.clearSaved());
  openDetail(run.id);
  openRpe(run, true);
}
/* Guarda una carrera nueva: récords, logros y plan */
async function saveNewRun(run){
  const recBefore = records(RUNS), badBefore = badges(RUNS, S);
  run.best = bestEfforts(run);
  run.newRecords = DIST_REC.filter(d => run.best[d.m] && (!recBefore[d.m] || run.best[d.m] < recBefore[d.m].ms) && RUNS.length).map(d => d.name);
  await DB.put(run);
  if (run.ref && run.ref.asc && S.asc && S.asc.id === run.ref.asc && S.asc.week === run.ref.wk){ S.asc.done[run.ref.k] = run.id; save(); }
  else if (run.ref && run.ref.plan) markPlan(run.ref, run.id);
  await loadRuns();
  const got = badges(RUNS, S).filter(b => !badBefore.includes(b)).map(b => BADGES.find(x => x.id === b).name);
  const msgs = [];
  if (run.newRecords.length) msgs.push('¡Récord en '+run.newRecords.join(', ')+'!');
  if (got.length && RUNS.length > 1) msgs.push('Logro: '+got.join(', '));
  if (msgs.length) toast(msgs.join(' · '));
  render();
  if (S.strava.auto && S.strava.refresh && NATIVE) stravaUpload(run).then(x => { if (x !== 'pending') toast(x === 'dup' ? 'Ya estaba en Strava' : 'Subida a Strava'); }).catch(e => toast('Strava: '+(e.message || e)));
  if (S.health.auto && NATIVE) T.healthWrite({run:healthJson(run)}).then(() => { run.health = true; DB.put(run); }).catch(() => {});
  return run;
}
function buildRun(r, meta){
  meta = r.meta || meta || {};
  return {id:'r'+r.start, start:r.start, name:meta.name || 'Carrera', ref:meta.ref || null, phases:meta.phases || [], dist:r.dist || 0, moving:r.moving || 0, elapsed:r.elapsed || 0,
    climb:Math.round(r.climb || 0), splits:r.splits || [], splitM:S.voice.split || 1000, laps:r.laps || [], results:r.results || [], track:r.track || [],
    shoe:(S.shoes.find(x => x.id === S.shoeDefault && !x.retired) || {}).id || null,
    descent:Math.round(r.descent || 0), baro:!!r.baro, hrAvg:r.hrAvg || 0, hrMax:r.hrMax || 0, zones:r.zones || null, hrSamples:r.hrSamples || [], cadAvg:r.cadAvg || 0, ghostOf:meta.ghostOf || null};
}
/* Sensaciones al terminar: esfuerzo percibido (RPE) y molestias */
let RPE = null;
function openRpe(run, fresh){
  RPE = {id:run.id, rpe:run.rpe || 0, pain:(run.pain || []).slice(), note:run.painNote || '', fresh:!!fresh};
  drawRpe();
}
const RPE_TXT = ['', 'Muy fácil', 'Fácil', 'Cómodo', 'Moderado', 'Algo duro', 'Duro', 'Muy duro', 'Muy, muy duro', 'Casi al máximo', 'Al máximo'];
function drawRpe(){
  const fresh = RPE.fresh;
  sheet('<span class="kick">'+(fresh ? '¡Carrera guardada!' : 'Sensaciones')+'</span><h2>¿Cómo te has sentido?</h2><p class="small muted">Esfuerzo de 1 (muy fácil) a 10 (al máximo). Sirve para calcular tu carga y ajustar el plan.</p>'
    +'<div class="rpe">'+[1,2,3,4,5,6,7,8,9,10].map(n => '<button class="chip" data-act="rpe:'+n+'" aria-pressed="'+(RPE.rpe === n)+'">'+n+'</button>').join('')+'</div>'
    +'<p class="sub" style="min-height:1.4em">'+(RPE.rpe ? RPE.rpe+' · '+RPE_TXT[RPE.rpe] : '')+'</p>'
    +'<h3>¿Alguna molestia?</h3><div class="chips">'+PAIN_ZONES.map(z => '<button class="chip" data-act="pain:'+z+'" aria-pressed="'+RPE.pain.includes(z)+'">'+z+'</button>').join('')+'</div>'
    +(RPE.pain.length ? '<input class="input" id="painnote" placeholder="Nota (opcional): lado, cuándo empezó…" value="'+esc(RPE.note)+'">' : '')
    +'<div class="btns"><button class="btn" data-act="rpeskip">'+(fresh ? 'Ahora no' : 'Cancelar')+'</button><button class="btn primary" data-act="rpesave">Guardar</button></div>');
}

/* ====== Detalle de una carrera ====== */
let MAP = null, DETAIL = null;
function openDetail(id){
  const r = RUNS.find(x => x.id === id); if (!r) return;
  DETAIL = r;
  const el = $('#detail');
  el.className = 'full'; el.hidden = false;
  let h = '<div class="head"><button class="btn ghost sm" data-act="dclose">← Volver</button><span class="grow"></span><button class="btn ghost sm" data-act="report">Reporte</button><button class="btn ghost sm" data-act="gpx">GPX</button><button class="btn ghost sm" data-act="fit">FIT</button><button class="btn ghost sm" data-act="drename">Nombre</button></div><div class="body">';
  h += '<div class="top"><span class="kick">'+fmtDate(r.start, {weekday:'long', day:'numeric', month:'long'})+' · '+new Date(r.start).toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})+'</span><h1>'+esc(r.name)+'</h1></div>';
  if (r.track.length > 1) h += '<div class="map" id="map"></div>';
  h += '<div class="stats"><div class="stat"><b>'+fmtKm(r.dist)+'</b><span>km</span></div><div class="stat"><b>'+fmtDur(r.moving)+'</b><span>tiempo</span></div><div class="stat"><b>'+fmtPace(paceOf(r.moving, r.dist))+'</b><span>ritmo /km</span></div></div>';
  const up = r.dem ? r.dem.gain : (r.climb || 0), down = r.dem ? r.dem.loss : (r.descent || 0);
  h += '<div class="stats"><div class="stat"><b>'+fmtDur(r.elapsed || r.moving)+'</b><span>total con pausas</span></div><div class="stat"><b>+'+up+'</b><span>m subida</span></div><div class="stat"><b>−'+down+'</b><span>m bajada</span></div></div>';
  h += '<p class="small muted" id="elevsrc">Desnivel '+(r.dem ? 'corregido con un mapa de relieve' : r.baro ? 'medido con el barómetro del móvil' : 'estimado con la altitud del GPS (poco fiable)')+'.'+(r.dem ? '' : ' Con conexión se corrige con un mapa de relieve.')+'</p>';
  const kc = calories(r, S.body);
  if (kc) h += '<div class="stats"><div class="stat"><b>'+kc.total+'</b><span>kcal totales</span></div><div class="stat"><b>'+kc.net+'</b><span>kcal netas</span></div><div class="stat"><b>'+kc.perKm+'</b><span>kcal / km</span></div></div><p class="small muted">Totales: lo que gastaste en este rato. Netas: solo lo que gastaste por correr (sin lo que gastarías en reposo). Calculado con tu peso'+(kc.full ? ', altura, edad y sexo' : '')+', tu velocidad y la pendiente de cada tramo (ecuaciones del ACSM).'+(kc.full ? '' : ' Completa altura, edad y sexo en Ajustes para afinar las totales.')+'</p>';
  else h += '<p class="small muted">Pon tu peso en Ajustes → Tu cuerpo para ver las calorías de cada carrera.</p>';
  if (r.hrAvg || r.cadAvg || r.weather){
    h += '<div class="stats">'+(r.hrAvg ? '<div class="stat"><b>'+r.hrAvg+'</b><span>pulso medio</span></div><div class="stat"><b>'+r.hrMax+'</b><span>pulso máx.</span></div>' : '')+(r.cadAvg ? '<div class="stat"><b>'+r.cadAvg+'</b><span>pasos/min</span></div>' : '')+(r.weather ? '<div class="stat"><b>'+Math.round(r.weather.t)+'°</b><span>temperatura</span></div>' : '')+'</div>';
  }
  if (r.cadAvg) h += '<p class="small muted">Cadencia '+r.cadAvg+' pasos/min. '+(r.cadAvg < 160 ? 'Es baja: pasos algo más cortos y rápidos (subiendo un 5 %) suelen reducir el impacto en rodillas.' : r.cadAvg > 190 ? 'Muy alta: normal en series rápidas.' : 'En un rango normal para correr (160-185).')+'</p>';
  if (r.zones && r.zones.some(z => z > 0)){
    const tot = r.zones.reduce((a, b) => a+b, 0), hz = hrZones();
    h += '<div class="card"><h3>Zonas de pulso</h3>'+r.zones.map((z, i) => '<div class="row small"><span style="width:28px">Z'+(i+1)+'</span><div class="bar grow"><i style="width:'+Math.round(z/tot*100)+'%;background:'+['#6EC4FF', '#7FD9A0', '#C6F432', '#FFB547', '#FF7A66'][i]+'"></i></div><span class="num" style="width:76px;text-align:right">'+fmtDur(z)+'</span></div>').join('')+(hz ? '<p class="small muted">Z2 desde '+hz[1][0]+', Z3 desde '+hz[2][0]+', Z4 desde '+hz[3][0]+', Z5 desde '+hz[4][0]+' ppm.</p>' : '')+'</div>';
  }
  if (r.dem || r.weather){
    const eq = eqPace(r, paceOf(r.moving, r.dist), 0, r.dist);
    h += '<div class="card"><h3>Ritmo equivalente</h3><p class="small">Tu '+fmtPace(paceOf(r.moving, r.dist))+' /km equivale a <b>'+fmtPace(eq)+' /km</b> en llano'+(r.weather ? ' y a 15 °C' : '')+'.</p><p class="small muted">'+(r.weather ? 'Hacía '+Math.round(r.weather.t)+' °C (punto de rocío '+Math.round(r.weather.td)+' °C)'+(heatPct(r.weather.t, r.weather.td) > 0 ? ': el calor te frenó un '+(heatPct(r.weather.t, r.weather.td)*100).toFixed(1).replace('.', ',')+' %.' : ': sin efecto del calor.')+' ' : '')+(r.dem ? 'El desnivel se ajusta tramo a tramo (modelo de Minetti).' : '')+'</p></div>';
  }
  h += '<div class="row wrap">'+(NATIVE ? '<button class="btn sm" data-act="health">'+(r.health ? 'Enviado a Health Connect ✓' : 'Enviar a Health Connect')+'</button>' : '')+(NATIVE && S.strava.refresh ? '<button class="btn sm" data-act="stup">'+(r.strava ? 'En Strava ✓' : 'Subir a Strava')+'</button>' : '')+'</div>';
  if (r.newRecords && r.newRecords.length) h += '<div class="card accent"><h3>Récord personal</h3><p>'+esc(r.newRecords.join(', '))+'</p></div>';
  const shoe = S.shoes.find(x => x.id === r.shoe);
  h += '<div class="card"><div class="row"><div class="grow"><b>Sensaciones</b><br><span class="small muted">'+(r.rpe ? 'Esfuerzo '+r.rpe+' de 10 · '+RPE_TXT[r.rpe] : 'Sin anotar')+(r.pain && r.pain.length ? ' · molestias: '+esc(r.pain.join(', ').toLowerCase()) : '')+'</span>'+(r.painNote ? '<br><span class="small muted">'+esc(r.painNote)+'</span>' : '')+'</div><button class="btn sm" data-act="rpeedit">'+(r.rpe ? 'Cambiar' : 'Anotar')+'</button></div>'
    +'<div class="row"><div class="grow"><b>Zapatillas</b><br><span class="small muted">'+(shoe ? esc(shoe.name) : 'Ninguna')+'</span></div>'+(S.shoes.some(x => !x.retired) ? '<button class="btn sm" data-act="shoepick">Cambiar</button>' : '<button class="btn sm" data-act="tab:ajustes">Añadir</button>')+'</div></div>';
  const test = (r.phases || []).findIndex(p => p.test);
  if (test >= 0 && r.results[test] && r.results[test].dist >= r.phases[test].test*0.97){
    const res = r.results[test], tt = Math.round(res.ms/1000*r.phases[test].test/res.dist);
    h += '<div class="card accent"><h3>Test: '+fmtDur(tt*1000)+'</h3><p>¿Usas este tiempo como tu marca de '+(r.phases[test].test >= 10000 ? '10K' : '5K')+' para calcular los ritmos?</p><button class="btn primary" data-act="usetest:'+tt+':'+r.phases[test].test+'">Usar como mi marca</button></div>';
  }
  const pts = paceSeries(r);
  if (pts.length > 4) h += '<div class="card"><h3>Ritmo</h3><canvas class="chart" id="chart"></canvas><p class="small muted">Más arriba = más rápido.</p></div>';
  const alt = r.dem ? r.dem.d.map((d, i) => [d, r.dem.e[i]]) : altSeries(r);
  if (alt.length > 4) h += '<div class="card"><h3>Altimetría</h3><canvas class="chart" id="altc"></canvas><p class="small muted">'+(r.dem ? 'Mapa de relieve (Copernicus) a lo largo de tu ruta.' : r.baro ? 'Barómetro del móvil.' : 'Altitud del GPS, suavizada: orientativa.')+'</p></div>';
  if (r.laps && r.laps.length){
    const L = r.laps.concat([[r.moving, r.dist]]);
    h += '<div class="card"><h3>Vueltas</h3><table class="tbl"><tr><th>Vuelta</th><th class="r">Dist.</th><th class="r">Tiempo</th><th class="r">Ritmo</th></tr>';
    L.forEach((l, i) => { const p = i ? L[i-1] : [0, 0], d = l[1]-p[1], ms = l[0]-p[0]; if (d < 5 && i === L.length-1) return; h += '<tr><td>'+(i+1)+'</td><td class="r">'+(d >= 1000 ? fmtKm(d)+' km' : Math.round(d)+' m')+'</td><td class="r">'+fmtDur(ms)+'</td><td class="r">'+fmtPace(paceOf(ms, d))+'</td></tr>'; });
    h += '</table></div>';
  }
  if (r.splits.length){
    const sm = r.splitM || 1000, rows = r.splits.map((t, i) => ({n:(i+1)*sm, ms:t-(i ? r.splits[i-1] : 0), m:sm}));
    const restM = r.dist-r.splits.length*sm; if (restM > 50) rows.push({n:r.dist, ms:r.moving-r.splits[r.splits.length-1], m:restM, part:true});
    const paces = rows.map(x => x.ms/x.m), best = Math.min.apply(null, paces.slice(0, r.splits.length)), worst = Math.max.apply(null, paces);
    const eqc = !!(r.dem || r.weather);
    h += '<div class="card"><h3>Parciales</h3><table class="tbl"><tr><th>'+(sm === 1000 ? 'Km' : sm === 1609 ? 'Milla' : 'Tramo')+'</th><th class="r">Ritmo</th><th style="width:34%"></th><th class="r">Tiempo</th>'+(eqc ? '<th class="r">Llano</th>' : '')+'</tr>';
    rows.forEach((x, i) => { const p = paces[i], from = i*sm, to = x.part ? r.dist : (i+1)*sm; h += '<tr'+(p === best && !x.part ? ' class="best"' : '')+'><td>'+(x.part ? (sm === 1609 ? (x.n/1609).toFixed(2).replace('.', ',') : fmtKm(x.n, 2)) : sm === 1000 || sm === 1609 ? i+1 : fmtKm(x.n, 1))+'</td><td class="r">'+fmtPace(p)+'</td><td><div class="pbar" style="width:'+Math.max(4, Math.min(100, Math.round(30+70*(worst-p)/Math.max(1, worst-best))))+'%"></div></td><td class="r">'+fmtDur(x.ms)+'</td>'+(eqc ? '<td class="r muted">'+fmtPace(eqPace(r, p, from, to))+'</td>' : '')+'</tr>'; });
    h += '</table>'+(eqc ? '<p class="small muted">«Llano»: ritmo equivalente sin cuestas'+(r.weather ? ' y a 15 °C' : '')+'.</p>' : '')+'</div>';
  }
  if (r.phases.length > 1 && r.results.length){
    h += '<div class="card"><h3>Fases</h3><table class="tbl"><tr><th>Fase</th><th class="r">Dist.</th><th class="r">Tiempo</th><th class="r">Ritmo</th></tr>';
    r.results.forEach((x, i) => {
      const ph = r.phases[i] || {}, p = paceOf(x.ms, x.dist), tol = S.voice.tol || 5;
      const mark = ph.pf && x.dist > 50 ? (p < ph.pf-tol ? ' style="color:var(--fast)"' : p > ph.ps+tol ? ' style="color:var(--slow)"' : ' style="color:var(--accent)"') : '';
      h += '<tr><td>'+esc(x.label)+'</td><td class="r">'+(x.dist >= 1000 ? fmtKm(x.dist, 2)+' km' : x.dist+' m')+'</td><td class="r">'+fmtDur(x.ms)+'</td><td class="r"'+mark+'>'+(x.dist > 50 ? fmtPace(p) : '–')+'</td></tr>';
    });
    h += '</table>'+(r.phases.some(p => p.pf) ? '<p class="small muted">Verde: en ritmo · naranja: más rápido · azul: más lento.</p>' : '')+'</div>';
  }
  h += '<button class="btn danger" data-act="ddel">Borrar carrera</button></div>';
  el.innerHTML = h;
  if (r.track.length > 1) setTimeout(() => drawMap(r), 30);
  if (pts.length > 4) setTimeout(() => drawChart(pts), 30);
  if (alt.length > 4) setTimeout(() => drawAlt($('#altc'), alt), 30);
  if ((!r.dem || !r.weather) && !r.noFetch){
    Promise.all([fetchDem(r), fetchWeather(r)]).then(async ([a, b]) => {
      if (!a && !b){ r.noFetch = true; return; }
      await DB.put(r); if (DETAIL && DETAIL.id === r.id){ const sc = $('#detail .body').scrollTop; openDetail(r.id); $('#detail .body').scrollTop = sc; }
    });
  }
}
/* Mapa base sin clave: gris oscuro de Esri con nombres de calles; si falla, OpenStreetMap */
function baseLayer(map){
  const esri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {maxZoom:16, maxNativeZoom:16, attribution:'Esri, HERE, Garmin, © OpenStreetMap'}).addTo(map);
  const names = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {maxZoom:19, maxNativeZoom:16}).addTo(map);
  map.setMaxZoom(19); esri.options.maxZoom = 19;
  let errs = 0, switched = false;
  esri.on('tileerror', () => {
    if (switched || ++errs < 4) return;
    switched = true; map.removeLayer(esri); map.removeLayer(names);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom:19, attribution:'© OpenStreetMap', className:'osm-dark'}).addTo(map);
  });
}

/* Mapa en directo durante la carrera */
function drawLive(s){
  const R = $('#run');
  R.classList.toggle('mapmode', LIVE.on);
  $('#rmap').hidden = !LIVE.on; $('#rmapb').textContent = LIVE.on ? 'Datos' : 'Mapa';
  if (!LIVE.on || !window.L) return;
  if (!LIVE.map){
    LIVE.map = L.map('rmap', {zoomControl:false, attributionControl:true});
    baseLayer(LIVE.map);
    LIVE.map.on('dragstart', () => { LIVE.follow = false; });
    LIVE.lines = {}; LIVE.drawn = 0;
    const c = s.lat ? [s.lat, s.lon] : (LIVE.pts.length ? [LIVE.pts[LIVE.pts.length-1][0], LIVE.pts[LIVE.pts.length-1][1]] : [42.23, -8.72]);
    LIVE.map.setView(c, 16);
  }
  for (; LIVE.drawn < LIVE.pts.length; LIVE.drawn++){
    const p = LIVE.pts[LIVE.drawn], k = p[2] || 0;
    if (!LIVE.lines[k]) LIVE.lines[k] = L.polyline([], {color:'#C6F432', weight:5, opacity:.95}).addTo(LIVE.map);
    LIVE.lines[k].addLatLng([p[0], p[1]]);
  }
  if (s.lat){
    if (!LIVE.me) LIVE.me = L.circleMarker([s.lat, s.lon], {radius:8, color:'#0C0C0C', weight:3, fillColor:'#6EC4FF', fillOpacity:1}).addTo(LIVE.map);
    else LIVE.me.setLatLng([s.lat, s.lon]);
    if (LIVE.follow) LIVE.map.panTo([s.lat, s.lon], {animate:true});
  }
}

function closeDetail(){ if (MAP){ MAP.remove(); MAP = null; } $('#detail').hidden = true; $('#detail').innerHTML = ''; DETAIL = null; }
function drawMap(r){
  if (MAP){ MAP.remove(); MAP = null; }
  if (!window.L || !$('#map') || $('#map')._leaflet_id) return;
  MAP = L.map('map', {zoomControl:false, attributionControl:true});
  baseLayer(MAP);
  const segs = {};
  r.track.forEach(p => { (segs[p[4] || 0] = segs[p[4] || 0] || []).push([p[0], p[1]]); });
  const all = [];
  Object.keys(segs).forEach(k => { L.polyline(segs[k], {color:'#C6F432', weight:4, opacity:.95}).addTo(MAP); all.push.apply(all, segs[k]); });
  L.circleMarker(all[0], {radius:6, color:'#0C0C0C', weight:2, fillColor:'#C6F432', fillOpacity:1}).addTo(MAP);
  L.circleMarker(all[all.length-1], {radius:6, color:'#0C0C0C', weight:2, fillColor:'#FF7A66', fillOpacity:1}).addTo(MAP);
  MAP.fitBounds(L.latLngBounds(all), {padding:[24, 24]});
}
/* Ritmo a lo largo de la carrera, suavizado cada 100 m */
function paceSeries(r){
  const t = r.track; if (!t || t.length < 10) return [];
  let d = 0, mv = 0; const cum = [[0, 0]];
  for (let i = 1; i < t.length; i++){
    if ((t[i][4] || 0) !== (t[i-1][4] || 0)){ cum.push([d, mv]); continue; }
    const dd = hav(t[i-1], t[i]), dt = t[i][2]-t[i-1][2];
    d += dd; mv += dt; cum.push([d, mv]);
  }
  const out = [], step = 100, win = 300;
  for (let x = win/2; x <= d-win/2; x += step){
    const a = at(cum, x-win/2), b = at(cum, x+win/2);
    const p = (b-a)/win;   // ms por metro = s/km
    if (p > 120 && p < 1200) out.push([x, p]);
  }
  return out;
}
function at(cum, x){ let lo = 0, hi = cum.length-1; while (hi-lo > 1){ const m = (lo+hi) >> 1; if (cum[m][0] < x) lo = m; else hi = m; } const a = cum[lo], b = cum[hi]; return b[0] === a[0] ? a[1] : a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]); }
function hav(a, b){ const R = 6371000, p1 = a[0]*Math.PI/180, p2 = b[0]*Math.PI/180, dp = p2-p1, dl = (b[1]-a[1])*Math.PI/180; const h = Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2; return 2*R*Math.atan2(Math.sqrt(h), Math.sqrt(1-h)); }
function drawChart(pts, c){
  c = c || $('#chart'); if (!c) return;
  const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  c.width = W*dpr; c.height = H*dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const ps = pts.map(p => p[1]).sort((a, b) => a-b);
  let lo = ps[Math.floor(ps.length*0.03)], hi = ps[Math.ceil(ps.length*0.97)-1];
  if (hi-lo < 30){ const m = (hi+lo)/2; lo = m-15; hi = m+15; }
  lo -= 5; hi += 5;
  const maxX = pts[pts.length-1][0], L0 = 38, B0 = 18;
  const X = x => L0+(W-L0-6)*x/maxX, Y = p => 6+(H-6-B0)*(Math.min(hi, Math.max(lo, p))-lo)/(hi-lo);
  g.font = '11px Barlow, sans-serif'; g.fillStyle = '#A3A39A'; g.strokeStyle = '#2C2C2C'; g.lineWidth = 1;
  [lo+5, (lo+hi)/2, hi-5].forEach(p => { const y = Y(p); g.beginPath(); g.moveTo(L0, y); g.lineTo(W, y); g.stroke(); g.fillText(fmtPace(p), 2, y+4); });
  const km = maxX >= 6000 ? 2000 : 1000;
  for (let k = km; k < maxX; k += km){ g.fillText(String(k/1000), X(k)-3, H-4); }
  g.beginPath(); pts.forEach((p, i) => { const x = X(p[0]), y = Y(p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = '#C6F432'; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
  g.lineTo(X(maxX), H-B0); g.lineTo(X(pts[0][0]), H-B0); g.closePath(); g.fillStyle = 'rgba(198,244,50,.12)'; g.fill();
}
function gpx(r){
  let s = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Tempo" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>'+esc(r.name)+'</name><time>'+new Date(r.start).toISOString()+'</time></metadata>\n<trk><name>'+esc(r.name)+'</name><type>running</type>\n';
  let seg = null;
  r.track.forEach(p => {
    if (p[4] !== seg){ if (seg !== null) s += '</trkseg>\n'; s += '<trkseg>\n'; seg = p[4]; }
    s += '<trkpt lat="'+p[0]+'" lon="'+p[1]+'"><ele>'+p[3]+'</ele><time>'+new Date(r.start+p[2]).toISOString()+'</time></trkpt>\n';
  });
  if (seg !== null) s += '</trkseg>\n';
  return s+'</trk>\n</gpx>\n';
}

/* ====== Acciones ====== */
async function act(a, el){
  const [k, ...v] = a.split(':');
  switch (k){
    case 'tab': closeSheet(); go(v[0]); break;
    case 'close': closeSheet(); if (WAIT){ const w = WAIT; WAIT = null; w('no'); } break;
    case 'plan': openPlan(v[0]); break;
    case 'planon':
      if (S.plan && !confirm2('Ya tienes otro plan activo. ¿Lo cambias por este? Se perderá su progreso.')) return;
      S.plan = {id:v[0], done:{}, cycle:0, since:Date.now()}; save(); render(); openPlan(v[0]); toast('Plan activado'); break;
    case 'planoff': if (!confirm2('¿Dejar el plan? Se perderá el progreso.')) return; S.plan = null; save(); closeSheet(); render(); break;
    case 'sess': { const p = planById(v[0]); openSess(p.weeks[+v[1]][+v[2]], {plan:v[0], w:+v[1], s:+v[2]}); break; }
    case 'ent': { const c = v[0][0] === 'c'; const s = c ? Object.assign({}, S.custom[+v[0].slice(1)], {custom:+v[0].slice(1)}) : D.ENTRENOS[+v[0]]; openSess(s, null); break; }
    case 'start': if (PENDING) startSession(PENDING.sess, PENDING.ref); break;
    case 'toggledone': { const ref = PENDING.ref, c = curPlan(); markPlan(ref, null, !c.st.done[ref.w+'-'+ref.s]); render(); openPlan(ref.plan); break; }
    case 'delcustom': S.custom.splice(+v[0], 1); save(); closeSheet(); render(); break;
    case 'free': openFree(); break;
    case 'fm': FREE.mode = v[0]; if ($('#fpace')) FREE.pace = $('#fpace').value; if ($('#fghost')) FREE.ghost = $('#fghost').value; openFree(); break;
    case 'fz': FREE.z = v[0]; if ($('#fghost')) FREE.ghost = $('#fghost').value; openFree(); break;
    case 'freego': if ($('#fpace')) FREE.pace = $('#fpace').value; startSession(freeSession(), null); break;
    case 'builder': openBuilder(); break;
    case 'bw': readBuilder(); B.wtype = v[0]; B.wval = v[0] === 'd' ? '400' : '1:00'; openBuilder(); break;
    case 'bsave': { const s = readBuilder(); S.custom.push({name:s.name, desc:s.desc, phases:s.phases}); save(); closeSheet(); render(); toast('Entreno guardado'); break; }
    case 'bgo': startSession(readBuilder(), null); break;
    case 'go': nsafe(T.go()); setTimeout(poll, 150); break;
    case 'noop': break;
    case 'bsex': S.body.sex = v[0]; save(); render(); break;
    case 'bodysave': {
      const kg = parseFloat(($('#bkg').value || '').replace(',', '.')) || 0, cm = parseInt($('#bcm').value, 10) || 0, age = parseInt($('#bage').value, 10) || 0;
      if ((kg && (kg < 30 || kg > 250)) || (cm && (cm < 120 || cm > 230)) || (age && (age < 10 || age > 100))){ toast('Revisa los datos'); return; }
      Object.assign(S.body, {kg, cm, age}); save(); render(); toast('Datos guardados'); break;
    }
    case 'report': if (DETAIL) makeReport(DETAIL); break;
    case 'repdf': if (REPORT){ toast('Preparando PDF…'); setTimeout(() => nsafe(T.share({name:reportName('pdf'), b64:b64(rpPdf(REPORT.pages)), mime:'application/pdf'})), 50); } break;
    case 'repimg': if (REPORT){ const u = REPORT.pages[0].toDataURL('image/jpeg', 0.9).split(',')[1]; nsafe(T.share({name:reportName('jpg'), b64:u, mime:'image/jpeg'})); } break;
    case 'asc': openAsc(v[0]); break;
    case 'ascon': S.asc = {id:v[0], level:+v[1], week:1, done:{}, since:Date.now(), hist:[]}; save(); closeSheet(); go('hoy'); toast('Ascenso activado: nivel '+v[1]); break;
    case 'ascoff': if (!confirm2('¿Dejar Ascenso? Se pierde tu nivel.')) return; S.asc = null; save(); closeSheet(); render(); break;
    case 'ascgo': { const w = ascWeek(); if (!w) break; const k = +v[0]; openSess(w.list[k], {asc:S.asc.id, wk:S.asc.week, k}); break; }
    case 'ascnext': { const res = ascEvaluate(true); render(); if (res) sheet('<span class="kick">Ascenso</span><h2>'+(res.ch > 0 ? '¡Subes al nivel '+res.to+'!' : res.ch < 0 ? 'Bajas al nivel '+res.to : 'Te mantienes en el nivel '+res.to)+'</h2><p class="sub">Porque '+esc(res.why)+'.</p><button class="btn primary" data-act="close">Vamos</button>'); break; }
    case 'stweb': nsafe(T.openUrl({url:'https://www.strava.com/settings/api'})); break;
    case 'stconnect': {
      S.strava.id = $('#stid').value.trim(); S.strava.secret = $('#stsecret').value.trim(); save();
      if (!/^\d+$/.test(S.strava.id) || S.strava.secret.length < 20){ toast('Revisa el Client ID y el Client Secret'); return; }
      nsafe(T.openUrl({url:'https://www.strava.com/oauth/mobile/authorize?client_id='+S.strava.id+'&redirect_uri='+encodeURIComponent(STRAVA_REDIRECT)+'&response_type=code&approval_prompt=auto&scope=activity:write,read'}));
      break;
    }
    case 'stoff': Object.assign(S.strava, {access:'', refresh:'', exp:0, athlete:'', auto:false}); save(); render(); break;
    case 'stup': if (DETAIL){ toast('Subiendo a Strava…'); try { const x = await stravaUpload(DETAIL); toast(x === 'dup' ? 'Ya estaba en Strava' : x === 'pending' ? 'Strava la está procesando' : 'Subida a Strava'); openDetail(DETAIL.id); } catch(e){ toast('Strava: '+(e.message || e)); } } break;
    case 'lap': nsafe(T.lap()); setTimeout(poll, 150); break;
    case 'livemap': LIVE.on = !LIVE.on; LIVE.follow = true; if (RS) drawRun(RS); if (LIVE.map) setTimeout(() => LIVE.map.invalidateSize(), 50); break;
    case 'media': nsafe(T.media({key:v[0]})); break;
    case 'sos': sheet('<h2>SOS</h2><p class="sub">Para '+esc(S.sos.name || S.sos.phone)+'. El mensaje lleva tu ubicación actual.</p><button class="btn danger big" data-act="sossend">Enviar SMS con mi ubicación</button><button class="btn big" data-act="soscall">Llamar</button><button class="btn" data-act="close">Cancelar</button>'); break;
    case 'sossend': {
      const pos = RS && RS.lat ? RS.lat.toFixed(5)+','+RS.lon.toFixed(5) : '';
      const txt = 'SOS desde Tempo: necesito ayuda.'+(pos ? ' Estoy aquí: https://maps.google.com/?q='+pos : ' (sin ubicación GPS)')+' · '+new Date().toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'});
      closeSheet();
      try { const res = await T.sos({phone:S.sos.phone, text:txt, direct:S.sos.direct}); toast(res.sent ? 'SMS enviado' : 'Revisa y envía el mensaje'); } catch(e){ toast('No se pudo enviar'); }
      break;
    }
    case 'soscall': closeSheet(); nsafe(T.call({phone:S.sos.phone})); break;
    case 'sossave': {
      S.sos.name = $('#sosname').value.trim(); S.sos.phone = $('#sosphone').value.replace(/[^\d+]/g, ''); S.sos.direct = $('#sosdirect').checked; save();
      if (S.sos.direct && NATIVE){ try { await T.requestPermissions({permissions:['sms']}); } catch(e){} }
      render(); toast(S.sos.phone ? 'Contacto SOS guardado' : 'SOS desactivado'); break;
    }
    case 'fhz': FREE.hz = +v[0]; if ($('#fghost')) FREE.ghost = $('#fghost').value; openFree(); break;
    case 'hrsave': { const mx = parseInt($('#hrmax').value, 10) || 0, rs = parseInt($('#hrrest').value, 10) || 0; if (mx && (mx < 120 || mx > 230)){ toast('Pulso máximo no válido'); return; } if (rs && (rs < 30 || rs > 100)){ toast('Pulso en reposo no válido'); return; } S.hr.max = mx; S.hr.rest = rs; save(); render(); toast('Zonas de pulso guardadas'); break; }
    case 'hrforget': S.hr.address = ''; S.hr.name = ''; save(); nsafe(T.hrStop()); render(); break;
    case 'hrscan': {
      HRFOUND = [];
      sheet('<h2>Buscar pulsómetro</h2><p class="sub" id="hrscanst">Ponte la banda (mojada) o activa la emisión de pulso en tu reloj…</p><div class="list" id="hrlist"></div><button class="btn" data-act="hrscanstop">Cerrar</button>');
      if (!HRL){ HRL = true; T.addListener('hrFound', d => { HRFOUND.push(d); const l = $('#hrlist'); if (l) l.innerHTML = HRFOUND.sort((a, b) => b.hr-a.hr).map(x => '<button class="item'+(x.hr ? ' on' : '')+'" data-act="hrpick:'+esc(x.address)+'"><div class="grow"><div class="t">'+esc(x.name)+'</div><div class="d">'+(x.hr ? 'Emite pulso' : 'No anuncia pulso (puede que no sirva)')+'</div></div></button>').join(''); });
        T.addListener('hrStatus', d => { const m = {buscando:'Buscando…', fin_busqueda:'Búsqueda terminada', conectando:'Conectando…', conectado:'Conectado ✓', desconectado:'Desconectado', sin_pulso:'Ese aparato no envía pulso', bluetooth_apagado:'Enciende el Bluetooth', sin_permiso:'Falta el permiso de Bluetooth', error:'Error de Bluetooth'}[d.state] || d.state; const a = $('#hrscanst'); if (a) a.textContent = m; const b = $('#hrst'); if (b) b.textContent = m; if (d.state === 'conectado' && d.address){ S.hr.address = d.address; S.hr.name = d.name || S.hr.name; save(); } if (d.state === 'sin_pulso'){ S.hr.address = ''; save(); } }); }
      try { await T.hrScan(); } catch(e){ toast('Sin permiso de Bluetooth'); }
      break;
    }
    case 'hrscanstop': closeSheet(); render(); break;
    case 'hrpick': { const x = HRFOUND.find(d => d.address === v.join(':')); if (x){ S.hr.name = x.name; save(); } try { await T.hrConnect({address:v.join(':')}); } catch(e){ toast('Sin permiso de Bluetooth'); } break; }
    case 'hcask': { try { const res = await T.healthAsk(); toast(res.granted ? 'Health Connect conectado' : res.status === 'instalar' ? 'Instala o actualiza Health Connect y vuelve' : 'Sin permiso'); } catch(e){ toast(String(e.message || e)); } render(); break; }
    case 'health': if (DETAIL){ try { await T.healthWrite({run:healthJson(DETAIL)}); DETAIL.health = true; await DB.put(DETAIL); toast('Guardada en Health Connect'); openDetail(DETAIL.id); } catch(e){ toast('Health Connect: '+(e.message || e)); } } break;
    case 'fit': if (DETAIL){ nsafe(T.share({name:'tempo-'+new Date(DETAIL.start).toISOString().slice(0, 10)+'.fit', b64:b64(fitEncode(DETAIL)), mime:'application/octet-stream'})); } break;
    case 'htab': HTAB = v[0]; render(); break;
    case 'htabgo': HTAB = v[0]; go('historial'); break;
    case 'chart': CHART = v[0]; render(); break;
    case 'every': S.voice.every = +v[0]; save(); render(); break;
    case 'rpe': RPE.note = $('#painnote') ? $('#painnote').value : RPE.note; RPE.rpe = +v[0]; drawRpe(); break;
    case 'pain': { RPE.note = $('#painnote') ? $('#painnote').value : RPE.note; const z = v[0], i = RPE.pain.indexOf(z); if (i >= 0) RPE.pain.splice(i, 1); else RPE.pain.push(z); drawRpe(); break; }
    case 'rpeskip': closeSheet(); break;
    case 'rpesave': {
      setTimeout(() => { if (TAB === 'hoy' && S.asc && !$('#modal').innerHTML) ascCheck(); }, 400);
      const run = RUNS.find(x => x.id === RPE.id); if (!run) { closeSheet(); break; }
      run.rpe = RPE.rpe || 0; run.pain = RPE.pain; run.painNote = $('#painnote') ? $('#painnote').value.trim() : '';
      await DB.put(run); closeSheet(); await loadRuns(); render(); if (DETAIL) openDetail(run.id);
      if (run.pain.length){ const pp = painPatterns(RUNS, S.shoes).filter(x => run.pain.includes(x.zone) && x.n >= 3); if (pp.length) toast(pp[0].zone+': '+pp[0].n+' veces en 60 días. Si no mejora, consulta a un fisio.'); }
      break;
    }
    case 'rpeedit': if (DETAIL) openRpe(DETAIL, false); break;
    case 'shoepick': if (DETAIL) sheet('<h2>Zapatillas de esta carrera</h2><div class="list">'+S.shoes.filter(x => !x.retired || x.id === DETAIL.shoe).map(x => '<button class="item'+(x.id === DETAIL.shoe ? ' on' : '')+'" data-act="shoeset:'+x.id+'"><span class="grow t">'+esc(x.name)+'</span></button>').join('')+'<button class="item" data-act="shoeset:"><span class="grow t">Ninguna</span></button></div><button class="btn" data-act="close">Cancelar</button>'); break;
    case 'shoeset': DETAIL.shoe = v[0] || null; await DB.put(DETAIL); closeSheet(); await loadRuns(); openDetail(DETAIL.id); break;
    case 'shoeadd': { const n = $('#shname').value.trim(); if (!n){ toast('Pon un nombre'); return; } const id = 's'+Date.now(); S.shoes.push({id, name:n, limit:Math.max(100, parseInt($('#shlim').value, 10) || 700), startKm:Math.max(0, parseInt($('#shstart').value, 10) || 0)}); if (!S.shoeDefault || !S.shoes.find(x => x.id === S.shoeDefault && !x.retired)) S.shoeDefault = id; save(); render(); toast('Zapatillas añadidas'); break; }
    case 'shoedef': S.shoeDefault = v[0]; save(); render(); break;
    case 'shoeret': { const x = S.shoes.find(y => y.id === v[0]); if (x){ x.retired = true; if (S.shoeDefault === x.id){ const o = S.shoes.find(y => !y.retired); S.shoeDefault = o ? o.id : null; } save(); render(); } break; }
    case 'planback': { const c = curPlan(), n = nextSess(c.p, c.st); if (n && n.w > 0){ for (let w = n.w-1; w < c.p.weeks.length; w++) c.p.weeks[w].forEach((x, k) => { delete c.st.done[w+'-'+k]; }); save(); render(); toast('Repites la semana '+n.w); } break; }
    case 'soft': { const p = planById(v[0]); openSess(softer(p.weeks[+v[1]][+v[2]]), {plan:v[0], w:+v[1], s:+v[2]}); break; }
    case 'usepred': S.t5k = +v[0]; S.ref = '5k'; save(); render(); toast('Marca de 5K: '+fmtDur(S.t5k*1000)+'. Ritmos recalculados'); break;
    case 'pause': nsafe(RS && RS.paused ? T.resume() : T.pause()); setTimeout(poll, 150); break;
    case 'skip': sheet('<h2>¿Pasar a la siguiente fase?</h2><p class="sub">Terminas «'+esc(RS ? RS.phaseLabel : '')+'» ahora.</p><div class="btns"><button class="btn primary" data-act="skipok">Sí, siguiente</button><button class="btn" data-act="close">No</button></div>'); break;
    case 'skipok': closeSheet(); nsafe(T.skip()); setTimeout(poll, 150); break;
    case 'end': sheet('<h2>¿Terminar la carrera?</h2><p class="sub">'+(RS ? fmtKm(RS.dist)+' km en '+fmtDur(RS.moving) : '')+'</p><button class="btn primary big" data-act="endok">Terminar y guardar</button><button class="btn" data-act="close">Seguir corriendo</button><button class="btn ghost" data-act="enddiscard">Descartar sin guardar</button>'); break;
    case 'endok': finishRun(false); break;
    case 'enddiscard': sheet('<h2>¿Descartar la carrera?</h2><p class="sub">No se guardará nada.</p><div class="btns"><button class="btn danger" data-act="enddiscardok">Descartar</button><button class="btn" data-act="close">No</button></div>'); break;
    case 'enddiscardok': finishRun(true); break;
    case 'runcancel': closeSheet(); nsafe(T.stop({discard:true})); closeRun(); break;
    case 'run': openDetail(v.join(':')); break;
    case 'dclose': closeDetail(); break;
    case 'gpx': if (DETAIL) nsafe(T.share({name:'tempo-'+new Date(DETAIL.start).toISOString().slice(0, 10)+'.gpx', text:gpx(DETAIL), mime:'application/gpx+xml'})); break;
    case 'drename': if (DETAIL){ sheet('<h2>Nombre de la carrera</h2><input class="input" id="rname2" value="'+esc(DETAIL.name)+'"><div class="btns"><button class="btn primary" data-act="drenameok">Guardar</button><button class="btn" data-act="close">Cancelar</button></div>'); } break;
    case 'drenameok': { const n = $('#rname2').value.trim(); if (n && DETAIL){ DETAIL.name = n; await DB.put(DETAIL); closeSheet(); await loadRuns(); render(); openDetail(DETAIL.id); } break; }
    case 'ddel': sheet('<h2>¿Borrar esta carrera?</h2><p class="sub">No se puede deshacer.</p><div class="btns"><button class="btn danger" data-act="ddelok">Borrar</button><button class="btn" data-act="close">No</button></div>'); break;
    case 'ddelok': { const id = DETAIL.id; closeSheet(); closeDetail(); await DB.del(id); const c = curPlan(); if (c) Object.keys(c.st.done).forEach(x => { if (c.st.done[x] === id) delete c.st.done[x]; }); save(); await loadRuns(); render(); toast('Carrera borrada'); break; }
    case 'usetest': { const tt = +v[0], m = +v[1]; if (m >= 10000){ S.t10k = tt; S.ref = '10k'; } else { S.t5k = tt; S.ref = '5k'; } save(); toast('Marca actualizada: ritmos recalculados'); openDetail(DETAIL.id); break; }
    case 'ref': S.ref = v[0]; save(); render(); break;
    case 'mark': { const t = parseTime($('#mark').value); if (!$('#mark').value.trim()){ if (S.ref === '10k') S.t10k = 0; else S.t5k = 0; } else if ((S.ref === '10k' && (t < 1500 || t > 7200)) || (S.ref !== '10k' && (t < 720 || t > 3600))){ toast('Ese tiempo no parece correcto'); return; } else if (S.ref === '10k') S.t10k = t; else S.t5k = t; save(); render(); toast('Marca guardada'); break; }
    case 'split': S.voice.split = +v[0]; save(); render(); break;
    case 'tol': S.voice.tol = +v[0]; save(); render(); break;
    case 'testvoice': { const P = pace5k(); nsafe(T.speak({text:'Kilómetro 3. 15 minutos 40. Último kilómetro a '+talkPace(P ? P*1.25 : 330)+'.'})); break; }
    case 'battery': nsafe(T.askBattery()); break;
    case 'export': { const runs = await DB.all(); nsafe(T.share({name:'tempo-copia-'+new Date().toISOString().slice(0, 10)+'.json', text:JSON.stringify({app:'tempo', v:1, settings:S, runs}), mime:'application/json'})); break; }
    case 'import': $('#importf').click(); break;
    case 'rec-save': { const run = buildRun(RECOVERED, RECOVERED.meta); run.name += ' (recuperada)'; RECOVERED = null; await saveNewRun(run); nsafe(T.clearSaved()); toast('Carrera guardada'); break; }
    case 'rec-drop': RECOVERED = null; nsafe(T.clearSaved()); render(); break;
  }
}
function confirm2(msg){ return window.confirm(msg); }

document.addEventListener('click', e => {
  const c = e.target.closest('[data-choice]');
  if (c && WAIT){ const w = WAIT; WAIT = null; closeSheet(); w(c.dataset.choice); return; }
  const t = e.target.closest('[data-tab]'); if (t){ go(t.dataset.tab); return; }
  const b = e.target.closest('[data-act]'); if (b){ act(b.dataset.act, b); return; }
  if (e.target.id === 'modal' || (e.target.parentNode && e.target.parentNode.id === 'modal' && !e.target.closest('.sheet'))){ closeSheet(); if (WAIT){ const w = WAIT; WAIT = null; w('no'); } }
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.voice){ S.voice[t.dataset.voice] = t.checked; save(); }
  if (t.id === 'awake'){ S.awake = t.checked; save(); }
  if (t.id === 'stauto'){ S.strava.auto = t.checked; save(); }
  if (t.id === 'hcauto'){ S.health.auto = t.checked; save(); if (t.checked) T.healthStatus().then(x => { if (!x.granted) act('hcask'); }).catch(() => {}); }
  if (t.id === 'importf' && t.files[0]){
    try {
      const data = JSON.parse(await t.files[0].text());
      if (data.app !== 'tempo') throw new Error('No es una copia de Tempo');
      for (const r of data.runs || []) await DB.put(r);
      if (data.settings) S = Object.assign({}, DEF, data.settings, {voice:Object.assign({}, DEF.voice, data.settings.voice), hr:Object.assign({}, DEF.hr, data.settings.hr), sos:Object.assign({}, DEF.sos, data.settings.sos), health:Object.assign({}, DEF.health, data.settings.health)});
      save(); await loadRuns(); render(); toast('Copia importada: '+(data.runs || []).length+' carreras');
    } catch(err){ toast('No se pudo importar: '+(err.message || err)); }
    t.value = '';
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#run').hidden) poll(); });

/* Botón atrás de Android */
if (APP) APP.addListener('backButton', () => {
  if ($('#modal').innerHTML){ closeSheet(); if (WAIT){ const w = WAIT; WAIT = null; w('no'); } return; }
  if (!$('#detail').hidden){ closeDetail(); return; }
  if (!$('#run').hidden){ nsafe(APP.minimizeApp()); return; }
  if (TAB !== 'hoy'){ go('hoy'); return; }
  nsafe(APP.exitApp());
});

/* ====== Arranque ====== */
(async function init(){
  if (!NATIVE) $('#demo').hidden = false;
  await loadRuns();
  render();
  try {
    const s = await T.state();
    if (s && s.running){ openRun(); return; }
    if (s && s.saved){ const r = await T.recover(); if (r && r.start && r.dist > 30){ RECOVERED = r; render(); } else nsafe(T.clearSaved()); }
  } catch(e){}
})();
if (APP) APP.addListener('appUrlOpen', d => { if (d && d.url && d.url.indexOf('tempostrava://') === 0) stravaCallback(d.url); });
if (APP) APP.addListener('resume', () => { T.state().then(s => { if (s && s.running && $('#run').hidden) openRun(); }).catch(() => {}); });
