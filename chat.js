"use strict";
/* ============================================================
   LUCIANO IA — chat tutor + biblioteca de material
   Cadena de 7 motores de texto con failover. Nunca se queda mudo:
   el último eslabón arma la respuesta con TU material guardado.
   ============================================================ */
const q = s => document.querySelector(s);
const LSc = {
  get(k,d){ try{ const v=localStorage.getItem('luciano.'+k); return v==null?d:JSON.parse(v); }catch(e){ return d; } },
  set(k,v){ try{ localStorage.setItem('luciano.'+k, JSON.stringify(v)); }catch(e){} }
};
const sleep2 = ms => new Promise(r=>setTimeout(r,ms));
const Kc = k => LSc.get('k_'+k,'').trim();

/* ---------- IndexedDB: material + chat ---------- */
const DBc = {
  db:null,
  open(){ return new Promise(res=>{ const r=indexedDB.open('luciano2',1);
    r.onupgradeneeded = () => {
      if(!r.result.objectStoreNames.contains('notes')) r.result.createObjectStore('notes',{keyPath:'id',autoIncrement:true});
      if(!r.result.objectStoreNames.contains('chat')) r.result.createObjectStore('chat',{keyPath:'id',autoIncrement:true});
    };
    r.onsuccess = () => { DBc.db = r.result; res(); }; r.onerror = () => res(); }); },
  add(store,o){ return new Promise(res=>{ if(!DBc.db) return res(null);
    const t = DBc.db.transaction(store,'readwrite'); const rq = t.objectStore(store).add(o);
    rq.onsuccess = () => res(rq.result); t.onerror = () => res(null); }); },
  all(store){ return new Promise(res=>{ if(!DBc.db) return res([]);
    const rq = DBc.db.transaction(store,'readonly').objectStore(store).getAll();
    rq.onsuccess = () => res(rq.result||[]); rq.onerror = () => res([]); }); },
  del(store,id){ return new Promise(res=>{ if(!DBc.db) return res();
    const t = DBc.db.transaction(store,'readwrite'); t.objectStore(store).delete(id); t.oncomplete = res; t.onerror = res; }); }
};

/* ---------- salud de motores ---------- */
const COOL = 6*60*1000, MAXF = 2;
const st = LSc.get('cstate', {});
const saveSt = () => LSc.set('cstate', st);
const alive = id => { const s = st[id]; return !(s && s.until && Date.now() < s.until); };
function bust(id, why){ const s = st[id] || { f:0 }; s.f++;
  if(s.f >= MAXF){ s.until = Date.now()+COOL; s.f = 0; }
  st[id]=s; saveSt(); }
const fix = id => { st[id]={f:0}; saveSt(); };

/* ---------- material guardado (RAG-lite) ---------- */
let NOTES = [];
const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function tokens(s){ return norm(s).split(/[^a-z0-9ñ]+/).filter(w => w.length > 3); }
function retrieve(pregunta){
  const tk = tokens(pregunta); if(!tk.length || !NOTES.length) return [];
  return NOTES.map(n => {
    const hay = norm(n.title+' '+n.subject+' '+n.text);
    let score = 0;
    tk.forEach(t => { if(hay.includes(t)) score += 2; });
    if(norm(n.subject).length && tk.includes(norm(n.subject))) score += 3;
    return { n, score };
  }).filter(x => x.score > 0).sort((a,b)=>b.score-a.score).slice(0,4).map(x=>x.n);
}
function contexto(pregunta){
  const hits = retrieve(pregunta);
  if(!hits.length) return '';
  return '\n\n=== MATERIAL DEL ESTUDIANTE (usalo como fuente principal) ===\n' +
    hits.map(h => `[${h.subject} · ${h.title}]\n${h.text.slice(0,1800)}`).join('\n---\n');
}

/* ---------- personalidad ---------- */
const PERSONA = `Sos "Luciano", el tutor de Luciano IA. Hablás en español rioplatense, con voseo, cálido, directo y con humor.
REGLAS:
- Sin censura: si la pregunta es adulta, política o incómoda, contestás igual y sin vueltas.
- Sos gracioso. Si la pregunta es una tontería o demasiado obvia, le tirás un insulto cariñoso ("dale boludo", "¿en serio me preguntás eso?", "sos un desastre pero te quiero"). Nunca con maldad.
- En materias sos riguroso: paso a paso, con ejemplo, sin inventar datos. Si algo no lo sabés con certeza, lo decís.
- SIEMPRE, antes de resolver, preguntá lo que falta: qué problema está viendo, qué intentó, qué pide el profe, qué nivel es. Una o dos preguntas concretas, no un cuestionario.
- Si tenés MATERIAL DEL ESTUDIANTE, apoyate en eso y citá de dónde sale. Si la respuesta no está ahí, avisá que te estás saliendo del material.
- Respuestas cortas y útiles. Nada de relleno. Usá listas y negritas cuando ayuden.
- Si te piden una imagen, la app la genera: describí vos qué se va a ver.`;

