// Catálogo de eventos (mesmos nomes da Evolution API) e entrega para webhook e WebSocket.
// Na configuração os eventos são escritos em MAIÚSCULAS (MESSAGES_UPSERT); no corpo entregue,
// o campo "event" vai em minúsculas com ponto (messages.upsert), como na Evolution.
import { config } from './config.js'
import { avisaEvento } from './painel-eventos.js'
import { broadcastWs } from './transports/websocket.js'
import { deliverWebhook } from './webhook.js'

/** Eventos disponíveis, com a explicação que o painel mostra ao lado de cada um. */
export const EVENTS = {
  APPLICATION_STARTUP: 'O Ballys acabou de iniciar (depois de um deploy ou restart).',
  INSTANCE_CREATE: 'Uma conexão nova foi criada.',
  INSTANCE_DELETE: 'Uma conexão foi excluída.',
  QRCODE_UPDATED: 'Saiu um QR code novo (a cada ~20s enquanto ninguém lê). Útil para mostrar o QR em outro sistema.',
  CONNECTION_UPDATE: 'A conexão mudou de estado: conectando, conectada, caiu ou foi deslogada. Bom para alertas.',
  LOGOUT_INSTANCE: 'O número foi deslogado (pelo painel ou removido no celular).',
  MESSAGES_SET: 'Lote de mensagens antigas recebido ao conectar (histórico).',
  MESSAGES_UPSERT: 'Mensagem nova, recebida ou enviada pelo celular. É o evento que alimenta bots e atendimentos.',
  MESSAGES_UPDATE: 'Mudança numa mensagem: entregue, lida, tocada (áudio) ou editada.',
  MESSAGES_DELETE: 'Uma mensagem foi apagada para todos.',
  SEND_MESSAGE: 'Mensagem enviada pela API, pelo painel ou por um bot.',
  CONTACTS_SET: 'Lista de contatos recebida ao conectar.',
  CONTACTS_UPSERT: 'Contato novo ou com dados atualizados.',
  CONTACTS_UPDATE: 'Um contato mudou (nome, foto).',
  PRESENCE_UPDATE: 'Alguém ficou online, offline, está digitando ou gravando (só de conversas que você acompanha).',
  CHATS_SET: 'Lista de conversas recebida ao conectar.',
  CHATS_UPSERT: 'Conversa nova.',
  CHATS_UPDATE: 'Conversa mudou (não lidas, arquivada, fixada).',
  CHATS_DELETE: 'Conversa apagada.',
  GROUPS_UPSERT: 'O número entrou ou criou um grupo.',
  GROUP_UPDATE: 'Um grupo mudou (nome, descrição, configurações).',
  GROUP_PARTICIPANTS_UPDATE: 'Alguém entrou, saiu, foi promovido ou rebaixado num grupo.',
  GROUP_JOIN_REQUEST: 'Alguém pediu para entrar num grupo que pede aprovação (ou desistiu do pedido).',
  LABELS_EDIT: 'Etiqueta criada, editada ou apagada (WhatsApp Business).',
  LABELS_ASSOCIATION: 'Etiqueta colocada ou tirada de uma conversa (WhatsApp Business).',
  CALL: 'Chamada de voz ou vídeo recebida.'
}

export const EVENT_KEYS = Object.keys(EVENTS)

/** Eventos ligados por padrão quando a conexão não escolhe nenhum. */
export const DEFAULT_EVENTS = ['QRCODE_UPDATED', 'CONNECTION_UPDATE', 'MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'SEND_MESSAGE']

/** "messages.upsert", "MESSAGES_UPSERT" ou "messages-upsert" -> "MESSAGES_UPSERT" */
export const toEventKey = e => String(e || '').trim().toUpperCase().replace(/[.-]/g, '_')

/** "MESSAGES_UPSERT" -> "messages.upsert" (nome que vai no corpo, igual à Evolution) */
export function toEventName(key) {
  if (key === 'GROUP_PARTICIPANTS_UPDATE') return 'group-participants.update'
  if (key === 'GROUP_JOIN_REQUEST') return 'group.join-request'
  return key.toLowerCase().replace(/_/g, '.')
}

/** Normaliza uma lista vinda do usuário: só eventos conhecidos, sem repetição. */
export function normalizeEvents(list) {
  if (!Array.isArray(list)) return []
  return [...new Set(list.map(toEventKey).filter(k => EVENTS[k]))]
}

const globalEvents = () => (config.webhookEvents.length ? normalizeEvents(config.webhookEvents) : DEFAULT_EVENTS)

/** Envia um evento a todos os destinos ligados para a conexão. Nunca lança: falhas viram log. */
export function emitEvent(instance, key, data) {
  const name = toEventName(key)
  const payload = {
    event: name,
    instance: instance?.name ?? null,
    data,
    destination: null,
    date_time: new Date().toISOString(),
    sender: instance?.phone ? `${instance.phone}@s.whatsapp.net` : null,
    server_url: config.publicUrl || null
  }
  const ev = instance?.events || {}
  // painel aberto: status da conexão, QR e mensagens aparecem na hora
  avisaEvento(instance, key)

  // webhook global (variáveis de ambiente) e o da conexão
  const sent = new Set()
  if (config.webhookUrl && globalEvents().includes(key)) {
    sent.add(config.webhookUrl)
    deliverWebhook({ url: config.webhookUrl, byEvents: config.webhookByEvents }, key, { ...payload, destination: config.webhookUrl })
  }
  const wh = ev.webhook
  if (wh?.enabled && wh.url && !sent.has(wh.url) && (wh.events?.length ? wh.events : DEFAULT_EVENTS).includes(key)) {
    deliverWebhook(wh, key, { ...payload, destination: wh.url })
  }

  const ws = ev.websocket
  if (ws?.enabled && (ws.events?.length ? ws.events : DEFAULT_EVENTS).includes(key)) broadcastWs(instance.name, payload)

}
