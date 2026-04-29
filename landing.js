(function () {
  'use strict';

  document.querySelectorAll('.lead-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = form.querySelector('input[type=email]');
      const btn   = form.querySelector('button');
      const email = (input.value || '').trim().toLowerCase();
      if (!email) return;

      btn.disabled = true;
      btn.classList.add('is-loading');
      const labelEl = btn.querySelector('.btn-label');
      const origLabel = labelEl ? labelEl.textContent : '';

      try {
        await fetch('/api/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, source: 'landing_page' })
        });
        if (window.posthog) posthog.capture('telltale_subscribe', { source: 'landing' });
        if (labelEl) labelEl.textContent = 'Saved! Redirecting…';
        // Persist for tool prefill
        try { localStorage.setItem('telltale_email', email); } catch (_) {}
        setTimeout(() => { window.location.href = '/tool.html'; }, 700);
      } catch (err) {
        console.error(err);
        if (labelEl) labelEl.textContent = 'Try again';
        btn.disabled = false;
        btn.classList.remove('is-loading');
        setTimeout(() => { if (labelEl) labelEl.textContent = origLabel; }, 2000);
      }
    });
  });
})();
