'use client';
import { useEffect, useState } from 'react';
import { Bell, Check, Download, Keyboard, Monitor, Play, Smartphone, Volume2 } from 'lucide-react';
import { usePwa } from '../../components/PwaProvider';
import {
  getDesktopNotificationPermission,
  readDesktopNotificationEnabled,
  requestDesktopNotificationPermission,
  saveDesktopNotificationEnabled,
  sendTestDesktopNotification,
  type DesktopNotificationPermission,
} from '../../lib/desktopNotifications';
import {
  playPortalSound,
  notificationTones,
  readSoundPreference,
  saveSoundPreference,
  unlockPortalAudio,
  type SoundPreference,
  type NotificationTone,
} from '../../lib/notificationSound';

export default function NotificationPreferences({ userId }: { userId: string }) {
  const [sound, setSound] = useState<SoundPreference>(() => readSoundPreference(userId));
  const [typing, setTyping] = useState(() => {
    try {
      return localStorage.getItem('doodoo:typing:' + userId) !== 'off';
    } catch {
      return true;
    }
  });
  const [desktopEnabled, setDesktopEnabled] = useState(() => readDesktopNotificationEnabled(userId));
  const [desktopPermission, setDesktopPermission] = useState<DesktopNotificationPermission>(() =>
    getDesktopNotificationPermission()
  );
  const [feedback, setFeedback] = useState('');
  const [desktopFeedback, setDesktopFeedback] = useState('');
  const [soundFeedback, setSoundFeedback] = useState('');
  const [installFeedback, setInstallFeedback] = useState('');
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const pwa = usePwa();

  const desktopStatus = desktopPermission === 'unsupported'
    ? { title: 'Indisponível neste navegador', tone: 'muted' }
    : desktopPermission === 'denied'
      ? { title: 'Bloqueado pelo navegador', tone: 'warning' }
      : !desktopEnabled
        ? { title: 'Alertas pausados', tone: 'muted' }
        : desktopPermission === 'default'
          ? { title: 'Aguardando permissão', tone: 'warning' }
          : { title: 'Permissão liberada · alertas ativados', tone: 'active' };

  useEffect(() => {
    const restore = () => {
      setSound(readSoundPreference(userId));
      setDesktopEnabled(readDesktopNotificationEnabled(userId));
      setDesktopPermission(getDesktopNotificationPermission());
      try {
        setTyping(localStorage.getItem('doodoo:typing:' + userId) !== 'off');
      } catch {
        /* Ignore */
      }
    };
    window.addEventListener('storage', restore);
    window.addEventListener('doodoo:desktop_notif_preference', restore);
    window.addEventListener('focus', restore);
    const onVisible = () => { if (document.visibilityState === 'visible') restore(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', restore);
      window.removeEventListener('doodoo:desktop_notif_preference', restore);
      window.removeEventListener('focus', restore);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  const update = (patch: Partial<SoundPreference>) => {
    const next = { ...sound, ...patch };
    setSound(next);
    try {
      saveSoundPreference(userId, next);
      setSoundFeedback('Preferências salvas neste dispositivo.');
    } catch {
      setSound(sound);
      setSoundFeedback('Não foi possível guardar as preferências neste dispositivo.');
    }
  };

  const previewSound = async (tone: NotificationTone = sound.tone) => {
    await unlockPortalAudio();
    const played = playPortalSound(userId, true, tone);
    const name = notificationTones.find(item => item.id === tone)?.name || 'Suave';
    setSoundFeedback(played ? `Toque de teste reproduzido · ${name}.` : sound.volume === 0 ? 'O volume está em 0%. Aumente um pouco para ouvir o toque.' : 'Verifique o volume e se o navegador permite áudio.');
  };

  const handleDesktopToggle = async (checked: boolean) => {
    if (isRequestingPermission) return;
    setDesktopEnabled(checked);
    try {
      saveDesktopNotificationEnabled(userId, checked);
      if (checked && desktopPermission === 'default') {
        setIsRequestingPermission(true);
        const permission = await requestDesktopNotificationPermission();
        setDesktopPermission(permission);
        setDesktopFeedback(
          permission === 'granted'
            ? 'Alertas do dispositivo ativados neste navegador.'
            : 'Permissão de notificação não concedida no navegador.'
        );
      } else {
        setDesktopFeedback(checked ? (desktopPermission === 'granted' ? 'Alertas do dispositivo ativados.' : 'Preferência salva. A permissão do navegador ainda precisa ser liberada.') : 'Alertas do dispositivo pausados.');
      }
    } catch {
      setDesktopEnabled(desktopEnabled);
      setDesktopFeedback('Não foi possível salvar esta preferência.');
    } finally {
      setIsRequestingPermission(false);
    }
  };

  const handleRequestPermission = async () => {
    if (isRequestingPermission) return;
    setIsRequestingPermission(true);
    const permission = await requestDesktopNotificationPermission();
    setIsRequestingPermission(false);
    setDesktopPermission(permission);
    if (permission === 'granted') {
      setDesktopEnabled(true);
      try {
        saveDesktopNotificationEnabled(userId, true);
      } catch {
        setDesktopEnabled(desktopEnabled);
        setDesktopFeedback('A permissão foi concedida, mas não foi possível salvar sua preferência neste navegador.');
        return;
      }
      setDesktopFeedback('Permissão concedida. Você já pode testar uma notificação.');
    } else if (permission === 'denied') {
      setDesktopFeedback('Notificações bloqueadas no navegador. Libere na barra de endereço.');
    }
  };

  return (
    <section className="settings-preferences">
      <p className="settings-autosave-note"><Check size={16} aria-hidden="true" /><span>As opções abaixo são salvas automaticamente neste navegador.</span></p>
      <div className="settings-section-title">
        <span>
          <Monitor size={20} />
        </span>
        <div>
          <h3>Alertas do dispositivo</h3>
          <p>Apenas para novas tarefas, mudança de status de tarefas, mensagens no chat e eventos da agenda.</p>
        </div>
      </div>

      <div className="settings-desktop-status" data-tone={desktopStatus.tone} role="status">
        <strong>{desktopStatus.title}</strong>
        <span>Os pop-ups dependem deste portal aberto e conectado. Com o portal fechado, eles não são enviados.</span>
      </div>

      <label className="settings-preference-row">
        <span>
          <strong>Receber notificações neste dispositivo</strong>
          <small>
            {desktopPermission === 'unsupported'
              ? 'Este navegador não suporta notificações nativas.'
              : desktopPermission === 'denied'
                ? 'Bloqueado no navegador — clique no cadeado da barra de endereço para liberar.'
                : desktopPermission === 'granted'
                  ? 'Permissão liberada neste navegador.'
                  : 'Clique em Permitir para receber alertas na área de trabalho.'}
          </small>
        </span>
        <input
          aria-label="Receber notificações neste dispositivo"
          type="checkbox"
          checked={desktopEnabled}
          disabled={desktopPermission === 'unsupported' || isRequestingPermission}
          onChange={(e) => void handleDesktopToggle(e.target.checked)}
        />
      </label>

      {desktopPermission !== 'unsupported' && (
        <div className="settings-sound-controls">
          {desktopPermission === 'default' ? (
            <button type="button" disabled={isRequestingPermission} onClick={() => void handleRequestPermission()}>
              <Bell size={16} />
              {isRequestingPermission ? 'Aguardando o navegador…' : 'Permitir notificações'}
            </button>
          ) : desktopPermission === 'granted' ? (
            <button
              type="button"
              disabled={!desktopEnabled}
              onClick={() => {
                const ok = sendTestDesktopNotification();
                setDesktopFeedback(
                  ok
                    ? 'Teste solicitado ao navegador. Confira se o pop-up apareceu; o modo Não Perturbe pode ocultá-lo.'
                    : 'O navegador não conseguiu criar o pop-up. Confira as permissões; alguns navegadores de celular não aceitam este tipo de alerta.'
                );
              }}
            >
              <Monitor size={16} />
              Testar notificação
            </button>
          ) : <p className="settings-local-note">Para ativar os alertas, libere as notificações nas permissões deste site no navegador.</p>}
        </div>
      )}
      <p role="status" className="settings-preference-feedback settings-desktop-feedback">{desktopFeedback}</p>
      <p className="settings-local-note">O status Ocupado silencia os alertas automáticos. O botão de teste verifica a solicitação ao navegador; a exibição depende também das configurações do dispositivo.</p>

      <div className="settings-section-title">
        <span>
          <Volume2 size={20} />
        </span>
        <div>
          <h3>Som das notificações</h3>
          <p>Notas suaves, com início delicado e final que desaparece aos poucos.</p>
        </div>
      </div>
      <label className="settings-preference-row">
        <span>
          <strong>Ativar som</strong>
          <small>Para novas mensagens e avisos recebidos no portal.</small>
        </span>
        <input
          aria-label="Ativar som das notificações"
          type="checkbox"
          checked={sound.enabled}
          onChange={(e) => update({ enabled: e.target.checked })}
        />
      </label>
      <div className="settings-sound-controls">
        <label>
          Toque
          <select
            aria-label="Toque de notificação"
            value={sound.tone}
            onChange={(e) => update({ tone: e.target.value as SoundPreference['tone'] })}
          >
            {notificationTones.map(tone => <option key={tone.id} value={tone.id}>{tone.name}</option>)}
          </select>
        </label>
        <label>
          Volume · {Math.round(sound.volume * 200)}%
          <input
            aria-label="Volume das notificações"
            type="range"
            min="0"
            max="0.5"
            step="0.025"
            aria-valuetext={`${Math.round(sound.volume * 200)}%`}
            value={sound.volume}
            onChange={(e) => update({ volume: Number(e.target.value) })}
          />
        </label>
        <button
          type="button"
          onClick={() => void previewSound()}
        >
          <Bell size={16} />
          Ouvir toque
        </button>
      </div>
      <p className="settings-local-note">{notificationTones.find(tone => tone.id === sound.tone)?.description} O volume escolhido vale para os avisos do portal.</p>
      <details className="settings-sound-gallery">
        <summary>Experimentar os cinco toques<span>Ouça antes de escolher</span></summary>
        <div className="settings-sound-presets" role="group" aria-label="Comparar toques de notificação">
          {notificationTones.map(tone => <div key={tone.id} className="settings-sound-preset" data-selected={sound.tone === tone.id}>
            <button type="button" className="settings-tone-select" aria-pressed={sound.tone === tone.id} onClick={() => update({ tone: tone.id })}>
              <span><strong>{tone.name}</strong><small>{tone.description}</small></span>
              {sound.tone === tone.id && <Check size={16} aria-hidden="true" />}
            </button>
            <button type="button" className="settings-tone-play" aria-label={`Ouvir ${tone.name}`} onClick={() => void previewSound(tone.id)}><Play size={16} aria-hidden="true" /></button>
          </div>)}
        </div>
      </details>
      <p role="status" className="settings-preference-feedback settings-sound-feedback">{soundFeedback}</p>

      <div className="settings-section-title">
        <span>
          <Keyboard size={20} />
        </span>
        <div>
          <h3>Indicador de digitação</h3>
          <p>Sem compartilhar o texto que você está escrevendo.</p>
        </div>
      </div>
      <label className="settings-preference-row">
        <span>
          <strong>Mostrar quando estou digitando</strong>
          <small>Visível apenas para participantes da conversa, por alguns segundos.</small>
        </span>
        <input
          aria-label="Mostrar quando estou digitando"
          type="checkbox"
          checked={typing}
          onChange={(e) => {
            setTyping(e.target.checked);
            try {
              localStorage.setItem('doodoo:typing:' + userId, e.target.checked ? 'on' : 'off');
              window.dispatchEvent(new Event('doodoo:typing_preference'));
              setFeedback('Preferência salva neste dispositivo.');
            } catch {
              setTyping(typing);
              setFeedback('Não foi possível salvar esta preferência.');
            }
          }}
        />
      </label>
      <p className="settings-local-note">
        Preferências deste navegador. O áudio pode precisar de um toque seu para ser liberado pelo iPhone.
      </p>
      <p role="status" className="settings-preference-feedback">
        {feedback}
      </p>

      {(pwa.installed || pwa.canInstall) && (
        <>
          <div className="settings-section-title">
            <span>
              <Smartphone size={20} />
            </span>
            <div>
              <h3>Aplicativo Doo Doo (PWA)</h3>
              <p>Use o portal em janela dedicada, com atalhos rápidos e ícone nativo.</p>
            </div>
          </div>
          {pwa.installed ? (
            <div className="settings-desktop-status" data-tone="active" role="status">
              <strong>Aplicativo instalado neste dispositivo</strong>
              <span>Você já está usando o Doo Doo no modo aplicativo dedicado.</span>
            </div>
          ) : (
            <div className="settings-sound-controls">
              <button
                type="button"
                aria-disabled={pwa.installing || undefined}
                onClick={async () => {
                  if (pwa.installing) return;
                  const result = await pwa.install();
                  setInstallFeedback(
                    result === 'accepted'
                      ? 'Instalação iniciada pelo navegador.'
                      : result === 'dismissed'
                        ? 'Instalação cancelada. Você pode instalar quando quiser.'
                        : 'Use o menu do navegador para instalar o aplicativo.'
                  );
                }}
              >
                <Download size={16} aria-hidden="true" />
                {pwa.installing ? 'Solicitando instalação…' : 'Instalar Doo Doo'}
              </button>
            </div>
          )}
          <p role="status" className="settings-preference-feedback">
            {installFeedback}
          </p>
        </>
      )}
    </section>
  );
}
