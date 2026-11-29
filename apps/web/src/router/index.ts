import { extractCandidateAdminBase, normalizeAdminPath } from '@stripe-to-epay/shared';
import { ref } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import { api, ApiError, setActiveAdminEntry } from '../api/client';

let cachedAuthChecked = false;
let cachedAuthenticated = false;

export const adminBasePath = ref('');

const rejectedEntries = new Map<string, number>();
const REJECTED_ENTRY_TTL_MS = 30_000;

export function setAuthState(authed: boolean) {
  cachedAuthChecked = true;
  cachedAuthenticated = authed;
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'root', component: () => import('../views/public/LandingView.vue') },
    { path: '/pay/:tradeNo', name: 'checkout', component: () => import('../views/cashier/CheckoutView.vue') },
    { path: '/pay/:tradeNo/return', name: 'checkout-return', component: () => import('../views/cashier/ReturnView.vue') },
    { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../views/public/NotFoundView.vue') },
  ],
});

export function mountAdminRoutes(basePath: string) {
  const normalized = normalizeAdminPath(basePath);
  rejectedEntries.clear();

  if (router.hasRoute('admin-login')) {
    router.removeRoute('admin-login');
  }
  if (router.hasRoute('admin-root')) {
    router.removeRoute('admin-root');
  }

  router.addRoute({
    path: `${normalized}/login`,
    name: 'admin-login',
    component: () => import('../views/admin/LoginView.vue'),
  });

  router.addRoute({
    path: normalized,
    name: 'admin-root',
    component: () => import('../components/admin/AdminLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      { path: '', name: 'admin-dashboard', component: () => import('../views/admin/DashboardView.vue') },
      { path: 'orders', name: 'admin-orders', component: () => import('../views/admin/OrdersView.vue') },
      { path: 'merchants', name: 'admin-merchants', component: () => import('../views/admin/MerchantsView.vue') },
      { path: 'fee-rules', name: 'admin-fee-rules', component: () => import('../views/admin/FeeRulesView.vue') },
      { path: 'stripe', name: 'admin-stripe', component: () => import('../views/admin/StripeConfigView.vue') },
      { path: 'logs', name: 'admin-logs', component: () => import('../views/admin/LogsView.vue') },
      { path: 'settings', name: 'admin-settings', component: () => import('../views/admin/SecuritySettingsView.vue') },
    ],
  });

  adminBasePath.value = normalized;
  setActiveAdminEntry(normalized);
}

function readInjectedAdminBase(): string {
  if (typeof document === 'undefined') return '';
  return document.querySelector('meta[name="se-admin-base"]')?.getAttribute('content')?.trim() ?? '';
}

const injectedAdminBase = readInjectedAdminBase();
if (injectedAdminBase) {
  mountAdminRoutes(injectedAdminBase);
}

async function verifyAdminEntry(candidateBase: string): Promise<boolean> {
  const rejectedAt = rejectedEntries.get(candidateBase);
  if (rejectedAt && Date.now() - rejectedAt < REJECTED_ENTRY_TTL_MS) {
    return false;
  }
  try {
    await api.get('/api/admin/auth/status', {
      headers: { 'X-Admin-Entry': candidateBase },
    });
    return true;
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 404) {
        rejectedEntries.set(candidateBase, Date.now());
      } else if (err.status === 429) {
        // Throttled by the server probe limiter; do not cache the path as invalid.
        return false;
      }
    }
    return false;
  }
}

router.beforeEach(async (to) => {
  if (to.name === 'not-found') {
    const candidate = extractCandidateAdminBase(to.path);
    if (candidate && candidate !== adminBasePath.value) {
      const valid = await verifyAdminEntry(candidate);
      if (valid) {
        mountAdminRoutes(candidate);
        const resolved = router.resolve(to.fullPath);
        if (resolved.name !== 'not-found') {
          return { path: to.path, query: to.query, hash: to.hash, replace: true };
        }
      }
    }
    return true;
  }

  if (!to.meta.requiresAuth) return true;
  if (!cachedAuthChecked) {
    try {
      await api.get('/api/admin/auth/me');
      cachedAuthenticated = true;
    } catch {
      cachedAuthenticated = false;
    }
    cachedAuthChecked = true;
  }
  if (!cachedAuthenticated) {
    return { name: 'admin-login', query: { redirect: to.fullPath } };
  }
  return true;
});
