// Rodízio de números por grupo: vários números no mesmo grupo de destino, um posta de cada vez.
//
//   fila do grupo:  [ A ]  B   C   D   E        A = o da vez (posta as ofertas, os cupons e os alertas do grupo)
//
// A cada 30 s o rodízio confere o da vez. Deslogou, foi bloqueado ou desligado: o próximo da fila que estiver
// conectado assume na hora. Caiu e não volta, ou os envios falham: espera a tolerância (padrão 60 min) e troca.
// Quem caiu continua na fila: a reconexão de sempre (instance-manager) tenta religar, e o rodízio ainda tenta de
// novo de tempos em tempos quem ficou desconectado com a sessão salva. Bloqueado pelo WhatsApp (403): sai da vez na
// hora, ninguém insiste nele, e depois de algumas horas (instance-manager) ele tenta conectar de novo sozinho e volta
// para a fila como reserva. Tudo vai para o histórico do grupo.
//
// A automação (fila de ofertas, ritmo, fluxo, configuração) continua sendo a do número que cadastrou o grupo
// ("dono" do grupo); o rodízio só decide QUAL número manda as mensagens.
import { config } from '../config.js'
import { query } from '../db.js'
import { logger } from '../logger.js'
import { avisa } from '../painel-eventos.js'
import { toJid } from '../utils.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

export const TOLERANCIAS = [5, 15, 30, 60, 120, 240]
export const RODIZIO_DEFAULT = { ativo: true, toleranciaMin: 60 }

// quanto tempo um número precisa ficar fora para virar "caiu" no histórico (as quedas de segundos não poluem)
const QUEDA_MIN_MS = 60_000
// de quanto em quanto tempo o rodízio tenta religar quem ficou desconectado com a sessão salva
const RELIGAR_MS = 20 * 60_000
const TICK_MS = 30_000

export const EVENTOS = {
  inicio: 'Começou a postar',
  troca: 'Troca automática',
  manual: 'Troca manual',
  caiu: 'Caiu',
  voltou: 'Voltou',
  religando: 'Tentando religar',
  bloqueado: 'Bloqueado pelo WhatsApp',
  sem_reserva: 'Sem reserva',
  envio_falhou: 'Envio falhou',
  fila: 'Fila alterada'
}

/**
 * O número da vez está bem? ok = posta normalmente; imediato = não adianta esperar (troca na hora).
 * falha = último erro de envio dele, se o último envio falhou.
 */
export function saudeDoNumero(inst, falha = null) {
  if (!inst) return { ok: false, imediato: true, motivo: 'a conexão foi apagada' }
  if (inst.bloqueado) return { ok: false, imediato: true, motivo: `foi bloqueado pelo WhatsApp (tenta conectar de novo sozinho às ${horaCurta(inst.bloqueadoAte)})` }
  if (inst.religaEm) return { ok: false, imediato: false, motivo: 'está na fila para religar depois do reinício' }
  if (inst.status === 'logged_out') return { ok: false, imediato: true, motivo: 'foi deslogado (precisa ler o QR de novo)' }
  if (inst.status === 'qr') return { ok: false, imediato: true, motivo: 'está esperando ler o QR' }
  if (inst.status === 'close' && !inst.wanted) return { ok: false, imediato: true, motivo: 'foi desligado no painel' }
  if (inst.status === 'close') return { ok: false, imediato: true, motivo: `o WhatsApp recusou a conexão${inst.lastError ? ` (${inst.lastError})` : ''}` }
  if (inst.status !== 'open') return { ok: false, imediato: false, motivo: 'caiu e está tentando reconectar' }
  if (falha) return { ok: false, imediato: false, motivo: `não está conseguindo postar (${falha})` }
  return { ok: true }
}

/** Próximo da fila depois de `atual` (dando a volta) que está pronto; null se nenhum. */
export function proximoDaFila(numeros, atual, pronto) {
  const n = numeros.length
  if (!n) return null
  const i = numeros.indexOf(atual)
  for (let k = i < 0 ? 0 : 1; k <= n; k++) {
    const c = numeros[(Math.max(i, 0) + k) % n]
    if (c !== atual && pronto(c)) return c
  }
  return null
}

