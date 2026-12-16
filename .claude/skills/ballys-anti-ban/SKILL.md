---
name: ballys-anti-ban
description: Boas práticas para o número não cair nem ser banido pelo WhatsApp no Ballys (presença online/digitando/gravando, tempo de resposta, marcar como lida, ritmo de envio, áudio, aquecimento). Use ao mexer em envio, presença ou automações que disparam mensagens, ou ao avaliar risco de banimento.
---

# Anti-ban: manter o número saudável

O Baileys não é oficial. O WhatsApp derruba ou bane números cujo comportamento parece robô ou spam. Não existe garantia; o objetivo é **parecer uma pessoa usando o WhatsApp Web** e não gerar denúncias.

## O que o código faz hoje

- `markOnlineOnConnect: false` em `src/instance-manager.js`: o número não aparece "online" só por estar conectado, e o celular continua recebendo notificações.
- Envio imediato, sem presença "digitando", sem pausa e sem marcar como lida (rotas em `src/routes/api.js`).
- Reconexão com espera crescente (2 s → 30 s) e **sem** reconectar em 403 (`forbidden`) e 440 (`connectionReplaced`), para não insistir num número bloqueado nem brigar por sessão.
- `onWhatsApp()` antes de enviar: evita mandar para números inexistentes (enviar para muitos números inválidos é sinal de lista comprada).
- Versão do WA Web atualizada a cada 6 h (`fetchLatestBaileysVersion`); versão antiga demais é rejeitada pelo servidor.

Antes de afirmar que algo já existe, confira o código atual: outra frente de trabalho pode ter adicionado presença e atrasos depois desta skill.

## Plataforma de afiliados (posts nos grupos)

- `src/afiliados/ritmo.js`: `decide()` (intervalos sorteados, picos, pulo de 10%) e `aquecimento(pareadoEm)`: número pareado há menos de 7 dias tem teto `AQUECIMENTO` (15, 25... 100) por dia, passado como `teto` ao `decide()`, que estica os intervalos. A data vem de `instances.pareado_em` (gravada no `isNewLogin` do `connection.update`). Desligável por número (`aquecimento: false`). Sem status nos 3 primeiros dias (`fluxo.js`, gatilho do status).
- `src/afiliados/rodizio.js`: troca automática porque o da vez foi bloqueado ou deslogado deixa o grupo num respiro de 25 a 45 min (`respiroAte`) antes do primeiro post do reserva.
- Formato `botoes` (mensagem interativa com nó `biz` em conta comum) é o mais arriscado; o padrão é `cartao`.

## Ritmo por instância (o que o código faz)

- `src/humanizer.js`: `PACE_PRESETS` (`rapido`, `natural`, `calmo`), `TIMING_FIELDS`, `normalizeTiming` (corta valores absurdos), `effectiveTiming(config.humanize, settings)` (ambiente < ritmo < `settings.timing`), `readingDuration` (letras não lidas ÷ velocidade, até 8 s) e `typingPlan` (acima de 5 s, digitando/pausa/digitando).
- `Instance.timing` (getter) é o que `send()`, `simulateTyping`, auto-leitura e `scheduleOffline` usam. Nunca leia `config.humanize` direto num envio novo.
- `send()`: resposta à mesma conversa em menos de 25 s espera só 0,3 a 1,1 s; com `readBeforeReply`, marca como lida e espera o tempo de leitura de `unreadChars`.
- Ver status dos contatos espera 4 a 45 s. Postar status (`sendStatus`) passa pela fila e pelo limiter e só funciona com `statusEnabled`.

## Comportamento humano ao responder

Sequência recomendada para cada resposta automática (API do Baileys):

1. `sock.readMessages([msg.key])` — marca como lida (tique azul) a mensagem recebida.
2. `sock.presenceSubscribe(jid)` e depois `sock.sendPresenceUpdate('composing', jid)` — "digitando...". Para áudio use `'recording'` ("gravando áudio...").
3. Espera proporcional ao tamanho: algo como 1 s + ~40-60 ms por caractere, com variação aleatória, limitado (ex.: 2 s a 12 s). Para áudio, perto da duração real.
4. `sendMessage(...)`.
5. `sock.sendPresenceUpdate('paused', jid)`; opcionalmente `'unavailable'` depois de um tempo para não ficar "online" eternamente.

Se a API ganhar opções para isso (ex.: `delay`, `presence`, `markRead` no corpo de `/messages/*`), mantenha-as opcionais e com padrão seguro, e documente no `README.md`.

## Ritmo de envio

- Nunca dispare em massa para quem não tem conversa com o número. Esse é o motivo nº 1 de banimento (denúncias).
- Espaçe envios: segundos aleatórios entre mensagens, e uma fila por conexão em vez de `Promise.all`.
- Número novo: "aqueça" por dias, com conversas reais nos dois sentidos, antes de automatizar volume.
- Prefira responder a quem escreveu primeiro; peça para salvarem o contato.
- Evite o mesmo texto idêntico para muitos destinatários; links encurtados e muitos links também pesam.

## Sessão estável

- Uma conexão, um processo (ver `ballys-mapa`). Sessão aberta em dois lugares gera 440 e instabilidade.
- Não fique fazendo logout/QR repetidamente; deixe a sessão salva no Postgres.
- No boot os números religam em fila (`escalonamento()` em `src/connection.js`, `STARTUP_CONNECT_GAP` = 10 s ±30% entre um e o próximo), nunca todos no mesmo segundo do mesmo IP. Não volte para `connect()` em todos de uma vez.
- O aparelho aparece como "macOS" em "Aparelhos conectados" (fixo, igual ao WhatsApp Desktop).
- `SYNC_FULL_HISTORY` vem ligado (o david quer o histórico): gera carga logo após parear.

## Áudio

Para mensagem de voz que parece gravada no celular: OGG/Opus mono, `mimetype: 'audio/ogg; codecs=opus'`, `ptt: true`, presença `recording` antes. MP3 enviado como voz funciona, mas aparece diferente e é menos natural.

## Sinais de problema

| Sinal | Significado | Ação |
| --- | --- | --- |
| desconexão 403 | número bloqueado/banido | parar automações, revisar volume; o Ballys já não reconecta |
| 401 logo após envios em massa | WhatsApp removeu o aparelho | reduzir ritmo antes de parear de novo |
| muitas falhas "não tem WhatsApp" | lista ruim | limpar a lista antes de enviar |
| mensagens "aguardando" do outro lado | problema de chaves/reenvio | manter `STORE_MESSAGES=true` |

"Verificado" (selo) não é algo que o Baileys consiga ativar; ele só vem pela conta comercial oficial do WhatsApp/Meta. Perfil completo (foto, nome, recado, conta Business no celular) ajuda a passar confiança.
