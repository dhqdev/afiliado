# White label: vender a plataforma com a sua marca

A plataforma tem dois jeitos de virar negócio, e dá para usar os dois juntos:

1. **Vender acesso (assinatura)**: você instala uma vez, com a sua marca, e vende contas. Cada cliente cria a conta pela página de cadastro, paga pelo Asaas e ganha 30 dias. Ele conecta os números de WhatsApp dele, as contas de afiliado dele (Shopee, Amazon, Mercado Livre) e só enxerga o que é dele.
2. **Vender a instalação**: o comprador sobe a plataforma na VPS dele, com a marca dele, e pode, por sua vez, vender acesso para os clientes dele (o item 1, na instalação dele).

```
comprador ──► /assinar.html ──► conta criada ──► cobrança no Asaas ──► paga (Pix, boleto ou cartão)
Asaas ──► POST /api/asaas/webhook ──► painel confere na API do Asaas ──► +30 dias de acesso
```

## 1. Instalar numa VPS

Precisa de uma VPS com Docker e de um domínio. Para começar, 2 vCPU e 4 GB de RAM; cada número conectado usa memória, então acompanhe o uso conforme os clientes entram.

1. No DNS do domínio, crie um registro **A** `painel.suamarca.com.br` apontando para o IP da VPS.
2. Escolha um caminho:
   - **Portainer (Swarm + Traefik)**: Stacks › Add stack, cole `deploy/white-label-stack.yml` e preencha as variáveis da tabela abaixo em *Environment variables*.
   - **VPS limpa**: `git clone https://github.com/dhqdev/afiliado /opt/afiliado && cd /opt/afiliado/deploy && sudo ./install.sh`. Ele pergunta o domínio e o nome da marca, gera as chaves, sobe o Traefik se não houver um e mostra a senha de dono no fim.
3. Abra `https://painel.suamarca.com.br` e entre com `PANEL_USER` e `PANEL_PASSWORD`.
4. Vá em **Clientes › Marca e venda** e preencha a marca, o plano e o Asaas (seção 3).

### Variáveis da stack

| Variável | O que é | Exemplo |
|---|---|---|
| `DOMAIN` | Domínio do painel, sem https | `painel.suamarca.com.br` |
| `API_KEY` | Chave mestra da API. Gere com `openssl rand -hex 32`. Quem tem ela controla tudo: nunca mande para cliente | `9f2c…` (64 letras) |
| `PANEL_USER` | Seu login de dono | `admin` |
| `PANEL_PASSWORD` | Sua senha de dono | uma senha forte |
| `POSTGRES_PASSWORD` | Senha do banco (só a stack usa) | `openssl rand -hex 24` |
| `MARCA_NOME` | Nome que aparece no painel, no título e na página de venda | `Achadinhos Pro` |
| `MARCA_COR` | Cor dos botões e destaques, em `#RRGGBB` | `#0a7cff` |
| `MARCA_LOGO_URL` | Endereço https de uma imagem quadrada (PNG ou SVG). Vazio = o Bolinho | `https://suamarca.com.br/logo.png` |
| `MARCA_SUPORTE` | WhatsApp do suporte, com DDI e DDD, só números | `5511999990000` |
| `VENDAS_ATIVAS` | `true` abre a página de cadastro | `true` |
| `PLANO_NOME` | Nome do plano na página e na cobrança | `Plano mensal` |
| `PLANO_VALOR` | Preço por período, com ponto | `97.00` |
| `PLANO_DIAS` | Dias liberados por pagamento | `30` |
| `PLANO_LIMITE_NUMEROS` | Números de WhatsApp por cliente | `2` |
| `PLANO_DIAS_TESTE` | Dias grátis no cadastro (0 = só depois de pagar) | `3` |
| `ASAAS_AMBIENTE` | `sandbox` para testar, `producao` para cobrar de verdade | `sandbox` |
| `ASAAS_API_KEY` | Chave da API do Asaas (começa com `$aact_`) | `$aact_…` |
| `ASAAS_WEBHOOK_TOKEN` | Senha que o Asaas manda em cada aviso. Gere com `openssl rand -hex 24` | `3b1e…` |
| `TRAEFIK_NETWORK` / `TRAEFIK_ENTRYPOINT` / `TRAEFIK_CERTRESOLVER` | Só se o seu Traefik for diferente do padrão do Portainer | `network_public` / `websecure` / `letsencryptresolver` |

