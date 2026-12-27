const labels = { connecting: 'Connecting', connected: 'Live', reconnecting: 'Reconnecting', disconnected: 'Offline', error: 'Connection issue' };
export default function ConnectionBadge({ status }) {
  const live = status === 'connected';
  return <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${live ? 'border-lime/25 bg-lime/10 text-lime' : 'border-amber-300/20 bg-amber-300/10 text-amber-200'}`} role="status" aria-live="polite">
    <span className={`h-2 w-2 rounded-full ${live ? 'animate-pulse bg-lime' : 'bg-amber-300'}`} />{labels[status] || 'Connecting'}
  </span>;
}
