/* Tempo · análisis: récords, predicción, carga y recuperación, resumen semanal y logros.
   Todo se calcula en el móvil a partir del historial. */
'use strict';
const DIST_REC = [
  {m:1000, name:'1K'}, {m:1609, name:'1 milla'}, {m:5000, name:'5K'}, {m:10000, name:'10K'},
  {m:21097, name:'Media maratón'}, {m:42195, name:'Maratón'}
];
const PAIN_ZONES = ['Rodilla', 'Tobillo', 'Gemelo', 'Aquiles', 'Tibia', 'Cadera', 'Pie', 'Isquio', 'Cuádriceps', 'Espalda'];

/* Distancia y tiempo acumulados a lo largo de la ruta (sin contar las pausas) */
function cumTrack(track){
  const out = [[0, 0]]; let d = 0, mv = 0;
  for (let i = 1; i < track.length; i++){
    const a = track[i-1], b = track[i];
    if ((a[4] || 0) !== (b[4] || 0)){ out.push([d, mv]); continue; }
    d += hav(a, b); mv += b[2]-a[2]; out.push([d, mv]);
  }
  return out;
}
/* Mejor tiempo en cada distancia dentro de una carrera (ventana deslizante sobre la ruta) */
function bestEfforts(run){
  const res = {};
  if (!run.track || run.track.length < 20) return res;
  const c = cumTrack(run.track), total = c[c.length-1][0];
  const scale = total > 0 && run.dist > 0 ? run.dist/total : 1;   // la distancia oficial es la del motor
  DIST_REC.forEach(r => {
    const need = r.m/scale;
    if (total < need*0.995) return;
    let best = Infinity, j = 0;
    for (let i = 0; i < c.length; i++){
      while (j < c.length && c[j][0]-c[i][0] < need) j++;
      if (j >= c.length) break;
      const a = c[j-1], b = c[j], f = (c[i][0]+need-a[0])/Math.max(0.01, b[0]-a[0]);
      const t = a[1]+(b[1]-a[1])*f-c[i][1];
      if (t > 0 && t < best) best = t;
    }
    if (best < Infinity && best/1000 > r.m/1000*150) res[r.m] = Math.round(best);   // filtra datos imposibles (< 2:30/km)
  });
  return res;
}
function records(runs){
  const rec = {};
  runs.forEach(r => { Object.keys(r.best || {}).forEach(m => { const t = r.best[m]; if (!rec[m] || t < rec[m].ms) rec[m] = {ms:t, id:r.id, start:r.start}; }); });
  return rec;
}
/* Predicción de tiempos (fórmula de Riegel) con tus mejores esfuerzos de los últimos 4 meses y tu marca */
function predict(runs, S){
  const since = Date.now()-120*864e5, src = [];
  runs.filter(r => r.start >= since).forEach(r => Object.keys(r.best || {}).forEach(m => src.push({m:+m, ms:r.best[m]})));
  if (S.t5k) src.push({m:5000, ms:S.t5k*1000});
  if (S.t10k) src.push({m:10000, ms:S.t10k*1000});
  const out = {};
  [5000, 10000, 21097, 42195].forEach(D => {
    let best = 0;
    src.forEach(s => { if (s.m < Math.max(1000, D/8)) return; const t = s.ms*Math.pow(D/s.m, 1.06); if (!best || t < best) best = t; });
    if (best) out[D] = Math.round(best);
  });
  return out;
}

