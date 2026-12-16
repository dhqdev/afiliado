import pg from 'pg'
import { config } from './config.js'
import { logger } from './logger.js'

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 })

pool.on('error', err => logger.error({ err }, 'erro inesperado no pool do Postgres'))

export const query = (text, params) => pool.query(text, params)

const migrations = [
  // 1: estrutura inicial
  `
  CREATE TABLE IF NOT EXISTS instances (
    name          TEXT PRIMARY KEY,
    webhook_url   TEXT,
    webhook_events TEXT[],
    status        TEXT NOT NULL DEFAULT 'close',
    phone         TEXT,
    profile_name  TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  -- credenciais e chaves Signal de cada conexão (o "login" do WhatsApp)
  CREATE TABLE IF NOT EXISTS auth_state (
    instance_name TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    type          TEXT NOT NULL,
    id            TEXT NOT NULL,
    value         TEXT NOT NULL,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (instance_name, type, id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    instance_name TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    remote_jid    TEXT NOT NULL,
    id            TEXT NOT NULL,
    from_me       BOOLEAN NOT NULL DEFAULT false,
    participant   TEXT,
    push_name     TEXT,
    message_type  TEXT,
    text          TEXT,
    status        INTEGER,
    message_timestamp TIMESTAMPTZ,
    payload       JSONB NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (instance_name, remote_jid, id)
  );
  CREATE INDEX IF NOT EXISTS messages_instance_ts_idx ON messages (instance_name, message_timestamp DESC);
  CREATE INDEX IF NOT EXISTS messages_instance_id_idx ON messages (instance_name, id);
  `,
  // 2: grupos acompanhados (ex.: grupos de ofertas de onde a automação captura) e filtro do webhook
  `
  CREATE TABLE IF NOT EXISTS watched_groups (
    instance_name TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    group_jid     TEXT NOT NULL,
    subject       TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (instance_name, group_jid)
  );
  -- true: messages.upsert só vai para o webhook quando vem de um grupo acompanhado
  ALTER TABLE instances ADD COLUMN IF NOT EXISTS only_watched_groups BOOLEAN NOT NULL DEFAULT false;
  `,
  // 3: v2 no estilo Evolution: token por conexão, configurações, eventos, proxy, Chatwoot,
  // contatos/conversas e integrações de chatbot
  `
  ALTER TABLE instances
    ADD COLUMN IF NOT EXISTS token TEXT,
    ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS events JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS proxy JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS chatwoot JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS profile_pic_url TEXT;
  UPDATE instances SET token = upper(gen_random_uuid()::text) WHERE token IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS instances_token_idx ON instances (token);
  -- o webhook da v1 (webhook_url/webhook_events) vira events.webhook
  UPDATE instances SET events = jsonb_build_object('webhook', jsonb_build_object(
      'enabled', true, 'url', webhook_url, 'events', to_jsonb(COALESCE(webhook_events, ARRAY[]::text[])),
      'byEvents', false, 'base64', false, 'headers', '{}'::jsonb))
    WHERE webhook_url IS NOT NULL AND webhook_url <> '';

  CREATE TABLE IF NOT EXISTS contacts (
    instance_name TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    jid           TEXT NOT NULL,
    name          TEXT,
    push_name     TEXT,
    verified_name TEXT,
    phone         TEXT,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (instance_name, jid)
  );

  CREATE TABLE IF NOT EXISTS chats (
    instance_name   TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    jid             TEXT NOT NULL,
    name            TEXT,
    unread_count    INTEGER NOT NULL DEFAULT 0,
    archived        BOOLEAN NOT NULL DEFAULT false,
    last_message_at TIMESTAMPTZ,
    last_text       TEXT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (instance_name, jid)
  );
  CREATE INDEX IF NOT EXISTS chats_instance_last_idx ON chats (instance_name, last_message_at DESC NULLS LAST);

  -- bots (Typebot, OpenAI, Dify, Flowise, n8n, Bot HTTP): cada linha é um bot com gatilho e opções
  CREATE TABLE IF NOT EXISTS bots (
    id               SERIAL PRIMARY KEY,
    instance_name    TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    type             TEXT NOT NULL,
    enabled          BOOLEAN NOT NULL DEFAULT true,
    description      TEXT,
    trigger_type     TEXT NOT NULL DEFAULT 'keyword',
    trigger_operator TEXT NOT NULL DEFAULT 'contains',
    trigger_value    TEXT,
    options          JSONB NOT NULL DEFAULT '{}',
    config           JSONB NOT NULL DEFAULT '{}',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS bots_instance_idx ON bots (instance_name, type);

  -- uma conversa sendo atendida por um bot
  CREATE TABLE IF NOT EXISTS bot_sessions (
    id               SERIAL PRIMARY KEY,
    instance_name    TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    bot_id           INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    remote_jid       TEXT NOT NULL,
    push_name        TEXT,
    status           TEXT NOT NULL DEFAULT 'opened',
    provider_session TEXT,
    context          JSONB NOT NULL DEFAULT '{}',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS bot_sessions_active_idx ON bot_sessions (instance_name, remote_jid) WHERE status <> 'closed';

  CREATE TABLE IF NOT EXISTS openai_creds (
    id            SERIAL PRIMARY KEY,
    instance_name TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    api_key       TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  `,
  // 4: status (stories) postados pelas instâncias
  `
  CREATE TABLE IF NOT EXISTS status_posts (
    id               SERIAL PRIMARY KEY,
    instance_name    TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    message_id       TEXT,
    type             TEXT NOT NULL,
    text             TEXT,
    media_url        TEXT,
    background_color TEXT,
    recipients       INTEGER NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS status_posts_instance_idx ON status_posts (instance_name, created_at DESC);
  `,
  // 5: conexões passam a parear como macOS com histórico sincronizado
  `
  UPDATE instances SET settings = settings || '{"syncFullHistory": true}'::jsonb;
  `,
  // 6: a lista de conversas deixa de ser gravada (a aba Chat saiu do painel)
  `
  DROP TABLE IF EXISTS chats;
  `,
  // 7: plataforma de afiliados: ofertas capturadas, configuração da automação,
  // métricas diárias por número e entradas/saídas nos grupos
  `
  CREATE TABLE IF NOT EXISTS aff_settings (
    key        TEXT PRIMARY KEY,
    value      JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS aff_offers (
    id                BIGSERIAL PRIMARY KEY,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    store             TEXT NOT NULL,
    status            TEXT NOT NULL,
    dedupe_key        TEXT NOT NULL UNIQUE,
    source_instance   TEXT,
    source_group      TEXT,
    source_message_id TEXT,
    product_id        TEXT,
    caption           TEXT,
    link_original     TEXT,
    link_affiliate    TEXT,
    media_message_id  TEXT,
    media_instance    TEXT,
    image_url         TEXT,
    error             TEXT,
    claimed_at        TIMESTAMPTZ,
    sent_at           TIMESTAMPTZ,
    sent_instance     TEXT,
    target_group      TEXT,
    sent_message_id   TEXT
  );
  CREATE INDEX IF NOT EXISTS aff_offers_created_idx ON aff_offers (created_at DESC);
  CREATE INDEX IF NOT EXISTS aff_offers_status_idx ON aff_offers (status, created_at DESC);
  CREATE INDEX IF NOT EXISTS aff_offers_claimed_idx ON aff_offers (claimed_at DESC) WHERE claimed_at IS NOT NULL;

  CREATE TABLE IF NOT EXISTS stats_daily (
    instance_name TEXT NOT NULL,
    day           DATE NOT NULL,
    metric        TEXT NOT NULL,
    value         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (instance_name, day, metric)
  );

  CREATE TABLE IF NOT EXISTS group_events (
    id            BIGSERIAL PRIMARY KEY,
    instance_name TEXT NOT NULL,
    group_jid     TEXT NOT NULL,
    participant   TEXT,
    action        TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS group_events_idx ON group_events (instance_name, group_jid, created_at DESC);
  `,
  // 8: ofertas também no status do WhatsApp
  `
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS status_posted_at TIMESTAMPTZ;
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS status_error TEXT;
  CREATE INDEX IF NOT EXISTS aff_offers_status_posted_idx ON aff_offers (status_posted_at DESC) WHERE status_posted_at IS NOT NULL;
  `,
  // 9: cada número com a sua automação (config, motor e fluxo) e o log das execuções do fluxo
  `
  CREATE TABLE IF NOT EXISTS aff_automations (
    instance_name TEXT PRIMARY KEY,
    config JSONB NOT NULL DEFAULT '{}',
    engine TEXT NOT NULL DEFAULT 'interno',
    flow JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS automation TEXT;
  UPDATE aff_offers SET automation = NULLIF((SELECT value->>'instanciaEnvio' FROM aff_settings WHERE key = 'config'), '') WHERE automation IS NULL;
  CREATE INDEX IF NOT EXISTS aff_offers_automation_idx ON aff_offers (automation, status, created_at DESC);
  CREATE TABLE IF NOT EXISTS aff_flow_runs (
    id BIGSERIAL PRIMARY KEY,
    instance_name TEXT NOT NULL,
    trigger_id TEXT,
    trigger_type TEXT,
    status TEXT NOT NULL,
    error TEXT,
    steps JSONB NOT NULL DEFAULT '[]',
    summary TEXT,
    ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS aff_flow_runs_idx ON aff_flow_runs (instance_name, id DESC);
  `,
  // 10: busca própria (opcional): o painel procura ofertas nas lojas para cada número; origem de cada oferta
  `
  CREATE TABLE IF NOT EXISTS aff_searches (
    instance_name TEXT PRIMARY KEY,
    config JSONB NOT NULL DEFAULT '{}',
    last_run_at TIMESTAMPTZ,
    last_result JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS origin TEXT;
  `,
  // 11: white label: clientes que compram acesso (cada um com os seus números e contas de afiliado),
  // as cobranças do Asaas e o dono de cada número (NULL = o dono da plataforma)
  `
  CREATE TABLE IF NOT EXISTS clientes (
    id            SERIAL PRIMARY KEY,
    nome          TEXT NOT NULL,
    email         TEXT NOT NULL,
    senha_hash    TEXT NOT NULL,
    telefone      TEXT,
    cpf_cnpj      TEXT,
    status        TEXT NOT NULL DEFAULT 'ativo',
    pago_ate      TIMESTAMPTZ,
    limite_numeros INTEGER,
    asaas_customer_id TEXT,
    obs           TEXT,
    ultimo_login  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS clientes_email_idx ON clientes (lower(email));

  CREATE TABLE IF NOT EXISTS pagamentos (
    id            BIGSERIAL PRIMARY KEY,
    cliente_id    INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
    asaas_id      TEXT UNIQUE,
    valor         NUMERIC(10, 2) NOT NULL,
    dias          INTEGER NOT NULL,
    status        TEXT NOT NULL DEFAULT 'pendente',
    forma         TEXT,
    link          TEXT,
    vencimento    DATE,
    origem        TEXT NOT NULL DEFAULT 'asaas',
    pago_em       TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS pagamentos_cliente_idx ON pagamentos (cliente_id, created_at DESC);

  ALTER TABLE instances ADD COLUMN IF NOT EXISTS cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS instances_cliente_idx ON instances (cliente_id);
  `,
  // 12: status das ofertas passa a variar de cor a cada post (quem tinha o verde padrão vai para "auto")
  `
  UPDATE aff_automations SET config = jsonb_set(config, '{statusCor}', '"auto"') WHERE config->>'statusCor' = '#128c7e';
  `,
  // 13: fila de cada número: a oferta escolhida no painel para sair em seguida; ordem da fila e limpeza por número
  `
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS queue_next TIMESTAMPTZ;
  CREATE INDEX IF NOT EXISTS aff_offers_fila_idx ON aff_offers (automation, queue_next DESC NULLS LAST, created_at) WHERE status = 'pronta';
  `,
  // 14: foto do post = a que veio no grupo (igual a reencaminhar no WhatsApp), com a marca d'água de lá trocada pela
  // do dono da plataforma (@achadostekvo); números de clientes do white label ficam sem marca (cada um põe a sua)
  `
  UPDATE aff_automations a SET config = config || '{"fotoOrigem": "original"}'::jsonb
    || CASE WHEN config ? 'marcaTexto' OR EXISTS (SELECT 1 FROM instances i WHERE i.name = a.instance_name AND i.cliente_id IS NOT NULL)
       THEN '{}'::jsonb ELSE '{"marcaTexto": "@achadostekvo"}'::jsonb END;
  `,
  // 15: captação: participantes dos grupos guardados para receber o convite do grupo de ofertas (um por vez, com limite)
  `
  CREATE TABLE IF NOT EXISTS cap_contatos (
    instance_name TEXT NOT NULL REFERENCES instances(name) ON DELETE CASCADE,
    jid           TEXT NOT NULL,
    phone         TEXT,
    lid           TEXT,
    nome          TEXT,
    grupo_jid     TEXT,
    grupo_nome    TEXT,
    admin         BOOLEAN NOT NULL DEFAULT false,
    status        TEXT NOT NULL DEFAULT 'novo',
    via           TEXT,
    motivo        TEXT,
    erro          TEXT,
    captado_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
    enviado_em    TIMESTAMPTZ,
    respondido_em TIMESTAMPTZ,
    entrou_em     TIMESTAMPTZ,
    bloqueado_em  TIMESTAMPTZ,
    PRIMARY KEY (instance_name, jid)
  );
  CREATE INDEX IF NOT EXISTS cap_contatos_fila_idx ON cap_contatos (instance_name, status, captado_em);
  CREATE INDEX IF NOT EXISTS cap_contatos_phone_idx ON cap_contatos (phone) WHERE phone IS NOT NULL;
  CREATE INDEX IF NOT EXISTS cap_contatos_lid_idx ON cap_contatos (lid) WHERE lid IS NOT NULL;
  `,
  // 16: post com botões ("Abrir Mercado Livre" e "Clique para Copiar") nos números do dono da plataforma;
  // números de clientes do white label ficam como estavam
  `
  UPDATE aff_automations a SET config = config || '{"postFormato": "botoes"}'::jsonb
  WHERE NOT EXISTS (SELECT 1 FROM instances i WHERE i.name = a.instance_name AND i.cliente_id IS NOT NULL);
  `,
  // 17: os botões só aparecem no WhatsApp Web (o celular esconde mensagem com botões de número comum):
  // quem estava nos botões volta para o cartão do link
  `
  UPDATE aff_automations SET config = config || '{"postFormato": "cartao"}'::jsonb WHERE config->>'postFormato' = 'botoes';
  `,
  // 18: a captação só guarda os números; o envio de convites saiu (apaga a configuração dele)
  `
  DELETE FROM aff_settings WHERE key LIKE 'captacao:%';
  DELETE FROM cap_contatos WHERE grupo_jid IS NULL;
  `,
  // 19: rodízio de números por grupo: uma fila de números que se revezam no mesmo grupo de destino
  // (quando o da vez cai ou para de responder, o próximo assume), o histórico do rodízio e quem postou cada oferta
  `
  CREATE TABLE IF NOT EXISTS aff_rodizios (
    automation     TEXT PRIMARY KEY,
    ativo          BOOLEAN NOT NULL DEFAULT true,
    numeros        JSONB NOT NULL DEFAULT '[]'::jsonb,
    atual          TEXT,
    atual_desde    TIMESTAMPTZ,
    tolerancia_min INTEGER NOT NULL DEFAULT 60,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS aff_rodizio_eventos (
    id         BIGSERIAL PRIMARY KEY,
    automation TEXT NOT NULL,
    numero     TEXT,
    tipo       TEXT NOT NULL,
    detalhe    TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS aff_rodizio_eventos_idx ON aff_rodizio_eventos (automation, id DESC);
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS posted_by TEXT;
  `,
  // 20: número bloqueado pelo WhatsApp (403) espera algumas horas antes de tentar de novo, mesmo se o servidor reiniciar
  `
  ALTER TABLE instances ADD COLUMN IF NOT EXISTS bloqueado_ate TIMESTAMPTZ;
  ALTER TABLE instances ADD COLUMN IF NOT EXISTS bloqueado_em TIMESTAMPTZ;
  ALTER TABLE instances ADD COLUMN IF NOT EXISTS bloqueios INTEGER NOT NULL DEFAULT 0;
  `,
  // 21: quando o número foi pareado (QR ou código): número novo posta menos nos primeiros dias (aquecimento)
  `
  ALTER TABLE instances ADD COLUMN IF NOT EXISTS pareado_em TIMESTAMPTZ;
  `,
  // 22: a oferta que saiu no grupo também vai para o canal do WhatsApp do número (quando ele tem um)
  `
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS canal_sent_at TIMESTAMPTZ;
  ALTER TABLE aff_offers ADD COLUMN IF NOT EXISTS canal_error TEXT;
  `
]

export async function migrate() {
  await query(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
  const { rows } = await query('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations')
  const current = Number(rows[0].v)
  for (let i = current; i < migrations.length; i++) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(migrations[i])
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [i + 1])
      await client.query('COMMIT')
      logger.info({ version: i + 1 }, 'migração aplicada')
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  }
}

// espera o Postgres aceitar conexões (no Swarm o banco pode subir depois da API)
export async function waitForDb(retries = 30) {
  for (let i = 1; ; i++) {
    try {
      await query('SELECT 1')
      return
    } catch (err) {
      if (i >= retries) throw err
      logger.warn({ attempt: i, err: err.message }, 'aguardando o Postgres...')
      await new Promise(r => setTimeout(r, 2000))
    }
  }
}

/** Apaga mensagens mais antigas que "days" dias. Devolve quantas saíram. */
export async function pruneMessages(days) {
  if (!(days > 0)) return 0
  const { rowCount } = await query("DELETE FROM messages WHERE created_at < now() - make_interval(days => $1::int)", [days])
  return rowCount
}
