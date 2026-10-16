# Grupo de ofertas

Receita para capturar ofertas de outros grupos de WhatsApp, trocar os links pelos seus links de afiliado (Mercado Livre, Shopee, Amazon) e repostar no seu grupo, com o Ballys e um fluxo do n8n.

```
grupos de ofertas ──► número LEITOR (Ballys) ──webhook──► n8n: troca links, guarda na fila
                                                            │
seu grupo ◄── número POSTADOR (Ballys) ◄──API── n8n: posta no ritmo de uma pessoa
```

## Por que dois números

| Número | Faz | Não faz |
| --- | --- | --- |
| **Leitor** | entra nos grupos de ofertas e só lê | não envia nada |
| **Postador** | posta no seu grupo | não entra em grupos de terceiros |

Se um dos dois for banido, o outro segue. O leitor nunca envia, então quase não tem risco. O postador fala só no seu grupo, onde ele é admin, num ritmo que imita uma pessoa. Dá para usar um número só (mesma conexão nos dois papéis), mas o risco fica todo nele.

## 1. Ajuste o servidor

Nas variáveis do serviço Ballys:

| Variável | Valor | Por quê |
| --- | --- | --- |
| `WEBHOOK_URL` | vazio (ou outro destino que não seja o próprio Ballys) | apontar para o próprio Ballys faz ele receber de volta os próprios eventos |
| `WEBHOOK_TOKEN` | um segredo longo | o n8n confere esse token em cada entrega |
| `PUBLIC_URL` | o endereço público do Ballys | monta o `mediaUrl` do webhook |
| `STORE_MESSAGES` | `true` (padrão) | o repost de foto usa a mensagem gravada |

## 2. Escolha os grupos no painel

1. Conecte o número **leitor** e entre nos grupos de ofertas.
2. Abra a conexão › **Grupos**. Aparecem todos os grupos com nome, ID e participantes. Toque no ID para copiar.
3. Ligue **Acompanhar** nos grupos de onde quer capturar.
4. Ligue **Mandar aos eventos só os grupos acompanhados**. Conversas privadas e os outros grupos continuam gravados, mas não disparam o n8n.

As mensagens dos grupos acompanhados chegam com `"watched": true` no webhook. Pela API: `GET /api/instances/:name/groups`, `PUT`/`DELETE /api/instances/:name/groups/watched/:jid` e `PATCH /api/instances/:name { "onlyWatchedGroups": true }`.

Pegue também o ID do **seu** grupo (na conexão do postador › Grupos). O postador precisa ser admin se o grupo for "só admins postam"; senão o Ballys responde `403` antes de tentar enviar.

## 3. Ligue o n8n

No n8n, crie duas credenciais:

| Credencial | Tipo | Nome do cabeçalho | Valor |
| --- | --- | --- | --- |
| Ballys API | Header Auth | `apikey` | a `API_KEY` do Ballys |
| Ballys Webhook | Header Auth | `x-webhook-token` | o `WEBHOOK_TOKEN` do Ballys |

Abra o fluxo, preencha o nó **CONFIG** (endereço do Ballys, conexões leitora e postadora, ID do seu grupo, tags de afiliado) e ative. Copie a *Production URL* do webhook e cole no Webhook da conexão **leitora** (painel › instância › Eventos › Webhook), só com o evento `MESSAGES_UPSERT`.

## Como a foto é repostada

O fluxo não baixa a imagem. Ele manda ao Ballys o `id` da mensagem original:

```json
POST /api/instances/postador/messages/media
{ "number": "1203...@g.us", "mediaMessageId": "3EB0...", "mediaInstance": "leitor", "caption": "legenda com seu link" }
```

O Ballys lê a mídia da mensagem gravada na conexão `leitor` e envia pela `postador`, com a legenda nova. Se a mensagem original não tinha foto, o fluxo usa a imagem do produto (`url`).

## Cuidados contra banimento

- Ritmo: o fluxo posta de 9 a 45 minutos de intervalo, mais rápido nos horários de pico, com teto diário e pulos aleatórios. Não encurte.
- Sem mensagens privadas para desconhecidos a partir de grupos de terceiros: é o que mais gera denúncia.
- O Ballys já põe "digitando...", espaça os envios da fila e guarda os dados dos grupos em cache, então o WhatsApp não é consultado a cada post.
- Mais em [anti-banimento.md](anti-banimento.md).