As variáveis de marca, plano e Asaas são **só o ponto de partida**. Depois que você clica em Salvar em *Marca e venda*, vale o que está no painel (fica no banco), e mudar a stack não muda mais nada. Assim dá para ajustar preço e marca sem reiniciar.

## 2. Marca e venda (no painel)

Em **Clientes › Marca e venda**, cada campo:

**Marca**
- **Nome do painel**: o nome da sua marca. Aparece no topo, no título da aba do navegador, no login e na página de cadastro.
- **Cor principal**: botões, item ativo do menu e destaques. Escolha uma cor escura o bastante para o texto branco ficar legível.
- **Logo**: endereço https de uma imagem. Ela precisa estar hospedada em algum lugar (seu site, um bucket, o próprio GitHub). Aparece no login, na página de cadastro e ao lado do nome.
- **WhatsApp do suporte**: vira o botão "Falar com o suporte" na tela de Assinatura do cliente.

**Plano**
- **Vendas abertas**: ligado, a página `https://seudominio/assinar.html` aceita cadastros. Desligado, ela mostra "vendas fechadas" e só você cria clientes (em Clientes › Novo cliente). As vendas só abrem de verdade com a chave do Asaas preenchida.
- **Nome do plano**: aparece na página e na descrição da cobrança no Asaas.
- **Valor (R$)**: quanto o cliente paga por período. A taxa do Asaas sai desse valor (veja as taxas de Pix, boleto e cartão na sua conta do Asaas).
- **Dias de acesso por pagamento**: normalmente 30. Cada pagamento confirmado soma esses dias. Se ele paga antes de vencer, soma a partir do fim do período atual: ninguém perde dias.
- **Números de WhatsApp por cliente**: o limite padrão. Para um cliente específico, mude em Clientes › Abrir › Limite de números.
- **Dias grátis no cadastro**: 0 libera só depois do primeiro pagamento. Com 3, a conta já nasce com 3 dias e a cobrança fica esperando.
- **Forma de pagamento**: "O comprador escolhe" mostra Pix, boleto e cartão na página do Asaas. Pix e cartão confirmam em segundos; boleto leva até 3 dias úteis.

**Asaas**
- **Ambiente**: comece em *Sandbox* (dinheiro de mentira, conta separada em sandbox.asaas.com). Quando o teste passar, troque para *Produção* e cole a chave de produção. A chave de um ambiente não funciona no outro.
- **Chave da API**: no Asaas, *Integrações › Chaves de API › Gerar chave de API*. Copie na hora (o Asaas só mostra uma vez). Fica guardada só no seu servidor e nunca aparece de novo no painel. Use **Testar a chave** para conferir.
- **URL do webhook** e **Token de autenticação**: os dois que você cola no Asaas (passo a passo abaixo). Para a URL sair completa, a stack precisa ter `PUBLIC_URL` (a stack de white label já define a partir de `DOMAIN`).

### Ligar o webhook no Asaas

1. No Asaas: *Integrações › Webhooks › Adicionar webhook* (no sandbox e de novo em produção, são separados).
2. **Nome**: o que quiser, ex.: "Painel".
3. **URL**: a *URL do webhook* do painel, ex.: `https://painel.suamarca.com.br/api/asaas/webhook`.
4. **E-mail**: o seu, para o Asaas avisar se o webhook parar.
5. **Versão da API**: v3. **Token de autenticação**: o *Token* do painel. **Tipo de envio**: Sequencial. **Fila de sincronização**: ativada.
6. **Eventos**: marque *Cobrança confirmada* (`PAYMENT_CONFIRMED`), *Cobrança recebida* (`PAYMENT_RECEIVED`), *Cobrança vencida* (`PAYMENT_OVERDUE`), *Cobrança removida* (`PAYMENT_DELETED`) e *Cobrança estornada* (`PAYMENT_REFUNDED`). Os outros podem ficar de fora.
7. Salve.

