import { BufferJSON, initAuthCreds, proto } from 'baileys'
import { pool, query } from './db.js'

/**
 * Equivalente ao useMultiFileAuthState do Baileys, mas guardando tudo no Postgres.
 * Cada chave vira uma linha em auth_state (instance_name, type, id) -> JSON.
 * O próprio README do Baileys recomenda isso para produção, em vez de arquivos.
 */
export async function usePostgresAuthState(instanceName) {
  const read = async (type, id) => {
    const { rows } = await query('SELECT value FROM auth_state WHERE instance_name = $1 AND type = $2 AND id = $3', [instanceName, type, id])
    return rows[0] ? JSON.parse(rows[0].value, BufferJSON.reviver) : null
  }

  const creds = (await read('creds', 'creds')) || initAuthCreds()

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const data = {}
        if (!ids.length) return data
        const { rows } = await query(
          'SELECT id, value FROM auth_state WHERE instance_name = $1 AND type = $2 AND id = ANY($3::text[])',
          [instanceName, type, ids]
        )
        for (const row of rows) {
          let value = JSON.parse(row.value, BufferJSON.reviver)
          if (type === 'app-state-sync-key' && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value)
          }
          data[row.id] = value
        }
        return data
      },
      set: async data => {
        const upserts = []
        const deletes = []
        for (const type in data) {
          for (const id in data[type]) {
            const value = data[type][id]
            if (value) upserts.push([type, id, JSON.stringify(value, BufferJSON.replacer)])
            else deletes.push([type, id])
          }
        }
        if (!upserts.length && !deletes.length) return
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          if (upserts.length) {
            await client.query(
              `INSERT INTO auth_state (instance_name, type, id, value)
               SELECT $1, t.type, t.id, t.value FROM unnest($2::text[], $3::text[], $4::text[]) AS t(type, id, value)
               ON CONFLICT (instance_name, type, id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
              [instanceName, upserts.map(u => u[0]), upserts.map(u => u[1]), upserts.map(u => u[2])]
            )
          }
          for (const [type, id] of deletes) {
            await client.query('DELETE FROM auth_state WHERE instance_name = $1 AND type = $2 AND id = $3', [instanceName, type, id])
          }
          await client.query('COMMIT')
        } catch (err) {
          await client.query('ROLLBACK')
          throw err
        } finally {
          client.release()
        }
      },
      clear: async () => {
        await query("DELETE FROM auth_state WHERE instance_name = $1 AND type <> 'creds'", [instanceName])
      }
    }
  }

  const saveCreds = async () => {
    await query(
      `INSERT INTO auth_state (instance_name, type, id, value) VALUES ($1, 'creds', 'creds', $2)
       ON CONFLICT (instance_name, type, id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [instanceName, JSON.stringify(state.creds, BufferJSON.replacer)]
    )
  }

  return { state, saveCreds }
}

export async function clearAuthState(instanceName) {
  await query('DELETE FROM auth_state WHERE instance_name = $1', [instanceName])
}

export async function hasSavedSession(instanceName) {
  const { rows } = await query("SELECT 1 FROM auth_state WHERE instance_name = $1 AND type = 'creds' LIMIT 1", [instanceName])
  return rows.length > 0
}
