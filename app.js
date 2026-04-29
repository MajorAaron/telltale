(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const findingForm = $('findingForm');
  const findingEl   = $('finding');
  const styleEl     = $('style');
  const vesselEl    = $('vessel');
  const submitBtn   = $('submitBtn');

  const resultPanel   = $('resultPanel');
  const resultStyle   = $('resultStyle');
  const severityPill  = $('severityPill');
  const severityLabel = $('severityLabel');
  const paragraphText = $('paragraphText');
  const abycRef       = $('abycRef');
  const recommendation = $('recommendation');
  const copyBtn       = $('copyBtn');
  const resetBtn      = $('resetBtn');

  const saveForm   = $('saveForm');
  const saveEmail  = $('saveEmail');
  const saveStatus = $('saveStatus');

  const historyPanel = $('historyPanel');
  const historyList  = $('historyList');

  const STYLE_LABELS = {
    'pre-purchase': 'Pre-Purchase Survey',
    'insurance':    'Insurance Renewal Survey',
    'damage':       'Damage / Casualty Survey'
  };

  let lastResult = null;
  let savedEmail = localStorage.getItem('telltale_email') || '';
  if (savedEmail) saveEmail.value = savedEmail;

  document.querySelectorAll('.example-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      findingEl.value = chip.dataset.example || '';
      findingEl.focus();
    });
  });

  findingForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const finding = findingEl.value.trim();
    const style   = styleEl.value;
    const vessel  = vesselEl.value.trim();
    if (!finding) return;

    setLoading(true);
    if (window.posthog) posthog.capture('telltale_generate_attempt', { style: style });

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ finding, style, vessel })
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`API ${res.status}: ${txt}`);
      }
      const data = await res.json();
      lastResult = { ...data, finding, style, vessel };
      renderResult(data, style);
      if (window.posthog) posthog.capture('telltale_generate_success', { style: style, severity: data.severity });
    } catch (err) {
      console.error(err);
      alert("Generation failed. The AI service may be rate-limited — try again in 30 seconds.");
      if (window.posthog) posthog.capture('telltale_generate_error', { msg: String(err).slice(0, 200) });
    } finally {
      setLoading(false);
    }
  });

  function setLoading(loading) {
    submitBtn.disabled = loading;
    submitBtn.classList.toggle('is-loading', loading);
    submitBtn.querySelector('.btn-label').textContent = loading ? 'Drafting…' : 'Generate report paragraph';
  }

  function renderResult(data, style) {
    resultStyle.textContent = STYLE_LABELS[style] || 'Survey Report';
    paragraphText.textContent = data.paragraph || '';
    abycRef.textContent = data.abyc_reference || '—';
    recommendation.textContent = data.recommendation || '—';
    const sev = (data.severity || 'cosmetic').toLowerCase();
    severityPill.dataset.severity = sev;
    severityLabel.textContent = sev.charAt(0).toUpperCase() + sev.slice(1);
    resultPanel.classList.remove('hidden');
    resultPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  copyBtn.addEventListener('click', async () => {
    if (!lastResult) return;
    const text = [
      lastResult.paragraph,
      '',
      `Severity: ${capitalize(lastResult.severity || '')}`,
      `Reference: ${lastResult.abyc_reference || '—'}`,
      `Recommended action: ${lastResult.recommendation || '—'}`
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = 'Copy paragraph'; }, 1500);
      if (window.posthog) posthog.capture('telltale_copy_paragraph');
    } catch (err) {
      alert('Copy failed — select and copy manually.');
    }
  });

  resetBtn.addEventListener('click', () => {
    findingEl.value = '';
    resultPanel.classList.add('hidden');
    findingEl.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  saveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!lastResult) {
      saveStatus.textContent = 'Generate something first.';
      saveStatus.className = 'status error';
      return;
    }
    const email = saveEmail.value.trim();
    if (!email) return;

    saveStatus.textContent = 'Saving…';
    saveStatus.className = 'status';
    try {
      // Subscribe (idempotent)
      await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, source: 'tool_save' })
      });
      // Save the generation
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...lastResult, email, save: true })
      });
      if (!res.ok) throw new Error(`save ${res.status}`);
      localStorage.setItem('telltale_email', email);
      saveStatus.textContent = 'Saved to your history.';
      saveStatus.className = 'status success';
      if (window.posthog) posthog.capture('telltale_save_history', { email_hash: hash(email) });
      loadHistory(email);
    } catch (err) {
      console.error(err);
      saveStatus.textContent = 'Save failed — try again in a moment.';
      saveStatus.className = 'status error';
    }
  });

  async function loadHistory(email) {
    if (!email) return;
    try {
      const res = await fetch(`/api/history?email=${encodeURIComponent(email)}`);
      if (!res.ok) return;
      const data = await res.json();
      const items = (data.items || []).slice(0, 10);
      if (!items.length) { historyPanel.classList.add('hidden'); return; }
      historyList.innerHTML = items.map((it) => `
        <div class="history-item">
          <div class="h-meta">
            <span>${escapeHtml(STYLE_LABELS[it.style] || it.style)}</span>
            <span>${escapeHtml(formatDate(it.created_at))}</span>
          </div>
          <p class="h-finding">${escapeHtml(it.finding || '').slice(0, 180)}</p>
          <p class="h-paragraph">${escapeHtml(it.paragraph || '')}</p>
        </div>
      `).join('');
      historyPanel.classList.remove('hidden');
    } catch (err) { /* silent */ }
  }

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  }
  function formatDate(s) {
    if (!s) return '';
    try {
      const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch { return s; }
  }
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h*31 + s.charCodeAt(i)) | 0; return String(h); }

  if (savedEmail) loadHistory(savedEmail);
})();
