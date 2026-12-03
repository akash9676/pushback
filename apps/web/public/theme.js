try { var t = localStorage.getItem('pb-theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch (e) {}
// Follow theme changes made in other tabs, and on the marketing page around the live preview.
addEventListener('storage', function (e) {
  if (e.key !== 'pb-theme' && e.key !== null) return;
  var v = e.newValue; if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
});
