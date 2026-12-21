const express = require('express');
const fs = require('fs');
const qrcode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json());

// CORS - Taaki kvm-messanger.atho.online se bhi chale
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

let qrStore = {};
let socks = {};

// Har User ke liye Alag Client - kvm9876543210 jaisi ID ke liye
async function startClient(uid) {
  uid = String(uid);
  if (socks[uid]) return socks[uid];
  console.log('Starting Client - ' + uid);

  const { state, saveCreds } = await useMultiFileAuthState('./auth_' + uid);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    auth: state,
    version: version,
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
    console.log('Update - ' + uid + ' - ' + connection + ' - QR:' + (qr ? 'YES' : 'NO'));

    if (qr) {
      const img = await qrcode.toDataURL(qr);
      qrStore[uid] = { qr: img, status: 'waiting', phone: '', pairing: '' };
      console.log('QR Ban Gaya - ' + uid);
    }

    if (connection === 'open') {
      const num = sock.user.id.split(':')[0];
      qrStore[uid] = { qr: '', status: 'connected', phone: num, pairing: '' };
      console.log('Connected - ' + uid + ' - ' + num);
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Closed - ' + uid + ' - Code: ' + code);
      delete socks[uid];
      if (code !== DisconnectReason.loggedOut) {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
        // 5 Sec baad Auto Restart
        setTimeout(() => startClient(uid), 5000);
      } else {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '', pairing: '' };
        try { fs.rmSync('./auth_' + uid, { recursive: true, force: true }); } catch (e) {}
      }
    }
  });

  return sock;
}

app.get('/', (req, res) => res.send('KVM Multiuser Server Chalu Hai ✅ - kvm + Mobile ID Wala'));

// QR - Agar Client Start nahi hai to Auto Start karega
app.get('/qr/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  if (!socks[uid] && !qrStore[uid]) {
    await startClient(uid);
    await new Promise(r => setTimeout(r, 3000));
  }
  res.json(qrStore[uid] || { status: 'waiting', qr: '', phone: '', pairing: '' });
});

// Status Check - Dashboard ke liye
app.get('/status/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  if (!socks[uid] && !qrStore[uid]) await startClient(uid);
  res.json(qrStore[uid] || { status: 'waiting', qr: '', phone: '', pairing: '' });
});

// Connect - QR Start karne ke liye
app.get('/connect/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  if (!socks[uid]) await startClient(uid);
  res.json({ status: 'starting', qr: qrStore[uid]?.qr || '' });
});

// Reset - Logout + Session Delete
app.get('/reset/:uid', async (req, res) => {
  const uid = String(req.params.uid);
  try {
    if (socks[uid]) { try { await socks[uid].logout(); } catch (e) {} delete socks[uid]; }
    delete qrStore[uid];
    fs.rmSync('./auth_' + uid, { recursive: true, force: true });
    res.json({ status: 'reset done' });
  } catch (e) { res.json({ status: 'error', msg: e.message }); }
});

// SEND - Multiuser - API Key Check NAHI hai - Kyuki Har User ki Alag Key hai
// Portal apni DB se API Key Check karega, Server sirf user_id se bhejega
app.post('/send', async (req, res) => {
  const { user_id, to, message } = req.body;
  if (!to || !message) return res.json({ success: false, msg: 'to aur message chahiye' });
  if (!user_id) return res.json({ success: false, msg: 'user_id chahiye - kvm9876543210 jaisa' });

  const uid = String(user_id);
  let sock = socks[uid];
  if (!sock) {
    await startClient(uid);
    await new Promise(r => setTimeout(r, 2000));
    sock = socks[uid];
  }
  if (!sock) return res.json({ success: false, msg: 'Not Connected - Pehle QR Scan Karo - ' + uid });

  try {
    const jid = to.replace(/\D/g, '') + '@s.whatsapp.net';
    await sock.sendMessage(jid, { text: message });
    res.json({ success: true });
  } catch (e) {
    res.json({ success: false, msg: e.message });
  }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Server Chalu - Port ' + PORT));
