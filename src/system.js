// Versão instalada x versão publicada no GHCR, e o botão "Atualizar" do painel.
// A versão instalada vem da imagem (APP_REVISION, gravada pelo CI no build). A publicada vem do
// manifesto da tag latest no GHCR (label org.opencontainers.image.revision). Atualizar = chamar o
// webhook do Portainer (do serviço no Swarm ou da stack), que puxa a imagem nova e reinicia.
import { query } from './db.js'
import { logger } from './logger.js'

const env = process.env
const IMAGE = (env.APP_IMAGE || 'ghcr.io/dhqdev/afiliado').replace(/^https?:\/\//, '')
const CACHE_MS = 10 * 60 * 1000
const ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json'
].join(', ')

export const current = {
  revision: env.APP_REVISION || '',
  created: env.APP_CREATED || '',
  image: IMAGE
}

/** Nome do registro e do repositório: ghcr.io/dono/nome -> { host: 'ghcr.io', repo: 'dono/nome' } */
export function splitImage(image) {
  const [host, ...rest] = image.split('/')
  return { host, repo: rest.join('/').replace(/:.*$/, '') }
}

/** No índice multi-arquitetura, o manifesto da máquina atual (amd64 ou arm64). */
export function pickPlatform(index, arch = process.arch) {
  const want = arch === 'x64' ? 'amd64' : arch
  const list = (index.manifests || []).filter(m => m.platform?.os === 'linux' && m.platform.architecture !== 'unknown')
  return list.find(m => m.platform.architecture === want) || list[0] || null
}

/** Há versão nova? null quando não dá para saber (imagem antiga sem APP_REVISION ou GHCR fora). */
export function hasUpdate(cur, latest) {
  if (!latest?.revision || !cur?.revision) return null
  return latest.revision !== cur.revision
}

/** Anotações OCI com a revisão (null se não tiver). */
export function readAnnotations(manifest) {
  const a = manifest?.annotations
  return a?.['org.opencontainers.image.revision'] ? a : null
}

let cache = { at: 0, value: null, error: '' }

async function registryFetch(url, token, accept) {
  const res = await fetch(url, {
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(accept ? { accept } : {}) },
    signal: AbortSignal.timeout(8000)
  })
  if (res.status === 401 || res.status === 403) throw new Error('o pacote no GHCR está privado: deixe-o público ou defina GHCR_TOKEN')
  if (!res.ok) throw new Error(`GHCR respondeu ${res.status}`)
  return res
}

/** Lê a revisão e a data da tag latest publicada. */
export async function fetchLatest(force = false) {
  if (!force && Date.now() - cache.at < CACHE_MS) {
    if (cache.error) throw new Error(cache.error)
    return cache.value
  }
  try {
    const { host, repo } = splitImage(IMAGE)
    const auth = env.GHCR_TOKEN ? { authorization: `Basic ${Buffer.from(`token:${env.GHCR_TOKEN}`).toString('base64')}` } : {}
    const t = await fetch(`https://${host}/token?scope=repository:${repo}:pull&service=${host}`, { headers: auth, signal: AbortSignal.timeout(8000) })
    if (!t.ok) throw new Error(t.status === 401 || t.status === 403 ? 'o pacote no GHCR está privado: deixe-o público ou defina GHCR_TOKEN' : `GHCR respondeu ${t.status}`)
    const { token } = await t.json()
    const base = `https://${host}/v2/${repo}`
    const top = await registryFetch(`${base}/manifests/latest`, token, ACCEPT)
    const digest = top.headers.get('docker-content-digest') || ''
    let manifest = await top.json()
    // o CI grava a revisão nas anotações do índice e do manifesto; imagens antigas só têm nos labels (blob de config)
    let labels = readAnnotations(manifest)
    if (!labels && manifest.manifests) {
      const pick = pickPlatform(manifest)
      if (!pick) throw new Error('imagem sem a variante desta máquina')
      manifest = await (await registryFetch(`${base}/manifests/${pick.digest}`, token, ACCEPT)).json()
      labels = readAnnotations(manifest)
    }
    if (!labels) {
      const cfg = await (await registryFetch(`${base}/blobs/${manifest.config.digest}`, token)).json()
      labels = { ...(cfg.config?.Labels || {}) }
      labels['org.opencontainers.image.created'] ||= cfg.created || ''
    }
    const value = {
      revision: labels['org.opencontainers.image.revision'] || '',
      created: labels['org.opencontainers.image.created'] || '',
      version: labels['org.opencontainers.image.version'] || '',
      digest
    }
    cache = { at: Date.now(), value, error: '' }
    return value
  } catch (err) {
    const msg = err.name === 'TimeoutError' ? 'o GHCR não respondeu a tempo' : err.message === 'fetch failed' ? 'sem conexão com o GHCR (ghcr.io)' : err.message
    cache = { at: Date.now(), value: null, error: msg }
    throw new Error(msg, { cause: err })
  }
}

// --- webhook de atualização: salvo pelo painel (tabela aff_settings) ou pela env UPDATE_WEBHOOK_URL ---

async function savedSettings() {
  const { rows } = await query("SELECT value FROM aff_settings WHERE key = 'system'")
  return rows[0]?.value || {}
}

export async function updateWebhookUrl() {
  return (await savedSettings()).updateWebhookUrl || env.UPDATE_WEBHOOK_URL || ''
}

/** Mostra só o começo do endereço: o webhook do Portainer é uma senha (quem tem a URL reinicia o serviço). */
export function maskUrl(url) {
  if (!url) return ''
  try {
    const u = new URL(url)
    const tail = u.pathname.split('/').filter(Boolean)
    const last = tail.pop() || ''
    return `${u.origin}/${[...tail, last.slice(0, 4) + '…'].join('/')}`
  } catch {
    return '…'
  }
}

export async function saveUpdateWebhook(url) {
  const value = String(url || '').trim()
  if (value && !/^https?:\/\/[^\s]+$/i.test(value)) throw Object.assign(new Error('cole a URL completa do webhook (começa com https://)'), { status: 400 })
  await query(
    `INSERT INTO aff_settings (key, value) VALUES ('system', $1)
     ON CONFLICT (key) DO UPDATE SET value = aff_settings.value || $1, updated_at = now()`,
    [{ updateWebhookUrl: value }]
  )
}

export async function systemInfo(force = false) {
  const hook = await updateWebhookUrl()
  let latest = null
  let latestError = ''
  try {
    latest = await fetchLatest(force)
  } catch (err) {
    latestError = err.message
  }
  return {
    current,
    latest,
    latestError,
    updateAvailable: hasUpdate(current, latest),
    update: { configured: !!hook, url: maskUrl(hook), fromEnv: !!env.UPDATE_WEBHOOK_URL && hook === env.UPDATE_WEBHOOK_URL }
  }
}

/** Chama o webhook. O Portainer responde na hora e reinicia o serviço logo depois (o painel cai por alguns segundos). */
export async function triggerUpdate() {
  const url = await updateWebhookUrl()
  if (!url) throw Object.assign(new Error('configure o webhook do Portainer no Início › Atualizações'), { status: 400 })
  const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(20000) }).catch(err => {
    throw Object.assign(new Error(`não consegui falar com o Portainer: ${err.name === 'TimeoutError' ? 'sem resposta' : err.message}`, { cause: err }), { status: 502 })
  })
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 200)
    throw Object.assign(new Error(`o Portainer respondeu ${res.status}${body ? `: ${body}` : ''}`), { status: 502 })
  }
  logger.info({ revision: current.revision }, 'atualização pedida pelo painel')
  cache.at = 0
  return { ok: true }
}
