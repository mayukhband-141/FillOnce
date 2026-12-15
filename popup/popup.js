(async () => {
  const $ = (id) => document.getElementById(id);
  let tab = null, host = '', st = null, fileBlocked = false;

  async function init() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs[0] || null;
    fileBlocked = false;
    try {
      const u = new URL(tab && tab.url || '');
      const scheme = u.protocol.replace(':', '').toLowerCase();
      // Only block browser-internal pages where extensions cannot run.
      const blocked = /^(chrome|edge|about|devtools|chrome-extension|moz-extension|view-source|brave|opera)$/.test(scheme);
      if (scheme === 'file' && chrome.extension && chrome.extension.isAllowedFileSchemeAccess) {
        const ok = await new Promise((res) => chrome.extension.isAllowedFileSchemeAccess(res));
        if (!ok) fileBlocked = true;
      }
      host = (blocked || fileBlocked) ? '' : (u.hostname.toLowerCase() || (scheme === 'file' ? 'local-file' : scheme));
    } catch (e) { host = ''; }
    await refresh();
  }

  async function refresh() {
    st = await rpc('getStatus', { host: host });
    $('master').checked = st.settings.enabled;
    $('lockedCard').classList.toggle('hidden', !st.locked);
    $('mainCard').classList.toggle('hidden', st.locked);

    $('host').textContent = host || (fileBlocked ? 'Local file access disabled' : "This page can't be filled");
    $('hostNote').textContent = fileBlocked
      ? 'Enable "Allow access to file URLs" in chrome://extensions for FillOnce to run here.'
      : (!host ? 'Browser-internal pages are off limits (extensions cannot run there).' :
        (!st.settings.enabled ? 'FillOnce is switched off.' : (st.siteDisabled ? 'Disabled on this site.' : 'Active on this site')));
    $('siteSwitch').checked = !!host && !st.siteDisabled;
    $('siteSwitch').disabled = !host;
    const can = !!host && st.settings.enabled && !st.siteDisabled && !st.locked;
    $('fillBtn').disabled = !can;
    $('learnBtn').disabled = !can;

    const showOpts = !!host && st.settings.enabled && !st.siteDisabled && !st.locked;
    $('siteOpts').classList.toggle('hidden', !showOpts);
    if (showOpts) {
      const rule = st.siteRule || { mode: 'default', profileId: '' };
      $('siteMode').value = rule.mode || 'default';
      const profSel = $('siteProfile');
      const profiles = st.profiles || [];
      profSel.classList.toggle('hidden', profiles.length < 2);
      if (profiles.length >= 2) {
        profSel.replaceChildren();
        const def = document.createElement('option');
        def.value = '';
        const actPr = profiles.find((x) => x.id === st.activeProfile);
        def.textContent = 'Profile: Default (' + (actPr ? actPr.name : 'Active') + ')';
        profSel.append(def);
        profiles.forEach((pr) => {
          const o = document.createElement('option');
          o.value = pr.id;
          o.textContent = 'Profile: ' + pr.name;
          profSel.append(o);
        });
        profSel.value = rule.profileId || '';
      }
    }

    $('profile').textContent = st.locked ? '' : st.profileName + ' · ' + st.fieldCount + ' saved';
    $('encNudge').classList.toggle('hidden', st.locked || st.encrypted || !st.fieldCount);
    renderPending();
    updateContextChip();
  }

  async function updateContextChip() {
    const chip = $('siteCtx');
    if (!tab || !host || st.siteDisabled || !st.settings.enabled || st.locked) {
      chip.classList.add('hidden');
      return;
    }
    try {
      const ctx = await chrome.tabs.sendMessage(tab.id, { af: true, type: 'getContext' });
      if (ctx && ctx.category && ctx.category !== 'general') {
        chip.textContent = ctx.category === 'banking' ? 'Banking (strict)' : ctx.category === 'college' ? 'College' : ctx.category === 'job' ? 'Job form' : 'Web app';
        chip.classList.toggle('warn', ctx.category === 'banking' || ctx.category === 'app');
        chip.classList.remove('hidden');
      } else {
        chip.classList.add('hidden');
      }
    } catch (e) {
      chip.classList.add('hidden');
    }
  }

  function renderPending() {
    const list = st.pending || [];
    $('pendCard').classList.toggle('hidden', !list.length || st.locked);
    $('pendCount').textContent = list.length;
    const box = $('pendList');
    box.replaceChildren();
    list.forEach((it) => {
      const d = document.createElement('div'); d.className = 'pend';
      const t = document.createElement('div');
      const b = document.createElement('b'); b.textContent = it.label;
      const s = document.createElement('s'); s.textContent = String(it.old).slice(0, 24);
      t.append(b, s, document.createTextNode(' → ' + String(it.value).slice(0, 24)));
      const h = document.createElement('div'); h.className = 'small muted'; h.textContent = 'seen on ' + it.host;
      const a = document.createElement('div'); a.className = 'acts';
      [['Update', 'accept', 'primary'], ['Only ' + it.host, 'site', ''], ['Skip', 'dismiss', 'ghost']].forEach(([label, action, cls]) => {
        const x = document.createElement('button'); x.textContent = label; if (cls) x.className = cls;
        x.addEventListener('click', async () => { await rpc('resolvePending', { id: it.id, action: action }); refresh(); });
        a.append(x);
      });
      d.append(t, h, a); box.append(d);
    });
  }

  function say(t) { $('msg').textContent = t; }

  $('master').addEventListener('change', async (e) => { await rpc('setSettings', { patch: { enabled: e.target.checked } }); refresh(); });
  $('siteSwitch').addEventListener('change', async (e) => { await rpc('toggleSite', { host: host, disabled: !e.target.checked }); refresh(); });
  $('siteMode').addEventListener('change', async (e) => {
    if (!host) return;
    await rpc('setSiteRule', { host: host, mode: e.target.value });
    chrome.tabs.sendMessage(tab.id, { af: true, type: 'cfgChanged' }).catch(() => {});
    refresh();
  });
  $('siteProfile').addEventListener('change', async (e) => {
    if (!host) return;
    await rpc('setSiteRule', { host: host, profileId: e.target.value });
    chrome.tabs.sendMessage(tab.id, { af: true, type: 'cfgChanged' }).catch(() => {});
    refresh();
  });

  async function poke(type, formatMsg) {
    if (!tab) return;
    say('Working…');
    const reqId = Math.random().toString(36).slice(2, 10);
    const agg = { count: 0, unsure: 0, sensitivePending: 0, added: 0, changed: 0, locked: false, skipped: true, anyReply: false };
    const onMsg = (msg) => {
      if (!msg || !msg.afFrameResult || msg.reqId !== reqId || !msg.res) return;
      const r = msg.res;
      agg.anyReply = true;
      agg.count += r.count || 0;
      agg.unsure += r.unsure || 0;
      agg.sensitivePending += r.sensitivePending || 0;
      agg.added += r.added || 0;
      agg.changed += r.changed || 0;
      if (r.locked) agg.locked = true;
      if (r.previewed) agg.previewed = true;
      if (!r.skipped) agg.skipped = false;
    };
    chrome.runtime.onMessage.addListener(onMsg);
    try {
      const r0 = await chrome.tabs.sendMessage(tab.id, { af: true, type: type, reqId: reqId });
      await new Promise((res) => setTimeout(res, 220));
      if (!agg.anyReply && r0) onMsg({ afFrameResult: true, reqId: reqId, res: r0 });
      say(formatMsg(agg));
    } catch (e) {
      say('Couldn’t reach this page. Reload it once and try again.');
    } finally {
      chrome.runtime.onMessage.removeListener(onMsg);
    }
  }
  $('fillBtn').addEventListener('click', () => poke('fillNow', (r) => {
    if (r.locked) return 'Vault is locked. Unlock above first.';
    if (r.previewed) return 'Review planned fields on the page (' + r.count + ' ready).';
    if (!r.count && r.sensitivePending) return 'Confirm filling sensitive fields using the page pill.';
    if (!r.count) return 'Nothing matched on this page.';
    return 'Filled ' + r.count + (r.count === 1 ? ' field' : ' fields') + (r.unsure ? ' (' + r.unsure + ' unsure — highlighted).' : '.');
  }));
  $('learnBtn').addEventListener('click', async () => {
    await poke('learnNow', (r) => {
      if (r.locked) return 'Vault is locked. Unlock above first.';
      if (r.skipped) return 'Learning is paused on this page.';
      if (r.changed) return 'Check the page to confirm ' + r.changed + (r.changed === 1 ? ' update.' : ' updates.');
      if (r.added) return 'Saved ' + r.added + (r.added === 1 ? ' field.' : ' fields.');
      if (r.count) return 'Everything on this page already matches.';
      return 'Nothing to learn on this page.';
    });
    setTimeout(refresh, 400);
  });

  $('unlockForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('unlockErr').textContent = '';
    try { await rpc('unlock', { passphrase: $('pass').value }); $('pass').value = ''; refresh(); }
    catch (err) { $('unlockErr').textContent = err.message; }
  });
  $('pendClear').addEventListener('click', async () => { await rpc('clearPending'); refresh(); });
  $('manage').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
  $('encSetup').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });

  init().catch((e) => { say(e.message); });
})();
