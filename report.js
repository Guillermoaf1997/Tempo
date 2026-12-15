/* Tempo · reporte completo de una carrera: páginas dibujadas en el móvil y unidas en un PDF (o una imagen). */
'use strict';
const RP = {W:1240, H:1754, M:72, bg:'#0C0C0C', card:'#151515', line:'#2C2C2C', ink:'#EFEFE8', mute:'#A3A39A', acc:'#C6F432', blue:'#6EC4FF', warn:'#FFB547', red:'#FF7A66'};
let RPpages = [], g = null, ry = 0;

function rpNewPage(){
  const c = document.createElement('canvas'); c.width = RP.W; c.height = RP.H;
  g = c.getContext('2d'); g.fillStyle = RP.bg; g.fillRect(0, 0, RP.W, RP.H);
  RPpages.push(c); ry = RP.M;
}
function rpNeed(h){ if (ry+h > RP.H-RP.M-40) rpNewPage(); }
function rpText(t, x, y, font, color, align){ g.font = font; g.fillStyle = color || RP.ink; g.textAlign = align || 'left'; g.textBaseline = 'alphabetic'; g.fillText(t, x, y); }
function rpWrap(t, x, w, font, color, lh){
  g.font = font; const words = String(t).split(' '); let line = '';
  words.forEach(wd => { const test = line ? line+' '+wd : wd; if (g.measureText(test).width > w && line){ rpNeed(lh); rpText(line, x, ry+lh*0.75, font, color); ry += lh; line = wd; } else line = test; });
  if (line){ rpNeed(lh); rpText(line, x, ry+lh*0.75, font, color); ry += lh; }
}
function rpTitle(t){ rpNeed(90); ry += 26; rpText(t.toUpperCase(), RP.M, ry+40, '44px Anton', RP.acc); ry += 62; }
function rpRound(x, y, w, h, r, fill, stroke){ g.beginPath(); g.moveTo(x+r, y); g.arcTo(x+w, y, x+w, y+h, r); g.arcTo(x+w, y+h, x, y+h, r); g.arcTo(x, y+h, x, y, r); g.arcTo(x, y, x+w, y, r); g.closePath(); if (fill){ g.fillStyle = fill; g.fill(); } if (stroke){ g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); } }
function rpStats(items, cols){
  cols = cols || 3; const gap = 16, w = (RP.W-2*RP.M-gap*(cols-1))/cols, h = 128;
  for (let i = 0; i < items.length; i += cols){
    rpNeed(h+gap);
    items.slice(i, i+cols).forEach((it, k) => {
      const x = RP.M+k*(w+gap);
      rpRound(x, ry, w, h, 18, RP.card, RP.line);
      let font = 60; g.font = font+'px Anton'; while (g.measureText(it[0]).width > w-24 && font > 30){ font -= 4; g.font = font+'px Anton'; }
      rpText(it[0], x+w/2, ry+72, font+'px Anton', it[2] || RP.ink, 'center');
      rpText(it[1].toUpperCase(), x+w/2, ry+106, '500 21px Oswald', RP.mute, 'center');
    });
    ry += h+gap;
  }
}
function rpTable(head, rows, widths, aligns, colors){
  const x0 = RP.M, tw = RP.W-2*RP.M, rh = 44;
  const header = () => { rpNeed(rh*2); let x = x0; head.forEach((t, i) => { const w = widths[i]*tw; rpText(t.toUpperCase(), aligns[i] === 'right' ? x+w-8 : x+8, ry+30, '500 20px Oswald', RP.mute, aligns[i]); x += w; }); ry += rh; g.fillStyle = RP.line; g.fillRect(x0, ry-4, tw, 2); };
  header();
  rows.forEach((row, ri) => {
    if (ry+rh > RP.H-RP.M-40){ rpNewPage(); header(); }
    let x = x0;
    row.forEach((t, i) => { const w = widths[i]*tw; rpText(String(t), aligns[i] === 'right' ? x+w-8 : x+8, ry+30, '500 25px Barlow', (colors && colors[ri] && colors[ri][i]) || RP.ink, aligns[i]); x += w; });
    ry += rh; g.fillStyle = RP.line; g.fillRect(x0, ry-4, tw, 1);
  });
  ry += 10;
}
function rpImage(c, h){ rpNeed(h+20); const w = RP.W-2*RP.M; rpRound(RP.M, ry, w, h, 18, RP.card, RP.line); g.save(); g.beginPath(); g.rect(RP.M+2, ry+2, w-4, h-4); g.clip(); g.drawImage(c, RP.M+12, ry+12, w-24, h-24); g.restore(); ry += h+20; }

