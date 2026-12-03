/* ============================================================
   Scroll animation (all pages).
   - Blocks fade/rise into place the first time they scroll into view.
   - A thin progress bar at the top edge tracks scroll position.
   Pure opacity/transform: layout is never touched, so nothing can overlap.
   Blocks that Deep Analysis / Call Sheet re-render after a filter change are
   picked up automatically.
   ============================================================ */
(() => {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const TARGETS = [
    '.hero', '.section-head', '.newbie-guide', '.insight-block', '.timing-head',
    '.onair-card', '.gpu-card', '.page-link-card', '.teaser-grid > *', '.game-grid > *',
    '.board-grid', '.about-content > *', 'footer',
  ].join(',');

  /* ---- progress bar (on <html> so the site-zoom wrapper can't affect position:fixed) ---- */
  const bar = document.createElement('div');
  bar.className = 'scroll-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.documentElement.appendChild(bar);
  let ticking = false;
  const paint = () => {
    ticking = false;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    bar.style.transform = `scaleX(${p})`;
  };
  window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } }, { passive: true });
  window.addEventListener('resize', paint);
  paint();

  if (reduce || !('IntersectionObserver' in window)) return;

  /* ---- reveal on scroll ---- */
  const io = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      const el = entry.target;
      if (entry.isIntersecting) {
        el.classList.add('fx-in');
        io.unobserve(el);
      } else if (entry.boundingClientRect.top < 0) {
        // Already scrolled past (e.g. page restored mid-way): show without animating.
        el.classList.add('fx-instant', 'fx-in');
        io.unobserve(el);
      }
    });
  }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });

  let settled = false;
  setTimeout(() => { settled = true; }, 1800);

  function scan() {
    let batch = 0;
    document.querySelectorAll(TARGETS).forEach(el => {
      if (el.dataset.fx) return;
      // Skip anything inside another animated block, and the modal/overlays.
      const parent = el.parentElement;
      if (parent && parent.closest(TARGETS)) { el.dataset.fx = 'nested'; return; }
      if (el.closest('.modal-backdrop')) { el.dataset.fx = 'skip'; return; }
      el.dataset.fx = '1';
      el.classList.add('fx-reveal');
      // After the first load animation, anything re-rendered while it is already
      // on screen (changing a dropdown, a view toggle, a sort) appears instantly,
      // so controls never feel laggy. Only content below the fold animates later.
      if (settled) {
        const r = el.getBoundingClientRect();
        if (r.bottom > 0 && r.top < window.innerHeight) {
          el.classList.add('fx-instant', 'fx-in');
          return;
        }
      }
      el.style.setProperty('--fx-delay', `${Math.min(batch, 6) * 70}ms`);
      batch++;
      io.observe(el);
    });
  }

  let queued = false;
  const queueScan = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  };
  new MutationObserver(queueScan).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', queueScan);
  queueScan();
})();
