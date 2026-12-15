(() => {
  'use strict';
  const content = document.getElementById('content');
  let S = null; // {encrypted, locked, settings, data}

  // ------------------------------------------------------------- helpers
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach((c) => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c)); });
    return el;
  }
  let toastTimer;
  function toast(t) {
    const el = document.getElementById('toast');
    el.textContent = t; el.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
  }
  async function act(fn, ok) {
    try { await fn(); if (ok) toast(ok); } catch (e) { alert(e.message); }
  }
  const card = (title, desc, ...body) => h('section', { class: 'card' }, h('h2', {}, title), desc ? h('p', { class: 'muted small' }, desc) : null, ...body);
  const sw = (checked, onchange) => h('span', { class: 'switch' }, h('input', { type: 'checkbox', checked: checked, onchange: (e) => onchange(e.target.checked) }), h('i'));

  async function load() {
    S = await rpc('getAll');
    render();
  }
  async function reload(msg) { S = await rpc('getAll'); render(); if (msg) toast(msg); }

  // -------------------------------------------------------------- render
  function render() {
    content.replaceChildren();
    if (S.locked) { content.append(lockedCard()); content.append(securityCard()); return; }
    const d = S.data;
    const p = d.profiles[d.activeProfile];
    content.append(...[
      profileCard(d),
      fieldsCard(d, p),
      d.pending.length ? pendingCard(d) : null,
      sitesCard(d, p),
      siteRulesCard(d),
      fillModeCard(),
      behaviourCard(),
      securityCard(),
      dataCard()
    ].filter(Boolean));
  }

  function lockedCard() {
    const pass = h('input', { type: 'password', placeholder: 'Passphrase', autocomplete: 'current-password' });
    const err = h('div', { class: 'err', role: 'alert' });
    const form = h('form', { class: 'row', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try { await rpc('unlock', { passphrase: pass.value }); await load(); } catch (x) { err.textContent = x.message; }
    } }, pass, h('button', { class: 'primary', type: 'submit' }, 'Unlock'));
    return card('Vault is locked', 'Your saved details are encrypted. Unlock to view or edit them.', form, err);
  }

  function profileCard(d) {
    const sel = h('select', { 'aria-label': 'Active profile', onchange: (e) => act(() => rpc('profileOp', { op: 'activate', id: e.target.value }).then(() => reload())) },
      Object.entries(d.profiles).map(([id, p]) => h('option', { value: id, selected: id === d.activeProfile }, p.name)));
    return card('Profile', 'Use separate profiles for different people or purposes (personal, work, a family member). Only the active one is used for filling.',
      h('div', { class: 'row' },
        h('div', { class: 'grow' }, sel),
        h('button', { onclick: () => { const n = prompt('Name for the new profile'); if (n) act(() => rpc('profileOp', { op: 'create', name: n }).then(() => reload('Profile created'))); } }, 'New'),
        h('button', { onclick: () => { const n = prompt('Rename profile', d.profiles[d.activeProfile].name); if (n) act(() => rpc('profileOp', { op: 'rename', id: d.activeProfile, name: n }).then(() => reload('Renamed'))); } }, 'Rename'),
        h('button', { class: 'danger', onclick: () => { if (confirm('Delete this profile and everything saved in it?')) act(() => rpc('profileOp', { op: 'delete', id: d.activeProfile }).then(() => reload('Deleted'))); } }, 'Delete')));
  }

  function derivedPlaceholder(p, key) {
    if ((p.fields[key] || {}).value) return '';
    if (key === 'fullName') {
      const joined = ['firstName', 'middleName', 'lastName'].map((k) => (p.fields[k] || {}).value).filter(Boolean).join(' ');
      return joined ? joined + ' (derived from First + Last)' : '';
    }
    if ((key === 'firstName' || key === 'middleName' || key === 'lastName') && (p.fields.fullName || {}).value) {
      const parts = String(p.fields.fullName.value).trim().split(/\s+/).filter(Boolean);
      const val = key === 'firstName' ? parts[0] : key === 'lastName' ? (parts.length > 1 ? parts[parts.length - 1] : '') : (parts.length > 2 ? parts.slice(1, -1).join(' ') : '');
      return val ? val + ' (derived from Full name)' : '';
    }
    return '';
  }

  function fieldRow(profileId, key, label, value, removable, placeholder) {
    const isDob = key === 'dob';
    const input = h('input', { type: isDob ? 'date' : 'text', value: value || '', placeholder: placeholder || '', 'aria-label': label, autocomplete: 'off',
      onchange: (e) => act(() => rpc('setField', { profileId: profileId, key: key, label: label, value: e.target.value }), e.target.value.trim() ? 'Saved' : 'Cleared') });
    const del = removable ? h('button', { class: 'ghost', title: 'Delete', 'aria-label': 'Delete ' + label,
      onclick: () => act(() => rpc('deleteField', { profileId: profileId, key: key }).then(() => reload('Deleted'))) }, '✕') : h('span');
    return h('div', { class: 'frow' }, h('label', { class: 'lab' }, label, h('code', {}, key)), input, del);
  }

  function fieldsCard(d, p) {
    const profileId = d.activeProfile;
    const canonKeys = new Set(AFF.CANON.map((c) => c[0]));
    const academic = AFF.ACADEMIC_KEYS || new Set();
    const rows = [];
    AFF.CANON.filter((c) => c[0] !== 'username' && !academic.has(c[0])).forEach(([key, label]) =>
      rows.push(fieldRow(profileId, key, label, (p.fields[key] || {}).value, !!p.fields[key], derivedPlaceholder(p, key))));
    const acad = AFF.CANON.filter((c) => academic.has(c[0]));
    if (acad.length) {
      rows.push(h('h3', { class: 'small muted', style: 'margin:14px 0 2px' }, 'Education & college'));
      acad.forEach(([key, label]) => rows.push(fieldRow(profileId, key, label, (p.fields[key] || {}).value, !!p.fields[key])));
    }
    const extra = Object.entries(p.fields).filter(([k]) => !canonKeys.has(k)).sort((a, b) => a[1].label.localeCompare(b[1].label));
    if (extra.length) rows.push(h('h3', { class: 'small muted', style: 'margin:14px 0 2px' }, 'Learned from forms / added by you'));
    extra.forEach(([k, f]) => rows.push(fieldRow(profileId, k, f.label, f.value, true)));

    const lab = h('input', { type: 'text', placeholder: 'Field name (e.g. Nationality)' });
    const val = h('input', { type: 'text', placeholder: 'Value' });
    const add = h('button', { class: 'primary', onclick: () => {
      const label = lab.value.trim(), rawVal = val.value.trim();
      if (!label || !rawVal) return alert('Enter both a field name and a value.');
      const info = AFF.classifyText(label);
      const slug = AFF.words(label).replace(/ /g, '-').slice(0, 48);
      const key = info ? info.key : (slug ? 'x:' + slug : '');
      if (!key) return alert('Enter a readable field name.');
      const finalLabel = info && !info.custom ? info.label : label;
      let finalVal = rawVal;
      if (key === 'dob') {
        finalVal = AFF.normalizeForStore({ key: 'dob' }, rawVal);
        if (!finalVal) return alert('Enter a valid date of birth (e.g. YYYY-MM-DD or DD/MM/YYYY).');
      }
      act(() => rpc('setField', { profileId: profileId, key: key, label: finalLabel, value: finalVal }).then(() => reload('Added')));
    } }, 'Add');

    return card('Saved details', 'Edit anything here and it is used the next time a form asks for it. Leave a box empty to forget that detail. Forms you submit add to this list automatically.',
      h('div', {}, rows),
      h('div', { class: 'adder' }, lab, val, add),
      h('p', { class: 'muted small', style: 'margin:10px 0 0' }, 'Tip: sensitive fields (Aadhaar, PAN, account numbers) are never learned automatically, but if you add one here with the same label the form uses, it will be filled.'));
  }

  function pendingCard(d) {
    const rows = d.pending.map((it) => h('div', { class: 'site' },
      h('div', {}, h('b', {}, it.label), ' ', h('s', { class: 'muted' }, it.old), ' → ', it.value, h('span', { class: 'muted small' }, '  on ' + it.host)),
      h('div', { class: 'row', style: 'margin-top:6px' },
        h('button', { class: 'primary', onclick: () => act(() => rpc('resolvePending', { id: it.id, action: 'accept' }).then(() => reload('Updated'))) }, 'Update everywhere'),
        h('button', { onclick: () => act(() => rpc('resolvePending', { id: it.id, action: 'site' }).then(() => reload('Saved for ' + it.host))) }, 'This site only'),
        h('button', { class: 'ghost', onclick: () => act(() => rpc('resolvePending', { id: it.id, action: 'dismiss' }).then(() => reload())) }, 'Skip'))));
    return card('Review changes', 'You typed different values on these pages and the prompt went away before you answered.', ...rows);
  }

  function sitesCard(d, p) {
    const hosts = Object.keys(p.sites).sort();
    const body = hosts.length ? hosts.map((host) => h('div', { class: 'site' }, h('b', {}, host),
      Object.entries(p.sites[host]).map(([k, v]) => h('div', { class: 'kv' },
        h('span', { class: 'grow' }, (AFF.CANON.find((c) => c[0] === k) || [0, k])[1] + ': ', h('span', { class: 'muted' }, v)),
        h('button', { class: 'ghost', 'aria-label': 'Delete', onclick: () => act(() => rpc('deleteSiteField', { profileId: d.activeProfile, host: host, key: k }).then(() => reload('Deleted'))) }, '✕')))))
      : [h('div', { class: 'muted small' }, 'Nothing yet. Usernames are remembered per site automatically, and you can choose “This site only” when FillOnce asks to update a detail.')];
    return card('Site-specific values', 'These win over your main details on one site only.', ...body);
  }

  function siteRulesCard(d) {
    const rules = S.settings.siteRules || {};
    const ignored = S.settings.ignoredFields || [];
    const ruleRows = Object.entries(rules).sort((a, b) => a[0].localeCompare(b[0])).map(([pat, r]) => {
      const pName = r.profileId && d.profiles[r.profileId] ? d.profiles[r.profileId].name : 'Default';
      const desc = 'Mode: ' + (r.mode || 'default') + ' · Profile: ' + pName;
      return h('div', { class: 'kv', style: 'padding:4px 0;border-top:1px solid var(--line)' },
        h('span', { class: 'grow' }, h('b', {}, pat), ' ', h('span', { class: 'muted small' }, desc)),
        h('button', { class: 'ghost', title: 'Remove rule', onclick: () => act(() => rpc('setSiteRule', { pattern: pat, mode: 'default', profileId: '' }).then(() => reload('Rule removed'))) }, '✕'));
    });

    const patIn = h('input', { type: 'text', placeholder: 'Domain or wildcard (e.g. *.ac.in, sbi.co.in)' });
    const modeSel = h('select', {},
      h('option', { value: 'default' }, 'Auto-detect'),
      h('option', { value: 'strict' }, 'Strict (no auto-learn)'),
      h('option', { value: 'focus' }, 'Fill on click'),
      h('option', { value: 'manual' }, 'Pill only'),
      h('option', { value: 'auto' }, 'Auto on load'),
      h('option', { value: 'off' }, 'Disabled'));
    const profSel = h('select', {},
      h('option', { value: '' }, 'Default profile'),
      Object.entries(d.profiles).map(([id, pr]) => h('option', { value: id }, pr.name)));
    const addBtn = h('button', { class: 'primary', onclick: () => {
      const pat = patIn.value.trim().toLowerCase();
      if (!pat) return alert('Enter a domain or wildcard pattern.');
      act(() => rpc('setSiteRule', { pattern: pat, mode: modeSel.value, profileId: profSel.value }).then(() => reload('Saved rule')));
    } }, 'Save rule');

    const ignRows = ignored.map((k) => h('span', { class: 'badge', style: 'margin:2px 4px 2px 0;display:inline-flex;align-items:center;gap:4px' },
      k, h('button', { class: 'ghost', style: 'padding:0 2px;font-size:11px', title: 'Un-ignore', onclick: () => {
        const next = ignored.filter((x) => x !== k);
        act(() => rpc('setSettings', { patch: { ignoredFields: next } }).then(() => reload('Restored')));
      } }, '✕')));

    const trusted = S.settings.trustedSites || [];
    const trustRows = trusted.map((t) => h('span', { class: 'badge', style: 'margin:2px 4px 2px 0;display:inline-flex;align-items:center;gap:4px' },
      t, h('button', { class: 'ghost', style: 'padding:0 2px;font-size:11px', title: 'Revoke trust', onclick: () => {
        const next = trusted.filter((x) => x !== t);
        act(() => rpc('setSettings', { patch: { trustedSites: next } }).then(() => reload('Revoked')));
      } }, '✕')));

    return card('Site rules & customization', 'Bind domains or wildcards (*.ac.in, *.edu) to strict banking safety or a dedicated profile. Banking and web-app search pages are also auto-detected.',
      ruleRows.length ? h('div', {}, ruleRows) : h('div', { class: 'muted small' }, 'No custom site rules yet.'),
      h('div', { class: 'grid2', style: 'margin-top:10px' }, patIn, modeSel, profSel, addBtn),
      trusted.length ? h('div', { style: 'margin-top:12px;padding-top:10px;border-top:1px solid var(--line)' },
        h('div', { class: 'small muted', style: 'margin-bottom:4px' }, 'Trusted sites (allowed to fill without first-visit prompt):'),
        h('div', {}, trustRows)) : null,
      ignored.length ? h('div', { style: 'margin-top:12px;padding-top:10px;border-top:1px solid var(--line)' },
        h('div', { class: 'small muted', style: 'margin-bottom:4px' }, 'Ignored fields (never auto-learned or filled):'),
        h('div', {}, ignRows)) : null);
  }

  function fillModeCard() {
    const cur = S.settings.fillMode;
    const opt = (v, t, d) => h('label', {}, h('input', { type: 'radio', name: 'fm', value: v, checked: cur === v,
      onchange: () => act(() => rpc('setSettings', { patch: { fillMode: v } }).then(() => reload('Saved'))) }), h('div', {}, h('b', {}, t), h('div', { class: 'muted small' }, d)));
    return card('When should it fill?', null, h('div', { class: 'radio' },
      opt('focus', 'When I click into a form (recommended)', 'Fills the whole form the moment you click or tab into a field. Because it needs a real click from you, a page cannot silently read your details.'),
      opt('manual', 'Only when I ask', 'Shows a small “Fill” button on pages with matching fields. Also available from the toolbar icon, the right-click menu, or Alt+Shift+F.'),
      opt('auto', 'Automatically on page load', 'Convenient but less private: any website’s scripts can read values the moment they are filled, even if you never interact.')));
  }

  function behaviourCard() {
    const s = S.settings;
    const row = (t, d, key, inv) => h('div', { class: 'opt' }, h('div', {}, h('b', {}, t), h('p', { class: 'muted small' }, d)),
      sw(inv ? !s[key] : s[key], (v) => act(() => rpc('setSettings', { patch: { [key]: inv ? !v : v } }).then(() => reload('Saved')))));
    const ta = h('textarea', { rows: 3, placeholder: 'bank.example.com\nanother-site.org', 'aria-label': 'Disabled sites' }, (s.disabledSites || []).join('\n'));
    return card('Behaviour', null,
      row('Enabled', 'Master switch for learning and filling.', 'enabled'),
      row('Ask before filling a new site', 'Confirm which details to share the first time a domain asks for your data.', 'askNewSites'),
      row('Preview fields before filling', 'Open a centered review alert showing planned values when you click into a form.', 'previewBeforeFill'),
      row('Learn from forms I submit', 'Saves new details automatically after you submit, press Enter, or leave a form.', 'autoLearn'),
      row('Ask before changing a saved detail', 'If you type something different, show “Update?” instead of silently overwriting.', 'askBeforeUpdate'),
      row('Show on-page notifications', 'The small toast that confirms what was saved or filled.', 'showToasts'),
      h('div', { style: 'padding-top:10px;border-top:1px solid var(--line)' }, h('b', {}, 'Never run on these sites'),
        h('p', { class: 'muted small', style: 'margin:2px 0 6px' }, 'One domain per line. Subdomains are included.'),
        ta, h('div', { style: 'margin-top:8px' }, h('button', { onclick: () => act(() => rpc('setSettings', { patch: { disabledSites: ta.value.split(/\n/).map((x) => x.trim()).filter(Boolean) } }).then(() => reload('Saved'))) }, 'Save list'))));
  }

  function securityCard() {
    if (S.locked) {
      return card('Encryption', 'Locked. Unlock above to change these settings.');
    }
    if (!S.encrypted) {
      const a = h('input', { type: 'password', placeholder: 'New passphrase (8+ characters)', autocomplete: 'new-password' });
      const b = h('input', { type: 'password', placeholder: 'Repeat passphrase', autocomplete: 'new-password' });
      return card('Encryption', 'Optional. Encrypts your saved details on disk (AES-256-GCM, key from your passphrase). You unlock once per browser session. If you forget the passphrase the data cannot be recovered.',
        h('div', { class: 'grid2' }, a, b),
        h('div', { style: 'margin-top:8px' }, h('button', { class: 'primary', onclick: () => {
          if (a.value !== b.value) return alert('The passphrases do not match.');
          act(() => rpc('enableEncryption', { passphrase: a.value }).then(() => load()), 'Encryption on');
        } }, 'Turn on encryption')));
    }
    const o = h('input', { type: 'password', placeholder: 'Current passphrase', autocomplete: 'current-password' });
    const n = h('input', { type: 'password', placeholder: 'New passphrase', autocomplete: 'new-password' });
    const lockSel = h('select', { 'aria-label': 'Auto-lock after', onchange: (e) => act(() => rpc('setSettings', { patch: { autoLockMinutes: Number(e.target.value) } }).then(() => reload('Saved'))) },
      [[15, 'Auto-lock: 15 minutes'], [30, 'Auto-lock: 30 minutes'], [60, 'Auto-lock: 1 hour'], [0, 'Auto-lock: Until browser closes']]
        .map(([mins, txt]) => h('option', { value: String(mins), selected: Number(S.settings.autoLockMinutes) === mins }, txt)));
    return card('Encryption', 'Your details are encrypted at rest. The key is held in memory for this browser session only.',
      h('div', { class: 'row', style: 'flex-wrap:wrap' },
        h('span', { class: 'badge' }, 'Encrypted'),
        h('div', { style: 'width:210px' }, lockSel),
        h('button', { onclick: () => act(() => rpc('lockVault').then(() => load()), 'Locked') }, 'Lock now'),
        h('button', { class: 'danger', onclick: () => { if (confirm('Remove encryption? Your details will be stored unencrypted.')) act(() => rpc('disableEncryption').then(() => load()), 'Encryption removed'); } }, 'Remove encryption')),
      h('div', { class: 'grid2', style: 'margin-top:10px' }, o, n),
      h('div', { style: 'margin-top:8px' }, h('button', { onclick: () => act(() => rpc('changePassphrase', { oldPassphrase: o.value, newPassphrase: n.value }).then(() => { o.value = ''; n.value = ''; }), 'Passphrase changed') }, 'Change passphrase')));
  }

  function dataCard() {
    const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'hidden' });
    const mode = h('select', {}, h('option', { value: 'merge' }, 'Merge with current'), h('option', { value: 'replace' }, 'Replace current'));
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      const text = await f.text(); file.value = '';
      if (mode.value === 'replace' && !confirm('Replace everything currently saved?')) return;
      act(() => rpc('importData', { json: text, mode: mode.value }).then(() => reload('Imported')));
    });
    return card('Your data', 'Exports are plain JSON and are not encrypted, so keep the file somewhere safe.',
      h('div', { class: 'row', style: 'flex-wrap:wrap' },
        h('button', { onclick: () => act(async () => {
          const r = await rpc('exportData');
          const a = h('a', { href: URL.createObjectURL(new Blob([r.json], { type: 'application/json' })), download: 'fillonce-export.json' });
          document.body.append(a); a.click(); a.remove();
        }) }, 'Export JSON'),
        h('div', { style: 'width:190px' }, mode),
        h('button', { onclick: () => file.click() }, 'Import JSON…'), file,
        h('span', { class: 'grow' }),
        h('button', { class: 'danger', onclick: () => { if (confirm('Delete ALL saved details, profiles and encryption? This cannot be undone.')) act(() => rpc('wipe').then(() => load()), 'Everything deleted'); } }, 'Delete everything')));
  }

  load().catch((e) => { content.textContent = 'Could not load: ' + e.message; });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.vault && !(document.activeElement && document.activeElement.matches('input,textarea,select'))) load();
  });
})();
