// Themed dropdowns. The native <select> stays in the page as the source of truth
// (value, options, "change" events), so filtering code does not know about this.
// The visible control is an ARIA select-only combobox with a listbox that is
// attached to <body>, so no container can clip it.
(() => {
  const PROTO = HTMLSelectElement.prototype;
  const CHEVRON =
    '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
  const controls = new Map(); // select -> trigger button
  let open = null; // { select, button, active }
  let typed = '',
    typedAt = 0;
  let refocus = null; // id of a select whose view is being redrawn after a choice

  const list = document.createElement('div');
  list.className = 'dd-pop';
  list.id = 'dd-list';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  list.addEventListener('mousedown', (e) => e.preventDefault()); // focus stays on the trigger
  document.body.append(list);

  const set = (node, name, value) => node.getAttribute(name) !== value && node.setAttribute(name, value);

  function labelOf(select) {
    const own = select.getAttribute('aria-label');
    if (own) return own;
    const label = select.labels?.[0];
    return label?.querySelector('span')?.textContent.trim() || '';
  }

  // Copies the state of the native select to the visible control.
  function sync(select) {
    const button = controls.get(select);
    if (!button) return;
    const text = select.options[select.selectedIndex]?.textContent.trim() || '';
    const value = button.firstElementChild;
    if (value.textContent !== text) value.textContent = text;
    set(button, 'aria-label', labelOf(select));
    set(button, 'title', text);
    if (button.disabled !== select.disabled) button.disabled = select.disabled;
  }

  function enhance(select) {
    if (controls.has(select) || select.multiple || select.size > 1) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `dd ${select.className}`.trim();
    button.setAttribute('role', 'combobox');
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    if (select.id) button.id = `${select.id}-dd`;
    button.innerHTML = `<span class="dd-value"></span>${CHEVRON}`;
    select.classList.add('dd-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.after(button);
    controls.set(select, button);
    // Setting the value from code does not fire DOM mutations.
    for (const key of ['value', 'selectedIndex']) {
      const native = Object.getOwnPropertyDescriptor(PROTO, key);
      Object.defineProperty(select, key, {
        configurable: true,
        get: () => native.get.call(select),
        set: (next) => {
          native.set.call(select, next);
          sync(select);
        },
      });
    }
    select.addEventListener('change', () => sync(select));
    select.addEventListener('focus', () => button.focus()); // e.g. a click on its <label>
    button.addEventListener('click', (e) => {
      e.preventDefault();
      if (open?.button === button) close();
      else show(select);
    });
    button.addEventListener('keydown', (e) => keydown(e, select));
    button.addEventListener('keyup', (e) => e.key === ' ' && e.preventDefault());
    button.addEventListener('blur', () => open?.button === button && close());
    sync(select);
    if (refocus && select.id === refocus && document.activeElement === document.body) button.focus();
  }

  const enabled = (select) => [...select.options].map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);

  function show(select, start) {
    close();
    const button = controls.get(select);
    if (!button || select.disabled || !select.options.length) return;
    button.focus(); // not automatic on every touch browser
    open = { select, button, active: start ?? Math.max(0, select.selectedIndex) };
    list.setAttribute('aria-label', labelOf(select));
    list.replaceChildren(
      ...[...select.options].map((option, i) => {
        const item = document.createElement('div');
        item.className = 'dd-option';
        item.id = `dd-option-${i}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(i === select.selectedIndex));
        if (option.disabled) item.setAttribute('aria-disabled', 'true');
        item.textContent = option.textContent.trim();
        item.addEventListener('click', () => !option.disabled && choose(i));
        item.addEventListener('mousemove', () => mark(i, false));
        return item;
      }),
    );
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', list.id);
    place();
    mark(open.active);
  }

  function close() {
    if (!open) return;
    const { button } = open;
    open = null;
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-controls');
    button.removeAttribute('aria-activedescendant');
  }

  function mark(index, scroll = true) {
    if (!open) return;
    open.active = index;
    [...list.children].forEach((item, i) => item.classList.toggle('active', i === index));
    const item = list.children[index];
    if (!item) return;
    open.button.setAttribute('aria-activedescendant', item.id);
    if (!scroll) return;
    // Scroll the list only, never the page.
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
  }

  function choose(index) {
    if (!open) return;
    const { select, button } = open;
    close();
    if (index === select.selectedIndex) return;
    select.selectedIndex = index;
    if (select.id) {
      refocus = select.id;
      setTimeout(() => (refocus = null), 4000);
    }
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    if (button.isConnected) button.focus();
  }

  // Below the trigger when it fits, otherwise above; always inside the screen.
  function place() {
    if (!open) return;
    const rect = open.button.getBoundingClientRect();
    const view = window.visualViewport;
    const width = document.documentElement.clientWidth,
      height = view?.height ?? window.innerHeight;
    if (rect.bottom < 0 || rect.top > height) return close();
    list.style.maxHeight = '';
    list.style.minWidth = `${Math.min(rect.width, width - 16)}px`;
    list.style.maxWidth = `${width - 16}px`;
    const wanted = Math.min(list.scrollHeight + 2, 320);
    const below = height - rect.bottom - 12,
      above = rect.top - 12;
    const up = below < wanted && above > below;
    const max = Math.max(96, Math.min(320, up ? above : below));
    list.style.maxHeight = `${max}px`;
    list.style.left = `${Math.max(8, Math.min(rect.left, width - list.offsetWidth - 8))}px`;
    list.style.top = `${up ? Math.max(8, rect.top - 6 - list.offsetHeight) : rect.bottom + 6}px`;
  }

  // Type-ahead: letters typed in quick succession form a prefix.
  function search(select, key) {
    const now = Date.now();
    typed = now - typedAt > 700 ? key : typed + key;
    typedAt = now;
    const indexes = enabled(select);
    const from = open ? open.active : select.selectedIndex;
    const repeated = [...typed].every((c) => c === typed[0]);
    const prefix = (repeated ? typed[0] : typed).toLowerCase();
    const order = [...indexes.filter((i) => i > from - (repeated ? 0 : 1)), ...indexes];
    return order.find((i) => select.options[i].textContent.trim().toLowerCase().startsWith(prefix));
  }

  function keydown(event, select) {
    const { key } = event;
    const isOpen = open?.select === select;
    const indexes = enabled(select);
    if (!indexes.length) return;
    const printable = key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (printable) {
      event.preventDefault();
      const found = search(select, key);
      if (!isOpen) show(select, found);
      else if (found !== undefined) mark(found);
      return;
    }
    if (!isOpen) {
      if (!['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      show(select, key === 'Home' ? indexes[0] : key === 'End' ? indexes.at(-1) : undefined);
      return;
    }
    if (key === 'Tab') return choose(open.active); // focus then moves on as usual
    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (key === 'Enter' || key === ' ' || (key === 'ArrowUp' && event.altKey)) {
      event.preventDefault();
      return choose(open.active);
    }
    const at = Math.max(0, indexes.indexOf(open.active));
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[key];
    const next =
      key === 'Home'
        ? indexes[0]
        : key === 'End'
          ? indexes.at(-1)
          : step
            ? indexes[Math.max(0, Math.min(indexes.length - 1, at + step))]
            : undefined;
    if (next === undefined) return;
    event.preventDefault();
    mark(next);
  }

  document.addEventListener('pointerdown', (e) => {
    if (open && !list.contains(e.target) && !open.button.contains(e.target)) close();
  });
  addEventListener('scroll', (e) => open && e.target !== list && place(), true);
  addEventListener('resize', place);
  window.visualViewport?.addEventListener('resize', place);

  let queued = false;
  function refresh() {
    queued = false;
    for (const select of controls.keys()) if (!select.isConnected) controls.delete(select);
    if (open && !open.button.isConnected) close();
    document.querySelectorAll('select').forEach(enhance);
    controls.forEach((_, select) => sync(select));
  }
  // Views are redrawn with innerHTML and translated in place.
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(refresh);
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-label', 'disabled', 'selected', 'label'],
  });
  refresh();
})();
