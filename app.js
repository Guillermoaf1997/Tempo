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
function parseTime(str){ // "22:30" o "1:45:00" -> segundos
  const p = String(str || '').trim().split(':').map(Number);
  if (!p.length || p.some(isNaN)) return 0;
  return p.length === 3 ? p[0]*3600+p[1]*60+p[2] : p.length === 2 ? p[0]*60+p[1] : p[0]*60;
}

/* ====== Ajustes y datos guardados ====== */
const KEY = 'tempo.v1';
const DEF = {t5k:0, t10k:0, ref:'5k', voice:{km:true, phase:true, pace:true, split:1000, tol:5, duck:true, auto:true, every:0}, awake:false, plan:null, custom:[], battAsked:false, shoes:[], shoeDefault:null, plansDone:0};
let S;
try { S = Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); S.voice = Object.assign({}, DEF.voice, S.voice); } catch(e){ S = JSON.parse(JSON.stringify(DEF)); }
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
    async share({name, text, mime}){ const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type:mime})); a.download = name; a.click(); },
    async prepare({workout}){ w = workout; st = {created:Date.now(), started:false, paused:false, done:false, dist:0, moving:0, phaseIdx:0, phaseMs:0, phaseDist:0, pace:0, splits:[], laps:[], results:[], track:[], lat:42.2128, lon:-8.7525, head:0.3, seg:0}; },
    async go(){ if (!st) return; st.started = true; st.start = Date.now(); last = Date.now(); say((w.phases[0] && w.phases[0].say) || 'Empezamos.'); },
    async state(){
      if (!st) return {running:false, saved:false};
      if (st.started && !st.paused){ const now = Date.now(); let n = Math.floor((now-last)*F/1000); last += n*1000/F; while (n-- > 0) step(); }
      return snap(false);
    },
    async pause(){ if (st){ st.paused = true; st.seg++; say('Pausa.'); } },
    async resume(){ if (st){ st.paused = false; last = Date.now(); say('Seguimos.'); } },
    async skip(){ if (st && !st.done) next(); },
    async stop({discard}){ if (!st) return {}; const r = snap(true); st = null; return discard ? {} : r; },
    async recover(){ return {}; }, async clearSaved(){}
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
      if (!amt) return p.label+(zfull ? ', '+zfull : '')+'.';
      if (p.label === 'Corre' || (z && p.label === z.name)) return 'Corre '+amt+(zfull ? ', '+zfull : '')+'.';
      return p.label+'. '+amt+(zfull ? ', '+zfull : '')+'.';
  }
}
function compile(sess){
  const P = pace5k()*(sess.soft ? 1.03 : 1);
  return (sess.phases || []).map(p => {
    const zp = p.pf ? [p.pf, p.ps || p.pf] : zonePaces(p.z, P);
    const o = {label:p.label, kind:p.kind, t:p.t || 0, d:p.d || 0, pf:zp ? zp[0] : 0, ps:zp ? zp[1] : 0, z:p.z || null, walk:!!p.walk, test:p.test || 0};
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
  $('#main').innerHTML = VIEWS[TAB]();
  if (TAB === 'historial' && HTAB === 'prog') setTimeout(drawProgress, 0);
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
      h += '<div class="card accent"><h3>Elige un plan</h3><p>De cero a 5K, volver a correr, mejorar o bajar marca en 5K y 10K, media maratón o mantenimiento. Te dice cada día qué toca.</p><button class="btn primary" data-act="tab:planes">Ver planes</button></div>';
    }
    h += '<div class="btns"><button class="btn big" data-act="free">Carrera libre</button><button class="btn big" data-act="tab:entrenos">Entreno suelto</button></div>';
    const ws = weekStart(Date.now()), week = RUNS.filter(r => r.start >= ws);
    const km = week.reduce((a, r) => a+r.dist, 0), ms = week.reduce((a, r) => a+r.moving, 0);
    h += '<div class="card"><div class="row"><h3 class="grow">Esta semana</h3></div><div class="week">';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    ['L','M','X','J','V','S','D'].forEach((d, i) => {
      const t0 = ws+i*864e5, dayRuns = week.filter(r => r.start >= t0 && r.start < t0+864e5), k = dayRuns.reduce((a, r) => a+r.dist, 0);
      h += '<div>'+d+'<i class="'+(dayRuns.length ? 'on' : '')+(t0 === today.getTime() ? ' today' : '')+'">'+(dayRuns.length ? fmtKm(k, k >= 10000 ? 0 : 1) : '')+'</i></div>';
    });
    h += '</div><div class="stats"><div class="stat"><b>'+fmtKm(km, 1)+'</b><span>km</span></div><div class="stat"><b>'+week.length+'</b><span>carreras</span></div><div class="stat"><b>'+fmtHM(ms)+'</b><span>tiempo</span></div></div></div>';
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
    let h = '<div class="top"><span class="kick">Planes</span><h1>Elige tu objetivo</h1><p class="sub">Cada plan te dice qué toca cada día y la voz te guía durante el entreno.</p></div><div class="list">';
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
      +'<div class="field"><label class="label" for="mark">Tiempo en '+(S.ref === '10k' ? '10K (ej. 48:30)' : '5K (ej. 23:30)')+'</label><input class="input num" id="mark" inputmode="numeric" placeholder="mm:ss" value="'+esc(S.ref === '10k' ? (S.t10k ? fmtDur(S.t10k*1000) : '') : (S.t5k ? fmtDur(S.t5k*1000) : ''))+'"></div>'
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
    h += '</div>'+shoesCard()+'<div class="card"><h3>Tus datos</h3><p class="small muted">Todo se guarda solo en este móvil. Haz una copia de vez en cuando.</p><div class="btns"><button class="btn" data-act="export">Exportar copia</button><button class="btn" data-act="import">Importar copia</button></div><input type="file" id="importf" accept=".json,application/json" hidden></div>';
    h += '<p class="small muted" style="text-align:center">Tempo · mapas © OpenStreetMap y CARTO</p>';
    return h;
  }
};

