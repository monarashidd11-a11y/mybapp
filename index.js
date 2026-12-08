const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);

const PORT = process.env.PORT || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || '*';

const allowedOrigins =
  CLIENT_ORIGIN === '*'
    ? true
    : CLIENT_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true
  })
);
app.use(express.json());

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true
  }
});

const USERS_FILE = path.join(__dirname, 'users.json');

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function loadUsers() {
  if (!fs.existsSync(USERS_FILE)) {
    const initialData = {
      users: [
        {
          id: 'admin-1',
          username: 'admin',
          passwordHash: hashPassword('admin123'),
          role: 'admin',
          status: 'approved'
        }
      ]
    };
    fs.writeFileSync(USERS_FILE, JSON.stringify(initialData, null, 2), 'utf8');
    return initialData;
  }

  try {
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.users || !Array.isArray(parsed.users)) {
      return { users: [] };
    }
    return parsed;
  } catch (err) {
    console.error('Error reading users.json:', err);
    return { users: [] };
  }
}

function saveUsers(data) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

// Ensure initial users.json exists on startup
loadUsers();

app.get('/api/health', (req, res) => {
  res.json({ ok: true, status: 'Server is running' });
});

app.post('/api/register', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';

  if (!cleanUsername || !password || typeof password !== 'string') {
    return res.status(400).json({ message: 'ناڤێ بکارهێنەری و پاسۆرد پێدڤینە.' });
  }

  const db = loadUsers();
  const exists = db.users.some(
    (u) => u.username.toLowerCase() === cleanUsername.toLowerCase()
  );

  if (exists) {
    return res.status(409).json({ message: 'ئەڤ ناڤێ بکارهێنەری بەرێ هەیە.' });
  }

  const newUser = {
    id: crypto.randomUUID(),
    username: cleanUsername,
    passwordHash: hashPassword(password),
    role: 'user',
    status: 'pending'
  };

  db.users.push(newUser);
  saveUsers(db);

  return res.status(201).json({
    message: 'داخوازا تۆمارکرنێ هاتە هنارتن؛ دڤێت ئەدمین پەسەند بکەت.',
    user: {
      id: newUser.id,
      username: newUser.username,
      role: newUser.role,
      status: newUser.status
    }
  });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';

  if (!cleanUsername || !password || typeof password !== 'string') {
    return res.status(400).json({ message: 'ناڤێ بکارهێنەری و پاسۆرد پێدڤینە.' });
  }

  const db = loadUsers();
  const user = db.users.find(
    (u) => u.username.toLowerCase() === cleanUsername.toLowerCase()
  );

  if (!user || user.passwordHash !== hashPassword(password)) {
    return res.status(401).json({ message: 'ناڤێ بکارهێنەری یان پاسۆرد خەلەتە.' });
  }

  if (user.status !== 'approved') {
    return res.status(403).json({
      message: 'هەژمارا تە هێشتا ژ لایێ ئەدمینی ڤە نەهاتیە پەسەندکرن.'
    });
  }

  return res.json({
    message: 'ب سەرکەفتی چوویتە ژوورێ.',
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      status: user.status
    }
  });
});

app.post('/api/change-password', (req, res) => {
  const { username, currentPassword, newPassword } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';

  if (!cleanUsername || !currentPassword || !newPassword) {
    return res.status(400).json({ message: 'هەموو خانەیان تژی بکە.' });
  }

  const db = loadUsers();
  const user = db.users.find(
    (u) => u.username.toLowerCase() === cleanUsername.toLowerCase()
  );

  if (!user || user.passwordHash !== hashPassword(currentPassword)) {
    return res.status(401).json({ message: 'پاسۆردێ نها خەلەتە.' });
  }

  user.passwordHash = hashPassword(newPassword);
  saveUsers(db);

  return res.json({ message: 'پاسۆرد ب سەرکەفتی هاتە گۆڕین.' });
});

app.get('/api/admin/users', (req, res) => {
  const db = loadUsers();
  const safeUsers = db.users.map((u) => ({
    id: u.id,
    username: u.username,
    role: u.role,
    status: u.status
  }));
  res.json({ users: safeUsers });
});

app.post('/api/admin/approve', (req, res) => {
  const { userId } = req.body || {};
  const db = loadUsers();
  const user = db.users.find((u) => u.id === userId);

  if (!user) {
    return res.status(404).json({ message: 'بکارهێنەر نەهاتە دیتن.' });
  }

  user.status = 'approved';
  saveUsers(db);

  io.emit('users-updated');
  return res.json({ message: 'بکارهێنەر هاتە پەسەندکرن.' });
});

