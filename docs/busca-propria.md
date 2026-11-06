# Busca própria (opcional)

Além de copiar ofertas dos grupos acompanhados, o painel pode **procurar ofertas sozinho** no Mercado Livre,
na Shopee e na Amazon. É uma parte separada: começa desligada, tem configuração e relógio próprios e só
coloca ofertas na fila do número. A captura dos grupos, o fluxo e quem posta (painel ou n8n) não mudam.

```
a cada X minutos ──► busca nas lojas ──► filtros ──► seu link ──► texto (IA ou modelo) ──► fila do número
                                                                                          └─► o ritmo do número posta
```

## Onde fica

- **Automação › Busca própria** (de cada número): liga, escolhe lojas, palavras, filtros e frequência.
- **Automação › Textos por IA** (vale para todos): chave e modelo do OpenRouter.

## Como cada loja é buscada

| Loja | Como busca | Como vira o seu link |
|---|---|---|
| Shopee | API oficial de afiliados (`productOfferV2`), os mais vendidos da palavra | o `offerLink` já vem com o seu App ID |
| Mercado Livre | página de busca `lista.mercadolivre.com.br/<palavra>` (sem palavra: `/ofertas`) | o mesmo gerador da captura (cookie + etiqueta) |
| Amazon | página de busca `amazon.com.br/s?k=<palavra>` (precisa de palavra) | `/dp/ASIN?tag=` + SiteStripe para encurtar |

Mercado Livre e Amazon são lidos da página, então podem bloquear de vez em quando (a Amazon às vezes pede
captcha). O erro aparece no resultado da busca e a próxima rodada tenta de novo; as outras lojas seguem.

## Regras de cada rodada

1. Usa a próxima palavra da lista (uma por linha, em rodízio).
2. Filtra: desconto mínimo, preço mínimo e máximo, palavras ignoradas. Ordena pelo maior desconto.
3. Pula produto que já passou por este número nos últimos N dias (pela busca ou pelos grupos).
4. Gera o link e o texto das primeiras "Ofertas novas por busca" e grava na fila (`origem = busca`).
5. Não roda fora do horário do número (se marcado) nem quando a fila já tem "Parar quando a fila tiver" ofertas.

## Textos por IA (OpenRouter)

O OpenRouter (openrouter.ai) é uma conta só com acesso a vários modelos (GPT, Gemini, Claude, Llama…), paga por uso.

1. Crie a conta e coloque crédito em **Credits**.
2. Crie uma chave em **openrouter.ai/keys** (dá para pôr limite de gasto) e cole em **Textos por IA**.
3. Escolha o modelo (padrão `openai/gpt-4o-mini`, barato e bom em português) e use **Testar a chave**.

A IA recebe só os fatos do produto (nome, loja, preço, preço antigo, desconto, nota) e as instruções de
"Jeito de escrever". O painel tira qualquer link que ela escreva e coloca o seu link no fim. Se a IA falhar
ou ficar sem crédito, a oferta sai com um texto fixo e não se perde.

## API

- `GET/PUT/DELETE /api/afiliados/busca/:numero` — configuração e última rodada
- `POST /api/afiliados/busca/:numero/testar` — busca e monta a primeira oferta sem gravar
- `POST /api/afiliados/busca/:numero/rodar` — uma rodada de verdade
- `GET /api/afiliados/ia`, `POST /api/afiliados/ia/testar` — estado da chave e legenda de exemplo
