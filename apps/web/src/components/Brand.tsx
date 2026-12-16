import type { BrandMark as Mark, Branding } from '@slayin/core';
import type { ReactNode } from 'react';
import { useCurrentBranding } from '../lib/branding.ts';
import { AppMenu } from './AppMenu.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

/** Crossed sabers (the Frontier theme's default mark). */
export function Sabers() {
  return (
    <svg viewBox="0 0 64 44" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M8 6 C 22 18, 36 28, 52 36" />
        <path d="M56 6 C 42 18, 28 28, 12 36" />
      </g>
      <g fill="currentColor">
        <rect x="47" y="31" width="10" height="4" rx="1" transform="rotate(30 52 33)" />
        <rect x="7" y="31" width="10" height="4" rx="1" transform="rotate(-30 12 33)" />
        <circle cx="56" cy="39" r="3" />
        <circle cx="8" cy="39" r="3" />
      </g>
    </svg>
  );
}

/** A clay target in flight (Birdline's mark). */
function ClayMark() {
  return (
    <svg viewBox="0 0 64 44" aria-hidden="true">
      <path d="M4 38 C 16 34, 28 26, 40 18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 6" opacity="0.7" />
      <g transform="rotate(-22 46 16)">
        <ellipse cx="46" cy="17" rx="15" ry="6" fill="currentColor" />
        <ellipse cx="46" cy="15" rx="7.5" ry="2.4" fill="#ffffff" opacity="0.35" />
      </g>
    </svg>
  );
}

/** Two shotgun shells (Varsity's mark). */
function ShellsMark() {
  return (
    <svg viewBox="0 0 64 44" aria-hidden="true">
      {[18, 38].map((x, i) => (
        <g key={x} transform={`rotate(${i ? 12 : -12} ${x + 5} 22)`}>
          <rect x={x} y="4" width="11" height="26" rx="2" fill="currentColor" />
          <rect x={x - 1} y="29" width="13" height="10" rx="1.5" fill="var(--wheat)" />
          <rect x={x - 1} y="36" width="13" height="3" fill="var(--wheat-ink)" opacity="0.35" />
        </g>
      ))}
    </svg>
  );
}

export function BrandMark({ mark, logoUrl, title }: { mark: Mark; logoUrl: string | null; title: string }) {
  if (logoUrl) return <img className="logo" src={logoUrl} alt={`${title} logo`} />;
  if (mark === 'sabers') return <Sabers />;
  if (mark === 'shells') return <ShellsMark />;
  if (mark === 'clay') return <ClayMark />;
  return null;
}

export function BrandTitle({ branding }: { branding: Branding }) {
  return (
    <>
      <BrandMark mark={branding.mark} logoUrl={branding.logoUrl} title={branding.title} />
      <span className="disp">{branding.title}</span>
    </>
  );
}

export function Band({ label, right }: { label: string; right?: ReactNode }) {
  const branding = useCurrentBranding();
  return (
    <header className="band">
      <div className="mark">
        <BrandTitle branding={branding} />
        <ThemeToggle />
        <AppMenu />
      </div>
      <div className="sub">
        <span className="lab">{label}</span>
        {right}
      </div>
    </header>
  );
}