/** Decide o que fazer com o grupo agora. */
export function decideTroca({ numeros, atual, saude, problemaDesde, agora, toleranciaMin, pronto, conectado = pronto }) {
  if (!numeros.length) return { acao: 'nada' }
  if (!atual || !numeros.includes(atual)) return { acao: 'inicio', para: proximoDaFila(numeros, null, pronto) || numeros[0] }
  if (saude.ok) return { acao: 'nada' }
  const desde = problemaDesde ?? agora
  const falta = toleranciaMin * 60_000 - (agora - desde)
  if (!saude.imediato && falta > 0) return { acao: 'esperar', trocaEm: agora + falta }
  // o da vez não volta mais (deslogado, bloqueado): um conectado com envios falhando ainda é melhor que nada
  const para = proximoDaFila(numeros, atual, pronto) || (saude.imediato ? proximoDaFila(numeros, atual, conectado) : null)
  if (!para) return { acao: 'sem_reserva' }
  return { acao: 'troca', para }
}

export function normalizaRodizio(input = {}, cur = RODIZIO_DEFAULT) {
  const out = { ...RODIZIO_DEFAULT, ...cur }
  if ('ativo' in input) out.ativo = input.ativo === true || input.ativo === 'true' || input.ativo === 'on'
  if ('toleranciaMin' in input) {
    const n = Math.round(Number(input.toleranciaMin))
    if (Number.isFinite(n) && n >= 1) out.toleranciaMin = Math.min(n, 24 * 60)
  }
  if ('numeros' in input) {
    const list = Array.isArray(input.numeros) ? input.numeros : String(input.numeros || '').split(',')
    out.numeros = [...new Set(list.map(x => String(x).trim()).filter(Boolean))].slice(0, 20)
  }
  return out
}

export class Rodizio {
  constructor(af) {
    this.af = af
    // automation -> { automation, ativo, numeros, atual, atualDesde, toleranciaMin, problemaDesde, problemaMotivo, ... }
    this.grupos = new Map()
    // numero -> { okAt, falhaAt, erro }
    this.envios = new Map()
    // numero -> { foraDesde, caiuLogado, religouEm }
    this.vistos = new Map()
    this.timer = null
    this.limpoEm = 0
  }

  get manager() {
    return this.af.manager
  }

  async init() {
    const { rows } = await query('SELECT * FROM aff_rodizios')
    for (const r of rows) this.grupos.set(r.automation, this.rowToState(r))
    this.timer = setInterval(() => this.tick().catch(err => logger.warn({ err: err.message }, 'falha no rodízio')), TICK_MS)
    this.timer.unref()
  }

  stop() {
    clearInterval(this.timer)
  }

  rowToState(r, prev = {}) {
    return {
      ...prev,
      automation: r.automation,
      ativo: r.ativo,
      numeros: Array.isArray(r.numeros) ? r.numeros : [],
      atual: r.atual || null,
      atualDesde: r.atual_desde ? new Date(r.atual_desde).getTime() : null,
      toleranciaMin: r.tolerancia_min || 60
    }
  }

  /** O rodízio de um grupo (pelo número dono da automação), se ligado e com números. */
  ligado(automation) {
    const st = this.grupos.get(automation)
    return st && st.ativo && st.numeros.length ? st : null
  }

  /**
   * Até quando o grupo respira depois de uma troca por bloqueio (ms) ou 0. O número que acabou de assumir não
   * continua no mesmo compasso do que foi bloqueado: se o bloqueio veio de denúncias no grupo, postar na hora com
   * o reserva é o jeito mais rápido de perder os dois.
   */
  respiroAte(automation, now = Date.now()) {
    const st = this.grupos.get(automation)
    return st?.respiroAte && st.respiroAte > now ? st.respiroAte : 0
  }

  /** Em qual rodízio o número está (nome da automação) ou null. */
  grupoDoNumero(numero) {
    for (const st of this.grupos.values()) if (st.numeros.includes(numero)) return st.automation
    return null
  }

  /** Quem manda as mensagens da automação agora: o da vez no rodízio, ou o próprio número dono. */
  postador(name) {
    const st = this.ligado(name)
    if (!st?.atual || !this.manager.get(st.atual)) return name
    return st.atual
  }

  // --- resultado dos envios (o postOffer e os cupons avisam) ---

