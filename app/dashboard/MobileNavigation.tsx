'use client';
import Link, { useLinkStatus } from 'next/link';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Check, ChevronRight, Download, ExternalLink, Loader2, LogOut, MoreHorizontal, PlusSquare, Settings, Share, Smartphone, WifiOff, type LucideIcon } from 'lucide-react';
import { usePwa } from '../components/PwaProvider';
import ModalShell from './ModalShell';

interface NavItem { name: string; path: string; icon: LucideIcon; key: string; badge: number | null; }
interface Props {
  items: NavItem[];
  pathname: string;
  hidden: boolean;
  profile: { nome: string; setor: string; avatar_url?: string };
  openIris: () => void;
  irisEnabled: boolean;
  signOut: () => Promise<void>;
}
function NavigationFeedback() {
  const { pending } = useLinkStatus();
  return <><span className="mobile-tab-pending" data-pending={pending} aria-hidden="true" />{pending && <span role="status" className="sr-only">Abrindo aba…</span>}</>;
}
const label = (item: NavItem) => item.key === 'visao_geral' ? 'Início' : item.key === 'anotacoes' ? 'Notas' : item.name;

export function ConnectionStatus() {
  const { online } = usePwa();
  if (online) return null;
  return <div role="status" className="portal-connection-status"><WifiOff size={15} /><span>Sem conexão. Aguarde a rede para salvar alterações.</span></div>;
}

export default function MobileNavigation({ items, pathname, hidden, profile, openIris, irisEnabled, signOut }: Props) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [installFeedback, setInstallFeedback] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const pwa = usePwa();
  useLayoutEffect(() => () => { setMoreOpen(false); setInstallOpen(false); }, [pathname]);
  const primary = items.slice(0, 4);
  const secondary = items.slice(4);
  const secondaryActive = pathname.startsWith('/dashboard/configuracoes') || secondary.some(item => pathname.startsWith(item.path));
  useEffect(() => {
    const desktop = window.matchMedia('(min-width:1024px)');
    const close = () => { if (desktop.matches) { setMoreOpen(false); setInstallOpen(false); } };
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);
  const closeMenus = () => { setMoreOpen(false); setInstallOpen(false); };
  return <>
    <nav aria-label="Navegação principal do aplicativo" className="portal-bottom-nav lg:hidden" hidden={hidden}>
      {primary.map(item => {
        const active = item.path === '/dashboard' ? pathname === item.path : pathname.startsWith(item.path);
        return <Link key={item.key} href={item.path} aria-current={active ? 'page' : undefined} className="mobile-tab" onNavigate={closeMenus}>
          <span className="mobile-tab-icon"><item.icon size={23} strokeWidth={active ? 2.1 : 1.7} />{item.badge !== null && <span className="mobile-tab-badge">{item.badge > 99 ? '99+' : item.badge}</span>}</span>
          <span className="mobile-tab-label">{label(item)}</span><NavigationFeedback />
        </Link>;
      })}
      <button type="button" aria-label="Mais opções" aria-expanded={moreOpen} data-active={secondaryActive || moreOpen} className="mobile-tab" onClick={() => setMoreOpen(true)}>
        <span className="mobile-tab-icon"><MoreHorizontal size={23} strokeWidth={1.9} /></span><span className="mobile-tab-label">Mais</span>
      </button>
    </nav>
    <ModalShell open={moreOpen} onClose={() => setMoreOpen(false)} title="Seu Doo Doo" description="Tudo o que você precisa, por perto." presentation="sheet" size="sm">
      <div className="mobile-menu-content">
        <Link href="/dashboard/configuracoes" onNavigate={closeMenus} className="mobile-account-card">
          <span className="mobile-account-avatar">{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : profile.nome.split(' ').filter(Boolean).slice(0, 2).map(name => name[0]).join('')}</span>
          <span><strong>{profile.nome}</strong><small>{profile.setor} · Meu perfil</small></span><ChevronRight size={18} />
        </Link>
        <div className="mobile-menu-group">
          {secondary.map(item => <Link key={item.key} href={item.path} onNavigate={closeMenus} aria-current={pathname.startsWith(item.path) ? 'page' : undefined} className="mobile-menu-row"><span className="mobile-menu-icon"><item.icon size={20} /></span><span>{item.name}</span><ChevronRight size={17} /></Link>)}
          <Link href="/dashboard/configuracoes" onNavigate={closeMenus} className="mobile-menu-row"><span className="mobile-menu-icon"><Settings size={20} /></span><span>Configurações</span><ChevronRight size={17} /></Link>
          {irisEnabled && <button type="button" onClick={() => { setMoreOpen(false); openIris(); }} className="mobile-menu-row"><span className="mobile-menu-icon"><ExternalLink size={20} /></span><span>Iris Gestão</span><ExternalLink size={16} /></button>}
        </div>
        <button type="button" className="mobile-install-card" onClick={() => { setMoreOpen(false); setInstallFeedback(''); setInstallOpen(true); }}>
          <span className="mobile-menu-icon"><Smartphone size={22} /></span><span><strong>{pwa.installed ? 'Doo Doo instalado' : 'Doo Doo na Tela de Início'}</strong><small>{pwa.installed ? 'Seu portal já abre como aplicativo.' : 'Acesso direto, com mais espaço para você.'}</small></span>{pwa.installed ? <Check size={18} /> : <ChevronRight size={17} />}
        </button>
        <button type="button" className="mobile-sign-out" disabled={signingOut} onClick={async () => { setSigningOut(true); try { await signOut(); } finally { setSigningOut(false); } }}>{signingOut ? <Loader2 size={18} className="animate-spin" /> : <LogOut size={18} />}<span>{signingOut ? 'Saindo…' : 'Sair do Doo Doo'}</span></button>
      </div>
    </ModalShell>
    <ModalShell open={installOpen} onClose={() => setInstallOpen(false)} title="Seu portal como aplicativo" presentation="sheet" size="sm">
      <div className="mobile-install-guide">
        <img src="/apple-touch-icon.png" alt="Doo Doo" width={64} height={64} />
        <h3>Doo Doo, sempre à mão.</h3><p>Abra pela Tela de Início, com uma janela dedicada e mais espaço para trabalhar.</p>
        {pwa.installed ? <p className="mobile-install-success"><Check size={18} />Você já está usando o aplicativo instalado.</p> : pwa.canInstall ? <button className="mobile-install-primary" type="button" aria-disabled={pwa.installing || undefined} onClick={async () => { if (pwa.installing) return; const result = await pwa.install(); setInstallFeedback(result === 'accepted' ? 'Instalação solicitada ao navegador.' : result === 'dismissed' ? 'Você pode instalar quando quiser.' : 'Use o menu do navegador para adicionar à Tela de Início.'); }}>{pwa.installing ? <Loader2 className="animate-spin" size={18} /> : <Download size={18} />}Instalar Doo Doo</button> : <ol className="mobile-install-steps">
          <li><Share size={20} /><span>{pwa.ios ? 'No Safari, abra o menu e toque em Compartilhar.' : 'Abra o menu do navegador.'}</span></li>
          <li><PlusSquare size={20} /><span>Escolha <strong>Adicionar à Tela de Início</strong>{pwa.ios ? '.' : ' ou Instalar aplicativo.'}</span></li>
          <li><Check size={20} /><span>{pwa.ios ? 'Se aparecer, ative Abrir como App e confirme em Adicionar.' : 'Confirme a instalação e abra pelo ícone do Doo Doo.'}</span></li>
        </ol>}
        {installFeedback && <p role="status">{installFeedback}</p>}
      </div>
    </ModalShell>
  </>;
}
