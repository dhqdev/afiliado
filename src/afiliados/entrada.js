// Pedidos para entrar no grupo de destino. Com "Aprovar sozinho" ligado na automação, o número que posta aprova
// quem pediu para entrar, sem pressa: de 2 a 6 min depois do pedido (pedidos próximos saem juntos), em lotes de até
// 20 e só no horário de funcionamento do número. Pedido que chega de madrugada espera a manhã. Uma varredura a cada
// 15 min pega o que chegou com o número desligado.
import { logger } from '../logger.js'
import { hm, localClock, resolveRitmo } from './ritmo.js'

const VARREDURA_MS = 15 * 60_000
export const LOTE_APROVACAO = 20

/** Dentro do horário de funcionamento do número (o mesmo da postagem)? */
export function noHorario(cfg, agora = Date.now(), tz = 'America/Sao_Paulo') {
  const R = resolveRitmo(cfg)
  const { minutos } = localClock(agora, tz)
  return minutos >= hm(R.horaInicio) && minutos <= hm(R.horaFim)
}

/** Espera depois de um pedido novo: 2 a 6 min, nunca no mesmo segundo. */
export const esperaDoPedido = (random = Math.random) => Math.round((2 + random() * 4) * 60_000)

export class AprovaEntrada {
  constructor(af) {
    this.af = af
    // automação -> aprovação já marcada para daqui a pouco
    this.agendados = new Map()
    this.timer = null
  }

  get manager() {
    return this.af.manager
  }

  start() {
    clearInterval(this.timer)
    this.timer = setInterval(() => this.varreTudo().catch(err => logger.warn({ err: err.message }, 'entrada: falha na varredura')), VARREDURA_MS)
    this.timer.unref?.()
  }

  stop() {
    clearInterval(this.timer)
    for (const t of this.agendados.values()) clearTimeout(t)
    this.agendados.clear()
  }

  /** Alguém pediu para entrar num grupo (evento do WhatsApp): se é o destino de uma automação que aprova, agenda. */
  onPedido(data) {
    if (data?.action !== 'created' || !data?.id) return
    const a = this.af.automations().find(x => x.cfg.grupoDestino === data.id && x.cfg.aprovarEntrada)
    if (a) this.agenda(a, esperaDoPedido())
  }

  agenda(a, ms) {
    if (this.agendados.has(a.name)) return
    const t = setTimeout(() => {
      this.agendados.delete(a.name)
      this.aprova(a).catch(err => logger.warn({ err: err.message, grupo: a.cfg.grupoDestino }, 'entrada: falha ao aprovar'))
    }, ms)
    t.unref?.()
    this.agendados.set(a.name, t)
  }

  async varreTudo() {
    for (const a of this.af.automations()) {
      if (a.cfg.aprovarEntrada && a.cfg.grupoDestino && !this.agendados.has(a.name)) await this.aprova(a)
    }
  }

  /**
   * Aprova os pedidos pendentes do grupo de destino, até LOTE_APROVACAO de uma vez. Tenta o número da vez (no
   * rodízio) e depois o dono da automação: quem aprova precisa estar conectado e ser admin do grupo.
   */
  async aprova(a, agora = Date.now()) {
    const grupo = a.cfg.grupoDestino
    if (!grupo || !a.cfg.aprovarEntrada) return { aprovados: 0, motivo: 'desligado' }
    if (!noHorario(a.cfg, agora, this.af.tz)) return { aprovados: 0, motivo: 'fora do horário' }
    const nomes = [...new Set([this.af.rodizio?.postador?.(a.name) ?? a.name, a.name])]
    for (const n of nomes) {
      const inst = this.manager.get(n)
      if (!inst || inst.status !== 'open') continue
      let pedidos
      try {
        pedidos = await inst.pedidosDeEntrada(grupo)
      } catch (err) {
        logger.debug({ err: err.message, instance: n, grupo }, 'entrada: este número não vê os pedidos (não é admin?)')
        continue
      }
      if (!pedidos.length) return { aprovados: 0, restantes: 0 }
      const lote = pedidos.slice(0, LOTE_APROVACAO).map(p => p.jid)
      const r = await inst.responderPedidos(grupo, lote, 'approve')
      const aprovados = r.filter(x => x.ok).length
      const restantes = pedidos.length - lote.length
      logger.info({ grupo, instance: n, aprovados, restantes }, 'entrada: pedidos aprovados')
      // o resto sai no próximo lote, alguns minutos depois
      if (restantes > 0) this.agenda(a, esperaDoPedido())
      return { aprovados, restantes, por: n }
    }
    return { aprovados: 0, motivo: 'nenhum número conectado e admin do grupo' }
  }
}
