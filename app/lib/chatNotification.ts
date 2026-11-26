import { gameLabel } from './chatGames';
import type { MessageRow } from './models';

export function chatNotification(message: MessageRow, channel?: { nome: string; is_direct?: boolean }) {
  const sender = message.sender_nome || 'Participante da conversa';
  const group = channel && !channel.is_direct ? channel.nome : undefined;
  const where = group ? `no grupo “${group}”` : 'em conversa direta';
  const link = `/dashboard/conversas?chatId=${encodeURIComponent(message.canal_id)}&messageId=${encodeURIComponent(message.id)}`;
  if (message.metadata?.buzz) return { title: `${sender} chamou sua atenção`, desc: `Vibrou sua tela ${where}.`, link, eventKey: 'chat-buzz:' + message.id };
  if (message.metadata?.game) {
    const name = gameLabel(message.metadata.game.kind);
    return { title: `${sender} convidou para jogar ${name}`, desc: `Partida de ${name} iniciada ${where}. Clique para aceitar e jogar.`, link, eventKey: 'chat-game:' + message.id };
  }
  const preview = message.tipo === 'image' ? '📷 Enviou uma imagem.' : message.tipo === 'file'
    ? `📎 Enviou o documento “${message.metadata?.fileName || 'Arquivo'}”.` : message.tipo === 'event'
      ? `📅 Convite de reunião: ${message.metadata?.eventDetails?.title || message.texto}` : message.texto || 'Nova mensagem.';
  if (message.metadata?.urgent) return { title: group ? `Urgente · ${sender} (${group})` : `Urgente · ${sender}`, desc: `${preview} — Requer confirmação de ciência.`, link, eventKey: 'chat-urgent:' + message.id };
  return { title: group ? `${sender} · ${group}` : `${sender} (Conversa direta)`, desc: preview, link, eventKey: 'chat:' + message.id };
}
