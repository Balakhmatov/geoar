require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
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
const smallJson=express.json({limit:'32kb'}),avatarJson=express.json({limit:'400kb'}),feedJson=express.json({limit:'900kb'});
app.use((req,res,next)=>(req.method==='POST'&&req.path==='/api/feed/posts'?feedJson:req.method==='PATCH'&&req.path==='/api/me'?avatarJson:smallJson)(req,res,next));
app.use('/api',rateLimit({windowMs:60000,limit:240,standardHeaders:true,legacyHeaders:false}));

const userSchema = new mongoose.Schema({
 login:{type:String,unique:true,required:true},
 username:{type:String,unique:true,sparse:true,default:undefined,match:/^[a-z0-9][a-z0-9_.]{2,19}$/},
 passwordHash:{type:String,required:true,select:false},
 guest:{type:Boolean,default:false},
 organizerRole:{type:String,enum:['user','organization'],default:'user'},organizationName:{type:String,default:'',maxlength:100},
 guestExpiresAt:Date,
 oauthIdentity:{type:String,unique:true,sparse:true,select:false},
 adminGoogleEmailHash:{type:String,default:undefined},
 name:{type:String,required:true},
 avatar:{type:String,default:'🦊'},
 avatarPhoto:{type:String,default:''},
 avatarFull:{type:String,default:'',select:false},
 bio:{type:String,default:''},
 status:{type:String,default:'',maxlength:50},
 visibility:{type:String,enum:['public','friends','private'],default:'private'},
 showActivity:{type:Boolean,default:true},
 exactFriends:{type:Boolean,default:false},
 exactPublic:{type:Boolean,default:false},
 lastSeenAt:{type:Date,default:Date.now},
 favoritePlaces:{type:[mongoose.Schema.Types.ObjectId],default:undefined,select:false},
 hiddenCircleUsers:{type:[mongoose.Schema.Types.ObjectId],default:undefined,select:false},
 discoverable:{type:Boolean,default:true},
 recommendByPlaces:{type:Boolean,default:false},
 shareAchievements:{type:Boolean,default:false},
 dismissedPeople:{type:[mongoose.Schema.Types.ObjectId],default:undefined,select:false},
 tourVisits:{type:Map,of:Date,default:undefined},
 tourProgress:{type:Map,of:new mongoose.Schema({visited:{type:[String],default:[]},startedAt:Date,completedAt:Date,mode:{type:String,enum:['walk','car'],default:'walk'}},{_id:false}),default:undefined},
 location:{lat:Number,lon:Number,publicLat:Number,publicLon:Number,accuracy:Number,updatedAt:Date}
},{timestamps:true});
userSchema.index({visibility:1,'location.publicLat':1,'location.publicLon':1});
userSchema.index({guestExpiresAt:1},{expireAfterSeconds:0});
const User=mongoose.model('User',userSchema);
const friendshipSchema=new mongoose.Schema({
 _id:String,members:{type:[mongoose.Schema.Types.ObjectId],required:true},
 requester:{type:mongoose.Schema.Types.ObjectId,required:true},
 status:{type:String,enum:['pending','accepted'],default:'pending'}
},{timestamps:true});
friendshipSchema.index({members:1,status:1});
const Friendship=mongoose.model('Friendship',friendshipSchema,'friendships');
const directMessageSchema=new mongoose.Schema({
 conversation:{type:String,required:true},sender:{type:mongoose.Schema.Types.ObjectId,required:true},recipient:{type:mongoose.Schema.Types.ObjectId,required:true},text:{type:String,default:'',maxlength:2000},circle:{type:new mongoose.Schema({id:String,placeId:String,version:String,authorId:String,authorName:String,placeTitle:String},{_id:false}),default:undefined},readAt:{type:Date,default:null}
},{timestamps:true});
directMessageSchema.index({conversation:1,_id:-1});
directMessageSchema.index({recipient:1,readAt:1,conversation:1});
const DirectMessage=mongoose.model('DirectMessage',directMessageSchema,'direct_messages');

function friendshipKey(a,b){return [String(a),String(b)].sort().join(':');}
function friendshipState(row,viewer){
 return !row?'none':row.status==='accepted'?'accepted':String(row.requester)===String(viewer)?'outgoing':'incoming';
}
function sharedCoordinates(user,isFriend){
 const l=user.location;
 const exact=((user.visibility==='public'&&user.exactPublic===true)||(isFriend&&['friends','public'].includes(user.visibility)&&user.exactFriends===true))&&Number.isFinite(l?.lat)&&Number.isFinite(l?.lon);
 return {lat:exact?l.lat:l?.publicLat,lon:exact?l.lon:l?.publicLon,exact};
}
const sessionSchema=new mongoose.Schema({_id:String,userId:{type:mongoose.Schema.Types.ObjectId,required:true},expiresAt:{type:Date,required:true}},{versionKey:false});
sessionSchema.index({expiresAt:1},{expireAfterSeconds:0});
const LoginSession=mongoose.model('LoginSession',sessionSchema,'login_sessions');
const oauthFlowSchema=new mongoose.Schema({_id:String,provider:String,verifier:String,sessionHash:String,origin:String,expiresAt:Date},{versionKey:false});
oauthFlowSchema.index({expiresAt:1},{expireAfterSeconds:0});
const OAuthFlow=mongoose.model('OAuthFlow',oauthFlowSchema,'oauth_flows');
const SESSION_COOKIE='__Host-geoar_session',SESSION_MS=30*86400000;
const cookieOptions={httpOnly:true,secure:true,sameSite:'strict',path:'/'};
function sessionSecret(req){
 const prefix=SESSION_COOKIE+'=';
 const value=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(prefix))?.slice(prefix.length)||'';
 return /^[a-f0-9]{64}$/.test(value)?value:'';
}
function sessionHash(secret){return crypto.createHash('sha256').update(secret).digest('hex');}
async function issueSession(req,res,user){
 const secret=crypto.randomBytes(32).toString('hex');
 const old=sessionSecret(req);
 await LoginSession.create({_id:sessionHash(secret),userId:user._id,expiresAt:new Date(Date.now()+SESSION_MS)});
 if(old)await LoginSession.deleteOne({_id:sessionHash(old)});
 res.cookie(SESSION_COOKIE,secret,{...cookieOptions,maxAge:SESSION_MS});
}
function isTrustedWrite(req){
 if(['GET','HEAD','OPTIONS'].includes(req.method))return true;
 const origin=req.get('Origin');
 return ['https://pullup.website','https://www.pullup.website','https://cityai.site','https://www.cityai.site'].includes(origin)||(!origin&&req.get('Sec-Fetch-Site')==='same-origin');
}

const objectSchema=new mongoose.Schema({
 type:{type:String,enum:['bonus','tourism','history','business','ai_character','event'],required:true},
 title:{type:String,required:true},
 description:String,
 demo:{type:Boolean,default:false},
 sourceUrl:String,
 referencePhotos:{type:[new mongoose.Schema({url:String,thumbUrl:String,creditUrl:String,credit:String,theme:String},{_id:false})],default:undefined},
 venueAddress:String,venueHours:String,venueHoursSource:String,venueVerifiedAt:String,venueStatus:String,venuePhone:String,
 venueSpaces:{type:[new mongoose.Schema({key:String,title:String,format:String,hours:String,status:String,sourceUrl:String},{_id:false})],default:undefined},
 photo:{url:String,thumbUrl:String,creditUrl:String,credit:String},
 photos:{type:[new mongoose.Schema({url:String,thumbUrl:String,creditUrl:String,credit:String,theme:String},{_id:false})],default:undefined},
 lat:{type:Number,required:true},lon:{type:Number,required:true},
 navigationPoint:{lat:Number,lon:Number},
 height:{type:Number,default:1.5},
 arHeightStandardized:Boolean,
 visibilityRadius:{type:Number,default:300},
 interactionRadius:{type:Number,default:25},
 mapIcon:String,
 mapCategory:{type:String,enum:["","restaurant","bar","coffee","bakery","confectionery","fastfood","shop","clothes","souvenir","beauty","hair","nails","spa","pharmacy","medical","fitness","event","culture","nightclub","hotel","bonus","park","transport","history","other"]},
 osmRef:String,
 priority:{type:Number,min:1,max:100},
 minZoom:{type:Number,min:3,max:20},
 ar:{mode:{type:String,enum:['bubble','hologram','model3d','image','character'],default:'bubble'},assetUrl:String,scale:{type:Number,default:1}},
 arReferences:{type:[new mongoose.Schema({url:String,region:{x0:Number,y0:Number,x1:Number,y1:Number},anchor:{x:Number,y:Number}},{_id:false})],default:undefined},
 nativePhotoReferences:{type:[new mongoose.Schema({name:String,url:String,physicalWidth:Number,offsetX:Number,offsetY:Number},{_id:false})],default:undefined},
 reward:{type:{type:String,enum:['none','points','coupon','collectible'],default:'none'},amount:{type:Number,default:0}},
 communityDiscountPercent:{type:Number,min:0,max:100,default:0},
 studentDiscountPercent:{type:Number,min:0,max:100,default:0},
 activityEnabled:{type:Boolean,default:false},
 eventOrganizerType:{type:String,enum:['user','organization','platform']},eventOrganizerName:{type:String,maxlength:100},eventCreator:{type:mongoose.Schema.Types.ObjectId,select:false},eventReview:{type:String,enum:['pending','approved','rejected','cancelled']},eventStart:Date,
 socialPeakFollowers:{type:Number,default:0,min:0},socialEventUntil:Date,activeFrom:Date,activeTo:Date,enabled:{type:Boolean,default:true}
},{timestamps:true});
objectSchema.index({enabled:1,lat:1,lon:1});
const WorldObject=mongoose.model('WorldObject',objectSchema,'world_objects');
const communityTypes=['business','history','tourism','event'];
const communitySchema=new mongoose.Schema({
 placeId:{type:mongoose.Schema.Types.ObjectId,required:true},
 userId:{type:mongoose.Schema.Types.ObjectId,required:true},
 following:{type:Boolean,default:false},
 intent:{type:String,enum:['none','here','going'],default:'none'},
 intentUntil:Date,
 status:{type:String,default:'',maxlength:50},
 statusUntil:Date,
 statusAt:Date
},{timestamps:true});
communitySchema.index({placeId:1,userId:1},{unique:true});
communitySchema.index({placeId:1,following:1});
communitySchema.index({placeId:1,intent:1,intentUntil:1});
communitySchema.index({userId:1,following:1});
const CommunityMember=mongoose.model('CommunityMember',communitySchema,'community_members');
// Opt-in, short-lived shared public-venue time buckets, not an additional GPS trail.
const overlapSchema=new mongoose.Schema({userId:{type:mongoose.Schema.Types.ObjectId,required:true},slot:{type:String,required:true},day:{type:Number,required:true},firstAt:Date,lastAt:Date,expiresAt:Date},{versionKey:false});
overlapSchema.index({userId:1,slot:1},{unique:true});overlapSchema.index({slot:1});overlapSchema.index({expiresAt:1},{expireAfterSeconds:0});
const VenueOverlap=mongoose.model('VenueOverlap',overlapSchema,'venue_overlaps');
async function recordVenueOverlap(user,fix){
 if(user.guest||user.discoverable===false||user.recommendByPlaces!==true||user.visibility==='private'||fix.accuracy>35)return;
 const now=Date.now(),dy=.0006,dx=dy/Math.max(.15,Math.cos(fix.lat*Math.PI/180));
 const venues=await WorldObject.find({...communityFilter(new Date(now)),mapCategory:{$in:['restaurant','coffee','bakery','confectionery','fastfood','culture','park','history']},lat:{$gte:fix.lat-dy,$lte:fix.lat+dy},lon:{$gte:fix.lon-dx,$lte:fix.lon+dx}}).select('lat lon interactionRadius').limit(40).lean();
 const nearest=venues.map(p=>({p,d:communityDistance(fix.lat,fix.lon,p.lat,p.lon)})).filter(x=>x.d<=Math.min(50,Math.max(20,x.p.interactionRadius||25))).sort((a,b)=>a.d-b.d)[0];if(!nearest)return;
 const bucket=Math.floor(now/900000),slot=crypto.createHmac('sha256',SECRET).update('venue-overlap:'+nearest.p._id+':'+bucket).digest('hex');
 const at=new Date(now),filter={userId:user._id,slot};
 try{await VenueOverlap.updateOne(filter,{$setOnInsert:{...filter,day:Math.floor(now/86400000),firstAt:at,expiresAt:new Date((bucket+1)*900000+14*86400000)},$max:{lastAt:at}},{upsert:true});}catch(e){if(e.code!==11000)throw e;}
}
function recommendationTicket(owner,id,bucket=Math.floor(Date.now()/600000)){return bucket+'.'+crypto.createHmac('sha256',SECRET).update('recommend-person:'+owner+':'+id+':'+bucket).digest('hex');}
function validRecommendationTicket(owner,id,value){if(typeof value!=='string'||!/^\d+\.[a-f0-9]{64}$/.test(value))return false;const bucket=Number(value.split('.')[0]),now=Math.floor(Date.now()/600000);if(bucket!==now&&bucket!==now-1)return false;const expected=recommendationTicket(owner,id,bucket);return value.length===expected.length&&crypto.timingSafeEqual(Buffer.from(value),Buffer.from(expected));}
async function recommendPeople(owner){
 const user=await User.findById(owner).select('discoverable recommendByPlaces visibility +dismissedPeople +hiddenCircleUsers').lean();if(!user)return [];
 const oid=new mongoose.Types.ObjectId(owner),relations=await Friendship.find({members:oid}).select('members status').limit(1000).lean();
 const friends=relations.filter(r=>r.status==='accepted').flatMap(r=>r.members.filter(m=>String(m)!==owner));
 const excluded=new Set([owner,...relations.flatMap(r=>r.members.map(String)),...(user.dismissedPeople||[]).map(String),...(user.hiddenCircleUsers||[]).map(String)]);
 const omit=[...excluded].map(id=>new mongoose.Types.ObjectId(id)),scores=new Map();
 function add(rows,key){for(const r of rows){const id=String(r._id);if(excluded.has(id))continue;const score=scores.get(id)||{id,mutual:0,places:0,overlap:0};score[key]=r.count;scores.set(id,score);}}
 const ownMemberships=await CommunityMember.find({userId:oid,following:true}).select('placeId').limit(300).lean();
 const places=await WorldObject.find({_id:{$in:ownMemberships.map(r=>r.placeId)},...communityFilter()}).select('_id').lean();
 const [mutual,common]=await Promise.all([
  friends.length?Friendship.aggregate([{$match:{members:{$in:friends},status:'accepted'}},{$unwind:'$members'},{$match:{members:{$nin:omit}}},{$group:{_id:'$members',count:{$sum:1}}},{$sort:{count:-1,_id:1}},{$limit:300}]):[],
  places.length?CommunityMember.aggregate([{$match:{placeId:{$in:places.map(p=>p._id)},following:true,userId:{$nin:omit}}},{$group:{_id:'$userId',count:{$sum:1}}},{$sort:{count:-1,_id:1}},{$limit:300}]):[]
 ]);
 add(mutual,'mutual');add(common,'places');
 if(user.discoverable!==false&&user.recommendByPlaces===true&&user.visibility!=='private'){
  const observed={$gte:[{$subtract:['$lastAt','$firstAt']},300000]};
  const slots=await VenueOverlap.find({userId:oid,expiresAt:{$gt:new Date()},$expr:observed}).select('slot').limit(1400).lean();
  if(slots.length){const geo=await VenueOverlap.aggregate([
   {$match:{slot:{$in:slots.map(x=>x.slot)},userId:{$nin:omit},expiresAt:{$gt:new Date()},$expr:observed}},
   {$lookup:{from:VenueOverlap.collection.name,localField:'slot',foreignField:'slot',pipeline:[{$match:{userId:oid,expiresAt:{$gt:new Date()}}},{$project:{firstAt:1,lastAt:1}}],as:'mine'}},
   {$unwind:'$mine'},
   {$set:{sharedMs:{$subtract:[{$min:['$lastAt','$mine.lastAt']},{$max:['$firstAt','$mine.firstAt']}]}}},
   {$match:{sharedMs:{$gte:120000}}},
   {$group:{_id:'$userId',slots:{$sum:1},days:{$addToSet:'$day'},duration:{$sum:'$sharedMs'}}},
   {$match:{slots:{$gte:3},'days.1':{$exists:true}}},
   {$sort:{duration:-1,_id:1}},{$limit:300},{$project:{count:{$divide:['$duration',300000]}}}
  ]);add(geo,'overlap');}
 }
 if(!scores.size)return [];
 const users=await User.find({_id:{$in:[...scores.keys()]},guest:{$ne:true},discoverable:{$ne:false},username:{$type:'string'},hiddenCircleUsers:{$ne:oid}}).select('name username avatarPhoto discoverable recommendByPlaces visibility').lean();
 const out=[];
 for(const u of users){const id=String(u._id),s=scores.get(id);if(!publicUsername(u))continue;const overlap=u.recommendByPlaces===true&&u.visibility!=='private'?s.overlap:0;
  if(!s.mutual&&!s.places&&!overlap)continue;
  const score=s.mutual*8+s.places*3+Math.min(12,overlap);
  const reason=s.mutual?'Общие друзья: '+s.mutual:s.places?'Общие подписки: '+s.places:'Похожие городские интересы';
  out.push({id,name:u.name,username:publicUsername(u),avatarPhoto:u.avatarPhoto||'',reason,score,ticket:recommendationTicket(owner,id)});
 }
 return out.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,20).map(({score,...p})=>p);
}
const circleSchema=new mongoose.Schema({
 placeId:{type:mongoose.Schema.Types.ObjectId,required:true},userId:{type:mongoose.Schema.Types.ObjectId,required:true},
 mime:{type:String,enum:['video/mp4','video/webm'],required:true},media:{type:Buffer,required:true,select:false},
 viewers:{type:[mongoose.Schema.Types.ObjectId],default:[]},likes:{type:[mongoose.Schema.Types.ObjectId],default:[]},
 expiresAt:{type:Date,required:true}
},{timestamps:true});
// Permanent pools retain the expiry field as a compatibility sentinel for existing readers.
const POOL_PERMANENT_UNTIL=new Date('9999-12-31T23:59:59.999Z');
circleSchema.index({placeId:1,userId:1,updatedAt:-1});
circleSchema.index({userId:1,updatedAt:-1});
circleSchema.index({placeId:1,expiresAt:1});
const CommunityCircle=mongoose.model('CommunityCircle',circleSchema,'community_circles');
const circleCommentSchema=new mongoose.Schema({circleId:{type:mongoose.Schema.Types.ObjectId,required:true},author:{type:mongoose.Schema.Types.ObjectId,required:true},text:{type:String,required:true,maxlength:1000}},{timestamps:true});
circleCommentSchema.index({circleId:1,createdAt:-1});
const CircleComment=mongoose.model('CircleComment',circleCommentSchema,'circle_comments');
async function migratePermanentPools(){
 let indexes;
 try{indexes=await CommunityCircle.collection.indexes();}catch(e){if(e.code===26)return;throw e;}
 for(const idx of indexes){
  const k=idx.key||{},keys=Object.keys(k);
  if((keys.length===1&&k.expiresAt===1&&idx.expireAfterSeconds!==undefined)||(keys.length===2&&k.placeId===1&&k.userId===1&&idx.unique===true)){
   try{await CommunityCircle.collection.dropIndex(idx.name);}catch(e){if(e.code!==27&&e.code!==26)throw e;}
  }
 }
 await CommunityCircle.updateMany({expiresAt:{$lt:POOL_PERMANENT_UNTIL}},{$set:{expiresAt:POOL_PERMANENT_UNTIL}},{timestamps:false});
}
const couponTicketSchema=new mongoose.Schema({_id:String,placeId:{type:mongoose.Schema.Types.ObjectId,required:true},userId:{type:mongoose.Schema.Types.ObjectId,required:true},percent:Number,kind:{type:String,enum:['regular','student'],default:'regular'},expiresAt:Date},{versionKey:false});
couponTicketSchema.index({expiresAt:1},{expireAfterSeconds:0});
const CouponTicket=mongoose.model('CouponTicket',couponTicketSchema,'coupon_tickets');
const circleReportSchema=new mongoose.Schema({reporter:{type:mongoose.Schema.Types.ObjectId,required:true},circleId:{type:mongoose.Schema.Types.ObjectId,required:true},placeId:{type:mongoose.Schema.Types.ObjectId,required:true},authorId:{type:mongoose.Schema.Types.ObjectId,required:true},version:{type:Date,required:true},reason:{type:String,enum:['spam','abuse','inappropriate','other'],required:true},state:{type:String,default:'pending'}},{timestamps:true});
circleReportSchema.index({reporter:1,circleId:1,version:1},{unique:true});
const CircleReport=mongoose.model('CircleReport',circleReportSchema,'circle_reports');

const studentPrivilegeSchema=new mongoose.Schema({_id:mongoose.Schema.Types.ObjectId,institution:{type:String,required:true,maxlength:150},state:{type:String,enum:['pending','approved','rejected'],default:'pending'},validUntil:Date},{timestamps:true});
studentPrivilegeSchema.index({state:1,updatedAt:-1});
const StudentPrivilege=mongoose.model('StudentPrivilege',studentPrivilegeSchema,'student_privileges');
function studentActive(p,now=new Date()){return p?.state==='approved'&&p.validUntil&&+new Date(p.validUntil)>+now;}
const feedPostSchema=new mongoose.Schema({
 author:{type:mongoose.Schema.Types.ObjectId,required:true},kind:{type:String,enum:['post','poll','achievement'],required:true},audience:{type:String,enum:['public','friends'],default:'public'},text:{type:String,default:'',maxlength:2000},
 photo:{type:String,default:'',select:false},photos:{type:[String],default:undefined,select:false},photoCount:{type:Number,min:0,max:5,default:undefined},hasPhoto:{type:Boolean,default:false},options:{type:[String],default:undefined},activityId:{type:mongoose.Schema.Types.ObjectId,default:undefined}
},{timestamps:true});
feedPostSchema.index({createdAt:-1,_id:-1});feedPostSchema.index({author:1,createdAt:-1});feedPostSchema.index({author:1,activityId:1},{unique:true,partialFilterExpression:{kind:'achievement'}});
const FeedPost=mongoose.model('FeedPost',feedPostSchema,'feed_posts');
const feedReactionSchema=new mongoose.Schema({_id:String,postId:{type:mongoose.Schema.Types.ObjectId,required:true},userId:{type:mongoose.Schema.Types.ObjectId,required:true},kind:{type:String,enum:['like','vote'],required:true},choice:Number},{timestamps:true});
feedReactionSchema.index({postId:1,kind:1,choice:1});
const FeedReaction=mongoose.model('FeedReaction',feedReactionSchema,'feed_reactions');
const feedCommentSchema=new mongoose.Schema({postId:{type:mongoose.Schema.Types.ObjectId,required:true},author:{type:mongoose.Schema.Types.ObjectId,required:true},text:{type:String,required:true,maxlength:1000}},{timestamps:true});
feedCommentSchema.index({postId:1,createdAt:-1});
const FeedComment=mongoose.model('FeedComment',feedCommentSchema,'feed_comments');
const activityClaimSchema=new mongoose.Schema({_id:String,userId:{type:mongoose.Schema.Types.ObjectId,required:true},objectId:{type:mongoose.Schema.Types.ObjectId,required:true},title:String},{timestamps:true});
activityClaimSchema.index({userId:1,createdAt:-1});
const ActivityClaim=mongoose.model('ActivityClaim',activityClaimSchema,'activity_claims');

async function resolveCircleReference(body){
 if(!body||typeof body.id!=='string'||typeof body.placeId!=='string'||!mongoose.isValidObjectId(body.id)||!mongoose.isValidObjectId(body.placeId)||typeof body.version!=='string'||!Number.isFinite(Date.parse(body.version)))return null;
 const place=await findCirclePlace(body.placeId);if(!place)return null;
 const clip=await CommunityCircle.findOne({_id:body.id,placeId:place._id,updatedAt:new Date(body.version),expiresAt:{$gt:new Date()}}).select('userId updatedAt').lean();if(!clip)return null;
 const user=await User.findById(clip.userId).select('name').lean();if(!user)return null;
 return {id:String(clip._id),placeId:String(place._id),version:clip.updatedAt.toISOString(),authorId:String(clip.userId),authorName:user.name,placeTitle:place.title};
}
async function hiddenCircleUsers(owner){const u=await User.findById(owner).select('+hiddenCircleUsers').lean();return u?.hiddenCircleUsers||[];}
function circleMime(buf){
 if(!Buffer.isBuffer(buf)||buf.length<32||buf.length>750*1024)return '';
 if(buf.toString('ascii',4,8)==='ftyp')return 'video/mp4';
 if(buf.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'video/webm';
 return '';
}
function circleRange(header,size){
 if(!header)return null;
 const m=/^bytes=(\d*)-(\d*)$/.exec(header);if(!m||(!m[1]&&!m[2]))return false;
 let start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2])),end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return false;
 return {start,end};
}
function communityFilter(now=new Date()){
 return {enabled:true,demo:{$ne:true},type:{$in:communityTypes},$and:[{$or:[{activeFrom:null},{activeFrom:{$lte:now}}]},{$or:[{activeTo:null},{activeTo:{$gte:now}}]}]};
}
function communityDistance(lat,lon,bLat,bLon){
 const rad=Math.PI/180,dLat=(bLat-lat)*rad,dLon=(bLon-lon)*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(lat*rad)*Math.cos(bLat*rad)*Math.sin(dLon/2)**2;
 return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)));
}
function communityVisitAllowed(fix,place,now=Date.now()){
 if(!fix||!Number.isFinite(fix.lat)||Math.abs(fix.lat)>85||!Number.isFinite(fix.lon)||Math.abs(fix.lon)>180||!Number.isFinite(fix.accuracy)||fix.accuracy<0||fix.accuracy>100||!Number.isFinite(fix.t)||fix.t>now+5000||now-fix.t>60000)return false;
 return communityDistance(fix.lat,fix.lon,place.lat,place.lon)<=Math.max(100,Math.min(250,place.interactionRadius||25))+Math.min(50,fix.accuracy);
}
function activeCommunityState(row,now=Date.now()){
 return {following:row?.following===true,intent:row?.intentUntil&&new Date(row.intentUntil).getTime()>now?row.intent||'none':'none',intentUntil:row?.intentUntil||null,status:row?.statusUntil&&new Date(row.statusUntil).getTime()>now?row.status||'':'',statusUntil:row?.statusUntil||null};
}

function tokenFor(user){
 return jwt.sign({},SECRET,{subject:String(user._id),algorithm:'HS256',issuer:'geoar',expiresIn:'7d'});
}
function verifyToken(token){
 const payload=jwt.verify(token,SECRET,{algorithms:['HS256'],issuer:'geoar'});
 if(!mongoose.isValidObjectId(payload.sub))throw Error('Invalid user');
 return payload.sub;
}
async function auth(req,res,next){
 const secret=sessionSecret(req);
 try{
  if(secret){
   const session=await LoginSession.findOne({_id:sessionHash(secret),expiresAt:{$gt:new Date()}}).lean();
   if(session){
    if(!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
    req.userId=String(session.userId);req.cookieSession=true;return next();
   }
  }
  const header=req.headers.authorization||'';
  if(!header.startsWith('Bearer '))return res.status(401).json({error:'Требуется вход'});
  try{req.userId=verifyToken(header.slice(7));}catch{return res.status(401).json({error:'Сессия истекла'});}
  req.legacySession=true;next();
 }catch(e){next(e);}
}
const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const GUEST_MS=30*86400000;
async function currentGuest(req){
 const secret=sessionSecret(req);if(!secret)return null;
 const session=await LoginSession.findOne({_id:sessionHash(secret),expiresAt:{$gt:new Date()}}).lean();
 if(!session)return null;
 return User.findOne({_id:session.userId,guest:true,guestExpiresAt:{$gt:new Date()}}).select('+avatarFull');
}
async function registeredOnly(req,res,next){
 try{const u=await User.findById(req.userId).select('guest username').lean();
 if(!u)return res.status(401).json({error:'Требуется вход'});
 if(u.guest)return res.status(403).json({error:'Для этого действия зарегистрируйся'});
 if(!publicUsername(u))return res.status(403).json({error:'Заверши настройку аккаунта: укажи уникальное имя пользователя в профиле',code:'USERNAME_REQUIRED'});
 next();}catch(e){next(e);}
}
function guestUpgrade(login,name,passwordHash,now=new Date()){
 return {$set:{login,name,passwordHash,guest:false,lastSeenAt:now},$unset:{guestExpiresAt:1}};
}
function guestTransfer(guest,account){
 const update={};
 if(guest?.avatarPhoto&&!account.avatarPhoto){update.avatarPhoto=guest.avatarPhoto;update.avatarFull=guest.avatarFull||'';}
 return update;
}
const authLimit=rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:true,legacyHeaders:false});
// The owner address is private deployment configuration, never a public login claim.
const adminOwnerEmail=String(process.env.GEOAR_ADMIN_EMAIL||'').trim().toLowerCase();
function ownerEmailHash(email){return crypto.createHmac('sha256',SECRET).update('geoar-owner-google:'+email).digest('hex');}
function verifiedOwnerEmail(claims){return !!adminOwnerEmail&&claims.email_verified===true&&typeof claims.email==='string'&&claims.email.trim().toLowerCase()===adminOwnerEmail;}
function isOwnerAccount(user){return !!adminOwnerEmail&&!!user&&!user.guest&&user.adminGoogleEmailHash===ownerEmailHash(adminOwnerEmail);}
function profile(user){
 return {id:String(user._id),login:user.guest?'':user.login,username:publicUsername(user),guest:user.guest===true,admin:isOwnerAccount(user),role:user.guest?'guest':isOwnerAccount(user)?'admin':user.organizerRole==='organization'?'organization':'user',organizationName:user.organizerRole==='organization'?user.organizationName||'':'',name:user.name,avatar:user.avatar,avatarPhoto:user.avatarPhoto||'',bio:user.bio,status:user.status||'',visibility:user.visibility,showActivity:user.showActivity,shareAchievements:user.shareAchievements===true,discoverable:user.discoverable!==false,recommendByPlaces:user.recommendByPlaces===true,exactFriends:user.exactFriends===true,exactPublic:user.exactPublic===true,lastSeenAt:user.lastSeenAt,location:user.location};
}
function normalizeLogin(value){return typeof value==='string'?value.trim().normalize('NFC').toLowerCase():'';}
function validLogin(value){return /^(?:[a-z0-9_]{3,30}|[а-яё0-9_]{3,30})$/.test(value);}
function normalizeUsername(value){return typeof value==='string'?value.trim().toLowerCase().replace(/^@/,''):'';}
function validUsername(value){return /^[a-z0-9][a-z0-9_.]{2,19}$/.test(value)&&! /^(?:id_|guest_|oauth_)/.test(value);}
function publicUsername(user){return user&&!user.guest&&validUsername(user.username||'')?user.username:'';}
function validPassword(password){return typeof password==='string'&&password.length>=8&&Buffer.byteLength(password)<=72;}


