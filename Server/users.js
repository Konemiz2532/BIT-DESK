// server/users.js — quản lý tài khoản bằng dòng lệnh (chạy trong thư mục server, KHÔNG cần bật web):
//   node users.js list
//   node users.js add <tên-đăng-nhập> [--name "Họ và tên"] [--email a@b.vn] [--role specialist|dept_lead|unit_lead|sub_lead]   (mặc định specialist = chuyên viên; mật khẩu tạm tự sinh)
//   node users.js passwd <tên-đăng-nhập>        cấp lại mật khẩu tạm (người dùng phải đổi khi đăng nhập), đăng xuất mọi nơi
//   node users.js role <tên-đăng-nhập> <admin|specialist|dept_lead|unit_lead|sub_lead>   (quản trị viên phòng / đơn vị | chuyên viên | lãnh đạo phòng / đơn vị | lãnh đạo Sở | lãnh đạo phòng sự nghiệp)
//                                                  root (quản trị hệ thống) chỉ có một, không tạo thêm / đổi được. Quản trị viên phòng phải đã thuộc một phòng (gán ở trang Quản trị)
//   node users.js disable <tên-đăng-nhập>       vô hiệu hóa (đăng xuất mọi nơi, không đăng nhập được)
//   node users.js enable <tên-đăng-nhập>
//   node users.js unlock <tên-đăng-nhập>        gỡ khóa tạm do nhập sai mật khẩu / admin_key / mã xác thực 2 lớp nhiều lần
//   node users.js logout <tên-đăng-nhập>        đăng xuất mọi thiết bị của tài khoản
//   node users.js totp <tên-đăng-nhập> [--force]   đăng ký Google Authenticator (xác thực 2 lớp, bắt buộc với quản trị viên): hiện mã QR để quét,
//                                                  nhập đúng mã 6 số mới lưu; kèm 10 mã dự phòng. Đã có rồi: thêm --force để thay (mã cũ hết hiệu lực)
//   node users.js token <tên-đăng-nhập> <file.crt>   THÊM chứng thư token VGCA (file .crt / .cer xuất từ token) vào danh sách token của tài khoản: đăng nhập
//                                                  mật khẩu + token = TOÀN QUYỀN. Kiểm chuỗi tin cậy tới CA gốc (cần mạng tới ca.gov.vn). Nên có ≥ 2 token. Về sau: Quản trị → Token
//   node users.js tokens <tên-đăng-nhập>        xem danh sách token của tài khoản
//   node users.js token-off <tên-đăng-nhập> [serial]   gỡ một token (theo serial) hoặc TẤT CẢ token (mất / hỏng); phiên đăng nhập bằng token đó bị đóng.
//                                                  Vẫn đăng nhập được bằng Google Authenticator (hạn chế)
//   node users.js 2fa-off <tên-đăng-nhập>       gỡ HẾT xác thực 2 lớp (Google Authenticator + token), đăng xuất mọi nơi. Quản trị viên chưa đăng ký lại thì không đăng nhập được
const auth = require('./auth'), cfg = require('./config-server'), twofa = require('./twofa'), { adb, ROLES } = auth;
const [cmd, name, ...rest] = process.argv.slice(2);
const flag = (k, d = '') => { const i = rest.indexOf('--' + k); return i >= 0 && rest[i + 1] ? rest[i + 1] : d; };
const die = m => { console.error('Lỗi: ' + m); process.exit(1); };
const find = u => adb.prepare('SELECT * FROM users WHERE username = ?').get(String(u || '').trim()) || die(`Không có tài khoản "${u}"`);
const fmt = t => t ? new Date(t).toLocaleString('vi-VN') : '—';
const now = () => Date.now();

/** Mã QR vẽ bằng ký tự khối cho cửa sổ lệnh (nền tối: ô sáng = khối trắng). Mỗi ký tự = 1 cột × 2 hàng ô */
function qrText(text) {
  const qr = require('./vendor/qrcode')(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), Q = 2, light = (r, c) => r < 0 || c < 0 || r >= n || c >= n || !qr.isDark(r, c), lines = [];
  for (let r = -Q; r < n + Q; r += 2) {
    let line = '   ';
    for (let c = -Q; c < n + Q; c++) { const t = light(r, c), b = r + 1 >= n + Q ? true : light(r + 1, c); line += t && b ? '█' : t ? '▀' : b ? '▄' : ' '; }
    lines.push(line);
  }
  return lines.join('\n');
}

