function ensureCsrfHiddenFields() {
  const csrfTokenMeta = document.querySelector('meta[name="csrf-token"]');
  if (!(csrfTokenMeta instanceof HTMLMetaElement) || !csrfTokenMeta.content) {
    return;
  }

  const forms = document.querySelectorAll('form[method="post"], form[method="POST"]');
  forms.forEach((form) => {
    if (!(form instanceof HTMLFormElement)) {
      return;
    }

    let csrfInput = form.querySelector('input[name="_csrf"]');
    if (!(csrfInput instanceof HTMLInputElement)) {
      csrfInput = document.createElement('input');
      csrfInput.type = 'hidden';
      csrfInput.name = '_csrf';
      form.appendChild(csrfInput);
    }

    csrfInput.value = csrfTokenMeta.content;
  });
}

function ensureAppLoadingOverlay() {
  let overlay = document.querySelector('[data-app-loading-overlay]');
  if (overlay instanceof HTMLElement) {
    return overlay;
  }

  overlay = document.createElement('div');
  overlay.className = 'app-loading-overlay';
  overlay.setAttribute('data-app-loading-overlay', 'true');
  overlay.innerHTML = `
    <div class="app-loading-card" role="status" aria-live="polite">
      <span class="app-loading-spinner" aria-hidden="true"></span>
      <span class="app-loading-message">Working...</span>
    </div>
  `;
  document.body.appendChild(overlay);
  return overlay;
}

function showAppLoading(message, timeoutMs) {
  const overlay = ensureAppLoadingOverlay();
  const messageElement = overlay.querySelector('.app-loading-message');
  if (messageElement instanceof HTMLElement) {
    messageElement.textContent = message || 'Working...';
  }
  window.requestAnimationFrame(() => {
    overlay.classList.add('is-visible');
  });
  window.clearTimeout(window.__appLoadingSafetyTimer);
  const duration = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 120000;
  window.__appLoadingSafetyTimer = window.setTimeout(() => {
    overlay.classList.remove('is-visible');
  }, duration);
}

let topProgressEl = null;
let topProgressTimer = null;

function ensureTopProgressBar() {
  if (!topProgressEl || !document.body.contains(topProgressEl)) {
    topProgressEl = document.getElementById('topNavProgressBar');
    if (!topProgressEl) {
      topProgressEl = document.createElement('div');
      topProgressEl.id = 'topNavProgressBar';
      document.body.appendChild(topProgressEl);
    }
  }
  return topProgressEl;
}

function startTopProgress() {
  const bar = ensureTopProgressBar();
  window.clearTimeout(topProgressTimer);
  bar.classList.remove('is-done');
  bar.classList.add('is-active');
  bar.style.width = '20%';

  topProgressTimer = window.setTimeout(() => {
    bar.style.width = '55%';
    topProgressTimer = window.setTimeout(() => {
      bar.style.width = '80%';
      topProgressTimer = window.setTimeout(() => {
        bar.style.width = '92%';
      }, 500);
    }, 300);
  }, 100);
}

function finishTopProgress() {
  const bar = ensureTopProgressBar();
  window.clearTimeout(topProgressTimer);
  bar.style.width = '100%';
  bar.classList.add('is-done');
  bar.classList.remove('is-active');
  window.setTimeout(() => {
    bar.style.width = '0%';
    bar.classList.remove('is-done');
  }, 450);
}

function hideAppLoading() {
  window.clearTimeout(window.__appLoadingSafetyTimer);
  const overlay = document.querySelector('[data-app-loading-overlay]');
  if (overlay instanceof HTMLElement) overlay.classList.remove('is-visible');
  finishTopProgress();
}

window.startTopProgress = startTopProgress;
window.finishTopProgress = finishTopProgress;
window.hideAppLoading = hideAppLoading;
window.showAppLoading = showAppLoading;

function setupPopupErrors() {
  document.querySelectorAll('[data-popup-error="true"]').forEach((element) => {
    if (!(element instanceof HTMLElement) || element.dataset.popupShown === 'true') return;
    element.dataset.popupShown = 'true';
    appNotify(element.textContent.replace(/\s+/g, ' ').trim(), {
      type: 'error',
      title: 'Attention Required',
    });
  });
}

window.addEventListener('pageshow', () => {
  hideAppLoading();
  finishTopProgress();
});
window.addEventListener('pagehide', () => {
  window.clearTimeout(window.__appLoadingSafetyTimer);
  window.clearTimeout(topProgressTimer);
});

function shouldShowLinkLoading(event, anchor) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  if (anchor.classList.contains('disabled') || anchor.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  if (anchor.target && anchor.target.toLowerCase() !== '_self') {
    return false;
  }
  if (anchor.hasAttribute('download')) {
    return false;
  }
  const href = anchor.getAttribute('href') || '';
  return Boolean(href) && href !== '#';
}

function closeMobileNavbar() {
  const navCollapse = document.getElementById('mainNav');
  if (!navCollapse) return;

  try {
    if (window.bootstrap && window.bootstrap.Collapse) {
      const bsCollapse = window.bootstrap.Collapse.getInstance(navCollapse) || window.bootstrap.Collapse.getOrCreateInstance(navCollapse, { toggle: false });
      if (bsCollapse && (navCollapse.classList.contains('show') || navCollapse.classList.contains('collapsing'))) {
        bsCollapse.hide();
      }
    }
  } catch (_e) {}

  // Force direct DOM cleanup so it immediately collapses on all mobile browsers
  navCollapse.classList.remove('show');
  navCollapse.classList.remove('collapsing');
  navCollapse.style.height = '';
  const togglers = document.querySelectorAll('.navbar-toggler[data-bs-target="#mainNav"], [data-bs-target="#mainNav"]');
  togglers.forEach((toggler) => {
    toggler.classList.add('collapsed');
    toggler.setAttribute('aria-expanded', 'false');
  });
}
window.closeMobileNavbar = closeMobileNavbar;

function beginInstantNavigation(anchor) {
  closeMobileNavbar();
  const nav = anchor.closest('.main-nav');
  if (nav) {
    nav.querySelectorAll('.nav-link.active').forEach((link) => link.classList.remove('active'));
    const topLevelLink = anchor.classList.contains('nav-link')
      ? anchor
      : anchor.closest('.dropdown')?.querySelector('.nav-link');
    if (topLevelLink instanceof HTMLElement) topLevelLink.classList.add('active');
  }
  // Start non-blocking top progress bar; never wipe main content with blocking skeleton
  startTopProgress();
}

function restoreSubmitter(submitter) {
  if (!submitter || !(submitter instanceof HTMLElement)) return;
  delete submitter.dataset.submitting;
  submitter.classList.remove('is-loading');
  if (submitter.dataset.originalWidth) {
    submitter.style.width = submitter.dataset.originalWidth;
    delete submitter.dataset.originalWidth;
  }
  if (submitter.dataset.originalHtml) {
    submitter.innerHTML = submitter.dataset.originalHtml;
    delete submitter.dataset.originalHtml;
  } else if (submitter.dataset.originalValue && submitter instanceof HTMLInputElement) {
    submitter.value = submitter.dataset.originalValue;
    delete submitter.dataset.originalValue;
  }
}

function markSubmitterLoading(submitter, message) {
  if (!(submitter instanceof HTMLElement)) return;
  if (submitter.dataset.submitting === 'true') return;
  submitter.dataset.submitting = 'true';

  // Lock width so button does not jump or collapse
  const rect = submitter.getBoundingClientRect();
  if (rect.width > 0 && !submitter.dataset.originalWidth) {
    submitter.dataset.originalWidth = submitter.style.width || '';
    submitter.style.width = `${Math.ceil(rect.width)}px`;
  }

  const label = submitter.getAttribute('data-loading-label') || message || 'Working...';

  if (submitter instanceof HTMLButtonElement) {
    if (!submitter.dataset.originalHtml) {
      submitter.dataset.originalHtml = submitter.innerHTML;
    }
    submitter.classList.add('is-loading');
    submitter.innerHTML = `<span class="spinner-border spinner-border-sm me-1.5 align-middle" role="status" aria-hidden="true" style="width:0.85rem;height:0.85rem;border-width:1.5px"></span><span class="align-middle">${label}</span>`;
  } else if (submitter instanceof HTMLInputElement && submitter.type === 'submit') {
    if (!submitter.dataset.originalValue) {
      submitter.dataset.originalValue = submitter.value || '';
    }
    submitter.classList.add('is-loading');
    submitter.value = label;
  }

  // Safety auto-restore after 20s if page didn't unload
  window.setTimeout(() => {
    if (submitter.dataset.submitting === 'true') {
      restoreSubmitter(submitter);
    }
  }, 20000);
}

// Restore buttons on back-forward cache or page reveal
window.addEventListener('pageshow', () => {
  document.querySelectorAll('[data-submitting="true"]').forEach((el) => {
    restoreSubmitter(el);
  });
});

// --- Shop Floor Instant SPA-like Navigation & Prefetching ---
const shopFloorPageCache = new Map();
window.shopFloorPageCache = shopFloorPageCache;

function isBypassedShopFloorCacheUrl(urlStr) {
  try {
    const p = new URL(urlStr, window.location.origin).pathname;
    return (
      p === '/shop-floor' ||
      p === '/shop-floor/' ||
      p === '/shop-floor/boards' ||
      p.startsWith('/shop-floor/boards/')
    );
  } catch (_e) {
    return false;
  }
}

async function fetchShopFloorPageContent(urlStr) {
  const normUrl = new URL(urlStr, window.location.origin).pathname;
  const isBypassed = isBypassedShopFloorCacheUrl(normUrl);
  const cached = isBypassed ? null : shopFloorPageCache.get(normUrl);
  if (cached && Date.now() - cached.time < 300000) {
    return cached;
  }
  const res = await fetch(normUrl, {
    headers: { 'X-Requested-With': 'ShopFloorInstant' },
  });
  if (!res.ok) throw new Error('Failed to load page');
  const text = await res.text();
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const mainEl = doc.querySelector('main');
  if (!mainEl) throw new Error('No main element found');

  const pageData = {
    mainHtml: mainEl.innerHTML,
    mainClass: mainEl.className,
    mainStyle: mainEl.getAttribute('style') || '',
    title: doc.title,
    scripts: Array.from(doc.querySelectorAll('script'))
      .filter((s) => !s.src)
      .map((s) => s.textContent || ''),
    time: Date.now(),
  };
  if (!isBypassed) {
    shopFloorPageCache.set(normUrl, pageData);
  } else {
    shopFloorPageCache.delete(normUrl);
  }
  return pageData;
}

