const express=require("express");
const http=require("http");
const {Server}=require("socket.io");
const app=express();
const server=http.createServer(app);
const io=new Server(server,{cors:{origin:"*",methods:["GET","POST"]}});
app.use(express.static("public"));
const rooms=new Map();
const COUNTDOWN=3, MATCH_TIME=99, ATTACK_RANGE=2.25;
function roomCode(){return Math.random().toString(36).slice(2,8).toUpperCase();}
function freshState(phase="waiting"){return {p1:{x:-3,hp:100,block:false},p2:{x:3,hp:100,block:false},phase,countdown:phase==="countdown"?COUNTDOWN:0,time:MATCH_TIME,winner:null,rematchVotes:[]};}
function sendState(r){io.to(r.code).emit("state",r.state);}
function stopTimers(r){if(r.countdownTimer)clearInterval(r.countdownTimer);if(r.matchTimer)clearInterval(r.matchTimer);r.countdownTimer=null;r.matchTimer=null;}
function finish(r,winner){if(r.state.phase==="finished")return;stopTimers(r);r.state.phase="finished";r.state.countdown=0;r.state.winner=winner;r.state.p1.block=false;r.state.p2.block=false;sendState(r);console.log("Finished",r.code,"winner",winner);}
function startMatch(r){
 stopTimers(r);r.state.phase="countdown";r.state.countdown=COUNTDOWN;r.state.time=MATCH_TIME;r.state.winner=null;r.state.rematchVotes=[];r.state.p1.block=false;r.state.p2.block=false;sendState(r);
 r.countdownTimer=setInterval(()=>{
  if(!rooms.has(r.code)){stopTimers(r);return;}
  r.state.countdown--;
  if(r.state.countdown<=0){
   clearInterval(r.countdownTimer);r.countdownTimer=null;r.state.countdown=0;r.state.phase="fighting";sendState(r);
   r.matchTimer=setInterval(()=>{
    if(!rooms.has(r.code)||r.state.phase!=="fighting"){if(r.matchTimer)clearInterval(r.matchTimer);r.matchTimer=null;return;}
    r.state.time=Math.max(0,r.state.time-1);
    if(r.state.time===0){const a=r.state.p1.hp,b=r.state.p2.hp;finish(r,a===b?0:(a>b?1:2));}
    else sendState(r);
   },1000);
  }else sendState(r);
 },1000);
}
function getPlayer(r,n){return n===1?r.state.p1:r.state.p2;}
io.on("connection",socket=>{
 socket.on("create-room",()=>{
  let c=roomCode();while(rooms.has(c))c=roomCode();
  const r={code:c,players:[socket.id],state:freshState(),countdownTimer:null,matchTimer:null};
  rooms.set(c,r);socket.join(c);socket.data.room=c;socket.data.player=1;socket.emit("room-created",{code:c});sendState(r);
 });
 socket.on("join-room",data=>{
  const c=String(data?.code||"").trim().toUpperCase(),r=rooms.get(c);
  if(!r||r.players.length>=2||r.state.phase!=="waiting"){socket.emit("room-error",{message:"Room not found or full."});return;}
  r.players.push(socket.id);socket.join(c);socket.data.room=c;socket.data.player=2;socket.emit("room-joined",{code:c});startMatch(r);
 });
 socket.on("move",d=>{
  const r=rooms.get(socket.data.room);if(!r||r.state.phase!=="fighting")return;
  const p=getPlayer(r,socket.data.player);if(!p||!d)return;
  if(typeof d.x==="number"&&Number.isFinite(d.x))p.x=Math.max(-7.5,Math.min(7.5,d.x));
  p.block=!!d.block;sendState(r);
 });
 socket.on("attack",d=>{
  const r=rooms.get(socket.data.room);if(!r||r.state.phase!=="fighting")return;
  const n=socket.data.player;if(n!==1&&n!==2)return;
  const me=getPlayer(r,n),op=getPlayer(r,n===1?2:1);if(!me||!op)return;
  io.to(r.code).emit("attack-action",{player:n});
  if(Math.abs(me.x-op.x)<ATTACK_RANGE&&!op.block){op.hp=Math.max(0,op.hp-(d?.kind==="kick"?12:8));if(op.hp===0)finish(r,n);}
  sendState(r);
 });
 socket.on("rematch",()=>{
  const r=rooms.get(socket.data.room);if(!r||r.state.phase!=="finished"||!r.players.includes(socket.id))return;
  if(!r.state.rematchVotes.includes(socket.data.player))r.state.rematchVotes.push(socket.data.player);
  io.to(r.code).emit("rematch-status",{votes:r.state.rematchVotes.length,required:2});
  if(r.state.rematchVotes.length===2){r.state=freshState("waiting");startMatch(r);}
 });
 socket.on("disconnect",()=>{
  const c=socket.data.room;if(!c)return;const r=rooms.get(c);
  if(r){socket.to(c).emit("opponent-left");stopTimers(r);rooms.delete(c);}
 });
});
const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log("FIGHT ARENA v0.3 server listening on "+PORT));
