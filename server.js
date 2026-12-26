const express = require('express');
const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser } = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ===== Session PHP API se Save/Load - DB Direct Nahi =====
async function sessionApi(data){
  if(!process.env.SESSION_API_URL || !process.env.SESSION_SECRET){
    console.log("⚠️ SESSION_API_URL / SESSION_SECRET Render me Daalo");
    return null;
  }
  try{
    const r = await fetch(process.env.SESSION_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Secret': process.env.SESSION_SECRET },
      body: JSON.stringify(data)
    });
    const d = await r.json();
    if(!d.ok) console.log("Session API Error:", d.msg || r.status);
    return d;
  }catch(e){
    console.log("Session API Fail:", e.message);
    return null;
  }
}

// ===== API se Session Load Karo -> /tmp me Likho =====
async function loadFromDB(uid){
  const dir = `/tmp/auth_${uid}`;
  try{
    const d = await sessionApi({ action: 'load', uid });
    if(d && d.creds){
      if(!fs.existsSync(dir)) fs.mkdirSync(dir, {recursive:true});
      fs.writeFileSync(path.join(dir,'creds.json'), d.creds);
      if(d.keys_json){
        try{
          const keys = JSON.parse(d.keys_json);
          for(let fname in keys){
            const full = path.join(dir, fname);
            const folder = path.dirname(full);
            if(!fs.existsSync(folder)) fs.mkdirSync(folder, {recursive:true});
            fs.writeFileSync(full, typeof keys[fname]==='string' ? keys[fname] : JSON.stringify(keys[fname]));
          }
        }catch(e){ console.log("Keys Parse Error:", e.message); }
      }
      console.log(`✅ Session Load: ${uid}`);
    }
  }catch(e){ console.log("Load Error:", e.message); }
  return dir;
}

// ===== /tmp se Session Utha ke API se Save Karo =====
async function saveToDB(uid, dir){
  try{
    const credsPath = path.join(dir,'creds.json');
    if(!fs.existsSync(credsPath)) return;
    const creds = fs.readFileSync(credsPath,'utf8');
    let keysObj = {};
    try{
      const walk = (d, base='')=>{
        fs.readdirSync(d).forEach(f=>{
          const full = path.join(d,f);
          const rel = base ? base+'/'+f : f;
          if(fs.statSync(full).isDirectory()) walk(full, rel);
          else if(f!=='creds.json'){ try{ keysObj[rel]=fs.readFileSync(full,'utf8'); }catch(e){} }
        });
      };
      walk(dir);
    }catch(e){}
    const d = await sessionApi({ action: 'save', uid, creds, keys_json: JSON.stringify(keysObj) });
    if(d && d.ok) console.log(`💾 Session Save: ${uid}`);
  }catch(e){ console.log("Save Error:", e.message); }
}

let qrStore = {};
let socks = {};

async function startClient(uid) {
  uid = String(uid);
  if (socks[uid]) return socks[uid];

  const authDir = await loadFromDB(uid);
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    auth: state,
    version: version,
    printQRInTerminal: false,
    browser: ['KVM Messenger', 'Chrome', '1.0'],
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 10000,
    markOnlineOnConnect: false
  });
  socks[uid] = sock;

  sock.ev.on('creds.update', async ()=>{
    await saveCreds();
    await saveToDB(uid, authDir);
  });

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      const img = await qrcode.toDataURL(qr);
      qrStore[uid] = { qr: img, status: 'waiting', phone: '', pairing: '' };
    }
    if (connection === 'open') {
      const num = (sock.user?.id || '').split(':')[0] || '';
      qrStore[uid] = { qr: '', status: 'connected', phone: num, pairing: '' };
      await saveToDB(uid, authDir);
      await sessionApi({ action: 'status', uid, status: 'connected', phone: num });
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      delete socks[uid];
      qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
      if (code !== DisconnectReason.loggedOut) {
        setTimeout(() => startClient(uid), 5000);
      } else {
        await sessionApi({ action: 'delete', uid });
        try{ fs.rmSync(authDir, { recursive: true, force: true }); }catch(e){}
      }
    }
  });
  return sock;
}

app.get('/', (req, res) => res.send('KVM Server Chalu ✅ - Latest Baileys - Session DB me Save Hoti Hai'));

app.get('/qr/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  if (!socks[uid] && !qrStore[uid]) { await startClient(uid); await new Promise(r => setTimeout(r, 3000)); }
  res.json(qrStore[uid] || { status: 'waiting', qr: '', phone: '', pairing: '' });
});

app.get('/status/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  if (!socks[uid] && !qrStore[uid]) await startClient(uid);
  res.json(qrStore[uid] || { status: 'waiting', qr: '', phone: '', pairing: '' });
});

app.get('/connect/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  if (!socks[uid]) await startClient(uid);
  res.json({ status: 'starting', qr: qrStore[uid]?.qr || '' });
});

app.get('/reset/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  try {
    if (socks[uid]) { try { await socks[uid].logout(); } catch (e) {} delete socks[uid]; }
    delete qrStore[uid];
    await sessionApi({ action: 'delete', uid });
    try{ fs.rmSync(`/tmp/auth_${uid}`, { recursive: true, force: true }); }catch(e){}
    res.json({ status: 'reset done' });
  } catch (e) { res.json({ status: 'error', msg: e.message }); }
});

app.post('/send', async (req, res) => {
  const { user_id, to, message } = req.body;
  if (!to || !message) return res.json({ success: false, msg: 'to aur message chahiye' });
  const uid = String(user_id);
  let sock = socks[uid];
  if (!sock) { await startClient(uid); await new Promise(r => setTimeout(r, 3000)); sock = socks[uid]; }
  if (!sock) return res.json({ success: false, msg: 'Not Connected' });
  try {
    let clean = String(to).replace(/\D/g, '');
    if (clean.length === 10) clean = '91' + clean;
    try { await sock.waitForSocketOpen(); } catch(e) {}
    let jid = jidNormalizedUser(clean + '@s.whatsapp.net');
    try {
      const check = await sock.onWhatsApp(clean);
      if (check && check[0]) {
        if (check[0].exists) {
          jid = jidNormalizedUser(check[0].jid);
        } else {
          return res.json({ success: false, msg: 'Ye Number WhatsApp pe nahi hai - ' + clean });
        }
      }
    } catch (e) { console.log('onWhatsApp Fail:', e.message); }
    await sock.sendMessage(jid, { text: message });
    res.json({ success: true });
  } catch (e) {
    console.log('SEND ERROR:', e.message);
    res.json({ success: false, msg: e.message });
  }
});

app.get('/ping', (req,res)=>res.json({ok:true}));

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Server Chalu - Port ' + PORT));