function prefetchShopFloorPage(urlStr) {
  try {
    const normUrl = new URL(urlStr, window.location.origin).pathname;
    if (isBypassedShopFloorCacheUrl(normUrl)) return;
    if (shopFloorPageCache.has(normUrl)) return;
    fetchShopFloorPageContent(normUrl).catch(() => {});
  } catch (_e) {}
}

async function renderShopFloorInstantPage(urlStr, pushHistory = true) {
  closeMobileNavbar();
  const normUrl = new URL(urlStr, window.location.origin).pathname;
  const mainEl = document.querySelector('main');
  if (!mainEl) {
    window.location.assign(urlStr);
    return;
  }

  // If already cached and not a dynamic intake/log page, swap immediately in 0 milliseconds
  const isBypassed = isBypassedShopFloorCacheUrl(normUrl);
  const cached = isBypassed ? null : shopFloorPageCache.get(normUrl);
  if (cached) {
    applyShopFloorPageData(cached, urlStr, pushHistory);
    // Quietly refresh cache in background
    fetchShopFloorPageContent(urlStr).catch(() => {});
    return;
  }

  // Otherwise fetch and swap with non-blocking top progress bar (screen stays responsive)
  try {
    startTopProgress();
    const pageData = await fetchShopFloorPageContent(urlStr);
    finishTopProgress();
    applyShopFloorPageData(pageData, urlStr, pushHistory);
  } catch (_err) {
    finishTopProgress();
    window.location.assign(urlStr);
  }
}

function applyShopFloorPageData(pageData, urlStr, pushHistory) {
  closeMobileNavbar();
  const mainEl = document.querySelector('main');
  if (!mainEl) return;

  mainEl.className = pageData.mainClass;
  if (pageData.mainStyle) {
    mainEl.setAttribute('style', pageData.mainStyle);
  } else {
    mainEl.removeAttribute('style');
  }
  mainEl.innerHTML = pageData.mainHtml;
  if (pageData.title) {
    document.title = pageData.title;
  }

  // Update navbar active links
  const normUrl = new URL(urlStr, window.location.origin).pathname;
  document.querySelectorAll('.main-nav .nav-link').forEach((link) => {
    if (link instanceof HTMLAnchorElement) {
      const linkNorm = new URL(link.href, window.location.origin).pathname;
      const isActive = linkNorm === normUrl || (linkNorm !== '/dashboard' && linkNorm !== '/' && normUrl.startsWith(linkNorm));
      link.classList.toggle('active', isActive);
    }
  });

  // Update shop floor subnav pills
  document.querySelectorAll('.shop-floor-subnav-pill').forEach((pill) => {
    if (pill instanceof HTMLAnchorElement) {
      const pillNorm = new URL(pill.href, window.location.origin).pathname;
      pill.classList.toggle('is-active', pillNorm === normUrl);
    }
  });

  if (pushHistory) {
    window.history.pushState({ shopFloorUrl: urlStr }, '', urlStr);
  }

  window.scrollTo({ top: 0, behavior: 'instant' });

  // Execute inline scripts that belonged to the new page content
  pageData.scripts.forEach((scriptCode) => {
    if (scriptCode && !scriptCode.includes('main.js') && !scriptCode.includes('bootstrap')) {
      try {
        const fn = new Function(scriptCode);
        fn();
      } catch (_scriptErr) {
        // Ignore non-critical script re-execution error
      }
    }
  });
}

// Popstate listener for back/forward browser buttons
window.addEventListener('popstate', () => {
  if (window.location.pathname === '/shop-floor' && typeof window.navigateShopFloorByHash === 'function') {
    window.navigateShopFloorByHash(window.location.hash || 'manufacturing-orders');
    return;
  }
  if (window.location.pathname.startsWith('/shop-floor')) {
    renderShopFloorInstantPage(window.location.href, false);
  }
});

// Prefetch on hover and touch
document.addEventListener('mouseover', (event) => {
  const target = event.target;
  if (target instanceof HTMLElement) {
    const link = target.closest('a[href^="/shop-floor"]');
    if (link instanceof HTMLAnchorElement && link.origin === window.location.origin) {
      prefetchShopFloorPage(link.href);
    }
  }
});

document.addEventListener('touchstart', (event) => {
  const target = event.target;
  if (target instanceof HTMLElement) {
    const link = target.closest('a[href^="/shop-floor"]');
    if (link instanceof HTMLAnchorElement && link.origin === window.location.origin) {
      prefetchShopFloorPage(link.href);
    }
  }
}, { passive: true });

// Idle prefetch on initial load
if (typeof window !== 'undefined' && window.location.pathname.startsWith('/shop-floor')) {
  window.setTimeout(() => {
    ['/shop-floor', '/shop-floor/boards', '/shop-floor/receipts', '/shop-floor/deliveries'].forEach(prefetchShopFloorPage);
  }, 400);
}

document.addEventListener('click', async (event) => {
  const target = event.target;

  if (!(target instanceof HTMLElement)) {
    return;
  }

  const copyTrigger = target.closest('[data-copy-target]');
  const copyTargetId = copyTrigger instanceof HTMLElement ? copyTrigger.getAttribute('data-copy-target') : '';
  if (copyTargetId) {
    const source = document.getElementById(copyTargetId);
    if (!source) {
      return;
    }

    try {
      await navigator.clipboard.writeText(source.textContent || '');
      const originalLabel = copyTrigger.textContent;
      copyTrigger.textContent = 'Copied';
      window.setTimeout(() => {
        copyTrigger.textContent = originalLabel;
      }, 1200);
    } catch (_error) {
      appNotify('Could not copy the JSON payload.', { type: 'error', title: 'Copy Failed' });
    }
  }

  const refreshTrigger = target.closest('[data-app-refresh]');
  if (refreshTrigger instanceof HTMLElement) {
    event.preventDefault();
    startTopProgress();
    window.location.reload();
    return;
  }

  // Auto-collapse mobile navbar whenever any link inside #mainNav is clicked (except dropdown toggles)
  const menuLink = target.closest('#mainNav a');
  if (menuLink && !menuLink.classList.contains('dropdown-toggle')) {
    closeMobileNavbar();
  } else {
    // If navbar is open and user taps outside the navbar, auto-collapse it
    const openNavbar = document.querySelector('#mainNav.show');
    if (openNavbar && !target.closest('#mainNav') && !target.closest('.navbar-toggler')) {
      closeMobileNavbar();
    }
  }

  // Intercept shop floor internal navigation for instant 0ms transitions
  const shopFloorLink = target.closest('a[href^="/shop-floor"]');
  if (
    shopFloorLink instanceof HTMLAnchorElement
    && shouldShowLinkLoading(event, shopFloorLink)
    && shopFloorLink.origin === window.location.origin
  ) {
    const destination = new URL(shopFloorLink.href);
    const current = new URL(window.location.href);
    // If it's a hash jump on the same page, let browser anchor scroll happen naturally
    if (destination.pathname === current.pathname && destination.hash) {
      return;
    }
    if (destination.pathname !== current.pathname || destination.search !== current.search) {
      event.preventDefault();
      renderShopFloorInstantPage(destination.href, true);
      return;
    }
  }

  const instantNavLink = target.closest('a[data-instant-nav]');
  if (
    instantNavLink instanceof HTMLAnchorElement
    && shouldShowLinkLoading(event, instantNavLink)
    && instantNavLink.origin === window.location.origin
  ) {
    const destination = new URL(instantNavLink.href);
    const current = new URL(window.location.href);
    if (destination.pathname !== current.pathname || destination.search !== current.search) {
      event.preventDefault();
      beginInstantNavigation(instantNavLink);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => window.location.assign(destination.href));
      });
      return;
    }
  }

  const loadingLink = target.closest('a[data-loading-message]');
  if (loadingLink instanceof HTMLAnchorElement && shouldShowLinkLoading(event, loadingLink)) {
    // Non-blocking top progress bar for instant navigation feedback
    startTopProgress();
  }
});

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) {
    return;
  }

  // Work order actions, pause, attendance, board intake, and non-blocking async forms handle their own feedback
  if (
    event.defaultPrevented ||
    form.getAttribute('data-no-loading') === 'true' ||
    form.id === 'pauseMoForm' ||
    form.id === 'manufacturingOrderActionForm' ||
    form.id === 'matchClientForm' ||
    form.id === 'publicMatchClientForm' ||
    form.classList.contains('board-revert-form') ||
    form.classList.contains('board-retry-form') ||
    form.classList.contains('attendance-action-form') ||
    form.id === 'intakeForm'
  ) {
    return;
  }

  const submitter = event.submitter instanceof HTMLElement ? event.submitter : null;

  if (submitter && submitter.dataset.submitting === 'true') {
    event.preventDefault();
    return;
  }

  const isDownload = Boolean(
    (typeof form.action === 'string' && form.action.includes('.pdf')) ||
    form.hasAttribute('download') ||
    form.getAttribute('data-download') === 'true'
  );
  const loadingDisabled = form.getAttribute('data-no-loading') === 'true' || isDownload;
  const loadingMessage = submitter?.getAttribute('data-loading-message') || form.getAttribute('data-loading-message') || 'Submitting, please wait...';
  const rawTimeout = submitter?.getAttribute('data-loading-timeout') || form.getAttribute('data-loading-timeout');
  const loadingTimeout = rawTimeout ? parseInt(rawTimeout, 10) : undefined;
  if (!loadingDisabled) {
    showAppLoading(loadingMessage, loadingTimeout);
  } else if (!isDownload) {
    startTopProgress();
  }
  // Keep long-running forms visible when they opt out of the full-screen overlay.
  if (submitter) {
    markSubmitterLoading(submitter, loadingMessage);
  }

  if (form.getAttribute('data-disable-submit') === 'true') {
    const buttons = form.querySelectorAll('button, input[type="submit"]');
    buttons.forEach((button) => {
      if (button instanceof HTMLButtonElement || button instanceof HTMLInputElement) {
        button.disabled = true;
      }
    });
  }
});

function mpesaReviewBadgeClass(value) {
  if (value === 'reviewed' || value === 'verified') return 'success';
  if (value === 'ignored') return 'secondary';
  if (value === 'needs_followup') return 'warning';
  return 'info';
}

