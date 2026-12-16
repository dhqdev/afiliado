// Versão instalada x versão publicada no GHCR, e o botão "Atualizar" do Início.
// A versão instalada vem da imagem (APP_VERSION e APP_REVISION, gravadas pelo CI no build). A publicada vem do
// manifesto da tag latest no pacote do GHCR (anotações org.opencontainers.image.*): o pacote é público, então
// funciona mesmo com o repositório privado. Atualizar = o próprio painel troca a imagem pelo Docker (src/docker.js),
// sem webhook do Portainer.
import { logger } from './logger.js'
import { hasSocket, ownImageId, parseRef, pruneOldImages, pull, recreateCompose, registryAuth, sameRepo, updateService, whereAmI } from './docker.js'

const env = process.env
const IMAGE = (env.APP_IMAGE || 'ghcr.io/dhqdev/afiliado').replace(/^https?:\/\//, '')
const TAG = env.APP_TAG || 'latest'
const CACHE_MS = 10 * 60 * 1000
const ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json'
].join(', ')

export const current = {
  version: cleanVersion(env.APP_VERSION),
  revision: env.APP_REVISION || '',
  created: env.APP_CREATED || '',
  image: IMAGE
}

/** "1.4.2" (sem o v); "latest", "main" e afins não são versão. */
export function cleanVersion(v) {
  const m = /^v?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/.exec(String(v || '').trim())
  return m ? m[1] : ''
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
const PRIVADO = 'o pacote no GHCR está privado: em GitHub › Packages › afiliado › Package settings, deixe-o público (ou defina GHCR_TOKEN)'

async function registryFetch(url, token, accept) {
  const res = await fetch(url, {
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(accept ? { accept } : {}) },
    signal: AbortSignal.timeout(8000)
  })
  if (res.status === 401 || res.status === 403) throw new Error(PRIVADO)
  if (!res.ok) throw new Error(`GHCR respondeu ${res.status}`)
  return res
}

