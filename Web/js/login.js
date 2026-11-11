// Trang Đăng nhập (tách từ login.html để CSP chặn script viết thẳng trong HTML)
const $=id=>document.getElementById(id);
const api=(url,body)=>fetch(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Requested-With':'qlcv'},body:body?JSON.stringify(body):undefined})
  .then(async r=>({ok:r.ok,status:r.status,d:await r.json().catch(()=>({}))}));
const qs=new URLSearchParams(location.search);
// Chỉ cho quay về trang .html cùng máy chủ (chặn chuyển hướng ra ngoài)
function show(text,kind){const m=$('msg');m.textContent=text;m.className='msg'+(kind?' '+kind:'')}
function shake(){const c=$('form');c.classList.remove('shake');void c.offsetWidth;c.classList.add('shake')}
document.querySelectorAll('[data-eye]').forEach(b=>b.onclick=()=>{const p=$(b.dataset.eye);p.type=p.type==='password'?'text':'password'});

if(location.protocol==='file:')show('Trang này cần chạy qua máy chủ: mở cửa sổ lệnh trong thư mục server và chạy "node server.js".','info');
else if(qs.get('idle')||qs.get('timeout')||qs.get('expired'))show('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.','info');
else if(qs.get('out'))show('Bạn đã đăng xuất.','ok');

// Chân trang: năm, tác giả, phiên bản lấy từ js/config-web.js (CONFIG.AUTHOR, CONFIG.VERSION — chỉ sửa ở đó)
if(typeof CONFIG!=='undefined')$('foot').textContent=`© ${new Date().getFullYear()} Bản quyền thuộc về ${CONFIG.AUTHOR} • Phiên bản v${CONFIG.VERSION}`;

$('forgot').onclick=e=>{e.preventDefault();show('Vui lòng liên hệ quản trị viên hệ thống để được cấp lại mật khẩu.','info')};

// Quản trị viên: đúng mật khẩu → bước 2 (server giữ lượt đăng nhập dở trong cookie riêng vài phút):
//  - token VGCA (máy có phần mềm ký số — dò thật bằng kết nối wss://127.0.0.1:8987, không đoán theo thiết bị) → phiên TOÀN QUYỀN
//  - passkey (Face ID / vân tay / Windows Hello của CHÍNH thiết bị — Lần 215, dùng khi máy không cắm được token, ví dụ điện thoại) → cũng TOÀN QUYỀN
//  - mã Google Authenticator / mã dự phòng → phiên HẠN CHẾ. Luôn có đường chuyển qua lại (token / passkey hỏng vẫn vào được bằng mã)
let step=1,mode='otp',methods=[];
const btnText=()=>step===1?'Đăng nhập':mode==='token'?'Đăng nhập bằng token':mode==='passkey'?'Xác thực bằng thiết bị':'Xác nhận';
function setMode(m){
  mode=m;$('tokPane').hidden=m!=='token';$('pkPane').hidden=m!=='passkey';$('otpPane').hidden=m!=='otp';
  // mỗi mục chuyển "đường khác" chỉ hiện khi đang KHÔNG ở mục đó và tài khoản có mục đó
  $('toTok').hidden=!(m!=='token'&&methods.includes('token'));
  $('toPk').hidden=!(m!=='passkey'&&methods.includes('passkey')&&Passkey.supported());
  $('toOtp').hidden=!(m!=='otp'&&methods.includes('otp'));
  $('submit').textContent=btnText();$('submit').disabled=false;
  if(m==='otp'){$('otp').value='';$('otp').focus()}
  if(m==='passkey')$('pkState').textContent='';
}
async function toStep(n){
  step=n;$('step1').hidden=n!==1;$('step2').hidden=n!==2;$('step2Back').hidden=n!==2;
  $('submit').textContent=btnText();$('submit').disabled=false;
  if(n!==2){$('pass').value='';$('pass').focus();return}
  $('step2User').textContent=$('user').value.trim();
  if(methods.includes('token')){
    setMode('token');$('submit').disabled=true;$('tokState').textContent='Đang tìm phần mềm ký số trên máy…';
    const ok=await VGCA.available();
    if(step!==2)return;
    if(ok){$('tokState').textContent='';$('submit').disabled=false;return}
  }
  // máy không cắm được token (điện thoại…) → thiết bị có passkey đã đăng ký thì ưu tiên, không thì mã OTP (giữ nguyên như trước)
  if(methods.includes('passkey')&&Passkey.supported())return setMode('passkey');
  if(methods.includes('otp'))return setMode('otp');
  if(methods.includes('token')){$('tokState').textContent='Không thấy phần mềm ký số VGCA SignService trên máy này. Mở phần mềm, cắm token rồi bấm lại.';return setMode('token')}
}
$('toOtp').onclick=e=>{e.preventDefault();show('');setMode('otp')};
$('toTok').onclick=e=>{e.preventDefault();show('');setMode('token');$('tokState').textContent=''};
$('toPk').onclick=e=>{e.preventDefault();show('');setMode('passkey')};
$('back').onclick=e=>{e.preventDefault();api('/api/auth/2fa/cancel',{}).catch(()=>{});show('');toStep(1)};
const done=d=>{$('submit').textContent='Đang chuyển trang…';location.replace(d.mustChange?'change-password.html?next=index.html':'index.html')}; // đăng nhập xong luôn về Tổng quan
const fail=(msg,b)=>{show(msg);shake();b.disabled=false;b.textContent=btnText()};

/** Ký mã thử thách bằng token. Lệnh ký (SignMsg / SignHash) của phần mềm chưa chắc: chữ ký không khớp thì thử lệnh còn lại một lần, lệnh dùng được thì nhớ */
async function tokenLogin(b){
  b.disabled=true;
  const first=VGCA.pref();
  for(const cmd of [first,first==='SignMsg'?'SignHash':'SignMsg']){
    b.textContent='Đang chờ ký (nhập PIN)…';$('tokState').textContent='';
    const c=await api('/api/auth/2fa/token-challenge',{});
    if(!c.ok){fail(c.d.error||'Lỗi '+c.status,b);if(c.d.code==='PENDING_EXPIRED')toStep(1);return}
    let sig;try{sig=await VGCA.sign(c.d.hash,cmd)}catch(e){return fail(e.message,b)}
    b.textContent='Đang kiểm tra…';
    const r=await api('/api/auth/2fa/token',sig);
    if(r.ok){VGCA.remember(cmd);return done(r.d)}
    if(r.d.code==='PENDING_EXPIRED'){fail(r.d.error,b);return toStep(1)}
    if(cmd!==first||!/Chữ ký/.test(r.d.error||''))return fail(r.d.error||'Lỗi '+r.status,b);
  }
}

/** Xác thực bằng passkey (Face ID / vân tay / Windows Hello của chính máy) */
async function passkeyLogin(b){
  b.disabled=true;b.textContent='Đang xác thực…';$('pkState').textContent='';
  const c=await api('/api/auth/2fa/passkey-challenge',{});
  if(!c.ok){fail(c.d.error||'Lỗi '+c.status,b);if(c.d.code==='PENDING_EXPIRED')toStep(1);return}
  let asn;try{asn=await Passkey.get(c.d.challenge,c.d.rpId,c.d.allow)}catch(e){return fail(e.message,b)}
  b.textContent='Đang kiểm tra…';
  const r=await api('/api/auth/2fa/passkey',asn);
  if(r.ok)return done(r.d);
  if(r.d.code==='PENDING_EXPIRED'){fail(r.d.error,b);return toStep(1)}
  fail(r.d.error||'Lỗi '+r.status,b);
}

$('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const b=$('submit');
  if(step===2&&mode==='token'){try{await tokenLogin(b)}catch{fail('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.',b)}return}
  if(step===2&&mode==='passkey'){try{await passkeyLogin(b)}catch{fail('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.',b)}return}
  if(step===2){
    const code=$('otp').value.trim();
    if(!code){show('Vui lòng nhập mã xác thực.');shake();return}
    show('');b.disabled=true;b.textContent='Đang kiểm tra…';
    try{
      const r=await api('/api/auth/2fa/otp',{code});
      if(r.ok)return done(r.d);
      show(r.d.error||'Không xác thực được (lỗi '+r.status+').');shake();
      if(r.d.code==='PENDING_EXPIRED'){toStep(1);return}
      $('otp').value='';$('otp').focus();b.disabled=false;b.textContent=btnText();
    }catch{show('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.');shake();b.disabled=false;b.textContent=btnText()}
    return;
  }
  const u=$('user').value.trim(),p=$('pass').value;
  if(!u||!p){show('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.');shake();return}
  show('');b.disabled=true;b.textContent='Đang đăng nhập…';
  try{
    const r=await api('/api/auth/login',{username:u,password:p,remember:$('remember').checked});
    if(!r.ok){
      show(r.d.error||'Không đăng nhập được (lỗi '+r.status+').');shake();
      $('pass').value='';$('pass').focus();b.disabled=false;b.textContent=btnText();return;
    }
    if(r.d.twofa){show('');methods=r.d.methods||['otp'];toStep(2);return}
    done(r.d);
  }catch{
    show('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.');shake();b.disabled=false;b.textContent=btnText();
  }
});
