// /api/analyze — Telltale finding-to-report generator
// POST body:
//   { finding, style, vessel?, email?, save?: bool }
// If save=true and email provided, persists to telltale_generations.

const STYLE_GUIDANCE = {
  'pre-purchase': {
    label: 'Pre-Purchase Survey',
    voice: "Buyer-protective, measured. Reads like a SAMS-CMS pre-purchase survey delivered to a prospective owner and their lender.",
    closing: "Prefer 'Recommend' or 'Strongly recommend' verbiage. Avoid casual phrasing."
  },
  'insurance': {
    label: 'Insurance Renewal Survey',
    voice: "Insurance underwriter audience. Plain, definitive, evidence-led. Frames findings in terms of insurability and risk to the carrier.",
    closing: "Prefer 'Required' or 'Recommended condition of binder' language for material defects."
  },
  'damage': {
    label: 'Damage / Casualty Survey',
    voice: "Casualty / loss-adjuster audience. Causation-focused. Distinguishes pre-existing condition from incident-caused damage.",
    closing: "Prefer 'Consistent with...' or 'Not consistent with...' phrasing tied to the reported casualty event."
  }
};

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  let payload;
  try { payload = JSON.parse(event.body || '{}'); }
  catch { return j(400, { error: 'Invalid JSON' }); }

  const finding = (payload.finding || '').toString().trim();
  const styleKey = (payload.style || 'pre-purchase').toString();
  const style = STYLE_GUIDANCE[styleKey] ? styleKey : 'pre-purchase';
  const vessel = (payload.vessel || '').toString().trim().slice(0, 120);
  const email = (payload.email || '').toString().trim().toLowerCase();
  const save = !!payload.save;

  if (!finding || finding.length < 8) {
    return j(400, { error: 'Finding text is too short.' });
  }
  if (finding.length > 2000) {
    return j(400, { error: 'Finding text is too long (max 2000 characters).' });
  }

  // If save=true, the client is re-sending an already-generated record to persist.
  if (save && email && payload.paragraph && payload.severity) {
    try {
      await tursoExecute({
        sql: 'INSERT INTO telltale_generations (email, finding, style, severity, paragraph, abyc_reference, recommendation) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [
          { type: 'text', value: email },
          { type: 'text', value: finding },
          { type: 'text', value: style },
          { type: 'text', value: String(payload.severity).toLowerCase() },
          { type: 'text', value: String(payload.paragraph) },
          { type: 'text', value: String(payload.abyc_reference || '') },
          { type: 'text', value: String(payload.recommendation || '') }
        ]
      });
      return j(200, { saved: true });
    } catch (err) {
      console.error('save error', err);
      return j(500, { error: 'Save failed' });
    }
  }

  // Otherwise: generate via Gemini.
  const prompt = buildPrompt(finding, style, vessel);
  let aiResult;
  try {
    aiResult = await generateWithGemini(prompt);
  } catch (err) {
    console.error('gemini error', err);
    return j(502, { error: 'AI generation unavailable. Please retry in a moment.' });
  }

  return j(200, aiResult);
};

function buildPrompt(finding, styleKey, vessel) {
  const guide = STYLE_GUIDANCE[styleKey];
  const vesselLine = vessel ? `\nVessel: ${vessel}` : '';
  return `You are an experienced SAMS-CMS-accredited marine surveyor drafting a single finding paragraph for a ${guide.label}.

Voice: ${guide.voice}
${guide.closing}
${vesselLine}

The surveyor's boat-side note:
"""
${finding}
"""

Produce a single 60-110 word paragraph in the third person, present tense, using
standard marine survey verbiage. Reference relevant ABYC, USCG, NFPA-302, or ISO
standards by section number ONLY if you are confident the citation is accurate;
otherwise use a generic phrase like "industry standard practice".

Then assign:
- severity: one of "cosmetic" (no action), "minor" (note for owner), "recommended"
  (advised before sale/binder), "required" (must be remedied before binder /
  sea trial / closing).
- abyc_reference: short reference string. Examples: "ABYC E-11 (DC Electrical)",
  "ABYC P-1 (Steering Systems)", "USCG 33 CFR 183 (Navigation Lighting)",
  "NFPA-302 §6 (Bilge Ventilation)". If unsure, use "Industry standard practice — see surveyor judgment".
- recommendation: a single-sentence action item the report reader should take.

Return ONLY a strict JSON object with this exact shape — no markdown fences, no commentary:
{
  "paragraph": "...",
  "severity": "cosmetic" | "minor" | "recommended" | "required",
  "abyc_reference": "...",
  "recommendation": "..."
}`;
}

async function generateWithGemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY missing');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.55,
      topP: 0.9,
      maxOutputTokens: 600,
      responseMimeType: 'application/json'
    }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`gemini ${res.status}: ${txt.slice(0, 200)}`);
  }
  const data = await res.json();
  const text =
    data?.candidates?.[0]?.content?.parts?.[0]?.text ||
    data?.candidates?.[0]?.content?.parts?.[0]?.inline_data?.data || '';

  let parsed;
  try { parsed = JSON.parse(text); }
  catch {
    // Try to recover JSON from prose
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('non-JSON gemini response');
    parsed = JSON.parse(match[0]);
  }
  // Normalize
  const severity = String(parsed.severity || 'cosmetic').toLowerCase();
  return {
    paragraph: String(parsed.paragraph || '').trim(),
    severity: ['cosmetic','minor','recommended','required'].includes(severity) ? severity : 'cosmetic',
    abyc_reference: String(parsed.abyc_reference || 'Industry standard practice').trim(),
    recommendation: String(parsed.recommendation || '').trim()
  };
}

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
