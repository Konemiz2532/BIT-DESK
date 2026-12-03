// Server/server-check.js — Lần 400: nút "Kiểm tra server" (trang Quản trị → Hệ thống và nút Desktop laptop).
// Khám máy SERVER thật: Tailscale (online? relay hay trực tiếp), vào được qua SSH không, bật máy lúc nào, có tắt bất thường / màn hình xanh không, ổ đĩa, RAM, CPU,
// mạng (Wi-Fi hay dây), máy chủ BIT Desk trên server, link công khai. Chạy trên máy nào cũng được:
//   • trên SERVER: khám chính nó (server-health.js) • trên LAPTOP: kiểm Tailscale + SSH sang server chạy server-health.js (cần khóa SSH của người chạy máy chủ)
//   node server-check.js [--text]   → JSON (mặc định) hoặc văn bản (nút Desktop)
const fs = require('fs'), os = require('os'), path = require('path'), https = require('https'), { execFile } = require('child_process');
const health = require('./server-health');
const SERVER_IP = process.env.BITDESK_SERVER_IP || '100.126.98.6';
const PUBLIC = process.env.BITDESK_PUBLIC || 'https://bitdesk.bitdxstudio.com';
const KEY = process.env.BITDESK_SSH_KEY || path.join(os.homedir(), '.ssh', 'id_ed25519_bitserver');
const SRV_NODE = 'C:\\Program Files\\nodejs\\node.exe', SRV_SCRIPT = 'D:/BIT-Sites/project-91/Production/Server/server-health.js';
const TS = ['C:\\Program Files\\Tailscale\\tailscale.exe', '/usr/bin/tailscale'].find(p => fs.existsSync(p)) || 'tailscale';
const short = n => String(n || '').split('.')[0].toLowerCase();
const GB = n => (n / 1073741824).toFixed(1) + ' GB';
const when = t => t ? new Date(t).toLocaleString('vi-VN', { hour12: false }) : '?';
const dur = s => s < 3600 ? Math.max(1, Math.round(s / 60)) + ' phút' : s < 172800 ? Math.round(s / 3600 * 10) / 10 + ' giờ' : Math.round(s / 86400) + ' ngày';
const exec = (cmd, args, ms) => new Promise(res => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4e6, encoding: 'utf8' }, (err, out, serr) => res({ err, out: String(out || ''), serr: String(serr || '') })));
const link = () => new Promise(res => { const t0 = Date.now(), rq = https.get(PUBLIC + '/login.html', { timeout: 12000 }, r => { r.resume(); res({ status: r.statusCode, ms: Date.now() - t0 }); }); rq.on('timeout', () => { rq.destroy(); res({ status: 0, ms: 12000 }); }); rq.on('error', () => res({ status: 0, ms: Date.now() - t0 })); });
const WORST = { bad: 3, warn: 2, ok: 1, info: 0 };