function applyMpesaReviewSelectColor(select) {
  const statuses = ['new', 'reviewed', 'verified', 'ignored', 'needs_followup'];
  statuses.forEach((status) => {
    select.classList.remove(`mpesa-review-${status}`);
  });
  const status = statuses.includes(select.value) ? select.value : 'new';
  select.classList.add(`mpesa-review-${status}`);

  const badge = select.parentElement?.querySelector('.badge');
  if (badge instanceof HTMLElement) {
    badge.className = `badge text-bg-${mpesaReviewBadgeClass(status)} mt-1`;
    badge.textContent = status;
  }
}

document.addEventListener('change', (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.classList.contains('mpesa-review-select')) {
    applyMpesaReviewSelectColor(target);
  }

  if (target instanceof HTMLSelectElement && target.name === 'mailPreset') {
    syncMailPresetControls();
  }
});

function setMailCheckbox(name, checked) {
  const input = document.querySelector(`[name="${name}"]`);
  if (input instanceof HTMLInputElement) {
    input.checked = checked;
  }
}

function setMailField(name, value) {
  const input = document.querySelector(`[name="${name}"]`);
  if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement) {
    input.value = value;
  }
}

function syncMailPresetControls() {
  const preset = document.querySelector('select[name="mailPreset"]');
  if (!(preset instanceof HTMLSelectElement)) {
    return;
  }

  if (preset.value === 'zoho-587') {
    setMailField('mailHost', 'smtp.zoho.com');
    setMailField('mailPort', '587');
    setMailCheckbox('mailSecure', false);
    setMailCheckbox('mailRequireTls', true);
    setMailCheckbox('mailIgnoreTls', false);
  }

  if (preset.value === 'zoho-465') {
    setMailField('mailHost', 'smtp.zoho.com');
    setMailField('mailPort', '465');
    setMailCheckbox('mailSecure', true);
    setMailCheckbox('mailRequireTls', false);
    setMailCheckbox('mailIgnoreTls', false);
  }

  if (preset.value === 'cpanel-465') {
    setMailField('mailPort', '465');
    setMailCheckbox('mailSecure', true);
    setMailCheckbox('mailRequireTls', false);
    setMailCheckbox('mailIgnoreTls', false);
  }
}

function clearSensitiveFieldsOnLoad() {
  const sensitiveFields = document.querySelectorAll('[data-clear-sensitive-field="true"]');
  sensitiveFields.forEach((field) => {
    if (field instanceof HTMLInputElement) {
      field.value = '';
    }
  });
}

function setupMpesaStatementColumnToggle() {
  const table = document.querySelector('[data-mpesa-grid]');
  const toggle = document.querySelector('[data-mpesa-column-toggle]');
  if (!(table instanceof HTMLTableElement) || !(toggle instanceof HTMLButtonElement)) {
    return;
  }

  const collapsedLabel = toggle.getAttribute('data-collapsed-label') || 'Expand statement columns';
  const expandedLabel = toggle.getAttribute('data-expanded-label') || 'Minimize statement columns';
  const syncToggle = () => {
    const isCollapsed = table.classList.contains('mpesa-grid-statement-collapsed');
    toggle.textContent = isCollapsed ? collapsedLabel : expandedLabel;
    toggle.setAttribute('aria-expanded', String(!isCollapsed));
  };

  toggle.addEventListener('click', () => {
    table.classList.toggle('mpesa-grid-statement-collapsed');
    syncToggle();
  });

  syncToggle();
}

function setupMpesaColumnResizing() {
  const table = document.querySelector('[data-mpesa-grid]');
  if (!(table instanceof HTMLTableElement)) {
    return;
  }

  const cols = Array.from(table.querySelectorAll('colgroup col'));
  const headerRows = Array.from(table.tHead?.rows || []);
  if (!cols.length || headerRows.length < 2) {
    return;
  }

  const storageKey = `mpesa-grid-column-widths:v3:${table.id || 'transactions'}`;
  const minimumWidths = cols.map((_, index) => (index === 0 ? 48 : 56));
  const getLeafHeaders = () => {
    const rowNumberHeader = headerRows[0]?.querySelector('th[rowspan]');
    const statementHeaders = Array.from(headerRows[1]?.cells || []);
    return [rowNumberHeader, ...statementHeaders].filter((cell) => cell instanceof HTMLTableCellElement);
  };

  const getSavedWidths = () => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch (_error) {
      return [];
    }
  };

  const saveWidths = () => {
    try {
      const widths = cols.map((col) => Math.round(col.getBoundingClientRect().width));
      window.localStorage.setItem(storageKey, JSON.stringify(widths));
    } catch (_error) {
      // Column resizing remains usable for this page load when storage is unavailable.
    }
  };

  const setColumnWidth = (index, width) => {
    const col = cols[index];
    if (!col) {
      return;
    }

    const nextWidth = Math.max(minimumWidths[index] || 56, Math.round(width));
    col.style.width = `${nextWidth}px`;
  };

  getSavedWidths().forEach((width, index) => {
    if (Number.isFinite(width) && width > 0) {
      setColumnWidth(index, width);
    }
  });

  getLeafHeaders().forEach((header, index) => {
    if (index >= cols.length || header.querySelector('.mpesa-column-resizer')) {
      return;
    }

    header.classList.add('mpesa-resizable-header');
    const grip = document.createElement('span');
    grip.className = 'mpesa-column-resizer';
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-label', `Resize ${header.textContent?.trim() || 'column'} column`);
    header.appendChild(grip);

    grip.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startWidth = cols[index].getBoundingClientRect().width || header.getBoundingClientRect().width;
      grip.setPointerCapture(event.pointerId);
      table.classList.add('mpesa-grid-resizing');
      header.classList.add('mpesa-column-resizing');

      const handlePointerMove = (moveEvent) => {
        setColumnWidth(index, startWidth + moveEvent.clientX - startX);
      };

      const handlePointerUp = (upEvent) => {
        saveWidths();
        table.classList.remove('mpesa-grid-resizing');
        header.classList.remove('mpesa-column-resizing');
        grip.releasePointerCapture(upEvent.pointerId);
        grip.removeEventListener('pointermove', handlePointerMove);
        grip.removeEventListener('pointerup', handlePointerUp);
        grip.removeEventListener('pointercancel', handlePointerUp);
      };

      grip.addEventListener('pointermove', handlePointerMove);
      grip.addEventListener('pointerup', handlePointerUp);
      grip.addEventListener('pointercancel', handlePointerUp);
    });
  });
}

function setupWindowControlsOverlay() {
  const titlebar = document.querySelector('[data-window-titlebar]');
  const controlsOverlay = 'windowControlsOverlay' in navigator ? navigator.windowControlsOverlay : null;

  if (!(titlebar instanceof HTMLElement)) {
    return;
  }

  const syncTitlebar = () => {
    const isVisible = Boolean(controlsOverlay && controlsOverlay.visible);
    document.documentElement.classList.toggle('has-window-controls-overlay', isVisible);
    titlebar.setAttribute('aria-hidden', String(!isVisible));
  };

  if (!controlsOverlay) {
    syncTitlebar();
    return;
  }

  controlsOverlay.addEventListener('geometrychange', syncTitlebar);
  syncTitlebar();
}

let deferredPwaInstallPrompt = null;

function isAppInstalledDisplayMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    window.navigator.standalone === true
  );
}

async function requestCoreAppPermissions() {
  if ('Notification' in window && Notification.permission === 'default' && typeof Notification.requestPermission === 'function') {
    await Notification.requestPermission().catch(() => null);
  }

  await refreshAppPermissionsPrompt();
}

function setupPwaInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPwaInstallPrompt = event;
    refreshAppPermissionsPrompt();
  });

  window.addEventListener('appinstalled', () => {
    deferredPwaInstallPrompt = null;
    window.localStorage.removeItem('app-permissions-dismissed-until');
    window.setTimeout(() => {
      refreshAppPermissionsPrompt();
      setupAppPermissionsPrompt();
    }, 300);
  });
}

function getPermissionState(name) {
  if (!('permissions' in navigator) || typeof navigator.permissions.query !== 'function') {
    return Promise.resolve('prompt');
  }

  return navigator.permissions.query({ name }).then((status) => status.state).catch(() => 'prompt');
}

async function getAppPermissionSnapshot() {
  const notificationState = 'Notification' in window ? Notification.permission : 'unsupported';

  return {
    notifications: notificationState,
    installed: isAppInstalledDisplayMode(),
  };
}

function permissionLabel(state) {
  if (state === 'granted') return 'Allowed';
  if (state === 'denied') return 'Blocked';
  if (state === 'unsupported') return 'Not supported';
  return 'Needs permission';
}

function permissionClass(state) {
  if (state === 'granted') return 'is-granted';
  if (state === 'denied' || state === 'unsupported') return 'is-blocked';
  return 'is-needed';
}

function dismissAppPermissionsPrompt(days) {
  const prompt = document.querySelector('[data-app-permissions-prompt]');
  if (prompt instanceof HTMLElement) {
    prompt.remove();
  }
  document.body.classList.remove('app-permissions-gate-active');
  window.localStorage.setItem('app-permissions-dismissed-until', String(Date.now() + days * 24 * 60 * 60 * 1000));
}

function setAppPermissionsGateActive(active) {
  document.body.classList.toggle('app-permissions-gate-active', active);
}

async function refreshAppPermissionsPrompt() {
  const prompt = document.querySelector('[data-app-permissions-prompt]');
  if (!(prompt instanceof HTMLElement)) {
    setAppPermissionsGateActive(false);
    return;
  }

  const snapshot = await getAppPermissionSnapshot();
  const notificationBadge = prompt.querySelector('[data-permission-state="notifications"]');
  const installBadge = prompt.querySelector('[data-permission-state="install"]');
  const installButton = prompt.querySelector('[data-request-install]');
  const notifyButton = prompt.querySelector('[data-request-notifications]');
  const closeButton = prompt.querySelector('[data-close-permissions]');

  if (notificationBadge instanceof HTMLElement) {
    notificationBadge.textContent = permissionLabel(snapshot.notifications);
    notificationBadge.className = `app-permission-status ${permissionClass(snapshot.notifications)}`;
  }

  if (installBadge instanceof HTMLElement) {
    installBadge.textContent = snapshot.installed ? 'Installed' : 'Install app';
    installBadge.className = `app-permission-status ${snapshot.installed ? 'is-granted' : 'is-needed'}`;
  }

  if (installButton instanceof HTMLButtonElement) {
    installButton.disabled = snapshot.installed;
  }

  if (notifyButton instanceof HTMLButtonElement) {
    notifyButton.disabled = snapshot.notifications === 'granted' || snapshot.notifications === 'denied' || snapshot.notifications === 'unsupported';
  }

  if (closeButton instanceof HTMLButtonElement) {
    closeButton.disabled = false;
    closeButton.setAttribute('aria-disabled', 'false');
    closeButton.textContent = 'Close';
    closeButton.title = 'Remind me later';
  }

  const ready = snapshot.notifications === 'granted' && snapshot.installed;
  setAppPermissionsGateActive(false);
  if (ready) {
    dismissAppPermissionsPrompt(90);
  }
}

