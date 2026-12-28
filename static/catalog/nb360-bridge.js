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
var me={name:'',superAdmin:false};
window.NB360Catalog={me:me,get superAdmin(){return me.superAdmin;},ready:window.fetch('/catalog/api/me',{cache:'no-store'}).then(function(r){return r.ok?r.json():{};}).then(function(j){me.name=j.name||'';me.superAdmin=j.superAdmin===true;document.documentElement.classList.toggle('nb360-can-download',me.superAdmin);}).catch(function(){})};
})();
