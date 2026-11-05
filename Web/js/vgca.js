// js/vgca.js — gọi VGCA SignService (phần mềm ký số của Ban Cơ yếu) chạy trên CHÍNH máy người dùng: wss://127.0.0.1:8987/<Lệnh>, gửi một chuỗi, nhận một trả lời
// (đúng giao thức vgcaplugin.js của hãng — Lần 73 đọc ra, viết lại cho gọn, khỏi nhúng mã rối). Dùng ở trang đăng nhập, Thông tin tài khoản, trang thử token.
const VGCA = {
  /** Gọi một lệnh. ms: chờ tối đa (mặc định 2 phút — người dùng chọn chứng thư / nhập PIN) */
  call(cmd, payload, ms = 120000) {
    return new Promise((ok, no) => {
      let ws, done = false;
      const end = (fn, v) => { if (done) return; done = true; clearTimeout(t); try { ws.close(); } catch { /* đã đóng */ } fn(v); };
      const t = setTimeout(() => end(no, new Error('Hết thời gian chờ (chưa nhập PIN / phần mềm ký không phản hồi)')), ms);
      try { ws = new WebSocket('wss://127.0.0.1:8987/' + cmd); } catch (e) { return end(no, e); }
      ws.onopen = () => ws.send(payload);
      ws.onmessage = ev => end(ok, ev.data);
      ws.onerror = () => end(no, new Error('Không kết nối được phần mềm ký số VGCA SignService trên máy này'));
      ws.onclose = ev => end(no, new Error('Phần mềm ký số đóng kết nối (mã ' + ev.code + ')'));
    });
  },
  /** Máy này có VGCA SignService đang chạy không (dò năng lực thật, không đoán theo loại thiết bị) */
  async available(ms = 2500) {
    if (!('WebSocket' in window)) return false;
    try { const r = JSON.parse(await this.call('GetVersion', 'GetVersion', ms)); return r.Status === 0 || !!r.Version; } catch { return false; }
  },
  /** Lệnh ký đã dùng được lần trước (SignMsg / SignHash), nhớ theo máy */
  pref() { try { return localStorage.getItem('vgca:cmd') || 'SignMsg'; } catch { return 'SignMsg'; } },
  remember(cmd) { try { localStorage.setItem('vgca:cmd', cmd); } catch { /* bỏ qua */ } },
  /** Ký giá trị băm SHA-256 (base64) của mã thử thách. Trả { signature, cert } — lỗi / người dùng hủy → ném lỗi có lời nhắn */
  async sign(hash, cmd = this.pref()) {
    const raw = await this.call(cmd, JSON.stringify({ Encode: 'RSA', HashAlg: 'SHA256', HashValue: hash }));
    let r; try { r = JSON.parse(raw); } catch { throw new Error('Phần mềm ký trả về dữ liệu lạ'); }
    if (r.Status !== 0 || !r.Signature) throw new Error(r.Error || r.Message || r.ErrorMessage || `Chưa ký được (mã ${r.Status})`);
    return { signature: r.Signature, cert: r.CertBase64 || r.Certificate || '', cmd };
  }
};
