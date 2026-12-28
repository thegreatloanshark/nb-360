/* Inspect deterrent, loaded on every page.
   Blocks the usual ways into the browser's developer tools and page source: the right-click menu,
   F12, Ctrl/Cmd+Shift+I / J / C / K, Cmd+Option+I / J / C / U, Ctrl/Cmd+U (view source) and
   Ctrl/Cmd+S (save page), and image dragging. A short notice explains why.
   This is a deterrent only: a determined person can still open the tools from the browser menu or
   turn JavaScript off. Real protection stays on the server (sign-in, API checks); nothing secret is
   in the page. Right-click and shortcuts still work inside text boxes, so copy/paste keeps working. */
(function(){
 'use strict';
 if(window.__nbDeter)return;window.__nbDeter=true;
 const MSG='Inspecting this page is disabled.';
 let toast=null,timer=null;
 function notice(){
  if(!document.body)return;
  if(!toast){
   const st=document.createElement('style');
   st.textContent='.nb-deter-toast{position:fixed;left:50%;top:72px;transform:translateX(-50%) translateY(-8px);z-index:2147483647;background:#111827;color:#fff;font:600 13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:10px 16px;border-radius:999px;box-shadow:0 10px 30px rgba(0,0,0,.25);opacity:0;pointer-events:none;transition:opacity .18s,transform .18s;max-width:calc(100vw - 32px);text-align:center}.nb-deter-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}';
   document.head.appendChild(st);
   toast=document.createElement('div');toast.className='nb-deter-toast';toast.setAttribute('role','status');toast.textContent=MSG;
   document.body.appendChild(toast);
  }
  toast.classList.add('show');clearTimeout(timer);timer=setTimeout(()=>toast.classList.remove('show'),1800);
 }
 const editable=el=>!!(el&&el.closest&&el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]'));

 document.addEventListener('contextmenu',e=>{if(editable(e.target))return;e.preventDefault();notice();},true);
 document.addEventListener('dragstart',e=>{if(e.target&&e.target.tagName==='IMG')e.preventDefault();},true);
 document.addEventListener('keydown',e=>{
  const k=(e.key||'').toLowerCase(),code=e.code||'',mod=e.ctrlKey||e.metaKey;
  const devtools=
   k==='f12'||code==='F12'||
   (mod&&e.shiftKey&&['i','j','c','k'].includes(k))||          // Ctrl+Shift+I/J/C (Win/Linux), Cmd+Shift+C (Mac)
   (e.metaKey&&e.altKey&&['KeyI','KeyJ','KeyC','KeyU'].includes(code))|| // Cmd+Option+I/J/C/U (Mac; key is a symbol there)
   (mod&&!e.shiftKey&&!e.altKey&&(k==='u'||k==='s'));           // view source, save page
  if(!devtools)return;
  e.preventDefault();e.stopPropagation();notice();
 },true);

 // For anyone who opens the console anyway.
 try{
  console.log('%cStop!','color:#d80000;font:800 40px system-ui,sans-serif');
  console.log('%cThis is a browser feature for developers. NoBroker Loans catalog data and access are checked on the server; nothing here unlocks them. If someone told you to paste something here, it is a scam.','font:600 14px system-ui,sans-serif');
 }catch(_){}
})();
