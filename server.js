const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const express = require('express');
const mysql = require('mysql2');
const app = express();
app.use(express.json());
const db = mysql.createConnection({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "athoonli_whatsapp",
  password: process.env.DB_PASS || "athoonli_whatsapp",
  database: process.env.DB_NAME || "athoonli_whatsapp",
  port: 3306
});
let clients = {};
app.get('/', (req, res) => { res.send("KVM WhatsApp Server Chalu Hai ✅"); });
app.get('/connect/:user_id', (req, res) => {
  const user_id = req.params.user_id;
  if(clients[user_id]) return res.json({status: 'already'});
  const client = new Client({
    authStrategy: new LocalAuth({ clientId: 'user_' + user_id }),
    puppeteer: { headless: true, args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu'] }
  });
  clients[user_id] = client;
  client.on('qr', async (qr) => {
    const img = await qrcode.toDataURL(qr);
    db.query("INSERT INTO whatsapp_sessions (user_id, qr_code, status) VALUES (?,?, 'waiting') ON DUPLICATE KEY UPDATE qr_code=?, status='waiting'", [user_id, img, img]);
  });
  client.on('ready', () => {
    const num = client.info.wid.user;
    db.query("UPDATE whatsapp_sessions SET phone_number=?, status='connected', qr_code='' WHERE user_id=?", [num, user_id]);
  });
  client.on('disconnected', () => {
    db.query("UPDATE whatsapp_sessions SET status='disconnected' WHERE user_id=?", [user_id]);
    delete clients[user_id];
  });
  client.initialize();
  res.json({status: 'starting'});
});
app.post('/send', async (req, res) => {
  const { user_id, to, message } = req.body;
  const client = clients[user_id];
  if(!client) return res.json({success: false, msg: 'Not Connected'});
  try { await client.sendMessage(to + '@c.us', message); res.json({success: true}); }
  catch(e){ res.json({success: false, msg: e.message}); }
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server Chalu - Port " + PORT));
