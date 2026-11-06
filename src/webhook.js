import { createHmac } from 'node:crypto'
import { config } from './config.js'
import { logger } from './logger.js'
import { sleep } from './utils.js'

/**
 * Cabeçalhos de cada entrega. Com WEBHOOK_TOKEN, vão o token (conferência simples, ex.: Header Auth do n8n)
 * e a assinatura HMAC-SHA256 do corpo (prova que o corpo não foi alterado no caminho).
 * "extra" são os cabeçalhos que a conexão configurou no painel (ex.: Authorization do seu sistema).
 */
export function webhookHeaders(body, event, extra = {}) {
  const headers = { 'content-type': 'application/json', 'user-agent': 'Ballys-Webhook', 'x-ballys-event': event }
  if (config.webhookToken) {
    headers['x-webhook-token'] = config.webhookToken
    headers['x-ballys-signature'] = `sha256=${createHmac('sha256', config.webhookToken).update(body).digest('hex')}`
  }
  for (const [k, v] of Object.entries(extra || {})) {
    if (k && v !== undefined && v !== null && v !== '') headers[String(k).toLowerCase()] = String(v)
  }
  return headers
}

/** "Webhook por eventos": https://x/hook + MESSAGES_UPSERT -> https://x/hook/messages-upsert (igual à Evolution) */
export function webhookUrlFor(cfg, key) {
  if (!cfg.byEvents) return cfg.url
  return `${cfg.url.replace(/\/+$/, '')}/${key.toLowerCase().replace(/_/g, '-')}`
}

/** Entrega um evento já montado. Não bloqueia quem chamou: 3 tentativas e depois só log. */
export function deliverWebhook(cfg, key, payload) {
  const url = webhookUrlFor(cfg, key)
  const body = JSON.stringify(payload)
  const headers = webhookHeaders(body, payload.event, cfg.headers)
  return send(url, body, headers, payload.event, payload.instance)
}

async function send(url, body, headers, event, instanceName) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) })
      if (res.ok) return { ok: true }
      throw new Error(`HTTP ${res.status}`)
    } catch (err) {
      if (attempt === 3) {
        logger.warn({ url, event, instance: instanceName, err: err.message }, 'falha ao entregar webhook')
        return { ok: false, erro: err.message }
      }
      await sleep(1000 * attempt)
    }
  }
}

/** Envia um evento "webhook.test" uma única vez e devolve o resultado (botão "Testar" do painel). */
export async function testWebhook(url, instanceName, extraHeaders = {}) {
  const body = JSON.stringify({ event: 'webhook.test', instance: instanceName, data: { message: 'teste enviado pelo painel Ballys' }, date_time: new Date().toISOString() })
  const headers = webhookHeaders(body, 'webhook.test', extraHeaders)
  const started = Date.now()
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) })
    return { ok: res.ok, status: res.status, ms: Date.now() - started }
  } catch (err) {
    return { ok: false, error: err.cause?.code || err.message, ms: Date.now() - started }
  }
}
