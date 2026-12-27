export default function Panel({ title, eyebrow, action, children, className = '', id }) {
  return <section id={id} className={`rounded-2xl border border-white/10 bg-panel p-4 shadow-panel sm:p-5 ${className}`}>
    {(title || eyebrow || action) && <div className="mb-4 flex items-start justify-between gap-3">
      <div>{eyebrow && <p className="mb-1 text-[10px] font-bold uppercase tracking-[.2em] text-lime">{eyebrow}</p>}{title && <h2 className="text-base font-bold text-white">{title}</h2>}</div>{action}
    </div>}
    {children}
  </section>;
}
