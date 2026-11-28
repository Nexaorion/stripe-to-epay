import './styles/preflight.css';
import 'virtual:uno.css';
import { createApp } from 'vue';
import App from './App.vue';
import { initTheme } from './composables/useTheme';
import { router } from './router';

initTheme();
createApp(App).use(router).mount('#app');