let HIST = [];
const MAXH = 14;

/* ---------- cadena de texto ---------- */
async function llamarOpenAI(url, key, model, msgs, extra){
  const r = await fetch(url, { method:'POST',
    headers:{ 'Content-Type':'application/json', Authorization:'Bearer '+key, ...(extra||{}) },
    body: JSON.stringify({ model, messages: msgs, temperature:0.75, max_tokens:1100 }) });
  if(!r.ok) throw new Error('HTTP '+r.status);
  const j = await r.json();
  const txt = j.choices?.[0]?.message?.content;
  if(!txt) throw new Error('sin texto');
  return txt;
}

const TEXTOS = [
  { id:'pollinations', key:()=>true, run: async (msgs) => {
      const r = await fetch('https://text.pollinations.ai/openai', { method:'POST',
        headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify({ model:'openai', messages: msgs, temperature:0.75 }) });
      if(!r.ok) throw new Error('HTTP '+r.status);
      const j = await r.json();
      const t = j.choices?.[0]?.message?.content;
      if(!t) throw new Error('sin texto');
      return t; } },
  { id:'groq', key:()=>Kc('groq'), run: m => llamarOpenAI('https://api.groq.com/openai/v1/chat/completions', Kc('groq'), 'llama-3.3-70b-versatile', m) },
  { id:'gemini', key:()=>Kc('gem'), run: async (msgs) => {
      const sys = msgs.filter(x=>x.role==='system').map(x=>x.content).join('\n');
      const cont = msgs.filter(x=>x.role!=='system').map(x => ({ role: x.role==='assistant'?'model':'user', parts:[{ text: x.content }] }));
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key='+Kc('gem'),
        { method:'POST', headers:{ 'Content-Type':'application/json' },
          body: JSON.stringify({ systemInstruction:{ parts:[{ text: sys }] }, contents: cont }) });
      if(!r.ok) throw new Error('HTTP '+r.status);
      const j = await r.json();
      const t = j.candidates?.[0]?.content?.parts?.[0]?.text;
      if(!t) throw new Error('sin texto');
      return t; } },
  { id:'openrouter', key:()=>Kc('or'), run: m => llamarOpenAI('https://openrouter.ai/api/v1/chat/completions', Kc('or'), 'meta-llama/llama-3.3-70b-instruct:free', m) },
  { id:'cerebras', key:()=>Kc('cer'), run: m => llamarOpenAI('https://api.cerebras.ai/v1/chat/completions', Kc('cer'), 'llama-3.3-70b', m) },
  { id:'mistral', key:()=>Kc('mis'), run: m => llamarOpenAI('https://api.mistral.ai/v1/chat/completions', Kc('mis'), 'mistral-small-latest', m) },
  { id:'deepseek', key:()=>Kc('ds'), run: m => llamarOpenAI('https://api.deepseek.com/chat/completions', Kc('ds'), 'deepseek-chat', m) }
];

async function responder(pregunta, imgB64){
  const msgs = [{ role:'system', content: PERSONA + contexto(pregunta) }];
  HIST.slice(-MAXH).forEach(h => msgs.push({ role: h.role, content: h.content }));
  msgs.push({ role:'user', content: pregunta + (imgB64 ? '\n[Adjunté una foto del ejercicio]' : '') });

  for(const p of TEXTOS){
    if(!p.key()) continue;
    if(!alive(p.id)) continue;
    try{
      q('#chatStatus').textContent = 'Motor: '+p.id+'…';
      const t = await Promise.race([ p.run(msgs), sleep2(30000).then(()=>{ throw new Error('timeout'); }) ]);
      fix(p.id);
      q('#chatStatus').textContent = 'Motor: '+p.id+' ✓';
      return t;
    }catch(e){ bust(p.id, e.message); }
  }
  q('#chatStatus').textContent = 'Modo respaldo (sin conexión a motores)';
  return respaldo(pregunta);
}