/* Carga de cada carrera: minutos × esfuerzo percibido (1-10). Sin RPE, se estima por el tipo de sesión. */
function rpeOf(r){
  if (r.rpe) return r.rpe;
  if ((r.phases || []).some(p => p.kind === 'work')) return 7;
  return r.moving > 75*60000 ? 6 : 4;
}
function loadOf(r){ return Math.round(r.moving/60000*rpeOf(r)); }
function loadState(runs){
  const now = Date.now(), d7 = now-7*864e5, d28 = now-28*864e5;
  const acute = runs.filter(r => r.start >= d7).reduce((a, r) => a+loadOf(r), 0);
  const chronic = runs.filter(r => r.start >= d28).reduce((a, r) => a+loadOf(r), 0)/4;
  const first = runs.length ? runs[runs.length-1].start : now;
  const enough = now-first >= 14*864e5 && chronic > 0;
  const ratio = enough ? acute/chronic : 0;
  let state = 'nodata', txt = 'Con 2 semanas de carreras te diré si tu carga es buena.';
  if (enough){
    if (ratio < 0.8){ state = 'low'; txt = 'Carga baja: vas por debajo de lo habitual. Buen momento para apretar un poco.'; }
    else if (ratio <= 1.3){ state = 'ok'; txt = 'Carga óptima: estás entrenando en la zona buena.'; }
    else if (ratio <= 1.5){ state = 'high'; txt = 'Carga alta: esta semana vas por encima de lo habitual. Vigila las sensaciones.'; }
    else { state = 'risk'; txt = 'Carga muy alta: has subido demasiado rápido y aumenta el riesgo de lesión. Mete días suaves.'; }
  }
  // Recuperación: horas desde la última sesión dura
  const hard = runs.find(r => rpeOf(r) >= 7);
  const hoursHard = hard ? (now-hard.start-hard.moving)/36e5 : 999;
  // Subida de km: esta semana frente a la media de las 3 anteriores
  const ws = weekStart(now), wk = i => runs.filter(r => r.start >= ws-i*7*864e5 && r.start < ws-(i-1)*7*864e5).reduce((a, r) => a+r.dist, 0);
  const thisKm = runs.filter(r => r.start >= ws).reduce((a, r) => a+r.dist, 0), prev3 = (wk(1)+wk(2)+wk(3))/3;
  const jump = prev3 > 5000 && thisKm > prev3*1.3;
  return {acute, chronic:Math.round(chronic), ratio, state, txt, hoursHard, jump, thisKm, prev3};
}

/* Resumen de una semana en lenguaje claro */
function weekSummary(runs, S, wsStart){
  const we = wsStart+7*864e5, wr = runs.filter(r => r.start >= wsStart && r.start < we);
  const pr = runs.filter(r => r.start >= wsStart-7*864e5 && r.start < wsStart);
  if (!wr.length) return null;
  const km = wr.reduce((a, r) => a+r.dist, 0), pkm = pr.reduce((a, r) => a+r.dist, 0), ms = wr.reduce((a, r) => a+r.moving, 0);
  const lines = [];
  lines.push('Corriste '+fmtKm(km, 1)+' km en '+wr.length+(wr.length === 1 ? ' salida' : ' salidas')+' ('+fmtHM(ms)+').');
  if (pkm > 0){
    const ch = Math.round((km-pkm)/pkm*100);
    if (ch > 30) lines.push('Son un '+ch+' % más que la semana anterior: es un salto grande; la próxima conviene no subir más.');
    else if (ch > 5) lines.push('Un '+ch+' % más que la semana anterior: subida razonable.');
    else if (ch < -20) lines.push('Un '+(-ch)+' % menos que la anterior: semana de descarga o de poco tiempo.');
    else lines.push('Volumen parecido a la semana anterior.');
  }
  // Ritmo en rodajes suaves: si baja con el mismo esfuerzo, estás mejorando
  const easy = list => list.filter(r => !(r.phases || []).some(p => p.kind === 'work') && r.dist > 2000);
  const ep = list => { const e = easy(list); const d = e.reduce((a, r) => a+r.dist, 0); return d ? e.reduce((a, r) => a+r.moving, 0)/d : 0; };
  const now4 = ep(wr), before = ep(runs.filter(r => r.start >= wsStart-28*864e5 && r.start < wsStart));
  if (now4 && before){
    const diff = Math.round(before-now4);
    if (diff >= 5) lines.push('Tus rodajes van '+diff+' s/km más rápidos que el mes anterior: señal de que mejoras.');
    else if (diff <= -8) lines.push('Tus rodajes van '+(-diff)+' s/km más lentos que el mes anterior: puede ser cansancio, calor o rutas con más cuestas.');
  }
  const rp = wr.filter(r => r.rpe);
  if (rp.length){
    const avg = rp.reduce((a, r) => a+r.rpe, 0)/rp.length;
    lines.push('Esfuerzo medio '+avg.toFixed(1).replace('.', ',')+' de 10'+(avg >= 7.5 ? ': semana dura, recupera bien.' : avg <= 4 ? ': semana cómoda.' : '.'));
  }
  const pain = wr.filter(r => r.pain && r.pain.length);
  if (pain.length){ const z = {}; pain.forEach(r => r.pain.forEach(p => z[p] = (z[p] || 0)+1)); lines.push('Molestias: '+Object.keys(z).map(k => k.toLowerCase()+(z[k] > 1 ? ' ('+z[k]+' veces)' : '')).join(', ')+'.'); }
  const recs = wr.filter(r => r.newRecords && r.newRecords.length);
  if (recs.length) lines.push('Récords nuevos: '+[].concat.apply([], recs.map(r => r.newRecords)).join(', ')+'. ¡Bien!');
  return lines;
}