/* ====== Progreso, carga, plan adaptable, zapatillas ====== */
let HTAB = 'runs', CHART = 'w';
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
  const c = curPlan(), planOn = ref && c && c.p.id === ref.plan, done = planOn && c.st.done[ref.w+'-'+ref.s];
  let h = '<div class="row"><span class="kick grow">'+(ref ? esc(planById(ref.plan).name)+' · semana '+(ref.w+1) : 'Entreno')+'</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>'+esc(sess.name)+'</h2><p class="sub">'+esc(sess.desc)+'</p><p class="small muted">≈ '+Math.round(e.sec/60)+' min · '+fmtKm(e.m, 1)+' km</p>';
  h += '<ul class="blocks">'+ph.map(p => { const l = phaseLine(p); return '<li class="'+l.cls+'"><b class="num">'+l.amt+'</b><span>'+l.txt+'</span></li>'; }).join('')+'</ul>';
  if (!pace5k() && ph.some(p => p.z)) h += '<p class="small muted">Sin tu marca de 5K la voz no puede marcarte los ritmos. Ponla en Ajustes.</p>';
  h += '<button class="btn primary big" data-act="start">Empezar</button>';
  if (ref && !planOn) h += '<p class="small muted">Este plan no está activo: la sesión no se marcará como hecha.</p>';
  if (planOn) h += '<button class="btn" data-act="toggledone">'+(done ? 'Desmarcar como hecha' : 'Marcar como hecha sin correr')+'</button>';
  if (ref == null && sess.custom != null) h += '<button class="btn danger" data-act="delcustom:'+sess.custom+'">Borrar este entreno</button>';
  sheet(h);
}
let FREE = {mode:'none', z:'facil', pace:''};
function openFree(){
  const P = pace5k();
  let h = '<div class="row"><span class="kick grow">Carrera libre</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><h2>Sal a correr</h2><p class="sub">Sin fases. La voz te dice cada kilómetro y, si quieres, te avisa de tu ritmo.</p>';
  h += '<div class="field"><span class="label">Ritmo objetivo</span><div class="seg"><button data-act="fm:none" aria-pressed="'+(FREE.mode === 'none')+'">Ninguno</button><button data-act="fm:zone" aria-pressed="'+(FREE.mode === 'zone')+'">Zona</button><button data-act="fm:pace" aria-pressed="'+(FREE.mode === 'pace')+'">Ritmo</button></div></div>';
  if (FREE.mode === 'zone'){
    if (!P) h += '<p class="small muted">Pon tu marca de 5K en Ajustes para usar zonas.</p>';
    else h += '<div class="chips">'+Object.keys(ZONAS).map(z => { const zp = zonePaces(z, P); return '<button class="chip" data-act="fz:'+z+'" aria-pressed="'+(FREE.z === z)+'">'+ZONAS[z].name+' '+fmtPace(zp[0])+'</button>'; }).join('')+'</div>';
  }
  if (FREE.mode === 'pace') h += '<div class="field"><label class="label" for="fpace">Ritmo por km (ej. 5:30)</label><input class="input num" id="fpace" inputmode="numeric" placeholder="5:30" value="'+esc(FREE.pace)+'"></div>';
  h += '<button class="btn primary big" data-act="freego">Empezar</button>';
  sheet(h);
}
function freeSession(){
  const ph = {kind:'run', label:'Carrera libre', t:0, d:0};
  if (FREE.mode === 'zone' && pace5k()) ph.z = FREE.z;
  if (FREE.mode === 'pace'){ const v = parseTime($('#fpace') ? $('#fpace').value : FREE.pace); if (v > 120 && v < 1200){ ph.pf = v-5; ph.ps = v+5; } }
  return {name:'Carrera libre', desc:'', phases:(ph.z || ph.pf) ? [ph] : []};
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
    +'<div class="field"><label class="label" for="bval">'+(B.wtype === 'd' ? 'Metros (ej. 400)' : 'Duración (ej. 1:30)')+'</label><input class="input num" id="bval" inputmode="numeric" value="'+esc(B.wval)+'"></div>'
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
  const meta = {name:sess.name, ref:ref || null, phases:phases.map(p => ({label:p.label, kind:p.kind, t:p.t, d:p.d, pf:p.pf, ps:p.ps, test:p.test}))};
  try {
    await T.prepare({workout:{meta, phases:phases.map(p => ({label:p.label, kind:p.kind, t:p.t, d:p.d, pf:p.pf, ps:p.ps, say:p.say})), voice:S.voice}});
  } catch(e){
    sheet('<h2>No se pudo empezar</h2><p class="sub">'+esc(e && e.message || e)+'</p><button class="btn" data-act="close">Cerrar</button>');
    return;
  }
  openRun();
}