(async () => {
  if (cmd === 'list') {
    const rows = adb.prepare('SELECT * FROM users ORDER BY id').all();
    if (!rows.length) return console.log('Chưa có tài khoản nào (chạy server một lần sẽ tự tạo tài khoản root).');
    console.table(rows.map(u => ({ id: u.id, 'Tên đăng nhập': u.username, 'Họ tên': u.full_name, Email: u.email || '', Quyền: u.role,
      'Trạng thái': u.active ? 'hoạt động' : 'VÔ HIỆU', 'Phải đổi MK': u.must_change_password ? 'có' : '', '2 lớp': [u.totp_secret && 'OTP', auth.tokensOf(u.id, true).length && auth.tokensOf(u.id, true).length + ' token'].filter(Boolean).join(' + ') || (auth.isAdmin(u) ? 'CHƯA' : ''),
      'Đăng nhập gần nhất': fmt(u.last_login_at) })));
  } else if (cmd === 'add') {
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(name || '')) die('Tên đăng nhập 3–40 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -');
    const role = flag('role', 'specialist'), email = flag('email').trim().toLowerCase() || null;
    if (!ROLES.includes(role) || auth.isAdmin({ role })) die('Quyền phải là: specialist | dept_lead | unit_lead | sub_lead (quản trị viên phòng: tạo xong gán phòng rồi đổi quyền)');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) die('Email không hợp lệ');
    if (adb.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(name, email || name)) die('Tên đăng nhập hoặc email đã tồn tại');
    const pw = auth.genPassword(), t = now();
    adb.prepare('INSERT INTO users (username, email, full_name, password_hash, role, must_change_password, temp_password_at, org_id, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?,?,?)')
      .run(name, email, flag('name', name), await auth.hashPassword(pw), role, t, (auth.defaultOrg() || {}).id ?? null, t, t);   // Lần 139: dòng lệnh tạo tài khoản cho sở mặc định
    console.log(`Đã tạo tài khoản ${name} (${role}).\nMật khẩu tạm: ${pw}\n(dùng được trong ${cfg.TEMP_PASSWORD_HOURS} giờ; người dùng sẽ phải đổi mật khẩu ở lần đăng nhập đầu tiên)`);
  } else if (cmd === 'passwd') {
    const u = find(name), pw = auth.genPassword(), t = now();
    adb.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_at = ?, temp_password_until = NULL, updated_at = ? WHERE id = ?').run(await auth.hashPassword(pw), t, t, u.id);
    adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); adb.prepare("DELETE FROM login_log WHERE ok = 0 AND username = ?").run(u.username.toLowerCase());
    console.log(`Đã cấp lại mật khẩu cho ${u.username}.\nMật khẩu tạm: ${pw}\n(dùng được trong ${cfg.TEMP_PASSWORD_HOURS} giờ, phải đổi ở lần đăng nhập kế tiếp; đã đăng xuất mọi thiết bị)`);
  } else if (cmd === 'role') {
    const u = find(name), role = rest[0];
    if (!ROLES.includes(role) || role === 'root') die('Quyền phải là: ' + ROLES.filter(r => r !== 'root').join(' | ') + ' (root chỉ có một, không tạo thêm)');
    if (u.role === 'root') die('Không đổi được quyền của quản trị hệ thống (root)');
    if (role === 'admin') {
      if (!u.department_id) die('Quản trị viên phòng / đơn vị phải thuộc một phòng: gán phòng ở trang Quản trị trước');
      const x = adb.prepare("SELECT username FROM users WHERE role = 'admin' AND department_id = ? AND id <> ?").get(u.department_id, u.id);
      if (x) die(`Phòng / đơn vị này đã có quản trị viên (${x.username}) — mỗi phòng chỉ một`);
    }
    adb.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, now(), u.id);
    if (auth.isAdmin(u) || role === 'admin') adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); // lên / xuống quản trị viên: đăng nhập lại
    console.log(`${u.username}: quyền ${u.role} → ${role} (có hiệu lực ngay)`);
  } else if (cmd === 'disable' || cmd === 'enable') {
    const u = find(name), on = cmd === 'enable';
    if (!on && u.role === 'root') die('Không thể vô hiệu hóa quản trị hệ thống (root)');
    adb.prepare('UPDATE users SET active = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, now(), u.id);
    if (!on) adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(`${u.username}: ${on ? 'đã kích hoạt lại' : 'đã vô hiệu hóa'}`);
  } else if (cmd === 'unlock') {
    const u = find(name), n = u.username.toLowerCase(); adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username IN (?, ?, ?)').run(n, 'key:' + n, '2fa:' + n);
    console.log(`${u.username}: đã gỡ khóa đăng nhập`);
  } else if (cmd === 'logout') {
    const u = find(name); adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(`${u.username}: đã đăng xuất mọi thiết bị`);
  } else if (cmd === 'totp') {
    const u = find(name);
    if (u.totp_secret && !rest.includes('--force')) die(`${u.username} đã đăng ký Google Authenticator (${fmt(u.totp_at)}). Muốn thay bằng mã mới: thêm --force (mã trên điện thoại cũ hết hiệu lực)`);
    const { secret, b32, uri } = twofa.newSecret(u.username), backups = twofa.newBackups();
    console.log(`\nĐăng ký Google Authenticator cho ${u.username} (${u.full_name || ''})`);
    console.log('1. Mở ứng dụng Google Authenticator trên điện thoại → dấu + → Quét mã QR, quét mã dưới đây:\n');
    console.log(qrText(uri));
    console.log(`   Không quét được: chọn "Nhập khóa thiết lập", tên tùy ý, khóa: ${b32.match(/.{1,4}/g).join(' ')}  (loại: theo thời gian)\n`);
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    let closed = false; rl.on('close', () => { closed = true; });
    const ask = q => closed ? Promise.resolve('') : new Promise(r => { rl.question(q, r); rl.once('close', () => r('')); });
    let ok = false;
    for (let i = 0; i < 3 && !ok; i++) {
      const c = (await ask('2. Nhập mã 6 số đang hiện trên điện thoại để xác nhận (Enter bỏ trống = hủy): ')).replace(/\s/g, '');
      if (!c) break;
      ok = twofa.checkCode(secret, c) >= 0;
      if (!ok) console.log('   Mã không đúng, thử lại (mã đổi sau mỗi 30 giây).');
    }
    rl.close();
    if (!ok) die('Chưa xác nhận được mã → KHÔNG lưu gì, đăng ký cũ (nếu có) vẫn giữ nguyên.');
    const row = twofa.enrollRow(secret, backups);
    adb.prepare('UPDATE users SET totp_secret = ?, totp_at = ?, totp_last = ?, totp_backup = ?, updated_at = ? WHERE id = ?').run(row.totp_secret, row.totp_at, row.totp_last, row.totp_backup, now(), u.id);
    auth.audit(null, 'totp_enroll', `${u.username}: đăng ký Google Authenticator trên máy chủ (node users.js)`, null);
    console.log(`\nĐã lưu. Từ giờ ${u.username} đăng nhập = mật khẩu + mã 6 số trong Google Authenticator.`);
    console.log('\n3. MÃ DỰ PHÒNG (mỗi mã dùng MỘT lần thay cho mã 6 số khi mất / không mở được điện thoại). Chép ra giấy, cất kỹ — chỉ hiện lần này:\n');
    for (let i = 0; i < backups.length; i += 2) console.log(`     ${backups[i]}     ${backups[i + 1] || ''}`);
    console.log(`\n(Khóa đã mã hóa bằng file ${twofa.KEY_FILE} — mất file này phải đăng ký lại.)`);
  } else if (cmd === 'token') {
    const u = find(name), file = rest[0]; if (!file) die('Thiếu đường dẫn file chứng thư (.crt / .cer)');
    if (!auth.isAdmin(u)) die(`${u.username} không phải root / quản trị viên — token chỉ dùng để đăng nhập quản trị, không thêm.`); // tránh gõ nhầm tên
    const vgca = require('./vgca'), cert = vgca.readCert(require('fs').readFileSync(file)); if (!cert) die('Không đọc được chứng thư trong file ' + file);
    console.log(`Chứng thư: ${cert.subject.replace(/\n/g, ', ')}\nCấp bởi:   ${cert.issuer.replace(/\n/g, ', ')}\nSerial: ${cert.serialNumber} — hạn ${fmt(Date.parse(cert.validFrom))} → ${fmt(Date.parse(cert.validTo))}`);
    const chain = await vgca.chainOf(cert);
    console.log('Chuỗi tin cậy: ' + chain.steps.map(x => (x.subject.split(', ').find(t => t.startsWith('CN=')) || x.subject).slice(3)).join(' → ') + (chain.ok ? '  ✔ hợp lệ' : `  ✘ ${chain.error || 'không hợp lệ'}`));
    const bad = await auth.tokenCertProblem(cert); if (bad) die(bad + ' → không thêm.');
    auth.addToken(u.id, cert, 'node users.js', 'cli');
    auth.audit(null, 'token_add', `${u.username}: thêm token ${cert.subject.replace(/\n/g, ', ')} — serial ${cert.serialNumber} (node users.js)`, null);
    console.log(`\nĐã thêm token cho ${u.username} (hiện có ${auth.tokensOf(u.id, true).length} token còn hạn). Đăng nhập trên máy tính có VGCA SignService: mật khẩu → "Đăng nhập bằng token" → PIN → TOÀN QUYỀN.`);
  } else if (cmd === 'tokens') {
    const u = find(name), list = auth.tokensOf(u.id);
    if (!list.length) return console.log(`${u.username}: chưa có token nào.`);
    console.table(list.map(t => ({ id: t.id, 'Chứng thư': t.subject.split(', ').find(x => x.startsWith('CN=')) || t.subject, Serial: t.serial, 'Hết hạn': fmt(t.valid_to),
      'Trạng thái': t.revoked_at ? 'BỊ THU HỒI' : t.valid_to < Date.now() ? 'HẾT HẠN' : 'còn hạn', 'Thêm lúc': fmt(t.added_at), 'Dùng gần nhất': fmt(t.last_used_at) })));
  } else if (cmd === 'token-off') {
    const u = find(name), serial = String(rest[0] || '').toUpperCase(), list = auth.tokensOf(u.id).filter(t => !serial || t.serial.toUpperCase() === serial);
    if (!list.length) die(serial ? `${u.username} không có token serial ${serial}` : `${u.username} chưa có token nào`);
    list.forEach(t => { const r = auth.removeToken(t.id); auth.audit(null, 'token_remove', `${u.username}: gỡ token ${t.subject} — serial ${t.serial} (node users.js)`, null); console.log(`Đã gỡ ${t.serial}${r.closed ? ` (đóng ${r.closed} phiên)` : ''}`); });
    console.log(`${u.username}: còn ${auth.tokensOf(u.id, true).length} token còn hạn.${u.totp_secret ? ' Vẫn đăng nhập được bằng Google Authenticator (quyền hạn chế).' : ''}`);
  } else if (cmd === '2fa-off') {
    const u = find(name);
    adb.prepare('UPDATE users SET totp_secret = NULL, totp_at = NULL, totp_last = NULL, totp_backup = NULL, updated_at = ? WHERE id = ?').run(now(), u.id);
    adb.prepare('DELETE FROM user_tokens WHERE user_id = ?').run(u.id);
    adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); adb.prepare('DELETE FROM login_pending WHERE user_id = ?').run(u.id);
    auth.audit(null, 'totp_remove', `${u.username}: gỡ xác thực 2 lớp trên máy chủ (node users.js)`, null);
    console.log(`${u.username}: đã gỡ xác thực 2 lớp, đăng xuất mọi nơi.${auth.isAdmin(u) ? ` Quản trị viên phải đăng ký lại (node users.js totp ${u.username}) mới đăng nhập được.` : ''}`);
  } else {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  }
})().catch(e => die(e.message));
