/**
 * 实时同行/猫鼠游戏 WebSocket 房间。
 *
 * 设计取舍：
 * - 纯内存（比赛期够用，重启即清空，不承诺持久）。
 * - 一个 Node 进程承载所有房间，不考虑横向扩容。
 * - 每个房间默认最多 20 人；广播前会检查房间是否存活。
 * - 猫鼠判定：role=cat 的玩家向同房间其他所有玩家广播自己的位置，
 *   role=mouse 的玩家仅向猫广播；猫距离鼠 < radius 时触发 caught 事件。
 *   为了兼容"无 role 普通同行"场景，所有玩家仍会收到广播用于地图展示。
 */

const CATCH_RADIUS = 20; // 米
const MAX_CLIENTS_PER_ROOM = 20;
const PING_INTERVAL_MS = 30_000;
const CLIENT_TIMEOUT_MS = 90_000;
const MAX_FRAME = 1 << 16; // 64KB

const rooms = new Map(); // roomId → Room

function hamming(lat1, lon1, lat2, lon2) {
  // 单位：米
  const R = 6_371_000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function broadcast(roomId, message) {
  const room = rooms.get(roomId);
  if (!room) return;
  const payload = JSON.stringify(message);
  for (const client of room.clients.values()) {
    if (client.ws.readyState === 1 /* OPEN */) client.ws.send(payload);
  }
}

function emitPeers(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  const peers = [];
  for (const [userId, client] of room.clients) {
    peers.push({
      userId,
      name: client.name,
      role: client.role || null,
      pos: client.lastPos
        ? { lng: client.lastPos.lng, lat: client.lastPos.lat, accuracy: client.lastPos.accuracy }
        : null,
    });
  }
  broadcast(roomId, { type: 'peers', roomId, peers });
}

function findRoom(roomId) {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      id: roomId,
      clients: new Map(),
      createdAt: Date.now(),
      catchRadius: CATCH_RADIUS,
      lastCaughtAt: 0,
    };
    rooms.set(roomId, room);
  }
  return room;
}

function pruneRoom(room) {
  if (room.clients.size === 0) {
    rooms.delete(room.id);
  }
}

function handleMessage(ws, roomId, userId, raw) {
  let msg;
  try {
    msg = JSON.parse(raw.toString('utf8'));
  } catch {
    ws.send(JSON.stringify({ type: 'error', code: 'BAD_JSON', message: 'JSON 解析失败' }));
    return;
  }

  const room = findRoom(roomId);
  const client = room.clients.get(userId);
  if (!client) return;
  client.lastSeen = Date.now();

  if (msg.type === 'join') {
    // 客户端连进来后通常会再发一次 join 以同步 role/name
    if (typeof msg.role === 'string' && ['cat', 'mouse', 'normal'].includes(msg.role)) {
      client.role = msg.role;
    }
    if (typeof msg.name === 'string') client.name = msg.name.slice(0, 20);
    emitPeers(roomId);
    return;
  }

  if (msg.type === 'pos') {
    const { lng, lat, accuracy } = msg;
    if (typeof lng === 'number' && typeof lat === 'number') {
      client.lastPos = {
        lng: Math.min(180, Math.max(-180, lng)),
        lat: Math.min(90, Math.max(-90, lat)),
        accuracy: typeof accuracy === 'number' ? Math.max(0, accuracy) : null,
        at: Date.now(),
      };
      // 广播位置给房间内所有人
      broadcast(roomId, {
        type: 'pos',
        roomId,
        userId,
        pos: client.lastPos,
      });

      // 猫鼠判定：双方都检查，不管是谁在动
      const movingRole = client.role;
      if (movingRole === 'cat' || movingRole === 'mouse') {
        const targetRole = movingRole === 'cat' ? 'mouse' : 'cat';
        for (const [otherId, other] of room.clients) {
          if (otherId === userId) continue;
          if (other.role !== targetRole || !other.lastPos) continue;
          const dist = hamming(
            client.lastPos.lat,
            client.lastPos.lng,
            other.lastPos.lat,
            other.lastPos.lng,
          );
          if (dist <= (room.catchRadius ?? CATCH_RADIUS)) {
            const catId = movingRole === 'cat' ? userId : otherId;
            const mouseId = movingRole === 'mouse' ? userId : otherId;
            broadcast(roomId, {
              type: 'caught',
              roomId,
              cat: catId,
              mouse: mouseId,
              distance: Math.round(dist),
              at: Date.now(),
            });
            room.lastCaughtAt = Date.now();
            break;
          }
        }
      }
    }
    return;
  }

  if (msg.type === 'ping') {
    ws.send(JSON.stringify({ type: 'pong', at: Date.now() }));
    return;
  }

  if (msg.type === 'leave') {
    closeClient(roomId, userId, 'peer-left');
  }
}

function closeClient(roomId, userId, reason) {
  const room = rooms.get(roomId);
  if (!room) return;
  const client = room.clients.get(userId);
  if (!client) return;
  room.clients.delete(userId);
  emitPeers(roomId);
  try {
    if (client.ws.readyState === 1 /* OPEN */) {
      client.ws.send(JSON.stringify({ type: 'bye', reason }));
      client.ws.close(1000, reason);
    }
  } catch {
    /* noop */
  }
  pruneRoom(room);
}

/**
 * 给升级到 WebSocket 的请求挂一个房间会话。
 * @param {import('ws').WebSocketServer} wss
 */
export function attachGame(wss) {
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const roomId = decodeURIComponent(url.searchParams.get('room') || 'demo');
    const userId = decodeURIComponent(url.searchParams.get('userId') || Math.random().toString(36).slice(2, 10));

    const room = findRoom(roomId);
    if (room.clients.size >= MAX_CLIENTS_PER_ROOM) {
      ws.close(1008, 'ROOM_FULL');
      return;
    }

    ws._tongluRoomId = roomId;
    ws._tongluUserId = userId;

    const existing = room.clients.get(userId);
    if (existing && existing.ws.readyState !== 3 /* CLOSED */) {
      // 同一用户重连，关掉旧连接
      try { existing.ws.close(1000, 'replaced'); } catch { /* noop */ }
    }

    room.clients.set(userId, {
      ws,
      userId,
      name: `同学${userId.slice(-4)}`,
      role: null,
      lastPos: null,
      lastSeen: Date.now(),
      joinedAt: Date.now(),
    });

    ws.send(
      JSON.stringify({
        type: 'hello',
        roomId,
        userId,
        peers: Array.from(room.clients.entries()).map(([u, c]) => ({
          userId: u,
          name: c.name,
          role: c.role || null,
          pos: c.lastPos
            ? { lng: c.lastPos.lng, lat: c.lastPos.lat, accuracy: c.lastPos.accuracy }
            : null,
        })),
      }),
    );
    emitPeers(roomId);

    ws.on('message', (raw) => handleMessage(ws, roomId, userId, raw));
    ws.on('close', () => closeClient(roomId, userId, 'socket-close'));
    ws.on('error', () => closeClient(roomId, userId, 'socket-error'));
  });

  // 房间清理 + 超时踢
  setInterval(() => {
    const now = Date.now();
    for (const [roomId, room] of rooms) {
      for (const [userId, client] of room.clients) {
        if (now - client.lastSeen > CLIENT_TIMEOUT_MS) {
          closeClient(roomId, userId, 'timeout');
        } else if (client.ws.readyState !== 1) {
          closeClient(roomId, userId, 'bad-state');
        }
      }
    }
  }, PING_INTERVAL_MS);
}

export const _internals = { rooms, MAX_FRAME };