/* ====== Pantalla de carrera ====== */
let POLL = null, RS = null, RUNMODE = '', OPENED = 0;
function openRun(){
  $('#run').hidden = false; RUNMODE = ''; OPENED = Date.now();
  if (S.awake) nsafe(T.keepAwake({on:true}));
  clearInterval(POLL); POLL = setInterval(poll, 1000); poll();
}
function closeRun(){ clearInterval(POLL); POLL = null; $('#run').hidden = true; $('#run').innerHTML = ''; RUNMODE = ''; nsafe(T.keepAwake({on:false})); }
async function poll(){
  let s; try { s = await T.state(); } catch(e){ return; }
  if (!s || !s.running){
    if (!$('#run').hidden && (RUNMODE || Date.now()-OPENED > 6000)){ closeRun(); if (!RUNMODE) toast('No se pudo arrancar el GPS'); }
    return;
  }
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
    R.innerHTML = '<div class="ph"><span class="n grow" id="rn"></span><span class="gps" id="rgps"></span></div><div class="phname" id="rname"></div>'
      +'<div class="left" id="rleft"></div><div class="pbar"><i id="rbar"></i></div>'
      +'<div class="target" id="rtarget"></div>'
      +'<div class="grid"><div class="cell"><b id="rtime"></b><span>Tiempo</span></div><div class="cell"><b id="rdist"></b><span>Km</span></div><div class="cell"><b id="rpace"></b><span>Ritmo actual</span></div><div class="cell"><b id="ravg"></b><span>Ritmo medio</span></div></div>'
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
  if (run.ref) markPlan(run.ref, run.id);
  await loadRuns();
  const got = badges(RUNS, S).filter(b => !badBefore.includes(b)).map(b => BADGES.find(x => x.id === b).name);
  const msgs = [];
  if (run.newRecords.length) msgs.push('¡Récord en '+run.newRecords.join(', ')+'!');
  if (got.length && RUNS.length > 1) msgs.push('Logro: '+got.join(', '));
  if (msgs.length) toast(msgs.join(' · '));
  render();
  return run;
}
function buildRun(r, meta){
  meta = r.meta || meta || {};
  return {id:'r'+r.start, start:r.start, name:meta.name || 'Carrera', ref:meta.ref || null, phases:meta.phases || [], dist:r.dist || 0, moving:r.moving || 0, elapsed:r.elapsed || 0,
    climb:Math.round(r.climb || 0), splits:r.splits || [], splitM:S.voice.split || 1000, laps:r.laps || [], results:r.results || [], track:r.track || [],
    shoe:(S.shoes.find(x => x.id === S.shoeDefault && !x.retired) || {}).id || null};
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
  let h = '<div class="head"><button class="btn ghost sm" data-act="dclose">← Volver</button><span class="grow"></span><button class="btn ghost sm" data-act="gpx">GPX</button><button class="btn ghost sm" data-act="drename">Nombre</button></div><div class="body">';
  h += '<div class="top"><span class="kick">'+fmtDate(r.start, {weekday:'long', day:'numeric', month:'long'})+' · '+new Date(r.start).toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})+'</span><h1>'+esc(r.name)+'</h1></div>';
  if (r.track.length > 1) h += '<div class="map" id="map"></div>';
  h += '<div class="stats"><div class="stat"><b>'+fmtKm(r.dist)+'</b><span>km</span></div><div class="stat"><b>'+fmtDur(r.moving)+'</b><span>tiempo</span></div><div class="stat"><b>'+fmtPace(paceOf(r.moving, r.dist))+'</b><span>ritmo /km</span></div></div>';
  h += '<div class="stats"><div class="stat"><b>'+fmtDur(r.elapsed || r.moving)+'</b><span>total con pausas</span></div><div class="stat"><b>'+(r.climb || 0)+'</b><span>m de subida</span></div><div class="stat"><b>'+Math.round(r.dist/1000*62)+'</b><span>kcal aprox.</span></div></div>';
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
  const alt = altSeries(r);
  if (alt.length > 4) h += '<div class="card"><h3>Altimetría</h3><canvas class="chart" id="altc"></canvas><p class="small muted">Altitud del GPS, suavizada: orientativa.</p></div>';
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
    h += '<div class="card"><h3>Parciales</h3><table class="tbl"><tr><th>'+(sm === 1000 ? 'Km' : sm === 1609 ? 'Milla' : 'Tramo')+'</th><th class="r">Ritmo</th><th style="width:40%"></th><th class="r">Tiempo</th></tr>';
    rows.forEach((x, i) => { const p = paces[i]; h += '<tr'+(p === best && !x.part ? ' class="best"' : '')+'><td>'+(x.part ? (sm === 1609 ? (x.n/1609).toFixed(2).replace('.', ',') : fmtKm(x.n, 2)) : sm === 1000 || sm === 1609 ? i+1 : fmtKm(x.n, 1))+'</td><td class="r">'+fmtPace(p)+'</td><td><div class="pbar" style="width:'+Math.max(4, Math.min(100, Math.round(30+70*(worst-p)/Math.max(1, worst-best))))+'%"></div></td><td class="r">'+fmtDur(x.ms)+'</td></tr>'; });
    h += '</table></div>';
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
}
function closeDetail(){ if (MAP){ MAP.remove(); MAP = null; } $('#detail').hidden = true; $('#detail').innerHTML = ''; DETAIL = null; }
function drawMap(r){
  if (!window.L || !$('#map')) return;
  MAP = L.map('map', {zoomControl:false, attributionControl:true});
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {subdomains:'abcd', maxZoom:19, attribution:'© OpenStreetMap © CARTO'}).addTo(MAP);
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
function drawChart(pts){
  const c = $('#chart'); if (!c) return;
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
    case 'fm': FREE.mode = v[0]; if ($('#fpace')) FREE.pace = $('#fpace').value; openFree(); break;
    case 'fz': FREE.z = v[0]; openFree(); break;
    case 'freego': if ($('#fpace')) FREE.pace = $('#fpace').value; startSession(freeSession(), null); break;
    case 'builder': openBuilder(); break;
    case 'bw': readBuilder(); B.wtype = v[0]; B.wval = v[0] === 'd' ? '400' : '1:00'; openBuilder(); break;
    case 'bsave': { const s = readBuilder(); S.custom.push({name:s.name, desc:s.desc, phases:s.phases}); save(); closeSheet(); render(); toast('Entreno guardado'); break; }
    case 'bgo': startSession(readBuilder(), null); break;
    case 'go': nsafe(T.go()); setTimeout(poll, 150); break;
    case 'lap': nsafe(T.lap()); setTimeout(poll, 150); break;
    case 'htab': HTAB = v[0]; render(); break;
    case 'htabgo': HTAB = v[0]; go('historial'); break;
    case 'chart': CHART = v[0]; render(); break;
    case 'every': S.voice.every = +v[0]; save(); render(); break;
    case 'rpe': RPE.note = $('#painnote') ? $('#painnote').value : RPE.note; RPE.rpe = +v[0]; drawRpe(); break;
    case 'pain': { RPE.note = $('#painnote') ? $('#painnote').value : RPE.note; const z = v[0], i = RPE.pain.indexOf(z); if (i >= 0) RPE.pain.splice(i, 1); else RPE.pain.push(z); drawRpe(); break; }
    case 'rpeskip': closeSheet(); break;
    case 'rpesave': {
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
  if (t.id === 'importf' && t.files[0]){
    try {
      const data = JSON.parse(await t.files[0].text());
      if (data.app !== 'tempo') throw new Error('No es una copia de Tempo');
      for (const r of data.runs || []) await DB.put(r);
      if (data.settings) S = Object.assign({}, DEF, data.settings, {voice:Object.assign({}, DEF.voice, data.settings.voice)});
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
if (APP) APP.addListener('resume', () => { T.state().then(s => { if (s && s.running && $('#run').hidden) openRun(); }).catch(() => {}); });
