export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = corsHeaders();

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    try {
      if (!env.DB) {
        return json({ error: 'D1 binding DB not found' }, 500, headers);
      }

      if (url.pathname === '/api/health' && request.method === 'GET') {
        await env.DB.prepare('SELECT 1').first();

        return json(
          {
            ok: true,
            service: 'roster-scheduler-api'
          },
          200,
          headers
        );
      }

      if (!isAuthorized(request, env)) {
        return json({ error: 'Unauthorized' }, 401, headers);
      }

      if (url.pathname === '/api/config') {
        if (request.method === 'GET') {
          const row = await env.DB
            .prepare(
              "SELECT value, updated_at FROM app_data WHERE key='config'"
            )
            .first();

          if (!row) {
            return json(
              {
                found: false,
                data: null
              },
              200,
              headers
            );
          }

          return json(
            {
              found: true,
              data: safeJson(row.value),
              updatedAt: row.updated_at
            },
            200,
            headers
          );
        }

        if (request.method === 'PUT') {
          const body = await readJson(request);

          await upsert(env.DB, 'config', body);

          return json(
            {
              ok: true
            },
            200,
            headers
          );
        }
      }

      if (
        url.pathname === '/api/months' &&
        request.method === 'GET'
      ) {
        const rs = await env.DB
          .prepare(
            "SELECT key, updated_at FROM app_data WHERE key LIKE 'month:%' ORDER BY key ASC"
          )
          .all();

        const months = (rs.results || []).map(function (r) {
          return {
            key: String(r.key).replace(/^month:/, ''),
            updatedAt: r.updated_at
          };
        });

        return json(
          {
            months: months
          },
          200,
          headers
        );
      }

      const m = url.pathname.match(/^\/api\/month\/([^/]+)$/);

      if (m) {
        const monthKey = decodeURIComponent(m[1]);
        const dbKey = 'month:' + monthKey;

        if (request.method === 'GET') {
          const row = await env.DB
            .prepare(
              'SELECT value, updated_at FROM app_data WHERE key=?'
            )
            .bind(dbKey)
            .first();

          if (!row) {
            return json(
              {
                found: false,
                data: null
              },
              200,
              headers
            );
          }

          return json(
            {
              found: true,
              data: safeJson(row.value),
              updatedAt: row.updated_at
            },
            200,
            headers
          );
        }

        if (request.method === 'PUT') {
          const body = await readJson(request);

          await upsert(env.DB, dbKey, body);

          return json(
            {
              ok: true,
              key: monthKey
            },
            200,
            headers
          );
        }

        if (request.method === 'DELETE') {
          await env.DB
            .prepare(
              'DELETE FROM app_data WHERE key=?'
            )
            .bind(dbKey)
            .run();

          return json(
            {
              ok: true
            },
            200,
            headers
          );
        }
      }

      return json(
        {
          error: 'Not found'
        },
        404,
        headers
      );
    } catch (err) {
      return json(
        {
          error:
            err && err.message
              ? err.message
              : String(err)
        },
        500,
        headers
      );
    }
  }
};

function isAuthorized(request, env) {
  const expected = String(env.SYNC_TOKEN || '').trim();

  if (!expected) {
    return true;
  }

  const got =
    request.headers.get('X-Sync-Token') || '';

  return timingSafeEqual(got, expected);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < a.length; i++) {
    diff |=
      a.charCodeAt(i) ^
      b.charCodeAt(i);
  }

  return diff === 0;
}

async function readJson(request) {
  const text = await request.text();

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON body');
  }
}

async function upsert(db, key, value) {
  const now = new Date().toISOString();

  await db
    .prepare(`
      INSERT INTO app_data
        (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key)
      DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `)
    .bind(
      key,
      JSON.stringify(value),
      now
    )
    .run();
}

function safeJson(v) {
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods':
      'GET,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type,X-Sync-Token',
    'Access-Control-Max-Age': '86400'
  };
}

function json(data, status, headers) {
  return new Response(
    JSON.stringify(data),
    {
      status: status,
      headers: {
        ...headers,
        'Content-Type':
          'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    }
  );
}
