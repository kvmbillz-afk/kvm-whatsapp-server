const express = require('express');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const qrcode = require('qrcode');
const app = express();
app.use(express.json());

let qrStore = {};
let socks = {};

async function startClient(uid){
  const { state, saveCreds } = await useMultiFileAuthState('./auth_'+uid);
  const sock = makeWASocket({ auth: state, printQRInTerminal: false, browser: ['KVM Messenger','Chrome','1.0'] });
  socks[uid] = sock;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (u)=>{
    const { connection, lastDisconnect, qr } = u;
    if(qr){
      const img = await qrcode.toDataURL(qr);
      qrStore[uid] = { qr: img, status: 'waiting', phone: '' };
      console.log('QR Ban Gaya - '+uid);
    }
    if(connection === 'open'){
      const num = sock.user.id.split(':')[0];
      qrStore[uid] = { qr: '', status: 'connected', phone: num };
      console.log('Connected - '+uid+' - '+num);
    }
    if(connection === 'close'){
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if(shouldReconnect){ startClient(uid); }
      else { qrStore[uid] = { qr:'', status:'disconnected', phone:'' }; delete socks[uid]; }
    }
  });
}

app.get('/', (req,res)=> res.send('KVM WhatsApp Server Chalu Hai ✅ - Baileys'));

app.get('/qr/:uid', (req,res)=>{
  const d = qrStore[req.params.uid];
  if(!d) return res.json({status:'waiting', qr:''});
  res.json(d);
});

app.get('/connect/:uid', async (req,res)=>{
  const uid = req.params.uid;
  if(!socks[uid]) await startClient(uid);
  res.json({status:'starting'});
});

app.post('/send', async (req,res)=>{
  const { user_id, to, message } = req.body;
  const sock = socks[user_id] || socks[1] || socks['1'];
  if(!sock) return res.json({success:false, msg:'Not Connected - Admin ko pehle Connect karo'});
  try{
    const jid = to.replace(/\D/g,'') + '@s.whatsapp.net';
    await sock.sendMessage(jid, { text: message });
    res.json({success:true});
  }catch(e){ res.json({success:false, msg:e.message}); }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=> console.log('Server Chalu - Port '+PORT));