/* Patrones de molestias de los últimos 60 días */
function painPatterns(runs, shoes){
  const since = Date.now()-60*864e5, z = {};
  runs.filter(r => r.start >= since && r.pain && r.pain.length).forEach(r => r.pain.forEach(p => { (z[p] = z[p] || []).push(r); }));
  return Object.keys(z).sort((a, b) => z[b].length-z[a].length).map(k => {
    const list = z[k], n = list.length, out = {zone:k, n, last:list[0].start, notes:[]};
    const longs = list.filter(r => r.moving > 70*60000).length, quality = list.filter(r => (r.phases || []).some(p => p.kind === 'work')).length;
    if (n >= 2 && longs/n >= 0.6) out.notes.push('sobre todo tras tiradas largas');
    if (n >= 2 && quality/n >= 0.6) out.notes.push('sobre todo tras series o umbral');
    const sh = {}; list.forEach(r => { if (r.shoe) sh[r.shoe] = (sh[r.shoe] || 0)+1; });
    const top = Object.keys(sh).sort((a, b) => sh[b]-sh[a])[0];
    if (n >= 2 && top && sh[top]/n >= 0.75){ const s = (shoes || []).find(x => x.id === top); if (s) out.notes.push('casi siempre con '+s.name); }
    if (n >= 3) out.notes.push('se repite: si no mejora, consulta a un fisio');
    return out;
  });
}