const OAUTH_COOKIE='__Host-geoar_oauth',OAUTH_MS=600000;
const oauthCookieOptions={httpOnly:true,secure:true,sameSite:'lax',path:'/'};
const oauthProviders={
 yandex:{id:process.env.YANDEX_CLIENT_ID||'',secret:process.env.YANDEX_CLIENT_SECRET||'',authorize:'https://oauth.yandex.ru/authorize',scope:'login:info'},
 vk:{id:process.env.VK_CLIENT_ID||'',authorize:'https://id.vk.ru/authorize',scope:'vkid.personal_info'},
 telegram:{id:process.env.TELEGRAM_CLIENT_ID||'',secret:process.env.TELEGRAM_CLIENT_SECRET||'',authorize:'https://oauth.telegram.org/auth',scope:'openid profile',requiresSecret:true},
 google:{id:process.env.GOOGLE_CLIENT_ID||'',secret:process.env.GOOGLE_CLIENT_SECRET||'',authorize:'https://accounts.google.com/o/oauth2/v2/auth',scope:adminOwnerEmail?'openid profile email':'openid profile',requiresSecret:true}
};
function oauthConfig(key){if(!Object.prototype.hasOwnProperty.call(oauthProviders,key))return null;const p=oauthProviders[key];return p.id&&(!p.requiresSecret||p.secret)?p:null;}
function oauthCookie(req){const prefix=OAUTH_COOKIE+'=';const value=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(prefix))?.slice(prefix.length)||'';return /^[a-f0-9]{64}$/.test(value)?value:'';}
function oauthRedirect(origin,key){return origin+'/api/auth/oauth/'+key+'/callback';}
function oauthUrl(key,cfg,origin,state,verifier){
 const url=new URL(cfg.authorize);
 url.search=new URLSearchParams({response_type:'code',client_id:cfg.id,redirect_uri:oauthRedirect(origin,key),scope:cfg.scope,state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:key==='vk'?'s256':'S256'}).toString();
 if(key==='google'){url.searchParams.set('nonce',state);url.searchParams.set('prompt','select_account');}
 return url.href;
}
async function oauthJson(url,options={}){
 const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)});
 const data=await response.json();
 if(!response.ok||data.error||data.error_description)throw Error('Provider request failed');
 return data;
}
function oauthIdentity(key,info){
 const id=String(info.id??'');
 if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id))throw Error('Invalid provider identity');
 return {identity:key+':'+id,name:String(info.name||'').trim().slice(0,50)||'Пользователь'};
}
const oidcMetadata={
 telegram:{jwks:'https://oauth.telegram.org/.well-known/jwks.json',issuer:'https://oauth.telegram.org'},
 google:{jwks:'https://www.googleapis.com/oauth2/v3/certs',issuer:['https://accounts.google.com','accounts.google.com']}
};
const oidcKeyCache=new Map();
async function oidcKeys(key,refresh=false){
 const old=oidcKeyCache.get(key);
 if(!refresh&&old&&Date.now()-old.at<300000)return old.keys;
 const result=await oauthJson(oidcMetadata[key].jwks);
 if(!Array.isArray(result.keys)||result.keys.length>100)throw Error('Invalid public keys');
 oidcKeyCache.set(key,{at:Date.now(),keys:result.keys});return result.keys;
}
async function verifyOidcToken(key,cfg,token,state){
 if(typeof token!=='string'||token.length>24000)throw Error('Missing ID token');
 const decoded=jwt.decode(token,{complete:true});
 if(!decoded||decoded.header.alg!=='RS256'||typeof decoded.header.kid!=='string')throw Error('Invalid signing algorithm');
 const select=keys=>keys.find(k=>k.kid===decoded.header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
 let jwk=select(await oidcKeys(key));
 if(!jwk)jwk=select(await oidcKeys(key,true));
 if(!jwk)throw Error('Signing key unavailable');
 const claims=jwt.verify(token,crypto.createPublicKey({key:jwk,format:'jwk'}),{algorithms:['RS256'],issuer:oidcMetadata[key].issuer,audience:cfg.id,clockTolerance:15});
 const now=Math.floor(Date.now()/1000);
 if(!Number.isFinite(claims.exp)||!Number.isFinite(claims.iat)||claims.iat>now+15||claims.iat<now-900)throw Error('Invalid token lifetime');
 if((Array.isArray(claims.aud)&&claims.aud.length>1&&claims.azp!==cfg.id)||(claims.azp&&claims.azp!==cfg.id))throw Error('Invalid authorized party');
 if(key==='google'&&claims.nonce!==state)throw Error('Invalid nonce');
 return {...oauthIdentity(key,{id:claims.sub,name:claims.name}),owner:key==='google'&&verifiedOwnerEmail(claims)};
}
async function oauthPerson(key,cfg,flow,query,state){
 const code=typeof query.code==='string'?query.code:'';
 if(!code||code.length>4096)throw Error('Missing authorization code');
 const base={grant_type:'authorization_code',code,client_id:cfg.id,code_verifier:flow.verifier};
 if(key==='yandex'){
  const token=await oauthJson('https://oauth.yandex.ru/token',{method:'POST',body:new URLSearchParams({...base,...(cfg.secret?{client_secret:cfg.secret}:{})})});
  if(typeof token.access_token!=='string')throw Error('No access token');
  const u=await oauthJson('https://login.yandex.ru/info?format=json',{headers:{Authorization:'OAuth '+token.access_token}});
  return oauthIdentity(key,{id:u.id,name:u.real_name||u.display_name||[u.first_name,u.last_name].filter(Boolean).join(' ')});
 }
 if(key==='telegram'){
  const basic=Buffer.from(cfg.id+':'+cfg.secret).toString('base64');
  const token=await oauthJson('https://oauth.telegram.org/token',{method:'POST',headers:{Authorization:'Basic '+basic},body:new URLSearchParams({...base,redirect_uri:oauthRedirect(flow.origin,key)})});
  return verifyOidcToken(key,cfg,token.id_token,state);
 }
 if(key==='google'){
  const token=await oauthJson('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({...base,client_secret:cfg.secret,redirect_uri:oauthRedirect(flow.origin,key)})});
  return verifyOidcToken(key,cfg,token.id_token,state);
 }
 const device=typeof query.device_id==='string'?query.device_id:'';
 if(!device||device.length>512)throw Error('Missing device ID');
 const token=await oauthJson('https://id.vk.ru/oauth2/auth',{method:'POST',body:new URLSearchParams({...base,device_id:device,state,redirect_uri:oauthRedirect(flow.origin,key)})});
 if(token.state!==state||typeof token.access_token!=='string')throw Error('Invalid VK response');
 const result=await oauthJson('https://id.vk.ru/oauth2/user_info',{method:'POST',body:new URLSearchParams({client_id:cfg.id,access_token:token.access_token})});
 const u=result.user||{};
 if(token.user_id!=null&&String(token.user_id)!==String(u.user_id))throw Error('Identity mismatch');
 return oauthIdentity(key,{id:u.user_id,name:[u.first_name,u.last_name].filter(Boolean).join(' ')});
}
app.get('/api/auth/providers',(req,res)=>{res.set('Cache-Control','no-store').json(Object.fromEntries(Object.keys(oauthProviders).map(key=>[key,!!oauthConfig(key)])));});
app.post('/api/auth/oauth/:provider/start',authLimit,route(async(req,res)=>{
 const key=req.params.provider,cfg=oauthConfig(key),origin=req.get('Origin');
 if(!cfg)return res.status(503).json({error:'Этот способ входа пока не подключён'});
 if(!['https://pullup.website','https://www.pullup.website','https://cityai.site','https://www.cityai.site'].includes(origin)||!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
 const secret=sessionSecret(req);if(!secret)return res.status(401).json({error:'Сначала подключи гостевой профиль'});
 const session=await LoginSession.findOne({_id:sessionHash(secret),expiresAt:{$gt:new Date()}}).lean();
 if(!session)return res.status(401).json({error:'Сессия истекла'});
 const user=await User.findById(session.userId).select('guest').lean();
 if(!user?.guest)return res.status(409).json({error:'Сначала выйди из текущего аккаунта'});
 const state=crypto.randomBytes(32).toString('hex'),verifier=crypto.randomBytes(48).toString('base64url');
 const old=oauthCookie(req);if(old)await OAuthFlow.deleteOne({_id:sessionHash(old)});
 await OAuthFlow.create({_id:sessionHash(state),provider:key,verifier,sessionHash:session._id,origin,expiresAt:new Date(Date.now()+OAUTH_MS)});
 res.cookie(OAUTH_COOKIE,state,{...oauthCookieOptions,maxAge:OAUTH_MS});
 res.set('Cache-Control','no-store').json({url:oauthUrl(key,cfg,origin,state,verifier)});
}));
function oauthGuestPatch(guest,account){
 const patch=guestTransfer(guest,account);
 const visits=guest?.tourVisits instanceof Map?Object.fromEntries(guest.tourVisits):guest?.tourVisits||{};
 const min={};
 for(const [id,value] of Object.entries(visits)){const date=new Date(value);if(/^[a-f0-9]{24}$/.test(id)&&Number.isFinite(+date))min['tourVisits.'+id]=date;}
 return {patch,min};
}
app.get('/api/auth/oauth/:provider/callback',authLimit,route(async(req,res)=>{
 res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');
 const key=req.params.provider,cfg=oauthConfig(key),state=typeof req.query.state==='string'?req.query.state:'',cookie=oauthCookie(req);
 const finish=result=>{res.clearCookie(OAUTH_COOKIE,oauthCookieOptions);return res.redirect(303,'/?auth='+result);};
 if(!cfg||!cookie||state!==cookie)return finish('error');
 const flow=await OAuthFlow.findOneAndDelete({_id:sessionHash(state),provider:key,expiresAt:{$gt:new Date()}}).lean();
 if(!flow)return finish('expired');
 if(req.query.error)return finish('cancelled');
 try{
  const session=await LoginSession.findOne({_id:flow.sessionHash,expiresAt:{$gt:new Date()}}).lean();
  const guest=session&&await User.findOne({_id:session.userId,guest:true,guestExpiresAt:{$gt:new Date()}}).select('+avatarFull');
  if(!guest)return finish('expired');
  const current=sessionSecret(req);
  if(current&&sessionHash(current)!==flow.sessionHash)return finish('expired');
  const person=await oauthPerson(key,cfg,flow,req.query,state);
  let user=await User.findOne({oauthIdentity:person.identity,guest:{$ne:true}});
  if(!user){
   try{
    const login='id_'+crypto.randomBytes(10).toString('hex');
    const name=guest.name&&guest.name!=='Гость'?guest.name:person.name;
    const update=guestUpgrade(login,name,await bcrypt.hash(crypto.randomBytes(32).toString('hex'),12));
    update.$set.oauthIdentity=person.identity;
    if(person.owner)update.$set.adminGoogleEmailHash=ownerEmailHash(adminOwnerEmail);
    user=await User.findOneAndUpdate({_id:guest._id,guest:true},update,{new:true,runValidators:true});
   }catch(e){if(e.code!==11000)throw e;user=await User.findOne({oauthIdentity:person.identity,guest:{$ne:true}});}
  }
  if(!user)return finish('expired');
  if(key==='google'){
   if(person.owner)await User.updateOne({_id:user._id,oauthIdentity:person.identity},{$set:{adminGoogleEmailHash:ownerEmailHash(adminOwnerEmail)}});
   else await User.updateOne({_id:user._id,oauthIdentity:person.identity},{$unset:{adminGoogleEmailHash:1}});
  }
  if(String(user._id)!==String(guest._id)){
   const {patch,min}=oauthGuestPatch(guest,user),update={$set:{...patch,lastSeenAt:new Date()}};
   if(Object.keys(min).length)update.$min=min;
   await User.updateOne({_id:user._id},update,{runValidators:true});
  }
  await issueSession(req,res,user);
  await LoginSession.deleteOne({_id:flow.sessionHash});
  if(String(user._id)!==String(guest._id)){await User.deleteOne({_id:guest._id,guest:true});await LoginSession.deleteMany({userId:guest._id});}
  notifyMap();return finish('ok');
 }catch(e){console.warn('OAuth login failed:',key,e.name);return finish('error');}
}));

app.post('/api/auth/guest',authLimit,route(async(req,res)=>{
 if(!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
 const secret=sessionSecret(req);
 if(secret){
  const session=await LoginSession.findOne({_id:sessionHash(secret),expiresAt:{$gt:new Date()}}).lean();
  const existing=session&&await User.findById(session.userId);
  if(existing){res.set('Cache-Control','no-store').json({user:profile(existing)});return;}
 }
 const user=await User.create({login:'guest_'+crypto.randomBytes(16).toString('hex'),passwordHash:'guest-disabled',guest:true,guestExpiresAt:new Date(Date.now()+GUEST_MS),name:'Гость',visibility:'private'});
 await issueSession(req,res,user);
 res.set('Cache-Control','no-store').status(201).json({user:profile(user)});
}));
app.post('/api/auth/register',authLimit,route(async(req,res)=>{
 if(!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
 const body=req.body||{};
 const login=normalizeLogin(body.login),name=typeof body.name==='string'?body.name.trim():'',username=normalizeUsername(body.username||body.login);
 if(!validUsername(username))return res.status(400).json({error:'Имя пользователя: 3–20 символов, латиница, цифры, точка или подчёркивание; начало — буква или цифра.'});
 if(!validLogin(login))return res.status(400).json({error:'Логин: от 3 до 30 символов, русские или латинские буквы (не смешивать), цифры и подчёркивание.'});
 if(!validPassword(body.password))return res.status(400).json({error:'Пароль: минимум 8 символов, не более 72 байт.'});
 if(!name||name.length>50)return res.status(400).json({error:'Укажи имя (до 50 символов).'});
 const passwordHash=await bcrypt.hash(body.password,12);
 try{
 const guest=await currentGuest(req);
 const upgrade=guestUpgrade(login,name,passwordHash);upgrade.$set.username=username;
 const user=guest?await User.findOneAndUpdate({_id:guest._id,guest:true},upgrade,{new:true,runValidators:true}):await User.create({login,name,passwordHash,username});
 if(!user)return res.status(409).json({error:'Гостевой профиль уже изменён. Обнови приложение.'});
 await issueSession(req,res,user);notifyMap();
 res.status(201).json({token:tokenFor(user),user:profile(user)});
 }catch(e){if(e.code===11000)return res.status(409).json({error:e.keyPattern?.username?'Это имя пользователя уже занято':'Этот логин уже занят'});throw e;}
}));
app.post('/api/auth/login',authLimit,route(async(req,res)=>{
 if(!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
 const body=req.body||{},login=normalizeLogin(body.login);
 if(!validPassword(body.password))return res.status(401).json({error:'Неверный логин или пароль'});
 const user=await User.findOne({login,guest:{$ne:true}}).select('+passwordHash');
 if(!user||!(await bcrypt.compare(body.password,user.passwordHash)))return res.status(401).json({error:'Неверный логин или пароль'});
 const guest=await currentGuest(req);
 const transfer=guestTransfer(guest,user);
 for(const [k,v] of Object.entries(transfer))user[k]=v;
 user.lastSeenAt=new Date();await user.save();
 await issueSession(req,res,user);
 if(guest){const removed=await User.deleteOne({_id:guest._id,guest:true});if(removed.deletedCount)await LoginSession.deleteMany({userId:guest._id});}
 notifyMap();
 res.json({token:tokenFor(user),user:profile(user)});
}));

app.post('/api/auth/logout',route(async(req,res)=>{
 if(!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
 const secret=sessionSecret(req);
 if(secret){
  const guest=await currentGuest(req);
  if(guest){const removed=await User.deleteOne({_id:guest._id,guest:true});if(removed.deletedCount){await LoginSession.deleteMany({userId:guest._id});notifyMap();}}
  await LoginSession.deleteOne({_id:sessionHash(secret)});
 }
 res.clearCookie(SESSION_COOKIE,cookieOptions);
 res.set('Cache-Control','no-store').json({ok:true});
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
 if(!user)return res.status(401).json({error:'Аккаунт не найден'});
 if(req.legacySession)await issueSession(req,res,user);
 res.set('Cache-Control','no-store').json(profile(user));
}));
function validAvatarJpeg(v,max){
 if(typeof v!=='string'||v.length>max)return false;
 if(v==='')return true;
 if(!/^data:image\/jpeg;base64,\/[a-zA-Z0-9+/=]+$/.test(v))return false;
 const b=Buffer.from(v.split(',')[1],'base64');
 return b.length>=4&&b[0]===255&&b[1]===216&&b[b.length-2]===255&&b[b.length-1]===217;
}
app.get('/api/profile-avatar/:id',auth,route(async(req,res)=>{
 const id=req.params.id,owner=String(req.userId);
 if(!mongoose.isValidObjectId(id))return res.status(404).json({error:'Профиль не найден'});
 let filter={_id:id};
 if(id!==owner){
  const friend=await Friendship.exists({_id:friendshipKey(owner,id),members:req.userId,status:'accepted'});
  const cutoff=new Date(Date.now()-7*86400000);
  filter={_id:id,visibility:{$in:friend?['public','friends']:['public']},'location.updatedAt':{$gte:cutoff},lastSeenAt:{$gte:cutoff}};
 }
 const user=await User.findOne(filter).select('avatarPhoto +avatarFull').lean();
 if(!user)return res.status(404).json({error:'Профиль недоступен'});
 res.set('Cache-Control','private, no-store').json({photo:user.avatarFull||user.avatarPhoto||''});
}));
// Social identity is separate from sharing a map position. Limit access to existing social contexts.
app.get('/api/profiles/:id',auth,route(async(req,res)=>{
 const id=String(req.params.id).toLowerCase(),owner=String(req.userId);
 if(!/^[a-f0-9]{24}$/.test(id))return res.status(404).json({error:'Профиль не найден'});
 const user=await User.findById(id).select('name username guest avatarPhoto +avatarFull bio status showActivity lastSeenAt visibility discoverable +hiddenCircleUsers location.updatedAt').lean();
 if(!user)return res.status(404).json({error:'Профиль не найден'});
 const relation=id===owner?null:await Friendship.findOne({_id:friendshipKey(owner,id),members:owner}).lean();
 const state=friendshipState(relation,owner),now=Date.now(),cutoff=now-7*86400000;
 const mapVisible=(user.visibility==='public'||(state==='accepted'&&user.visibility==='friends'))&&+new Date(user.location?.updatedAt||0)>=cutoff&&+new Date(user.lastSeenAt||0)>=cutoff;
 let allowed=id===owner||!!relation||mapVisible;
 if(!allowed&&!user.guest&&user.discoverable!==false&&validRecommendationTicket(owner,id,req.query.recommendation)&&!(user.hiddenCircleUsers||[]).some(x=>String(x)===owner))allowed=true;
 if(!allowed&&typeof req.query.place==='string'){
  const place=await findCirclePlace(req.query.place);
  if(place){const date=new Date(now),[member,clip]=await Promise.all([
   CommunityMember.exists({placeId:place._id,userId:id,$or:[{following:true},{intent:'here',intentUntil:{$gt:date}},{status:{$ne:''},statusUntil:{$gt:date}}]}),
   CommunityCircle.exists({placeId:place._id,userId:id,expiresAt:{$gt:date}})
  ]);allowed=!!(member||clip)&&!user.guest;}
 }
 if(!allowed)return res.status(404).json({error:'Профиль недоступен'});
 res.set('Cache-Control','private, no-store').json({id,name:user.name,login:publicUsername(user),username:publicUsername(user),guest:user.guest===true,avatarPhoto:user.avatarPhoto||'',photo:user.avatarFull||user.avatarPhoto||'',bio:user.bio||'',status:user.status||'',friendState:state,showActivity:user.showActivity!==false,lastSeenAt:user.showActivity!==false?user.lastSeenAt:null,online:user.showActivity!==false&&now-+new Date(user.lastSeenAt)<60000});
}));
app.patch('/api/me',auth,route(async(req,res)=>{
 const body=req.body||{},update={};
 const current=await User.findById(req.userId).select('guest visibility discoverable recommendByPlaces').lean();if(!current)return res.status(401).json({error:'Требуется вход'});
 if(body.username!==undefined){const username=normalizeUsername(body.username);if(current.guest)return res.status(403).json({error:'Сначала зарегистрируйся'});if(!validUsername(username))return res.status(400).json({error:'Имя пользователя: 3–20 символов, латиница, цифры, точка или подчёркивание; начало — буква или цифра.'});update.username=username;}
 if(current.guest&&(body.visibility==='friends'||body.exactFriends===true||typeof body.status==='string'&&body.status.trim()))return res.status(403).json({error:'Для этого действия зарегистрируйся'});
 for(const [field,max] of [['name',50],['avatar',32],['bio',200]]){
 if(typeof body[field]==='string'){
 const value=body[field].trim();
 if(value.length>max||(field==='name'&&!value))return res.status(400).json({error:'Invalid '+field});
 update[field]=value;
 }}
 if(body.status!==undefined){
  if(typeof body.status!=='string'||body.status.trim().length>50)return res.status(400).json({error:'Статус — максимум 50 символов'});
  update.status=body.status.trim().replace(/[\r\n\t]+/g,' ');
 }
 if(body.avatarPhoto!==undefined){
  if(!validAvatarJpeg(body.avatarPhoto,22000))return res.status(400).json({error:'Некорректная миниатюра'});
  if(body.avatarFull!==undefined&&(!validAvatarJpeg(body.avatarFull,350000)||!!body.avatarFull!==!!body.avatarPhoto))return res.status(400).json({error:'Некорректное фото профиля'});
  update.avatarPhoto=body.avatarPhoto;
  update.avatarFull=body.avatarFull||'';
 }else if(body.avatarFull!==undefined)return res.status(400).json({error:'Требуется миниатюра'});
 if(body.visibility!==undefined){
 if(!['public','friends','private'].includes(body.visibility))return res.status(400).json({error:'Invalid visibility'});
 update.visibility=body.visibility;
 }
 if(typeof body.showActivity==='boolean')update.showActivity=body.showActivity;
 if(typeof body.shareAchievements==='boolean'&&!current.guest)update.shareAchievements=body.shareAchievements;
 if(typeof body.discoverable==='boolean'&&!current.guest)update.discoverable=body.discoverable;
 if(typeof body.recommendByPlaces==='boolean'&&!current.guest)update.recommendByPlaces=body.recommendByPlaces;
 if((update.discoverable??current.discoverable)===false||(update.visibility??current.visibility)==='private'){if(current.recommendByPlaces===true||update.recommendByPlaces===true)update.recommendByPlaces=false;}
 if(typeof body.exactFriends==='boolean')update.exactFriends=body.exactFriends;
 if(typeof body.exactPublic==='boolean')update.exactPublic=body.exactPublic;
 if(update.visibility&&update.visibility!=='public')update.exactPublic=false;
 const operation={$set:update};
 if(update.visibility==='private')operation.$unset={location:1};
 let user;try{user=await User.findByIdAndUpdate(req.userId,operation,{new:true,runValidators:true});}catch(e){if(e.code===11000)return res.status(409).json({error:'Это имя пользователя уже занято'});throw e;}
 if(!user)return res.status(404).json({error:'User not found'});
 if(update.recommendByPlaces===false)await VenueOverlap.deleteMany({userId:user._id});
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
 const user=await User.findOneAndUpdate({_id:req.userId,visibility:{$in:['public','friends']}},{$set:{location}},{new:true});
 if(!user)return res.status(403).json({error:'Location sharing disabled'});
 try{await recordVenueOverlap(user,location);}catch(e){console.error('Venue overlap:',e.message);}
 notifyMap();res.set('Cache-Control','no-store').json({ok:true,locationAt:user.location.updatedAt,accuracy:user.location.accuracy,exactPublic:user.visibility==='public'&&user.exactPublic===true});
}));
// Friendships are mutual, explicitly accepted and removable by either participant.
const circleReportLimit=rateLimit({windowMs:60000,limit:10,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
app.post('/api/circles/report',auth,registeredOnly,circleReportLimit,route(async(req,res)=>{
 const reason=req.body?.reason;if(!['spam','abuse','inappropriate','other'].includes(reason))return res.status(400).json({error:'Выбери причину жалобы'});
 const ref=await resolveCircleReference(req.body?.circle);if(!ref)return res.status(404).json({error:'Пулл уже недоступен'});
 if(ref.authorId===String(req.userId))return res.status(400).json({error:'Нельзя пожаловаться на свой пулл'});
 const filter={reporter:req.userId,circleId:ref.id,version:new Date(ref.version)};
 try{await CircleReport.updateOne(filter,{$setOnInsert:{...filter,placeId:ref.placeId,authorId:ref.authorId,reason,state:'pending'}},{upsert:true});}catch(e){if(e.code!==11000)throw e;}
 res.json({ok:true});
}));
app.put('/api/me/hidden-circle-users/:id',auth,registeredOnly,route(async(req,res)=>{
 const id=req.params.id,hidden=req.body?.hidden;
 if(!mongoose.isValidObjectId(id)||String(id)===String(req.userId)||typeof hidden!=='boolean')return res.status(400).json({error:'Неверное действие'});
 const oid=new mongoose.Types.ObjectId(id);
 if(hidden){const r=await User.updateOne({_id:req.userId,$or:[{hiddenCircleUsers:oid},{$expr:{$lt:[{$size:{$ifNull:['$hiddenCircleUsers',[]]}},500]}}]},{$addToSet:{hiddenCircleUsers:oid}});if(!r.matchedCount)return res.status(409).json({error:'Достигнут лимит скрытых пользователей'});}
 else await User.updateOne({_id:req.userId},{$pull:{hiddenCircleUsers:oid}});
 res.json({hidden});
}));
app.get('/api/me/hidden-circle-users',auth,registeredOnly,route(async(req,res)=>{
 const ids=await hiddenCircleUsers(req.userId),rows=await User.find({_id:{$in:ids}}).select('name username avatarPhoto').lean();res.set('Cache-Control','private, no-store').json(rows.map(u=>({id:String(u._id),name:u.name,username:publicUsername(u),avatarPhoto:u.avatarPhoto||''})));
}));
const recommendationLimit=rateLimit({windowMs:60000,limit:12,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
app.get('/api/me/recommendations',auth,registeredOnly,recommendationLimit,route(async(req,res)=>{
 res.set('Cache-Control','private, no-store').json(await recommendPeople(req.userId));
}));
app.put('/api/me/recommendations/:id/dismiss',auth,registeredOnly,recommendationLimit,route(async(req,res)=>{
 const id=req.params.id;if(!mongoose.isValidObjectId(id)||id===req.userId)return res.status(400).json({error:'Неверный пользователь'});
 const oid=new mongoose.Types.ObjectId(id);
 const r=await User.updateOne({_id:req.userId,$or:[{dismissedPeople:oid},{$expr:{$lt:[{$size:{$ifNull:['$dismissedPeople',[]]}},500]}}]},{$addToSet:{dismissedPeople:oid}});
 if(!r.matchedCount)return res.status(409).json({error:'Достигнут лимит скрытых рекомендаций'});
 res.json({ok:true});
}));
const peopleSearchLimit=rateLimit({windowMs:60000,limit:40,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
app.get('/api/people/search',auth,registeredOnly,peopleSearchLimit,route(async(req,res)=>{
 const owner=String(req.userId),query=typeof req.query.q==='string'?req.query.q.trim().replace(/^@/,'').slice(0,50):'';
 res.set('Cache-Control','private, no-store');if(query.length<2)return res.json([]);
 const me=await User.findById(owner).select('+hiddenCircleUsers').lean();if(!me)return res.sendStatus(401);
 const relations=await Friendship.find({members:owner}).select('members requester status').lean();
 const states=new Map(relations.map(r=>[String(r.members.find(id=>String(id)!==owner)),friendshipState(r,owner)]));
 const escapeRx=s=>Array.from(s,ch=>'.*+?^$()[]{}|'.includes(ch)||ch.charCodeAt(0)===92?String.fromCharCode(92)+ch:ch).join('');
 const words=query.split(/\s+/).filter(Boolean).slice(0,8),patterns=words.map(w=>new RegExp(escapeRx(w),'i')),exactId=/^[a-f0-9]{24}$/i.test(query)?query.toLowerCase():null;
 const match=exactId?{_id:exactId}:{$and:patterns.map(rx=>({$or:[{username:rx},{name:rx}]}))};
 const privacy={_id:{$nin:[owner,...(me.hiddenCircleUsers||[])]},guest:{$ne:true},username:{$type:'string'},hiddenCircleUsers:{$ne:owner},$or:[{discoverable:{$ne:false}},{_id:{$in:[...states.keys()]}}]};
 const projection='name username avatarPhoto discoverable showActivity lastSeenAt';
 const exact=exactId?[]:await User.find({$and:[privacy,{username:new RegExp('^'+escapeRx(query)+'$','i')}]}).select(projection).limit(1).lean();
 const users=await User.find({$and:[privacy,match,...(exact.length?[{_id:{$ne:exact[0]._id}}]:[])]}).select(projection).sort({username:1}).limit(30-exact.length).lean();
 users.unshift(...exact);
 res.json(users.filter(u=>publicUsername(u)).map(u=>{const id=String(u._id),state=states.get(id)||'none';return {id,name:u.name,username:publicUsername(u),avatarPhoto:u.avatarPhoto||'',state,online:state==='accepted'&&u.showActivity!==false&&Date.now()-+new Date(u.lastSeenAt||0)<60000,ticket:recommendationTicket(owner,id)};}));
}));
app.get('/api/friends',auth,registeredOnly,route(async(req,res)=>{
 const rows=await Friendship.find({members:req.userId}).limit(300).lean();
 const ids=rows.map(row=>row.members.find(id=>String(id)!==req.userId)).filter(Boolean);
 const users=await User.find({_id:{$in:ids}}).select('name username avatarPhoto showActivity lastSeenAt').lean();
 const byId=new Map(users.map(u=>[String(u._id),u]));
 res.set('Cache-Control','no-store').json(rows.map(row=>{
  const id=String(row.members.find(id=>String(id)!==req.userId)),u=byId.get(id);
  return u?{id,name:u.name,login:publicUsername(u),username:publicUsername(u),avatarPhoto:u.avatarPhoto||'',state:friendshipState(row,req.userId),online:row.status==='accepted'&&u.showActivity!==false&&Date.now()-+new Date(u.lastSeenAt||0)<60000}:null;
 }).filter(Boolean));
}));
app.post('/api/friends/request',auth,registeredOnly,route(async(req,res)=>{
 const body=req.body||{};
 const handle=normalizeUsername(body.login);
 const query=typeof body.id==='string'&&mongoose.isValidObjectId(body.id)?{_id:body.id}:validUsername(handle)?{username:handle}:null;
 if(!query)return res.status(400).json({error:'Укажи логин пользователя'});
 const other=await User.findOne({...query,guest:{$ne:true}}).select('_id').lean();
 if(!other)return res.status(404).json({error:'Пользователь не найден'});
 if(String(other._id)===req.userId)return res.status(400).json({error:'Нельзя добавить себя'});
 const key=friendshipKey(req.userId,other._id);
 const row=await Friendship.findOneAndUpdate({_id:key},{$setOnInsert:{members:[req.userId,other._id],requester:req.userId,status:'pending'}},{upsert:true,new:true});
 notifyMap();res.json({state:friendshipState(row,req.userId)});
}));
app.post('/api/friends/:id/accept',auth,registeredOnly,route(async(req,res)=>{
 const id=req.params.id;if(!mongoose.isValidObjectId(id)||id===req.userId)return res.status(400).json({error:'Неверный пользователь'});
 const row=await Friendship.findOneAndUpdate({_id:friendshipKey(req.userId,id),members:req.userId,requester:id,status:'pending'},{$set:{status:'accepted'}},{new:true});
 if(!row)return res.status(404).json({error:'Входящая заявка не найдена'});
 notifyMap();res.json({state:'accepted'});
}));
app.delete('/api/friends/:id',auth,registeredOnly,route(async(req,res)=>{
 const id=req.params.id;if(!mongoose.isValidObjectId(id)||id===req.userId)return res.status(400).json({error:'Неверный пользователь'});
 await Friendship.deleteOne({_id:friendshipKey(req.userId,id),members:req.userId});
 notifyMap();res.json({ok:true});
}));
// Private one-to-one messages: accepted friendship required on every read and send.
const directLimit=rateLimit({windowMs:60000,limit:30,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
async function directFriend(req,res){
 const id=req.params.id,owner=String(req.userId);
 if(!/^[a-f0-9]{24}$/i.test(id)||id.toLowerCase()===owner){res.status(400).json({error:'Неверный пользователь'});return null;}
 const key=friendshipKey(owner,id.toLowerCase());
 if(!await Friendship.exists({_id:key,members:owner,status:'accepted'})){res.status(403).json({error:'Переписка доступна только подтверждённым друзьям'});return null;}
 return {id:id.toLowerCase(),key,owner};
}
function directPayload(m){return {id:String(m._id),sender:String(m.sender),recipient:String(m.recipient),text:m.text,circle:m.circle||null,createdAt:m.createdAt,readAt:m.readAt||null};}
app.get('/api/messages',auth,registeredOnly,route(async(req,res)=>{
 const owner=String(req.userId),rows=await Friendship.find({members:owner,status:'accepted'}).select('members').limit(300).lean();
 const ids=rows.map(r=>r.members.find(id=>String(id)!==owner)).filter(Boolean);
 const keys=ids.map(id=>friendshipKey(owner,id));
 const [users,latest,unread]=await Promise.all([
 User.find({_id:{$in:ids},guest:{$ne:true}}).select('name username avatarPhoto showActivity lastSeenAt').lean(),
 DirectMessage.aggregate([{$match:{conversation:{$in:keys}}},{$sort:{_id:-1}},{$group:{_id:'$conversation',last:{$first:{_id:'$_id',sender:'$sender',recipient:'$recipient',text:'$text',circle:'$circle',createdAt:'$createdAt',readAt:'$readAt'}}}}]),
 DirectMessage.aggregate([{$match:{conversation:{$in:keys},recipient:new mongoose.Types.ObjectId(owner),readAt:null}},{$group:{_id:'$conversation',count:{$sum:1}}}])
 ]);
 const now=new Date(),hidden=new Set((await hiddenCircleUsers(owner)).map(String));
 const visibleIds=ids.filter(id=>!hidden.has(String(id)));
 const activePlaces=visibleIds.length?await WorldObject.find(communityFilter(now)).select('_id').lean():[];
 const clips=activePlaces.length?await CommunityCircle.aggregate([
  {$match:{userId:{$in:visibleIds.map(id=>new mongoose.Types.ObjectId(String(id)))},placeId:{$in:activePlaces.map(p=>p._id)},expiresAt:{$gt:now}}},
  {$project:{userId:1,placeId:1,updatedAt:1,viewed:{$in:[new mongoose.Types.ObjectId(owner),{$ifNull:['$viewers',[]]}]}}},
  {$sort:{viewed:1,updatedAt:-1}},
  {$group:{_id:'$userId',clip:{$first:'$ROOT'}}}
 ]):[];
 const clipBy=new Map(clips.map(r=>[String(r._id),{id:String(r.clip._id),placeId:String(r.clip.placeId),updatedAt:r.clip.updatedAt,viewed:r.clip.viewed}]));
 const lastBy=new Map(latest.map(x=>[x._id,x.last])),unreadBy=new Map(unread.map(x=>[x._id,x.count]));
 res.set('Cache-Control','no-store').json(users.map(u=>{const key=friendshipKey(owner,u._id),m=lastBy.get(key);return {id:String(u._id),name:u.name,login:publicUsername(u),username:publicUsername(u),avatarPhoto:u.avatarPhoto||'',online:u.showActivity!==false&&Date.now()-+new Date(u.lastSeenAt||0)<60000,circle:clipBy.get(String(u._id))||null,last:m?directPayload(m):null,unread:unreadBy.get(key)||0};}).sort((a,b)=>+new Date(b.last?.createdAt||0)-+new Date(a.last?.createdAt||0)||a.name.localeCompare(b.name)));
}));
app.get('/api/messages/:id',auth,registeredOnly,route(async(req,res)=>{
 const f=await directFriend(req,res);if(!f)return;
 const q={conversation:f.key};if(req.query.before!==undefined){if(typeof req.query.before!=='string'||!/^[a-f0-9]{24}$/i.test(req.query.before))return res.status(400).json({error:'Неверный курсор'});q._id={$lt:req.query.before};}
 const rows=await DirectMessage.find(q).sort({_id:-1}).limit(101).lean(),more=rows.length>100,page=rows.slice(0,100);
 res.set('Cache-Control','no-store').json({messages:page.reverse().map(directPayload),more});
}));
app.post('/api/messages/:id/read',auth,registeredOnly,route(async(req,res)=>{
 const f=await directFriend(req,res);if(!f)return;
 const through=req.body?.through;if(typeof through!=='string'||!/^[a-f0-9]{24}$/i.test(through))return res.status(400).json({error:'Неверное сообщение'});
 await DirectMessage.updateMany({conversation:f.key,recipient:f.owner,readAt:null,_id:{$lte:through}},{$set:{readAt:new Date()}});
 res.set('Cache-Control','no-store').json({ok:true});
}));
app.post('/api/messages/:id',auth,registeredOnly,directLimit,route(async(req,res)=>{
 const f=await directFriend(req,res);if(!f)return;
 const value=typeof req.body?.text==='string'?req.body.text.trim():'';
 if(value.length>2000||(!value&&!req.body?.circle))return res.status(400).json({error:'Сообщение: от 1 до 2000 символов'});
 let circle;if(req.body?.circle){const ref=await resolveCircleReference(req.body.circle);if(!ref)return res.status(404).json({error:'Пулл уже недоступен'});circle=ref;}
 if(!await User.exists({_id:f.id,guest:{$ne:true}}))return res.status(404).json({error:'Пользователь не найден'});
 if(!await Friendship.exists({_id:f.key,status:'accepted'}))return res.status(403).json({error:'Переписка доступна только друзьям'});
 const m=await DirectMessage.create({conversation:f.key,sender:f.owner,recipient:f.id,text:value,...(circle?{circle}:{})});
 res.set('Cache-Control','no-store').status(201).json(directPayload(m));
}));
app.get('/api/people',auth,route(async(req,res)=>{
 const now=Date.now();
 const rows=await Friendship.find({members:req.userId}).select('members requester status').lean();
 const relations=new Map(rows.map(row=>[String(row.members.find(id=>String(id)!==req.userId)),friendshipState(row,req.userId)]));
 const friends=[...relations].filter(([,state])=>state==='accepted').map(([id])=>id);
 const recent={'location.updatedAt':{$gte:new Date(now-7*86400000)},lastSeenAt:{$gte:new Date(now-7*86400000)}},fields='name avatar avatarPhoto bio status location lastSeenAt showActivity visibility exactFriends exactPublic guest';
 const [friendUsers,publicUsers]=await Promise.all([
 User.find({_id:{$in:friends},visibility:{$in:['public','friends']},...recent}).select(fields).sort({'location.updatedAt':-1}).limit(300).lean(),
 User.find({_id:{$nin:[req.userId,...friends]},visibility:'public',...recent}).select(fields).sort({'location.updatedAt':-1}).limit(200).lean()
 ]);const users=[...friendUsers,...publicUsers];
 res.set('Cache-Control','no-store').json(users.map(user=>{
  const state=relations.get(String(user._id))||'none',friend=state==='accepted';
  return {id:String(user._id),name:user.name,guest:user.guest===true,avatar:user.avatar,avatarPhoto:user.avatarPhoto||'',bio:user.bio,status:user.status||'',...sharedCoordinates(user,friend),friend,friendState:state,visibility:user.visibility,accuracy:user.location.accuracy,locationAt:user.location.updatedAt,lastSeenAt:user.showActivity?user.lastSeenAt:null,online:user.showActivity?now-new Date(user.lastSeenAt).getTime()<60000:null,stale:now-new Date(user.location.updatedAt).getTime()>1800000};
 }).filter(u=>Number.isFinite(u.lat)&&Number.isFinite(u.lon)));
}));
// OSM catalog is a separate ODbL dataset, not the curated PullUp! world.
const poiSchema=new mongoose.Schema({
 _id:String, title:String, category:String, subtype:String, lat:Number,lon:Number,
 address:String,website:String,phone:String,hours:String,updatedAt:Date
},{versionKey:false});
poiSchema.index({lat:1,lon:1});
const CityPoi=mongoose.model('CityPoi',poiSchema,'osm_city_pois');
const PoiImport=mongoose.model('PoiImport',new mongoose.Schema({_id:String,completedAt:Date,count:Number},{versionKey:false}),'osm_import_state');
// Pilot bounding box: city and nearby southern sights; not an administrative boundary.
const CITY_BBOX=[58.45,31.14,58.60,31.40];
const POI_AMENITIES='cafe|restaurant|fast_food|bar|pub|ice_cream|food_court|pharmacy|clinic|hospital|dentist|doctors|bank|atm|post_office|university|college|school|kindergarten|library|cinema|theatre|arts_centre|community_centre|marketplace|fuel|parking|bus_station|bicycle_rental|car_rental|police|fire_station|townhall|place_of_worship|toilets|charging_station|veterinary|social_facility';
function osmPoi(e){
 const t=e.tags||{},lat=e.lat??e.center?.lat,lon=e.lon??e.center?.lon;
 if(t.amenity==='parking'&&['private','no','customers','permit'].includes(t.access))return null;
 if(!['node','way','relation'].includes(e.type)||!Number.isSafeInteger(e.id)||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<CITY_BBOX[0]||lat>CITY_BBOX[2]||lon<CITY_BBOX[1]||lon>CITY_BBOX[3])return null;
 const clean=(v,n=250)=>typeof v==='string'?v.trim().slice(0,n):'';
 let category='',subtype='';
 if(t.highway==='bus_stop'||t.public_transport==='platform'||t.railway==='station'||t.railway==='halt'||t.amenity==='bus_station'){category='transport';subtype=t.highway==='bus_stop'?'bus_stop':t.railway||t.amenity||'platform';}
 else if(t.shop&&t.shop!=='vacant'&&t.shop!=='no'){category='shop';subtype=t.shop;}
 else if(/^(cafe|restaurant|fast_food|bar|pub|ice_cream|food_court)$/.test(t.amenity||'')){category='food';subtype=t.amenity;}
 else if(/^(pharmacy|clinic|hospital|dentist|doctors|veterinary)$/.test(t.amenity||'')||t.healthcare){category='health';subtype=t.amenity||t.healthcare;}
 else if(/^(university|college|school|kindergarten|library)$/.test(t.amenity||'')){category='education';subtype=t.amenity;}
 else if(t.tourism&&t.tourism!=='no'){category='tourism';subtype=t.tourism;}
 else if(t.historic&&t.historic!=='no'){category='history';subtype=t.historic;}
 else if(t.leisure&&t.leisure!=='no'){category='leisure';subtype=t.leisure;}
 else if(/^(bank|atm)$/.test(t.amenity||'')){category='finance';subtype=t.amenity;}
 else if(t.amenity){category='service';subtype=t.amenity;}
 else if(t.office||t.craft){category='service';subtype=t.office||t.craft;}
 if(!category)return null;
 const labels={bus_stop:'Остановка',platform:'Остановка',station:'Станция',halt:'Платформа',bus_station:'Автовокзал',cafe:'Кафе',restaurant:'Ресторан',fast_food:'Быстрое питание',pharmacy:'Аптека',supermarket:'Супермаркет',convenience:'Продукты',mall:'Торговый центр',parking:'Парковка',atm:'Банкомат',bank:'Банк',school:'Школа',kindergarten:'Детский сад',university:'Университет',park:'Парк',playground:'Детская площадка',toilets:'Туалет',fuel:'АЗС',hotel:'Гостиница',museum:'Музей'};
 const generic={transport:'Транспорт',shop:'Магазин',food:'Общепит',health:'Медицина',education:'Образование',tourism:'Туризм',history:'Историческое место',leisure:'Досуг',finance:'Финансы',service:'Услуги'};
 const title=clean(t['name:ru']||t.name||t.brand||t.operator||labels[subtype]||generic[category],160);
 const address=[clean(t['addr:street']),clean(t['addr:housenumber'])].filter(Boolean).join(', ');
 const website=clean(t['contact:website']||t.website,500);
 return {_id:e.type+'/'+e.id,title,category,subtype:clean(subtype,80),lat,lon,address,website:/^https?:\/\//i.test(website)?website:'',phone:clean(t['contact:phone']||t.phone,100),hours:clean(t.opening_hours,250)};
}
let poiImportRunning=false;
async function refreshCityPoi(){
 if(poiImportRunning)return;
 poiImportRunning=true;
 try{
 const state=await PoiImport.findById('novgorod').lean();
 if(state?.completedAt&&Date.now()-new Date(state.completedAt).getTime()<7*86400000&&state.count>0)return;
 const box=CITY_BBOX.join(',');
 const query='[out:json][timeout:60];(nwr["shop"]('+box+');nwr["amenity"~"^('+POI_AMENITIES+')$"]('+box+');nwr["tourism"]('+box+');nwr["historic"]('+box+');nwr["leisure"~"^(park|garden|sports_centre|fitness_centre|stadium|playground|swimming_pool|pitch|ice_rink)$"]('+box+');nwr["highway"="bus_stop"]('+box+');nwr["public_transport"="platform"]('+box+');nwr["railway"~"^(station|halt)$"]('+box+');nwr["office"~"^(company|estate_agent|insurance|travel_agent|government)$"]('+box+');nwr["craft"]('+box+'););out center;';
 const response=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':'GEOAR/0.20 (https://pullup.website)'},body:new URLSearchParams({data:query}),signal:AbortSignal.timeout(85000)});
 if(!response.ok)throw Error('Overpass HTTP '+response.status);
 const payload=await response.json();
 if(payload.remark||!Array.isArray(payload.elements))throw Error('Incomplete Overpass response');
 const rows=new Map();
 for(const e of payload.elements){const p=osmPoi(e);if(p)rows.set(p._id,p);}
 if(rows.size<100||rows.size>30000)throw Error('Unexpected catalog size '+rows.size);
 const now=new Date(),list=[...rows.values()];
 for(let i=0;i<list.length;i+=400)await CityPoi.bulkWrite(list.slice(i,i+400).map(({_id,...item})=>({updateOne:{filter:{_id},update:{$set:{...item,updatedAt:now}},upsert:true}})),{ordered:false});
 await CityPoi.deleteMany({updatedAt:{$lt:now}});
 await PoiImport.findByIdAndUpdate('novgorod',{$set:{completedAt:now,count:list.length}},{upsert:true});
 console.log('OSM city catalog imported: '+list.length);
 }catch(e){console.warn('OSM import deferred: '+e.message);}
 finally{poiImportRunning=false;}
}
app.get('/api/places',route(async(req,res)=>{
 const state=await PoiImport.findById('novgorod').lean();
 if(!state?.completedAt)return res.json({ready:false,places:[],count:0,bbox:CITY_BBOX,source:'OpenStreetMap'});
 const places=await CityPoi.find({}).select('-updatedAt').limit(30000).lean();
 res.set('Cache-Control','public, max-age=300');
 res.json({ready:true,places,count:places.length,bbox:CITY_BBOX,updatedAt:state.completedAt,source:'OpenStreetMap',license:'ODbL-1.0'});
}));
app.get('/api/objects',route(async(req,res)=>{
 const now=new Date();
 const objects=await WorldObject.find({enabled:true,$and:[{$or:[{activeFrom:null},{activeFrom:{$lte:now}}]},{$or:[{activeTo:null},{activeTo:{$gte:now}}]}]}).limit(500).lean();
 res.json(objects);
}));


// Fixed editorial references only: no user-supplied target URL or redirects.
const guidePhotoSources=new Map(Object.entries({"guide-1":"https://gpvn.ru/files/2024/12/vn18261.jpg","guide-2":"https://gpvn.ru/files/2024/12/vn18262.jpg","guide-3":"https://novgorod.travel/storage/app/uploads/public/68b/dc4/9af/68bdc49af1819838743369.jpg","guide-4":"https://novgorod.travel/storage/app/uploads/public/68b/dc3/713/68bdc3713e8f9492304582.jpg","guide-5":"https://novgorod.travel/storage/app/uploads/public/68b/dc3/720/68bdc37205ef5362673632.jpg","guide-6":"https://static.tildacdn.com/tild3965-3736-4234-b866-643662363266/photo.jpg","guide-7":"https://gpvn.ru/files/2024/08/vn16797.jpg","guide-8":"https://novgorod.travel/assets/media/places/IMG_8607.jpg","guide-9":"https://i.novgorod.ru/news/images/46/46/964646/big_964646.jpg","guide-10":"https://culttourism.ru/data/photos/7/9/7959487e05709c64f21270bebea3c274.jpg","guide-11":"https://gpvn.ru/files/2021/09/vn06645.jpg","guide-12":"https://sarosco.com/images/projects/V_Novgorod_Nabereznaya/novgorod_naberez_12.jpg","guide-13":"https://novgorod.travel/assets/media/skulpture/turistka.jpg","guide-14":"https://fs.tonkosti.ru/64/ud/64ud1sh8jrksocoko08osog04.jpg","guide-15":"https://uploads2.stells.info/-JttO5LyOBwDASKnVSzAW0jp8nQ%3D/952x600/jpg/f/99/f99617027eda42187d219a90e979f676.jpg"}));
const guidePhotoCache=new Map(),guidePhotoPending=new Map(),guidePhotoFailures=new Map();
let guidePhotoCacheBytes=0;
const GUIDE_PHOTO_LIMIT=5*1024*1024,GUIDE_PHOTO_CACHE_LIMIT=24*1024*1024;
async function fetchGuidePhoto(key){
 const response=await fetch(guidePhotoSources.get(key),{redirect:'error',headers:{'User-Agent':'GEOAR/0.42 (https://pullup.website)','Accept':'image/jpeg,image/png,image/webp'},signal:AbortSignal.timeout(8000)});
 if(!response.ok||!/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(response.headers.get('content-type')||'')||Number(response.headers.get('content-length'))>GUIDE_PHOTO_LIMIT||!response.body)throw Error('Image unavailable');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>GUIDE_PHOTO_LIMIT)throw Error('Image too large');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});}
 const data=Buffer.concat(chunks,total),type=assetType(data);
 if(!['jpg','png','webp'].includes(type))throw Error('Invalid image');
 const row={data,type,expires:Date.now()+3600000};
 while(guidePhotoCache.size&&guidePhotoCacheBytes+data.length>GUIDE_PHOTO_CACHE_LIMIT){const first=guidePhotoCache.keys().next().value;guidePhotoCacheBytes-=guidePhotoCache.get(first).data.length;guidePhotoCache.delete(first);}
 guidePhotoCache.set(key,row);guidePhotoCacheBytes+=data.length;return row;
}
app.get('/api/guide-photo/:key',route(async(req,res)=>{
 const key=req.params.key;if(!guidePhotoSources.has(key))return res.sendStatus(404);
 let row=guidePhotoCache.get(key);
 if(row&&row.expires<=Date.now()){guidePhotoCacheBytes-=row.data.length;guidePhotoCache.delete(key);row=null;}
 if(!row){
  if((guidePhotoFailures.get(key)||0)>Date.now())return res.sendStatus(503);
  let pending=guidePhotoPending.get(key);
  if(!pending){
   if(guidePhotoPending.size>=8)return res.sendStatus(503);
   pending=fetchGuidePhoto(key).catch(e=>{guidePhotoFailures.set(key,Date.now()+60000);throw e;}).finally(()=>guidePhotoPending.delete(key));
   guidePhotoPending.set(key,pending);
  }
  try{row=await pending;}catch{return res.sendStatus(503);}
 }
 res.set('Cache-Control','public, max-age=3600');res.type(({jpg:'image/jpeg',png:'image/png',webp:'image/webp'})[row.type]).send(row.data);
}));

// The achievement artwork is fixed, local and independent of external photo hosts.
let achievementStickerBuffers=null;
app.get('/api/achievement-art/:id',route(async(req,res)=>{
 const id=req.params.id;if(!/^6800000000000000000000(?:01|02|03|0e|1a|1e|2d)$/.test(id))return res.sendStatus(404);
 if(!achievementStickerBuffers){
  const raw=JSON.parse(await fs.readFile(path.join(__dirname,'achievement-stickers.json'),'utf8'));
  achievementStickerBuffers=new Map(Object.entries(raw).map(([key,data])=>[key,Buffer.from(data,'base64')]));
 }
 const data=achievementStickerBuffers.get(id);if(!data)return res.sendStatus(404);
 res.set('Cache-Control','public, max-age=86400');res.type('image/webp').send(data);
}));
/* Curated sightseeing routes: no GPS, traffic or arbitrary client coordinates. */
const LEGACY_TOURIST_ROUTE_IDS={"heart":["68000000000000000000000d","680000000000000000000001","680000000000000000000003","680000000000000000000002","680000000000000000000019","680000000000000000000004","680000000000000000000018"],"trade":["68000000000000000000001a","680000000000000000000006","680000000000000000000007","680000000000000000000008","68000000000000000000001d","68000000000000000000000a","680000000000000000000009"],"evening":["680000000000000000000020","680000000000000000000015","68000000000000000000001e","68000000000000000000000d","68000000000000000000000c","68000000000000000000000e","68000000000000000000001f","680000000000000000000017","680000000000000000000006","680000000000000000000027","680000000000000000000016","680000000000000000000021","680000000000000000000001","680000000000000000000026","68000000000000000000001a"],"origins":["680000000000000000000010","680000000000000000000011","680000000000000000000014"],"family":["68000000000000000000001e","68000000000000000000000d","68000000000000000000001c","680000000000000000000003","68000000000000000000001b","68000000000000000000000e","68000000000000000000001f"]};
const TOURIST_ROUTE_IDS={"heart":["680000000000000000000005","680000000000000000000015","68000000000000000000000d","680000000000000000000001","68000000000000000000001b","680000000000000000000004","680000000000000000000002","680000000000000000000019","680000000000000000000003","680000000000000000000018","68000000000000000000000c"],"trade":["68000000000000000000000f","680000000000000000000024","680000000000000000000009","68000000000000000000000a","68000000000000000000001d","680000000000000000000029","680000000000000000000008","680000000000000000000007","680000000000000000000025","68000000000000000000001a"],"evening":["680000000000000000000021","680000000000000000000020","68000000000000000000001e","68000000000000000000000d","680000000000000000000001","68000000000000000000000e","68000000000000000000001a","68000000000000000000001f","68000000000000000000002c","68000000000000000000002d"],"origins":["68000000000000000000000b","68000000000000000000002a","680000000000000000000010","680000000000000000000011","680000000000000000000014","680000000000000000000013","680000000000000000000012"],"family":["68000000000000000000002b","680000000000000000000023","680000000000000000000022","680000000000000000000028","68000000000000000000001c","680000000000000000000018","680000000000000000000003","68000000000000000000001b","68000000000000000000001e","68000000000000000000000d"]};
const TOURIST_ROUTE_FOOD={"heart":[{"id":"690000000000000000000009","title":"На Сенной","before":"680000000000000000000005"}],"trade":[{"id":"690000000000000000000008","title":"Дом Берга","before":"680000000000000000000029"}],"evening":[{"id":"690000000000000000000005","title":"Фрегат Флагман","after":"68000000000000000000002c"}],"origins":[{"id":"69000000000000000000000a","title":"Юрьевское подворье","before":"680000000000000000000011"}],"family":[{"id":"69000000000000000000000d","title":"Тепло","before":"68000000000000000000001c"},{"id":"690000000000000000000003","title":"ХочуТорт","after":"68000000000000000000000d"}]};


/* Private landmark passport: each unique place is collected once, across every route. */
function touristProgressView(raw,globalVisits){
 const get=(map,key)=>map instanceof Map?map.get(key):map?.[key],visits={};
 for(const [id,date] of (globalVisits instanceof Map?[...globalVisits]:Object.entries(globalVisits||{}))){
  if(/^[a-f0-9]{24}$/.test(id)&&date&&Number.isFinite(+new Date(date)))visits[id]=date;
 }
 for(const [id,ids] of Object.entries(TOURIST_ROUTE_IDS)){
  const row=get(raw,id);if(!row?.startedAt)continue;
  for(const point of row.visited||[]){if((ids.includes(point)||LEGACY_TOURIST_ROUTE_IDS[id]?.includes(point))&&!visits[point])visits[point]=row.completedAt||row.startedAt;}
 }
 if(visits['680000000000000000000006']&&(!visits['68000000000000000000001a']||+new Date(visits['680000000000000000000006'])<+new Date(visits['68000000000000000000001a'])))visits['68000000000000000000001a']=visits['680000000000000000000006'];
 delete visits['680000000000000000000006'];
 const result={_visits:visits};
 for(const [id,ids] of Object.entries(TOURIST_ROUTE_IDS)){
  const row=get(raw,id),visited=ids.filter(point=>!!visits[point]);
  if(!row?.startedAt&&!visited.length)continue;
  const dates=visited.map(point=>+new Date(visits[point])).filter(Number.isFinite);
  result[id]={visited,startedAt:row?.startedAt||(dates.length?new Date(Math.min(...dates)):null),completedAt:visited.length===ids.length?new Date(Math.max(...dates)):null,mode:row?.mode==='car'?'car':'walk'};
 }
 return result;
}
async function touristUserProgress(uid){
 const u=await User.findById(uid).select('tourProgress tourVisits').lean();return u?touristProgressView(u.tourProgress,u.tourVisits):null;
}
app.get('/api/tour-progress',auth,route(async(req,res)=>{
 const progress=await touristUserProgress(req.userId);if(!progress)return res.status(401).json({error:'Требуется вход'});
 res.set('Cache-Control','no-store').json(progress);
}));
const tourProgressLimit=rateLimit({windowMs:60000,limit:20,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
app.post('/api/tour-progress/:id/start',auth,tourProgressLimit,route(async(req,res)=>{
 const id=req.params.id,ids=Object.prototype.hasOwnProperty.call(TOURIST_ROUTE_IDS,id)?TOURIST_ROUTE_IDS[id]:null;
 if(!ids)return res.status(404).json({error:'Маршрут не найден'});
 const mode=req.body?.mode==='car'?'car':'walk',field='tourProgress.'+id;
 await User.updateOne({_id:req.userId,[field]:{$exists:false}},{$set:{[field]:{visited:[],startedAt:new Date(),mode}}},{runValidators:true});
 const progress=await touristUserProgress(req.userId);if(!progress)return res.status(401).json({error:'Требуется вход'});
 res.set('Cache-Control','no-store').json(progress);
}));
function touristCheckinAllowed(fix,place,now=Date.now()){
 if(!fix||!Number.isFinite(fix.lat)||Math.abs(fix.lat)>85||!Number.isFinite(fix.lon)||Math.abs(fix.lon)>180||!Number.isFinite(fix.accuracy)||fix.accuracy<0||fix.accuracy>50||!Number.isFinite(fix.t)||fix.t>now+5000||now-fix.t>30000)return false;
 return communityDistance(fix.lat,fix.lon,place.lat,place.lon)<=50+Math.min(10,fix.accuracy*.25);
}
async function collectTouristPlace(req,res){
 const point=req.body?.pointId;
 if(typeof point!=='string'||!/^[a-f0-9]{24}$/.test(point))return res.status(400).json({error:'Неверная достопримечательность'});
 if(req.params.id){const ids=Object.prototype.hasOwnProperty.call(TOURIST_ROUTE_IDS,req.params.id)?TOURIST_ROUTE_IDS[req.params.id]:null;if(!ids?.includes(point))return res.status(404).json({error:'Точка не входит в маршрут'});}
 const progress=await touristUserProgress(req.userId);if(!progress)return res.status(401).json({error:'Требуется вход'});
 if(progress._visits[point]){res.set('Cache-Control','no-store');return res.json({...progress,_newVisit:false});}
 const place=await WorldObject.findOne({_id:point,...communityFilter(),type:{$in:['history','tourism']}}).select('lat lon').lean();
 if(!place)return res.status(409).json({error:'Достопримечательность пока недоступна'});
 if(!touristCheckinAllowed(req.body?.fix,place))return res.status(400).json({error:'Подойди ближе к достопримечательности. Нужна точная GPS-позиция (до 50 м).'});
 const field='tourVisits.'+point;
 const visitWrite=await User.updateOne({_id:req.userId,[field]:{$exists:false}},{$set:{[field]:new Date()}},{runValidators:true});
 const updated=await touristUserProgress(req.userId);if(!updated)return res.status(401).json({error:'Требуется вход'});
 res.set('Cache-Control','no-store').json({...updated,_newVisit:visitWrite.modifiedCount===1});
}
app.post('/api/tour-progress/visit',auth,tourProgressLimit,route(collectTouristPlace));
app.post('/api/tour-progress/:id/visit',auth,tourProgressLimit,route(collectTouristPlace));

const touristRouteCache=new Map(),touristRoutePending=new Map(),touristRouteFailures=new Map();
const touristGeometrySchema=new mongoose.Schema({_id:String,result:mongoose.Schema.Types.Mixed,expiresAt:Date},{versionKey:false});
touristGeometrySchema.index({expiresAt:1},{expireAfterSeconds:0});
const TouristGeometry=mongoose.model('TouristGeometry',touristGeometrySchema,'tourist_route_geometry');
let touristRoutingQueue=Promise.resolve(),touristRoutingLast=0;
function touristMeters(a,b){const lat=(a[1]+b[1])*Math.PI/360;return Math.hypot((a[0]-b[0])*111320*Math.cos(lat),(a[1]-b[1])*111320);}
function nearestTouristParking(coords,parking){
 let best=null,dist=700;
 for(const p of parking){const d=touristMeters(coords,[p.lon,p.lat]);if(d<dist){dist=d;best=p;}}
 return best?{id:best._id,title:best.title||'Парковка',coords:[best.lon,best.lat]}:null;
}
function touristOsrm(mode,waypoints){
 const run=touristRoutingQueue.catch(()=>{}).then(async()=>{
  const wait=Math.max(0,1100-(Date.now()-touristRoutingLast));if(wait)await new Promise(r=>setTimeout(r,wait));
  touristRoutingLast=Date.now();
  const profile=mode==='car'?'car':'foot';
  const base=(mode==='car'?process.env.GEOAR_OSRM_CAR:process.env.GEOAR_OSRM_FOOT)||'https://routing.openstreetmap.de/routed-'+profile;
  const url=base.replace(/\/$/,'')+'/route/v1/driving/'+waypoints.map(p=>p.join(',')).join(';')+'?overview=full&geometries=geojson&steps=false&alternatives=false&radiuses='+waypoints.map(()=>mode==='car'?300:150).join(';');
  const response=await fetch(url,{headers:{'User-Agent':'GEOAR/0.41 (https://pullup.website)'},signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Routing HTTP '+response.status);
  const data=await response.json(),r=data.routes?.[0];
  if(data.code!=='Ok'||!r||!Number.isFinite(r.distance)||r.geometry?.type!=='LineString'||!Array.isArray(r.geometry.coordinates)||r.geometry.coordinates.length>25000)throw Error('No route');
  return {geometry:r.geometry,distance:r.distance};
 });
 touristRoutingQueue=run.catch(()=>{});return run;
}
function touristRouteSubset(ids,value){if(value===undefined)return ids;if(typeof value!=='string'||!/^\d+(,\d+)*$/.test(value))return null;const idx=value.split(',').map(Number);if(idx.length>ids.length||idx.some((n,i)=>!Number.isInteger(n)||n<0||n>=ids.length||i>0&&n<=idx[i-1]))return null;return idx.map(n=>ids[n]);}
async function touristWithFood(id,landmarks){
 const ids=landmarks.slice();
 for(const f of TOURIST_ROUTE_FOOD[id]||[]){
  const i=ids.indexOf(f.before||f.after);if(i<0)continue;
  const venue=await WorldObject.findOne({type:'business',enabled:true,demo:{$ne:true},$or:[{_id:f.id},{title:f.title}]}).select('_id').lean();
  if(venue)ids.splice(i+(f.before?0:1),0,String(venue._id));
 }
 return ids;
}
function touristWaypoint(o){const p=o.navigationPoint;return p&&Number.isFinite(p.lon)&&Number.isFinite(p.lat)&&Math.abs(p.lon)<=180&&Math.abs(p.lat)<=85?[p.lon,p.lat]:[o.lon,o.lat];}
app.get('/api/tourist-routes/:id/:mode',route(async(req,res)=>{
 const allIds=Object.prototype.hasOwnProperty.call(TOURIST_ROUTE_IDS,req.params.id)?TOURIST_ROUTE_IDS[req.params.id]:null,mode=req.params.mode;
 if(!allIds||!['walk','car'].includes(mode))return res.status(404).json({error:'Маршрут не найден'});
 let ids=touristRouteSubset(allIds,req.query.stops);if(!ids)return res.status(400).json({error:'Неверные точки маршрута'});
 if(req.query.food==='1')ids=await touristWithFood(req.params.id,ids);
 const rows=await WorldObject.find({_id:{$in:ids},enabled:true,demo:{$ne:true}}).select('lat lon navigationPoint').lean();
 const stops=ids.map(id=>rows.find(o=>String(o._id)===id));
 if(stops.some(o=>!o))return res.status(409).json({error:'Не все точки доступны'});
 let waypoints=stops.map(touristWaypoint),parking=[];
 if(mode==='walk'&&req.params.id==='evening'){
  // Hidden routing constraints, not visitable stops. Apply only to consecutive retained stops.
  const via={
   '680000000000000000000021:680000000000000000000020':[[31.28070,58.53140],[31.28340,58.53135]],
   '680000000000000000000020:68000000000000000000001e':[[31.28260,58.52670]]
  };
  waypoints=waypoints.flatMap((p,i)=>i===0?[p]:[...(via[ids[i-1]+':'+ids[i]]||[]),p]);
 }
 if(mode==='car'){
  const lots=await CityPoi.find({subtype:'parking',lat:{$gte:CITY_BBOX[0],$lte:CITY_BBOX[2]},lon:{$gte:CITY_BBOX[1],$lte:CITY_BBOX[3]}}).select('title lat lon').lean();
  const matches=waypoints.map(p=>nearestTouristParking(p,lots));
  parking=[...new Map(matches.filter(Boolean).map(p=>[p.id,p])).values()];
  waypoints=waypoints.map((p,i)=>matches[i]?.coords||p).filter((p,i,all)=>i===0||p.join(',')!==all[i-1].join(','));
 }
 const key=crypto.createHash('sha256').update(JSON.stringify([req.params.id,mode,waypoints,parking])).digest('hex');
 const mem=touristRouteCache.get(key);
 if(mem&&mem.expires>Date.now()){res.set('Cache-Control','public, max-age=300');return res.json(mem.result);}
 const stored=await TouristGeometry.findOne({_id:key,expiresAt:{$gt:new Date()}}).lean();
 if(stored){touristRouteCache.set(key,{result:stored.result,expires:new Date(stored.expiresAt).getTime()});res.set('Cache-Control','public, max-age=300');return res.json(stored.result);}
 if((touristRouteFailures.get(key)||0)>Date.now())return res.status(503).json({error:'Маршрут временно недоступен'});
 let pending=touristRoutePending.get(key);
 if(!pending){
  if(touristRoutePending.size>=8)return res.status(503).json({error:'Маршрутизатор занят'});
  pending=(async()=>{
   try{
    const computed=waypoints.length<2?{geometry:null,distance:0}:await touristOsrm(mode,waypoints);
    const result={...computed,parking,source:'OpenStreetMap / OSRM'};
    const expires=Date.now()+7*86400000;
    if(touristRouteCache.size>=64)touristRouteCache.delete(touristRouteCache.keys().next().value);
    touristRouteCache.set(key,{result,expires});await TouristGeometry.updateOne({_id:key},{$set:{result,expiresAt:new Date(expires)}},{upsert:true});return result;
   }catch(e){if(touristRouteFailures.size>=64)touristRouteFailures.delete(touristRouteFailures.keys().next().value);touristRouteFailures.set(key,Date.now()+60000);throw e;}
   finally{touristRoutePending.delete(key);}
  })();
  touristRoutePending.set(key,pending);
 }
 try{const result=await pending;res.set('Cache-Control','public, max-age=300');res.json(result);}catch(e){console.warn('Tourist routing:',e.message);res.status(503).json({error:'Маршрут временно недоступен'});}
}));


/* The user-specific first leg is calculated on demand; never put it in the shared route cache. */
let touristApproachActive=0;
const touristApproachLimit=rateLimit({windowMs:60000,limit:8,standardHeaders:true,legacyHeaders:false});
app.post('/api/tourist-routes/:id/:mode/approach',touristApproachLimit,route(async(req,res)=>{
 res.set('Cache-Control','no-store');
 const ids=Object.prototype.hasOwnProperty.call(TOURIST_ROUTE_IDS,req.params.id)?TOURIST_ROUTE_IDS[req.params.id]:null,mode=req.params.mode;
 if(!ids||!['walk','car'].includes(mode))return res.status(404).json({error:'Маршрут не найден'});
 const origin=req.body?.origin;
 if(!Array.isArray(origin)||origin.length!==2||!origin.every(Number.isFinite)||Math.abs(origin[0])>180||Math.abs(origin[1])>85)return res.status(400).json({error:'Неверная геопозиция'});
 const stopIndex=req.body?.stopIndex===undefined?0:req.body.stopIndex;
 if(!Number.isInteger(stopIndex)||stopIndex<0||stopIndex>=ids.length)return res.status(400).json({error:'Неверная точка'});
 const firstIds=req.body?.food===true?await touristWithFood(req.params.id,ids.slice(stopIndex)):ids.slice(stopIndex);
 const first=await WorldObject.findOne({_id:firstIds[0],enabled:true,demo:{$ne:true}}).select('lat lon navigationPoint').lean();
 if(!first)return res.status(409).json({error:'Первая точка недоступна'});
 let target=touristWaypoint(first);
 if(touristMeters(origin,target)>100000)return res.status(422).json({error:'Стартовый участок доступен в пределах 100 км от первой точки'});
 if(mode==='car'){
  const lots=await CityPoi.find({subtype:'parking',lat:{$gte:CITY_BBOX[0],$lte:CITY_BBOX[2]},lon:{$gte:CITY_BBOX[1],$lte:CITY_BBOX[3]}}).select('title lat lon').lean();
  const parking=nearestTouristParking(target,lots);
  if(parking)target=parking.coords;
 }
 if(touristApproachActive>=3)return res.status(503).json({error:'Маршрутизатор занят'});
 touristApproachActive++;
 try{
  const result=touristMeters(origin,target)<8?{geometry:null,distance:0}:await touristOsrm(mode,[origin,target]);
  return res.json({...result,target});
 }catch(e){return res.status(503).json({error:'Не удалось построить путь до первой точки'});}
 finally{touristApproachActive--;}
}));


/* Public activity contains only aggregate counts; friend identities are authenticated and scoped. */
let publicActivityCache=null,publicActivityExpires=0,publicActivityPending=null;
async function buildPlaceActivity(){
 const now=new Date(),places=await WorldObject.find(communityFilter(now)).select('_id type socialPeakFollowers socialEventUntil activeFrom activeTo').limit(500).lean();
 const ids=places.map(p=>p._id);
 const [members,circles]=await Promise.all([
  CommunityMember.aggregate([{$match:{placeId:{$in:ids},$or:[{following:true},{intent:'here',intentUntil:{$gt:now}}]}},{$group:{_id:'$placeId',followers:{$sum:{$cond:[{$eq:['$following',true]},1,0]}},here:{$sum:{$cond:[{$and:[{$eq:['$intent','here']},{$gt:['$intentUntil',now]}]},1,0]}}}}]),
  CommunityCircle.aggregate([{$match:{placeId:{$in:ids},expiresAt:{$gt:now}}},{$group:{_id:'$placeId',latest:{$max:'$updatedAt'}}}])
 ]);
 const counts=new Map(members.map(r=>[String(r._id),r])),latest=new Map(circles.map(r=>[String(r._id),+new Date(r.latest)]));
 const rows=places.map(p=>{const id=String(p._id),c=counts.get(id)||{},followers=c.followers||0,peakFollowers=Math.max(p.socialPeakFollowers||0,followers),eventUntil=Math.max(+new Date(p.socialEventUntil||0),p.type==='event'&&p.activeTo?+new Date(p.activeTo):0);return {id,followers,peakFollowers,here:c.here||0,circleAt:latest.get(id)||0,eventUntil:eventUntil>+now?eventUntil:0};});
 const ops=rows.filter((r,i)=>r.peakFollowers>(places[i].socialPeakFollowers||0)&&r.peakFollowers>=10).map(r=>({updateOne:{filter:{_id:r.id},update:{$max:{socialPeakFollowers:r.peakFollowers}},timestamps:false}}));
 if(ops.length)await WorldObject.bulkWrite(ops,{ordered:false});
 return rows;
}
app.get('/api/place-activity',route(async(req,res)=>{
 if(!publicActivityCache||Date.now()>=publicActivityExpires){
  if(!publicActivityPending)publicActivityPending=buildPlaceActivity().then(rows=>{publicActivityCache=rows;publicActivityExpires=Date.now()+15000;return rows;}).finally(()=>{publicActivityPending=null;});
  await publicActivityPending;
 }
 res.set('Cache-Control','public, max-age=10').json(publicActivityCache);
}));
app.get('/api/place-activity/friends',auth,route(async(req,res)=>{
 const now=new Date(),relations=await Friendship.find({members:req.userId,status:'accepted'}).select('members').limit(300).lean();
 const ids=relations.map(r=>r.members.find(id=>String(id)!==req.userId)).filter(Boolean);
 const places=await WorldObject.find(communityFilter(now)).select('_id').limit(500).lean();
 const rows=await CommunityMember.find({placeId:{$in:places.map(p=>p._id)},userId:{$in:ids},intent:'here',intentUntil:{$gt:now}}).select('placeId userId').sort({updatedAt:-1}).limit(300).lean();
 const users=await User.find({_id:{$in:rows.map(r=>r.userId)},guest:{$ne:true}}).select('name avatarPhoto').lean(),byId=new Map(users.map(u=>[String(u._id),u])),result=new Map();
 for(const row of rows){const user=byId.get(String(row.userId));if(!user)continue;const id=String(row.placeId),list=result.get(id)||[];if(list.length<2)list.push({id:String(user._id),name:user.name,avatarPhoto:user.avatarPhoto||''});result.set(id,list);}
 res.set('Cache-Control','no-store').json([...result].map(([id,friends])=>({id,friends})));
}));

// Place communities: only activated non-demo city places, with deliberate public check-ins.
const FREE_POOL_PLACE='000000000000000000000000';
async function findCirclePlace(id){return String(id)===FREE_POOL_PLACE?{_id:new mongoose.Types.ObjectId(FREE_POOL_PLACE),title:'Пулл',freePool:true}:findCommunity(id);}
async function findCommunity(id){
 if(!mongoose.isValidObjectId(id))return null;
 return WorldObject.findOne({_id:id,...communityFilter()}).select('title type mapIcon photo lat lon interactionRadius communityDiscountPercent studentDiscountPercent').lean();
}

const feedWriteLimit=rateLimit({windowMs:60000,limit:30,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
const feedReadLimit=rateLimit({windowMs:60000,limit:60,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
const activityFilter=()=>({...communityFilter(),type:{$in:['bonus','business','history','tourism','event','ai_character']},activityEnabled:true});
function feedText(v,max){return typeof v==='string'&&v.trim().length<=max?v.trim():null;}
function feedAuthor(u){return {id:String(u._id),name:u.name,username:publicUsername(u),avatarPhoto:u.avatarPhoto||''};}
async function feedContext(owner){
 const [user,relations]=await Promise.all([User.findById(owner).select('guest +hiddenCircleUsers').lean(),Friendship.find({members:owner,status:'accepted'}).select('members').lean()]);
 return {user,owner:String(owner),friends:[...new Set(relations.flatMap(r=>r.members.map(String)).filter(id=>id!==String(owner)))],hidden:(user?.hiddenCircleUsers||[]).map(String)};
}
function feedAudience(ctx){return {$or:[{audience:'public'},{author:{$in:[ctx.owner,...ctx.friends]}}],author:{$nin:ctx.hidden}};}
async function readableFeedPost(owner,id){
 if(!mongoose.isValidObjectId(id))return null;
 const ctx=await feedContext(owner);if(!ctx.user)return null;
 return FeedPost.findOne({_id:id,...feedAudience(ctx)}).lean();
}
function feedNoStore(res){res.set('Cache-Control','private, no-store');}
async function feedPostViews(rows,owner){
 if(!rows.length)return [];
 const ids=rows.map(p=>p._id),[users,counts,mine,commentCounts,objects]=await Promise.all([
 User.find({_id:{$in:rows.map(p=>p.author)},guest:{$ne:true}}).select('name username avatarPhoto').lean(),
 FeedReaction.aggregate([{$match:{postId:{$in:ids}}},{$group:{_id:{post:'$postId',kind:'$kind',choice:'$choice'},count:{$sum:1}}}]),
 FeedReaction.find({postId:{$in:ids},userId:owner}).select('postId kind choice').lean(),
 FeedComment.aggregate([{$match:{postId:{$in:ids}}},{$group:{_id:'$postId',count:{$sum:1}}}]),
 WorldObject.find({_id:{$in:rows.filter(p=>p.activityId).map(p=>p.activityId)}}).select('title').lean()
 ]);
 const byId=new Map(users.map(u=>[String(u._id),u])),objectBy=new Map(objects.map(o=>[String(o._id),o.title]));
 return rows.filter(p=>byId.has(String(p.author))).map(p=>{
 const id=String(p._id),stats=counts.filter(x=>String(x._id.post)===id),my=mine.filter(x=>String(x.postId)===id),votes=(p.options||[]).map((_,i)=>stats.filter(x=>x._id.kind==='vote'&&x._id.choice===i).reduce((a,x)=>a+x.count,0));
 return {id,kind:p.kind,author:feedAuthor(byId.get(String(p.author))),mine:String(p.author)===owner,audience:p.audience,text:p.text,hasPhoto:!!p.hasPhoto,photoCount:p.photoCount??(p.hasPhoto?1:0),createdAt:p.createdAt,likes:stats.filter(x=>x._id.kind==='like').reduce((a,x)=>a+x.count,0),liked:my.some(x=>x.kind==='like'),comments:commentCounts.find(x=>String(x._id)===id)?.count||0,options:p.options||[],votes,choice:my.find(x=>x.kind==='vote')?.choice??null,activityId:p.activityId?String(p.activityId):null,activityTitle:objectBy.get(String(p.activityId))||''};
 });
}
app.get('/api/feed',auth,feedReadLimit,route(async(req,res)=>{
 const ctx=await feedContext(req.userId);if(!ctx.user)return res.sendStatus(401);
 const mode=['all','friends','events'].includes(req.query.mode)?req.query.mode:'all',offset=Math.max(0,Math.min(300,Math.floor(Number(req.query.offset)||0))),limit=20,now=new Date(),friends=[ctx.owner,...ctx.friends];
 const q=feedAudience(ctx);if(mode==='friends')q.author={$in:friends,$nin:ctx.hidden};
 const worldFilter=communityFilter(now),placeRows=await WorldObject.find(worldFilter).select('title type photo communityDiscountPercent studentDiscountPercent activityEnabled createdAt updatedAt socialEventUntil eventStart eventOrganizerType eventOrganizerName activeTo').limit(500).lean();
 const placeBy=new Map(placeRows.map(p=>[String(p._id),p]));placeBy.set(FREE_POOL_PLACE,{title:'Пулл'});
 const [posts,pools,activities]=await Promise.all([
 mode==='events'?[]:FeedPost.find(q).sort({createdAt:-1,_id:-1}).limit(offset+limit+1).lean(),
 mode==='events'?[]:CommunityCircle.find({placeId:{$in:[...placeRows.map(p=>p._id),new mongoose.Types.ObjectId(FREE_POOL_PLACE)]},userId:{...(mode==='friends'?{$in:friends}:{}),$nin:ctx.hidden},expiresAt:{$gt:now}}).sort({updatedAt:-1,_id:-1}).limit(offset+limit+1).select('placeId userId updatedAt viewers likes').lean(),
 mode==='friends'||mode==='events'?[]:WorldObject.find(activityFilter()).select('title type photo createdAt updatedAt').limit(100).lean()
 ]);
 const authors=await User.find({_id:{$in:pools.map(p=>p.userId)},guest:{$ne:true}}).select('name username avatarPhoto').lean(),authorBy=new Map(authors.map(u=>[String(u._id),u]));
 const combined=[...posts.map(p=>({kind:'stored',key:String(p._id),date:p.createdAt,p})),...pools.filter(p=>authorBy.has(String(p.userId))).map(p=>({kind:'pool',key:String(p._id),date:p.updatedAt,p})),
 ...(mode==='friends'?[]:placeRows.filter(p=>p.type==='event'&&(!p.socialEventUntil||+new Date(p.socialEventUntil)>+now)).map(p=>({kind:'event',key:String(p._id),date:p.updatedAt||p.createdAt,p}))),
 ...(mode==='all'?placeRows.filter(p=>p.type==='business'&&(p.communityDiscountPercent>0||p.studentDiscountPercent>0)).map(p=>({kind:'offer',key:String(p._id),date:p.updatedAt||p.createdAt,p})):[]),
 ...activities.map(p=>({kind:'activity',key:String(p._id),date:p.updatedAt||p.createdAt,p}))];
 combined.sort((a,b)=>(+new Date(b.date||0)-+new Date(a.date||0))||a.kind.localeCompare(b.kind)||b.key.localeCompare(a.key));
 const page=combined.slice(offset,offset+limit),stored=await feedPostViews(page.filter(x=>x.kind==='stored').map(x=>x.p),ctx.owner),postBy=new Map(stored.map(p=>[p.id,p]));
 const claims=await ActivityClaim.find({userId:ctx.owner,objectId:{$in:page.filter(x=>x.kind==='activity').map(x=>x.p._id)}}).select('objectId').lean(),claimed=new Set(claims.map(x=>String(x.objectId)));
 const items=page.map(x=>{const p=x.p;if(x.kind==='stored')return postBy.get(x.key);if(x.kind==='pool'){const u=authorBy.get(String(p.userId));return {kind:'pool',id:x.key,author:feedAuthor(u),placeId:String(p.placeId),placeTitle:placeBy.get(String(p.placeId))?.title||'',createdAt:p.updatedAt,likes:(p.likes||[]).length,liked:(p.likes||[]).some(id=>String(id)===ctx.owner),views:(p.viewers||[]).length,viewed:(p.viewers||[]).some(id=>String(id)===ctx.owner)};}
 return {kind:x.kind,id:x.key,placeId:x.key,title:p.title,createdAt:x.date,regular:p.communityDiscountPercent||0,student:p.studentDiscountPercent||0,until:p.activeTo||p.socialEventUntil||null,eventStart:p.eventStart||null,eventOrganizerType:p.eventOrganizerType||'',eventOrganizerName:p.eventOrganizerName||'',claimed:claimed.has(x.key)};
 }).filter(Boolean);
 feedNoStore(res);res.json({items,more:combined.length>offset+limit});
}));

/* Global social search uses the same visibility rules as the feed, before limiting results. */

/* Event publishing is distinct from discounts, rewards and the temporary venue effect. */
function eventInput(body){
 const title=feedText(body?.title,100),description=feedText(body?.description??'',1000);
 const start=typeof body?.start==='string'?new Date(body.start):new Date(NaN),end=typeof body?.end==='string'?new Date(body.end):new Date(NaN),now=Date.now();
 if(!title||description===null||!Number.isFinite(+start)||!Number.isFinite(+end)||+start<now-300000||+start>now+180*86400000||+end<=Math.max(+start,now)||+end-+start>14*86400000)throw Object.assign(Error('Укажи название, начало в ближайшие 180 дней и окончание (до 14 дней длительности)'),{status:400});
 return {title,description,eventStart:start,activeTo:end,socialEventUntil:end};
}
app.get('/api/events/mine',auth,registeredOnly,feedReadLimit,route(async(req,res)=>{
 const rows=await WorldObject.find({type:'event',eventCreator:req.userId}).select('title eventStart activeTo eventReview eventOrganizerType enabled').sort({createdAt:-1}).limit(100).lean();feedNoStore(res);res.json(rows);
}));
app.post('/api/events',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const user=await User.findById(req.userId).select('name username guest organizerRole organizationName adminGoogleEmailHash').lean();if(!user)return res.sendStatus(401);
 const data=eventInput(req.body),official=isOwnerAccount(user),org=!official&&user.organizerRole==='organization';
 if(!official&&await WorldObject.countDocuments({type:'event',eventCreator:req.userId,eventReview:{$in:['pending','approved']},activeTo:{$gt:new Date()}})>=5)return res.status(429).json({error:'Не более пяти незавершённых мероприятий'});
 let lat,lon,address='';
 if(req.body?.placeId){if(!mongoose.isValidObjectId(req.body.placeId))return res.status(400).json({error:'Выбери место'});const place=await WorldObject.findOne({...communityFilter(),_id:req.body.placeId,type:{$in:['business','history','tourism']}}).select('lat lon title venueAddress').lean();if(!place)return res.status(400).json({error:'Место недоступно'});lat=place.lat;lon=place.lon;address=place.venueAddress||place.title;}
 else{lat=req.body?.lat;lon=req.body?.lon;if(typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)return res.status(400).json({error:'Выбери место на карте'});}
 const item=await WorldObject.create({...defaultMapRank('event'),...data,type:'event',lat,lon,venueAddress:address,mapCategory:'event',enabled:official,demo:false,eventCreator:user._id,eventOrganizerType:official?'platform':org?'organization':'user',eventOrganizerName:official?'PullUp!':org?user.organizationName||user.name:'@'+publicUsername(user),eventReview:official?'approved':'pending',ar:{mode:'bubble',scale:1},reward:{type:'none',amount:0}});
 if(official)notifyMap();res.status(201).json({id:String(item._id),state:item.eventReview});
}));
app.delete('/api/events/:id',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.sendStatus(404);
 const row=await WorldObject.findOneAndUpdate({_id:req.params.id,type:'event',eventCreator:req.userId,eventReview:{$in:['pending','approved']}},{$set:{enabled:false,eventReview:'cancelled'}},{new:true});if(!row)return res.sendStatus(404);notifyMap();res.json({ok:true});
}));

app.get('/api/feed/search',auth,feedReadLimit,route(async(req,res)=>{
 const query=typeof req.query.q==='string'?req.query.q.trim().replace(/^@/,'').slice(0,80):'';feedNoStore(res);if(query.length<2)return res.json({items:[]});
 const ctx=await feedContext(req.userId);if(!ctx.user)return res.sendStatus(401);
 const escapeRx=s=>Array.from(s,ch=>'.*+?^$()[]{}|'.includes(ch)||ch.charCodeAt(0)===92?String.fromCharCode(92)+ch:ch).join('');
 const words=query.split(/\s+/).filter(Boolean).slice(0,8),rx=new RegExp(words.map(escapeRx).join('.*'),'i');
 const now=new Date(),placeRows=await WorldObject.find(communityFilter(now)).select('title description').limit(500).lean();
 const placeBy=new Map(placeRows.map(p=>[String(p._id),p]));placeBy.set(FREE_POOL_PLACE,{title:'Пулл'});
 const authorRows=await User.find({guest:{$ne:true},_id:{$nin:ctx.hidden},$or:[{name:rx},{username:rx}]}).select('_id').limit(100).lean();
 const authorIds=authorRows.map(p=>p._id),placeIds=placeRows.filter(p=>rx.test(p.title||'')||rx.test(p.description||'')).map(p=>p._id);
 if(rx.test('Пулл'))placeIds.push(new mongoose.Types.ObjectId(FREE_POOL_PLACE));
 const [posts,pools]=await Promise.all([
 FeedPost.find({$and:[feedAudience(ctx),{$or:[{text:rx},{author:{$in:authorIds}},{activityId:{$in:placeIds}}]}]}).sort({createdAt:-1,_id:-1}).limit(40).lean(),
 CommunityCircle.find({placeId:{$in:[...placeRows.map(p=>p._id),new mongoose.Types.ObjectId(FREE_POOL_PLACE)]},userId:{$nin:ctx.hidden},expiresAt:{$gt:now},$or:[{userId:{$in:authorIds}},{placeId:{$in:placeIds}}]}).sort({updatedAt:-1,_id:-1}).limit(40).select('placeId userId updatedAt viewers likes').lean()
 ]);
 const [views,users]=await Promise.all([feedPostViews(posts,ctx.owner),User.find({_id:{$in:pools.map(p=>p.userId)},guest:{$ne:true}}).select('name username avatarPhoto').lean()]),by=new Map(users.map(u=>[String(u._id),u]));
 const clips=pools.filter(p=>by.has(String(p.userId))).map(p=>({kind:'pool',id:String(p._id),author:feedAuthor(by.get(String(p.userId))),placeId:String(p.placeId),placeTitle:placeBy.get(String(p.placeId))?.title||'',createdAt:p.updatedAt,likes:(p.likes||[]).length,liked:(p.likes||[]).some(id=>String(id)===ctx.owner),views:(p.viewers||[]).length,viewed:(p.viewers||[]).some(id=>String(id)===ctx.owner)}));
 res.json({items:[...views,...clips]});
}));

app.post('/api/feed/posts',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const b=req.body||{},text=feedText(b.text,2000),kind=b.kind,audience=b.audience??'public';
 const legacy=b.photos===undefined,photos=legacy?(b.photo?[b.photo]:[]):b.photos;
 if(!['post','poll'].includes(kind)||!['public','friends'].includes(audience)||text===null||!Array.isArray(photos)||photos.length>5||photos.some(p=>!p||!validAvatarJpeg(p,legacy?350000:175000)))return res.status(400).json({error:'Проверь публикацию: до пяти фотографий'});
 let options;
 if(kind==='poll'){options=Array.isArray(b.options)?b.options.map(x=>feedText(x,100)):[];if(!text||photos.length||options.length<2||options.length>5||options.some(x=>!x)||new Set(options.map(x=>x.toLowerCase())).size!==options.length)return res.status(400).json({error:'Вопрос и 2–5 разных вариантов ответа'});}
 else if(!text&&!photos.length)return res.status(400).json({error:'Добавь текст или фото'});
 const p=await FeedPost.create({author:req.userId,kind,audience,text,photos,photoCount:photos.length,hasPhoto:photos.length>0,options});feedNoStore(res);res.status(201).json({id:String(p._id)});
}));
app.get('/api/feed/posts/:id/photo',auth,route(async(req,res)=>{
 const p=await readableFeedPost(req.userId,req.params.id);if(!p?.hasPhoto)return res.sendStatus(404);
 const index=req.query.index===undefined?0:Number(req.query.index);if(!Number.isInteger(index)||index<0||index>=5)return res.sendStatus(404);
 const row=await FeedPost.findById(p._id).select('+photo +photos').lean();const photo=row?.photos?.length?row.photos[index]:index===0?row?.photo:null;if(!photo)return res.sendStatus(404);
 feedNoStore(res);res.type('image/jpeg').send(Buffer.from(photo.split(',')[1],'base64'));
}));
app.put('/api/feed/posts/:id/like',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const p=await readableFeedPost(req.userId,req.params.id);if(!p)return res.sendStatus(404);
 if(typeof req.body?.liked!=='boolean')return res.status(400).json({error:'Неверная реакция'});
 const key=String(p._id)+':'+req.userId+':like';
 if(req.body.liked)await FeedReaction.updateOne({_id:key},{$setOnInsert:{postId:p._id,userId:req.userId,kind:'like'}},{upsert:true});else await FeedReaction.deleteOne({_id:key});
 res.json({liked:req.body.liked,likes:await FeedReaction.countDocuments({postId:p._id,kind:'like'})});
}));
app.put('/api/feed/posts/:id/vote',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const p=await readableFeedPost(req.userId,req.params.id),choice=req.body?.choice;
 if(!p||p.kind!=='poll')return res.sendStatus(404);
 if(!Number.isInteger(choice)||choice<0||choice>=p.options.length)return res.status(400).json({error:'Выбери вариант'});
 await FeedReaction.updateOne({_id:String(p._id)+':'+req.userId+':vote'},{$setOnInsert:{postId:p._id,userId:req.userId,kind:'vote'},$set:{choice}},{upsert:true});
 const [view]=await feedPostViews([p],req.userId);res.json({choice:view.choice,votes:view.votes});
}));
app.get('/api/feed/posts/:id/comments',auth,feedReadLimit,route(async(req,res)=>{
 const p=await readableFeedPost(req.userId,req.params.id);if(!p)return res.sendStatus(404);
 const ctx=await feedContext(req.userId),rows=await FeedComment.find({postId:p._id,author:{$nin:ctx.hidden}}).sort({createdAt:-1}).limit(50).lean();
 const users=await User.find({_id:{$in:rows.map(r=>r.author)}}).select('name username avatarPhoto').lean(),by=new Map(users.map(u=>[String(u._id),u]));
 feedNoStore(res);res.json(rows.reverse().filter(r=>by.has(String(r.author))).map(r=>({id:String(r._id),author:feedAuthor(by.get(String(r.author))),text:r.text,createdAt:r.createdAt,mine:String(r.author)===req.userId})));
}));
app.post('/api/feed/posts/:id/comments',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const p=await readableFeedPost(req.userId,req.params.id),text=feedText(req.body?.text,1000);if(!p)return res.sendStatus(404);if(!text)return res.status(400).json({error:'Напиши комментарий'});
 await FeedComment.create({postId:p._id,author:req.userId,text});res.status(201).json({comments:await FeedComment.countDocuments({postId:p._id})});
}));
app.delete('/api/feed/posts/:id',auth,registeredOnly,route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.sendStatus(404);
 const u=await User.findById(req.userId).select('guest adminGoogleEmailHash').lean(),p=await FeedPost.findOneAndDelete({_id:req.params.id,...(isOwnerAccount(u)?{}:{author:req.userId})});if(!p)return res.sendStatus(404);
 await Promise.all([FeedReaction.deleteMany({postId:p._id}),FeedComment.deleteMany({postId:p._id})]);res.json({ok:true});
}));
app.delete('/api/feed/posts/:id/comments/:comment',auth,registeredOnly,route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.comment)||!mongoose.isValidObjectId(req.params.id))return res.sendStatus(404);
 const p=await readableFeedPost(req.userId,req.params.id);if(!p)return res.sendStatus(404);
 const u=await User.findById(req.userId).select('guest adminGoogleEmailHash').lean();
 const r=await FeedComment.deleteOne({_id:req.params.comment,postId:p._id,...(String(p.author)===req.userId||isOwnerAccount(u)?{}:{author:req.userId})});if(!r.deletedCount)return res.sendStatus(404);res.json({ok:true});
}));
app.get('/api/me/privileges',auth,registeredOnly,route(async(req,res)=>{
 const p=await StudentPrivilege.findById(req.userId).lean();feedNoStore(res);res.json({student:p?{institution:p.institution,state:studentActive(p)?'approved':p.state==='approved'?'expired':p.state,validUntil:p.validUntil||null}:null});
}));
app.post('/api/me/privileges/student',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const institution=feedText(req.body?.institution,150);if(!institution)return res.status(400).json({error:'Укажи учебное заведение'});
 const p=await StudentPrivilege.findById(req.userId).lean();if(studentActive(p))return res.status(409).json({error:'Привилегия уже подтверждена'});
 await StudentPrivilege.updateOne({_id:req.userId},{$set:{institution,state:'pending'},$unset:{validUntil:1}},{upsert:true});res.json({state:'pending'});
}));
async function publishActivity(owner,claim){
 const filter={author:owner,activityId:claim.objectId,kind:'achievement'};
 try{await FeedPost.updateOne(filter,{$setOnInsert:{...filter,audience:'public',text:'Завершил городскую активность: '+claim.title,hasPhoto:false}},{upsert:true});}catch(e){if(e.code!==11000)throw e;}
}
app.post('/api/activities/:id/claim',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.sendStatus(404);
 const o=await WorldObject.findOne({_id:req.params.id,...activityFilter()}).select('lat lon interactionRadius title').lean();if(!o)return res.sendStatus(404);
 const key=req.userId+':'+String(o._id);
 let claim=await ActivityClaim.findById(key).lean(),fresh=false;
 if(!claim){
  const fix=req.body?.fix;if(!communityVisitAllowed(fix,o)||fix.accuracy>50||communityDistance(fix.lat,fix.lon,o.lat,o.lon)>Math.max(20,Math.min(100,o.interactionRadius||25))+Math.min(25,fix.accuracy))return res.status(400).json({error:'Подойди к объекту. Для участия нужна точная GPS-позиция.'});
  try{claim=await ActivityClaim.create({_id:key,userId:req.userId,objectId:o._id,title:o.title});fresh=true;}catch(e){if(e.code!==11000)throw e;claim=await ActivityClaim.findById(key).lean();}
 }
 const user=await User.findById(req.userId).select('shareAchievements').lean();let published=false;
 if(req.body?.publish===true||(fresh&&user?.shareAchievements===true)){await publishActivity(req.userId,claim);published=true;}
 res.json({ok:true,claimed:true,published});
}));
app.get('/api/me/activities',auth,registeredOnly,route(async(req,res)=>{
 const rows=await ActivityClaim.find({userId:req.userId}).sort({createdAt:-1}).limit(100).select('objectId title createdAt').lean();
 feedNoStore(res);res.json(rows.map(x=>({id:String(x.objectId),title:x.title,createdAt:x.createdAt})));
}));

