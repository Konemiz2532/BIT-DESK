// Trang Đổi mật khẩu (tách từ change-password.html để CSP chặn script viết thẳng trong HTML)
const $=id=>document.getElementById(id);
const api=(url,body)=>fetch(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Requested-With':'qlcv'},body:body?JSON.stringify(body):undefined})
  .then(async r=>({ok:r.ok,status:r.status,d:await r.json().catch(()=>({}))}));
const qs=new URLSearchParams(location.search);
// Chỉ cho quay về trang .html cùng máy chủ (chặn chuyển hướng ra ngoài)
const safeNext=v=>/^\/?[A-Za-z0-9_-]+\.html(#account)?$/.test(v||'')?String(v).replace(/^\//,''):'index.html';
function show(text,kind){const m=$('msg');m.textContent=text;m.className='msg'+(kind?' '+kind:'')}
function shake(){const c=$('form');c.classList.remove('shake');void c.offsetWidth;c.classList.add('shake')}
document.querySelectorAll('[data-eye]').forEach(b=>b.onclick=()=>{const p=$(b.dataset.eye);p.type=p.type==='password'?'text':'password'});

const next=safeNext(qs.get('next'));
$('back').href=next;
let forced=false;

api('/api/auth/me').then(r=>{
  if(r.status===401){location.replace('login.html?expired=1');return}
  const u=r.d.user||{};
  $('hello').textContent=(u.fullName||u.username||'')+(u.role?' • '+({root:'Quản trị hệ thống',admin:'Quản trị viên',specialist:'Nhân viên',dept_lead:'Lãnh đạo phòng / đơn vị',unit_lead:'Lãnh đạo tổ chức',sub_lead:'Lãnh đạo phòng sự nghiệp',lead:'Lãnh đạo',staff:'Nhân viên'}[u.role]||u.role):'');
  $('hello').hidden=false;
  if(u.mustChange){
    forced=true;$('back').hidden=true;
    $('sub').textContent='Vì lý do bảo mật, bạn cần đặt mật khẩu mới trước khi sử dụng hệ thống.';
    $('cur').placeholder='Nhập mật khẩu tạm được cấp';
  }
}).catch(()=>show('Không kết nối được máy chủ.'));

$('logout').onclick=async()=>{try{await api('/api/auth/logout',{})}catch{}location.replace('login.html?out=1')};

$('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const cur=$('cur').value,nw=$('nw').value,nw2=$('nw2').value,b=$('submit');
  const bad=!cur?'Vui lòng nhập mật khẩu hiện tại.'
    :nw.length<8?'Mật khẩu mới phải có ít nhất 8 ký tự.'
    :(!/\p{Lu}/u.test(nw)||!/\p{Ll}/u.test(nw)||!/\d/.test(nw)||!/[^\p{L}\p{N}\s]/u.test(nw))?'Mật khẩu mới phải có đủ chữ hoa, chữ thường, số và ký tự đặc biệt.' // các điều kiện khác (chuỗi liền nhau, từ dễ đoán…) do máy chủ kiểm
    :nw===cur?'Mật khẩu mới phải khác mật khẩu hiện tại.'
    :nw!==nw2?'Hai ô mật khẩu mới chưa trùng nhau.':'';
  if(bad){show(bad);shake();return}
  show('');b.disabled=true;b.textContent='Đang cập nhật…';
  try{
    const r=await api('/api/auth/password',{current:cur,next:nw});
    if(r.status===401){location.replace('login.html?expired=1');return}
    if(!r.ok){show(r.d.error||'Không đổi được mật khẩu (lỗi '+r.status+').');shake();b.disabled=false;b.textContent='Cập nhật mật khẩu';return}
    show('Đã đổi mật khẩu thành công. Đang chuyển trang…','ok');
    setTimeout(()=>location.replace(next),1100);
  }catch{
    show('Không kết nối được máy chủ. Vui lòng thử lại.');shake();b.disabled=false;b.textContent='Cập nhật mật khẩu';
  }
});
