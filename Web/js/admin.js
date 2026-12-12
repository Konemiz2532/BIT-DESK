// js/admin.js — trang "Quản trị hệ thống" (admin.html): tài khoản, lĩnh vực, phòng, chức vụ, admin_key, phiên đăng nhập, nhật ký, hệ thống
const AUDIT_NAMES = {
  login_2fa: 'Đăng nhập 2 lớp', tier_block: 'Bị chặn (cần token)', totp_enroll: 'Đăng ký Google Authenticator', totp_remove: 'Gỡ xác thực 2 lớp',
  token_enroll: 'Đăng ký token VGCA', token_remove: 'Gỡ token VGCA', token_add: 'Thêm token VGCA', token_revoked: 'Token bị thu hồi (CRL)', token_check: 'Kiểm thu hồi token', totp_backups: 'Tạo mã dự phòng mới', token_test: 'Thử token VGCA',
  key_unlock: 'Mở khóa admin_key', key_fail: 'Nhập sai admin_key', key_issue: 'Cấp admin_key', sheet_write_all: 'Ghi toàn bộ lên Google Sheet', key_revoke: 'Thu hồi admin_key',
  duty_request: 'Xin quyền xem lĩnh vực', duty_approve: 'Duyệt quyền xem lĩnh vực', duty_reject: 'Từ chối quyền xem lĩnh vực',
  duty_revoke: 'Thu hồi quyền xem lĩnh vực', duty_cancel: 'Hủy / thôi xem lĩnh vực',
  minutes_export: 'Xuất biên bản', cts_import: 'Import chứng thư', cts_password: 'Đặt/sửa mật khẩu thiết bị',
  user_create: 'Tạo tài khoản', user_update: 'Sửa tài khoản', user_delete: 'Xóa tài khoản', user_reset_password: 'Cấp lại mật khẩu',
  user_logout: 'Đăng xuất mọi nơi', user_unlock: 'Gỡ khóa đăng nhập', session_close: 'Đóng phiên', sync_tasks: 'Đồng bộ Task Tracker', backup: 'Sao lưu CSDL',
  duty_create: 'Thêm lĩnh vực', duty_update: 'Sửa lĩnh vực', duty_delete: 'Xóa lĩnh vực',
  department_create: 'Thêm phòng / đơn vị', department_update: 'Sửa phòng / đơn vị', department_delete: 'Xóa phòng / đơn vị',
  position_create: 'Thêm chức vụ', position_update: 'Sửa chức vụ', position_delete: 'Xóa chức vụ',
  task_create: 'Thêm nhiệm vụ', task_assign: 'Giao lại nhiệm vụ', task_delete: 'Xóa nhiệm vụ (thùng rác)', task_restore: 'Khôi phục nhiệm vụ', file_upload: 'Đính kèm file', file_delete: 'Xóa file đính kèm', proposal_create: 'Gửi phiếu đề nghị', proposal_assign: 'Giao xử lý phiếu', proposal_process: 'Phiếu: đã xử lý', proposal_reject: 'Từ chối phiếu', proposal_cancel: 'Hủy phiếu', proposal_complete: 'Phiếu hoàn thành', proposal_more: 'Phiếu: đề nghị bổ sung', proposal_notyet: 'Phiếu: báo chưa xong', proposal_type: 'Loại phiếu đề nghị', proposal_delete: 'Xóa phiếu đề nghị', meeting_create: 'Đăng ký lịch họp', meeting_edit: 'Sửa / dời lịch họp', meeting_cancel: 'Hủy họp', meeting_room: 'Phòng họp', digest: 'Gửi nhắc việc ngay'
};
const LOGIN_REASONS = { login: 'Đăng nhập', bad_password: 'Sai mật khẩu', no_user: 'Không có tài khoản', inactive: 'Tài khoản bị vô hiệu', locked: 'Bị chặn do sai nhiều lần',
  pwchange: 'Sai mật khẩu hiện tại khi đổi', bad_key: 'Sai admin_key', temp_expired: 'Mật khẩu tạm hết hạn',
  password: 'Đúng mật khẩu, chờ bước 2', login_otp: 'Đăng nhập (mật khẩu + OTP)', login_token: 'Đăng nhập (mật khẩu + token)', token: 'Ký token đúng', bad_token: 'Ký token sai', otp: 'Đúng mã OTP', backup: 'Dùng mã dự phòng', bad_otp: 'Sai mã OTP',
  no_2fa: 'Admin chưa đăng ký 2 lớp' };
/** Thứ tự trong danh sách tài khoản: theo thứ tự chức vụ ở tab Chức vụ; chức vụ trống / không có trong danh sách: xếp sau, theo quyền */
const ROLE_RANK = { prov_lead: 0, unit_lead: 1, dept_lead: 2, sub_lead: 3, admin: 4, specialist: 4, root: 4 };
/** Tên tổ chức (nút cấp 2 trong cây tổ chức); chưa tải cây thì tên mặc định trong cấu hình */
const orgNameOf = id => ((window.__orgTree || []).find(n => n.id === id) || {}).name || orgName();   // Lần 161: tên tổ chức theo id (root xem toàn bộ ở Quản trị)
const orgName = () => (window.__user && window.__user.orgName) || (((window.__orgTree || []).find(n => n.level === 2)) || {}).name || CONFIG.ORG_NAME;
const PROFILE_FORM = [['fullName', 'Họ và tên *'], ['email', 'Email'], ['phone', 'Số điện thoại'], ['position', 'Chức vụ'], ['department', 'Đơn vị công tác (ghi chú)']];

