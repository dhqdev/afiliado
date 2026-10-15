import { createHmac } from 'node:crypto'
import { config } from './config.js'
import { logger } from './logger.js'
import { sleep } from './utils.js'

/**
 * Envia um evento para o webhook global (WEBHOOK_URL) e para o webhook da conexão, se houver.
 * Não bloqueia quem chamou: falhas só geram log (com 3 tentativas).
 */
export function dispatchWebhook(instance, event, data) {
  const targets = []
  if (config.webhookUrl && config.webhookEvents.includes(event)) targets.push(config.webhookUrl)
  const events = instance.webhookEvents?.length ? instance.webhookEvents : config.webhookEvents
  if (instance.webhookUrl && events.includes(event) && !targets.includes(instance.webhookUrl)) targets.push(instance.webhookUrl)
  if (!targets.length) return

  const body = JSON.stringify({ event, instance: instance.name, data, date_time: new Date().toISOString() })
  for (const url of targets) send(url, body, event, instance.name)
}

/**
 * Cabeçalhos de cada entrega. Com WEBHOOK_TOKEN, vão o token (conferência simples, ex.: Header Auth do n8n)
 * e a assinatura HMAC-SHA256 do corpo (prova que o corpo não foi alterado no caminho).
 */
export function webhookHeaders(body, event) {
  const headers = { 'content-type': 'application/json', 'user-agent': 'Ballys-Webhook', 'x-ballys-event': event }
  if (config.webhookToken) {
    headers['x-webhook-token'] = config.webhookToken
    headers['x-ballys-signature'] = `sha256=${createHmac('sha256', config.webhookToken).update(body).digest('hex')}`
  }
  return headers
}

async function send(url, body, event, instanceName) {
  const headers = webhookHeaders(body, event)
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) })
      if (res.ok) return
      throw new Error(`HTTP ${res.status}`)
    } catch (err) {
      if (attempt === 3) {
        logger.warn({ url, event, instance: instanceName, err: err.message }, 'falha ao entregar webhook')
        return
      }
      await sleep(1000 * attempt)
    }
  }
}

/** Envia um evento "webhook.test" uma única vez e devolve o resultado (usado pelo botão "Testar" do painel). */
export async function testWebhook(url, instanceName) {
  const body = JSON.stringify({ event: 'webhook.test', instance: instanceName, data: { message: 'teste enviado pelo painel Ballys' }, date_time: new Date().toISOString() })
  const headers = webhookHeaders(body, 'webhook.test')
  const started = Date.now()
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) })
    return { ok: res.ok, status: res.status, ms: Date.now() - started }
  } catch (err) {
    return { ok: false, error: err.cause?.code || err.message, ms: Date.now() - started }
  }
}