async function check() {
  const items = [], add = (key, status, label, text, lines) => items.push(lines && lines.length > 1 ? { key, status, label, text, lines } : { key, status, label, text });
  const t = await exec(TS, ['status', '--json'], 8000); let ts = null; try { ts = JSON.parse(t.out); } catch { /* không có Tailscale */ }
  const selfIps = ts && ts.Self ? ts.Self.TailscaleIPs || [] : [], onServer = selfIps.includes(SERVER_IP);
  const srvPeer = ts && !onServer ? Object.values(ts.Peer || {}).find(p => (p.TailscaleIPs || []).includes(SERVER_IP)) : null;
  const lapPeer = ts && onServer ? Object.values(ts.Peer || {}).find(p => short(p.DNSName) === 'ca-jump-host') : null;
  const selfName = ts && ts.Self ? short(ts.Self.DNSName) : '';
  let where = 'unknown', sb = null; try { sb = await require('./standby-info').info(); where = sb.where; } catch { /* không có thông tin dự phòng */ }
  const out = { checkedAt: Date.now(), from: onServer ? 'server' : 'laptop', production: where, items, health: null };

  // --- ai đang là Production
  if (where === 'server') add('where', 'ok', 'Production đang chạy trên', 'Server — đúng như bình thường');
  else if (where === 'laptop') add('where', 'warn', 'Production đang chạy trên', `Laptop dự phòng (từ ${when(sb.promotedAt)}) — server không giữ tên bitdesk`);
  else add('where', 'info', 'Production đang chạy trên', 'Không xác định (thiếu Tailscale?)');

  // --- Tailscale / liên lạc với server
  let h = null;
  if (onServer) {
    add('ts', ts.Self.Online ? 'ok' : 'bad', 'Tailscale của server', ts.Self.Online ? `Online, tên "${selfName}"` : 'Server không online trên Tailscale');
    h = await health.collect();
  } else if (!ts) {
    add('ts', 'bad', 'Tailscale', 'Máy này không đọc được Tailscale — không kiểm tra được server');
  } else if (!srvPeer) {
    add('ts', 'bad', 'Tailscale của server', 'Không thấy server (IP ' + SERVER_IP + ') trong Tailscale');
  } else if (!srvPeer.Online) {
    add('ts', 'bad', 'Tailscale của server', `Server MẤT LIÊN LẠC${srvPeer.LastSeen && Date.parse(srvPeer.LastSeen) > 0 ? ' (thấy lần cuối ' + when(Date.parse(srvPeer.LastSeen)) + ')' : ''} — tắt máy, treo, mất điện hoặc mất mạng`);
  } else {
    const rel = !srvPeer.CurAddr && srvPeer.Relay, name = short(srvPeer.DNSName);
    add('ts', 'ok', 'Tailscale của server', `Online, tên "${name}"${rel ? ' • kết nối qua máy chủ trung chuyển (relay) — hơi chậm' : srvPeer.CurAddr ? ' • kết nối trực tiếp' : ''}`);
    if (!fs.existsSync(KEY)) add('ssh', 'warn', 'Vào server (SSH)', 'Máy chạy ứng dụng chưa có khóa SSH vào server — không khám sâu được. Dùng nút "Kiểm tra server" trên Desktop laptop để khám đầy đủ.');
    else {
      const r = await exec('ssh', ['-i', KEY, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12', '-o', 'LogLevel=ERROR', 'admin@' + SERVER_IP, `& '${SRV_NODE}' ${SRV_SCRIPT}`], 45000);
      try { h = JSON.parse(r.out.slice(r.out.indexOf('{'))); if (h.error) throw new Error(h.error); add('ssh', 'ok', 'Vào server (SSH)', 'Vào được, đã khám máy'); }
      catch { h = null; add('ssh', 'warn', 'Vào server (SSH)', 'Server online trên Tailscale nhưng không khám được qua SSH' + (r.serr ? ': ' + r.serr.trim().split('\n').pop().slice(0, 120) : ' (dịch vụ OpenSSH hoặc file server-health.js chưa có trên server?)')); }
    }
  }
  out.health = h;

  if (h) {
    const D = h.disks.D || h.disks.C;
    add('boot', h.uptimeSec < 900 ? 'warn' : 'info', 'Bật máy lúc', `${when(h.bootAt)} (đã chạy ${dur(h.uptimeSec)})${h.uptimeSec < 900 ? ' — vừa khởi động lại' : ''}`);
    const cr = (h.crashes || []).filter(c => c.at && h.now - c.at < 48 * 3600e3);
    if (h.crashes === null) add('crash', 'info', 'Tắt máy bất thường', 'Không đọc được nhật ký Windows');
    else if (!cr.length) add('crash', 'ok', 'Tắt máy bất thường (48 giờ)', 'Không có');
    else {
      const cl = cr.map(c => `${c.diedAt ? when(c.diedAt) + ' (mở lại ' + when(c.at).slice(0, 5) + ')' : 'không rõ (mở lại ' + when(c.at) + ')'}${c.bugcheck ? ' (lần trước MÀN HÌNH XANH mã 0x' + c.bugcheck.toString(16).toUpperCase() + ' — thường do driver thiết bị hoặc RAM)' : ' (lần trước tắt đột ngột: mất điện / treo máy / giữ nút nguồn)'}`);
      add('crash', cr.some(c => c.bugcheck) ? 'bad' : 'warn', 'Tắt máy bất thường (48 giờ)', 'Windows ghi nhận tắt lúc: ' + cl.join('; '), cl);
    }
    // --- Dấu vết nguyên nhân (Lần 401): lỗi ổ đĩa, sức khỏe ổ cứng, file dump, hộp đen
    const de = (h.diskEvents || []).filter(e => e.at && h.now - e.at < 48 * 3600e3);
    if (h.diskEvents === null) add('diskerr', 'info', 'Lỗi ổ đĩa trong nhật ký Windows', 'Không đọc được');
    else if (!de.length) add('diskerr', 'ok', 'Lỗi ổ đĩa trong nhật ký Windows (48 giờ)', 'Không có');
    else {
      const down = (h.crashes || []).filter(c => c.at);   // diedAt = giờ máy chết thật (từ sự kiện 6008); không có thì dùng giờ mở lại máy
      const rel = down.map(c => { const T = c.diedAt || c.at, e = de.filter(x => x.at < T && T - x.at < 60 * 60e3).sort((a, b) => b.at - a.at)[0]; return e ? `lỗi ổ đĩa lúc ${when(e.at)} → ${Math.round((T - e.at) / 60e3)} phút trước giờ Windows ghi nhận tắt ${when(T)}` : null; }).filter(Boolean);
      const dl = de.slice(0, 5).map(e => `${when(e.at)} [${e.provider} ${e.id}]`);
      add('diskerr', 'bad', 'Lỗi ổ đĩa trong nhật ký Windows (48 giờ)', `${de.length} lần: ${dl.join('; ')}${rel.length ? ' — ĐÁNG NGỜ: ' + rel.join('; ') : ''}`,
        [`${de.length} lần lỗi${de.length > dl.length ? ' (hiện ' + dl.length + ' lần mới nhất)' : ''}`, ...dl, ...rel.map(x => 'ĐÁNG NGỜ: ' + x)]);
    }
    for (const d of h.smart || []) {
      const a = d.attr || {}, bad = [], warn = [];
      if (d.predictFail) bad.push('Windows dự báo ổ SẮP HỎNG');
      if (a['5'] > 0) bad.push(`${a['5']} sector đã bị thay thế (5)`);
      if (a['197'] > 0) bad.push(`${a['197']} sector đang chờ xử lý (197) — dấu hiệu bề mặt đĩa hỏng`);
      if (a['199'] > 0) warn.push(`${a['199']} lỗi truyền dữ liệu SATA (199) — nghi dây cáp / cổng SATA lỏng`);
      if (d.readErr > 0) warn.push(`${d.readErr} lỗi đọc`);
      if (d.tempC > 55) warn.push(`nóng ${d.tempC}°C`);
      if (d.health && d.health !== 'Healthy') bad.push('tình trạng ' + d.health);
      const sHead = `${d.media === 'SSD' ? 'SSD' : 'HDD'} ${d.gb} GB, đã chạy ${d.hours != null ? Math.round(d.hours / 24) + ' ngày' : '?'}${d.tempC != null ? ', ' + d.tempC + '°C' : ''}`, sBad = bad.concat(warn);
      add('smart-' + d.n, bad.length ? 'bad' : warn.length ? 'warn' : 'ok', `Ổ cứng ${d.name} ${d.letters ? '(' + d.letters + ')' : ''}`,
        `${sHead}${sBad.length ? ' — ' + sBad.join('; ') : ' — không có dấu hiệu lỗi'}`, [sHead, ...sBad]);
    }
    const bcs = (h.bugchecks || []).filter(b => b.at && h.now - b.at < 7 * 86400e3), dm = h.dumps || [];
    if (cr.length || bcs.length) add('dump', dm.length ? 'info' : 'warn', 'File dump (ghi lại nguyên nhân màn hình xanh)',
      dm.length ? dm.slice(0, 4).map(x => `${x.file} (${Math.round(x.size / 1048576)} MB, ${when(x.at)})`).join('; ') + ' — gửi file này để phân tích driver nào gây lỗi' : 'Chưa có file dump (các lần chết trước khi cấu hình ghi dump). Từ lần sau Windows sẽ lưu dump vào C:\\Windows\\MEMORY.DMP / Minidump.',
      dm.length ? [...dm.slice(0, 4).map(x => `${x.file} (${Math.round(x.size / 1048576)} MB, ${when(x.at)})`), 'Gửi file này để phân tích driver nào gây lỗi'] : ['Chưa có file dump (các lần chết trước khi cấu hình ghi dump)', 'Từ lần sau Windows sẽ lưu dump vào C:\\Windows\\MEMORY.DMP / Minidump']);
    const bb = h.blackbox;
    if (!bb || !bb.installed) add('blackbox', 'warn', 'Hộp đen (ghi tình trạng mỗi phút)', 'Chưa cài — chạy server-harden-logging.ps1 trên server');
    else {
      const age = (h.now - bb.lastAt) / 60e3;
      add('blackbox', age < 3 ? 'ok' : 'warn', 'Hộp đen (ghi tình trạng mỗi phút)', age < 3 ? `Đang ghi (dòng mới nhất ${Math.round(age * 60)} giây trước, ${bb.count} dòng trong 48 giờ)` : `KHÔNG ghi: dòng cuối ${when(bb.lastAt)} — tác vụ "BIT Desk Blackbox" bị dừng?`);
      const fmt = r => r ? `CPU ${r.cpu}%, RAM trống ${r.memFreeMB} MB, ổ ${Object.entries(r.disk || {}).map(([k, v]) => `${k} ${v.ms}ms/hàng đợi ${v.q}`).join(' · ')}, ping cổng ${r.gwMs == null ? 'MẤT' : r.gwMs + 'ms'}, Internet ${r.netMs == null ? 'MẤT' : r.netMs + 'ms'}, Wi-Fi ${r.wifi == null ? '?' : r.wifi + '%'}, Tailscale ${r.ts}, máy chủ ${r.app ? 'chạy' : 'không'}, top: ${(r.top || []).join(' ')}` : '?';
      for (const g of bb.gaps) add('gap', 'info', `Máy mất (hộp đen ngừng ghi) ${when(g.from)} → ${when(g.to)}`, `${Math.round((g.to - g.from) / 60e3)} phút. Tình trạng phút cuối: ${fmt(g.before)}`, [`${Math.round((g.to - g.from) / 60e3)} phút`, `Tình trạng phút cuối: ${fmt(g.before)}`]);
    }
    if (D) { const p = Math.round(D.free / D.total * 100); add('disk', D.free < 5 * 1073741824 || p < 5 ? 'bad' : p < 15 ? 'warn' : 'ok', 'Ổ đĩa dữ liệu', `Còn trống ${GB(D.free)} / ${GB(D.total)} (${p}%)`); }
    const mp = Math.round(h.mem.free / h.mem.total * 100); add('mem', h.mem.free < 300 * 1048576 ? 'bad' : mp < 12 ? 'warn' : 'ok', 'Bộ nhớ RAM', `Còn trống ${Math.round(h.mem.free / 1048576)} MB / ${Math.round(h.mem.total / 1048576)} MB (${mp}%)`);
    if (h.cpu != null) add('cpu', h.cpu > 90 ? 'warn' : 'ok', 'CPU', `Đang dùng ${h.cpu}%`);
    const w = h.network && h.network.wifi, eth = h.network && h.network.ethernetUp;
    if (w && /connected/i.test(w.state) && !/dis/i.test(w.state)) add('net', eth ? 'ok' : (w.signal != null && w.signal < 50 ? 'warn' : 'info'), 'Mạng', `${eth ? 'Có dây mạng, ' : 'Đang dùng WI-FI "' + w.ssid + '"'}${w.signal != null && !eth ? ', sóng ' + w.signal + '%' : ''}${eth ? '' : ' — nên cắm dây mạng (Wi-Fi chập chờn là nguyên nhân hay gặp của mất kết nối)'}`);
    else if (eth) add('net', 'ok', 'Mạng', 'Đang dùng dây mạng');
    const prodHere = h.tailscale && h.tailscale.self === 'bitdesk';
    if (prodHere) add('app', h.app.listening && h.app.status === 200 ? 'ok' : 'bad', 'Máy chủ BIT Desk trên server', h.app.listening ? `Đang chạy phiên bản ${h.app.version || '?'}, trả lời ${h.app.status || 'lỗi'} sau ${h.app.ms} ms` : 'KHÔNG chạy (cổng 3000 không mở)');
    else add('app', 'info', 'Máy chủ BIT Desk trên server', `Không chạy là đúng: server đang mang tên "${h.tailscale ? h.tailscale.self : '?'}" (laptop giữ tên bitdesk)`);
  }

  const l = await link();
  add('link', l.status === 200 ? 'ok' : 'bad', 'Link công khai', l.status === 200 ? `Mở được (${l.ms} ms) — ${PUBLIC.replace('https://', '')}` : `KHÔNG mở được ${PUBLIC.replace('https://', '')} (${l.status || 'không trả lời'})`);
  if (where === 'laptop' && sb) {
    const s = sb.server;
    add('return', s && s.online ? 'warn' : 'bad', 'Server so với laptop đang chạy thay', s && s.online ? (sb.serverBackSince ? `Server đã online, sẽ tự lấy lại tên lúc ${when(sb.returnAt)} nếu ổn định` : 'Server đã online, đang chờ bắt đầu đếm giờ lấy lại tên') : 'Server chưa kết nối được');
  } else if (where === 'server' && sb && sb.lastPull) {
    const a = (Date.now() - sb.lastPull) / 3600e3; add('copy', a > 2 ? 'warn' : 'ok', 'Bản sao dự phòng trên laptop', `Gần nhất ${when(sb.lastPull)} (${a < 1 ? Math.round(a * 60) + ' phút' : a.toFixed(1) + ' giờ'} trước)`);
  }
  const worst = items.reduce((m, i) => Math.max(m, WORST[i.status]), 0);
  out.verdict = worst >= 3 ? 'bad' : worst === 2 ? 'warn' : 'ok';
  out.summary = out.verdict === 'ok' ? 'Server khỏe' : out.verdict === 'warn' ? 'Server chạy nhưng có điểm cần chú ý' : 'Server có vấn đề';
  return out;
}

const ICON = { ok: '✔', warn: '⚠', bad: '✖', info: '•' };
const toText = r => `${r.summary.toUpperCase()}  (kiểm lúc ${when(r.checkedAt)}, từ máy ${r.from})\n\n` + r.items.map(i => `${ICON[i.status]} ${i.label}: ${i.text}`).join('\n');

module.exports = { check, toText };
if (require.main === module) check().then(r => process.stdout.write(process.argv.includes('--text') ? toText(r) + '\n' : JSON.stringify(r))).catch(e => { process.stdout.write(JSON.stringify({ error: String(e && e.message || e) })); process.exit(1); });