  envioOk(numero) {
    const e = this.envios.get(numero) || {}
    e.okAt = Date.now()
    e.erro = null
    this.envios.set(numero, e)
  }

  envioFalhou(numero, erro) {
    const e = this.envios.get(numero) || {}
    const primeira = !(e.falhaAt > (e.okAt || 0))
    e.falhaAt = Date.now()
    e.erro = String(erro || 'erro').slice(0, 200)
    this.envios.set(numero, e)
    const grupo = this.grupoDoNumero(numero)
    if (grupo && primeira) this.log(grupo, numero, 'envio_falhou', e.erro).catch(() => {})
  }

  /** Último erro de envio do número, se o último envio dele falhou. */
  falha(numero) {
    const e = this.envios.get(numero)
    return e && e.falhaAt > (e.okAt || 0) ? e.erro : null
  }

  pronto(numero) {
    const inst = this.manager.get(numero)
    return !!inst && inst.status === 'open' && !this.falha(numero)
  }

  // --- configuração ---

  async save(automation, input = {}) {
    const a = this.af.auto(automation)
    const cur = this.grupos.get(automation)
    const cfg = normalizaRodizio(input, cur || { ...RODIZIO_DEFAULT, numeros: [automation] })
    const dono = this.af.dono(automation)
    for (const n of cfg.numeros) {
      if (!this.manager.get(n) || this.af.dono(n) !== dono) throw httpError(404, `conexão "${n}" não encontrada`)
      const outro = this.grupoDoNumero(n)
      if (outro && outro !== automation) throw httpError(409, `o ${n} já está no rodízio do grupo de ${outro}: cada número fica em um grupo só`)
      if (n !== automation && this.af.autos.has(n)) {
        throw httpError(409, `o ${n} já posta no grupo dele. Para colocá-lo neste rodízio, desligue "Este número posta ofertas" dele em Automação › Envio`)
      }
    }
    // o da vez saiu da fila: o próximo assume na próxima conferida
    const atual = cfg.numeros.includes(cur?.atual) ? cur.atual : null
    const { rows } = await query(
      `INSERT INTO aff_rodizios (automation, ativo, numeros, atual, atual_desde, tolerancia_min) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (automation) DO UPDATE SET ativo = EXCLUDED.ativo, numeros = EXCLUDED.numeros, atual = EXCLUDED.atual,
         atual_desde = EXCLUDED.atual_desde, tolerancia_min = EXCLUDED.tolerancia_min, updated_at = now()
       RETURNING *`,
      [automation, cfg.ativo, JSON.stringify(cfg.numeros), atual, atual ? new Date(cur.atualDesde || Date.now()) : null, cfg.toleranciaMin]
    )
    const st = this.rowToState(rows[0], cur || {})
    this.grupos.set(automation, st)
    const antes = cur ? `${cur.ativo ? '' : '(desligado) '}${cur.numeros.join(' → ')}` : ''
    const depois = `${st.ativo ? '' : '(desligado) '}${st.numeros.join(' → ')}`
    if (antes !== depois || cur?.toleranciaMin !== st.toleranciaMin) await this.log(automation, null, 'fila', `${depois || 'vazia'} · troca depois de ${st.toleranciaMin} min`)
    await this.tickOne(st, Date.now(), a).catch(err => logger.warn({ err: err.message, grupo: automation }, 'falha no rodízio'))
    return this.view(automation)
  }

  async remove(automation) {
    await query('DELETE FROM aff_rodizios WHERE automation = $1', [automation])
    this.grupos.delete(automation)
  }

  /** Troca na mão: o número escolhido passa a postar agora. */
  async usar(automation, numero) {
    const st = this.grupos.get(automation)
    if (!st || !st.numeros.includes(numero)) throw httpError(400, `o ${numero} não está na fila deste grupo`)
    const inst = this.manager.get(numero)
    if (!inst || inst.status !== 'open') throw httpError(409, `o ${numero} está desconectado: conecte antes de colocá-lo para postar`)
    if (st.atual === numero) return this.view(automation)
    const de = st.atual
    await this.definir(st, numero)
    await this.log(automation, numero, 'manual', de ? `${de} → ${numero}` : `${numero} começou`)
    this.alerta(st, `🔁 *Rodízio · troca manual*\n${de ? `Saiu: *${de}*\n` : ''}Agora posta: *${numero}*`)
    return this.view(automation)
  }