function setupAppPermissionsPrompt() {
  if (document.querySelector('[data-app-permissions-prompt]')) {
    return;
  }

  window.setTimeout(async () => {
    const dismissedUntil = Number(window.localStorage.getItem('app-permissions-dismissed-until') || '0');
    if (dismissedUntil > Date.now()) {
      setAppPermissionsGateActive(false);
      return;
    }

    const snapshot = await getAppPermissionSnapshot();
    if (snapshot.notifications === 'granted' && snapshot.installed) {
      setAppPermissionsGateActive(false);
      return;
    }

    const prompt = document.createElement('aside');
    prompt.className = 'app-permissions-prompt';
    prompt.setAttribute('role', 'dialog');
    prompt.setAttribute('aria-label', 'App permissions');
    prompt.setAttribute('data-app-permissions-prompt', 'true');
    prompt.innerHTML = `
      <div class="app-permissions-panel app-card">
        <div class="app-permissions-header">
          <div>
            <strong>Get the app</strong>
            <span>Optional: install it or enable notifications for quicker access.</span>
          </div>
          <button type="button" class="btn btn-sm btn-outline-secondary app-permissions-close" data-close-permissions title="Remind me later">Close</button>
        </div>
        <div class="app-permissions-grid">
          <div class="app-permission-row">
            <div>
              <strong>Install app</strong>
              <span>Add Urban Vibe Reconcile to your phone or desktop.</span>
            </div>
            <span class="app-permission-status" data-permission-state="install">Checking</span>
            <button type="button" class="btn btn-sm btn-primary" data-request-install>Install</button>
          </div>
          <div class="app-permission-row">
            <div>
              <strong>Notifications</strong>
              <span>Receive alerts and reminders from the app.</span>
            </div>
            <span class="app-permission-status" data-permission-state="notifications">Checking</span>
            <button type="button" class="btn btn-sm btn-primary" data-request-notifications>Allow</button>
          </div>
        </div>
        <div class="app-permissions-note">
          You can continue using the website without installing the app or enabling notifications.
        </div>
      </div>
    `;

    document.body.appendChild(prompt);
    setAppPermissionsGateActive(false);
    refreshAppPermissionsPrompt();
  }, 8000);

  document.addEventListener('click', async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    if (target.closest('[data-request-install]')) {
      if (deferredPwaInstallPrompt && typeof deferredPwaInstallPrompt.prompt === 'function') {
        deferredPwaInstallPrompt.prompt();
        const choice = await deferredPwaInstallPrompt.userChoice.catch(() => null);
        deferredPwaInstallPrompt = null;
        if (choice && choice.outcome === 'accepted') {
          window.localStorage.removeItem('app-permissions-dismissed-until');
          await refreshAppPermissionsPrompt();
          await requestCoreAppPermissions();
        }
        await refreshAppPermissionsPrompt();
      } else {
        appNotify('Use your browser menu to install this app.', { type: 'info', title: 'Install App' });
      }
      return;
    }

    if (target.closest('[data-request-notifications]')) {
      if ('Notification' in window && typeof Notification.requestPermission === 'function') {
        await Notification.requestPermission().catch(() => null);
      }
      await refreshAppPermissionsPrompt();
      return;
    }

    if (target.closest('[data-close-permissions]')) {
      dismissAppPermissionsPrompt(30);
      return;
    }
  });
}

function formatMpesaReviewCount(count) {
  return count > 99 ? '99+' : String(count);
}

function setMpesaReviewCount(count) {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  document.querySelectorAll('[data-mpesa-review-badge]').forEach((badge) => {
    if (!(badge instanceof HTMLElement)) {
      return;
    }

    badge.textContent = formatMpesaReviewCount(safeCount);
    badge.hidden = safeCount <= 0;
    badge.setAttribute('aria-label', `${safeCount} M-Pesa statement(s) need review`);
  });
}

async function syncPwaAppBadge(nextCount) {
  const marker = document.querySelector('[data-pwa-badge-count]');
  const count = Number.isFinite(nextCount)
    ? nextCount
    : marker instanceof HTMLElement
      ? Number(marker.getAttribute('data-pwa-badge-count') || '0')
      : 0;
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;

  try {
    if (safeCount > 0 && 'setAppBadge' in navigator) {
      await navigator.setAppBadge(safeCount);
      return;
    }

    if ('clearAppBadge' in navigator) {
      await navigator.clearAppBadge();
    }
  } catch (_error) {
    // App badge support depends on the installed PWA browser and OS shell.
  }
}

function setPwaBadgeCount(count) {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  const marker = document.querySelector('[data-pwa-badge-count]');
  if (marker instanceof HTMLElement) {
    marker.setAttribute('data-pwa-badge-count', String(safeCount));
  }

  return safeCount;
}

function setupPwaBadgeRefresh() {
  if (!document.querySelector('[data-pwa-badge-count]')) {
    return;
  }

  let inFlight = false;
  let lastFetchedAt = 0;
  const refreshCount = async () => {
    if (inFlight || document.hidden) {
      return;
    }

    const now = Date.now();
    if (now - lastFetchedAt < 15000) {
      return;
    }

    inFlight = true;
    lastFetchedAt = now;
    try {
      const response = await fetch('/notifications/due-tasks-count', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok) {
        return;
      }

      const payload = await response.json();
      const totalCount = Number(payload && payload.totalCount);
      const mpesaCount = Number(payload && payload.mpesaCount);
      const safeTotalCount = setPwaBadgeCount(totalCount);
      setMpesaReviewCount(mpesaCount);
      await syncPwaAppBadge(safeTotalCount);
    } catch (_error) {
      // The next poll or page refresh will sync the count again.
    } finally {
      inFlight = false;
    }
  };

  refreshCount();
  window.setInterval(refreshCount, 60000);
  window.addEventListener('focus', refreshCount);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshCount();
    }
  });
}

function getSeenExpectedBoardAlerts() {
  try {
    const raw = window.localStorage.getItem('seen-expected-board-alerts') || '[]';
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch (_error) {
    return new Set();
  }
}

function saveSeenExpectedBoardAlerts(seen) {
  try {
    window.localStorage.setItem('seen-expected-board-alerts', JSON.stringify(Array.from(seen).slice(-300)));
  } catch (_error) {
    // Notifications still work for the current page even if local storage is blocked.
  }
}

async function showExpectedBoardNotification(alert, totalNew) {
  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }

  const title = totalNew > 1
    ? `${totalNew} expected board alerts`
    : 'Expected boards need logging';
  const body = alert && alert.message
    ? `${alert.message} ${alert.moName || ''}`.trim()
    : 'New boards are expected. Count first, then key in incoming boards.';
  const options = {
    body,
    icon: '/public/icons/urban-vibe-pwa-dark.png',
    badge: '/public/icons/urban-vibe-favicon.png',
    tag: alert && alert.id ? `expected-board:${alert.id}` : 'expected-board-alert',
    renotify: true,
    data: { url: '/shop-floor?refresh=true' },
  };

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready;
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, options);
        return;
      }
    }

    const notification = new Notification(title, options);
    notification.onclick = () => {
      window.focus();
      window.location.href = '/shop-floor?refresh=true';
    };
  } catch (_error) {
    // Browsers can reject notifications depending on device policy or focus state.
  }
}

function setupExpectedBoardAlertNotifications() {
  if (!('Notification' in window)) {
    return;
  }

  let inFlight = false;
  let lastPolledAt = 0;
  const poll = async () => {
    if (inFlight || document.hidden || Notification.permission !== 'granted') {
      return;
    }

    const now = Date.now();
    if (now - lastPolledAt < 30000) {
      return;
    }

    inFlight = true;
    lastPolledAt = now;
    try {
      const response = await fetch('/shop-floor/stock-alerts/notifications', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok) {
        return;
      }

      const payload = await response.json();
      const alerts = Array.isArray(payload && payload.alerts) ? payload.alerts : [];
      if (!alerts.length) {
        return;
      }

      const seen = getSeenExpectedBoardAlerts();
      const newAlerts = alerts.filter((alert) => alert && alert.id && !seen.has(String(alert.id)));
      alerts.forEach((alert) => {
        if (alert && alert.id) {
          seen.add(String(alert.id));
        }
      });
      saveSeenExpectedBoardAlerts(seen);

      if (!newAlerts.length) {
        return;
      }

      if (typeof window.playAppSound === 'function') {
        window.playAppSound('new_board_log');
      }
      await showExpectedBoardNotification(newAlerts[0], newAlerts.length);
    } catch (_error) {
      // The next poll will retry.
    } finally {
      inFlight = false;
    }
  };

  window.setTimeout(poll, 5000);
  window.setInterval(poll, 120000);
  window.addEventListener('focus', poll);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      poll();
    }
  });
}

