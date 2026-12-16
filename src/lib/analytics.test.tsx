import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  CURRENCY,
  trackAddToCart,
  trackBeginCheckout,
  trackRemoveFromCart,
  trackViewItem,
} from './analytics';
import { CartProvider, useCart } from './context/cart';
import {
  CONSENT_STORAGE_KEY,
  CONSENT_VERSION,
  CookieConsentProvider,
  useCookieConsent,
} from './context/cookieConsent';

let gtag: ReturnType<typeof vi.fn>;

const storeConsent = (value: { version: number; analytics: boolean }) => {
  window.localStorage.setItem(
    CONSENT_STORAGE_KEY,
    JSON.stringify({ ...value, timestamp: new Date().toISOString() }),
  );
};

const viewTee = () => trackViewItem({ id: 12, name: 'Tee', price: 10, quantity: 1 });

beforeEach(() => {
  gtag = vi.fn();
  window.gtag = gtag;
  storeConsent({ version: CONSENT_VERSION, analytics: true });
});

afterEach(() => {
  Reflect.deleteProperty(window, 'gtag');
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('consent gate', () => {
  it('sends nothing when no consent is stored', () => {
    window.localStorage.clear();
    viewTee();
    expect(gtag).not.toHaveBeenCalled();
  });

  it('sends nothing when analytics was rejected', () => {
    storeConsent({ version: CONSENT_VERSION, analytics: false });
    viewTee();
    expect(gtag).not.toHaveBeenCalled();
  });

  it('sends nothing when the stored consent version does not match', () => {
    storeConsent({ version: CONSENT_VERSION + 1, analytics: true });
    viewTee();
    expect(gtag).not.toHaveBeenCalled();
  });

  it('sends nothing when the stored consent is unparseable', () => {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, '{not json');
    viewTee();
    expect(gtag).not.toHaveBeenCalled();
  });

  it('sends the event when analytics consent is granted', () => {
    viewTee();
    expect(gtag).toHaveBeenCalledWith('event', 'view_item', {
      currency: CURRENCY,
      value: 10,
      items: [{ item_id: '12', item_name: 'Tee', price: 10, quantity: 1 }],
    });
  });

  it('starts sending once consent is granted mid-session, without a reload', () => {
    window.localStorage.clear();
    viewTee();
    expect(gtag).not.toHaveBeenCalled();
    storeConsent({ version: CONSENT_VERSION, analytics: true });
    viewTee();
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it('sends nothing and does not throw when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(viewTee).not.toThrow();
    expect(gtag).not.toHaveBeenCalled();
  });
});

describe('consent cookie mirror', () => {
  const renderConsent = () =>
    renderHook(() => useCookieConsent(), { wrapper: CookieConsentProvider });

  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'shamanicca_consent=; path=/; max-age=0';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.cookie = 'shamanicca_consent=; path=/; max-age=0';
  });

  it('acceptAll writes shamanicca_consent=v1:granted', () => {
    const { result } = renderConsent();
    act(() => result.current.acceptAll());
    expect(document.cookie).toBe('shamanicca_consent=v1:granted');
  });

  it('rejectAll writes shamanicca_consent=v1:denied', () => {
    const { result } = renderConsent();
    act(() => result.current.rejectAll());
    expect(document.cookie).toBe('shamanicca_consent=v1:denied');
  });

  it('derives the version prefix from CONSENT_VERSION', () => {
    const { result } = renderConsent();
    act(() => result.current.acceptAll());
    expect(document.cookie).toBe(`shamanicca_consent=v${CONSENT_VERSION}:granted`);
    act(() => result.current.rejectAll());
    expect(document.cookie).toBe(`shamanicca_consent=v${CONSENT_VERSION}:denied`);
  });

  it('omits the domain attribute on localhost', () => {
    expect(window.location.hostname).toBe('localhost');
    const setCookie = vi.spyOn(document, 'cookie', 'set');
    const { result } = renderConsent();
    act(() => result.current.acceptAll());
    expect(setCookie.mock.calls).toEqual([
      [`shamanicca_consent=v${CONSENT_VERSION}:granted; path=/; SameSite=Lax; max-age=31536000`],
    ]);
  });

  it.each(['shamanicca.com', 'www.shamanicca.com'])('sets the root domain on %s', (hostname) => {
    vi.stubGlobal('location', { hostname });
    const setCookie = vi.spyOn(document, 'cookie', 'set');
    const { result } = renderConsent();
    act(() => result.current.acceptAll());
    expect(setCookie.mock.calls).toEqual([
      [
        `shamanicca_consent=v${CONSENT_VERSION}:granted; path=/; domain=.shamanicca.com; SameSite=Lax; max-age=31536000`,
      ],
    ]);
  });

  it.each([
    [true, 'granted'],
    [false, 'denied'],
  ])('mirrors stored consent on mount (analytics: %s)', (analytics, value) => {
    storeConsent({ version: CONSENT_VERSION, analytics });
    renderConsent();
    expect(document.cookie).toBe(`shamanicca_consent=v${CONSENT_VERSION}:${value}`);
  });

  it('writes no cookie on mount when the visitor has not decided', () => {
    renderConsent();
    expect(document.cookie).toBe('');
  });

  it('clears the cookie on mount when the stored consent version is stale', () => {
    document.cookie = `shamanicca_consent=v${CONSENT_VERSION - 1}:granted; path=/`;
    storeConsent({ version: CONSENT_VERSION - 1, analytics: true });
    renderConsent();
    expect(document.cookie).toBe('');
  });

  it('still records consent when document.cookie throws', () => {
    vi.spyOn(document, 'cookie', 'set').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const { result } = renderConsent();
    act(() => result.current.acceptAll());
    expect(result.current.consent).toEqual({ necessary: true, analytics: true, decided: true });
    expect(gtag).toHaveBeenCalledWith('consent', 'update', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
    });
  });
});

