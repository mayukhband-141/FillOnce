/* FillOnce - service worker: the single owner of all stored data. */
'use strict';
importScripts('fields.js', 'store.js');

// ------------------------------------------------------------ message API
const H = {};

async function loadCleanData() {
  const L = await loadData();
  if (!L.locked && L.migrated && L.data) await saveData(L.data);
  return L;
}

function publicCfg(s, rule, host) {
  return {
    fillMode: s.fillMode,
    showToasts: s.showToasts,
    autoLearn: s.autoLearn,
    siteMode: rule.mode,
    ignoredFields: s.ignoredFields || [],
    askNewSites: s.askNewSites !== false,
    previewBeforeFill: s.previewBeforeFill !== false,
    siteTrusted: s.askNewSites === false || siteTrusted(s, host)
  };
}

H.getConfig = async (m) => {
  const s = await getSettings();
  const rule = matchSiteRule(s, m.host);
  if (!s.enabled || rule.mode === 'off') return { active: false };
  const L = await loadCleanData();
  if (L.locked) return { active: true, locked: true };
  const p = profileForHost(L.data, s, m.host);
  return {
    active: true, locked: false,
    profileName: p.name,
    settings: publicCfg(s, rule, m.host)
  };
};

H.countMatches = async (m) => {
  const s = await getSettings();
  const rule = matchSiteRule(s, m.host);
  if (!s.enabled || rule.mode === 'off') return { active: false, normalCount: 0, sensitiveCount: 0, labels: [], sensitiveLabels: [] };
  const L = await loadCleanData();
  if (L.locked) return { active: true, locked: true, normalCount: 0, sensitiveCount: 0, labels: [], sensitiveLabels: [] };
  const p = profileForHost(L.data, s, m.host);
  const items = Array.isArray(m.items) ? m.items : [];
  const keys = items.map((x) => x.key).filter(Boolean);
  const norms = items.map((x) => x.norm).filter(Boolean);
  const pay = selectFillPayload(p, m.host, s, { keys: keys, norms: norms, roleOpts: m.roleOpts || [] });
  let normalCount = 0, sensitiveCount = 0;
  const labels = [], sensitiveLabels = [];
  for (const it of items) {
    const hit = !!(pay.values[it.key] || (it.norm && pay.aliases[it.norm]) || (it.isRole && pay.roleMatched));
    if (!hit) continue;
    if (it.sensitive) {
      sensitiveCount++;
      if (it.label) sensitiveLabels.push(it.label);
    } else {
      normalCount++;
      if (it.label) labels.push(it.label);
    }
  }
  return { active: true, locked: false, normalCount: normalCount, sensitiveCount: sensitiveCount, labels: labels, sensitiveLabels: sensitiveLabels };
};

H.getFillData = async (m) => {
  const s = await getSettings();
  const rule = matchSiteRule(s, m.host);
  if (!s.enabled || rule.mode === 'off') return { active: false };
  const L = await loadCleanData();
  if (L.locked) return { active: true, locked: true };
  const p = profileForHost(L.data, s, m.host);
  const pay = selectFillPayload(p, m.host, s, m);
  return {
    active: true, locked: false,
    profileName: p.name,
    settings: publicCfg(s, rule, m.host),
    values: pay.values,
    aliases: pay.aliases,
    roleMatched: pay.roleMatched
  };
};

H.learn = async (m) => {
  const s = await getSettings();
  const rule = matchSiteRule(s, m.host);
  if (!s.enabled || rule.mode === 'off') return { skipped: true };
  if (!m.manual && (!s.autoLearn || rule.mode === 'strict')) return { skipped: true };
  const L = await loadData();
  if (L.locked) return { skipped: true, locked: true };
  const res = learnEntries(L.data, m.host, m.entries || [], s, !!m.defer, !!m.provisional);
  if (res.added.length || res.applied.length || res.changed.length || (m.defer && L.data.pending.length) || L.fresh || L.migrated) await saveData(L.data);
  return Object.assign(res, { showToasts: s.showToasts });
};