function setupHourlyShopFloorTaskNotifications() {
  if (!('Notification' in window)) return;

  const poll = async () => {
    if (Notification.permission !== 'granted') return;
    try {
      const response = await fetch('/notifications/shop-floor-tasks', {
        headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin',
      });
      if (!response.ok) return;
      const payload = await response.json();
      const tasks = Array.isArray(payload && payload.tasks) ? payload.tasks : [];
      if (!tasks.length) return;
      const first = tasks[0];
      const hourKey = new Date().toISOString().slice(0, 13);
      const localDateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const isDailyTask = first.id === 'upload-mpesa-statement';
      const storageKey = isDailyTask ? `daily-task:${first.id}:${localDateKey}` : `shop-floor-hourly-tasks:${hourKey}`;
      if (window.localStorage.getItem(storageKey) === 'shown') return;
      window.localStorage.setItem(storageKey, 'shown');
      const options = {
        body: tasks.length === 1 ? first.detail : `${first.detail} Plus ${tasks.length - 1} more pending task(s).`,
        icon: '/public/icons/urban-vibe-pwa-dark.png',
        badge: '/public/icons/urban-vibe-favicon.png',
        tag: isDailyTask ? `daily-task:${first.id}:${localDateKey}` : `shop-floor-hourly:${hourKey}`,
        renotify: true,
        data: { url: first.url || '/shop-floor?refresh=true' },
      };
      if (typeof window.playAppSound === 'function') {
        window.playAppSound('new_job');
      }
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        await registration.showNotification(first.title || 'Shop-floor tasks pending', options);
      } else {
        new Notification(first.title || 'Shop-floor tasks pending', options);
      }
    } catch (_error) {
      // Retry on the next hourly poll.
    }
  };

  window.setTimeout(poll, 8000);
  window.setInterval(poll, 60 * 60 * 1000);
}

document.documentElement.setAttribute('data-theme', 'light');
try {
  window.localStorage.removeItem('app-theme');
} catch (_error) {
  // Light theme remains enforced without local storage.
}
ensureCsrfHiddenFields();
document.querySelectorAll('.mpesa-review-select').forEach((select) => {
  if (select instanceof HTMLSelectElement) {
    applyMpesaReviewSelectColor(select);
  }
});
setupMpesaStatementColumnToggle();
setupMpesaColumnResizing();
setupWindowControlsOverlay();
setupPwaInstallPrompt();
setupAppPermissionsPrompt();
clearSensitiveFieldsOnLoad();
syncPwaAppBadge();
setupPwaBadgeRefresh();
setupExpectedBoardAlertNotifications();
setupHourlyShopFloorTaskNotifications();
setupOperatorActionPopups();
setupConfirmDialogs();
setupPopupErrors();
setupNotificationSounds();

if ('serviceWorker' in navigator && !document.querySelector('meta[name="pwa-skip-root-sw"]')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {
      // The app remains fully usable without the install/offline shell.
    });
  });
}

// ─── In-App Notifications & Confirmation Dialogs ────────────────────

function ensureAppToastStack() {
  var stack = document.getElementById('appToastStack');
  if (stack instanceof HTMLElement) return stack;
  stack = document.createElement('div');
  stack.id = 'appToastStack';
  stack.className = 'app-toast-stack';
  stack.setAttribute('aria-live', 'polite');
  stack.setAttribute('aria-atomic', 'false');
  document.body.appendChild(stack);
  return stack;
}

function appNotify(message, options) {
  var text = String(message || '').trim();
  if (!text) return;

  var opts = typeof options === 'string' ? { type: options } : (options || {});
  var type = ['success', 'error', 'warning', 'info'].includes(opts.type) ? opts.type : 'info';
  var defaultTitles = {
    success: 'Success',
    error: 'Error',
    warning: 'Warning',
    info: 'Notice',
  };
  var icons = {
    success: '✓',
    error: '!',
    warning: '⚠',
    info: 'i',
  };
  var title = opts.title || defaultTitles[type];
  var duration = typeof opts.duration === 'number'
    ? opts.duration
    : (type === 'error' || type === 'warning' ? 6500 : 4200);

  var stack = ensureAppToastStack();
  var toast = document.createElement('div');
  toast.className = 'app-toast app-toast--' + type;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML =
    '<span class="app-toast-icon" aria-hidden="true">' + icons[type] + '</span>' +
    '<div class="app-toast-body">' +
      '<div class="app-toast-title">' + escapeHtml(title) + '</div>' +
      '<div class="app-toast-message">' + escapeHtml(text) + '</div>' +
    '</div>' +
    '<button type="button" class="app-toast-close" aria-label="Close">&times;</button>';

  var removed = false;
  var timer = null;
  function dismiss() {
    if (removed) return;
    removed = true;
    if (timer) window.clearTimeout(timer);
    toast.classList.add('is-leaving');
    window.setTimeout(function () {
      toast.remove();
    }, 220);
  }

  toast.querySelector('.app-toast-close').addEventListener('click', dismiss);

  if (duration > 0) {
    timer = window.setTimeout(dismiss, duration);
    toast.addEventListener('mouseenter', function () {
      if (timer) {
        window.clearTimeout(timer);
        timer = null;
      }
    });
    toast.addEventListener('mouseleave', function () {
      if (!removed) {
        timer = window.setTimeout(dismiss, 2200);
      }
    });
  }

  stack.appendChild(toast);
  while (stack.children.length > 5) {
    stack.firstElementChild.remove();
  }
  if (!opts.silent && typeof window.playAppSound === 'function') {
    if (opts.sound) {
      window.playAppSound(opts.sound);
    } else if (type === 'success') {
      window.playAppSound('success');
    } else if (type === 'warning' && /check[\s-]?out/i.test(text + ' ' + title)) {
      window.playAppSound('forgotten_checkout');
    }
  }
}

function appConfirm(message, options) {
  return new Promise(function (resolve) {
    var text = String(message || '').trim();
    var opts = options || {};
    var lower = text.toLowerCase();
    var inferredDanger = /\b(revert|delete|remove|reverse|disconnect|cancel|destroy)\b/.test(lower);
    var variant = opts.variant || (inferredDanger ? 'danger' : 'primary');
    var title = opts.title || (variant === 'danger' ? 'Confirm Action' : 'Please Confirm');
    var confirmText = opts.confirmText || (variant === 'danger' ? 'Confirm' : 'Continue');
    var cancelText = opts.cancelText || 'Cancel';
    var iconMap = { danger: '!', warning: '⚠', primary: '?' };
    var btnClass = variant === 'danger'
      ? 'btn btn-danger confirm-ok'
      : (variant === 'warning' ? 'btn btn-warning confirm-ok' : 'btn btn-primary confirm-ok');

    var existing = document.querySelector('.confirm-overlay');
    if (existing) existing.remove();

    var overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML =
      '<div class="confirm-dialog">' +
        '<div class="confirm-dialog-body">' +
          '<span class="confirm-dialog-icon confirm-dialog-icon--' + variant + '" aria-hidden="true">' + (iconMap[variant] || '?') + '</span>' +
          '<div class="confirm-dialog-content">' +
            '<h6 class="confirm-dialog-title">' + escapeHtml(title) + '</h6>' +
            '<p>' + escapeHtml(text) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="confirm-dialog-footer">' +
          '<button type="button" class="btn btn-outline-secondary confirm-cancel">' + escapeHtml(cancelText) + '</button>' +
          '<button type="button" class="' + btnClass + '">' + escapeHtml(confirmText) + '</button>' +
        '</div>' +
      '</div>';

    var settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      resolve(result);
    }

    function onKeyDown(ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        finish(false);
      }
    }

    overlay.querySelector('.confirm-cancel').addEventListener('click', function () {
      finish(false);
    });
    overlay.querySelector('.confirm-ok').addEventListener('click', function () {
      finish(true);
    });
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) finish(false);
    });

    document.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(overlay);
    var okBtn = overlay.querySelector('.confirm-ok');
    if (okBtn instanceof HTMLElement) okBtn.focus();
  });
}

window.appNotify = appNotify;
window.showAppToast = appNotify;
window.appConfirm = appConfirm;

function setupConfirmDialogs() {
  document.addEventListener('submit', function (e) {
    var form = e.target instanceof HTMLFormElement ? e.target : null;
    if (!form) return;

    if (form.dataset.appConfirmedOnce === 'true') {
      delete form.dataset.appConfirmedOnce;
      return;
    }

    var submitter = e.submitter instanceof HTMLElement ? e.submitter : null;
    var message = submitter?.getAttribute('data-confirm') || form.getAttribute('data-confirm');
    if (!message) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    appConfirm(message).then(function (confirmed) {
      if (!confirmed) return;
      form.dataset.appConfirmedOnce = 'true';
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit(submitter || undefined);
      } else {
        form.submit();
      }
    });
  }, true);
}

function escapeHtml(text) {
  var div = document.createElement('div');
  div.appendChild(document.createTextNode(text));
  return div.innerHTML;
}

// ─── Operator Action Rotating Popups (One at a Time per Access) ──────

