// Captação: pega os participantes dos grupos de um número e guarda os números no painel, organizados por grupo.
// Só captura e organiza: nada aqui manda mensagem para ninguém.
import { config } from '../config.js'
import { query } from '../db.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

/** Só os dígitos do número de um JID (5511999990000@s.whatsapp.net -> 5511999990000). */
export const digitos = jid => (String(jid || '').endsWith('@s.whatsapp.net') ? String(jid).split('@')[0].split(':')[0] : null)

/** Linhas do CSV: número, nome, grupo, admin, captado em. Aspas escapadas; nada começa com = + - @ (fórmula no Excel). */
export function csvContatos(rows) {
  const cel = v => {
    let s = v === null || v === undefined ? '' : String(v)
    if (/^[=+\-@]/.test(s)) s = `'${s}`
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = ['numero', 'nome', 'grupo', 'admin', 'captado_em']
  return [head.join(';'), ...rows.map(r => [r.phone, r.nome, r.grupo_nome, r.admin ? 'sim' : '', r.captado_em ? new Date(r.captado_em).toISOString() : ''].map(cel).join(';'))].join('\n')
}

export class Captacao {
  constructor(af) {
    this.af = af
    this.manager = af.manager
  }

  inst(name) {
    const inst = this.manager.get(name)
    if (!inst) throw httpError(404, `conexão "${name}" não encontrada`)
    return inst
  }

  /** Número de telefone de um participante (o grupo pode mostrar só o LID). */
  async telefoneDe(inst, p) {
    const pn = digitos(p.phoneNumber) || digitos(p.id)
    if (pn) return pn
    const lid = [p.lid, p.id].find(x => String(x || '').endsWith('@lid'))
    if (!lid) return null
    try {
      return digitos(await inst.sock?.signalRepository?.lidMapping?.getPNForLID(lid))
    } catch {
      return null
    }
  }

  /** Participantes de um grupo, com o nome que o número conhece e se já estão salvos. */
  async participantes(name, grupoJid) {
    const inst = this.inst(name)
    if (!/^[\d-]+@g\.us$/.test(grupoJid || '')) throw httpError(400, 'grupo inválido')
    inst.requireOpen()
    const meta = await inst.groupMetadata(grupoJid)
    const self = inst.selfIn(meta, inst.sock)
    const meus = new Set(this.manager.list().map(i => digitos(i.sock?.user?.id) || i.phone).filter(Boolean))
    const lista = []
    for (const p of meta.participants || []) {
      if (p === self) continue
      const phone = await this.telefoneDe(inst, p)
      if (phone && meus.has(phone)) continue
      const lid = [p.lid, p.id].find(x => String(x || '').endsWith('@lid')) || null
      lista.push({ jid: phone ? `${phone}@s.whatsapp.net` : lid || p.id, phone, lid, admin: !!p.admin, nome: p.notify || p.name || null, salvo: false })
    }
    if (lista.length) {
      const ids = lista.flatMap(p => [p.jid, p.lid].filter(Boolean))
      const phones = lista.map(p => p.phone).filter(Boolean)
      const { rows } = await query(
        `SELECT jid, phone, COALESCE(name, push_name, verified_name) AS nome FROM contacts WHERE instance_name = $1 AND (jid = ANY($2) OR phone = ANY($3))`,
        [name, ids, phones]
      )
      const porId = new Map()
      for (const r of rows) {
        if (!r.nome) continue
        porId.set(r.jid, r.nome)
        if (r.phone) porId.set(r.phone, r.nome)
      }
      for (const p of lista) p.nome = p.nome || porId.get(p.jid) || (p.lid && porId.get(p.lid)) || (p.phone && porId.get(p.phone)) || null
      const salvos = await query('SELECT jid FROM cap_contatos WHERE instance_name = $1 AND jid = ANY($2)', [name, lista.map(p => p.jid)])
      const ja = new Set(salvos.rows.map(r => r.jid))
      for (const p of lista) p.salvo = ja.has(p.jid)
    }
    lista.sort((a, b) => Number(!!b.nome) - Number(!!a.nome) || String(a.nome || a.phone || '').localeCompare(String(b.nome || b.phone || '')))
    return {
      grupo: { id: meta.id, nome: meta.subject, total: meta.participants?.length || 0 },
      semNumero: lista.filter(p => !p.phone).length,
      participantes: lista
    }
  }

  /** Salva os participantes escolhidos de um grupo (todos, se nenhum for escolhido). */
  async salvarDoGrupo(name, grupoJid, { jids } = {}) {
    const { grupo, participantes } = await this.participantes(name, grupoJid)
    const escolhidos = Array.isArray(jids) && jids.length ? new Set(jids) : null
    let novos = 0
    let total = 0
    for (const p of participantes) {
      if (escolhidos && !escolhidos.has(p.jid)) continue
      total++
      const r = await query(
        `INSERT INTO cap_contatos (instance_name, jid, phone, lid, nome, grupo_jid, grupo_nome, admin)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (instance_name, jid) DO UPDATE SET nome = COALESCE(cap_contatos.nome, EXCLUDED.nome), lid = COALESCE(cap_contatos.lid, EXCLUDED.lid)
         RETURNING (xmax = 0) AS novo`,
        [name, p.jid, p.phone, p.lid, p.nome, grupo.id, grupo.nome, p.admin]
      )
      if (r.rows[0]?.novo) novos++
    }
    return { grupo: grupo.nome, novos, jaSalvos: total - novos }
  }

  filtro(name, { grupo, q } = {}) {
    const params = [name]
    const where = ['instance_name = $1']
    if (grupo) {
      params.push(grupo)
      where.push(`grupo_jid = $${params.length}`)
    }
    if (q) {
      params.push(`%${String(q).toLowerCase()}%`)
      where.push(`(lower(coalesce(nome, '')) LIKE $${params.length} OR coalesce(phone, '') LIKE $${params.length})`)
    }
    return { where: where.join(' AND '), params }
  }

  async contatos(name, { grupo, q, limit = 50, offset = 0 } = {}) {
    const { where, params } = this.filtro(name, { grupo, q })
    const [lista, total, grupos, hoje] = await Promise.all([
      query(
        `SELECT * FROM cap_contatos WHERE ${where} ORDER BY captado_em DESC, nome NULLS LAST LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, Math.min(200, Math.max(1, Number(limit) || 50)), Math.max(0, Number(offset) || 0)]
      ),
      query(`SELECT count(*)::int AS n, count(phone)::int AS com_numero FROM cap_contatos WHERE ${where}`, params),
      query(`SELECT grupo_jid AS id, max(grupo_nome) AS nome, count(*)::int AS n FROM cap_contatos WHERE instance_name = $1 AND grupo_jid IS NOT NULL GROUP BY grupo_jid ORDER BY 2`, [name]),
      query(`SELECT count(*)::int AS n FROM cap_contatos WHERE instance_name = $1 AND (captado_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date`, [name, config.tz])
    ])
    return {
      total: total.rows[0].n,
      comNumero: total.rows[0].com_numero,
      hoje: hoje.rows[0].n,
      contatos: lista.rows.map(contatoView),
      grupos: grupos.rows
    }
  }

  /** CSV de todos os contatos do filtro (abre no Excel/Planilhas). */
  async exportar(name, filtro = {}) {
    const { where, params } = this.filtro(name, filtro)
    const { rows } = await query(`SELECT * FROM cap_contatos WHERE ${where} ORDER BY grupo_nome, nome NULLS LAST`, params)
    return csvContatos(rows)
  }

  async remover(name, jid) {
    await query('DELETE FROM cap_contatos WHERE instance_name = $1 AND jid = $2', [name, jid])
  }

  /** Apaga os contatos de um grupo (ou todos, sem grupo). */
  async limpar(name, grupo) {
    const r = grupo
      ? await query('DELETE FROM cap_contatos WHERE instance_name = $1 AND grupo_jid = $2', [name, grupo])
      : await query('DELETE FROM cap_contatos WHERE instance_name = $1', [name])
    return { removidos: r.rowCount }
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
    captadoEm: r.captado_em
  }
}