O painel só aceita aviso com o token certo e, antes de liberar, consulta o pagamento direto na API do Asaas. Um aviso falso não libera nada, e o mesmo pagamento nunca soma dias duas vezes. Estorno tira os dias de volta.

### Testar antes de cobrar de verdade

1. Ambiente *Sandbox*, chave do sandbox, webhook criado no sandbox.
2. Ligue *Vendas abertas* e abra `https://seudominio/assinar.html` numa janela anônima.
3. Cadastre com um CPF válido de teste (ex.: `529.982.247-25`). Vai abrir a cobrança do Asaas.
4. No sandbox, pague com Pix (o próprio Asaas tem o botão de simular o pagamento) ou marque a cobrança como recebida.
5. Em segundos o cliente aparece "Em dia" em Clientes, com 30 dias.
6. Deu certo: troque para *Produção*, cole a chave de produção e crie o webhook de produção.

## 3. Clientes

Em **Clientes** você vê cada conta, a situação (Em dia, Vencido, Aguardando pagamento, Bloqueado), os números e o total pago. Em *Abrir*:

- **+30 dias**: libera na mão (cortesia, acerto).
- **Lançar pagamento**: recebeu por fora (Pix direto, dinheiro)? Lança o valor e os dias, e entra no histórico.
- **Gerar link de pagamento**: cria a cobrança no Asaas e copia o link para você mandar ao cliente.
- **Entrar como ele**: abre o painel como se fosse o cliente, para dar suporte. Você sai da sua conta neste aparelho e entra de novo depois.
- **Limite de números**, **Nova senha**, **Anotações**, **Bloquear** e **Excluir** (excluir desloga e apaga os números dele).

## 4. O que o cliente vê

O cliente entra com o **e-mail e a senha** dele na mesma tela de login. Ele tem Início, Ofertas, Números, Automação, Fluxo e Assinatura, sempre só com os números dele. As contas de afiliado (tags, chaves da Shopee, cookies) são dele: os links das ofertas dele saem com a comissão dele.

O que fica só com você: Clientes, Marca e venda, Bots, n8n, webhook, WebSocket, proxy, o botão Atualizar e a API key. O fluxo do cliente roda sempre dentro do painel (o n8n é só seu), e o nó "Chamar um endereço" não funciona para ele.

**Venceu**: o painel dele abre direto em Assinatura com o botão de pagar. Os números continuam conectados (ninguém precisa ler QR de novo), mas nada é capturado nem postado até o pagamento ser confirmado. Pagou, volta sozinho.

## 5. Vender a instalação para outras pessoas

Para quem compra a plataforma e roda na VPS dele:

1. **Imagem**: deixe o pacote `ghcr.io/dhqdev/afiliado` **privado** no GitHub e, para cada comprador, gere um token *classic* com só `read:packages` (GitHub › Settings › Developer settings › Personal access tokens). Ele entra na VPS com `docker login ghcr.io -u dhqdev -p <token>` (no Portainer: Registries › Add registry › GitHub). Se ele parar de pagar, você apaga o token e ele não recebe mais atualizações. Com o pacote público, qualquer pessoa instala de graça.
2. **Entregue**: o arquivo `deploy/white-label-stack.yml`, este guia e o token. Ele preenche as variáveis com a marca dele.
3. **Atualizações**: cada push na `main` publica uma imagem nova. Na VPS dele, o botão **Atualizar** do painel (com o webhook do Portainer em Ajustes) ou `./install.sh atualizar` puxa a versão nova.

## 6. Cuidados

- Uma instalação = um banco. Clientes de compradores diferentes nunca se misturam.
- Cada número continua sendo uma conexão do WhatsApp Web: o limite por cliente evita que um cliente sozinho pese no servidor.
- Faça backup do volume do Postgres (`painel_pgdata` ou `afiliado_pgdata`): ali estão as sessões do WhatsApp, os clientes e os pagamentos.
- Troque `API_KEY` e `PANEL_PASSWORD` se vazarem. Trocar a `API_KEY` desconecta todo mundo do painel (clientes entram de novo com a mesma senha).
