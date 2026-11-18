// js/bit.js — linh vật BIT (Lần 168): 5 dáng (nghỉ ngơi, chào hỏi, suy nghĩ, làm việc, ăn mừng) vẽ bằng SVG, đổi dáng có hiệu ứng (CSS .bit trong layout.css).
// Dùng: const b = Bit.mount(phần-tử); b.react('nội dung thông báo') → dáng theo nội dung, 10 giây sau về nghỉ ngơi; b.destroy() khi bỏ phần tử.
// mount() tự chạy: nghỉ ngơi → (khoảng 0,1 giây) chào hỏi → 10 giây sau nghỉ ngơi. Bấm vào BIT = chào lại.
const Bit = (() => {
  const HOLD = 10000;
  const SH = '<ellipse cx="110" cy="225" rx="46" ry="8" fill="#141413" opacity=".07"/>';
  const EYES = (y = 122) => `<circle cx="92" cy="${y}" r="7" fill="#FAF9F5"/><circle cx="128" cy="${y}" r="7" fill="#FAF9F5"/>`;
  const SPARK = (y, o = '') => `<path d="M110 ${y} L116 ${y + 18} L134 ${y + 24} L116 ${y + 30} L110 ${y + 48} L104 ${y + 30} L86 ${y + 24} L104 ${y + 18} Z" fill="#D97757"${o}/>`;
  const OR = '#D97757', DK = '#BD5D3A';
  const POSE = {
    rest: `<svg viewBox="0 0 220 240" aria-hidden="true">${SH}<path d="M108 30 L112 42 L124 46 L112 50 L108 62 L104 50 L92 46 L104 42 Z" fill="${OR}" opacity=".5"/>
      <g transform="rotate(-8 110 150)"><rect x="52" y="96" width="116" height="100" rx="40" fill="${OR}"/>
      <path d="M70 150 L80 156 L70 162" stroke="#FAF9F5" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M150 150 L140 156 L150 162" stroke="#FAF9F5" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M96 176 Q110 182 124 176" stroke="#FAF9F5" stroke-width="6" stroke-linecap="round" fill="none"/></g>
      <text class="bit-z" x="150" y="86" font-size="26" fill="${OR}" font-weight="700">z</text><text class="bit-z bit-z2" x="168" y="64" font-size="20" fill="${OR}" font-weight="700" opacity=".7">z</text></svg>`,
    greet: `<svg viewBox="0 0 220 240" aria-hidden="true">${SH}${SPARK(24)}
      <path class="bit-arm" d="M70 160 Q40 150 26 108" stroke="${OR}" stroke-width="18" stroke-linecap="round" fill="none"/>
      <rect x="52" y="78" width="116" height="108" rx="40" fill="${OR}"/><rect x="68" y="150" width="30" height="40" rx="14" fill="${DK}"/><rect x="122" y="150" width="30" height="40" rx="14" fill="${DK}"/>
      ${EYES()}<path d="M94 142 Q110 154 126 142" stroke="#FAF9F5" stroke-width="6" stroke-linecap="round" fill="none"/></svg>`,
    think: `<svg viewBox="0 0 220 240" aria-hidden="true">${SH}
      <circle class="bit-dot d1" cx="158" cy="46" r="7" fill="${OR}" opacity=".35"/><circle class="bit-dot d2" cx="174" cy="32" r="10" fill="${OR}" opacity=".55"/><circle class="bit-dot d3" cx="196" cy="18" r="14" fill="${OR}"/>
      <path d="M112 30 L118 48 L136 54 L118 60 L112 78 L106 60 L88 54 L106 48 Z" fill="${OR}"/>
      <rect x="52" y="84" width="116" height="108" rx="40" fill="${OR}"/><path d="M66 150 Q50 168 58 190" stroke="${OR}" stroke-width="18" stroke-linecap="round" fill="none"/>
      ${EYES(128)}<path d="M98 150 Q110 146 122 150" stroke="#FAF9F5" stroke-width="6" stroke-linecap="round" fill="none"/></svg>`,
    work: `<svg viewBox="0 0 220 240" aria-hidden="true">${SH}${SPARK(20)}
      <rect x="52" y="74" width="116" height="108" rx="40" fill="${OR}"/><rect x="46" y="178" width="140" height="18" rx="9" fill="${DK}"/>
      <rect x="56" y="188" width="50" height="34" rx="8" fill="#141413"/><rect x="114" y="188" width="50" height="34" rx="8" fill="#141413"/>
      <path class="bit-armL" d="M74 150 Q58 170 60 190" stroke="${OR}" stroke-width="18" stroke-linecap="round" fill="none"/><path class="bit-armR" d="M146 150 Q162 170 160 190" stroke="${OR}" stroke-width="18" stroke-linecap="round" fill="none"/>
      ${EYES(118)}<rect x="98" y="136" width="24" height="6" rx="3" fill="#FAF9F5"/></svg>`,
    celebrate: `<svg viewBox="0 0 220 240" aria-hidden="true">${SH}
      <circle class="bit-c c1" cx="44" cy="40" r="6" fill="${OR}"/><circle class="bit-c c2" cx="178" cy="34" r="8" fill="${DK}"/><circle class="bit-c c3" cx="30" cy="80" r="5" fill="${DK}"/><circle class="bit-c c4" cx="190" cy="76" r="6" fill="${OR}"/>
      ${SPARK(18)}<rect x="52" y="72" width="116" height="108" rx="40" fill="${OR}"/>
      <path class="bit-armL" d="M70 110 Q40 70 24 56" stroke="${OR}" stroke-width="18" stroke-linecap="round" fill="none"/><path class="bit-armR" d="M150 110 Q180 70 196 56" stroke="${OR}" stroke-width="18" stroke-linecap="round" fill="none"/>
      ${EYES(116)}<path d="M92 136 Q110 150 128 136" stroke="#FAF9F5" stroke-width="6" stroke-linecap="round" fill="none"/></svg>`
  };

  /** Chọn dáng theo nội dung thông báo (từ khóa tiếng Việt; không khớp → chào hỏi) */
  const poseFor = text => {
    const t = String(text || '').toLowerCase();
    if (/(đã được duyệt|được duyệt|đã duyệt|chấp thuận|đã được cấp|được cấp|hoàn thành|thành công|đã nhận về)/.test(t)) return 'celebrate';
    if (/(từ chối|không được duyệt|bị khóa|quá hạn|trễ hạn|hết hạn|cảnh báo|thu hồi|chờ|cần duyệt|phê duyệt|yêu cầu|đề nghị|xem xét|sắp đến hạn|sắp hết)/.test(t)) return 'think';
    if (/(nhiệm vụ|giao việc|công việc|lịch họp|cuộc họp|gói thầu|nhắc việc|tới hạn)/.test(t)) return 'work';
    return 'greet';
  };

  function mount(host) {
    let timer = 0, first = 0;
    const show = pose => { host.dataset.pose = pose; host.innerHTML = POSE[pose]; };   // thay SVG → hiệu ứng vào (CSS) chạy lại
    const rest = () => { clearTimeout(timer); show('rest'); };
    const act = pose => { clearTimeout(timer); show(pose); timer = setTimeout(rest, HOLD); };
    show('rest');
    first = setTimeout(() => act('greet'), 120);
    host.addEventListener('click', () => act('greet'));
    return { act, rest, react: text => act(poseFor(text)), destroy: () => { clearTimeout(timer); clearTimeout(first); } };
  }
  /** Hình một dáng BIT (SVG) để dùng làm biểu tượng nhỏ, ví dụ nút Sáng/Tối trên điện thoại */
  const icon = pose => POSE[pose] || POSE.rest;
  /** Biểu tượng "Trạng thái tải" của BIT: vòng tròn kem, viền cam, sao bốn cánh cam (cùng hình với nút làm mới, app.js). Màu đặt ở css/theme-icon.css */
  const statusIcon = () => '<svg viewBox="0 0 56 56" aria-hidden="true"><circle cx="28" cy="28" r="26" fill="#F0EEE6" stroke="#D97757" stroke-width="2.5"/><path d="M28 14 L31 22 L39 25 L31 28 L28 36 L25 28 L17 25 L25 22 Z" fill="#D97757"/></svg>';
  return { mount, poseFor, icon, statusIcon };
})();
