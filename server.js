const express = require('express');
const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode');
const mysql = require('mysql2/promise');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser } = require('@whiskeysockets/baileys');
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ===== DB - Session Yaha Save Hogi - Render Restart Pe Bhi Nahi Udegi =====
// Render -> Environment me Ye 4 Daal Dena - Nahi to Local Wala Chalega
let db = null;
async function getDB(){
  if(db) return db;
  try{
    db = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      user: process.env.DB_USER || 'athoonli_whatsapp',
      password: process.env.DB_PASS || 'athoonli_whatsapp',
      database: process.env.DB_NAME || 'athoonli_whatsapp',
      waitForConnections: true
    });
    // Table Auto Bana Do - Tujhe phpMyAdmin me Banana Nahi Padega
    await db.query(`CREATE TABLE IF NOT EXISTS whatsapp_sessions (
      user_id VARCHAR(50) PRIMARY KEY,
      creds TEXT,
      keys_json TEXT,
      phone VARCHAR(20) DEFAULT NULL,
      status VARCHAR(20) DEFAULT 'disconnected',
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
    console.log("✅ DB Connected - whatsapp_sessions Table Ready");
  }catch(e){ console.log("⚠️ DB Nahi Mila - File Mode me Chalega:", e.message); db = null; }
  return db;
}
getDB();

// DB se Session Load Karo -> /tmp me Likho -> Baileys ko Do
async function loadFromDB(uid){
  const dir = `/tmp/auth_${uid}`;
  try{
    const pool = await getDB(); if(!pool) return './auth_' + uid;
    const [rows] = await pool.query("SELECT creds, keys_json FROM whatsapp_sessions WHERE user_id=?", [uid]);
    if(rows.length && rows[0].creds){
      if(!fs.existsSync(dir)) fs.mkdirSync(dir, {recursive:true});
      fs.writeFileSync(path.join(dir,'creds.json'), rows[0].creds);
      if(rows[0].keys_json){
        try{
          const keys = JSON.parse(rows[0].keys_json);
          for(let k in keys){ fs.writeFileSync(path.join(dir, k), JSON.stringify(keys[k])); }
        }catch(e){}
      }
      console.log(`✅ Session DB se Load: ${uid}`);
      return dir;
    }
  }catch(e){ console.log("Load DB Error:", e.message); }
  return dir;
}

// /tmp se Session Utha ke DB me Save Karo - Har Creds Update Pe
async function saveToDB(uid, dir){
  try{
    const pool = await getDB(); if(!pool) return;
    const credsPath = path.join(dir,'creds.json');
    if(!fs.existsSync(credsPath)) return;
    const creds = fs.readFileSync(credsPath,'utf8');
    let keysJson = '{}';
    try{
      const files = fs.readdirSync(dir).filter(f=>f!=='creds.json');
      let obj={}; files.forEach(f=>{ try{ obj[f]=JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')); }catch(e){} });
      keysJson = JSON.stringify(obj);
    }catch(e){}
    await pool.query(
      "INSERT INTO whatsapp_sessions (user_id, creds, keys_json, status) VALUES (?,?,?,'connected') ON DUPLICATE KEY UPDATE creds=VALUES(creds), keys_json=VALUES(keys_json), status='connected'",
      [uid, creds, keysJson]
    );
    console.log(`💾 Session DB me Save: ${uid}`);
  }catch(e){ console.log("Save DB Error:", e.message); }
}

let qrStore = {};
let socks = {};
async function startClient(uid) {
  uid = String(uid);
  if (socks[uid]) return socks[uid];

  // ===== YAHI FIX HAI - Pehle DB se Load Karo =====
  const authDir = await loadFromDB(uid);
  const { state, saveCreds } = await useMultiFileAuthState(authDir);

  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    auth: state, version: version,
    printQRInTerminal: false,
    browser: ['KVM Messenger', 'Chrome', '1.0'],
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 10000,
    markOnlineOnConnect: false
  });
  socks[uid] = sock;

  // ===== YAHI FIX HAI - Har Update Pe DB me Bhi Save Karo =====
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
      // Connected hote hi DB me Phone + Status Update Karo
      try{ const pool=await getDB(); if(pool) await pool.query("UPDATE whatsapp_sessions SET status='connected', phone=? WHERE user_id=?", [num, uid]); }catch(e){}
      await saveToDB(uid, authDir); // Ek Baar Pakka Save Kar Do
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      delete socks[uid];
      if (code !== DisconnectReason.loggedOut) {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
        // Restart hoga to DB se Session Wapas Aa Jayegi - QR Dobara Nahi Mangega
        setTimeout(() => startClient(uid), 5000);
      } else {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
        try{
          const pool=await getDB(); if(pool) await pool.query("DELETE FROM whatsapp_sessions WHERE user_id=?", [uid]);
          fs.rmSync(authDir, { recursive: true, force: true });
          fs.rmSync('./auth_' + uid, { recursive: true, force: true });
        }catch(e){}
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
    try{ const pool=await getDB(); if(pool) await pool.query("DELETE FROM whatsapp_sessions WHERE user_id=?", [uid]); }catch(e){}
    fs.rmSync(`/tmp/auth_${uid}`, { recursive: true, force: true });
    fs.rmSync('./auth_' + uid, { recursive: true, force: true });
    res.json({ status: 'reset done' });
  } catch (e) { res.json({ status: 'error', msg: e.message }); }
});

// SEND - FINAL - jidNormalizedUser + waitForSocketOpen - Tera Wala Waisa Hi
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
      console.log('onWhatsApp Check:', JSON.stringify(check));
      if (check && check[0]) {
        if (check[0].exists) {
          jid = jidNormalizedUser(check[0].jid);
        } else {
          return res.json({ success: false, msg: 'Ye Number WhatsApp pe nahi hai - ' + clean });
        }
      }
    } catch (e) { console.log('onWhatsApp Fail:', e.message); }
    console.log('Sending to JID:', jid);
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
