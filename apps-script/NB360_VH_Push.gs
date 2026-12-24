// NB 360 · VH360 DSA desk: sends the VH list to NB 360 every 5 minutes, so each VH gets their personal DSA help
// link and can sign in to the VH360 desk.
//
// Lives in the NB360 sheet's Apps Script project, beside NB360_Directory.gs (it uses that file's NB360_SHEET_ID and
// the NB360_DIRECTORY_SECRET script property). It reads the VH tab of the NB360 sheet (the tab with id VH_TAB_GID,
// else the tab named 'Vertical Heads'), laid out as in Referrals: A Name, B Number, C Email, D DSA Code,
// E Live Status, F Access Role. It only reads the tab; it never writes to it.
// First time: run previewNB360VhPush (sends nothing), then installNB360VhPush.

const NB360_VH_SITE = 'https://nb360.nbloans.workers.dev';
const VH_TAB_GID = 1927150930;
const NB360_VH_HEADERS = ['Name', 'Number', 'Email', 'DSA Code', 'Live Status', 'Access Role'];

function nb360VhTab_() {
  const ss = SpreadsheetApp.openById(NB360_SHEET_ID);
  const sh = ss.getSheets().find(s => s.getSheetId() === VH_TAB_GID) || ss.getSheetByName('Vertical Heads');
  if (!sh) throw Error('VH tab missing: no tab with id ' + VH_TAB_GID + ' and none named Vertical Heads.');
  const h = sh.getRange(1, 1, 1, 6).getDisplayValues()[0].map(x => String(x).trim());
  if (NB360_VH_HEADERS.some((v, i) => h[i] !== v)) {
    throw Error('Tab "' + sh.getName() + '" headers A1:F1 must be: ' + NB360_VH_HEADERS.join(' | ') + '. Found: ' + h.join(' | '));
  }
  return sh;
}

function nb360VhMobile_(v) {
  let d = String(v).replace(/[\s\-().]/g, '');
  if (/^\+91\d{10}$/.test(d)) d = d.slice(3); else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return d;
}

// Same checks as Referrals: rows with a problem (or a repeated DSA code or email) are left out until fixed.
function nb360VhRows_() {
  const sh = nb360VhTab_();
  const last = sh.getLastRow();
  if (last < 2) return {tab: sh.getName(), skipped: {}, rows: []};
  if (last > 10001) throw Error('The VH tab has content beyond row 10001; clear stray cells below the list.');
  const all = sh.getRange(2, 1, last - 1, 6).getDisplayValues();
  const problems = {}, seenCode = {}, seenEmail = {}, add = (row, msg) => (problems[row] = problems[row] || []).push(msg);
  const parsed = all.map((r, i) => {
    const row = i + 2;
    if (![r[0], r[1], r[2], r[3], r[5]].some(x => String(x).trim())) return null;
    const name = String(r[0]).trim(), mobile = nb360VhMobile_(r[1]), email = String(r[2]).trim().toLowerCase();
    const dsaCode = String(r[3]).trim(), role = String(r[5]).trim();
    if (!name || name.length > 180) add(row, 'A Name is missing');
    if (!/^\d{10}$/.test(mobile)) add(row, 'B Number must be 10 digits');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) add(row, 'C Email is missing or invalid');
    if (!/^DSA\d{5,20}$/.test(dsaCode)) add(row, 'D DSA Code is missing or not DSA + digits');
    if (!['', 'VH', 'Super Admin', 'Team'].includes(role)) add(row, 'F Access Role must be VH, Super Admin, Team or blank');
    if (dsaCode) (seenCode[dsaCode] = seenCode[dsaCode] || []).push(row);
    if (email) (seenEmail[email] = seenEmail[email] || []).push(row);
    return {row, name, mobile, email, dsaCode, role};
  }).filter(Boolean);
  Object.values(seenCode).filter(g => g.length > 1).forEach(g => g.forEach(row => add(row, 'D DSA Code repeated in rows ' + g.join(', '))));
  Object.values(seenEmail).filter(g => g.length > 1).forEach(g => g.forEach(row => add(row, 'C Email repeated in rows ' + g.join(', '))));
  if (parsed.length > 500) throw Error('The VH list has ' + parsed.length + ' rows; the limit is 500.');
  const rows = parsed.filter(p => !problems[p.row]).map(p => ({name: p.name, mobile: p.mobile, email: p.email, dsaCode: p.dsaCode, role: p.role}));
  return {tab: sh.getName(), skipped: problems, rows};
}

function previewNB360VhPush() {
  const {tab, skipped, rows} = nb360VhRows_();
  Logger.log('Tab "' + tab + '": ' + rows.length + ' VH row(s) would be sent; ' + rows.filter(r => !r.role).length + ' of them have a blank Access Role (no access).');
  Object.keys(skipped).forEach(row => Logger.log('Row ' + row + ' left out: ' + skipped[row].join('; ')));
}

function pushNB360Vhs() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    const token = PropertiesService.getScriptProperties().getProperty('NB360_DIRECTORY_SECRET') || '';
    if (token.length < 32) throw Error('Add the script property NB360_DIRECTORY_SECRET (same value as DIRECTORY_SECRET on the nb360 Worker).');
    const {rows} = nb360VhRows_();
    const r = UrlFetchApp.fetch(NB360_VH_SITE + '/directory/vh-sync', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: false,
      headers: {Authorization: 'Bearer ' + token}, payload: JSON.stringify({capturedAt: Date.now(), rows}),
    });
    const code = r.getResponseCode(), text = r.getContentText();
    if (code === 401) throw Error('Secret mismatch: NB360_DIRECTORY_SECRET here must equal DIRECTORY_SECRET on Cloudflare.');
    if (code === 503) throw Error('NB 360 has no DIRECTORY_SECRET yet.');
    if (code !== 200) throw Error('NB 360 refused the VH list. HTTP ' + code + ': ' + text.slice(0, 300));
    Logger.log('NB 360: ' + text);
  } finally {
    lock.releaseLock();
  }
}

function installNB360VhPush() {
  pushNB360Vhs();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'pushNB360Vhs').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('pushNB360Vhs').timeBased().everyMinutes(5).create();
}
