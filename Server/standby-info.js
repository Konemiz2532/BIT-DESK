// Server/standby-info.js — Lần 392: cho trang Quản trị (tab Hệ thống) biết Production đang chạy ở đâu (server hay laptop dự phòng)
// và, khi đang chạy trên laptop, tình trạng server (mất liên lạc / đã online, chờ đến giờ lấy lại tên / đang trả tên).
// Nguồn: `tailscale status --json` (tên máy, máy kia online không) + D:\BIT-Sites\project-91\Backups\Standby\status.json (chỉ có trên laptop, do
// Deploy\standby\standby-*.ps1 ghi). Xem project note/DESIGN-may-chu-du-phong.md. Không có Tailscale / không phải máy thật → { where: 'unknown' }.
const fs = require('fs'), path = require('path'), os = require('os'), { execFile } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');                         // D:\BIT-Sites\project-91 (Production\Server → ..\..)
const STATUS = path.join(ROOT, 'Backups', 'Standby', 'status.json');
const DBB = path.join(ROOT, 'Backups', 'DB-backups');
const TS = ['C:\\Program Files\\Tailscale\\tailscale.exe', '/usr/bin/tailscale'].find(p => fs.existsSync(p)) || 'tailscale';
const short = n => String(n || '').split('.')[0].toLowerCase();
const ms = s => { const t = Date.parse(s || ''); return Number.isFinite(t) && t > 0 ? t : null; };

function tsStatus() {
  return new Promise(res => execFile(TS, ['status', '--json'], { timeout: 6000, windowsHide: true }, (err, out) => {
    if (err) return res(null); try { res(JSON.parse(out)); } catch { res(null); }
  }));
}
function readStatus() { try { return JSON.parse(fs.readFileSync(STATUS, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } }
const stampMs = n => { const x = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(n); return x ? new Date(+x[1], +x[2] - 1, +x[3], +x[4], +x[5], +x[6]).getTime() : null; };

async function info() {
  const ts = await tsStatus();
  if (!ts || !ts.Self) return { where: 'unknown', machine: os.hostname() };
  const self = short(ts.Self.DNSName), peers = Object.values(ts.Peer || {});
  const peer = p => p ? { name: short(p.DNSName), online: !!p.Online, lastSeen: ms(p.LastSeen) } : null;
  const st = readStatus();
  if (st) {   // máy này là laptop dự phòng (có status.json) — đang chạy được tức là đang mang tên bitdesk
    const srv = peers.find(p => short(p.DNSName).startsWith('bitdesk'));
    const back = ms(st.serverBackSince), wait = +st.returnWaitMin || 30;
    return {
      where: 'laptop', machine: os.hostname(), self, mode: st.mode || 'standby-active',
      promotedAt: ms(st.promotedAt), promotedFrom: st.promotedFrom || '',
      server: peer(srv), serverBackSince: back, returnAt: back ? back + wait * 60000 : null, returnWaitMin: wait,
      lastReturnError: st.lastReturnError || ''
    };
  }
  // máy này là server: laptop dự phòng có online không, bản sao gần nhất laptop kéo về lúc nào (thư mục pull-* do standby-replicate tạo)
  const lap = peers.find(p => short(p.DNSName) === 'ca-jump-host');
  let lastPull = null; try { const l = fs.readdirSync(DBB).filter(n => n.startsWith('pull-')).sort(); lastPull = l.length ? stampMs(l[l.length - 1]) : null; } catch { /* không có thư mục */ }
  return { where: 'server', machine: os.hostname(), self, laptop: peer(lap), lastPull };
}

module.exports = { info };
