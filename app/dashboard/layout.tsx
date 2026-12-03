'use client';
import { BrandBadge, navActiveItemStyle, primaryActionStyle } from '../components/BrandMark';
import { usePwa } from '../components/PwaProvider';
import { EmptyState, LoadingState, panelStyle } from '../components/ui';
import { gameLabel, type GameKind } from '../lib/chatGames';
import type { UserStatusType } from '../lib/chatPresence';
import { startChatMessageRecovery } from '../lib/chatMessageRecovery';
import { clearChatReadCache, invalidateChatReads, readChatChannels, readChatRecentMessages } from '../lib/chatReadCache';
import { chatNotification } from '../lib/chatNotification';
import { observePortalSession } from '../lib/portalSession';
import type { MessageRow } from '../lib/models';
import {
  getDesktopNotificationPermission,
  requestDesktopNotificationPermission,
  showDesktopNotification,
  type DesktopNotificationPermission,
} from '../lib/desktopNotifications';
import { environment } from '../lib/environment';
import { playPortalSound, unlockPortalAudio } from '../lib/notificationSound';
import { formatPortalTime, serverNowDate, serverNowIso, startServerClockSync } from '../lib/serverClock';
import { supabase } from './../lib/supabase';
import ChatAttention from './ChatAttention';
import './portal-mobile.css';
import { useAgendaNotifications } from './useAgendaNotifications';
import { useMobileViewport } from './useMobileViewport';
import { PortalPresenceContext, usePortalPresence } from './usePortalPresence';
import { PortalAccessContext } from './PortalAccessContext';
import { useTaskNotifications } from './useTaskNotifications';
import MobileNavigation, { ConnectionStatus } from './MobileNavigation';

