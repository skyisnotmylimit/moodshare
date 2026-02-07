import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __firebase_config: JSON.stringify(process.env.VITE_FIREBASE_CONFIG || ''),
    __app_id: JSON.stringify(process.env.VITE_APP_ID || 'mood-tracker-shared'),
    __initial_auth_token: JSON.stringify(process.env.VITE_INITIAL_AUTH_TOKEN || undefined),
  },
})
