// Optical Setup Studio — tester feedback form.
// Sends to the 3D-Tech website (WordPress endpoint), which mails it to the studio.
// Self-contained: only needs a #btnFeedback button in the page.
const ENDPOINT = 'https://3dtech.co.il/wp-json/td/v1/studio-feedback';
const MAILTO = 'leon@3dtech.co.il';
const TYPES = [
  ['missing', 'Missing component'],
  ['inconsistent', 'Wrong / inconsistent data'],
  ['bug', 'Bug'],
  ['idea', 'Suggestion'],
  ['other', 'Other'],
];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const $ = (s, r = document) => r.querySelector(s);

function setupContext() {
  const lines = [];
  try {
    const OSS = window.OSS, st = OSS?.state?.();
    if (st) {
      const board = $('#boardName')?.textContent?.trim();
      lines.push(`Breadboard: ${board || st.board}`);
      const counts = new Map();
      for (const p of st.parts) {
        const c = OSS.COMP?.get(p.comp);
        const k = c ? `${c.part_number} (${c.vendor})` : p.comp;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      lines.push(`Parts (${st.parts.length}): ` + ([...counts].map(([k, n]) => `${n}× ${k}`).join(', ') || 'none'));
      if (st.covers?.length) lines.push(`Covers: ${st.covers.length}`);
    }
  } catch { /* context is optional */ }
  lines.push(`Page: ${location.href}`);
  lines.push(`Browser: ${navigator.userAgent}`);
  lines.push(`Screen: ${innerWidth}×${innerHeight} @${devicePixelRatio}x · theme ${document.documentElement.dataset.theme || 'light'}`);
  lines.push(`Time: ${new Date().toISOString()}`);
  return lines.join('\n');
}

let dlg;
function build() {
  dlg = document.createElement('div');
  dlg.className = 'modal fb-modal'; dlg.id = 'feedbackDlg'; dlg.hidden = true;
  dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-labelledby', 'fbTitle');
  dlg.innerHTML = `<form class="card fb-card" novalidate>
    <h2 id="fbTitle">Tester feedback</h2>
    <p class="fb-intro">Scientists and engineers testing the studio: tell us what is missing, wrong or inconsistent. It goes straight to the 3D-Tech team.</p>
    <fieldset class="fb-types"><legend>What is it about?</legend>
      ${TYPES.map(([v, t], i) => `<label><input type="radio" name="type" value="${v}"${i === 0 ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}
    </fieldset>
    <label class="fb-field fb-part">Part number / vendor <span class="fb-opt">(if you know it)</span>
      <input name="part" maxlength="120" placeholder="e.g. Thorlabs KM100, Newport 9873-K"></label>
    <label class="fb-field">Your feedback *
      <textarea name="message" rows="6" maxlength="6000" required placeholder="What is missing or inconsistent, where you saw it, and what you expected."></textarea></label>
    <div class="fb-two">
      <label class="fb-field">Name <span class="fb-opt">(optional)</span><input name="name" maxlength="120" autocomplete="name"></label>
      <label class="fb-field">Role / organisation <span class="fb-opt">(optional)</span><input name="role" maxlength="120" autocomplete="organization" placeholder="e.g. optical engineer, MKS"></label>
    </div>
    <label class="fb-field">Email for a reply <span class="fb-opt">(optional)</span><input name="email" type="email" maxlength="160" autocomplete="email"></label>
    <label class="fb-check"><input type="checkbox" name="withctx" checked> Attach my current setup (breadboard + parts list) and browser info</label>
    <input class="fb-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <p class="fb-status" role="status" aria-live="polite"></p>
    <div class="fb-actions"><button type="button" class="fb-cancel">Cancel</button><button type="submit" class="on fb-send">Send feedback</button></div>
  </form>`;
  document.body.appendChild(dlg);
  const form = $('form', dlg), status = $('.fb-status', dlg), send = $('.fb-send', dlg);
  const syncPart = () => { $('.fb-part', dlg).hidden = !['missing', 'inconsistent'].includes(form.type.value); };
  form.addEventListener('change', syncPart); syncPart();
  const close = () => { dlg.hidden = true; document.removeEventListener('keydown', onKey, true); $('#btnFeedback')?.focus(); };
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  dlg._open = () => {
    dlg.hidden = false; status.textContent = ''; status.className = 'fb-status';
    form.classList.remove('sent'); send.disabled = false; send.textContent = 'Send feedback';
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => form.message.focus(), 0);
  };
  $('.fb-cancel', dlg).onclick = close;
  dlg.addEventListener('mousedown', e => { if (e.target === dlg) close(); });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (form.classList.contains('sent')) return close();
    const msg = form.message.value.trim();
    if (msg.length < 5) { status.textContent = 'Please write a few words about the problem.'; status.className = 'fb-status err'; form.message.focus(); return; }
    if (form.email.value && !form.email.checkValidity()) { status.textContent = 'That email address does not look right.'; status.className = 'fb-status err'; form.email.focus(); return; }
    const typeLabel = TYPES.find(t => t[0] === form.type.value)?.[1] || 'Other';
    const part = form.part.value.trim();
    const message = (part && !$('.fb-part', dlg).hidden ? `Part: ${part}\n\n` : '') + msg;
    const context = form.withctx.checked ? setupContext() : '';
    const data = new URLSearchParams({ type: typeLabel, message, name: form.name.value.trim(), role: form.role.value.trim(), email: form.email.value.trim(), context, website: form.website.value });
    send.disabled = true; send.textContent = 'Sending…'; status.textContent = ''; status.className = 'fb-status';
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', body: data, credentials: 'omit' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || `Server answered ${r.status}`);
      form.classList.add('sent');
      status.textContent = 'Thank you — your feedback was sent to the 3D-Tech team.'; status.className = 'fb-status ok';
      send.disabled = false; send.textContent = 'Close';
      form.message.value = ''; form.part.value = '';
    } catch (err) {
      const body = `Type: ${typeLabel}\n\n${message}\n\n${context ? '--- Studio context ---\n' + context : ''}`;
      const href = `mailto:${MAILTO}?subject=${encodeURIComponent('Optical Setup Studio feedback: ' + typeLabel)}&body=${encodeURIComponent(body.slice(0, 1800))}`;
      status.innerHTML = `Could not send (${esc(err.message)}). <a href="${href}">Send it by email instead</a>.`;
      status.className = 'fb-status err';
      send.disabled = false; send.textContent = 'Try again';
    }
  });
}

export function initFeedback() {
  const btn = $('#btnFeedback'); if (!btn) return;
  btn.addEventListener('click', () => { if (!dlg) build(); dlg._open(); });
}
initFeedback();
