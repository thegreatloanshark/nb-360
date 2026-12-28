// NB360 directory sync. Use a private standalone V8 Apps Script project.
// No spreadsheet writes, no web app, no Clerk keys.
// Sends the NB360 tab to NB 360 on Cloudflare (D1). The only secret is the script property
// NB360_DIRECTORY_SECRET, which must match the Worker secret DIRECTORY_SECRET on Cloudflare.
// First time: run setupNB360DirectorySecret, put the logged value in Cloudflare, then installNB360DirectorySync.
const NB360_SITE = 'https://nb360.nbloans.workers.dev';
const NB360_SHEET_ID = '14rLzbAurNGG2gFCFT3ETCnlkUMNSL3NCjgsGic91nHE';
const NB360_OWNER = 'shivankur.ghosh@nobroker.in';

function nb360Build_(rows) {
  const clean = x => String(x || '').trim();
  const key = x => clean(x).toLowerCase().replace(/\s+/g, '_');
  const allowed = ['crm','banking_alliance','collections','payouts','branding','program_management','bfa','city_ops'];
  const people = new Map(), missing = [], invalid = [];
  const bad = (cell, why) => invalid.push(cell+' ('+why+')');
  // Team table: Name, Email ID, Role, Location (A:D). Leadership table: Name, Email ID, Role, Vertical (F:I).
  // The older layout without Location (A:C and E:H) still works, so the sync keeps running while the column is added.
  const hasLoc = rows.length && clean(rows[0][3]) === 'Location';
  const L = hasLoc ? 5 : 4, col = n => String.fromCharCode(65+n);
  const headers = hasLoc ? ['Name','Email ID','Role','Location','','Name','Email ID','Role','Vertical'] : ['Name','Email ID','Role','','Name','Email ID','Role','Vertical'];
  if (!rows.length || headers.some((h,i) => h && clean(rows[0][i]) !== h))
    throw Error('Unexpected NB360 header. Check A:D (Name, Email ID, Role, Location) and F:I (Name, Email ID, Role, Vertical).');
  rows.slice(1).forEach((row,i) => {
    for (const c of [0,L]) {
      const cell = col(c+1) + (i+2);
      const name = clean(row[c]), email = clean(row[c+1]).toLowerCase(), role = key(row[c+2]);
      if (!email) { if(name || role) missing.push(cell); continue; }
      if (!c && !role) { missing.push(col(c+2)+(i+2)); continue; } // no Role yet: skipped until it's filled in
      if (!name) { bad(cell, 'name is empty'); continue; }
      if (!/^[a-z0-9._+-]+@nobroker\.in$/.test(email)) { bad(cell, '"'+email+'" is not an @nobroker.in email'); continue; }
      const p = people.get(email) || {name,email,department:'',adminOf:[],superAdmin:false,locations:[]};
      if (!c) {
        if (p.department) { bad(cell, 'listed twice in the Team table'); continue; }
        if (!allowed.includes(role)) { bad(cell, 'department "'+clean(row[c+2])+'" must be one of '+allowed.join(', ')); continue; }
        p.department = role;
        // Location: one city, or several separated by commas (City Ops people often cover more than one).
        p.locations = hasLoc ? [...new Set(clean(row[3]).split(/[,;\/]/).map(clean).filter(Boolean))] : [];
      } else if (role === 'super_admin') {
        p.superAdmin = true; // Leadership table: Super Admin rows get every function (Vertical is ignored)
      } else if (role === 'admin') {
        const raw = clean(row[L+3]);
        const list = /^all$/i.test(raw) ? allowed.slice() : raw.split(',').map(key).filter(Boolean);
        const unknown = list.filter(x => !allowed.includes(x));
        if (!list.length) { bad(cell, 'Admin needs a Vertical in column '+col(L+3)+' (or All)'); continue; }
        if (unknown.length) { bad(cell, 'vertical "'+unknown.join(', ')+'" must be one of '+allowed.join(', ')+' or All'); continue; }
        p.adminOf = [...new Set(p.adminOf.concat(list))].sort();
      } else { bad(cell, 'role "'+clean(row[c+2])+'" must be Super Admin or Admin'); continue; }
      people.set(email,p);
    }
  });
  if (invalid.length) throw Error('Fix these NB360 tab entries: '+invalid.join('; ')+'. Snapshot cancelled.');
  const users = Array.from(people.values()).sort((a,b)=>a.email.localeCompare(b.email));
  if (!users.some(p=>p.superAdmin && p.email===NB360_OWNER)) throw Error('Missing Shivankur Super Admin row. Snapshot cancelled.');
  return {users,missing};
}

