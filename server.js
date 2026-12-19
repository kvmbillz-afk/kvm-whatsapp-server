const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const express = require('express');
const mysql = require('mysql2/promise');
const app = express();
app.use(express.json());

let qrStore = {}; // QR Memory me Save - DB fail bhi ho to chalega
let clients = {};
let db = null;

// DB Connect - Fail ho to bhi Server nahi marega
async function initDB(){
  try{
    db = await mysql.createPool({
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      password: process.env.DB_PASS,
      database: process.env.DB_NAME,
      port: 3306,
      waitForConnections: true,
      connectionLimit: 5
    });
    console.log("DB Connected ✅");
  }catch(e){ console.log("DB Fail, Memory Mode me chal raha hu: "+e.message); db=null; }
}
initDB();

async function saveQR(uid, img){
  qrStore[uid] = { qr: img, status: 'waiting' };
  if(!db) return;
  try{ await db.execute("INSERT INTO whatsapp_sessions (user_id, qr_code, status) VALUES (?,?, 'waiting') ON DUPLICATE KEY UPDATE qr_code=?, status='waiting'", [uid, img, img]); }catch(e){ console.log("DB QR Save Fail: "+e.message); }
}
async function saveConnected(uid, num){
  qrStore[uid] = { qr: '', status: 'connected', phone: num };
  if(!db) return;
  try{ await db.execute("UPDATE whatsapp_sessions SET phone_number=?, status='connected', qr_code='' WHERE user_id=?", [num, uid]); }catch(e){ console.log("DB Conn Save Fail: "+e.message); }
}

app.get('/', (req,res)=> res.send("KVM WhatsApp Server Chalu Hai ✅"));

// QR Memory se dene ke liye - PHP isi se lega
app.get('/qr/:uid', (req,res)=>{
  const d = qrStore[req.params.uid];
  if(!d) return res.json({status:'waiting', qr:''});
  res.json(d);
});

app.get('/connect/:user_id', (req,res)=>{
  const user_id = req.params.user_id;
  if(clients[user_id]) return res.json({status:'already'});
  const client = new Client({
    authStrategy: new LocalAuth({ clientId: 'user_'+user_id }),
    puppeteer: { headless: true, args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu'] }
  });
  clients[user_id] = client;
  client.on('qr', async (qr)=>{
    const img = await qrcode.toDataURL(qr);
    await saveQR(user_id, img);
  });
  client.on('ready', async ()=>{
    const num = client.info.wid.user;
    await saveConnected(user_id, num);
  });
  client.on('disconnected', async ()=>{
    qrStore[user_id] = { qr:'', status:'disconnected' };
    if(db){ try{ await db.execute("UPDATE whatsapp_sessions SET status='disconnected' WHERE user_id=?", [user_id]); }catch(e){} }
    delete clients[user_id];
  });
  client.initialize();
  res.json({status:'starting'});
});

app.post('/send', async (req,res)=>{
  const { user_id, to, message } = req.body;
  const client = clients[user_id] || clients[1] || clients['1'];
  if(!client) return res.json({success:false, msg:'Not Connected - Admin ko pehle Connect karo'});
  try{ await client.sendMessage(to.replace(/\D/g,'')+'@c.us', message); res.json({success:true}); }
  catch(e){ res.json({success:false, msg:e.message}); }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=> console.log("Server Chalu - Port "+PORT));
