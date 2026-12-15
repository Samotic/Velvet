/**
 * The pre-paint theme script and its storage key, as plain data.
 *
 * Its own module, without 'use client', because the root layout (a server
 * component) inlines it: importing a value out of a client module hands the
 * server a client reference proxy instead of the string. lib/theme.ts is the
 * client half and imports the key from here, so the two cannot disagree.
 */
export const THEME_KEY = 'velvet.theme';

/**
 * Inline in <head>, before first paint. Tiny and defensive: storage can throw
 * in private modes, and a failure must leave the page in Light.
 */
export const THEME_SCRIPT = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.setAttribute('data-theme','dark')}catch(e){}`;
