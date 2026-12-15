/*
 * FillOnce - storage layer. Runs ONLY in the service worker.
 * All reads/writes from content scripts, popup and options go through the message API in background.js,
 * so there is exactly one writer and one lock.
 *
 * Layout in chrome.storage.local:
 *   settings : plain object
 *   vault    : { v:1, enc:false, data }  or  { v:1, enc:true, salt, iv, ct }   (AES-GCM, PBKDF2-SHA256 200k)
 * The derived key (when encrypted) lives only in chrome.storage.session, which is cleared when the browser
 * closes and is not readable from content scripts.
 */
'use strict';
if (typeof AFF === 'undefined' && typeof require === 'function') {
  globalThis.AFF = require('./fields.js');
}

const SITE_ONLY = new Set(['username']);
const DEFAULT_SETTINGS = {
  enabled: true,
  autoLearn: true,
  askBeforeUpdate: true,
  askNewSites: true,
  previewBeforeFill: true,
  fillMode: 'focus', // focus | auto | manual
  showToasts: true,
  autoLockMinutes: 30,
  disabledSites: [],
  trustedSites: [],
  siteRules: {},
  ignoredFields: []
};

// ------------------------------------------------------------------ helpers
const uid = () => 'p_' + Math.random().toString(36).slice(2, 10);

