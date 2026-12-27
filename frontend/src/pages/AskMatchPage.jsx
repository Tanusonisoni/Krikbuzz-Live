import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bot, Send, UserRound } from 'lucide-react';
import Panel from '../components/Panel.jsx';
import { api, errorMessage } from '../services/api.js';

export default function AskMatchPage() {
  const { matchId: routeMatchId } = useParams();
  const navigate = useNavigate();
  const [matches, setMatches] = useState([]);
  const [match, setMatch] = useState(null);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [pageError, setPageError] = useState('');
  const [requestError, setRequestError] = useState('');
  const conversationEndRef = useRef(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    let active = true;
    requestIdRef.current += 1;
    setLoading(true);
    setPageError('');
    setRequestError('');
    setSending(false);

    api.get('/matches')
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error('The match service returned an invalid response.');
        const selected = routeMatchId
          ? data.find((item) => item.matchId === routeMatchId)
          : data.find((item) => item.matchId === 'demo') || data[0];
        if (!selected) throw new Error(routeMatchId ? 'That match could not be found.' : 'No matches are available right now.');
        if (active) {
          setMatches(data);
          setMatch(selected);
          setMessages([]);
          setQuestion('');
          setRequestError('');
        }
      })
      .catch((error) => { if (active) setPageError(errorMessage(error)); })
      .finally(() => { if (active) setLoading(false); });

    return () => { active = false; };
  }, [routeMatchId]);

  useEffect(() => {
    conversationEndRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, sending]);

  async function askMatch(event) {
    event.preventDefault();
    const prompt = question.trim();
    if (!prompt || !match?.matchId || sending) return;
    const requestId = ++requestIdRef.current;
    setSending(true);
    setRequestError('');
    try {
      const { data } = await api.post(`/matches/${encodeURIComponent(match.matchId)}/ask`, { question: prompt });
      if (requestId !== requestIdRef.current) return;
      if (typeof data.answer !== 'string' || !data.answer.trim()) throw new Error('Ask Match returned an empty answer.');
      setMessages((current) => [...current, { role: 'user', text: prompt }, { role: 'assistant', text: data.answer }]);
      setQuestion('');
    } catch (error) {
      if (requestId === requestIdRef.current) setRequestError(errorMessage(error));
    } finally {
      if (requestId === requestIdRef.current) setSending(false);
    }
  }

  function changeMatch(nextMatchId) {
    navigate(`/matches/${encodeURIComponent(nextMatchId)}/ask`);
  }

  return <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
    <Link to={match ? `/matches/${encodeURIComponent(match.matchId)}` : routeMatchId ? `/matches/${encodeURIComponent(routeMatchId)}` : '/matches'} className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-green-700">
      <ArrowLeft size={16} aria-hidden="true" /> Back to match
    </Link>
    <div className="mb-5">
      <p className="eyebrow">Match-aware assistant</p>
      <h1 className="mt-1 flex items-center gap-2 text-3xl font-black tracking-tight text-slate-950"><Bot size={27} className="text-green-700" aria-hidden="true" />Ask Match</h1>
      <p className="mt-2 text-sm text-slate-600">Ask about facts from the selected match. Answers come from the match service; this conversation is not saved.</p>
    </div>

    {matches.length > 1 && match && <label className="mb-4 block max-w-sm text-sm font-semibold text-slate-700">Match
      <select className="field mt-2" value={match.matchId} onChange={(event) => changeMatch(event.target.value)}>
        {matches.map((item) => <option key={item.matchId} value={item.matchId}>{item.teamA} vs {item.teamB}</option>)}
      </select>
    </label>}

    {loading && <div className="skeleton h-[32rem] rounded-2xl" role="status" aria-label="Loading matches" />}
    {!loading && pageError && <Panel title="Ask Match unavailable"><p className="text-sm text-red-700" role="alert">{pageError}</p><Link className="mt-4 inline-block font-semibold text-green-700 hover:underline" to="/matches">Browse matches</Link></Panel>}
    {!loading && !pageError && <Panel className="chat-panel" title={match ? `${match.teamA} vs ${match.teamB}` : 'Ask about the match'} eyebrow="Ask the Match">
      <div className="chat-history ai-history" role="log" aria-live="polite" aria-relevant="additions text" aria-label="Ask Match conversation">
        {messages.length === 0
          ? <div className="ai-empty">
            <Bot size={28} aria-hidden="true" />
            <p>Ask a question about the current score, wickets, overs, run rate, top scorer, partnerships or a previous over.</p>
          </div>
          : messages.map((message, index) => <article className={`ai-message ai-message-${message.role}`} key={`${index}-${message.role}`}>
            <span className="ai-avatar" aria-hidden="true">{message.role === 'assistant' ? <Bot size={16} /> : <UserRound size={16} />}</span>
            <div className="ai-bubble">
              <p className="ai-speaker">{message.role === 'assistant' ? 'Ask Match' : 'You'}</p>
              <p className="ai-message-text">{message.text}</p>
            </div>
          </article>)}
        {sending && <p className="ai-thinking" role="status"><span className="thinking-dots" aria-hidden="true">•••</span> Checking match facts…</p>}
        <div ref={conversationEndRef} />
      </div>
      <form className="chat-composer" onSubmit={askMatch}>
        <label className="sr-only" htmlFor="ask-match-question">Ask a question about this match</label>
        <textarea id="ask-match-question" className="field min-w-0 flex-1 resize-y" rows={2} maxLength={500} required value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question about this match…" />
        <button type="submit" className="button-primary chat-send" disabled={sending || !question.trim()}><Send size={16} aria-hidden="true" />{sending ? 'Thinking' : 'Ask'}</button>
      </form>
      {requestError && <p className="mt-3 text-sm text-red-700" role="alert">{requestError}</p>}
    </Panel>}
  </div>;
}
