interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = '' }: BrandMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none ${className}`}>
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="2" y="4" width="20" height="16" rx="3.5" stroke="#22D3EE" strokeWidth="1.75" />
        <path d="M10 8.75L15.5 12L10 15.25V8.75Z" fill="#22D3EE" />
        <line x1="2" y1="12" x2="5.5" y2="12" stroke="#818CF8" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <span
        className="text-[17px] font-semibold tracking-tight text-white"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        VideoMind <span className="text-cyan-400 font-medium">AI</span>
      </span>
    </span>
  );
}
