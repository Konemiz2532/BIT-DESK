// Server/server-health.js — Lần 400: "khám sức khỏe" MỘT máy Windows chạy BIT Desk (server hoặc laptop): thời điểm bật máy, các lần tắt máy bất thường
// (kể cả màn hình xanh), ổ đĩa, RAM, CPU, mạng (Wi-Fi hay dây), Tailscale, cổng 3000, rào chắn. Chỉ ĐỌC, không sửa gì.
//   node server-health.js        → in JSON (server-check.js gọi qua SSH để khám server từ laptop)
// Dùng được như module: require('./server-health').collect()
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), http = require('http'), { execFile } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');   // D:\BIT-Sites\project-91
const PROD = path.join(ROOT, 'Production');
const run = (cmd, args, ms = 8000) => new Promise(res => execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4e6, encoding: 'utf8' }, (err, out) => res(err ? null : String(out))));
const TS = ['C:\\Program Files\\Tailscale\\tailscale.exe', '/usr/bin/tailscale'].find(p => fs.existsSync(p)) || 'tailscale';
const short = n => String(n || '').split('.')[0].toLowerCase();
const disk = d => { try { const s = fs.statfsSync(d); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; } };
const tcp = (port, ms = 2500) => new Promise(res => { const s = net.connect({ port, host: '127.0.0.1' }); const t = setTimeout(() => { s.destroy(); res(false); }, ms); s.on('connect', () => { clearTimeout(t); s.destroy(); res(true); }); s.on('error', () => { clearTimeout(t); res(false); }); });
const httpCode = (port, p, ms = 6000) => new Promise(res => { const t0 = Date.now(), rq = http.get({ host: '127.0.0.1', port, path: p, timeout: ms }, r => { r.resume(); res({ status: r.statusCode, ms: Date.now() - t0 }); }); rq.on('timeout', () => { rq.destroy(); res({ status: 0, ms }); }); rq.on('error', () => res({ status: 0, ms: Date.now() - t0 })); });
const cpuPct = () => new Promise(res => { const a = os.cpus(); setTimeout(() => { const b = os.cpus(); let idle = 0, tot = 0; b.forEach((c, i) => { const p = a[i].times, q = c.times; idle += q.idle - p.idle; tot += (q.user - p.user) + (q.nice - p.nice) + (q.sys - p.sys) + (q.idle - p.idle) + (q.irq - p.irq); }); res(tot ? Math.round(100 - idle / tot * 100) : null); }, 800); });

