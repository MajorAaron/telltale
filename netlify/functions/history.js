// /api/history?email=... — return last 10 generations for an email

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return j(405, { error: 'Method not allowed' });
  }
  const email = (event.queryStringParameters?.email || '').toString().trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return j(400, { error: 'Invalid email' });
  }

  try {
    const data = await tursoExecute({
      sql: 'SELECT id, finding, style, severity, paragraph, abyc_reference, recommendation, created_at FROM telltale_generations WHERE email = ? ORDER BY created_at DESC LIMIT 10',
      args: [{ type: 'text', value: email }]
    });
    const result = data.results?.[0]?.response?.result;
    const cols = (result?.cols || []).map((c) => c.name);
    const rows = (result?.rows || []).map((row) => {
      const obj = {};
      cols.forEach((c, i) => { obj[c] = row[i]?.value ?? null; });
      return obj;
    });
    return j(200, { items: rows });
  } catch (err) {
    console.error('history error', err);
    return j(500, { error: 'History lookup failed' });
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
  return res.json();
}

function j(code, body) {
  return {
    statusCode: code,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}
