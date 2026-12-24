// NB 360 · VH360 DSA desk: sends the Referrals "Vertical Heads" list to NB 360 every 5 minutes, so each VH
// gets their personal DSA help link and can sign in to the VH360 desk.
//
// Add this file to the REFERRALS sheet's Apps Script project (the one with syncVerticalHeads): it reuses that
// file's spreadsheet(), directoryRows() and vhValidate(). It only reads the tab; it never writes to it.
// Script property: NB360_DIRECTORY_SECRET = the same value as DIRECTORY_SECRET on the nb360 Worker (Cloudflare).
// First time: run previewNB360VhPush (sends nothing), then installNB360VhPush.

const NB360_VH_SITE = 'https://nb360.nbloans.workers.dev';

function nb360VhRows_() {
  const sh = spreadsheet().getSheetByName('Vertical Heads');
  if (!sh) throw Error('Vertical Heads tab missing');
  const {problems, rows} = vhValidate(directoryRows(sh));
  // Rows with problems are left out, exactly as Referrals does; they lose access until fixed.
  return {skipped: Object.keys(problems), rows: rows.map(p => ({name: p.name, mobile: p.mobile, email: p.email, dsaCode: p.dsaCode, role: p.role}))};
}

function previewNB360VhPush() {
  const {skipped, rows} = nb360VhRows_();
  Logger.log(rows.length + ' VH row(s) would be sent; ' + rows.filter(r => !r.role).length + ' of them have a blank Access Role (no access).');
  if (skipped.length) Logger.log('Left out because of problems (see checkVerticalHeads): rows ' + skipped.join(', '));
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
