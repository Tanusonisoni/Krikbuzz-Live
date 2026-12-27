import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, MessageCircle, Send } from 'lucide-react';
import ConnectionBadge from '../components/ConnectionBadge.jsx';
import Panel from '../components/Panel.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api, errorMessage, liveSocketUrl } from '../services/api.js';
import { connectLiveMatch } from '../services/liveSocket.mjs';

function appendMessage(messages, message) {
  if (messages.some((item) => item.id === message.id)) return messages;
  return [...messages, message].slice(-100);
}

function mergeMessages(current, incoming) {
  const unique = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) unique.set(item.id, item);
  return [...unique.values()]
    .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime())
    .slice(-100);
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export default function FanChatPage() {
  const { matchId: routeMatchId } = useParams();
  const navigate = useNavigate();
  const { user, token } = useAuth();
  const [matches, setMatches] = useState([]);
  const [match, setMatch] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [pageError, setPageError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [sendError, setSendError] = useState('');
  const [sending, setSending] = useState(false);
  const [connection, setConnection] = useState('disconnected');
  const messagesEndRef = useRef(null);
  const activeMatchIdRef = useRef(null);

  useEffect(() => {
    let active = true;
    let selectedMatchId = null;
    activeMatchIdRef.current = null;
    setLoading(true);
    setHistoryLoaded(false);
    setPageError('');
    setHistoryError('');
    setSendError('');
    setSending(false);
    setText('');
    setMessages([]);

    async function loadChat() {
      try {
        const { data: matchData } = await api.get('/matches');
        if (!Array.isArray(matchData)) throw new Error('The match service returned an invalid response.');
        const selected = routeMatchId
          ? matchData.find((item) => item.matchId === routeMatchId)
          : matchData.find((item) => item.matchId === 'demo') || matchData[0];
        if (!selected) throw new Error(routeMatchId ? 'That match could not be found.' : 'No matches are available right now.');
        selectedMatchId = selected.matchId;
        activeMatchIdRef.current = selectedMatchId;
        const { data: chatData } = await api.get(`/matches/${encodeURIComponent(selected.matchId)}/chat`, { params: { limit: 100 } });
        if (!Array.isArray(chatData.chats)) throw new Error('The chat service returned an invalid message history.');
        if (!active) return;
        setMatches(matchData);
        setMatch(selected);
        setMessages(chatData.chats);
        setHistoryLoaded(true);
      } catch (error) {
        if (active) setPageError(errorMessage(error));
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadChat();
    return () => {
      active = false;
      if (activeMatchIdRef.current === selectedMatchId) activeMatchIdRef.current = null;
    };
  }, [routeMatchId]);

  const receiveEvent = useCallback((event) => {
    if (event.type === 'chat' && event.chat) {
      setMessages((current) => appendMessage(current, event.chat));
    }
  }, []);

  const refreshHistory = useCallback(async (selectedMatchId) => {
    try {
      const { data } = await api.get(`/matches/${encodeURIComponent(selectedMatchId)}/chat`, { params: { limit: 100 } });
      if (!Array.isArray(data.chats)) throw new Error('The chat service returned an invalid message history.');
      if (activeMatchIdRef.current !== selectedMatchId) return;
      setMessages((current) => mergeMessages(current, data.chats));
      setHistoryError('');
    } catch (error) {
      if (activeMatchIdRef.current === selectedMatchId) setHistoryError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    if (!match?.matchId || !historyLoaded || !token || user?.role !== 'fan') {
      setConnection('disconnected');
      return undefined;
    }
    let active = true;
    const live = connectLiveMatch({
      url: liveSocketUrl(match.matchId, null),
      token,
      onEvent: (event) => { if (active) receiveEvent(event); },
      onStatus: (status) => {
        if (!active) return;
        setConnection(status);
        if (status === 'connected') void refreshHistory(match.matchId);
      },
    });
    return () => {
      active = false;
      live.close();
    };
  }, [historyLoaded, match?.matchId, receiveEvent, refreshHistory, token, user?.role]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages]);

  async function sendMessage(event) {
    event.preventDefault();
    const message = text.trim();
    if (!message || !match?.matchId || user?.role !== 'fan' || sending) return;
    const sentForMatch = match.matchId;
    setSending(true);
    setSendError('');
    try {
      const { data } = await api.post(`/matches/${encodeURIComponent(sentForMatch)}/chat`, { text: message });
      if (activeMatchIdRef.current !== sentForMatch) return;
      if (!data.chat || typeof data.chat.id !== 'string') throw new Error('The chat service did not confirm the message.');
      setMessages((current) => appendMessage(current, data.chat));
      setText('');
    } catch (error) {
      if (activeMatchIdRef.current === sentForMatch) setSendError(errorMessage(error));
    } finally {
      if (activeMatchIdRef.current === sentForMatch) setSending(false);
    }
  }

  function changeMatch(nextMatchId) {
    navigate(`/matches/${encodeURIComponent(nextMatchId)}/chat`);
  }

  return <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
    <Link to={match ? `/matches/${encodeURIComponent(match.matchId)}` : routeMatchId ? `/matches/${encodeURIComponent(routeMatchId)}` : '/matches'} className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-green-700">
      <ArrowLeft size={16} aria-hidden="true" /> Back to match
    </Link>
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="eyebrow">Matchday community</p>
        <h1 className="mt-1 flex items-center gap-2 text-3xl font-black tracking-tight text-slate-950"><MessageCircle size={25} className="text-green-700" aria-hidden="true" />Fan Chat</h1>
        <p className="mt-2 text-sm text-slate-600">{match ? `${match.teamA} vs ${match.teamB}` : 'Live conversation around the match.'}</p>
      </div>
      {user?.role === 'fan' && <ConnectionBadge status={connection} />}
    </div>

    {matches.length > 1 && match && <label className="mb-4 block max-w-sm text-sm font-semibold text-slate-700">Match
      <select className="field mt-2" value={match.matchId} onChange={(event) => changeMatch(event.target.value)}>
        {matches.map((item) => <option key={item.matchId} value={item.matchId}>{item.teamA} vs {item.teamB}</option>)}
      </select>
    </label>}

    {loading && <div className="skeleton h-[32rem] rounded-2xl" role="status" aria-label="Loading chat history" />}
    {!loading && pageError && <Panel title="Fan chat unavailable"><p className="text-sm text-red-700" role="alert">{pageError}</p><Link className="mt-4 inline-block font-semibold text-green-700 hover:underline" to="/matches">Browse matches</Link></Panel>}
    {!loading && !pageError && <Panel className="chat-panel" title="Match conversation" eyebrow={connection === 'connected' ? 'Live messages' : 'Recent messages'}>
      <div className="chat-history" role="log" aria-live="polite" aria-relevant="additions text" aria-label="Fan chat messages">
        {messages.length === 0
          ? <p className="chat-empty">No messages yet. Start the conversation with other fans.</p>
          : messages.map((message, index) => {
            const timestamp = formatTime(message.createdAt);
            return <article className="chat-message" key={message.id || `${message.createdAt}-${index}`}>
              <div className="chat-message-meta">
                <p className="chat-sender">{message.name}</p>
                {timestamp && <time dateTime={message.createdAt}>{timestamp}</time>}
              </div>
              <p className="chat-message-text">{message.text}</p>
            </article>;
          })}
        <div ref={messagesEndRef} />
      </div>
      {connection === 'reconnecting' && user?.role === 'fan' && <p className="mt-3 text-xs text-amber-800" role="status">Reconnecting to live messages. Sending remains available.</p>}
      {(connection === 'disconnected' || connection === 'error') && user?.role === 'fan' && <p className="mt-3 text-xs text-amber-800" role="status">Live updates are unavailable. The connection will retry automatically.</p>}
      {historyError && <p className="mt-3 text-sm text-red-700" role="alert">Could not refresh chat history: {historyError}</p>}
      {user?.role === 'fan'
        ? <form onSubmit={sendMessage} className="chat-composer">
          <label className="sr-only" htmlFor="fan-chat-input">Write a message</label>
          <input id="fan-chat-input" className="field min-w-0 flex-1" value={text} onChange={(event) => setText(event.target.value)} maxLength={280} required placeholder="Write a message…" autoComplete="off" />
          <button type="submit" className="button-primary chat-send" disabled={sending || !text.trim()}><Send size={16} aria-hidden="true" />{sending ? 'Sending' : 'Send'}</button>
        </form>
        : <p className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-600">{user ? 'Only fan accounts can send or receive live chat messages.' : <>Sign in as a fan to send messages and receive live updates. <Link className="font-semibold text-green-700 hover:underline" to="/login">Log in</Link></>}</p>}
      {sendError && <p className="mt-3 text-sm text-red-700" role="alert">{sendError}</p>}
    </Panel>}
  </div>;
}