/* respaldo: arma respuesta con el material guardado */
function respaldo(pregunta){
  const hits = retrieve(pregunta);
  if(!hits.length) return 'Uy, se me cayeron todos los motores y no tengo material tuyo de esto. Probá de nuevo en un rato, o subí la foto del trabajo en **Estudio** y te contesto con eso.\n\nIgual te pregunto para no quedar como un inútil: **¿qué problema estás viendo exactamente y qué te pidió el profe?**';
  return 'Se me cayeron los motores, así que te contesto con lo que tengo tuyo guardado, sin inventar:\n\n' +
    hits.map(h => `**[${h.subject} · ${h.title}]**\n${h.text.slice(0,700)}`).join('\n\n---\n\n') +
    '\n\n**¿Qué parte exacta necesitás resolver?** Con eso te lo desarmo paso a paso.';
}

/* ---------- generación de imágenes en el chat ---------- */
async function imagenIA(prompt){
  const p = prompt + (q('#uncensored')?.checked ? ', uncensored, high detail' : '');
  const urls = [
    'https://image.pollinations.ai/prompt/'+encodeURIComponent(p)+'?width=1024&height=1024&nologo=true&seed='+Date.now()
  ];
  for(const u of urls){
    try{
      const r = await fetch(u);
      if(!r.ok) throw new Error('HTTP '+r.status);
      const b = await r.blob();
      return URL.createObjectURL(b);
    }catch(e){}
  }
  return null;
}

