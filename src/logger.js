import pino from 'pino'
import { config } from './config.js'

export const logger = pino({ level: config.logLevel, base: undefined, timestamp: pino.stdTimeFunctions.isoTime })

// logger separado para o Baileys, que é muito verboso em "info"
export const baileysLogger = pino({ level: config.baileysLogLevel, base: { mod: 'baileys' } })
