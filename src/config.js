// Configuração lida das variáveis de ambiente (veja .env.example)
const env = process.env

const bool = (v, def) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()))
const int = (v, def) => (v === undefined || v === '' ? def : Number.parseInt(v, 10))

export const config = {
  port: int(env.PORT, 3000),
  // chave que protege a API e o painel; obrigatória em produção
  apiKey: env.API_KEY || '',
  // login do painel por usuário e senha (definidos na stack); sem senha, o painel pede a API_KEY
  panelUser: env.PANEL_USER || 'admin',
  panelPassword: env.PANEL_PASSWORD || '',
  publicUrl: env.PUBLIC_URL || '',
  logLevel: env.LOG_LEVEL || 'info',
  baileysLogLevel: env.BAILEYS_LOG_LEVEL || 'warn',
  databaseUrl:
    env.DATABASE_URL ||
    `postgres://${encodeURIComponent(env.POSTGRES_USER || 'baileys')}:${encodeURIComponent(env.POSTGRES_PASSWORD || 'baileys')}@${env.POSTGRES_HOST || 'localhost'}:${env.POSTGRES_PORT || 5432}/${env.POSTGRES_DB || 'baileys'}`,
  // como aparece em "Aparelhos conectados": sempre macOS (desktop), que é o que recebe o histórico
  browserName: 'macOS',
  // grava as mensagens recebidas/enviadas no Postgres (necessário para reenvio/retry, mídia do webhook e repost)
  storeMessages: bool(env.STORE_MESSAGES, true),
  // apaga mensagens gravadas há mais de N dias (0 = guarda para sempre). Evita o banco crescer sem fim
  messagesRetentionDays: int(env.MESSAGES_RETENTION_DAYS, 30),
  // padrão das novas conexões: pede ao WhatsApp o histórico completo ao conectar
  syncFullHistory: bool(env.SYNC_FULL_HISTORY, true),
  // webhook global: recebe eventos de todas as conexões (além do webhook de cada conexão)
  webhookUrl: env.WEBHOOK_URL || '',
  webhookToken: env.WEBHOOK_TOKEN || '',
  webhookEvents: (env.WEBHOOK_EVENTS || 'connection.update,qrcode.updated,messages.upsert,messages.update')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  // "webhook por eventos" no webhook global: acrescenta /messages-upsert etc. no fim da URL
  webhookByEvents: bool(env.WEBHOOK_BY_EVENTS, false),
  // quantos QR codes gerar antes de desistir (cada um dura ~20-60s)
  qrMaxAttempts: int(env.QR_MAX_ATTEMPTS, 6),
  tz: env.TZ || 'America/Sao_Paulo',

  // --- plataforma de afiliados (Ballys + n8n) ---
  afiliados: {
    // onde o n8n recebe as mensagens dos grupos acompanhados (o Ballys repassa sozinho, sem webhook manual)
    // ex.: http://n8n:5678/webhook (dentro da stack). Vazio = só o que estiver configurado no painel
    n8nWebhookUrl: (env.N8N_WEBHOOK_URL || '').replace(/\/+$/, ''),
    // endereço do editor do n8n, para o link no painel
    n8nPublicUrl: (env.N8N_PUBLIC_URL || '').replace(/\/+$/, ''),
    // banco do n8n no mesmo Postgres: o Ballys cria no boot se não existir (vazio = não cria)
    n8nDatabase: env.N8N_DATABASE || '',
    // ofertas guardadas por N dias (a tela Ofertas zera sozinha); eventos de grupo ficam 3x isso
    retentionDays: int(env.AFILIADOS_RETENTION_DAYS, 7)
  },

  // --- comportamento humano no envio (reduz o risco de restrição/banimento) ---
  humanize: {
    // liga/desliga digitando/gravando e o tempo de reação (o limite de ritmo vale sempre)
    enabled: bool(env.HUMANIZE, true),
    // tempo para "abrir a conversa" antes de começar a digitar
    reactionMinMs: int(env.REACTION_MIN_MS, 1500),
    reactionMaxMs: int(env.REACTION_MAX_MS, 4000),
    // "digitando...": duração proporcional ao texto, entre o mínimo e o máximo
    typingCharsPerSec: int(env.TYPING_CHARS_PER_SEC, 12),
    typingMinMs: int(env.TYPING_MIN_MS, 1500),
    typingMaxMs: int(env.TYPING_MAX_MS, 12000),
    // "gravando áudio..." quando o pedido não diz a duração do áudio
    recordingMinMs: int(env.RECORDING_MIN_MS, 3000),
    recordingMaxMs: int(env.RECORDING_MAX_MS, 8000),
    // marca como lidas as mensagens da conversa antes de responder (tiques azuis)
    readBeforeReply: bool(env.READ_BEFORE_REPLY, true),
    // marca como lida assim que chega (fora de uma resposta); desligado = lê só ao responder
    autoRead: bool(env.AUTO_READ, false),
    autoReadMinMs: int(env.AUTO_READ_MIN_MS, 2000),
    autoReadMaxMs: int(env.AUTO_READ_MAX_MS, 10000),
    // fica "online" só enquanto envia e volta para offline depois desse tempo parado
    offlineAfterMs: int(env.OFFLINE_AFTER_MS, 45000)
  },
  rateLimit: {
    // intervalo mínimo entre dois envios da mesma conexão
    minIntervalMs: int(env.SEND_MIN_INTERVAL_MS, 2000),
    perMinute: int(env.SEND_PER_MINUTE, 20),
    perHour: int(env.SEND_PER_HOUR, 300),
    // envios aguardando na fila de uma conexão antes de responder 429
    maxQueue: int(env.SEND_MAX_QUEUE, 100),
    // primeiras mensagens por dia para quem nunca conversou com o número (0 = sem limite)
    newContactsPerDay: int(env.NEW_CONTACTS_PER_DAY, 30),
    // números por chamada em /check-numbers
    checkNumbersMax: int(env.CHECK_NUMBERS_MAX, 50),
    // contatos que recebem cada status postado (cada um é uma cópia criptografada: listas enormes pesam)
    statusMaxRecipients: int(env.STATUS_MAX_RECIPIENTS, 2000)
  }
}
