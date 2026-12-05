const entry = new URL('index.html', self.registration.scope).href

self.addEventListener('install', event => {
  const files = FILES.map(file => new Request(new URL(file, self.registration.scope), { cache: 'reload' }))
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(files)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key !== CACHE && key.startsWith('progressao-carga-'))
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  event.respondWith(caches.open(CACHE).then(async cache => {
    if (request.mode === 'navigate') {
      return (await cache.match(entry)) ?? fetch(request)
    }
    // The build serves identical bytes for same-origin module and ordinary asset requests.
    return (await cache.match(request, { ignoreVary: true })) ?? fetch(request)
  }))
})
