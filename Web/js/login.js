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

$('forgot').onclick=e=>{e.preventDefault();show('Vui lòng liên hệ quản trị viên hệ thống để được cấp lại mật khẩu.','info')};

$('form').addEventListener('submit',async e=>{
  e.preventDefault();
  const u=$('user').value.trim(),p=$('pass').value,b=$('submit');
  if(!u||!p){show('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.');shake();return}
  show('');b.disabled=true;b.textContent='Đang đăng nhập…';
  try{
    const r=await api('/api/auth/login',{username:u,password:p,remember:$('remember').checked});
    if(!r.ok){
      show(r.d.error||'Không đăng nhập được (lỗi '+r.status+').');shake();
      $('pass').value='';$('pass').focus();b.disabled=false;b.textContent='Đăng nhập';return;
    }
    b.textContent='Đang chuyển trang…';
    location.replace(r.d.mustChange?'change-password.html?next=index.html':'index.html'); // đăng nhập xong luôn về Tổng quan
  }catch{
    show('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.');shake();b.disabled=false;b.textContent='Đăng nhập';
  }
});