app.get('/api/communities/mine',auth,registeredOnly,route(async(req,res)=>{
 const rows=await CommunityMember.find({userId:req.userId,following:true}).sort({updatedAt:-1}).limit(300).select('placeId').lean();
 const places=await WorldObject.find({_id:{$in:rows.map(r=>r.placeId)},...communityFilter()}).select('title type mapIcon mapCategory photo lat lon').lean();
 res.set('Cache-Control','no-store').json(places);
}));

// Private profile content: account-owned favorites and currently active place circles.
app.get('/api/me/profile-content',auth,registeredOnly,route(async(req,res)=>{
 const owner=req.userId,now=new Date();
 const [user,friendCount,memberships,clips]=await Promise.all([
  User.findById(owner).select('name username avatarPhoto +favoritePlaces tourProgress tourVisits').lean(),
  Friendship.countDocuments({members:owner,status:'accepted'}),
  CommunityMember.find({userId:owner,following:true}).sort({updatedAt:-1}).limit(300).select('placeId').lean(),
  CommunityCircle.find({userId:owner,expiresAt:{$gt:now}}).sort({updatedAt:-1}).limit(100).select('placeId updatedAt viewers likes').lean()
 ]);
 if(!user)return res.status(401).json({error:'Требуется вход'});
 const favorites=(user.favoritePlaces||[]).map(String),subscriptions=memberships.map(p=>String(p.placeId));
 const ids=[...new Set([...favorites,...subscriptions,...clips.map(p=>String(p.placeId))])];
 const places=await WorldObject.find({_id:{$in:ids},...communityFilter(now)}).select('title type mapIcon mapCategory photo').lean();
 const byId=new Map(places.map(p=>[String(p._id),p]));
 const placeIds=values=>values.filter(id=>byId.has(id));
 const activeSubscriptions=placeIds(subscriptions),activeFavorites=placeIds(favorites);
 const progress=touristProgressView(user.tourProgress,user.tourVisits);
 res.set('Cache-Control','private, no-store').json({
  friends:friendCount,following:activeSubscriptions.length,visited:Object.keys(progress._visits||{}).length,
  subscriptions:activeSubscriptions,favorites:activeFavorites,places,
  circles:clips.filter(p=>String(p.placeId)===FREE_POOL_PLACE||byId.has(String(p.placeId))).map(p=>({id:String(p._id),placeId:String(p.placeId),placeTitle:byId.get(String(p.placeId))?.title||'Пулл',userId:owner,name:user.name,login:publicUsername(user),username:publicUsername(user),avatarPhoto:user.avatarPhoto||'',mine:true,updatedAt:p.updatedAt,views:(p.viewers||[]).length,likes:(p.likes||[]).length,liked:false}))
 });
}));
app.put('/api/me/favorites/:id',auth,registeredOnly,route(async(req,res)=>{
 const id=String(req.params.id),favorite=req.body?.favorite;
 if(!mongoose.isValidObjectId(id)||typeof favorite!=='boolean')return res.status(400).json({error:'Неверное место или действие'});
 if(favorite&&!await findCommunity(id))return res.status(404).json({error:'Место недоступно'});
 const oid=new mongoose.Types.ObjectId(id);
 if(favorite){
  const result=await User.updateOne({_id:req.userId,$or:[{favoritePlaces:oid},{$expr:{$lt:[{$size:{$ifNull:['$favoritePlaces',[]]}},300]}}]},{$addToSet:{favoritePlaces:oid}});
  if(!result.matchedCount)return res.status(409).json({error:'До 300 избранных мест'});
 }else await User.updateOne({_id:req.userId},{$pull:{favoritePlaces:oid}});
 res.set('Cache-Control','private, no-store').json({favorite});
}));

