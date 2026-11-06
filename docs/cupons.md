# Alerta de cupons (aba Cupons)

A mensagem "NOVOS CUPONS NO ML" dos grupos grandes: cartão do link com imagem grande, categorias em negrito,
cada cupom com 🎟️🎟️ CÓDIGO e a regra embaixo, e no fim "👉 Ative aqui e pesquise pelo produto desejado: <seu link>".

## Como usar

1. Escolha o número no topo e abra **Cupons** (no celular: Mais › Cupons).
2. Monte a lista: categoria (em branco = a mesma de cima), código e regra. Ou toque em **Colar alerta de outro grupo**
   e cole a mensagem inteira: o painel separa título, categorias, códigos e regras.
3. **Link do fim**: a página de cupons (padrão `https://www.mercadolivre.com.br/cupons`). Com "Trocar pelo meu link"
   ligado, vira o seu link de afiliado pela conta de Automação › Contas de afiliado (Mercado Livre: cookie e tag).
4. **Imagem do cartão**: a da página do link, uma sua, ou a amarela "Alerta de cupom" do painel.
5. **Gerar meu link** confere a conversão; **Postar no grupo agora** posta no grupo de destino do número (ou no grupo
   escolhido na aba).

## Automático (opcional, começa desligado)

- **Pegar a lista sozinho**: quando um alerta com 2 ou mais cupons aparece num grupo acompanhado, a lista é trocada
  por ele (o seu link continua o seu). Mesmo desligado, o último alerta visto aparece na aba com "Usar esta lista".
- **Postar sozinho quando a lista mudar**: posta de 1 a 4 minutos depois, no máximo uma vez a cada N horas,
  e não posta com o envio do número pausado.

Guardado em `aff_settings` com a chave `cupons:<número>`. Rotas: `GET/PUT /api/afiliados/cupons/:numero`,
`PUT /cupons/:numero/imagem`, `POST /cupons/ler`, `POST /cupons/:numero/previa`, `POST /cupons/:numero/postar`.