function setupOperatorActionPopups() {
  var pathname = String(window.location.pathname || '').replace(/\/+$/, '') || '/';
  var isPublicSurface = (
    pathname === '/public/shop-floor'
    || pathname === '/public-shop-floor'
    || pathname === '/public/board-logs'
    || pathname === '/board-logs'
  );
  var isAuthenticatedOperatorSurface = (
    pathname === '/shop-floor'
    || pathname === '/shop-floor/boards'
    || pathname === '/shop-floor/receipts'
    || pathname === '/shop-floor/deliveries'
  );

  if (!isPublicSurface && !isAuthenticatedOperatorSurface) {
    return;
  }

  var ROTATION_STORAGE_KEY = 'uv_operator_action_popup_rotation_v1';
  var VISIT_STORAGE_KEY = 'uv_operator_action_popup_visit_v1';
  var MIN_NEW_VISIT_GAP_MS = 45 * 1000;       // Avoid double-pop during rapid redirect/reload
  var SAME_TAB_RETURN_COOLDOWN_MS = 15 * 60 * 1000; // Rotate on return after 15 min on long-lived kiosk tabs
  var inFlight = false;

  function readRotationState() {
    try {
      var raw = window.localStorage.getItem(ROTATION_STORAGE_KEY);
      if (!raw) return { lastShownId: null, lastShownAt: 0 };
      var parsed = JSON.parse(raw);
      return {
        lastShownId: typeof parsed.lastShownId === 'string' ? parsed.lastShownId : null,
        lastShownAt: Number(parsed.lastShownAt || 0) || 0,
      };
    } catch (_e) {
      return { lastShownId: null, lastShownAt: 0 };
    }
  }

  function writeRotationState(id) {
    var now = Date.now();
    try {
      window.localStorage.setItem(ROTATION_STORAGE_KEY, JSON.stringify({
        lastShownId: id,
        lastShownAt: now,
      }));
    } catch (_e) {}
    try {
      window.sessionStorage.setItem(VISIT_STORAGE_KEY, JSON.stringify({
        shown: true,
        lastShownId: id,
        shownAt: now,
      }));
    } catch (_e) {}
  }

  function hasShownThisVisit() {
    try {
      var raw = window.sessionStorage.getItem(VISIT_STORAGE_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.shown);
    } catch (_e) {
      return false;
    }
  }

  function isAnotherModalOpen() {
    return Boolean(document.querySelector('.modal.show, .confirm-overlay, .operator-action-popup-overlay'));
  }

  function popupIconSvg(id) {
    if (id === 'match_unmatched_boards') return '&#128279;';
    if (id === 'log_overdue_boards') return '&#128230;';
    return '&#9881;';
  }

  function renderOperatorActionPopup(payload) {
    var popup = payload && payload.popup;
    if (!popup || !popup.id) return;
    if (isAnotherModalOpen()) return;

    writeRotationState(popup.id);

    if (typeof window.playAppSound === 'function') {
      var pid = String(popup.id || '').toLowerCase();
      if (pid.includes('checkout') || pid.includes('check_out') || pid.includes('attendance')) {
        window.playAppSound('forgotten_checkout');
      } else if (pid.includes('board')) {
        window.playAppSound('new_board_log');
      } else {
        window.playAppSound('new_job');
      }
    }

    var tone = ['warning', 'danger', 'primary'].includes(popup.tone) ? popup.tone : 'primary';
    var ctaClass = tone === 'danger'
      ? 'btn btn-danger fw-bold rounded-pill px-4'
      : (tone === 'warning' ? 'btn btn-warning fw-bold rounded-pill px-4' : 'btn btn-primary fw-bold rounded-pill px-4');
    var items = Array.isArray(popup.items) ? popup.items : [];
    var remainingCount = Math.max(0, Number(popup.count || 0) - items.length);

    var itemsHtml = items.map(function (item) {
      var badgeTone = ['warning', 'danger', 'primary'].includes(item.badgeTone) ? item.badgeTone : tone;
      var badgeHtml = item.badge
        ? '<span class="operator-action-popup-badge operator-action-popup-badge--' + badgeTone + '">' + escapeHtml(String(item.badge)) + '</span>'
        : '';
      return (
        '<li class="operator-action-popup-item">' +
          '<div class="operator-action-popup-item-copy">' +
            '<div class="operator-action-popup-item-primary">' + escapeHtml(String(item.primary || '')) + '</div>' +
            '<div class="operator-action-popup-item-secondary">' + escapeHtml(String(item.secondary || '')) + '</div>' +
          '</div>' +
          badgeHtml +
        '</li>'
      );
    }).join('');

    var moreHtml = remainingCount > 0
      ? '<div class="operator-action-popup-more">+ ' + remainingCount + ' more item' + (remainingCount === 1 ? '' : 's') + ' waiting</div>'
      : '';

    var position = Number(payload.position || 1);
    var total = Number(payload.total || 1);
    var metaText = total > 1
      ? ('Reminder ' + position + ' of ' + total + ' · Rotates on your next visit')
      : 'Operator action reminder';

    var overlay = document.createElement('div');
    overlay.className = 'operator-action-popup-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'operatorActionPopupTitle');
    overlay.innerHTML =
      '<div class="operator-action-popup-card operator-action-popup-card--' + tone + '">' +
        '<div class="operator-action-popup-header">' +
          '<div class="operator-action-popup-head-left">' +
            '<span class="operator-action-popup-icon" aria-hidden="true">' + popupIconSvg(popup.id) + '</span>' +
            '<div>' +
              '<div class="operator-action-popup-eyebrow">' + escapeHtml(String(popup.eyebrow || 'ACTION NEEDED')) + '</div>' +
              '<h5 class="operator-action-popup-title" id="operatorActionPopupTitle">' + escapeHtml(String(popup.title || 'Pending Operator Action')) + '</h5>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="operator-action-popup-close" aria-label="Close">&times;</button>' +
        '</div>' +
        '<div class="operator-action-popup-body">' +
          '<p class="operator-action-popup-summary">' + escapeHtml(String(popup.summary || '')) + '</p>' +
          (itemsHtml ? '<ul class="operator-action-popup-list">' + itemsHtml + '</ul>' : '') +
          moreHtml +
        '</div>' +
        '<div class="operator-action-popup-footer">' +
          '<div class="operator-action-popup-actions">' +
            '<button type="button" class="btn btn-outline-secondary rounded-pill px-3 operator-popup-later-btn">Later</button>' +
            '<button type="button" class="' + ctaClass + ' operator-popup-action-btn">' + escapeHtml(String(popup.actionLabel || 'Open')) + '</button>' +
          '</div>' +
          '<div class="operator-action-popup-meta">' +
            '<span>' + escapeHtml(metaText) + '</span>' +
            '<span>' + escapeHtml(String(popup.count || 0)) + ' pending</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    function closePopup() {
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
    }

    function onKeyDown(ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closePopup();
      }
    }

    overlay.querySelector('.operator-action-popup-close').addEventListener('click', closePopup);
    overlay.querySelector('.operator-popup-later-btn').addEventListener('click', closePopup);
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) closePopup();
    });

    overlay.querySelector('.operator-popup-action-btn').addEventListener('click', function () {
      var targetUrl = String(popup.actionUrl || '').trim();
      closePopup();
      if (!targetUrl) return;

      // Smart same-page focus when operator is already on the target screen
      if (popup.id === 'match_unmatched_boards' && (pathname === '/public/board-logs' || pathname === '/board-logs')) {
        var pendingBtn = document.querySelector('#supplyFilterGroup [data-supply-filter="pending"]');
        if (pendingBtn instanceof HTMLElement) {
          pendingBtn.click();
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
      }
      if (popup.id === 'undone_manufacturings' && (pathname === '/public/shop-floor' || pathname === '/public-shop-floor')) {
        var areaEl = document.getElementById('operationAreasContainer');
        if (areaEl) {
          areaEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
      }
      if (popup.id === 'undone_manufacturings' && pathname === '/shop-floor') {
        var moEl = document.getElementById('manufacturing-orders');
        if (moEl) {
          moEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
      }

      window.location.assign(targetUrl);
    });

    document.addEventListener('keydown', onKeyDown, true);
    document.body.appendChild(overlay);
  }

  async function maybeShowNextPopup(trigger) {
    if (inFlight || document.hidden || isAnotherModalOpen()) return;
    var state = readRotationState();
    var now = Date.now();
    var elapsed = now - (state.lastShownAt || 0);

    if (trigger === 'visit') {
      if (hasShownThisVisit() && elapsed < SAME_TAB_RETURN_COOLDOWN_MS) return;
      if (!hasShownThisVisit() && state.lastShownAt > 0 && elapsed < MIN_NEW_VISIT_GAP_MS) return;
    } else {
      // Returning to an already-open tab/kiosk at a different time
      if (elapsed < SAME_TAB_RETURN_COOLDOWN_MS) return;
    }

    inFlight = true;
    try {
      var endpoint = isPublicSurface
        ? '/public/shop-floor/operator-popups'
        : '/shop-floor/api/operator-popups';
      if (state.lastShownId) {
        endpoint += '?lastShown=' + encodeURIComponent(state.lastShownId);
      }

      var response = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok) return;
      var payload = await response.json();
      if (payload && payload.ok && payload.popup) {
        renderOperatorActionPopup(payload);
      }
    } catch (_err) {
      // Non-blocking: silently retry on next access
    } finally {
      inFlight = false;
    }
  }

  // Initial access check (short delay so page renders smoothly first)
  window.setTimeout(function () {
    maybeShowNextPopup('visit');
  }, 900);

  // Rotate to the next popup when operator returns to the open app/kiosk later
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      window.setTimeout(function () {
        maybeShowNextPopup('return');
      }, 600);
    }
  });
  window.addEventListener('focus', function () {
    window.setTimeout(function () {
      maybeShowNextPopup('return');
    }, 600);
  });
}