function communityMemberPipeline(placeId,now){
 const onlineSince=new Date(now.getTime()-60000);
 const project={_id:0,id:{$toString:'$user._id'},name:'$user.name',avatarPhoto:{$ifNull:['$user.avatarPhoto','']},online:1,here:1};
 const list=filter=>[{$match:filter},{$sort:{online:-1,here:-1,'user.name':1,'user._id':1}},{$limit:50},{$project:project}];
 const count=filter=>[{$match:filter},{$count:'n'}];
 const followerFilter={following:true},onlineFilter={following:true,online:true},hereFilter={here:true};
 return [
  {$match:{placeId,$or:[{following:true},{intent:'here',intentUntil:{$gt:now}}]}},
  {$lookup:{from:User.collection.name,let:{uid:'$userId'},pipeline:[{$match:{$expr:{$eq:['$_id','$$uid']},guest:{$ne:true}}},{$project:{name:1,avatarPhoto:1,showActivity:1,lastSeenAt:1}}],as:'user'}},
  {$unwind:'$user'},
  {$set:{online:{$and:[{$eq:['$user.showActivity',true]},{$gte:['$user.lastSeenAt',onlineSince]},{$lte:['$user.lastSeenAt',now]}]},here:{$and:[{$eq:['$intent','here']},{$gt:['$intentUntil',now]}]}}},
  {$facet:{followers:list(followerFilter),online:list(onlineFilter),here:list(hereFilter),followersCount:count(followerFilter),onlineCount:count(onlineFilter),hereCount:count(hereFilter)}}
 ];
}
async function listCommunityMembers(placeId,now){
 const [result]=await CommunityMember.aggregate(communityMemberPipeline(placeId,now));
 return {followers:result?.followersCount?.[0]?.n||0,online:result?.onlineCount?.[0]?.n||0,here:result?.hereCount?.[0]?.n||0,members:{followers:result?.followers||[],online:result?.online||[],here:result?.here||[]}};
}

