'use client';

import { useSyncExternalStore } from 'react';

import { THEME_KEY } from './themeScript';

/**
 * Light / Dark appearance.
 *
 * The choice lives on the device (localStorage), not on the account: it is a
 * display preference, and a phone in a dark room and a desktop at noon can
 * reasonably differ. Light is the default and is the absence of the
 * attribute, so a missing or unreadable value can only ever mean Light.
 *
 * Applied as `data-theme="dark"` on <html>. `THEME_SCRIPT` (lib/themeScript.ts)
 * runs inline in the root layout's <head>, before first paint, so a reload never flashes the
 * other palette. Every colour comes from tokens (components/v2/v2.css and
 * auth.css restate them under `html[data-theme='dark']`), so switching is one
 * attribute — no reload, no remount, the user keeps their place.
 */

export type Theme = 'light' | 'dark';

const ATTR = 'data-theme';
const FADE_CLASS = 'v-theme-fade';
const FADE_MS = 300;
const EVENT = 'velvet:theme';

export function currentTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute(ATTR) === 'dark' ? 'dark' : 'light';
}

let fadeTimer: ReturnType<typeof setTimeout> | undefined;

/** Switches the whole interface at once and remembers the choice. */
export function setTheme(next: Theme): void {
  if (typeof document === 'undefined' || next === currentTheme()) return;
  const root = document.documentElement;

  // The fade is a class held for one switch only, so ordinary hovers keep
  // their own timings. Reduced motion gets the switch with no fade at all.
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!still) {
    root.classList.add(FADE_CLASS);
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => root.classList.remove(FADE_CLASS), FADE_MS);
  }

  if (next === 'dark') root.setAttribute(ATTR, 'dark');
  else root.removeAttribute(ATTR);

  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    /* private mode: the switch still applies for this visit */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  // Another tab switching changes this tab's stored value; follow it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_KEY) return;
    const want: Theme = e.newValue === 'dark' ? 'dark' : 'light';
    if (want !== currentTheme()) setTheme(want);
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The active theme. Server render assumes Light, the default. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme, () => 'light');
}
