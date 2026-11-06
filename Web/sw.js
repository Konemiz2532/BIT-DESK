// sw.js — service worker (Lần 83): CHỈ nhận thông báo đẩy và mở đúng trang khi bấm vào thông báo.
// Không lưu cache, không chạy offline (tránh kẹt trang cũ sau mỗi lần cập nhật). Đặt ở gốc để phạm vi là cả app. Server cho tải không cần đăng nhập (không chứa gì riêng).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Nội dung do server gửi (Server/push.js): { t: tiêu đề, b: nội dung, u: trang mở khi bấm, g: tag (cùng tag → thay thông báo cũ), s: 1 = không phát âm thanh }
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { b: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.t || 'QLCV', {
    body: d.b || '', tag: d.g || undefined, renotify: !!d.g, silent: !!d.s,
    icon: 'asset/app-192.png', badge: 'asset/app-192.png', data: { u: d.u || 'index.html' }
  }));
});

// Bấm thông báo: app đang mở → chuyển sang cửa sổ đó và mở trang; chưa mở → mở mới
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.u) || 'index.html', self.registration.scope).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = list.find(c => c.url.startsWith(self.registration.scope));
    if (w) { try { await w.focus(); if (w.url !== url) await w.navigate(url); return; } catch { } }
    await self.clients.openWindow(url);
  })());
});

// Hãng đổi đăng ký (hết hạn / làm mới khóa) → đăng ký lại, báo server (cookie phiên đi kèm vì cùng địa chỉ)
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    const r = await fetch('api/push/state', { headers: { 'X-Requested-With': 'qlcv' } }); if (!r.ok) return;
    const key = (await r.json()).key, raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
    await fetch('api/push/subscribe', { method: 'POST', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()) });
  })().catch(() => {}));
});