const couponLimit=rateLimit({windowMs:60000,limit:10,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
app.post('/api/communities/:id/coupon',auth,registeredOnly,couponLimit,route(async(req,res)=>{
 const kind=req.body?.kind==='student'?'student':'regular',place=await findCommunity(req.params.id),percent=Number((kind==='student'?place?.studentDiscountPercent:place?.communityDiscountPercent)||0);
 if(!place||place.type!=='business'||!Number.isInteger(percent)||percent<1||percent>100)return res.status(404).json({error:'У места нет действующей скидки'});
 if(kind==='student'){if(!studentActive(await StudentPrivilege.findById(req.userId).lean()))return res.status(403).json({error:'Подтверди студенческую привилегию в профиле'});}else if(!await CommunityMember.exists({placeId:place._id,userId:req.userId,following:true}))return res.status(403).json({error:'Подпишись на место, чтобы получить скидку'});
 const token=crypto.randomBytes(24).toString('hex'),expiresAt=new Date(Date.now()+5*60000);
 await CouponTicket.create({_id:token,placeId:place._id,userId:req.userId,percent,kind,expiresAt});
 res.set('Cache-Control','private, no-store').json({token,percent,kind,expiresAt});
}));
app.get('/api/coupons/verify/:token',route(async(req,res)=>{
 res.set('Cache-Control','no-store').type('text/plain');
 if(!/^[a-f0-9]{48}$/.test(req.params.token))return res.status(404).send('Купон недействителен');
 const ticket=await CouponTicket.findOne({_id:req.params.token,expiresAt:{$gt:new Date()}}).lean();
 if(!ticket)return res.status(404).send('Купон недействителен или истёк');
 const place=await findCommunity(String(ticket.placeId));
 const student=ticket.kind==='student';if(!place||place.type!=='business'||(student?place.studentDiscountPercent:place.communityDiscountPercent)!==ticket.percent)return res.status(404).send('Купон недействителен');
 if(student?!studentActive(await StudentPrivilege.findById(ticket.userId).lean()):!await CommunityMember.exists({placeId:ticket.placeId,userId:ticket.userId,following:true}))return res.status(404).send('Купон недействителен');
 res.send('PullUp!\n'+place.title+'\nСкидка '+ticket.percent+'%\nКупон действителен. '+(student?'Студенческая привилегия подтверждена.':'Подписка подтверждена.'));
}));
app.get('/api/communities/:id',auth,route(async(req,res)=>{
 const place=await findCommunity(req.params.id);if(!place)return res.status(404).json({error:'Сообщество недоступно'});
 const now=new Date(),placeId=place._id;
 const [mine,membership,going,relations,posts]=await Promise.all([
  CommunityMember.findOne({placeId,userId:req.userId}).lean(),
  listCommunityMembers(placeId,now),
  CommunityMember.countDocuments({placeId,intent:'going',intentUntil:{$gt:now}}),
  Friendship.find({members:req.userId,status:'accepted'}).select('members').lean(),
  CommunityMember.find({placeId,status:{$ne:''},statusUntil:{$gt:now}}).sort({statusAt:-1}).limit(30).select('userId status statusUntil statusAt updatedAt').lean()
 ]);
 const friendIds=relations.map(r=>r.members.find(id=>String(id)!==req.userId)).filter(Boolean);
 const friendRows=await CommunityMember.find({placeId,userId:{$in:friendIds},following:true}).limit(30).select('userId').lean();
 const friendCount=await CommunityMember.countDocuments({placeId,userId:{$in:friendIds},following:true});
 const people=await User.find({_id:{$in:[...friendRows.map(r=>r.userId),...posts.map(r=>r.userId)]}}).select('name avatarPhoto').lean();
 const byId=new Map(people.map(p=>[String(p._id),p]));
 const person=r=>{const p=byId.get(String(r.userId));return p?{id:String(p._id),name:p.name,avatarPhoto:p.avatarPhoto||''}:null;};
 res.set('Cache-Control','no-store').json({mine:activeCommunityState(mine),...membership,going,friendCount,friends:friendRows.map(person).filter(Boolean),posts:posts.map(r=>{const p=person(r);return p?{...p,status:r.status,updatedAt:r.statusAt||r.updatedAt,mine:String(r.userId)===req.userId}:null;}).filter(Boolean)});
}));
// Unseen active clips from followed communities.
app.get('/api/notifications/circles',auth,registeredOnly,route(async(req,res)=>{
 const now=new Date(),owner=req.userId;
 const memberships=await CommunityMember.find({userId:owner,following:true}).limit(300).select('placeId').lean();
 const places=await WorldObject.find({_id:{$in:memberships.map(r=>r.placeId)},...communityFilter(now)}).select('title').lean();
 const byPlace=new Map(places.map(p=>[String(p._id),p]));
 const hidden=await hiddenCircleUsers(owner);
 const rows=await CommunityCircle.find({placeId:{$in:places.map(p=>p._id)},userId:{$ne:owner,$nin:hidden},viewers:{$ne:owner},expiresAt:{$gt:now}}).sort({updatedAt:-1}).limit(100).select('placeId userId updatedAt viewers likes').lean();
 const users=await User.find({_id:{$in:rows.map(r=>r.userId)}}).select('name username avatarPhoto').lean();
 const names=new Map(users.map(u=>[String(u._id),u]));
 res.set('Cache-Control','private, no-store').json(rows.filter(r=>names.has(String(r.userId))).map(r=>{
  const u=names.get(String(r.userId)),placeId=String(r.placeId);
  return {id:String(r._id),placeId,placeTitle:byPlace.get(placeId).title,userId:String(r.userId),name:u.name,login:publicUsername(u),username:publicUsername(u),avatarPhoto:u.avatarPhoto||'',mine:false,updatedAt:r.updatedAt,views:(r.viewers||[]).length,likes:(r.likes||[]).length,liked:(r.likes||[]).some(id=>String(id)===String(owner))};
 }));
}));
const circleUploadLimit=rateLimit({windowMs:60000,limit:10,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.userId)});
app.get('/api/communities/:id/circles',auth,route(async(req,res)=>{
 const place=await findCirclePlace(req.params.id);if(!place)return res.status(404).json({error:'Сообщество недоступно'});
 const hidden=await hiddenCircleUsers(req.userId);
 const query={placeId:place._id,userId:{$nin:hidden},expiresAt:{$gt:new Date()}};
 if(req.query.clipId!==undefined){if(typeof req.query.clipId!=='string'||!mongoose.isValidObjectId(req.query.clipId))return res.status(400).json({error:'Неверный пулл'});query._id=req.query.clipId;}
 const offset=Math.min(10000,Math.max(0,Math.floor(Number(req.query.offset)||0)));
 const rows=await CommunityCircle.find(query).sort({updatedAt:-1,_id:-1}).skip(offset).limit(31).select('userId updatedAt expiresAt viewers likes').lean();
 res.set('X-Pools-More',rows.length>30?'1':'0');rows.splice(30);
 const users=await User.find({_id:{$in:rows.map(r=>r.userId)}}).select('name username avatarPhoto').lean();
 const names=new Map(users.map(u=>[String(u._id),u]));
 res.set('Cache-Control','no-store').json(rows.filter(r=>names.has(String(r.userId))).map(r=>{const u=names.get(String(r.userId));return {id:String(r._id),userId:String(r.userId),name:u.name,login:publicUsername(u),username:publicUsername(u),avatarPhoto:u.avatarPhoto||'',mine:String(r.userId)===String(req.userId),viewed:(r.viewers||[]).some(id=>String(id)===String(req.userId)),updatedAt:r.updatedAt,views:(r.viewers||[]).length,likes:(r.likes||[]).length,liked:(r.likes||[]).some(id=>String(id)===String(req.userId))};}));
}));
app.post('/api/communities/:id/circles',auth,registeredOnly,circleUploadLimit,express.raw({type:'application/octet-stream',limit:'750kb'}),route(async(req,res)=>{
 const place=await findCirclePlace(req.params.id);if(!place)return res.status(404).json({error:'Сообщество недоступно'});
 let fix;try{fix=JSON.parse(req.get('X-Geoar-Fix')||'null');}catch{}
 const account=await User.findById(req.userId).select('guest adminGoogleEmailHash').lean();
 const owner=isOwnerAccount(account);
 if(!place.freePool&&!owner&&!communityVisitAllowed(fix,place))return res.status(400).json({error:'Записать пулл можно рядом с местом при точной GPS'});
 const mime=circleMime(req.body);if(!mime)return res.status(400).json({error:'Нужен короткий MP4 или WebM до 750 КБ'});
 // Each publication is independent; retain a bounded storage budget per account.
 if(!owner&&await CommunityCircle.countDocuments({userId:req.userId})>=100)return res.status(429).json({error:'До 100 пуллов на аккаунт. Удали старый пулл перед новой публикацией.'});
 await CommunityCircle.create({placeId:place._id,userId:req.userId,mime,media:req.body,viewers:[],likes:[],expiresAt:POOL_PERMANENT_UNTIL});
 res.set('Cache-Control','no-store').json({ok:true});
}));
app.delete('/api/communities/:id/circles',auth,registeredOnly,route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.sendStatus(404);
 const rows=await CommunityCircle.find({placeId:req.params.id,userId:req.userId}).limit(2).select('_id').lean();
 if(rows.length>1)return res.status(409).json({error:'Обнови приложение, чтобы выбрать конкретный пулл'});
 if(rows.length===1){const removed=await CommunityCircle.deleteOne({_id:rows[0]._id,userId:req.userId});if(removed.deletedCount)await CircleComment.deleteMany({circleId:rows[0]._id});}res.json({ok:true});
}));
app.delete('/api/communities/:id/circles/:clipId',auth,registeredOnly,route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id)||!mongoose.isValidObjectId(req.params.clipId))return res.sendStatus(404);
 const user=await User.findById(req.userId).select('guest adminGoogleEmailHash').lean();
 const query={_id:req.params.clipId,placeId:req.params.id,...(isOwnerAccount(user)?{}:{userId:req.userId})};
 const r=await CommunityCircle.deleteOne(query);if(!r.deletedCount)return res.status(404).json({error:'Пулл недоступен'});await CircleComment.deleteMany({circleId:req.params.clipId});
 res.json({ok:true});
}));
// A view is counted once per account after playback starts.
async function updateCircleReaction(req,res,kind){
 const place=await findCirclePlace(req.params.id),version=req.body?.version;
 if(!place||!mongoose.isValidObjectId(req.params.clipId)||typeof version!=='string'||!Number.isFinite(Date.parse(version)))return res.status(400).json({error:'Неверный пулл'});
 const q={_id:req.params.clipId,placeId:place._id,expiresAt:{$gt:new Date()},updatedAt:new Date(version)};
 const clip=await CommunityCircle.findOne(q).select('userId viewers likes').lean();
 if(!clip)return res.status(404).json({error:'Пулл уже недоступен'});
 if(String(clip.userId)!==String(req.userId)){
  const op=kind==='view'?{$addToSet:{viewers:req.userId}}:req.body.liked===true?{$addToSet:{likes:req.userId}}:{$pull:{likes:req.userId}};
  if(kind==='like'&&typeof req.body.liked!=='boolean')return res.status(400).json({error:'Неверная реакция'});
  const next=await CommunityCircle.findOneAndUpdate(q,op,{new:true,timestamps:false}).select('viewers likes').lean();
  if(!next)return res.status(404).json({error:'Пулл уже недоступен'});
  return res.set('Cache-Control','no-store').json({views:(next.viewers||[]).length,likes:(next.likes||[]).length,liked:(next.likes||[]).some(id=>String(id)===String(req.userId))});
 }
 res.set('Cache-Control','no-store').json({views:(clip.viewers||[]).length,likes:(clip.likes||[]).length,liked:false});
}
app.post('/api/communities/:id/circles/:clipId/view',auth,route(async(req,res)=>updateCircleReaction(req,res,'view')));
app.post('/api/communities/:id/circles/:clipId/like',auth,registeredOnly,route(async(req,res)=>updateCircleReaction(req,res,'like')));
async function readableCircleForComment(req){
 const place=await findCirclePlace(req.params.id);
 if(!place||!mongoose.isValidObjectId(req.params.clipId))return null;
 const ctx=await feedContext(req.userId);if(!ctx.user)return null;
 const clip=await CommunityCircle.findOne({_id:req.params.clipId,placeId:place._id,expiresAt:{$gt:new Date()},userId:{$nin:ctx.hidden}}).select('userId').lean();
 return clip?{clip,ctx}:null;
}
app.get('/api/communities/:id/circles/:clipId/comments',auth,feedReadLimit,route(async(req,res)=>{
 const found=await readableCircleForComment(req);if(!found)return res.sendStatus(404);
 const rows=await CircleComment.find({circleId:found.clip._id,author:{$nin:found.ctx.hidden}}).sort({createdAt:-1}).limit(50).lean();
 const users=await User.find({_id:{$in:rows.map(r=>r.author)}}).select('name username avatarPhoto').lean(),by=new Map(users.map(u=>[String(u._id),u]));
 feedNoStore(res);res.json(rows.reverse().filter(r=>by.has(String(r.author))).map(r=>({id:String(r._id),author:feedAuthor(by.get(String(r.author))),text:r.text,createdAt:r.createdAt,mine:String(r.author)===String(req.userId),canDelete:String(r.author)===String(req.userId)||String(found.clip.userId)===String(req.userId)})));
}));
app.post('/api/communities/:id/circles/:clipId/comments',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const found=await readableCircleForComment(req),text=feedText(req.body?.text,1000);if(!found)return res.sendStatus(404);if(!text)return res.status(400).json({error:'Напиши комментарий'});
 await CircleComment.create({circleId:found.clip._id,author:req.userId,text});feedNoStore(res);res.status(201).json({ok:true});
}));
app.delete('/api/communities/:id/circles/:clipId/comments/:comment',auth,registeredOnly,feedWriteLimit,route(async(req,res)=>{
 const found=await readableCircleForComment(req);if(!found||!mongoose.isValidObjectId(req.params.comment))return res.sendStatus(404);
 const u=await User.findById(req.userId).select('guest adminGoogleEmailHash').lean();
 const r=await CircleComment.deleteOne({_id:req.params.comment,circleId:found.clip._id,...(String(found.clip.userId)===String(req.userId)||isOwnerAccount(u)?{}:{author:req.userId})});if(!r.deletedCount)return res.sendStatus(404);res.json({ok:true});
}));
app.get('/api/communities/:id/circles/:clipId',auth,route(async(req,res)=>{
 const place=await findCirclePlace(req.params.id);
 if(!place||!mongoose.isValidObjectId(req.params.clipId))return res.sendStatus(404);
 const query={_id:req.params.clipId,placeId:place._id,expiresAt:{$gt:new Date()}};if(req.query.t!==undefined){if(typeof req.query.t!=='string'||!Number.isFinite(Date.parse(req.query.t)))return res.sendStatus(404);query.updatedAt=new Date(req.query.t);}
 const clip=await CommunityCircle.findOne(query).select('mime +media').lean();
 if(!clip)return res.sendStatus(404);
 const raw=clip.media,buf=Buffer.isBuffer(raw)?raw:Buffer.from(typeof raw.value==='function'?raw.value():raw.buffer||raw);
 res.set({'Content-Type':clip.mime,'Cache-Control':'private, no-store','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'});
 const range=circleRange(req.get('Range'),buf.length);
 if(range===false){res.set('Content-Range','bytes */'+buf.length);return res.sendStatus(416);}
 if(range){const {start,end}=range;res.status(206).set({'Content-Range':'bytes '+start+'-'+end+'/'+buf.length,'Content-Length':String(end-start+1)});return res.end(buf.subarray(start,end+1));}
 res.set('Content-Length',String(buf.length));res.end(buf);
}));
app.patch('/api/communities/:id',auth,registeredOnly,route(async(req,res)=>{
 const place=await findCommunity(req.params.id);if(!place)return res.status(404).json({error:'Сообщество недоступно'});
 const b=req.body||{},update={},now=Date.now();
 if(typeof b.following==='boolean')update.following=b.following;
 if(b.intent!==undefined){
  if(!['none','here','going'].includes(b.intent))return res.status(400).json({error:'Неверная отметка'});
  if(b.intent==='here'&&!communityVisitAllowed(b.fix,place,now))return res.status(400).json({error:'Для отметки нужно находиться рядом с местом и получить точную GPS'});
  update.intent=b.intent;update.intentUntil=b.intent==='none'?null:new Date(now+(b.intent==='here'?2:24)*3600000);
 }
 if(b.status!==undefined){
  if(typeof b.status!=='string'||b.status.trim().length>50)return res.status(400).json({error:'Статус — максимум 50 символов'});
  update.status=b.status.trim().replace(/[\r\n\t]+/g,' ');update.statusUntil=update.status?new Date(now+24*3600000):null;update.statusAt=update.status?new Date(now):null;
 }
 if(!Object.keys(update).length)return res.status(400).json({error:'Нет изменений'});
 const filter={placeId:place._id,userId:req.userId};
 const row=await CommunityMember.findOneAndUpdate(filter,{$set:update},{upsert:true,new:true,runValidators:true,setDefaultsOnInsert:true});
 if(update.following===true){const n=await CommunityMember.countDocuments({placeId:place._id,following:true});if(n>=10)await WorldObject.updateOne({_id:place._id},{$max:{socialPeakFollowers:n}},{timestamps:false});}
 publicActivityExpires=0;
 res.set('Cache-Control','no-store').json(activeCommunityState(row));
}));
// Separate admin credential; never expose or reuse the JWT signing secret.
const adminKey=process.env.GEOAR_ADMIN_KEY||crypto.createHmac('sha256',SECRET).update('geoar-admin-v1').digest('hex');
const adminLimit=rateLimit({windowMs:60000,limit:40,standardHeaders:true,legacyHeaders:false});
async function adminAuth(req,res,next){
 try{
  const supplied=req.get('X-Geoar-Admin')||'';
  const hash=v=>crypto.createHash('sha256').update(v).digest();
  if(!isTrustedWrite(req))return res.status(403).json({error:'Недопустимый источник запроса'});
  if(supplied&&crypto.timingSafeEqual(hash(supplied),hash(adminKey))){res.set('Cache-Control','no-store');return next();}
  // No client-provided email, role or bearer JWT is accepted as admin proof.
  const secret=sessionSecret(req);
  if(!supplied&&secret&&adminOwnerEmail){
   const session=await LoginSession.findOne({_id:sessionHash(secret),expiresAt:{$gt:new Date()}}).lean();
   const user=session&&await User.findById(session.userId).select('guest adminGoogleEmailHash').lean();
   if(isOwnerAccount(user)){res.set('Cache-Control','no-store');return next();}
  }
  return res.status(401).json({error:'Требуется вход администратора'});
 }catch(e){next(e);}
}
app.use('/api/admin',adminLimit,adminAuth);

app.get('/api/admin/events/pending',route(async(req,res)=>{
 const rows=await WorldObject.find({type:'event',eventReview:'pending',activeTo:{$gt:new Date()}}).select('title description eventStart activeTo eventOrganizerType eventOrganizerName venueAddress lat lon').sort({createdAt:1}).limit(100).lean();res.json(rows);
}));
app.put('/api/admin/events/:id/review',route(async(req,res)=>{
 const state=req.body?.state;if(!mongoose.isValidObjectId(req.params.id)||!['approved','rejected'].includes(state))return res.status(400).json({error:'Неверное решение'});
 const row=await WorldObject.findOneAndUpdate({_id:req.params.id,type:'event',eventReview:'pending',activeTo:{$gt:new Date()}},{$set:{eventReview:state,enabled:state==='approved'}},{new:true});if(!row)return res.status(404).json({error:'Мероприятие уже обработано или завершилось'});notifyMap();res.json({ok:true});
}));
app.get('/api/admin/organizer-users',route(async(req,res)=>{
 const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,80):'';if(q.length<2)return res.json([]);
 const escapeRx=s=>Array.from(s,ch=>'.*+?^$()[]{}|'.includes(ch)||ch.charCodeAt(0)===92?String.fromCharCode(92)+ch:ch).join('');
 const term=q.replace(/^@/,'');if(!term)return res.json([]);
 const rx=new RegExp(escapeRx(term),'i'),or=[{name:rx},{username:rx}];if(/^[a-f0-9]{24}$/i.test(term))or.unshift({_id:term});
 const rows=await User.find({guest:{$ne:true},$or:or}).select('name username organizerRole organizationName adminGoogleEmailHash').sort({username:1,_id:1}).limit(30).lean();
 res.json(rows.map(u=>({id:String(u._id),name:u.name,username:publicUsername(u),role:isOwnerAccount(u)?'admin':u.organizerRole==='organization'?'organization':'user',organizationName:u.organizationName||''})));
}));
app.put('/api/admin/organizer-role',route(async(req,res)=>{
 const id=typeof req.body?.userId==='string'?req.body.userId.trim():'',role=req.body?.role,name=feedText(req.body?.organizationName??'',100);
 if(!/^[a-f0-9]{24}$/i.test(id)||!['user','organization'].includes(role)||name===null||role==='organization'&&!name)return res.status(400).json({error:'Выбери пользователя, роль и название организации'});
 const user=await User.findOne({_id:id,guest:{$ne:true}});if(!user)return res.status(404).json({error:'Пользователь не найден'});if(isOwnerAccount(user))return res.status(400).json({error:'Роль владельца задаётся конфигурацией сервера'});
 user.organizerRole=role;user.organizationName=role==='organization'?name:'';await user.save();res.json({id:String(user._id),name:user.name,username:publicUsername(user),role,organizationName:user.organizationName});
}));


app.get('/api/admin/student-privileges',route(async(req,res)=>{
 const rows=await StudentPrivilege.find({state:'pending'}).sort({updatedAt:1}).limit(100).lean(),users=await User.find({_id:{$in:rows.map(p=>p._id)}}).select('name username').lean(),by=new Map(users.map(u=>[String(u._id),u]));
 res.json(rows.filter(p=>by.has(String(p._id))).map(p=>({id:String(p._id),name:by.get(String(p._id)).name,username:publicUsername(by.get(String(p._id))),institution:p.institution,requestedAt:p.updatedAt})));
}));
app.put('/api/admin/student-privileges/:id',route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id)||!['approved','rejected','revoked'].includes(req.body?.state))return res.status(400).json({error:'Неверное решение'});
 const state=req.body.state,until=new Date(req.body.validUntil||0);
 if(state==='approved'&&(!Number.isFinite(+until)||+until<=Date.now()||+until>Date.now()+366*86400000))return res.status(400).json({error:'Укажи срок подтверждения не более года'});
 const p=await StudentPrivilege.findOneAndUpdate({_id:req.params.id},state==='approved'?{$set:{state,validUntil:until}}:{$set:{state:'rejected'},$unset:{validUntil:1}},{new:true});if(!p)return res.sendStatus(404);res.json({ok:true});
}));


