import React, { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Send,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Mic,
  MicOff,
  Trash2,
  ShieldCheck,
  UserCheck,
  UserX,
  LogOut,
  Users,
  MessageSquare,
  KeyRound,
  UserPlus,
  LogIn
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

const ICE_SERVERS = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

export default function App() {
  const [authMode, setAuthMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [loadingAuth, setLoadingAuth] = useState(false);

  const [token, setToken] = useState(() => localStorage.getItem('chat_token') || '');
  const [currentUser, setCurrentUser] = useState(() => {
    const raw = localStorage.getItem('chat_user');
    return raw ? JSON.parse(raw) : null;
  });

  const [users, setUsers] = useState([]);
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [activeTarget, setActiveTarget] = useState({ type: 'room', id: 'general', name: 'ژوورا گشتی' });

  const [messagesByChat, setMessagesByChat] = useState({});
  const [messageInput, setMessageInput] = useState('');

  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState('');

  // WebRTC state
  const [callState, setCallState] = useState('idle'); // idle | calling | incoming | connected
  const [callType, setCallType] = useState('video'); // video | audio
  const [incomingCallData, setIncomingCallData] = useState(null);
  const [remoteUserId, setRemoteUserId] = useState(null);
  const [remoteSocketId, setRemoteSocketId] = useState(null);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);

  const socketRef = useRef(null);
  const peerRef = useRef(null);
  const localStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const messagesEndRef = useRef(null);

  const getChatKey = (target) => {
    if (!target) return 'room:general';
    return target.type === 'room' ? `room:${target.id}` : `dm:${target.id}`;
  };

  const activeChatKey = getChatKey(activeTarget);
  const activeMessages = messagesByChat[activeChatKey] || [];

  const fetchUsers = async (authToken = token) => {
    if (!authToken) return;
    try {
      const res = await fetch(`${API_URL}/api/users`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setUsers(data);
    } catch (err) {
      console.error('Failed to fetch users:', err);
    }
  };

  const cleanupMediaAndPeer = () => {
    if (peerRef.current) {
      peerRef.current.close();
      peerRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    pendingCandidatesRef.current = [];
    setCallState('idle');
    setIncomingCallData(null);
    setRemoteUserId(null);
    setRemoteSocketId(null);
    setMicEnabled(true);
    setCamEnabled(true);
  };

  useEffect(() => {
    if (!token || !currentUser) return;

    fetchUsers(token);

    const socket = io(API_URL);
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('register_socket', currentUser.id);
      socket.emit('join_room', 'general');
    });

    socket.on('online_users', (ids) => {
      setOnlineUserIds(ids || []);
    });

    socket.on('users_updated', () => {
      fetchUsers(token);
    });

    socket.on('receive_message', (msg) => {
      const key = msg.roomId
        ? `room:${msg.roomId}`
        : `dm:${msg.senderId === currentUser.id ? msg.receiverId : msg.senderId}`;

      setMessagesByChat((prev) => {
        const list = prev[key] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [key]: [...list, msg] };
      });
    });

    socket.on('message_deleted', (messageId) => {
      setMessagesByChat((prev) => {
        const next = {};
        for (const [k, list] of Object.entries(prev)) {
          next[k] = list.filter((m) => m.id !== messageId);
        }
        return next;
      });
    });

    socket.on('incoming_call', ({ fromSocketId, fromUser, offer, callType: incomingType }) => {
      setIncomingCallData({ fromSocketId, fromUser, offer, callType: incomingType || 'video' });
      setCallType(incomingType || 'video');
      setRemoteUserId(fromUser?.id || null);
      setRemoteSocketId(fromSocketId);
      setCallState('incoming');
    });

    socket.on('call_answered', async ({ answer }) => {
      if (peerRef.current && answer) {
        await peerRef.current.setRemoteDescription(new RTCSessionDescription(answer));
        for (const cand of pendingCandidatesRef.current) {
          await peerRef.current.addIceCandidate(new RTCIceCandidate(cand));
        }
        pendingCandidatesRef.current = [];
        setCallState('connected');
      }
    });

    socket.on('ice_candidate', async ({ candidate }) => {
      if (!candidate) return;
      if (peerRef.current && peerRef.current.remoteDescription) {
        await peerRef.current.addIceCandidate(new RTCIceCandidate(candidate));
      } else {
        pendingCandidatesRef.current.push(candidate);
      }
    });

    socket.on('call_ended', () => {
      cleanupMediaAndPeer();
    });

    return () => {
      cleanupMediaAndPeer();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, currentUser?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, activeChatKey]);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    setLoadingAuth(true);

    try {
      const endpoint = authMode === 'login' ? '/api/login' : '/api/register';
      const res = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();

      if (!res.ok) {
        setAuthError(data.message || 'هەڵەیەک ڕوو دا');
        return;
      }

      if (authMode === 'register') {
        setAuthSuccess(data.message || 'هەژمارا تە هاتە تۆمارکرن.');
        setUsername('');
        setPassword('');
        setAuthMode('login');
        return;
      }

      localStorage.setItem('chat_token', data.token);
      localStorage.setItem('chat_user', JSON.stringify(data.user));
      setToken(data.token);
      setCurrentUser(data.user);
      setUsername('');
      setPassword('');
    } catch {
      setAuthError('پەیوەندی ب سێرڤەری ڤە چێنەبوو (localhost:5000)');
    } finally {
      setLoadingAuth(false);
    }
  };

  const handleLogout = () => {
    cleanupMediaAndPeer();
    localStorage.removeItem('chat_token');
    localStorage.removeItem('chat_user');
    setToken('');
    setCurrentUser(null);
    setUsers([]);
    setMessagesByChat({});
  };

  const handleToggleApprove = async (userId, nextApproved) => {
    try {
      const res = await fetch(`${API_URL}/api/admin/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ userId, isApproved: nextApproved })
      });
      if (res.ok) {
        fetchUsers(token);
      }
    } catch (err) {
      console.error('Approval error:', err);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordStatus('');
    try {
      const res = await fetch(`${API_URL}/api/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json();
      if (!res.ok) {
        setPasswordStatus(data.message || 'نەهاتە گۆڕین');
        return;
      }
      setPasswordStatus(data.message || 'پاسۆرد هاتە گۆڕین');
      setCurrentPassword('');
      setNewPassword('');
    } catch {
      setPasswordStatus('کێشە د پەیوەندیا سێرڤەری دا');
    }
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    const text = messageInput.trim();
    if (!text || !socketRef.current || !currentUser) return;

    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      senderId: currentUser.id,
      senderName: currentUser.username,
      text,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      ...(activeTarget.type === 'room'
        ? { roomId: activeTarget.id }
        : { receiverId: activeTarget.id })
    };

    socketRef.current.emit('send_message', msg);
    setMessageInput('');
  };

  const handleDeleteMessage = (messageId) => {
    if (!socketRef.current) return;
    socketRef.current.emit('delete_message', {
      messageId,
      ...(activeTarget.type === 'room'
        ? { roomId: activeTarget.id }
        : { receiverId: activeTarget.id })
    });
  };

  const createPeerConnection = (targetSocketId) => {
    const pc = new RTCPeerConnection(ICE_SERVERS);

    pc.onicecandidate = (event) => {
      if (event.candidate && socketRef.current && targetSocketId) {
        socketRef.current.emit('ice_candidate', {
          toSocketId: targetSocketId,
          candidate: event.candidate
        });
      }
    };

    pc.ontrack = (event) => {
      if (remoteVideoRef.current && event.streams[0]) {
        remoteVideoRef.current.srcObject = event.streams[0];
      }
    };

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current);
      });
    }

    peerRef.current = pc;
    return pc;
  };

  const startCall = async (targetUser, mode) => {
    if (!targetUser || !socketRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video'
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;

      setCallType(mode);
      setRemoteUserId(targetUser.id);
      setCallState('calling');

      const pc = createPeerConnection(null);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socketRef.current.emit('call_user', {
        toUserId: targetUser.id,
        offer,
        fromUser: { id: currentUser.id, username: currentUser.username },
        callType: mode
      });
    } catch (err) {
      console.error('Media access failed:', err);
      cleanupMediaAndPeer();
    }
  };

  const acceptIncomingCall = async () => {
    if (!incomingCallData || !socketRef.current) return;
    try {
      const mode = incomingCallData.callType || 'video';
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video'
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;

      const pc = createPeerConnection(incomingCallData.fromSocketId);
      await pc.setRemoteDescription(new RTCSessionDescription(incomingCallData.offer));

      for (const cand of pendingCandidatesRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      }
      pendingCandidatesRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      socketRef.current.emit('answer_call', {
        toSocketId: incomingCallData.fromSocketId,
        answer
      });

      setRemoteSocketId(incomingCallData.fromSocketId);
      setCallState('connected');
      setIncomingCallData(null);
    } catch (err) {
      console.error('Accept call failed:', err);
      cleanupMediaAndPeer();
    }
  };

  const hangUpCall = () => {
    if (socketRef.current && remoteSocketId) {
      socketRef.current.emit('end_call', { toSocketId: remoteSocketId });
    }
    cleanupMediaAndPeer();
  };

  const toggleMic = () => {
    if (!localStreamRef.current) return;
    const next = !micEnabled;
    localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = next));
    setMicEnabled(next);
  };

  const toggleCam = () => {
    if (!localStreamRef.current) return;
    const next = !camEnabled;
    localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = next));
    setCamEnabled(next);
  };

  if (!token || !currentUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-6">
          <div className="text-center space-y-1">
            <h1 className="text-2xl font-bold text-indigo-400">MYBAPP Chat</h1>
            <p className="text-sm text-slate-400">
              {authMode === 'login' ? 'بچۆ ژوورێ ب هەژمارا خۆ' : 'هەژمارەکا نوو تۆمار بکە'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 bg-slate-800/70 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setAuthError('');
                setAuthSuccess('');
              }}
              className={`flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition ${
                authMode === 'login' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <LogIn className="w-4 h-4" />
              چوونە ژوور
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('register');
                setAuthError('');
                setAuthSuccess('');
              }}
              className={`flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition ${
                authMode === 'register' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              تۆمارکرن
            </button>
          </div>

          {authError && (
            <div className="bg-red-500/15 border border-red-500/40 text-red-300 text-sm p-3 rounded-xl">
              {authError}
            </div>
          )}
          {authSuccess && (
            <div className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-sm p-3 rounded-xl">
              {authSuccess}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">ناڤێ بکارهێنەری</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">پاسۆرد</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loadingAuth}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium py-2.5 rounded-xl transition"
            >
              {loadingAuth
                ? 'چاوەڕێ بە...'
                : authMode === 'login'
                ? 'چوونە ژوورێ'
                : 'ناردنا داخوازا هەژمارێ'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const approvedUsers = users.filter((u) => u.isApproved || u.role === 'admin');
  const selectedDmUser =
    activeTarget.type === 'dm' ? users.find((u) => u.id === activeTarget.id) : null;

  return (
    <div className="h-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 bg-slate-900 border-b border-slate-800 px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-bold text-indigo-400 text-lg">MYBAPP</span>
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300">
            {currentUser.username} ({currentUser.role})
          </span>
        </div>

        <div className="flex items-center gap-2">
          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={() => setShowAdminPanel((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                showAdminPanel
                  ? 'bg-indigo-600 border-indigo-500 text-white'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              ئەدمین
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setShowPasswordModal((v) => !v);
              setPasswordStatus('');
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700"
          >
            <KeyRound className="w-4 h-4" />
            پاسۆرد
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/30"
          >
            <LogOut className="w-4 h-4" />
            دەرکەڤتن
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0">
        {/* Sidebar */}
        <aside className="w-72 bg-slate-900/70 border-r border-slate-800 flex flex-col shrink-0">
          <div className="p-3 border-b border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTarget({ type: 'room', id: 'general', name: 'ژوورا گشتی' })}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                activeTarget.type === 'room' && activeTarget.id === 'general'
                  ? 'bg-indigo-600 text-white'
                  : 'hover:bg-slate-800 text-slate-300'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              ژوورا گشتی
            </button>
          </div>

          <div className="px-4 pt-3 pb-1 text-xs font-semibold text-slate-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            بکارهێنەرێن پەسەندکری ({approvedUsers.length})
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {approvedUsers.length === 0 ? (
              <p className="text-xs text-slate-500 px-3 py-2">هیچ بکارهێنەرەکێ دی نینە</p>
            ) : (
              approvedUsers.map((u) => {
                const isOnline = onlineUserIds.includes(u.id);
                const isSelected = activeTarget.type === 'dm' && activeTarget.id === u.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setActiveTarget({ type: 'dm', id: u.id, name: u.username })}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm transition ${
                      isSelected ? 'bg-indigo-600 text-white' : 'hover:bg-slate-800 text-slate-200'
                    }`}
                  >
                    <span className="truncate">{u.username}</span>
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        isOnline ? 'bg-emerald-400' : 'bg-slate-600'
                      }`}
                      title={isOnline ? 'Online' : 'Offline'}
                    />
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Chat Area */}
        <main className="flex-1 flex flex-col min-w-0 bg-slate-950">
          {/* Chat Header */}
          <div className="h-14 border-b border-slate-800 px-4 flex items-center justify-between bg-slate-900/40 shrink-0">
            <div>
              <h2 className="font-semibold text-sm">{activeTarget.name}</h2>
              <p className="text-xs text-slate-400">
                {activeTarget.type === 'room'
                  ? 'چاتا گشتی بۆ هەموویان'
                  : onlineUserIds.includes(activeTarget.id)
                  ? 'ئۆنلاین'
                  : 'ئۆفلاین'}
              </p>
            </div>

            {activeTarget.type === 'dm' && selectedDmUser && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startCall(selectedDmUser, 'audio')}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
                  title="پەیوەندیا دەنگی"
                >
                  <Phone className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => startCall(selectedDmUser, 'video')}
                  className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white"
                  title="پەیوەندیا ڤیدیۆیی"
                >
                  <Video className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {activeMessages.map((m) => {
              const isMine = m.senderId === currentUser.id;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col max-w-md ${
                    isMine ? 'ml-auto items-end' : 'mr-auto items-start'
                  }`}
                >
                  <div className="text-[11px] text-slate-400 mb-1 px-1">
                    {m.senderName} • {m.time}
                  </div>
                  <div
                    className={`group relative px-4 py-2.5 rounded-2xl text-sm break-words ${
                      isMine
                        ? 'bg-indigo-600 text-white rounded-br-sm'
                        : 'bg-slate-800 text-slate-100 rounded-bl-sm'
                    }`}
                  >
                    <span>{m.text}</span>
                    {isMine && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(m.id)}
                        className="ml-2 inline-flex align-middle opacity-70 hover:opacity-100 text-red-200"
                        title="ژێبرنا نامەی"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {/* Message Input */}
          <form
            onSubmit={handleSendMessage}
            className="p-3 border-t border-slate-800 bg-slate-900/50 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              placeholder="نامەیەک بنڤیسە..."
              className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-xl flex items-center gap-1.5 text-sm font-medium"
            >
              <Send className="w-4 h-4" />
              هنارتن
            </button>
          </form>
        </main>
      </div>

      {/* Admin Panel Modal */}
      {showAdminPanel && currentUser.role === 'admin' && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-40">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-400" />
                رێڤەبرنا بکارهێنەران
              </h3>
              <button
                type="button"
                onClick={() => setShowAdminPanel(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                گرتن
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto space-y-2">
              {users.length === 0 ? (
                <p className="text-sm text-slate-400">هیچ بکارهێنەرەکێ دی تۆمار نەبوویە.</p>
              ) : (
                users.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between bg-slate-800/80 px-3.5 py-2.5 rounded-xl"
                  >
                    <div>
                      <div className="text-sm font-medium">{u.username}</div>
                      <div className="text-xs text-slate-400">
                        {u.isApproved ? 'پەسەندکری' : 'ل هیڤیا پەسەندکرنێ'}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleApprove(u.id, !u.isApproved)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                        u.isApproved
                          ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      }`}
                    >
                      {u.isApproved ? (
                        <>
                          <UserX className="w-3.5 h-3.5" />
                          هەڵوەشاندن
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          پەسەند بکە
                        </>
                      )}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-40">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">گۆڕینا پاسۆردی</h3>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                گرتن
              </button>
            </div>

            {passwordStatus && (
              <div className="text-xs bg-slate-800 border border-slate-700 text-indigo-300 p-2.5 rounded-xl">
                {passwordStatus}
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-3">
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="پاسۆردێ نها"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm"
                required
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="پاسۆردێ نوو (ل ٤ پیتان زێدەتر)"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm"
                required
              />
              <button
                type="submit"
                className="w-full bg-indigo-600 hover:bg-indigo-500 text-white py-2 rounded-xl text-sm font-medium"
              >
                خەزنکرنا پاسۆردێ نوو
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Incoming Call Modal */}
      {callState === 'incoming' && incomingCallData && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 max-w-sm w-full text-center space-y-4">
            <h3 className="text-lg font-bold">پەیوەندی دهێت</h3>
            <p className="text-sm text-slate-300">
              <span className="font-semibold text-indigo-400">
                {incomingCallData.fromUser?.username || 'بکارهێنەر'}
              </span>{' '}
              پەیوەندیەکا {incomingCallData.callType === 'video' ? 'ڤیدیۆیی' : 'دەنگی'} دکەت.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={acceptIncomingCall}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium"
              >
                قبوول بکە
              </button>
              <button
                type="button"
                onClick={hangUpCall}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-medium"
              >
                رەد بکە
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active / Calling Overlay */}
      {(callState === 'calling' || callState === 'connected') && (
        <div className="fixed inset-0 bg-slate-950/95 flex flex-col justify-between p-4 z-50">
          <div className="text-center pt-2">
            <div className="text-sm font-semibold text-indigo-400">
              {callState === 'calling' ? 'دەنگ لێ دهێت...' : 'پەیوەندی یێ چالاکە'}
            </div>
          </div>

          <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4 my-4 items-center">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full max-h-[70vh] object-cover rounded-2xl bg-slate-900 border border-slate-800"
            />
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full max-h-[70vh] object-cover rounded-2xl bg-slate-900 border border-slate-800"
            />
          </div>

          <div className="flex items-center justify-center gap-4 pb-2">
            <button
              type="button"
              onClick={toggleMic}
              className={`p-3.5 rounded-full ${
                micEnabled ? 'bg-slate-800 text-white' : 'bg-amber-600 text-white'
              }`}
              title={micEnabled ? 'بێدەنگ بکە' : 'مایک ڤەکە'}
            >
              {micEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>

            {callType === 'video' && (
              <button
                type="button"
                onClick={toggleCam}
                className={`p-3.5 rounded-full ${
                  camEnabled ? 'bg-slate-800 text-white' : 'bg-amber-600 text-white'
                }`}
                title={camEnabled ? 'کامێرێ بگرە' : 'کامێرێ ڤەکە'}
              >
                {camEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
              </button>
            )}

            <button
              type="button"
              onClick={hangUpCall}
              className="p-3.5 rounded-full bg-red-600 hover:bg-red-500 text-white"
              title="بڕینا پەیوەندیێ"
            >
              <PhoneOff className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
