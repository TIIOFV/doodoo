'use client';

import { type CSSProperties } from 'react';
import { DOO_DOO_FOLD, DOO_DOO_RIBBON } from '../lib/brand';

export const HERO_BG_FALLBACK = 'linear-gradient(135deg, #0b1736 0%, #14285b 52%, #253f8f 100%)';
export const NAV_ACTIVE_BG_FALLBACK = 'linear-gradient(135deg, #2563eb 0%, #3730a3 100%)';
export const NAV_ACTIVE_SHADOW_FALLBACK = '0 8px 18px -6px rgb(37 99 235 / 0.42)';

export const heroSurfaceStyle: CSSProperties = {
  backgroundColor: '#0f1f4b',
  backgroundImage: `var(--hero-bg, ${HERO_BG_FALLBACK})`,
};

export const primaryActionStyle: CSSProperties = {
  backgroundColor: 'var(--btn-primary, #2563eb)',
  backgroundImage: `var(--nav-active-bg, ${NAV_ACTIVE_BG_FALLBACK})`,
  boxShadow: `var(--nav-active-shadow, ${NAV_ACTIVE_SHADOW_FALLBACK})`,
};

export const heroGridStyle: CSSProperties = {
  backgroundImage:
    'linear-gradient(to right, rgba(255, 255, 255, 0.055) 1px, transparent 1px), linear-gradient(to bottom, rgba(255, 255, 255, 0.055) 1px, transparent 1px)',
  backgroundSize: '48px 48px',
};

export function LogoDooDoo({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 64 64" fill="currentColor" xmlns="http://www.w3.org/2000/svg" className={className} style={style} aria-hidden="true" focusable="false">
      <path d={DOO_DOO_FOLD} opacity="0.24" />
      <path d={DOO_DOO_RIBBON} />
    </svg>
  );
}

export function BrandBadge({ size = 'md', className = '' }: { size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const sizes = {
    sm: { box: 'w-9 h-9 rounded-xl', icon: 'w-[28px] h-[28px]' },
    md: { box: 'w-11 h-11 rounded-[14px]', icon: 'w-[34px] h-[34px]' },
    lg: { box: 'w-12 h-12 rounded-2xl', icon: 'w-[38px] h-[38px]' },
  }[size];

  return (
    <div
      className={`${sizes.box} flex items-center justify-center text-white flex-shrink-0 relative overflow-hidden ${className}`}
      style={primaryActionStyle}
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 20% 18%, rgba(255,255,255,0.32), transparent 58%), radial-gradient(circle at 86% 86%, rgba(255,255,255,0.12), transparent 52%)',
        }}
      />
      <LogoDooDoo className={`${sizes.icon} relative z-10`} />
    </div>
  );
}

export function DooDooWatermark({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 110 90"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      className={`doo-doo-watermark pointer-events-none select-none ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      {/* The repeated ribbon follows the name Doo Doo; no concentric iris motif. */}
      <g transform="translate(39 24)" opacity="0.10">
        <path d={DOO_DOO_RIBBON} />
        <path d={DOO_DOO_FOLD} opacity="0.35" />
      </g>
      <g transform="translate(4 1)" opacity="0.28">
        <path d={DOO_DOO_RIBBON} />
        <path d={DOO_DOO_FOLD} opacity="0.35" />
      </g>
    </svg>
  );
}