function b64enc(buf) {
  const a = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64dec(str) {
  const s = atob(str);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}

let _chain = Promise.resolve();
function withLock(fn) {
  const run = _chain.then(() => fn());
  _chain = run.catch(() => {});
  return run;
}

// ------------------------------------------------------------------- crypto
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt, iterations: 200000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
async function exportRaw(key) { return b64enc(await crypto.subtle.exportKey('raw', key)); }
async function importRaw(raw) { return crypto.subtle.importKey('raw', b64dec(raw), 'AES-GCM', false, ['encrypt', 'decrypt']); }
async function encryptData(data, key, saltB64) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(JSON.stringify(data)));
  return { v: 1, enc: true, salt: saltB64, iv: b64enc(iv), ct: b64enc(ct) };
}
async function decryptVault(vault, key) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64dec(vault.iv) }, key, b64dec(vault.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function setSessionKey(key, mins) {
  const m = Number(mins) || 0;
  await chrome.storage.session.set({ vk: await exportRaw(key), vkExp: m > 0 ? Date.now() + m * 60000 : 0 });
}
async function sessionKey(autoLockMinutes) {
  const r = await chrome.storage.session.get(['vk', 'vkExp']);
  if (!r.vk) return null;
  if (r.vkExp && Date.now() > r.vkExp) {
    await chrome.storage.session.remove(['vk', 'vkExp']);
    return null;
  }
  const m = Number(autoLockMinutes) || 0;
  if (m > 0 && (!r.vkExp || r.vkExp - Date.now() < m * 30000)) {
    await chrome.storage.session.set({ vkExp: Date.now() + m * 60000 });
  }
  return importRaw(r.vk);
}

// --------------------------------------------------------------------- data
function emptyData() {
  const id = uid();
  return { activeProfile: id, profiles: { [id]: { name: 'Personal', fields: {}, sites: {} } }, pending: [] };
}

function sanitizeData(d) {
  const out = { activeProfile: '', profiles: {}, pending: [] };
  const profiles = d && typeof d.profiles === 'object' && d.profiles ? d.profiles : {};
  for (const [id, p] of Object.entries(profiles)) {
    if (!p || typeof p !== 'object') continue;
    const np = { name: String(p.name || 'Profile').slice(0, 40), fields: {}, sites: {} };
    for (const [k, f] of Object.entries(p.fields || {})) {
      if (f && typeof f.value === 'string' && f.value) {
        np.fields[String(k).slice(0, 80)] = {
          value: f.value.slice(0, 300), label: String(f.label || k).slice(0, 80), updated: Number(f.updated) || Date.now()
        };
      }
    }
    for (const [h, m] of Object.entries(p.sites || {})) {
      if (!m || typeof m !== 'object') continue;
      const nm = {};
      for (const [k, v] of Object.entries(m)) if (typeof v === 'string' && v) nm[String(k).slice(0, 80)] = v.slice(0, 300);
      if (Object.keys(nm).length) np.sites[String(h).slice(0, 120)] = nm;
    }
    out.profiles[String(id).slice(0, 40)] = np;
  }
  if (!Object.keys(out.profiles).length) return emptyData();
  out.activeProfile = out.profiles[d.activeProfile] ? d.activeProfile : Object.keys(out.profiles)[0];
  if (Array.isArray(d.pending)) {
    out.pending = d.pending.filter((x) => x && x.key && typeof x.value === 'string').slice(0, 30);
  }
  return out;
}

async function readVault() {
  const r = await chrome.storage.local.get('vault');
  return r.vault || null;
}

/** -> {data} | {locked:true} */
async function loadData(autoLockMinutes) {
  const vault = await readVault();
  if (!vault) return { data: emptyData(), fresh: true };
  if (!vault.enc) {
    const data = sanitizeData(vault.data);
    const cleaned = cleanupVault(data);
    return { data: data, migrated: cleaned };
  }
  const mins = autoLockMinutes !== undefined ? autoLockMinutes : (await getSettings()).autoLockMinutes;
  const key = await sessionKey(mins);
  if (!key) return { locked: true };
  try {
    const data = sanitizeData(await decryptVault(vault, key));
    const cleaned = cleanupVault(data);
    return { data: data, migrated: cleaned };
  } catch (e) { return { locked: true }; }
}

const LEGACY_JUNK_KEYS = new Set(['x:find-branch', 'x:you-student-or-teacher', 'x:student-or-teacher']);

/** Reconcile legacy custom entries that now map to canonical fields or derived values, without losing real user custom data. */
function cleanupVault(data) {
  let dirty = false;
  if (!data || !data.profiles) return false;
  for (const p of Object.values(data.profiles)) {
    if (!p || !p.fields) continue;
    for (const [k, f] of Object.entries(p.fields)) {
      if (!k.startsWith('x:') || !f || !f.value) continue;
      if (LEGACY_JUNK_KEYS.has(k)) { delete p.fields[k]; dirty = true; continue; }
      if (typeof AFF !== 'undefined' && AFF.classifyText) {
        const info = AFF.classifyText(f.label || k.slice(2).replace(/-/g, ' '));
        if (info && !info.custom && !SITE_ONLY.has(info.key)) {
          const cur = resolveKey(p, '', info.key);
          if (!cur) setField(p, info.key, info.label, f.value);
          delete p.fields[k];
          dirty = true;
        }
      }
    }
    if (p.fields.fullName && p.fields.firstName && p.fields.lastName) {
      const derived = ['firstName', 'middleName', 'lastName'].map((k) => (p.fields[k] || {}).value).filter(Boolean).join(' ');
      if (sameValue('fullName', p.fields.fullName.value, derived)) {
        delete p.fields.fullName;
        dirty = true;
      }
    }
  }
  return dirty;
}

async function saveData(data) {
  const vault = await readVault();
  if (vault && vault.enc) {
    const s = await getSettings();
    const key = await sessionKey(s.autoLockMinutes);
    if (!key) throw new Error('Vault is locked');
    await chrome.storage.local.set({ vault: await encryptData(data, key, vault.salt) });
  } else {
    await chrome.storage.local.set({ vault: { v: 1, enc: false, data: data } });
  }
}

async function getSettings() {
  const r = await chrome.storage.local.get('settings');
  return Object.assign({}, DEFAULT_SETTINGS, r.settings || {});
}
async function patchSettings(patch) {
  const cur = await getSettings();
  const next = Object.assign({}, cur);
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in patch) next[k] = patch[k];
  if (!['focus', 'auto', 'manual'].includes(next.fillMode)) next.fillMode = 'focus';
  next.askNewSites = next.askNewSites !== false;
  next.previewBeforeFill = next.previewBeforeFill !== false;
  const mins = Number(next.autoLockMinutes);
  next.autoLockMinutes = [0, 15, 30, 60].includes(mins) ? mins : 30;
  next.disabledSites = Array.from(new Set((next.disabledSites || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean)));
  next.trustedSites = Array.from(new Set((next.trustedSites || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean)));
  const disabledSet = new Set(next.disabledSites);
  const cleanRules = {};
  for (const [pat, r] of Object.entries(next.siteRules || {})) {
    const p = String(pat || '').trim().toLowerCase().slice(0, 120);
    if (!p || !r || typeof r !== 'object') continue;
    let mode = ['default', 'focus', 'manual', 'auto', 'strict', 'off'].includes(r.mode) ? r.mode : 'default';
    if ('disabledSites' in patch && !('siteRules' in patch) && mode === 'off' && !disabledSet.has(p)) {
      mode = 'default';
    }
    const profileId = r.profileId ? String(r.profileId).slice(0, 40) : '';
    if (mode !== 'default' || profileId) cleanRules[p] = { mode: mode, profileId: profileId };
  }
  next.siteRules = cleanRules;
  next.ignoredFields = Array.from(new Set((next.ignoredFields || []).map((s) => String(s).trim().slice(0, 80)).filter(Boolean)));
  await chrome.storage.local.set({ settings: next });
  if ('autoLockMinutes' in patch) {
    const sess = await chrome.storage.session.get('vk');
    if (sess.vk) await chrome.storage.session.set({ vkExp: next.autoLockMinutes > 0 ? Date.now() + next.autoLockMinutes * 60000 : 0 });
  }
  return next;
}

