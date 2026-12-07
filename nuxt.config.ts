// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  // Client-only SPA so `nuxt generate` emits a static bundle Capacitor can
  // load from the device (no Node server inside the native app)
  ssr: false,
  // Theme colours, fonts and base styles (edit colours there)
  css: ['~/assets/css/main.css'],
  runtimeConfig: {
    public: {
      // Location debug log: records sensor inputs and filter decisions to a file on the phone (see
      // app/utils/location/README.md). Off by default; turn it on for a build with
      // NUXT_PUBLIC_LOCATION_DEBUG_LOG=true pnpm cap:run:ios
      locationDebugLog: false,
      // Diagnostics button on the map: live location numbers, a switch per accuracy fix, checkpoint marking. For
      // testers only; off by default. Turn it on for a build with NUXT_PUBLIC_LOCATION_DIAGNOSTICS=true (e.g. in .env)
      locationDiagnostics: false
    }
  },
  app: {
    // Fade between pages; the animation itself is in main.css (.page-*)
    pageTransition: { name: 'page', mode: 'out-in' },
    head: {
      title: 'Indoor Navigation',
      meta: [
        // viewport-fit=cover lets the app draw under the notch; the
        // env(safe-area-inset-*) paddings in the CSS keep content clear of it
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'theme-color', content: '#ffffff' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' }
      ],
      link: [
        // Iceberg font for the app name (used via --font-brand)
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Iceberg&display=swap' }
      ]
    }
  }
})
