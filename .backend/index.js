require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = Number(process.env.PORT || 3130);
const SECRET = process.env.JWT_SECRET;
const REVISION = process.env.GEOAR_DEPLOY_SHA || 'local';
if (!SECRET || SECRET.length < 48) throw new Error('Invalid JWT_SECRET');

app.set('trust proxy', 'loopback');
app.use(helmet());
app.use(express.json({limit:'32kb'}));
app.use('/api',rateLimit({windowMs:60000,limit:240,standardHeaders:true,legacyHeaders:false}));

const userSchema = new mongoose.Schema({
 login:{type:String,unique:true,required:true},
 passwordHash:{type:String,required:true,select:false},
 name:{type:String,required:true},
 avatar:{type:String,default:'🦊'},
 bio:{type:String,default:''},
 visibility:{type:String,enum:['public','friends','private'],default:'private'},
 showActivity:{type:Boolean,default:true},
 lastSeenAt:{type:Date,default:Date.now},
 location:{lat:Number,lon:Number,publicLat:Number,publicLon:Number,accuracy:Number,updatedAt:Date}
},{timestamps:true});
userSchema.index({visibility:1,'location.publicLat':1,'location.publicLon':1});
const User=mongoose.model('User',userSchema);

const objectSchema=new mongoose.Schema({
 type:{type:String,enum:['bonus','tourism','history','business','ai_character','event'],required:true},
 title:{type:String,required:true},
 description:String,
 demo:{type:Boolean,default:false},
 sourceUrl:String,
 lat:{type:Number,required:true},lon:{type:Number,required:true},
 height:{type:Number,default:1.5},
 visibilityRadius:{type:Number,default:300},
 interactionRadius:{type:Number,default:25},
 mapIcon:String,
 ar:{mode:{type:String,enum:['bubble','hologram','model3d','image','character'],default:'bubble'},assetUrl:String,scale:{type:Number,default:1}},
 reward:{type:{type:String,enum:['none','points','coupon','collectible'],default:'none'},amount:{type:Number,default:0}},
 activeFrom:Date,activeTo:Date,enabled:{type:Boolean,default:true}
},{timestamps:true});
objectSchema.index({enabled:1,lat:1,lon:1});
const WorldObject=mongoose.model('WorldObject',objectSchema,'world_objects');

function tokenFor(user){
 return jwt.sign({},SECRET,{subject:String(user._id),algorithm:'HS256',issuer:'geoar',expiresIn:'7d'});
}
function verifyToken(token){
 const payload=jwt.verify(token,SECRET,{algorithms:['HS256'],issuer:'geoar'});
 if(!mongoose.isValidObjectId(payload.sub))throw Error('Invalid user');
 return payload.sub;
}
function auth(req,res,next){
 try{
 const header=req.headers.authorization||'';
 if(!header.startsWith('Bearer '))return res.status(401).json({error:'Unauthorized'});
 req.userId=verifyToken(header.slice(7));next();
 }catch{res.status(401).json({error:'Invalid token'});}
}
const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const authLimit=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false});
function profile(user){
 return {id:String(user._id),login:user.login,name:user.name,avatar:user.avatar,bio:user.bio,visibility:user.visibility,showActivity:user.showActivity,lastSeenAt:user.lastSeenAt,location:user.location};
}
function validPassword(password){return typeof password==='string'&&password.length>=8&&Buffer.byteLength(password)<=72;}

