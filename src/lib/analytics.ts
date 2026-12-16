import { CONSENT_STORAGE_KEY, CONSENT_VERSION } from './context/cookieConsent';

export const CURRENCY = 'USD';

export type AnalyticsItem = {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
};

export type AnalyticsItemInput = {
  id: string | number | null | undefined;
  name: string;
  price: number;
  quantity: number;
};

type EcommerceEventName = 'view_item' | 'add_to_cart' | 'remove_from_cart' | 'begin_checkout';

// item_id must equal the Woo databaseId sent in the headless_checkout URL
// (parseInt of the cart product id). A WPGraphQL node id is base64 and
// parses to NaN, so it is rejected rather than reported.
function toItemId(id: AnalyticsItemInput['id']): string | null {
  const n = typeof id === 'number' ? id : parseInt(String(id ?? ''), 10);
  return Number.isInteger(n) && n > 0 ? String(n) : null;
}

function toAnalyticsItem(input: AnalyticsItemInput): AnalyticsItem | null {
  const itemId = toItemId(input.id);
  if (!itemId || !(input.quantity > 0)) return null;
  return {
    item_id: itemId,
    item_name: input.name,
    price: Number.isFinite(input.price) ? input.price : 0,
    quantity: input.quantity,
  };
}

const roundMoney = (n: number) => Math.round(n * 100) / 100;

// Reads persisted consent directly: CartProvider sits above
// CookieConsentProvider, so the hook is unavailable here. Read on every call
// so accepting the banner mid-session takes effect without a reload.
function hasAnalyticsConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return false;
    const stored = parsed as { version?: unknown; analytics?: unknown };
    return stored.version === CONSENT_VERSION && stored.analytics === true;
  } catch {
    return false;
  }
}

function sendEcommerceEvent(
  name: EcommerceEventName,
  inputs: AnalyticsItemInput[],
  value?: number,
): void {
  try {
    if (typeof window === 'undefined') return;
    if (!hasAnalyticsConsent()) return;
    if (typeof window.gtag !== 'function') return;
    const items = inputs
      .map(toAnalyticsItem)
      .filter((i): i is AnalyticsItem => i !== null);
    if (items.length === 0) return;
    const total = value ?? items.reduce((acc, i) => acc + i.price * i.quantity, 0);
    window.gtag('event', name, { currency: CURRENCY, value: roundMoney(total), items });
  } catch {
    // Analytics must never break the storefront.
  }
}

export function trackViewItem(item: AnalyticsItemInput): void {
  sendEcommerceEvent('view_item', [item]);
}

export function trackAddToCart(item: AnalyticsItemInput): void {
  sendEcommerceEvent('add_to_cart', [item]);
}

export function trackRemoveFromCart(item: AnalyticsItemInput): void {
  sendEcommerceEvent('remove_from_cart', [item]);
}

export function trackBeginCheckout(items: AnalyticsItemInput[], subtotal: number): void {
  sendEcommerceEvent('begin_checkout', items, subtotal);
}
