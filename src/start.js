// Entrada do container. O Node começa como root só para entrar no grupo do socket do Docker (o botão Atualizar
// do Início troca a imagem por ele) e na mesma hora vira o usuário "node" (uid 1000) da imagem; o painel nunca
// roda como root. Fora do container (npm start), só carrega o app.
import { statSync } from 'node:fs'

const NODE_UID = 1000
const NODE_GID = 1000

if (process.getuid?.() === 0 && process.env.RUN_AS_ROOT !== 'true') {
  const groups = [NODE_GID]
  try {
    const st = statSync(process.env.DOCKER_SOCKET || '/var/run/docker.sock')
    if (st.isSocket() && !groups.includes(st.gid)) groups.push(st.gid)
  } catch {}
  process.setgroups(groups)
  process.setgid(NODE_GID)
  process.setuid(NODE_UID)
}

await import('./index.js')
