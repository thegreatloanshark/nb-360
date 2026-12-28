// NB360 register sync (Hold register, Missing MIS, the Collections tracker and Branding requests). Add this file to the same Apps Script project as NB360_Directory.gs and NB360_Tickets.gs:
// it uses NB360_SITE and NB360_SHEET_ID from NB360_Directory.gs, the NB360_DIRECTORY_SECRET script property, and
// nb360Cell_ from NB360_Tickets.gs.
// Every 5 minutes it reads the Hold register and the Missing-MIS register from NB 360 and keeps one row per entry
// on the "Hold Register" and "Missing MIS" tabs (made if missing): new entries are added at the bottom, changed
// entries are updated in place. Branding requests go to "Tasks for CreateVE". NB 360 stays the record; edits made to these rows by hand are overwritten.
// First time: run previewNB360Registers, then installNB360RegisterSync.

const NB360_REGISTER_TABS = {
  holds: {
    name: 'Hold Register',
    key: 'holdId',
    columns: [
      ['Hold ID','holdId'], ['LAN','lan'], ['Bank','bank'], ['DSA code','dsaCode'], ['DSA name','dsaName'], ['Payout held','amount'],
      ['Reason','reason'], ['Reason note','reasonNote'], ['Evidence','evidence'], ['On hold since','heldSince'], ['Days on hold','ageDays'],
      ['Owner','owner'], ['Next action','nextAction'], ['Next action by','nextActionDue'], ['Status','status'], ['Release reference','releaseRef'],
      ['Recovered','recoveryAmount'], ['Cleared on','closedAt'], ['Ticket','ticket'], ['Added by','addedBy'], ['Added on','addedAt'], ['Last change','updatedAt'],
    ],
  },
  mis: {
    name: 'Missing MIS',
    key: 'misId',
    columns: [
      ['Entry ID','misId'], ['Bank','bank'], ['LAN','lan'], ['DSA code','dsaCode'], ['DSA name','dsaName'], ['Disbursed on','disbursedOn'],
      ['MIS first asked on','firstRequestedOn'], ['Days since asked','ageDays'], ['Bank SPOC','bankSpoc'], ['Last follow-up','lastFollowupAt'],
      ['Follow-ups','followups'], ['Payout waiting','payoutImpact'], ["What's held up",'impactNote'], ['Owner','owner'], ['Status','status'],
      ['Closed on','closedAt'], ['Ticket','ticket'], ['Added by','addedBy'], ['Added on','addedAt'], ['Last change','updatedAt'],
    ],
  },
  tracker: {
    name: 'Collections Tracker',
    key: 'rowId',
    columns: [
      ['Row ID','rowId'], ['Bank','bank'], ['Month','month'], ['Invoice number','invoiceNo'], ['Invoice date','invoiceDate'], ['Invoiced','invoiceAmount'],
      ['Received','receivedAmount'], ['Received on','receivedDate'], ['Bank reference','bankRef'], ['Still to come','outstanding'], ['Status','status'],
      ['Cases','cases'], ['LANs','lans'], ['Note','note'], ['Last changed by','updatedBy'], ['Last change','updatedAt'],
    ],
  },
  branding: {
    name: 'Tasks for CreateVE',
    key: 'rowId',
    columns: [
      ['Row ID','rowId'], ['Request','no'], ['Raised on','raisedAt'], ['Raised by','raisedBy'], ['From','from'], ['VH','vh'],
      ['Title','title'], ['Type','type'], ['For','audience'], ['CreateVE code','createveCode'], ['Stage','stage'], ['Deadline','deadline'],
      ['Delivered on','deliveredAt'], ['Rounds of changes','rounds'], ['Speed rating','speed'], ['Quality rating','quality'],
      ['Closed on','closedAt'], ['Last change','updatedAt'],
    ],
  },
};
// Times (ms) become date-times; YYYY-MM-DD fields become dates; amounts and counts stay numbers.
const NB360_REG_TIME_KEYS = ['closedAt','addedAt','updatedAt','lastFollowupAt','raisedAt','deadline','deliveredAt'];
const NB360_REG_DAY_KEYS = ['heldSince','nextActionDue','disbursedOn','firstRequestedOn','invoiceDate','receivedDate'];
const NB360_REG_NUMBER_KEYS = ['amount','ageDays','recoveryAmount','followups','payoutImpact','invoiceAmount','receivedAmount','outstanding','cases','rounds','speed','quality'];

function nb360FetchRegisters_() {
  const token = PropertiesService.getScriptProperties().getProperty('NB360_DIRECTORY_SECRET') || '';
  if (token.length<32) throw Error('Run setupNB360DirectorySecret first (NB360_DIRECTORY_SECRET is missing).');
  const response = UrlFetchApp.fetch(NB360_SITE+'/directory/registers',{
    method:'post', contentType:'application/json', followRedirects:false, muteHttpExceptions:true,
    headers:{Authorization:'Bearer '+token}, payload:'{}'
  });
  const status = response.getResponseCode(), text = response.getContentText();
  if (status===503) throw Error('NB 360 has no DIRECTORY_SECRET yet. Add it on Cloudflare.');
  if (status===401) throw Error('Secret mismatch: NB360_DIRECTORY_SECRET here must equal DIRECTORY_SECRET on Cloudflare.');
  if (status!==200) throw Error('Register fetch failed. HTTP '+status+': '+text);
  const result = JSON.parse(text);
  if (result.ok!==true || !Array.isArray(result.holds) || !Array.isArray(result.mis) ||
      result.holdCount!==result.holds.length || result.misCount!==result.mis.length ||
      !Array.isArray(result.tracker) || result.trackerCount!==result.tracker.length ||
      !Array.isArray(result.branding) || result.brandingCount!==result.branding.length)
    throw Error('Unconfirmed register fetch: '+text.slice(0,300));
  return result;
}