// ─── Web Audio Notification Sounds ────────────────────────────────────
// Synthesized, zero-dependency notification chimes for:
// - 'success': successful submissions (board logs, client match, check-in/out, work orders)
// - 'new_job': new manufacturing/work order or task alert
// - 'new_board_log': new board intake log or stock-needed alert
// - 'forgotten_checkout': missing/forgotten attendance check-out warning
function setupNotificationSounds() {
  var MUTE_STORAGE_KEY = 'uv_notification_sounds_muted_v1';
  var SEEN_BOARD_LOGS_KEY = 'uv_seen_board_log_ids_v1';
  var SEEN_JOBS_KEY = 'uv_seen_job_ids_v1';
  var audioCtx = null;
  var pendingSoundKind = null;
  var lastPlayedByKind = {};

  function isMuted() {
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
    } catch (_err) {
      return false;
    }
  }

  function setMuted(muted) {
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
    } catch (_err) {
      // ignore
    }
  }

  function getAudioContext() {
    if (audioCtx) return audioCtx;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
      return audioCtx;
    } catch (_err) {
      return null;
    }
  }

  function playToneSequence(ctx, notes) {
    var baseTime = ctx.currentTime + 0.01;
    notes.forEach(function (n) {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.freq, baseTime + n.start);

      var peak = typeof n.gain === 'number' ? n.gain : 0.16;
      var tStart = baseTime + n.start;
      var tEnd = tStart + n.duration;
      gain.gain.setValueAtTime(0.0001, tStart);
      gain.gain.exponentialRampToValueAtTime(peak, tStart + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(tStart);
      osc.stop(tEnd + 0.02);
    });
  }

  var PATTERNS = {
    // Cheerful ascending triad chime (C5 -> E5 -> G5)
    success: [
      { freq: 523.25, start: 0.0, duration: 0.11, type: 'triangle', gain: 0.16 },
      { freq: 659.25, start: 0.09, duration: 0.12, type: 'triangle', gain: 0.16 },
      { freq: 783.99, start: 0.18, duration: 0.22, type: 'sine', gain: 0.18 },
    ],
    // Crisp upbeat double-ding (E5 -> A5)
    new_job: [
      { freq: 659.25, start: 0.0, duration: 0.14, type: 'sine', gain: 0.18 },
      { freq: 880.0, start: 0.14, duration: 0.26, type: 'sine', gain: 0.2 },
    ],
    // Warm two-note marimba chime (D5 -> G5)
    new_board_log: [
      { freq: 587.33, start: 0.0, duration: 0.13, type: 'triangle', gain: 0.18 },
      { freq: 783.99, start: 0.13, duration: 0.24, type: 'triangle', gain: 0.18 },
    ],
    // Gentle attention-getting alert pulse (A4 -> F4 -> A4)
    forgotten_checkout: [
      { freq: 440.0, start: 0.0, duration: 0.16, type: 'triangle', gain: 0.19 },
      { freq: 349.23, start: 0.18, duration: 0.16, type: 'triangle', gain: 0.19 },
      { freq: 440.0, start: 0.36, duration: 0.24, type: 'triangle', gain: 0.19 },
    ],
  };

  function playAppSound(kind) {
    if (isMuted()) return false;
    var soundKey = PATTERNS[kind] ? kind : 'success';
    var now = Date.now();
    if (lastPlayedByKind[soundKey] && now - lastPlayedByKind[soundKey] < 900) {
      return false;
    }

    var ctx = getAudioContext();
    if (!ctx) return false;

    if (ctx.state === 'suspended') {
      pendingSoundKind = soundKey;
      ctx.resume().then(function () {
        if (ctx.state === 'running' && pendingSoundKind) {
          var queued = pendingSoundKind;
          pendingSoundKind = null;
          lastPlayedByKind[queued] = Date.now();
          playToneSequence(ctx, PATTERNS[queued]);
        }
      }).catch(function () {
        // Will play automatically on first user tap/click via unlockAudio
      });
      return false;
    }

    lastPlayedByKind[soundKey] = now;
    playToneSequence(ctx, PATTERNS[soundKey]);
    return true;
  }

  function unlockAudio() {
    var ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().then(function () {
        if (pendingSoundKind && ctx.state === 'running') {
          var queued = pendingSoundKind;
          pendingSoundKind = null;
          playAppSound(queued);
        }
      }).catch(function () {
        // ignore
      });
    } else if (pendingSoundKind) {
      var queued = pendingSoundKind;
      pendingSoundKind = null;
      playAppSound(queued);
    }
  }

  ['pointerdown', 'keydown', 'touchstart'].forEach(function (evt) {
    window.addEventListener(evt, unlockAudio, { passive: true });
  });

  window.playAppSound = playAppSound;
  window.appSounds = {
    play: playAppSound,
    isMuted: isMuted,
    setMuted: setMuted,
  };

  // Detect page-load triggers (successful redirect, forgotten checkout banner, new board logs, new jobs)
  window.setTimeout(function () {
    try {
      var params = new URLSearchParams(window.location.search || '');
      var hasSuccessFlash =
        Boolean(params.get('message') || params.get('success')) ||
        Boolean(document.querySelector('.alert-success:not(.d-none)'));

      var hasForgottenCheckout = Boolean(
        document.querySelector('[data-i18n="failed_checkout_title"], [data-forgotten-checkout="true"]'),
      );

      if (hasForgottenCheckout) {
        playAppSound('forgotten_checkout');
      } else if (hasSuccessFlash) {
        playAppSound('success');
      }

      // Detect newly arrived board logs on board pages
      var boardIdEls = document.querySelectorAll('[data-board-log-id], [data-intake-id]');
      if (boardIdEls.length > 0) {
        var currentBoardIds = [];
        boardIdEls.forEach(function (el) {
          var id = el.getAttribute('data-board-log-id') || el.getAttribute('data-intake-id');
          if (id) currentBoardIds.push(String(id));
        });
        var prevBoardsRaw = window.sessionStorage.getItem(SEEN_BOARD_LOGS_KEY);
        if (prevBoardsRaw) {
          var prevBoards = new Set(JSON.parse(prevBoardsRaw));
          var hasNewBoard = currentBoardIds.some(function (id) { return !prevBoards.has(id); });
          if (hasNewBoard && !hasSuccessFlash) {
            playAppSound('new_board_log');
          }
        }
        window.sessionStorage.setItem(SEEN_BOARD_LOGS_KEY, JSON.stringify(currentBoardIds.slice(0, 200)));
      }

      // Detect newly arrived jobs / work orders on shop-floor pages
      var jobIdEls = document.querySelectorAll('[data-wo-id], [data-mo-id]');
      if (jobIdEls.length > 0) {
        var currentJobIds = [];
        jobIdEls.forEach(function (el) {
          var id = el.getAttribute('data-wo-id') || el.getAttribute('data-mo-id');
          if (id) currentJobIds.push(String(id));
        });
        var prevJobsRaw = window.sessionStorage.getItem(SEEN_JOBS_KEY);
        if (prevJobsRaw) {
          var prevJobs = new Set(JSON.parse(prevJobsRaw));
          var hasNewJob = currentJobIds.some(function (id) { return !prevJobs.has(id); });
          if (hasNewJob && !hasSuccessFlash && !hasForgottenCheckout) {
            playAppSound('new_job');
          }
        }
        window.sessionStorage.setItem(SEEN_JOBS_KEY, JSON.stringify(currentJobIds.slice(0, 200)));
      }
    } catch (_err) {
      // Non-fatal
    }
  }, 350);
}

