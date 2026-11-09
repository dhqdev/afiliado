# Grupo de ofertas

Receita para capturar ofertas de outros grupos de WhatsApp, trocar os links pelos seus links de afiliado (Mercado Livre, Shopee, Amazon) e repostar no seu grupo, com o fluxo de cada número no painel.

```
grupos de ofertas ──► número LEITOR ──► fluxo do número: troca os links ──► fila de ofertas
                                                                                  │
seu grupo ◄── número POSTADOR ◄── ritmo do número (confere a cada minuto) ◄───────┘
```

## Por que dois números

| Número | Faz | Não faz |
| --- | --- | --- |
| **Leitor** | entra nos grupos de ofertas e só lê | não envia nada |
| **Postador** | posta no seu grupo | não entra em grupos de terceiros |

Se um dos dois for banido, o outro segue. O leitor nunca envia, então quase não tem risco. O postador fala só no seu grupo, onde ele é admin, num ritmo que imita uma pessoa. Dá para usar um número só (mesma conexão nos dois papéis), mas o risco fica todo nele.

## Como montar

A plataforma já vem com tudo ligado: o `install.sh` sobe o painel e o banco, e cada número que posta ganha o fluxo pronto. O passo a passo está em [plataforma.md](plataforma.md). Em resumo:

1. Conecte o **leitor**, abra **Grupos** e ligue **Acompanhar** nos grupos de ofertas. Ligue também **Mandar aos eventos só os grupos acompanhados**.
2. Conecte o **postador** e pegue o ID do **seu** grupo. O postador precisa ser admin se o grupo for "só admins postam".
3. Em **Automação**, escolha o postador, o grupo de destino, o ritmo, as tags e os cookies das contas. Em **Fluxo** dá para ver e ajustar cada passo.

Cada mensagem com link dos grupos acompanhados entra sozinha no fluxo do número que posta. Não precisa configurar webhook em nenhuma conexão.

## Quem decide a hora de postar

O painel. A cada minuto o gatilho de ritmo do fluxo confere se é hora de postar. Quando é, a próxima oferta da fila sai reservada (status `postando`), então duas rodadas seguidas nunca postam a mesma, e o número posta no grupo de destino.

| Ritmo | Por dia | Intervalo normal | Nos picos (11:30–14:00 e 20:00–21:30) |
| --- | --- | --- | --- |
| Cauteloso | 40 | 25 a 45 min | 9 a 15 min |
| Normal | 60 | 13 a 27 min | 6 a 11 min |
| Personalizado | você escolhe | você escolhe | você escolhe |

Além disso, 10% das vezes a vez é pulada mesmo estando na hora, e só saem ofertas capturadas nas últimas 12 horas (ajustável).

## Como a foto é repostada

O fluxo não baixa a imagem. A oferta guarda o `id` da mensagem original e a conexão leitora; na hora de postar, o Ballys lê a mídia da mensagem gravada e envia pelo postador, com a legenda nova. Se a mensagem original não tinha foto, usa a imagem do produto que o fluxo encontrou. Sem nenhuma imagem, a oferta fica como `sem_imagem` e só sai pelo botão **Postar agora** do painel (como texto).

## Cuidados contra banimento

- Ritmo: comece no cauteloso. Subir para o normal só depois de semanas sem problema no postador, e para o acelerado (100/dia) só com o número já rodando bem no normal.
- Foto do post: "da loja" (padrão) usa a foto do produto no Mercado Livre, na Shopee ou na Amazon. A foto que vem na mensagem capturada costuma ter o @ do grupo de onde a oferta saiu.
- Fila: zera sozinha todo dia, à meia-noite, em todos os números (o que foi capturado ontem e não saiu não sai hoje). Em Ofertas › Na fila, "Apagar tudo da fila" apaga na hora. "Apagar o histórico" é o prazo das ofertas já enviadas ou com erro (padrão: todo dia).
- Sem mensagens privadas para desconhecidos a partir de grupos de terceiros: é o que mais gera denúncia.
- O Ballys já põe "digitando...", espaça os envios da fila e guarda os dados dos grupos em cache, então o WhatsApp não é consultado a cada post.
- Mais em [anti-banimento.md](anti-banimento.md).