/* Logros */
const BADGES = [
  {id:'first', name:'Primera carrera', test:(R) => R.length >= 1},
  {id:'r10', name:'10 carreras', test:(R) => R.length >= 10},
  {id:'r50', name:'50 carreras', test:(R) => R.length >= 50},
  {id:'r100', name:'100 carreras', test:(R) => R.length >= 100},
  {id:'d5', name:'Primeros 5 km seguidos', test:(R) => R.some(r => r.dist >= 5000)},
  {id:'d10', name:'Primeros 10 km', test:(R) => R.some(r => r.dist >= 10000)},
  {id:'d15', name:'15 km en una salida', test:(R) => R.some(r => r.dist >= 15000)},
  {id:'d21', name:'Media maratón', test:(R) => R.some(r => r.dist >= 21097)},
  {id:'d42', name:'Maratón', test:(R) => R.some(r => r.dist >= 42195)},
  {id:'t50', name:'50 km acumulados', test:(R, t) => t >= 50000},
  {id:'t100', name:'100 km acumulados', test:(R, t) => t >= 100000},
  {id:'t250', name:'250 km acumulados', test:(R, t) => t >= 250000},
  {id:'t500', name:'500 km acumulados', test:(R, t) => t >= 500000},
  {id:'t1000', name:'1.000 km acumulados', test:(R, t) => t >= 1000000},
  {id:'sub25', name:'5K en menos de 25 minutos', test:(R) => R.some(r => r.best && r.best[5000] && r.best[5000] < 25*60000)},
  {id:'sub20', name:'5K en menos de 20 minutos', test:(R) => R.some(r => r.best && r.best[5000] && r.best[5000] < 20*60000)},
  {id:'sub50', name:'10K en menos de 50 minutos', test:(R) => R.some(r => r.best && r.best[10000] && r.best[10000] < 50*60000)},
  {id:'sub45', name:'10K en menos de 45 minutos', test:(R) => R.some(r => r.best && r.best[10000] && r.best[10000] < 45*60000)},
  {id:'early', name:'Madrugador: antes de las 7:00', test:(R) => R.some(r => new Date(r.start).getHours() < 7)},
  {id:'night', name:'Nocturno: después de las 21:00', test:(R) => R.some(r => new Date(r.start).getHours() >= 21)},
  {id:'streak4', name:'4 semanas seguidas con 2+ salidas', test:(R) => streakWeeks(R) >= 4},
  {id:'streak12', name:'12 semanas seguidas con 2+ salidas', test:(R) => streakWeeks(R) >= 12},
  {id:'climb', name:'300 m de subida en una salida', test:(R) => R.some(r => (r.climb || 0) >= 300)},
  {id:'plan', name:'Plan completado', test:(R, t, S) => (S.plansDone || 0) >= 1}
];
function streakWeeks(R){
  let best = 0, cur = 0, ws = weekStart(Date.now());
  for (let i = 0; i < 104; i++){
    const a = ws-i*7*864e5, n = R.filter(r => r.start >= a && r.start < a+7*864e5).length;
    if (n >= 2){ cur++; best = Math.max(best, cur); } else if (i > 0) cur = 0;
  }
  return best;
}
function badges(R, S){ const t = R.reduce((a, r) => a+r.dist, 0); return BADGES.filter(b => b.test(R, t, S)).map(b => b.id); }

