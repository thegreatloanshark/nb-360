// NB360 payouts sync. Add this file to the same Apps Script project as NB360_Directory.gs: it uses NB360_SITE,
// NB360_SHEET_ID and the NB360_DIRECTORY_SECRET script property from there.
// Every 5 minutes it reads the "Payouts" tab of the NB360 sheet and sends it to NB 360, which drafts the finance
// emails (payout processed, payout on hold) for the Payouts team to check and send. Nothing is emailed from here.
// Columns, found by their header in row 1 (any order; other columns are ignored):
//   Month, DSA code, DSA name, DSA email, VH email, LAN, Bank, Amount, Status, Paid date, UTR, Hold reason
// Status is Processed, On hold or Pending. Processed needs a Paid date; On hold needs a Hold reason.
// One row per case: the same Month, DSA code and LAN twice is refused.
// The first sync only records what's there: emails are drafted for changes after it.
// First time: run previewNB360Payouts, then installNB360PayoutSync.

const NB360_PAYOUT_TAB = 'Payouts';
const NB360_PAYOUT_COLUMNS = [
  ['Month','month'], ['DSA code','dsaCode'], ['DSA name','dsaName'], ['DSA email','dsaEmail'], ['VH email','vhEmail'], ['LAN','lan'],
  ['Bank','bank'], ['Amount','amount'], ['Status','status'], ['Paid date','paidDate'], ['UTR','utr'], ['Hold reason','holdReason'],
];

function nb360PayoutDay_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v||'').trim();
}

function nb360PayoutMonth_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM');
  const text = String(v||'').trim();
  if (/^\d{4}-\d{1,2}$/.test(text)) { const [y,m] = text.split('-'); return y+'-'+('0'+m).slice(-2); }
  const parsed = new Date('1 '+text); // "Dec 2026", "December 2026"
  return isNaN(parsed) ? text : Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'yyyy-MM');
}

function nb360ReadPayouts_() {
  const tab = SpreadsheetApp.openById(NB360_SHEET_ID).getSheetByName(NB360_PAYOUT_TAB);
  if (!tab) throw Error('No "'+NB360_PAYOUT_TAB+'" tab in the NB360 sheet. Add it with these headers in row 1: '+NB360_PAYOUT_COLUMNS.map(c => c[0]).join(', '));
  const last = tab.getLastRow(), width = tab.getLastColumn();
  if (last<1) throw Error('The "'+NB360_PAYOUT_TAB+'" tab is empty: put the headers in row 1.');
  const values = tab.getRange(1,1,last,width).getValues();
  const head = values[0].map(h => String(h).trim().toLowerCase());
  const at = {};
  const missing = [];
  NB360_PAYOUT_COLUMNS.forEach(([h,k]) => { const i = head.indexOf(h.toLowerCase()); if (i<0) missing.push(h); else at[k] = i; });
  if (missing.length) throw Error('The "'+NB360_PAYOUT_TAB+'" tab has no column for: '+missing.join(', ')+'. Nothing was sent.');
  const rows = [];
  for (let r=1; r<values.length; r++) {
    const v = values[r];
    if (v.every(c => c==='' || c===null)) continue; // blank line
    const get = k => v[at[k]];
    const amount = get('amount');
    rows.push({
      row: r+1,
      month: nb360PayoutMonth_(get('month')),
      dsaCode: String(get('dsaCode')).trim(), dsaName: String(get('dsaName')).trim(),
      dsaEmail: String(get('dsaEmail')).trim(), vhEmail: String(get('vhEmail')).trim(),
      lan: String(get('lan')).trim(), bank: String(get('bank')).trim(),
      amount: typeof amount==='number' ? amount : Number(String(amount).replace(/[₹,\s]/g,'')),
      status: String(get('status')).trim(), paidDate: nb360PayoutDay_(get('paidDate')),
      utr: String(get('utr')).trim(), holdReason: String(get('holdReason')).trim(),
    });
  }
  return rows;
}

function nb360SendPayouts_(rows) {
  const token = PropertiesService.getScriptProperties().getProperty('NB360_DIRECTORY_SECRET') || '';
  if (token.length<32) throw Error('Run setupNB360DirectorySecret first (NB360_DIRECTORY_SECRET is missing).');
  const response = UrlFetchApp.fetch(NB360_SITE+'/directory/payouts',{
    method:'post', contentType:'application/json', followRedirects:false, muteHttpExceptions:true,
    headers:{Authorization:'Bearer '+token}, payload:JSON.stringify({capturedAt:Date.now(), rows})
  });
  const status = response.getResponseCode(), text = response.getContentText();
  if (status===503) throw Error('NB 360 has no DIRECTORY_SECRET yet. Add it on Cloudflare.');
  if (status===401) throw Error('Secret mismatch: NB360_DIRECTORY_SECRET here must equal DIRECTORY_SECRET on Cloudflare.');
  if (status===400) throw Error('NB 360 refused the Payouts tab: '+(JSON.parse(text).error||text)+' Nothing was changed.');
  if (status!==200) throw Error('Payouts sync failed. HTTP '+status+': '+text);
  const result = JSON.parse(text);
  if (result.ok!==true) throw Error('Unconfirmed payouts sync: '+text.slice(0,300));
  return result;
}

// Reads the tab and checks it without sending anything.
function previewNB360Payouts() {
  const rows = nb360ReadPayouts_();
  const count = s => rows.filter(r => r.status.toLowerCase().replace(/\s+/g,'')===s).length;
  const report = {rows:rows.length, processed:count('processed'), onHold:count('onhold'), pending:count('pending'),
    noDsaEmail:rows.filter(r => !r.dsaEmail).length, months:[...new Set(rows.map(r => r.month))].sort()};
  console.log(JSON.stringify(report));
  return report;
}

function syncNB360Payouts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { console.log('Another sync is running; trying again next time.'); return; }
  try {
    const rows = nb360ReadPayouts_().map(({row, ...r}) => r);
    console.log(JSON.stringify(nb360SendPayouts_(rows)));
  } finally { lock.releaseLock(); }
}

function installNB360PayoutSync() {
  syncNB360Payouts();
  removeNB360PayoutSync();
  ScriptApp.newTrigger('syncNB360Payouts').timeBased().everyMinutes(5).create();
}

function removeNB360PayoutSync() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction()==='syncNB360Payouts')
    .forEach(t => ScriptApp.deleteTrigger(t));
}