/* Gráficas: se dibujan en un lienzo fuera de la pantalla con las mismas funciones de la app */
function rpChart(fn, h){
  // Se dibuja a la mitad de tamaño y se amplía al pegarla: así los textos de los ejes se leen bien en el PDF
  const cw = 560, chh = Math.round((h-24)*560/1072);
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-5000px;top:0;width:'+cw+'px;height:'+chh+'px';
  const c = document.createElement('canvas'); c.style.cssText = 'width:'+cw+'px;height:'+chh+'px;display:block'; box.appendChild(c); document.body.appendChild(box);
  try { fn(c); } catch(e){}
  box.remove();
  return c;
}
function lineChart(c, pts, color, fmtY, invert){
  const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight; c.width = W*dpr; c.height = H*dpr;
  const x = c.getContext('2d'); x.scale(dpr, dpr);
  const ys = pts.map(p => p[1]).sort((a, b) => a-b); let lo = ys[Math.floor(ys.length*0.02)], hi = ys[Math.ceil(ys.length*0.98)-1];
  if (hi-lo < 6){ lo -= 3; hi += 3; }
  const maxX = pts[pts.length-1][0], L0 = 54, B0 = 22;
  const X = v => L0+(W-L0-8)*v/maxX, Y = v => { const f = (Math.min(hi, Math.max(lo, v))-lo)/(hi-lo); return 8+(H-8-B0)*(invert ? f : 1-f); };
  x.font = '15px Barlow, sans-serif'; x.fillStyle = '#A3A39A'; x.strokeStyle = '#2C2C2C';
  [lo, (lo+hi)/2, hi].forEach(v => { const yy = Y(v); x.beginPath(); x.moveTo(L0, yy); x.lineTo(W, yy); x.stroke(); x.fillText(fmtY(v), 2, yy+5); });
  const km = maxX >= 10000 ? 2000 : 1000; for (let k = km; k < maxX; k += km) x.fillText(String(k/1000), X(k)-4, H-4);
  x.beginPath(); pts.forEach((p, i) => { const a = X(p[0]), b = Y(p[1]); i ? x.lineTo(a, b) : x.moveTo(a, b); }); x.strokeStyle = color; x.lineWidth = 2.5; x.stroke();
}
function trackSeries(run, idx){
  const t = run.track || [], c = cumTrack(t), k = c.length && c[c.length-1][0] ? run.dist/c[c.length-1][0] : 1, out = [];
  t.forEach((p, i) => { if (p[idx] > 0) out.push([c[i][0]*k, p[idx]]); });
  if (out.length < 10) return [];
  const sm = []; for (let i = 0; i < out.length; i++){ let s = 0, n = 0; for (let j = Math.max(0, i-5); j <= Math.min(out.length-1, i+5); j++){ s += out[j][1]; n++; } sm.push([out[i][0], s/n]); }
  return sm;
}

