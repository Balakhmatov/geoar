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
 res.status(ready?200:503).json({status:ready?'ok':'unavailable',service:'geoar',version:'0.1.0',revision:REVISION,database:ready?'connected':'disconnected'});
});
app.use((err,req,res,next)=>{console.error(err.message);res.status(500).json({error:'Server error'});});

async function start(){
 await mongoose.connect(process.env.MONGO_URI,{maxPoolSize:5,serverSelectionTimeoutMS:5000});
 await Promise.all([User.init(),WorldObject.init()]);
 console.log('MongoDB connected');
 server.listen(PORT,'127.0.0.1',()=>console.log('GEO AR running on port '+PORT));
}
start().catch(err=>{console.error(err.message);process.exit(1);});