H.applyUpdates = async (m) => {
  const s = await getSettings();
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const p = profileForHost(L.data, s, m.host);
  for (const u of m.updates || []) {
    if (!u || !u.key || !u.value) continue;
    if (u.scope === 'site') setSite(p, m.host, u.key, u.value); else setField(p, u.key, u.label, u.value);
  }
  if (Array.isArray(m.pendingIds) && m.pendingIds.length) {
    const rm = new Set(m.pendingIds);
    L.data.pending = L.data.pending.filter((x) => !rm.has(x.id));
  }
  await saveData(L.data);
  return {};
};

H.undoAdded = async (m) => {
  const s = await getSettings();
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const p = profileForHost(L.data, s, m.host);
  for (const it of m.items || []) {
    if (it.scope === 'site') { if (p.sites[m.host]) delete p.sites[m.host][it.key]; } else delete p.fields[it.key];
  }
  await saveData(L.data);
  return {};
};

H.addPending = async (m) => {
  const L = await loadData();
  if (L.locked) return {};
  pushPending(L.data, m.host, m.changes || []);
  await saveData(L.data);
  return {};
};

H.getStatus = async (m) => {
  const vault = await readVault();
  const s = await getSettings();
  const L = await loadCleanData();
  const rule = matchSiteRule(s, m.host);
  const out = {
    encrypted: !!(vault && vault.enc), locked: !!L.locked, settings: s,
    siteDisabled: rule.mode === 'off', siteRule: rule,
    pending: [], fieldCount: 0, profileName: '', profiles: [], activeProfile: ''
  };
  if (L.data) {
    const p = profileForHost(L.data, s, m.host);
    out.pending = L.data.pending;
    out.fieldCount = Object.keys(p.fields).length;
    out.profileName = p.name;
    out.activeProfile = L.data.activeProfile;
    out.profiles = Object.entries(L.data.profiles).map(([id, pr]) => ({ id: id, name: pr.name }));
  }
  return out;
};

H.getAll = async () => {
  const vault = await readVault();
  const s = await getSettings();
  const L = await loadCleanData();
  return { encrypted: !!(vault && vault.enc), locked: !!L.locked, settings: s, data: L.data || null };
};

H.setField = async (m) => {
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const p = L.data.profiles[m.profileId] || activeProfile(L.data);
  const rawKey = String(m.key || '').slice(0, 80);
  if (!rawKey) throw new Error('Missing key');
  if (!String(m.value || '').trim()) delete p.fields[rawKey];
  else {
    const key = findMatchingCustomKey(p, '', rawKey);
    const label = (p.fields[key] && p.fields[key].label) || m.label;
    setField(p, key, label, String(m.value).trim());
  }
  await saveData(L.data);
  return {};
};

H.deleteField = async (m) => {
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const p = L.data.profiles[m.profileId] || activeProfile(L.data);
  delete p.fields[m.key];
  await saveData(L.data);
  return {};
};

H.deleteSiteField = async (m) => {
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const p = L.data.profiles[m.profileId] || activeProfile(L.data);
  if (p.sites[m.host]) {
    delete p.sites[m.host][m.key];
    if (!Object.keys(p.sites[m.host]).length) delete p.sites[m.host];
  }
  await saveData(L.data);
  return {};
};

H.profileOp = async (m) => {
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const d = L.data;
  const name = String(m.name || '').trim().slice(0, 40);
  if (m.op === 'create') {
    if (!name) throw new Error('Give the profile a name.');
    const id = uid();
    d.profiles[id] = { name: name, fields: {}, sites: {} };
    d.activeProfile = id;
  } else if (m.op === 'rename') {
    if (!name || !d.profiles[m.id]) throw new Error('Cannot rename.');
    d.profiles[m.id].name = name;
  } else if (m.op === 'delete') {
    if (Object.keys(d.profiles).length < 2) throw new Error('Keep at least one profile.');
    delete d.profiles[m.id];
    if (!d.profiles[d.activeProfile]) d.activeProfile = Object.keys(d.profiles)[0];
    const s = await getSettings();
    const rules = Object.assign({}, s.siteRules || {});
    let changedRules = false;
    for (const [pat, r] of Object.entries(rules)) {
      if (r && r.profileId === m.id) {
        if (r.mode && r.mode !== 'default') rules[pat] = { mode: r.mode, profileId: '' };
        else delete rules[pat];
        changedRules = true;
      }
    }
    if (changedRules) await patchSettings({ siteRules: rules });
  } else if (m.op === 'activate') {
    if (!d.profiles[m.id]) throw new Error('No such profile.');
    d.activeProfile = m.id;
  }
  await saveData(d);
  return {};
};

