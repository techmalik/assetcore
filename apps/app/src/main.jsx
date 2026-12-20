import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
// Self-hosted (bundled into dist) — client intranet servers may have no
// internet access, so no runtime dependency on Google Fonts' CDN.
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@assetcore/ui/index.css'
import { installStickyTableScroll } from './lib/stickyScroll.js'

// A browser driven by a script (Selenium, Puppeteer, Playwright) says so in
// navigator.webdriver. AssetCore is a private application, so on a live
// instance such a browser gets a notice instead of the app. Local development
// is left alone: the project's own browser tests are scripted browsers.
const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
if (import.meta.env.PROD && !local && navigator.webdriver) {
  document.getElementById('root').textContent = 'Automated browsers are not allowed to use AssetCore.'
  throw new Error('automated browser refused')
}

installStickyTableScroll()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