app.post('/api/auth/register',authLimit,route(async(req,res)=>{
 const body=req.body||{};
 const login=String(body.login||'').trim().toLowerCase(),name=String(body.name||'').trim();
 if(!/^[a-z0-9_]{3,30}$/.test(login)||!validPassword(body.password)||!name||name.length>50)return res.status(400).json({error:'Invalid registration data'});
 const passwordHash=await bcrypt.hash(body.password,12);
 try{
 const user=await User.create({login,name,passwordHash});
 res.status(201).json({token:tokenFor(user),user:profile(user)});
 }catch(e){if(e.code===11000)return res.status(409).json({error:'Login already exists'});throw e;}
}));
app.post('/api/auth/login',authLimit,route(async(req,res)=>{
 const body=req.body||{},login=String(body.login||'').trim().toLowerCase();
 if(!validPassword(body.password))return res.status(401).json({error:'Invalid credentials'});
 const user=await User.findOne({login}).select('+passwordHash');
 if(!user||!(await bcrypt.compare(body.password,user.passwordHash)))return res.status(401).json({error:'Invalid credentials'});
 user.lastSeenAt=new Date();await user.save();notifyMap();
 res.json({token:tokenFor(user),user:profile(user)});
}));

let notifyTimer=null;
function notifyMap(){
 if(notifyTimer)return;
 notifyTimer=setTimeout(()=>{notifyTimer=null;io.emit('map:changed');},1000);
}
io.use(async(socket,next)=>{
 try{
 const id=verifyToken(socket.handshake.auth.token);
 if(!(await User.exists({_id:id})))return next(new Error('Unauthorized'));
 socket.userId=id;next();
 }catch{next(new Error('Unauthorized'));}
});

app.get('/api/me',auth,route(async(req,res)=>{
 const user=await User.findById(req.userId);
 if(!user)return res.status(404).json({error:'User not found'});
 res.json(profile(user));
}));
app.patch('/api/me',auth,route(async(req,res)=>{
 const body=req.body||{},update={};
 for(const [field,max] of [['name',50],['avatar',32],['bio',200]]){
 if(typeof body[field]==='string'){
 const value=body[field].trim();
 if(value.length>max||(field==='name'&&!value))return res.status(400).json({error:'Invalid '+field});
 update[field]=value;
 }}
 if(body.visibility!==undefined){
 if(!['public','friends','private'].includes(body.visibility))return res.status(400).json({error:'Invalid visibility'});
 update.visibility=body.visibility;
 }
 if(typeof body.showActivity==='boolean')update.showActivity=body.showActivity;
 const operation={$set:update};
 if(update.visibility==='private')operation.$unset={location:1};
 const user=await User.findByIdAndUpdate(req.userId,operation,{new:true,runValidators:true});
 if(!user)return res.status(404).json({error:'User not found'});
 notifyMap();res.json(profile(user));
}));
app.post('/api/presence',auth,route(async(req,res)=>{
 const user=await User.findByIdAndUpdate(req.userId,{lastSeenAt:new Date()});
 if(!user)return res.status(404).json({error:'User not found'});
 notifyMap();res.json({ok:true});
}));
app.put('/api/location',auth,route(async(req,res)=>{
 const {lat,lon,accuracy}=req.body||{};
 if(!Number.isFinite(lat)||Math.abs(lat)>85||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isFinite(accuracy)||accuracy<0||accuracy>5000)return res.status(400).json({error:'Invalid location'});
 const grid=.005;
 const location={lat,lon,accuracy,publicLat:Math.round(lat/grid)*grid,publicLon:Math.round(lon/grid)*grid,updatedAt:new Date()};
 const user=await User.findOneAndUpdate({_id:req.userId,visibility:{$in:['public','friends']}},{$set:{location}});
 if(!user)return res.status(403).json({error:'Location sharing disabled'});
 notifyMap();res.json({ok:true});
}));
app.get('/api/people',auth,route(async(req,res)=>{
 const now=Date.now();
 const users=await User.find({_id:{$ne:req.userId},visibility:'public','location.updatedAt':{$gte:new Date(now-86400000)},lastSeenAt:{$gte:new Date(now-7*86400000)}})
 .select('name avatar bio location lastSeenAt showActivity').sort({'location.updatedAt':-1}).limit(200).lean();
 res.json(users.map(user=>({id:String(user._id),name:user.name,avatar:user.avatar,bio:user.bio,lat:user.location.publicLat,lon:user.location.publicLon,locationAt:user.location.updatedAt,lastSeenAt:user.showActivity?user.lastSeenAt:null,online:user.showActivity?now-new Date(user.lastSeenAt).getTime()<90000:null,stale:now-new Date(user.location.updatedAt).getTime()>1800000})));
}));
app.get('/api/objects',route(async(req,res)=>{
 const now=new Date();
 const objects=await WorldObject.find({enabled:true,$and:[{$or:[{activeFrom:null},{activeFrom:{$lte:now}}]},{$or:[{activeTo:null},{activeTo:{$gte:now}}]}]}).limit(500).lean();
 res.json(objects);
}));
app.get('/api/health',(req,res)=>{
 const ready=mongoose.connection.readyState===1;
 res.status(ready?200:503).json({status:ready?'ok':'unavailable',service:'geoar',version:'0.2.0',revision:REVISION,database:ready?'connected':'disconnected'});
});
app.use((err,req,res,next)=>{console.error(err.message);res.status(500).json({error:'Server error'});});

