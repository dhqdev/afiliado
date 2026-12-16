// Conversa com o Docker pelo socket (/var/run/docker.sock montado na stack) para o painel se atualizar sozinho,
// sem webhook do Portainer:
//   - Swarm (Portainer): troca a imagem do próprio serviço pela versão nova (tag@digest) e o Swarm reinicia
//   - Compose (install.sh): baixa a imagem e um container auxiliar (docker:cli) roda "docker compose up -d" no
//     serviço, porque o container não consegue se recriar sozinho
// Usa a API sem versão no caminho: o Docker responde na versão dele (o Docker 29 recusa versões antigas).
import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock'
const HELPER_IMAGE = process.env.UPDATE_HELPER_IMAGE || 'docker:cli'

const dockerError = (message, status = 502) => Object.assign(new Error(message), { status })

/** Chamada à API do Docker. Respostas em várias linhas de JSON (pull) viram lista; um "error" no meio vira erro. */
export function docker(method, urlPath, { body, headers = {}, timeout = 20_000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body))
    const req = http.request({
      socketPath: SOCKET,
      method,
      path: urlPath,
      timeout,
      headers: { host: 'docker', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers }
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = text ? JSON.parse(text) : null
        } catch {
          // pull: uma linha de JSON por progresso
          const lines = text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
          if (lines.length) json = lines
        }
        if (res.statusCode >= 400) return reject(dockerError(json?.message || text.trim() || `o Docker respondeu ${res.statusCode}`, res.statusCode))
        const streamErr = Array.isArray(json) && json.find(l => l.error || l.errorDetail)
        if (streamErr) return reject(dockerError(streamErr.error || streamErr.errorDetail?.message))
        resolve(json ?? text)
      })
    })
    req.on('timeout', () => req.destroy(dockerError('o Docker não respondeu a tempo', 504)))
    req.on('error', err => reject(err.code === 'ENOENT' || err.code === 'EACCES' ? semSocket(err.code) : err))
    if (data) req.write(data)
    req.end()
  })
}

function semSocket(code) {
  return dockerError(code === 'EACCES'
    ? 'sem permissão no /var/run/docker.sock: atualize a stack (o painel precisa do grupo do Docker)'
    : 'o painel não enxerga o Docker: monte /var/run/docker.sock na stack (veja docs/plataforma.md › Atualizar)', 503)
}

/** Separa "repo:tag@sha256:..." em { repo, tag, digest } (registro com porta, ex.: host:5000/x, também). */
export function parseRef(ref) {
  let rest = String(ref || '')
  let digest = ''
  const at = rest.indexOf('@')
  if (at >= 0) {
    digest = rest.slice(at + 1)
    rest = rest.slice(0, at)
  }
  const slash = rest.lastIndexOf('/')
  const colon = rest.lastIndexOf(':')
  let tag = ''
  if (colon > slash) {
    tag = rest.slice(colon + 1)
    rest = rest.slice(0, colon)
  }
  return { repo: rest, tag, digest }
}

/** Mesmo repositório? (docker.io/library e afins não importam aqui: só GHCR e registros com host) */
export const sameRepo = (a, b) => parseRef(a).repo.toLowerCase() === parseRef(b).repo.toLowerCase()

/** Id do próprio container: pelo /proc/self/mountinfo (hostname, resolv.conf) ou, sem ele, pelo hostname. */
export async function ownContainerId() {
  try {
    const m = (await readFile('/proc/self/mountinfo', 'utf8')).match(/\/containers\/([0-9a-f]{64})\//)
    if (m) return m[1]
  } catch {}
  return os.hostname()
}

/** O socket existe? (só para dizer na tela o que falta, sem chamar o Docker) */
export async function hasSocket() {
  try {
    return (await stat(SOCKET)).isSocket()
  } catch {
    return false
  }
}

/**
 * Onde o painel está rodando: { modo: 'swarm', servico, nome, imagem } | { modo: 'compose', projeto, servico, pasta,
 * arquivos, envFiles, imagem, container } | { modo: 'container', imagem }.
 */
export async function whereAmI(imageRepo) {
  let c = null
  try {
    c = await docker('GET', `/containers/${await ownContainerId()}/json`)
  } catch (err) {
    if (err.status !== 404) throw err
  }
  if (!c) {
    // hostname trocado e sem mountinfo: procura o serviço do Swarm que roda a imagem do painel
    const servicos = await docker('GET', '/services').catch(() => [])
    const meus = servicos.filter(s => sameRepo(s.Spec?.TaskTemplate?.ContainerSpec?.Image, imageRepo))
    if (meus.length === 1) return { modo: 'swarm', servico: meus[0].ID, nome: meus[0].Spec.Name, imagem: meus[0].Spec.TaskTemplate.ContainerSpec.Image }
    throw dockerError('não achei o container do painel no Docker', 404)
  }
  const labels = c.Config?.Labels || {}
  const imagem = c.Config?.Image || ''
  if (labels['com.docker.swarm.service.id']) {
    return { modo: 'swarm', servico: labels['com.docker.swarm.service.id'], nome: labels['com.docker.swarm.service.name'], imagem }
  }
  if (labels['com.docker.compose.project']) {
    const lista = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean)
    return {
      modo: 'compose',
      projeto: labels['com.docker.compose.project'],
      servico: labels['com.docker.compose.service'],
      pasta: labels['com.docker.compose.project.working_dir'],
      arquivos: lista(labels['com.docker.compose.project.config_files']),
      envFiles: lista(labels['com.docker.compose.project.environment_file']),
      imagem,
      container: c.Id
    }
  }
  return { modo: 'container', imagem }
}