function nb360Read_() {
  const tab = SpreadsheetApp.openById(NB360_SHEET_ID).getSheetByName('NB360');
  if (!tab || tab.getLastRow()<2) throw Error('Missing or empty NB360 tab.');
  return nb360Build_(tab.getRange(1,1,tab.getLastRow(),Math.min(9,tab.getMaxColumns())).getDisplayValues());
}

function previewNB360Directory() {
  const data = nb360Read_();
  const report = {eligible:data.users.length,missingEmailCells:data.missing,
    admins:data.users.filter(p=>p.adminOf.length).length,skippedNoEmailOrRole:data.missing,superAdmins:data.users.filter(p=>p.superAdmin).map(p=>p.email),
    noLocation:data.users.filter(p=>p.department && !p.locations.length).map(p=>p.email)};
  console.log(JSON.stringify(report));
  return report;
}

function syncNB360Directory() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw Error('Directory sync already running.');
  try {
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('NB360_DIRECTORY_SECRET') || '';
    if (token.length<32) throw Error('Run setupNB360DirectorySecret first (NB360_DIRECTORY_SECRET is missing).');
    const capturedAt = Date.now();
    const data = nb360Read_();
    const response = UrlFetchApp.fetch(NB360_SITE+'/directory/sync',{
      method:'post', contentType:'application/json', followRedirects:false, muteHttpExceptions:true,
      headers:{Authorization:'Bearer '+token},
      payload:JSON.stringify({capturedAt,users:data.users})
    });
    const status = response.getResponseCode();
    const text = response.getContentText();
    if (status===503) throw Error('NB 360 has no DIRECTORY_SECRET yet. Add it on Cloudflare (Workers > nb360 > Settings > Variables and Secrets).');
    if (status===401) throw Error('Secret mismatch: NB360_DIRECTORY_SECRET here must equal DIRECTORY_SECRET on Cloudflare.');
    if (status===409) { console.log('Skipped: a newer snapshot already reached NB 360.'); return; }
    if (status!==200) throw Error('Directory sync failed. HTTP '+status+': '+text);
    const result = JSON.parse(text);
    if (result.ok!==true || result.count!==data.users.length) throw Error('Unconfirmed sync: '+text);
    console.log(JSON.stringify({synced:result.count,added:result.added,deactivated:result.deactivated,
      invited:result.invited,inviteNote:result.inviteNote,missingEmailCells:data.missing}));
  } finally { lock.releaseLock(); }
}

// Run once. Creates the shared secret, keeps it in this project's Script properties and logs it,
// so you can paste it into Cloudflare as the Worker secret DIRECTORY_SECRET. Never paste it in chat.
function setupNB360DirectorySecret() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('NB360_DIRECTORY_SECRET');
  if (!token || token.length<32) {
    token = (Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,'');
    props.setProperty('NB360_DIRECTORY_SECRET', token);
  }
  props.deleteProperty('NB360_CONVEX_SITE');
  console.log('Copy into Cloudflare as DIRECTORY_SECRET: '+token);
}

function installNB360DirectorySync() {
  syncNB360Directory();
  removeNB360DirectorySync();
  ScriptApp.newTrigger('syncNB360Directory').timeBased().everyMinutes(5).create();
}

function removeNB360DirectorySync() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction()==='syncNB360Directory')
    .forEach(t=>ScriptApp.deleteTrigger(t));
}
