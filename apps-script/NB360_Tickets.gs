// NB360 ticket sync. Add this file to the same Apps Script project as NB360_Directory.gs:
// it uses that file's NB360_SITE, NB360_SHEET_ID and the NB360_DIRECTORY_SECRET script property.
// Every 5 minutes it reads every ticket from NB 360 and keeps one row per ticket on the
// Internal Tickets tab (NBLT) and the DSA Tickets tab (DSAT): new tickets are added at the bottom, changed tickets are updated in place.
// NB 360 stays the record; edits made to these rows by hand are overwritten on the next change.
// First time: run previewNB360Tickets, then installNB360TicketSync.

const NB360_TABS = {internal: 795793033, dsa: 292833829}; // tab gid; Branding (383447809) comes later

const NB360_TICKET_COLUMNS = [
  ['Ticket ID','ticketId'], ['Raised on','raisedAt'], ['Raised by','raisedBy'], ['Raiser email','raiserEmail'],
  ['From team','fromTeam'], ['To team','toTeam'], ['Query type','queryType'], ['Case type','caseType'],
  ['Subject','subject'], ['Description','description'], ['Partner CRM ticket ID','partnerCrmId'],
  ['Other details','details'], ['Linked to','linkedTo'], ['Deadline','deadline'], ['Status','status'],
  ['Waiting on','waitingOn'], ['Assignee','assignee'], ['Overdue','overdue'], ['Escalated on','escalatedAt'],
  ['Escalation reason','escalationReason'], ['Closed on','closedAt'], ['TAT rating (0-5)','tatRating'],
  ['Quality rating (0-5)','qualityRating'], ['Feedback','feedback'], ['Last activity','lastActivityAt'],
  ['Open in NB 360','link'],
  // Added with Phase 2 (26 Dec 2026). Kept at the end so existing tabs only gain columns.
  ['Issue family','family'], ['Priority','priority'], ['Escalation level','escalationLevel'], ['L4: waiting on','externalWait'],
  ['Acknowledge by','ackDue'], ['Acknowledged on','acknowledgedAt'], ['First action by','firstActionDue'], ['First action on','firstActionAt'],
  ['LAN','lan'], ['Bank','bank'], ['DSA code','dsaCode'], ['Invoice number','invoiceNo'], ['Amount','amount'], ['Original case date','caseDate'],
  ['Same case as','duplicateOf'], ['Resolved on','resolvedAt'], ['Resolution evidence','resolution'], ['Times reopened','reopenCount'],
  // Added with Phase 3: where the case is (the DSA's city, or the raiser's Location).
  ['Location','location'],
  // Added with Phase 4a: the incident (shared outage) the ticket is linked to.
  ['Incident','incident'],
];
const NB360_DATE_KEYS = ['raisedAt','deadline','escalatedAt','closedAt','lastActivityAt','ackDue','acknowledgedAt','firstActionDue','firstActionAt','resolvedAt'];
const NB360_NUMBER_KEYS = ['tatRating','qualityRating','escalationLevel','amount','reopenCount'];

function nb360FetchTickets_() {
  const token = PropertiesService.getScriptProperties().getProperty('NB360_DIRECTORY_SECRET') || '';
  if (token.length<32) throw Error('Run setupNB360DirectorySecret first (NB360_DIRECTORY_SECRET is missing).');
  const response = UrlFetchApp.fetch(NB360_SITE+'/directory/tickets',{
    method:'post', contentType:'application/json', followRedirects:false, muteHttpExceptions:true,
    headers:{Authorization:'Bearer '+token}, payload:'{}'
  });
  const status = response.getResponseCode(), text = response.getContentText();
  if (status===503) throw Error('NB 360 has no DIRECTORY_SECRET yet. Add it on Cloudflare.');
  if (status===401) throw Error('Secret mismatch: NB360_DIRECTORY_SECRET here must equal DIRECTORY_SECRET on Cloudflare.');
  if (status!==200) throw Error('Ticket fetch failed. HTTP '+status+': '+text);
  const result = JSON.parse(text);
  if (result.ok!==true || !Array.isArray(result.tickets) || result.count!==result.tickets.length)
    throw Error('Unconfirmed ticket fetch: '+text.slice(0,300));
  return result.tickets;
}

