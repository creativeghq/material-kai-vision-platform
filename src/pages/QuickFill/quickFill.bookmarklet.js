(() => {
  const APP = '__APP_ORIGIN__';
  const KEY = '__materialsHubQuickFill';
  const post = (m) => { try { window[KEY].win.postMessage({ quickFill: 1, ...m }, APP); } catch { /* closed */ } };
  const focused = () => {
    let el = document.activeElement;
    for (;;) {
      let inner = el?.shadowRoot?.activeElement;
      try { if (!inner && el?.tagName === 'IFRAME') inner = el.contentDocument?.activeElement; } catch { /* another site */ }
      if (!inner) return el;
      el = inner;
    }
  };
  const skip = ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'color', 'range', 'hidden'];
  const canFill = (el) => !!el?.isConnected && !el.disabled && !el.readOnly
    && ((el.tagName === 'INPUT' && !skip.includes(el.type)) || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  const describe = () => {
    const el = window[KEY].el;
    if (!canFill(el)) {
      return { type: 'target', editable: false, embedded: el?.tagName === 'IFRAME', selection: String(getSelection() ?? '').trim().slice(0, 5000) };
    }
    const byId = (ids) => (ids ?? '').split(/\s+/).map((i) => (i && el.ownerDocument.getElementById(i)?.textContent) || '').join(' ');
    const name = [el.labels?.[0]?.textContent, el.getAttribute('aria-label'), byId(el.getAttribute('aria-labelledby')), el.placeholder, el.name]
      .map((s) => (s ?? '').replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
    return { type: 'target', editable: true, name: name.slice(0, 40) };
  };
  const insert = async (text) => {
    const el = window[KEY].el;
    if (!canFill(el)) return false;
    const doc = el.ownerDocument;
    const view = doc.defaultView;
    const changed = () => ['input', 'change'].forEach((t) => el.dispatchEvent(new view.Event(t, { bubbles: true, composed: true })));
    if (el.tagName === 'SELECT') {
      const want = text.trim().toLowerCase();
      const label = (o) => o.textContent.trim().toLowerCase();
      const all = [...el.options];
      const pick = all.find((o) => label(o) === want || o.value.toLowerCase() === want) ?? all.find((o) => o.value && label(o).includes(want));
      if (!pick) return false;
      el.value = pick.value;
      changed();
      return true;
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      let value = el.tagName === 'INPUT' ? text.replace(/\s*\n\s*/g, ' ').trim() : text;
      const set = (v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); changed(); };
      if (el.type === 'date') {
        const d = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
        if (d) value = `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`;
        set(value);
        return el.value === value;
      }
      const before = el.value;
      el.focus();
      if (doc.execCommand('insertText', false, value) && el.value !== before) return true;
      const at = el.selectionStart ?? before.length;
      const next = before.slice(0, at) + value + before.slice(el.selectionEnd ?? at);
      set(next);
      return el.value === next;
    }
    const before = el.textContent;
    el.focus();
    const data = new view.DataTransfer();
    data.setData('text/plain', text);
    const unhandled = el.dispatchEvent(new view.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
    if (!unhandled) {
      for (let i = 0; i < 10; i++) {
        if (el.textContent !== before) return true;
        await new Promise((r) => setTimeout(r, 30));
      }
    }
    return doc.execCommand('insertText', false, text) && el.textContent !== before;
  };
  const at = focused();
  if (!window[KEY]) {
    window[KEY] = {};
    addEventListener('message', async (e) => {
      if (e.origin !== APP || e.source !== window[KEY].win || e.data?.quickFill !== 1) return;
      if (e.data.type === 'hello') post(describe());
      if (e.data.type === 'fill' && typeof e.data.text === 'string') post({ type: 'filled', id: e.data.id, ok: await insert(e.data.text).catch(() => false) });
    });
    document.addEventListener('focusin', () => {
      const el = focused();
      if (canFill(el) && el !== window[KEY].el) { window[KEY].el = el; post(describe()); }
    }, true);
  }
  window[KEY].el = at;
  const w = 400;
  const h = Math.min(640, screen.availHeight - 80);
  const left = Math.max(0, screenX + outerWidth - w - 40);
  window[KEY].win = open(`${APP}/quick-fill?window=1&redirect=${encodeURIComponent('/quick-fill?window=1')}`, 'materialshub-quick-fill', `popup,width=${w},height=${h},left=${left},top=${screenY + 80}`);
  if (!window[KEY].win) alert('Allow pop-ups for this site to use Quick Fill.');
})();