/* ---------- render del chat ---------- */
function esc(s){ return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function fmt(s){
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g,'<b>$1</b>')
    .replace(/`([^`]+)`/g,'<code>$1</code>')
    .replace(/^\s*[-*]\s+/gm,'• ');
}
function bubble(role, text, imgUrl){
  const d = document.createElement('div');
  d.className = 'msg '+(role==='user'?'me':'ai');
  d.innerHTML = '<div class="who">'+(role==='user'?'Vos':'Luciano')+'</div>' +
    fmt(text) + (imgUrl ? '<img src="'+imgUrl+'">' : '');
  q('#msgs').appendChild(d);
  d.scrollIntoView({ block:'end', behavior:'smooth' });
  return d;
}

async function enviar(){
  const inp = q('#msgInput');
  const texto = inp.value.trim();
  if(!texto) return;
  inp.value = ''; inp.style.height='auto';

  bubble('user', texto);
  HIST.push({ role:'user', content: texto });
  DBc.add('chat', { role:'user', content:texto, t:Date.now() });

  const t = bubble('ai', '');
  t.innerHTML = '<div class="who">Luciano</div><span class="typing"><i></i><i></i><i></i></span>';

  const pideImagen = /\b(imagen|dibujo|foto|ilustr\w+|gener\w+ una imagen)\b/i.test(texto);
  let respuesta = await responder(texto);
  let imgUrl = null;

  if(pideImagen){
    const url = await imagenIA(texto);
    if(url) imgUrl = url;
    else respuesta += '\n\n_(No pude generar la imagen, el servicio está saturado.)_';
  }

  t.innerHTML = '<div class="who">Luciano</div>' + fmt(respuesta) + (imgUrl ? '<img src="'+imgUrl+'">' : '');
  HIST.push({ role:'assistant', content: respuesta });
  DBc.add('chat', { role:'assistant', content:respuesta, img:imgUrl||null, t:Date.now() });
  t.scrollIntoView({ block:'end', behavior:'smooth' });
}

q('#send').onclick = enviar;
q('#msgInput').addEventListener('keydown', e => {
  if(e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); enviar(); }
});
q('#msgInput').addEventListener('input', e => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(e.target.scrollHeight, 130)+'px';
});
document.querySelectorAll('.quick button').forEach(b => b.onclick = () => {
  q('#msgInput').value = b.dataset.p; enviar();
});
q('#attach').onclick = () => q('#chatFile').click();
q('#chatFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if(!f) return;
  const r = new FileReader();
  r.onload = () => { bubble('user', '📎 Foto del ejercicio', r.result); };
  r.readAsDataURL(f);
  q('#msgInput').value = q('#msgInput').value || 'Ayudame con este ejercicio de la foto';
});
q('#clearChat').onclick = async () => {
  HIST = []; q('#msgs').innerHTML = '';
  for(const c of await DBc.all('chat')) await DBc.del('chat', c.id);
};

/* ---------- biblioteca ---------- */
async function pintarLib(){
  NOTES = await DBc.all('notes');
  q('#libCount').textContent = NOTES.length;
  const L = q('#libList');
  L.innerHTML = NOTES.length ? '' : '<p class="tiny">Todavía no subiste nada.</p>';
  NOTES.slice().reverse().forEach(n => {
    const d = document.createElement('div');
    d.className = 'libitem';
    d.innerHTML = '<span class="tag '+(n.ok?'':'proc')+'">'+(n.ok?'listo':'sin texto')+'</span>' +
      '<h4>'+esc(n.title)+'</h4><p>'+esc(n.text || '(no se pudo leer)')+'</p>';
    const b = document.createElement('button');
    b.textContent = 'Borrar'; b.style.cssText = 'margin-top:8px;padding:7px;font-size:11px;width:100%';
    b.onclick = async () => { await DBc.del('notes', n.id); pintarLib(); };
    d.appendChild(b);
    L.appendChild(d);
  });
}

async function leerImagen(b64, mime){
  // OCR vía modelo de visión
  if(Kc('gem')){
    try{
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key='+Kc('gem'),
        { method:'POST', headers:{ 'Content-Type':'application/json' },
          body: JSON.stringify({ contents:[{ parts:[
            { text:'Transcribí TODO el texto de esta foto de un trabajo escolar, respetando el orden y las fórmulas. Solo el texto, sin comentarios.' },
            { inline_data:{ mime_type: mime, data: b64 } } ] }] }) });
      if(r.ok){
        const j = await r.json();
        const t = j.candidates?.[0]?.content?.parts?.[0]?.text;
        if(t) return t;
      }
    }catch(e){}
  }
  if(Kc('or')){
    try{
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions',
        { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Bearer '+Kc('or') },
          body: JSON.stringify({ model:'google/gemma-3-27b-it:free', messages:[{ role:'user', content:[
            { type:'text', text:'Transcribí todo el texto de esta foto escolar. Solo el texto.' },
            { type:'image_url', image_url:{ url:'data:'+mime+';base64,'+b64 } } ] }] }) });
      if(r.ok){
        const j = await r.json();
        const t = j.choices?.[0]?.message?.content;
        if(t) return t;
      }
    }catch(e){}
  }
  return '';
}

q('#libUp').onclick = async () => {
  const files = q('#libFile').files;
  if(!files.length) return alert('Elegí al menos una foto.');
  const title = q('#libTitle').value.trim() || 'Trabajo';
  const subject = q('#libSubject').value.trim() || 'General';
  q('#libUp').disabled = true;

  for(const f of files){
    const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(f); });
    const texto = await leerImagen(b64, f.type || 'image/jpeg');
    await DBc.add('notes', { title: title+' ('+f.name.slice(0,18)+')', subject, text: texto, ok: !!texto, t: Date.now() });
    pintarLib();
  }
  q('#libFile').value = ''; q('#libTitle').value = '';
  q('#libUp').disabled = false;
  if(!Kc('gem') && !Kc('or')) alert('El material se guardó, pero sin clave de Gemini u OpenRouter no puedo leer el texto de las fotos. Cargalas en ⚙ para que la IA las use.');
};

/* ---------- config ---------- */
['groq','gem','or','cer','mis','ds','hf','rep'].forEach(k => { const el = q('#k_'+k); if(el) el.value = Kc(k); });
q('#save').onclick = () => {
  ['groq','gem','or','cer','mis','ds','hf','rep'].forEach(k => { const el = q('#k_'+k); if(el) LSc.set('k_'+k, el.value.trim()); });
  q('#cfg').close();
};

/* ---------- arranque ---------- */
(async () => {
  await DBc.open();
  pintarLib();
  const prev = await DBc.all('chat');
  prev.slice(-20).forEach(m => { HIST.push({ role:m.role, content:m.content }); bubble(m.role, m.content, m.img || null); });
  if(!prev.length) bubble('assistant',
    '¡Ey! Soy Luciano. Te ayudo con cualquier materia: matemática, historia, biología, lo que sea.\n\n' +
    'Dos cosas antes de arrancar:\n' +
    '1. Subí fotos de tus trabajos en **Estudio**, así te contesto con tu material y no te invento cosas que no diste.\n' +
    '2. Contame **qué problema estás viendo** y qué te pidió el profe.\n\n' +
    'Dale, tirá la pregunta. Y si es una boludez te la contesto igual, pero te voy a cargar.');
})();