/* PullUp! first-party product analytics. No coordinates, raw referrers, IPs, names or account IDs in telemetry. */
const analyticsEvents=['open','foreground','map_ready','map_error','map_filter','map_impression','ar_impression','place_open','community_open','route_catalog','route_select','route_start','route_hide','tour_visit','route_complete','ar_open','ar_ready','ar_error','gps_ready','gps_error','register','login','follow','unfollow','checkin','going','circle_post','circle_view','friend_request','friend_accept','invite','onboard_open','onboard_complete','onboard_skip','install','website_click'];
const analyticsEventSet=new Set(analyticsEvents);
const analyticsSchema=new mongoose.Schema({
 _id:String,visitor:String,session:String,event:String,at:Date,expiresAt:Date,source:String,medium:String,campaign:String,platform:String,display:String,object:String,value:String,seconds:Number,position:Number
},{versionKey:false});
analyticsSchema.index({at:1});analyticsSchema.index({visitor:1,at:1});analyticsSchema.index({expiresAt:1},{expireAfterSeconds:0});
const AnalyticsEvent=mongoose.model('AnalyticsEvent',analyticsSchema,'analytics_events');
const analyticsVisitorSchema=new mongoose.Schema({_id:String,firstSeen:Date,lastSeen:Date,source:String,medium:String,campaign:String,expiresAt:Date},{versionKey:false});
analyticsVisitorSchema.index({firstSeen:1});analyticsVisitorSchema.index({expiresAt:1},{expireAfterSeconds:0});
const AnalyticsVisitor=mongoose.model('AnalyticsVisitor',analyticsVisitorSchema,'analytics_visitors');
const analyticsLimit=rateLimit({windowMs:60000,limit:80,standardHeaders:true,legacyHeaders:false});
const analyticsHash=v=>crypto.createHmac('sha256',SECRET).update('analytics-v1:'+v).digest('hex');
const analyticsToken=(v,fallback='')=>typeof v==='string'&&/^[a-zA-Zа-яА-ЯёЁ0-9._-]{1,60}$/.test(v)&&!/[0-9]{7,}/.test(v)?v.toLowerCase():fallback;
const analyticsId=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
app.post('/api/analytics/events',analyticsLimit,route(async(req,res)=>{
 if(!isTrustedWrite(req))return res.sendStatus(403);
 const b=req.body||{};
 if(!analyticsId(b.visitor)||!analyticsId(b.session)||!Array.isArray(b.events)||b.events.length<1||b.events.length>20)return res.sendStatus(400);
 const visitor=analyticsHash(b.visitor),session=analyticsHash(b.visitor+':'+b.session),at=new Date(),expiresAt=new Date(+at+400*86400000);
 const source=analyticsToken(b.source,'direct'),medium=analyticsToken(b.medium,'none'),campaign=analyticsToken(b.campaign);
 const platform=['ios','android','windows','mac','other'].includes(b.platform)?b.platform:'other';
 const display=['pwa','browser','embedded'].includes(b.display)?b.display:'browser';
 const rows=[];
 for(const [position,e] of b.events.entries()){
  if(!e||!analyticsId(e.id)||!analyticsEventSet.has(e.event))continue;
  const object=typeof e.object==='string'&&(/^[a-f0-9]{24}$/.test(e.object)||Object.prototype.hasOwnProperty.call(TOURIST_ROUTE_IDS,e.object))?e.object:'';
  const value=analyticsToken(e.value);
  const seconds=e.event==='foreground'&&Number.isFinite(e.seconds)?Math.max(0,Math.min(30,Math.floor(e.seconds))):0;
  rows.push({_id:analyticsHash(b.visitor+':'+e.id),visitor,session,event:e.event,at,expiresAt,source,medium,campaign,platform,display,object,value,seconds,position});
 }
 if(!rows.length)return res.sendStatus(400);
 await AnalyticsVisitor.updateOne({_id:visitor},{$setOnInsert:{firstSeen:at,source,medium,campaign},$max:{lastSeen:at,expiresAt}},{upsert:true});
 await AnalyticsEvent.bulkWrite(rows.map(row=>({updateOne:{filter:{_id:row._id},update:{$setOnInsert:row},upsert:true}})),{ordered:false});
 res.status(204).end();
}));
const analyticsDay=t=>new Date(+new Date(t)+3*3600000).toISOString().slice(0,10);
const analyticsStart=(today,days)=>new Date(+new Date(today+'T00:00:00+03:00')-days*86400000);
const analyticsPercent=(a,b)=>b?Math.round(a/b*1000)/10:null;
const analyticsInc=(m,k,n=1)=>m.set(k,(m.get(k)||0)+n);
const analyticsRank=(m,limit=30)=>[...m].map(([key,count])=>({key,count})).sort((a,b)=>b.count-a.count).slice(0,limit);
function analyticsBucket(){return {visitors:new Set(),sessions:new Map(),events:new Map(),people:new Map(),daily:new Map(),objects:new Map(),routes:new Map(),values:new Map(),hours:new Map(),seconds:0};}
function analyticsAdd(b,e){
 b.visitors.add(e.visitor);analyticsInc(b.events,e.event);b.seconds+=e.seconds||0;
 if(e.value)analyticsInc(b.values,e.event+'|'+e.value);const hour=(new Date(e.at).getUTCHours()+3)%24;if(!b.hours.has(hour))b.hours.set(hour,new Set());b.hours.get(hour).add(e.visitor);
 if(!b.people.has(e.event))b.people.set(e.event,new Set());b.people.get(e.event).add(e.visitor);
 const day=analyticsDay(e.at);
 if(!b.daily.has(day))b.daily.set(day,{users:new Set(),sessions:new Set(),events:0,seconds:0});
 const d=b.daily.get(day);d.users.add(e.visitor);d.sessions.add(e.session);d.events++;d.seconds+=e.seconds||0;
 if(!b.sessions.has(e.session))b.sessions.set(e.session,{visitor:e.visitor,source:e.source,medium:e.medium,campaign:e.campaign,platform:e.platform,display:e.display,events:new Set(),steps:[],seconds:0});
 const session=b.sessions.get(e.session);session.events.add(e.event);session.seconds+=e.seconds||0;if(e.event!=='foreground'&&session.steps[session.steps.length-1]!==e.event)session.steps.push(e.event);
 if(e.object){
  const map=Object.prototype.hasOwnProperty.call(TOURIST_ROUTE_IDS,e.object)?b.routes:b.objects;
  if(!map.has(e.object))map.set(e.object,{counts:new Map(),visitors:new Set()});
  const o=map.get(e.object);analyticsInc(o.counts,e.event);o.visitors.add(e.visitor);
 }
}
function analyticsSummary(b){
 const acquisition=new Map(),devices=new Map(),displays=new Map();let engaged=0;
 const funnelDefs=[{id:'map',steps:[['map_ready'],['map_impression'],['place_open','community_open'],['follow','checkin','website_click']]},{id:'ar',steps:[['ar_open'],['ar_ready'],['ar_impression']]},{id:'route',steps:[['route_select'],['route_start'],['tour_visit'],['route_complete']]},{id:'onboarding',steps:[['onboard_open'],['onboard_complete']]}];const funnels=funnelDefs.map(f=>({id:f.id,counts:f.steps.map(()=>0)}));
 const activation=['place_open','community_open','route_select','ar_ready','tour_visit','checkin','follow'];
 for(const x of b.sessions.values()){
  const key=[x.source,x.medium,x.campaign].join('|');
  if(!acquisition.has(key))acquisition.set(key,{source:x.source,medium:x.medium,campaign:x.campaign,sessions:0,visitors:new Set(),engaged:0,registered:new Set()});
  const a=acquisition.get(key);a.sessions++;a.visitors.add(x.visitor);
  analyticsInc(devices,x.platform);analyticsInc(displays,x.display);
  if(x.seconds>=30||activation.some(v=>x.events.has(v))){engaged++;a.engaged++;}
  if(x.events.has('register'))a.registered.add(x.visitor);
  for(const [i,f] of funnelDefs.entries()){let stage=0;for(const event of x.steps){if(f.steps[stage]?.includes(event)){funnels[i].counts[stage]++;stage++;if(stage===f.steps.length)break;}}}
 }
 const unique=Object.fromEntries([...b.people].map(([k,v])=>[k,v.size]));
 const activated=new Set();for(const key of activation)for(const id of b.people.get(key)||[])activated.add(id);
 return {visitors:b.visitors.size,sessions:b.sessions.size,engaged,activation:activated.size,seconds:b.seconds,averageSeconds:b.sessions.size?Math.round(b.seconds/b.sessions.size):null,engagementRate:analyticsPercent(engaged,b.sessions.size),activationRate:analyticsPercent(activated.size,b.visitors.size),events:Object.fromEntries(b.events),unique,
  channels:[...acquisition.values()].map(x=>({...x,visitors:x.visitors.size,registered:x.registered.size})).sort((a,b)=>b.sessions-a.sessions).slice(0,100),
  devices:analyticsRank(devices),displays:analyticsRank(displays),funnels,breakdowns:analyticsRank(b.values,100),hours:Array.from({length:24},(_,hour)=>({hour,visitors:b.hours.get(hour)?.size||0}))};
}
function analyticsObjectRows(map){return [...map].map(([id,o])=>({id,visitors:o.visitors.size,events:Object.fromEntries(o.counts)})).sort((a,b)=>b.visitors-a.visitors);}
app.get('/api/admin/analytics',route(async(req,res)=>{
 const days=[7,30,90].includes(Number(req.query.days))?Number(req.query.days):30,now=new Date(),today=analyticsDay(now),start=analyticsStart(today,days-1),previousStart=analyticsStart(today,2*days-1),scanStart=analyticsStart(today,Math.max(2*days-1,days+30,29)),current=analyticsBucket(),previous=analyticsBucket(),activity=new Map();
 const cursor=AnalyticsEvent.find({at:{$gte:scanStart,$lte:now}}).select('-_id -expiresAt').sort({at:1,position:1}).lean().cursor();
 for await(const e of cursor){
  const day=analyticsDay(e.at);if(!activity.has(day))activity.set(day,new Set());activity.get(day).add(e.visitor);
  if(+e.at>=+start)analyticsAdd(current,e);else if(+e.at>=+previousStart)analyticsAdd(previous,e);
 }
 const activeWindow=n=>{const users=new Set(),from=analyticsDay(analyticsStart(today,n-1));for(const [d,ids] of activity)if(d>=from)for(const id of ids)users.add(id);return users.size;};
 const firstDaily=new Map(),firstSources=new Map(),cohorts={1:{eligible:0,returned:0},7:{eligible:0,returned:0},30:{eligible:0,returned:0}};let newVisitors=0,previousNew=0;
 const vc=AnalyticsVisitor.find({firstSeen:{$gte:scanStart,$lte:now}}).select('firstSeen source medium campaign').lean().cursor();
 for await(const v of vc){
  const day=analyticsDay(v.firstSeen);
  if(+v.firstSeen>=+start&&current.visitors.has(v._id)){
   newVisitors++;analyticsInc(firstDaily,day);analyticsInc(firstSources,[v.source,v.medium,v.campaign].join('|'));
  }else if(+v.firstSeen>=+previousStart&&+v.firstSeen<+start&&previous.visitors.has(v._id))previousNew++;
  if(!activity.get(day)?.has(v._id))continue;
  for(const n of [1,7,30]){
   const firstDay=analyticsDay(analyticsStart(today,n+days)),target=analyticsDay(new Date(+new Date(day+'T00:00:00+03:00')+n*86400000));
   if(day<firstDay||target>=today)continue;
   cohorts[n].eligible++;if(activity.get(target)?.has(v._id))cohorts[n].returned++;
  }
 }
 const daily=[];for(let i=days-1;i>=0;i--){const day=analyticsDay(analyticsStart(today,i)),d=current.daily.get(day);daily.push({day,visitors:d?.users.size||0,sessions:d?.sessions.size||0,newVisitors:firstDaily.get(day)||0,events:d?.events||0,seconds:d?.seconds||0});}
 const since=await AnalyticsEvent.findOne().sort({at:1}).select('at').lean();
 const [registered,guests,online,friends,places,members,circles]=await Promise.all([
  User.countDocuments({guest:{$ne:true}}),User.countDocuments({guest:true}),User.countDocuments({lastSeenAt:{$gte:new Date(+now-5*60000)}}),Friendship.countDocuments({status:'accepted'}),
  WorldObject.find({enabled:true,demo:{$ne:true},$and:[{$or:[{activeFrom:null},{activeFrom:{$lte:now}}]},{$or:[{activeTo:null},{activeTo:{$gte:now}}]}]}).select('title type mapCategory').lean(),
  CommunityMember.aggregate([{$group:{_id:'$placeId',followers:{$sum:{$cond:['$following',1,0]}},here:{$sum:{$cond:[{$and:[{$eq:['$intent','here']},{$gt:['$intentUntil',now]}]},1,0]}},going:{$sum:{$cond:[{$and:[{$eq:['$intent','going']},{$gt:['$intentUntil',now]}]},1,0]}}}}]),
  CommunityCircle.countDocuments({expiresAt:{$gt:now}})
 ]);
 const placeMap=new Map(places.map(x=>[String(x._id),x])),memberMap=new Map(members.map(x=>[String(x._id),x])),verified=new Map(),tourRoutes=Object.fromEntries(Object.keys(TOURIST_ROUTE_IDS).map(id=>[id,{id,started:0,completed:0,startedPeriod:0,completedPeriod:0,walk:0,car:0}]));
 let visitCount=0,visitorsWithVisits=0;
 const uc=User.find({$or:[{tourVisits:{$exists:true}},{tourProgress:{$exists:true}}]}).select('tourVisits tourProgress').lean().cursor();
 for await(const u of uc){
  const p=touristProgressView(u.tourProgress,u.tourVisits);let had=false;
  for(const [id,date] of Object.entries(p._visits)){if(+new Date(date)>=+start&&+new Date(date)<=+now){analyticsInc(verified,id);visitCount++;had=true;}}
  if(had)visitorsWithVisits++;
  for(const [id,row] of Object.entries(tourRoutes)){const v=p[id];if(!v)continue;if(v.startedAt){row.started++;if(+new Date(v.startedAt)>=+start&&+new Date(v.startedAt)<=+now)row.startedPeriod++;row[v.mode==='car'?'car':'walk']++;}if(v.completedAt){row.completed++;if(+new Date(v.completedAt)>=+start&&+new Date(v.completedAt)<=+now)row.completedPeriod++;}}
 }
 const allObjects=analyticsObjectRows(current.objects),objectMetrics=new Map(allObjects.map(x=>[x.id,x]));
 const objects=places.map(p=>{const id=String(p._id),o=objectMetrics.get(id),m=memberMap.get(id);return {id,title:p.title,type:p.type,category:p.mapCategory||'',visitors:o?.visitors||0,events:o?.events||{},followers:m?.followers||0,here:m?.here||0,going:m?.going||0,verifiedVisits:verified.get(id)||0};}).sort((a,b)=>b.visitors-a.visitors||b.verifiedVisits-a.verifiedVisits||b.followers-a.followers);
 const routeEvents=new Map(analyticsObjectRows(current.routes).map(x=>[x.id,x]));
 const routes=Object.values(tourRoutes).map(x=>({...x,events:routeEvents.get(x.id)?.events||{},visitors:routeEvents.get(x.id)?.visitors||0}));
 const summary=analyticsSummary(current),prior=analyticsSummary(previous);
 res.json({days,start,today,now,trackingSince:since?.at||null,summary:{...summary,newVisitors,returningVisitors:summary.visitors-newVisitors,dau:activeWindow(1),wau:activeWindow(7),mau:activeWindow(30)},previous:{...prior,newVisitors:previousNew},daily,retention:Object.entries(cohorts).map(([day,x])=>({day:Number(day),...x,rate:analyticsPercent(x.returned,x.eligible)})),firstSources:analyticsRank(firstSources,100),objects,routes,snapshot:{registered,guests,online,friends,circles,places:places.length,businesses:places.filter(p=>p.type==='business').length,landmarks:places.filter(p=>['history','tourism'].includes(p.type)).length,followers:objects.reduce((n,x)=>n+x.followers,0),verifiedVisits:visitCount,verifiedVisitors:visitorsWithVisits}});
}));

