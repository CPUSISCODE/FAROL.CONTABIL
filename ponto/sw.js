// Farol Ponto — guarda no aparelho o reconhecimento facial (arquivos grandes, baixados uma vez só).
// A página e a API sempre vêm da rede: o ponto nunca é batido "offline".
const CACHE = 'farol-ponto-v2';
const FIXOS = ['vendor/face-api.js', 'vendor/modelos/tiny_face_detector_model-weights_manifest.json', 'vendor/modelos/tiny_face_detector_model.bin',
  'vendor/modelos/face_landmark_68_model-weights_manifest.json', 'vendor/modelos/face_landmark_68_model.bin',
  'vendor/modelos/face_recognition_model-weights_manifest.json', 'vendor/modelos/face_recognition_model.bin', 'icone-192.png', 'icone-512.png', 'img/farol-torre.png', 'img/farol-raio-e.png', 'img/farol-raio-d.png'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FIXOS)).catch(() => {})); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.includes('/vendor/') || u.pathname.includes('/img/') || u.pathname.endsWith('.png')) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((resp) => { const cp = resp.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return resp; })));
    return;
  }
  // página: rede primeiro; sem internet mostra a última versão (só para avisar que precisa de conexão)
  e.respondWith(fetch(e.request).then((resp) => { const cp = resp.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return resp; }).catch(() => caches.match(e.request)));
});
