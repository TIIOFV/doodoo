'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageOff, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface ChatMediaImageProps {
  mediaUrl?: string;
  storagePath?: string;
  canalId: string;
  senderId: string;
  alt?: string;
  className?: string;
  onResolvedUrl?: (freshUrl: string) => void;
}

const SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour
const RENEW_MARGIN_MS = 60 * 1000; // renew if within 1 minute of expiry
const MAX_SIGNED_URL_CACHE = 80;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function cacheSignedUrl(path: string, url: string, expiresAt: number) {
  const now = Date.now();
  for (const [key, item] of signedUrlCache) {
    if (item.expiresAt <= now) signedUrlCache.delete(key);
  }
  if (signedUrlCache.size >= MAX_SIGNED_URL_CACHE) {
    const oldestKey = signedUrlCache.keys().next().value;
    if (oldestKey) signedUrlCache.delete(oldestKey);
  }
  signedUrlCache.set(path, { url, expiresAt });
}

function extractStoragePathFromUrl(url?: string): string | null {
  if (!url) return null;
  const match = url.match(/\/storage\/v1\/object\/(?:sign|public|authenticated)\/chat_midia\/([^?#]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function isSafeChatMediaPath(path: string | null | undefined, canalId: string, senderId: string): path is string {
  if (!path || path.includes('..')) return false;
  if (canalId && senderId && path.startsWith(`${canalId}/${senderId}/`)) return true;
  // Legacy uploads may not carry channel/sender prefix; reject path traversal or leading slashes.
  return !path.startsWith('/') && /^[a-zA-Z0-9._/-]+$/.test(path);
}

function isSupabaseSignedUrlExpired(url?: string): boolean {
  if (!url || !url.includes('/storage/v1/object/sign/')) return false;
  try {
    const parsed = new URL(url);
    const token = parsed.searchParams.get('token');
    if (!token) return false;
    const parts = token.split('.');
    if (parts.length < 2) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 <= Date.now() + RENEW_MARGIN_MS;
  } catch {
    return false;
  }
}

export default function ChatMediaImage({
  mediaUrl,
  storagePath,
  canalId,
  senderId,
  alt = 'Mídia',
  className = '',
  onResolvedUrl,
}: ChatMediaImageProps) {
  const candidatePath = storagePath || extractStoragePathFromUrl(mediaUrl);
  const resolvedPath = isSafeChatMediaPath(candidatePath, canalId, senderId) ? candidatePath : null;

  const getInitialUrl = () => {
    if (resolvedPath) {
      const cached = signedUrlCache.get(resolvedPath);
      if (cached && cached.expiresAt > Date.now() + RENEW_MARGIN_MS) {
        return cached.url;
      }
    }
    if (mediaUrl && !isSupabaseSignedUrlExpired(mediaUrl)) {
      return mediaUrl;
    }
    return '';
  };

  const [src, setSrc] = useState<string>(getInitialUrl);
  const [status, setStatus] = useState<'ready' | 'renewing' | 'error'>(() =>
    getInitialUrl() ? 'ready' : resolvedPath ? 'renewing' : 'error'
  );
  const triedRenewRef = useRef(false);
  const mountedRef = useRef(true);
  const onResolvedUrlRef = useRef(onResolvedUrl);

  useEffect(() => {
    onResolvedUrlRef.current = onResolvedUrl;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const renewSignedUrl = useCallback(async () => {
    if (!resolvedPath) {
      if (mountedRef.current) setStatus('error');
      return;
    }
    if (mountedRef.current) setStatus('renewing');
    try {
      const { data, error } = await supabase.storage
        .from('chat_midia')
        .createSignedUrl(resolvedPath, SIGNED_URL_TTL_SECONDS);
      if (error || !data?.signedUrl) throw error || new Error('Signed URL unavailable');
      cacheSignedUrl(resolvedPath, data.signedUrl, Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
      if (mountedRef.current) {
        setSrc(data.signedUrl);
        setStatus('ready');
        onResolvedUrlRef.current?.(data.signedUrl);
      }
    } catch {
      if (mountedRef.current) setStatus('error');
    }
  }, [resolvedPath]);

  // Proactively renew when URL is missing or signed JWT token is already expired.
  useEffect(() => {
    triedRenewRef.current = false;
    const cached = resolvedPath ? signedUrlCache.get(resolvedPath) : undefined;
    if (cached && cached.expiresAt > Date.now() + RENEW_MARGIN_MS) {
      onResolvedUrlRef.current?.(cached.url);
      queueMicrotask(() => {
        if (!mountedRef.current) return;
        setSrc(cached.url);
        setStatus('ready');
      });
      return;
    }
    if (mediaUrl && !isSupabaseSignedUrlExpired(mediaUrl)) {
      queueMicrotask(() => {
        if (!mountedRef.current) return;
        setSrc(mediaUrl);
        setStatus('ready');
      });
      return;
    }
    if (resolvedPath) {
      triedRenewRef.current = true;
      queueMicrotask(() => {
        if (mountedRef.current) void renewSignedUrl();
      });
    } else {
      queueMicrotask(() => {
        if (!mountedRef.current) return;
        setSrc('');
        setStatus('error');
      });
    }
  }, [mediaUrl, resolvedPath, renewSignedUrl]);

  if (status === 'renewing') {
    return (
      <span
        role="status"
        aria-label="Carregando imagem"
        className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-6 text-xs font-medium min-w-[160px] min-h-[100px] ${className}`}
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-input)',
          color: 'var(--text-muted)',
        }}
      >
        <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" style={{ color: 'var(--tab-active)' }} />
        <span>Carregando imagem…</span>
      </span>
    );
  }

  if (status === 'error' || !src) {
    return (
      <span
        className={`flex flex-col items-center justify-center gap-2 rounded-xl border px-4 py-5 text-center min-w-[170px] ${className}`}
        style={{
          backgroundColor: 'var(--bg-input)',
          borderColor: 'var(--border-input)',
          color: 'var(--text-muted)',
        }}
      >
        <ImageOff className="w-5 h-5 opacity-70" />
        <span className="text-xs font-medium">Imagem indisponível</span>
        {resolvedPath && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              triedRenewRef.current = true;
              void renewSignedUrl();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
                e.preventDefault();
                triedRenewRef.current = true;
                void renewSignedUrl();
              }
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer hover:brightness-95"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-input)',
              color: 'var(--tab-active)',
            }}
          >
            <RefreshCw className="w-3 h-3" />
            Recarregar
          </span>
        )}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => {
        if (!triedRenewRef.current && resolvedPath) {
          triedRenewRef.current = true;
          void renewSignedUrl();
        } else {
          setStatus('error');
        }
      }}
    />
  );
}
