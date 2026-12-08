// Minimal Socket.IO room server for the Fight Arena prototype.
// Deploy on a Node.js host that supports WebSockets.
const express=require("express");
const http=require("http");
const {Server}=require("socket.io");
const app=express();const server=http.createServer(app);
const io=new Server(server,{cors:{origin:"*",methods:["GET","POST"]}});
const rooms=new Map();
app.get("/",(_,res)=>res.send("FIGHT ARENA server is running"));
function code(){return Math.random().toString(36).slice(2,8).toUpperCase()}
function sendState(r){io.to(r.code).emit("state",r.state)}
io.on("connection",socket=>{
 socket.on("create-room",()=>{
  let c=code();while(rooms.has(c))c=code();
  const r={code:c,players:[socket.id],state:{p1:{x:-3,hp:100,block:false},p2:{x:3,hp:100,block:false},time:99}};
  rooms.set(c,r);socket.join(c);socket.data.room=c;socket.data.player=1;socket.emit("room-created",{code:c});
 });
 socket.on("join-room",({code:c})=>{
  c=String(c||"").toUpperCase();const r=rooms.get(c);
  if(!r||r.players.length>=2){socket.emit("room-error",{message:"Room not found or full."});return}
  r.players.push(socket.id);socket.join(c);socket.data.room=c;socket.data.player=2;socket.emit("room-joined",{code:c});sendState(r);
 });
 socket.on("move",d=>{
  const r=rooms.get(socket.data.room);if(!r)return;
  const p=socket.data.player===1?r.state.p1:r.state.p2;
  if(typeof d.x==="number")p.x=Math.max(-7.5,Math.min(7.5,d.x));p.block=!!d.block;sendState(r);
 });
 socket.on("attack",d=>{
  const r=rooms.get(socket.data.room);if(!r)return;
  const me=socket.data.player===1?r.state.p1:r.state.p2,op=socket.data.player===1?r.state.p2:r.state.p1;
  if(Math.abs(me.x-op.x)<2.25&&!op.block)op.hp=Math.max(0,op.hp-(d.kind==="kick"?12:8));
  sendState(r);
 });
 socket.on("reset",()=>{const r=rooms.get(socket.data.room);if(!r)return;r.state={p1:{x:-3,hp:100,block:false},p2:{x:3,hp:100,block:false},time:99};sendState(r)});
 socket.on("disconnect",()=>{const c=socket.data.room;if(!c)return;const r=rooms.get(c);if(r){socket.to(c).emit("opponent-left");rooms.delete(c)}});
});
const port=process.env.PORT||3000;server.listen(port,()=>console.log("Fight Arena server listening on "+port));