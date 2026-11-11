// js/webauthn.js — gọi passkey (Face ID / vân tay / Windows Hello) của CHÍNH thiết bị qua chuẩn WebAuthn có sẵn của trình duyệt (navigator.credentials),
// không cần thư viện ngoài, không cần cài phần mềm như VGCA SignService. Dùng khi đăng nhập / đăng ký thiết bị mới ở trang Đăng nhập và Cài đặt (Lần 215).
const Passkey = {
  supported() { return !!(window.PublicKeyCredential && navigator.credentials); },
  /** Máy này có đầu đọc sinh trắc / PIN của thiết bị không (không có nghĩa là KHÔNG hỏi được — chỉ để chọn UI phù hợp) */
  async platformAvailable() {
    if (!this.supported()) return false;
    try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
  },
  b64u(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  unb64u(s) { return Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); },
  /** Đăng ký thiết bị. challenge/userId: base64url từ máy chủ. KHÔNG ép authenticatorAttachment: trên chính máy đang mở trang này thì trình duyệt tự hỏi
   *  Face ID / vân tay của máy đó; nếu đang ở máy tính (có token VGCA) mà muốn đăng ký cho ĐIỆN THOẠI, hệ điều hành cho chọn "Dùng thiết bị khác" → hiện mã QR,
   *  quét bằng điện thoại, xác thực sinh trắc ngay trên điện thoại — đây là cách thêm thiết bị cho máy KHÔNG đang mở trang Cài đặt lúc đó.
   *  Trả { credId, clientDataJSON, attestationObject } (base64url) để gửi lên máy chủ kiểm */
  async register(challenge, rpId, userId, userName, displayName, exclude = []) {
    let cred;
    try {
      cred = await navigator.credentials.create({ publicKey: {
        rp: { id: rpId, name: 'Quản lý công việc' },
        user: { id: this.unb64u(userId), name: userName, displayName: displayName || userName },
        challenge: this.unb64u(challenge),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], // ES256, RS256 — webauthn.js (máy chủ) chỉ hỗ trợ 2 thuật toán này
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        excludeCredentials: exclude.map(id => ({ type: 'public-key', id: this.unb64u(id) })),
        timeout: 180000,
      } });
    } catch (e) { throw new Error(this.friendly(e)); }
    const r = cred.response;
    return { credId: this.b64u(cred.rawId), clientDataJSON: this.b64u(r.clientDataJSON), attestationObject: this.b64u(r.attestationObject) };
  },
  /** Xác thực để đăng nhập. allow: danh sách cred id (base64url) được phép, từ máy chủ. Trả { credId, clientDataJSON, authenticatorData, signature } */
  async get(challenge, rpId, allow = []) {
    let cred;
    try {
      cred = await navigator.credentials.get({ publicKey: {
        rpId, challenge: this.unb64u(challenge), userVerification: 'required', timeout: 120000,
        allowCredentials: allow.map(id => ({ type: 'public-key', id: this.unb64u(id) })),
      } });
    } catch (e) { throw new Error(this.friendly(e)); }
    const r = cred.response;
    return { credId: this.b64u(cred.rawId), clientDataJSON: this.b64u(r.clientDataJSON), authenticatorData: this.b64u(r.authenticatorData), signature: this.b64u(r.signature) };
  },
  friendly(e) {
    if (e.name === 'NotAllowedError') return 'Đã hủy hoặc hết thời gian xác thực.';
    if (e.name === 'SecurityError') return 'Trang này chưa dùng được passkey (cần vào bằng đúng tên miền qua HTTPS).';
    if (e.name === 'InvalidStateError') return 'Thiết bị này đã được đăng ký trước đó.';
    return e.message || 'Không xác thực được bằng thiết bị này.';
  }
};