/** Lê a versão, a revisão, a data e o digest da tag latest publicada no GHCR. */
export async function fetchLatest(force = false) {
  if (!force && Date.now() - cache.at < CACHE_MS) {
    if (cache.error) throw new Error(cache.error)
    return cache.value
  }
  try {
    const { host, repo } = splitImage(IMAGE)
    const auth = env.GHCR_TOKEN ? { authorization: `Basic ${Buffer.from(`token:${env.GHCR_TOKEN}`).toString('base64')}` } : {}
    const t = await fetch(`https://${host}/token?scope=repository:${repo}:pull&service=${host}`, { headers: auth, signal: AbortSignal.timeout(8000) })
    if (!t.ok) throw new Error(t.status === 401 || t.status === 403 ? PRIVADO : `GHCR respondeu ${t.status}`)
    const { token } = await t.json()
    const base = `https://${host}/v2/${repo}`
    const top = await registryFetch(`${base}/manifests/${TAG}`, token, ACCEPT)
    const digest = top.headers.get('docker-content-digest') || ''
    let manifest = await top.json()
    // o CI grava a versão e a revisão nas anotações do índice e do manifesto; imagens antigas só têm nos labels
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
      version: cleanVersion(labels['org.opencontainers.image.version']),
      revision: labels['org.opencontainers.image.revision'] || '',
      created: labels['org.opencontainers.image.created'] || '',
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

// --- atualização pelo Docker ---

let onde = null
/** Onde o painel roda (Swarm, Compose ou container avulso); guardado depois da primeira resposta certa. */
async function placement() {
  if (onde) return onde
  onde = await whereAmI(IMAGE)
  return onde
}

/** Dá para atualizar pelo painel? { pronto, modo, motivo } */
export async function updaterStatus() {
  if (!(await hasSocket())) return { pronto: false, motivo: 'a stack não monta /var/run/docker.sock: acrescente o volume no serviço do painel (docs/plataforma.md › Atualizar)' }
  try {
    const p = await placement()
    if (p.modo === 'container') return { pronto: false, modo: p.modo, motivo: 'o painel roda num container avulso (sem Swarm nem Compose): atualize com ./install.sh atualizar' }
    if (!sameRepo(p.imagem, IMAGE)) return { pronto: false, modo: p.modo, motivo: `o painel roda a imagem ${p.imagem} (buildada na VPS): atualize com ./install.sh atualizar` }
    return { pronto: true, modo: p.modo }
  } catch (err) {
    return { pronto: false, motivo: err.message }
  }
}

// andamento da atualização pedida pelo painel: baixando -> trocando -> reiniciando (ou erro)
let job = null
const jobView = () => (job ? { etapa: job.etapa, erro: job.erro || '', inicio: new Date(job.inicio).toISOString(), modo: job.modo, para: job.para } : null)
const emAndamento = () => job && ['baixando', 'trocando'].includes(job.etapa) && Date.now() - job.inicio < 15 * 60_000

export async function systemInfo(force = false) {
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
    update: { ...(await updaterStatus()), job: jobView() }
  }
}

export const updateJob = () => jobView()

/**
 * Começa a atualização e responde na hora; o painel acompanha em GET /api/system/update e depois pelo /health.
 * Baixa a imagem antes de trocar, para o painel ficar fora do ar só o tempo de reiniciar (uns 30 s).
 */
export async function triggerUpdate() {
  if (emAndamento()) return jobView()
  const st = await updaterStatus()
  if (!st.pronto) throw Object.assign(new Error(st.motivo), { status: 409 })
  const latest = await fetchLatest(true).catch(err => {
    throw Object.assign(new Error(`não consegui ler a versão no GHCR: ${err.message}`), { status: 502 })
  })
  const p = await placement()
  job = { etapa: 'baixando', inicio: Date.now(), modo: p.modo, para: latest.version || latest.revision.slice(0, 7) }
  runUpdate(p, latest).catch(() => {})
  return jobView()
}

async function runUpdate(p, latest) {
  try {
    const { host } = splitImage(IMAGE)
    const auth = registryAuth(host, env.GHCR_TOKEN)
    const repo = parseRef(IMAGE).repo
    const tag = parseRef(p.imagem).tag || TAG
    if (p.modo === 'swarm') {
      // como o "docker service update --image": a tag com o digest publicado, para o Swarm não usar uma cópia velha
      const ref = latest.digest && tag === TAG ? `${repo}:${tag}@${latest.digest}` : `${repo}:${tag}`
      await pull(latest.digest && tag === TAG ? `${repo}@${latest.digest}` : ref, auth)
      job.etapa = 'trocando'
      const r = await updateService(p.servico, ref, auth)
      if (r.avisos.length) logger.warn({ avisos: r.avisos }, 'avisos do Swarm ao atualizar')
    } else {
      // compose: puxa a tag (ela passa a apontar para a imagem nova) e o auxiliar recria o container
      await pull(`${repo}:${tag}`, auth)
      job.etapa = 'trocando'
      await recreateCompose(p, { forcar: hasUpdate(current, latest) !== true })
    }
    job.etapa = 'reiniciando'
    logger.info({ de: current.version || current.revision, para: job.para, modo: p.modo }, 'atualização pedida pelo painel: trocando a imagem')
    cache.at = 0
  } catch (err) {
    job.etapa = 'erro'
    job.erro = err.message
    logger.warn({ err: err.message }, 'falha ao atualizar pelo painel')
  }
}

/** No boot: apaga as imagens antigas do painel (fica a atual e a anterior), para não encher o disco da VPS. */
export async function cleanupOldImages() {
  try {
    if (!(await hasSocket()) || !(await updaterStatus()).pronto) return
    const n = await pruneOldImages(parseRef(IMAGE).repo, await ownImageId())
    if (n) logger.info({ imagens: n }, 'imagens antigas do painel apagadas')
  } catch (err) {
    logger.debug({ err: err.message }, 'não deu para apagar as imagens antigas')
  }
}
