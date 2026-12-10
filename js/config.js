/*
 * BLACK INK configuration
 * Keep this file safe for public GitHub Pages deployment.
 * Supabase anon/public key is intended for browser use with properly configured RLS.
 * NEVER put a Supabase service_role key or other private secret here.
 */
window.BLACK_INK_CONFIG = {
  // Optional. Leave blank to use the editor without an account.
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",

  // Public proofreading API. Online requests are disabled until the user explicitly consents.
  SPELLCHECK_ENDPOINT: "https://speller.town",

  // Local-first editor settings.
  AUTOSAVE_DELAY_MS: 700,
  SPELLCHECK_DELAY_MS: 1300,
  MAX_HISTORY_ITEMS: 120
};