/* Mapa del recorrido: teselas de Esri y la ruta coloreada por ritmo, con los km marcados */
function rpLoadImg(src){ return new Promise(ok => { const im = new Image(); im.crossOrigin = 'anonymous'; const t = setTimeout(() => ok(null), 7000); im.onload = () => { clearTimeout(t); ok(im); }; im.onerror = () => { clearTimeout(t); ok(null); }; im.src = src; }); }
async function rpMap(run, W, H, tiles){
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#141414'; x.fillRect(0, 0, W, H);
  const t = run.track || []; if (t.length < 2) return c;
  const proj = (lat, lon, z) => { const n = 256*Math.pow(2, z), s = Math.sin(lat*Math.PI/180); return [(lon+180)/360*n, (0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n]; };
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  t.forEach(p => { la0 = Math.min(la0, p[0]); la1 = Math.max(la1, p[0]); lo0 = Math.min(lo0, p[1]); lo1 = Math.max(lo1, p[1]); });
  let z = 16;
  for (; z > 3; z--){ const a = proj(la1, lo0, z), b = proj(la0, lo1, z); if (b[0]-a[0] < W-120 && b[1]-a[1] < H-120) break; }
  const a = proj(la1, lo0, z), b = proj(la0, lo1, z), ox = (a[0]+b[0])/2-W/2, oy = (a[1]+b[1])/2-H/2;
  const P = p => { const q = proj(p[0], p[1], z); return [q[0]-ox, q[1]-oy]; };
  if (tiles){
    const tx0 = Math.floor(ox/256), ty0 = Math.floor(oy/256), tx1 = Math.floor((ox+W)/256), ty1 = Math.floor((oy+H)/256), jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) ['World_Dark_Gray_Base', 'World_Dark_Gray_Reference'].forEach((l, li) => jobs.push(rpLoadImg('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/'+l+'/MapServer/tile/'+z+'/'+ty+'/'+tx).then(im => ({im, tx, ty, li}))));
    const res = await Promise.all(jobs);
    [0, 1].forEach(li => res.filter(r => r.li === li && r.im).forEach(r => x.drawImage(r.im, r.tx*256-ox, r.ty*256-oy)));
    try { x.getImageData(0, 0, 1, 1); } catch(e){ return rpMap(run, W, H, false); }
  }
  // Ritmo por tramos de ~100 m para colorear la ruta
  const cum = cumTrack(t), seg = []; let i0 = 0;
  for (let i = 1; i < t.length; i++){ if ((t[i][4] || 0) !== (t[i0][4] || 0)){ i0 = i; continue; } const dd = cum[i][0]-cum[i0][0]; if (dd >= 100 || i === t.length-1){ if (dd > 5) seg.push({a:i0, b:i, pace:(cum[i][1]-cum[i0][1])/dd}); i0 = i; } }
  const ps = seg.map(s => s.pace).filter(p => p > 120 && p < 1200).sort((p, q) => p-q);
  const fast = ps[Math.floor(ps.length*0.1)] || 300, slow = ps[Math.floor(ps.length*0.9)] || 400;
  const col = p => { const f = Math.max(0, Math.min(1, (p-fast)/Math.max(1, slow-fast))); const A = [198, 244, 50], B = [110, 196, 255]; return 'rgb('+A.map((v, k) => Math.round(v+(B[k]-v)*f)).join(',')+')'; };
  x.lineCap = 'round'; x.lineJoin = 'round';
  const path = (s) => { x.beginPath(); for (let i = s.a; i <= s.b; i++){ const q = P(t[i]); i === s.a ? x.moveTo(q[0], q[1]) : x.lineTo(q[0], q[1]); } };
  seg.forEach(s => { path(s); x.strokeStyle = 'rgba(0,0,0,.75)'; x.lineWidth = 13; x.stroke(); });
  seg.forEach(s => { path(s); x.strokeStyle = col(s.pace); x.lineWidth = 7; x.stroke(); });
  // Marcas de cada km
  const k = cum[cum.length-1][0] ? run.dist/cum[cum.length-1][0] : 1, step = run.dist > 25000 ? 5000 : run.dist > 12000 ? 2000 : 1000;
  for (let m = step, j = 0; m < run.dist; m += step){
    while (j < cum.length-1 && cum[j][0]*k < m) j++;
    const q = P(t[j]); x.beginPath(); x.arc(q[0], q[1], 17, 0, 7); x.fillStyle = '#0C0C0C'; x.fill(); x.strokeStyle = '#EFEFE8'; x.lineWidth = 2; x.stroke();
    x.font = '600 17px Oswald, sans-serif'; x.fillStyle = '#EFEFE8'; x.textAlign = 'center'; x.fillText(String(m/1000), q[0], q[1]+6);
  }
  const dot = (p, fill) => { const q = P(p); x.beginPath(); x.arc(q[0], q[1], 12, 0, 7); x.fillStyle = fill; x.fill(); x.strokeStyle = '#0C0C0C'; x.lineWidth = 4; x.stroke(); };
  dot(t[0], '#C6F432'); dot(t[t.length-1], '#FF7A66');
  // Leyenda
  x.fillStyle = 'rgba(12,12,12,.8)'; x.fillRect(16, H-58, 330, 42);
  const gr = x.createLinearGradient(30, 0, 150, 0); gr.addColorStop(0, '#C6F432'); gr.addColorStop(1, '#6EC4FF'); x.fillStyle = gr; x.fillRect(30, H-42, 120, 10);
  x.font = '16px Barlow, sans-serif'; x.fillStyle = '#EFEFE8'; x.textAlign = 'left'; x.fillText('rápido '+fmtPace(fast)+'  →  lento '+fmtPace(slow), 160, H-31);
  x.textAlign = 'right'; x.fillStyle = '#A3A39A'; x.font = '14px Barlow, sans-serif'; x.fillText(tiles ? 'Mapa: Esri, © OpenStreetMap' : 'Sin conexión: solo la ruta', W-12, H-12);
  return c;
}

