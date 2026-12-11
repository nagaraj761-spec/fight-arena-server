const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*", methods: ["GET", "POST"] } });
app.use(express.static("public"));

const rooms = new Map();
const COUNTDOWN = 3;
const MATCH_TIME = 99;
const MOVE_MIN = -7.5;
const MOVE_MAX = 7.5;
const ATTACKS = {
  punch: { damage: 8, range: 1.9, cooldown: 450 },
  kick: { damage: 12, range: 2.5, cooldown: 850 },
  sword: { damage: 18, range: 2.8, cooldown: 1400 },
  special: { damage: 16, range: 3.0, cooldown: 2200 }
};

function roomCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}
function freshState(phase = "waiting") {
  return {
    p1: { x: -3, hp: 100, block: false },
    p2: { x: 3, hp: 100, block: false },
    phase,
    countdown: phase === "countdown" ? COUNTDOWN : 0,
    time: MATCH_TIME,
    winner: null,
    rematchVotes: []
  };
}
function sendState(room) { io.to(room.code).emit("state", room.state); }
function stopTimers(room) {
  if (room.countdownTimer) clearInterval(room.countdownTimer);
  if (room.matchTimer) clearInterval(room.matchTimer);
  room.countdownTimer = null;
  room.matchTimer = null;
}
function finish(room, winner) {
  if (room.state.phase === "finished") return;
  stopTimers(room);
  room.state.phase = "finished";
  room.state.countdown = 0;
  room.state.winner = winner;
  room.state.p1.block = false;
  room.state.p2.block = false;
  io.to(room.code).emit("fighter-death", { player: winner === 1 ? 2 : winner === 2 ? 1 : 0 });
  sendState(room);
  console.log("Finished", room.code, "winner", winner);
}
function startMatch(room) {
  stopTimers(room);
  room.state.phase = "countdown";
  room.state.countdown = COUNTDOWN;
  room.state.time = MATCH_TIME;
  room.state.winner = null;
  room.state.rematchVotes = [];
  room.state.p1.block = false;
  room.state.p2.block = false;
  room.lastAttackAt = { 1: 0, 2: 0 };
  room.swordCombo = { 1: 0, 2: 0 };
  room.punchCombo = { 1: 0, 2: 0 };
  sendState(room);
  room.countdownTimer = setInterval(() => {
    if (!rooms.has(room.code)) { stopTimers(room); return; }
    room.state.countdown--;
    if (room.state.countdown <= 0) {
      clearInterval(room.countdownTimer);
      room.countdownTimer = null;
      room.state.countdown = 0;
      room.state.phase = "fighting";
      sendState(room);
      room.matchTimer = setInterval(() => {
        if (!rooms.has(room.code) || room.state.phase !== "fighting") {
          if (room.matchTimer) clearInterval(room.matchTimer);
          room.matchTimer = null;
          return;
        }
        room.state.time = Math.max(0, room.state.time - 1);
        if (room.state.time === 0) {
          const hp1 = room.state.p1.hp, hp2 = room.state.p2.hp;
          finish(room, hp1 === hp2 ? 0 : (hp1 > hp2 ? 1 : 2));
        } else sendState(room);
      }, 1000);
    } else sendState(room);
  }, 1000);
}
function getPlayer(room, number) { return number === 1 ? room.state.p1 : room.state.p2; }

io.on("connection", socket => {
  socket.on("create-room", () => {
    let code = roomCode();
    while (rooms.has(code)) code = roomCode();
    const room = {
      code, players: [socket.id], state: freshState(),
      countdownTimer: null, matchTimer: null, lastAttackAt: { 1: 0, 2: 0 }, swordCombo: { 1: 0, 2: 0 }, punchCombo: { 1: 0, 2: 0 }
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.room = code;
    socket.data.player = 1;
    socket.emit("room-created", { code });
    sendState(room);
  });

  socket.on("join-room", data => {
    const code = String(data?.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room || room.players.length >= 2 || room.state.phase !== "waiting") {
      socket.emit("room-error", { message: "Room not found or full." });
      return;
    }
    room.players.push(socket.id);
    socket.join(code);
    socket.data.room = code;
    socket.data.player = 2;
    socket.emit("room-joined", { code });
    startMatch(room);
  });

  socket.on("move", data => {
    const room = rooms.get(socket.data.room);
    if (!room || room.state.phase !== "fighting") return;
    const player = getPlayer(room, socket.data.player);
    if (!player || !data) return;
    if (typeof data.x === "number" && Number.isFinite(data.x)) {
      player.x = Math.max(MOVE_MIN, Math.min(MOVE_MAX, data.x));
    }
    player.block = !!data.block;
    sendState(room);
  });

  socket.on("attack", data => {
    const room = rooms.get(socket.data.room);
    const number = socket.data.player;
    if (!room || room.state.phase !== "fighting" || (number !== 1 && number !== 2)) return;
    const kind = data?.kind;
    const attack = ATTACKS[kind];
    if (!attack) return;
    const now = Date.now();
    if (now - (room.lastAttackAt[number] || 0) < attack.cooldown) return;
    room.lastAttackAt[number] = now;
    const me = getPlayer(room, number);
    const opponent = getPlayer(room, number === 1 ? 2 : 1);
    if (!me || !opponent) return;

    const variant = kind === "sword" ? (room.swordCombo[number]++ % 3) : kind === "punch" ? (room.punchCombo[number]++ % 2) : 0;
    io.to(room.code).emit("attack-action", { player: number, kind, variant });
    if (Math.abs(me.x - opponent.x) <= attack.range && !opponent.block) {
      opponent.hp = Math.max(0, opponent.hp - attack.damage);
      const target = number === 1 ? 2 : 1;
      io.to(room.code).emit("hit-effect", { target, kind, hp: opponent.hp });
      if (opponent.hp === 0) finish(room, number);
      else io.to(room.code).emit("hit-reaction", { target, kind, hp: opponent.hp });
    }
    sendState(room);
  });

  socket.on("rematch", () => {
    const room = rooms.get(socket.data.room);
    if (!room || room.state.phase !== "finished" || !room.players.includes(socket.id)) return;
    if (!room.state.rematchVotes.includes(socket.data.player)) room.state.rematchVotes.push(socket.data.player);
    io.to(room.code).emit("rematch-status", { votes: room.state.rematchVotes.length, required: 2 });
    if (room.state.rematchVotes.length === 2) {
      room.state = freshState("waiting");
      startMatch(room);
    }
  });

  socket.on("disconnect", () => {
    const code = socket.data.room;
    if (!code) return;
    const room = rooms.get(code);
    if (room) {
      socket.to(code).emit("opponent-left");
      stopTimers(room);
      rooms.delete(code);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("FIGHT ARENA v0.6 server listening on " + PORT));
