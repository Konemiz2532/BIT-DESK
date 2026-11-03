// server/users.js — quản lý tài khoản bằng dòng lệnh (chạy trong thư mục server, KHÔNG cần bật web):
//   node users.js list
//   node users.js add <tên-đăng-nhập> [--name "Họ và tên"] [--email a@b.vn] [--role admin|specialist|dept_lead|unit_lead|sub_lead]   (mặc định specialist = chuyên viên; mật khẩu tạm tự sinh)
//   node users.js passwd <tên-đăng-nhập>        cấp lại mật khẩu tạm (người dùng phải đổi khi đăng nhập), đăng xuất mọi nơi
//   node users.js role <tên-đăng-nhập> <admin|specialist|dept_lead|unit_lead|sub_lead>   (quản trị viên | chuyên viên | lãnh đạo phòng / đơn vị | lãnh đạo Sở | lãnh đạo phòng sự nghiệp)
//   node users.js disable <tên-đăng-nhập>       vô hiệu hóa (đăng xuất mọi nơi, không đăng nhập được)
//   node users.js enable <tên-đăng-nhập>
//   node users.js unlock <tên-đăng-nhập>        gỡ khóa tạm do nhập sai mật khẩu nhiều lần
//   node users.js logout <tên-đăng-nhập>        đăng xuất mọi thiết bị của tài khoản
const auth = require('./auth'), cfg = require('./config-server'), { adb, ROLES } = auth;
const [cmd, name, ...rest] = process.argv.slice(2);
const flag = (k, d = '') => { const i = rest.indexOf('--' + k); return i >= 0 && rest[i + 1] ? rest[i + 1] : d; };
const die = m => { console.error('Lỗi: ' + m); process.exit(1); };
const find = u => adb.prepare('SELECT * FROM users WHERE username = ?').get(String(u || '').trim()) || die(`Không có tài khoản "${u}"`);
const fmt = t => t ? new Date(t).toLocaleString('vi-VN') : '—';
const now = () => Date.now();

(async () => {
  if (cmd === 'list') {
    const rows = adb.prepare('SELECT * FROM users ORDER BY id').all();
    if (!rows.length) return console.log('Chưa có tài khoản nào (chạy server một lần sẽ tự tạo tài khoản admin).');
    console.table(rows.map(u => ({ id: u.id, 'Tên đăng nhập': u.username, 'Họ tên': u.full_name, Email: u.email || '', Quyền: u.role,
      'Trạng thái': u.active ? 'hoạt động' : 'VÔ HIỆU', 'Phải đổi MK': u.must_change_password ? 'có' : '', 'Đăng nhập gần nhất': fmt(u.last_login_at) })));
  } else if (cmd === 'add') {
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(name || '')) die('Tên đăng nhập 3–40 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -');
    const role = flag('role', 'specialist'), email = flag('email').trim().toLowerCase() || null;
    if (!ROLES.includes(role)) die('Quyền phải là: ' + ROLES.join(' | '));
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) die('Email không hợp lệ');
    if (adb.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(name, email || name)) die('Tên đăng nhập hoặc email đã tồn tại');
    const pw = auth.genPassword(), t = now();
    adb.prepare('INSERT INTO users (username, email, full_name, password_hash, role, must_change_password, temp_password_at, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?,?)')
      .run(name, email, flag('name', name), await auth.hashPassword(pw), role, t, t, t);
    console.log(`Đã tạo tài khoản ${name} (${role}).\nMật khẩu tạm: ${pw}\n(dùng được trong ${cfg.TEMP_PASSWORD_HOURS} giờ; người dùng sẽ phải đổi mật khẩu ở lần đăng nhập đầu tiên)`);
  } else if (cmd === 'passwd') {
    const u = find(name), pw = auth.genPassword(), t = now();
    adb.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_at = ?, updated_at = ? WHERE id = ?').run(await auth.hashPassword(pw), t, t, u.id);
    adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); adb.prepare("DELETE FROM login_log WHERE ok = 0 AND username = ?").run(u.username.toLowerCase());
    console.log(`Đã cấp lại mật khẩu cho ${u.username}.\nMật khẩu tạm: ${pw}\n(dùng được trong ${cfg.TEMP_PASSWORD_HOURS} giờ, phải đổi ở lần đăng nhập kế tiếp; đã đăng xuất mọi thiết bị)`);
  } else if (cmd === 'role') {
    const u = find(name), role = rest[0];
    if (!ROLES.includes(role)) die('Quyền phải là: ' + ROLES.join(' | '));
    if (u.role === 'admin' && role !== 'admin' && adb.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c < 2) die('Đây là admin đang hoạt động duy nhất, không thể hạ quyền');
    adb.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, now(), u.id);
    console.log(`${u.username}: quyền ${u.role} → ${role} (có hiệu lực ngay)`);
  } else if (cmd === 'disable' || cmd === 'enable') {
    const u = find(name), on = cmd === 'enable';
    if (!on && u.role === 'admin' && adb.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c < 2) die('Đây là admin đang hoạt động duy nhất, không thể vô hiệu hóa');
    adb.prepare('UPDATE users SET active = ?, updated_at = ? WHERE id = ?').run(on ? 1 : 0, now(), u.id);
    if (!on) adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(`${u.username}: ${on ? 'đã kích hoạt lại' : 'đã vô hiệu hóa'}`);
  } else if (cmd === 'unlock') {
    const u = find(name); adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username = ?').run(u.username.toLowerCase());
    console.log(`${u.username}: đã gỡ khóa đăng nhập`);
  } else if (cmd === 'logout') {
    const u = find(name); adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(`${u.username}: đã đăng xuất mọi thiết bị`);
  } else {
    console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'));
  }
})().catch(e => die(e.message));
