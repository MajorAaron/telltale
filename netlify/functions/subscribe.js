// /api/subscribe — capture email, idempotent insert into subscribers table

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return j(405, { error: 'Method not allowed' });
  }
  let payload;
  try { payload = JSON.parse(event.body || '{}'); }
  catch { return j(400, { error: 'Invalid JSON' }); }

  const email = (payload.email || '').toString().trim().toLowerCase();
  const source = (payload.source || 'landing_page').toString().slice(0, 40);
  const variant = (payload.variant || '').toString().slice(0, 40) || null;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return j(400, { error: 'Invalid email' });
  }

  try {
    await tursoExecute({
      sql: `INSERT INTO subscribers (email, idea_slug, source, variant)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(email, idea_slug) DO UPDATE SET
              source = excluded.source,
              variant = COALESCE(excluded.variant, subscribers.variant),
              updated_at = CURRENT_TIMESTAMP`,
      args: [
        { type: 'text', value: email },
        { type: 'text', value: process.env.IDEA_SLUG || 'telltale' },
        { type: 'text', value: source },
        variant ? { type: 'text', value: variant } : { type: 'null' }
      ]
    });
    return j(200, { ok: true });
  } catch (err) {
    // Fallback: try a simple insert without ON CONFLICT (older schemas)
    try {
      await tursoExecute({
        sql: 'INSERT OR IGNORE INTO subscribers (email, idea_slug, source) VALUES (?, ?, ?)',
        args: [
          { type: 'text', value: email },
          { type: 'text', value: process.env.IDEA_SLUG || 'telltale' },
          { type: 'text', value: source }
        ]
      });
      return j(200, { ok: true, fallback: true });
    } catch (err2) {
      console.error('subscribe error', err, err2);
      return j(500, { error: 'Subscription failed' });
    }
  }
};

async function tursoExecute(stmt) {
  const url = process.env.TURSO_DB_URL.replace('libsql://', 'https://');
  const res = await fetch(`${url}/v2/pipeline`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.TURSO_DB_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ requests: [{ type: 'execute', stmt }, { type: 'close' }] })
  });
  if (!res.ok) throw new Error(`turso ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const result = data.results?.[0];
  if (result?.type === 'error') throw new Error(`turso error: ${JSON.stringify(result.error)}`);
  return data;
}

function j(code, body) {
  return {
    statusCode: code,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
