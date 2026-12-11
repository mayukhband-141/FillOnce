/* FillOnce - content script: learns from forms you submit, fills them elsewhere. */
(() => {
  'use strict';
  if (window.__fillonce) return;
  window.__fillonce = true;

  const AFF = window.AFF;
  // Use hostname for normal URLs; fall back to a stable key for file:// and other schemes.
  const HOST = location.hostname.toLowerCase() || (location.protocol === 'file:' ? 'local-file' : location.protocol.replace(':', '').toLowerCase() || 'unknown');
  const CROSS_FRAME = AFF.isCrossOriginFrame ? AFF.isCrossOriginFrame() : false;
  const SUBMITISH = /submit|save|continue|next|register|sign ?up|checkout|pay|place order|send|apply|book|proceed|confirm|update|create|join|finish|done|enroll|subscribe/i;

  let cfgPromise = null;
  let cfgVal = null;
  let sessionSiteAllowed = false;
  let confirmOpen = false;
  let lastGesture = 0;
  let lastClickTarget = null;
  let lastClickTime = 0;
  let lastListboxTrigger = null;
  let scanTimer = null;
  let idleTimer = null;
  const attempted = new WeakSet();
  const wired = new WeakSet();
  const dirty = new Set(); // elements edited/toggled by user since last flush
  const unsureEls = new Map(); // highlightEl -> { outline, prio, offset, offsetPrio, title, hadTitle, ctrlEls }

  // ------------------------------------------------------------------ rpc
  function rpc(type, payload) {
    return new Promise((resolve) => {
      try {
        if (!chrome.runtime || !chrome.runtime.id) return resolve(null);
        chrome.runtime.sendMessage(Object.assign({ af: true, type: type }, payload || {}), (r) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(r && r.ok ? r : null);
        });
      } catch (e) { resolve(null); }
    });
  }
  function getCfg(fresh) {
    if (fresh || (cfgVal && cfgVal.locked)) { cfgPromise = null; cfgVal = null; }
    if (!cfgPromise) cfgPromise = rpc('getConfig', { host: HOST }).then((r) => (cfgVal = r));
    return cfgPromise;
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && (ch.vault || ch.settings)) { cfgPromise = null; cfgVal = null; }
      if (area === 'session') { cfgPromise = null; cfgVal = null; }
    });
  } catch (e) { /* storage not reachable */ }

  // ------------------------------------------------------------------- UI
  const UI = (() => {
    let host = null, shadow = null, toastEl = null, pillEl = null, timer = null;
    const CSS = `
      :host{all:initial}
      .wrap{position:fixed;right:16px;bottom:16px;display:flex;flex-direction:column;gap:8px;align-items:flex-end;
        font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;z-index:2147483647}
      .toast{background:#111827;color:#f9fafb;border-radius:12px;padding:12px 14px;max-width:340px;min-width:220px;
        box-shadow:0 10px 30px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.08)}
      .t{font-weight:600;margin-bottom:2px}
      .l{color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .l s{color:#94a3b8}
      .b{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
      button{font:inherit;cursor:pointer;border:0;border-radius:8px;padding:6px 10px;background:#374151;color:#f9fafb}
      button.p{background:#10b981;color:#052e22;font-weight:600}
      button:hover{filter:brightness(1.12)}
      .pill{background:#10b981;color:#052e22;font-weight:600;border-radius:999px;padding:9px 14px;box-shadow:0 6px 18px rgba(0,0,0,.3)}
      @media (prefers-reduced-motion:no-preference){.toast{animation:in .18s ease-out}@keyframes in{from{transform:translateY(8px);opacity:0}}}
    `;
    function ensure() {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.setAttribute('data-fillonce', '');
      shadow = host.attachShadow({ mode: 'closed' });
      const st = document.createElement('style');
      st.textContent = CSS;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      shadow.append(st, wrap);
      (document.body || document.documentElement).append(host);
      toastEl = null; pillEl = null;
    }
    const wrapEl = () => shadow.querySelector('.wrap');
    function hide() { clearTimeout(timer); confirmOpen = false; if (toastEl) { toastEl.remove(); toastEl = null; } }
    function show(o) {
      ensure(); hide();
      const el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      const t = document.createElement('div'); t.className = 't'; t.textContent = o.title; el.append(t);
      (o.lines || []).forEach((ln) => {
        const d = document.createElement('div'); d.className = 'l';
        if (typeof ln === 'string') d.textContent = ln;
        else {
          d.append(document.createTextNode(ln.label + ': '));
          const s = document.createElement('s'); s.textContent = ln.old; d.append(s, document.createTextNode(' → ' + ln.value));
        }
        el.append(d);
      });
      if (o.buttons && o.buttons.length) {
        const b = document.createElement('div'); b.className = 'b';
        o.buttons.forEach((bt) => {
          const x = document.createElement('button');
          x.textContent = bt.label; if (bt.primary) x.className = 'p';
          x.addEventListener('click', (e) => { e.stopPropagation(); hide(); bt.run && bt.run(); });
          b.append(x);
        });
        el.append(b);
      }
      wrapEl().prepend(el);
      toastEl = el;
      if (o.ttl) timer = setTimeout(() => { hide(); o.onExpire && o.onExpire(); }, o.ttl);
    }
    function pill(text, run) {
      ensure();
      if (!pillEl) {
        pillEl = document.createElement('button');
        pillEl.className = 'pill';
        pillEl.addEventListener('click', (e) => { e.stopPropagation(); pillEl._run && pillEl._run(); });
        wrapEl().append(pillEl);
      }
      pillEl.textContent = text; pillEl._run = run;
    }
    function hidePill() { if (pillEl) { pillEl.remove(); pillEl = null; } }
    return { show: show, hide: hide, pill: pill, hidePill: hidePill };
  })();

  function flash(el) {
    const prev = el.style.getPropertyValue('outline');
    const prio = el.style.getPropertyPriority('outline');
    el.style.setProperty('outline', '2px solid rgba(16,185,129,.7)', 'important');
    setTimeout(() => { if (prev) el.style.setProperty('outline', prev, prio); else el.style.removeProperty('outline'); }, 1600);
  }

  function markUnsure(el, reason, groupEls) {
    if (!el) return;
    if (!unsureEls.has(el)) {
      unsureEls.set(el, {
        outline: el.style.getPropertyValue('outline'),
        prio: el.style.getPropertyPriority('outline'),
        offset: el.style.getPropertyValue('outline-offset'),
        offsetPrio: el.style.getPropertyPriority('outline-offset'),
        hadTitle: el.hasAttribute('title'),
        title: el.getAttribute('title') || '',
        groupEls: groupEls || [el]
      });
    }
    el.style.setProperty('outline', '2px dashed #f59e0b', 'important');
    el.style.setProperty('outline-offset', '1px', 'important');
    el.setAttribute('title', 'FillOnce (unsure: ' + reason + ') — please verify');
  }

  function unmarkUnsure(el) {
    if (!el) return;
    for (const [hEl, st] of Array.from(unsureEls.entries())) {
      if (hEl !== el && !hEl.contains(el) && !(st.groupEls && st.groupEls.some((g) => g === el || (g.contains && g.contains(el))))) continue;
      unsureEls.delete(hEl);
      if (st.outline) hEl.style.setProperty('outline', st.outline, st.prio); else hEl.style.removeProperty('outline');
      if (st.offset) hEl.style.setProperty('outline-offset', st.offset, st.offsetPrio); else hEl.style.removeProperty('outline-offset');
      if (st.hadTitle) hEl.setAttribute('title', st.title); else hEl.removeAttribute('title');
    }
  }

  function clearUnsure(items) {
    if (items) items.forEach((it) => unmarkUnsure(it.highlightEl || it.el));
    else Array.from(unsureEls.keys()).forEach(unmarkUnsure);
  }

  // ---------------------------------------------------------------- filling
  function controlsOf(scope) {
    const c = AFF.collectControls(scope || document);
    c.shadowRoots.forEach(wire);
    return c.controls;
  }

  function ctrlTouches(ctrl, node) {
    if (!node) return false;
    if (ctrl.el === node || ctrl.focusEl === node || (ctrl.el && ctrl.el.contains && ctrl.el.contains(node))) return true;
    return !!(ctrl.items && ctrl.items.some((it) => it.el === node || it.target === node || (it.target && it.target.contains && it.target.contains(node))));
  }

  function effectiveMode(cfg, ctx) {
    if (CROSS_FRAME) return 'manual';
    const sm = cfg && cfg.settings && cfg.settings.siteMode;
    if (sm === 'strict' || (sm === 'default' && ctx && ctx.strict)) return 'manual';
    if (sm && sm !== 'default') return sm;
    return (cfg && cfg.settings && cfg.settings.fillMode) || 'focus';
  }

  function inspectControls(controls, manual, skipNode, pageCtx, cfg) {
    const ignored = new Set((cfg && cfg.settings && cfg.settings.ignoredFields) || []);
    const out = [];
    for (const ctrl of controls) {
      const idEl = ctrl.focusEl || ctrl.el;
      if (skipNode && ctrl.kind !== 'text' && ctrl.kind !== 'select' && ctrlTouches(ctrl, skipNode)) continue;
      if (!manual && attempted.has(idEl)) continue;
      if (!AFF.isControlFillable(ctrl)) continue;
      if (!AFF.isControlEmpty(ctrl)) { attempted.add(idEl); continue; }
      const info = AFF.classifyControl(ctrl, pageCtx);
      const roleOpts = AFF.isRoleControl ? AFF.isRoleControl(ctrl) : null;
      const validInfo = info && !(info.custom && AFF.skipCustom(info)) && !ignored.has(info.key);
      if (!validInfo && !roleOpts) continue;
      const key = validInfo ? info.key : '';
      const norm = (validInfo && info.custom && AFF.customNorm) ? AFF.customNorm(key) : '';
      out.push({
        ctrl: ctrl, idEl: idEl, info: validInfo ? info : null, roleOpts: roleOpts,
        key: key, norm: norm, sensitive: !!(validInfo && info.sensitive),
        label: validInfo ? info.label : 'Role'
      });
    }
    return out;
  }

  function resolveItemFromPayload(it, pay, ignored) {
    if (it.info && pay.values && pay.values[it.key]) {
      const info = it.key === 'x:phone-country-code'
        ? Object.assign({}, it.info, { confidence: 'unsure', reason: 'derived calling code' })
        : it.info;
      return { info: info, value: pay.values[it.key] };
    }
    if (it.norm && pay.aliases && pay.aliases[it.norm]) {
      const hit = pay.aliases[it.norm];
      if (hit && hit.value && !ignored.has(hit.key)) {
        return {
          info: Object.assign({}, it.info, { key: hit.key, confidence: 'unsure', reason: 'matched "' + hit.label + '"' }),
          value: hit.value
        };
      }
    }
    if (it.roleOpts && pay.roleMatched && pay.values && pay.values.jobTitle) {
      const m = AFF.matchOptionItem(it.roleOpts, pay.values.jobTitle, 'jobTitle', false);
      if (m && !m.fuzzy) {
        return { info: { key: 'jobTitle', label: 'Job title', custom: false, sensitive: false, confidence: 'unsure', reason: 'matched Job title' }, value: pay.values.jobTitle };
      }
    }
    return null;
  }

  async function queryCounts(items) {
    if (!items.length) return { active: true, normalCount: 0, sensitiveCount: 0, labels: [], sensitiveLabels: [] };
    return rpc('countMatches', {
      host: HOST,
      items: items.map((x) => ({ key: x.key, norm: x.norm, sensitive: x.sensitive, label: x.label, isRole: !!x.roleOpts })),
      roleOpts: items.map((x) => x.roleOpts).filter(Boolean)
    });
  }

  function showSensitivePill(sensLabels) {
    if (!sensLabels || !sensLabels.length) return;
    UI.pill('Fill sensitive: ' + sensLabels.slice(0, 2).join(', '), () => fillFields(controlsOf(document), true, null, 0, [], true));
  }

  async function fillFields(controls, manual, skipNode, cascadeDepth, prevDone, includeSensitive) {
    const depth = cascadeDepth || 0;
    const cfg = await getCfg(manual);
    if (!cfg || !cfg.active || cfg.locked) return { count: 0, unsure: 0, locked: !!(cfg && cfg.locked) };
    const pageCtx = AFF.detectPageContext(HOST, document.title || '', controls);
    const items = inspectControls(controls, manual, skipNode, pageCtx, cfg);
    const targetItems = includeSensitive ? items : items.filter((x) => !x.sensitive);
    const sensItems = includeSensitive ? [] : items.filter((x) => x.sensitive);

    let pay = null;
    if (targetItems.length) {
      const keys = targetItems.map((x) => x.key).filter(Boolean);
      const norms = targetItems.map((x) => x.norm).filter(Boolean);
      const roleOpts = targetItems.map((x) => x.roleOpts).filter(Boolean);
      pay = await rpc('getFillData', { host: HOST, keys: keys, norms: norms, roleOpts: roleOpts });
    }

    const ignored = new Set((cfg.settings && cfg.settings.ignoredFields) || []);
    const done = [];
    if (pay && pay.active && !pay.locked && pay.values) {
      for (const it of targetItems) {
        const found = resolveItemFromPayload(it, pay, ignored);
        if (!found) continue;
        const prev = AFF.snapshotControl(it.ctrl);
        const r = await AFF.fillControl(it.ctrl, found.value, found.info);
        const cascadeWait = !r.ok && (it.ctrl.kind === 'select' || it.ctrl.kind === 'customselect') && (found.info.key === 'state' || found.info.key === 'city');
        if (!cascadeWait) attempted.add(it.idEl);
        if (r.ok) {
          const hEl = r.highlightEl || it.idEl;
          const gEls = it.ctrl.items ? it.ctrl.items.reduce((a, o) => a.concat([o.el, o.target]), [it.ctrl.el]) : [hEl];
          done.push({ ctrl: it.ctrl, el: it.idEl, highlightEl: hEl, prev: prev, unsure: r.unsure, key: found.info.key, label: found.info.label, reason: r.reason });
          if (r.unsure) markUnsure(hEl, r.reason, gEls); else flash(hEl);
        }
      }
    }

    let sensLabels = [];
    if (sensItems.length && depth === 0) {
      const cm = await queryCounts(sensItems);
      if (cm && cm.sensitiveCount > 0) sensLabels = cm.sensitiveLabels || [];
    }

    const allDone = (prevDone || []).concat(done);
    const unsureDone = allDone.filter((d) => d.unsure);
    if (done.length) {
      UI.hidePill();
      if (!cfg || cfg.settings.showToasts) {
        if (unsureDone.length) {
          const lines = unsureDone.slice(0, 3).map((u) => u.label + ' (' + u.reason + ')');
          if (unsureDone.length > 3) lines.push('+' + (unsureDone.length - 3) + ' more highlighted in amber');
          const btns = [{ label: 'Looks good', primary: true, run: () => clearUnsure(unsureDone) }];
          if (unsureDone.length < allDone.length) btns.push({ label: 'Undo unsure', run: () => undoFill(unsureDone) });
          btns.push({ label: unsureDone.length < allDone.length ? 'Undo all' : 'Undo', run: () => undoFill(allDone) });
          if (sensLabels.length) btns.push({ label: 'Fill ' + sensLabels[0], run: () => fillFields(controlsOf(document), true, null, 0, allDone, true) });
          UI.show({
            title: unsureDone.length === allDone.length
              ? 'Filled ' + allDone.length + (allDone.length === 1 ? ' field' : ' fields') + ' — please check'
              : 'Filled ' + allDone.length + ' fields (' + unsureDone.length + ' need a check)',
            lines: lines,
            buttons: btns,
            ttl: 12000
          });
        } else {
          const btns = [{ label: 'Undo', run: () => undoFill(allDone) }];
          if (sensLabels.length) btns.push({ label: 'Fill ' + sensLabels[0], run: () => fillFields(controlsOf(document), true, null, 0, allDone, true) });
          btns.push({ label: 'Dismiss' });
          UI.show({
            title: 'Filled ' + allDone.length + (allDone.length === 1 ? ' field' : ' fields'),
            buttons: btns,
            ttl: 6000
          });
        }
      }
      if (sensLabels.length) showSensitivePill(sensLabels);
    } else if (sensLabels.length && manual) {
      showSensitivePill(sensLabels);
    }

    const hasCascade = done.some((d) => d.key === 'country' || d.key === 'state');
    if (hasCascade && depth < 2) {
      setTimeout(() => { fillFields(controlsOf(document), manual, null, depth + 1, allDone, includeSensitive); }, 450);
    }
    return { count: done.length, unsure: done.filter((d) => d.unsure).length, sensitivePending: sensLabels.length, locked: !!(cfg && cfg.locked) };
  }

  function undoFill(items) {
    (items || []).forEach((f) => {
      unmarkUnsure(f.highlightEl || f.el);
      try { AFF.restoreControl(f.ctrl, f.prev); } catch (e) { /* element gone */ }
    });
  }

  async function refreshPill(ctx) {
    const cfg = await getCfg();
    const controls = controlsOf(document);
    const pageCtx = ctx || AFF.detectPageContext(HOST, document.title || '', controls);
    const mode = effectiveMode(cfg, pageCtx);
    const needsTrust = cfg && cfg.settings && cfg.settings.askNewSites && !cfg.settings.siteTrusted && !sessionSiteAllowed;
    if (!cfg || !cfg.active || cfg.locked || (mode !== 'manual' && !needsTrust)) return UI.hidePill();
    const items = inspectControls(controls, false, null, pageCtx, cfg);
    const cm = await queryCounts(items);
    if (!cm || cm.locked) return UI.hidePill();
    if (cm.normalCount > 0) {
      const prefix = CROSS_FRAME ? ('Fill on ' + HOST + '? ') : (pageCtx.strict ? 'Strict · ' : (needsTrust ? 'Allow & fill ' : 'Fill '));
      const label = CROSS_FRAME
        ? prefix + '(' + cm.normalCount + ')'
        : prefix + cm.normalCount + (cm.normalCount === 1 ? ' field' : ' fields');
      UI.pill(label, async () => {
        if (needsTrust && !CROSS_FRAME) {
          sessionSiteAllowed = true;
          await rpc('trustSite', { host: HOST });
          cfgPromise = null; cfgVal = null;
        }
        fillFields(controlsOf(document), true);
      });
    } else if (cm.sensitiveCount > 0) {
      showSensitivePill(cm.sensitiveLabels);
    } else {
      UI.hidePill();
    }
  }

  async function scan() {
    const controls = controlsOf(document);
    const cfg = await getCfg();
    if (!cfg || !cfg.active || cfg.locked) {
      UI.hidePill();
      if (cfg && cfg.locked) clearUnsure();
      return;
    }
    if (!controls.length) return;
    const pageCtx = AFF.detectPageContext(HOST, document.title || '', controls);
    const mode = effectiveMode(cfg, pageCtx);
    const needsTrust = cfg.settings.askNewSites && !cfg.settings.siteTrusted && !sessionSiteAllowed;
    if (mode === 'auto' && !needsTrust) await fillFields(controls, false);
    else if (mode === 'manual' || (mode === 'auto' && needsTrust)) await refreshPill(pageCtx);
    else UI.hidePill();
  }
  function scheduleScan(ms) { clearTimeout(scanTimer); scanTimer = setTimeout(scan, ms || 350); }

  // -------------------------------------------------------------- learning
  function buildControlEntry(ctrl, onlyCheckedSingleCb, ctx) {
    const info = AFF.classifyControl(ctrl, ctx);
    if (!info || info.sensitive) return null;
    const value = AFF.learnControl(ctrl, info, onlyCheckedSingleCb);
    return value ? { key: info.key, label: info.label, value: value } : null;
  }

  async function flush(reason, override) {
    clearTimeout(idleTimer);
    const manual = reason === 'manual';
    const defer = reason === 'unload' || reason === 'hidden';
    let list;
    if (override) {
      list = override;
    } else {
      list = [];
      if (dirty.size) {
        const dirtyNodes = Array.from(dirty);
        dirty.clear();
        const allCtrls = controlsOf(document);
        const pageCtx = AFF.detectPageContext(HOST, document.title || '', allCtrls);
        const cfg = cfgVal || (!defer ? await getCfg() : null);
        const sm = cfg && cfg.settings && cfg.settings.siteMode;
        if (!manual && (CROSS_FRAME || sm === 'strict' || (sm === 'default' && pageCtx.skipAutoLearn))) return { count: 0, skipped: true };
        for (const ctrl of allCtrls) {
          if (!dirtyNodes.some((n) => ctrlTouches(ctrl, n))) continue;
          const e = buildControlEntry(ctrl, false, pageCtx);
          if (e) list.push(e);
        }
      }
    }
    if (!list.length) return { count: 0 };
    const byKey = new Map();
    list.forEach((e) => byKey.set(e.key, e));
    if (byKey.has('dobDay') && byKey.has('dobMonth') && byKey.has('dobYear')) {
      const mNum = AFF.monthNumber ? AFF.monthNumber(byKey.get('dobMonth').value) : byKey.get('dobMonth').value;
      const iso = mNum ? AFF.parseDob(byKey.get('dobYear').value + '-' + mNum + '-' + byKey.get('dobDay').value) : '';
      if (iso) byKey.set('dob', { key: 'dob', label: 'Date of birth', value: iso });
    }
    const res = await rpc('learn', { host: HOST, entries: Array.from(byKey.values()), defer: defer, provisional: !defer, manual: manual });
    if (!res) return { count: list.length, skipped: true };
    if (res.skipped || defer) return { count: list.length, skipped: !!res.skipped, locked: !!res.locked };
    cfgPromise = null; cfgVal = null;

    const addedCount = (res.added || []).length + (res.applied || []).length;
    const changedCount = (res.changed || []).length;
    if (res.showToasts === false) return { count: list.length, added: addedCount, changed: changedCount, same: res.same || 0 };

    const undoable = res.added.filter((a) => a.undo);
    if (changedCount) {
      const changes = res.changed;
      const pendingIds = changes.map((c) => c.id).filter(Boolean);
      UI.show({
        title: 'Update your saved ' + (changes.length === 1 ? 'detail?' : 'details?'),
        lines: changes.slice(0, 3).map((c) => ({ label: c.label, old: String(c.old).slice(0, 22), value: String(c.value).slice(0, 22) })),
        buttons: [
          { label: 'Update', primary: true, run: () => rpc('applyUpdates', { host: HOST, updates: changes.map((c) => Object.assign({ scope: 'global' }, c)), pendingIds: pendingIds }) },
          { label: 'This site only', run: () => rpc('applyUpdates', { host: HOST, updates: changes.map((c) => Object.assign({ scope: 'site' }, c)), pendingIds: pendingIds }) },
          { label: 'Keep old', run: () => (pendingIds.length ? rpc('dismissPending', { ids: pendingIds }) : null) }
        ],
        ttl: 30000
      });
    } else if (addedCount) {
      const btns = undoable.length
        ? [{ label: 'Undo', run: () => rpc('undoAdded', { host: HOST, items: undoable.map((a) => ({ key: a.key, scope: a.scope })) }) }]
        : [];
      if (undoable.length === 1 && undoable[0].key.startsWith('x:')) {
        const key = undoable[0].key;
        btns.push({ label: 'Ignore field', run: () => rpc('ignoreField', { host: HOST, key: key, remove: true }) });
      }
      btns.push({ label: 'OK' });
      UI.show({
        title: 'Saved ' + addedCount + (addedCount === 1 ? ' field' : ' fields'),
        lines: [res.added.concat(res.applied).slice(0, 4).map((a) => a.label).join(', ')],
        buttons: btns,
        ttl: 6000
      });
    }
    return { count: list.length, added: addedCount, changed: changedCount, same: res.same || 0 };
  }

  function scheduleIdleFlush() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function tick() {
      const a = document.activeElement;
      if (a && AFF.isField(a)) { idleTimer = setTimeout(tick, 5000); return; }
      flush('idle');
    }, 15000);
  }

  async function learnAll() {
    const entries = [];
    const controls = controlsOf(document);
    const pageCtx = AFF.detectPageContext(HOST, document.title || '', controls);
    controls.forEach((ctrl) => {
      if (ctrl.kind === 'text' || ctrl.kind === 'select') {
        if (!AFF.visible(ctrl.el)) return;
      }
      const e = buildControlEntry(ctrl, true, pageCtx);
      if (e) entries.push(e);
    });
    if (!entries.length) {
      UI.show({ title: 'Nothing to learn here', lines: ['Fill in some fields first, then try again.'], buttons: [{ label: 'OK' }], ttl: 4000 });
      return { count: 0 };
    }
    return flush('manual', entries);
  }

  // --------------------------------------------------------------- listeners
  // Returns true for nodes that can hold user-entered/selected form values we may learn/fill.
  function isChoiceNode(el) {
    if (!el) return false;
    if (AFF.isField(el)) return true;
    if (el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox')) return true;
    // Custom widgets: radios/checkboxes/switches, listboxes/comboboxes/menus, and pressed buttons.
    return !!(el.closest && el.closest([
      '[role=radio]',
      '[role=checkbox]',
      '[role=switch]',
      '[role=listbox]',
      '[role=combobox]',
      '[role=option]',
      '[role=menuitemradio]',
      '[role=menuitemcheckbox]',
      '[aria-haspopup=listbox]',
      '[aria-haspopup=menu]',
      '[aria-pressed]'
    ].join(',')));
  }

  function wire(root) {
    if (wired.has(root)) return;
    wired.add(root);
    root.addEventListener('input', onUserEdit, true);
    root.addEventListener('change', onUserEdit, true);
    root.addEventListener('focusin', onFocusIn, true);
  }

  function onUserEdit(e) {
    if (!e.isTrusted) return;
    const el = (e.composedPath && e.composedPath()[0]) || e.target;
    if (!isChoiceNode(el)) return;
    if (!cfgVal) getCfg();
    unmarkUnsure(el);
    dirty.add(el);
    scheduleIdleFlush();
  }

  async function onFocusIn(e) {
    const el = (e.composedPath && e.composedPath()[0]) || e.target;
    if (!isChoiceNode(el)) return;
    if (Date.now() - lastGesture > 1000) return; // fill only after a real user gesture
    const cfg = await getCfg();
    if (!cfg || !cfg.active || cfg.locked) return;
    if (attempted.has(el) && AFF.isField(el) && !AFF.isEmpty(el)) return;
    const rn = el.getRootNode();
    const scope = el.form || (rn && rn.host ? rn : document);
    const controls = controlsOf(scope);
    const pageCtx = AFF.detectPageContext(HOST, document.title || '', controls);
    if (effectiveMode(cfg, pageCtx) === 'manual') return;
    const skipNode = (Date.now() - lastClickTime < 400) ? (lastClickTarget || el) : null;
    if (cfg.settings && cfg.settings.askNewSites && !cfg.settings.siteTrusted && !sessionSiteAllowed) {
      if (confirmOpen) return;
      const items = inspectControls(controls, false, skipNode, pageCtx, cfg);
      const cm = await queryCounts(items);
      if (!cm || cm.locked) return;
      if (cm.normalCount > 0) {
        confirmOpen = true;
        const preview = cm.labels.slice(0, 4).join(', ') + (cm.labels.length > 4 ? ' +' + (cm.labels.length - 4) + ' more' : '');
        UI.show({
          title: 'Fill details on ' + HOST + '?',
          lines: ['Ready: ' + preview],
          buttons: [
            { label: 'Allow & fill', primary: true, run: async () => { confirmOpen = false; sessionSiteAllowed = true; await rpc('trustSite', { host: HOST }); cfgPromise = null; cfgVal = null; fillFields(controls, false, skipNode); } },
            { label: 'Just once', run: () => { confirmOpen = false; sessionSiteAllowed = true; fillFields(controls, false, skipNode); } },
            { label: 'Block site', run: async () => { confirmOpen = false; await rpc('toggleSite', { host: HOST, disabled: true }); cfgPromise = null; cfgVal = null; UI.hidePill(); } }
          ],
          ttl: 15000,
          onExpire: () => { confirmOpen = false; }
        });
      } else if (cm.sensitiveCount > 0) {
        showSensitivePill(cm.sensitiveLabels);
      }
      return;
    }
    await fillFields(controls, false, skipNode);
  }

  window.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted) return;
    lastGesture = Date.now();
    lastClickTime = Date.now();
    lastClickTarget = (e.composedPath && e.composedPath()[0]) || e.target;
  }, true);
  ['keydown', 'touchstart'].forEach((t) =>
    window.addEventListener(t, (e) => { if (e.isTrusted) lastGesture = Date.now(); }, true));

  document.addEventListener('submit', () => flush('submit'), true);
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const raw = (e.composedPath && e.composedPath()[0]) || e.target;

    // Track the trigger for custom dropdown/combobox widgets so option clicks can be attributed to it.
    const lbTrig = raw && raw.closest && raw.closest('[role=listbox],[aria-haspopup=listbox],[aria-haspopup=menu],[role=combobox]');
    if (lbTrig && lbTrig.tagName !== 'INPUT' && lbTrig.tagName !== 'TEXTAREA') lastListboxTrigger = lbTrig;

    // Direct choice controls (radio/checkbox/switch/pressed pill).
    const choice = raw && raw.closest && raw.closest('[role=radio],[role=checkbox],[role=switch],[role=menuitemradio],[role=menuitemcheckbox],[aria-pressed]');
    if (choice) {
      unmarkUnsure(choice);
      dirty.add(choice);
      scheduleIdleFlush();
    } else if (raw && raw.closest && raw.closest('[role=option],[role=menuitemradio],[role=menuitemcheckbox]')) {
      // Option picked from a portal/custom popup: mark the trigger dirty so we learn the selected value.
      const combo = lastListboxTrigger || (document.activeElement && document.activeElement.closest && document.activeElement.closest('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=menu]'));
      const target = combo || raw.closest('[role=option],[role=menuitemradio],[role=menuitemcheckbox]');
      unmarkUnsure(target);
      dirty.add(target);
      scheduleIdleFlush();
    }

    // Learn on likely "submit/save/next" button clicks.
    if (!dirty.size) return;
    const b = raw && raw.closest && raw.closest('button,input[type=submit],input[type=button],[role=button],a');
    if (!b || b.hasAttribute('aria-pressed')) return;
    const label = (b.value || b.textContent || b.getAttribute('aria-label') || '').slice(0, 40);
    if (b.type === 'submit' || SUBMITISH.test(label)) setTimeout(() => flush('click'), 0);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.isTrusted && e.target && e.target.tagName === 'INPUT' && (dirty.size || AFF.readValue(e.target))) {
      if (AFF.isField(e.target) && AFF.readValue(e.target)) dirty.add(e.target);
      if (dirty.size) setTimeout(() => flush('enter'), 0);
    }
  }, true);
  window.addEventListener('pagehide', () => flush('unload'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush('hidden'); });
  wire(document);

  // Pick up fields added later (SPAs, steppers, modals, async option popups).
  const mo = new MutationObserver((muts) => {
    // Includes custom widget roles so combobox/listbox/switch UIs trigger a rescan.
    const sel = 'input,select,textarea,[role=radiogroup],[role=radio],[role=checkbox],[role=switch],[role=listbox],[role=combobox],[role=option],[role=menu],[role=menuitemradio],[role=menuitemcheckbox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-pressed]';
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if ((n.matches && n.matches(sel)) || (n.querySelector && n.querySelector(sel))) {
          scheduleScan(500);
          return;
        }
      }
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('click', (e) => { if (e.isTrusted) scheduleScan(700); }, true);

  // ------------------------------------------------------ commands from UI
  chrome.runtime.onMessage.addListener((msg, sender, send) => {
    if (!msg || !msg.af) return;
    if (msg.type === 'fillNow') {
      fillFields(controlsOf(document), true).then((r) => {
        if (msg.reqId) { try { chrome.runtime.sendMessage({ afFrameResult: true, reqId: msg.reqId, res: r }).catch(() => {}); } catch (e) { /* ignore */ } }
        send(r);
      });
      return true;
    }
    if (msg.type === 'learnNow') {
      learnAll().then((r) => {
        if (msg.reqId) { try { chrome.runtime.sendMessage({ afFrameResult: true, reqId: msg.reqId, res: r }).catch(() => {}); } catch (e) { /* ignore */ } }
        send(r);
      });
      return true;
    }
    if (msg.type === 'cfgChanged') {
      cfgPromise = null; cfgVal = null;
      scan();
      return;
    }
    if (msg.type === 'getContext') {
      send(AFF.detectPageContext(HOST, document.title || '', controlsOf(document)));
      return;
    }
    if (msg.type === 'ping') { send({ fields: controlsOf(document).length }); return; }
  });

  // first pass (only talks to the background if the page has fields)
  if (controlsOf(document).length) scan();
})();
