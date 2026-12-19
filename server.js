const express = require('express');
const fs = require('fs');
const qrcode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json());

let qrStore = {};
let socks = {};

async function startClient(uid) {
  console.log('Starting Client - ' + uid);
  const { state, saveCreds } = await useMultiFileAuthState('./auth_' + uid);
  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    browser: ['KVM Messenger', 'Chrome', '1.0']
  });
  socks[uid] = sock;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    console.log('Connection Update - ' + uid + ' - ' + connection + ' - QR:' + (qr ? 'YES' : 'NO'));

    if (qr) {
      const img = await qrcode.toDataURL(qr);
      qrStore[uid] = { qr: img, status: 'waiting', phone: '' };
      console.log('QR Ban Gaya - ' + uid);
    }

    if (connection === 'open') {
      const num = sock.user.id.split(':')[0];
      qrStore[uid] = { qr: '', status: 'connected', phone: num };
      console.log('Connected - ' + uid + ' - ' + num);
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Closed - ' + uid + ' - Code: ' + code);
      if (code !== DisconnectReason.loggedOut) {
        console.log('Reconnect kar raha hu - ' + uid);
        setTimeout(() => startClient(uid), 3000);
      } else {
        qrStore[uid] = { qr: '', status: 'disconnected', phone: '' };
        delete socks[uid];
      }
    }
  });
}

// Home
app.get('/', (req, res) => res.send('KVM WhatsApp Server Chalu Hai ✅ - Baileys'));

// QR Dekhne ke liye
app.get('/qr/:uid', (req, res) => {
  const d = qrStore[req.params.uid];
  if (!d) return res.json({ status: 'waiting', qr: '' });
  res.json(d);
});

// Connect Karne ke liye
app.get('/connect/:uid', async (req, res) => {
  const uid = req.params.uid;
  if (!socks[uid]) await startClient(uid);
  res.json({ status: 'starting' });
});

// Reset Karne ke liye - QR na aaye to pehle ye kholo
app.get('/reset/:uid', async (req, res) => {
  const uid = req.params.uid;
  try {
    if (socks[uid]) { try { await socks[uid].logout(); } catch (e) {} delete socks[uid]; }
    delete qrStore[uid];
    fs.rmSync('./auth_' + uid, { recursive: true, force: true });
    console.log('Reset Ho Gaya - ' + uid);
    res.json({ status: 'reset done - ab fir se connect karo' });
  } catch (e) {
    res.json({ status: 'error', msg: e.message });
  }
});

// Status Dekhne ke liye
app.get('/status/:uid', (req, res) => {
  const d = qrStore[req.params.uid];
  res.json(d || { status: 'not_started', qr: '' });
});

// Message Bhejne ke liye
app.post('/send', async (req, res) => {
  const { user_id, to, message } = req.body;
  const sock = socks[user_id] || socks[1] || socks['1'];
  if (!sock) return res.json({ success: false, msg: 'Not Connected - Admin ko pehle Connect karo' });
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
