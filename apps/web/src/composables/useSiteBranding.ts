import type { PublicSiteBranding } from '@stripe-to-epay/shared';
import { computed, ref, watch } from 'vue';
import { api } from '../api/client';
import { useTheme } from './useTheme';

const STORAGE_KEY = 'se_site_branding';
const DEFAULT_TITLE = 'Stripe Epay Gateway';
const DEFAULT_FAVICON = '/favicon.svg';

const branding = ref<PublicSiteBranding>({
  siteName: DEFAULT_TITLE,
  siteTitle: DEFAULT_TITLE,
  iconLightUrl: '',
  iconDarkUrl: '',
});

let initialized = false;
let inflight: Promise<void> | null = null;

function readCachedBranding(): PublicSiteBranding | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PublicSiteBranding>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      siteName: typeof parsed.siteName === 'string' && parsed.siteName ? parsed.siteName : DEFAULT_TITLE,
      siteTitle: typeof parsed.siteTitle === 'string' && parsed.siteTitle ? parsed.siteTitle : DEFAULT_TITLE,
      iconLightUrl: typeof parsed.iconLightUrl === 'string' ? parsed.iconLightUrl : '',
      iconDarkUrl: typeof parsed.iconDarkUrl === 'string' ? parsed.iconDarkUrl : '',
    };
  } catch {
    return null;
  }
}

function writeCachedBranding(data: PublicSiteBranding) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

function updateDocumentFavicon(iconUrl: string) {
  if (typeof document === 'undefined') return;
  const href = iconUrl.trim() || DEFAULT_FAVICON;

  const existing = document.head.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]');
  let managed: HTMLLinkElement | null = null;
  existing.forEach((node) => {
    if (node.id === 'se-favicon' && node instanceof HTMLLinkElement && !managed) {
      managed = node;
    } else {
      node.remove();
    }
  });

  if (!managed) {
    managed = document.createElement('link');
    managed.id = 'se-favicon';
    managed.rel = 'icon';
    document.head.appendChild(managed);
  }

  managed.removeAttribute('media');
  if (href.startsWith('data:image/svg+xml') || /\.svg(?:[?#].*)?$/i.test(href)) {
    managed.type = 'image/svg+xml';
  } else {
    managed.removeAttribute('type');
  }
  if (managed.getAttribute('href') !== href) {
    managed.href = href;
  }
}

export async function refreshSiteBranding(): Promise<PublicSiteBranding> {
  if (!inflight) {
    inflight = (async () => {
      try {
        const res = await api.get<PublicSiteBranding>('/api/site/branding');
        branding.value = {
          siteName: res.siteName || DEFAULT_TITLE,
          siteTitle: res.siteTitle || res.siteName || DEFAULT_TITLE,
          iconLightUrl: res.iconLightUrl || '',
          iconDarkUrl: res.iconDarkUrl || '',
        };
        writeCachedBranding(branding.value);
      } catch {
        // Keep current or cached values when offline.
      } finally {
        inflight = null;
      }
    })();
  }
  await inflight;
  return branding.value;
}

export function initSiteBranding() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const cached = readCachedBranding();
  if (cached) {
    branding.value = cached;
  }

  const { isDark } = useTheme();
  const effectiveTitle = computed(() => branding.value.siteTitle || branding.value.siteName || DEFAULT_TITLE);
  const activeIconUrl = computed(() =>
    isDark.value
      ? branding.value.iconDarkUrl || branding.value.iconLightUrl
      : branding.value.iconLightUrl || branding.value.iconDarkUrl,
  );

  watch(
    effectiveTitle,
    (title) => {
      if (typeof document !== 'undefined') {
        document.title = title;
      }
    },
    { immediate: true },
  );

  watch(
    activeIconUrl,
    (iconUrl) => {
      updateDocumentFavicon(iconUrl);
    },
    { immediate: true },
  );

  void refreshSiteBranding();
}

export function useSiteBranding() {
  initSiteBranding();
  const { isDark } = useTheme();

  const effectiveTitle = computed(() => branding.value.siteTitle || branding.value.siteName || DEFAULT_TITLE);
  const activeIconUrl = computed(() =>
    isDark.value
      ? branding.value.iconDarkUrl || branding.value.iconLightUrl
      : branding.value.iconLightUrl || branding.value.iconDarkUrl,
  );

  return {
    branding,
    effectiveTitle,
    activeIconUrl,
    refreshSiteBranding,
  };
}