/** Các lần tắt máy bất thường (Kernel-Power 41) trong `days` ngày: [{ at, bugcheck }]. bugcheck ≠ 0 = màn hình xanh (BSOD) */
async function crashes(days = 7) {
  const out = await run('wevtutil', ['qe', 'System', `/q:*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and (EventID=41) and TimeCreated[timediff(@SystemTime) <= ${days * 86400000}]]]`, '/c:6', '/rd:true', '/f:xml'], 10000);
  if (!out) return null;
  const list = [...out.matchAll(/<Event[\s\S]*?<\/Event>/g)].map(m => { const x = m[0], t = /SystemTime='([^']+)'/.exec(x), b = /<Data Name='BugcheckCode'>(\d+)</.exec(x); return { at: t ? Date.parse(t[1]) : null, bugcheck: b ? +b[1] : 0, diedAt: null }; });
  // Kernel-Power 41 chỉ ghi lúc MỞ LẠI máy; giờ máy thật sự chết nằm trong sự kiện 6008 ("The previous system shutdown at 11:31:33 AM on 11/25/2026 was unexpected", máy dùng định dạng Mỹ)
  const o2 = await run('wevtutil', ['qe', 'System', `/q:*[System[(EventID=6008) and TimeCreated[timediff(@SystemTime) <= ${days * 86400000}]]]`, '/c:12', '/rd:true', '/f:xml'], 10000);
  for (const m of o2 ? o2.matchAll(/<Event[\s\S]*?<\/Event>/g) : []) {
    const x = m[0], t = /SystemTime='([^']+)'/.exec(x), r = /(\d{1,2}):(\d{2}):(\d{2})\s*([AP]M)?[^0-9]+?(\d{1,2})[^0-9]+(\d{1,2})[^0-9]+(\d{4})/i.exec(x.replace(/<[^>]+>/g, ' ')); if (!t || !r) continue;
    let h = +r[1]; if (r[4]) { h = h % 12 + (/p/i.test(r[4]) ? 12 : 0); }
    const died = new Date(+r[7], +r[5] - 1, +r[6], h, +r[2], +r[3]).getTime(), at = Date.parse(t[1]), c = list.filter(e => e.at && Math.abs(e.at - at) < 300e3).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
    if (c && Number.isFinite(died) && died < at) c.diedAt = died;
  }
  return list;
}
/** Mạng: Wi-Fi (SSID, tín hiệu) và dây (Ethernet có cắm không) */
async function network() {
  const w = await run('netsh', ['wlan', 'show', 'interfaces']), r = { wifi: null, ethernetUp: null };
  if (w) { const g = k => (new RegExp('^\\s*' + k + '\\s*:\\s*(.+)$', 'mi').exec(w) || [])[1]; const st = g('State'); r.wifi = st ? { state: st.trim(), ssid: (g('SSID') || '').trim(), signal: parseInt(g('Signal'), 10) || null } : null; }
  const i = await run('netsh', ['interface', 'show', 'interface']);
  if (i) { const l = i.split(/\r?\n/).filter(x => /\b(Ethernet|Local Area)/i.test(x)); r.ethernetUp = l.length ? l.some(x => /\bConnected\b/.test(x) && !/Disconnected/.test(x)) : null; }
  return r;
}
async function tailscale() {
  const o = await run(TS, ['status', '--json'], 6000); if (!o) return null;
  try { const j = JSON.parse(o); return { backend: j.BackendState, self: short(j.Self && j.Self.DNSName), online: !!(j.Self && j.Self.Online), peers: Object.values(j.Peer || {}).map(p => ({ name: short(p.DNSName), online: !!p.Online, ips: p.TailscaleIPs || [] })) }; } catch { return null; }
}
function lastLines(f, n) { try { const st = fs.statSync(f), len = Math.min(st.size, 8000), fd = fs.openSync(f, 'r'), b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, st.size - len); fs.closeSync(fd); return b.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-n); } catch { return []; } }
function version() { try { return (/VERSION:\s*'([^']+)'/.exec(fs.readFileSync(path.join(PROD, 'Web', 'js', 'config-web.js'), 'utf8')) || [])[1] || ''; } catch { return ''; } }

/** Lỗi ổ đĩa trong `days` ngày (disk 7/11/51/153, storahci 129/…, Ntfs 55): [{ at, id, provider, text }] — dấu hiệu ổ cứng / cáp SATA / bộ điều khiển sắp hỏng */
async function diskEvents(days = 7) {
  const out = await run('wevtutil', ['qe', 'System', `/q:*[System[(EventID=7 or EventID=11 or EventID=15 or EventID=51 or EventID=55 or EventID=129 or EventID=153 or EventID=157) and TimeCreated[timediff(@SystemTime) <= ${days * 86400000}]]]`, '/c:60', '/rd:true', '/f:xml'], 12000);
  if (!out) return null;
  return [...out.matchAll(/<Event[\s\S]*?<\/Event>/g)].map(m => {
    const x = m[0], p = (/<Provider Name='([^']+)'/.exec(x) || [])[1] || '', id = +(/<EventID[^>]*>(\d+)</.exec(x) || [])[1], t = /SystemTime='([^']+)'/.exec(x);
    return { at: t ? Date.parse(t[1]) : null, id, provider: p, text: (/<Data>([\s\S]*?)<\/Data>/.exec(x) || [])[1] || '' };
  }).filter(e => /^(disk|storahci|stornvme|iaStor\w*|amdsata|amdsbs|Ntfs|volmgr)$/i.test(e.provider) && !(e.provider === 'Ntfs' && e.id !== 55));
}
/** Các lần Windows ghi nhận màn hình xanh (BugCheck, WER-SystemErrorReporting 1001): [{ at, code, dump }] */
async function bugchecks(days = 14) {
  const out = await run('wevtutil', ['qe', 'System', `/q:*[System[Provider[@Name='Microsoft-Windows-WER-SystemErrorReporting'] and (EventID=1001) and TimeCreated[timediff(@SystemTime) <= ${days * 86400000}]]]`, '/c:8', '/rd:true', '/f:xml'], 10000);
  if (!out) return null;
  return [...out.matchAll(/<Event[\s\S]*?<\/Event>/g)].map(m => { const x = m[0], t = /SystemTime='([^']+)'/.exec(x), c = /0x[0-9a-fA-F]{8}/.exec(x), d = /dump was saved in:\s*([^<.]+)/i.exec(x); return { at: t ? Date.parse(t[1]) : null, code: c ? c[0] : '', dump: d ? d[1].trim() : '' }; });
}
/** File dump hiện có (màn hình xanh: C:\Windows\MEMORY.DMP + Minidump; máy chủ BIT Desk sập: C:\ProgramData\BitDesk\dumps) */
function dumps() {
  const list = [], add = (dir, re) => { try { for (const f of fs.readdirSync(dir)) if (re.test(f)) { const st = fs.statSync(path.join(dir, f)); list.push({ file: path.join(dir, f), size: st.size, at: st.mtimeMs }); } } catch { /* chưa có thư mục */ } };
  add('C:\\Windows', /^MEMORY\.DMP$/i); add('C:\\Windows\\Minidump', /\.dmp$/i); add('C:\\ProgramData\\BitDesk\\dumps', /\.dmp$/i);
  return list.sort((a, b) => b.at - a.at).slice(0, 8);
}
/** Sức khỏe ổ cứng (SMART qua WMI): PredictFailure, giờ chạy, nhiệt độ, sector hỏng (5), chờ xử lý (197), lỗi cáp CRC (199) */
async function smart() {
  const ps = "$ErrorActionPreference='SilentlyContinue';$r=@();$pd=Get-PhysicalDisk;$pf=Get-CimInstance -Namespace root\\wmi -ClassName MSStorageDriver_FailurePredictStatus;$fd=Get-CimInstance -Namespace root\\wmi -ClassName MSStorageDriver_FailurePredictData;"
    + "foreach($d in Get-Disk){$p=$pd|Where-Object{$_.DeviceId -eq $d.Number};$rc=$p|Get-StorageReliabilityCounter;$ltr=(Get-Partition -DiskNumber $d.Number|Where-Object DriveLetter|ForEach-Object{[string]$_.DriveLetter+':'}) -join ',';"
    + "$a=@{};$key=($fd|Where-Object{$_.InstanceName -like '*'+($d.Model -replace '\\s+','*')+'*' -or $_.InstanceName -like ('*'+(($d.FriendlyName -split ' ')[0])+'*')}|Select-Object -First 1);if($key){$v=$key.VendorSpecific;for($i=2;$i -lt 362;$i+=12){$id=$v[$i];if($id -in 5,187,197,198,199){$a[[string]$id]=[int]($v[$i+5]+256*$v[$i+6]+65536*$v[$i+7]+16777216*$v[$i+8])}}};"
    + "$pr=$pf|Where-Object{$_.InstanceName -like '*'+($d.Model -replace '\\s+','*')+'*' -or $_.InstanceName -like ('*'+(($d.FriendlyName -split ' ')[0])+'*')}|Select-Object -First 1;"
    + "$r+=[pscustomobject]@{n=$d.Number;name=$d.FriendlyName;letters=$ltr;health=[string]$d.HealthStatus;gb=[math]::Round($d.Size/1GB);media=[string]$p.MediaType;tempC=$rc.Temperature;hours=$rc.PowerOnHours;readErr=$rc.ReadErrorsTotal;predictFail=[bool]$pr.PredictFailure;attr=$a}};$r|ConvertTo-Json -Compress -Depth 4";
  const o = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 25000);
  if (!o) return null; try { const j = JSON.parse(o.slice(o.search(/[\[{]/))); return Array.isArray(j) ? j : [j]; } catch { return null; }
}
/** Hộp đen (C:\ProgramData\BitDesk\blackbox, tác vụ "BIT Desk Blackbox" ghi mỗi phút): chạy chưa, và các KHOẢNG TRỐNG (máy tắt / treo) kèm tình trạng ngay trước lúc mất */
function blackbox(hours = 48) {
  const dir = 'C:\\ProgramData\\BitDesk\\blackbox', since = Date.now() - hours * 3600e3, rows = [];
  try { for (const f of fs.readdirSync(dir).filter(n => /\.log$/.test(n)).sort().slice(-4)) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) { if (!l.trim()) continue; try { const j = JSON.parse(l); if (j.t >= since) rows.push(j); } catch { /* dòng dở */ } } } catch { return { installed: false, lastAt: null, gaps: [] }; }
  rows.sort((a, b) => a.t - b.t); const gaps = [];
  for (let i = 1; i < rows.length; i++) if (rows[i].t - rows[i - 1].t > 4 * 60e3) gaps.push({ from: rows[i - 1].t, to: rows[i].t, before: rows[i - 1], before2: rows[i - 2] || null });
  return { installed: true, count: rows.length, lastAt: rows.length ? rows[rows.length - 1].t : null, gaps: gaps.slice(-6) };
}

async function collect() {
  const [cpu, cr, nw, ts, app, port, de, bc, sm] = await Promise.all([cpuPct(), crashes(7), network(), tailscale(), httpCode(3000, '/login.html'), tcp(3000), diskEvents(7), bugchecks(14), smart()]);
  const fence = path.join(PROD, 'Host config', 'fence.log'), slog = path.join(PROD, 'Data', 'logs', 'server.log');
  let logAt = null; try { logAt = fs.statSync(slog).mtimeMs; } catch { /* chưa có */ }
  return {
    now: Date.now(), host: os.hostname(), bootAt: Date.now() - os.uptime() * 1000, uptimeSec: Math.round(os.uptime()),
    mem: { total: os.totalmem(), free: os.freemem() }, cpu, disks: { C: disk('C:\\'), D: disk('D:\\') },
    crashes: cr, network: nw, tailscale: ts, app: { listening: port, status: app.status, ms: app.ms, version: version(), logAt },
    fence: lastLines(fence, 3), diskEvents: de, bugchecks: bc, dumps: dumps(), smart: sm, blackbox: blackbox(48)
  };
}

module.exports = { collect };
if (require.main === module) collect().then(r => process.stdout.write(JSON.stringify(r))).catch(e => { process.stdout.write(JSON.stringify({ error: String(e && e.message || e) })); process.exit(1); });
