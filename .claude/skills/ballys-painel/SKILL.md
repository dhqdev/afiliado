---
name: ballys-painel
description: Painel web do Ballys em public/ (HTML + JS puro, sem build): login por API key, cards de conexão, QR, envio de teste, mensagens e webhook. Use ao alterar a interface, adicionar telas ou transformar o painel em PWA.
---

# Painel web

Arquivos em `public/`, servidos por `express.static` em `src/index.js`. **Não há build**: nada de bundler, framework ou npm no front. Qualquer arquivo novo em `public/` já vai para a imagem (o `Dockerfile` copia a pasta toda).

## Como funciona

- `index.html` — `#login`, três abas (`#view-connections`, `#view-guide`, `#view-settings`) na `nav#tabs` (no celular vira barra inferior), um `<dialog id="modal">` genérico (no celular, folha que sobe de baixo) e o `#toast`. Um script inline aplica tema/cor/densidade antes de pintar.
- `app.js` — helper `$`, função `api(path, opts)` que chama `/api` com o cabeçalho `apikey` e volta para o login em 401. A chave fica em `localStorage` (`ballys.apikey`); preferências em `ballys.prefs` (tema, cor, densidade, dicas, intervalo, nome).
- Tabelas de texto: `STATUS` (rótulo + explicação), `ACTIONS` (ícone, rótulo, para que serve), `EVENTS` (eventos de webhook). Guia, cards e folha de ações saem delas: mude o texto num lugar só.
- `card(i)` mostra status e uma ação principal; o resto fica em `openActions()`. Um único listener em `#instances` trata tudo via `runAction()`.
- `openGroups(name)` — tela Grupos: interruptor `#gr-only` (`onlyWatchedGroups`), busca, ID com botão de copiar (`data-copy`) e interruptor Acompanhar (`data-watch`, PUT/DELETE em `/groups/watched/:jid`). Desconectada, mostra só os acompanhados.
- `hint(texto)` gera as explicações cinza; somem com `data-hints="off"` (Ajustes).
- `GET /api/info` alimenta Ajustes › Este servidor (webhook global, anti-ban, limites) e o aviso do modal de webhook. Nunca devolva segredos ali.
- **Bia**, a personagem: `bia(humor, tamanho)` desenha o balão (humores `oi`, `feliz`, `pensando`, `alerta`) em SVG inline com `var(--accent)`. `biaSays()` escolhe o aviso no topo das Conexões pelo estado das conexões (deslogada > fora do ar > esperando QR > tudo certo). Aparece também no login, na lista vazia, no QR conectado e no Guia. O ícone do app é o rosto dela. Fala em primeira pessoa, curta, dizendo o que fazer.
- Ícones de linha em `ICON` + `icon(nome)`; nada de emoji na interface.
- `style.css` — tokens em `:root`, tema escuro por `prefers-color-scheme` e `data-theme`, `--accent` personalizável. `[hidden]` tem `display:none !important` porque várias seções usam `display:flex`.

## Regras

- Todo texto vindo da API passa por `esc()` antes de entrar em `innerHTML` (nomes, mensagens, push names vêm de terceiros: risco de XSS).
- Textos em português do Brasil.
- Chamadas sempre por `api()`, para herdar a chave e o tratamento de 401.
- Ação destrutiva (deslogar, excluir) pede `confirm()`.
- Funcionalidade nova na API → reflita aqui e explique para que serve na própria tela (texto curto de ajuda), especialmente webhooks e eventos.

## PWA

- `manifest.webmanifest`, ícones em `public/icons/` (192, 512, maskable, apple-touch, SVG) e `sw.js` registrado no fim do `app.js`.
- `sw.js`: rede primeiro, cache só como reserva offline. **Nunca** coloque `/api` ou `/health` em cache: status e QR precisam ser frescos, e cache guardaria dados autenticados. Ao mudar a lista `SHELL`, suba a versão em `CACHE`.
- No celular, o cabeçalho não pode ter `backdrop-filter`: ele vira o bloco de contenção da barra de abas `position: fixed` e ela some do rodapé.
- Pensar primeiro no celular: botões grandes, inputs com 16px (sem zoom no iOS), `env(safe-area-inset-*)`.
