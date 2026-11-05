---
name: ballys-painel
description: Painel web do Ballys em public/ (HTML + JS puro, sem build), no desenho do manager da Evolution: lista de instâncias com token, página da instância com abas Dashboard, Configurações, Eventos, Integrações e WhatsApp (Status, Grupos), PWA. Use ao alterar a interface, adicionar uma aba ou campo, ou mexer no PWA.
---

# Painel web

Arquivos em `public/`, servidos por `express.static` em `src/index.js`. **Não há build**: nada de bundler, framework ou npm no front. Tudo que está em `public/` vai para a imagem.

## Estrutura

- `index.html`: topo com `nav#tabs` (Instâncias, Guia, Ajustes; no celular vira barra inferior), `#login`, `#view` (onde as telas são desenhadas), `<dialog id="modal">` (no celular, folha que sobe de baixo) e `#toast`. Um script inline aplica tema/cor/densidade antes de pintar.
- `app.js`: roteador por `location.hash`:
  - `#/` lista de instâncias (busca, filtro de status, cards com token mascarado + olho + copiar, avatar, contatos, status, Conectar, Excluir);
  - `#/i/<nome>/<aba>[/<sub>]` página da instância; `TABS` define o menu lateral (grupos Configurações, Eventos, Integrações, WhatsApp) e `TAB_RENDER` liga cada aba à função que a desenha (`tabDashboard`, `tabComportamento`, `tabProxy`, `tabEvents(kind)`, `tabBots(type)`, `tabChatwoot`, `tabStatus`, `tabGroups`). `sub` é o id do bot (`novo` para criar). **Não há aba Chat**: a lista de conversas não é gravada (tabela `chats` removida na migração 6) e o histórico do pareamento não vai para `messages`;
  - `#/guia` e `#/ajustes`.
- `api(path, opts)` chama `/api` com o cabeçalho `apikey` e volta ao login em 401. A chave (API key global **ou token de uma instância**) fica em `localStorage` (`ballys.apikey`); preferências em `ballys.prefs`.
- `GET /api/info` é carregado no login e guarda os catálogos que montam as telas: `events` (nome → explicação), `defaultEvents`, `bots` (`types` com `fields`, `options`, `defaults`, `triggerTypes`, `triggerOperators`), `chatwootFields`, `proxyProtocols`, `rabbitmq`, `websocket`, `auth` (`global`/`instance`). **Campo novo de bot ou do Chatwoot entra no catálogo do backend** (`src/chatbots/engine.js`, `src/chatwoot.js`) e aparece sozinho no painel, com a ajuda (`help`) embaixo.
- Formulários: `fieldHtml(f, valor)` (tipos `text`, `number`, `textarea`, `list`, `select`, `toggle`, `secret`, `creds`), `readFields(form, fields)`, `toggleRow()` (chave liga/desliga com explicação), `onSubmit(form, fn)` (desabilita o botão e mostra erro em toast). Segredos voltam vazios da API com `hasSecret`/`hasToken`/`hasPassword`; campo vazio ao salvar = manter.
- Atualização periódica (`tick`, intervalo em Ajustes): só mexe em status (lista, cabeçalho lateral, Dashboard). **Nunca redesenhe um formulário no tick**: apagaria o que a pessoa está digitando. `paneTimer` é da aba aberta (QR) e é limpo a cada troca de rota.
- **Momo** (mascote, um mochi com brotinho): `momo(humor, tamanho)` e `momoBox(humor, html)`; humores `oi`, `feliz`, `pensando`, `alerta`, `dormindo`. SVG inline com cores `--momo-body`/`--momo-line` (definidas no `:root` de `style.css`, claro e escuro) e o broto em `--accent`; animações em `.momo-body`, `.momo-eyes`, `.momo-sprout`. `momoSays()` escolhe o aviso da lista. Fala em primeira pessoa, curta, dizendo o que fazer. O ícone do app (`public/icons/`) é o Momo no quadrado da cor de destaque; PNGs gerados do `icon.svg` com Playwright.
- Aba **Comportamento** (`tabComportamento`): configurações + card **Ritmo humano** (`pace` rápido/natural/calmo vindo de `info.paces`, estimativa em `paceEstimate`, `typingPauses` e os campos de `info.timingFields`, em segundos quando a chave termina em `Ms`). Salva `{ ...settings, pace, timing }`.
- Aba **WhatsApp › Status** (`tabStatus`): desligada mostra o Momo dormindo e o botão que liga `statusEnabled`; ligada, formulário (tipo, texto/cor/fonte ou URL/legenda, quem vê) ao lado da prévia `.phone`, e o histórico de `GET /status`.
- Aba **WhatsApp › Grupos** (`tabGroups`): interruptor `onlyWatchedGroups` (PATCH na instância), busca, ID com botão de copiar (`data-copy`) e interruptor Acompanhar (`data-watch`, PUT/DELETE em `/groups/watched/:jid`). Desconectada, mostra só os acompanhados.
- Ícones de linha em `ICON` + `icon(nome)`; nada de emoji na interface.

## Regras

- Todo texto vindo da API passa por `esc()` antes de entrar em `innerHTML` (nomes, mensagens, push names e URLs vêm de terceiros: XSS).
- Português do Brasil; todo campo novo ganha uma frase de "para que serve" (`hint`/`help`), com aviso quando afeta o risco de banimento (ex.: Sempre online).
- Com token de instância (`info.auth === 'instance'`), esconda o que exige a chave global: criar, excluir, gerar token.
- Ação destrutiva (deslogar, excluir, gerar token) pede `confirm()`.
- Nova aba: acrescente em `TABS` e `TAB_RENDER`, e explique no Guia (`renderGuide`).

## Celular e PWA

- Espaçamento: `--gutter` (`clamp(18px, 3vw, 40px)`, 18px no celular) e `--maxw` (1600px) valem para o topo e o conteúdo, que ficam alinhados; cards usam `--pad-card`. `.cols-2` põe dois cards lado a lado a partir de 1200px (Dashboard: token + teste; Comportamento: configurações + ritmo).
- Desktop: menu lateral é um card fixo (`.side`) sem barra de rolagem visível (a página também não mostra barra); com tela baixa (`max-height: 820px`) o menu fica compacto para caber inteiro num notebook 1366×768. Item ativo ganha o ícone num quadrado da cor de destaque (`.side-nav a::before`).
- Até 860px o menu lateral vira faixa de abas rolável; até 720px a lista vira uma coluna e os botões do formulário de bot ficam presos acima da barra inferior.
- Inputs com 16px (sem zoom no iOS), `env(safe-area-inset-*)`, o cabeçalho não pode ter `backdrop-filter` no celular (prenderia a barra fixa).
- `sw.js`: rede primeiro, cache só como reserva offline. **Nunca** coloque `/api`, `/health` ou as rotas da Evolution em cache. Ao mudar o painel, suba a versão em `CACHE`.
- Para conferir visualmente: suba o servidor e tire prints com Playwright em 1366px e 390px (lista, Dashboard, Comportamento, Webhook, um bot).
