// RabbitMQ: publica cada evento numa exchange "topic" (RABBITMQ_EXCHANGE, padrão "ballys")
// com a routing key "<conexão>.<evento>", ex.: "vendas.messages.upsert".
// Para consumir: crie uma fila e faça o bind com "vendas.#" (tudo de uma conexão) ou "*.messages.upsert".
import amqp from 'amqplib'
import { config } from '../config.js'
import { logger } from '../logger.js'

let channel = null
let connecting = null
let lastError = null

async function getChannel() {
  if (channel) return channel
  if (!config.rabbitmq.uri) return null
  if (!connecting) {
    connecting = (async () => {
      try {
        const conn = await amqp.connect(config.rabbitmq.uri)
        conn.on('error', err => (lastError = err.message))
        conn.on('close', () => {
          channel = null
          logger.warn('RabbitMQ desconectado; reconecta no próximo evento')
        })
        const ch = await conn.createConfirmChannel()
        await ch.assertExchange(config.rabbitmq.exchange, 'topic', { durable: true })
        channel = ch
        lastError = null
        logger.info({ exchange: config.rabbitmq.exchange }, 'RabbitMQ conectado')
        return ch
      } catch (err) {
        lastError = err.message
        logger.warn({ err: err.message }, 'falha ao conectar no RabbitMQ')
        return null
      } finally {
        connecting = null
      }
    })()
  }
  return connecting
}

export function publishRabbit(instanceName, eventName, payload) {
  getChannel()
    .then(ch => {
      if (!ch) return
      ch.publish(config.rabbitmq.exchange, `${instanceName}.${eventName}`, Buffer.from(JSON.stringify(payload)), {
        contentType: 'application/json',
        persistent: true
      })
    })
    .catch(err => logger.warn({ err: err.message }, 'falha ao publicar no RabbitMQ'))
}

export const rabbitStatus = () => ({ configured: !!config.rabbitmq.uri, connected: !!channel, exchange: config.rabbitmq.exchange, error: lastError })
