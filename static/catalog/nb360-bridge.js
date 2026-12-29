/* Connects the payout catalog page to NB 360.
   The catalog runs inside NB 360 (Bank rules → Payout catalog) in a same-origin frame. It has no sign-in of its
   own: every request it makes for data carries the NB 360 session token of the person signed in to NB 360, and
   the Worker (worker/payoutCatalog) checks it. Downloads and the change log are for super admins only.
   Opened on its own (not inside NB 360), the page sends the visitor to NB 360's Bank rules instead. */
(function(){
'use strict';
var host=null;
try{if(window.parent!==window&&window.parent.location.origin===location.origin&&typeof window.parent.__nb360CatalogToken==='function')host=window.parent;}catch(_){}
if(!host){location.replace('/#banks');return;}
var token=function(){return host.__nb360CatalogToken();};
var DATA=/^\/catalog\/(api\/|finwizz-data\.json$|vehicle-data\.json$|vehicle-pdf-terms\.json$)/;
var nativeFetch=window.fetch.bind(window);
window.fetch=async function(input,init){
 var url=new URL(typeof input==='string'?input:input.url,location.href);
 if(url.origin!==location.origin||!DATA.test(url.pathname))return nativeFetch(input,init);
 init=Object.assign({},init||{});var h=new Headers(init.headers||(typeof input==='string'?undefined:input.headers));
 var t=await token();if(t)h.set('Authorization','Bearer '+t);init.headers=h;
 var res=await nativeFetch(typeof input==='string'?url.href:input,init);
 if(res.status===401&&host.__nb360CatalogSignedOut)host.__nb360CatalogSignedOut();
 return res;
};
// The catalog's old Clerk hooks, answered by NB 360's session: "signing in" just returns it.
var session={getToken:token};
window.CatalogClerk={signedIn:async function(){return{session:session,signOut:async function(){}};},onSignedIn:async function(){},token:token,signOut:async function(){},signOutAndReload:function(){}};
var me={name:'',superAdmin:false,canDownload:false};
window.NB360Catalog={me:me,get superAdmin(){return me.superAdmin;},get canDownload(){return me.canDownload;},ready:window.fetch('/catalog/api/me',{cache:'no-store'}).then(function(r){return r.ok?r.json():{};}).then(function(j){me.name=j.name||'';me.superAdmin=j.superAdmin===true;me.canDownload=j.canDownload===true;document.documentElement.classList.toggle('nb360-can-download',me.canDownload);document.documentElement.classList.toggle('nb360-super',me.superAdmin);}).catch(function(){})};

// ---------- Layout inside NB 360 ----------
// No logo bar, banner or fixed footer (nb360-embed.css). On wide screens the frame grows to the page's full height, so
// NB 360's page scrolls as one; while a pop-up is open the frame covers the window, so the pop-up shows where you are.
var frame=window.frameElement,root=document.documentElement,FLOW_MIN=900,modal=false,savedStyle='';
root.classList.add('nb360-embed');
function q(s){return document.querySelector(s);}
function flowOn(){return root.classList.contains('nb360-flow');}
function counts(){
 var tb=q('.catalog-toolbar');if(!tb||q('.nb360-counts'))return;
 var line=document.createElement('div');line.className='nb360-counts';var txt=document.createElement('span');line.appendChild(txt);
 var stats=[].slice.call(document.querySelectorAll('.hero-stat'));
 var render=function(){txt.textContent='';stats.forEach(function(s,i){var b=s.querySelector('b'),l=s.querySelector('span');if(!b||!l)return;
  if(i)txt.appendChild(document.createTextNode(' · '));var v=document.createElement('b');v.textContent=b.textContent.trim();txt.appendChild(v);
  txt.appendChild(document.createTextNode(' '+l.textContent.trim().toLowerCase()));});};
 render();stats.forEach(function(s){new MutationObserver(render).observe(s,{subtree:true,childList:true,characterData:true});});
 var log=q('#footer-changelog')||q('.site-footer .footer-link');if(log)line.appendChild(log);
 tb.parentNode.insertBefore(line,tb);
 // Code Catalog | Payouts goes into the filter row, before List / Grid.
 var nav=q('#top-nav'),row=q('.toolbar-row'),toggle=q('.toolbar-row .view-toggle');
 if(nav&&row)row.insertBefore(nav,toggle||null);
}
function contentHeight(){return Math.ceil(document.body.getBoundingClientRect().height);}
function placeFab(){
 var fab=q('.download-fab');if(!fab)return;
 if(!flowOn()||modal||!frame){fab.style.top='';return;}
 var r=frame.getBoundingClientRect(),bottom=Math.min(host.innerHeight,r.bottom)-r.top;
 fab.style.top=Math.max(8,Math.min(bottom-fab.offsetHeight-24,contentHeight()-fab.offsetHeight-8))+'px';
}
function size(){
 if(!frame||modal)return;
 root.classList.toggle('nb360-flow',host.innerWidth>=FLOW_MIN);
 frame.style.height=(flowOn()?Math.max(480,contentHeight()):Math.max(420,host.innerHeight-130))+'px';
 placeFab();
}
function setModal(on){
 if(on===modal||!frame)return;
 if(!flowOn()){modal=on;return;}
 var wrap=frame.parentElement,r=frame.getBoundingClientRect(),vw=host.document.documentElement.clientWidth;
 if(on){
  modal=true;savedStyle=frame.style.cssText;wrap.style.minHeight=r.height+'px';
  // Cover the window, keep the catalog exactly where it was: transparent page, padded to the frame's old place.
  root.classList.add('nb360-modal');
  root.style.paddingTop=Math.max(0,r.top)+'px';root.style.paddingLeft=r.left+'px';root.style.paddingRight=Math.max(0,vw-r.right)+'px';
  Object.assign(frame.style,{position:'fixed',top:'0px',left:'0px',width:vw+'px',height:host.innerHeight+'px',zIndex:'9999'});
  document.scrollingElement.scrollTop=Math.max(0,-r.top);
 }else{
  var inner=document.scrollingElement.scrollTop,shown=Math.max(0,parseFloat(root.style.paddingTop)||0);
  modal=false;root.classList.remove('nb360-modal');root.style.paddingTop=root.style.paddingLeft=root.style.paddingRight='';
  frame.style.cssText=savedStyle;
  document.scrollingElement.scrollTop=0;size();wrap.style.minHeight='';
  var now=frame.getBoundingClientRect();host.scrollBy(0,now.top+inner-shown);
 }
}
function watchModal(){setModal(!!q('.overlay.open, dialog[open]'));}
function start(){
 counts();size();
 if(window.ResizeObserver)new ResizeObserver(size).observe(document.body);
 new MutationObserver(watchModal).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class','open','aria-hidden']});
 var onScroll=function(){try{placeFab();}catch(_){}},onResize=function(){try{if(!modal)size();}catch(_){}};
 host.addEventListener('scroll',onScroll,{passive:true});host.addEventListener('resize',onResize);
 window.addEventListener('pagehide',function(){host.removeEventListener('scroll',onScroll);host.removeEventListener('resize',onResize);if(modal)setModal(false);});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
