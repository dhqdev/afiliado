// Service worker do painel: deixa o app instalável e abrindo mesmo sem rede.
// A API (/api) e o /health nunca passam pelo cache: o status das conexões é sempre o real.
const CACHE = 'ballys-v13'
const SHELL = ['/', '/style.css', '/bolinho.js', '/app.js', '/afiliados.js', '/fluxo.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png']

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

// rede primeiro (o painel sempre pega a versão nova), cache só como reserva offline
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/api') || url.pathname === '/health') return
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then(c => c.put(e.request.mode === 'navigate' ? '/' : e.request, copy))
        }
        return res
      })
      .catch(() => caches.match(e.request.mode === 'navigate' ? '/' : e.request).then(r => r || Response.error()))
  )
})
