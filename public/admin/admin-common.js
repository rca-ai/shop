const ADMIN_LOCALES=[{code:"ko",label:"한국어"},{code:"en",label:"English"},{code:"th",label:"ไทย"},{code:"vi",label:"Tiếng Việt"},{code:"zh",label:"中文"}];
function getAdminLocale(){return localStorage.getItem("shop_admin_locale")||"ko";}
function mountAdminLocale(){const select=document.getElementById("adminLocale");if(!select)return;select.innerHTML=ADMIN_LOCALES.map(item=>`<option value="${item.code}">${item.label}</option>`).join("");select.value=getAdminLocale();select.addEventListener("change",()=>{localStorage.setItem("shop_admin_locale",select.value);window.dispatchEvent(new CustomEvent("adminlocalechange",{detail:select.value}));});}
async function requireAdmin(){const response=await fetch("/api/admin/me");if(!response.ok){location.href="/login.html?next=admin";return null;}const account=await response.json();if(account.must_change_password){location.href="/admin/change-password.html";return null;}return account;}
async function logoutAdmin(){await fetch("/api/admin/logout",{method:"POST"});location.href="/login.html?next=admin";}
function escapeAdminHtml(value){return String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));}
function parseAdminI18n(value){try{return typeof value==="string"?JSON.parse(value||"{}"):value||{};}catch{return {};}}
mountAdminLocale();
