// Captação: guarda os participantes dos grupos de um número e convida cada um, com uma mensagem padrão,
// para o grupo de ofertas (um clique por contato ou uma automação com poucos convites por dia).
//
// Mandar mensagem para quem nunca falou com o número é o motivo nº 1 de banimento no WhatsApp (denúncia de spam).
// Por isso tudo aqui é cauteloso por padrão: poucos convites por dia, intervalo longo e aleatório, só no horário
// comercial, texto que varia a cada envio, quem já recebeu nunca recebe de novo (por nenhum número), quem responde
// SAIR entra na lista de exclusão, e a automação para sozinha depois de algumas falhas seguidas.
import { config } from '../config.js'
import { query } from '../db.js'
import { logger } from '../logger.js'
import { localClock } from './ritmo.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

export const LINK_PADRAO = 'https://chat.whatsapp.com/Gu9S6CCbFSsGMe1CKowL61'

// {a|b|c} sorteia uma das opções a cada envio (o WhatsApp desconfia do mesmo texto idêntico para muita gente)
export const MENSAGEM_PADRAO = `{Oi|Olá|Opa}, {nome}! {Tudo bem?|Tudo certo?|Como vai?} 😊

{Te vi|Vi você} no grupo *{grupo}* e {achei que você ia curtir|pensei em você}: tenho um grupo só de *achadinhos e promoções* da Shopee, Amazon e Mercado Livre, com {cupom|cupons} e {preço que some rápido|desconto de verdade}. 🔥

Sem corrente e sem bagunça, só oferta boa {algumas vezes|umas vezes} por dia. Se quiser entrar, é por aqui 👇
{link}

_Se não quiser receber mensagem minha, {responde|é só responder} *SAIR* que eu não te chamo mais._`

export const RESPOSTA_SAIR = 'Pronto, não vou mais te mandar mensagem. Desculpa o incômodo! 🙏'

// teto que nem o painel passa: acima disso o risco de denúncia cresce muito
export const LIMITE_MAXIMO = 40

export const CAPTACAO_DEFAULT = {
  link: LINK_PADRAO,
  mensagem: MENSAGEM_PADRAO,
  respostaSair: RESPOSTA_SAIR,
  automatico: false,
  limiteDia: 10,
  intervaloMin: 8,
  intervaloMax: 20,
  horaInicio: '09:00',
  horaFim: '20:00',
  pularAdmins: true,
  aviso: null
}

export const STATUS_CAPTACAO = {
  novo: 'Na fila',
  enviado: 'Convidado',
  respondeu: 'Respondeu',
  entrou: 'Entrou no grupo',
  bloqueado: 'Não enviar',
  falhou: 'Falhou'
}

// "sair", "pare", "parar", "stop", "remover", "não quero"... no começo da resposta
const SAIR_RE = /^\s*[*_~]*\s*(sair|sai|pare|para|parar|stop|remover|remove|descadastrar|cancelar|n[aã]o\s+quero|n[aã]o\s+me\s+mande)\b/i
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/

const clamp = (v, min, max, def) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

/** O teto de convites por dia: o do painel e o NEW_CONTACTS_PER_DAY do servidor, o que for menor. */
export function tetoDia() {
  const env = config.rateLimit.newContactsPerDay
  return env > 0 ? Math.min(LIMITE_MAXIMO, env) : LIMITE_MAXIMO
}

export function normalizeCaptacao(cfg = {}, base = CAPTACAO_DEFAULT) {
  const c = { ...base, ...cfg }
  c.link = String(c.link || '').trim()
  if (c.link && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/.test(c.link)) throw httpError(400, 'o link precisa ser um convite de grupo (https://chat.whatsapp.com/...)')
  c.mensagem = String(c.mensagem ?? '').slice(0, 1500)
  if (!c.mensagem.trim()) c.mensagem = MENSAGEM_PADRAO
  c.respostaSair = String(c.respostaSair ?? '').slice(0, 300)
  c.automatico = !!c.automatico
  c.pularAdmins = c.pularAdmins !== false
  c.limiteDia = clamp(c.limiteDia, 1, tetoDia(), Math.min(10, tetoDia()))
  c.intervaloMin = clamp(c.intervaloMin, 3, 240, 8)
  c.intervaloMax = clamp(c.intervaloMax, 3, 480, 20)
  if (c.intervaloMax < c.intervaloMin) [c.intervaloMin, c.intervaloMax] = [c.intervaloMax, c.intervaloMin]
  c.horaInicio = HORA_RE.test(c.horaInicio || '') ? c.horaInicio : '09:00'
  c.horaFim = HORA_RE.test(c.horaFim || '') ? c.horaFim : '20:00'
  c.aviso = c.aviso || null
  return c
}