/** Credencial do registro para o Docker (só com GHCR_TOKEN; pacote público não precisa). */
export function registryAuth(host, token) {
  if (!token) return {}
  const auth = Buffer.from(JSON.stringify({ username: 'token', password: token, serveraddress: host })).toString('base64url')
  return { 'X-Registry-Auth': auth }
}

/** Baixa uma imagem (ref = repo:tag ou repo@sha256:...). Leva até alguns minutos na primeira vez. */
export async function pull(ref, headers = {}) {
  const { repo, tag, digest } = parseRef(ref)
  const q = new URLSearchParams({ fromImage: repo, tag: digest || tag || 'latest' })
  await docker('POST', `/images/create?${q}`, { headers, timeout: 10 * 60_000 })
}

/**
 * Swarm: aponta o serviço para a imagem nova (com o digest, como o "docker service update --image" faz) e força a troca.
 * Com "order: stop-first" da stack, o Swarm para este container (as sessões fecham sem deslogar) e sobe o novo.
 */
export async function updateService(servico, imageRef, headers = {}) {
  const svc = await docker('GET', `/services/${servico}`)
  const spec = svc.Spec
  spec.TaskTemplate.ContainerSpec.Image = imageRef
  spec.TaskTemplate.ForceUpdate = (spec.TaskTemplate.ForceUpdate || 0) + 1
  const r = await docker('POST', `/services/${servico}/update?version=${svc.Version.Index}`, { body: spec, headers })
  return { avisos: r?.Warnings || [] }
}

/**
 * Compose: um container auxiliar com o docker compose roda "up -d" só no serviço do painel, na pasta da stack.
 * Ele continua sozinho depois que este container para, e se apaga no fim.
 */
export async function recreateCompose(onde, { forcar = false } = {}) {
  if (!onde.pasta || !onde.arquivos.length) throw dockerError('não sei a pasta da stack: rode ./install.sh atualizar na VPS', 409)
  await pull(HELPER_IMAGE)
  const pastas = [...new Set([onde.pasta, ...onde.arquivos.map(f => path.dirname(f)), ...onde.envFiles.map(f => path.dirname(f))])]
  const cmd = ['docker', 'compose', '-p', onde.projeto, '--project-directory', onde.pasta,
    ...onde.arquivos.flatMap(f => ['-f', f]), ...onde.envFiles.flatMap(f => ['--env-file', f]),
    'up', '-d', '--no-deps', ...(forcar ? ['--force-recreate'] : []), onde.servico]
  const c = await docker('POST', `/containers/create?name=${encodeURIComponent(`${onde.projeto}-atualizador-${Date.now()}`)}`, {
    body: {
      Image: HELPER_IMAGE,
      Cmd: cmd,
      WorkingDir: onde.pasta,
      Labels: { 'afiliado.atualizador': '1' },
      HostConfig: { AutoRemove: true, Binds: [`${SOCKET}:/var/run/docker.sock`, ...pastas.map(p => `${p}:${p}:ro`)] }
    }
  })
  await docker('POST', `/containers/${c.Id}/start`)
  return { auxiliar: c.Id.slice(0, 12) }
}

/**
 * Apaga as imagens antigas do painel (fica a que está rodando e a anterior, para voltar se precisar).
 * O Docker recusa apagar imagem em uso: esse erro é ignorado.
 */
export async function pruneOldImages(repo, emUso) {
  const filtro = encodeURIComponent(JSON.stringify({ reference: [repo] }))
  const imgs = (await docker('GET', `/images/json?filters=${filtro}`)).sort((a, b) => b.Created - a.Created)
  const atual = imgs.findIndex(i => i.Id === emUso)
  const apagar = imgs.slice(Math.max(atual, 0) + 2)
  let apagadas = 0
  for (const img of apagar) {
    try {
      await docker('DELETE', `/images/${img.Id}`)
      apagadas++
    } catch {}
  }
  return apagadas
}

/** Id da imagem do próprio container (para não apagar a que está rodando). */
export async function ownImageId() {
  const c = await docker('GET', `/containers/${await ownContainerId()}/json`)
  return c.Image
}
