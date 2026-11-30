import { createApp } from 'vue'
import 'virtual:uno.css'
import 'antdv-next/dist/reset.css'
import './styles/theme.css'
import './composables/useTheme'
import App from './App.vue'
import { router } from './router'

createApp(App).use(router).mount('#app')
