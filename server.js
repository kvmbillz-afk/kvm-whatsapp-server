const express = require('express');
const fs = require('fs');
const qrcode = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const app = express();
app.use(express.json());

// CORS - Taaki DC CRS Portal se bhi chale
app.use((req,res,next)=>{
  res.header('Access-Control-Allow-Origin','*');
  res.header('Access-Control-Allow-Headers','*');
  res.header('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  if(req.method==='OPTIONS') return res.sendStatus(200);
  next();
});

let qrStore = {};
let socks = {};
const API_KEY = "kvm_ea3e484082124bcaf91b10de1b5c9364";

async function startClient(uid){
  uid = String(uid);
  if(socks[uid]) return socks[uid];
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
      delete socks[uid];
      if(code !== DisconnectReason.loggedOut){
        qrStore[uid] = { qr:'', status:'disconnected', phone:'', pairing:'' };
        // 5 Sec baad Auto Restart - Taaki Disconnect na rahe
        setTimeout(()=> startClient(uid), 5000);
      } else {
        qrStore[uid] = { qr:'', status:'disconnected', phone:'', pairing:'' };
        try{ fs.rmSync('./auth_'+uid, {recursive:true, force:true}); }catch(e){}
      }
    }
  });
  return sock;
}

app.get('/', (req,res)=> res.send('KVM WhatsApp Server Chalu Hai ✅ - Baileys + QR + Pairing'));

// QR - Agar Client Start nahi hai to Auto Start karega - Khali nahi aayega
app.get('/qr/:uid', async (req,res)=>{
  const uid = String(req.params.uid);
  if(!socks[uid] && !qrStore[uid]){
    await startClient(uid);
    // QR banne ke liye 3 Sec ruko
    await new Promise(r=> setTimeout(r, 3000));
  }
  res.json(qrStore[uid] || {status:'waiting', qr:'', phone:'', pairing:''});
});

app.get('/status/:uid', async (req,res)=>{
  const uid = String(req.params.uid);
  if(!socks[uid] && !qrStore[uid]) await startClient(uid);
  res.json(qrStore[uid] || {status:'waiting', qr:'', phone:'', pairing:''});
});

app.get('/connect/:uid', async (req,res)=>{
  const uid = String(req.params.uid);
  if(!socks[uid]) await startClient(uid);
  res.json({status:'starting', qr: qrStore[uid]?.qr || ''});
});

// Pairing Code - QR na aaye to isse Connect karo
app.get('/pair/:uid', async (req,res)=>{
  const uid = String(req.params.uid);
  const phone = (req.query.phone || '').replace(/\D/g,'');
  if(!phone) return res.json({success:false, msg:'?phone=919479540424 daalo'});
  // Agar pehle se Connected hai to Code mat do
  if(qrStore[uid]?.status === 'connected') return res.json({success:true, msg:'Pehle se Connected hai - '+qrStore[uid].phone});
  if(!socks[uid]) await startClient(uid);
  await new Promise(r=> setTimeout(r, 3000));
  try{
    const code = await socks[uid].requestPairingCode(phone);
    qrStore[uid] = { qr:'', status:'pairing', phone: phone, pairing: code };
    res.json({success:true, pairing: code, msg:'WhatsApp > Linked Devices > Link with Phone Number me ye Code daalo - 20 Sec ke andar'});
  }catch(e){ res.json({success:false, msg:e.message}); }
});

app.get('/reset/:uid', async (req,res)=>{
  const uid = String(req.params.uid);
  try{
    if(socks[uid]){ try{ await socks[uid].logout(); }catch(e){} delete socks[uid]; }
    delete qrStore[uid];
    fs.rmSync('./auth_'+uid, {recursive:true, force:true});
    res.json({status:'reset done'});
  }catch(e){ res.json({status:'error', msg:e.message}); }
});

// SEND - DC CRS Portal + Purana Portal dono se chalega
app.post('/send', async (req,res)=>{
  const { user_id, to, message, api_key } = req.body;
  if(api_key && api_key !== API_KEY) return res.json({success:false, msg:'Invalid API Key'});
  if(!to || !message) return res.json({success:false, msg:'to aur message chahiye'});
  const uid = String(user_id || 1);
  let sock = socks[uid] || socks['1'] || socks[1];
  if(!sock){
    await startClient(uid);
    await new Promise(r=> setTimeout(r, 2000));
    sock = socks[uid];
  }
  if(!sock) return res.json({success:false, msg:'Not Connected - Pehle Pair Karo'});
  if(qrStore[uid]?.status !== 'connected'){
    // Socket hai par Status Connected nahi hai - Fir bhi try karo, nahi to Not Connected bolo
    // Comment: Agar baar baar Not Connected aaye to pehle /qr check karo
  }
  try{
    const jid = to.replace(/\D/g,'') + '@s.whatsapp.net';
    await sock.sendMessage(jid, {text: message});
    res.json({success:true});
  }catch(e){ res.json({success:false, msg:e.message}); }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, ()=> console.log('Server Chalu - Port '+PORT));
