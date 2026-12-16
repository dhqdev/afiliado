---
name: ballys-conexao
description: Ciclo de vida de uma conexão WhatsApp no Ballys (status close/connecting/qr/open/logged_out, QR, código de pareamento, reconexão por código de desconexão, restauração no boot). Use ao mexer em src/instance-manager.js ou ao explicar por que uma conexão mudou de status.
---

# Conexão WhatsApp: ciclo de vida

Tudo fica em `src/instance-manager.js`. A classe `Instance` é **uma conexão = um número**; o `InstanceManager` guarda todas num `Map` por nome.

## Status

| Status | Significado | Rótulo no painel |
| --- | --- | --- |
| `close` | socket fechado; pode ou não ter credenciais salvas | Desconectado |
| `connecting` | abrindo socket ou esperando para reconectar | Conectando |
| `qr` | sem credenciais, esperando ler QR ou digitar código | Aguardando QR |
| `open` | conectado, pode enviar | Conectado |
| `logged_out` | aparelho removido no celular ou logout pela API; credenciais apagadas | Deslogado |

Toda troca passa por `setStatus()`, que grava em `instances.status` e dispara o webhook `connection.update`. Ao carregar do banco, `open` vira `close` (o socket ainda não existe).

## Abrir o socket (`connect` → `openSocket`)

- `connect()` guarda a promise em `this.opening` para nunca abrir dois sockets se o botão for clicado duas vezes.
- Se já existe socket e ele está em `qr`, um `pairingPhone` novo só pede o código de pareamento no socket atual.
- `makeWASocket` recebe: versão do WA Web (`fetchLatestBaileysVersion`, cache de 6 h), auth do Postgres com `makeCacheableSignalKeyStore`, `browser` sempre `MACOS_DESKTOP` = ['macOS','Desktop'] (o WhatsApp só sincroniza conversas com aparelhos desktop). Não use `Browsers.macOS('Desktop')`: o "Mac OS" faz o Baileys mandar o sub-tipo DARWIN e o WhatsApp fecha com 428 antes do QR (Baileys #2677/#2880), `markOnlineOnConnect: false`, `msgRetryCounterCache` global, `cachedGroupMetadata` e `getMessage` lendo do banco.
- Eventos chegam por `sock.ev.process`. O guarda `isCurrent()` descarta eventos de um socket que já foi substituído ou parado: **mantenha esse guarda** em qualquer handler novo.

## QR e código de pareamento

- Cada evento `qr` incrementa `qrAttempts`. Passando de `QR_MAX_ATTEMPTS` (padrão 6) a conexão é parada com `lastError = 'QR code expirou sem leitura'`.
- Com `pairingPhone` (só dígitos, com DDI), o código de 8 caracteres é pedido no primeiro QR e exposto em `pairingCode`.
- O QR sai como string e como imagem (`qrImage()`, data URL) em `GET /api/instances/:name/qr` e no webhook `qrcode.updated`.

## Quando a conexão fecha

`lastDisconnect.error.output.statusCode` decide:

| Código | `DisconnectReason` | Ação |
| --- | --- | --- |
| 401 | `loggedOut` | apaga `auth_state`, limpa número, status `logged_out`, **não** reconecta |
| 515 | `restartRequired` | reabre na hora (normal logo após ler o QR) |
| 440 | `connectionReplaced` | não reconecta (outra instância abriu a mesma sessão) |
| 403 | `forbidden` | número bloqueado: `marcaBloqueio()` guarda `bloqueado_ate` no banco (3 h, dobra a cada bloqueio seguido em 48 h, até 24 h; `BLOQUEIO_ESPERA_HORAS`), status `close` com `wanted` ligado; vigia, `scheduleReconnect` e rodízio não religam enquanto `inst.bloqueado`; `agendaDesbloqueio()` conecta na hora marcada (também depois de restart) |
| outros (408, 428, 500, 503...) | rede/timeout | se já estava logado (`creds.me`), reconecta com espera `min(30 s, 2 s × 2^tentativas)`; se ainda era QR, fica `close` |

`reconnectAttempts` zera quando chega em `open`. Ao mudar esta tabela, atualize também `docs/como-funciona.md`.

## Parar, deslogar, apagar

- `stop()` — fecha o socket, mantém credenciais, status `close` (botão Pausar, `POST /disconnect`).
- `logout()` — `sock.logout()` (remove o aparelho no celular) e apaga `auth_state`; se o WhatsApp falhar, apaga mesmo assim.
- `InstanceManager.remove()` — logout + `DELETE FROM instances` (cascata apaga mensagens e auth).
- `InstanceManager.shutdown()` — no SIGTERM: fecha todos os sockets **sem deslogar**.

## Boot

`InstanceManager.init()` carrega todas as linhas de `instances` e religa sozinho as que têm `creds.me` salvo em `auth_state`, **uma de cada vez**: `escalonamento()` (`src/connection.js`) dá o atraso de cada uma (`STARTUP_CONNECT_GAP`, padrão 10 s ±30% entre o início de uma e o da próxima) e `inst.religarDepois(ms)` agenda. Na fila o número fica `connecting` com `religaEm` (aparece na API e no painel como "Na fila para religar"); o vigia, o `ready()` e o rodízio não furam a fila; `connect()`, `stop()` e `logout()` tiram da fila (`saiDaFila()`). As demais ficam `close` (ou `logged_out`).

## Ao alterar este arquivo

- Nunca chame `connect()` de dentro de um handler sem limpar `this.sock` antes: `openSocket` retorna cedo se já existe socket.
- Limpe `reconnectTimer` em qualquer caminho que pare a conexão.
- Teste com um número real: criar, ler QR, reiniciar o container (deve voltar sozinho), pausar, deslogar pelo celular (deve virar `logged_out`).
