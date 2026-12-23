require("dotenv").config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });
app.use(cors({ origin: true }));
app.use(express.json({ limit: "32kb" }));
app.use(express.static("public"));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)
    ? { rejectUnauthorized: false } : false
});
const ranks = ["Starter","Pro","Gamber","Hero","Master","Hacker","Formuler1","Launcher","The Flash","Legend","Demon","Angel","God","Uncountable","Infinity","Universe","Nan"];
const rankWpm = [0,15,25,35,45,55,65,75,85,95,110,125,140,160,180,200,225];
const cars = [
  {id:"rookie",name:"Rookie GT",price:0,style:"starter",speed:1},
  {id:"mono",name:"Mono Sprint",price:250,style:"street",speed:2},
  {id:"phantom",name:"Phantom R",price:1200,style:"stealth",speed:3},
  {id:"silverline",name:"Silverline X",price:5000,style:"silver",speed:4},
  {id:"nightfall",name:"Nightfall",price:18000,style:"dark",speed:5},
  {id:"vertex",name:"Vertex GT",price:65000,style:"pro",speed:6},
  {id:"apex",name:"Apex Hyper",price:250000,style:"hyper",speed:7},
  {id:"fog-crown",name:"FOG Crown",price:"1000000000000000000000000",style:"owner",speed:99,ownerOnly:true}
];
const ownerMoney = "100000000000000000000000000000000000";
const schema = `
CREATE TABLE IF NOT EXISTS users(
 id SERIAL PRIMARY KEY, username VARCHAR(30) UNIQUE NOT NULL, password_hash TEXT NOT NULL,
 money NUMERIC(100,0) NOT NULL DEFAULT 500, rank TEXT NOT NULL DEFAULT 'Starter',
 wpm INTEGER NOT NULL DEFAULT 0, races INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
 equipped_car TEXT NOT NULL DEFAULT 'rookie', is_owner BOOLEAN NOT NULL DEFAULT FALSE,
 banned_until TIMESTAMPTZ, permanent_ban BOOLEAN NOT NULL DEFAULT FALSE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS user_cars(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, car_id TEXT NOT NULL, PRIMARY KEY(user_id,car_id));
CREATE TABLE IF NOT EXISTS teams(id SERIAL PRIMARY KEY, name VARCHAR(30) UNIQUE NOT NULL, tag VARCHAR(6) NOT NULL, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE IF NOT EXISTS team_members(team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(team_id,user_id));
CREATE TABLE IF NOT EXISTS achievements(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, achievement_id TEXT NOT NULL, unlocked_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(user_id,achievement_id));
CREATE TABLE IF NOT EXISTS race_history(id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, wpm INTEGER NOT NULL, accuracy NUMERIC(5,2) NOT NULL, won BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW());
`;
let dbReady = false;
async function initDb() {
  await pool.query(schema);
  dbReady = true;
}
const auth = async (req,res,next) => {
  try {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/i,"");
    const data = jwt.verify(token, process.env.JWT_SECRET);
    const q = await pool.query("SELECT id,username,is_owner,permanent_ban,banned_until FROM users WHERE id=$1",[data.id]);
    if (!q.rowCount) return res.status(401).json({error:"Account not found"});
    const u=q.rows[0];
    if (u.permanent_ban || (u.banned_until && new Date(u.banned_until)>new Date()))
      return res.status(403).json({error:"This account is banned"});
    req.user=u; next();
  } catch { return res.status(401).json({error:"Please sign in again"}); }
};
const ownerOnly=(req,res,next)=>req.user?.is_owner ? next() : res.status(403).json({error:"Owner access only"});
const rankFor=wpm=>{let r="Starter"; for(let i=0;i<rankWpm.length;i++) if(wpm>=rankWpm[i]) r=ranks[i]; return r;};
const safeUser=u=>({id:u.id,username:u.username,money:String(u.money),rank:u.is_owner?"Owner":u.rank,wpm:u.wpm,races:u.races,wins:u.wins,equippedCar:u.equipped_car,isOwner:u.is_owner});
const dailyCars=()=>{const day=Math.floor(Date.now()/86400000); const normal=cars.filter(c=>!c.ownerOnly&&c.price>0); return [normal[day%normal.length],normal[(day+3)%normal.length],normal[(day+5)%normal.length]];};

