/* Nền hạt & đường kết nối động của trang đăng nhập (cần thẻ <canvas id="bg">). */
/* ====== NỀN HẠT & ĐƯỜNG KẾT NỐI ====== */
/* Mật độ: dày ở bên trái, thưa dần về bên phải (giống ảnh nền gốc).
   Chỉnh nhanh ở bảng BG bên dưới. */
const BG={
  clusterNodes:90,   // số nút ở vùng dày (bên trái)
  sparseNodes:16,     // số chấm lẻ rải bên phải
  glowNodes:14,       // số nút sáng lấp lánh
  spread:0.3,        // độ rộng vùng dày (tỉ lệ chiều rộng màn hình)
  edgeBase:0.40,      // mép phải vùng dày ở đỉnh màn hình
  edgeSlope:0.27,     // mép nghiêng ra bên phải khi xuống dưới
  link:210,           // khoảng cách tối đa để nối 2 nút (px)
  drift:22,           // biên độ trôi của mỗi nút (px)
  speed:0.35          // tốc độ chuyển động
};
const cv=document.getElementById('bg'),ctx=cv.getContext('2d');
let W,H,dpr,nodes=[],mouse={x:-999,y:-999},t0=performance.now();
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
const gauss=()=>(Math.random()+Math.random()+Math.random()+Math.random()-2)/2;

function build(){
  W=innerWidth;H=innerHeight;dpr=Math.min(devicePixelRatio||1,2);
  cv.width=W*dpr;cv.height=H*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);
  const narrow=W<900, area=Math.min(1,W*H/(1920*1080))*0.6+0.4;
  const nC=Math.round(BG.clusterNodes*area), spread=narrow?0.8:BG.spread;
  nodes=[];
  for(let i=0;i<nC;i++){
    let x,y,n=0;
    do{x=Math.abs(gauss())*W*spread*2;y=Math.random()*H;n++}
    while(!narrow&&x>W*(BG.edgeBase+BG.edgeSlope*y/H)&&n<20);
    nodes.push(mk(x,y,i<BG.glowNodes?'glow':'dot'));
  }
  for(let i=0;i<BG.sparseNodes;i++)
    nodes.push(mk(W*(.35+Math.random()*.65),Math.random()*H,'far'));
}
function mk(x,y,type){
  return{hx:x,hy:y,x,y,dx:0,dy:0,type,
    ph:Math.random()*6.28,ph2:Math.random()*6.28,
    sp:(.5+Math.random())*BG.speed,
    amp:BG.drift*(type==='far'?1.6:.5+Math.random()*.8),
    r:type==='glow'?2.6+Math.random()*1.6:type==='far'?1.2:1.3+Math.random()*.9};
}

function frame(now){
  const t=reduce?0:(now-t0)/1000, L=BG.link;
  ctx.clearRect(0,0,W,H);
  for(const n of nodes){
    let tx=0,ty=0;
    const mx=n.x-mouse.x,my=n.y-mouse.y,md=Math.hypot(mx,my);
    if(md<170&&md>0){const k=(1-md/170)*34;tx=mx/md*k;ty=my/md*k}
    n.dx+=(tx-n.dx)*.08;n.dy+=(ty-n.dy)*.08;
    n.x=n.hx+Math.cos(t*n.sp+n.ph)*n.amp+n.dx;
    n.y=n.hy+Math.sin(t*n.sp*.8+n.ph2)*n.amp+n.dy;
  }
  ctx.lineWidth=1;
  for(let i=0;i<nodes.length;i++){
    const a=nodes[i];
    for(let j=i+1;j<nodes.length;j++){
      const b=nodes[j],dx=a.x-b.x,dy=a.y-b.y,d2=dx*dx+dy*dy;
      if(d2<L*L){
        const al=(1-Math.sqrt(d2)/L)*.55;
        ctx.strokeStyle='rgba(96,175,255,'+al.toFixed(3)+')';
        ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
      }
    }
  }
  for(const n of nodes){
    if(n.type==='glow'){
      const p=1+.3*Math.sin(t*2+n.ph),R=n.r*p*7;
      const g=ctx.createRadialGradient(n.x,n.y,0,n.x,n.y,R);
      g.addColorStop(0,'rgba(190,235,255,.95)');g.addColorStop(.25,'rgba(70,200,255,.45)');g.addColorStop(1,'rgba(40,140,255,0)');
      ctx.fillStyle=g;ctx.beginPath();ctx.arc(n.x,n.y,R,0,6.283);ctx.fill();
      ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(n.x,n.y,n.r*.7,0,6.283);ctx.fill();
    }else{
      ctx.fillStyle=n.type==='far'?'rgba(80,190,255,.7)':'rgba(130,215,255,.9)';
      ctx.beginPath();ctx.arc(n.x,n.y,n.r,0,6.283);ctx.fill();
    }
  }
  if(!reduce)requestAnimationFrame(frame);
}
addEventListener('mousemove',e=>{mouse.x=e.clientX;mouse.y=e.clientY});
addEventListener('mouseleave',()=>{mouse.x=mouse.y=-999});
let rt;addEventListener('resize',()=>{clearTimeout(rt);rt=setTimeout(()=>{build();if(reduce)frame(0)},150)});
build();requestAnimationFrame(frame);
