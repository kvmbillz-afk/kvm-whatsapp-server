const express = require('express');
const fs = require('fs');
const qrcode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const app = express();
app.use(express.json());
let qrStore = {};
let socks = {};

async function startClient(uid){
  console.log('Starting Client - '+uid);
  const { state, saveCreds } = await useMultiFileAuthState('./auth_'+uid);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    auth: state,
    version: version,
    printQRInTerminal: false,
    browser: ['KVM Messenger','Chrome','1.0'],
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    keepAliveIntervalMs: 10000
  });
  socks[uid] = sock;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async (u)=>{
    const { connection, lastDisconnect, qr } = u;
    console.log('Update - '+uid+' - '+connection+' - QR:'+(qr?'YES':'NO'));
    if(qr){
      const img = await qrcode.toDataURL(qr);
      qrStore[uid] = { qr: img, status: 'waiting', phone: '', pairing: '' };
      console.log('QR Ban Gaya - '+uid);
    }
    if(connection === 'open'){
      const num = sock.user.id.split(':')[0];
      qrStore[uid] = { qr: '', status: 'connected', phone: num, pairing: '' };
      console.log('Connected - '+uid+' - '+num);
    }
    if(connection === 'close'){
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Closed - '+uid+' - Code: '+code);
      if(code !== DisconnectReason.loggedOut){
        setTimeout(()=> startClient(uid), 5000);
      } else {
        qrStore[uid] = { qr:'', status:'disconnected', phone:'', pairing:'' };
        delete socks[uid];
      }
    }
  });
}

app.get('/', (req,res)=> res.send('KVM WhatsApp Server Chalu Hai ✅ - Baileys + Pairing'));
app.get('/qr/:uid', (req,res)=> res.json(qrStore[req.params.uid] || {status:'waiting', qr:'', pairing:''}));
app.get('/connect/:uid', async (req,res)=>{
  const uid = req.params.uid;
  if(!socks[uid]) await startClient(uid);
  res.json({status:'starting'});
});

// Pairing Code - QR na aaye to isse Connect karo
app.get('/pair/:uid', async (req,res)=>{
  const uid = req.params.uid;
  const phone = (req.query.phone || '').replace(/\D/g,'');
  if(!phone) return res.json({success:false, msg:'?phone=919589340240 daalo'});
  if(!socks[uid]) await startClient(uid);
  // 3 Sec ruko taaki Socket Ready ho
  await new Promise(r=> setTimeout(r, 3000));
  try{
    const code = await socks[uid].requestPairingCode(phone);
    qrStore[uid] = { qr:'', status:'pairing', phone: phone, pairing: code };
    res.json({success:true, pairing: code, msg:'WhatsApp > Linked Devices > Link with Phone Number me ye Code daalo'});
  }catch(e){ res.json({success:false, msg:e.message}); }
});

app.get('/reset/:uid', async (req,res)=>{
  const uid = req.params.uid;
  try{
    if(socks[uid]){ try{ await socks[uid].logout(); }catch(e){} delete socks[uid]; }
    delete qrStore[uid];
    fs.rmSync('./auth_'+uid, {recursive:true, force:true});
    res.json({status:'reset done'});
  }catch(e){ res.json({status:'error', msg:e.message}); }
});

app.post('/send', async (req,res)=>{
  const { user_id, to, message } = req.body;
  const sock = socks[user_id] || socks[1] || socks['1'];
  if(!sock) return res.json({success:false, msg:'Not Connected'});
  try{
    await sock.sendMessage(to.replace(/\D/g,'')+'@s.whatsapp.net', {text: message});
    res.json({success:true});
  }catch(e){ res.json({success:false, msg:e.message}); }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=> console.log('Server Chalu - Port '+PORT));