app.get("/api/health",(req,res)=>res.json({ok:true,service:"FOG TYPE RUSH",database:dbReady}));
app.get("/api/config",(req,res)=>res.json({ranks,cars:cars.filter(c=>!c.ownerOnly),dailyShop:dailyCars(),shopRefreshAt:(Math.floor(Date.now()/86400000)+1)*86400000}));
app.post("/api/register",async(req,res)=>{
  try{
    let {username,password}=req.body||{}; username=String(username||"").trim();
    if(!/^[a-zA-Z0-9_]{3,30}$/.test(username)) return res.status(400).json({error:"Username must be 3–30 characters (letters, numbers, underscore)."});
    if(username.toLowerCase()==="fogowner") return res.status(403).json({error:"That username is reserved."});
    if(typeof password!=="string"||password.length<8||password.length>100) return res.status(400).json({error:"Password must be 8–100 characters."});
    const hash=await bcrypt.hash(password,12);
    const result=await pool.query("INSERT INTO users(username,password_hash) VALUES($1,$2) RETURNING *",[username,hash]);
    await pool.query("INSERT INTO user_cars(user_id,car_id) VALUES($1,'rookie')",[result.rows[0].id]);
    const token=jwt.sign({id:result.rows[0].id},process.env.JWT_SECRET,{expiresIn:"7d"});
    res.json({token,user:safeUser(result.rows[0])});
  }catch(e){res.status(409).json({error:e.code==="23505"?"Username already taken":"Could not create account"});}
});
app.post("/api/login",async(req,res)=>{
  try{
    const {username,password}=req.body||{};
    const q=await pool.query("SELECT * FROM users WHERE LOWER(username)=LOWER($1)",[String(username||"")]);
    if(!q.rowCount||!await bcrypt.compare(String(password||""),q.rows[0].password_hash)) return res.status(401).json({error:"Incorrect username or password"});
    const u=q.rows[0]; if(u.permanent_ban||(u.banned_until&&new Date(u.banned_until)>new Date())) return res.status(403).json({error:"This account is banned"});
    const token=jwt.sign({id:u.id},process.env.JWT_SECRET,{expiresIn:"7d"}); res.json({token,user:safeUser(u)});
  }catch{res.status(500).json({error:"Login failed"});}
});
app.post("/api/setup-owner",async(req,res)=>{
  try{
    const supplied=Buffer.from(String(req.body?.setupKey||"")); const expected=Buffer.from(process.env.OWNER_SETUP_KEY||"missing-owner-key");
    if(!process.env.OWNER_SETUP_KEY||supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected)) return res.status(403).json({error:"Invalid setup key"});
    if(String(req.body?.username||"").toLowerCase()!=="fogowner") return res.status(400).json({error:"Owner username must be fogowner"});
    const exists=await pool.query("SELECT id FROM users WHERE is_owner=TRUE OR LOWER(username)='fogowner'");
    if(exists.rowCount) return res.status(409).json({error:"Owner account has already been created"});
    const password=String(req.body?.password||""); if(password.length<12||password.length>100) return res.status(400).json({error:"Owner password must be 12–100 characters"});
    const hash=await bcrypt.hash(password,12);
    const u=(await pool.query("INSERT INTO users(username,password_hash,money,rank,is_owner,equipped_car) VALUES('fogowner',$1,$2,'Owner',TRUE,'fog-crown') RETURNING *",[hash,ownerMoney])).rows[0];
    await pool.query("INSERT INTO user_cars(user_id,car_id) VALUES($1,'rookie'),($1,'fog-crown')",[u.id]);
    const token=jwt.sign({id:u.id},process.env.JWT_SECRET,{expiresIn:"7d"}); res.json({token,user:safeUser(u)});
  }catch(e){res.status(500).json({error:"Owner setup failed"});}
});
app.get("/api/me",auth,async(req,res)=>{const q=await pool.query("SELECT * FROM users WHERE id=$1",[req.user.id]);res.json({user:safeUser(q.rows[0]),cars:(await pool.query("SELECT car_id FROM user_cars WHERE user_id=$1",[req.user.id])).rows.map(x=>x.car_id),achievements:(await pool.query("SELECT achievement_id FROM achievements WHERE user_id=$1",[req.user.id])).rows.map(x=>x.achievement_id)});});
app.get("/api/leaderboard",async(req,res)=>{const q=await pool.query("SELECT username,rank,wpm,wins,races FROM users WHERE is_owner=FALSE AND permanent_ban=FALSE ORDER BY wpm DESC,wins DESC LIMIT 100");res.json(q.rows);});
app.get("/api/shop",auth,async(req,res)=>{res.json({cars:dailyCars(),refreshAt:(Math.floor(Date.now()/86400000)+1)*86400000,garage:(await pool.query("SELECT car_id FROM user_cars WHERE user_id=$1",[req.user.id])).rows.map(x=>x.car_id)});});
app.post("/api/cars/buy",auth,async(req,res)=>{
 const car=cars.find(c=>c.id===req.body.carId); if(!car||car.ownerOnly) return res.status(400).json({error:"That car cannot be purchased here"});
 const client=await pool.connect(); try{await client.query("BEGIN");
 const owned=await client.query("SELECT 1 FROM user_cars WHERE user_id=$1 AND car_id=$2",[req.user.id,car.id]); if(owned.rowCount){await client.query("ROLLBACK");return res.status(409).json({error:"You already own this car"});}
 const u=(await client.query("SELECT money FROM users WHERE id=$1 FOR UPDATE",[req.user.id])).rows[0];
 if(BigInt(u.money)<BigInt(car.price)){await client.query("ROLLBACK");return res.status(400).json({error:"Not enough money"});}
 await client.query("UPDATE users SET money=money-$1::numeric WHERE id=$2",[String(car.price),req.user.id]);
 await client.query("INSERT INTO user_cars(user_id,car_id) VALUES($1,$2)",[req.user.id,car.id]); await client.query("COMMIT");res.json({ok:true});
 }catch{await client.query("ROLLBACK");res.status(500).json({error:"Purchase failed"});}finally{client.release();}
});
app.post("/api/cars/equip",auth,async(req,res)=>{const id=String(req.body.carId||"");const q=await pool.query("SELECT 1 FROM user_cars WHERE user_id=$1 AND car_id=$2",[req.user.id,id]);if(!q.rowCount)return res.status(403).json({error:"You do not own this car"});await pool.query("UPDATE users SET equipped_car=$1 WHERE id=$2",[id,req.user.id]);res.json({ok:true});});
app.post("/api/race/complete",auth,async(req,res)=>{
 const wpm=Math.max(0,Math.min(300,Math.floor(Number(req.body.wpm)||0))), accuracy=Math.max(0,Math.min(100,Number(req.body.accuracy)||0)), won=!!req.body.won;
 const client=await pool.connect();try{await client.query("BEGIN");
 const q=await client.query("SELECT * FROM users WHERE id=$1 FOR UPDATE",[req.user.id]);const u=q.rows[0];const best=Math.max(u.wpm,wpm),rank=rankFor(best);
 await client.query("UPDATE users SET wpm=$1,rank=$2,races=races+1,wins=wins+$3,money=money+$4 WHERE id=$5",[best,rank,won?1:0,won?150:50,req.user.id]);
 await client.query("INSERT INTO race_history(user_id,wpm,accuracy,won) VALUES($1,$2,$3,$4)",[req.user.id,wpm,accuracy,won]);
 const checks=[["first-race",u.races+1>=1],["ten-races",u.races+1>=10],["speed-50",best>=50],["speed-100",best>=100],["first-win",won&&u.wins===0]];
 for(const [id,ok] of checks)if(ok)await client.query("INSERT INTO achievements(user_id,achievement_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[req.user.id,id]);
 await client.query("COMMIT");res.json({ok:true,rank,moneyEarned:won?150:50});
 }catch{await client.query("ROLLBACK");res.status(500).json({error:"Could not save race"});}finally{client.release();}
});
app.get("/api/teams",async(req,res)=>{const q=await pool.query("SELECT t.id,t.name,t.tag,COUNT(tm.user_id)::int members,u.username leader FROM teams t JOIN users u ON u.id=t.owner_id LEFT JOIN team_members tm ON tm.team_id=t.id GROUP BY t.id,u.username ORDER BY members DESC LIMIT 50");res.json(q.rows);});
app.post("/api/teams",auth,async(req,res)=>{const name=String(req.body.name||"").trim(),tag=String(req.body.tag||"").trim().toUpperCase();if(name.length<3||name.length>30||!/^[A-Z0-9]{2,6}$/.test(tag))return res.status(400).json({error:"Team name 3–30 chars; tag 2–6 letters/numbers"});try{const t=(await pool.query("INSERT INTO teams(name,tag,owner_id) VALUES($1,$2,$3) RETURNING *",[name,tag,req.user.id])).rows[0];await pool.query("INSERT INTO team_members(team_id,user_id) VALUES($1,$2)",[t.id,req.user.id]);res.json(t);}catch{res.status(409).json({error:"Team name already exists"});}});
app.post("/api/teams/:id/join",auth,async(req,res)=>{try{await pool.query("INSERT INTO team_members(team_id,user_id) VALUES($1,$2)",[req.params.id,req.user.id]);res.json({ok:true});}catch{res.status(409).json({error:"Already in a team or team not found"});}});
app.get("/api/owner/users",auth,ownerOnly,async(req,res)=>{const q=await pool.query("SELECT id,username,rank,money,wpm,races,wins,is_owner,permanent_ban,banned_until FROM users ORDER BY id DESC LIMIT 200");res.json(q.rows);});
app.post("/api/owner/action",auth,ownerOnly,async(req,res)=>{
 const {userId,action,value}=req.body||{};if(Number(userId)===req.user.id)return res.status(400).json({error:"You cannot apply this action to your own owner account"});
 try{
 if(action==="perm-ban")await pool.query("UPDATE users SET permanent_ban=TRUE WHERE id=$1",[userId]);
 else if(action==="time-ban"){const hours=Math.max(1,Math.min(8760,Number(value)||1));await pool.query("UPDATE users SET banned_until=NOW()+($1||' hours')::interval,permanent_ban=FALSE WHERE id=$2",[hours,userId]);}
 else if(action==="unban")await pool.query("UPDATE users SET permanent_ban=FALSE,banned_until=NULL WHERE id=$1",[userId]);
 else if(action==="give-money"){const amount=String(value||"");if(!/^\d{1,60}$/.test(amount))return res.status(400).json({error:"Enter a whole number (up to 60 digits)"});await pool.query("UPDATE users SET money=money+$1::numeric WHERE id=$2",[amount,userId]);}
 else if(action==="give-rank"){if(!ranks.includes(value))return res.status(400).json({error:"Invalid rank"});await pool.query("UPDATE users SET rank=$1 WHERE id=$2 AND is_owner=FALSE",[value,userId]);}
 else if(action==="give-car"){if(!cars.some(c=>c.id===value))return res.status(400).json({error:"Unknown car"});await pool.query("INSERT INTO user_cars(user_id,car_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[userId,value]);}
 else return res.status(400).json({error:"Unknown action"});
 res.json({ok:true});
 }catch{res.status(500).json({error:"Owner action failed"});}
});

const waiting=[];
const activeRaces=new Map();
function publicRacer(s){return {id:s.id,username:s.username,progress:s.progress||0,wpm:s.wpm||0,car:s.car||"rookie",finished:!!s.finished};}
io.use(async(socket,next)=>{try{const token=socket.handshake.auth?.token;const d=jwt.verify(token,process.env.JWT_SECRET);const q=await pool.query("SELECT id,username,is_owner,permanent_ban,banned_until,equipped_car FROM users WHERE id=$1",[d.id]);if(!q.rowCount||q.rows[0].permanent_ban||(q.rows[0].banned_until&&new Date(q.rows[0].banned_until)>new Date()))return next(new Error("Not authorized"));socket.user=q.rows[0];next();}catch{next(new Error("Sign in to race"));}});
io.on("connection",socket=>{
 socket.on("matchmake",()=>{
  if(waiting.includes(socket))return;
  const opponent=waiting.find(s=>s.connected&&s.user.id!==socket.user.id);
  if(opponent){waiting.splice(waiting.indexOf(opponent),1);const room=crypto.randomUUID();const racers=[opponent,socket].map(s=>({id:s.user.id,username:s.user.username,progress:0,wpm:0,car:s.user.equipped_car,finished:false}));activeRaces.set(room,{racers,started:false});for(const s of [opponent,socket]){s.join(room);s.data.room=room;s.emit("race-found",{room,racers});}setTimeout(()=>{const r=activeRaces.get(room);if(r){r.started=true;io.to(room).emit("race-start",{at:Date.now()+3000});}},1000);
  }else{waiting.push(socket);socket.emit("queue-waiting");}
 });
 socket.on("race-progress",data=>{
  const room=socket.data.room,r=activeRaces.get(room);if(!r||!r.started)return;
  const p=r.racers.find(x=>x.id===socket.user.id);if(!p||p.finished)return;
  p.progress=Math.max(p.progress,Math.min(100,Number(data.progress)||0));p.wpm=Math.max(0,Math.min(300,Number(data.wpm)||0));
  if(p.progress>=100){p.finished=true;}
  io.to(room).emit("race-update",r.racers.map(publicRacer));
  if(r.racers.every(x=>x.finished||!io.sockets.sockets.get([...io.sockets.sockets].find(([id,s])=>s.user.id===x.id)?.[0])?.connected)){
    io.to(room).emit("race-ended",r.racers.map(publicRacer));activeRaces.delete(room);
  }
 });
 socket.on("disconnect",()=>{const i=waiting.indexOf(socket);if(i>=0)waiting.splice(i,1);const room=socket.data.room;if(room){const r=activeRaces.get(room);if(r){io.to(room).emit("racer-left",{username:socket.user.username});setTimeout(()=>activeRaces.delete(room),30000);}}});
});
app.get("*",(req,res)=>res.sendFile(require("path").join(__dirname,"public","index.html")));
const port=process.env.PORT||10000;
initDb().then(()=>server.listen(port,()=>console.log("FOG TYPE RUSH listening on "+port))).catch(e=>{console.error("Database initialization failed",e);process.exit(1);});