/* Gráfico de barras (km por semana o por mes) */
function drawBars(c, labels, values, hiIdx){
  if (!c) return;
  const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  c.width = W*dpr; c.height = H*dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const max = Math.max(1, Math.max.apply(null, values)), n = values.length, bw = (W-8)/n, B = 18, T = 16;
  g.font = '10px Barlow, sans-serif'; g.textAlign = 'center';
  values.forEach((v, i) => {
    const h = (H-B-T)*v/max, x = 4+i*bw;
    g.fillStyle = i === hiIdx ? '#C6F432' : 'rgba(198,244,50,.45)';
    g.fillRect(x+bw*0.15, H-B-h, bw*0.7, Math.max(v ? 2 : 0, h));
    g.fillStyle = '#A3A39A'; g.fillText(labels[i], x+bw/2, H-5);
    if (v) { g.fillStyle = '#EFEFE8'; g.fillText(v >= 100 ? Math.round(v) : String(Math.round(v*10)/10).replace('.', ','), x+bw/2, H-B-h-4); }
  });
}
/* Perfil de altimetría: altitud suavizada a lo largo de la distancia */
function altSeries(run){
  const t = run.track || []; if (t.length < 20 || !t.some(p => p[3])) return [];
  const c = cumTrack(t), raw = t.map((p, i) => [c[i][0], p[3]]).filter(p => p[1]);
  const k = 7, out = [];
  for (let i = 0; i < raw.length; i++){ let s = 0, n = 0; for (let j = Math.max(0, i-k); j <= Math.min(raw.length-1, i+k); j++){ s += raw[j][1]; n++; } out.push([raw[i][0], s/n]); }
  return out;
}
function drawAlt(c, pts){
  if (!c || pts.length < 2) return;
  const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  c.width = W*dpr; c.height = H*dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  let lo = Math.min.apply(null, pts.map(p => p[1])), hi = Math.max.apply(null, pts.map(p => p[1]));
  if (hi-lo < 20){ const m = (hi+lo)/2; lo = m-10; hi = m+10; }
  const maxX = pts[pts.length-1][0], L0 = 34, B0 = 16;
  const X = x => L0+(W-L0-6)*x/maxX, Y = a => 6+(H-6-B0)*(1-(a-lo)/(hi-lo));
  g.font = '11px Barlow, sans-serif'; g.fillStyle = '#A3A39A'; g.strokeStyle = '#2C2C2C';
  [lo, hi].forEach(a => { const y = Y(a); g.beginPath(); g.moveTo(L0, y); g.lineTo(W, y); g.stroke(); g.fillText(Math.round(a)+' m', 0, y+4); });
  const km = maxX >= 6000 ? 2000 : 1000;
  for (let k = km; k < maxX; k += km) g.fillText(String(k/1000), X(k)-3, H-3);
  g.beginPath(); pts.forEach((p, i) => { const x = X(p[0]), y = Y(p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = '#6EC4FF'; g.lineWidth = 2; g.stroke();
  g.lineTo(X(maxX), H-B0); g.lineTo(X(pts[0][0]), H-B0); g.closePath(); g.fillStyle = 'rgba(110,196,255,.14)'; g.fill();
}

/* Calorías sin pulsómetro.
   Gasto del ejercicio: ecuaciones metabólicas del ACSM (andar y correr, con la pendiente de cada tramo).
   Totales = ejercicio + lo que gastarías en reposo (Mifflin-St Jeor, con peso, altura, edad y sexo).
   Netas = solo lo que gastaste por moverte. */
function bmrDay(b){ if (!b || !b.kg || !b.cm || !b.age) return 0; return 10*b.kg+6.25*b.cm-5*b.age+(b.sex === 'f' ? -161 : 5); }
function vo2Net(vMs, grade){ // ml/kg/min por encima del reposo
  const v = vMs*60, g = Math.max(0, grade || 0);
  const walk = 0.1*v+1.8*v*g, run = 0.2*v+0.9*v*g;
  if (v <= 100) return walk;
  if (v >= 134) return run;
  const f = (v-100)/34; return walk*(1-f)+run*f;
}
function calories(run, body){
  const kg = body && body.kg ? body.kg : 0;
  if (!kg || !run.dist) return null;
  let net = 0;
  const t = run.track || [];
  if (t.length > 20){
    const c = cumTrack(t), k = c[c.length-1][0] > 0 ? run.dist/c[c.length-1][0] : 1;
    let i0 = 0;
    for (let i = 1; i < c.length; i++){
      const dd = (c[i][0]-c[i0][0])*k, dt = c[i][1]-c[i0][1];
      if (dd < 100 && i < c.length-1) continue;
      if (dt > 0 && dd > 0){
        const x0 = c[i0][0]*k, x1 = c[i][0]*k;
        let g = 0;
        if (run.dem) g = (demAt(run.dem, x1)-demAt(run.dem, x0))/dd;
        else if (t[i][3] && t[i0][3]) g = Math.max(-0.15, Math.min(0.15, (t[i][3]-t[i0][3])/dd));
        net += vo2Net(dd/(dt/1000), g)*kg/1000*5*(dt/60000);
      }
      i0 = i;
    }
    const covered = c[c.length-1][1];
    if (covered < run.moving*0.8) net *= run.moving/Math.max(1, covered);
  } else net = vo2Net(run.dist/(run.moving/1000), 0)*kg/1000*5*(run.moving/60000);
  const bmr = bmrDay(body), rest = bmr ? bmr/1440*(run.moving/60000) : 3.5*kg/1000*5*(run.moving/60000);
  return {net:Math.round(net), total:Math.round(net+rest), perKm:Math.round((net+rest)/(run.dist/1000)), full:!!bmr};
}
