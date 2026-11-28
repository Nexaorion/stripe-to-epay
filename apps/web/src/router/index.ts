import { createRouter, createWebHistory } from 'vue-router';
import { api } from '../api/client';

let cachedAuthChecked = false;
let cachedAuthenticated = false;

export function setAuthState(authed: boolean) {
  cachedAuthChecked = true;
  cachedAuthenticated = authed;
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/admin' },
    { path: '/pay/:tradeNo', name: 'checkout', component: () => import('../views/cashier/CheckoutView.vue') },
    { path: '/pay/:tradeNo/return', name: 'checkout-return', component: () => import('../views/cashier/ReturnView.vue') },
    { path: '/admin/login', name: 'admin-login', component: () => import('../views/admin/LoginView.vue') },
    {
      path: '/admin',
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
    },
  ],
});

router.beforeEach(async (to) => {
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