  async definir(st, numero) {
    st.atual = numero
    st.atualDesde = Date.now()
    st.problemaDesde = null
    st.problemaMotivo = null
    st.semReservaAvisado = false
    await query('UPDATE aff_rodizios SET atual = $2, atual_desde = now(), updated_at = now() WHERE automation = $1', [st.automation, numero])
  }

  async log(automation, numero, tipo, detalhe = null) {
    await query('INSERT INTO aff_rodizio_eventos (automation, numero, tipo, detalhe) VALUES ($1, $2, $3, $4)', [automation, numero, tipo, detalhe ? String(detalhe).slice(0, 500) : null])
    avisa('rodizio', automation)
  }

  /** Avisa no número de alerta (Automação › Captura e alertas), mandando pelo número da vez. */
  alerta(st, texto) {
    const para = this.af.cfgDe(this.af.dono(st.automation)).numeroAlerta
    const jid = para && toJid(para)
    if (!jid) return
    const de = [st.atual, ...st.numeros].map(n => this.manager.get(n)).find(i => i?.status === 'open')
    if (!de) return
    const nome = st.grupoNome ? ` · ${st.grupoNome}` : ''
    de.send(jid, { text: texto.replace('*Rodízio', `*Rodízio${nome}`) }).catch(err => logger.debug({ err: err.message }, 'alerta do rodízio não saiu'))
  }

  // --- a conferida (a cada 30 s) ---

  async tick(now = Date.now()) {
    for (const st of this.grupos.values()) {
      const a = this.af.auto(st.automation, { required: false })
      // grupo sem automação (o dono parou de postar): o rodízio fica guardado, parado
      if (!a || !st.ativo) continue
      try {
        await this.tickOne(st, now, a)
      } catch (err) {
        logger.warn({ err: err.message, grupo: st.automation }, 'falha no rodízio')
      }
    }
    if (now - this.limpoEm > 6 * 3600_000) {
      this.limpoEm = now
      await query("DELETE FROM aff_rodizio_eventos WHERE created_at < now() - interval '60 days'").catch(() => {})
    }
  }

  async tickOne(st, now, a) {
    if (!st.ativo) return
    const numeros = st.numeros.filter(n => this.manager.get(n))
    for (const n of numeros) await this.vigia(st, n, now)
    if (!st.grupoNome && a?.cfg?.grupoDestino) this.nomeDoGrupo(st, a.cfg.grupoDestino).catch(() => {})

    const saude = st.atual ? saudeDoNumero(this.manager.get(st.atual), this.falha(st.atual)) : { ok: false }
    if (saude.ok) {
      st.problemaDesde = null
      st.problemaMotivo = null
      st.semReservaAvisado = false
    } else if (st.atual) {
      st.problemaDesde ??= now
      st.problemaMotivo = saude.motivo
    }
    const d = decideTroca({ numeros, atual: st.atual, saude, problemaDesde: st.problemaDesde, agora: now, toleranciaMin: st.toleranciaMin, pronto: n => this.pronto(n), conectado: n => this.manager.get(n)?.status === 'open' })
    st.trocaEm = d.acao === 'esperar' ? d.trocaEm : null
    if (d.acao === 'inicio' && d.para) {
      await this.definir(st, d.para)
      await this.log(st.automation, d.para, 'inicio', `${d.para} é o da vez`)
    } else if (d.acao === 'sem_reserva' && !st.semReservaAvisado) {
      st.semReservaAvisado = true
      await this.log(st.automation, st.atual, 'sem_reserva', `${st.atual} ${saude.motivo}, mas nenhum outro número da fila está conectado`)
      this.alerta(st, `⚠️ *Rodízio · sem reserva*\n*${st.atual}* ${saude.motivo} e nenhum outro número da fila está conectado. Conecte um número no painel.`)
    } else if (d.acao === 'troca') {
      const de = st.atual
      const espera = saude.imediato ? '' : ` há ${Math.round((now - st.problemaDesde) / 60_000)} min`
      const motivo = `${de} ${saude.motivo}${espera}`
      const velho = this.manager.get(de)
      // bloqueado ou deslogado pelo WhatsApp: o reserva espera de 25 a 45 min antes do primeiro post
      const respiro = velho && (velho.bloqueado || velho.status === 'logged_out') ? Math.round(25 + Math.random() * 20) : 0
      await this.definir(st, d.para)
      st.respiroAte = respiro ? now + respiro * 60_000 : 0
      await this.log(st.automation, d.para, 'troca', `${de} → ${d.para}: ${motivo}${respiro ? ` · primeiro post daqui a ${respiro} min` : ''}`)
      logger.warn({ grupo: st.automation, de, para: d.para, motivo, respiroMin: respiro }, 'rodízio: trocou o número que posta')
      this.alerta(st, `🔁 *Rodízio · troca automática*\nSaiu: *${de}* (${saude.motivo}${espera})\nAgora posta: *${d.para}*${respiro ? `\nPrimeiro post daqui a ${respiro} min, para não seguir no mesmo compasso.` : ''}`)
    }
  }

