// Omnichalk Worker. Serves the static site from ./public and one generated file,
// /config.js, which tells the pages where the Supabase project is.
//
// Set these in Cloudflare: Workers & Pages > classbase > Settings > Variables and Secrets
//   SUPABASE_URL              https://<project-ref>.supabase.co
//   SUPABASE_PUBLISHABLE_KEY  sb_publishable_...  (or the legacy "anon public" key)
// Both are meant to be public. Never put the secret or service_role key here:
// this file refuses to serve one.

import { handleChalke } from './chalke.js';
import { handleGoogle } from './google.js';
import { handleBellImport } from './bell-import.js';
import { handleClassCheck } from './class-check.js';
import { handleStandardsImport } from './standards-import.js';

function isSecretKey(key) {
  if (key.startsWith('sb_secret_')) return true;
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload.role === 'service_role';
    } catch {
      return false;
    }
  }
  return false;
}

function configScript(env) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  let key = String(env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '').trim();
  let warning = '';
  if (key && isSecretKey(key)) {
    key = '';
    warning = 'SUPABASE_PUBLISHABLE_KEY is a secret key. Replace it with the publishable (anon) key.';
  }
  const ok = /^https:\/\/[a-z0-9.-]+$/i.test(url) && key;
  const cfg = ok ? { supabaseUrl: url, supabaseKey: key } : {};
  if (warning) cfg.warning = warning;
  return `window.CLASSBASE_CONFIG=${JSON.stringify(cfg)};`;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/config.js') {
      return new Response(configScript(env), {
        headers: {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    }
    if (pathname === '/api/chalke') return handleChalke(request, env);
    if (pathname.startsWith('/api/google/')) return handleGoogle(request, env);
    if (pathname === '/api/bell-import') return handleBellImport(request, env);
    if (pathname === '/api/standards-import') return handleStandardsImport(request, env);
    if (pathname === '/api/class-check') return handleClassCheck(request, env);
    return env.ASSETS.fetch(request);
  },
};
