# Pontos críticos

Revisão do Ballys em 15/10/2026: o que podia dar problema em produção, o que já foi resolvido e o que ainda vale fazer, do mais importante para o menos.

## Resolvidos

| # | Problema | O que mudou |
| --- | --- | --- |
| 1 | **Webhook difícil de usar em automações.** No Baileys 7 o WhatsApp troca o número por um LID (`…@lid`) em muitas conversas; para responder ou achar o cliente no CRM era preciso cavar `message.key` e saber quando usar `remoteJidAlt` | `messages.upsert` agora traz campos prontos: `replyTo` (para onde responder), `phone`, `pushName`, `text`, `fromMe`, `isGroup`, `hasMedia`, `mediaType`, `quotedId`, `timestamp`. Os campos antigos continuam lá |
| 2 | **Mídia recebida inacessível.** O webhook avisava que chegou um áudio ou uma foto, mas não havia como baixar o arquivo (vem criptografado do WhatsApp) | Rota `GET /api/instances/:name/messages/:id/media` (arquivo ou `?format=base64`) e `data.mediaUrl` no webhook. Abre caminho para transcrever áudio, ler imagem com IA e anexar no Chatwoot |
| 3 | **Webhook sem prova de origem.** Só o token em texto no cabeçalho | Assinatura `x-ballys-signature: sha256=<HMAC do corpo>` com o `WEBHOOK_TOKEN`, mais `x-ballys-event` e `user-agent: Ballys-Webhook` |
| 4 | **Banco crescendo sem fim.** Toda mensagem (com o payload completo) fica para sempre; com `SYNC_FULL_HISTORY` isso explode | `MESSAGES_RETENTION_DAYS`: apaga mensagens mais antigas que N dias, no boot e a cada 6 h. Padrão `30`. O histórico que chega ao parear e a lista de conversas não são gravados |
| 5a | **Uma chave para tudo** (antigo item 8, versão 2) | Cada instância tem um **token** próprio: só enxerga e configura aquela instância e não cria outras. A `API_KEY` global continua sendo a chave de administração |
| 5b | **Número bloqueado ficava parado (ou era religado sem parar)** | Bloqueio do WhatsApp (403) espera 3 h (dobra a cada bloqueio seguido, até 24 h), tenta conectar de novo sozinho e volta para o rodízio como reserva; a espera fica no banco. Os bots que respondiam no privado saíram do painel e da API (as tabelas antigas ficam no banco, sem uso) |
| 5 | **Integração sem exemplo.** Ninguém sabia por onde começar | o guia [integracoes.md](integracoes.md) (webhook, IA, Make/Zapier, CRMs e código próprio) |

## Ainda em aberto

| # | Risco | Impacto | Sugestão |
| --- | --- | --- | --- |
| 6 | **Webhook sem fila persistente.** 3 tentativas em ~3 s; se o destino estiver reiniciando, o evento se perde | mensagem de cliente sem resposta | tabela `webhook_outbox` com reentrega por até algumas horas e botão "reenviar" no painel. Enquanto isso, quem precisa de garantia consulta `GET /messages` |
| 7 | **Envio síncrono.** A API só responde depois de enviar (digitando + fila + ritmo). Com a fila cheia, passa do timeout de quem chamou, que pode reenviar e duplicar | mensagens em dobro em disparos maiores | opção `"async": true` que responde `202` com um id e avisa o resultado por webhook (`send.done`/`send.failed`). Hoje: timeout de 120 s no cliente e no máximo um envio por vez por conexão |
| 8 | **Token de instância sem escopo de ação.** O token já é por instância (versão 2), mas permite tudo nela: enviar, mudar webhook, mudar o proxy | um token vazado reconfigura aquele número | escopos (só enviar) e mais de um token por instância. Hoje: "Gerar novo token" no Dashboard revoga o anterior na hora |
| 9 | **Contadores anti-ban em memória.** O limite de contatos novos por dia e o ritmo zeram quando o container reinicia | um restart no meio do dia libera mais 30 contatos novos | gravar os contadores no Postgres |
| 10 | **Um processo para todos os números.** Uma falha derruba todas as conexões ao mesmo tempo (elas voltam sozinhas em segundos) | indisponibilidade curta | para muitos números, distribuir conexões entre réplicas (cada réplica com o seu conjunto), nunca a mesma conexão em duas |
| 11 | **Baileys não é oficial e está em RC.** O WhatsApp muda o protocolo e o Baileys corrige em versões novas | número que não conecta depois de uma mudança do WhatsApp | acompanhar os releases do Baileys e testar a atualização com um número de teste antes de ir para a `main` |
| 12 | **Backup manual.** Tudo (sessões e mensagens) está num volume só | perder o volume = ler o QR de todos os números de novo | `pg_dump` diário agendado (cron na VM ou serviço na stack) mandando para outro lugar |
| 13 | **Login do painel sem limite de tentativas** | baixo com uma chave de 64 caracteres, mas aparece em varredura | middleware `ratelimit` do Traefik na rota do Ballys |
| 14 | **Webhook e proxy aceitam qualquer URL** | quem tem a `API_KEY` ou um token consegue fazer o servidor chamar endereços internos da rede da stack | restringir destinos privados quando houver tokens de terceiros; por enquanto, só entregue tokens a quem você confia |
| 15 | **Filas de envio e rodízio em memória por processo** | com duas réplicas, a mesma oferta poderia sair duas vezes | manter `replicas: 1` (a stack e o CI já garantem) |
| 16 | **Faltam transportes da Evolution** (SQS, NATS, Kafka, Pusher) e os bots da Evolution (saíram daqui) | quem depende deles não migra 1:1 | webhook, WebSocket e RabbitMQ cobrem a maioria; adicionar sob demanda |

## Fora do código, mas decide se o número sobrevive

- **Mensagens para quem não conhece o número** são o principal motivo de banimento, mais do que qualquer detalhe técnico. Ver [anti-banimento.md](anti-banimento.md).
- **Número novo precisa aquecer:** semanas de conversa normal antes de automatizar.
