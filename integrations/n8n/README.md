# Fluxos do n8n para o Ballys

Importe no n8n em **Workflows › Import from File**. Cada fluxo tem uma nota amarela explicando o que configurar.

| Fluxo | O que faz | Webhook |
| --- | --- | --- |
| [`01-auto-resposta.json`](01-auto-resposta.json) | responde toda mensagem nova de cliente; serve para testar a ligação | por conexão |
| [`02-atendente-ia.json`](02-atendente-ia.json) | atendente com IA (AI Agent + OpenAI) e memória por cliente | por conexão |
| [`03-enviar-por-formulario.json`](03-enviar-por-formulario.json) | formulário que envia uma mensagem; modelo para qualquer gatilho | não usa |
| [`04-alerta-de-conexao.json`](04-alerta-de-conexao.json) | e-mail quando um número é deslogado ou cai sem voltar | global (`WEBHOOK_URL`) |
| [`05-typebot.json`](05-typebot.json) | liga um bot do Typebot a uma conexão | por conexão |

Credenciais (crie uma vez, em *Credentials › New › Header Auth*):

- **Ballys API**: Name `apikey`, Value = `API_KEY` do Ballys (nós HTTP Request).
- **Ballys Webhook**: Name `x-webhook-token`, Value = `WEBHOOK_TOKEN` do Ballys (nós Webhook).

Os fluxos chamam o Ballys em `http://baileys-interno:3000` (rede interna do Swarm). Se o n8n roda fora da `network_public`, troque pela URL pública.

Passo a passo, formato do webhook e outras integrações: [docs/integracoes.md](../../docs/integracoes.md).