window.PageInit = api => {
  const $ = id => document.getElementById(id), e = Utils.esc, dlg = $('admDialog');
  const S = { users: [], duties: [], departments: [], positions: [], logins: [], audit: [], tab: 'users', loaded: {} };
  const meId = () => Account.user && Account.user.id;
  Utils.skTables(document, 6);   // khung chờ: mọi bảng còn trống hiện hàng xám cho tới khi dữ liệu về (loadXxx ghi đè)
  const fold = s => Utils.fold ? Utils.fold(s) : String(s || '').toLowerCase();
  const fail = err => Utils.showError(err.message);
  // root (quản trị hệ thống): toàn bộ; quản trị viên phòng: chỉ phạm vi phòng mình (máy chủ đã lọc dữ liệu và tự chặn — ở đây chỉ ẩn nút / lựa chọn không dùng được)
  const isRoot = () => document.body.classList.contains('is-root');
  const roleBadge = (r, u) => { const k = u ? Role.legacy(u) : r; return `<span class="badge ${{ root: 's-bad', admin: 's-bad', unit_lead: 's-warn', dept_lead: 's-info', sub_lead: 's-info' }[k] || 's-ok'}">${e(k === 'admin' && u && !u.departmentId ? 'Quản trị viên tổ chức' : ROLE_NAMES[k] || k)}</span>`; };
  const dutyChips = list => list.length ? list.map(d => `<span class="badge duty" title="${e(d.name)}">${e(d.code)}</span>`).join(' ') : '<span class="muted-s">—</span>';
  const exp = u => u.mustChange && u.tempExpired;   // mật khẩu tạm quá hạn: điện thoại thay nhãn Hoạt động bằng nhãn này (máy tính: nhãn + ghi chú như cũ)
  // Tên phòng ở cột Chức vụ / phòng. Điện thoại (thẻ hẹp): phòng con của đơn vị (VD các phòng thuộc Trung tâm) → không hiện; đơn vị (Trung tâm, Chi cục) → tên viết tắt; phòng của Tổ chức → như cũ
  const deptCell = u => {
    const d = S.departments.find(x => x.id === u.departmentId) || {}, full = `<b>${e(u.departmentName)}</b>`;
    if (d.depth > 0) return `<b class="m-hide">${e(u.departmentName)}</b>`;
    if (d.kind === 'donvi' && u.departmentShort) return `<b class="m-hide">${e(u.departmentName)}</b><b class="m-show">${e(u.departmentShort)}</b>`;
    return full;
  };
  const userCell = u => { const a = Account.avatar({ ...u, fullName: u.fullName || u.full_name }, 34).outerHTML;
    return `<div class="user-cell">${a}<div><b>${e(u.fullName || u.full_name)}</b><small>${e(u.username)}${u.id === meId() || u.user_id === meId() ? ' • bạn' : ''}</small></div></div>`; };

  // ===== Tabs =====
  /** Lần 146: Cấu hình tổ chức — logo + file mẫu biên bản của tổ chức đang quản (quản trị viên tổ chức, hoặc root đang xem một tổ chức) */
  async function loadOrgCfg() {
    let c; try { c = await api.req('GET', '/api/admin/org-config'); } catch (err) { $('ocBody').innerHTML = `<p class="muted-s">${e(err.message)}</p>`; return; }
    $('ocName').textContent = c.orgName;
    const SRC = { org: '<span class="badge s-ok">Mẫu riêng của tổ chức</span>', default: '<span class="badge s-info">Mẫu chung (tổ chức mặc định)</span>', none: '<span class="badge s-warn">Chưa có — chưa xuất được</span>',
      builtin: '<span class="badge s-info">Mẫu có sẵn</span> <a class="muted-s" href="/api/assets/handover/template" download>Tải về để sửa</a>' };   // Lần 398: biên bản tài sản có mẫu dựng sẵn
    $('ocBody').innerHTML = `<h3>Logo</h3><div class="oc-logo"><img id="ocImg" alt="Logo tổ chức" src="${c.logoV ? '/api/org/logo?v=' + c.logoV : 'asset/logo_cds.png'}" style="height:72px;max-width:220px;object-fit:contain;background:var(--card, #fff);border:1px solid var(--line, #ddd);border-radius:8px;padding:6px">
        <div class="oc-act"><label class="btn ghost"><i class="fa-solid fa-upload"></i> Tải logo (PNG / JPG / WEBP, ≤ 400 KB)<input type="file" id="ocLogo" accept="image/png,image/jpeg,image/webp" hidden></label>
        ${c.logoV ? '<button type="button" class="btn ghost danger" id="ocLogoDel"><i class="fa-solid fa-trash"></i> Dùng logo mặc định</button>' : '<span class="muted-s">Đang dùng logo mặc định</span>'}</div></div>
      <h3 style="margin-top:20px">File mẫu biên bản</h3><div class="table-wrap"><table><thead><tr><th>Biên bản</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>
      ${c.templates.map(t => `<tr data-key="${t.key}"><td><b>${e(t.label)}</b></td><td>${SRC[t.source]}${t.size ? ` <small class="muted-s">${Math.round(t.size / 1024)} KB</small>` : ''}</td>
        <td class="actions"><label class="icon-act" title="Tải file mẫu .docx lên"><i class="fa-solid fa-upload"></i><input type="file" data-tpl accept=".docx" hidden></label>
        ${t.source === 'org' ? '<button type="button" class="icon-act danger" data-tpl-del title="Xóa mẫu riêng"><i class="fa-solid fa-trash"></i></button>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
    const put = async (url, file, type) => { const r = await fetch(url, { method: 'PUT', credentials: 'same-origin', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': type }, body: file }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Không tải lên được'); };
    $('ocLogo').onchange = async ev => { const f = ev.target.files[0]; if (!f) return; try { await put('/api/admin/org-config/logo', f, f.type); Utils.toast('Đã đổi logo'); Account.refresh && Account.refresh(); await loadOrgCfg(); } catch (err) { Dlg.alert(err.message); } };
    if ($('ocLogoDel')) $('ocLogoDel').onclick = async () => { try { await api.req('DELETE', '/api/admin/org-config/logo'); Account.refresh && Account.refresh(); await loadOrgCfg(); } catch (err) { Dlg.alert(err.message); } };
    $('ocBody').querySelectorAll('[data-tpl]').forEach(inp => { inp.onchange = async ev => { const f = ev.target.files[0]; if (!f) return; try { await put('/api/admin/org-config/template/' + inp.closest('tr').dataset.key, f, 'application/octet-stream'); Utils.toast('Đã tải file mẫu'); await loadOrgCfg(); } catch (err) { Dlg.alert(err.message); } }; });
    $('ocBody').querySelectorAll('[data-tpl-del]').forEach(b => { b.onclick = async () => { if (!await Dlg.confirm('Xóa file mẫu riêng của tổ chức? (Tổ chức mặc định quay về mẫu chung; tổ chức khác sẽ chưa xuất được biên bản.)')) return; try { await api.req('DELETE', '/api/admin/org-config/template/' + b.closest('tr').dataset.key); await loadOrgCfg(); } catch (err) { Dlg.alert(err.message); } }; });
  }
  /** Lần 155: chức năng theo tổ chức (chỉ root). Lần 293: bố cục lại — mỗi tổ chức một thẻ, mỗi chức năng một nút bật / tắt có biểu tượng + tên ngắn (tên đầy đủ ở chú giải + khi rê chuột), có ô tìm tổ chức */
  const FEAT_UI = { proposals: ['fa-file-pen', 'Phiếu đề nghị'], meetings: ['fa-calendar-days', 'Lịch họp'], todo: ['fa-bell', 'Nhắc việc'], qlhttt: ['fa-server', 'QL hệ thống thông tin'], hr: ['fa-user-group', 'QL nhân sự: hồ sơ'], hr_att: ['fa-fingerprint', 'QL nhân sự: chấm công'], hr_pay: ['fa-money-check-dollar', 'QL nhân sự: tiền lương'], propsign: ['fa-signature', 'Ký số phiếu'], pkg: ['fa-gavel', 'Đấu thầu'], qlts: ['fa-boxes-stacked', 'QL tài sản'], cts: ['fa-certificate', 'Chứng thư số'] };
  const foldVn = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
  async function loadFeatures() {
    let c; try { c = await api.req('GET', '/api/admin/org-features'); } catch (err) { $('featBody').innerHTML = `<p class="muted-s">${e(err.message)}</p>`; return; }
    const ui = f => FEAT_UI[f.key] || ['fa-puzzle-piece', f.label], total = c.features.length;
    const pill = (o, f) => `<label class="of-pill" title="${e(f.label)}"><input type="checkbox" data-feat="${f.key}"${o.values[f.key] ? ' checked' : ''} aria-label="${e(f.label)} — ${e(o.name)}"><span><i class="fa-solid ${ui(f)[0]}" aria-hidden="true"></i> ${e(ui(f)[1])}</span></label>`;
    $('featBody').innerHTML = `<div class="of-bar"><label class="of-search"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" id="ofQ" placeholder="Tìm tổ chức…" aria-label="Tìm tổ chức" autocomplete="off"></label><span class="of-sum" id="ofSum"></span></div>
      <details class="of-legend"><summary><i class="fa-solid fa-circle-question" aria-hidden="true"></i> Các chức năng là gì?</summary><div class="of-leg">${c.features.map(f => `<div><i class="fa-solid ${ui(f)[0]}" aria-hidden="true"></i><span><b>${e(ui(f)[1])}</b><small>${e(f.label)}</small></span></div>`).join('')}</div></details>
      <div class="of-list" id="ofList">${c.orgs.map(o => `<section class="of-org" data-org="${o.id}" data-q="${e(foldVn(o.name))}"><header><b>${e(o.name)}</b>${o.isDefault ? '<span class="of-def" title="Tổ chức mặc định: chưa chọn thì mặc định bật hết">mặc định</span>' : ''}<span class="of-cnt"></span></header><div class="of-pills">${c.features.map(f => pill(o, f)).join('')}</div></section>`).join('') || '<p class="muted-s">Chưa có tổ chức nào.</p>'}</div>`;
    const count = sec => { const n = sec.querySelectorAll('[data-feat]:checked').length; sec.querySelector('.of-cnt').textContent = `${n}/${total} bật`; sec.classList.toggle('of-none', n === 0); };
    const sum = () => { const v = [...document.querySelectorAll('#ofList .of-org')].filter(s => !s.hidden); $('ofSum').textContent = `${v.length} tổ chức`; };
    $('featBody').querySelectorAll('.of-org').forEach(count); sum();
    $('ofQ').addEventListener('input', ev => { const k = foldVn(ev.target.value.trim()); $('featBody').querySelectorAll('.of-org').forEach(s => { s.hidden = !!k && !s.dataset.q.includes(k); }); sum(); });
    $('featBody').querySelectorAll('[data-feat]').forEach(cb => { cb.onchange = async () => {
      try { await api.req('PUT', '/api/admin/org-features', { orgId: +cb.closest('.of-org').dataset.org, feature: cb.dataset.feat, enabled: cb.checked }); count(cb.closest('.of-org')); Utils.toast(cb.checked ? 'Đã bật' : 'Đã tắt'); }
      catch (err) { cb.checked = !cb.checked; Dlg.alert(err.message); }
    }; });
  }
  const LOADERS = { features: loadFeatures, orgcfg: loadOrgCfg, users: loadUsers, org: loadUsers, duties: loadUsers, positions: loadUsers, keys: loadUsers, tokens: loadTokens, logins: loadLogins, audit: loadAudit, feedback: loadFeedback, system: loadSystem };
  const show = tab => {
    S.tab = tab;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    tabSel.value = tab;
    document.querySelectorAll('.tab-grp').forEach(g => { g.classList.toggle('on', !!g.querySelector('button.on')); g.classList.remove('open'); g.firstElementChild.setAttribute('aria-expanded', 'false'); });
    document.querySelectorAll('.tab-pane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    history.replaceState(null, '', window.SET_BASE === 'admin' ? '#admin/' + tab : '#' + tab);
    LOADERS[tab]().catch(fail);
  };
  // Điện thoại: hàng thẻ gom thành một ô chọn (tên + số đếm lấy theo nút thẻ, tự cập nhật khi số đếm đổi)
  const tabsNav = document.querySelector('.tabs'), tabSel = document.createElement('select');
  tabSel.className = 'tab-select'; tabSel.setAttribute('aria-label', 'Chọn chức năng quản trị');
  // phiên OTP: bỏ các thẻ toàn quyền (.need-full) khỏi ô chọn — lớp tier-otp có sau khi biết tài khoản (account-ready)
  const syncTabSel = () => { tabSel.innerHTML = [...tabsNav.querySelectorAll('[data-tab]')].filter(b => !(document.body.classList.contains('tier-otp') && b.classList.contains('need-full')) && !(!isRoot() && b.classList.contains('root-only')) && !(!isRoot() && !document.body.classList.contains('is-so-admin') && b.classList.contains('so-admin-only'))).map(b => `<option value="${b.dataset.tab}">${e(b.textContent.trim().replace(/\s+(\d+)$/, ' ($1)'))}</option>`).join(''); tabSel.value = S.tab; };
  tabsNav.after(tabSel); syncTabSel();
  window.addEventListener('account-ready', () => { // biết quyền: vẽ lại theo phạm vi; quản trị viên phòng mở link #system / #tokens → về Tài khoản
    syncTabSel(); syncGroups(); if (!isRoot() && ['tokens', 'system', 'feedback'].includes(S.tab)) show('users'); else if (S.loaded.users) { renderUsers(); renderDuties(); renderDepartments(); renderPositions(); }
  });
  new MutationObserver(syncTabSel).observe(tabsNav, { subtree: true, childList: true, characterData: true });
  tabSel.addEventListener('change', () => show(tabSel.value));
  document.querySelector('.tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
  // Lần 417: thẻ gom nhóm thả xuống (Quyền tổ chức, Security key, Nhật ký). Nhóm chỉ còn 1 thẻ hiện ra (vd. quản trị viên phòng không thấy Token) → bấm thẳng vào thẻ đó; nhóm hết thẻ → ẩn
  const grpVisible = g => [...g.querySelectorAll('[data-tab]')].filter(b => getComputedStyle(b).display !== 'none');
  const syncGroups = () => document.querySelectorAll('.tab-grp').forEach(g => { g.hidden = !grpVisible(g).length; });
  const closeGroups = except => document.querySelectorAll('.tab-grp.open').forEach(g => { if (g !== except) { g.classList.remove('open'); g.firstElementChild.setAttribute('aria-expanded', 'false'); } });
  tabsNav.addEventListener('click', ev => {
    const t = ev.target.closest('.tab-grp-btn'); if (!t) return;
    const g = t.parentElement, vis = grpVisible(g);
    if (vis.length === 1) { closeGroups(); show(vis[0].dataset.tab); return; }
    closeGroups(g); const on = g.classList.toggle('open'); t.setAttribute('aria-expanded', on);
  });
  document.addEventListener('click', ev => { if (!ev.target.closest('.tab-grp')) closeGroups(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeGroups(); });
  syncGroups(); new MutationObserver(syncGroups).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  (window.RefreshHooks ||= []).push(() => LOADERS[S.tab]()); // nút làm mới trên thanh trên (app.js: nút xoay + thông báo khi xong)

  // ===== Tài khoản =====
  S.openGroups = new Set((() => { try { return JSON.parse(localStorage.getItem('admin:openGroups') || '["admin"]'); } catch { return ['admin']; } })());
  async function loadUsers() {
    [S.users, S.duties, S.departments, S.positions, S.orgTree] = await Promise.all([...['users', 'duties', 'departments', 'positions'].map(k => api.req('GET', '/api/admin/' + k)), api.req('GET', '/api/org/tree')]); window.__orgTree = S.orgTree; // Lần 137: cây 4 cấp người dùng được nhìn thấy
    S.loaded.users = true;
    S.orgDepts = S.departments; if (isRoot()) try { S.orgDepts = await api.req('GET', '/api/admin/departments?all=1'); } catch { /* phiên OTP */ }   // trang Cơ cấu tổ chức của root: phòng của mọi tổ chức
    try { // khối tổ chức trong bảng tài khoản: mở sẵn lần đầu thấy tổ chức đó, sau đó nhớ lựa chọn của người dùng
      const seen = new Set(JSON.parse(localStorage.getItem('admin:orgSeen') || '[]'));
      (S.orgTree || []).filter(n => n.level === 1 || n.level === 2).forEach(n => { if (!seen.has(n.id)) { seen.add(n.id); S.openGroups.add((n.level === 1 ? 'br' : 'org') + n.id); } });   // Lần 160: thêm tầng cơ quan cấp 1
      localStorage.setItem('admin:orgSeen', JSON.stringify([...seen])); localStorage.setItem('admin:openGroups', JSON.stringify([...S.openGroups]));
    } catch { /* bỏ qua */ }
    S.orgMissing = []; if (isRoot()) try { S.orgMissing = (await api.req('GET', '/api/admin/orgs/missing')).missing || []; } catch { /* phiên OTP: chưa tạo tổ chức được */ }
    $('orgSeed').hidden = !S.orgMissing.length; $('orgSeed').textContent = S.orgMissing.length ? ` Tạo các tổ chức còn thiếu (${S.orgMissing.length})` : '';
    $('cUsers').textContent = S.users.length; $('cKeys').textContent = S.users.filter(u => u.hasKey && !isAdminRole(u.role)).length; $('cDuties').textContent = S.duties.length; $('cPos').textContent = S.positions.length; $('cOrg').textContent = S.departments.length;
    const sel = $('uDuty'), cur = sel.value; sel.length = 1;
    S.duties.forEach(d => sel.add(new Option(`${d.code} — ${d.name}`, d.id))); sel.value = cur;
    const os = $('oDept'), oc = os.value;
    os.innerHTML = '<option value="">Tất cả nơi</option><option value="shared">Dùng chung mọi nơi</option><option value="so">Cấp tổ chức</option>' + Utils.deptOptions(S.departments);
    os.value = [...os.options].some(o => o.value === oc) ? oc : '';
    fillOrgFilter();
    renderUsers(); renderDuties(); renderDepartments(); renderPositions(); renderKeys(); Utils.showError('');
  }
  const actCell = u => !u.manageable ? '<span class="muted-s" title="Ngoài phạm vi quản trị của bạn (quản trị hệ thống / quản trị viên khác / chính bạn — sửa ở Thông tin tài khoản)">—</span>' : `<div class="row-actions">
        <button type="button" class="icon-act" data-act="edit" title="Sửa thông tin, quyền"><i class="fa-solid fa-pen"></i></button>
        <button type="button" class="icon-act" data-act="reset" title="Cấp lại mật khẩu tạm"><i class="fa-solid fa-key"></i></button>
        ${isRoot() && u.finStatus ? `<button type="button" class="icon-act${u.finStatus === 'active' ? ' on' : ''}" data-act="fin" title="${{ active: 'Đang được dùng Quản lý chi tiêu — bấm để thu hồi', pending: 'Đang chờ duyệt — bấm để duyệt Quản lý chi tiêu' }[u.finStatus] || 'Cấp quyền dùng Quản lý chi tiêu ngay'}"><i class="fa-solid fa-wallet"></i></button>` : ''}
        ${u.active && !isAdminRole(u.role) ? '<button type="button" class="icon-act" data-act="transfer" title="Chuyển công tác sang tổ chức khác"><i class="fa-solid fa-right-left"></i></button>' : ''}
        <button type="button" class="icon-act" data-act="logout" title="Đăng xuất mọi thiết bị"${u.sessions ? '' : ' disabled'}><i class="fa-solid fa-right-from-bracket"></i></button>
        ${u.fails ? '<button type="button" class="icon-act" data-act="unlock" title="Gỡ khóa đăng nhập / admin_key"><i class="fa-solid fa-unlock"></i></button>' : ''}
        <button type="button" class="icon-act" data-act="toggle" title="${u.active ? 'Vô hiệu hóa' : 'Kích hoạt lại'}"${u.id === meId() ? ' disabled' : ''}><i class="fa-solid ${u.active ? 'fa-user-slash' : 'fa-user-check'}"></i></button>
        <button type="button" class="icon-act danger" data-act="del" title="Xóa tài khoản"${u.id === meId() || u.role === 'root' ? ' disabled' : ''}><i class="fa-solid fa-trash"></i></button>
      </div>`;
  function renderUsers() {
    const q = fold($('uSearch').value.trim()), r = $('uRole').value, st = $('uState').value, du = +$('uDuty').value;
    const list = S.users.filter(u => (!q || fold([u.username, u.fullName, u.email, u.phone, u.position, u.department, u.departmentName, ...u.duties.map(d => d.code + ' ' + d.name)].join(' ')).includes(q))
      && (!r || Role.legacy(u) === r) && (!st || String(+u.active) === st) && (!du || u.duties.some(d => d.id === du)));
    const flat = S.uView === 'flat';
    $('uGroupWrap').style.display = flat ? 'none' : ''; $('uFlatWrap').hidden = !flat; $('uOrgBox').hidden = !flat;
    document.querySelectorAll('#uView button').forEach(b => b.classList.toggle('on', b.dataset.v === (flat ? 'flat' : 'group')));
    if (flat) return renderFlat(list);
    // Nhóm theo phòng: lãnh đạo tổ chức (quyền lãnh đạo đơn vị, hoặc không thuộc phòng và giữ chức vụ cấp tổ chức) vào nhóm Tổ chức; trong nhóm: theo thứ tự chức vụ
    const posOf = u => S.positions.find(x => x.name.toLowerCase() === String(u.position || '').trim().toLowerCase());
    const posRank = u => { const i = S.positions.indexOf(posOf(u)); return i >= 0 ? i : S.positions.length + (ROLE_RANK[u.role] ?? 5); };
    // Lần 141: gom theo TỔ CHỨC → phòng. Nhiều tổ chức: mỗi tổ chức một khối có dòng tiêu đề (bấm để gấp / mở), trong khối: người cấp tổ chức, rồi từng phòng / đơn vị của tổ chức đó; một tổ chức: như trước
    const orgNodes = (S.orgTree || []).filter(n => n.level === 2), depAll = isRoot() ? (S.orgDepts || S.departments) : S.departments, firstOrg = (orgNodes[0] || {}).id, withOrg = orgNodes.length > 1, branches = (S.orgTree || []).filter(n => n.level === 1), withBranch = branches.length > 1;   // Lần 160: nhiều cơ quan cấp 1 (UBND tỉnh, Khối Doanh nghiệp…) → thêm tầng trên cùng
    const isSo = u => Role.isUnit(u) || (!u.departmentId && !!(posOf(u) || {}).at_so); // Giám đốc Trung tâm thuộc phòng Trung tâm → nhóm phòng
    const uOrg = u => u.orgId || firstOrg;
    // Quản trị hệ thống (root) là nhóm riêng trên cùng; quản trị viên phòng là cán bộ → nằm trong nhóm phòng của mình
    const groupOf = u => u.role === 'root' ? 'admin' : Role.isProv(u) ? 'prov' : u.finOnly ? 'fin' : isSo(u) ? 'so' + uOrg(u) : u.departmentId || 'none' + uOrg(u);
    const sortU = (a, b) => posRank(a) - posRank(b) || (ROLE_RANK[a.role] ?? 5) - (ROLE_RANK[b.role] ?? 5) || a.fullName.localeCompare(b.fullName, 'vi');
    const mk = g => ({ ...g, users: list.filter(u => groupOf(u) === g.key).sort(sortU) });
    const blocks = orgNodes.map(n => {
      const subs = [mk({ key: 'so' + n.id, name: withOrg ? 'Lãnh đạo tổ chức' : n.name, icon: 'fa-landmark', inOrg: true }),
        ...depAll.filter(d => d.org_id === n.id).map(d => mk({ key: d.id, name: d.label, icon: d.kind === 'donvi' ? 'fa-sitemap' : 'fa-building', sub: d.depth > 0, inOrg: true })),
        mk({ key: 'none' + n.id, name: 'Chưa thuộc phòng', icon: 'fa-circle-question', inOrg: true })].filter(g => g.users.length);
      return { org: n, subs, total: subs.reduce((t, g) => t + g.users.length, 0) };
    }).filter(b => b.total);
    const head = [mk({ key: 'admin', name: 'Quản trị hệ thống', icon: 'fa-user-shield' }), mk({ key: 'prov', name: 'Lãnh đạo cấp 1', icon: 'fa-flag' })].filter(g => g.users.length), tail = [mk({ key: 'fin', name: 'Chỉ dùng Quản lý chi tiêu', icon: 'fa-wallet' })].filter(g => g.users.length);
    // Nhóm thu gọn mặc định (nhớ nhóm đang mở); đang tìm / lọc thì mở hết để thấy kết quả
    const filtering = !!(q || r || st || du), open = key => filtering || S.openGroups.has(String(key));
    const userRow = (u, last, d, anc) => `<tr data-id="${u.id}" class="u-row tr-tree${last ? ' u-last' : ''}" style="--d:${d}">
      <td>${tg(anc, last, d)}${userCell(u)}</td>
      <td>${e(u.email) || '<span class="muted-s">—</span>'}${u.phone ? `<br><small class="muted-s">${e(u.phone)}</small>` : ''}</td>
      <td>${e(u.position) || ''}${u.departmentName ? `<br>${deptCell(u)}` : isSo(u) || u.role === 'root' || u.finOnly ? '' : '<br><span class="badge s-warn">Chưa thuộc phòng</span>'}${u.department ? `<br><small class="muted-s">${e(u.department)}</small>` : ''}</td>
      <td>${u.finOnly ? '<span class="badge s-info">Chỉ dùng QLCT</span>' : roleBadge(u.role, u)}</td><td>${dutyChips(u.duties)}</td>
      <td>${u.active ? (exp(u) ? '<span class="badge s-ok m-hide">Hoạt động</span><span class="badge s-bad m-show">Mật khẩu tạm đã hết hạn</span>' : '<span class="badge s-ok">Hoạt động</span>') : (u.transferTo ? `<span class="badge s-warn" title="Đã chuyển công tác: nhiệm vụ cũ vẫn ở tổ chức này">Đã chuyển sang ${e(u.transferTo)}</span>` : '<span class="badge s-bad">Vô hiệu hóa</span>')}
        ${u.mustChange ? (u.tempExpired ? `<br><small class="muted-s${u.active ? ' m-hide' : ''}" style="color:#c0392b">Mật khẩu tạm đã hết hạn — cấp lại</small>` : '<br><small class="muted-s">Chờ đổi mật khẩu</small>') : ''}${u.lockedUntil ? `<br><small class="muted-s" style="color:#c0392b">Đang khóa đến ${Fmt.time(u.lockedUntil)} (${u.fails} lần sai)</small>` : u.fails ? `<br><small class="muted-s" style="color:#c0392b">${u.fails} lần sai gần đây</small>` : ''}</td>
      <td>${Fmt.time(u.lastLoginAt)}</td><td class="c">${u.sessions}</td>
      <td>${actCell(u)}</td></tr>`;
    // Lần 194: cây có đường nối. d = độ sâu (0 = gốc, không có nhánh); anc[i] = tổ tiên ở cột i còn anh em phía sau (vẽ thanh dọc đi tiếp); last = nút cuối cùng của cha (nhánh thành góc └)
    const RX = d => 14 + d * 22 + 8;   // cột đường nối của cấp d (tâm mũi tên / biểu tượng của nút cha); khớp CSS --d × 22px trong skin.css
    const tg = (anc, last, d) => d < 1 ? '' : anc.map((c, i) => c ? `<span class="tg-v" style="left:${RX(i)}px"></span>` : '').join('') + `<span class="tg-c${last ? ' last' : ''}" style="left:${RX(d - 1)}px"></span>`;
    const nest = subs => { const out = []; for (const g of subs) { if (g.sub && out.length) out[out.length - 1].subs.push({ g, subs: [] }); else out.push({ g, subs: [] }); } return out; };   // nhóm con (g.sub) nằm dưới đơn vị đứng trước nó
    const emitGroup = (n, d, anc, last) => {
      const g = n.g, users = open(g.key) ? g.users : [], total = users.length + n.subs.length, cAnc = d >= 1 ? [...anc, !last] : [];
      let k = 0;
      return `<tr class="grp-row tr-tree${open(g.key) ? ' open' : ''}${g.sub ? ' grp-sub' : ''}${g.inOrg && withOrg ? ' grp-in' : ''}${g.inOrg && withBranch ? ' grp-deep' : ''}" style="--d:${d}" data-grp="${g.key}"><td colspan="9">${tg(anc, last, d)}
        <i class="fa-solid fa-chevron-right grp-tog"></i><i class="fa-solid ${g.icon}"></i> ${e(g.name)} <span class="grp-n">${g.users.length}</span></td></tr>`
        + users.map(u => userRow(u, ++k === total, d + 1, cAnc)).join('') + n.subs.map(c => emitGroup(c, d + 1, cAnc, ++k === total)).join('');
    };
    const emitOrg = (b, d, anc, last) => {
      const o = open('org' + b.org.id), nodes = nest(b.subs), cAnc = d >= 1 ? [...anc, !last] : [];
      return `<tr class="grp-row grp-org tr-tree${withBranch ? ' grp-under' : ''}${o ? ' open' : ''}" style="--d:${d}" data-grp="org${b.org.id}"><td colspan="9">${tg(anc, last, d)}<i class="fa-solid fa-chevron-right grp-tog"></i><i class="fa-solid fa-landmark"></i> ${e(b.org.name)} <span class="grp-n">${b.total}</span></td></tr>`
        + (o ? nodes.map((n, i) => emitGroup(n, d + 1, cAnc, i === nodes.length - 1)).join('') : '');
    };
    const emitBlock = b => withOrg ? emitOrg(b, 0, [], false) : nest(b.subs).map(n => emitGroup(n, 0, [], false)).join('');
    const emitBranch = br => {   // Lần 160: tầng cơ quan cấp 1 (bấm để gập / mở) chứa các tổ chức của nó
      const bl = blocks.filter(b => b.org.parent_id === br.id); if (!bl.length) return '';
      const n = bl.reduce((t, b) => t + b.total, 0), o = open('br' + br.id);
      return `<tr class="grp-row grp-branch tr-tree${o ? ' open' : ''}" style="--d:0" data-grp="br${br.id}"><td colspan="9"><i class="fa-solid fa-chevron-right grp-tog"></i><i class="fa-solid fa-flag"></i> ${e(br.name)} <span class="grp-n">${n}</span></td></tr>`
        + (o ? bl.map((b, i) => emitOrg(b, 1, [], i === bl.length - 1)).join('') : '');
    };
    const top = g => emitGroup({ g, subs: [] }, 0, [], false);
    $('uTable').querySelector('tbody').innerHTML = [...head.map(top), ...(withBranch ? branches.map(emitBranch) : blocks.map(emitBlock)), ...tail.map(top)].join('')
      || '<tr><td colspan="9" class="empty">Không có tài khoản phù hợp</td></tr>';
  }
  // ===== Lần 157: danh sách tài khoản kiểu VGCA (một dòng một tài khoản, sắp xếp, phân trang, lọc tổ chức) — nút chuyển với kiểu gom nhóm =====
  try { S.uView = localStorage.getItem('admin:uView') === 'flat' ? 'flat' : 'group'; S.uSize = +localStorage.getItem('admin:uSize') || 20; } catch { S.uView = 'group'; S.uSize = 20; }
  S.uSort = { k: 'name', d: 1 }; S.uPage = 1;
  const orgById = id => (S.orgTree || []).find(n => n.id === id);
  /** Đường tổ chức đầy đủ: Tổ chức › Phòng (tổ chức viết tắt nếu có, nơi người đó thuộc viết đủ tên) */
  const orgPath = u => {
    if (u.role === 'root') return 'Quản trị hệ thống';
    if (Role.isProv(u)) { const b = orgById(u.branchId); return (b ? (b.short_name || b.name) : '') + ' (cấp 1)'; }
    if (u.finOnly) return 'Chỉ dùng QLCT';
    const chain = []; let n = orgById(u.departmentId || u.orgId);
    while (n && n.level >= 2) { chain.unshift(n); n = n.parent_id ? orgById(n.parent_id) : null; }
    if (!chain.length) return u.departmentName || '';
    return chain.map((x, i) => i < chain.length - 1 ? (x.short_name || x.name) : x.name).join(' › ');
  };
  /** Lần 158: ô lọc tổ chức kiểu VGCA — hiện đường tổ chức đang lọc dạng chip; bấm mở hộp cây (mũi tên gập / mở, tìm nhanh); giá trị ghi vào <input id="uOrg"> */
  function fillOrgFilter() {
    const box = $('uOrgBox'), path = box.querySelector('[data-path]'), clear = box.querySelector('[data-clear]'), id = +$('uOrg').value;
    if (id && !orgById(id)) $('uOrg').value = '';   // nút không còn trong cây thấy được
    if (!+$('uOrg').value) { path.innerHTML = '<span class="muted-s">Tất cả tổ chức</span>'; clear.hidden = true; return; }
    const chain = []; for (let n = orgById(id), g = 0; n && g < 8; n = orgById(n.parent_id), g++) chain.unshift(n);
    path.innerHTML = chain.map((n, i) => `<span class="org-chip${i === chain.length - 1 ? ' last' : ''}" title="${e(n.name)}">${e(n.short_name || n.name)}</span>`).join('<i class="fa-solid fa-chevron-right org-sep"></i>');
    clear.hidden = false;
  }
  function setOrgFilter(id) { $('uOrg').value = id ? String(id) : ''; fillOrgFilter(); S.uPage = 1; renderUsers(); }
  /** Hộp "Chọn đơn vị" giống form tài khoản: các ô Cấp 1 → 4 (mỗi ô chỉ liệt kê con của ô trên) + ô tìm nhanh. Chọn nút nào lọc nút đó và cấp dưới */
  function openOrgTree() {
    const nodes = S.orgTree || [], pick = [0, 0, 0, 0], sel = +$('uOrg').value, by = new Map(nodes.map(n => [n.id, n]));
    const chain = id => { const out = []; for (let n = by.get(id), g = 0; n && g < 8; n = by.get(n.parent_id), g++) out.unshift(n); return out; };
    const kidsOf = pid => nodes.filter(n => n.parent_id === pid);
    const opts = l => l === 1 ? nodes.filter(n => n.level === 1) : pick[l - 2] ? kidsOf(pick[l - 2]) : [];
    const dlg2 = document.createElement('dialog'); dlg2.className = 'org-pick';
    dlg2.innerHTML = `<button type="button" class="dialog-x" data-x aria-label="Đóng">&times;</button><h3>Chọn đơn vị</h3>
      <label class="org-find"><i class="fa-solid fa-magnifying-glass"></i><input type="search" data-find placeholder="Tìm nhanh phòng / đơn vị…" autocomplete="off"></label><div class="org-found" data-found hidden></div>
      <div class="org-levels">${[1, 2, 3, 4].map(l => `<label>Cấp ${l}<select data-lv="${l}"></select></label>`).join('')}</div>
      <div class="form-actions"><button type="button" class="btn ghost" data-all>Bỏ lọc</button><button type="button" class="btn ghost" data-x>Hủy</button><button type="button" class="btn" data-ok>Chọn đơn vị này</button></div>`;
    document.body.appendChild(dlg2);
    const sels = [...dlg2.querySelectorAll('[data-lv]')];
    const fill = () => sels.forEach((s, i) => {
      const o = opts(i + 1);
      s.innerHTML = `<option value="">${o.length ? '— Chọn —' : '—'}</option>` + o.map(n => `<option value="${n.id}"${pick[i] === n.id ? ' selected' : ''}>${e(n.name)}${n.kind === 'donvi' ? ' (đơn vị)' : ''}</option>`).join('');
      s.disabled = !o.length;
    });
    chain(sel).forEach(n => { pick[n.level - 1] = n.id; }); fill();
    sels.forEach((s, i) => s.addEventListener('change', () => { pick[i] = +s.value || 0; for (let k = i + 1; k < 4; k++) pick[k] = 0; fill(); }));
    const done = id => { setOrgFilter(id || 0); dlg2.close(); };
    dlg2.querySelector('[data-ok]').addEventListener('click', () => done(pick.filter(Boolean).at(-1)));
    dlg2.querySelector('[data-all]').addEventListener('click', () => done(0));
    dlg2.querySelectorAll('[data-x]').forEach(b => b.addEventListener('click', () => dlg2.close()));
    dlg2.addEventListener('close', () => setTimeout(() => dlg2.remove(), 400));
    const fnd = dlg2.querySelector('[data-find]'), out = dlg2.querySelector('[data-found]');
    fnd.addEventListener('input', () => {
      const q = fold(fnd.value.trim()); if (!q) { out.hidden = true; return; }
      const hit = nodes.filter(n => n.level >= 2 && fold(n.name + ' ' + (n.short_name || '')).includes(q)).slice(0, 8);
      out.innerHTML = hit.length ? hit.map(n => `<button type="button" data-hit="${n.id}">${chain(n.id).slice(1).map(x => e(x.short_name || x.name)).join(' › ')}</button>`).join('') : '<span class="muted-s">Không có đơn vị phù hợp</span>'; out.hidden = false;
    });
    out.addEventListener('click', ev => { const b = ev.target.closest('[data-hit]'); if (b) done(+b.dataset.hit); });
    dlg2.showModal(); fnd.focus();
  }
  $('uOrgBox').querySelector('[data-open]').addEventListener('click', openOrgTree);
  $('uOrgBox').querySelector('[data-clear]').addEventListener('click', () => setOrgFilter(0));
  const descendants = id => { const out = new Set([id]); let grew = true; while (grew) { grew = false; (S.orgTree || []).forEach(n => { if (!out.has(n.id) && out.has(n.parent_id)) { out.add(n.id); grew = true; } }); } return out; };
  function renderFlat(list0) {
    const orgSel = +$('uOrg').value, set = orgSel ? descendants(orgSel) : null;
    const posRank = u => { const i = S.positions.findIndex(x => x.name.toLowerCase() === String(u.position || '').trim().toLowerCase()); return i >= 0 ? i : S.positions.length; };
    const list = list0.filter(u => !set || set.has(u.departmentId || (Role.isProv(u) ? u.branchId : u.orgId)));
    const { k, d } = S.uSort, vi = (a, b) => String(a).localeCompare(String(b), 'vi');
    const cmp = { name: (a, b) => vi(a.fullName, b.fullName), org: (a, b) => vi(orgPath(a), orgPath(b)) || vi(a.fullName, b.fullName), position: (a, b) => posRank(a) - posRank(b) || vi(a.fullName, b.fullName),
      role: (a, b) => (ROLE_RANK[a.role] ?? 5) - (ROLE_RANK[b.role] ?? 5) || vi(a.fullName, b.fullName), last: (a, b) => (a.lastLoginAt || 0) - (b.lastLoginAt || 0) }[k];
    list.sort((a, b) => d * cmp(a, b));
    const total = list.length, size = S.uSize, pages = Math.max(1, Math.ceil(total / size)); S.uPage = Math.min(Math.max(1, S.uPage), pages);
    const from = (S.uPage - 1) * size, rows = list.slice(from, from + size);
    document.querySelectorAll('#uFlat th[data-sort]').forEach(th => { th.querySelector('.srt')?.remove(); if (th.dataset.sort === k) th.insertAdjacentHTML('beforeend', `<i class="fa-solid ${d > 0 ? 'fa-arrow-up' : 'fa-arrow-down'} srt"></i>`); });
    const status = u => u.active ? (exp(u) ? '<span class="badge s-bad">Mật khẩu tạm đã hết hạn</span>' : '<span class="badge s-ok">Hoạt động</span>')
      : (u.transferTo ? `<span class="badge s-warn" title="Đã chuyển công tác: nhiệm vụ cũ vẫn ở tổ chức này">Đã chuyển sang ${e(u.transferTo)}</span>` : '<span class="badge s-bad">Vô hiệu hóa</span>');
    $('uFlat').querySelector('tbody').innerHTML = rows.map((u, i) => `<tr data-id="${u.id}"><td class="c muted-s">${from + i + 1}</td><td>${userCell(u)}</td>
      <td>${e(u.email) || '<span class="muted-s">—</span>'}${u.phone ? `<br><small class="muted-s">${e(u.phone)}</small>` : ''}</td>
      <td class="path">${e(orgPath(u)) || '<span class="badge s-warn">Chưa thuộc phòng</span>'}</td><td>${e(u.position) || ''}</td>
      <td>${u.finOnly ? '<span class="badge s-info">Chỉ dùng QLCT</span>' : roleBadge(u.role, u)}</td><td class="nowrap">${status(u)}${u.lockedUntil ? `<br><small class="muted-s" style="color:#c0392b">Đang khóa</small>` : ''}${u.lastLoginAt ? `<br><small class="muted-s" title="Đăng nhập gần nhất">${Fmt.time(u.lastLoginAt)}</small>` : ''}</td>
      <td>${actCell(u)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Không có tài khoản phù hợp</td></tr>';
    const btn = (to, ic, t, off) => `<button type="button" data-pg="${to}" title="${t}"${off ? ' disabled' : ''}><i class="fa-solid ${ic}"></i></button>`;
    $('uPager').innerHTML = `<label>Số dòng mỗi trang: <select id="uSize">${[10, 20, 50, 100].map(n => `<option${n === size ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <span>${total ? `(${from + 1}-${from + rows.length})/${total}` : '(0)'}</span>
      <span class="pg">${btn(1, 'fa-angles-left', 'Trang đầu', S.uPage === 1)}${btn(S.uPage - 1, 'fa-angle-left', 'Trang trước', S.uPage === 1)}<b style="margin:0 8px">${S.uPage} / ${pages}</b>${btn(S.uPage + 1, 'fa-angle-right', 'Trang sau', S.uPage === pages)}${btn(pages, 'fa-angles-right', 'Trang cuối', S.uPage === pages)}</span>`;
  }
  ['uSearch', 'uRole', 'uState', 'uDuty', 'uOrg'].forEach(id => $(id).addEventListener('input', () => { S.uPage = 1; renderUsers(); }));
  $('uView').addEventListener('click', ev => { const b = ev.target.closest('button[data-v]'); if (!b) return; S.uView = b.dataset.v; S.uPage = 1; try { localStorage.setItem('admin:uView', S.uView); } catch { /* bỏ qua */ } renderUsers(); });
  $('uFlat').addEventListener('click', ev => {
    const th = ev.target.closest('th[data-sort]');
    if (th) { const k = th.dataset.sort; S.uSort = { k, d: S.uSort.k === k ? -S.uSort.d : (k === 'last' ? -1 : 1) }; return renderUsers(); }
    const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
    userAct(b.dataset.act, S.users.find(u => u.id === +b.closest('tr').dataset.id)).catch(fail);
  });
  $('uPager').addEventListener('click', ev => { const b = ev.target.closest('button[data-pg]'); if (!b || b.disabled) return; S.uPage = +b.dataset.pg; renderUsers(); });
  $('uPager').addEventListener('change', ev => { if (ev.target.id !== 'uSize') return; S.uSize = +ev.target.value; S.uPage = 1; try { localStorage.setItem('admin:uSize', S.uSize); } catch { /* bỏ qua */ } renderUsers(); });

  /** Ô "Tạo lịch họp cho nút cấp trên" trong form sửa tài khoản (Lần 267): chỉ quản trị viên cấp; chỉ nút mà mình quản trị tick được */
  async function loadGrantBox(u) {
    try {
      const r = await api.req('GET', '/api/meetings/grants/' + u.id), f = dlg.querySelector('form'); if (!r.options.length || !f) return;
      const box = document.createElement('fieldset'); box.className = 'wide duty-pick'; box.dataset.grants = '1';
      box.innerHTML = '<legend>Tạo lịch họp cho nút cấp trên <small class="muted-s">(mặc định chỉ lịch của nút ngay trên)</small></legend>' + r.options.map(o => `<label class="chk"><input type="checkbox" name="cal_node" value="${o.id}"${o.granted ? ' checked' : ''}${o.canGrant ? '' : ' disabled'}> <b>${e(o.name)}</b> <small class="muted-s">Cấp ${o.level}${o.canGrant ? '' : ' — chỉ quản trị viên của nút này cấp được'}</small></label>`).join('');
      f.querySelector('.form-actions').before(box);
    } catch { /* không phải quản trị viên hoặc ngoài phạm vi: không có ô này */ }
  }
  const openDialog = (html, onSubmit) => {
    dlg.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>${html}`;
    dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => dlg.close(); });
    const f = dlg.querySelector('form');
    if (f && onSubmit) f.onsubmit = async ev => {
      ev.preventDefault();
      const dd = f.querySelector('select[name="department_id"]'); // Lần 138: ô đơn vị ẩn (chọn qua cây) — bắt buộc với mọi quyền trừ Lãnh đạo tổ chức
      if (dd && !dd.disabled && dd.dataset.need && !dd.value) { Dlg.alert('Hãy chọn đơn vị (phòng / đơn vị) cho tài khoản.'); return; }
      const b = f.querySelector('button:not([type=button])'); if (b) b.disabled = true;
      const d = Object.fromEntries(new FormData(f)); delete d.duty;   // ô tick lĩnh vực: gom thành mảng id
      if (f.querySelector('[name="duty"]')) d.duties = [...f.querySelectorAll('[name="duty"]:checked')].map(x => +x.value);
      try { await onSubmit(d, f); } catch (err) { Dlg.alert(err.message); }
      if (b) b.disabled = false;
    };
    dlg.showModal();
    // Form tài khoản: chỉ hiện lĩnh vực của phòng đang chọn + lĩnh vực chung của Tổ chức (lĩnh vực đã tick của phòng khác vẫn hiện để bỏ tick)
    const dep = f && f.querySelector('select[name="department_id"]');
    if (dep && f.querySelector('.user-duties')) {
      const sync = () => f.querySelectorAll('.user-duties label[data-dept]').forEach(l => {
        const mineDept = l.dataset.dept === '' || l.dataset.dept === dep.value, on = l.querySelector('input').checked;
        l.hidden = !mineDept && !on; l.classList.toggle('other', !mineDept && on);
      });
      dep.addEventListener('change', sync); f.querySelector('.user-duties').addEventListener('change', sync); sync();
    }
    // Cấp tổ chức (không thuộc phòng) chỉ cho Lãnh đạo tổ chức: quyền khác → ô "Cấp tổ chức" khóa, bắt buộc chọn phòng (máy chủ cũng chặn)
    const role = f && f.querySelector('select[name="role"]'), so = dep && dep.querySelector('[data-so]');
    if (so && role) {
      const syncSo = () => {
        const ok = isRoot() || (role.value === 'lead' && !(window.__user || {}).departmentId);   // Lần 159: root đặt ai ở đâu cũng được (kể cả không thuộc phòng nào); người khác: chỉ Lãnh đạo tổ chức   // Lần 149: quản trị viên tổ chức (chỉ root bổ nhiệm) cũng thuộc cấp tổ chức
        so.disabled = !ok; so.textContent = ok ? (role.value === 'admin' ? '— Cấp tổ chức (quản trị viên tổ chức) —' : '— Cấp tổ chức (không thuộc phòng) —') : '— Chọn phòng / đơn vị (chỉ Lãnh đạo tổ chức và quản trị viên tổ chức thuộc cấp tổ chức) —'; dep.dataset.need = ok ? '' : '1';
      };
      role.addEventListener('change', syncSo); syncSo();
    }
    if (dep && !so && !dep.value && dep.options.length) dep.selectedIndex = 0; // quản trị viên phòng: không có ô cấp tổ chức
    // Lần 135: tick "Chỉ dùng Quản lý chi tiêu" → ẩn + khóa các ô của Quản lý công việc (phone, chức vụ, phòng, quyền, lĩnh vực): ô khóa không gửi lên máy chủ
    const fin = f && f.querySelector('[name="finOnly"]');
    if (fin) {
      const sel = '[name="phone"],[name="department"],[name="position"],[name="department_id"],[name="role"]';
      const work = [...f.querySelectorAll(sel)].map(x => x.closest('label') || x.closest('[data-orgfield]')).concat([...f.querySelectorAll('.user-duties')]);
      const ctl = [...f.querySelectorAll(sel + ',[name="duty"]')];
      ctl.forEach(c => { c.dataset.was = c.disabled ? '1' : ''; });
      const sync = () => { work.forEach(w => { w.hidden = fin.checked; }); ctl.forEach(c => { c.disabled = fin.checked || !!c.dataset.was; }); };
      fin.addEventListener('change', sync); sync();
    }
    const orgBox = f && f.querySelector('[data-orgfield]'); if (orgBox) orgPicker(orgBox, f);
    // Lần 266: không còn quyền riêng theo loại phòng (lãnh đạo phòng sự nghiệp / lãnh đạo phòng / đơn vị): chỉ có Lãnh đạo của nút người đó thuộc
    // Chức vụ: chỉ hiện chức vụ dùng chung + chức vụ của phòng đang chọn (không chọn phòng = cấp tổ chức). Chức vụ đang chọn vẫn giữ để thấy; máy chủ báo lỗi nếu không hợp
    const pos = f && f.querySelector('input[name="position"]'), dl = f && f.querySelector('#posSuggest');
    if (dep && pos && dl) {   // gợi ý: các chức vụ dùng được cho phòng đang chọn (dùng chung, hoặc đúng phòng / cấp tổ chức); gõ chức vụ khác vẫn được
      const sync = () => {
        const fit = x => { const ds = x.department_ids || []; return (!ds.length && !x.at_so) || (dep.value === '' ? !!x.at_so : ds.includes(+dep.value)); };
        dl.innerHTML = S.positions.filter(fit).map(x => `<option value="${e(x.name)}">`).join('');
      };
      dep.addEventListener('change', sync); sync();
    }
  };
  /** Hiện bí mật (mật khẩu tạm / admin_key) MỘT lần, có nút sao chép */
  const showSecret = (title, intro, secret, outro) => {
    openDialog(`<h3>${title}</h3><p class="note">${intro}</p><div class="secret" id="secretVal"></div><p class="note">${outro}</p>
      <div class="form-actions"><button type="button" class="btn ghost" id="secretCopy"><i class="fa-solid fa-copy"></i> Sao chép</button><button type="button" class="btn" data-close>Đã lưu lại, đóng</button></div>`);
    $('secretVal').textContent = secret;
    $('secretCopy').onclick = async () => { try { await navigator.clipboard.writeText(secret); Utils.toast('Đã sao chép'); } catch { getSelection().selectAllChildren($('secretVal')); } };
  };
  /** Chọn đơn vị theo cây, kiểu Cục Chứng thực số: hộp "Chọn đơn vị" có các ô Cấp 1 → 2 → 3 → 4, mỗi ô chỉ liệt kê con của ô trên (cây người dùng được nhìn — /api/org/tree);
   *  ô đã chỉ có một lựa chọn thì tự chọn. Có ô tìm nhanh. Kết quả ghi vào <select name="department_id"> ẩn (chỉ những đơn vị trong phạm vi quản trị mới chọn được) */
  function orgPicker(box, f) {
    const sel = f.querySelector('select[name="department_id"]'), role = f.querySelector('select[name="role"]'), pathEl = box.querySelector('[data-orgpath]');
    const nodes = S.orgTree || [], by = new Map(nodes.map(n => [n.id, n]));
    const okIds = () => new Set([...sel.options].filter(o => o.value && !o.disabled).map(o => +o.value));
    const soOK = () => { const o = sel.querySelector('option[data-so]'); return !!o && !o.disabled; };
    const chain = id => { const out = []; for (let n = by.get(id), g = 0; n && g < 8; n = by.get(n.parent_id), g++) out.unshift(n); return out; };
    const soNode = () => { const oi = f.querySelector('[name="org_id"]'), act = (window.__user || {}).activeOrg; return (oi && oi.value && by.get(+oi.value)) || (isRoot() && act && by.get(act)) || nodes.find(n => n.level === 2); };   // Lần 151: hiện đúng tổ chức đã chọn / đang xem, không luôn là tổ chức đầu tiên
    const chip = (n, last) => `<span class="org-chip${last ? ' last' : ''}" title="${e(n.name)}">${e(n.short_name || n.name)}</span>`;
    const show = () => {
      const brI = f.querySelector('[name="branch_id"]'), br = brI && brI.value ? +brI.value : 0;   // Lần 159: lãnh đạo cấp 1 gắn nút cấp 1
      const v = br ? chain(br) : sel.value ? chain(+sel.value) : soOK() && !sel.dataset.need && soNode() ? chain(soNode().id) : [];
      pathEl.innerHTML = v.length ? v.map((n, i) => chip(n, i === v.length - 1)).join('<i class="fa-solid fa-chevron-right org-sep"></i>') + (br ? ' <small class="muted-s">(cấp 1 — xem các tổ chức thuộc cơ quan này)</small>' : !sel.value ? ' <small class="muted-s">(cấp tổ chức — không thuộc phòng)</small>' : '')
        : '<span class="org-none">Chưa chọn — bấm "Chọn"</span>';
    };
    show(); if (role) role.addEventListener('change', () => { const b = f.querySelector('[name="branch_id"]'); if (b && b.value && role.value !== 'lead') b.value = ''; show(); });
    box.querySelector('[data-orgpick]').addEventListener('click', () => {
      const ok = okIds(), so = soOK(), pick = [0, 0, 0, 0];
      const dlg2 = document.createElement('dialog'); dlg2.className = 'org-pick';
      dlg2.innerHTML = `<button type="button" class="dialog-x" data-x aria-label="Đóng">&times;</button><h3>Chọn đơn vị</h3>
        <label class="org-find"><i class="fa-solid fa-magnifying-glass"></i><input type="search" data-find placeholder="Tìm nhanh phòng / đơn vị…" autocomplete="off"></label><div class="org-found" data-found hidden></div>
        <div class="org-levels">${[1, 2, 3, 4].map(l => `<label>Cấp ${l}<select data-lv="${l}"></select></label>`).join('')}</div>
        <div class="form-actions"><button type="button" class="btn ghost" data-x>Hủy</button><button type="button" class="btn" data-ok>Chọn đơn vị này</button></div>`;
      document.body.appendChild(dlg2);
      const sels = [...dlg2.querySelectorAll('[data-lv]')];
      const kidsOf = pid => nodes.filter(n => n.parent_id === pid);
      const opts = l => l === 1 ? nodes.filter(n => n.level === 1) : pick[l - 2] ? kidsOf(pick[l - 2]) : [];
      const auto = () => { for (let l = 1; l <= 2; l++) if (!pick[l - 1] && (l === 1 || pick[l - 2])) { const o = opts(l); if (o.length === 1) pick[l - 1] = o[0].id; } };
      const fill = () => sels.forEach((s, i) => {
        const l = i + 1, o = opts(l);
        s.innerHTML = `<option value="">${o.length ? '— Chọn —' : '—'}</option>` + o.map(n => `<option value="${n.id}"${pick[i] === n.id ? ' selected' : ''}${n.level >= 3 && !ok.has(n.id) && !(kidsOf(n.id).some(k => ok.has(k.id))) ? ' disabled' : ''}>${e(n.name)}${n.kind === 'donvi' ? ' (đơn vị)' : ''}</option>`).join('');
        s.disabled = !o.length;
      });
      const oi0 = f.querySelector('[name="org_id"]'), br0 = f.querySelector('[name="branch_id"]'), start = br0 && br0.value ? chain(+br0.value) : sel.value ? chain(+sel.value) : oi0 && oi0.value ? chain(+oi0.value) : []; start.forEach(n => { pick[n.level - 1] = n.id; }); auto(); fill();
      sels.forEach((s, i) => s.addEventListener('change', () => { pick[i] = +s.value || 0; for (let k = i + 1; k < 4; k++) pick[k] = 0; auto(); fill(); }));
      const done = id => {
        const n = by.get(id); if (!n) return; const br = f.querySelector('[name="branch_id"]'), oi = f.querySelector('[name="org_id"]');
        if (n.level === 1) {   // Lần 159: chỉ root; cơ quan cấp 1 → lãnh đạo cấp 1
          if (!isRoot()) { Dlg.alert('Hãy chọn phòng / đơn vị (cấp 3 trở xuống).'); return; }
          if (role && role.value !== 'lead') { role.value = 'lead'; role.dispatchEvent(new Event('change', { bubbles: true })); }
          sel.value = ''; if (oi) oi.value = ''; if (br) br.value = String(n.id);
        } else if (n.level >= 3) { if (!ok.has(n.id)) { Dlg.alert('Bạn không chọn được đơn vị này.'); return; } sel.value = String(n.id); if (br) br.value = ''; }
        else if (so) { sel.value = ''; if (br) br.value = ''; if (oi) oi.value = n.level === 2 && isRoot() ? String(n.id) : ''; }
        else { Dlg.alert('Hãy chọn phòng / đơn vị (cấp 3 trở xuống).'); return; }
        sel.dispatchEvent(new Event('change', { bubbles: true })); show(); dlg2.close(); };
      dlg2.querySelector('[data-ok]').addEventListener('click', () => done(pick.filter(Boolean).at(-1)));
      dlg2.querySelectorAll('[data-x]').forEach(b => b.addEventListener('click', () => dlg2.close()));
      dlg2.addEventListener('close', () => setTimeout(() => dlg2.remove(), 400));
      const fnd = dlg2.querySelector('[data-find]'), out = dlg2.querySelector('[data-found]');
      fnd.addEventListener('input', () => {
        const q = fold(fnd.value.trim()); if (!q) { out.hidden = true; return; }
        const hit = nodes.filter(n => n.level >= 3 && ok.has(n.id) && fold(n.name + ' ' + (n.short_name || '')).includes(q)).slice(0, 8);
        out.innerHTML = hit.length ? hit.map(n => `<button type="button" data-hit="${n.id}">${chain(n.id).slice(1).map(x => e(x.short_name || x.name)).join(' › ')}</button>`).join('') : '<span class="muted-s">Không có đơn vị phù hợp</span>'; out.hidden = false;
      });
      out.addEventListener('click', ev => { const b = ev.target.closest('[data-hit]'); if (b) done(+b.dataset.hit); });
      dlg2.showModal(); fnd.focus();
    });
  }
  const userForm = u => {
    const cur = u ? Role.norm(u.role) : 'staff', soAdm = !isRoot() && !(window.__user || {}).departmentId;   // Lần 145: quản trị viên tổ chức (không thuộc phòng)
    const boss = isRoot() || (S.orgTree || []).some(n => n.canEdit), can = k => k === cur || (k !== 'root' && (isRoot() || ['staff', 'lead'].includes(k) || (k === 'admin' && boss)));   // bổ nhiệm quản trị viên cho nút cấp dưới
    const roles = Object.entries(ROLE_NAMES).filter(([k]) => ['root', 'admin', 'lead', 'staff'].includes(k) && can(k)).map(([k, v]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${v}</option>`).join('');
    const mine = new Set(u ? u.duties.map(d => d.id) : []);
    const duties = S.duties.length ? S.duties.map(d => `<label class="chk" title="${e(d.description)}" data-dept="${d.shared ? '' : d.department_id}"><input type="checkbox" name="duty" value="${d.id}"${mine.has(d.id) ? ' checked' : ''}>
      <b>${e(d.code)}</b> ${e(d.name)}${d.shared ? ' <small class="badge s-ok">Tổ chức</small>' : ''}</label>`).join('') : '<span class="muted-s">Chưa có lĩnh vực nào — thêm ở tab "Lĩnh vực".</span>';
    // Lần 135: chỉ root; tài khoản chỉ dùng Quản lý chi tiêu (không phòng / chức vụ / quyền / lĩnh vực). Sửa tài khoản đang chỉ-QLCT: bỏ tick = cấp quyền dùng QLCV (chọn phòng, chức vụ, quyền ngay sau đó)
    const finBox = isRoot() && (!u || u.finOnly) ? `<label class="chk wide fin-pick"><input type="checkbox" name="finOnly" value="1"${u && u.finOnly ? ' checked' : ''}> <b>Chỉ dùng Quản lý chi tiêu</b>
      <small class="muted-s">${u ? '(bỏ tick để cấp thêm quyền dùng Quản lý công việc)' : '(không vào được Quản lý công việc)'}</small></label>` : '';
    // Lần 138: "Thuộc đơn vị" chọn theo cây (cấp 1 → 2 → 3 → 4, kiểu Cục Chứng thực số) thay cho một danh sách phẳng rất dài. Ô <select name="department_id"> vẫn giữ (ẩn) để mã cũ — lọc chức vụ / lĩnh vực / quyền theo phòng — chạy như trước
    const orgField = u && u.role === 'root' ? `<label class="wide">Thuộc đơn vị<select disabled><option>${e(orgName())} (cấp tổ chức)</option></select></label>`
      : `<div class="wide org-field" data-orgfield><div class="org-lbl">Thuộc đơn vị <b>*</b></div><div class="org-sel"><div class="org-path" data-orgpath></div>
          <button type="button" class="btn ghost org-btn" data-orgpick><i class="fa-solid fa-sitemap"></i> Chọn</button></div>
          <input type="hidden" name="org_id" value=""><input type="hidden" name="branch_id" value="${u && u.branchId ? u.branchId : ''}"><select name="department_id" hidden tabindex="-1">${isRoot() || soAdm ? `<option value=""${u && !u.departmentId ? ' selected' : ''} data-so>— Cấp tổ chức (Lãnh đạo tổ chức, quản trị viên tổ chức) —</option>` : ''}${Utils.deptOptions(S.departments, u && u.departmentId)}</select></div>`;
    return `<form><h3>${u ? 'Sửa tài khoản ' + e(u.username) : 'Thêm tài khoản'}</h3><div class="form-grid">
      ${finBox}${orgField}
      <label>Tên đăng nhập *<input name="username" value="${e(u ? u.username : '')}" ${u ? 'disabled' : 'required pattern="[A-Za-z0-9._-]{3,40}"'} maxlength="40" autocomplete="off"></label>
      <label>Quyền<select name="role"${u && u.id === meId() ? ' disabled title="Không tự đổi quyền của mình"' : u && u.role === 'root' ? ' disabled title="Quản trị hệ thống chỉ có một, không đổi quyền"' : ''}>${roles}</select></label>
      ${PROFILE_FORM.map(([k, l]) => k === 'position' ? (u && u.role === 'root' ? `<label>${l}<select disabled><option>${e(u.position)}</option></select></label>`
        : `<label>${l}<input name="position" list="posSuggest" maxlength="100" autocomplete="off" value="${e(u ? u.position || '' : '')}" placeholder="Gõ chức vụ hoặc chọn gợi ý"><datalist id="posSuggest"></datalist><small class="muted-s">Chức vụ chưa có sẽ tự thêm vào danh sách chức vụ.</small></label>`)
        : `<label>${l}<input name="${k}" value="${e(u ? u[k] : '')}"${k === 'email' ? ' type="email"' : ''}></label>`).join('')}
      <fieldset class="wide duty-pick user-duties"><legend>Lĩnh vực phụ trách <small class="muted-s">(lĩnh vực của phòng đã chọn + lĩnh vực chung của Tổ chức)</small></legend>${duties}</fieldset></div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> ${u ? 'Đổi quyền có hiệu lực ngay.' : 'Mật khẩu tạm tự sinh, hiện một lần sau khi tạo. Người dùng phải đổi mật khẩu ở lần đăng nhập đầu tiên.'}
        Quản trị viên: cán bộ kiêm quản trị phòng / đơn vị mình (kể cả phòng con), mỗi phòng một người, đăng nhập 2 lớp; chọn "Cấp tổ chức" = quản trị viên tổ chức (chỉ root bổ nhiệm, mỗi tổ chức một người, quản trị cả tổ chức); quản trị viên cấp trên bổ nhiệm cho phòng / đơn vị cấp dưới • Lãnh đạo tổ chức: xem nhiệm vụ của mọi người • Lãnh đạo phòng / đơn vị: mọi người cùng phòng (gán vào Chi cục / Trung tâm thì cả các phòng con)
        • Lãnh đạo phòng sự nghiệp (phòng của Trung tâm…): mọi người cùng phòng • Nhân viên: chỉ nhiệm vụ của mình • Lãnh đạo cấp 1 (chỉ root tạo): chọn cơ quan cấp 1 ở ô "Thuộc đơn vị"; chỉ xem nhiệm vụ, họp, đấu thầu của các tổ chức thuộc cơ quan đó, mặc định mở Văn phòng.
        Nhiệm vụ lấy từ trang tính trùng <b>họ và tên</b>; mỗi người chỉ sửa được nhiệm vụ của mình. Quản trị hệ thống (root) chỉ có một, không tạo thêm được.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">${u ? 'Lưu' : 'Tạo tài khoản'}</button></div></form>`;
  };
  $('uAdd').addEventListener('click', () => openDialog(userForm(null), async d => {
    const r = await api.req('POST', '/api/admin/users', d);
    await loadUsers();
    showSecret('Đã tạo tài khoản', `Tài khoản <b>${e(r.user.username)}</b> (${r.user.finOnly ? 'chỉ dùng Quản lý chi tiêu' : e(Role.label(r.user))}). Mật khẩu tạm:`, r.tempPassword,
      `Gửi cho người dùng qua kênh an toàn. Mật khẩu này chỉ hiện một lần và hết hạn sau ${r.tempHours} giờ.`);
  }));

  // Lần 145: tài khoản chuyển công tác đến tổ chức này → gán dữ liệu QLCT từ tài khoản cũ sang tài khoản mới (chỉ đổi chủ sở hữu)
  $('uTransfers').addEventListener('click', async () => {
    let r; try { r = await api.req('GET', '/api/admin/transfers'); } catch (err) { return fail(err); }
    const opts = '<option value="">— Chọn tài khoản mới —</option>' + r.candidates.map(c => `<option value="${c.id}">${e(c.fullName)} (${e(c.username)})</option>`).join('');
    openDialog(`<form><h3>Tài khoản chuyển đến tổ chức này</h3>${r.incoming.length ? `<div class="table-wrap"><table><thead><tr><th>Tài khoản cũ</th><th>Từ tổ chức</th><th>Dữ liệu QLCT</th><th>Gán cho tài khoản mới</th><th></th></tr></thead><tbody>
      ${r.incoming.map(x => `<tr data-id="${x.id}"><td><b>${e(x.fullName)}</b><br><small class="muted-s">${e(x.username)} • ${Fmt.time(x.at)}</small></td><td>${e(x.fromOrg)}</td>
        <td>${x.finMoved ? '<span class="badge s-ok">Đã chuyển</span>' : x.hasFin ? '<span class="badge s-info">Có dữ liệu</span>' : '<span class="muted-s">Chưa dùng / không có</span>'}</td>
        <td>${x.finMoved ? '' : `<select name="to">${opts}</select>`}</td>
        <td class="actions">${x.finMoved ? '' : '<button type="button" class="icon-act" data-move title="Chuyển dữ liệu QLCT sang tài khoản mới"><i class="fa-solid fa-right-long"></i></button>'}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted-s">Chưa có tài khoản nào chuyển công tác đến tổ chức này.</p>'}
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Chuyển dữ liệu QLCT chỉ đổi chủ sở hữu ở máy chủ — không ai (kể cả quản trị) xem được nội dung. Tài khoản mới phải chưa có giao dịch Quản lý chi tiêu.</p>
      <div class="form-actions"><button type="button" class="btn" data-close>Đóng</button></div></form>`, async () => { });
    dlg.querySelectorAll('[data-move]').forEach(b => { b.onclick = async () => {
      const tr = b.closest('tr'), to = tr.querySelector('[name="to"]').value; if (!to) return Dlg.alert('Hãy chọn tài khoản mới.');
      if (!await Dlg.confirm('Gán toàn bộ dữ liệu Quản lý chi tiêu của tài khoản cũ cho tài khoản đã chọn? Việc này không hoàn tác được.')) return;
      try { await api.req('POST', '/api/admin/transfers/fin', { fromId: +tr.dataset.id, toId: +to }); Utils.toast('Đã chuyển dữ liệu QLCT'); dlg.close(); await loadUsers(); } catch (err) { Dlg.alert(err.message); }
    }; });
  });

  // Lần 91: xuất Excel tài khoản chưa đăng nhập lần nào — máy chủ cấp ngay mật khẩu tạm mới (10 giờ) cho từng tài khoản rồi trả file
  $('uExport').addEventListener('click', async () => {
    const n = S.users.filter(u => u.active && !u.lastLoginAt && u.manageable && u.role !== 'root' && u.id !== meId()).length;
    if (!n) return Dlg.alert('Không có tài khoản nào chưa đăng nhập (trong phạm vi quản trị của bạn).');
    if (!await Dlg.confirm(`Xuất Excel ${n} tài khoản chưa đăng nhập lần nào?

Mỗi tài khoản sẽ được cấp NGAY một mật khẩu tạm mới (mật khẩu cũ hết tác dụng), dùng được trong 10 giờ và phải đổi ở lần đăng nhập đầu.
File chứa mật khẩu: chỉ gửi qua kênh an toàn, xóa sau khi dùng.`,
      { title: 'Xuất Excel tài khoản', ok: 'Xuất và cấp mật khẩu' })) return;
    const b = $('uExport'); b.disabled = true;
    try {
      const res = await api.req('POST', '/api/admin/users/export-new', {}, true);
      const m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || ''), a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob()); a.download = m ? m[1] : 'TaiKhoan_ChuaDangNhap.xlsx'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      await loadUsers(); Utils.toast(`Đã xuất ${res.headers.get('X-Export-Count') || n} tài khoản, mật khẩu tạm dùng được ${res.headers.get('X-Temp-Hours') || 10} giờ`);
    } catch (err) { Dlg.alert(err.message); } finally { b.disabled = false; }
  });

  const userAct = async (act, u) => {
    const base = '/api/admin/users/' + u.id;
    if (act === 'edit') { openDialog(userForm(u), async (d, f) => {
      if (u.finOnly) d.finOnly = !!d.finOnly; // ô tick chỉ có ở tài khoản đang chỉ-QLCT; bỏ tick = cấp quyền QLCV
      await api.req('PATCH', base, d);
      if (f && f.querySelector('[data-grants]')) await api.req('PUT', '/api/meetings/grants/' + u.id, { nodes: [...f.querySelectorAll('[name="cal_node"]:checked')].map(x => +x.value) });   // quyền tạo lịch họp cho nút trên
      dlg.close(); await loadUsers(); Utils.toast('Đã lưu tài khoản ' + u.username);
      if (u.id === meId()) Account.refresh(); // tự đổi phòng của mình → thanh bên đổi theo
    }); loadGrantBox(u); return; }
    if (act === 'reset') {
      if (!await Dlg.confirm(`Cấp lại mật khẩu tạm cho "${u.username}"?\nTài khoản sẽ bị đăng xuất mọi nơi và phải đổi mật khẩu khi đăng nhập lại.`)) return;
      const r = await api.req('POST', base + '/reset-password');
      await loadUsers();
      return showSecret('Đã cấp lại mật khẩu', `Mật khẩu tạm mới của <b>${e(u.username)}</b>:`, r.tempPassword, `Mật khẩu này chỉ hiện một lần và hết hạn sau ${r.tempHours} giờ.`);
    }
    if (act === 'fin') { // Lần 153: root cấp / duyệt / thu hồi Quản lý chi tiêu ngay ở danh sách tài khoản (không chờ người dùng gửi yêu cầu)
      const how = u.finStatus === 'active' ? 'revoke' : u.finStatus === 'pending' ? 'approve' : 'grant';
      if (how === 'revoke' && !await Dlg.confirm(`Thu hồi quyền dùng Quản lý chi tiêu của "${u.username}"? Dữ liệu của họ vẫn được giữ nguyên (không ai xem được).`)) return;
      try { await api.req('POST', `/api/fin/access/${u.id}/${how}`); await loadUsers(); Utils.toast(how === 'revoke' ? 'Đã thu hồi Quản lý chi tiêu' : 'Đã cấp Quản lý chi tiêu cho ' + u.username); } catch (err) { fail(err); }
      return;
    }
    if (act === 'transfer') {
      let orgs; try { orgs = (await api.req('GET', '/api/admin/orgs/names')).filter(o => o.id !== u.orgId); } catch (err) { return fail(err); }
      return openDialog(`<form><h3>Chuyển công tác — ${e(u.fullName || u.username)}</h3><div class="form-grid">
        <label class="wide">Chuyển đến tổ chức *<select name="orgId" required><option value="">— Chọn tổ chức —</option>${orgs.map(o => `<option value="${o.id}">${e(o.name)}</option>`).join('')}</select></label></div>
        <p class="hint"><i class="fa-solid fa-circle-info"></i> Tài khoản <b>${e(u.username)}</b> sẽ bị <b>vô hiệu hóa</b> (không xóa): nhiệm vụ và lịch sử vẫn ở tổ chức này. Quản trị viên tổ chức mới tạo tài khoản mới cho người này, rồi bấm <b>Chuyển đến tổ chức này</b> để gán lại dữ liệu Quản lý chi tiêu (nếu có; chỉ đổi chủ sở hữu, không ai xem nội dung).</p>
        <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn danger">Chuyển công tác</button></div></form>`, async d => {
        if (!d.orgId) throw new Error('Hãy chọn tổ chức sẽ chuyển đến.');
        await api.req('POST', base + '/transfer', { orgId: +d.orgId }); dlg.close(); await loadUsers(); Utils.toast('Đã chuyển công tác ' + u.username);
      });
    }
    if (act === 'logout') {
      if (!await Dlg.confirm(`Đăng xuất "${u.username}" khỏi mọi thiết bị?`)) return;
      const r = await api.req('POST', base + '/logout'); Utils.toast(`Đã đóng ${r.closed} phiên`);
      if (u.id === meId()) return api.logout();
    }
    if (act === 'unlock') { await api.req('POST', base + '/unlock'); Utils.toast('Đã gỡ khóa ' + u.username); }
    if (act === 'toggle') {
      if (u.active && !await Dlg.confirm(`Vô hiệu hóa "${u.username}"? Tài khoản bị đăng xuất ngay và không đăng nhập được nữa.`)) return;
      await api.req('PATCH', base, { active: !u.active });
    }
    if (act === 'del') {
      if (!await Dlg.confirm(`XÓA tài khoản "${u.username}" (${u.fullName})?\nThao tác này không hoàn tác được. Nếu chỉ muốn chặn đăng nhập, hãy dùng Vô hiệu hóa.`)) return;
      await api.req('DELETE', base);
    }
    await loadUsers();
  };
  $('uTable').addEventListener('click', ev => {
    const g = ev.target.closest('tr.grp-row');
    if (g) { // bấm tiêu đề nhóm: mở / thu gọn
      const k = g.dataset.grp; if (S.openGroups.has(k)) S.openGroups.delete(k); else S.openGroups.add(k);
      try { localStorage.setItem('admin:openGroups', JSON.stringify([...S.openGroups])); } catch { /* bỏ qua */ }
      return renderUsers();
    }
    const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
    userAct(b.dataset.act, S.users.find(u => u.id === +b.closest('tr').dataset.id)).catch(fail);
  });

  // ===== Lĩnh vực (duty) =====
  function renderDuties() {
    const q = fold($('dSearch').value.trim());
    const list = S.duties.filter(d => !q || fold([d.code, d.name, d.description, d.department_name, ...d.fields.map(f => f.code + ' ' + f.name), ...d.users.map(u => u.full_name + ' ' + u.username)].join(' ')).includes(q));
    $('dTable').querySelector('tbody').innerHTML = list.map(d => `<tr data-id="${d.id}">
      <td><span class="badge duty">${e(d.code)}</span></td><td><b>${e(d.name)}</b>${d.description ? `<br><small class="muted-s">${e(d.description)}</small>` : ''}</td>
      <td>${d.shared ? `<span class="badge s-ok" title="Phòng nào cũng thấy và chọn được">${e(orgNameOf(d.org_id))} · mọi phòng</span>` : e(d.department_name) + (soNodes().length > 1 ? ` <small class="muted-s">${e(((window.__orgTree || []).find(n => n.id === d.org_id) || {}).short_name || '')}</small>` : '')}</td>
      <td>${d.fields.map(f => `<span class="badge tone"${Utils.tone('field', f.code)} title="${e(f.name)}">${e(f.code)}</span>`).join(' ')}
        ${d.defaults.length ? `<span class="muted-s" title="Danh mục mặc định, lĩnh vực nào cũng có: ${e(d.defaults.map(f => f.code).join(', '))}">+ ${d.defaults.length} mặc định</span>` : ''}</td>
      <td>${d.users.length ? d.users.map(u => `<span class="badge s-info" title="${e(u.username)}">${e(u.full_name || u.username)}</span>`).join(' ') : '<span class="muted-s">Chưa phân cho ai</span>'}</td>
      <td class="actions"><button type="button" class="icon-act" data-dact="edit" title="Sửa"><i class="fa-solid fa-pen"></i></button>
        <button type="button" class="icon-act danger" data-dact="del" title="Xóa"><i class="fa-solid fa-trash"></i></button></td></tr>`).join('')
      || `<tr><td colspan="6" class="empty">${S.duties.length ? 'Không có lĩnh vực phù hợp' : 'Chưa có lĩnh vực nào — bấm "Thêm lĩnh vực"'}</td></tr>`;
  }
  $('dSearch').addEventListener('input', renderDuties);
  const dutyForm = async d => {
    let fields; try { fields = await api.req('GET', '/api/fields'); } catch (err) { return fail(err); } // admin thấy mọi danh mục
    const mine = new Set(d ? d.fields.map(f => f.id) : []);
    const deps = (isRoot() ? `<option value=""${d && d.shared ? ' selected' : ''}>${e(orgName())} — dùng chung cho mọi phòng</option>` : '') +
      Utils.deptOptions(S.departments, d ? d.department_id : S.departments[0] && S.departments[0].id);
    const picks = fields.map(f => {
      if (f.is_default) return `<label class="chk" title="${e(f.name)} • danh mục mặc định, lĩnh vực nào cũng có"><input type="checkbox" checked disabled>
        <span class="badge tone"${Utils.tone('field', f.code)}>${e(f.code)}</span> ${e(f.name)} <small class="muted-s">(mặc định)</small></label>`;
      const other = (f.duties || []).filter(x => !d || x.id !== d.id).map(x => x.code);
      return `<label class="chk" title="${e(f.name)}${other.length ? ' • cũng thuộc: ' + e(other.join(', ')) : ''}"><input type="checkbox" name="field" value="${f.id}"${mine.has(f.id) ? ' checked' : ''}>
        <span class="badge tone"${Utils.tone('field', f.code)}>${e(f.code)}</span> ${e(f.name)}</label>`;
    }).join('') || '<span class="muted-s">Chưa có danh mục nhiệm vụ nào.</span>';
    openDialog(`<form><h3>${d ? 'Sửa lĩnh vực ' + e(d.code) : 'Thêm lĩnh vực'}</h3><div class="form-grid">
      <label>Mã lĩnh vực *<input name="code" value="${e(d ? d.code : '')}" maxlength="30" required placeholder="VD: CTS"></label>
      <label>Tên lĩnh vực *<input name="name" value="${e(d ? d.name : '')}" maxlength="120" required placeholder="VD: Chứng thư số"></label>
      <label class="wide">Thuộc<select name="department_id">${deps}</select>
        <small class="muted-s">Chọn ${e(orgName())} cho lĩnh vực phòng nào cũng có (VD: Đấu thầu): mọi phòng đều thấy và phân được cho người của mình.</small></label>
      <label class="wide">Mô tả<textarea name="description" rows="2" maxlength="500">${e(d ? d.description : '')}</textarea></label>
      <fieldset class="wide duty-pick field-pick"><legend>Danh mục nhiệm vụ của lĩnh vực <a href="#" data-all>tick hết</a> · <a href="#" data-none>bỏ hết</a></legend>${picks}</fieldset></div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Người phụ trách lĩnh vực này sẽ thấy và chọn được các danh mục được tick. Một danh mục có thể thuộc nhiều lĩnh vực (rê chuột để xem).</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">${d ? 'Lưu' : 'Thêm'}</button></div></form>`, async (v, f) => {
      delete v.field; v.field_ids = [...f.querySelectorAll('[name="field"]:checked')].map(x => +x.value);
      await api.req(d ? 'PATCH' : 'POST', '/api/admin/duties' + (d ? '/' + d.id : ''), v);
      dlg.close(); await loadUsers(); Utils.toast(d ? 'Đã lưu lĩnh vực' : 'Đã thêm lĩnh vực');
    });
    const tick = on => ev => { ev.preventDefault(); dlg.querySelectorAll('[name="field"]').forEach(x => { x.checked = on; }); };
    dlg.querySelector('[data-all]').onclick = tick(true); dlg.querySelector('[data-none]').onclick = tick(false);
  };
  $('dAdd').addEventListener('click', () => dutyForm(null));

  // ===== Cơ cấu tổ chức (cây: Tổ chức → phòng / đơn vị trực thuộc → phòng của đơn vị) =====
  const KIND_NAMES = { phong: 'Phòng', donvi: 'Đơn vị trực thuộc' };
  // Lần 137: cây 4 cấp (tỉnh → tổ chức → phòng / đơn vị thuộc tổ chức → phòng của đơn vị). Mỗi người chỉ thấy phần cây được nhìn (/api/org/tree): đường từ gốc tới nút của mình,
  // quản trị viên / lãnh đạo thấy thêm cây con; nút ngoài phạm vi KHÔNG có trong dữ liệu máy chủ trả về. Nút gấp / mở: bấm mũi tên (nhớ trong phiên)
  S.orgFold = S.orgFold || new Set();
  // Cấp chỉ là SỐ độ sâu, tên nút không gắn với cấp (Lần 265): nhãn "Cấp N", biểu tượng theo vị trí (có nút con = nhánh)
  const LV_BADGE = n => `<span class="badge ${n.level === 1 ? 's-bad' : n.level === 2 ? 's-info' : n.level === 3 ? 's-ok' : 's-warn'}">Cấp ${n.level}</span>`;
  const LV_ICON = n => n.level === 1 ? 'fa-flag' : n.level === 2 ? 'fa-landmark' : (S.orgTree || []).some(c => c.parent_id === n.id) ? 'fa-sitemap' : 'fa-building';
  function renderDepartments() {
    const nodes = S.orgTree || [], by = new Map(nodes.map(n => [n.id, n])), kids = new Map(), dep = new Map((S.orgDepts || S.departments).map(d => [d.id, d]));
    nodes.forEach(n => { const k = by.has(n.parent_id) ? n.parent_id : 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(n); });
    const rows = []; const walk = pid => (kids.get(pid) || []).forEach(n => { rows.push(n); if (!S.orgFold.has(n.id)) walk(n.id); }); walk(0);
    $('pAdd').hidden = !isRoot(); $('l1Add').hidden = !isRoot();
    $('pTable').querySelector('tbody').innerHTML = rows.map(n => {
      const x = dep.get(n.id), sib = kids.get(by.has(n.parent_id) ? n.parent_id : 0) || [], first = sib[0] === n, last = sib.at(-1) === n, has = (kids.get(n.id) || []).length > 0;
      const tog = has ? `<button type="button" class="org-tog${S.orgFold.has(n.id) ? ' fold' : ''}" data-pfold title="${S.orgFold.has(n.id) ? 'Mở' : 'Gấp'}"><i class="fa-solid fa-chevron-down"></i></button>` : '<span class="org-tog-sp"></span>';
      const short = n.short_name ? `<span class="badge s-ok">${e(n.short_name)}</span>` : '<span class="muted-s">—</span>';
      let src = '<span class="muted-s">—</span>', nd = '<span class="muted-s">—</span>', nu = nd;
      if (x) { // phòng / đơn vị (cấp 3, 4): có số liệu + nguồn nhiệm vụ
        src = (x.tasks_from === 'sheet' ? '<span class="badge s-warn" title="Nhiệm vụ kéo từ Google Sheet">Google Sheet</span>' : '<span class="badge s-info" title="Nhiệm vụ nhập trên web">Nhập trên web</span>') + (x.depth && !x.task_source ? ' <small class="muted-s">(theo đơn vị)</small>' : '');
        nd = x.duties; nu = x.users;
      } else if (n.level === 2 && isRoot()) { // số người / lĩnh vực cấp tổ chức: chỉ có khi dữ liệu của tổ chức đó đã tải (tổ chức đang xem, hoặc "tất cả")
        const act = (window.__user || {}).activeOrg;
        if (act == null || act === n.id) { nd = S.duties.filter(d => d.shared && d.org_id === n.id).length; nu = S.users.filter(u => !u.departmentId && !u.finOnly && u.orgId === n.id).length; }
      }
      const canDel = x && n.canEdit && !(x.duties || x.users || x.children);
      const acts = [];
      if (n.canEdit && n.level >= 3 && x) acts.push(`<button type="button" class="icon-act" data-pact="up" title="Lên trên (trong cùng cấp)"${first ? ' disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>
        <button type="button" class="icon-act" data-pact="down" title="Xuống dưới (trong cùng cấp)"${last ? ' disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>`);
      if (n.level === 1 && isRoot()) acts.push('<button type="button" class="icon-act" data-pact="addorg" title="Thêm tổ chức / tổ chức cùng cấp dưới cơ quan này"><i class="fa-solid fa-folder-plus"></i></button>');
      else if (n.canAdd.length) acts.push(`<button type="button" class="icon-act" data-pact="add" title="${n.level === 2 ? 'Thêm phòng / đơn vị trực thuộc tổ chức này' : 'Thêm phòng cho đơn vị này'}"><i class="fa-solid fa-folder-plus"></i></button>`);
      if (isRoot()) acts.push('<button type="button" class="icon-act" data-pact="legal" title="Pháp nhân &amp; giao quản lý HTTT" aria-label="Pháp nhân và giao quản lý hệ thống thông tin"><i class="fa-solid fa-scale-balanced"></i></button>');
      if (n.canEdit) acts.push('<button type="button" class="icon-act" data-pact="edit" title="Sửa"><i class="fa-solid fa-pen"></i></button>');
      if (n.level <= 2 && isRoot() && n.canEdit) acts.push(`<button type="button" class="icon-act danger" data-pact="delorg" title="${n.level === 1 ? 'Xóa cơ quan cấp 1 (chỉ khi chưa có tổ chức nào bên dưới)' : 'Xóa tổ chức (chỉ khi chưa có phòng, tài khoản, dữ liệu)'}"><i class="fa-solid fa-trash"></i></button>`);
      if (n.canEdit && n.level >= 3 && x) acts.push(`<button type="button" class="icon-act danger" data-pact="del" title="${canDel ? 'Xóa' : 'Còn lĩnh vực / tài khoản / phòng con'}"${canDel ? '' : ' disabled'}><i class="fa-solid fa-trash"></i></button>`);
      return `<tr data-id="${n.id}" data-lv="${n.level}" class="org-lv${n.level}${last && n.level > 2 ? ' org-last' : ''}"><td><span class="org-name">${tog}<i class="fa-solid ${LV_ICON(n)}"></i> <b>${e(n.name)}</b>${x && x.children ? ` <small class="muted-s">(${x.children} phòng)</small>` : ''}</span>${n.legal || (n.htsScopes || []).length ? `<div class="lg-tags">${n.legal ? '<span class="badge lg-badge" title="Cơ quan có pháp nhân: tự quản lý hệ thống thông tin của mình"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> Pháp nhân</span>' : ''}${(n.htsScopes || []).map(i => { const t = (S.orgTree || []).find(z => z.id === i) || {}; return `<span class="badge lg-hts" title="Được giao xem + quản lý mọi HTTT của nhánh ${e(t.name || '')}"><i class="fa-solid fa-server" aria-hidden="true"></i> QL HTTT: ${e(t.short_name || t.name || '#' + i)}</span>`; }).join('')}</div>` : ''}</td>
      <td>${LV_BADGE(n)}</td><td>${short}</td><td>${src}</td><td class="c">${nd}</td><td class="c">${nu}</td>
      <td class="actions">${acts.join('') || '<span class="muted-s" title="Ngoài quyền sửa của bạn: cấp trên hoặc quản trị hệ thống sửa">—</span>'}</td></tr>`;
    }).join('') || '<tr><td colspan="7" class="empty">Chưa có dữ liệu</td></tr>';
  }
  /** Lần 287 (QLHTTT đợt 0): root đặt cơ quan PHÁP NHÂN + giao cho đơn vị này quản lý HTTT TOÀN NHÁNH (nút cấp 1 + cây con) */
  const legalForm = n => {
    const l1 = (S.orgTree || []).filter(t => t.level === 1), on = new Set(n.htsScopes || []);
    openDialog(`<form class="lg-form"><h3><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> Pháp nhân &amp; quản lý HTTT</h3><p class="muted-s" style="margin:-6px 0 12px"><b>${e(n.name)}</b> · Cấp ${n.level}</p>
      <div class="lg-row"><div><b>Cơ quan có pháp nhân</b><small>Tự quản lý hệ thống thông tin (HTTT) của mình. Cơ quan pháp nhân cấp trên xem được HTTT của cấp dưới.</small></div>
        <label class="switch" title="Cơ quan có pháp nhân"><input type="checkbox" name="legal"${n.legal ? ' checked' : ''}><span></span></label></div>
      <fieldset class="lg-scopes"><legend>Giao quản lý HTTT toàn nhánh</legend>
        <p class="hint"><i class="fa-solid fa-circle-info"></i> Mọi tài khoản thuộc <b>${e(n.name)}</b> (và các phòng con) sẽ <b>xem + quản lý</b> mọi HTTT của nhánh được chọn: nút cấp 1 và toàn bộ cơ quan, đơn vị bên dưới.</p>
        <div class="lg-pills">${l1.map(t => `<label class="lg-pill"><input type="checkbox" name="scope" value="${t.id}"${on.has(t.id) ? ' checked' : ''}><span><i class="fa-solid fa-flag" aria-hidden="true"></i> ${e(t.name)}</span></label>`).join('') || '<span class="muted-s">Chưa có nút cấp 1</span>'}</div></fieldset>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Lưu</button></div></form>`, async (v, f) => {
      const scopes = [...f.querySelectorAll('[name="scope"]:checked')].map(x => +x.value), add = scopes.filter(s => !on.has(s));
      if (add.length && !await Dlg.confirm(`Giao cho "${n.name}" xem + quản lý MỌI hệ thống thông tin của:\n${add.map(s => '• ' + ((l1.find(t => t.id === s) || {}).name || s)).join('\n')}\n\nMọi tài khoản thuộc đơn vị này đều dùng được quyền này.`, { ok: 'Giao quyền' })) return;
      await api.req('PUT', '/api/admin/legal/' + n.id, { legal: f.querySelector('[name="legal"]').checked, scopes }); dlg.close(); await loadUsers(); Utils.toast('Đã lưu');
    });
  };
  /** Thêm tổ chức / tổ chức cùng cấp (root) */
  const orgAddForm = l1Id => openDialog(`<form><h3>Thêm tổ chức / tổ chức cùng cấp</h3><p class="muted-s" style="margin:-6px 0 10px">Dưới: <b>${e(((S.orgTree || []).find(n => n.id === l1Id) || {}).name || '')}</b></p><div class="form-grid">
      <label class="wide">Tên *<input name="name" maxlength="150" required list="orgNames" placeholder="VD: Công ty ABC; Sở Y tế"><datalist id="orgNames">${(S.orgMissing || []).map(n => `<option value="${e(n)}">`).join('')}</datalist></label>
      <label class="wide">Tên viết tắt<input name="short_name" maxlength="40" placeholder="VD: SỞ Y TẾ"></label></div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Tổ chức mới bắt đầu rỗng (chưa phòng, tài khoản, dữ liệu), kèm bộ mẫu chức vụ dùng chung và loại phiếu đề nghị. Muốn thêm phòng: bấm <i class="fa-solid fa-folder-plus"></i> ở dòng tổ chức đó; muốn thêm tài khoản: chọn tổ chức ở menu tài khoản → "Đang xem tổ chức".</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Thêm tổ chức</button></div></form>`, async v => {
    await api.req('POST', '/api/admin/departments', { ...v, kind: 'so', parent_id: l1Id }); dlg.close(); await loadUsers(); Utils.toast('Đã thêm tổ chức');
  });
  /** Thêm cơ quan cấp 1 (UBND tỉnh, HĐND tỉnh, Tỉnh ủy, Khối doanh nghiệp, Tập đoàn…) — root */
  const l1AddForm = () => openDialog(`<form><h3>Thêm cơ quan cấp 1</h3><div class="form-grid">
      <label class="wide">Tên *<input name="name" maxlength="150" required placeholder="VD: Hội đồng nhân dân tỉnh Ninh Bình"></label>
      <label class="wide">Tên viết tắt<input name="short_name" maxlength="40" placeholder="VD: HĐND TỈNH"></label></div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Cơ quan cấp 1 là gốc của một nhánh cây (UBND tỉnh, HĐND tỉnh, Tỉnh ủy, Khối doanh nghiệp, Tập đoàn…). Sau khi thêm, bấm <i class="fa-solid fa-folder-plus"></i> ở dòng đó để thêm các tổ chức / cơ quan cấp 2 bên dưới.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Thêm</button></div></form>`, async v => {
    await api.req('POST', '/api/admin/departments', { ...v, kind: 'tinh' }); dlg.close(); await loadUsers(); Utils.toast('Đã thêm cơ quan cấp 1');
  });
  $('l1Add').addEventListener('click', l1AddForm);
  $('orgSeed').addEventListener('click', async () => {
    const n = (S.orgMissing || []).length; if (!n || !await Dlg.confirm(`Tạo ${n} tổ chức / tổ chức cùng cấp còn thiếu trong danh sách đã duyệt?\n\n${S.orgMissing.join('\n')}`)) return;
    try { const r = await api.req('POST', '/api/admin/orgs/seed', {}); await loadUsers(); Utils.toast(`Đã tạo ${r.created.length} tổ chức`); } catch (err) { fail(err); }
  });
  /** Sửa tên nút tỉnh / tổ chức (cấp 1, 2) — chỉ root */
  const nodeForm = n => openDialog(`<form><h3>Sửa ${n.level === 1 ? 'nút cấp 1' : 'tổ chức'}</h3><div class="form-grid">
      <label class="wide">Tên *<input name="name" value="${e(n.name)}" maxlength="150" required></label>
      <label class="wide">Tên viết tắt<input name="short_name" value="${e(n.short_name || '')}" maxlength="40"></label>
      ${n.level === 2 ? `<label class="wide">Mã tài sản của tổ chức (dùng trong mã Quản lý tài sản)<input name="asset_code" value="${e(n.asset_code || '')}" maxlength="12" placeholder="VD: skhcn" autocapitalize="off" autocomplete="off" spellcheck="false"></label>` : ''}</div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Tên này hiện ở thanh bên của mọi người thuộc ${n.level === 1 ? 'tỉnh' : 'tổ chức'}.${n.level === 2 ? ' Mã tài sản: chữ thường không dấu và số, 2–12 ký tự, mỗi tổ chức một mã riêng; mã đã cấp cho tài sản không đổi theo.' : ''}</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Lưu</button></div></form>`, async v => {
    await api.req('PATCH', '/api/admin/departments/' + n.id, v); dlg.close(); await loadUsers(); Account.refresh();
  });
  /** Thêm / sửa phòng, đơn vị. parentId: thêm phòng con cho đơn vị này (nút thư mục +) */
  const depForm = (x, parentId, orgId) => {
    // Lần 141: phòng / đơn vị thuộc một tổ chức CỤ THỂ (root: bấm + ở dòng tổ chức đó; sửa: tổ chức của phòng; nút trên cùng: tổ chức đang xem). Chọn đơn vị cha trong CÙNG tổ chức
    const oid = x ? x.org_id : (orgId || (window.__user || {}).activeOrg || ((S.orgTree || []).find(n => n.level === 2) || {}).id), oname = ((S.orgTree || []).find(n => n.id === oid) || {}).name || orgName();
    const par = x ? x.parent_id || null : parentId || null, tr = S.orgTree || [], kidsOf = id => tr.filter(c => c.parent_id === id), under = id => [id, ...kidsOf(id).flatMap(c => under(c.id))], inOrg = n => { for (let c = n, i = 0; c && i < 12; c = tr.find(t => t.id === c.parent_id), i++) if (c.id === oid) return true; return false; },
      units = tr.filter(n => n.level >= 3 && inOrg(n) && n.canAdd.length && (!x || !under(x.id).includes(n.id)));   // cấp trên: nút bất kỳ trong tổ chức còn thêm con được, trừ chính nó và nhánh con của nó
    openDialog(`<form><h3>${x ? 'Sửa ' + e(x.name) : 'Thêm phòng / đơn vị'}</h3><div class="form-grid">
      <label class="wide">Tên *<input name="name" value="${e(x ? x.name : '')}" maxlength="150" required placeholder="VD: Phòng Chuyển đổi số, Trung tâm…, Phòng Hành chính - Tổng hợp"></label>
      <input type="hidden" name="org_id" value="${oid || ''}">
      <label>Trực thuộc<select name="parent_id">${isRoot() ? `<option value="">${e(oname)}</option>` : ''}${units.map(d => `<option value="${d.id}"${d.id === par ? ' selected' : ''}>${'\u00a0\u00a0\u00a0'.repeat(Math.max(0, d.level - 3))}${e(d.name)} (Cấp ${d.level})</option>`).join('')}</select></label>
      <label class="wide">Nguồn nhiệm vụ<select name="task_source">
        <option value="" data-child>Theo đơn vị cấp trên</option>
        <option value="web"${x && x.task_source === 'web' ? ' selected' : ''}>Nhập trên web — người trong phòng tự thêm nhiệm vụ</option>
        ${x && x.task_source === 'sheet' ? '<option value="sheet" selected>Google Sheet — kéo tự động, không thêm được trên web</option>' : ''}</select>
        <small class="muted-s">Đổi nguồn không xóa nhiệm vụ đã có. Phòng dùng Google Sheet: mỗi người một trang tính mang họ tên mình.</small></label>
      <label class="wide">Tên viết tắt (hiện ở thanh bên)<input name="short_name" value="${e(x ? x.short_name : '')}" maxlength="40" placeholder="VD: CHUYỂN ĐỔI SỐ NB">
        <small class="muted-s">Người thuộc nơi này thấy tên này ở góc trên bên trái, trên dòng "${e(oname)}". Để trống thì hiện tên đầy đủ.</small></label></div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Nút nào cũng thêm được nút con, miễn chưa tới cấp sâu nhất. Cấp là số tự tính theo vị trí trong cây.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">${x ? 'Lưu' : 'Thêm'}</button></div></form>`, async (v, f) => {
      await api.req(x ? 'PATCH' : 'POST', '/api/admin/departments' + (x ? '/' + x.id : ''), v);
      dlg.close(); await loadUsers(); Account.refresh(); // tên viết tắt phòng của mình đổi → thanh bên đổi theo
    });
    // Chọn cấp trên là một đơn vị → loại cố định "Phòng"
    const f = dlg.querySelector('form'), ps = f.elements.parent_id;
    const ts = f.elements.task_source, child = ts.querySelector('[data-child]');
    const sync = () => {
      child.hidden = child.disabled = !ps.value; // "theo đơn vị" chỉ dành cho phòng của đơn vị trực thuộc
      if (!ps.value && !ts.value) ts.value = 'web';
    };
    if (!x || !x.task_source) ts.value = parentId || (x && x.parent_id) ? '' : 'web';
    ps.addEventListener('change', sync); sync();
  };
  $('pAdd').addEventListener('click', () => depForm(null));   // tổ chức đang xem
  $('pTable').addEventListener('click', async ev => {
    const tg = ev.target.closest('[data-pfold]');
    if (tg) { const id = +tg.closest('tr').dataset.id; S.orgFold.has(id) ? S.orgFold.delete(id) : S.orgFold.add(id); return renderDepartments(); }
    const b = ev.target.closest('[data-pact]'); if (!b || b.disabled) return;
    const nid = +b.closest('tr').dataset.id, n = (S.orgTree || []).find(r => r.id === nid), x = (S.orgDepts || S.departments).find(r => r.id === nid);
    if (b.dataset.pact === 'addorg') return orgAddForm(n.id);
    if (b.dataset.pact === 'legal') return legalForm(n);
    if (b.dataset.pact === 'delorg') {
      if (!await Dlg.confirm(n.level === 1 ? `Xóa cơ quan cấp 1 "${n.name}"?\nChỉ xóa được khi chưa có tổ chức nào bên dưới.` : `Xóa tổ chức "${n.name}"?\nChỉ xóa được khi tổ chức chưa có phòng, tài khoản hay dữ liệu nào.`)) return;
      try { await api.req('DELETE', '/api/admin/departments/' + n.id); await loadUsers(); } catch (err) { fail(err); } return;
    }
    if (b.dataset.pact === 'add') return depForm(null, x ? x.id : null, n.level === 2 ? n.id : x && x.org_id);   // dòng tổ chức → phòng / đơn vị thuộc tổ chức đó; dòng đơn vị → phòng con
    if (b.dataset.pact === 'edit') return n && n.level < 3 ? nodeForm(n) : depForm(x);
    if (b.dataset.pact === 'up' || b.dataset.pact === 'down') { try { await api.req('PATCH', '/api/admin/departments/' + x.id, { move: b.dataset.pact }); await loadUsers(); } catch (err) { fail(err); } return; }
    if (!await Dlg.confirm(`Xóa "${x.label}"?`)) return;
    try { await api.req('DELETE', '/api/admin/departments/' + x.id); await loadUsers(); } catch (err) { fail(err); }
  });
  $('dTable').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-dact]'); if (!b) return;
    const d = S.duties.find(x => x.id === +b.closest('tr').dataset.id);
    if (b.dataset.dact === 'edit') return dutyForm(d);
    if (!await Dlg.confirm(`Xóa lĩnh vực "${d.code} — ${d.name}"?` + (d.users.length ? `\n${d.users.length} tài khoản đang phụ trách lĩnh vực này sẽ bị gỡ.` : ''))) return;
    try { await api.req('DELETE', '/api/admin/duties/' + d.id); await loadUsers(); } catch (err) { fail(err); }
  });

  // ===== Chức vụ =====
  const posDeps = () => (isRoot() && S.orgDepts) || S.departments;   // root: phòng của mọi tổ chức
  const depName = id => (posDeps().find(x => x.id === id) || {}).label || '?';
  const soNodes = () => (S.orgTree || []).filter(n => n.level === 2);
  /** Lần 143: liên kết phòng của chức vụ chỉ hiện trong phạm vi tổ chức đang xem (root: tổ chức đang xem, hoặc tất cả); người khác: server đã lọc sẵn */
  const posLinks = x => { const act = isRoot() ? (window.__user || {}).activeOrg : null; return act ? x.department_ids.filter(d => (posDeps().find(r => r.id === d) || {}).org_id === act) : x.department_ids; };
  function renderPositions() {
    const q = fold($('oSearch').value.trim()), dv = $('oDept').value, multi = soNodes().length > 1;
    const list = S.positions.filter(x => (!q || fold([x.name, x.at_so ? 'cấp tổ chức' : '', ...posLinks(x).map(depName)].join(' ')).includes(q))
      && (!dv || (dv === 'shared' ? !x.department_ids.length && !x.at_so : dv === 'so' ? !!x.at_so : x.department_ids.includes(+dv))));
    const badges = x => {
      if (isRoot() && x.org_id == null) {   // root chỉ quản danh mục; phòng nào có chức vụ do từng tổ chức tự chọn
        const n = new Set(x.department_ids.map(d => (posDeps().find(r => r.id === d) || {}).org_id).filter(Boolean)).size;
        const br = x.branch_id ? `<span class="badge s-warn" title="Chỉ nhánh tổ chức cấp 1 này có chức vụ này">Chỉ ${e(((S.orgTree || []).find(t => t.id === x.branch_id) || {}).short_name || 'một nhánh')}</span> ` : '';
        return br + (x.at_so ? '<span class="badge s-warn" title="Có ở cấp tổ chức (lãnh đạo tổ chức)">Cấp tổ chức</span> ' : '') + `<span class="badge ${n ? 's-info' : 's-ok'}" title="Mỗi tổ chức tự chọn phòng của mình dùng chức vụ này">${n ? `${n}/${soNodes().length} tổ chức đã chọn phòng` : 'Chưa tổ chức nào chọn phòng — dùng mọi nơi'}</span>`;
      }
      const L = posLinks(x), act = isRoot() ? (window.__user || {}).activeOrg : null;
      if (!x.at_so && !x.scoped && !x.department_ids.length) return x.org_id != null ? '<span class="badge s-ok" title="Chức vụ riêng của tổ chức: phòng nào trong tổ chức cũng chọn được">Cả tổ chức này</span>' : '<span class="badge s-ok" title="Tạo một lần, mọi tổ chức đều dùng lại: cấp tổ chức và phòng nào cũng chọn được">Dùng chung mọi tổ chức, mọi nơi</span>';
      const none = !x.at_so && !L.length && x.org_id == null && (act || !isRoot());   // x.scoped: có giới hạn phòng ở tổ chức nào đó   // có liên kết nhưng không ở tổ chức này → chưa dùng được ở tổ chức này
      return (x.at_so ? '<span class="badge s-warn" title="Người không thuộc phòng nào chọn được (lãnh đạo tổ chức), xếp vào nhóm Tổ chức">Cấp tổ chức</span> ' : '')
        + L.map(d => `<span class="badge s-info">${e(depName(d))}</span>`).join(' ')
        + (none ? '<span class="badge s-warn" title="Chức vụ này đã được gắn cho phòng ở tổ chức khác; tổ chức này chưa chọn phòng nào nên chưa dùng được. Bấm Sửa để chọn phòng của tổ chức mình.">Chưa gắn phòng nào ở tổ chức này</span>' : '');
    };
    $('oTable').querySelector('tbody').innerHTML = list.map(x => `<tr data-id="${x.id}"><td class="c muted-s">${S.positions.indexOf(x) + 1}</td>
      <td><b>${e(x.name)}</b></td>
      <td>${badges(x)}${x.org_id && multi ? ` <small class="muted-s" title="Chức vụ riêng của tổ chức này">${e(((S.orgTree || []).find(n => n.id === x.org_id) || {}).short_name || '')}</small>` : ''}</td>
      <td class="c">${x.users}</td>
      <td class="actions">${isRoot() ? `<button type="button" class="icon-act" data-oact="up" title="Lên trên"${x === S.positions[0] ? ' disabled' : ''}><i class="fa-solid fa-arrow-up"></i></button>
        <button type="button" class="icon-act" data-oact="down" title="Xuống dưới"${x === S.positions.at(-1) ? ' disabled' : ''}><i class="fa-solid fa-arrow-down"></i></button>` : ''}
        ${x.editable || x.scopeEditable ? `<button type="button" class="icon-act" data-oact="edit" title="${x.editable ? 'Sửa' : 'Chọn phòng của tổ chức mình dùng chức vụ này'}"><i class="fa-solid fa-pen"></i></button>` : ''}
        ${x.editable ? `<button type="button" class="icon-act danger" data-oact="del" title="${x.users ? 'Còn tài khoản giữ chức vụ này' : 'Xóa'}"${x.users ? ' disabled' : ''}><i class="fa-solid fa-trash"></i></button>`
          : x.scopeEditable ? '' : '<span class="muted-s" title="Chức vụ của phòng khác / cấp tổ chức: quản trị hệ thống sửa">—</span>'}</td></tr>`).join('')
      || `<tr><td colspan="5" class="empty">${S.positions.length ? 'Không có chức vụ phù hợp' : 'Chưa có chức vụ nào — bấm "Thêm chức vụ"'}</td></tr>`;
  }
  ['oSearch', 'oDept'].forEach(id => $(id).addEventListener('input', renderPositions));
  const posForm = x => {
    if (isRoot() && (!x || x.org_id == null)) {   // root: danh mục chung — chỉ tên + có ở cấp tổ chức; phòng nào có chức vụ do từng tổ chức tự chọn
      return openDialog(`<form class="pos-form"><h3>${x ? 'Sửa chức vụ ' + e(x.name) : 'Thêm chức vụ'}</h3><div class="form-grid">
        <label class="wide">Tên chức vụ *<input name="name" value="${e(x ? x.name : '')}" maxlength="100" required placeholder="VD: Kế toán"></label>
        <label class="chk-line wide" style="padding-top:2px"><input type="checkbox" style="width:16px;height:16px;flex:none" name="at_so" value="1"${x && x.at_so ? ' checked' : ''}><span>Có ở cấp tổ chức <small class="muted-s">— người không thuộc phòng nào (Giám đốc, Phó Giám đốc)</small></span></label>
        <label class="wide">Dùng cho nhánh tổ chức cấp 1<select name="branch_id"><option value="0">Tất cả các nhánh (dùng chung)</option>${(S.orgTree || []).filter(n => n.level === 1).map(n => `<option value="${n.id}"${x && x.branch_id === n.id ? ' selected' : ''}>Chỉ ${e(n.name)}</option>`).join('')}</select>
          <small class="muted-s">Chức vụ chỉ có ở một nhánh (vd chỉ UBND tỉnh, không có ở Tỉnh ủy) thì chọn nhánh đó; các nhánh khác sẽ không thấy chức vụ này.</small></label>
        <p class="hint wide"><i class="fa-solid fa-circle-info"></i> Chức vụ thuộc danh mục chung của mọi tổ chức. Phòng nào của tổ chức nào có chức vụ này do <b>quản trị viên từng tổ chức</b> tự chọn.${x && x.users ? ` ${x.users} tài khoản đang giữ chức vụ này; đổi tên thì các tài khoản đó đổi theo.` : ''}</p>
        <div class="form-actions wide"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">${x ? 'Lưu' : 'Thêm'}</button></div></div></form>`, async (v, f) => {
        await api.req(x ? 'PATCH' : 'POST', '/api/admin/positions' + (x ? '/' + x.id : ''), { name: v.name, at_so: f.querySelector('[name="at_so"]').checked ? 1 : 0, branch_id: +v.branch_id || 0 });
        dlg.close(); await loadUsers(); Utils.toast(x ? 'Đã lưu chức vụ' : 'Đã thêm chức vụ');
      });
    }
    const shared = !!x && x.org_id == null, scopeOnly = shared && !isRoot();   // quản trị viên tổ chức với chức vụ dùng chung: chỉ chọn phòng của tổ chức mình
    const nodes = soNodes(), act = (window.__user || {}).activeOrg;
    // Tổ chức đang chọn phòng: chức vụ riêng của một tổ chức → tổ chức đó; chức vụ dùng chung → tổ chức đang xem / tổ chức đã có liên kết; root cần chọn tổ chức để danh sách phòng chỉ gồm MỘT tổ chức
    const firstLinked = x ? (posDeps().find(d => x.department_ids.includes(d.id)) || {}).org_id : null;
    let orgId = isRoot() ? (x && x.org_id != null ? x.org_id : act || firstLinked || (nodes[0] || {}).id) : null;
    const mine = new Set(x ? x.department_ids : []), some = !isRoot() || !!(x && (x.at_so || x.department_ids.length));
    const box = (d, text) => `<label class="chk${text ? ' full' : ''}"><input type="checkbox" name="dep" value="${d.id}"${d.kind === 'phong' ? ' data-phong="1"' : ''}${mine.has(d.id) ? ' checked' : ''}><span>${text || e(d.name)}</span></label>`;
    const sec = (key, title, items) => items.length ? `<div class="scope-sec"><h4>${title}<span><a href="#" data-on="${key}">chọn hết</a> · <a href="#" data-off="${key}">bỏ hết</a></span></h4>
      <div class="scope-list" data-sec="${key}">${items.join('')}</div></div>` : '';
    /** Danh sách phòng của MỘT tổ chức (root chọn tổ chức; quản trị viên: phạm vi của mình) — không bao giờ liệt kê phòng của mọi tổ chức */
    const scopeHtml = () => {
      const pool = (isRoot() ? posDeps().filter(d => d.org_id === orgId) : S.departments), top = pool.filter(d => !d.depth), units = top.filter(d => d.kind === 'donvi');
      const unitSecs = units.map(u => sec('u' + u.id, `<i class="fa-solid fa-sitemap"></i> ${e(u.name)}`, [
        box(u, `<b>Ban lãnh đạo đơn vị</b> <small class="muted-s">— người thuộc thẳng đơn vị, không thuộc phòng con</small>`),
        ...pool.filter(d => d.parent_id === u.id).map(d => box(d))])).join('');
      return sec('room', '<i class="fa-solid fa-building"></i> Các phòng thuộc Tổ chức', top.filter(d => d.kind === 'phong').map(d => box(d))) + unitSecs
        || '<p class="muted-s">Tổ chức này chưa có phòng / đơn vị nào.</p>';
    };
    const orgPick = isRoot() && nodes.length > 1 && !(x && x.org_id != null) ? `<label class="wide">Chọn phòng của tổ chức nào *<select name="scope_org">${nodes.map(n => `<option value="${n.id}"${n.id === orgId ? ' selected' : ''}>${e(n.name)}</option>`).join('')}</select>
        <small class="muted-s">Mỗi tổ chức tự có văn phòng và đơn vị sự nghiệp; chọn từng tổ chức, chỉ hiện phòng của tổ chức đó (không liệt kê hết phòng của mọi tổ chức).</small></label>` : '';
    openDialog(`<form class="pos-form"><h3>${scopeOnly ? 'Chọn phòng của tổ chức mình dùng chức vụ ' + e(x.name) : x ? 'Sửa chức vụ ' + e(x.name) : 'Thêm chức vụ'}</h3><div class="form-grid">
      <label class="wide"${scopeOnly ? ' hidden' : ''}>Tên chức vụ *<input name="name" value="${e(x ? x.name : '')}" maxlength="100" required placeholder="VD: Kế toán"></label>
      ${scopeOnly ? '<p class="hint wide"><i class="fa-solid fa-circle-info"></i> Chức vụ dùng chung của mọi tổ chức. Bạn chỉ chọn <b>phòng nào của tổ chức mình</b> có chức vụ này (VD Kế toán thuộc Văn phòng và Trung tâm); tên và các tổ chức khác không đổi.</p>' : ''}
      <div class="wide pos-scope"><div class="scope-label">Phạm vi sử dụng</div>
        <label class="def-chk"${isRoot() ? '' : ' hidden'}><input type="radio" name="scope" value="all"${some ? '' : ' checked'}>
          <span><b>Dùng chung mọi tổ chức, mọi nơi</b><small>Cấp tổ chức và mọi phòng, đơn vị của mọi tổ chức đều chọn được (VD: Nhân viên). Chọn mục này sẽ bỏ các phòng đã gắn ở MỌI tổ chức.</small></span></label>
        <label class="def-chk"${scopeOnly ? ' hidden' : ''}><input type="radio" name="scope" value="some"${some ? ' checked' : ''}>
          <span><b>Chỉ ở một số phòng</b><small>${isRoot() ? 'Chức vụ dùng chung của mọi tổ chức (VD Kế toán, Văn thư): mỗi tổ chức chọn phòng của mình.' : 'Chỉ tài khoản thuộc nơi được chọn mới chọn được chức vụ này.'}</small></span></label>
        <div class="scope-box"${some ? '' : ' hidden'}>
          ${orgPick}
          <div class="scope-quick"><a href="#" data-allrooms>Chọn mọi phòng</a> <small class="muted-s">(phòng của Tổ chức và của các đơn vị — VD cho Trưởng phòng)</small> · <a href="#" data-clear>Bỏ chọn tất cả</a></div>
          <div class="scope-sec"${isRoot() ? '' : ' hidden'}><h4><i class="fa-solid fa-landmark"></i> Lãnh đạo tổ chức</h4><div class="scope-list one"><label class="chk"><input type="checkbox" name="at_so" value="1"${x && x.at_so ? ' checked' : ''}>
            <span>Cấp tổ chức <small class="muted-s">— người không thuộc phòng nào (Giám đốc, Phó Giám đốc), áp dụng cho mọi tổ chức</small></span></label></div></div>
          <div class="scope-dyn">${scopeHtml()}</div>
          <div class="scope-sum muted-s"></div>
        </div></div></div>
      ${x && x.users ? `<p class="hint"><i class="fa-solid fa-circle-info"></i> ${x.users} tài khoản đang giữ chức vụ này${scopeOnly ? '' : '; đổi tên thì các tài khoản đó đổi theo'}. Bỏ chọn một nơi không làm thay đổi chức vụ của tài khoản đã có.</p>` : ''}
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">${x ? 'Lưu' : 'Thêm'}</button></div></form>`, async (v, f) => {
      const ids = [...f.querySelectorAll('[name="dep"]:checked')].map(c => +c.value), atSo = f.querySelector('[name="at_so"]').checked, allMode = isRoot() && v.scope === 'all';
      if (!scopeOnly && v.scope === 'some' && !ids.length && !atSo) throw new Error('Hãy chọn ít nhất một nơi, hoặc chọn "Dùng chung mọi tổ chức".');
      const body = scopeOnly ? { department_ids: ids }
        : allMode ? { name: v.name, at_so: 0, department_ids: [], scope_org: 0 }
        : { name: v.name, at_so: atSo ? 1 : 0, department_ids: ids, ...(isRoot() && shared ? { scope_org: orgId } : {}) };
      await api.req(x ? 'PATCH' : 'POST', '/api/admin/positions' + (x ? '/' + x.id : ''), body);
      dlg.close(); await loadUsers(); Utils.toast(x ? 'Đã lưu chức vụ' : 'Đã thêm chức vụ');
    });
    const f = dlg.querySelector('form'), scopeBox = f.querySelector('.scope-box'), sum = f.querySelector('.scope-sum'), dyn = f.querySelector('.scope-dyn');
    const refresh = () => {
      scopeBox.hidden = scopeOnly ? false : f.querySelector('[name="scope"]:checked').value !== 'some';
      const n = f.querySelectorAll('.scope-box input:checked').length;
      sum.textContent = n ? `Đã chọn ${n} nơi` : 'Chưa chọn nơi nào';
    };
    f.addEventListener('change', ev => {
      if (ev.target.name === 'scope_org') { orgId = +ev.target.value; dyn.innerHTML = scopeHtml(); }   // đổi tổ chức → danh sách phòng của tổ chức đó (đang tick của tổ chức cũ không áp sang tổ chức mới)
      refresh();
    });
    refresh();
    f.addEventListener('click', ev => {
      const a = ev.target.closest('a[data-allrooms], a[data-clear], a[data-on], a[data-off]'); if (!a) return; ev.preventDefault();
      if (a.hasAttribute('data-allrooms')) f.querySelectorAll('[data-phong]').forEach(c => { c.checked = true; });
      else if (a.hasAttribute('data-clear')) f.querySelectorAll('.scope-box input[type=checkbox]').forEach(c => { c.checked = false; });
      else { const k = a.dataset.on || a.dataset.off; f.querySelectorAll(`[data-sec="${k}"] input`).forEach(c => { c.checked = !!a.dataset.on; }); }
      refresh();
    });
  };
  $('oAdd').addEventListener('click', () => posForm(null));
  $('oTable').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-oact]'); if (!b || b.disabled) return;
    const x = S.positions.find(r => r.id === +b.closest('tr').dataset.id), act = b.dataset.oact;
    if (act === 'edit') return posForm(x);
    try {
      if (act === 'up' || act === 'down') await api.req('PATCH', '/api/admin/positions/' + x.id, { move: act });
      else { if (!await Dlg.confirm(`Xóa chức vụ "${x.name}"?`)) return; await api.req('DELETE', '/api/admin/positions/' + x.id); }
      await loadUsers();
    } catch (err) { fail(err); }
  });

  // ===== admin_key =====
  function renderKeys() {
    $('kTable').querySelector('tbody').innerHTML = S.users.filter(u => !isAdminRole(u.role) && u.manageable).map(u => `<tr data-id="${u.id}"${u.active ? '' : ' style="opacity:.55"'}>
      <td>${userCell(u)}</td><td>${roleBadge(u.role)}</td>
      <td>${u.hasKey ? '<span class="badge s-ok"><i class="fa-solid fa-check"></i> Chưa dùng</span>'
        : u.keyUsedAt ? '<span class="badge s-info">Đã dùng</span>' : '<span class="badge s-warn">Chưa cấp</span>'}</td>
      <td>${u.keyAt ? Fmt.time(u.keyAt) : '—'}</td><td>${e(u.keyBy) || '—'}</td><td>${u.keyUsedAt ? Fmt.time(u.keyUsedAt) : '—'}</td>
      <td><div class="row-actions">
        <button type="button" class="btn small" data-key="issue"><i class="fa-solid fa-key"></i> ${u.hasKey ? 'Cấp lại' : 'Cấp key'}</button>
        ${u.hasKey ? '<button type="button" class="btn ghost small" data-key="revoke">Thu hồi</button>' : ''}</div></td></tr>`).join('')
      || '<tr><td colspan="7" class="empty">Chưa có tài khoản</td></tr>';
  }
  $('kTable').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-key]'); if (!b) return;
    const u = S.users.find(x => x.id === +b.closest('tr').dataset.id), url = `/api/admin/users/${u.id}/key`;
    try {
      if (b.dataset.key === 'revoke') {
        if (!await Dlg.confirm(`Thu hồi admin_key của "${u.username}"? Tài khoản này sẽ không xem được mật khẩu thiết bị nữa.`)) return;
        await api.req('DELETE', url); await loadUsers(); return Utils.toast('Đã thu hồi admin_key của ' + u.username);
      }
      if (u.hasKey && !await Dlg.confirm(`Cấp lại admin_key cho "${u.username}"? Key cũ mất hiệu lực ngay.`)) return;
      const r = await api.req('POST', url);
      await loadUsers();
      if (u.id === meId()) KeyGate.sync(0); // key của chính mình đổi → phiên này khóa lại
      showSecret('admin_key mới', `admin_key <b>dùng một lần</b> của <b>${e(u.username)}</b> (${e(u.fullName)}):`, r.key,
        'Key chỉ mở khóa được <b>một lần</b>, dùng xong là hết hiệu lực. Key chỉ hiện ở đây một lần — máy chủ chỉ lưu bản băm.');
    } catch (err) { fail(err); }
  });

  // ===== Token VGCA (Lần 76): token được đăng nhập toàn quyền của các quản trị viên =====
  async function loadTokens() {
    const r = await api.req('GET', '/api/admin/tokens'); S.tok = r; $('cTok').textContent = r.tokens.length;
    const sel = $('tokUser'), keep = sel.value || String(meId());
    sel.innerHTML = r.admins.map(u => `<option value="${u.id}">Thêm cho: ${e(u.fullName)} (${e(u.username)})</option>`).join(''); sel.value = keep;
    renderTokens(); Utils.showError('');
  }
  function renderTokens() {
    const now = Date.now(), day = t => new Date(t).toLocaleDateString('vi-VN'), cn = s => (String(s).split(', ').find(x => x.startsWith('CN=')) || s).replace(/^CN=/, '');
    const org = s => String(s).split(', ').filter(x => /^(OU|O)=/.test(x)).map(x => x.slice(x.indexOf('=') + 1)).join(' – ');
    const liveBy = new Map(); S.tok.tokens.forEach(t => { if (t.valid_to > now && !t.revoked_at) liveBy.set(t.user_id, (liveBy.get(t.user_id) || 0) + 1); });
    // Danh sách thu hồi (CRL) — máy chủ tự kiểm mỗi vài giờ (Server/tokenwatch.js)
    $('tokCrl').innerHTML = S.tok.crl.length ? S.tok.crl.map(c => `<i class="fa-solid fa-shield-halved"></i> Danh sách thu hồi <code>${e(c.url.replace(/^https?:\/\//, ''))}</code>: `
      + (c.lastOk ? `bản ${Fmt.time(c.thisUpdate)} (${(c.count || 0).toLocaleString('vi-VN')} chứng thư bị thu hồi), tải lúc ${Fmt.time(c.lastOk)}` : 'chưa tải được')
      + (c.ok ? '' : ` — <b style="color:#c0392b">lần tải gần nhất lỗi: ${e(c.error || '')}</b>`)
      + (c.nextUpdate && c.nextUpdate < Date.now() ? ` — <b style="color:#c0392b">bản này đã hết hiệu lực từ ${new Date(c.nextUpdate).toLocaleDateString('vi-VN')}, CA chưa phát hành bản mới</b>` : '')).join('<br>') : '<i class="fa-solid fa-shield-halved"></i> Chưa kiểm danh sách thu hồi lần nào (máy chủ tự kiểm sau khi khởi động và mỗi vài giờ).';
    const VIA = { file: 'nhập file', sign: 'ký bằng token', cli: 'lệnh máy chủ' };
    $('tTable').querySelector('tbody').innerHTML = S.tok.tokens.map(t => {
      const left = t.valid_to - now, dead = left <= 0 || t.revoked_at;
      const st = (t.revoked_at ? `<span class="badge s-bad" title="Theo danh sách thu hồi (CRL) của Ban Cơ yếu">Bị thu hồi ${new Date(t.revoked_at).toLocaleDateString('vi-VN')}</span>`
        : left <= 0 ? '<span class="badge s-bad">Hết hạn</span>' : left < 30 * 864e5 ? `<span class="badge s-warn">Còn ${Math.ceil(left / 864e5)} ngày</span>` : '<span class="badge s-ok">Còn hạn</span>')
        + (t.crl_checked_at && !t.revoked_at ? `<div class="muted-s">CRL: không bị thu hồi (${Fmt.time(t.crl_checked_at)})</div>` : '');
      return `<tr data-id="${t.id}"${dead ? ' style="opacity:.6"' : ''}>
        <td>${e(t.username)}${liveBy.get(t.user_id) < 2 && left > 0 ? ' <span class="badge s-warn" title="Nên có ít nhất 2 token còn hạn">chỉ 1 token</span>' : ''}</td>
        <td><b>${e(cn(t.subject))}</b><div class="muted-s">${e(org(t.subject))}</div><div class="muted-s">Cấp bởi: ${e(cn(t.issuer))}</div></td>
        <td><code>${e(t.serial)}</code></td><td>${day(t.valid_from)} → <b>${day(t.valid_to)}</b></td>
        <td>${st}${t.id === S.tok.currentToken ? ' <span class="badge s-info">Phiên này</span>' : t.sessions ? ` <span class="badge s-info">${t.sessions} phiên</span>` : ''}</td>
        <td>${Fmt.time(t.added_at)}<div class="muted-s">${e(t.added_by || '')}${t.via ? ' • ' + (VIA[t.via] || e(t.via)) : ''}</div></td>
        <td>${t.last_used_at ? Fmt.time(t.last_used_at) : '—'}</td>
        <td><button type="button" class="btn ghost small danger-text" data-tok-del><i class="fa-solid fa-trash"></i> Gỡ</button></td></tr>`;
    }).join('') || '<tr><td colspan="8" class="empty">Chưa có token nào</td></tr>';
  }
  $('tTable').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-tok-del]'); if (!b) return;
    const t = S.tok.tokens.find(x => x.id === +b.closest('tr').dataset.id), now = Date.now();
    const lastLive = t.valid_to > now && !t.revoked_at && S.tok.tokens.filter(x => x.user_id === t.user_id && x.valid_to > now && !x.revoked_at).length === 1;
    const msg = `Gỡ token serial ${t.serial} của ${t.username}?` + (t.id === S.tok.currentToken ? ' Phiên này đang đăng nhập bằng token đó → sẽ bị đăng xuất.' : t.sessions ? ` ${t.sessions} phiên đang đăng nhập bằng token này sẽ bị đóng.` : '')
      + (lastLive ? ' ĐÂY LÀ TOKEN CÒN HẠN CUỐI CÙNG của tài khoản: gỡ xong chỉ đăng nhập được bằng mã OTP (quyền hạn chế).' : '');
    if (!await Dlg.confirm(msg)) return;
    try { await api.req('DELETE', '/api/admin/tokens/' + t.id); Utils.toast('Đã gỡ token ' + t.serial); await loadTokens(); } catch (err) { fail(err); }
  });
  $('tokCheck').addEventListener('click', async () => {
    const b = $('tokCheck'); b.disabled = true; b.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang tải danh sách thu hồi…';
    try {
      const r = await api.req('POST', '/api/admin/tokens/check', {}), c = r.crl || {};
      await loadTokens();
      if (c.revoked && c.revoked.length) Dlg.alert('CÓ TOKEN BỊ THU HỒI: ' + c.revoked.join(', ') + '. Token đó không đăng nhập được nữa.');
      else if (c.errors && c.errors.length) Dlg.alert('Chưa kiểm xong: ' + c.errors.join('; '));
      else Utils.toast(`Đã kiểm ${c.checked || 0} token: không token nào bị thu hồi`);
    } catch (err) { fail(err); } finally { b.disabled = false; b.innerHTML = '<i class="fa-solid fa-shield-halved"></i> Kiểm tra thu hồi'; }
  });
  $('tokImport').addEventListener('click', () => { $('tokFile').value = ''; $('tokFile').click(); });
  $('tokFile').addEventListener('change', async () => {
    const f = $('tokFile').files[0]; if (!f) return;
    if (f.size > 20000) return fail(new Error('File quá lớn — cần file chứng thư .crt / .cer (vài KB).'));
    const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; buf.forEach(x => { bin += String.fromCharCode(x); });
    try { await api.req('POST', '/api/admin/tokens', { user_id: +$('tokUser').value, cert: /-----BEGIN/.test(bin) ? bin : btoa(bin) }); Utils.toast('Đã thêm token từ file ' + f.name); await loadTokens(); }
    catch (err) { Dlg.alert(err.message); }
  });
  /** Thêm token đang cắm: ký mã thử thách (chứng minh có token thật); lệnh ký chưa chắc → thử lệnh còn lại nếu chữ ký không khớp */
  $('tokSign').addEventListener('click', async () => {
    const btn = $('tokSign'); btn.disabled = true;
    try {
      if (!await VGCA.available()) throw new Error('Không kết nối được phần mềm ký số VGCA SignService trên máy này. Mở phần mềm, cắm token rồi thử lại.');
      if (!await Dlg.confirm('Cắm token cần thêm vào máy, bấm Đồng ý rồi chọn chứng thư / nhập PIN trên hộp thoại của phần mềm ký số.')) return;
      const first = VGCA.pref();
      for (const cmd of [first, first === 'SignMsg' ? 'SignHash' : 'SignMsg']) {
        const { hash } = await api.req('POST', '/api/admin/tokens/challenge', {});
        const sig = await VGCA.sign(hash, cmd);
        try { await api.req('POST', '/api/admin/tokens/sign', { ...sig, user_id: +$('tokUser').value }); VGCA.remember(cmd); Utils.toast('Đã thêm token đang cắm'); return await loadTokens(); }
        catch (err) { if (cmd !== first || !/Chữ ký/.test(err.message)) throw err; }
      }
    } catch (err) { Dlg.alert(err.message); } finally { btn.disabled = false; }
  });

  // Phiên đăng nhập của mỗi người: tab Tài khoản (cột Phiên, nút "Đăng xuất mọi thiết bị"); phiên của chính mình: trang Cài đặt (Lần 84 bỏ tab Phiên đăng nhập)
  /** Nhãn hạng phiên quản trị viên (sessions.tier / audit_log.tier do server ghi): token = toàn quyền, otp = hạn chế */
  const tierOf = x => x.tier === 'token' || x.tier === 'otp' ? ' ' + Account.tierBadge(x.tier).outerHTML : '';
  // ===== Nhật ký đăng nhập =====
  async function loadLogins() { S.logins = await api.req('GET', '/api/admin/login-log?limit=500'); renderLogins(); Utils.showError(''); }
  function renderLogins() {
    const q = fold($('lSearch').value.trim()), ok = $('lOk').value;
    const list = S.logins.filter(l => (!q || fold(`${l.username} ${l.ip}`).includes(q)) && (!ok || String(l.ok) === ok));
    $('lTable').querySelector('tbody').innerHTML = list.map(l => `<tr><td>${Fmt.time(l.at)}</td><td>${e(String(l.username || '').replace(/^(key|2fa):/, ''))}</td><td>${e(l.ip)}</td>
      <td>${l.ok === 1 ? '<span class="badge s-ok">Thành công</span>' : l.ok === -1 ? '<span class="badge s-bad">Bị chặn</span>' : '<span class="badge s-warn">Thất bại</span>'}</td>
      <td>${e(LOGIN_REASONS[l.reason] || l.reason || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Không có bản ghi</td></tr>';
  }
  ['lSearch', 'lOk'].forEach(id => $(id).addEventListener('input', renderLogins));

  // ===== Phản ánh của người dùng (Lần 321 → 322; chỉ root): danh sách ẨN DANH, chỉ đọc — xử lý (tiếp nhận / từ chối / trả kết quả) trong tin nhắn BIT - Ticket =====
  const FB_KIND = { idea: 'Góp ý', bug: 'Báo lỗi', feature: 'Đề xuất chức năng' }, FB_ST = { new: ['Chờ tiếp nhận', 's-warn'], doing: ['Đang xử lý', 's-info'], done: ['Đã trả kết quả', 's-ok'], declined: ['Đã từ chối', 's-bad'] };
  async function loadFeedback() {
    const qs = new URLSearchParams(); if ($('fbStatus').value) qs.set('status', $('fbStatus').value); if ($('fbKind').value) qs.set('kind', $('fbKind').value);
    const r = await api.req('GET', '/api/feedback' + (qs.toString() ? '?' + qs : '')); S.feedback = r.items; $('cFb').textContent = r.count.new || '';
    $('fbTable').querySelector('tbody').innerHTML = r.items.map(f => { const [st, cl] = FB_ST[f.status] || [f.status, 's-info'];
      return `<tr><td>#${f.id}<br><small class="muted-s">${Fmt.time(f.sent_at)}</small></td>
      <td><span class="badge ${f.kind === 'bug' ? 's-bad' : f.kind === 'feature' ? 's-ok' : 's-warn'}">${e(FB_KIND[f.kind] || f.kind)}</span></td>
      <td style="white-space:pre-wrap;overflow-wrap:anywhere;min-width:220px">${e(f.body)}${f.images ? `<br><small class="muted-s"><i class="fa-solid fa-image"></i> ${f.images} ảnh</small>` : ''}</td><td>${e(f.page)}${f.ver ? `<br><small class="muted-s">v${e(f.ver)}</small>` : ''}</td>
      <td><span class="badge ${cl}">${st}</span></td>
      <td style="white-space:pre-wrap;overflow-wrap:anywhere">${f.status === 'declined' ? e(f.reason) : e(f.result)}${f.resultImages ? `<br><small class="muted-s"><i class="fa-solid fa-image"></i> ${f.resultImages} ảnh</small>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">Chưa có phản ánh</td></tr>';
    Utils.showError('');
  }
  ['fbStatus', 'fbKind'].forEach(id => $(id).addEventListener('change', () => loadFeedback().catch(fail)));

  // ===== Nhật ký hoạt động =====
  async function loadAudit() {
    S.audit = await api.req('GET', '/api/admin/audit?limit=1000');
    const sel = $('aAction'), cur = sel.value; sel.length = 1;
    [...new Set(S.audit.map(a => a.action))].forEach(a => sel.add(new Option(AUDIT_NAMES[a] || a, a))); sel.value = cur;
    renderAudit(); Utils.showError('');
  }
  function renderAudit() {
    const q = fold($('aSearch').value.trim()), act = $('aAction').value;
    const list = S.audit.filter(a => (!q || fold(`${a.username} ${a.detail}`).includes(q)) && (!act || a.action === act));
    $('aTable').querySelector('tbody').innerHTML = list.map(a => `<tr><td>${Fmt.time(a.at)}</td><td>${e(a.username || '—')}${tierOf(a)}</td>
      <td><span class="badge ${/fail|delete|revoke/.test(a.action) ? 's-bad' : /key|password/.test(a.action) ? 's-warn' : 's-info'}">${e(AUDIT_NAMES[a.action] || a.action)}</span></td>
      <td>${e(a.detail || '')}</td><td>${e(a.ip || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Chưa có hoạt động nào</td></tr>';
  }
  ['aSearch', 'aAction'].forEach(id => $(id).addEventListener('input', renderAudit));

  // ===== Hệ thống =====
  const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
  // ===== Sức khỏe hệ thống (Lần 203) =====
  const GB = n => n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : size(n);
  const ago = t => { if (!t) return 'chưa có'; const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `${m} phút trước` : m < 2880 ? `${Math.round(m / 60)} giờ trước` : `${Math.round(m / 1440)} ngày trước`; };
  async function loadHealth() {
    const box = $('sysHealth'); if (!box) return;
    try {
      const h = await api.req('GET', '/api/admin/health');
      const row = (st, icon, title, main, sub) => `<div class="hl ${st}"><i class="fa-solid ${icon}"></i><div><b>${title}</b><div>${main}</div>${sub ? `<small class="muted-s">${sub}</small>` : ''}</div><span class="hl-dot" title="${st === 'ok' ? 'Tốt' : st === 'warn' ? 'Cần chú ý' : 'Có vấn đề'}"></span></div>`;
      const d = h.backups.daily, dAge = d && d.at ? (h.now - d.at) / 3600000 : null;
      const pct = x => x ? Math.round(x.free / x.total * 100) : null, dk = h.disk, bk = h.backups.disk;
      const diskSt = x => !x ? 'warn' : x.free < 2 * 1073741824 || pct(x) < 5 ? 'bad' : pct(x) < 15 || x.free < 8 * 1073741824 ? 'warn' : 'ok';
      // Lần 392: Production đang chạy ở đâu (server / laptop dự phòng) — xem DESIGN-may-chu-du-phong.md
      const sbRow = x => {
        if (!x || x.where === 'unknown') return '';
        const t = v => v ? e(Fmt.time(v)) : '?';
        if (x.where === 'server') {
          const l = x.laptop, ls = !l ? 'không thấy trong Tailscale' : l.online ? 'online, sẵn sàng chạy thay' : 'mất liên lạc' + (l.lastSeen ? ' từ ' + t(l.lastSeen) : '');
          return row(l && l.online ? 'ok' : 'warn', 'fa-server', 'Production đang chạy trên', `<b>Server</b> (${e(x.machine)})`,
            `Laptop dự phòng: ${ls} • bản sao dữ liệu gần nhất: ${x.lastPull ? `${t(x.lastPull)} (${ago(x.lastPull)})` : 'chưa có'}`);
        }
        const s = x.server; let st, sub;
        if (x.mode === 'returning') { st = 'warn'; sub = 'Đang trả tên cho server (gián đoạn khoảng 1–2 phút)'; }
        else if (!s || !s.online) { st = 'bad'; sub = 'Server: chưa kết nối được' + (s && s.lastSeen ? ` (thấy lần cuối ${t(s.lastSeen)})` : ''); }
        else if (x.serverBackSince) { st = 'warn'; sub = `Server: đã online từ ${t(x.serverBackSince)}, sẽ tự lấy lại tên lúc ${t(x.returnAt)} nếu ổn định đủ ${x.returnWaitMin} phút`; }
        else { st = 'warn'; sub = 'Server: đã online, bắt đầu đếm giờ lấy lại tên ở lần kiểm tra kế tiếp (≤ 5 phút)'; }
        if (x.lastReturnError) sub += ` • lần trả tên trước hỏng: ${e(x.lastReturnError.replace(/^\S+ /, ''))}`;
        return row(st, 'fa-laptop', 'Production đang chạy trên', `<b>Laptop dự phòng</b> (${e(x.machine)}) từ ${t(x.promotedAt)}`, sub + (x.promotedFrom ? ` • dữ liệu từ bản ${e(x.promotedFrom)}` : ''));
      };
      const rows = [
        sbRow(h.standby),
        h.backups.dir ? row(dAge == null ? 'bad' : dAge < 30 ? 'ok' : dAge < 54 ? 'warn' : 'bad', 'fa-database', 'Sao lưu CSDL tự động', d ? `Bản gần nhất: ${e(Fmt.time(d.at))} (${ago(d.at)})` : 'Chưa có bản nào', `${d ? d.count : 0} bản hằng ngày (giữ 14) • bản trước mỗi lần deploy: ${h.backups.predeploy ? ago(h.backups.predeploy.at) : 'chưa có'} • thư mục sao lưu ${GB(h.backups.size)}`)
          : row('warn', 'fa-database', 'Sao lưu CSDL tự động', 'Không áp dụng cho máy chủ thử / chưa có thư mục Backups/DB-backups', ''),
        row(diskSt(dk), 'fa-hard-drive', 'Ổ đĩa chứa dữ liệu', dk ? `Còn trống ${GB(dk.free)} / ${GB(dk.total)} (${pct(dk)}%)` : 'Không đọc được', ''),
        bk ? row(diskSt(bk), 'fa-box-archive', 'Ổ đĩa chứa bản sao lưu', `Còn trống ${GB(bk.free)} / ${GB(bk.total)} (${pct(bk)}%)`, '') : '',
        row('ok', 'fa-table', 'Dung lượng CSDL', `Dữ liệu ${size(h.dbs.data)} • Tài khoản ${size(h.dbs.accounts)} • Chi tiêu ${size(h.dbs.finance)}`, `File đính kèm: ${h.attachments.count} file, ${size(h.attachments.size)}`),
        row(h.syncedAt ? ((Date.now() - Date.parse(h.syncedAt)) / 3600000 < 3 ? 'ok' : 'warn') : 'warn', 'fa-arrows-rotate', 'Đồng bộ Google Sheet', h.syncedAt ? `Lần gần nhất ${e(Fmt.time(Date.parse(h.syncedAt)))} (${ago(Date.parse(h.syncedAt))})` : 'Chưa đồng bộ lần nào', `Nhắc việc hằng ngày: ${h.digest.last ? ago(h.digest.last.at) : 'chưa gửi'} • nhắc bảo hành thiết bị: ${h.assetAlertDate || 'chưa chạy'}`),
        row(h.uptime < 600 ? 'warn' : 'ok', 'fa-server', 'Tiến trình máy chủ', `Đã chạy ${Math.floor(h.uptime / 86400)} ngày ${Math.floor(h.uptime % 86400 / 3600)} giờ ${Math.floor(h.uptime % 3600 / 60)} phút`, `Bộ nhớ ${size(h.rss)} • Node ${e(h.node)} • nhật ký ${size(h.logSize)}`)];
      const er = h.errors.length ? `<details class="hl-err"><summary><i class="fa-solid fa-triangle-exclamation"></i> ${h.errors.length} dòng lỗi / cảnh báo gần đây trong nhật ký</summary><pre>${e(h.errors.join('\n'))}</pre></details>`
        : '<div class="hl ok"><i class="fa-solid fa-circle-check"></i><div><b>Nhật ký máy chủ</b><div>Không có dòng lỗi nào gần đây</div></div><span class="hl-dot"></span></div>';
      box.innerHTML = rows.join('') + er;
    } catch (err) { box.innerHTML = `<div class="muted-s">${e(err.message)}</div>`; }
  }
  if ($('sysHealthBtn')) $('sysHealthBtn').addEventListener('click', loadHealth);
  // Lần 400: nút "Kiểm tra server" — khám máy server thật (xem Server/server-check.js); mất tới ~1 phút nên có dòng chờ
  // Lần 416: kết quả hiện trong HỘP THOẠI (không chen vào trang): thẻ ít thông tin xếp nhiều thẻ / hàng, thẻ nhiều thông tin chiếm cả hàng, mỗi ý một dòng con; có nút xuất report
  const SRV_ICO = { ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', bad: 'fa-circle-xmark', info: 'fa-circle-info' }, SRV_TXT = { ok: '✔', warn: '⚠', bad: '✖', info: '•' };
  const srvLines = i => i.lines && i.lines.length > 1 ? i.lines : String(i.text).length > 80 && /; /.test(i.text) ? String(i.text).split('; ') : [i.text];
  const srvLong = i => srvLines(i).length > 1 || String(i.text).length > 90;
  const srvReport = r => {
    const t = ts => new Date(ts).toLocaleString('vi-VN', { hour12: false });
    return `BÁO CÁO KIỂM TRA SERVER — ${r.summary}\nKiểm lúc ${t(r.checkedAt)} • chạy từ ${r.from === 'server' ? 'chính server' : 'laptop'}\n${'='.repeat(60)}\n\n`
      + r.items.map(i => { const ls = srvLines(i); return `${SRV_TXT[i.status]} ${i.label}` + (ls.length > 1 ? '\n' + ls.map(x => '    - ' + x).join('\n') : ': ' + i.text); }).join('\n\n') + '\n';
  };
  function srvDialog(r) {
    const d = document.createElement('dialog'); d.className = 'srv-dlg'; document.body.append(d);
    d.addEventListener('close', () => d.remove());
    const card = i => { const st = i.status === 'info' ? 'ok' : i.status, ls = srvLines(i), long = srvLong(i);
      return `<div class="hl srv-card ${st}${long ? ' long' : ''}"><i class="fa-solid ${SRV_ICO[i.status]}"></i><div><b>${e(i.label)}</b>${ls.length > 1 ? `<ul>${ls.map(x => `<li>${e(x)}</li>`).join('')}</ul>` : `<div>${e(ls[0])}</div>`}</div><span class="hl-dot"></span></div>`; };
    // thẻ có vấn đề lên trước; trong cùng mức giữ thứ tự khám
    const rank = { bad: 0, warn: 1, ok: 2, info: 2 }, items = r.items.map((x, k) => [x, k]).sort((p, q) => rank[p[0].status] - rank[q[0].status] || p[1] - q[1]).map(p => p[0]);
    const cnt = k => items.filter(i => (i.status === 'info' ? 'ok' : i.status) === k).length;
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <div class="srv-head ${r.verdict}"><i class="fa-solid ${r.verdict === 'ok' ? 'fa-heart-circle-check' : r.verdict === 'warn' ? 'fa-heart-circle-exclamation' : 'fa-heart-crack'}"></i>
        <div><h3>${e(r.summary)}</h3><div class="srv-sub">Kiểm lúc ${e(Fmt.time(r.checkedAt))} • chạy từ ${r.from === 'server' ? 'chính server' : 'laptop'} • <span class="srv-n bad">${cnt('bad')} lỗi</span> <span class="srv-n warn">${cnt('warn')} cần chú ý</span> <span class="srv-n ok">${cnt('ok')} tốt</span></div></div></div>
      <div class="srv-body">${items.map(card).join('')}</div>
      <div class="srv-acts"><button type="button" class="btn ghost" data-close>Đóng</button><button type="button" class="btn" id="srvRepBtn"><i class="fa-solid fa-file-arrow-down"></i> Xuất report</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => d.close()));
    d.querySelector('#srvRepBtn').addEventListener('click', () => {
      const n = new Date(), p2 = x => String(x).padStart(2, '0'), name = `bao-cao-server-${n.getFullYear()}${p2(n.getMonth() + 1)}${p2(n.getDate())}-${p2(n.getHours())}${p2(n.getMinutes())}.txt`;
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + srvReport(r).replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' })); a.download = name;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); Utils.toast('Đã xuất ' + name);
    });
    d.showModal();
  }
  async function checkServer() {
    const btn = $('sysSrvChkBtn'); if (!btn) return;
    const done = Utils.busy(btn, 'Đang khám server… (tới 1 phút)');
    try { srvDialog(await api.req('POST', '/api/admin/server-check', {})); }
    catch (err) { Dlg.alert(err.message, { title: 'Không kiểm tra được server' }); }
    done();
  }
  if ($('sysSrvChkBtn')) $('sysSrvChkBtn').addEventListener('click', checkServer);
  // Bản thử (dữ liệu giả, chạy trên laptop): nút chỉ hiện khi máy này có khóa vé (Data/test-bridge.key) — root bấm → mở tab mới, tự đăng nhập root bên đó
  if ($('sysTestBtn')) {
    api.req('GET', '/api/admin/test-ticket').then(r => { if (r && r.enabled) $('sysTestBtn').hidden = false; }).catch(() => { });
    $('sysTestBtn').addEventListener('click', async () => {
      const w = window.open('about:blank', '_blank'); const done = Utils.busy($('sysTestBtn'), 'Đang mở…');
      try { const r = await api.req('POST', '/api/admin/test-ticket', {}); if (w) w.location.href = r.url; else location.href = r.url; }
      catch (err) { if (w) w.close(); Dlg.alert(err.message, { title: 'Không mở được bản thử' }); }
      done();
    });
  }

  // Trang root (rootbit.bitdxstudio.com): root bấm → mở tab mới, tự đăng nhập bằng vé 60 giây. rootbit chưa có phiên sẽ chuyển về đây với #mo-root → tự mở luôn
  if ($('sysRootBtn')) {
    const openRoot = async (auto) => {
      const w = auto ? null : window.open('about:blank', '_blank'); const done = Utils.busy($('sysRootBtn'), 'Đang mở…');
      try { const r = await api.req('POST', '/api/admin/root-ticket', {}); if (w) w.location.href = r.url; else location.replace(r.url); }
      catch (err) { if (w) w.close(); Dlg.alert(err.message, { title: 'Không mở được trang root' }); }
      done();
    };
    api.req('GET', '/api/admin/root-ticket').then(r => { if (r && r.enabled) { $('sysRootBtn').hidden = false; if (location.hash === '#mo-root') openRoot(true); } }).catch(() => { });
    $('sysRootBtn').addEventListener('click', () => openRoot(false));
  }

  async function loadSystem() {
    loadHealth();
    const s = await api.req('GET', '/api/admin/system'), c = s.counts, cf = s.config;
    $('sysStats').innerHTML = [['Tài khoản hoạt động', `${c.activeUsers}/${c.users}`], ['Quản trị viên', c.admins], ['Đã cấp admin_key', c.withKey], ['Phiên đang mở', c.sessions],
      ['Chứng thư số', c.cts], ['Nhiệm vụ', c.tasks]].map(([l, v]) => `<div class="stat"><div class="l">${l}</div><div class="v">${e(v)}</div></div>`).join('');
    const up = s.uptime, upText = `${Math.floor(up / 86400)} ngày ${Math.floor(up % 86400 / 3600)} giờ ${Math.floor(up % 3600 / 60)} phút`;
    $('sysConfig').innerHTML = [['Địa chỉ', `${cf.host}:${cf.port}`], ['Thư mục dữ liệu', s.dataDir], ['Phiên đăng nhập', `tối đa ${cf.sessionMaxHours} giờ (đang thao tác thì gia hạn ${cf.sessionGraceMin} phút)`],
      ['Tự đăng xuất', `sau ${cf.sessionIdleMin} phút không thao tác`], ['Chặn dò mật khẩu', `sai ${cf.loginMaxFails} lần → khóa ${cf.loginLockMin} phút, mỗi lần sai thêm khóa gấp đôi`], ['Mật khẩu tạm', `hết hạn sau ${cf.tempPasswordHours} giờ`], ['Mở khóa admin_key', cf.keyUnlockMin + ' phút'],
      ['Đồng bộ sheet', `mỗi ${cf.syncMinutes} phút (mỗi tài khoản một trang tính mang họ tên mình)`], ['Node.js', s.node], ['Hệ điều hành', s.platform], ['Đã chạy', upText]]
      .map(([k, v]) => `<dt>${k}</dt><dd>${e(v)}</dd>`).join('');
    $('sysSync').textContent = 'Lần gần nhất: ' + (s.tasksSyncedAt ? Fmt.time(Date.parse(s.tasksSyncedAt)) : 'chưa đồng bộ');
    const w = s.sheetWrite; // ghi ngược lên Google Sheet qua Apps Script
    $('sysWriteBtn').hidden = !w.enabled;
    $('sysWrite').innerHTML = !w.enabled ? 'Đang tắt — điền SHEET_WRITE_URL và SHEET_WRITE_TOKEN trong Data/config.json (hướng dẫn trong Server/apps-script/Code.gs)'
      : [`Ghi xong gần nhất: ${w.lastOkAt ? e(Fmt.time(Date.parse(w.lastOkAt))) : 'chưa có'}`, w.pending ? `đang chờ ghi ${w.pending} nhiệm vụ` : 'không còn gì chờ ghi',
        w.failed ? `<span style="color:#c0392b">${w.failed} nhiệm vụ không khớp dòng trên sheet</span>` : '',
        w.lastError && w.pending ? `<br><span style="color:#c0392b">Lỗi lúc ${e(Fmt.time(Date.parse(w.lastError.split(' ')[0])))}: ${e(w.lastError.replace(/^\S+ /, ''))}</span>` : '',
        w.failedList.length ? '<br>' + w.failedList.slice(0, 8).map(x => `${e(x.owner)} • STT ${e(x.stt)}: ${e(x.last_error)}`).join('<br>') : '']
        .filter(Boolean).join(' • ');
    $('sysData').textContent = `Nhiệm vụ, chứng thư, danh mục • ${size(s.files.data)}`;
    $('sysAcc').textContent = `Tài khoản, phiên, nhật ký (mật khẩu chỉ lưu dạng băm) • ${size(s.files.accounts)}`;
    const g = s.digest, DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    $('sysDigest').textContent = `${g.time} các ngày ${g.days.map(x => DOW[x]).join(', ')}: việc quá hạn và còn ≤ ${g.soonDays} ngày, gửi người chủ trì + lãnh đạo phòng`
      + ` • Lần gần nhất: ${g.last ? Fmt.time(g.last.at) + ` (${g.last.users} người)` : 'chưa có'}`;
    $('sysFiles').textContent = `${s.attachments.count} file trong Data/attachments • ${size(s.attachments.size)} — giải nén vào thư mục Data/ là khôi phục; tên gốc từng file trong danh-sach.csv`;
    $('sysFields').textContent = `${c.fields} danh mục`; $('sysUnits').textContent = `${c.units} đơn vị`;
    Utils.showError('');
  }
  $('sysDigestBtn').addEventListener('click', async ev => {
    const b = ev.currentTarget;
    if (!await Dlg.confirm('Gửi bản nhắc việc (quá hạn, sắp đến hạn) cho mọi người ngay bây giờ? Hôm nay sẽ không tự gửi lần nữa.', { title: 'Nhắc việc', ok: 'Gửi' })) return;
    const done = Utils.busy(b, 'Đang gửi…');
    try { const r = await api.req('POST', '/api/admin/digest', {}); Utils.toast(`Đã gửi nhắc việc cho ${r.users} người`); loadSystem(); } catch (err) { Dlg.alert(err.message); }
    done();
  });
  $('sysWriteBtn').addEventListener('click', async ev => {
    const b = ev.currentTarget; // lấy trước khi await: sau đó currentTarget = null
    if (!await Dlg.confirm('Ghi Ưu tiên, Danh mục và Reject của mọi nhiệm vụ lên Google Sheet (cột D, E, I)? Chỉ ghi vào dòng khớp đúng STT và nội dung nhiệm vụ.', { title: 'Ghi toàn bộ lên sheet', ok: 'Ghi' })) return;
    const done = Utils.busy(b, 'Đang ghi…');
    try { const r = await api.req('POST', '/api/admin/sheet-write'); Utils.toast(`Đã đưa ${r.queued} nhiệm vụ vào hàng đợi ghi lên sheet`); await loadSystem(); } catch (err) { Utils.toast('Chưa ghi được: ' + err.message, 'err'); }
    done();
  });
  $('sysSyncBtn').addEventListener('click', async ev => {
    const done = Utils.busy(ev.currentTarget, 'Đang đồng bộ…');
    try { const r = await api.req('POST', '/api/admin/sync'); Utils.toast(`Đã đồng bộ ${r.tasks} nhiệm vụ từ Google Sheet`); await loadSystem(); } catch (err) { Utils.toast('Chưa đồng bộ được: ' + err.message, 'err'); }
    done();
  });

  window.addEventListener('account-ready', () => { if (S.users.length) { renderUsers(); renderKeys(); } }); // đánh dấu "bạn" khi đã biết tài khoản đang dùng
  const start = window.SET_BASE === 'admin' ? (location.hash.slice(1).split('/')[1] || '') : location.hash.slice(1);
  show(LOADERS[start] && !(['tokens', 'system', 'feedback'].includes(start) && document.body.classList.contains('is-admin') && !isRoot()) ? start : 'users');
};
