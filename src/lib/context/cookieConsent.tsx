/**
 * cookieConsent.tsx — Cookie consent state management
 *
 * Manages whether the user has accepted or declined cookies.
 * This is required by GDPR (EU privacy law) — you cannot collect analytics
 * data without the user's explicit consent.
 *
 * CONSENT CATEGORIES:
 *  - necessary: always true (the app can't function without these)
 *  - analytics: user decides (controls Google Analytics data collection)
 *
 * HOW IT WORKS:
 *  1. On first visit: `decided: false` → the CookieConsent banner is shown
 *  2. User clicks "Accept All" → analytics enabled, saved to localStorage
 *  3. User clicks "Reject All" → analytics stays blocked, saved to localStorage
 *  4. On next visit: reads from localStorage, GA consent is immediately updated
 *
 * GA CONSENT MODE v2 INTEGRATION:
 *  `pushGtagConsent(true/false)` calls window.gtag('consent', 'update', ...)
 *  This is the signal GA4 waits for before collecting data.
 *  The initial defaults (denied) were set in _app.tsx before the GA script loaded.
 *
 * VERSIONING:
 *  CONSENT_VERSION = 1 — if we ever change what we track, bump this number.
 *  Old stored consents with a different version are discarded, forcing the user
 *  to re-decide, which is required when consent scope changes under GDPR.
 */

'use client';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

// ─── Types ───────────────────────────────────────────────────────────────────

export type ConsentCategory = 'necessary' | 'analytics';

export type ConsentState = {
  necessary: true;
  analytics: boolean;
  decided: boolean;
};

type ConsentContextValue = {
  consent: ConsentState;
  acceptAll: () => void;
  rejectAll: () => void;
};

// ─── Storage ─────────────────────────────────────────────────────────────────

const STORAGE_KEY = 'shamanicca-cookie-consent';
export const CONSENT_VERSION = 1;
export { STORAGE_KEY as CONSENT_STORAGE_KEY };

const DEFAULT_CONSENT: ConsentState = {
  necessary: true,
  analytics: false,
  decided: false,
};

type StoredConsent = {
  version: number;
  analytics: boolean;
  timestamp: string;
};

function readStored(): ConsentState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: StoredConsent = JSON.parse(raw);
    if (parsed.version !== CONSENT_VERSION) return null;
    return { necessary: true, analytics: Boolean(parsed.analytics), decided: true };
  } catch {
    return null;
  }
}

function isStoredVersionStale(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw !== null && (JSON.parse(raw) as StoredConsent).version !== CONSENT_VERSION;
  } catch {
    return false;
  }
}

function persist(analytics: boolean) {
  const payload: StoredConsent = {
    version: CONSENT_VERSION,
    analytics,
    timestamp: new Date().toISOString(),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

// Mirror for master.shamanicca.com (WooCommerce checkout), which cannot read this
// origin's localStorage. PHP reads the value, so it stays a plain string:
// `v<CONSENT_VERSION>:<granted|denied>`. The version lets PHP reject outdated consent.
function setConsentCookie(value: string, maxAge: number) {
  try {
    const { hostname } = window.location;
    // Browsers reject a Domain the host doesn't belong to (localhost, Vercel previews).
    const isShamanicca = hostname === 'shamanicca.com' || hostname.endsWith('.shamanicca.com');
    const domain = isShamanicca ? '; domain=.shamanicca.com' : '';
    document.cookie = `shamanicca_consent=${value}; path=/${domain}; SameSite=Lax; max-age=${maxAge}`;
  } catch {
    // document.cookie can throw (e.g. sandboxed iframes); localStorage remains the source of truth.
  }
}

function writeConsentCookie(analytics: boolean) {
  setConsentCookie(`v${CONSENT_VERSION}:${analytics ? 'granted' : 'denied'}`, 31536000);
}

function clearConsentCookie() {
  setConsentCookie('', 0);
}

// ─── GA Consent Mode v2 ───────────────────────────────────────────────────────

declare global {
  interface Window {
    gtag: (...args: unknown[]) => void;
    dataLayer: unknown[];
  }
}

function pushGtagConsent(analytics: boolean) {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
  window.gtag('consent', 'update', {
    analytics_storage: analytics ? 'granted' : 'denied',
    ad_storage: 'denied',
  });
}

// ─── Context ──────────────────────────────────────────────────────────────────

const ConsentContext = createContext<ConsentContextValue | undefined>(undefined);

export function CookieConsentProvider({ children }: { children: React.ReactNode }) {
  const [consent, setConsent] = useState<ConsentState>(DEFAULT_CONSENT);

  useEffect(() => {
    const stored = readStored();
    if (stored) {
      setConsent(stored);
      writeConsentCookie(stored.analytics);
      pushGtagConsent(stored.analytics);
    } else if (isStoredVersionStale()) {
      clearConsentCookie();
    }
  }, []);

  const acceptAll = useCallback(() => {
    const next: ConsentState = { necessary: true, analytics: true, decided: true };
    setConsent(next);
    persist(true);
    writeConsentCookie(true);
    pushGtagConsent(true);
  }, []);

  const rejectAll = useCallback(() => {
    const next: ConsentState = { necessary: true, analytics: false, decided: true };
    setConsent(next);
    persist(false);
    writeConsentCookie(false);
    pushGtagConsent(false);
  }, []);

  return (
    <ConsentContext.Provider value={{ consent, acceptAll, rejectAll }}>
      {children}
    </ConsentContext.Provider>
  );
}

export function useCookieConsent() {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error('useCookieConsent must be used within CookieConsentProvider');
  return ctx;
}