function hostMatches(host, pat) {
  if (!host || !pat) return false;
  if (pat.startsWith('*.')) {
    const base = pat.slice(2);
    return host === base || host.endsWith('.' + base);
  }
  return host === pat || host.endsWith('.' + pat);
}

function siteTrusted(settings, host) {
  host = String(host || '').toLowerCase();
  return (settings.trustedSites || []).some((s) => hostMatches(host, s));
}

function matchSiteRule(settings, host) {
  host = String(host || '').toLowerCase();
  let bestPat = '', bestRule = null;
  for (const [pat, r] of Object.entries((settings && settings.siteRules) || {})) {
    if (hostMatches(host, pat) && pat.length > bestPat.length) {
      bestPat = pat; bestRule = r;
    }
  }
  const disabled = (settings.disabledSites || []).some((s) => hostMatches(host, s));
  if (disabled) return { pattern: bestPat || host, mode: 'off', profileId: (bestRule && bestRule.profileId) || '' };
  return { pattern: bestPat, mode: (bestRule && bestRule.mode) || 'default', profileId: (bestRule && bestRule.profileId) || '' };
}

function siteDisabled(settings, host) {
  const r = matchSiteRule(settings, host);
  return r.mode === 'off';
}

function profileForHost(data, settings, host) {
  const r = matchSiteRule(settings, host);
  if (r.profileId && data.profiles[r.profileId]) return data.profiles[r.profileId];
  return activeProfile(data);
}

// ----------------------------------------------------------------- profiles
function activeProfile(data) { return data.profiles[data.activeProfile]; }

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] || '', last: parts.length > 1 ? parts[parts.length - 1] : '', middle: parts.length > 2 ? parts.slice(1, -1).join(' ') : '' };
}

function resolveKey(p, host, key) {
  const site = (p.sites[host] || {})[key];
  if (site) return site;
  const f = p.fields[key];
  if (f && f.value) return f.value;
  if (key === 'fullName') {
    const parts = ['firstName', 'middleName', 'lastName'].map((k) => (p.fields[k] || {}).value).filter(Boolean);
    if (parts.length) return parts.join(' ');
  }
  if (key === 'firstName' || key === 'lastName' || key === 'middleName') {
    const fn = (p.sites[host] || {}).fullName || (p.fields.fullName || {}).value;
    if (fn) {
      const s = splitName(fn);
      return key === 'firstName' ? s.first : key === 'lastName' ? s.last : s.middle;
    }
  }
  if (key === 'dobDay' || key === 'dobMonth' || key === 'dobYear') {
    const dob = (p.sites[host] || {}).dob || (p.fields.dob || {}).value;
    if (dob && /^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      const [y, m, d] = dob.split('-');
      return key === 'dobDay' ? d : key === 'dobMonth' ? m : y;
    }
  }
  return '';
}

function resolveAll(p, host) {
  const keys = new Set([].concat(Object.keys(p.fields), Object.keys(p.sites[host] || {}), ['fullName', 'firstName', 'middleName', 'lastName', 'dobDay', 'dobMonth', 'dobYear']));
  const out = {};
  for (const k of keys) { const v = resolveKey(p, host, k); if (v) out[k] = v; }
  return out;
}

/** Map normalized custom signatures -> best saved custom field for cross-domain phrasing variants. */
function resolveCustomAliases(p, host) {
  const aliases = {};
  if (typeof AFF === 'undefined' || !AFF.customNorm) return aliases;
  const siteMap = p.sites[host] || {};
  for (const [k, f] of Object.entries(p.fields)) {
    if (!k.startsWith('x:') || !f || !f.value) continue;
    const sig = AFF.customNorm(k);
    if (!sig) continue;
    const v = siteMap[k] || f.value;
    const ts = Number(f.updated) || 0;
    if (!aliases[sig] || ts >= aliases[sig].updated) {
      aliases[sig] = { key: k, label: f.label || k, value: v, updated: ts };
    }
  }
  for (const [k, v] of Object.entries(siteMap)) {
    if (!k.startsWith('x:') || !v) continue;
    const sig = AFF.customNorm(k);
    if (sig && !aliases[sig]) aliases[sig] = { key: k, label: k.slice(2).replace(/-/g, ' '), value: v, updated: 0 };
  }
  return aliases;
}