function nb360RegisterTab_(spec) {
  const book = SpreadsheetApp.openById(NB360_SHEET_ID);
  const tab = book.getSheetByName(spec.name) || book.insertSheet(spec.name);
  const headers = spec.columns.map(c => c[0]);
  const width = headers.length;
  if (tab.getLastRow()===0) {
    tab.getRange(1,1,1,width).setValues([headers]).setFontWeight('bold');
    tab.setFrozenRows(1);
  } else {
    const row1 = tab.getRange(1,1,1,width).getDisplayValues()[0];
    const bad = headers.findIndex((h,i) => String(row1[i]).trim()!==h);
    if (bad>=0) throw Error('Unexpected header in "'+spec.name+'" column '+(bad+1)+': expected "'+headers[bad]+
      '", found "'+row1[bad]+'". Nothing was written. Clear row 1 (or match it) and run again.');
  }
  return tab;
}

function nb360RegisterRow_(spec, r) {
  return spec.columns.map(([,k]) => {
    const v = r[k];
    if (v===null || v===undefined || v==='') return '';
    if (NB360_REG_TIME_KEYS.includes(k)) return new Date(v);
    if (NB360_REG_DAY_KEYS.includes(k)) { const [y,m,d] = String(v).split('-').map(Number); return new Date(y, m-1, d); }
    if (NB360_REG_NUMBER_KEYS.includes(k)) return v;
    const text = String(v);
    return /^[=+\-@]/.test(text) ? "'"+text : text; // typed text is never run as a formula
  });
}

function nb360RegisterFormats_(spec, tab, rows) {
  if (rows<1) return;
  spec.columns.forEach(([,k],i) => {
    const range = tab.getRange(2,i+1,rows,1);
    if (NB360_REG_TIME_KEYS.includes(k)) range.setNumberFormat('dd mmm yyyy, h:mm am/pm');
    else if (NB360_REG_DAY_KEYS.includes(k)) range.setNumberFormat('dd mmm yyyy');
    else if (NB360_REG_NUMBER_KEYS.includes(k)) range.setNumberFormat(['ageDays','followups','cases','rounds','speed','quality'].includes(k) ? '0' : '#,##0.00');
    else range.setNumberFormat('@');
  });
}

function nb360WriteRegister_(spec, rows) {
  const tab = nb360RegisterTab_(spec);
  const width = spec.columns.length;
  const last = tab.getLastRow();
  const existing = last>1 ? tab.getRange(2,1,last-1,width).getValues() : [];
  const rowOf = new Map();
  existing.forEach((r,i) => { if (r[0]) rowOf.set(String(r[0]), i); });
  const appends = [];
  let updated = 0;
  const newCount = rows.filter(r => !rowOf.has(r[spec.key])).length;
  nb360RegisterFormats_(spec, tab, Math.max(last-1,0)+newCount);
  rows.forEach(r => {
    const row = nb360RegisterRow_(spec, r);
    const i = rowOf.get(r[spec.key]);
    if (i===undefined) { appends.push(row); return; }
    const old = existing[i];
    if (row.some((v,c) => nb360Cell_(v)!==nb360Cell_(old[c]))) {
      tab.getRange(i+2,1,1,width).setValues([row]);
      updated++;
    }
  });
  if (appends.length) tab.getRange(Math.max(last,1)+1,1,appends.length,width).setValues(appends);
  return {added:appends.length, updated};
}

function previewNB360Registers() {
  const r = nb360FetchRegisters_();
  const report = {holds:r.holds.length, openHolds:r.holds.filter(h => h.status==='On hold' || h.status==='Release asked for').length,
    mis:r.mis.length, missing:r.mis.filter(m => m.status==='Missing').length,
    trackerRows:r.tracker.length, notFullyReceived:r.tracker.filter(t => t.status!=='Received').length,
    brandingRequests:r.branding.length};
  console.log(JSON.stringify(report));
  return report;
}

function syncNB360Registers() {
  const lock = LockService.getScriptLock();
  // The ticket sync shares this lock: if it's still running, try again on the next run instead of failing.
  if (!lock.tryLock(30000)) { console.log('Another sync is running; trying again next time.'); return; }
  try {
    const r = nb360FetchRegisters_();
    const report = {
      holds: nb360WriteRegister_(NB360_REGISTER_TABS.holds, r.holds),
      mis: nb360WriteRegister_(NB360_REGISTER_TABS.mis, r.mis),
      tracker: nb360WriteRegister_(NB360_REGISTER_TABS.tracker, r.tracker),
      branding: nb360WriteRegister_(NB360_REGISTER_TABS.branding, r.branding),
    };
    console.log(JSON.stringify(report));
  } finally { lock.releaseLock(); }
}

function installNB360RegisterSync() {
  syncNB360Registers();
  removeNB360RegisterSync();
  ScriptApp.newTrigger('syncNB360Registers').timeBased().everyMinutes(5).create();
}

function removeNB360RegisterSync() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction()==='syncNB360Registers')
    .forEach(t=>ScriptApp.deleteTrigger(t));
}
