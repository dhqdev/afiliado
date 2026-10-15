---
name: ballys-painel
description: Painel web do Ballys em public/ (HTML + JS puro, sem build): login por API key, cards de conexão, QR, envio de teste, mensagens e webhook. Use ao alterar a interface, adicionar telas ou transformar o painel em PWA.
---

# Painel web

Arquivos em `public/`, servidos por `express.static` em `src/index.js`. **Não há build**: nada de bundler, framework ou npm no front. Qualquer arquivo novo em `public/` já vai para a imagem (o `Dockerfile` copia a pasta toda).

## Como funciona

- `index.html` — duas seções: `#login` e `#panel` (formulário "Nova conexão" + lista `#instances`), um `<dialog id="modal">` genérico e o `#toast`.
- `app.js` — helper `$`, função `api(path, opts)` que chama `/api` com o cabeçalho `apikey` e volta para o login em 401. A chave fica em `localStorage` (`ballys.apikey`).
- Atualiza a lista a cada 5 s (`pollTimer`); o modal de QR consulta `/qr` enquanto aberto (`modalTimer`).
- `card(i)` desenha cada conexão com botões `data-act` (conectar, QR, reiniciar, pausar, deslogar, excluir, enviar teste, mensagens, webhook); um único listener em `#instances` trata todos.
- `STATUS_LABEL` traduz os status da API (ver `ballys-conexao`).
- `style.css` — CSS puro com cor da marca `#128c7e`.

## Regras

- Todo texto vindo da API passa por `esc()` antes de entrar em `innerHTML` (nomes, mensagens, push names vêm de terceiros: risco de XSS).
- Textos em português do Brasil.
- Chamadas sempre por `api()`, para herdar a chave e o tratamento de 401.
- Ação destrutiva (deslogar, excluir) pede `confirm()`.
- Funcionalidade nova na API → reflita aqui e explique para que serve na própria tela (texto curto de ajuda), especialmente webhooks e eventos.

## PWA (quando for feito)

- `manifest.webmanifest` + ícones em `public/`, `<link rel="manifest">` e `theme-color` no `index.html`.
- Service worker só para casca estática (HTML/CSS/JS/ícones). **Nunca** coloque respostas de `/api` em cache: status e QR precisam ser sempre frescos, e cache guardaria dados autenticados.
- Pensar primeiro no celular: cards em coluna, botões grandes, QR legível, `env(safe-area-inset-*)`.