/** Filter vault values down strictly to the keys, custom signatures, and matching role options actually present on the active form. */
function selectFillPayload(p, host, settings, req) {
  req = req || {};
  const ignored = new Set((settings && settings.ignoredFields) || []);
  const all = resolveAll(p, host);
  const allAliases = resolveCustomAliases(p, host);
  const values = {};
  const aliases = {};
  const reqKeys = Array.isArray(req.keys) ? req.keys : null;
  const reqNorms = Array.isArray(req.norms) ? req.norms : null;

  if (!reqKeys) {
    for (const [k, v] of Object.entries(all)) if (!ignored.has(k)) values[k] = v;
  } else {
    for (const k of reqKeys) {
      if (ignored.has(k)) continue;
      if (all[k]) { values[k] = all[k]; continue; }
      if (k === 'x:phone-country-code' && typeof AFF !== 'undefined' && AFF.derivePhoneCode) {
        const dc = AFF.derivePhoneCode(all.phone, all.country);
        if (dc) values[k] = dc;
      }
    }
  }

  if (!reqNorms) {
    for (const [sig, hit] of Object.entries(allAliases)) if (hit && !ignored.has(hit.key)) aliases[sig] = hit;
  } else {
    for (const sig of reqNorms) {
      const hit = allAliases[sig];
      if (hit && !ignored.has(hit.key)) aliases[sig] = hit;
    }
  }

  let roleMatched = false;
  if (all.jobTitle && Array.isArray(req.roleOpts) && req.roleOpts.length && typeof AFF !== 'undefined' && AFF.matchOptionItem) {
    for (const opts of req.roleOpts) {
      const m = AFF.matchOptionItem(opts, all.jobTitle, 'jobTitle', false);
      if (m && !m.fuzzy) { roleMatched = true; values.jobTitle = all.jobTitle; break; }
    }
  }
  return { values: values, aliases: aliases, roleMatched: roleMatched };
}

function findMatchingCustomKey(p, host, key) {
  if (!key.startsWith('x:') || p.fields[key] || (p.sites[host] || {})[key]) return key;
  if (typeof AFF === 'undefined' || !AFF.customNorm) return key;
  const sig = AFF.customNorm(key);
  if (!sig) return key;
  let best = '', bestTs = -1;
  for (const [k, f] of Object.entries(p.fields)) {
    if (!k.startsWith('x:') || !f || !f.value) continue;
    if (AFF.customNorm(k) === sig && (f.updated || 0) >= bestTs) { best = k; bestTs = f.updated || 0; }
  }
  if (best) return best;
  for (const k of Object.keys(p.sites[host] || {})) {
    if (k.startsWith('x:') && AFF.customNorm(k) === sig) return k;
  }
  return key;
}

function setField(p, key, label, value) {
  p.fields[key] = { value: String(value).slice(0, 300), label: String(label || key).slice(0, 80), updated: Date.now() };
}
function setSite(p, host, key, value) {
  (p.sites[host] = p.sites[host] || {})[key] = String(value).slice(0, 300);
}

function normForCompare(key, v) {
  v = String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (key === 'phone') return v.replace(/\D/g, '').slice(-10);
  return v;
}
function sameValue(key, a, b) { return normForCompare(key, a) === normForCompare(key, b); }

function pushPending(data, host, changes) {
  const ids = [];
  for (const c of changes) {
    const existing = data.pending.find((x) => x.host === host && x.key === c.key && x.value === c.value);
    if (existing) { existing.ts = Date.now(); ids.push(existing.id); continue; }
    const id = uid();
    data.pending.unshift({ id: id, host: host, key: c.key, label: c.label, old: c.old, value: c.value, ts: Date.now() });
    ids.push(id);
  }
  data.pending = data.pending.slice(0, 30);
  return ids;
}

/** Check whether a new unqualified custom field duplicates an existing canonical field's value. */
function matchesExistingCanonicalValue(p, host, label, value) {
  const norm = normForCompare('', value);
  if (!norm || norm.length < 4 || norm === 'yes' || norm === 'no' || norm === 'true' || norm === 'false') return false;
  if (typeof AFF !== 'undefined' && AFF.isQualifiedLabel && AFF.isQualifiedLabel(label)) return false;
  const vals = resolveAll(p, host);
  for (const [k, v] of Object.entries(vals)) {
    if (k.startsWith('x:') || SITE_ONLY.has(k)) continue;
    if (sameValue(k, v, value)) return true;
  }
  return false;
}