// Initial city catalog. Stable IDs make this insert-only and safe on restart.
// Geographic points are public landmarks; AR elevations/radii are initial estimates.
const initialCityCatalog=[
  {
    "_id": "680000000000000000000001",
    "type": "history",
    "title": "Новгородский кремль",
    "lat": 58.521446,
    "lon": 31.275557,
    "height": 12,
    "visibilityRadius": 450,
    "interactionRadius": 25,
    "mapIcon": "🏰",
    "description": "Крепость на левом берегу Волхова, историческое ядро города.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000002",
    "type": "history",
    "title": "Софийский собор",
    "lat": 58.522049,
    "lon": 31.276564,
    "height": 12,
    "visibilityRadius": 220,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Каменный собор XI века в Новгородском детинце.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000003",
    "type": "history",
    "title": "Тысячелетие России",
    "lat": 58.521156,
    "lon": 31.275266,
    "height": 5,
    "visibilityRadius": 140,
    "interactionRadius": 25,
    "mapIcon": "🏛️",
    "description": "Монумент, открытый в 1862 году в честь тысячелетия российской государственности.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000004",
    "type": "history",
    "title": "Владычная палата",
    "lat": 58.522698,
    "lon": 31.276067,
    "height": 5,
    "visibilityRadius": 140,
    "interactionRadius": 25,
    "mapIcon": "🏛️",
    "description": "Грановитая палата — памятник средневековой гражданской архитектуры.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000005",
    "type": "tourism",
    "title": "Музей изобразительных искусств",
    "lat": 58.52186,
    "lon": 31.26983,
    "height": 5,
    "visibilityRadius": 180,
    "interactionRadius": 25,
    "mapIcon": "🖼️",
    "description": "Музей на Победы-Софийской площади в здании бывшего Дворянского собрания.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000006",
    "type": "history",
    "title": "Ярославово дворище",
    "lat": 58.518784,
    "lon": 31.284666,
    "height": 4,
    "visibilityRadius": 300,
    "interactionRadius": 25,
    "mapIcon": "🏛️",
    "description": "Ансамбль древнего Торга и княжеского двора на Торговой стороне.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000007",
    "type": "history",
    "title": "Николо-Дворищенский собор",
    "lat": 58.517819,
    "lon": 31.28516,
    "height": 7,
    "visibilityRadius": 160,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Храм, заложенный в 1113 году на территории Ярославова дворища.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000008",
    "type": "history",
    "title": "Церковь Параскевы Пятницы",
    "lat": 58.518491,
    "lon": 31.286111,
    "height": 4,
    "visibilityRadius": 130,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Средневековый храм на Торгу, связанный с историей новгородского купечества.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000009",
    "type": "history",
    "title": "Церковь Спаса на Ильине",
    "lat": 58.517393,
    "lon": 31.295567,
    "height": 6,
    "visibilityRadius": 180,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Храм XIV века с сохранившимися фресками Феофана Грека.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "68000000000000000000000a",
    "type": "history",
    "title": "Знаменский собор",
    "lat": 58.517147,
    "lon": 31.294313,
    "height": 7,
    "visibilityRadius": 180,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Архитектурный памятник конца XVII века на Торговой стороне.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "68000000000000000000000b",
    "type": "history",
    "title": "Алексеевская башня",
    "lat": 58.512622,
    "lon": 31.269416,
    "height": 6,
    "visibilityRadius": 220,
    "interactionRadius": 25,
    "mapIcon": "🏰",
    "description": "Белая башня — сохранившаяся часть оборонительных сооружений Окольного города.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "68000000000000000000000c",
    "type": "history",
    "title": "Монумент Победы",
    "lat": 58.516784,
    "lon": 31.275358,
    "height": 9,
    "visibilityRadius": 250,
    "interactionRadius": 25,
    "mapIcon": "🕊️",
    "description": "Мемориал, открытый в 1974 году в память об освобождении Новгорода.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "68000000000000000000000d",
    "type": "tourism",
    "title": "Кремлёвский парк",
    "lat": 58.523255,
    "lon": 31.273377,
    "height": 2,
    "visibilityRadius": 200,
    "interactionRadius": 25,
    "mapIcon": "🌳",
    "description": "Прогулочная зона вокруг стен Детинца.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "68000000000000000000000e",
    "type": "tourism",
    "title": "Пешеходный мост",
    "lat": 58.520319,
    "lon": 31.280488,
    "height": 2,
    "visibilityRadius": 180,
    "interactionRadius": 25,
    "mapIcon": "🌉",
    "description": "Мост через Волхов, соединяющий Софийскую и Торговую стороны.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "68000000000000000000000f",
    "type": "history",
    "title": "Антониев монастырь",
    "lat": 58.540788,
    "lon": 31.288923,
    "height": 7,
    "visibilityRadius": 250,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Исторический монастырский ансамбль на северной части Торговой стороны.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000010",
    "type": "tourism",
    "title": "Витославлицы",
    "lat": 58.490332,
    "lon": 31.272345,
    "height": 3,
    "visibilityRadius": 300,
    "interactionRadius": 25,
    "mapIcon": "🪵",
    "description": "Музей деревянного зодчества под открытым небом.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000011",
    "type": "history",
    "title": "Юрьев монастырь",
    "lat": 58.487967,
    "lon": 31.285,
    "height": 9,
    "visibilityRadius": 350,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Древняя монастырская обитель возле истока Волхова.",
    "sourceUrl": "https://autotravel.ru/excite.php/23/1",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000012",
    "type": "history",
    "title": "Рюриково городище",
    "lat": 58.493866,
    "lon": 31.298161,
    "height": 3,
    "visibilityRadius": 350,
    "interactionRadius": 25,
    "mapIcon": "🏛️",
    "description": "Археологический памятник ранней истории Новгорода и княжеская резиденция.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000013",
    "type": "history",
    "title": "Спас на Нередице",
    "lat": 58.497133,
    "lon": 31.31155,
    "height": 5,
    "visibilityRadius": 220,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Храм 1198 года на горе Нередице.",
    "sourceUrl": "https://autotravel.ru/excite.php/23/1",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000014",
    "type": "history",
    "title": "Перынский скит",
    "lat": 58.474233,
    "lon": 31.275433,
    "height": 3,
    "visibilityRadius": 220,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Исторический ансамбль у истока Волхова.",
    "sourceUrl": "https://autotravel.ru/excite.php/23/1",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000015",
    "type": "history",
    "title": "Памятник Рахманинову",
    "lat": 58.524183,
    "lon": 31.272583,
    "height": 2,
    "visibilityRadius": 130,
    "interactionRadius": 25,
    "mapIcon": "🎵",
    "description": "Памятник композитору в сквере возле Кремля.",
    "sourceUrl": "https://autotravel.ru/excite.php/23/1",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000016",
    "type": "history",
    "title": "Церковь Петра и Павла в Кожевниках",
    "lat": 58.53315,
    "lon": 31.278883,
    "height": 5,
    "visibilityRadius": 180,
    "interactionRadius": 25,
    "mapIcon": "⛪",
    "description": "Каменный храм начала XV века.",
    "sourceUrl": "https://autotravel.ru/excite.php/23/1",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000017",
    "type": "history",
    "title": "Путевой дворец",
    "lat": 58.520376,
    "lon": 31.284014,
    "height": 5,
    "visibilityRadius": 160,
    "interactionRadius": 25,
    "mapIcon": "🏛️",
    "description": "Архитектурный ансамбль XVIII века на Торговой стороне.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "680000000000000000000018",
    "type": "tourism",
    "title": "Новгородский музей-заповедник",
    "lat": 58.520649,
    "lon": 31.274804,
    "height": 4,
    "visibilityRadius": 140,
    "interactionRadius": 25,
    "mapIcon": "🖼️",
    "description": "Музейные экспозиции в здании Присутственных мест в Детинце.",
    "sourceUrl": "https://tripse.ru/sights/russia/city-veliky-novgorod",
    "demo": false,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "670000000000000000000001",
    "type": "business",
    "title": "Тестовая AR-витрина",
    "description": "Тестовый объект для проверки распознавания фасада. Не коммерческое предложение.",
    "lat": 58.526708,
    "lon": 31.231747,
    "height": 20,
    "visibilityRadius": 300,
    "interactionRadius": 25,
    "mapIcon": "◎",
    "demo": true,
    "ar": {
      "mode": "bubble",
      "scale": 1
    },
    "reward": {
      "type": "none",
      "amount": 0
    },
    "enabled": true
  },
  {
    "_id": "670000000000000000000002",
    "type": "bonus",
    "title": "Тестовый подарок",
    "description": "Демонстрационная награда — 100 баллов. Получение пока недоступно.",
    "lat": 58.52695,
    "lon": 31.2322,
    "height": 1.5,
    "visibilityRadius": 200,
    "interactionRadius": 25,
    "mapIcon": "🎁",
    "demo": true,
    "ar": {
      "mode": "hologram",
      "scale": 1
    },
    "reward": {
      "type": "points",
      "amount": 100
    },
    "enabled": true
  }
];
async function seedCityCatalog(){
 const now=new Date();
 await WorldObject.bulkWrite(initialCityCatalog.map(({_id,...item})=>({
  updateOne:{filter:{_id:new mongoose.Types.ObjectId(_id)},update:{$setOnInsert:{...item,createdAt:now,updatedAt:now}},upsert:true,timestamps:false}
 })),{ordered:true});
 // Mark known legacy test records explicitly; don't alter other records or delete data.
 await WorldObject.updateMany({_id:{$in:[1,2,3,4,5,6].map(i=>new mongoose.Types.ObjectId('67000000000000000000000'+i))}},{$set:{demo:true}});
 // Retire old fictional history, tourism, AI and event placeholders, if present.
 await WorldObject.updateMany({_id:{$in:[3,4,5,6].map(i=>new mongoose.Types.ObjectId('67000000000000000000000'+i))},description:/демонстрац/i},{$set:{enabled:false}});
 console.log('Initial city catalog checked: '+initialCityCatalog.length);
}
async function start(){
 await mongoose.connect(process.env.MONGO_URI,{maxPoolSize:5,serverSelectionTimeoutMS:5000});
 await Promise.all([User.init(),WorldObject.init()]);
 await seedCityCatalog();
 console.log('MongoDB connected');
 server.listen(PORT,'127.0.0.1',()=>console.log('GEO AR running on port '+PORT));
}
start().catch(err=>{console.error(err.message);process.exit(1);});
