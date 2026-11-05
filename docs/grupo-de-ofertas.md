# Grupo de ofertas

Receita para capturar ofertas de outros grupos de WhatsApp, trocar os links pelos seus links de afiliado (Mercado Livre, Shopee, Amazon) e repostar no seu grupo, com o Ballys e o fluxo AFILIADO do n8n.

```
grupos de ofertas ──► número LEITOR (Ballys) ──► n8n: troca os links ──► Ballys: fila de ofertas
                                                                              │
seu grupo ◄── número POSTADOR (Ballys) ◄── Ballys decide a hora ◄── sonda do n8n (2 min)
```

## Por que dois números

| Número | Faz | Não faz |
| --- | --- | --- |
| **Leitor** | entra nos grupos de ofertas e só lê | não envia nada |
| **Postador** | posta no seu grupo | não entra em grupos de terceiros |

Se um dos dois for banido, o outro segue. O leitor nunca envia, então quase não tem risco. O postador fala só no seu grupo, onde ele é admin, num ritmo que imita uma pessoa. Dá para usar um número só (mesma conexão nos dois papéis), mas o risco fica todo nele.

## Como montar

A plataforma já vem com tudo ligado: o `install.sh` sobe o Ballys, o n8n com o fluxo **AFILIADO** publicado e as credenciais criadas. O passo a passo está em [plataforma.md](plataforma.md). Em resumo:

1. Conecte o **leitor**, abra **Grupos** e ligue **Acompanhar** nos grupos de ofertas. Ligue também **Mandar aos eventos só os grupos acompanhados**.
2. Conecte o **postador** e pegue o ID do **seu** grupo. O postador precisa ser admin se o grupo for "só admins postam".
3. Em **Automação**, escolha o postador, o grupo de destino, o ritmo, as tags e os cookies das contas.

O Ballys repassa sozinho ao n8n cada mensagem com link dos grupos acompanhados (para `N8N_WEBHOOK_URL/afiliado-captura`, com o cabeçalho `x-webhook-token`). Não precisa configurar webhook em nenhuma conexão.

## Quem decide a hora de postar

O Ballys. A cada 2 minutos o fluxo pergunta `POST /api/afiliados/tick` e recebe `{ "postar": false, "motivo": "intervalo" }` ou `{ "postar": true, "oferta": {...}, "esperarSegundos": 74 }`. A oferta já sai reservada (status `postando`), então duas sondas seguidas nunca postam a mesma. O fluxo espera os segundos sorteados e chama `POST /api/afiliados/ofertas/:id/postar`.

| Ritmo | Por dia | Intervalo normal | Nos picos (11:30–14:00 e 20:00–21:30) |
| --- | --- | --- | --- |
| Cauteloso | 40 | 25 a 45 min | 9 a 15 min |
| Normal | 60 | 13 a 27 min | 6 a 11 min |
| Personalizado | você escolhe | você escolhe | você escolhe |

Além disso, 10% das vezes a vez é pulada mesmo estando na hora, e só saem ofertas capturadas nas últimas 12 horas (ajustável).

## Como a foto é repostada

O fluxo não baixa a imagem. A oferta guarda o `id` da mensagem original e a conexão leitora; na hora de postar, o Ballys lê a mídia da mensagem gravada e envia pelo postador, com a legenda nova. Se a mensagem original não tinha foto, usa a imagem do produto que o fluxo encontrou. Sem nenhuma imagem, a oferta fica como `sem_imagem` e só sai pelo botão **Postar agora** do painel (como texto).

## Cuidados contra banimento

- Ritmo: comece no cauteloso. Subir para o normal só depois de semanas sem problema no postador.
- Sem mensagens privadas para desconhecidos a partir de grupos de terceiros: é o que mais gera denúncia.
- O Ballys já põe "digitando...", espaça os envios da fila e guarda os dados dos grupos em cache, então o WhatsApp não é consultado a cada post.
- Mais em [anti-banimento.md](anti-banimento.md).