app.post('/api/admin/reject', (req, res) => {
  const { userId } = req.body || {};
  const db = loadUsers();
  const user = db.users.find((u) => u.id === userId);

  if (!user) {
    return res.status(404).json({ message: 'بکارهێنەر نەهاتە دیتن.' });
  }

  user.status = 'rejected';
  saveUsers(db);

  io.emit('users-updated');
  return res.json({ message: 'داخوازا بکارهێنەری هاتە ڕەتکرن.' });
});

app.delete('/api/admin/users/:id', (req, res) => {
  const { id } = req.params;
  const db = loadUsers();
  const target = db.users.find((u) => u.id === id);

  if (!target) {
    return res.status(404).json({ message: 'بکارهێنەر نەهاتە دیتن.' });
  }

  if (target.role === 'admin') {
    return res.status(400).json({ message: 'هەژمارا ئەدمینی ناهێتە ژێبرن.' });
  }

  db.users = db.users.filter((u) => u.id !== id);
  saveUsers(db);

  io.emit('users-updated');
  return res.json({ message: 'بکارهێنەر هاتە ژێبرن.' });
});

// Online users & Socket.io real-time chat + WebRTC signaling
const onlineUsers = new Map(); // socket.id -> { id, username, role }

function broadcastOnlineUsers() {
  const list = Array.from(onlineUsers.values());
  io.emit('online-users', list);
}

io.on('connection', (socket) => {
  socket.on('user-online', (userInfo) => {
    if (!userInfo || !userInfo.username) return;
    onlineUsers.set(socket.id, {
      id: userInfo.id || socket.id,
      username: userInfo.username,
      role: userInfo.role || 'user'
    });
    broadcastOnlineUsers();
  });

  socket.on('public-message', (payload) => {
    const sender = onlineUsers.get(socket.id);
    if (!sender || !payload || !payload.text) return;

    io.emit('public-message', {
      id: crypto.randomUUID(),
      from: sender.username,
      text: String(payload.text).trim(),
      timestamp: new Date().toISOString()
    });
  });

  socket.on('private-message', (payload) => {
    const sender = onlineUsers.get(socket.id);
    if (!sender || !payload || !payload.to || !payload.text) return;

    const messageData = {
      id: crypto.randomUUID(),
      from: sender.username,
      to: payload.to,
      text: String(payload.text).trim(),
      timestamp: new Date().toISOString()
    };

    // Send to matching online recipient socket(s) and back to sender
    for (const [sockId, info] of onlineUsers.entries()) {
      if (info.username === payload.to || sockId === socket.id) {
        io.to(sockId).emit('private-message', messageData);
      }
    }
  });

  // WebRTC signaling events
  socket.on('webrtc-offer', ({ to, offer, callType }) => {
    const sender = onlineUsers.get(socket.id);
    if (!sender || !to || !offer) return;
    for (const [sockId, info] of onlineUsers.entries()) {
      if (info.username === to) {
        io.to(sockId).emit('webrtc-offer', {
          from: sender.username,
          offer,
          callType: callType || 'video'
        });
      }
    }
  });

  socket.on('webrtc-answer', ({ to, answer }) => {
    const sender = onlineUsers.get(socket.id);
    if (!sender || !to || !answer) return;
    for (const [sockId, info] of onlineUsers.entries()) {
      if (info.username === to) {
        io.to(sockId).emit('webrtc-answer', {
          from: sender.username,
          answer
        });
      }
    }
  });

  socket.on('webrtc-ice-candidate', ({ to, candidate }) => {
    const sender = onlineUsers.get(socket.id);
    if (!sender || !to || !candidate) return;
    for (const [sockId, info] of onlineUsers.entries()) {
      if (info.username === to) {
        io.to(sockId).emit('webrtc-ice-candidate', {
          from: sender.username,
          candidate
        });
      }
    }
  });

  socket.on('webrtc-end-call', ({ to }) => {
    const sender = onlineUsers.get(socket.id);
    if (!sender || !to) return;
    for (const [sockId, info] of onlineUsers.entries()) {
      if (info.username === to) {
        io.to(sockId).emit('webrtc-end-call', { from: sender.username });
      }
    }
  });

  socket.on('disconnect', () => {
    if (onlineUsers.has(socket.id)) {
      onlineUsers.delete(socket.id);
      broadcastOnlineUsers();
    }
  });
});

server.listen(PORT, () => console.log('Server running on http://localhost:' + PORT));