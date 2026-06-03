const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-now';
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const SEED_PATH = path.join(DATA_DIR, 'seed.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function todayKey(){ return new Date().toISOString().slice(0,10); }
function loadSeed(){
  try { return JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')); } catch { return { links: [], texts: [] }; }
}
function defaultDb(){
  const seed = loadSeed();
  return { data: seed, state: { doneLinksByDay: {}, usedTexts: [], linkPtr: 0, textPtr: 0, history: [] }, updatedAt: new Date().toISOString() };
}
function ensureDb(){
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) saveDb(defaultDb());
}
function loadDb(){ ensureDb(); return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); }
function saveDb(db){ db.updatedAt = new Date().toISOString(); fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }
function send(res, status, body, type='application/json'){
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function bodyJson(req){
  return new Promise((resolve, reject)=>{
    let data='';
    req.on('data', chunk => { data += chunk; if (data.length > 5_000_000) { req.destroy(); reject(new Error('Payload too large')); }});
    req.on('end', ()=>{ try { resolve(data ? JSON.parse(data) : {}); } catch(e){ reject(e); }});
  });
}
function authOk(req){ return req.headers['x-admin-password'] === ADMIN_PASSWORD; }
function publicState(db){
  const day = todayKey();
  const totalLinks = db.data.links.length;
  const totalTexts = db.data.texts.length;
  const done = db.state.doneLinksByDay[day] || [];
  const used = new Set(db.state.usedTexts || []);
  return { day, totalLinks, totalTexts, doneToday: done.length, textsRemaining: Math.max(totalTexts - used.size, 0), updatedAt: db.updatedAt };
}
function nextItem(db){
  const day = todayKey();
  const links = db.data.links || [];
  const texts = db.data.texts || [];
  const doneSet = new Set(db.state.doneLinksByDay[day] || []);
  const usedSet = new Set(db.state.usedTexts || []);
  const linkCandidates = links.map((_,i)=>i).filter(i=>!doneSet.has(i));
  const textCandidates = texts.map((_,i)=>i).filter(i=>!usedSet.has(i));
  if (!links.length || !texts.length) return null;
  const linkIdx = linkCandidates.length ? linkCandidates[db.state.linkPtr % linkCandidates.length] : 0;
  const textIdx = textCandidates.length ? textCandidates[db.state.textPtr % textCandidates.length] : 0;
  return { linkIdx, textIdx, link: links[linkIdx], text: texts[textIdx], linkRemainingToday: linkCandidates.length, textRemaining: textCandidates.length };
}
function advance(db){ db.state.linkPtr = (db.state.linkPtr || 0) + 1; db.state.textPtr = (db.state.textPtr || 0) + 1; }
function serveStatic(req, res){
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  if (p === '/admin') p = '/admin.html';
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden', 'text/plain');
  if (!fs.existsSync(file)) return send(res, 404, 'Not found', 'text/plain');
  const ext = path.extname(file).toLowerCase();
  const type = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.css' ? 'text/css' : ext === '.js' ? 'application/javascript' : 'text/plain';
  res.writeHead(200, { 'Content-Type': type }); fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/api/status') return send(res, 200, publicState(loadDb()));
    if (url.pathname === '/api/next') {
      const db = loadDb();
      const item = nextItem(db);
      if (!item) return send(res, 400, { error: 'No links/texts loaded yet.' });
      advance(db); saveDb(db);
      return send(res, 200, { ...item, status: publicState(db) });
    }
    if (url.pathname === '/api/done' && req.method === 'POST') {
      const payload = await bodyJson(req); const db = loadDb(); const day = todayKey();
      db.state.doneLinksByDay[day] ||= [];
      if (Number.isInteger(payload.linkIdx) && !db.state.doneLinksByDay[day].includes(payload.linkIdx)) db.state.doneLinksByDay[day].push(payload.linkIdx);
      db.state.usedTexts ||= [];
      if (Number.isInteger(payload.textIdx) && !db.state.usedTexts.includes(payload.textIdx)) db.state.usedTexts.push(payload.textIdx);
      db.state.history ||= [];
      db.state.history.push({ at: new Date().toISOString(), linkIdx: payload.linkIdx, textIdx: payload.textIdx });
      saveDb(db); return send(res, 200, { ok: true, status: publicState(db) });
    }
    if (url.pathname === '/api/admin/login' && req.method === 'POST') {
      const payload = await bodyJson(req); return send(res, payload.password === ADMIN_PASSWORD ? 200 : 401, { ok: payload.password === ADMIN_PASSWORD });
    }
    if (url.pathname.startsWith('/api/admin/')) {
      if (!authOk(req)) return send(res, 401, { error: 'Wrong admin password.' });
      const db = loadDb();
      if (url.pathname === '/api/admin/data') return send(res, 200, { ...publicState(db), links: db.data.links, texts: db.data.texts });
      if (url.pathname === '/api/admin/upload' && req.method === 'POST') {
        const payload = await bodyJson(req);
        const links = (payload.links || []).map(String).map(s=>s.trim()).filter(Boolean);
        const texts = (payload.texts || []).map(String).map(s=>s.trim()).filter(Boolean);
        if (!links.length || !texts.length) return send(res, 400, { error: 'Upload needs at least one link and one text.' });
        db.data = { links, texts }; db.state = { doneLinksByDay: {}, usedTexts: [], linkPtr: 0, textPtr: 0, history: [] };
        saveDb(db); return send(res, 200, { ok: true, status: publicState(db) });
      }
      if (url.pathname === '/api/admin/reset-today' && req.method === 'POST') { db.state.doneLinksByDay[todayKey()] = []; saveDb(db); return send(res, 200, { ok:true, status: publicState(db) }); }
      if (url.pathname === '/api/admin/reset-all' && req.method === 'POST') { db.state = { doneLinksByDay: {}, usedTexts: [], linkPtr: 0, textPtr: 0, history: [] }; saveDb(db); return send(res, 200, { ok:true, status: publicState(db) }); }
      if (url.pathname === '/api/admin/undo' && req.method === 'POST') {
        const h = db.state.history || []; const last = h.pop();
        if (last) { const day=todayKey(); db.state.doneLinksByDay[day]=(db.state.doneLinksByDay[day]||[]).filter(i=>i!==last.linkIdx); db.state.usedTexts=(db.state.usedTexts||[]).filter(i=>i!==last.textIdx); }
        db.state.history = h; saveDb(db); return send(res, 200, { ok:true, status: publicState(db) });
      }
    }
    serveStatic(req, res);
  } catch (e) { send(res, 500, { error: e.message || 'Server error' }); }
});
server.listen(PORT, () => console.log(`Global Review Rotator 2.1 running on :${PORT}`));
