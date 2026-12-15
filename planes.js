/* Tempo · planes y entrenos.
   Cada sesión es una lista de fases. Una fase dura un tiempo (t, en segundos) o una distancia (d, en metros).
   z es la zona de ritmo; los ritmos salen de tu marca de 5K (Ajustes). */
(function(){
'use strict';

var ZONAS = {
  facil:  {lo:1.22, hi:1.32, name:'Suave',              talk:'suave'},
  largo:  {lo:1.25, hi:1.35, name:'Tirada larga',       talk:'suave de tirada larga'},
  maraton:{lo:1.14, hi:1.17, name:'Ritmo maratón',      talk:'ritmo de maratón'},
  media:  {lo:1.09, hi:1.12, name:'Ritmo media',        talk:'ritmo de media maratón'},
  umbral: {lo:1.05, hi:1.08, name:'Umbral',             talk:'ritmo umbral'},
  r10k:   {lo:1.03, hi:1.05, name:'Ritmo 10K',          talk:'ritmo 10K'},
  r5k:    {lo:0.99, hi:1.01, name:'Ritmo 5K',           talk:'ritmo 5K'},
  rapido: {lo:0.93, hi:0.96, name:'Rápido',             talk:'rápido'}
};

function m(x){ return Math.round(x*60); }
function fm(min){ // 1.5 -> 1'30"
  var s=Math.round(min*60), a=Math.floor(s/60), b=s%60;
  return a+"'"+(b?(b<10?'0':'')+b+'"':'');
}
function fs(sec){ return sec<60 ? sec+'"' : fm(sec/60); }
function fd(d){ return d>=1000 ? (d%1000?(d/1000).toFixed(1).replace('.',','):d/1000)+' km' : d+' m'; }
function zt(z){ return z ? ZONAS[z].name.charAt(0).toLowerCase()+ZONAS[z].name.slice(1) : ''; }

/* ---------- Piezas para montar sesiones ---------- */
function part(phases, txt){ return {phases:phases, txt:txt}; }
var P = {
  warm: function(min){ min=min||10; return part([{kind:'warm', t:m(min), z:'facil', label:'Calentamiento'}], fm(min)+' calentamiento'); },
  warmWalk: function(min){ min=min||5; return part([{kind:'warm', t:m(min), walk:true, label:'Camina para calentar'}], fm(min)+' andando'); },
  cool: function(min){ min=min||5; return part([{kind:'cool', t:m(min), z:'facil', label:'Vuelta a la calma'}], fm(min)+' vuelta a la calma'); },
  coolWalk: function(min){ min=min||5; return part([{kind:'cool', t:m(min), walk:true, label:'Camina para terminar'}], fm(min)+' andando'); },
  easy: function(min, z){ z=z||'facil'; return part([{kind:'run', t:m(min), z:z, label:ZONAS[z].name}], fm(min)+' '+zt(z)); },
  km: function(km, z, label, test){ if(z===undefined) z='largo'; var ph={kind:'run', d:Math.round(km*1000), z:z, label:label||(z?ZONAS[z].name:'Carrera')}; if(test){ph.kind='work';ph.test=test;} return part([ph], ((label && !(z && ZONAS[z].name===label) ? label+': ' : '')+fd(Math.round(km*1000))+' '+zt(z)).trim()); },
  tempo: function(min, z){ z=z||'umbral'; return part([{kind:'work', t:m(min), z:z, label:ZONAS[z].name}], fm(min)+' a '+zt(z)); },
  /* n repeticiones: w = {t:segundos} o {d:metros}, z zona; r = segundos de recuperación (trotando) o {walk:segundos} */
  reps: function(n, w, z, r){
    var out=[], rest = typeof r==='object' ? {t:r.walk, walk:true} : {t:r};
    for(var i=1;i<=n;i++){
      out.push({kind:'work', t:w.t, d:w.d, z:z, label:'Serie '+i+' de '+n});
      if(i<n) out.push({kind:'rest', t:rest.t, walk:rest.walk, label:'Recupera'});
    }
    return part(out, n+' × '+(w.d?fd(w.d):fs(w.t))+' '+zt(z)+' (rec. '+fs(rest.t)+(rest.walk?' andando':'')+')');
  },
  /* Serie de distancias distintas (pirámide) */
  ladder: function(ds, z, r){
    var out=[];
    ds.forEach(function(d,i){
      out.push({kind:'work', d:d, z:z, label:'Serie '+(i+1)+' de '+ds.length});
      if(i<ds.length-1) out.push({kind:'rest', t:r, label:'Recupera'});
    });
    return part(out, ds.join('-')+' m '+zt(z)+' (rec. '+fs(r)+')');
  },
  /* Correr y caminar: pares [minutos corriendo, minutos andando] */
  rw: function(pairs){
    var out=[];
    pairs.forEach(function(p,i){
      out.push({kind:'run', t:m(p[0]), label:'Corre'});
      if(p[1]) out.push({kind:'walk', t:m(p[1]), label:'Camina'});
    });
    var same = pairs.every(function(p,i){ return p[0]===pairs[0][0] && (p[1]===pairs[0][1] || i===pairs.length-1); });
    var txt = same && pairs.length>1
      ? pairs.length+' × ('+fm(pairs[0][0])+' corriendo + '+fm(pairs[0][1]||pairs[1][1])+' andando)'
      : pairs.map(function(p){return fm(p[0]);}).join(' + ')+' corriendo'+(pairs.some(function(p){return p[1];})?' (andando entre medias)':'');
    return part(out, txt);
  },
  rep: function(n, run, walk){ var a=[]; for(var i=0;i<n;i++) a.push([run, i<n-1?walk:0]); return P.rw(a); },
  strides: function(n){
    var out=[];
    for(var i=1;i<=n;i++){ out.push({kind:'work', t:20, z:'rapido', label:'Progresión '+i+' de '+n}); if(i<n) out.push({kind:'rest', t:40, label:'Recupera'}); }
    return part(out, n+' progresiones de 20"');
  },
  fartlek: function(n, on, off, z){
    var out=[];
    for(var i=1;i<=n;i++){ out.push({kind:'work', t:m(on), z:z||'r10k', label:'Fuerte '+i+' de '+n}); if(i<n) out.push({kind:'rest', t:m(off), label:'Suave'}); }
    return part(out, n+' × ('+fm(on)+' fuerte + '+fm(off)+' suave)');
  }
};

function S(name){
  var parts=[].slice.call(arguments,1), phases=[], txt=[];
  parts.forEach(function(p){ phases=phases.concat(p.phases); txt.push(p.txt); });
  return {name:name, desc:txt.join(' · '), phases:phases};
}
function tri(a,b,c){ return [a,b,c]; }

/* ---------- Planes ---------- */
var PLANES = [];

/* 1 · Empezar a correr (0 a 5K) · 9 semanas, 3 días */
(function(){
  var w=function(name, body){ return S(name, P.warmWalk(5), body, P.coolWalk(5)); };
  var weeks=[
    [P.rep(8,1,1.5)],
    [P.rep(6,1.5,2)],
    [P.rw([[1.5,1.5],[3,3],[1.5,1.5],[3,0]])],
    [P.rw([[3,1.5],[5,2.5],[3,1.5],[5,0]])],
    [P.rw([[5,3],[5,3],[5,0]]), P.rw([[8,5],[8,0]]), P.rw([[20,0]])],
    [P.rw([[5,3],[8,3],[5,0]]), P.rw([[10,3],[10,0]]), P.rw([[22,0]])],
    [P.rw([[25,0]])],
    [P.rw([[28,0]])],
    [P.rw([[30,0]]), P.rw([[30,0]]), P.km(5, null, 'Tu primer 5K')]
  ];
  PLANES.push({id:'cero5k', name:'Empezar a correr', sub:'De cero a 5K', level:'Principiante', days:3,
    desc:'Alternas correr y caminar y cada semana corres un poco más. En 9 semanas corres 30 minutos seguidos y terminas con tu primer 5K. Sin ritmos: ve cómodo, que puedas hablar.',
    weeks: weeks.map(function(list, i){
      var a=list[0], b=list[1]||a, c=list[2]||a;
      return [w('S'+(i+1)+' · Día 1',a), w('S'+(i+1)+' · Día 2',b), w('S'+(i+1)+' · Día 3',c)];
    })
  });
})();

/* 2 · Volver a correr · 6 semanas, 3 días */
(function(){
  var w=function(body, extra){ var a=[null, P.warmWalk(5), body]; if(extra) a.push(extra); a.push(P.coolWalk(3)); return a; };
  var raw=[
    [P.rep(6,2,1), P.rep(6,2,1), P.rep(5,3,1)],
    [P.rep(5,4,1), P.rep(4,5,1), P.rep(4,5,1)],
    [P.rep(3,7,1.5), P.rep(3,8,1.5), P.rep(2,10,2)],
    [P.rep(2,12,2), P.easy(20), P.rep(2,15,2)],
    [P.easy(25), P.easy(25), P.easy(30)],
    [P.easy(30), P.easy(25), P.easy(35)]
  ];
  PLANES.push({id:'volver', name:'Volver a correr', sub:'Tras un parón o una lesión', level:'Vuelta', days:3,
    desc:'Para volver sin romperte: bloques de trote con pausas andando que se alargan hasta correr 35 minutos seguidos. Si algo duele, repite la semana.',
    weeks: raw.map(function(list,i){
      return list.map(function(body,k){
        var extra = (i===5&&k===1) ? P.strides(4) : null;
        var a=w(body, extra); a[0]='S'+(i+1)+' · Día '+(k+1);
        return S.apply(null,a);
      });
    })
  });
})();

/* 3 · Mejorar en 5K y 10K · 8 semanas, 3 días */
PLANES.push({id:'mejorar', name:'Mejorar en 5K y 10K', sub:'Más fondo y más velocidad', level:'Intermedio', days:3,
  desc:'Tres días: un rodaje suave, un día de calidad (series o umbral) y una tirada larga. La semana 4 es de descarga y la 8 termina con un test de 5K.',
  weeks:[
    tri(S('Rodaje', P.easy(30)), S('Series cortas', P.warm(), P.reps(6,{d:400},'r5k',90), P.cool()), S('Tirada larga', P.easy(40,'largo'))),
    tri(S('Rodaje', P.easy(35)), S('Series', P.warm(), P.reps(5,{d:800},'r5k',120), P.cool()), S('Tirada larga', P.easy(45,'largo'))),
    tri(S('Rodaje y progresiones', P.easy(35), P.strides(4)), S('Umbral', P.warm(), P.tempo(15), P.cool()), S('Tirada larga', P.easy(50,'largo'))),
    tri(S('Rodaje', P.easy(30)), S('Minutos a ritmo 5K', P.warm(), P.reps(8,{t:60},'r5k',60), P.cool()), S('Tirada larga', P.easy(40,'largo'))),
    tri(S('Rodaje', P.easy(40)), S('Series de kilómetro', P.warm(), P.reps(4,{d:1000},'r5k',150), P.cool()), S('Tirada larga', P.easy(55,'largo'))),
    tri(S('Rodaje y progresiones', P.easy(40), P.strides(5)), S('Umbral partido', P.warm(), P.reps(2,{t:600},'umbral',120), P.cool()), S('Tirada larga', P.easy(60,'largo'))),
    tri(S('Rodaje', P.easy(40)), S('Series a ritmo 10K', P.warm(), P.reps(5,{d:1000},'r10k',90), P.cool()), S('Larga con final rápido', P.easy(40,'largo'), P.tempo(10,'r10k'))),
    tri(S('Rodaje', P.easy(30)), S('Activación', P.warm(), P.reps(4,{d:400},'r5k',90), P.cool()), S('Test 5K', P.warm(), P.km(5,'r5k','Test 5K',5000), P.cool()))
  ]
});

/* 4 · Bajar marca en 5K y 10K · 8 semanas, 4 días */
PLANES.push({id:'marca', name:'Bajar marca en 5K y 10K', sub:'Para ir a por tu mejor tiempo', level:'Avanzado', days:4,
  desc:'Cuatro días: series, rodaje, umbral y tirada larga. Más volumen y más ritmo que «Mejorar». Necesita tu marca de 5K en Ajustes para marcarte los ritmos.',
  weeks:[
    [S('Series cortas', P.warm(15), P.reps(8,{d:400},'rapido',90), P.cool(10)), S('Rodaje', P.easy(40)), S('Umbral partido', P.warm(), P.reps(2,{t:480},'umbral',120), P.cool()), S('Tirada larga', P.easy(60,'largo'))],
    [S('Series', P.warm(15), P.reps(6,{d:800},'r5k',120), P.cool(10)), S('Rodaje y progresiones', P.easy(40), P.strides(5)), S('Umbral', P.warm(), P.tempo(20), P.cool()), S('Tirada larga', P.easy(65,'largo'))],
    [S('Series de kilómetro', P.warm(15), P.reps(5,{d:1000},'r5k',120), P.cool(10)), S('Rodaje', P.easy(45)), S('Bloques a ritmo 10K', P.warm(), P.reps(3,{t:600},'r10k',120), P.cool()), S('Tirada larga', P.easy(70,'largo'))],
    [S('Velocidad', P.warm(15), P.reps(10,{d:200},'rapido',60), P.cool(10)), S('Rodaje', P.easy(35)), S('Umbral', P.warm(), P.tempo(15), P.cool()), S('Tirada larga', P.easy(50,'largo'))],
    [S('Pirámide', P.warm(15), P.ladder([400,800,1200,800,400],'r5k',120), P.cool(10)), S('Rodaje y progresiones', P.easy(45), P.strides(6)), S('Umbral largo', P.warm(), P.reps(2,{t:900},'umbral',180), P.cool()), S('Tirada larga', P.easy(75,'largo'))],
    [S('Series largas', P.warm(15), P.reps(4,{d:1600},'r10k',120), P.cool(10)), S('Rodaje', P.easy(45)), S('Kilómetros a ritmo 10K', P.warm(), P.reps(6,{d:1000},'r10k',60), P.cool()), S('Tirada larga', P.easy(80,'largo'))],
    [S('400 a tope', P.warm(15), P.reps(12,{d:400},'rapido',60), P.cool(10)), S('Rodaje', P.easy(40)), S('Umbral', P.warm(), P.tempo(25), P.cool()), S('Tirada larga', P.easy(70,'largo'))],
    [S('Afinar', P.warm(15), P.reps(5,{d:400},'r5k',120), P.cool(10)), S('Rodaje', P.easy(30)), S('Rodaje y progresiones', P.easy(20), P.strides(4)), S('Test 5K', P.warm(15), P.km(5,'r5k','Test 5K',5000), P.cool(10))]
  ]
});

/* 5 · Media maratón · 12 semanas, 4 días */
(function(){
  var easy=[35,40,40,35,45,45,50,40,50,50,40,30];
  var longKm=[10,11,12,10,14,15,16,13,18,16,12];
  var q=[
    S('Umbral', P.warm(), P.tempo(15), P.cool()),
    S('Series a ritmo 10K', P.warm(), P.reps(6,{d:800},'r10k',90), P.cool()),
    S('Umbral', P.warm(), P.tempo(20), P.cool()),
    S('Fartlek', P.warm(), P.fartlek(8,1,1), P.cool()),
    S('Bloques a ritmo media', P.warm(), P.reps(3,{d:2000},'media',120), P.cool()),
    S('Kilómetros a ritmo 10K', P.warm(), P.reps(5,{d:1000},'r10k',90), P.cool()),
    S('Umbral', P.warm(), P.tempo(25), P.cool()),
    S('Fartlek', P.warm(), P.fartlek(6,2,1), P.cool()),
    S('Ritmo media largo', P.warm(), P.reps(2,{d:5000},'media',180), P.cool()),
    S('Umbral partido', P.warm(), P.reps(2,{t:720},'umbral',120), P.cool()),
    S('Ritmo media', P.warm(), P.reps(3,{d:2000},'media',120), P.cool()),
    S('Activación', P.warm(), P.reps(4,{d:400},'r10k',90), P.cool())
  ];
  var weeks=[];
  for(var i=0;i<12;i++){
    var e1=S('Rodaje', P.easy(easy[i]));
    var e2= i%2 ? S('Rodaje y progresiones', P.easy(Math.max(20,easy[i]-10)), P.strides(4)) : S('Rodaje', P.easy(Math.max(25,easy[i]-5)));
    var lg = i<11 ? S('Tirada larga', P.km(longKm[i],'largo','Tirada larga')) : S('Media maratón', P.km(21.0975,'media','Media maratón',21097));
    if(i===11) e2=S('Rodaje y progresiones', P.easy(20), P.strides(4));
    weeks.push([e1, q[i], e2, lg]);
  }
  PLANES.push({id:'media', name:'Media maratón', sub:'21,1 km en 12 semanas', level:'Intermedio', days:4,
    desc:'Cuatro días: dos rodajes, un día de calidad y la tirada larga, que sube hasta 18 km. Las semanas 4 y 8 son de descarga y la 12 termina con la media.',
    weeks:weeks});
})();

/* 6 · Maratón · 16 semanas, 4 días */
(function(){
  var easy=[40,40,45,40,45,50,50,45,50,55,55,45,50,45,40,30];
  var longKm=[14,16,18,14,20,22,24,18,26,28,30,22,32,24,16];
  var q=[
    S('Umbral', P.warm(), P.tempo(20), P.cool()),
    S('Series a ritmo 10K', P.warm(), P.reps(6,{d:1000},'r10k',90), P.cool()),
    S('Ritmo maratón', P.warm(), P.tempo(30,'maraton'), P.cool()),
    S('Fartlek', P.warm(), P.fartlek(8,2,1), P.cool()),
    S('Umbral partido', P.warm(), P.reps(3,{t:600},'umbral',120), P.cool()),
    S('Bloques a ritmo media', P.warm(), P.reps(3,{d:3000},'media',120), P.cool()),
    S('Series largas', P.warm(), P.reps(5,{d:1600},'r10k',120), P.cool()),
    S('Rodaje con progresiones', P.easy(40), P.strides(6)),
    S('Ritmo maratón largo', P.warm(), P.km(12,'maraton'), P.cool()),
    S('Umbral', P.warm(), P.tempo(30), P.cool()),
    S('Bloques a ritmo media', P.warm(), P.reps(2,{d:6000},'media',180), P.cool()),
    S('Fartlek', P.warm(), P.fartlek(10,1,1), P.cool()),
    S('Ritmo maratón largo', P.warm(), P.km(14,'maraton'), P.cool()),
    S('Umbral partido', P.warm(), P.reps(2,{t:900},'umbral',180), P.cool()),
    S('Ritmo maratón', P.warm(), P.km(8,'maraton'), P.cool()),
    S('Activación', P.warm(), P.reps(4,{d:400},'r10k',90), P.cool())
  ];
  var weeks=[];
  for(var i=0;i<16;i++){
    var e1=S('Rodaje', P.easy(easy[i]));
    var e2= i%2 ? S('Rodaje y progresiones', P.easy(Math.max(25,easy[i]-10)), P.strides(4)) : S('Rodaje', P.easy(Math.max(30,easy[i]-5)));
    var lg = i<15 ? S('Tirada larga', P.km(longKm[i],'largo')) : S('Maratón', P.km(42.195,'maraton','Maratón',42195));
    if(i===15) e2=S('Rodaje y progresiones', P.easy(20), P.strides(4));
    weeks.push([e1, q[i], e2, lg]);
  }
  PLANES.push({id:'maraton', name:'Maratón', sub:'42,2 km en 16 semanas', level:'Avanzado', days:4,
    desc:'Para quien ya corre una media con soltura. Cuatro días: dos rodajes, un día de calidad y la tirada larga, que sube hasta 32 km. Las semanas 4, 8 y 12 son de descarga, las 2 últimas bajan el volumen y la 16 termina con el maratón.',
    weeks:weeks});
})();

/* 7 · Mantenimiento · ciclo de 4 semanas que se repite */
PLANES.push({id:'mant', name:'Mantenimiento', sub:'3 días, sin fecha de fin', level:'Todos', days:3, repeat:true,
  desc:'Para estar en forma sin preparar nada: un rodaje, algo de ritmo y una tirada algo más larga. Son 4 semanas que se repiten.',
  weeks:[
    tri(S('Rodaje', P.easy(35)), S('Fartlek', P.warm(), P.fartlek(8,1,1), P.cool()), S('Tirada larga', P.easy(50,'largo'))),
    tri(S('Rodaje y progresiones', P.easy(35), P.strides(4)), S('Umbral', P.warm(), P.tempo(20), P.cool()), S('Tirada larga', P.easy(55,'largo'))),
    tri(S('Rodaje', P.easy(40)), S('Series', P.warm(), P.reps(5,{d:800},'r5k',120), P.cool()), S('Tirada larga', P.easy(60,'largo'))),
    tri(S('Rodaje', P.easy(30)), S('Progresivo', P.easy(10), P.tempo(10,'media'), P.tempo(10,'umbral'), P.cool()), S('Tirada larga', P.easy(45,'largo')))
  ]
});

/* ---------- Entrenos sueltos ---------- */
var ENTRENOS = [
  S('Rodaje suave 30\'', P.easy(30)),
  S('Rodaje largo 60\'', P.easy(60,'largo')),
  S('Umbral 20\'', P.warm(), P.tempo(20), P.cool()),
  S('Series 6 × 400 m', P.warm(), P.reps(6,{d:400},'r5k',90), P.cool()),
  S('Series 5 × 1000 m', P.warm(), P.reps(5,{d:1000},'r5k',120), P.cool()),
  S('Velocidad 10 × 200 m', P.warm(), P.reps(10,{d:200},'rapido',60), P.cool()),
  S('Pirámide', P.warm(), P.ladder([200,400,600,800,600,400,200],'r5k',90), P.cool()),
  S('Fartlek 10 × 1\'', P.warm(), P.fartlek(10,1,1), P.cool()),
  S('Progresivo 30\'', P.easy(10), P.tempo(10,'media'), P.tempo(10,'umbral'), P.cool()),
  S('Cuestas 8 × 30"', P.warm(), P.reps(8,{t:30},null,{walk:90}), P.cool()),
  S('Test 5K', P.warm(), P.km(5,'r5k','Test 5K',5000), P.cool()),
  S('Test 10K', P.warm(), P.km(10,'r10k','Test 10K',10000), P.cool())
];
ENTRENOS[9].desc = '10\' calentamiento · 8 × 30" cuesta arriba fuerte (bajas andando 1\'30") · 5\' vuelta a la calma';
ENTRENOS[9].phases.forEach(function(p){ if(p.kind==='work') p.label=p.label.replace('Serie','Cuesta'); if(p.kind==='rest') p.label='Baja andando'; });

/* ---------- Ascenso: programas que evolucionan contigo ----------
   Cada semana se genera según tu nivel (1-12). Al cerrar la semana, Tempo mira si completaste las sesiones,
   el esfuerzo que anotaste, si cumpliste los ritmos y si hubo molestias, y sube, mantiene o baja el nivel.
   Cada 4.ª semana es de descarga (menos volumen). */
function lim(x, a, b){ return Math.max(a, Math.min(b, x)); }
function deload(sess){ // 70 % del volumen
  sess.phases = sess.phases.filter(function(p, i, arr){
    if (p.kind !== 'work' && p.kind !== 'rest') return true;
    var works = arr.filter(function(q){ return q.kind === 'work'; }).length, keep = Math.max(2, Math.ceil(works*0.7));
    var idx = arr.slice(0, i+1).filter(function(q){ return q.kind === 'work'; }).length;
    return p.kind === 'work' ? idx <= keep : idx < keep;
  });
  sess.phases.forEach(function(p){ if ((p.kind === 'run') && p.t > 900) p.t = Math.round(p.t*0.7/60)*60; });
  sess.name += ' (descarga)';
  return sess;
}
var ASCENSO = [
  {id:'velocidad', name:'Velocidad y series', sub:'Más rápido en 5K y 10K', days:3,
   desc:'Series, umbral y un rodaje. Las series alternan cortas y largas cada semana y crecen con tu nivel: más repeticiones, menos recuperación y bloques de umbral más largos. Necesita tu marca de 5K en Ajustes.',
   gen:function(lv, wk){
     var series = wk % 2
       ? S('Series cortas', P.warm(), P.reps(lim(5+Math.ceil(lv/2),5,12), {d:400}, lv > 8 ? 'rapido' : 'r5k', lim(100-lv*5,45,90)), P.cool())
       : S('Series largas', P.warm(), P.reps(lim(3+Math.floor(lv/3),3,7), {d:lv > 6 ? 1000 : 800}, 'r5k', lim(150-lv*5,90,150)), P.cool());
     var tmin = lim(12+2*lv, 12, 36);
     var umbral = lv >= 6 ? S('Umbral partido', P.warm(), P.reps(2, {t:Math.round(tmin/2)*60}, 'umbral', 120), P.cool()) : S('Umbral', P.warm(), P.tempo(tmin), P.cool());
     var rodaje = S('Rodaje y progresiones', P.easy(lim(30+2*lv,30,55)), P.strides(lim(4+Math.floor(lv/4),4,6)));
     return [series, umbral, rodaje];
   }},
  {id:'trail', name:'Trail y montaña', sub:'Cuestas, fondo y desnivel', days:3,
   desc:'Cuestas para ganar fuerza, un rodaje por terreno ondulado y una tirada larga por tiempo (en montaña el ritmo no sirve de referencia). Camina las subidas fuertes sin culpa: en trail es lo normal.',
   gen:function(lv){
     var hills = S('Cuestas', P.warm(), P.reps(lim(6+Math.floor(lv/2),6,12), {t:lv >= 6 ? 60 : 45}, null, {walk:90}), P.cool());
     hills.phases.forEach(function(p){ if (p.kind === 'work') p.label = p.label.replace('Serie', 'Cuesta'); if (p.kind === 'rest') p.label = 'Baja andando'; });
     hills.desc = '10\' calentamiento · '+hills.phases.filter(function(p){return p.kind==='work';}).length+' cuestas de '+(lv >= 6 ? '1\'' : '45"')+' fuerte (bajas andando) · 5\' vuelta a la calma';
     var ond = S('Rodaje ondulado', P.easy(lim(35+3*lv,35,70)));
     ond.phases[0].z = null; ond.phases[0].label = 'Rodaje ondulado'; ond.desc = ond.phases[0].t/60+"' por terreno con subidas y bajadas, por sensaciones";
     var lm = lim(50+8*lv, 50, 150);
     var larga = S('Tirada de montaña', P.easy(lm, 'largo'));
     larga.phases[0].z = null; larga.phases[0].label = 'Tirada de montaña'; larga.desc = Math.floor(lm/60)+'h '+(lm%60 ? lm%60+"'" : '')+' por monte o pista, por sensaciones; camina las subidas fuertes';
     larga.desc = larga.desc.replace(/^0h /, '');
     return [hills, ond, larga];
   }},
  {id:'base', name:'Base aeróbica', sub:'Zona 2 y pérdida de grasa', days:3,
   desc:'Mucho volumen suave, en zona 2 de pulso si tienes banda (si no, a ritmo suave): es como más grasa se quema y más fondo se gana. Empieza alternando correr y caminar y sube a 4 días en el nivel 6.',
   gen:function(lv){
     var out = [];
     if (lv <= 3){
       var r = [2, 3, 5][lv-1], w = [1.5, 1.5, 1][lv-1], n = [7, 6, 5][lv-1];
       for (var i = 0; i < 3; i++) out.push(S('Correr y caminar', P.warmWalk(5), P.rep(n, r, w), P.coolWalk(3)));
     } else {
       var mins = lim(25+5*(lv-3), 25, 60), days = lv >= 6 ? 4 : 3;
       for (var k = 0; k < days; k++){
         var m2 = k === days-1 ? lim(mins+15, 30, 90) : mins;
         var ss = S(k === days-1 ? 'Rodaje largo en zona 2' : 'Rodaje en zona 2', P.easy(m2));
         ss.phases[0].hrz = 2; ss.phases[0].label = 'Zona 2'; ss.desc = m2+"' en zona 2 (si no hay banda, suave)";
         out.push(ss);
       }
     }
     return out;
   }}
];

window.TEMPO_DATA = {ZONAS:ZONAS, PLANES:PLANES, ENTRENOS:ENTRENOS, ASCENSO:ASCENSO, deload:deload, P:P, S:S, fm:fm, fs:fs, fd:fd};
})();
