const express = require('express');
const fs = require('fs');
const qrcode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});
let qrStore = {};
let socks = {};
async function startClient(uid) {
  uid = String(uid);
  if (socks[uid]) return socks[uid];
  const { state, saveCreds } = await useMultiFileAuthState('./auth_' + uid);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    auth: state, version: version,
    printQRInTerminal: false,
    browser: ['KVM Messenger', 'Chrome', '1.0'],
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 10000
  });
  socks[uid] = sock;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      const img = await qrcode.toDataURL(qr);
      qrStore[uid] = { qr: img, status: 'waiting', phone: '', pairing: '' };
    }
    if (connection === 'open') {
      const num = (sock.user?.id || '').split(':')[0] || '';
      qrStore[uid] = { qr: '', status: 'connected', phone: num, pairing: '' };
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      delete socks[uid];
      if (code !== DisconnectReason.loggedOut) {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
        setTimeout(() => startClient(uid), 5000);
      } else {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
        try { fs.rmSync('./auth_' + uid, { recursive: true, force: true }); } catch (e) {}
      }
    }
  });
  return sock;
}
app.get('/', (req, res) => res.send('KVM Server Chalu ✅'));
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
    fs.rmSync('./auth_' + uid, { recursive: true, force: true });
    res.json({ status: 'reset done' });
  } catch (e) { res.json({ status: 'error', msg: e.message }); }
});

// SEND - LID FIX - bad-request ka Final Ilaj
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
    // 1. WhatsApp pe hai ya nahi + Sahi JID (LID) lo
    let jid = clean + '@s.whatsapp.net';
    try {
      const check = await sock.onWhatsApp(clean);
      console.log('onWhatsApp Check:', JSON.stringify(check));
      if (check && check[0]) {
        if (check[0].exists) jid = check[0].jid;
        else return res.json({ success: false, msg: 'Ye Number WhatsApp pe nahi hai - ' + clean });
      }
    } catch (e) { console.log('onWhatsApp Fail - Direct Bhej Raha:', e.message); }
    // 2. Khud ko bhej raha hai to Apni ID use karo
    const myNum = (sock.user?.id || '').split(':')[0];
    if (clean === myNum || clean === '91' + myNum || myNum === clean) {
      jid = sock.user.id;
    }
    console.log('Sending to JID:', jid);
    await sock.sendMessage(jid, { text: message });
    res.json({ success: true });
  } catch (e) {
    console.log('SEND ERROR:', e.message);
    res.json({ success: false, msg: e.message });
  }
});
const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Server Chalu - Port ' + PORT));
