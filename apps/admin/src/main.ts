import 'virtual:uno.css'
import 'antdv-next/dist/reset.css'
import '@github/relative-time-element'
import './styles/theme.css'
import './composables/useTheme'
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'

createApp(App).use(router).mount('#app')