import type { Session } from '@supabase/supabase-js';
import {
  Bell,
  BellRing,
  Building2,
  Calendar,
  CheckCheck,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Gamepad2,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Settings,
  ShieldAlert,
  StickyNote,
  Trash2,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type RoleType = 'administrador' | 'gestor' | 'coordenador' | 'supervisor' | 'analista' | 'colaborador';
interface DBProfile {
  id: string;
  user_id: string;
  nome: string;
  email: string;
  cargo: RoleType;
  setor: string;
  avatar_url?: string;
  status?: string;
  status_presenca?: UserStatusType;
  read_receipts?: boolean;
  email_notifications?: boolean;
}

interface AppNotification {
  id: string | number;
  title: string;
  desc: string;
  time: string;
  unread: boolean;
  link?: string;
  eventKey?: string;
}

const createNotificationId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

type NotifFilter = 'all' | 'chat' | 'tasks' | 'agenda';

interface ChannelSummary {
  id: string;
  nome: string;
  is_direct?: boolean;
}

function isPersistentNotificationKey(eventKey?: string): boolean {
  if (!eventKey) return false;
  return (
    eventKey.startsWith('chat:') ||
    eventKey.startsWith('chat-urgent:') ||
    eventKey.startsWith('chat-buzz:') ||
    eventKey.startsWith('chat-game:') ||
    eventKey.startsWith('task:') ||
    eventKey.startsWith('agenda:')
  );
}

function classifyNotification(eventKey?: string): {
  group: Exclude<NotifFilter, 'all'>;
  label: string;
  accent: string;
  kind: 'chat' | 'urgent' | 'buzz' | 'game' | 'task' | 'agenda';
} {
  if (!eventKey) return { group: 'chat', label: 'Aviso', accent: '#2563eb', kind: 'chat' };
  if (eventKey.startsWith('chat-buzz:')) {
    return { group: 'chat', label: 'Chamada de atenção', accent: '#d97706', kind: 'buzz' };
  }
  if (eventKey.startsWith('chat-urgent:')) {
    return { group: 'chat', label: 'Mensagem urgente', accent: '#d97706', kind: 'urgent' };
  }
  if (eventKey.startsWith('chat-game:')) {
    return { group: 'chat', label: 'Convite de jogo', accent: '#7c3aed', kind: 'game' };
  }
  if (eventKey.startsWith('chat:')) {
    return { group: 'chat', label: 'Mensagem no Chat', accent: '#2563eb', kind: 'chat' };
  }
  if (eventKey.startsWith('task:')) {
    if (eventKey.includes(':assigned:')) return { group: 'tasks', label: 'Nova tarefa', accent: '#059669', kind: 'task' };
    if (eventKey.includes(':status:')) return { group: 'tasks', label: 'Status de tarefa', accent: '#4f46e5', kind: 'task' };
    return { group: 'tasks', label: 'Diário de tarefa', accent: '#2563eb', kind: 'task' };
  }
  return { group: 'agenda', label: 'Agenda', accent: '#ea580c', kind: 'agenda' };
}

const getInitials = (name: string) => {
  if (!name) return '..';
  const parts = name.trim().split(' ').filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

const formatRole = (cargo?: string) => (cargo ? cargo.charAt(0).toUpperCase() + cargo.slice(1) : '');

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  useMobileViewport();
  const pathname = usePathname();
  const router = useRouter();

  const [feedback, setFeedback] = useState<{ title: string; desc: string } | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<NotifFilter>('all');
  const [desktopPermission, setDesktopPermission] = useState<DesktopNotificationPermission>(() =>
    getDesktopNotificationPermission()
  );
  useEffect(() => {
    const syncPermission = () => setDesktopPermission(getDesktopNotificationPermission());
    window.addEventListener('doodoo:desktop_notif_preference', syncPermission);
    window.addEventListener('focus', syncPermission);
    return () => {
      window.removeEventListener('doodoo:desktop_notif_preference', syncPermission);
      window.removeEventListener('focus', syncPermission);
    };
  }, []);
  useEffect(() => {
    const unlock = () => {
      void unlockPortalAudio();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const notifRef = useRef<HTMLDivElement>(null);
  const mobileNotifRef = useRef<HTMLDivElement>(null);

  const [currentUser, setCurrentUser] = useState<DBProfile | null>(null);
  const [allowedTabs, setAllowedTabs] = useState<string[]>([]);
  const portalAccess = useMemo(() => currentUser ? { profile: currentUser, allowed: allowedTabs } : null, [currentUser, allowedTabs]);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [sessionLoadFailed, setSessionLoadFailed] = useState(false);
  const retrySession = useRef<() => void>(() => {});
  const sessionId = session?.user.id;
  const [accessVersion, setAccessVersion] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [chatNotificationSyncFailed, setChatNotificationSyncFailed] = useState(false);
  useTaskNotifications(currentUser?.user_id === sessionId ? currentUser : null, allowedTabs.includes('tarefas'));
  useAgendaNotifications(currentUser?.user_id === sessionId ? currentUser : null, allowedTabs.includes('agenda'));
  const portalPresence = usePortalPresence(currentUser?.user_id === sessionId ? currentUser : null, allowedTabs.includes('chat'));
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [accessIssue, setAccessIssue] = useState<'unavailable' | 'denied' | null>(null);

  const [mobileChatActive, setHideBottomNavOnMobile] = useState(false);
  const hideBottomNavOnMobile = mobileChatActive && pathname.startsWith('/dashboard/conversas');
  const pwa = usePwa();

  const meusCanaisRef = useRef<string[]>([]);
  const channelMetaRef = useRef<Map<string, ChannelSummary>>(new Map());

  const solidDropdown = {
    ...panelStyle,
    boxShadow: 'var(--shadow-card-hover, 0 12px 28px -10px rgb(15 23 42 / 0.16))',
  };
  const headerStyle = {
    backgroundColor: 'color-mix(in srgb, var(--bg-card) 86%, transparent)',
    borderBottom: '1px solid var(--border-input)',
    backdropFilter: 'blur(12px)',
  };
  useEffect(() => startServerClockSync(), []);

  useEffect(() => {
    const observer = observePortalSession(supabase, setSession, setSessionLoadFailed);
    retrySession.current = () => { void observer.retry(); };
    return () => {
      retrySession.current = () => {};
      observer.stop();
    };
  }, []);

  useEffect(() => {
    if (currentUser && currentUser.user_id === sessionId) {
      try {
        localStorage.setItem('doodoo_notificacoes:' + currentUser.user_id, JSON.stringify(notifications));
      } catch {
        /* Notifications remain available in memory when storage is disabled. */
      }
    }
  }, [notifications, currentUser, sessionId]);

  useEffect(() => {
    const handleUpdateChatBadge = (e: Event) => setUnreadChatCount((e as CustomEvent<number>).detail);
    window.addEventListener('doodoo:update_unread_chat', handleUpdateChatBadge);

    const handleChatState = (e: Event) => setHideBottomNavOnMobile((e as CustomEvent<{ isInsideChat: boolean }>).detail.isInsideChat);
    window.addEventListener('doodoo:mobile_chat_state', handleChatState);

    return () => {
      window.removeEventListener('doodoo:update_unread_chat', handleUpdateChatBadge);
      window.removeEventListener('doodoo:mobile_chat_state', handleChatState);
    };
  }, []);

  useEffect(() => {
    clearChatReadCache(supabase);
    let active = true;
    let loading = false, retryNeeded = false, attempts = 0, lastAttempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!sessionId || !active || loading) return;
      loading = true;
      lastAttempt = Date.now();
      clearTimeout(timer);
      try {
        const readAccess = () => Promise.all([
          supabase.from('doodoo_perfis').select('*').eq('user_id', sessionId).maybeSingle(),
          supabase.from('doodoo_permissoes').select('*'),
        ]);
        let [profileResult, permissionResult] = await readAccess();
        if (!active) return;
        if (profileResult.status === 401 || permissionResult.status === 401) {
          const refreshed = await supabase.auth.refreshSession();
          if (refreshed.error) throw refreshed.error;
          if (!active || refreshed.data.session?.user.id !== sessionId) return;
          [profileResult, permissionResult] = await readAccess();
        }
        const { data: profile, error: profileError } = profileResult;
        const { data: permissions, error } = permissionResult;
        if (!active) return;
        if (profileResult.status === 403 || permissionResult.status === 403 || (!profileError && (!profile || profile.status === 'bloqueado'))) {
          retryNeeded = false;
          setCurrentUser(null);
          setAllowedTabs([]);
          setAccessIssue('denied');
          return;
        }
        if (profileError || error) throw profileError || error;
        if (!profile) throw new Error('Profile unavailable');
        const tabs = (permissions || [])
          .filter((p) => p.cargos_permitidos?.includes(profile.cargo) || p.usuarios_permitidos?.includes(profile.user_id))
          .map((p) => p.aba_key.replace('tarefas_todas', 'tarefas').replace('tarefas_minha', 'tarefas'));
        setAllowedTabs(Array.from(new Set(tabs)));
        setCurrentUser(profile as DBProfile);
        setAccessIssue(null);
        retryNeeded = false; attempts = 0;

        setFeedback(null);
        try {
          const saved = JSON.parse(localStorage.getItem('doodoo_notificacoes:' + profile.user_id) || '[]');
          const seenKeys = new Set<string>();
          const seenIds = new Set<string>();
          const cleaned: AppNotification[] = [];
          if (Array.isArray(saved)) {
            for (const item of saved) {
              if (!item || typeof item.title !== 'string' || typeof item.desc !== 'string') continue;
              if (!isPersistentNotificationKey(item.eventKey)) continue;
              if (item.eventKey && seenKeys.has(item.eventKey)) continue;
              if (item.eventKey) seenKeys.add(item.eventKey);
              const rawId = item.id !== undefined && item.id !== null ? String(item.id) : '';
              const safeId = rawId && !seenIds.has(rawId) ? item.id : createNotificationId();
              seenIds.add(String(safeId));
              cleaned.push({ ...item, id: safeId });
              if (cleaned.length >= 30) break;
            }
          }
          setNotifications(cleaned);
        } catch {
          setNotifications([]);
        }
      } catch {
        if (active) {
          retryNeeded = true;
          setAccessIssue('unavailable');
          timer = setTimeout(() => { void load(); }, Math.min(60_000, 4000 * 2 ** Math.min(attempts++, 4)));
        }
      } finally {
        loading = false;
        if (active) setIsLoading(false);
      }
    };
    void load();
    const onReturn = () => {
      if (retryNeeded && document.visibilityState === 'visible' && Date.now() - lastAttempt >= 1000) void load();
    };
    window.addEventListener('online', onReturn);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('online', onReturn);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [sessionId, accessVersion]);

  const chatAllowed = allowedTabs.includes('chat');
  const chatUserId = currentUser?.user_id, chatUserName = currentUser?.nome;
  const chatRole = currentUser?.cargo, chatSector = currentUser?.setor, chatAccessStatus = currentUser?.status;
  const chatUser = useMemo(() => chatUserId ? {
    user_id: chatUserId, nome: chatUserName || '', cargo: chatRole, setor: chatSector, status: chatAccessStatus,
  } : null, [chatUserId, chatUserName, chatRole, chatSector, chatAccessStatus]);

  useEffect(() => {
    const currentUser = chatUser;
    if (!currentUser || currentUser.user_id !== sessionId) return;
    let listening = true;
    meusCanaisRef.current = [];
    channelMetaRef.current = new Map();

    // Keeping a chat open must not prevent messages from reaching the alert center.
    // Store independently of native popups/sounds, which have their own focus rules.
    const recordChatNotice = (title: string, desc: string, link: string, eventKey: string, sentAt?: string) => {
      if (!listening) return;
      setNotifications(previous => previous.some(notice => notice.eventKey === eventKey) ? previous : [
        { id: createNotificationId(), title, desc, link, eventKey, time: formatPortalTime(sentAt || serverNowDate()), unread: true },
        ...previous,
      ].slice(0, 30));
    };

    let channelRefresh: Promise<string[] | undefined> | null = null;
    let channelsCheckedAt = 0;
    let unreadCheckedAt = 0;
    let unreadRefreshing = false;
    const nonMemberChannels = new Map<string, number>();
    const pendingHintTimers = new Map<string, number>();
    const refreshUnread = async () => {
      if (unreadRefreshing || Date.now() - unreadCheckedAt < 180000 || window.location.pathname.startsWith('/dashboard/conversas')) return;
      unreadRefreshing = true;
      try {
        const ids = [...meusCanaisRef.current];
        if (!ids.length) { if (listening) setUnreadChatCount(0); return; }
        const data = await readChatRecentMessages(supabase, currentUser.user_id, ids, true);
        if (!listening) return;
        unreadCheckedAt = Date.now();
        setUnreadChatCount(data.filter(m => !m.metadata?.deleted && !m.metadata?.lidoPor?.includes(currentUser.nome)).length);
      } catch { /* Preserve the last badge on transient failures; recovery retries. */ }
      finally { unreadRefreshing = false; }
    };
    const refreshMyChannelsAndUnread = async (force = false): Promise<string[] | undefined> => {
      if (!chatAllowed) return;
      if (force) { channelsCheckedAt = 0; unreadCheckedAt = 0; }
      if (channelRefresh) return channelRefresh;
      if (Date.now() - channelsCheckedAt < 180000) {
        void refreshUnread();
        return meusCanaisRef.current;
      }
      channelRefresh = (async () => {
        const data = await readChatChannels(supabase, currentUser.user_id);
        if (!listening) return;
        const mine = data.filter(c => c.membros?.some((m: { user_id: string }) => m.user_id === currentUser.user_id));
        meusCanaisRef.current = mine.map(c => c.id);
        channelMetaRef.current = new Map(mine.map(c => [c.id, { id: c.id, nome: c.nome || 'Canal', is_direct: c.is_direct }]));
        channelsCheckedAt = Date.now();
        void refreshUnread();
        return meusCanaisRef.current;
      })().catch(() => undefined);
      try { return await channelRefresh; } catch { return undefined; } finally { channelRefresh = null; }
    };

    const seenStorageKey = 'doodoo:chat-notified:v1:' + currentUser.user_id;
    const seenChatMessages = new Set<string>();
    try {
      const ids = JSON.parse(localStorage.getItem(seenStorageKey) || '[]');
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') seenChatMessages.add(id);
      const saved = JSON.parse(localStorage.getItem('doodoo_notificacoes:' + currentUser.user_id) || '[]');
      if (Array.isArray(saved)) for (const item of saved) {
        const id = typeof item?.eventKey === 'string' ? item.eventKey.match(/^chat(?:-urgent|-buzz|-game)?:(.+)$/)?.[1] : null;
        if (id) seenChatMessages.add(id);
      }
    } catch { /* Memory-only deduplication remains available. */ }
    const rememberChatMessage = (id: string) => {
      const pendingTimer = pendingHintTimers.get(id);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        pendingHintTimers.delete(id);
      }
      seenChatMessages.add(id);
      if (seenChatMessages.size > 1000) seenChatMessages.delete(seenChatMessages.values().next().value!);
      try { localStorage.setItem(seenStorageKey, JSON.stringify([...seenChatMessages])); } catch { /* Optional cache. */ }
    };
    const handleIncomingChatMessage = async (msg: MessageRow, announce = true) => {
        if (!listening || !msg || msg.sender_id === currentUser.user_id || msg.metadata?.deleted || seenChatMessages.has(msg.id)) return;
        invalidateChatReads(supabase, currentUser.user_id, 'messages');

        // Always verify membership on unknown channels (covers newly created direct/group rooms for ALL message types)
        if (!meusCanaisRef.current.includes(msg.canal_id)) {
          const checkedAt = nonMemberChannels.get(msg.canal_id) || 0;
          if (Date.now() - checkedAt < 300_000) return;
          const { data } = await supabase
            .from('doodoo_canais')
            .select('id,nome,is_direct,membros')
            .eq('id', msg.canal_id)
            .maybeSingle();
          if (!listening) return;
          if (data?.membros?.some((m: { user_id: string }) => m.user_id === currentUser.user_id)) {
            nonMemberChannels.delete(data.id);
            meusCanaisRef.current = [...new Set([...meusCanaisRef.current, data.id])];
            channelMetaRef.current.set(data.id, { id: data.id, nome: data.nome || 'Canal', is_direct: data.is_direct });
          } else {
            if (nonMemberChannels.size >= 64) {
              const now = Date.now();
              for (const [cid, ts] of nonMemberChannels) {
                if (now - ts >= 300_000) nonMemberChannels.delete(cid);
              }
            }
            nonMemberChannels.set(msg.canal_id, Date.now());
          }
        }

        if (!listening || !meusCanaisRef.current.includes(msg.canal_id) || seenChatMessages.has(msg.id)) return;
        rememberChatMessage(msg.id);
        const notice = chatNotification(msg, channelMetaRef.current.get(msg.canal_id));
        recordChatNotice(notice.title, notice.desc, notice.link, notice.eventKey, msg.created_at);
        if (!announce) return;
        window.dispatchEvent(new CustomEvent('doodoo:chat_message_received', { detail: msg }));
        const chanInfo = channelMetaRef.current.get(msg.canal_id);
        const groupLabel = chanInfo && !chanInfo.is_direct ? chanInfo.nome : undefined;
        const whereText = groupLabel ? `no grupo “${groupLabel}”` : 'em conversa direta';
        const link = `/dashboard/conversas?chatId=${encodeURIComponent(msg.canal_id)}&messageId=${encodeURIComponent(msg.id)}`;

        // 1. Spark-style Buzz ("Vibrar tela")
        if (msg.metadata?.buzz === true && !msg.metadata?.deleted) {
          window.dispatchEvent(
            new CustomEvent('doodoo:chat_buzz', {
              detail: {
                id: msg.id,
                channelId: msg.canal_id,
                senderId: msg.sender_id,
                sender: msg.sender_nome,
                channelName: groupLabel,
                sentAt: msg.created_at,
              },
            })
          );
          if (document.hidden || !document.hasFocus()) {
            showDesktopNotification({
              userId: currentUser.user_id,
              title: `${msg.sender_nome} vibrou sua tela!`,
              body: `Chamada de atenção ${whereText}. Clique para abrir a conversa.`,
              link,
              eventKey: 'chat-buzz:' + msg.id,
              requireInteraction: true,
              onNavigate: (target) => {
                router.push(target);
                if (window.location.pathname.startsWith('/dashboard/conversas')) {
                  window.dispatchEvent(
                    new CustomEvent('doodoo:switch_chat', { detail: { chatId: msg.canal_id, messageId: msg.id, focusInput: true } })
                  );
                }
              },
            });
          }
          const timeStr = formatPortalTime(msg.created_at || serverNowDate());
          setNotifications((prev) =>
            prev.some((n) => n.eventKey === 'chat-buzz:' + msg.id)
              ? prev
              : [
                  {
                    id: createNotificationId(),
                    title: `${msg.sender_nome} chamou sua atenção`,
                    desc: `Vibrou sua tela ${whereText}.`,
                    time: timeStr,
                    unread: true,
                    link,
                    eventKey: 'chat-buzz:' + msg.id,
                  },
                  ...prev,
                ].slice(0, 30)
          );
          if (!window.location.pathname.startsWith('/dashboard/conversas')) {
            setUnreadChatCount((prev) => prev + 1);
          }
          return;
        }

        // 2. Game Challenge ("Jogo no Chat")
        if (msg.metadata?.game && !msg.metadata?.deleted) {
          const gKind = (msg.metadata.game as { kind?: GameKind }).kind || 'tictactoe';
          const gName = gameLabel(gKind);
          const titulo = `${msg.sender_nome} convidou para jogar ${gName}`;
          const descricao = `Partida de ${gName} iniciada ${whereText}. Clique para aceitar e jogar.`;
          if (!window.location.pathname.startsWith('/dashboard/conversas')) {
            setUnreadChatCount((prev) => prev + 1);
            window.dispatchEvent(
              new CustomEvent('doodoo:notify', {
                detail: { title: titulo, desc: descricao, link, eventKey: 'chat-game:' + msg.id },
              })
            );
          } else if (document.hidden || !document.hasFocus()) {
            showDesktopNotification({
              userId: currentUser.user_id,
              title: titulo,
              body: descricao,
              link,
              eventKey: 'chat-game:' + msg.id,
              onNavigate: (target) => {
                router.push(target);
                window.dispatchEvent(new CustomEvent('doodoo:switch_chat', { detail: { chatId: msg.canal_id, messageId: msg.id } }));
              },
            });
          }
          return;
        }

        // 3. Urgent Message (requires "Ciente")
        if (msg.metadata?.urgent === true && !msg.metadata?.deleted) {
          window.dispatchEvent(
            new CustomEvent('doodoo:chat_attention', {
              detail: { id: msg.id, channelId: msg.canal_id, senderId: msg.sender_id, sender: msg.sender_nome, text: msg.texto },
            })
          );
          if (!window.location.pathname.startsWith('/dashboard/conversas')) {
            setUnreadChatCount((prev) => prev + 1);
          }
          window.dispatchEvent(
            new CustomEvent('doodoo:notify', {
              detail: {
                title: groupLabel ? `Urgente · ${msg.sender_nome} (${groupLabel})` : `Urgente · ${msg.sender_nome}`,
                desc: `${msg.texto} — Requer confirmação de ciência.`,
                link,
                eventKey: 'chat-urgent:' + msg.id,
              },
            })
          );
          return;
        }

        // 4. Normal Chat Message
        const titulo = groupLabel ? `${msg.sender_nome} · ${groupLabel}` : `${msg.sender_nome} (Conversa direta)`;
        const descricao =
          msg.tipo === 'image'
            ? '📷 Enviou uma imagem.'
            : msg.tipo === 'file'
              ? `📎 Enviou o documento “${(msg.metadata?.fileName as string) || 'Arquivo'}”.`
              : msg.tipo === 'event'
                ? `📅 Convite de reunião: ${(msg.metadata?.eventDetails as { title?: string })?.title || msg.texto}`
                : msg.texto;
        const chatLink = link;

        if (!window.location.pathname.startsWith('/dashboard/conversas')) {
          setUnreadChatCount((prev) => prev + 1);
          window.dispatchEvent(
            new CustomEvent('doodoo:notify', {
              detail: { title: titulo, desc: descricao, link: chatLink, eventKey: 'chat:' + msg.id },
            })
          );
        } else if (document.hidden || !document.hasFocus()) {
          showDesktopNotification({
            userId: currentUser.user_id,
            title: titulo,
            body: descricao || '',
            link: chatLink,
            eventKey: 'chat:' + msg.id,
            onNavigate: (target) => {
              router.push(target);
              window.dispatchEvent(new CustomEvent('doodoo:switch_chat', { detail: { chatId: msg.canal_id, messageId: msg.id } }));
            },
          });
        }
    };

    // Unique topic per mount avoids Strict Mode / re-render async removeChannel() teardown collisions.
    const globalListener = supabase
      .channel(`doodoo_global_network_${currentUser.user_id}_${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'doodoo_perfis', filter: 'user_id=eq.' + currentUser.user_id },
        (payload) => {
          if (
            ['cargo', 'setor', 'status', 'nome'].some(
              (field) => field in payload.new && payload.new[field] !== currentUser[field as keyof typeof currentUser]
            )
          ) {
            clearChatReadCache(supabase);
            setCurrentUser(null);
            setAllowedTabs([]);
            if (payload.new.status === 'bloqueado') {
              setAccessIssue('denied');
            }
            setAccessVersion((v) => v + 1);
          } else {
            // Presence heartbeats must not rerender the portal. Preferences must
            // propagate to chat immediately after changing them in Settings.
            setCurrentUser(prev => {
              if (!prev) return prev;
              const next = { ...prev };
              for (const field of ['avatar_url', 'read_receipts', 'email_notifications'] as const) {
                if (field in payload.new) Object.assign(next, { [field]: payload.new[field] });
              }
              return next.avatar_url === prev.avatar_url && next.read_receipts === prev.read_receipts && next.email_notifications === prev.email_notifications ? prev : next;
            });
          }
        }
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'doodoo_permissoes' }, () => {
        clearChatReadCache(supabase);
        setAccessVersion((v) => v + 1);
      });

    if (chatAllowed) globalListener.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'doodoo_mensagens' }, payload => {
      invalidateChatReads(supabase, currentUser.user_id, 'messages');
      void handleIncomingChatMessage(payload.new as MessageRow);
    });
    if (chatAllowed) globalListener
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'doodoo_mensagens' }, (payload) => {
        const updated = payload.new as Partial<MessageRow> | undefined;
        const affectsMyUnread =
          !updated ||
          updated.metadata?.deleted === true ||
          Boolean(updated.metadata?.lidoPor?.includes(currentUser.nome));
        if (affectsMyUnread) {
          unreadCheckedAt = 0;
          invalidateChatReads(supabase, currentUser.user_id, 'messages');
        }
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'doodoo_mensagens' }, () => {
        unreadCheckedAt = 0;
        invalidateChatReads(supabase, currentUser.user_id, 'messages');
      });

    if (chatAllowed)
      globalListener.on('postgres_changes', { event: '*', schema: 'public', table: 'doodoo_canais' }, () => {
        nonMemberChannels.clear();
        invalidateChatReads(supabase, currentUser.user_id);
        void refreshMyChannelsAndUnread(true);
      });

    const recovery = chatAllowed ? startChatMessageRecovery({
      client: supabase, userId: currentUser.user_id, userName: currentUser.nome,
      channelIds: async () => { const ids = await refreshMyChannelsAndUnread(); return listening ? ids : undefined; },
      receive: handleIncomingChatMessage, status: setChatNotificationSyncFailed,
      hasReceived: id => seenChatMessages.has(id),
    }) : null;
    globalListener.subscribe(status => {
      recovery?.setRealtimeConnected(status === 'SUBSCRIBED');
    });

    // Instant Realtime Broadcast channel for Spark-style Buzz ("Vibrar tela") so alerts trigger in <100ms
    // across ANY portal page even if postgres_changes experiences WAL lag or reconnection.
    const buzzChannel = chatAllowed
      ? supabase
          .channel('doodoo:buzz:global', { config: { broadcast: { self: false } } })
          .on('broadcast', { event: 'message_committed' }, ({ payload }) => {
            const id = payload?.id;
            if (typeof id !== 'string' || !id || seenChatMessages.has(id) || pendingHintTimers.has(id)) return;
            // Give Postgres Realtime a brief head start so healthy deliveries avoid redundant REST GET + OPTIONS logs.
            const timerId = window.setTimeout(() => {
              pendingHintTimers.delete(id);
              if (listening && !seenChatMessages.has(id)) void recovery?.hint(id);
            }, 800);
            pendingHintTimers.set(id, timerId);
          })
          .on('broadcast', { event: 'buzz' }, ({ payload }) => {
            const p = payload as {
              id?: string;
              channelId?: string;
              channelName?: string;
              senderId?: string;
              sender?: string;
              recipientIds?: string[];
              sentAt?: string;
            } | null;
            if (!p?.id || !p.channelId || !p.senderId || !p.sender || p.senderId === currentUser.user_id) return;
            const targeted =
              (Array.isArray(p.recipientIds) && p.recipientIds.includes(currentUser.user_id)) ||
              meusCanaisRef.current.includes(p.channelId);
            if (!targeted) return;

            const link = `/dashboard/conversas?chatId=${encodeURIComponent(p.channelId)}&messageId=${encodeURIComponent(p.id)}`;
            const whereText = p.channelName ? `no grupo “${p.channelName}”` : 'em conversa direta';
            window.dispatchEvent(
              new CustomEvent('doodoo:chat_buzz', {
                detail: {
                  id: p.id,
                  channelId: p.channelId,
                  senderId: p.senderId,
                  sender: p.sender,
                  channelName: p.channelName,
                  sentAt: p.sentAt,
                },
              })
            );
            if (document.hidden || !document.hasFocus()) {
              showDesktopNotification({
                userId: currentUser.user_id,
                title: `${p.sender} vibrou sua tela!`,
                body: `Chamada de atenção ${whereText}. Clique para abrir a conversa.`,
                link,
                eventKey: 'chat-buzz:' + p.id,
                requireInteraction: true,
                onNavigate: (target) => {
                  router.push(target);
                  if (window.location.pathname.startsWith('/dashboard/conversas')) {
                    window.dispatchEvent(
                      new CustomEvent('doodoo:switch_chat', { detail: { chatId: p.channelId, messageId: p.id, focusInput: true } })
                    );
                  }
                },
              });
            }
            const timeStr = formatPortalTime(p.sentAt || serverNowDate());
            setNotifications((prev) =>
              prev.some((n) => n.eventKey === 'chat-buzz:' + p.id)
                ? prev
                : [
                    {
                      id: createNotificationId(),
                      title: `${p.sender} chamou sua atenção`,
                      desc: `Vibrou sua tela ${whereText}.`,
                      time: timeStr,
                      unread: true,
                      link,
                      eventKey: 'chat-buzz:' + p.id,
                    },
                    ...prev,
                  ].slice(0, 30)
            );
          })
          .subscribe()
      : null;

    const onSendBuzzBroadcast = (event: Event) => {
      if (!buzzChannel) return;
      const detail = (event as CustomEvent<Record<string, unknown>>).detail;
      if (!detail) return;
      void buzzChannel.send({ type: 'broadcast', event: 'buzz', payload: detail }).catch(() => {});
    };

    const onMessageCommitted = (event: Event) => {
      invalidateChatReads(supabase, currentUser.user_id, 'messages');
      const detail = (event as CustomEvent<{ id?: string }>).detail;
      if (!buzzChannel || typeof detail?.id !== 'string' || !detail.id) return;
      void buzzChannel.send({ type: 'broadcast', event: 'message_committed', payload: { id: detail.id } }).catch(() => {});
    };
    window.addEventListener('doodoo:chat_message_committed', onMessageCommitted);
    const onDirectoryChanged = () => {
      nonMemberChannels.clear();
      invalidateChatReads(supabase, currentUser.user_id);
      void refreshMyChannelsAndUnread(true);
    };
    window.addEventListener('doodoo:chat_directory_changed', onDirectoryChanged);

    const onWindowReturn = () => {
      if (document.visibilityState === 'visible') void refreshMyChannelsAndUnread();
    };
    window.addEventListener('doodoo:send_buzz_broadcast', onSendBuzzBroadcast);
    window.addEventListener('focus', onWindowReturn);
    document.addEventListener('visibilitychange', onWindowReturn);

    return () => {
      listening = false;
      for (const timerId of pendingHintTimers.values()) window.clearTimeout(timerId);
      pendingHintTimers.clear();
      recovery?.stop();
      window.removeEventListener('doodoo:chat_directory_changed', onDirectoryChanged);
      window.removeEventListener('doodoo:chat_message_committed', onMessageCommitted);
      window.removeEventListener('doodoo:send_buzz_broadcast', onSendBuzzBroadcast);
      window.removeEventListener('focus', onWindowReturn);
      document.removeEventListener('visibilitychange', onWindowReturn);
      void supabase.removeChannel(globalListener);
      if (buzzChannel) void supabase.removeChannel(buzzChannel);
    };
  }, [chatUser, sessionId, chatAllowed, router]);

  const markAllAsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  };

  const clearReadNotifications = () => {
    setNotifications((prev) => prev.filter((n) => n.unread));
  };

  const openNotificationLink = (link?: string) => {
    if (!link) return;
    try {
      const url = new URL(link, window.location.origin);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/dashboard')) throw new Error('Destino inválido');
      router.push(url.pathname + url.search);
      setIsNotifOpen(false);
      if (url.pathname === '/dashboard/tarefas' && window.location.pathname === '/dashboard/tarefas')
        window.dispatchEvent(
          new CustomEvent('doodoo:open_task', {
            detail: { taskId: url.searchParams.get('taskId'), tab: url.searchParams.get('tab') },
          })
        );
      const chatId = url.searchParams.get('chatId');
      if (chatId && window.location.pathname.startsWith('/dashboard/conversas'))
        window.dispatchEvent(
          new CustomEvent('doodoo:switch_chat', { detail: { chatId, messageId: url.searchParams.get('messageId') } })
        );
    } catch {
      setFeedback({ title: 'Destino indisponível', desc: 'A notificação não aponta para uma página válida do portal.' });
    }
  };

  useEffect(() => {
    const handleNewNotif = (e: Event) => {
      const { title, desc, link, eventKey } = (
        e as CustomEvent<{ title?: string; desc?: string; link?: string; eventKey?: string }>
      ).detail;
      if (!eventKey?.startsWith('chat-urgent:')) setFeedback({ title: title || 'Alerta', desc: desc || '' });
      if (eventKey && currentUser?.user_id) {
        playPortalSound(currentUser.user_id);
        showDesktopNotification({
          userId: currentUser.user_id,
          title: title || 'Alerta',
          body: desc || '',
          link,
          eventKey,
          onNavigate: (target) => {
            try {
              const url = new URL(target, window.location.origin);
              if (url.origin !== window.location.origin || !url.pathname.startsWith('/dashboard')) return;
              router.push(url.pathname + url.search);
              if (url.pathname === '/dashboard/tarefas' && window.location.pathname === '/dashboard/tarefas') {
                window.dispatchEvent(
                  new CustomEvent('doodoo:open_task', {
                    detail: { taskId: url.searchParams.get('taskId'), tab: url.searchParams.get('tab') },
                  })
                );
              }
              const chatId = url.searchParams.get('chatId');
              if (chatId && window.location.pathname.startsWith('/dashboard/conversas')) {
                window.dispatchEvent(
                  new CustomEvent('doodoo:switch_chat', {
                    detail: { chatId, messageId: url.searchParams.get('messageId') },
                  })
                );
              }
            } catch {
              /* Ignore invalid notification links. */
            }
          },
        });
      }
      // Apenas notificações acionáveis e úteis entram na Central de Alertas;
      // toasts transitórios (sem eventKey, como "Enviando...", "Salvo", "Erro") ficam só no banner temporário.
      if (!isPersistentNotificationKey(eventKey)) return;
      const timeStr = formatPortalTime(serverNowDate());
      setNotifications((prev) =>
        eventKey && prev.some((n) => n.eventKey === eventKey)
          ? prev
          : [
              { id: createNotificationId(), title: title || 'Alerta', desc: desc || '', time: timeStr, unread: true, link: link || '', eventKey },
              ...prev,
            ].slice(0, 30)
      );
    };
    window.addEventListener('doodoo:notify', handleNewNotif);
    return () => window.removeEventListener('doodoo:notify', handleNewNotif);
  }, [currentUser?.user_id, router]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const path = event.composedPath();
      const isOutsideDesktop = notifRef.current && !path.includes(notifRef.current) && !notifRef.current.contains(event.target as Node);
      const isOutsideMobile = mobileNotifRef.current && !path.includes(mobileNotifRef.current) && !mobileNotifRef.current.contains(event.target as Node);
      if (isOutsideDesktop && isOutsideMobile) setIsNotifOpen(false);
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  const toggleNotifPanel = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsNotifOpen((prev) => !prev);
  };

  const handleNotificationClick = (notif: AppNotification) => {
    setNotifications((prev) => prev.map((n) => (n.id === notif.id ? { ...n, unread: false } : n)));
    openNotificationLink(notif.link);
  };

  const rawNav = [
    { name: 'Visão Geral', icon: LayoutGrid, path: '/dashboard', badge: null, key: 'visao_geral' },
    { name: 'Chat', icon: MessageSquare, path: '/dashboard/conversas', badge: unreadChatCount > 0 ? unreadChatCount : null, key: 'chat' },
    { name: 'Tarefas', icon: CheckSquare, path: '/dashboard/tarefas', badge: null, key: 'tarefas' },
    { name: 'Agenda', icon: Calendar, path: '/dashboard/agenda', badge: null, key: 'agenda' },
    { name: 'Anotações', icon: StickyNote, path: '/dashboard/notas', badge: null, key: 'anotacoes' },
  ];

  const mainNav = rawNav.filter((item) => allowedTabs.includes(item.key));
  const currentPageTitle =
    mainNav.find((item) => (item.path === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(item.path)))?.name ||
    'Configurações';

  const isImmersivePage =
    pathname.startsWith('/dashboard/conversas') ||
    pathname.startsWith('/dashboard/tarefas') ||
    pathname.startsWith('/dashboard/agenda') ||
    pathname.startsWith('/dashboard/notas') ||
    pathname.startsWith('/dashboard/configuracoes');
  const unreadNotifCount = notifications.filter((n) => n.unread).length;
  const readNotifCount = notifications.length - unreadNotifCount;
  const filteredNotifications =
    notifFilter === 'all'
      ? notifications
      : notifications.filter((n) => classifyNotification(n.eventKey).group === notifFilter);

  const renderNotifIcon = (kind: ReturnType<typeof classifyNotification>['kind']) => {
    switch (kind) {
      case 'buzz':
        return <Zap className="w-3.5 h-3.5" />;
      case 'urgent':
        return <BellRing className="w-3.5 h-3.5" />;
      case 'game':
        return <Gamepad2 className="w-3.5 h-3.5" />;
      case 'task':
        return <CheckSquare className="w-3.5 h-3.5" />;
      case 'agenda':
        return <Calendar className="w-3.5 h-3.5" />;
      default:
        return <MessageSquare className="w-3.5 h-3.5" />;
    }
  };

  const renderNotifPanelBody = (maxHeightClass: string) => (
    <>
      <div className="px-3.5 py-3 border-b flex justify-between items-center gap-2" style={{ borderColor: 'var(--border-input)' }}>
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-bold text-sm truncate">Central de Alertas</h3>
          {unreadNotifCount > 0 && (
            <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-red-500/10 text-[var(--error-text)] flex-shrink-0">
              {unreadNotifCount} {unreadNotifCount === 1 ? 'nova' : 'novas'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {unreadNotifCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                markAllAsRead();
              }}
              className="text-[11px] font-semibold px-2 py-1 rounded-lg hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
              style={{ color: 'var(--tab-active)' }}
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Ler tudo
            </button>
          )}
          {readNotifCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                clearReadNotifications();
              }}
              className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
              title="Limpar notificações lidas"
              aria-label="Limpar notificações lidas"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {chatNotificationSyncFailed && <p role="status" className="mx-3 mt-2 text-xs text-[var(--text-muted)]">Não foi possível atualizar os avisos do chat. Tentando novamente…</p>}

      {/* Filtros por categoria */}
      <div className="px-2.5 pt-2 pb-1 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {(
          [
            { id: 'all', label: 'Todas' },
            { id: 'chat', label: 'Chat' },
            { id: 'tasks', label: 'Tarefas' },
            { id: 'agenda', label: 'Agenda' },
          ] as { id: NotifFilter; label: string }[]
        ).map((tab) => {
          const active = notifFilter === tab.id;
          const count =
            tab.id === 'all'
              ? notifications.filter((n) => n.unread).length
              : notifications.filter((n) => n.unread && classifyNotification(n.eventKey).group === tab.id).length;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setNotifFilter(tab.id)}
              className="flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1 border"
              style={
                active
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--tab-active) 10%, var(--bg-card))',
                      borderColor: 'color-mix(in srgb, var(--tab-active) 35%, var(--border-input))',
                      color: 'var(--tab-active)',
                    }
                  : {
                      backgroundColor: 'transparent',
                      borderColor: 'transparent',
                      color: 'var(--text-muted)',
                    }
              }
            >
              <span>{tab.label}</span>
              {count > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-red-500 text-white text-[9.5px] leading-tight font-bold">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {desktopPermission === 'default' && (
        <div
          className="mx-2 mt-1.5 px-3 py-2 rounded-xl border flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--tab-active) 7%, var(--bg-card))',
            borderColor: 'color-mix(in srgb, var(--tab-active) 24%, var(--border-input))',
          }}
        >
          <span className="text-[11px] leading-snug font-medium" style={{ color: 'var(--text-main)' }}>
            Permita alertas do dispositivo para tarefas, chat e agenda.
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void requestDesktopNotificationPermission().then((res) => setDesktopPermission(res));
            }}
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white flex-shrink-0 cursor-pointer hover:brightness-105"
            style={primaryActionStyle}
          >
            Permitir
          </button>
        </div>
      )}

      <div className={`p-2 ${maxHeightClass} overflow-y-auto custom-scrollbar space-y-1.5`}>
        {filteredNotifications.map((n, index) => {
          const meta = classifyNotification(n.eventKey);
          return (
            <div
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault();
                  event.currentTarget.click();
                }
              }}
              key={n.eventKey ? `${n.eventKey}:${n.id}` : `${n.id}:${index}`}
              data-notification-key={n.eventKey}
              data-unread={n.unread}
              onClick={() => handleNotificationClick(n)}
              className="p-3 rounded-xl border cursor-pointer transition-colors hover:brightness-[0.98]"
              style={
                n.unread
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--tab-active) 7%, var(--bg-card))',
                      borderColor: 'color-mix(in srgb, var(--tab-active) 26%, var(--border-input))',
                    }
                  : { backgroundColor: 'var(--bg-input)', borderColor: 'transparent' }
              }
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
                  style={{
                    color: meta.accent,
                    backgroundColor: `color-mix(in srgb, ${meta.accent} 12%, var(--bg-card))`,
                  }}
                >
                  {renderNotifIcon(meta.kind)}
                  {meta.label}
                </span>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    {n.time}
                  </span>
                  {n.unread && (
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: meta.accent }} />
                  )}
                </div>
              </div>
              <p className="text-xs font-bold leading-snug">{n.title}</p>
              <p className="text-[11.5px] mt-1 leading-relaxed line-clamp-2" style={{ color: 'var(--text-muted)' }}>
                {n.desc}
              </p>
            </div>
          );
        })}
        {filteredNotifications.length === 0 && (
          <div className="text-center py-8 px-4">
            <p className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
              Tudo em dia por aqui
            </p>
            <p className="text-[11px] mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {notifFilter === 'all'
                ? 'Novas mensagens, tarefas, compromissos da agenda e chamadas de atenção aparecerão aqui.'
                : 'Nenhuma notificação nesta categoria.'}
            </p>
          </div>
        )}
      </div>
    </>
  );

  const handleLogout = async () => {
    try {
      if (currentUser?.user_id) {
        try { localStorage.removeItem('doodoo:presence:' + currentUser.user_id + ':confirmed'); } catch { /* Optional coordination. */ }
        await supabase
          .from('doodoo_perfis')
          .update({ status_presenca: 'offline', last_seen: serverNowIso() })
          .eq('user_id', currentUser.user_id);
      }
    } catch {
      /* Never block sign-out. */
    }
    try {
      const result = await supabase.auth.signOut({ scope: 'local' });
      // This SDK can clear the local session even when remote revocation fails.
      // Confirm the local outcome so a successful exit never gets stuck on an expired-session screen.
      const remaining = await supabase.auth.getSession();
      if (remaining.error || remaining.data.session) throw remaining.error || result.error || new Error('Sign-out not confirmed');
      router.replace('/');
    } catch {
      portalPresence.retry();
      setFeedback({ title: 'Não foi possível sair', desc: 'Confira sua conexão e tente novamente.' });
    }
  };

  const handleIrisRedirect = async () => {
    if (environment !== 'shared') return;
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const urlIris = process.env.NEXT_PUBLIC_IRIS_URL || 'http://localhost:5173';
    window.location.href = session?.access_token
      ? `${urlIris}/#access_token=${session.access_token}&refresh_token=${session.refresh_token}`
      : urlIris;
  };

  if (sessionLoadFailed && !sessionId) return <EmptyState title="Não foi possível verificar sua sessão.">
    Confira sua conexão e tente novamente.
    <button type="button" className="ui-button ui-button-primary" onClick={() => retrySession.current()}>Tentar novamente</button>
  </EmptyState>;

  if (session === undefined || (sessionId && (isLoading || currentUser?.user_id !== sessionId) && !accessIssue))
    return <LoadingState label="Verificando acesso..." />;

  if (sessionId && (accessIssue || !currentUser)) return <EmptyState title={accessIssue === 'denied' ? 'Acesso não permitido' : 'Não foi possível verificar seu acesso.'}>
    {accessIssue === 'denied' ? 'Seu perfil está bloqueado ou sem acesso ao portal. Procure o administrador.' : 'Confira sua conexão. Você pode tentar novamente sem sair da sua conta.'}
    <button type="button" className="ui-button ui-button-primary" onClick={() => { setIsLoading(true); setAccessIssue(null); setAccessVersion(v => v + 1); }}>Tentar novamente</button>
    {accessIssue === 'denied' && <button type="button" className="ui-button ui-button-secondary" onClick={handleLogout}>Sair</button>}
  </EmptyState>;

  if (!sessionId || !currentUser) {
    return (
      <div
        className="fixed inset-0 z-50 flex flex-col items-center justify-center px-4 transition-colors duration-300"
        style={{ backgroundColor: 'var(--bg-page)', color: 'var(--text-main)' }}
      >
        {isLoading && sessionId ? (
          <div className="animate-pulse flex flex-col items-center">
            <BrandBadge size="lg" className="mb-4" />
          </div>
        ) : (
          <div
            className="max-w-md w-full p-8 sm:p-10 text-center space-y-6 rounded-2xl border"
            style={{ ...panelStyle, boxShadow: 'var(--shadow-card)' }}
          >
            <div className="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center border border-red-500/20 bg-red-500/10">
              <ShieldAlert className="w-8 h-8 text-[var(--error-text)]" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-2xl font-bold tracking-tight">Sessão Expirada</h1>
              <p className="text-sm font-medium" style={{ color: 'var(--text-muted)' }}>
                Sua sessão foi encerrada. Inicie sessão novamente para continuar.
              </p>
            </div>
            <button
              onClick={handleLogout}
              className="w-full py-3.5 rounded-xl text-white text-sm font-semibold transition-all hover:brightness-105 cursor-pointer"
              style={primaryActionStyle}
            >
              Fazer Login
            </button>
          </div>
        )}
      </div>
    );
  }

  const routeKey = pathname.startsWith('/dashboard/configuracoes')
    ? null
    : rawNav.find((item) => (item.path === '/dashboard' ? pathname === item.path : pathname.startsWith(item.path)))?.key;
  const permitted = !routeKey || allowedTabs.includes(routeKey);
  const isSettingsActive = pathname.startsWith('/dashboard/configuracoes');

  return (
    <PortalAccessContext.Provider value={portalAccess}>
    <PortalPresenceContext.Provider value={portalPresence}>
      <div
        data-chat-open={hideBottomNavOnMobile}
        className="app-shell flex h-[100dvh] overflow-hidden transition-colors duration-300 relative z-0"
        style={{ backgroundColor: 'var(--bg-page)', color: 'var(--text-main)' }}
      >
        {currentUser && allowedTabs.includes('chat') && <ChatAttention key={currentUser.user_id} userId={currentUser.user_id} />}
        {feedback &&
          createPortal(
            <div
              data-modal-live
              role="status"
              aria-live="polite"
              className="pointer-events-none fixed top-[max(.75rem,env(safe-area-inset-top))] left-1/2 z-[1100] w-[min(90vw,380px)] -translate-x-1/2 rounded-2xl border p-4"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                borderColor: 'var(--border-input)',
                boxShadow: 'var(--shadow-card-hover)',
              }}
            >
              <strong className="text-sm font-semibold">{feedback.title}</strong>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                {feedback.desc}
              </p>
            </div>,
            document.body
          )}

        {/* DOO DOO NAVIGATION — ENTERPRISE WORKSPACE RAIL */}
        <aside
          className={`${
            isCollapsed ? 'w-[72px]' : 'w-[248px]'
          } hidden lg:flex flex-col transition-all duration-200 relative z-40 flex-shrink-0 border-r`}
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-input)' }}
        >
          {/* Recolher/expandir menu */}
          <button
            type="button"
            aria-label={isCollapsed ? 'Expandir menu' : 'Recolher menu'}
            aria-expanded={!isCollapsed}
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="absolute -right-3 top-[16px] flex items-center justify-center w-6 h-6 rounded-full border shadow-sm transition-all hover:scale-105 z-50 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-input)',
              color: 'var(--text-muted)',
            }}
          >
            {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          </button>

          {/* Brand Header (aligned 56px with top bar) */}
          <div
            className={`h-[56px] shrink-0 flex items-center border-b ${isCollapsed ? 'justify-center px-0' : 'px-4'}`}
            style={{ borderColor: 'var(--border-input)' }}
          >
            <Link href="/dashboard" className="flex items-center gap-2.5 min-w-0">
              <BrandBadge size="sm" />
              {!isCollapsed && (
                <div className="min-w-0">
                  <div className="flex items-baseline gap-1 leading-none">
                    <span className="font-bold text-[15px] tracking-tight" style={{ color: 'var(--text-main)' }}>
                      Doo
                    </span>
                    <span className="font-bold text-[15px] tracking-tight" style={{ color: 'var(--tab-active)' }}>
                      Doo
                    </span>
                  </div>
                  <p
                    className="text-[10px] font-medium tracking-wide mt-0.5 truncate"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Portal Corporativo
                  </p>
                </div>
              )}
            </Link>
          </div>

          {/* Navegação Principal */}
          <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto custom-scrollbar">
            {!isCollapsed && (
              <div className="px-2.5 pb-1.5 pt-0.5 flex items-center justify-between gap-2">
                <span
                  className="text-[10px] font-semibold uppercase tracking-[0.1em]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Workspace
                </span>
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold truncate max-w-[120px] border"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-input)',
                    color: 'var(--text-main)',
                  }}
                  title={currentUser.setor || 'Corporativo'}
                >
                  <Building2 className="w-2.5 h-2.5 flex-shrink-0" style={{ color: 'var(--tab-active)' }} />
                  <span className="truncate">{currentUser.setor || 'Corporativo'}</span>
                </span>
              </div>
            )}

            {mainNav.map((item) => {
              const isActive = item.path === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(item.path);
              return (
                <Link
                  key={item.name}
                  href={item.path}
                  aria-current={isActive ? 'page' : undefined}
                  title={isCollapsed ? item.name : undefined}
                  className={`flex items-center ${
                    isCollapsed ? 'justify-center px-0 py-2.5' : 'justify-between px-3 py-2'
                  } rounded-[10px] border transition-colors group relative ${
                    isActive ? '' : 'border-transparent hover:bg-[var(--surface-hover)]'
                  }`}
                  style={isActive ? navActiveItemStyle : { color: 'var(--text-muted)' }}
                >
                  {isActive && !isCollapsed && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                      style={{ backgroundColor: 'var(--tab-active)' }}
                    />
                  )}
                  <div className={`flex items-center ${isCollapsed ? 'justify-center w-full' : 'gap-2.5 min-w-0 flex-1'}`}>
                    <item.icon
                      className={`w-[17px] h-[17px] flex-shrink-0 transition-colors ${
                        isActive ? '' : 'group-hover:text-[var(--text-main)]'
                      }`}
                      style={isActive ? { color: 'var(--tab-active)' } : undefined}
                    />
                    {!isCollapsed && (
                      <span
                        className={`text-[13.5px] tracking-[-0.01em] truncate transition-colors ${
                          isActive ? 'font-semibold' : 'font-medium group-hover:text-[var(--text-main)]'
                        }`}
                        style={isActive ? { color: 'var(--text-main)' } : undefined}
                      >
                        {item.name}
                      </span>
                    )}
                  </div>
                  {item.badge && !isCollapsed && (
                    <span
                      className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none tabular-nums"
                      style={
                        isActive
                          ? { backgroundColor: 'var(--tab-active)', color: '#ffffff' }
                          : { backgroundColor: '#ef4444', color: '#ffffff' }
                      }
                    >
                      {item.badge}
                    </span>
                  )}
                  {item.badge && isCollapsed && (
                    <span
                      className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-red-500 ring-2"
                      style={{ '--tw-ring-color': 'var(--bg-card)' } as React.CSSProperties}
                    />
                  )}
                </Link>
              );
            })}

            <div className="my-3 h-px" style={{ backgroundColor: 'var(--border-input)' }} />

            {!isCollapsed && (
              <p
                className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Sistema
              </p>
            )}

            <Link
              href="/dashboard/configuracoes"
              aria-current={isSettingsActive ? 'page' : undefined}
              title={isCollapsed ? 'Configurações' : undefined}
              className={`flex items-center ${
                isCollapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2'
              } rounded-[10px] border transition-colors group relative ${
                isSettingsActive ? '' : 'border-transparent hover:bg-[var(--surface-hover)]'
              }`}
              style={isSettingsActive ? navActiveItemStyle : { color: 'var(--text-muted)' }}
            >
              {isSettingsActive && !isCollapsed && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                  style={{ backgroundColor: 'var(--tab-active)' }}
                />
              )}
              <Settings
                className={`w-[17px] h-[17px] flex-shrink-0 transition-colors ${
                  isSettingsActive ? '' : 'group-hover:text-[var(--text-main)]'
                }`}
                style={isSettingsActive ? { color: 'var(--tab-active)' } : undefined}
              />
              {!isCollapsed && (
                <span
                  className={`text-[13.5px] tracking-[-0.01em] truncate transition-colors ${
                    isSettingsActive ? 'font-semibold' : 'font-medium group-hover:text-[var(--text-main)]'
                  }`}
                  style={isSettingsActive ? { color: 'var(--text-main)' } : undefined}
                >
                  Configurações
                </span>
              )}
            </Link>

            <button
              type="button"
              disabled={environment !== 'shared'}
              title={environment !== 'shared' ? 'Integração Iris desativada neste ambiente' : isCollapsed ? 'Iris Gestão' : undefined}
              onClick={handleIrisRedirect}
              className={`w-full flex items-center ${
                isCollapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2'
              } rounded-[10px] border border-transparent transition-colors group cursor-pointer text-left hover:bg-[var(--surface-hover)]`}
              style={{ color: 'var(--text-muted)' }}
            >
              <ExternalLink className="w-[17px] h-[17px] flex-shrink-0 group-hover:text-[var(--text-main)] transition-colors" />
              {!isCollapsed && (
                <span className="text-[13.5px] font-medium tracking-[-0.01em] truncate group-hover:text-[var(--text-main)] transition-colors">
                  Iris Gestão
                </span>
              )}
            </button>
          </nav>

          {/* Rodapé do Usuário + Ações */}
          <div className="p-3 mt-auto border-t space-y-2" style={{ borderColor: 'var(--border-input)' }}>
            <Link
              href="/dashboard/configuracoes"
              className={`flex items-center ${
                isCollapsed ? 'justify-center p-1' : 'gap-2.5 p-2'
              } rounded-[10px] transition-colors hover:bg-[var(--surface-hover)]`}
            >
              <div className="relative flex-shrink-0">
                {currentUser.avatar_url ? (
                  <img
                    src={currentUser.avatar_url}
                    alt="Avatar"
                    className="w-8 h-8 rounded-lg object-cover border"
                    style={{ borderColor: 'var(--border-input)' }}
                  />
                ) : (
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-white font-semibold text-xs"
                    style={primaryActionStyle}
                  >
                    {getInitials(currentUser.nome || '')}
                  </div>
                )}
              </div>
              {!isCollapsed && (
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold leading-tight truncate" title={currentUser.nome || ''}>
                    {currentUser.nome}
                  </p>
                  <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }} title={currentUser.cargo || ''}>
                    {formatRole(currentUser.cargo)}
                  </p>
                </div>
              )}
            </Link>

            {!pwa.installed && pwa.canInstall && (
              <button
                type="button"
                aria-label="Instalar aplicativo Doo Doo"
                aria-disabled={pwa.installing || undefined}
                onClick={async () => {
                  if (pwa.installing) return;
                  const result = await pwa.install();
                  if (result === 'accepted') {
                    setFeedback({ title: 'Instalação iniciada', desc: 'O Doo Doo será aberto como aplicativo dedicado.' });
                  }
                }}
                title={isCollapsed ? 'Instalar aplicativo' : undefined}
                className={`w-full flex items-center justify-center gap-2 ${
                  isCollapsed ? 'py-2 px-0' : 'py-2 px-3'
                } rounded-[10px] border text-xs font-semibold transition-colors cursor-pointer hover:brightness-105`}
                style={navActiveItemStyle}
              >
                <Download className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                {!isCollapsed && <span>{pwa.installing ? 'Instalando…' : 'Instalar app'}</span>}
              </button>
            )}

            <button
              type="button"
              aria-label="Sair do sistema"
              onClick={handleLogout}
              title={isCollapsed ? 'Sair do sistema' : undefined}
              className={`w-full flex items-center ${
                isCollapsed ? 'justify-center py-2 px-0' : 'justify-center gap-2 py-2 px-3'
              } rounded-[10px] border text-xs font-medium transition-colors cursor-pointer hover:bg-red-500/10 hover:text-[var(--error-text)] hover:border-red-500/30`}
              style={{
                backgroundColor: 'transparent',
                borderColor: 'var(--border-input)',
                color: 'var(--text-muted)',
              }}
            >
              <LogOut className="w-3.5 h-3.5 flex-shrink-0" />
              {!isCollapsed && <span>Sair do sistema</span>}
            </button>
          </div>
        </aside>

        {/* ÁREA PRINCIPAL */}
        <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <header
            className={`portal-page-header relative z-20 shrink-0 min-h-[56px] items-center justify-between px-4 md:px-6 transition-colors duration-200 ${
              hideBottomNavOnMobile ? 'hidden' : pathname.startsWith('/dashboard/tarefas') ? 'hidden lg:flex' : 'flex'
            }`}
            style={headerStyle}
          >
            <div className="portal-header-identity flex min-w-0 items-center gap-2.5">
              {/* Marca compacta no Mobile */}
              <div className="portal-mobile-brand lg:hidden flex items-center gap-2 min-w-0">
                <BrandBadge size="sm" />
              </div>

              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="hidden sm:inline text-xs font-medium"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Doo Doo
                </span>
                <span className="hidden sm:inline text-xs opacity-35">/</span>
                <h2 className="text-[15px] md:text-[15px] font-semibold tracking-tight truncate">{currentPageTitle}</h2>
              </div>
            </div>

            <div className="portal-header-actions flex items-center gap-2.5">
              {/* Central de Alertas — Desktop */}
              <div className="hidden lg:block relative" ref={notifRef}>
                <button
                  type="button"
                  aria-label="Notificações"
                  aria-expanded={isNotifOpen}
                  onClick={toggleNotifPanel}
                  className="inline-flex items-center gap-2 px-3 py-1.5 min-h-[36px] rounded-[10px] border text-xs font-medium transition-colors cursor-pointer relative hover:bg-[var(--surface-hover)]"
                  style={
                    isNotifOpen
                      ? navActiveItemStyle
                      : {
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-input)',
                          color: 'var(--text-main)',
                        }
                  }
                >
                  <Bell className="w-4 h-4 flex-shrink-0" style={{ color: isNotifOpen ? 'var(--tab-active)' : 'var(--text-muted)' }} />
                  <span>Notificações</span>
                  {unreadNotifCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-semibold leading-none tabular-nums">
                      {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                    </span>
                  )}
                </button>

                {isNotifOpen && (
                  <div
                    className="absolute top-[calc(100%+8px)] right-0 w-[392px] rounded-2xl p-2 z-[999]"
                    style={solidDropdown}
                  >
                    {renderNotifPanelBody('max-h-[58vh]')}
                  </div>
                )}
              </div>

              {/* Mobile Profile & Alerts */}
              <div className="lg:hidden flex items-center gap-2" ref={mobileNotifRef}>
                <Link href="/dashboard/configuracoes" aria-label="Meu perfil" className="portal-mobile-profile lg:hidden" aria-current={isSettingsActive ? 'page' : undefined}>{currentUser.avatar_url ? <img src={currentUser.avatar_url} alt="" /> : <span>{getInitials(currentUser.nome)}</span>}</Link>
                <div className="relative">
                  <button
                    type="button"
                    aria-label="Notificações"
                    aria-expanded={isNotifOpen}
                    onClick={toggleNotifPanel}
                    className="portal-mobile-alerts p-2.5 rounded-xl cursor-pointer border relative transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-input)',
                      color: 'var(--text-main)',
                    }}
                  >
                    <Bell className="w-5 h-5" />
                    {unreadNotifCount > 0 && (
                      <span
                        className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold flex items-center justify-center border-2"
                        style={{ borderColor: 'var(--bg-card)' }}
                      >
                        {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                      </span>
                    )}
                  </button>

                  {isNotifOpen && (
                    <div
                      className="absolute top-14 right-0 w-[88vw] max-w-[360px] rounded-2xl p-2 z-[999]"
                      style={solidDropdown}
                    >
                      {renderNotifPanelBody('max-h-[52vh]')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </header>

          <ConnectionStatus />

          <main
            data-immersive={isImmersivePage}
            className={`portal-content flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain ${
              isImmersivePage ? (hideBottomNavOnMobile ? 'p-0' : 'p-0 md:p-5') : 'px-4 md:px-8 pt-5'
            } ${
              hideBottomNavOnMobile ? 'pb-0 lg:pb-5' : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:pb-6'
            } custom-scrollbar`}
          >
            {permitted ? (
              <div key={currentUser.user_id} className="contents">
                {children}
              </div>
            ) : (
              <EmptyState title="Acesso não permitido">
                Seu perfil não tem acesso a esta aba. Solicite a liberação ao administrador.
              </EmptyState>
            )}
          </main>

          <MobileNavigation items={mainNav} pathname={pathname} hidden={hideBottomNavOnMobile} profile={currentUser} openIris={handleIrisRedirect} irisEnabled={environment === 'shared'} signOut={handleLogout} />
        </div>
      </div>
    </PortalPresenceContext.Provider>
    </PortalAccessContext.Provider>
  );
}
