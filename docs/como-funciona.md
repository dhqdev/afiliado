# Como o Baileys funciona (e como o Ballys usa)

## O Baileys em 1 minuto

O [Baileys](https://github.com/WhiskeySockets/Baileys) é uma biblioteca Node.js que fala o mesmo protocolo do **WhatsApp Web**, direto por WebSocket, sem navegador (sem Puppeteer/Chrome). Por isso é leve e roda bem numa VM arm64 pequena.

- **É um "aparelho conectado".** Cada conexão aparece no celular em *Aparelhos conectados*, como o WhatsApp Web. O celular não precisa ficar online depois de pareado (multi-device).
- **Pareamento:** ao abrir o socket sem credenciais, o WhatsApp manda um QR (renovado a cada ~20 s). Também dá para pedir um **código de pareamento** de 8 caracteres e digitar no celular.
- **Credenciais = o login.** Depois de pareado, o Baileys gera `creds` (identidade do aparelho) e várias **chaves Signal** (pre-keys, sessões, sender-keys, chaves de app-state). Perder isso = ler o QR de novo. Elas mudam o tempo todo, então precisam ser salvas a cada evento `creds.update` e a cada escrita no key store.
- **Tudo é evento.** O socket emite `connection.update` (QR, conectando, aberto, fechado + motivo), `messages.upsert` (mensagens novas), `messages.update` (entregue/lida/apagada), `creds.update`, `groups.update`, etc.
- **Quedas são normais.** Quando a conexão fecha, o motivo diz o que fazer:
  | Código | Motivo | O que o Ballys faz |
  | --- | --- | --- |
  | 515 | `restartRequired` (logo depois de ler o QR) | reabre na hora |
  | 408/428/500/503 | queda de rede, timeout etc. | reconecta com espera crescente (2 s → 30 s) se já estava logado; se ainda era QR, pausa |
  | 401 | `loggedOut` (aparelho removido no celular) | apaga as credenciais e marca **Deslogado** |
  | 440 | `connectionReplaced` (a mesma sessão abriu em outro lugar) | não reconecta, para não brigar |
  | 403 | `forbidden` (número bloqueado) | não insiste: guarda a sessão, espera 3 h (dobra a cada bloqueio seguido, até 24 h; `BLOQUEIO_ESPERA_HORAS`) e tenta conectar de novo sozinho; no rodízio, o próximo da fila assume na hora |
- **Reenvios precisam do histórico.** Quando o destinatário não consegue descriptografar, ele pede reenvio e o Baileys chama `getMessage(key)`. Por isso o Ballys grava as mensagens no Postgres (`STORE_MESSAGES=true`).
- **Versão 7 (a atual):** pacote `baileys` (ESM), suporte a LIDs (identificadores que o WhatsApp está usando no lugar do número em grupos e alguns chats). Fixamos a versão exata no `package.json` porque o Baileys muda de comportamento entre RCs.

> O Baileys não é oficial. O WhatsApp pode banir números que fazem spam ou automações agressivas. Use números próprios, evite disparo em massa para quem não conhece você. O que o Ballys faz para reduzir esse risco está em [anti-banimento.md](anti-banimento.md).

## Por que não "copiar o repositório deles"

O Baileys é uma **biblioteca**, não um servidor pronto: não tem painel, API ou banco. Em vez de copiar o código-fonte dele para cá (que viraria um fork difícil de atualizar), o Ballys **depende do pacote oficial `baileys` do npm** com versão travada e constrói em volta dele o que faltava: API, painel, Postgres, webhooks, Docker e stack. Para atualizar o Baileys basta subir a versão no `package.json`.

## Arquitetura do Ballys

```
navegador (painel)  ─┐
seu sistema (API)  ─┼─► Traefik ─► baileys (Node, 1 réplica) ─► WhatsApp (WebSocket)
                     │                    │
webhooks ◄───────────┘                    └─► postgres (rede interna da stack, volume baileys_pgdata)
```

- `src/auth-state.js` — o key store do Baileys gravando no Postgres (tabela `auth_state`), no lugar do `useMultiFileAuthState` de exemplo, que o próprio Baileys diz não ser para produção.
- `src/instance-manager.js` — ciclo de vida de cada conexão: abrir socket, QR/código, reconexão, logout, gravação de mensagens e webhooks. No boot, religa sozinho tudo que já estava logado, um número de cada vez (`STARTUP_CONNECT_GAP`).
- `src/routes/api.js` — API REST protegida por `API_KEY`.
- `public/` — painel (HTML + JS puro, sem build).

Tabelas: `instances` (conexões, webhook, status), `auth_state` (credenciais/chaves), `messages` (mensagens com o payload completo).

## Por que só 1 réplica e `stop-first`

Uma sessão do WhatsApp só pode estar aberta em um processo. Duas réplicas (ou o container novo subindo antes do antigo cair num update) abririam a mesma sessão duas vezes e uma derrubaria a outra (`connectionReplaced`). Por isso a stack usa `replicas: 1` e `update_config.order: stop-first`. Para escalar no futuro, o caminho é distribuir conexões entre réplicas (cada uma com o seu conjunto), não replicar a mesma.
