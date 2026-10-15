// Configuração lida das variáveis de ambiente (veja .env.example)
const env = process.env

const bool = (v, def) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()))
const int = (v, def) => (v === undefined || v === '' ? def : Number.parseInt(v, 10))

export const config = {
  port: int(env.PORT, 3000),
  // chave que protege a API e o painel; obrigatória em produção
  apiKey: env.API_KEY || '',
  publicUrl: env.PUBLIC_URL || '',
  logLevel: env.LOG_LEVEL || 'info',
  baileysLogLevel: env.BAILEYS_LOG_LEVEL || 'warn',
  databaseUrl:
    env.DATABASE_URL ||
    `postgres://${encodeURIComponent(env.POSTGRES_USER || 'baileys')}:${encodeURIComponent(env.POSTGRES_PASSWORD || 'baileys')}@${env.POSTGRES_HOST || 'localhost'}:${env.POSTGRES_PORT || 5432}/${env.POSTGRES_DB || 'baileys'}`,
  // nome que aparece em "Aparelhos conectados" no celular
  browserName: env.BROWSER_NAME || 'Ballys',
  // grava as mensagens recebidas/enviadas no Postgres (necessário para reenvio/retry e para a listagem)
  storeMessages: bool(env.STORE_MESSAGES, true),
  // pede ao WhatsApp o histórico completo ao conectar (pode ser pesado)
  syncFullHistory: bool(env.SYNC_FULL_HISTORY, false),
  // webhook global: recebe eventos de todas as conexões (além do webhook de cada conexão)
  webhookUrl: env.WEBHOOK_URL || '',
  webhookToken: env.WEBHOOK_TOKEN || '',
  webhookEvents: (env.WEBHOOK_EVENTS || 'connection.update,qrcode.updated,messages.upsert,messages.update')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  // quantos QR codes gerar antes de desistir (cada um dura ~20-60s)
  qrMaxAttempts: int(env.QR_MAX_ATTEMPTS, 6),
  tz: env.TZ || 'America/Sao_Paulo'
}