const assetDir=path.join(__dirname,'world-assets');
function assetType(buf){
 if(buf.length>=24&&buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&buf.toString('ascii',12,16)==='IHDR'){
 const w=buf.readUInt32BE(16),h=buf.readUInt32BE(20);if(w>0&&h>0&&w<=4096&&h<=4096)return 'png';
 }
 if(buf.length>=4&&buf[0]===255&&buf[1]===216&&buf[2]===255&&buf[buf.length-2]===255&&buf[buf.length-1]===217)return 'jpg';
 if(buf.length>=16&&buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP'&&buf.readUInt32LE(4)+8===buf.length)return 'webp';
 if(buf.length>=20&&buf.toString('ascii',0,4)==='glTF'&&buf.readUInt32LE(4)===2&&buf.readUInt32LE(8)===buf.length)return 'glb';
 return null;
}
app.post('/api/admin/assets',express.raw({type:'application/octet-stream',limit:'1500kb'}),route(async(req,res)=>{
 if(!Buffer.isBuffer(req.body))return res.status(400).json({error:'Нужен файл'});
 const ext=assetType(req.body);
 if(!ext)return res.status(400).json({error:'Допустимы PNG, JPEG, WebP и GLB 2.0'});
 const name=crypto.createHash('sha256').update(req.body).digest('hex')+'.'+ext;
 await fs.mkdir(assetDir,{recursive:true,mode:0o750});
 // Content-addressed files; no user-controlled filesystem paths.
 await fs.writeFile(path.join(assetDir,name),req.body,{flag:'wx',mode:0o640}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 res.status(201).json({url:'/api/assets/'+name,format:ext});
}));
app.get('/api/assets/:name',(req,res,next)=>{
 const name=req.params.name;
 if(!/^[a-f0-9]{64}\.(png|jpg|webp|glb)$/.test(name))return res.sendStatus(404);
 const ext=name.split('.').pop();
 res.set('Content-Type',({png:'image/png',jpg:'image/jpeg',webp:'image/webp',glb:'model/gltf-binary'})[ext]);
 res.set('Cache-Control','public, max-age=86400, immutable');
 res.set('X-Content-Type-Options','nosniff');
 res.sendFile(name,{root:assetDir,dotfiles:'deny'},err=>{if(err&&!res.headersSent)res.sendStatus(err.status===404?404:500);});
});
function defaultMapRank(type,demo=false){
 if(demo)return {priority:20,minZoom:15};
 return ({history:{priority:55,minZoom:14},tourism:{priority:60,minZoom:14},business:{priority:40,minZoom:12},bonus:{priority:55,minZoom:14.5},event:{priority:65,minZoom:14},ai_character:{priority:50,minZoom:14.5}})[type]||{priority:40,minZoom:15};
}
function validateSocialEventUntil(value){if(value===null||value==='')return null;const t=typeof value==='string'?Date.parse(value):NaN;if(!Number.isFinite(t)||t>Date.now()+30*86400000)throw Object.assign(Error('Событие: укажи дату не позднее 30 дней от текущей'),{status:400});return new Date(t);}
function validateWorld(body){
 const fail=msg=>{throw Object.assign(Error(msg),{status:400});};
 if(!body||typeof body!=='object'||Array.isArray(body))fail('Неверные данные');
 const str=(v,max,label,required=false)=>{if(v===undefined&&!required)return '';if(typeof v!=='string'||v.length>max||required&&!v.trim())fail('Проверь поле: '+label);return v.trim();};
 const num=(v,min,max,label)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail('Проверь поле: '+label);return v;};
 const en=(v,values,label)=>{if(!values.includes(v))fail('Проверь поле: '+label);return v;};
 const type=en(body.type,['bonus','tourism','history','business','ai_character','event'],'категория');
 const sourceUrl=str(body.sourceUrl,500,'источник');if(sourceUrl&&!/^https:\/\//i.test(sourceUrl))fail('Источник должен начинаться с https://');
 const assetUrl=str(body.ar?.assetUrl,200,'файл');
 if(assetUrl&&!/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp|glb)$/.test(assetUrl))fail('Загрузи файл через редактор');
 const photoUrl=body.photoUrl===undefined?undefined:str(body.photoUrl,200,'фото');
 if(photoUrl&&!/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(photoUrl))fail('Загрузи фотографию через редактор');
 const mode=en(body.ar?.mode,['bubble','hologram','model3d','image','character'],'AR');
 if(assetUrl&&(mode==='model3d')!==assetUrl.endsWith('.glb'))fail('Формат файла не соответствует AR-режиму');
 const rewardType=en(body.reward?.type,['none','points','coupon','collectible'],'награда');
 const amount=num(body.reward?.amount,0,1000000,'баллы');if(!Number.isInteger(amount))fail('Награда должна быть целым числом');
 if(typeof body.enabled!=='boolean'||typeof body.demo!=='boolean')fail('Проверь видимость');
 const osmLink={};
 if(body.osmRef!==undefined){const ref=str(body.osmRef,60,'OSM ID');if(ref&&!/^(node|way|relation)\/[0-9]+$/.test(ref))fail('Неверный OSM ID');osmLink.osmRef=ref;}
 const rank={};
 if(body.priority!==undefined){rank.priority=num(body.priority,1,100,'приоритет');if(!Number.isInteger(rank.priority))fail('Приоритет должен быть целым числом');}
 if(body.minZoom!==undefined)rank.minZoom=num(body.minZoom,3,20,'минимальный масштаб');
 const venue={};
 for(const [key,max] of [['venueAddress',200],['venueHours',300],['venueHoursSource',500],['venueVerifiedAt',10],['venueStatus',200],['venuePhone',80]])if(body[key]!==undefined)venue[key]=str(body[key],max,key);
 if(venue.venueHoursSource&&!/^https:\/\//.test(venue.venueHoursSource))fail('Источник графика должен начинаться с https://');
 const navigation=body.navigationPoint===undefined?{}:body.navigationPoint===null?{navigationPoint:null}:{navigationPoint:{lat:num(body.navigationPoint?.lat,-85,85,'широта подхода'),lon:num(body.navigationPoint?.lon,-180,180,'долгота подхода')}};
 return {...osmLink,...rank,...navigation,...venue,...(body.activityEnabled===undefined?{}:{activityEnabled:body.activityEnabled===true}),...(body.studentDiscountPercent===undefined?{}:{studentDiscountPercent:(()=>{const p=num(body.studentDiscountPercent,0,100,'студенческая скидка');if(!Number.isInteger(p))fail('Скидка должна быть целым процентом');return type==='business'?p:0;})()}),...(body.communityDiscountPercent===undefined?{}:{communityDiscountPercent:(()=>{const p=num(body.communityDiscountPercent,0,100,'скидка PullUp!');if(!Number.isInteger(p))fail('Скидка должна быть целым процентом');return type==='business'?p:0;})()}),...(photoUrl===undefined?{}:{photo:{url:photoUrl,thumbUrl:photoUrl,creditUrl:''}}),type,title:str(body.title,100,'название',true),description:str(body.description,3000,'описание'),sourceUrl,
 lat:num(body.lat,-85,85,'широта'),lon:num(body.lon,-180,180,'долгота'),height:num(body.height,-20,100,'высота'),arHeightStandardized:true,
 visibilityRadius:num(body.visibilityRadius,10,1000,'радиус видимости'),interactionRadius:num(body.interactionRadius,1,1000,'радиус действия'),
 ...(body.socialEventUntil===undefined?{}:{socialEventUntil:validateSocialEventUntil(body.socialEventUntil)}),mapIcon:str(body.mapIcon,16,'иконка'),...(body.mapCategory===undefined?{}:{mapCategory:en(body.mapCategory,["","restaurant","bar","coffee","bakery","confectionery","fastfood","shop","clothes","souvenir","beauty","hair","nails","spa","pharmacy","medical","fitness","event","culture","nightclub","hotel","bonus","park","transport","history","other"],'иконка на карте')}),ar:{mode,assetUrl,scale:num(body.ar?.scale,.1,10,'масштаб')},
 reward:{type:rewardType,amount:rewardType==='none'?0:amount},enabled:body.enabled,demo:body.demo};
}
app.get('/api/admin/objects',route(async(req,res)=>{
 res.json(await WorldObject.find({}).sort({title:1}).limit(1000).lean());
}));
app.post('/api/admin/objects',route(async(req,res)=>{
 const data=validateWorld(req.body);
 if(data.ar.assetUrl)await fs.access(path.join(assetDir,path.basename(data.ar.assetUrl))).catch(()=>{throw Object.assign(Error('Файл не найден'),{status:400});});
 if(data.photo?.url)await fs.access(path.join(assetDir,path.basename(data.photo.url))).catch(()=>{throw Object.assign(Error('Фото не найдено'),{status:400});});
 if(data.osmRef&&await WorldObject.exists({osmRef:data.osmRef}))return res.status(409).json({error:'Место уже активировано в PullUp!'});
 const item=await WorldObject.create({...defaultMapRank(data.type,data.demo),...data,...(data.type==='event'?{eventOrganizerType:'platform',eventOrganizerName:'PullUp!',eventReview:'approved',activeTo:data.socialEventUntil||null}:{})});notifyMap();res.status(201).json(item);
}));
app.put('/api/admin/objects/:id',route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({error:'Неверный ID'});
 const data=validateWorld(req.body);
 if(data.ar.assetUrl)await fs.access(path.join(assetDir,path.basename(data.ar.assetUrl))).catch(()=>{throw Object.assign(Error('Файл не найден'),{status:400});});
 if(data.photo?.url)await fs.access(path.join(assetDir,path.basename(data.photo.url))).catch(()=>{throw Object.assign(Error('Фото не найдено'),{status:400});});
 const existing=await WorldObject.findById(req.params.id).select('type eventReview eventOrganizerType activeTo').lean();if(!existing)return res.status(404).json({error:'Объект не найден'});if(existing.eventReview==='pending'||existing.eventReview==='rejected'||existing.eventReview==='cancelled')data.enabled=false;if(data.type==='event'&&data.socialEventUntil!==undefined)data.activeTo=data.socialEventUntil||null;
 const item=await WorldObject.findByIdAndUpdate(req.params.id,{$set:data},{new:true,runValidators:true});
 if(!item)return res.status(404).json({error:'Объект не найден'});
 notifyMap();res.json(item);
}));
app.put('/api/admin/objects/:id/references',route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({error:'Неверный ID'});
 const item=await WorldObject.findById(req.params.id).select('osmRef title').lean();
 if(!item)return res.status(404).json({error:'Объект не найден'});
 const {osmRef,references,coverUrl}=req.body||{};
 if(osmRef!==undefined&&osmRef!==item.osmRef)return res.status(400).json({error:'Пакет относится к другому месту'});
 if(!Array.isArray(references)||references.length<1||references.length>6)return res.status(400).json({error:'Нужно от 1 до 6 эталонов'});
 const validUrl=url=>typeof url==='string'&&/^\/api\/assets\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(url);
 const unit=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1;
 const clean=[];
 for(const ref of references){
  const r=ref?.region,a=ref?.anchor;
  if(!validUrl(ref?.url)||!r||!a||![r.x0,r.y0,r.x1,r.y1,a.x,a.y].every(unit)||r.x1-r.x0<.08||r.y1-r.y0<.08)return res.status(400).json({error:'Неверные координаты эталона'});
  await fs.access(path.join(assetDir,path.basename(ref.url))).catch(()=>{throw Object.assign(Error('Фото эталона не найдено'),{status:400});});
  clean.push({url:ref.url,region:{x0:r.x0,y0:r.y0,x1:r.x1,y1:r.y1},anchor:{x:a.x,y:a.y}});
 }
 const patch={arReferences:clean};
 if(coverUrl!==undefined){
  if(!validUrl(coverUrl))return res.status(400).json({error:'Неверное фото места'});
  await fs.access(path.join(assetDir,path.basename(coverUrl))).catch(()=>{throw Object.assign(Error('Фото места не найдено'),{status:400});});
  patch.photo={url:coverUrl,thumbUrl:coverUrl,creditUrl:''};
 }
 const saved=await WorldObject.findByIdAndUpdate(item._id,{$set:patch},{new:true,runValidators:true});
 notifyMap();res.json(saved);
}));
// Native image targets are kept separate from browser feature references.
app.put('/api/admin/objects/:id/native-photo-references',route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({error:'Неверный ID'});
 const item=await WorldObject.findById(req.params.id).select('title').lean();
 if(!item)return res.status(404).json({error:'Объект не найден'});
 const refs=req.body?.references;
 if(!Array.isArray(refs)||refs.length>12)return res.status(400).json({error:'Допустимо до 12 фотоопор'});
 const names=new Set(),clean=[];let total=0;
 for(const r of refs){
  if(typeof r?.name!=='string'||!r.name.trim()||r.name.length>100||names.has(r.name)||typeof r.url!=='string'||!/^\/api\/assets\/[a-f0-9]{64}\.(jpg|png)$/.test(r.url)||typeof r.physicalWidth!=='number'||!Number.isFinite(r.physicalWidth)||r.physicalWidth<.1||r.physicalWidth>20)return res.status(400).json({error:'Неверная фотоопора или ширина'});
  for(const key of ['offsetX','offsetY'])if(r[key]!==undefined&&(typeof r[key]!=='number'||!Number.isFinite(r[key])||Math.abs(r[key])>30))return res.status(400).json({error:'Смещение должно быть от −30 до 30 м'});
  const stat=await fs.stat(path.join(assetDir,path.basename(r.url))).catch(()=>null);
  if(!stat?.isFile()||stat.size>900000)return res.status(400).json({error:'Фотоопора отсутствует или больше 900 КБ'});
  total+=stat.size;if(total>3000000)return res.status(400).json({error:'Общий пакет больше 3 МБ'});
  names.add(r.name);clean.push({name:r.name,url:r.url,physicalWidth:r.physicalWidth,...(r.offsetX===undefined?{}:{offsetX:r.offsetX}),...(r.offsetY===undefined?{}:{offsetY:r.offsetY})});
 }
 const saved=await WorldObject.findByIdAndUpdate(item._id,{$set:{nativePhotoReferences:clean}},{new:true,runValidators:true});
 notifyMap();res.json(saved);
}));
function nativePhotoActive(now){return {enabled:true,'nativePhotoReferences.0':{$exists:true},$and:[{$or:[{activeFrom:null},{activeFrom:{$lte:now}}]},{$or:[{activeTo:null},{activeTo:{$gte:now}}]}]};}
app.get('/api/photo-signs/nearby',route(async(req,res)=>{
 const lat=Number(req.query.lat),lon=Number(req.query.lon);
 if(typeof req.query.lat!=='string'||typeof req.query.lon!=='string'||!req.query.lat.trim()||!req.query.lon.trim()||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)return res.status(400).json({error:'Неверные координаты'});
 const rad=Math.PI/180,dy=200/111132,dx=200/(111320*Math.cos(lat*rad));
 const rows=await WorldObject.find({...nativePhotoActive(new Date()),lat:{$gte:lat-dy,$lte:lat+dy},lon:{$gte:lon-dx,$lte:lon+dx}}).select('title lat lon nativePhotoReferences updatedAt').limit(200).lean();
 const places=rows.map(o=>({id:String(o._id),venue:o.title.slice(0,48),distance:Math.hypot((o.lat-lat)*111132,(o.lon-lon)*111320*Math.cos(lat*rad)),revision:crypto.createHash('sha256').update(JSON.stringify([o.title,o.nativePhotoReferences])).digest('hex')})).filter(o=>o.distance<=200).sort((a,b)=>a.distance-b.distance).slice(0,8);
 res.set('Cache-Control','no-store').json({places});
}));
app.get('/api/photo-signs/:id',route(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.sendStatus(404);
 const o=await WorldObject.findOne({_id:req.params.id,...nativePhotoActive(new Date())}).select('title nativePhotoReferences').lean();
 if(!o)return res.sendStatus(404);
 const references=[];let total=0;
 for(const r of o.nativePhotoReferences){
  if(!/^\/api\/assets\/[a-f0-9]{64}\.(jpg|png)$/.test(r.url))continue;
  const bytes=await fs.readFile(path.join(assetDir,path.basename(r.url))).catch(()=>null);
  if(!bytes||bytes.length>900000)continue;total+=bytes.length;if(total>3000000)break;
  references.push({name:r.name,physicalWidth:r.physicalWidth,image:bytes.toString('base64'),...(r.offsetX===undefined?{}:{offsetX:r.offsetX}),...(r.offsetY===undefined?{}:{offsetY:r.offsetY})});
 }
 if(!references.length)return res.sendStatus(404);
 res.set('Cache-Control','no-store').json({version:1,venue:o.title.slice(0,48),references});
}));
app.get('/api/health',(req,res)=>{
 const ready=mongoose.connection.readyState===1;
 res.status(ready?200:503).json({status:ready?'ok':'unavailable',service:'geoar',version:'0.10.1',revision:REVISION,database:ready?'connected':'disconnected'});
});
app.use((err,req,res,next)=>{if(err.status===400)return res.status(400).json({error:err.message});if(err.status===413)return res.status(413).json({error:'Файл слишком большой (максимум 1,5 МБ)'});console.error(err.message);res.status(500).json({error:'Server error'});});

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
// Exact Commons file titles, selected individually by landmark.
const landmarkPhotoFiles=[
  "Новгородский кремль - panoramio.jpg",
  "Великий Новгород, Софийский собор сверху.jpg",
  "Novgorod millennium 4.jpg",
  "Vladychnaya palata.jpg",
  "Fine arts museum VNovgorod.jpg",
  "Trade Arcades at Yaroslav's Court2.jpg",
  "Nikolsky Cathedral.jpg",
  "Новгород, церковь Параскевы Пятницы 1.jpg",
  "VNovgorod TransfigurationChurchIlyinaStreet VN98.jpg",
  "Знаменский собор в Великом Новгороде.jpg",
  "Белая (Алексеевская) башня.jpg",
  "Monument Pobedy VN.jpg",
  "Kremliovskiy Park in Velikiy Novgorod (01).jpg",
  "Пешеходный мост (Великий Новгород).jpg",
  "VNovgorod AntonievMon Cathedral VN152.jpg",
  "Chapel and houses - Vitoslavlitsy.jpg",
  "Novgorod - View on Yuriev Monastery from Volkhov 01.jpg",
  "Riurikovo Gorodishche.jpg",
  "Nereditsa.jpg",
  "Перынский скит.jpg",
  "Nowgorod, pomnik Rachmaninow z golębiami.jpg",
  "VNovogorod ChurchInKozhevniki VN180.jpg",
  "Путевой дворец 5.jpg",
  "Новгородский Кремль, Присутственные места.jpg"
];
function commonsPhoto(file){
 const filename=file.replace(/ /g,'_').normalize('NFC');
 const hash=crypto.createHash('md5').update(filename).digest('hex');
 const encoded=encodeURIComponent(filename);
 const base='https://upload.wikimedia.org/wikipedia/commons/thumb/'+hash[0]+'/'+hash.slice(0,2)+'/'+encoded+'/';
 return {url:base+'960px-'+encoded,thumbUrl:base+'330px-'+encoded,creditUrl:'https://commons.wikimedia.org/wiki/File:'+encoded};
}
// Editorial visibility tiers for the original 24 landmarks (catalog order).
// Major destinations are visible city-wide; smaller monuments appear street by street.
const landmarkMapRanks=[
 [100,10.5],[96,12.8],[92,13.2],[68,14.7],
 [65,14.2],[94,12],[82,14],[58,15],
 [86,13.5],[76,14.2],[74,14],[85,13.2],
 [80,13.5],[62,14.2],[84,13],[93,11.8],
 [91,11.8],[90,12],[77,13.5],[73,13.5],
 [56,15],[67,14.5],[59,15],[72,14.5]
];
function standardARHeight(type,title=''){
 const t=String(title).toLowerCase();
 if(type==='business')return 8;
 if(type==='bonus'||type==='ai_character')return 2;
 if(type==='event')return 5;
 if(/уставшая туристка|скульптур|фонтан|памятник|бюст/.test(t))return 3;
 if(/собор|звонниц|колокольн|башн|крепость|детинец|кремль/.test(t))return 12;
 if(/церковь|храм|монастыр|театр|аркад|дворец/.test(t))return 9;
 if(/набережн|площадь|парк|сквер|городище|дворище|мост|пляж|аллея/.test(t))return 2.5;
 return 6;
}
async function seedCityCatalog(){
 const now=new Date();
 await WorldObject.bulkWrite(initialCityCatalog.map(({_id,...item})=>({
  updateOne:{filter:{_id:new mongoose.Types.ObjectId(_id)},update:{$setOnInsert:{...item,createdAt:now,updatedAt:now}},upsert:true,timestamps:false}
 })),{ordered:true});
 const pilotGuideRows=[{"id":"680000000000000000000019","type":"history","title":"Софийская звонница","lat":58.521438,"lon":31.277594,"description":"Звонница у восточной стены Детинца — памятник древнего Новгорода. Здесь можно познакомиться с историей колокольного литья и увидеть коллекцию исторических колоколов. Подъём и экспозиция доступны по правилам музея; посещение в зимний сезон уточняйте заранее.","sourceUrl":"https://novgorodmuseum.ru/visit/sobytiya/ehkskursiya-po-sofijskoj-zvonnice","file":"Sofiyskaya Zvonnica 02.jpg","credit":"User№101 · CC BY-SA 3.0","mapIcon":"🏛️","priority":68,"minZoom":14},{"id":"68000000000000000000001a","type":"history","title":"Аркада Гостиного двора","lat":58.518393,"lon":31.282596,"description":"Белая аркада конца XVIII века — сохранившаяся часть бывшего Гостиного двора. Она напоминает о торговом прошлом Новгорода и образует узнаваемый силуэт правого берега Волхова. Посмотрите на арки со стороны реки: отсюда хорошо виден Кремль.","sourceUrl":"https://novgorod.travel/zh/audio-guides/audiogid-po-yaroslavovu-dvorishchu","file":"Аркада Гостиного двора - Великий Новгород.jpg","credit":"Konstantin hramov · CC BY-SA 4.0","mapIcon":"🏛️","priority":68,"minZoom":14},{"id":"68000000000000000000001b","type":"tourism","title":"Музей письменности","lat":58.523083,"lon":31.275466,"description":"В Лихудовом корпусе представлена история книжной культуры Новгорода: берестяные грамоты, древние рукописи, каллиграфия, печатные книги. Особое место занимает Новгородская Псалтырь начала XI века. Рассмотрите, как повседневные записки древних горожан превращаются в исторические свидетельства.","sourceUrl":"https://novgorodmuseum.ru/muzei/muzej-pismennosti","mapIcon":"🏛️","priority":68,"minZoom":14,"file":"Новгородский Кремль, Лихудов корпус 01.jpg","credit":"Екатерина Борисова · CC BY-SA 4.0"},{"id":"68000000000000000000001c","type":"tourism","title":"Детский музейный центр","lat":58.520202,"lon":31.273894,"description":"В Судейском городке музей знакомит детей с историей и искусством через игры, выставки, семейные программы и мастер-классы. Подходящая остановка для семейной прогулки; отдельные занятия могут требовать предварительной записи.","sourceUrl":"https://novgorodmuseum.ru/muzei/detskij-muzejnyj-centr","file":"Veliky Novgorod Judicial Town.jpg","credit":"Tsy1980 · CC BY-SA 4.0","mapIcon":"🏛️","priority":68,"minZoom":14},{"id":"68000000000000000000001d","type":"tourism","title":"Центр музыкальных древностей В. И. Поветкина","lat":58.519158,"lon":31.289089,"description":"На Ильиной улице можно познакомиться с музыкальной археологией: исследователи воссоздают древние инструменты по находкам X–XV веков. Здесь изучают не только форму, но и звучание гуслей, гудков и других инструментов. Экскурсии и лекции-концерты — по расписанию центра.","sourceUrl":"https://centrpovetkina.ru/","mapIcon":"🏛️","priority":68,"minZoom":14,"file":"Buzzer toy from Veliky Novgorod.jpg","credit":"Александр Сигачёв · CC0 · экспонат центра"},{"id":"68000000000000000000001e","type":"tourism","title":"Фонтан «Садко и царевна Волхова»","lat":58.524281,"lon":31.275089,"description":"Скульптурный фонтан в Кремлёвском парке, установленный в 1978 году, посвящён героям новгородской былины. Садко связывает историю торгового города с легендами о подводном царстве. Зимой фонтан не работает как водное сооружение; скульптуру можно осматривать снаружи.","sourceUrl":"https://novgorod.travel/guides/fontan-sadko/","mapIcon":"🏛️","priority":68,"minZoom":14,"file":"Фонтан Садко, 31.07.2009 - panoramio.jpg","credit":"Vadim Zhivotovsky · CC BY 3.0 · 2009"},{"id":"68000000000000000000001f","type":"tourism","title":"Уставшая туристка","lat":58.519962,"lon":31.282617,"description":"Бронзовая девушка присела отдохнуть у пешеходного моста в 2009 году, к юбилею Великого Новгорода. Это неформальный городской символ и удобная фототочка с видом на Волхов и Кремль. Состояние отдельных деталей скульптуры может меняться.","sourceUrl":"https://novgorod.travel/guides/skulptura-ustavshaya-turistka","mapIcon":"🏛️","priority":68,"minZoom":14,"file":"Памятник Девушке-Туристке - panoramio.jpg","credit":"Дмитрий Cкляренко · CC BY 3.0 · архив 2014"},{"id":"680000000000000000000020","type":"tourism","title":"Софийская набережная","lat":58.529524,"lon":31.284186,"description":"Прогулочная зона на левом берегу Волхова возле драмтеатра. Здесь можно увидеть реку с близкого расстояния, отдохнуть на прогулочных площадках и продолжить путь к историческому центру. В зимний период учитывайте состояние дорожек и ограждения.","sourceUrl":"https://avtodor-tr.ru/press-center/news/bereg-levyy-bereg-pravyy-edem-v-goroda-s-krasivymi-naberezhnymi/","mapIcon":"🏛️","priority":68,"minZoom":14,"file":"Софийская набережная-Великий Новгород.jpg","credit":"Novqwer · CC BY-SA 4.0 · архив: строительство, 2021"},{"id":"680000000000000000000021","type":"tourism","title":"Театр драмы имени Ф. М. Достоевского","lat":58.529801,"lon":31.281781,"description":"Здание театра на Великой улице, 14, построено в 1987 году по проекту Владимира Сомова. Выразительная архитектура советского модернизма контрастирует с древними памятниками города. Здание находится на реконструкции; осмотр только с открытых общественных участков, не заходите за ограждения. В маршрут обязательного посещения не включён.","sourceUrl":"https://teatrvn.ru/contacts","mapIcon":"🏛️","priority":68,"minZoom":14,"file":"Veliky Novgorod - Dostoevsky Drama Theatre - 2025-08 - p01.jpg","credit":"Александр Сигачёв · CC BY-SA 4.0 · 2025, уменьшенный размер","navigationPoint":{"lat":58.529181,"lon":31.280739}},{"id":"690000000000000000000007","type":"business","title":"Маруся","lat":58.5238,"lon":31.2656,"description":"Предтеченская, 24. Ресторан авторской кухни с новгородскими мотивами, литературной концепцией и театрализованной подачей. Подходит для неспешного знакомства с современной гастрономией города.","sourceUrl":"https://marusya.rest/","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"690000000000000000000008","type":"business","title":"Дом Берга","lat":58.519608,"lon":31.287924,"description":"Большая Московская, 24. Ресторан русской кухни в купеческом особняке XIX века. Удобная гастрономическая остановка на Торговой стороне между древними храмами.","sourceUrl":"https://novgorod.travel/restaurants/restoran-dom-berga/","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"690000000000000000000009","type":"business","title":"На Сенной","lat":58.521325,"lon":31.27013,"description":"Сенная площадь, 2. Кафе русской и европейской кухни с собственной выпечкой; подходящий вариант обеда или короткой паузы после осмотра Кремля.","sourceUrl":"https://cafenasennoy.ru/","mapCategory":"coffee","mapIcon":"☕","priority":75,"minZoom":12},{"id":"69000000000000000000000a","type":"business","title":"Юрьевское подворье","lat":58.489535,"lon":31.270376,"description":"Юрьевское шоссе, 6А. Ресторан русской кухни рядом с Витославлицами: блюда региональной традиции, в том числе щи из крошева. Удобно совместить с посещением музея и монастыря.","sourceUrl":"https://tk-podvorie.ru/restoran","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"69000000000000000000000b","type":"business","title":"Гусли","lat":58.518787,"lon":31.287598,"description":"Ресторан современной северной кухни на Торговой стороне. Авторские блюда из региональных продуктов, в том числе новгородские специалитеты. Подойдёт для обеда между Ярославовым дворищем и Ильиной улицей.","sourceUrl":"https://gusli.rest/","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"69000000000000000000000c","type":"business","title":"Café le Chocolat","lat":58.524755,"lon":31.265935,"description":"Людогоща, 8. Кафе в историческом центре с десертами, кофе и полноценным меню. Удобно сделать паузу в прогулке по Софийской стороне.","sourceUrl":"https://zavod-group.ru/cafe-le-chocolat/","mapCategory":"coffee","mapIcon":"☕","priority":75,"minZoom":12},{"id":"69000000000000000000000d","type":"business","title":"Тепло","lat":58.5196,"lon":31.2682,"description":"Траттория рядом с Кремлёвским парком: пицца, домашняя паста и кофе. Подходит для семейного обеда и короткой остановки.","sourceUrl":"https://novgorod.travel/restaurants/trattoriya-teplo/","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"69000000000000000000000e","type":"business","title":"My Kitchen","lat":58.516265,"lon":31.247444,"description":"Псковская, 11. Городской ресторан с разнообразным меню на Софийской стороне.","sourceUrl":"https://novgorod.travel/restaurants/restoran-i-bar-moya-kukhnya-na-sofiyskoy-storone/","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"69000000000000000000000f","type":"business","title":"Брюмен","lat":58.544575,"lon":31.264171,"description":"Большая Санкт-Петербургская, 64. Ресторан с собственной кухней, блюдами на гриле и городским гастрономическим форматом.","sourceUrl":"https://www.brewmen-vn.ru/contacts.html","mapCategory":"restaurant","mapIcon":"🍴","priority":75,"minZoom":12},{"id":"680000000000000000000022","type":"history","title":"Десятинный монастырь","lat":58.518008,"lon":31.265315,"description":"Бывший женский монастырь, известный по летописям XIV века. В ансамбле сохранились корпуса и надвратная колокольня начала XX века. Сегодня на территории работают музейные пространства. Осмотр можно совместить с посещением выставок и прогулкой по Софийской стороне.","sourceUrl":"https://sobory.ru/article/?object=00168","file":"Десятинный монастырь в Великом Новгороде. Кадр №1 (фотограф М.В. Гуреев).jpg","credit":"Максим Вячеславович Гуреев · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":75,"minZoom":13.7},{"id":"680000000000000000000023","type":"tourism","title":"Музейный цех фарфора","lat":58.51825,"lon":31.264167,"description":"Музейная экспозиция в ансамбле Десятинного монастыря знакомит с историей новгородского фарфора и технологиями производства. Здесь представлены изделия местных фабрик конца XIX — начала XXI века. Возможны экскурсии и мастер-классы по расписанию музея.","sourceUrl":"https://www.artmusvn.ru/mcf","mapIcon":"🏛️","priority":66,"minZoom":14.8,"file":"Цех фарфора центр.jpg","credit":"AKA MBG · CC0 1.0 · 2026"},{"id":"680000000000000000000024","type":"history","title":"Церковь Фёдора Стратилата на Ручью","lat":58.523376,"lon":31.292902,"description":"Храм 1360–1361 годов, один из образцов новгородской архитектуры XIV века. В интерьере сохранились средневековые фрески; фасады отличаются декоративной выразительностью. Объект входит в состав Всемирного наследия ЮНЕСКО. Доступ внутрь — по режиму музея.","sourceUrl":"https://novgorodmuseum.ru/muzei/cerkov-fyodora-stratilata-na-ruche","file":"Церковь Феодора Стратилата на Ручью (1360) в Великом Новгороде.jpg","credit":"Belliy · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":83,"minZoom":13.5},{"id":"680000000000000000000025","type":"tourism","title":"Ганзейский фонтан","lat":58.519234,"lon":31.28401,"description":"Фонтан на Ярославовом дворище напоминает о торговых связях Новгорода с европейскими городами Ганзы. Круглая композиция с гербами городов появилась к Ганзейским дням 2009 года. В зимний период фонтан не работает, но остаётся доступным для внешнего осмотра.","sourceUrl":"https://novgorod.travel/audio-guides/velikij-novgorod-ganzejskij-gorod","file":"Ганзейский фонтан (Новгород).jpg","credit":"Lumaca · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":69,"minZoom":14.5},{"id":"680000000000000000000026","type":"tourism","title":"Рисующий мальчик","lat":58.522454,"lon":31.284121,"description":"Бронзовая скульптура Сергея Гаева установлена на набережной Александра Невского в 2010 году. Мальчик рисует город и Волхов, а рядом открывается вид на Кремль. Небольшая фототочка для семейной и вечерней прогулки.","sourceUrl":"https://novgorod.travel/guides/skulptura-risuyushchiy-malchik","file":"P1026283 Drawing boy and girl pointing with hand 2021.JPG","credit":"Андрей Крижановский (AKA MBG) · общественное достояние · уменьшенный размер","mapIcon":"🏛️","priority":59,"minZoom":15},{"id":"680000000000000000000027","type":"history","title":"Зверин-Покровский монастырь","lat":58.535916,"lon":31.275507,"description":"Северный монастырский ансамбль Софийской стороны. На территории сохранились исторические храмы, включая церковь Симеона Богоприимца 1467 года с росписями XV века. Фотография показывает эту церковь. Музейный объект закрыт для индивидуального посещения; осмотр снаружи — только с доступных участков.","sourceUrl":"https://novgorod.travel/guides/zverin-pokrovskiy-monastyr/","file":"Церковь Симеона Богоприимца в Покровском Зверином монастыре (1467) в Великом Новгороде.jpg","credit":"Belliy · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":76,"minZoom":13.7},{"id":"680000000000000000000028","type":"history","title":"Церковь Власия на Волосовой улице","lat":58.51763,"lon":31.26969,"description":"Каменная церковь 1407 года в историческом центре Софийской стороны. Памятник средневекового новгородского зодчества расположен на старинной улице. Удобно включить во внешнюю прогулку между Кремлём и Десятинным монастырём.","sourceUrl":"https://www.mojgorod.ru/novgorod_obl/vnovgorod/landmarks.html","file":"Церковь Власия епископа Севастийского на Волосове улице (1407) в Великом Новгороде.jpg","credit":"Belliy · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":64,"minZoom":14.7},{"id":"680000000000000000000029","type":"history","title":"Церковь Иоанна Предтечи на Опоках","lat":58.519852,"lon":31.285816,"description":"Храм заложен в 1127 году князем Всеволодом Мстиславичем; сохранившееся здание связано с перестройкой XV века. История церкви тесно связана с купечеством и торговыми традициями Новгорода. Расположена рядом с Ярославовым дворищем.","sourceUrl":"https://www.culture.ru/objects/1262/khram-ioanna-predtechi-na-opokakh-v-novgorode","file":"Церковь Иоанна Предтечи на Опоках (1453) в Великом Новгороде.jpg","credit":"Belliy · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":68,"minZoom":14.7},{"id":"68000000000000000000002a","type":"history","title":"Церковь Благовещения в Аркажах","lat":58.493066,"lon":31.250094,"description":"Каменный храм 1179 года возле озера Мячино, памятник домонгольской архитектуры. Внутри сохранились фрагменты фресок XII века. Объект входит в состав Всемирного наследия ЮНЕСКО. Музей сообщает о закрытии для индивидуальных и экскурсионных посещений; возможен внешний осмотр с разрешённых участков.","sourceUrl":"https://novgorodmuseum.ru/muzei/cerkov-blagoveshcheniya-v-arkazhah","file":"Великий Новгород. Церковь Благовещения в Аркажах (1).jpg","credit":"Photo·newb · CC BY-SA 4.0 · уменьшенный размер","mapIcon":"🏛️","priority":74,"minZoom":13.8},{"id":"68000000000000000000002b","type":"history","title":"Стела «Город воинской славы»","lat":58.52472,"lon":31.26139,"description":"Мемориальный ансамбль в сквере Воинской славы, открытый 8 мая 2010 года. Гранитную колонну окружают стелы с барельефами, посвящёнными военной истории Новгородской земли. Удобная самостоятельная точка для знакомства с историей города.","sourceUrl":"https://novgorod.travel/guides/stela-gorod-voinskoy-slavy/","mapIcon":"🏛️","priority":72,"minZoom":13.8,"file":"Veliky Novgorod, Novgorod Oblast, Russia - panoramio (50).jpg","credit":"Дмитрий Cкляренко · CC BY 3.0 · 2014"},{"id":"68000000000000000000002c","type":"tourism","title":"Набережная Александра Невского","lat":58.521543,"lon":31.283515,"description":"Прогулочная набережная на правом берегу Волхова, от Ярославова дворища до церкви Бориса и Глеба. После реконструкции здесь появились сухой фонтан, зоны отдыха, качели и новые фонари. Вечером отсюда открываются виды на подсвеченный Кремль.","sourceUrl":"https://novgorod.travel/guides/naberezhnaya-aleksandra-nevskogo/","file":"Александра невского набережная.jpg","credit":"Фидель22 · CC BY-SA 4.0 · архив 2014, уменьшенный размер","mapIcon":"🏛️","priority":72,"minZoom":13.8},{"id":"68000000000000000000002d","type":"history","title":"Памятник Александру Невскому","lat":58.5308,"lon":31.290133,"description":"Полнофигурный памятник князю Александру Невскому работы скульптора Юрия Чернова установлен в 1985 году на правом берегу Волхова рядом с церковью Бориса и Глеба в Плотниках. Это не бюст у железнодорожного вокзала.","sourceUrl":"https://autotravel.ru/excite.php/23/1","mapIcon":"🏛️","priority":73,"minZoom":14}];
 for(const {id,file,credit,...item} of pilotGuideRows){
  const photo=file?{...commonsPhoto(file),credit}:undefined;
  const oid=new mongoose.Types.ObjectId(id);
  const existing=item.type==='business'?await WorldObject.findOne({type:'business',title:item.title}).select('_id').lean():null;
  if(existing&&String(existing._id)!==id)continue;
  await WorldObject.updateOne({_id:oid},{$setOnInsert:{...item,...(photo?{photo}:{}),enabled:true,demo:false,height:2,visibilityRadius:180,interactionRadius:50,ar:{mode:'bubble',scale:.65},reward:{type:'none',amount:0},createdAt:now,updatedAt:now}},{upsert:true,timestamps:false,runValidators:true});
  if(photo)await WorldObject.updateOne({_id:oid,$or:[{'photo.url':{$exists:false}},{'photo.url':null},{'photo.url':''}]},{$set:{photo}},{timestamps:false});
  if(photo?.credit)await WorldObject.updateOne({_id:oid,'photo.url':photo.url},{$set:{'photo.credit':photo.credit}},{timestamps:false});
  if(item.title==='На Сенной')await WorldObject.updateOne({_id:oid,lat:58.5206,lon:31.2699},{$set:{lat:item.lat,lon:item.lon,mapCategory:item.mapCategory,mapIcon:item.mapIcon}},{timestamps:false});
 }
 // ZAVOD: activate the existing OpenStreetMap venue, not a second map pin.
 // A fixed ID and insert-only seed preserve subsequent administrator edits.
 const zavodRef='node/5327934721';
 const zavodId=new mongoose.Types.ObjectId('690000000000000000000001');
 const zavodExisting=await WorldObject.findOne({$or:[{_id:zavodId},{osmRef:zavodRef},{type:'business',title:/^(zavod|завод)([ -]*(бар|bar))?$/i,lat:{$gte:58.5265,$lte:58.5275},lon:{$gte:31.259,$lte:31.2605}}]}).select('_id osmRef').lean();
 if(!zavodExisting){
  await WorldObject.updateOne({_id:zavodId},{$setOnInsert:{
   type:'business',title:'ZAVOD-бар',description:'Гастрономический бар и купеческая лавка. Великий Новгород, ул. Германа, 2. Русская кухня и блюда из печи.',
   sourceUrl:'https://zavod-group.ru/zavod-novgorod/',osmRef:zavodRef,
   lat:58.52701,lon:31.25969,height:6,visibilityRadius:150,interactionRadius:50,
   priority:75,minZoom:12,mapIcon:'🍴',mapCategory:'bar',demo:false,enabled:true,
   ar:{mode:'bubble',scale:0.65},reward:{type:'none',amount:0},createdAt:now,updatedAt:now
  }},{upsert:true,timestamps:false,runValidators:true});
 }else if(!zavodExisting.osmRef){
  await WorldObject.updateOne({_id:zavodExisting._id,$or:[{osmRef:{$exists:false}},{osmRef:''}]},{$set:{osmRef:zavodRef}},{timestamps:false});
 }
 // Existing ZAVOD records predate the category icon field. Migrate only the automatic/unset choice and the old default zoom; never overwrite a manually selected icon or threshold.
 if(zavodExisting){
  await WorldObject.updateOne({_id:zavodExisting._id,$or:[{mapCategory:{$exists:false}},{mapCategory:null},{mapCategory:''}]},{$set:{mapCategory:'bar'}},{timestamps:false});
  await WorldObject.updateOne({_id:zavodExisting._id,minZoom:13.5},{$set:{minZoom:12.5}},{timestamps:false});
 }

 // Churchill: insert once, preserve all later admin edits and existing matching places.
 const churchillId=new mongoose.Types.ObjectId('690000000000000000000002');
 const churchillLat=58.539060,churchillLon=31.300746;
 const churchillName=/^(?:черчилль?|churchill|cherchill)(?:[\s-]+(?:бар|гастробар|bar))?$/i;
 const churchillPoi=await CityPoi.findOne({title:churchillName,category:'food',lat:{$gte:churchillLat-.001,$lte:churchillLat+.001},lon:{$gte:churchillLon-.002,$lte:churchillLon+.002}}).select('_id').lean();
 const churchillMatches=[{_id:churchillId},{type:'business',title:churchillName,lat:{$gte:churchillLat-.001,$lte:churchillLat+.001},lon:{$gte:churchillLon-.002,$lte:churchillLon+.002}}];
 if(churchillPoi)churchillMatches.push({osmRef:churchillPoi._id});
 const churchillExisting=await WorldObject.findOne({$or:churchillMatches}).select('_id osmRef mapCategory').lean();
 if(!churchillExisting){
  await WorldObject.updateOne({_id:churchillId},{$setOnInsert:{
   type:'business',title:'Черчилль',description:'Гастробар. Великий Новгород, Большая Московская улица, 55.',
   sourceUrl:'https://yandex.ru/maps/org/cherchill/62192052222/',osmRef:churchillPoi?._id||'',
   lat:churchillLat,lon:churchillLon,height:2,visibilityRadius:150,interactionRadius:50,
   priority:75,minZoom:12,mapIcon:'🍸',mapCategory:'bar',demo:false,enabled:true,
   ar:{mode:'bubble',scale:.65},reward:{type:'none',amount:0},createdAt:now,updatedAt:now
  }},{upsert:true,timestamps:false,runValidators:true});
 }else if(churchillPoi&&!churchillExisting.osmRef){
  await WorldObject.updateOne({_id:churchillExisting._id,$or:[{osmRef:{$exists:false}},{osmRef:''}]},{$set:{osmRef:churchillPoi._id}},{timestamps:false});
 }


 // Activate the requested public venues; prefer imported OSM POI positions over address-level fallback coordinates.
 const localVenues=[
  {id:'690000000000000000000003',title:'ХочуТорт',description:'Кафе-кондитерская. Великий Новгород, Чудинцева улица, 1/1.',lat:58.522269,lon:31.268144,match:/^(?:хочу\s*торт|khochu\s*tort|hochu\s*tort)$/i,category:'confectionery',icon:'🍰',sourceUrl:'https://htort.ru/'},
  {id:'690000000000000000000004',title:'Чародейка-бар',description:'Ресторан-бар. Великий Новгород, улица Мерецкова-Волосова, 1/1.',lat:58.5217,lon:31.2687,match:/^(?:чародейка|charodeyka|charodeika)(?:[\s-]+(?:бар|bar))?$/i,category:'bar',icon:'🍸',sourceUrl:'https://zavod-group.ru/charodeyka/'},
  {id:'690000000000000000000005',title:'Фрегат Флагман',description:'Ресторанный комплекс на Волхове. Великий Новгород, набережная Александра Невского, 22/1.',lat:58.520658,lon:31.282195,match:/^(?:фрегат[\s«»"'-]*(?:флагман)?|fregat[\s-]*flagman)$/i,category:'restaurant',icon:'🍴',sourceUrl:'https://novgorod.travel/restaurants/restorannyy-kompleks-na-volkhove-fregat-flagman/'},
  {id:'690000000000000000000006',title:'MAX · ночной клуб',description:'Ночной клуб. Великий Новгород, улица Германа, 23.',lat:58.532434,lon:31.259656,match:/^(?:(?:night\s*club|ночной\s*клуб|клуб)[\s-]*)?(?:max|макс)(?:\s*[·—-]?\s*(?:ночной\s*клуб|club|клуб))?$/i,category:'nightclub',icon:'🎵',sourceUrl:'https://yandex.com/maps/org/max/202438069529/'}
 ];
 for(const v of localVenues){
  const id=new mongoose.Types.ObjectId(v.id),bounds={lat:{$gte:v.lat-.002,$lte:v.lat+.002},lon:{$gte:v.lon-.004,$lte:v.lon+.004}};
  const candidates=await CityPoi.find({title:v.match,category:{$in:['food','leisure','service']},...bounds}).select('_id lat lon').lean();
  const poi=candidates.sort((a,b)=>Math.hypot((a.lat-v.lat),(a.lon-v.lon)*.52)-Math.hypot((b.lat-v.lat),(b.lon-v.lon)*.52))[0];
  const matches=[{_id:id},{type:'business',title:v.match,...bounds}];if(poi)matches.push({osmRef:poi._id});
  const existing=await WorldObject.findOne({$or:matches}).select('_id osmRef').lean();
  if(!existing){
   await WorldObject.updateOne({_id:id},{$setOnInsert:{
    type:'business',title:v.title,description:v.description,sourceUrl:v.sourceUrl,osmRef:poi?._id||'',
    lat:poi?.lat??v.lat,lon:poi?.lon??v.lon,height:2,visibilityRadius:150,interactionRadius:50,
    priority:75,minZoom:12,mapIcon:v.icon,mapCategory:v.category,demo:false,enabled:true,
    ar:{mode:'bubble',scale:.65},reward:{type:'none',amount:0},createdAt:now,updatedAt:now
   }},{upsert:true,timestamps:false,runValidators:true});
  }else if(poi&&!existing.osmRef){
   await WorldObject.updateOne({_id:existing._id,$or:[{osmRef:{$exists:false}},{osmRef:''}]},{$set:{osmRef:poi._id}},{timestamps:false});
  }
 if(existing&&v.category==='confectionery')await WorldObject.updateOne({_id:existing._id,type:'business',$or:[{mapCategory:{$exists:false}},{mapCategory:{$in:['',null,'coffee','bakery']}}]},{$set:{mapCategory:'confectionery',mapIcon:'🍰'}},{timestamps:false});
 }

 // Verified venue directory, 2026-12-15. Match imported POIs rather than invent coordinates.
 const verifiedVenues=[{"id":"690000000000000000000010","title":"Наffига Козе баян?!","match":"^(?:на[фf]{1,2}ига\\s*козе\\s*баян[?!\\s]*|naffiga koze bayan[?!\\s]*)$","address":"Великая, 3","description":"Гастробар авторской кухни с локальными продуктами.","category":"restaurant","hours":"Вс–чт 10:00–23:00; пт–сб 10:00–00:00 (туристический портал; график уточнять)","phone":"+7 (8162) 70-89-08","source":"https://novgorod.travel/restaurants/gastrobar-naffiga-koze-bayan-","status":"Действует по данным турпортала"},{"id":"690000000000000000000011","title":"Трюфель","match":"^(?:трюфель|trufel|truffle)$","address":"Чудинцева, 11/62","addressMatch":"чудинцев.*11","description":"Кафе-кондитерская, центральный филиал.","category":"confectionery","hours":"Ежедневно 09:00–22:00 (по справочнику; уточнять)","phone":"+7 (8162) 55-22-56","source":"https://velikiy-novgorod.spravka.city/company/tryufel-41","status":"Действует по данным справочника"},{"id":"690000000000000000000012","title":"Mycroft","match":"^(?:mycroft(?:\\s*pub)?|майкрофт)(?:\\s*[-–·]\\s*паб)?$","address":"Предтеченская, 13/6","description":"Британский паб, кухня и музыкальные вечера.","category":"bar","hours":"По справочникам 12:00–00:00 / 01:00; точное закрытие уточнять","phone":"+7 (8162) 90-00-02","source":"https://vnovgorod.spravker.ru/restoranyi/mycroft-pub.htm","status":"График требует подтверждения"},{"id":"690000000000000000000013","title":"Дух города","match":"^(?:рестобар\\s*[«\"]?)?дух\\s*города[»\"]?$","address":"Мусы Джалиля-Духовская, 23А","description":"Городской рестобар.","category":"bar","hours":"Вс–чт 12:00–00:00; пт–сб 12:00–01:00","source":"https://novgorod.travel/restaurants/restobar-duh-goroda","status":"Действует по данным турпортала"},{"id":"690000000000000000000014","title":"Сердце","match":"^(?:клуб\\s*[«\"]?)?сердце[»\"]?$","address":"Чудовская, 4","coords":[31.270212,58.539198],"description":"Концертная площадка и музыкальный клуб. Возрастные ограничения зависят от события.","category":"culture","hours":"По афише; постоянный график не подтверждён","phone":"+7 (993) 441-38-38","source":"https://serdcevn.ru/contacts/","status":"Действует, есть афиша"},{"id":"690000000000000000000015","title":"Дом Ильича","match":"^(?:дом\\s*(?:ильича|быта)|dom\\s*byta|dom\\s*beata)(?:[\\s-]+лофт[\\s-]*бар)?$","address":"Набережная реки Гзень, 5","addressMatch":"гзень.*5","description":"Танцевальный бар на месте бывшего лофт-бара «Дом Быта».","category":"nightclub","hours":"По справочнику: вс–чт 18:00–02:00; пт–сб 23:00–05:00. Уточнять по афише.","source":"https://restaurantguru.ru/Loft-Bar-Dom-Byta-Veliky-Novgorod","status":"Новое название подтверждено; расписание уточнять"}];
 const checkedAt='2026-12-15';
 for(const v of verifiedVenues){
  const oid=new mongoose.Types.ObjectId(v.id),match=new RegExp(v.match,'iu');
  const raw=await CityPoi.find({title:match,category:{$in:['food','leisure','service','tourism']}}).select('_id title address lat lon').lean();
  let candidates=raw.filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon));
  if(v.addressMatch){const address=new RegExp(v.addressMatch,'iu');candidates=candidates.filter(p=>address.test(p.address||''));}
  const poi=candidates.length===1?candidates[0]:null;
  const existing=await WorldObject.findOne({$or:[{_id:oid},...(poi?[{osmRef:poi._id}]:[])]}).select('_id').lean();
  const info={venueAddress:v.address,venueHours:v.hours,venueHoursSource:v.source,venueVerifiedAt:checkedAt,venueStatus:v.status,venuePhone:v.phone||''};
  if(existing){await WorldObject.updateOne({_id:existing._id,venueVerifiedAt:{$exists:false}},{$set:{...info,...(v.title==='Дом Ильича'?{title:v.title}: {})}},{timestamps:false});continue;}
  if(!poi&&!v.coords){console.warn('Verified venue awaiting exact map position:',v.title,v.address);continue;}
  const lat=poi?.lat??v.coords[1],lon=poi?.lon??v.coords[0];
  await WorldObject.updateOne({_id:oid},{$setOnInsert:{...info,type:'business',title:v.title,description:v.description,sourceUrl:v.source,osmRef:poi?._id||'',lat,lon,height:2,visibilityRadius:150,interactionRadius:50,priority:75,minZoom:12,mapIcon:v.category==='nightclub'?'🎵':v.category==='bar'?'🍸':v.category==='confectionery'?'🍰':'🍴',mapCategory:v.category,demo:false,enabled:true,ar:{mode:'bubble',scale:.65},reward:{type:'none',amount:0},createdAt:now,updatedAt:now}},{upsert:true,timestamps:false,runValidators:true});
 }
 const verifiedHours=[["690000000000000000000001","^(?:zavod|завод)(?:[ -]*(?:бар|bar))?$","Германа, 2","Вс–чт 12:00–00:00; пт–сб 12:00–02:00","https://novgorod.travel/restaurants/zavod-bar","+7 (8162) 60-31-06"],["690000000000000000000004","^чародейка(?:[ -]*бар)?$","Мерецкова-Волосова, 1/1","Вс–чт 12:00–23:00; пт–сб 12:00–00:00","https://novgorod.travel/restaurants/charodeyka-bar","+7 (911) 600-14-09"],["690000000000000000000006","^(?:max|макс)(?:\\s*·\\s*ночной клуб)?$","Германа, 23","Чт 23:00–05:00; пт–сб 23:00–06:00","https://vk.com/max_vn",""],["690000000000000000000005","^(?:фрегат[\\s-]*флагман|fregat[\\s-]*flagman)$","Набережная Александра Невского, 22/1","График зависит от пространства","https://fregat-flagman.ru/",""],["690000000000000000000003","^(?:хочу\\s*торт|khochu\\s*tort)$","Чудинцева, 1/1","09:00–22:00 по справочнику; часы открытия уточнять","https://nov.bebeshka.info/velikiy-novgorod/hochutort-689908/",""],["690000000000000000000007","^(?:маруся|marusya)$","Предтеченская, 24","График уточнять на сайте или по телефону","https://marusya.rest/",""],["690000000000000000000008","^дом берга$","Большая Московская, 24","12:00–00:00","https://novgorod.travel/restaurants/restoran-dom-berga","+7 (8162) 94-88-38"],["690000000000000000000009","^на сенной$","Сенная площадь, 2","Вс–пт 10:00–00:00; сб 10:00–01:00","https://novgorod.travel/restaurants/kafe-na-sennoj","+7 (960) 200-25-53"],["69000000000000000000000a","^юрьевское подворье$","Юрьевское шоссе, 6А","График основного ресторана уточнять","https://novgorod.travel/restaurants/restoran-yurevskoe-podvore/","+7 (921) 196-07-49"],["69000000000000000000000b","^гусли$","Большая Московская, 20/4","График уточнять","https://novgorod.travel/restaurants/restoran-gusli","+7 (911) 600-01-12"],["69000000000000000000000c","^(?:café|cafe) le chocolat$","Людогоща, 8","Ежедневно 09:00–23:00","https://novgorod.travel/restaurants/cafe-le-chocolat","+7 (8162) 73-90-09"],["69000000000000000000000d","^тепло$","Мерецкова-Волосова, 7/1","11:00–23:00 по Афише; уточнять","https://www.afisha.ru/veliky_novgorod/restaurant/teplo-43626/","+7 (8162) 90-98-62"]];
 for(const [id,pattern,address,hours,source,phone] of verifiedHours){
  const query={type:'business',$or:[{_id:new mongoose.Types.ObjectId(id)},{title:new RegExp(pattern,'iu')}],venueVerifiedAt:{$exists:false}};
  const info={venueAddress:address,venueHours:hours,venueHoursSource:source,venueVerifiedAt:checkedAt,venueStatus:hours.includes('уточнять')||hours.includes('уточняется')?'График требует уточнения':'График опубликован',venuePhone:phone};
  if(id==='690000000000000000000005'){info.venueSpaces=[{"key":"korma","title":"Корма","format":"Бар-ресторан · 2 этаж","hours":"Вс–чт 16:00–02:00; пт–сб 16:00–05:00","status":"Действует","sourceUrl":"https://fregat-flagman.ru/"},{"key":"russian","title":"Русская душа","format":"Ресторан русской кухни · 1 этаж","hours":"Ежедневно 12:00–22:00","status":"Может быть закрыт на банкет","sourceUrl":"https://fregat-flagman.ru/"},{"key":"barzha","title":"Баржа","format":"Вечерний ресторан и караоке · 2 этаж","hours":"Пт–сб 18:00–05:00; караоке с 23:00","status":"18+ · правила входа на сайте","sourceUrl":"https://fregat-flagman.ru/"},{"key":"club","title":"Клуб Fregat Flagman","format":"Ночной клуб","hours":"Пт–сб с 23:59; время окончания уточнить","status":"18+ · по афише","sourceUrl":"https://fregat-flagman.ru/"},{"key":"letnik","title":"Летник","format":"Летний видовой ресторан · 3 этаж","hours":"Май–сентябрь: вс–чт 12:00–00:00; пт–сб 12:00–02:00","status":"Сезонно закрыт","sourceUrl":"https://fregat-flagman.ru/"},{"key":"bratlex","title":"Братлекс","format":"Лаунж","hours":"График не опубликован","status":"Временно не работает","sourceUrl":"https://fregat-flagman.ru/"}];info.sourceUrl=source;}
  await WorldObject.updateMany(query,{$set:info},{timestamps:false});
 }
 // Standardize business display threshold and repair the old MAX category without touching landmark zooms.
 await WorldObject.updateMany({type:'business',demo:{$ne:true},minZoom:{$ne:12}},{$set:{minZoom:12}},{timestamps:false});
 await WorldObject.updateMany({type:'business',$or:[{_id:new mongoose.Types.ObjectId('690000000000000000000006')},{title:/^(?:max|макс)$/i,lat:{$gte:58.5304,$lte:58.5345},lon:{$gte:31.2556,$lte:31.2637}}]},{$set:{title:'MAX · ночной клуб',mapCategory:'nightclub',mapIcon:'🎵'}},{timestamps:false});
 // Mark known legacy test records explicitly; don't alter other records or delete data.
 await WorldObject.updateMany({_id:{$in:[1,2,3,4,5,6].map(i=>new mongoose.Types.ObjectId('67000000000000000000000'+i))}},{$set:{demo:true}});
 // Retire old fictional history, tourism, AI and event placeholders, if present.
 await WorldObject.updateMany({_id:{$in:[3,4,5,6].map(i=>new mongoose.Types.ObjectId('67000000000000000000000'+i))},description:/демонстрац/i},{$set:{enabled:false}});
 // Alternate thematic photos do not replace the ordinary landmark cover.
 const eveningPhotos=[["Nightly kreml Veliky Novgorod.jpg","Konstantin hramov · CC BY-SA 4.0"],["Вечерний вид на Новгородский Детинец.jpg","Zoobik25 · CC BY-SA 4.0"],["Новгородский кремль вечером.jpg","Dio-fine-art · CC BY-SA 3.0"]].map(([file,credit])=>{const p=commonsPhoto(file);return {...p,url:p.url.replace(/\/960px-/,'/640px-'),thumbUrl:p.thumbUrl.replace(/\/330px-/,'/320px-'),credit:credit+' · уменьшенный размер',theme:'evening'};});
 await WorldObject.updateOne({_id:new mongoose.Types.ObjectId('680000000000000000000001'),'photos.0':{$exists:false}},{$set:{photos:eveningPhotos}},{timestamps:false});
 // Licensed evening variants: preserve ordinary photos and administrator additions.
 const eveningPlacePhotos={"680000000000000000000020":[["Великий Новгород, Софийская набережная 2 зимой.jpg","Nikolai Bulykin (Красный) · CC BY-SA 4.0 · 2020"]],"68000000000000000000000e":[["Зимней ночью. Река Волхов. - panoramio.jpg","Natalia Semenova · CC BY 3.0 · вид на Волхов с моста, 2013"]],"68000000000000000000001a":[["Аркада Гостиного двора ночью.JPG","AndrianovaNatalia · CC BY-SA 3.0"],["Аркада Гостиного двора ночью at Volkhov River in Veliky Novgorod.JPG","Alfvanbeem · общественное достояние"]]};
 for(const [id,files] of Object.entries(eveningPlacePhotos)){
  const oid=new mongoose.Types.ObjectId(id);
  for(const [file,credit] of files){
   const photo={...commonsPhoto(file),credit:credit+' · уменьшенный размер',theme:'evening'};
   await WorldObject.updateOne({_id:oid,'photos.creditUrl':{$ne:photo.creditUrl}},{$push:{photos:photo}},{timestamps:false});
  }
 }
 // External image references for the prototype. Original hosts and credits remain intact; no copying to asset storage.
 const referencePhotoRows=[["68000000000000000000001f","","https://novgorod.travel/assets/media/skulpture/turistka.jpg","https://novgorod.travel/guides/skulptura-ustavshaya-turistka","Русь Новгородская · фото скульптуры у пешеходного моста"],["680000000000000000000021","evening","https://gpvn.ru/files/2024/12/vn18261.jpg","https://gpvn.ru/58919","Никитин Новгородский / GPVN.RU · красная подсветка, декабрь 2024"],["680000000000000000000021","evening","https://gpvn.ru/files/2024/12/vn18262.jpg","https://gpvn.ru/58919","Никитин Новгородский / GPVN.RU · голубая подсветка, декабрь 2024"],["68000000000000000000001e","evening","https://novgorod.travel/storage/app/uploads/public/68b/dc4/9af/68bdc49af1819838743369.jpg","https://novgorod.travel/guides/fontan-sadko/","Русь Новгородская · вечерний фонтан, летний архив"],["68000000000000000000000d","evening","https://novgorod.travel/storage/app/uploads/public/68b/dc3/713/68bdc3713e8f9492304582.jpg","https://novgorod.travel/guides/pamyatnik-s-v-rakhmaninovu/","Русь Новгородская · Кремлёвский парк, зимние сумерки у Рахманинова"],["68000000000000000000000d","evening","https://novgorod.travel/storage/app/uploads/public/68b/dc3/720/68bdc37205ef5362673632.jpg","https://novgorod.travel/guides/pamyatnik-s-v-rakhmaninovu/","Русь Новгородская · ночной сквер Рахманинова"],["680000000000000000000020","","https://static.tildacdn.com/tild3965-3736-4234-b866-643662363266/photo.jpg","https://parki-vn.ru/","МАУ Парки Великого Новгорода · дневная набережная"],["680000000000000000000020","","https://gpvn.ru/files/2024/08/vn16797.jpg","https://gpvn.ru/55545","GPVN.RU · благоустроенная набережная, август 2024"],["68000000000000000000002c","","https://novgorod.travel/assets/media/places/IMG_8607.jpg","https://novgorod.travel/guides/naberezhnaya-aleksandra-nevskogo/","Русь Новгородская · прогулочная зона"],["68000000000000000000002c","","https://i.novgorod.ru/news/images/46/46/964646/big_964646.jpg","https://news.novgorod.ru/news/otkrytie-naberezhnoy-aleksandra-nevskogo-posle-rekonstrukcii-planiruetsya-na-etoy-nedele--186574.html","Новгород.ру · обновлённая набережная"],["68000000000000000000002d","","https://culttourism.ru/data/photos/7/9/7959487e05709c64f21270bebea3c274.jpg","https://culttourism.ru/novgorodskaya/novgorod/velikiy_novgorod_pamyatnik_aleksandru_nevskomu.html","Культурный туризм · памятник у церкви Бориса и Глеба"],["68000000000000000000001f","","https://fs.tonkosti.ru/64/ud/64ud1sh8jrksocoko08osog04.jpg","https://tonkosti.ru/Великий_Новгород","Тонкости туризма · внешнее превью"],["68000000000000000000001f","evening","https://uploads2.stells.info/-JttO5LyOBwDASKnVSzAW0jp8nQ%3D/952x600/jpg/f/99/f99617027eda42187d219a90e979f676.jpg","https://www.alean.ru/trips/rossiya/novgorodskaya_oblast/velikiy_novgorod/zhemchuzhiny_novgorodskogo_kraya_osen_vesna_3_dnya/","Алеан · внешнее превью, закат"],["680000000000000000000015","evening","https://gpvn.ru/files/2025/02/vn18672.jpg","https://gpvn.ru/59802","GPVN.RU · внешнее превью, февраль 2025"],["680000000000000000000020","evening","https://gpvn.ru/files/2021/09/vn06645.jpg","https://gpvn.ru/34478","Парки Великого Новгорода / GPVN.RU · летний светомузыкальный фонтан, архив"],["68000000000000000000000e","evening","https://gpvn.ru/files/2024/04/vn15310.jpg","https://gpvn.ru/59802","GPVN.RU · внешнее превью, мост"],["690000000000000000000007","","https://assets.allcafe.ru/k/places/1920x1080/pic/places/39383/913f8e95f854d9ce3bb0a5657eb4603d.jpeg","https://vnov.allcafe.ru/catalog/marusya-58789/","Allcafe · внешнее превью"],["690000000000000000000008","","https://assets.allcafe.ru/k/places/1920x1080/pic/places/12040/c9246da37c42c0fe0a415535668e608e.jpeg","https://vnov.allcafe.ru/catalog/dom-berga/","Allcafe · внешнее превью"],["690000000000000000000001","","https://s2.afisha.ru/mediastorage/65/6e/6c90c76baa734a86a7d68de46e65.jpg","https://www.afisha.ru/veliky_novgorod/restaurant/zavod-1601124/","Афиша · внешнее превью"],["69000000000000000000000d","","https://www.afisha.ru/uploads/images/e/0f/e0fe865a71604f248dff57f1d3c1c7be.jpg","https://www.afisha.ru/veliky_novgorod/restaurant/teplo-43626/","Афиша · внешнее превью"],["690000000000000000000003","","https://pr6.zoon.ru/bqHrw4i94xsNHfdjbdxXKw/2400x1500%2Cq75/J6muMKgxpCyaYePLj1VQ5pnOfm0DiXg7JOVHpTQel_GLxVZ7VCgP6Lvwe6-nyjFchD7YG3SX7Yo-HhYL1GD2w9Kbs5YTRI7smTs-h2VGQVfGR2FRFtXees3mWY-aH46OsUfuw7qp_nKjHZsxqw5IWA","https://zoon.ru/vn/restaurants/kafe-konditerskaya_hochutort-3752/","Zoon · внешнее превью, витрина сети"],["69000000000000000000000a","","https://tk-podvorie.ru/img/restoran/why-we/1.webp","https://tk-podvorie.ru/restoran","Юрьевское подворье · официальный сайт"],["69000000000000000000000b","","https://gusli.rest/assets/hero-8qKoFpM1.webp","https://gusli.rest/","Гусли · официальный сайт"],["690000000000000000000004","","https://borisstars.ru/img/upload/summer/13576/1_1735233887.jpg","https://borisstars.ru/news/13576","Борис Старс · внешнее превью"],["680000000000000000000006","","https://commons.wikimedia.org/wiki/Special:FilePath/Великий_Новгород_-_Ярославово_дворище_1.jpg?width=640","https://commons.wikimedia.org/wiki/File:Великий_Новгород_-_Ярославово_дворище_1.jpg","Wikimedia Commons · Aniacra · лицензия по ссылке"],["690000000000000000000005","evening","https://volchkva.ru/templates/yootheme/cache/c6/5160-c62fedb3.jpeg","https://volchkva.ru/pochemu-v-novgorod/cafe/fregat-flagman","Волхва · внешнее превью"],["69000000000000000000000c","","https://img01.rl0.ru/afisha/1064x1064i/s5.afisha.ru/mediastorage/54/37/4305a11c030343169752dafb3754.jpg","https://www.afisha.ru/veliky_novgorod/restaurant/shokolad-45907/","Афиша · внешнее превью"],["69000000000000000000000e","","https://novgorod.travel/assets/media/restaurants/My%20Kitchen2.jpg","https://novgorod.travel/restaurants/restoran-i-bar-moya-kukhnya-na-sofiyskoy-storone/","Русь Новгородская · внешнее превью"],["69000000000000000000000f","","https://assets.allcafe.ru/k/places/1920x1080/pic/places/16442/d6fc20fb92eb9b648be90fa2e88bd24e.jpeg","https://vnov.allcafe.ru/catalog/brewmen-restaurant-brewery/","Allcafe · внешнее превью"],["690000000000000000000010","","https://static.tildacdn.com/tild6534-3035-4137-b036-333166663166/DSC_9888.jpg","https://koza53.ru/","Наffига Козе баян?! · официальный сайт"],["68000000000000000000002c","evening","https://sarosco.com/images/projects/V_Novgorod_Nabereznaya/novgorod_naberez_12.jpg","https://sarosco.com/portfolio/naberezhnaya-aleksandra-nevskogo-v-velikom-novgorode/","SAROS · внешнее превью, ночное освещение набережной"]];
 // Restore a durable ordinary cover on previously seeded Tourist Girl objects.
 const touristGirlCover={...commonsPhoto('Памятник Девушке-Туристке - panoramio.jpg'),credit:'Дмитрий Cкляренко · CC BY 3.0 · архив 2014'};
 await WorldObject.updateOne({_id:'68000000000000000000001f',$or:[{'photo.url':{$exists:false}},{'photo.url':{$in:[null,'']}}]},{$set:{photo:touristGirlCover}},{timestamps:false});
 for(const [id,theme,url,creditUrl,credit] of referencePhotoRows){
  let oid=new mongoose.Types.ObjectId(id);
  if(id.startsWith('690')&&!await WorldObject.exists({_id:oid})){
   const v=[...localVenues,...verifiedVenues,...pilotGuideRows.filter(x=>x.type==='business')].find(x=>x.id===id);
   let candidate=null;
   if(id==='690000000000000000000001')candidate=await WorldObject.findOne({type:'business',title:/^(?:zavod|завод)(?:[ -]*(?:бар|bar))?$/i}).select('_id').lean();
   else if(v){const pattern=v.match instanceof RegExp?v.match:typeof v.match==='string'?new RegExp(v.match,'iu'):v.title;candidate=await WorldObject.findOne({type:'business',title:pattern}).select('_id').lean();}
   if(candidate)oid=candidate._id;
  }
  await WorldObject.updateOne({_id:oid,'referencePhotos.url':{$ne:url}},{$push:{referencePhotos:{url,thumbUrl:url,creditUrl,credit,theme}}},{timestamps:false});
 }
 await WorldObject.updateOne({_id:new mongoose.Types.ObjectId('680000000000000000000020')},{$pull:{referencePhotos:{url:'https://gpvn.ru/files/2025/02/vn18672.jpg'}}},{timestamps:false});
 // Correct already-seeded objects without resetting user data or administrator photos.
 const theaterPoint={lat:58.529181,lon:31.280739};
 const theaterCover={...commonsPhoto('Veliky Novgorod - Dostoevsky Drama Theatre - 2025-08 - p01.jpg'),credit:'Александр Сигачёв · CC BY-SA 4.0 · 2025, уменьшенный размер'};
 const oldTheaterCover=commonsPhoto('Академический театр драмы им.Достоевского, 02.08.2009 - panoramio.jpg');
 await WorldObject.updateOne({_id:'680000000000000000000021'},{$set:{navigationPoint:theaterPoint}},{timestamps:false});
 await WorldObject.updateOne({_id:'680000000000000000000021',$or:[{'photo.url':oldTheaterCover.url},{'photo.url':{$in:[null,'']}},{'photo.url':{$exists:false}}]},{$set:{photo:theaterCover}},{timestamps:false});
 const exactBoy=await CityPoi.find({title:/рисующ(?:ий|его)\s+мальчик/iu,category:{$in:['tourism','history']},lat:{$gte:58.518,$lte:58.525},lon:{$gte:31.280,$lte:31.288}}).select('_id lat lon').lean();
 const boyPoint=exactBoy.length===1?{lat:exactBoy[0].lat,lon:exactBoy[0].lon,osmRef:exactBoy[0]._id}:{lat:58.522454,lon:31.284121};
 await WorldObject.updateOne({_id:'680000000000000000000026'},{$set:boyPoint,$unset:{navigationPoint:1}},{timestamps:false});
 const shipPoint={lat:58.520658,lon:31.282195};
 await WorldObject.updateMany({type:'business',$or:[{_id:'690000000000000000000005'},{title:/^(?:фрегат[\s«»"'-]*(?:флагман)?|fregat[\s-]*flagman)$/i}]},{$set:{...shipPoint,venueAddress:'Набережная Александра Невского, 22А/1',navigationPoint:{lat:58.52073,lon:31.28278}}},{timestamps:false});
 await WorldObject.updateOne({_id:'68000000000000000000002d'},{$pull:{referencePhotos:{url:'https://novgorod.travel/storage/app/uploads/public/631/e73/322/631e73322ca9b975263503.jpg'}}},{timestamps:false});
 // Keep historical references for migration, but disable the duplicate landmark in the live catalog.
 await WorldObject.updateOne({_id:'680000000000000000000006'},{$set:{enabled:false}},{timestamps:false});
 // Remove only the previous duplicate thematic arcade image from the court's separate record.
 await WorldObject.updateOne({_id:new mongoose.Types.ObjectId('680000000000000000000006')},{$pull:{photos:{theme:'evening',credit:/аркада Ярославова дворища/}}},{timestamps:false});
 const frigatePhoto={...commonsPhoto('Фрегат Флагман (Великий Новгород).jpg'),credit:'Георгий Долгопский · CC BY-SA 3.0 · архив 2012'};
 await WorldObject.updateOne({_id:new mongoose.Types.ObjectId('690000000000000000000005'),$or:[{'photo.url':{$exists:false}},{'photo.url':null},{'photo.url':''}]},{$set:{photo:frigatePhoto}},{timestamps:false});
 // Fill photos only for the original landmark IDs. Preserve custom photos and explicit removals.
 await WorldObject.bulkWrite(landmarkPhotoFiles.map((file,i)=>({updateOne:{
  filter:{_id:new mongoose.Types.ObjectId(initialCityCatalog[i]._id),$or:[{'photo.url':{$exists:false}},{'photo.url':null},{'photo.url':''}]},
  update:{$set:{photo:commonsPhoto(file)}},upsert:false,timestamps:false
 }})));
 // Backfill each field independently, preserving all admin overrides.
 const rankOps=[];
 initialCityCatalog.forEach((item,i)=>{
  const [priority,minZoom]=landmarkMapRanks[i]||[20,15];
  for(const [field,value] of Object.entries({priority,minZoom})){
   rankOps.push({updateOne:{filter:{_id:new mongoose.Types.ObjectId(item._id),[field]:{$exists:false}},update:{$set:{[field]:value}},timestamps:false}});
  }
 });
 if(rankOps.length)await WorldObject.bulkWrite(rankOps);
 for(const type of ['history','tourism','business','bonus','event','ai_character']){
  for(const demo of [true,false]){
   const rank=defaultMapRank(type,demo);
   for(const [field,value] of Object.entries(rank))await WorldObject.updateMany({type,demo:demo?true:{$ne:true},[field]:{$exists:false}},{$set:{[field]:value}},{timestamps:false});
  }
 }
 // Standardize only known seeded places with the legacy generic height, once.
 // Keep original individually authored landmarks and all non-default heights.
 const originalIds=new Set(initialCityCatalog.map(o=>String(o._id)));
 const seededIds=new Set([...pilotGuideRows,...localVenues,...verifiedVenues].map(o=>String(o.id||'')).filter(id=>/^[a-f0-9]{24}$/i.test(id)));
 for(const id of ['690000000000000000000001','690000000000000000000002','690000000000000000000003','690000000000000000000004','690000000000000000000005','690000000000000000000006'])seededIds.add(id);
 const legacyRows=await WorldObject.find({_id:{$in:[...seededIds].filter(id=>!originalIds.has(id))},demo:{$ne:true},type:{$in:['business','history','tourism']},height:2,arHeightStandardized:{$ne:true}}).select('_id title type').lean();
 for(const o of legacyRows)await WorldObject.updateOne({_id:o._id,height:2,arHeightStandardized:{$ne:true}},{$set:{height:standardARHeight(o.type,o.title),arHeightStandardized:true}},{timestamps:false});
 console.log('Initial city catalog checked: '+initialCityCatalog.length);
}
async function start(){
 await mongoose.connect(process.env.MONGO_URI,{maxPoolSize:5,serverSelectionTimeoutMS:5000});
 await migratePermanentPools();
 await Promise.all([User.init(),WorldObject.init(),LoginSession.init(),OAuthFlow.init(),Friendship.init(),CommunityMember.init(),CommunityCircle.init(),CircleComment.init(),CircleReport.init(),CouponTicket.init(),VenueOverlap.init(),StudentPrivilege.init(),FeedPost.init(),FeedReaction.init(),FeedComment.init(),ActivityClaim.init()]);
 await seedCityCatalog();
 console.log('MongoDB connected');
 server.listen(PORT,'127.0.0.1',()=>{
  console.log('PullUp! running on port '+PORT);
  // Never block health/deployment on an external data service.
  setTimeout(refreshCityPoi,5000).unref();
  setInterval(refreshCityPoi,6*3600000).unref();
 });
}
start().catch(err=>{console.error(err.message);process.exit(1);});