describe('analytics guards', () => {
  it('does nothing when gtag is absent', () => {
    Reflect.deleteProperty(window, 'gtag');
    expect(() => trackViewItem({ id: 12, name: 'Tee', price: 10, quantity: 1 })).not.toThrow();
  });

  it('swallows errors thrown by gtag', () => {
    window.gtag = () => {
      throw new Error('boom');
    };
    expect(() => trackAddToCart({ id: '12', name: 'Tee', price: 10, quantity: 1 })).not.toThrow();
  });

  it('drops items whose id is not a Woo databaseId', () => {
    trackViewItem({ id: 'cHJvZHVjdDoxMg==', name: 'Tee', price: 10, quantity: 1 });
    expect(gtag).not.toHaveBeenCalled();
  });
});

describe('payloads', () => {
  it('sends the shared item shape with currency and value', () => {
    trackRemoveFromCart({ id: '12', name: 'Tee', price: 10.1, quantity: 3 });
    expect(gtag).toHaveBeenCalledWith('event', 'remove_from_cart', {
      currency: CURRENCY,
      value: 30.3,
      items: [{ item_id: '12', item_name: 'Tee', price: 10.1, quantity: 3 }],
    });
  });

  it('begin_checkout uses the given subtotal as value', () => {
    trackBeginCheckout(
      [
        { id: '1', name: 'A', price: 5, quantity: 2 },
        { id: '2', name: 'B', price: 7, quantity: 1 },
      ],
      17,
    );
    expect(gtag).toHaveBeenCalledWith('event', 'begin_checkout', {
      currency: CURRENCY,
      value: 17,
      items: [
        { item_id: '1', item_name: 'A', price: 5, quantity: 2 },
        { item_id: '2', item_name: 'B', price: 7, quantity: 1 },
      ],
    });
  });
});

describe('cart wiring', () => {
  const product = { id: '42', name: 'Tee', slug: 'tee', price: 20 };

  it('fires add_to_cart with the added quantity', () => {
    const { result } = renderHook(() => useCart(), { wrapper: CartProvider });
    act(() => {
      result.current.addItem({ product, qty: 2, options: { size: 'M' } });
    });
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith('event', 'add_to_cart', {
      currency: CURRENCY,
      value: 40,
      items: [{ item_id: '42', item_name: 'Tee', price: 20, quantity: 2 }],
    });
  });

  it('fires remove_from_cart with the line looked up before removal', () => {
    const { result } = renderHook(() => useCart(), { wrapper: CartProvider });
    act(() => {
      result.current.addItem({ product, qty: 1, options: { size: 'M' } });
      result.current.addItem({ product, qty: 2, options: { size: 'M' } });
    });
    gtag.mockClear();
    act(() => {
      result.current.removeItem('42:M');
    });
    expect(result.current.items).toHaveLength(0);
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith('event', 'remove_from_cart', {
      currency: CURRENCY,
      value: 60,
      items: [{ item_id: '42', item_name: 'Tee', price: 20, quantity: 3 }],
    });
  });

  it('does not fire remove_from_cart for an unknown key', () => {
    const { result } = renderHook(() => useCart(), { wrapper: CartProvider });
    act(() => {
      result.current.removeItem('nope:');
    });
    expect(gtag).not.toHaveBeenCalled();
  });
});