H.setSettings = async (m) => ({ settings: await patchSettings(m.patch || {}) });

H.toggleSite = async (m) => {
  const s = await getSettings();
  const host = String(m.host || '').toLowerCase();
  const set = new Set(s.disabledSites);
  const rules = Object.assign({}, s.siteRules || {});
  if (m.disabled) set.add(host); else {
    for (const e of Array.from(set)) if (host === e || host.endsWith('.' + e)) set.delete(e);
    for (const [pat, r] of Object.entries(rules)) {
      if (r && r.mode === 'off' && (host === pat || host.endsWith('.' + pat))) {
        if (r.profileId) rules[pat] = { mode: 'default', profileId: r.profileId };
        else delete rules[pat];
      }
    }
  }
  return { settings: await patchSettings({ disabledSites: Array.from(set), siteRules: rules }) };
};

H.setSiteRule = async (m) => {
  const s = await getSettings();
  const pat = String(m.pattern || m.host || '').trim().toLowerCase();
  if (!pat) throw new Error('Missing site pattern');
  const rules = Object.assign({}, s.siteRules || {});
  const cur = rules[pat] || { mode: 'default', profileId: '' };
  const mode = m.mode !== undefined ? m.mode : cur.mode;
  const profileId = m.profileId !== undefined ? m.profileId : cur.profileId;
  if (mode === 'default' && !profileId) delete rules[pat];
  else rules[pat] = { mode: mode, profileId: profileId };
  const disabled = new Set(s.disabledSites || []);
  if (mode === 'off') disabled.add(pat);
  else disabled.delete(pat);
  return { settings: await patchSettings({ siteRules: rules, disabledSites: Array.from(disabled) }) };
};

H.trustSite = async (m) => {
  const s = await getSettings();
  const host = String(m.host || '').trim().toLowerCase();
  if (!host) return {};
  const set = new Set(s.trustedSites || []);
  set.add(host);
  return { settings: await patchSettings({ trustedSites: Array.from(set) }) };
};

H.ignoreField = async (m) => {
  const s = await getSettings();
  const key = String(m.key || '').trim();
  if (!key) return {};
  const set = new Set(s.ignoredFields || []);
  set.add(key);
  if (m.remove) {
    const L = await loadData();
    if (!L.locked && L.data) {
      const p = L.data.profiles[m.profileId] || activeProfile(L.data);
      delete p.fields[key];
      await saveData(L.data);
    }
  }
  return { settings: await patchSettings({ ignoredFields: Array.from(set) }) };
};

H.resolvePending = async (m) => {
  const s = await getSettings();
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  const i = L.data.pending.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    const it = L.data.pending[i];
    const p = profileForHost(L.data, s, it.host);
    if (m.action === 'accept') setField(p, it.key, it.label, it.value);
    else if (m.action === 'site') setSite(p, it.host, it.key, it.value);
    L.data.pending.splice(i, 1);
    await saveData(L.data);
  }
  return {};
};

H.clearPending = async () => {
  const L = await loadData();
  if (L.locked) throw new Error('Vault is locked');
  L.data.pending = [];
  await saveData(L.data);
  return {};
};

H.dismissPending = async (m) => {
  const ids = new Set(m.ids || []);
  if (!ids.size) return {};
  const L = await loadData();
  if (L.locked) return {};
  L.data.pending = L.data.pending.filter((x) => !ids.has(x.id));
  await saveData(L.data);
  return {};
};