function nb360Tab_(gid) {
  const tab = SpreadsheetApp.openById(NB360_SHEET_ID).getSheets().find(s => s.getSheetId()===gid);
  if (!tab) throw Error('Missing ticket tab (gid '+gid+').');
  const headers = NB360_TICKET_COLUMNS.map(c => c[0]);
  const width = headers.length;
  if (tab.getLastRow()===0) {
    tab.getRange(1,1,1,width).setValues([headers]).setFontWeight('bold');
    tab.setFrozenRows(1);
  } else {
    const row1 = tab.getRange(1,1,1,width).getDisplayValues()[0];
    // Columns added later: write their headers once, where row 1 is still empty from that column on.
    const firstEmpty = row1.findIndex(v => String(v).trim()==='');
    if (firstEmpty>0 && row1.slice(firstEmpty).every(v => String(v).trim()==='') &&
        headers.slice(0,firstEmpty).every((h,i) => String(row1[i]).trim()===h)) {
      tab.getRange(1,firstEmpty+1,1,width-firstEmpty).setValues([headers.slice(firstEmpty)]).setFontWeight('bold');
      row1.splice(firstEmpty, width-firstEmpty, ...headers.slice(firstEmpty));
    }
    const bad = headers.findIndex((h,i) => String(row1[i]).trim()!==h);
    if (bad>=0) throw Error('Unexpected header in "'+tab.getName()+'" column '+(bad+1)+': expected "'+headers[bad]+
      '", found "'+row1[bad]+'". Nothing was written. Clear row 1 (or match it) and run again.');
  }
  return tab;
}

function nb360Row_(t) {
  return NB360_TICKET_COLUMNS.map(([,k]) => {
    const v = t[k];
    if (v===null || v===undefined) return '';
    if (NB360_DATE_KEYS.includes(k)) return new Date(v);
    if (NB360_NUMBER_KEYS.includes(k)) return v;
    const text = String(v);
    return /^[=+\-@]/.test(text) ? "'"+text : text; // typed text is never run as a formula
  });
}

// Plain comparison text for a cell, so unchanged rows are left alone.
function nb360Cell_(v) {
  return v instanceof Date ? String(v.getTime()) : String(v).replace(/^'(?=[=+\-@])/,'');
}

// Dates as dates, ratings as numbers, everything else as plain text (keeps IDs like 00123 intact).
function nb360Formats_(tab, rows) {
  if (rows<1) return;
  NB360_TICKET_COLUMNS.forEach(([,k],i) => {
    const range = tab.getRange(2,i+1,rows,1);
    if (NB360_DATE_KEYS.includes(k)) range.setNumberFormat('dd mmm yyyy, h:mm am/pm');
    else if (NB360_NUMBER_KEYS.includes(k)) range.setNumberFormat('0');
    else range.setNumberFormat('@');
  });
}

function nb360WriteTab_(gid, tickets) {
  const tab = nb360Tab_(gid);
  const width = NB360_TICKET_COLUMNS.length;
  const last = tab.getLastRow();
  const existing = last>1 ? tab.getRange(2,1,last-1,width).getValues() : [];
  const rowOf = new Map();
  existing.forEach((r,i) => { if (r[0]) rowOf.set(String(r[0]), i); });
  const appends = [];
  let updated = 0;
  const newCount = tickets.filter(t => !rowOf.has(t.ticketId)).length;
  nb360Formats_(tab, Math.max(last-1,0)+newCount);
  tickets.forEach(t => {
    const row = nb360Row_(t);
    const i = rowOf.get(t.ticketId);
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

function previewNB360Tickets() {
  const tickets = nb360FetchTickets_();
  const report = {tickets:tickets.length, internal:tickets.filter(t=>t.tab==='internal').length};
  console.log(JSON.stringify(report));
  return report;
}

function syncNB360Tickets() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw Error('Ticket sync already running.');
  try {
    const tickets = nb360FetchTickets_();
    const report = {};
    Object.keys(NB360_TABS).forEach(tab => {
      report[tab] = nb360WriteTab_(NB360_TABS[tab], tickets.filter(t => t.tab===tab));
    });
    console.log(JSON.stringify(report));
  } finally { lock.releaseLock(); }
}

function installNB360TicketSync() {
  syncNB360Tickets();
  removeNB360TicketSync();
  ScriptApp.newTrigger('syncNB360Tickets').timeBased().everyMinutes(5).create();
}

function removeNB360TicketSync() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction()==='syncNB360Tickets')
    .forEach(t=>ScriptApp.deleteTrigger(t));
}