/* PDF mínimo: cada página es una imagen JPEG a tamaño A4 */
function rpPdf(pages){
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const add = b => { if (typeof b === 'string') b = enc.encode(b); parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; add(n+' 0 obj\n'); body(); add('\nendobj\n'); };
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length, kids = [];
  for (let i = 0; i < n; i++) kids.push((3+i*3)+' 0 R');
  obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => add('<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+n+' >>'));
  pages.forEach((c, i) => {
    const pg = 3+i*3, ct = pg+1, im = pg+2;
    const jpg = Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.86).split(',')[1]), ch => ch.charCodeAt(0));
    const cs = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';
    obj(pg, () => add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 '+im+' 0 R >> >> /Contents '+ct+' 0 R >>'));
    obj(ct, () => add('<< /Length '+cs.length+' >>\nstream\n'+cs+'\nendstream'));
    obj(im, () => { add('<< /Type /XObject /Subtype /Image /Width '+c.width+' /Height '+c.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpg.length+' >>\nstream\n'); add(jpg); add('\nendstream'); });
  });
  const xref = len, total = 3+n*3;
  let x = 'xref\n0 '+total+'\n0000000000 65535 f \n';
  for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0')+' 00000 n \n';
  add(x+'trailer\n<< /Size '+total+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  const out = new Uint8Array(len); let p = 0; parts.forEach(b => { out.set(b, p); p += b.length; }); return out;
}