// ---- encryption
H.enableEncryption = async (m) => { await enableEncryption(m.passphrase); broadcastCfgReset(); return {}; };
H.unlock = async (m) => { await unlock(m.passphrase); broadcastCfgReset(); return {}; };
H.lockVault = async () => { await chrome.storage.session.remove(['vk', 'vkExp']); broadcastCfgReset(); return {}; };
H.disableEncryption = async () => { await disableEncryption(); broadcastCfgReset(); return {}; };
H.changePassphrase = async (m) => { await changePassphrase(m.oldPassphrase, m.newPassphrase); return {}; };

// ---- import / export / wipe
H.exportData = async () => {
  const L = await loadData();
  if (L.locked) throw new Error('Unlock first.');
  return { json: JSON.stringify({ format: 'fillonce-vault', version: 1, exported: new Date().toISOString(), data: L.data }, null, 2) };
};

H.importData = async (m) => {
  let parsed;
  try { parsed = JSON.parse(m.json); } catch (e) { throw new Error('That file is not valid JSON.'); }
  if (!parsed || parsed.format !== 'fillonce-vault' || !parsed.data) throw new Error('Not a FillOnce export.');
  const incoming = sanitizeData(parsed.data);
  const L = await loadData();
  if (L.locked) throw new Error('Unlock first.');
  if (m.mode === 'replace') {
    await saveData(incoming);
  } else {
    const cur = L.data;
    for (const [id, ip] of Object.entries(incoming.profiles)) {
      const mine = cur.profiles[id] || Object.values(cur.profiles).find((x) => x.name === ip.name);
      if (!mine) { cur.profiles[id] = ip; continue; }
      Object.assign(mine.fields, ip.fields);
      for (const [h, mm] of Object.entries(ip.sites)) mine.sites[h] = Object.assign(mine.sites[h] || {}, mm);
    }
    await saveData(cur);
  }
  return {};
};

H.wipe = async () => {
  await chrome.storage.local.remove(['vault']);
  await chrome.storage.session.remove(['vk', 'vkExp']);
  return {};
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.af || typeof msg.type !== 'string' || sender.id !== chrome.runtime.id) return;
  const h = H[msg.type];
  if (!h) { sendResponse({ ok: false, error: 'Unknown request' }); return; }
  withLock(() => h(msg, sender)).then(
    (r) => sendResponse(Object.assign({ ok: true }, r)),
    (e) => sendResponse({ ok: false, error: String((e && e.message) || e) })
  );
  return true; // async response
});

// ------------------------------------------------------------ UI plumbing
function tellTab(tabId, type) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { af: true, type: type }).catch(() => {});
}

function broadcastCfgReset() {
  try {
    chrome.tabs.query({}, (tabs) => {
      if (chrome.runtime.lastError || !tabs) return;
      for (const t of tabs) tellTab(t.id, 'cfgChanged');
    });
  } catch (e) { /* ignore */ }
}

chrome.commands.onCommand.addListener((cmd, tab) => { if (cmd === 'fill-page' && tab) tellTab(tab.id, 'fillNow'); });

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'fo-fill', title: 'FillOnce: fill this page', contexts: ['page', 'editable'] });
    chrome.contextMenus.create({ id: 'fo-learn', title: 'FillOnce: learn from this page', contexts: ['page', 'editable'] });
  });
  refreshBadge();
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  if (info.menuItemId === 'fo-fill') tellTab(tab.id, 'fillNow');
  if (info.menuItemId === 'fo-learn') tellTab(tab.id, 'learnNow');
});

let _badgeTimer = null;
function refreshBadge() {
  clearTimeout(_badgeTimer);
  _badgeTimer = setTimeout(async () => {
    try {
      const L = await withLock(() => loadData());
      let text = '', color = '#d97706';
      if (L.locked) { text = '🔒'; color = '#6b7280'; }
      else if (L.data && L.data.pending.length) text = String(L.data.pending.length);
      await chrome.action.setBadgeText({ text: text });
      await chrome.action.setBadgeBackgroundColor({ color: color });
    } catch (e) { /* ignore */ }
  }, 150);
}
chrome.storage.onChanged.addListener(refreshBadge);
chrome.runtime.onStartup.addListener(refreshBadge);
