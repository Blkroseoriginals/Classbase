// Owner-only gate for /admin/. Load after /config.js, the Supabase script and cb.js.
// Signed-out visitors go to log in; signed-in teachers who aren't the owner go to
// their Teacher Hub. The real protection is in the database: every owner query is
// checked by row-level security (public.is_owner()), so hiding the page is only UX.
(function () {
  if (!window.CB || !window.CB.live) return;   // preview mode keeps the sample console
  const root = document.documentElement;
  root.style.visibility = 'hidden';
  window.CB_OWNER = window.CB.requireOwner().then((r) => { root.style.visibility = ''; return r; });
})();