/** Core of "learn from submit". Mutates data; returns what happened. */
function learnEntries(data, host, entries, settings, defer, provisional) {
  const p = profileForHost(data, settings, host);
  const ignored = new Set((settings && settings.ignoredFields) || []);
  const res = { added: [], changed: [], applied: [], same: 0 };
  for (const e of entries) {
    if (!e || typeof e.key !== 'string' || typeof e.value !== 'string' || !e.value) continue;
    if (ignored.has(e.key) || e.key === 'dobDay' || e.key === 'dobMonth' || e.key === 'dobYear') continue;
    const key = findMatchingCustomKey(p, host, e.key);
    if (ignored.has(key)) continue;
    const label = (p.fields[key] && p.fields[key].label) || e.label || e.key;
    const siteOnly = SITE_ONLY.has(key);
    const cur = siteOnly ? (p.sites[host] || {})[key] : resolveKey(p, host, key);
    if (!cur) {
      if (key.startsWith('x:') && matchesExistingCanonicalValue(p, host, label, e.value)) {
        res.same++;
        continue;
      }
      if (siteOnly) setSite(p, host, key, e.value); else setField(p, key, label, e.value);
      res.added.push({ key: key, label: label, value: e.value, scope: siteOnly ? 'site' : 'global', undo: true });
      continue;
    }
    if (sameValue(key, cur, e.value)) { res.same++; continue; }
    if (siteOnly) {
      setSite(p, host, key, e.value);
      res.added.push({ key: key, label: label, value: e.value, scope: 'site', undo: false });
      continue;
    }
    const change = { key: key, label: label, old: cur, value: e.value };
    if (!settings.askBeforeUpdate) {
      setField(p, key, label, e.value);
      res.applied.push(change);
    } else {
      res.changed.push(change);
    }
  }
  if (p.fields.fullName && p.fields.firstName && p.fields.lastName) {
    const derived = ['firstName', 'middleName', 'lastName'].map((k) => (p.fields[k] || {}).value).filter(Boolean).join(' ');
    if (sameValue('fullName', p.fields.fullName.value, derived)) delete p.fields.fullName;
  }
  if (res.changed.length && (defer || provisional)) {
    const ids = pushPending(data, host, res.changed);
    if (defer) res.changed = [];
    else res.changed.forEach((c, idx) => { c.id = ids[idx]; });
  }
  return res;
}

// -------------------------------------------------------------------- vault
async function enableEncryption(pass) {
  if (String(pass || '').length < 8) throw new Error('Use a passphrase with at least 8 characters.');
  const vault = await readVault();
  if (vault && vault.enc) throw new Error('Already encrypted.');
  const data = vault ? sanitizeData(vault.data) : emptyData();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(pass, salt);
  const s = await getSettings();
  await chrome.storage.local.set({ vault: await encryptData(data, key, b64enc(salt)) });
  await setSessionKey(key, s.autoLockMinutes);
}

async function unlock(pass) {
  const vault = await readVault();
  if (!vault || !vault.enc) return;
  const key = await deriveKey(pass, b64dec(vault.salt));
  try { await decryptVault(vault, key); } catch (e) { throw new Error('Wrong passphrase.'); }
  const s = await getSettings();
  await setSessionKey(key, s.autoLockMinutes);
}

async function disableEncryption() {
  const L = await loadData();
  if (L.locked) throw new Error('Unlock first.');
  await chrome.storage.local.set({ vault: { v: 1, enc: false, data: L.data } });
  await chrome.storage.session.remove(['vk', 'vkExp']);
}

async function changePassphrase(oldPass, newPass) {
  if (String(newPass || '').length < 8) throw new Error('Use a passphrase with at least 8 characters.');
  const vault = await readVault();
  if (!vault || !vault.enc) throw new Error('Vault is not encrypted.');
  const oldKey = await deriveKey(oldPass, b64dec(vault.salt));
  let data;
  try { data = await decryptVault(vault, oldKey); } catch (e) { throw new Error('Current passphrase is wrong.'); }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(newPass, salt);
  const s = await getSettings();
  await chrome.storage.local.set({ vault: await encryptData(data, key, b64enc(salt)) });
  await setSessionKey(key, s.autoLockMinutes);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { emptyData, sanitizeData, cleanupVault, resolveKey, resolveAll, resolveCustomAliases, selectFillPayload, findMatchingCustomKey, setField, setSite, learnEntries, pushPending, DEFAULT_SETTINGS, siteDisabled, siteTrusted, matchSiteRule, profileForHost };
}