/** Código do convite (o que vem depois de chat.whatsapp.com/). */
export const codigoDoLink = link => String(link || '').match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]+)/)?.[1] || null

/** Primeiro nome "apresentável" (sem emoji, sem número e sem nome de empresa gigante). */
export function primeiroNome(nome) {
  const limpo = String(nome || '')
    .replace(/[^\p{L}\s'-]/gu, ' ')
    .trim()
    .split(/\s+/)[0]
  if (!limpo || limpo.length < 2 || limpo.length > 20) return ''
  return limpo[0].toUpperCase() + limpo.slice(1).toLowerCase()
}

/**
 * Monta a mensagem de um contato: troca {nome}, {grupo} e {link} e sorteia as opções {a|b}.
 * random é injetável para os testes.
 */
export function montaMensagem(modelo, { nome = '', grupo = '', link = '' } = {}, random = Math.random) {
  const valores = { nome: primeiroNome(nome), grupo: String(grupo || '').trim() || 'de ofertas', link }
  // os campos viram marcadores antes do sorteio: nome de grupo com { ou | não quebra as opções
  const marc = []
  let txt = String(modelo || '').replace(/\{(nome|grupo|link)\}/gi, (_, k) => {
    marc.push(valores[k.toLowerCase()] ?? '')
    return `\uE000${marc.length - 1}\uE001`
  })
  // resolve de dentro para fora: {a|{b|c}} também funciona
  for (let i = 0; i < 20; i++) {
    const antes = txt
    txt = txt.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, opcoes) => {
      const op = opcoes.split('|')
      return op[Math.floor(random() * op.length)] ?? ''
    })
    if (txt === antes) break
  }
  txt = txt.replace(/\uE000(\d+)\uE001/g, (_, i) => marc[Number(i)])
  return txt
    .replace(/,\s*(?=[!?.])/g, '') // "Oi, !" quando não tem nome
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A resposta pede para não receber mais? */
export const pedeSair = texto => SAIR_RE.test(String(texto || ''))

/** Só os dígitos do número de um JID (5511999990000@s.whatsapp.net -> 5511999990000). */
export const digitos = jid => (String(jid || '').endsWith('@s.whatsapp.net') ? String(jid).split('@')[0].split(':')[0] : null)

/** Lista colada (um por linha, vírgula ou espaço) -> números com DDI. */
export function numerosDaLista(texto) {
  const out = new Set()
  for (const parte of String(texto || '').split(/[\n,;]+/)) {
    let d = parte.replace(/\D/g, '')
    if (d.length === 10 || d.length === 11) d = `55${d}` // sem DDI: Brasil
    if (d.length >= 12 && d.length <= 15) out.add(d)
  }
  return [...out]
}

/** Está dentro do horário de envio? */
export function noHorario(cfg, agora = Date.now(), tz = config.tz) {
  const { minutos } = localClock(agora, tz)
  const [hi, mi] = cfg.horaInicio.split(':').map(Number)
  const [hf, mf] = cfg.horaFim.split(':').map(Number)
  const ini = hi * 60 + mi
  const fim = hf * 60 + mf
  return ini <= fim ? minutos >= ini && minutos < fim : minutos >= ini || minutos < fim
}

const rand = (min, max) => min + Math.random() * (max - min)

export class Captacao {
  constructor(af) {
    this.af = af
    this.manager = af.manager
    this.cfgs = new Map()
    // name -> { proximoEm, falhas }
    this.estado = new Map()
    this.enviando = new Set()
    // código do convite -> id do grupo (@g.us)
    this.grupoDoLink = new Map()
  }

  async load() {
    const { rows } = await query("SELECT key, value FROM aff_settings WHERE key LIKE 'captacao:%'")
    for (const r of rows) {
      try {
        this.cfgs.set(r.key.slice(9), normalizeCaptacao(r.value))
      } catch {
        this.cfgs.set(r.key.slice(9), normalizeCaptacao({ ...r.value, link: LINK_PADRAO }))
      }
    }
  }

  cfg(name) {
    return this.cfgs.get(name) || normalizeCaptacao({})
  }

  async saveCfg(name, patch = {}) {
    const atual = this.cfg(name)
    const novo = normalizeCaptacao({ ...atual, ...patch })
    // ligar a automação de novo limpa o aviso de pausa
    if (patch.automatico === true) novo.aviso = null
    await query(
      `INSERT INTO aff_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [`captacao:${name}`, novo]
    )
    this.cfgs.set(name, novo)
    if (novo.automatico && !atual.automatico) {
      // a primeira mensagem sai entre 1 e 4 min depois de ligar, nunca na hora
      this.estado.set(name, { proximoEm: Date.now() + rand(60_000, 240_000), falhas: 0 })
    }
    if (patch.link !== undefined && patch.link !== atual.link) this.resolveGrupo(name).catch(() => {})
    return this.view(name)
  }

  view(name) {
    const c = this.cfg(name)
    const e = this.estado.get(name)
    return {
      ...c,
      teto: tetoDia(),
      padrao: { mensagem: MENSAGEM_PADRAO, respostaSair: RESPOSTA_SAIR, link: LINK_PADRAO },
      proximoEm: c.automatico && e?.proximoEm ? new Date(e.proximoEm).toISOString() : null,
      grupoId: this.grupoDoLink.get(codigoDoLink(c.link)) || null
    }
  }

  inst(name) {
    const inst = this.manager.get(name)
    if (!inst) throw httpError(404, `conexão "${name}" não encontrada`)
    return inst
  }

  /** Id do grupo do convite (para saber quem entrou). Precisa de uma conexão aberta. */
  async resolveGrupo(name) {
    const codigo = codigoDoLink(this.cfg(name).link)
    if (!codigo || this.grupoDoLink.has(codigo)) return this.grupoDoLink.get(codigo) || null
    const inst = this.manager.get(name)
    if (inst?.status !== 'open' || !inst.sock) return null
    const meta = await inst.sock.groupGetInviteInfo(codigo)
    if (meta?.id) this.grupoDoLink.set(codigo, meta.id)
    return meta?.id || null
  }

  // --- participantes dos grupos ---

  /** Número de telefone de um participante (o grupo pode mostrar só o LID). */
  async telefoneDe(inst, p) {
    const pn = digitos(p.phoneNumber) || digitos(p.id)
    if (pn) return pn
    const lid = [p.lid, p.id].find(x => String(x || '').endsWith('@lid'))
    if (!lid) return null
    try {
      const r = await inst.sock?.signalRepository?.lidMapping?.getPNForLID(lid)
      return digitos(r)
    } catch {
      return null
    }
  }

  /** Participantes de um grupo, com o nome que conhecemos e se já estão salvos na captação. */
  async participantes(name, grupoJid) {
    const inst = this.inst(name)
    if (!/^[\d-]+@g\.us$/.test(grupoJid || '')) throw httpError(400, 'grupo inválido')
    inst.requireOpen()
    const meta = await inst.groupMetadata(grupoJid)
    const self = inst.selfIn(meta, inst.sock)
    const meus = new Set(this.manager.list().map(i => digitos(i.sock?.user?.id) || i.phone).filter(Boolean))
    // quem já está no grupo do convite não precisa de convite
    let destino = new Set()
    const gid = await this.resolveGrupo(name).catch(() => null)
    if (gid && gid !== grupoJid) {
      try {
        const d = await inst.groupMetadata(gid)
        destino = new Set((await Promise.all(d.participants.map(p => this.telefoneDe(inst, p)))).filter(Boolean))
      } catch {}
    }
    const lista = []
    for (const p of meta.participants || []) {
      if (p === self) continue
      const phone = await this.telefoneDe(inst, p)
      if (phone && meus.has(phone)) continue
      const lid = [p.lid, p.id].find(x => String(x || '').endsWith('@lid')) || null
      lista.push({ jid: phone ? `${phone}@s.whatsapp.net` : lid || p.id, phone, lid, admin: !!p.admin, nome: p.notify || p.name || null, noSeuGrupo: !!phone && destino.has(phone) })
    }
    // nomes que o número já conhece (agenda ou push name de quem já escreveu)
    if (lista.length) {
      const ids = lista.flatMap(p => [p.jid, p.lid].filter(Boolean))
      const { rows } = await query(
        `SELECT jid, phone, COALESCE(name, push_name, verified_name) AS nome FROM contacts WHERE instance_name = $1 AND (jid = ANY($2) OR phone = ANY($3))`,
        [name, ids, lista.map(p => p.phone).filter(Boolean)]
      )
      const porId = new Map()
      for (const r of rows) {
        if (!r.nome) continue
        porId.set(r.jid, r.nome)
        if (r.phone) porId.set(r.phone, r.nome)
      }
      for (const p of lista) p.nome = p.nome || porId.get(p.jid) || (p.lid && porId.get(p.lid)) || (p.phone && porId.get(p.phone)) || null
      const salvos = await query(
        `SELECT DISTINCT ON (phone_or_jid) phone_or_jid, status FROM (
           SELECT COALESCE(phone, jid) AS phone_or_jid, status, CASE WHEN instance_name = $1 THEN 0 ELSE 1 END AS ordem FROM cap_contatos
           WHERE jid = ANY($2) OR phone = ANY($3)) x ORDER BY phone_or_jid, ordem`,
        [name, lista.map(p => p.jid), lista.map(p => p.phone).filter(Boolean)]
      )
      const st = new Map(salvos.rows.map(r => [r.phone_or_jid, r.status]))
      for (const p of lista) p.status = st.get(p.phone || p.jid) || null
    }
    lista.sort((a, b) => Number(!!b.nome) - Number(!!a.nome) || String(a.nome || a.phone || '').localeCompare(String(b.nome || b.phone || '')))
    return {
      grupo: { id: meta.id, nome: meta.subject, total: meta.participants?.length || 0 },
      semNumero: lista.filter(p => !p.phone).length,
      participantes: lista
    }
  }

  /** Salva os participantes de um grupo na captação (todos, ou só os jids escolhidos). */
  async salvarDoGrupo(name, grupoJid, { jids } = {}) {
    const { grupo, participantes } = await this.participantes(name, grupoJid)
    const pular = this.cfg(name).pularAdmins
    const escolhidos = Array.isArray(jids) && jids.length ? new Set(jids) : null
    let novos = 0
    let ignorados = 0
    for (const p of participantes) {
      if (escolhidos && !escolhidos.has(p.jid)) continue
      // admins do grupo dos outros são os que mais denunciam; quem já está no seu grupo não precisa de convite
      if ((pular && p.admin && !escolhidos) || p.noSeuGrupo) {
        ignorados++
        continue
      }
      const r = await query(
        `INSERT INTO cap_contatos (instance_name, jid, phone, lid, nome, grupo_jid, grupo_nome, admin)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (instance_name, jid) DO UPDATE SET nome = COALESCE(cap_contatos.nome, EXCLUDED.nome), lid = COALESCE(cap_contatos.lid, EXCLUDED.lid)
         RETURNING (xmax = 0) AS novo`,
        [name, p.jid, p.phone, p.lid, p.nome, grupo.id, grupo.nome, p.admin]
      )
      if (r.rows[0]?.novo) novos++
    }
    const total = escolhidos ? escolhidos.size : participantes.length
    return { grupo: grupo.nome, novos, jaSalvos: total - novos - ignorados, ignorados }
  }

  // --- contatos salvos ---

  async contatos(name, { status, grupo, q, limit = 50, offset = 0 } = {}) {
    const params = [name]
    const where = ['c.instance_name = $1']
    if (status && STATUS_CAPTACAO[status]) {
      params.push(status)
      where.push(`c.status = $${params.length}`)
    }
    if (grupo) {
      params.push(grupo)
      where.push(`c.grupo_jid = $${params.length}`)
    }
    if (q) {
      params.push(`%${String(q).toLowerCase()}%`)
      where.push(`(lower(coalesce(c.nome, '')) LIKE $${params.length} OR coalesce(c.phone, '') LIKE $${params.length})`)
    }
    const w = where.join(' AND ')
    params.push(Math.min(200, Math.max(1, Number(limit) || 50)), Math.max(0, Number(offset) || 0))
    const [lista, total, grupos] = await Promise.all([
      query(
        `SELECT c.*, EXISTS (SELECT 1 FROM cap_contatos o WHERE o.phone = c.phone AND o.instance_name <> c.instance_name AND o.enviado_em IS NOT NULL) AS outro_numero
         FROM cap_contatos c WHERE ${w}
         ORDER BY CASE c.status WHEN 'novo' THEN 1 ELSE 0 END, COALESCE(c.respondido_em, c.entrou_em, c.enviado_em, c.bloqueado_em) DESC NULLS LAST, c.captado_em
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      ),
      query(`SELECT count(*)::int AS n FROM cap_contatos c WHERE ${w}`, params.slice(0, -2)),
      query(`SELECT grupo_jid AS id, max(grupo_nome) AS nome, count(*)::int AS n FROM cap_contatos WHERE instance_name = $1 AND grupo_jid IS NOT NULL GROUP BY grupo_jid ORDER BY 2`, [name])
    ])
    return { total: total.rows[0].n, contatos: lista.rows.map(contatoView), grupos: grupos.rows }
  }

  async contato(name, jid) {
    const { rows } = await query('SELECT * FROM cap_contatos WHERE instance_name = $1 AND jid = $2', [name, jid])
    if (!rows[0]) throw httpError(404, 'contato não encontrado na captação')
    return rows[0]
  }

  /** Números que nunca podem receber (pediram para sair ou foram excluídos), em qualquer número da plataforma. */
  async bloqueado(phone, jid) {
    const { rows } = await query(`SELECT 1 FROM cap_contatos WHERE status = 'bloqueado' AND (jid = $1 OR (phone IS NOT NULL AND phone = $2)) LIMIT 1`, [jid, phone])
    return rows.length > 0
  }

  async jaRecebeu(row) {
    if (row.enviado_em) return true
    if (!row.phone) return false
    const { rows } = await query('SELECT 1 FROM cap_contatos WHERE phone = $1 AND enviado_em IS NOT NULL LIMIT 1', [row.phone])
    return rows.length > 0
  }

  async enviadosHoje(name) {
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM cap_contatos WHERE instance_name = $1 AND (enviado_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date`,
      [name, config.tz]
    )
    return rows[0].n
  }

  /** Confere tudo antes de convidar. Devolve a linha do contato. */
  async podeEnviar(name, jid) {
    const row = await this.contato(name, jid)
    if (row.status === 'bloqueado') throw httpError(409, 'este contato está na lista de não enviar')
    if (await this.jaRecebeu(row)) throw httpError(409, 'este contato já recebeu o convite (não mandamos duas vezes)')
    if (await this.bloqueado(row.phone, row.jid)) throw httpError(409, 'este número pediu para não receber mensagens')
    const cfg = this.cfg(name)
    if (!cfg.link) throw httpError(400, 'coloque o link de convite do seu grupo em Captação › Mensagem')
    const hoje = await this.enviadosHoje(name)
    if (hoje >= cfg.limiteDia) throw httpError(429, `limite de ${cfg.limiteDia} convites por dia atingido; amanhã tem mais`)
    return row
  }

  textoPara(name, row) {
    const cfg = this.cfg(name)
    return montaMensagem(cfg.mensagem, { nome: row.nome, grupo: row.grupo_nome, link: cfg.link })
  }

  /** Convida um contato pelo próprio número (passa pela fila, pelo "digitando..." e pelos limites do envio). */
  async enviar(name, jid, { via = 'manual' } = {}) {
    const chave = `${name}|${jid}`
    if (this.enviando.has(chave)) throw httpError(409, 'esse convite já está saindo')
    this.enviando.add(chave)
    try {
      const row = await this.podeEnviar(name, jid)
      const inst = this.inst(name)
      inst.requireOpen()
      const texto = this.textoPara(name, row)
      let destino = row.jid
      try {
        // confere se tem WhatsApp e corrige o 9º dígito (enviar para número inexistente é sinal de lista comprada)
        if (row.phone) destino = await inst.resolveRecipient(row.phone)
        await inst.send(destino, { text: texto })
      } catch (err) {
        const semZap = err.status === 404
        await query(`UPDATE cap_contatos SET status = $3, erro = $4 WHERE instance_name = $1 AND jid = $2`, [
          name,
          jid,
          err.status === 429 ? row.status : 'falhou',
          semZap ? 'sem WhatsApp' : String(err.message).slice(0, 200)
        ])
        throw err
      }
      await query(`UPDATE cap_contatos SET status = 'enviado', enviado_em = now(), via = $3, erro = NULL WHERE instance_name = $1 AND jid = $2`, [name, jid, via])
      return { ok: true, texto }
    } finally {
      this.enviando.delete(chave)
    }
  }

  /** Link do wa.me com a mensagem pronta, para mandar pelo celular. Conta como convidado e no limite do dia. */
  async linkCelular(name, jid) {
    const row = await this.podeEnviar(name, jid)
    if (!row.phone) throw httpError(400, 'o grupo não mostra o número deste contato; envie pelo painel')
    const texto = this.textoPara(name, row)
    await query(`UPDATE cap_contatos SET status = 'enviado', enviado_em = now(), via = 'celular', erro = NULL WHERE instance_name = $1 AND jid = $2`, [name, jid])
    return { url: `https://wa.me/${row.phone}?text=${encodeURIComponent(texto)}`, texto }
  }

  async bloquear(name, jid, motivo = 'manual') {
    await query(
      `UPDATE cap_contatos SET status = 'bloqueado', bloqueado_em = now(), motivo = $3 WHERE instance_name = $1 AND jid = $2`,
      [name, jid, motivo]
    )
  }

  async desbloquear(name, jid) {
    await query(
      `UPDATE cap_contatos SET status = CASE WHEN enviado_em IS NOT NULL THEN 'enviado' ELSE 'novo' END, bloqueado_em = NULL, motivo = NULL
       WHERE instance_name = $1 AND jid = $2 AND status = 'bloqueado' AND coalesce(motivo, '') <> 'sair'`,
      [name, jid]
    )
  }

  async remover(name, jid) {
    // quem pediu para sair continua guardado: é o que impede de receber de novo
    await query(`DELETE FROM cap_contatos WHERE instance_name = $1 AND jid = $2 AND status <> 'bloqueado'`, [name, jid])
  }

  /** Lista de exclusão: números colados que nunca devem receber convite. */
  async excluirNumeros(name, texto) {
    const nums = numerosDaLista(texto)
    if (!nums.length) throw httpError(400, 'nenhum número válido (use DDD + número, um por linha)')
    for (const n of nums) {
      await query(
        `INSERT INTO cap_contatos (instance_name, jid, phone, status, bloqueado_em, motivo) VALUES ($1, $2, $3, 'bloqueado', now(), 'manual')
         ON CONFLICT (instance_name, jid) DO UPDATE SET status = 'bloqueado', bloqueado_em = now(), motivo = COALESCE(cap_contatos.motivo, 'manual')`,
        [name, `${n}@s.whatsapp.net`, n]
      )
    }
    return { adicionados: nums.length }
  }

  async limparFila(name) {
    const r = await query(`DELETE FROM cap_contatos WHERE instance_name = $1 AND status IN ('novo', 'falhou')`, [name])
    return { removidos: r.rowCount }
  }

  // --- números do dia ---

  async resumo(name, dias = 14) {
    const tz = config.tz
    const [hoje, totais, serie] = await Promise.all([
      query(
        `SELECT
           count(*) FILTER (WHERE (captado_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS captados,
           count(*) FILTER (WHERE (enviado_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS enviados,
           count(*) FILTER (WHERE (respondido_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS responderam,
           count(*) FILTER (WHERE (entrou_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS entraram,
           count(*) FILTER (WHERE motivo = 'sair' AND (bloqueado_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS sairam
         FROM cap_contatos WHERE instance_name = $1`,
        [name, tz]
      ),
      query(`SELECT status, count(*)::int AS n FROM cap_contatos WHERE instance_name = $1 GROUP BY status`, [name]),
      query(
        `SELECT to_char(d, 'YYYY-MM-DD') AS dia,
           (SELECT count(*) FROM cap_contatos WHERE instance_name = $1 AND (enviado_em AT TIME ZONE $2)::date = d::date)::int AS enviados,
           (SELECT count(*) FROM cap_contatos WHERE instance_name = $1 AND (entrou_em AT TIME ZONE $2)::date = d::date)::int AS entraram,
           (SELECT count(*) FROM cap_contatos WHERE instance_name = $1 AND motivo = 'sair' AND (bloqueado_em AT TIME ZONE $2)::date = d::date)::int AS sairam
         FROM generate_series((now() AT TIME ZONE $2)::date - ($3::int - 1), (now() AT TIME ZONE $2)::date, interval '1 day') d ORDER BY d`,
        [name, tz, dias]
      )
    ])
    const porStatus = Object.fromEntries(Object.keys(STATUS_CAPTACAO).map(k => [k, 0]))
    for (const r of totais.rows) porStatus[r.status] = r.n
    const convidados = porStatus.enviado + porStatus.respondeu + porStatus.entrou
    const sairam = (await query(`SELECT count(*)::int AS n FROM cap_contatos WHERE instance_name = $1 AND motivo = 'sair'`, [name])).rows[0].n
    const enviadosTotal = convidados + sairam
    return {
      hoje: hoje.rows[0],
      porStatus,
      taxaEntrada: enviadosTotal ? Math.round((porStatus.entrou / enviadosTotal) * 100) : null,
      taxaSaida: enviadosTotal ? Math.round((sairam / enviadosTotal) * 100) : null,
      serie: serie.rows,
      config: this.view(name),
      conectado: this.manager.get(name)?.status === 'open'
    }
  }

  // --- eventos do WhatsApp ---

  /** Resposta no privado de quem recebeu o convite: SAIR bloqueia; qualquer outra marca como respondeu. */
  async onMensagem(inst, data) {
    if (data.isGroup || data.fromMe || !data.chat) return
    const ids = [data.chat, data.replyTo, data.sender].filter(Boolean)
    const phone = data.phone || digitos(data.replyTo)
    const { rows } = await query(
      `SELECT * FROM cap_contatos WHERE instance_name = $1 AND enviado_em IS NOT NULL AND (jid = ANY($2) OR lid = ANY($2) OR (phone IS NOT NULL AND phone = $3)) LIMIT 1`,
      [inst.name, ids, phone]
    )
    const row = rows[0]
    if (!row || row.status === 'bloqueado') return
    if (pedeSair(data.text)) {
      await query(`UPDATE cap_contatos SET status = 'bloqueado', bloqueado_em = now(), motivo = 'sair', respondido_em = COALESCE(respondido_em, now()) WHERE instance_name = $1 AND jid = $2`, [inst.name, row.jid])
      // também nos outros números da plataforma
      if (row.phone) await query(`UPDATE cap_contatos SET status = 'bloqueado', bloqueado_em = now(), motivo = 'sair' WHERE phone = $1 AND status <> 'bloqueado'`, [row.phone])
      const resposta = this.cfg(inst.name).respostaSair
      if (resposta?.trim()) await inst.send(data.replyTo || data.chat, { text: resposta }).catch(err => logger.debug({ err: err.message }, 'falha ao confirmar o SAIR'))
      logger.info({ instance: inst.name, contato: row.phone || row.jid }, 'captação: contato pediu para sair')
      return
    }
    if (row.status === 'enviado') await query(`UPDATE cap_contatos SET status = 'respondeu', respondido_em = now() WHERE instance_name = $1 AND jid = $2`, [inst.name, row.jid])
  }

  /** Alguém entrou no grupo do convite: quem foi convidado vira "Entrou no grupo". */
  async onParticipantes(data) {
    if (data?.action !== 'add' || !data.id) return
    const grupos = new Set(this.grupoDoLink.values())
    if (!grupos.has(data.id)) return
    const ids = (data.participants || []).flatMap(p => (typeof p === 'string' ? [p] : [p?.phoneNumber, p?.id, p?.lid])).filter(Boolean)
    if (!ids.length) return
    const phones = ids.map(digitos).filter(Boolean)
    await query(
      `UPDATE cap_contatos SET status = 'entrou', entrou_em = now()
       WHERE enviado_em IS NOT NULL AND status IN ('enviado', 'respondeu') AND (jid = ANY($1) OR lid = ANY($1) OR phone = ANY($2))`,
      [ids, phones]
    )
  }

  // --- automação: um convite de cada vez, espaçado, no horário ---

  async tick(agora = Date.now()) {
    for (const [name, cfg] of this.cfgs) {
      if (!cfg.automatico) continue
      const inst = this.manager.get(name)
      if (!inst || inst.status !== 'open' || !this.af.donoAtivo(name)) continue
      if (!noHorario(cfg, agora)) continue
      const e = this.estado.get(name) || { proximoEm: agora + rand(60_000, 240_000), falhas: 0 }
      this.estado.set(name, e)
      if (agora < e.proximoEm) continue
      if ((await this.enviadosHoje(name)) >= cfg.limiteDia) continue
      if (!this.grupoDoLink.has(codigoDoLink(cfg.link))) this.resolveGrupo(name).catch(() => {})
      const { rows } = await query(
        `SELECT c.jid FROM cap_contatos c WHERE c.instance_name = $1 AND c.status = 'novo'
           AND NOT EXISTS (SELECT 1 FROM cap_contatos o WHERE o.phone = c.phone AND (o.enviado_em IS NOT NULL OR o.status = 'bloqueado'))
         ORDER BY c.captado_em LIMIT 1`,
        [name]
      )
      if (!rows[0]) continue
      e.proximoEm = agora + rand(cfg.intervaloMin, cfg.intervaloMax) * 60_000
      try {
        await this.enviar(name, rows[0].jid, { via: 'automacao' })
        e.falhas = 0
      } catch (err) {
        if (err.status === 429) continue
        // número sem WhatsApp não conta como falha da conexão
        if (err.status === 404) continue
        e.falhas++
        logger.warn({ instance: name, err: err.message }, 'captação: convite falhou')
        if (e.falhas >= 3) {
          await this.saveCfg(name, {
            automatico: false,
            aviso: `Pausei a automação depois de 3 falhas seguidas (${String(err.message).slice(0, 120)}). Confira a conexão e ligue de novo.`
          })
          logger.warn({ instance: name }, 'captação: automação pausada por falhas seguidas')
        }
      }
    }
  }
}

function contatoView(r) {
  return {
    jid: r.jid,
    phone: r.phone,
    nome: r.nome,
    grupo: r.grupo_nome,
    grupoId: r.grupo_jid,
    admin: r.admin,
    status: r.status,
    motivo: r.motivo,
    via: r.via,
    erro: r.erro,
    outroNumero: !!r.outro_numero,
    captadoEm: r.captado_em,
    enviadoEm: r.enviado_em,
    respondidoEm: r.respondido_em,
    entrouEm: r.entrou_em,
    bloqueadoEm: r.bloqueado_em
  }
}