  /** Acompanha um número da fila: registra quedas e voltas e tenta religar quem ficou desconectado. */
  async vigia(st, n, now) {
    const inst = this.manager.get(n)
    const v = this.vistos.get(n) || {}
    this.vistos.set(n, v)
    if (inst.status === 'open') {
      if (v.caiuLogado) await this.log(st.automation, n, 'voltou', `ficou fora ${duracao(now - v.foraDesde)}`)
      v.foraDesde = null
      v.caiuLogado = false
      v.religouEm = null
      v.bloqueioLogado = null
      return
    }
    v.foraDesde ??= now
    // na fila para religar depois de um reinício: não caiu, só está esperando a vez
    if (inst.religaEm) return
    if (inst.bloqueado) {
      // bloqueio: registra uma vez por bloqueio e não tenta religar (o instance-manager religa na hora marcada)
      if (v.bloqueioLogado !== inst.bloqueadoAte) {
        v.bloqueioLogado = inst.bloqueadoAte
        v.caiuLogado = true
        v.religouEm = null
        await this.log(st.automation, n, 'bloqueado', inst.lastError || `tenta de novo às ${horaCurta(inst.bloqueadoAte)}`)
      }
      return
    }
    if (!v.caiuLogado && now - v.foraDesde >= QUEDA_MIN_MS) {
      v.caiuLogado = true
      const status = { connecting: 'reconectando', close: 'desconectado', logged_out: 'deslogado', qr: 'esperando QR' }[inst.status] || inst.status
      await this.log(st.automation, n, 'caiu', `${status}${inst.lastError ? ` · ${inst.lastError}` : ''}`)
    }
    // desligado com a sessão salva (o WhatsApp recusou, ou a reconexão parou): tenta de novo de tempos em tempos.
    // Desligado no painel (wanted = false) e deslogado ficam como estão.
    if (inst.status === 'close' && inst.wanted && inst.paired && !inst.sock && !inst.reconnectTimer && !inst.opening) {
      // a primeira tentativa 2 min depois de cair; depois, a cada 20 min
      if (now >= (v.religouEm ? v.religouEm + RELIGAR_MS : v.foraDesde + 2 * 60_000)) {
        v.religouEm = now
        await this.log(st.automation, n, 'religando', 'tentando conectar de novo sozinho')
        inst.connect().catch(err => logger.warn({ err: err.message, instance: n }, 'rodízio: não deu para religar'))
      }
    }
  }

  async nomeDoGrupo(st, grupo) {
    const inst = [st.atual, ...st.numeros].map(n => this.manager.get(n)).find(i => i?.status === 'open')
    if (!inst) return
    st.grupoNome = (await inst.groupMetadata(grupo)).subject || null
  }

  // --- o que o painel mostra ---

