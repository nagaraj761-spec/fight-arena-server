
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(express.static("public"));

const rooms = new Map();

// Generate unique room code
function generateRoomCode() {
  return Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase();
}

// Create initial game state
function createGameState() {
  return {
    p1: {
      x: -3,
      hp: 100,
      block: false
    },
    p2: {
      x: 3,
      hp: 100,
      block: false
    },
    time: 99,
    finished: false,
    winner: null
  };
}

// Send updated state to both players
function sendState(room) {
  io.to(room.code).emit("state", room.state);
}

// Get current player
function getPlayer(room, playerNumber) {
  return playerNumber === 1
    ? room.state.p1
    : room.state.p2;
}

// Socket connection
io.on("connection", socket => {

  console.log("Player connected:", socket.id);

  // CREATE ROOM
  socket.on("create-room", () => {

    let roomCode = generateRoomCode();

    while (rooms.has(roomCode)) {
      roomCode = generateRoomCode();
    }

    const room = {
      code: roomCode,
      players: [socket.id],
      state: createGameState()
    };

    rooms.set(roomCode, room);

    socket.join(roomCode);
    socket.data.room = roomCode;
    socket.data.player = 1;

    socket.emit("room-created", {
      code: roomCode
    });

    sendState(room);

    console.log("Room created:", roomCode);
  });

  // JOIN ROOM
  socket.on("join-room", data => {

    const roomCode = String(data?.code || "")
      .trim()
      .toUpperCase();

    const room = rooms.get(roomCode);

    if (!room || room.players.length >= 2) {
      socket.emit("room-error", {
        message: "Room not found or full."
      });
      return;
    }

    room.players.push(socket.id);

    socket.join(roomCode);

    socket.data.room = roomCode;
    socket.data.player = 2;

    socket.emit("room-joined", {
      code: roomCode
    });

    sendState(room);

    console.log("Player 2 joined:", roomCode);
  });

  // PLAYER MOVEMENT
  socket.on("move", data => {

    const room = rooms.get(socket.data.room);

    if (!room || room.state.finished) return;

    const player = getPlayer(
      room,
      socket.data.player
    );

    if (!player || !data) return;

    if (typeof data.x === "number" &&
        Number.isFinite(data.x)) {

      player.x = Math.max(
        -7.5,
        Math.min(7.5, data.x)
      );
    }

    player.block = !!data.block;

    sendState(room);
  });

  // ATTACK SYSTEM
  socket.on("attack", data => {

    const room = rooms.get(socket.data.room);

    if (!room || room.state.finished) return;

    const playerNumber = socket.data.player;

    if (playerNumber !== 1 && playerNumber !== 2) {
      return;
    }

    const me = getPlayer(room, playerNumber);

    const opponent = getPlayer(
      room,
      playerNumber === 1 ? 2 : 1
    );

    if (!me || !opponent) return;

    // Attack only when opponent is nearby
    const distance = Math.abs(me.x - opponent.x);

    if (distance < 2.25 && !opponent.block) {

      const damage = data?.kind === "kick" ? 12 : 8;

      opponent.hp = Math.max(
        0,
        opponent.hp - damage
      );

      // GAME OVER
      if (opponent.hp === 0) {

        room.state.finished = true;
        room.state.winner = playerNumber;

        console.log(
          "Winner: Player",
          playerNumber,
          "Room:",
          room.code
        );
      }
    }

    sendState(room);
  });

  // RESET / REMATCH
  socket.on("reset", () => {

    const room = rooms.get(socket.data.room);

    if (!room) return;

    if (!room.players.includes(socket.id)) return;

    room.state = createGameState();

    sendState(room);

    console.log("Match reset:", room.code);
  });

  // PLAYER DISCONNECT
  socket.on("disconnect", () => {

    const roomCode = socket.data.room;

    if (!roomCode) return;

    const room = rooms.get(roomCode);

    if (room) {

      socket.to(roomCode).emit("opponent-left");

      rooms.delete(roomCode);

      console.log("Room closed:", roomCode);
    }

    console.log("Player disconnected:", socket.id);
  });

});

// START SERVER
const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log(
    "FIGHT ARENA server running on port " + PORT
  );
});