// ─── Similar Client Name Warning Popup & Multi-Log Client Transfer Modal ─────
(function setupSimilarClientAndTransferTools() {
  var lastDismissedSimilarKey = '';

  function removeOverlay(id) {
    var existing = document.getElementById(id);
    if (existing) existing.remove();
  }

  /**
   * Checks for phonetically/fuzzy similar client names (e.g. Alphonse vs Alphonce / Alfonce)
   * and shows a clear confirmation popup allowing the operator to keep their pick or switch.
   */
  window.checkAndWarnSimilarClients = async function checkAndWarnSimilarClients(opts) {
    if (!opts || !opts.partnerName) return;
    var partnerId = Number(opts.partnerId || 0);
    var partnerName = String(opts.partnerName || '').trim();
    if (!partnerName || partnerName.toLowerCase() === 'pending client matching') return;

    var key = partnerId + ':' + partnerName.toLowerCase();
    if (opts.skipIfSameAsLast && lastDismissedSimilarKey === key) return;

    var endpoint = opts.endpoint || '/shop-floor/partners/similar';
    try {
      var url = endpoint + '?partnerId=' + encodeURIComponent(String(partnerId)) + '&name=' + encodeURIComponent(partnerName);
      var res = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) return;
      var payload = await res.json().catch(function () { return {}; });
      var similar = Array.isArray(payload && payload.similar) ? payload.similar : [];
      if (!similar.length) return;

      if (typeof window.playAppSound === 'function') {
        window.playAppSound('new_board_log');
      }

      removeOverlay('uvSimilarClientOverlay');
      var overlay = document.createElement('div');
      overlay.id = 'uvSimilarClientOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2050;background:rgba(15,23,42,0.58);display:flex;align-items:center;justify-content:center;padding:16px;';

      var rowsHtml = similar.map(function (c, idx) {
        var meta = [c.reason || 'Similar name', c.phone ? ('Tel: ' + c.phone) : ''].filter(Boolean).join(' · ');
        return (
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;margin-bottom:8px;">' +
            '<div style="min-width:0;flex:1;">' +
              '<div style="font-weight:700;color:#0f172a;font-size:0.92rem;word-break:break-word;">' + escapeHtml(c.name) + '</div>' +
              '<div style="font-size:0.76rem;color:#64748b;">' + escapeHtml(meta) + '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-sm btn-outline-primary rounded-pill fw-semibold uv-pick-similar-btn" data-idx="' + idx + '" style="white-space:nowrap;">Use This</button>' +
          '</div>'
        );
      }).join('');

      overlay.innerHTML =
        '<div role="dialog" aria-modal="true" style="width:100%;max-width:480px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.25);border:2px solid #f59e0b;">' +
          '<div style="background:linear-gradient(135deg,#b45309,#f59e0b);color:#fff;padding:16px 20px;">' +
            '<div style="font-size:0.74rem;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;opacity:0.95;">⚠️ Similar Client Names Found</div>' +
            '<h5 style="margin:4px 0 0;font-weight:800;font-size:1.05rem;">Double-check the right client!</h5>' +
          '</div>' +
          '<div style="padding:16px 20px;max-height:60vh;overflow-y:auto;">' +
            '<p style="font-size:0.88rem;color:#334155;margin:0 0 12px;">' +
              'You selected <strong>' + escapeHtml(partnerName) + '</strong>, but there ' +
              (similar.length === 1 ? 'is another client' : 'are ' + similar.length + ' other clients') +
              ' with a very similar name. Confirm you picked the right one, or switch below:' +
            '</p>' +
            rowsHtml +
          '</div>' +
          '<div style="padding:12px 20px;background:#f8fafc;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="btn btn-sm btn-warning rounded-pill fw-bold px-3 uv-keep-selected-btn">✓ Keep "' + escapeHtml(partnerName) + '"</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(overlay);

      overlay.querySelector('.uv-keep-selected-btn').addEventListener('click', function () {
        lastDismissedSimilarKey = key;
        removeOverlay('uvSimilarClientOverlay');
      });

      overlay.querySelectorAll('.uv-pick-similar-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var idx = Number(btn.getAttribute('data-idx'));
          var picked = similar[idx];
          if (picked) {
            lastDismissedSimilarKey = picked.partnerId + ':' + String(picked.name || '').toLowerCase();
            removeOverlay('uvSimilarClientOverlay');
            if (typeof opts.onPickAlternative === 'function') {
              opts.onPickAlternative({ partnerId: picked.partnerId, name: picked.name });
            }
          }
        });
      });
    } catch (_err) {
      // Non-fatal
    }
  };

  /**
   * Opens the multi-log client transfer modal for transferring 1 or more board logs
   * from a source client to a new destination client.
   */
  window.openBoardTransferModal = function openBoardTransferModal(opts) {
    removeOverlay('uvBoardTransferOverlay');
    var logs = Array.isArray(opts.logsForClient) ? opts.logsForClient : [];
    if (!logs.length) return;

    var selectedTargetId = 0;
    var selectedTargetName = '';
    var searchTimer = null;

    var overlay = document.createElement('div');
    overlay.id = 'uvBoardTransferOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2020;background:rgba(15,23,42,0.58);display:flex;align-items:center;justify-content:center;padding:14px;';

    var logsHtml = logs.map(function (log) {
      var checked = String(log.id) === String(opts.clickedId) ? 'checked' : '';
      return (
        '<label style="display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;margin-bottom:6px;cursor:pointer;">' +
          '<input type="checkbox" class="form-check-input mt-1 uv-transfer-log-cb" value="' + escapeHtml(log.id) + '" ' + checked + ' />' +
          '<div style="min-width:0;flex:1;">' +
            '<div style="font-weight:700;font-size:0.86rem;color:#0f172a;">' + escapeHtml(log.productName) + ' <span style="color:#059669;">(×' + escapeHtml(log.qty) + ')</span></div>' +
            '<div style="font-size:0.74rem;color:#64748b;">' + escapeHtml(log.date || 'Today') + '</div>' +
          '</div>' +
        '</label>'
      );
    }).join('');

    var pinSectionHtml = opts.requirePin
      ? '<div style="margin-top:12px;">' +
          '<label style="display:block;font-size:0.82rem;font-weight:700;color:#334155;margin-bottom:4px;">Your 4-Digit Attendance PIN <span style="color:#dc2626;">*</span></label>' +
          '<input type="password" inputmode="numeric" maxlength="8" id="uvTransferPinInput" class="form-control" placeholder="Enter your 4-digit Odoo PIN" autocomplete="off" />' +
        '</div>'
      : '';

    overlay.innerHTML =
      '<div role="dialog" aria-modal="true" style="width:100%;max-width:520px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 24px 48px rgba(15,23,42,0.28);">' +
        '<div style="background:#1e293b;color:#fff;padding:15px 20px;display:flex;align-items:center;justify-content:space-between;gap:10px;">' +
          '<div>' +
            '<div style="font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;opacity:0.8;">⇄ Transfer Board Logs</div>' +
            '<h5 style="margin:2px 0 0;font-weight:800;font-size:1rem;">From: ' + escapeHtml(opts.sourceClientName) + '</h5>' +
          '</div>' +
          '<button type="button" class="btn-close btn-close-white uv-transfer-close" aria-label="Close"></button>' +
        '</div>' +
        '<div style="padding:16px 20px;max-height:72vh;overflow-y:auto;">' +
          '<div id="uvTransferError" class="alert alert-danger py-2 px-3 small d-none mb-3"></div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">' +
            '<span style="font-size:0.82rem;font-weight:700;color:#334155;">Select board log(s) to transfer (' + logs.length + ' available):</span>' +
            '<button type="button" class="btn btn-link btn-sm p-0 fw-semibold text-decoration-none" id="uvTransferToggleAll">Select All</button>' +
          '</div>' +
          '<div style="max-height:190px;overflow-y:auto;padding:6px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:14px;">' +
            logsHtml +
          '</div>' +
          '<div style="position:relative;">' +
            '<label style="display:block;font-size:0.82rem;font-weight:700;color:#334155;margin-bottom:4px;">Transfer To New Client <span style="color:#dc2626;">*</span></label>' +
            '<input type="text" id="uvTransferPartnerInput" class="form-control" placeholder="Search destination client..." autocomplete="off" />' +
            '<div id="uvTransferPartnerDropdown" class="list-group shadow border d-none" style="position:absolute;left:0;right:0;top:100%;z-index:2030;max-height:200px;overflow-y:auto;background:#fff;border-radius:10px;margin-top:4px;"></div>' +
          '</div>' +
          pinSectionHtml +
        '</div>' +
        '<div style="padding:12px 20px;background:#f8fafc;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px;">' +
          '<button type="button" class="btn btn-sm btn-outline-secondary rounded-pill px-3 uv-transfer-close">Cancel</button>' +
          '<button type="button" class="btn btn-sm btn-primary rounded-pill fw-bold px-3" id="uvTransferSubmitBtn">⇄ Transfer Selected</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);

    var errorEl = overlay.querySelector('#uvTransferError');
    var partnerInput = overlay.querySelector('#uvTransferPartnerInput');
    var dropdown = overlay.querySelector('#uvTransferPartnerDropdown');
    var submitBtn = overlay.querySelector('#uvTransferSubmitBtn');
    var toggleAllBtn = overlay.querySelector('#uvTransferToggleAll');

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.classList.remove('d-none');
    }

    function clearError() {
      errorEl.classList.add('d-none');
    }

    function pickTargetPartner(id, name, skipSimilarCheck) {
      selectedTargetId = Number(id || 0);
      selectedTargetName = String(name || '').trim();
      partnerInput.value = selectedTargetName;
      dropdown.classList.add('d-none');
      clearError();
      if (!skipSimilarCheck && selectedTargetId > 0 && selectedTargetName) {
        window.checkAndWarnSimilarClients({
          partnerId: selectedTargetId,
          partnerName: selectedTargetName,
          endpoint: opts.similarEndpoint,
          onPickAlternative: function (alt) {
            pickTargetPartner(alt.partnerId, alt.name, true);
          },
        });
      }
    }

    overlay.querySelectorAll('.uv-transfer-close').forEach(function (btn) {
      btn.addEventListener('click', function () { removeOverlay('uvBoardTransferOverlay'); });
    });

    toggleAllBtn.addEventListener('click', function () {
      var cbs = Array.from(overlay.querySelectorAll('.uv-transfer-log-cb'));
      var allChecked = cbs.every(function (cb) { return cb.checked; });
      cbs.forEach(function (cb) { cb.checked = !allChecked; });
      toggleAllBtn.textContent = allChecked ? 'Select All' : 'Deselect All';
    });

    async function searchPartners(q) {
      try {
        var res = await fetch(opts.searchEndpoint + '?q=' + encodeURIComponent(q || ''), {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (!res.ok) return;
        var data = await res.json().catch(function () { return {}; });
        var results = Array.isArray(data.results) ? data.results : [];
        dropdown.innerHTML = '';
        if (!results.length) {
          dropdown.innerHTML = '<div class="p-2 text-muted small text-center">No clients found</div>';
        } else {
          results.slice(0, 30).forEach(function (p) {
            var pid = Number(p.id || p.partnerId || 0);
            if (!pid || pid === Number(opts.sourcePartnerId)) return;
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'list-group-item list-group-item-action text-start py-2 px-3';
            btn.style.border = 'none';
            btn.innerHTML = '<div class="fw-semibold text-dark" style="font-size:0.86rem;">' + escapeHtml(p.name || '') + '</div>';
            btn.addEventListener('click', function () {
              pickTargetPartner(pid, p.name || '', false);
            });
            dropdown.appendChild(btn);
          });
        }
        dropdown.classList.remove('d-none');
      } catch (_err) {
        // ignore
      }
    }

    partnerInput.addEventListener('focus', function () {
      searchPartners(partnerInput.value.trim());
    });
    partnerInput.addEventListener('input', function () {
      selectedTargetId = 0;
      selectedTargetName = '';
      if (searchTimer) window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () {
        searchPartners(partnerInput.value.trim());
      }, 220);
    });

    submitBtn.addEventListener('click', async function () {
      clearError();
      var chosenIds = Array.from(overlay.querySelectorAll('.uv-transfer-log-cb:checked')).map(function (cb) { return cb.value; });
      if (!chosenIds.length) {
        showError('Please select at least one board log to transfer.');
        return;
      }
      if (!selectedTargetId || !selectedTargetName) {
        showError('Please choose a destination client from the search list.');
        return;
      }
      var pinVal = '';
      if (opts.requirePin) {
        var pinEl = overlay.querySelector('#uvTransferPinInput');
        pinVal = String(pinEl ? pinEl.value : '').trim();
        if (!pinVal) {
          showError('Please enter your 4-digit Odoo attendance PIN.');
          return;
        }
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Transferring...';
      try {
        var headers = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        };
        if (opts.csrfToken) headers['X-CSRF-Token'] = opts.csrfToken;
        var res = await fetch(opts.transferEndpoint, {
          method: 'POST',
          headers: headers,
          credentials: 'same-origin',
          body: JSON.stringify({
            entryIds: chosenIds,
            targetPartnerId: selectedTargetId,
            targetCustomerName: selectedTargetName,
            pin: pinVal || undefined,
            _csrf: opts.csrfToken || undefined,
          }),
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Could not transfer board logs.');
        }

        removeOverlay('uvBoardTransferOverlay');
        appNotify(data.message || ('Transferred ' + chosenIds.length + ' log(s) to ' + selectedTargetName + '.'), { type: 'success' });
        if (typeof opts.onTransferred === 'function') {
          opts.onTransferred(data);
        } else {
          window.setTimeout(function () { window.location.reload(); }, 900);
        }
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Transfer failed.');
        submitBtn.disabled = false;
        submitBtn.textContent = '⇄ Transfer Selected';
      }
    });
  };

  // Global delegated click handler for small transfer icon buttons on board log cards
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.btn-open-transfer-modal');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();

    var mode = btn.getAttribute('data-transfer-mode') || 'auth';
    var clickedId = btn.getAttribute('data-intake-id') || '';
    var sourcePartnerId = Number(btn.getAttribute('data-partner-id') || 0);
    var sourceClientName = btn.getAttribute('data-client-name') || '';
    if (!clickedId || !sourcePartnerId) return;

    // Gather all active transfer buttons on this page belonging to the same source client
    var allBtns = Array.from(document.querySelectorAll('.btn-open-transfer-modal'));
    var seen = new Set();
    var logsForClient = [];
    allBtns.forEach(function (b) {
      var pid = Number(b.getAttribute('data-partner-id') || 0);
      var id = b.getAttribute('data-intake-id') || '';
      if (pid === sourcePartnerId && id && !seen.has(id)) {
        seen.add(id);
        logsForClient.push({
          id: id,
          productName: b.getAttribute('data-product-name') || 'Board',
          qty: b.getAttribute('data-qty') || '1',
          date: b.getAttribute('data-date') || '',
        });
      }
    });

    var csrfMeta = document.querySelector('meta[name="csrf-token"]');
    var csrfInput = document.querySelector('input[name="_csrf"]');
    var csrfToken = (csrfMeta && csrfMeta.getAttribute('content')) || (csrfInput && csrfInput.value) || '';

    window.openBoardTransferModal({
      clickedId: clickedId,
      sourcePartnerId: sourcePartnerId,
      sourceClientName: sourceClientName,
      logsForClient: logsForClient,
      searchEndpoint: mode === 'public' ? '/public/board-logs/partners/search' : '/shop-floor/partners/search',
      similarEndpoint: mode === 'public' ? '/public/board-logs/partners/similar' : '/shop-floor/partners/similar',
      transferEndpoint: mode === 'public' ? '/public/board-logs/transfer-client' : '/shop-floor/boards/transfer-client',
      requirePin: mode === 'public',
      csrfToken: csrfToken,
    });
  });
})();