  async view(automation) {
    const a = this.af.auto(automation, { required: false })
    const st = this.grupos.get(automation)
    const grupo = a?.cfg.grupoDestino || null
    const numeros = st ? st.numeros : [automation]
    const [{ rows: quedas }, { rows: envios }, { rows: eventos }] = await Promise.all([
      query(
        `SELECT DISTINCT ON (numero) numero, tipo, created_at FROM aff_rodizio_eventos
         WHERE automation = $1 AND tipo = 'caiu' AND numero IS NOT NULL ORDER BY numero, id DESC`,
        [automation]
      ),
      query(
        `SELECT posted_by, count(*) FILTER (WHERE (sent_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS hoje, max(sent_at) AS ultimo
         FROM aff_offers WHERE automation = $1 AND status = 'enviada' AND posted_by IS NOT NULL AND sent_at > now() - interval '30 days'
         GROUP BY posted_by`,
        [automation, this.af.tz]
      ),
      query('SELECT * FROM aff_rodizio_eventos WHERE automation = $1 ORDER BY created_at DESC, id DESC LIMIT 40', [automation])
    ])
    const membros = []
    for (const [i, n] of numeros.entries()) {
      const inst = this.manager.get(n)
      const m = {
        nome: n,
        posicao: i + 1,
        existe: !!inst,
        status: inst?.status || 'apagado',
        phone: inst?.phone || null,
        profileName: inst?.profileName || null,
        profilePicUrl: inst?.profilePicUrl || null,
        erro: inst && inst.status !== 'open' ? inst.lastError || null : null,
        bloqueadoAte: inst?.bloqueado ? new Date(inst.bloqueadoAte).toISOString() : null,
        daVez: !!st?.atual && st.atual === n,
        dono: n === automation,
        falhaEnvio: this.falha(n),
        ultimaQueda: quedas.find(q => q.numero === n)?.created_at || null,
        foraDesde: this.vistos.get(n)?.foraDesde ? new Date(this.vistos.get(n).foraDesde).toISOString() : null,
        postadasHoje: envios.find(e => e.posted_by === n)?.hoje || 0,
        ultimoEnvio: envios.find(e => e.posted_by === n)?.ultimo || null,
        noGrupo: null,
        admin: null
      }
      if (grupo && inst?.status === 'open') {
        try {
          const meta = await inst.groupMetadata(grupo)
          const self = inst.selfIn(meta, inst.sock)
          m.noGrupo = !!self
          m.admin = !!self?.admin
          if (st && !st.grupoNome) st.grupoNome = meta.subject
          m.soAdmins = !!meta.announce
        } catch {
          m.noGrupo = false
        }
      }
      membros.push(m)
    }
    const ultimaTroca = eventos.find(e => e.tipo === 'troca' || e.tipo === 'manual')
    const ultimaQueda = eventos.find(e => e.tipo === 'caiu')
    return {
      numero: automation,
      existe: !!st,
      ativo: st ? st.ativo : false,
      toleranciaMin: st?.toleranciaMin || RODIZIO_DEFAULT.toleranciaMin,
      grupo: grupo ? { id: grupo, nome: st?.grupoNome || null } : null,
      pausado: !!a?.cfg.envioPausado,
      postador: this.postador(automation),
      atual: st?.atual || null,
      atualDesde: st?.atualDesde ? new Date(st.atualDesde).toISOString() : null,
      problema: st?.problemaDesde ? { desde: new Date(st.problemaDesde).toISOString(), motivo: st.problemaMotivo } : null,
      trocaEm: st?.trocaEm ? new Date(st.trocaEm).toISOString() : null,
      ultimaTroca: ultimaTroca ? { em: ultimaTroca.created_at, detalhe: ultimaTroca.detalhe, tipo: ultimaTroca.tipo } : null,
      ultimaQueda: ultimaQueda ? { em: ultimaQueda.created_at, numero: ultimaQueda.numero, detalhe: ultimaQueda.detalhe } : null,
      membros,
      eventos: eventos.map(e => ({ id: Number(e.id), em: e.created_at, numero: e.numero, tipo: e.tipo, titulo: EVENTOS[e.tipo] || e.tipo, detalhe: e.detalhe }))
    }
  }

  /** Todos os grupos (automações) do dono, com o rodízio de cada um. */
  async list(dono = null) {
    const out = []
    for (const a of this.af.automationsDe(dono)) out.push(await this.view(a.name))
    return out
  }
}

function horaCurta(ms) {
  return new Date(ms).toLocaleTimeString('pt-BR', { timeZone: config.tz, hour: '2-digit', minute: '2-digit' })
}

function duracao(ms) {
  const min = Math.round(ms / 60_000)
  if (min < 60) return `${Math.max(min, 1)} min`
  const h = Math.floor(min / 60)
  return `${h}h${String(min % 60).padStart(2, '0')}`
}
