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
  let openingPreview = false;
  let pillForced = false;
  let lastGesture = 0;
  let lastClickTarget = null;
  let lastClickTime = 0;
  let lastListboxTrigger = null;
  let scanTimer = null;
  let idleTimer = null;
  const attempted = new WeakSet();
  const dismissedScopes = new WeakSet();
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
    let host = null, shadow = null, toastEl = null, pillEl = null, modalEl = null, keyHandler = null, timer = null;
    const CSS = `
      :host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;isolation:isolate}
      .wrap{position:fixed;top:auto;left:auto;right:16px;bottom:16px;margin:0;padding:0;border:0;background:transparent;overflow:visible;
        display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:none;
        font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;z-index:2147483647}
      .toast{background:#111827;color:#f9fafb;border-radius:12px;padding:12px 14px;max-width:340px;min-width:220px;
        box-shadow:0 10px 30px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.08);pointer-events:auto}
      .t{font-weight:600;margin-bottom:2px}
      .l{color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .l s{color:#94a3b8}
      .b{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
      button{font:inherit;cursor:pointer;border:0;border-radius:8px;padding:6px 10px;background:#374151;color:#f9fafb;transition:filter .12s,opacity .12s}
      button.p{background:#10b981;color:#052e22;font-weight:600}
      button.d{background:rgba(239,68,68,.18);color:#fca5a5}
      button.g{background:transparent;color:#94a3b8;padding:4px 8px}
      button:disabled{opacity:.45;cursor:not-allowed}
      button:hover:not(:disabled){filter:brightness(1.12)}
      .pill{background:#10b981;color:#052e22;font-weight:600;border-radius:999px;padding:9px 14px;box-shadow:0 6px 18px rgba(0,0,0,.3);pointer-events:auto}
      dialog.overlay{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;padding:16px;box-sizing:border-box;
        background:rgba(15,23,42,.52);backdrop-filter:blur(4px);color:#f8fafc;pointer-events:auto;z-index:2147483647;
        font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
      dialog.overlay[open]{display:flex;align-items:center;justify-content:center}
      dialog.overlay::backdrop{background:transparent}
      .modal{background:#0f172a;color:#f8fafc;width:min(480px,100%);max-height:min(82vh,600px);border-radius:16px;
        border:1px solid rgba(148,163,184,.2);box-shadow:0 24px 60px rgba(0,0,0,.55);display:flex;flex-direction:column;overflow:hidden}
      .mh{padding:14px 16px 10px;border-bottom:1px solid rgba(148,163,184,.14);display:flex;flex-direction:column;gap:8px}
      .mh-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .mt{font-size:15px;font-weight:650;color:#f8fafc;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .chip{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(148,163,184,.16);color:#cbd5e1}
      .chip.warn{background:rgba(245,158,11,.18);color:#fcd34d}
      .link{margin-left:auto;background:transparent;color:#34d399;padding:2px 6px;font-size:12px;font-weight:600}
      .mlist{padding:10px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:6px}
      .mdiv{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:#94a3b8;margin-top:6px}
      .mrow{display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border-radius:10px;background:rgba(30,41,59,.75);
        border:1px solid rgba(148,163,184,.12);cursor:pointer;transition:border-color .12s,background .12s}
      .mrow:hover{border-color:rgba(16,185,129,.45);background:rgba(30,41,59,.95)}
      .mrow input[type=checkbox]{margin:3px 0 0;accent-color:#10b981;width:15px;height:15px;flex-shrink:0;cursor:pointer}
      .mrow-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
      .mrow-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .mrow-lbl{font-weight:600;color:#e2e8f0}
      .badge{font-size:10.5px;font-weight:600;padding:1px 6px;border-radius:6px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .badge.unsure{background:rgba(245,158,11,.2);color:#fbbf24}
      .badge.sens{background:rgba(244,63,94,.2);color:#fda4af}
      .mrow-val{color:#94a3b8;font-size:12.5px;word-break:break-word}
      .mrow.on .mrow-val{color:#cbd5e1}
      .mf{padding:12px 16px;border-top:1px solid rgba(148,163,184,.14);display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;background:#0b1220}
      .mf .spacer{margin-right:auto}
      @media (prefers-reduced-motion:no-preference){
        .toast{animation:in .18s ease-out}
        .modal{animation:pop .16s ease-out}
        @keyframes in{from{transform:translateY(8px);opacity:0}}
        @keyframes pop{from{transform:scale(.96);opacity:0}}
      }
    `;
    function ensure() {
      const root = document.documentElement || document.body;
      if (host && host.isConnected) {
        // Keep FillOnce host at the end of <html> so CSS z-index stays above portals appended later.
        if (!modalEl && root && root.lastElementChild !== host) root.append(host);
        return;
      }
      host = document.createElement('div');
      host.setAttribute('data-fillonce', '');
      shadow = host.attachShadow({ mode: 'closed' });
      const st = document.createElement('style');
      st.textContent = CSS;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      if ('showPopover' in wrap) wrap.setAttribute('popover', 'manual');
      shadow.append(st, wrap);
      if (root) root.append(host);
      toastEl = null; pillEl = null; modalEl = null;
    }
    const wrapEl = () => shadow && shadow.querySelector('.wrap');
    function syncWrapLayer() {
      const w = wrapEl();
      if (!w || !w.showPopover) return;
      if (toastEl || pillEl) {
        try { if (w.matches(':popover-open')) w.hidePopover(); } catch (e) { /* ignore */ }
        try { w.showPopover(); } catch (e) { /* ignore */ }
      } else {
        try { if (w.matches(':popover-open')) w.hidePopover(); } catch (e) { /* ignore */ }
      }
    }
    function hide() { clearTimeout(timer); if (!modalEl) confirmOpen = false; if (toastEl) { toastEl.remove(); toastEl = null; syncWrapLayer(); } }
    function hidePreview() {
      if (keyHandler) { window.removeEventListener('keydown', keyHandler, true); keyHandler = null; }
      if (modalEl) {
        try { if (modalEl.open && modalEl.close) modalEl.close(); } catch (e) { /* ignore */ }
        modalEl.remove();
        modalEl = null;
      }
      confirmOpen = false;
    }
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
      syncWrapLayer();
      if (o.ttl) timer = setTimeout(() => { hide(); o.onExpire && o.onExpire(); }, o.ttl);
    }
    function preview(o) {
      hide(); hidePreview(); hidePill(); ensure();
      confirmOpen = true;
      const overlay = document.createElement('dialog');
      overlay.className = 'overlay';
      const modal = document.createElement('div');
      modal.className = 'modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', o.title || 'Review autofill');

      const mh = document.createElement('div'); mh.className = 'mh';
      const top = document.createElement('div'); top.className = 'mh-top';
      const h = document.createElement('h2'); h.className = 'mt'; h.textContent = o.title;
      const xBtn = document.createElement('button'); xBtn.type = 'button'; xBtn.className = 'g'; xBtn.textContent = '✕';
      xBtn.setAttribute('aria-label', 'Close');
      top.append(h, xBtn);

      const meta = document.createElement('div'); meta.className = 'meta';
      if (o.profileName) {
        const c = document.createElement('span'); c.className = 'chip'; c.textContent = 'Profile: ' + o.profileName; meta.append(c);
      }
      if (o.ctxLabel && o.ctxCategory !== 'general') {
        const c = document.createElement('span');
        c.className = 'chip' + (o.ctxCategory === 'banking' || o.ctxCategory === 'app' ? ' warn' : '');
        c.textContent = o.ctxLabel;
        meta.append(c);
      }
      const toggleBtn = document.createElement('button'); toggleBtn.type = 'button'; toggleBtn.className = 'link';
      meta.append(toggleBtn);
      mh.append(top, meta);

      const list = document.createElement('div'); list.className = 'mlist';
      const items = o.items || [];
      const normal = items.filter((it) => !it.sensitive);
      const sens = items.filter((it) => it.sensitive);
      const rowRefs = [];

      const renderRows = (arr) => {
        arr.forEach((it) => {
          const row = document.createElement('label');
          row.className = 'mrow' + (it.checked ? ' on' : '');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = !!it.checked;
          const body = document.createElement('div'); body.className = 'mrow-body';
          const rTop = document.createElement('div'); rTop.className = 'mrow-top';
          const lbl = document.createElement('span'); lbl.className = 'mrow-lbl'; lbl.textContent = it.info.label;
          rTop.append(lbl);
          if (it.sensitive) {
            const b = document.createElement('span'); b.className = 'badge sens'; b.textContent = 'Sensitive'; rTop.append(b);
          } else if (it.unsure) {
            const b = document.createElement('span'); b.className = 'badge unsure'; b.textContent = 'Check · ' + (it.reason || 'review'); rTop.append(b);
          }
          const valEl = document.createElement('div'); valEl.className = 'mrow-val';
          const updateVal = () => {
            it.checked = cb.checked;
            row.classList.toggle('on', cb.checked);
            valEl.textContent = (it.sensitive && !cb.checked) ? o.mask(it.display) : it.display;
          };
          updateVal();
          cb.addEventListener('change', () => { updateVal(); syncCounts(); });
          body.append(rTop, valEl);
          row.append(cb, body);
          list.append(row);
          rowRefs.push({ item: it, cb: cb, updateVal: updateVal });
        });
      };

      renderRows(normal);
      if (sens.length) {
        const div = document.createElement('div'); div.className = 'mdiv'; div.textContent = 'Sensitive fields (opt-in)';
        list.append(div);
        renderRows(sens);
      }

      const mf = document.createElement('div'); mf.className = 'mf';
      const countButtons = [];
      (o.buttons || []).forEach((bt, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        if (bt.cls) btn.className = bt.cls;
        if (bt.spacer) btn.classList.add('spacer');
        btn.textContent = bt.countLabel ? bt.countLabel(0) : bt.label;
        btn.addEventListener('click', (e) => { e.stopPropagation(); hidePreview(); bt.run && bt.run(); });
        mf.append(btn);
        if (bt.countLabel) countButtons.push({ btn: btn, fn: bt.countLabel });
        if (idx === 0) btn._isFirst = true;
      });

      const syncCounts = () => {
        const selCount = items.filter((it) => it.checked).length;
        countButtons.forEach(({ btn, fn }) => {
          btn.textContent = fn(selCount);
          btn.disabled = selCount === 0;
        });
        const togglePool = normal.length ? normal : items;
        const allChecked = togglePool.every((it) => it.checked);
        toggleBtn.textContent = allChecked ? 'Uncheck all' : 'Select all';
      };

      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pool = normal.length ? normal : items;
        const targetState = !pool.every((it) => it.checked);
        rowRefs.forEach(({ item, cb, updateVal }) => {
          if (!normal.length || !item.sensitive) {
            cb.checked = targetState;
            updateVal();
          }
        });
        syncCounts();
      });

      const cancelNow = () => { hidePreview(); o.onCancel && o.onCancel(); };
      overlay.addEventListener('cancel', (e) => { e.preventDefault(); cancelNow(); });
      xBtn.addEventListener('click', (e) => { e.stopPropagation(); cancelNow(); });
      overlay.addEventListener('click', (e) => { if (e.target === overlay) cancelNow(); });
      modal.addEventListener('click', (e) => { e.stopPropagation(); });
      keyHandler = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelNow(); }
      };
      window.addEventListener('keydown', keyHandler, true);

      syncCounts();
      modal.append(mh, list, mf);
      overlay.append(modal);
      shadow.append(overlay);
      modalEl = overlay;
      try { overlay.showModal(); } catch (e) { overlay.setAttribute('open', ''); }
      const focusTarget = mf.querySelector('button.p') || mf.querySelector('button');
      if (focusTarget) try { focusTarget.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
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
      syncWrapLayer();
    }
    function hidePill() { if (pillEl) { pillEl.remove(); pillEl = null; syncWrapLayer(); } }
    return { show: show, hide: hide, preview: preview, hidePreview: hidePreview, pill: pill, hidePill: hidePill };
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
    if (ctrl.el === node || ctrl.focusEl === node || ctrl.inputEl === node || (ctrl.el && ctrl.el.contains && ctrl.el.contains(node))) return true;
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
    UI.pill('Fill sensitive: ' + sensLabels.slice(0, 2).join(', '), async () => {
      const cfg = await getCfg(true);
      if (cfg && cfg.settings && cfg.settings.previewBeforeFill !== false) {
        openPreview(controlsOf(document), { scope: document, manual: true, onlySensitive: true });
      } else {
        fillFields(controlsOf(document), true, null, 0, [], true);
      }
    });
  }

  function maskPreview(v) {
    const s = String(v || '').trim();
    if (!s || s.length <= 4) return '••••';
    return '•'.repeat(Math.min(8, s.length - 2)) + s.slice(-2);
  }

  function showFillToast(done, allDone, cfg, sensLabels, includeSensitive) {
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
          if (sensLabels.length && !includeSensitive) btns.push({ label: 'Fill ' + sensLabels[0], run: () => fillFields(controlsOf(document), true, null, 0, allDone, true) });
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
          if (sensLabels.length && !includeSensitive) btns.push({ label: 'Fill ' + sensLabels[0], run: () => fillFields(controlsOf(document), true, null, 0, allDone, true) });
          btns.push({ label: 'Dismiss' });
          UI.show({
            title: 'Filled ' + allDone.length + (allDone.length === 1 ? ' field' : ' fields'),
            buttons: btns,
            ttl: 6000
          });
        }
      }
      if (sensLabels.length && !includeSensitive) showSensitivePill(sensLabels);
    }
  }

  async function executeEntries(entries, opts) {
    opts = opts || {};
    const depth = opts.cascadeDepth || 0;
    const done = [];
    for (const it of entries) {
      const prev = AFF.snapshotControl(it.ctrl);
      const r = await AFF.fillControl(it.ctrl, it.rawValue, it.info);
      const cascadeWait = !r.ok && (it.ctrl.kind === 'select' || it.ctrl.kind === 'customselect' || it.ctrl.kind === 'combobox' || it.ctrl.kind === 'datalist') && (it.info.key === 'state' || it.info.key === 'city');
      if (!cascadeWait) attempted.add(it.idEl);
      if (r.ok) {
        const hEl = r.highlightEl || it.idEl;
        const gEls = it.ctrl.items ? it.ctrl.items.reduce((a, o) => a.concat([o.el, o.target]), [it.ctrl.el]) : [hEl];
        done.push({ ctrl: it.ctrl, el: it.idEl, highlightEl: hEl, prev: prev, unsure: r.unsure, key: it.info.key, label: it.info.label, reason: r.reason });
        if (r.unsure) markUnsure(hEl, r.reason, gEls); else flash(hEl);
      }
    }

    const allDone = (opts.prevDone || []).concat(done);
    const sensLabels = opts.sensLabels || [];
    if (done.length) {
      pillForced = false;
      showFillToast(done, allDone, opts.cfg, sensLabels, opts.includeSensitive);
    } else if (sensLabels.length && opts.manual) {
      showSensitivePill(sensLabels);
    }

    const hasCascade = done.some((d) => d.key === 'country' || d.key === 'state');
    if (hasCascade && depth < 2) {
      setTimeout(() => {
        fillFields(controlsOf(document), opts.manual, null, depth + 1, allDone, opts.includeSensitive, opts.approvedKeys, opts.excludedEls);
      }, 450);
    }
    return { count: done.length, unsure: done.filter((d) => d.unsure).length, sensitivePending: sensLabels.length, locked: !!(opts.cfg && opts.cfg.locked) };
  }

  async function fillFields(controls, manual, skipNode, cascadeDepth, prevDone, includeSensitive, approvedKeys, excludedEls) {
    const depth = cascadeDepth || 0;
    const cfg = await getCfg(manual);
    if (!cfg || !cfg.active || cfg.locked) return { count: 0, unsure: 0, locked: !!(cfg && cfg.locked) };
    const pageCtx = AFF.detectPageContext(HOST, document.title || '', controls);
    let items = inspectControls(controls, manual, skipNode, pageCtx, cfg);
    if (excludedEls) items = items.filter((x) => !excludedEls.has(x.idEl));
    if (approvedKeys) items = items.filter((x) => approvedKeys.has(x.key) || (x.norm && approvedKeys.has(x.norm)));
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
    const entries = [];
    if (pay && pay.active && !pay.locked && pay.values) {
      for (const it of targetItems) {
        const found = resolveItemFromPayload(it, pay, ignored);
        if (found) entries.push({ ctrl: it.ctrl, idEl: it.idEl, info: found.info, rawValue: found.value });
      }
    }

    let sensLabels = [];
    if (sensItems.length && depth === 0 && !approvedKeys) {
      const cm = await queryCounts(sensItems);
      if (cm && cm.sensitiveCount > 0) sensLabels = cm.sensitiveLabels || [];
    }

    return executeEntries(entries, {
      cfg: cfg,
      manual: manual,
      cascadeDepth: depth,
      prevDone: prevDone,
      includeSensitive: includeSensitive,
      sensLabels: sensLabels,
      approvedKeys: approvedKeys,
      excludedEls: excludedEls
    });
  }

  async function openPreview(controls, opts) {
    opts = opts || {};
    if (confirmOpen || openingPreview) return { previewed: false, count: 0 };
    openingPreview = true;
    try {
      const cfg = await getCfg(opts.manual);
      if (!cfg || !cfg.active || cfg.locked) return { previewed: false, count: 0, locked: !!(cfg && cfg.locked) };
      const pageCtx = AFF.detectPageContext(HOST, document.title || '', controls);
      const allItems = inspectControls(controls, opts.manual, opts.skipNode, pageCtx, cfg);
      const inspectSet = opts.onlySensitive ? allItems.filter((x) => x.sensitive) : allItems;
      if (!inspectSet.length) return { previewed: false, count: 0 };

      const keys = inspectSet.map((x) => x.key).filter(Boolean);
      const norms = inspectSet.map((x) => x.norm).filter(Boolean);
      const roleOpts = inspectSet.map((x) => x.roleOpts).filter(Boolean);
      const pay = await rpc('getFillData', { host: HOST, keys: keys, norms: norms, roleOpts: roleOpts });
      if (!pay || !pay.active || pay.locked || !pay.values) return { previewed: false, count: 0, locked: !!(pay && pay.locked) };

      const ignored = new Set((cfg.settings && cfg.settings.ignoredFields) || []);
      const plan = [];
      for (const it of inspectSet) {
        const found = resolveItemFromPayload(it, pay, ignored);
        if (!found) continue;
        const pv = AFF.previewControl ? AFF.previewControl(it.ctrl, found.value, found.info) : { ok: true, display: found.value, unsure: found.info.confidence === 'unsure', reason: found.info.reason || '' };
        if (!pv || !pv.ok) continue;
        plan.push({
          ctrl: it.ctrl,
          idEl: it.idEl,
          norm: it.norm,
          info: found.info,
          rawValue: found.value,
          display: pv.display,
          unsure: !!pv.unsure,
          reason: pv.reason || '',
          sensitive: it.sensitive,
          checked: opts.onlySensitive ? it.sensitive : !it.sensitive
        });
      }

      const normal = plan.filter((x) => !x.sensitive);
      const sens = plan.filter((x) => x.sensitive);
      if (!plan.length) {
        if (opts.manual) UI.show({ title: 'Nothing ready to fill', lines: ['No matching fields with saved values were found on this page.'], buttons: [{ label: 'OK' }], ttl: 3500 });
        return { previewed: false, count: 0 };
      }
      if (!opts.manual && !opts.onlySensitive && !normal.length && sens.length) {
        showSensitivePill(sens.map((x) => x.info.label));
        return { previewed: false, count: 0, sensitivePending: sens.length };
      }

      const needsTrust = cfg.settings && cfg.settings.askNewSites && !cfg.settings.siteTrusted && !sessionSiteAllowed;
      const runConfirmed = async () => {
        if (opts.scope) dismissedScopes.add(opts.scope);
        const chosen = plan.filter((x) => x.checked);
        const unchecked = plan.filter((x) => !x.checked);
        const excludedEls = new WeakSet();
        unchecked.forEach((x) => {
          excludedEls.add(x.idEl);
          if (!opts.manual && !x.sensitive) attempted.add(x.idEl);
        });
        if (!chosen.length) { refreshPill(pageCtx, true); return; }
        const approvedKeys = new Set();
        chosen.forEach((x) => {
          if (x.info && x.info.key) approvedKeys.add(x.info.key);
          if (x.norm) approvedKeys.add(x.norm);
        });
        const leftSens = plan.filter((x) => x.sensitive && !x.checked).map((x) => x.info.label);
        await executeEntries(chosen, {
          cfg: cfg,
          manual: opts.manual,
          cascadeDepth: 0,
          includeSensitive: chosen.some((x) => x.sensitive),
          sensLabels: leftSens,
          approvedKeys: approvedKeys,
          excludedEls: excludedEls
        });
      };

      const buttons = needsTrust ? [
        { label: 'Allow & fill', cls: 'p', countLabel: (n) => 'Allow & fill (' + n + ')', run: async () => { sessionSiteAllowed = true; await rpc('trustSite', { host: HOST }); cfgPromise = null; cfgVal = null; await runConfirmed(); } },
        { label: 'Just once', countLabel: (n) => 'Just once (' + n + ')', run: async () => { sessionSiteAllowed = true; await runConfirmed(); } },
        { label: 'Block site', cls: 'd spacer', run: async () => { pillForced = false; if (opts.scope) dismissedScopes.add(opts.scope); await rpc('toggleSite', { host: HOST, disabled: true }); cfgPromise = null; cfgVal = null; UI.hidePill(); } },
        { label: 'Cancel', cls: 'g', run: () => { if (opts.scope) dismissedScopes.add(opts.scope); refreshPill(pageCtx, true); } }
      ] : [
        { label: 'Cancel', cls: 'g', run: () => { if (opts.scope) dismissedScopes.add(opts.scope); refreshPill(pageCtx, true); } },
        { label: 'Fill selected', cls: 'p', countLabel: (n) => 'Fill ' + n + (n === 1 ? ' field' : ' fields'), run: runConfirmed }
      ];

      UI.preview({
        title: needsTrust ? ('Allow FillOnce on ' + HOST + '?') : ('Review autofill · ' + HOST),
        profileName: pay.profileName || cfg.profileName,
        ctxCategory: pageCtx.category,
        ctxLabel: pageCtx.label,
        items: plan,
        mask: maskPreview,
        buttons: buttons,
        onCancel: () => {
          if (opts.scope) dismissedScopes.add(opts.scope);
          refreshPill(pageCtx, true);
        }
      });
      return { previewed: true, count: plan.length };
    } finally {
      openingPreview = false;
    }
  }

  function undoFill(items) {
    (items || []).forEach((f) => {
      unmarkUnsure(f.highlightEl || f.el);
      try { AFF.restoreControl(f.ctrl, f.prev); } catch (e) { /* element gone */ }
    });
  }

  async function refreshPill(ctx, force) {
    if (force) pillForced = true;
    const cfg = await getCfg();
    const controls = controlsOf(document);
    const pageCtx = ctx || AFF.detectPageContext(HOST, document.title || '', controls);
    const mode = effectiveMode(cfg, pageCtx);
    const needsTrust = cfg && cfg.settings && cfg.settings.askNewSites && !cfg.settings.siteTrusted && !sessionSiteAllowed;
    if (!cfg || !cfg.active || cfg.locked || (!pillForced && mode !== 'manual' && !needsTrust)) return UI.hidePill();
    const items = inspectControls(controls, false, null, pageCtx, cfg);
    const cm = await queryCounts(items);
    if (!cm || cm.locked) return UI.hidePill();
    if (cm.normalCount > 0) {
      const prefix = CROSS_FRAME ? ('Fill on ' + HOST + '? ') : (pageCtx.strict ? 'Strict · ' : (needsTrust ? 'Allow & fill ' : 'Fill '));
      const label = CROSS_FRAME
        ? prefix + '(' + cm.normalCount + ')'
        : prefix + cm.normalCount + (cm.normalCount === 1 ? ' field' : ' fields');
      UI.pill(label, async () => {
        if (cfg.settings && cfg.settings.previewBeforeFill !== false) {
          openPreview(controlsOf(document), { scope: document, manual: true });
          return;
        }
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
    else if (mode === 'manual' || (mode === 'auto' && needsTrust) || pillForced) await refreshPill(pageCtx, pillForced);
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
    if (confirmOpen || openingPreview) return;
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
    if (cfg.settings && cfg.settings.previewBeforeFill !== false) {
      if (dismissedScopes.has(scope)) return;
      await openPreview(controls, { scope: scope, manual: false, skipNode: skipNode });
      return;
    }
    if (cfg.settings && cfg.settings.askNewSites && !cfg.settings.siteTrusted && !sessionSiteAllowed) {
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

  function resolvePopupTrigger(opt) {
    const box = opt.closest && opt.closest('[role=listbox],[role=menu],[role=tree]');
    if (box) {
      const rn = opt.getRootNode ? opt.getRootNode() : document;
      if (box.id && rn && rn.querySelector) {
        const esc = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(box.id) : box.id.replace(/["\\]/g, '\\$&');
        const owner = rn.querySelector('[aria-controls~="' + esc + '"],[aria-owns~="' + esc + '"]');
        if (owner) return owner;
      }
      const prev = box.previousElementSibling;
      if (prev && prev.matches && prev.matches('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-haspopup=true]')) return prev;
    }
    if (lastListboxTrigger && lastListboxTrigger.isConnected) return lastListboxTrigger;
    const ae = document.activeElement;
    if (ae && ae.closest) {
      const ac = ae.closest('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-haspopup=true]');
      if (ac) return ac;
    }
    return box || opt;
  }

  document.addEventListener('submit', () => flush('submit'), true);
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const raw = (e.composedPath && e.composedPath()[0]) || e.target;

    // Option picked from a custom popup/menu: resolve back to its owning trigger/combobox input.
    const opt = raw && raw.closest && raw.closest('[role=option],[role=menuitemradio],[role=menuitemcheckbox]');
    if (opt) {
      const target = resolvePopupTrigger(opt);
      unmarkUnsure(target);
      dirty.add(target);
      scheduleIdleFlush();
    } else {
      const trig = raw && raw.closest && raw.closest('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=menu],[aria-haspopup=true]');
      if (trig) lastListboxTrigger = trig;
      // Direct choice controls (radio/checkbox/switch/pressed pill).
      const choice = raw && raw.closest && raw.closest('[role=radio],[role=checkbox],[role=switch],[aria-pressed]');
      if (choice) {
        unmarkUnsure(choice);
        dirty.add(choice);
        scheduleIdleFlush();
      }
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
      (async () => {
        const cfg = !msg.reqId ? await getCfg(true) : null;
        if (!msg.reqId && cfg && cfg.settings && cfg.settings.previewBeforeFill !== false) {
          return openPreview(controlsOf(document), { scope: document, manual: true });
        }
        return fillFields(controlsOf(document), true);
      })().then((r) => {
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
