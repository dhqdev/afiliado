// Canais do WhatsApp (newsletter no Baileys): só quem administra posta e os seguidores não têm o limite de 1024
// pessoas do grupo, nem veem o número uns dos outros. O Baileys não lista os canais de um número, então o painel
// liga o canal pelo link de convite (ou cria um novo).

export const CANAL_RE = /^\d{6,}@newsletter$/

/** O que consultar no WhatsApp a partir do que a pessoa colou: link do canal, código do convite ou JID. */
export function alvoDoCanal(input) {
  const v = String(input || '').trim()
  if (!v) return null
  if (CANAL_RE.test(v)) return { tipo: 'jid', chave: v }
  if (/^\d{12,}$/.test(v)) return { tipo: 'jid', chave: `${v}@newsletter` }
  const link = v.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]{10,})/i)
  if (link) return { tipo: 'invite', chave: link[1] }
  if (/^[A-Za-z0-9_-]{10,}$/.test(v)) return { tipo: 'invite', chave: v }
  return null
}

const texto = v => (v && typeof v === 'object' ? v.text : v) || ''

/**
 * Dados do canal do jeito que o painel usa. Aceita as duas formas que o Baileys devolve: a da consulta (crua, com
 * thread_metadata e viewer_metadata) e a da criação (já achatada, sem o papel de quem pediu).
 */
export function canalInfo(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null
  const t = raw.thread_metadata || {}
  const papel = String(raw.viewer_metadata?.role || raw.role || '').toUpperCase() || null
  const seguidores = Number.parseInt(t.subscribers_count ?? raw.subscribers ?? '', 10)
  const convite = t.invite || raw.invite || null
  return {
    id: String(raw.id),
    nome: texto(t.name) || texto(raw.name),
    descricao: texto(t.description) || texto(raw.description),
    seguidores: Number.isFinite(seguidores) ? seguidores : null,
    link: convite ? `https://whatsapp.com/channel/${convite}` : null,
    papel,
    // só o dono e os administradores postam no canal
    podePostar: papel === 'OWNER' || papel === 'ADMIN',
    verificado: (t.verification || raw.verification) === 'VERIFIED'
  }
}
