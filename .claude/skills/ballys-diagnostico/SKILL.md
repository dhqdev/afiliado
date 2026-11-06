---
name: ballys-diagnostico
description: Guia de sintomas e causas do Ballys (número caiu, deslogou, QR não aparece, 409 ao enviar, webhook não chega, container não sobe, mensagens "aguardando"). Use quando algo não funciona em produção ou localmente e é preciso descobrir o porquê.
---

# Diagnóstico: sintoma → causa → o que fazer

Primeiro olhe os dados que já existem:

```bash
curl -s $URL/health                                  # banco ok? quantas conexões abertas?
curl -s -H "apikey: $API_KEY" $URL/api/instances     # status e lastError de cada conexão
docker service logs -f baileys_baileys               # logs (pino, JSON)
```

`lastError` traz o motivo da última queda no formato `conexão fechada: <motivo> (<código>)`. Para ver o Baileys em detalhe, suba com `BAILEYS_LOG_LEVEL=debug` (bem verboso).

## Conexão

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| status `logged_out` sozinho | aparelho removido no celular, ou o WhatsApp deslogou (401) | parear de novo; se aconteceu após envios em massa, ver `ballys-anti-ban` |
| `close` com `(403)` | número bloqueado/banido | não reconectar; resolver no app do WhatsApp |
| `close` com `(440)` / `connectionReplaced` | mesma sessão aberta em outro processo (2 réplicas, container antigo ainda vivo, dev local usando o banco de produção) | garantir 1 réplica e `stop-first`; derrubar o processo extra; depois Reiniciar |
| alterna `connecting` ↔ `open` | rede instável ou versão do WA Web rejeitada | ver logs; conferir saída para a internet; `fetchLatestBaileysVersion` falhando aparece como `warn` |
| `QR code expirou sem leitura` | passou de `QR_MAX_ATTEMPTS` | clicar Conectar de novo e ler mais rápido, ou usar código de pareamento |
| código de pareamento não chega | número sem DDI/DDD ou com máscara errada | só dígitos, ex. `5511999990000` |
| depois de restart, conexão não volta | `auth_state` sem `creds.me` (nunca terminou de parear) ou banco novo/vazio | conferir volume `baileys_pgdata`; parear de novo |

## Envio

| Sintoma | Causa | O que fazer |
| --- | --- | --- |
| HTTP 409 `não está conectada` | conexão não está `open` | tentar de novo depois; ver status |
| HTTP 404 `não tem WhatsApp` | `onWhatsApp` não achou o número | conferir DDI; o 9º dígito é corrigido sozinho |
| HTTP 401 `API key inválida` | cabeçalho errado | `apikey: <chave>` ou `Authorization: Bearer <chave>` |
| destinatário vê "Aguardando mensagem" | falha de chaves; reenvio sem histórico | manter `STORE_MESSAGES=true`; costuma resolver sozinho |
| mídia por `url` falha | URL não acessível de dentro do container | testar com `wget` no container ou mandar `base64` |

## Webhook

| Sintoma | Causa | O que fazer |
| --- | --- | --- |
| nada chega | evento fora de `WEBHOOK_EVENTS`/`webhook_events`, URL errada, ou o destino fora do ar | procurar `falha ao entregar webhook` nos logs; testar a URL com curl de dentro do container |
| chega duas vezes | global e da conexão com URLs diferentes apontando pro mesmo fluxo | usar só um |
| destino recusa | `x-webhook-token` não confere | alinhar `WEBHOOK_TOKEN` |

## Container

| Sintoma | Causa | O que fazer |
| --- | --- | --- |
| sai na hora com `API_KEY fraca` | valor de exemplo (`TROQUE...`) ou < 16 caracteres | `openssl rand -hex 32` |
| `aguardando o Postgres...` em loop | banco não subiu ou senha diferente nos dois serviços | `docker stack ps baileys`; mesma `POSTGRES_PASSWORD` nos dois |
| erro de autenticação no Postgres depois de trocar senha | senha fica gravada no volume na primeira subida | voltar a senha antiga ou alterar com `ALTER USER` |
| imagem não baixa | pacote GHCR privado | deixar público ou `docker login ghcr.io` (ver `README.md`) |
| painel abre sem certificado | DNS/Cloudflare proxy ligado antes do Let's Encrypt | DNS only até sair o certificado |
