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