/* ====== El reporte ====== */
let REPORT = null;
async function makeReport(run){
  sheet('<h2>Preparando el reporte…</h2><p class="sub">Dibujando el mapa y las gráficas.</p>');
  try { await Promise.all(['44px Anton', '60px Anton', '500 21px Oswald', '600 17px Oswald', '500 25px Barlow', '25px Barlow'].map(f => document.fonts.load(f))); } catch(e){}
  if (!run.dem || !run.weather){ await Promise.all([fetchDem(run), fetchWeather(run)]); try { await DB.put(run); } catch(e){} }
  RPpages = []; rpNewPage();
  const kc = calories(run, S.body), hz = hrZones(), shoe = S.shoes.find(x => x.id === run.shoe);
  const pace = paceOf(run.moving, run.dist), up = run.dem ? run.dem.gain : (run.climb || 0), down = run.dem ? run.dem.loss : (run.descent || 0);
  // Cabecera
  rpText('TEM', RP.M, ry+46, '48px Anton', RP.ink); g.font = '48px Anton'; rpText('PO', RP.M+g.measureText('TEM').width, ry+46, '48px Anton', RP.acc);
  rpText('REPORTE DE CARRERA', RP.W-RP.M, ry+40, '500 24px Oswald', RP.mute, 'right');
  ry += 84;
  const d = new Date(run.start);
  rpText((d.toLocaleDateString('es-ES', {weekday:'long', day:'numeric', month:'long', year:'numeric'})+' · '+d.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'})).toUpperCase(), RP.M, ry+24, '500 24px Oswald', RP.acc);
  ry += 34; g.font = '76px Anton'; rpWrap(run.name.toUpperCase(), RP.M, RP.W-2*RP.M, '76px Anton', RP.ink, 84); ry += 10;
  // Mapa
  if ((run.track || []).length > 1){ const m = await rpMap(run, 1072, 660, navigator.onLine !== false); rpImage(m, 684); }
  // Datos principales
  const st = [[fmtKm(run.dist), 'kilómetros', RP.acc], [fmtDur(run.moving), 'tiempo en movimiento'], [fmtPace(pace), 'ritmo medio /km']];
  if (run.dem || run.weather) st.push([fmtPace(eqPace(run, pace, 0, run.dist)), 'ritmo en llano'+(run.weather ? ' y 15 °C' : '')]);
  st.push(['+'+up+' / -'+down, 'desnivel (m)'], [fmtDur(run.elapsed || run.moving), 'tiempo total']);
  if (kc) st.push([String(kc.total), 'kcal totales'], [String(kc.net), 'kcal netas'], [String(kc.perKm), 'kcal por km']);
  if (run.hrAvg) st.push([String(run.hrAvg), 'pulso medio'], [String(run.hrMax), 'pulso máximo']);
  if (run.cadAvg) st.push([String(run.cadAvg), 'pasos por minuto']);
  if (run.weather) st.push([Math.round(run.weather.t)+'°', 'temperatura']);
  rpStats(st, 3);
  // Contexto
  rpTitle('La sesión');
  const ctx = [];
  if (run.ref && run.ref.plan){ const p = planById(run.ref.plan); if (p) ctx.push('Plan '+p.name+': semana '+(run.ref.w+1)+', sesión '+(run.ref.s+1)+'.'); }
  if (run.ref && run.ref.asc){ const a = ascById(run.ref.asc); if (a) ctx.push('Ascenso '+a.name+', semana '+run.ref.wk+'.'); }
  if ((run.phases || []).length > 1) ctx.push('Entreno de '+run.phases.length+' fases.');
  if (run.ghostOf){ const gr = RUNS.find(x => x.id === run.ghostOf); if (gr) ctx.push('Contra el fantasma de la carrera del '+fmtDate(gr.start, {day:'numeric', month:'long'})+'.'); }
  ctx.push(run.rpe ? 'Esfuerzo percibido: '+run.rpe+' de 10 ('+RPE_TXT[run.rpe].toLowerCase()+').' : 'Esfuerzo percibido: sin anotar.');
  ctx.push(run.pain && run.pain.length ? 'Molestias: '+run.pain.join(', ').toLowerCase()+(run.painNote ? ' ('+run.painNote+')' : '')+'.' : 'Sin molestias anotadas.');
  if (shoe) ctx.push('Zapatillas: '+shoe.name+' ('+Math.round(shoeKm(shoe)/1000)+' km en total).');
  if (run.weather) ctx.push('Tiempo: '+Math.round(run.weather.t)+' °C, punto de rocío '+Math.round(run.weather.td)+' °C'+(heatPct(run.weather.t, run.weather.td) > 0 ? '; el calor frenó cerca de un '+(heatPct(run.weather.t, run.weather.td)*100).toFixed(1).replace('.', ',')+' %.' : '; sin efecto del calor.'));
  ctx.push('Desnivel '+(run.dem ? 'corregido con mapa de relieve.' : run.baro ? 'medido con el barómetro.' : 'estimado con el GPS (orientativo).'));
  if (kc) ctx.push('Calorías: ecuaciones del ACSM con la pendiente de cada tramo'+(kc.full ? ' y metabolismo basal de Mifflin-St Jeor' : '')+'. Netas = solo lo que gastaste por correr.');
  if (run.newRecords && run.newRecords.length) ctx.push('Récord personal en '+run.newRecords.join(', ')+'.');
  ctx.forEach(l => rpWrap('• '+l, RP.M, RP.W-2*RP.M, '27px Barlow', RP.ink, 40));
  // Gráficas
  const ps = paceSeries(run), al = run.dem ? run.dem.d.map((x, i) => [x, run.dem.e[i]]) : altSeries(run), hs = trackSeries(run, 5), cs = trackSeries(run, 6);
  if (ps.length > 4 || al.length > 4 || hs.length || cs.length) rpTitle('Gráficas');
  const graf = (name, fn) => { rpNeed(330); rpText(name.toUpperCase(), RP.M, ry+28, '500 24px Oswald', RP.mute); ry += 40; rpImage(rpChart(fn, 270), 270); };
  if (ps.length > 4) graf('Ritmo (/km)', c => drawChart(ps, c));
  if (al.length > 4) graf('Altimetría (m)', c => drawAlt(c, al));
  if (hs.length) graf('Pulso (ppm)', c => lineChart(c, hs, RP.red, v => String(Math.round(v))));
  if (cs.length) graf('Cadencia (pasos/min)', c => lineChart(c, cs, RP.blue, v => String(Math.round(v))));
  if (run.zones && run.zones.some(z => z > 0)){
    rpTitle('Zonas de pulso');
    const tot = run.zones.reduce((a, b) => a+b, 0), cols = [RP.blue, '#7FD9A0', RP.acc, RP.warn, RP.red];
    run.zones.forEach((z, i) => { rpNeed(46); rpText('Z'+(i+1)+(hz ? ' · '+hz[i][0]+'-'+hz[i][1] : ''), RP.M, ry+30, '500 24px Oswald', RP.ink); const bx = RP.M+260, bw = RP.W-2*RP.M-260-150; rpRound(bx, ry+10, bw, 24, 8, RP.card); if (z) rpRound(bx, ry+10, Math.max(10, bw*z/tot), 24, 8, cols[i]); rpText(fmtDur(z)+'  '+Math.round(z/tot*100)+' %', RP.W-RP.M, ry+30, '25px Barlow', RP.ink, 'right'); ry += 46; });
  }
  // Tablas
  if (run.splits && run.splits.length){
    rpTitle('Parciales');
    const sm = run.splitM || 1000, eq = !!(run.dem || run.weather), rows = [], cl = [];
    const all = run.splits.map((t, i) => ({n:i+1, ms:t-(i ? run.splits[i-1] : 0), from:i*sm, to:(i+1)*sm}));
    const rest = run.dist-run.splits.length*sm; if (rest > 50) all.push({n:fmtKm(run.dist, 2), ms:run.moving-run.splits[run.splits.length-1], from:run.splits.length*sm, to:run.dist});
    const best = Math.min.apply(null, all.slice(0, run.splits.length).map(x => x.ms/(x.to-x.from)));
    all.forEach(x => { const p = x.ms/(x.to-x.from); const r = [x.n, fmtPace(p), fmtDur(x.ms)]; if (eq) r.push(fmtPace(eqPace(run, p, x.from, x.to))); if (run.dem) r.push(((demAt(run.dem, x.to)-demAt(run.dem, x.from)) >= 0 ? '+' : '')+Math.round(demAt(run.dem, x.to)-demAt(run.dem, x.from))+' m'); rows.push(r); cl.push(p === best ? r.map(() => RP.acc) : null); });
    const head = [sm === 1000 ? 'Km' : sm === 1609 ? 'Milla' : 'Tramo', 'Ritmo', 'Tiempo'].concat(eq ? ['En llano'] : []).concat(run.dem ? ['Desnivel'] : []);
    const wd = head.length === 5 ? [0.16, 0.21, 0.21, 0.21, 0.21] : head.length === 4 ? [0.2, 0.27, 0.27, 0.26] : [0.3, 0.35, 0.35];
    rpTable(head, rows, wd, head.map((h, i) => i ? 'right' : 'left'), cl);
  }
  if (run.laps && run.laps.length){
    rpTitle('Vueltas');
    const L = run.laps.concat([[run.moving, run.dist]]), rows = [];
    L.forEach((l, i) => { const p = i ? L[i-1] : [0, 0], dd = l[1]-p[1], ms = l[0]-p[0]; if (dd < 5 && i === L.length-1) return; rows.push([i+1, dd >= 1000 ? fmtKm(dd)+' km' : Math.round(dd)+' m', fmtDur(ms), fmtPace(paceOf(ms, dd))]); });
    rpTable(['Vuelta', 'Distancia', 'Tiempo', 'Ritmo'], rows, [0.2, 0.28, 0.26, 0.26], ['left', 'right', 'right', 'right']);
  }
  if ((run.phases || []).length > 1 && (run.results || []).length){
    rpTitle('Fases del entreno');
    const rows = [], cl = [], tol = S.voice.tol || 5;
    run.results.forEach((x, i) => { const ph = run.phases[i] || {}, p = paceOf(x.ms, x.dist), ok = ph.pf && x.dist > 50 ? (p < ph.pf-tol ? 'Rápido' : p > ph.ps+tol ? 'Lento' : 'En ritmo') : '';
      rows.push([x.label, x.dist >= 1000 ? fmtKm(x.dist, 2)+' km' : x.dist+' m', fmtDur(x.ms), x.dist > 50 ? fmtPace(p) : '-', ph.pf ? fmtPace(ph.pf)+'-'+fmtPace(ph.ps) : '', ok]);
      cl.push([null, null, null, null, null, ok === 'En ritmo' ? RP.acc : ok === 'Rápido' ? RP.warn : ok === 'Lento' ? RP.blue : null]); });
    rpTable(['Fase', 'Dist.', 'Tiempo', 'Ritmo', 'Objetivo', ''], rows, [0.27, 0.14, 0.14, 0.13, 0.19, 0.13], ['left', 'right', 'right', 'right', 'right', 'right'], cl);
  }
  const best = run.best || {}, bk = DIST_REC.filter(x => best[x.m]);
  if (bk.length){ rpTitle('Mejores esfuerzos de esta carrera'); const rec = records(RUNS); rpTable(['Distancia', 'Tiempo', 'Ritmo', 'Tu récord'], bk.map(x => [x.name, fmtDur(best[x.m]), fmtPace(best[x.m]/x.m), rec[x.m] ? (rec[x.m].id === run.id ? 'Esta carrera' : fmtDur(rec[x.m].ms)) : '']), [0.3, 0.22, 0.22, 0.26], ['left', 'right', 'right', 'right'], bk.map(x => rec[x.m] && rec[x.m].id === run.id ? [RP.acc, RP.acc, RP.acc, RP.acc] : null)); }
  // Comparativa y carga
  rpTitle('Comparativa');
  const prev = RUNS.filter(x => x.id !== run.id && x.start < run.start && x.start > run.start-30*864e5);
  if (prev.length){
    const ad = prev.reduce((a, x) => a+x.dist, 0)/prev.length, ap = prev.reduce((a, x) => a+x.moving, 0)/prev.reduce((a, x) => a+x.dist, 0);
    rpWrap('• Frente a tus '+prev.length+' carreras de los 30 días anteriores: distancia media '+fmtKm(ad, 1)+' km ('+(run.dist >= ad ? '+' : '')+fmtKm(run.dist-ad, 1)+') y ritmo medio '+fmtPace(ap)+' /km ('+(pace <= ap ? Math.round(ap-pace)+' s/km más rápido' : Math.round(pace-ap)+' s/km más lento')+').', RP.M, RP.W-2*RP.M, '27px Barlow', RP.ink, 40);
  } else rpWrap('• Sin carreras en los 30 días anteriores para comparar.', RP.M, RP.W-2*RP.M, '27px Barlow', RP.mute, 40);
  const same = RUNS.find(x => x.id !== run.id && x.start < run.start && x.name === run.name);
  if (same){ const sp = paceOf(same.moving, same.dist); rpWrap('• Última vez que hiciste «'+run.name+'» ('+fmtDate(same.start, {day:'numeric', month:'long'})+'): '+fmtKm(same.dist)+' km a '+fmtPace(sp)+' /km. Hoy, '+(pace <= sp ? Math.round(sp-pace)+' s/km más rápido.' : Math.round(pace-sp)+' s/km más lento.'), RP.M, RP.W-2*RP.M, '27px Barlow', RP.ink, 40); }
  const Ld = loadState(RUNS); rpWrap('• Carga actual: '+Ld.txt, RP.M, RP.W-2*RP.M, '27px Barlow', RP.ink, 40);
  // Pies de página
  RPpages.forEach((c, i) => { const x = c.getContext('2d'); x.font = '20px Barlow, sans-serif'; x.fillStyle = RP.mute; x.textAlign = 'left'; x.fillText('Tempo · '+run.name+' · '+fmtDate(run.start, {day:'numeric', month:'short', year:'numeric'}), RP.M, RP.H-40); x.textAlign = 'right'; x.fillText((i+1)+' / '+RPpages.length, RP.W-RP.M, RP.H-40); });
  REPORT = {run, pages:RPpages.slice()};
  const prevImg = RPpages[0].toDataURL('image/jpeg', 0.7);
  sheet('<div class="row"><span class="kick grow">Reporte · '+RPpages.length+(RPpages.length === 1 ? ' página' : ' páginas')+'</span><button class="btn ghost sm" data-act="close">Cerrar</button></div><img src="'+prevImg+'" alt="Primera página del reporte" style="width:100%;border-radius:12px;border:1px solid var(--line)"><button class="btn primary big" data-act="repdf">Compartir PDF</button><button class="btn" data-act="repimg">Compartir imagen resumen</button>');
}
function reportName(ext){ return 'tempo-'+new Date(REPORT.run.start).toISOString().slice(0, 10)+'-'+REPORT.run.name.replace(/[^A-Za-z0-9áéíóúñÁÉÍÓÚÑ ]/g, '').trim().replace(/ +/g, '-').toLowerCase()+'.'+ext; }
