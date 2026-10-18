const CONFIG = {
  CSV_FILE_ID: 'PASTE_CONTACTS_CSV_DRIVE_FILE_ID',
  RESUME_FILE_ID: 'PASTE_RESUME_PDF_DRIVE_FILE_ID',
  TIMEZONE: 'Asia/Kolkata',
  DAILY_LIMIT: 50,
  GAP_DAYS: 7,
  MAX_ATTEMPTS: 3
};
const HEADERS = ['Email', 'First name', 'Company', 'Status', 'Attempts', 'Last sent', 'Thread IDs', 'Reply received', 'Notes'];

// Run once from a script bound to a new, empty Google Sheet.
function setup() {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    if (!book) throw new Error('Open Extensions > Apps Script from a Google Sheet first.');
    PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', book.getId());
    // Validate the attachment before creating a schedule.
    const resume = DriveApp.getFileById(CONFIG.RESUME_FILE_ID);
    if (resume.getMimeType() !== 'application/pdf') throw new Error('Resume must be a PDF.');
    let sheet = book.getSheetByName('Outreach');
    if (!sheet) {
      const csv = Utilities.parseCsv(DriveApp.getFileById(CONFIG.CSV_FILE_ID).getBlob().getDataAsString());
      const columns = csv.shift(); const index = name => columns.indexOf(name);
      for (const required of ['email', 'first_name', 'company', 'category']) {
        if (index(required) < 0) throw new Error('Missing CSV column: ' + required);
      }
      const seen = new Set(); const rows = [];
      csv.forEach(row => {
        const email = (row[index('email')] || '').trim().toLowerCase();
        if (row[index('category')] === 'invalid' || seen.has(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
        seen.add(email);
        rows.push([email, row[index('first_name')] || 'there', row[index('company')] || '', 'READY', 0, '', '[]', '', '']);
      });
      if (!rows.length) throw new Error('No eligible contacts in CSV.');
      sheet = book.insertSheet('Outreach');
      sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
      sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
      sheet.setFrozenRows(1);
      sheet.getRange('F:F').setNumberFormat('yyyy-mm-dd hh:mm');
      sheet.getRange('H:H').setNumberFormat('yyyy-mm-dd hh:mm');
    }
    book.setSpreadsheetTimeZone(CONFIG.TIMEZONE);
    // A minute trigger checks the local clock; it sends only once per day after 10:00.
    ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyTick').forEach(t => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger('dailyTick').timeBased().everyMinutes(1).create();
  } finally { lock.releaseLock(); }
}

function dailyTick() {
  const now = new Date();
  if (Number(Utilities.formatDate(now, CONFIG.TIMEZONE, 'HH')) < 10) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const day = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
    if (props.getProperty('LAST_RUN_DAY') === day || props.getProperty('PAUSED') === 'true') return;
    // Reserve this date before doing external work; never resend after a partial failure.
    props.setProperty('LAST_RUN_DAY', day);
    runCycle();
  } finally { lock.releaseLock(); }
}

function runCycle() {
  const props = PropertiesService.getScriptProperties();
  const sheet = SpreadsheetApp.openById(props.getProperty('SPREADSHEET_ID')).getSheetByName('Outreach');
  if (sheet.getLastRow() < 2) return;
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, HEADERS.length).getValues();
  const write = (i, row) => { sheet.getRange(i + 2, 1, 1, HEADERS.length).setValues([row]); SpreadsheetApp.flush(); };
  const sender = Session.getEffectiveUser().getEmail().toLowerCase();
  const identities = new Set([sender].concat(GmailApp.getAliases().map(x => x.toLowerCase())));
  // Complete all reply checks before sending anything. Errors stop the cycle.
  rows.forEach((row, i) => {
    if (['REPLIED', 'STOP', 'BOUNCED'].includes(row[3])) return;
    let reply = null; let bounce = false;
    const threads = JSON.parse(row[6] || '[]').map(id => GmailApp.getThreadById(id)).filter(Boolean);
    // Also catch replies that started a new thread. Exact sender checks follow.
    if (Number(row[4]) > 0) {
      const query = 'in:anywhere from:(' + row[0] + ') after:' + Utilities.formatDate(new Date(row[5]), 'UTC', 'yyyy/MM/dd');
      for (let start = 0; ; start += 100) {
        const found = GmailApp.search(query, start, 100); threads.push(...found);
        if (found.length < 100) break;
      }
    }
    threads.forEach(thread => thread.getMessages().forEach(message => {
      const from = message.getFrom().toLowerCase();
      const match = from.match(/<([^>]+)>/); const address = (match ? match[1] : from).trim();
      if (identities.has(address)) return;
      if (/mailer-daemon|postmaster/.test(address)) bounce = true;
      if (address === row[0].toLowerCase() && (!row[5] || message.getDate() >= new Date(row[5]))) reply = message.getDate();
    }));
    if (reply) { row[3] = 'REPLIED'; row[7] = reply; row[8] = 'Excluded from all future cycles'; write(i, row); }
    else if (bounce) { row[3] = 'BOUNCED'; row[8] = 'Delivery failure in tracked thread'; write(i, row); }
  });
  let budget = Math.min(CONFIG.DAILY_LIMIT, MailApp.getRemainingDailyQuota());
  const attachment = DriveApp.getFileById(CONFIG.RESUME_FILE_ID).getBlob().setName('Garima_Mittal_Resume.pdf');
  const started = Date.now();
  // Prefer first contact before follow-ups.
  const order = rows.map((r, i) => i).sort((a, b) => Number(rows[a][4]) - Number(rows[b][4]));
  for (const i of order) {
    if (budget <= 0 || Date.now() - started > 240000) break;
    const row = rows[i]; const attempts = Number(row[4]);
    if (!['READY', 'SENT'].includes(row[3]) || attempts >= CONFIG.MAX_ATTEMPTS) continue;
    if (row[5] && Date.now() - new Date(row[5]).getTime() < CONFIG.GAP_DAYS * 86400000) continue;
    const company = row[2];
    const subject = 'Software Engineering Opportunities at ' + company + ' | Garima Mittal';
    const body = `Hi ${row[1]},\n\nI hope you’re doing well. I’m reaching out as I’m looking to take the next step in my career and explore opportunities at ${company}.\n\nI have two years of experience at Expedia Group building backend systems using Java and Spring Boot, with hands-on work in microservices architecture, event-driven systems, and applying LLMs to product features.\n\nI would like to know if there are any open positions at ${company} aligned with my profile. I’ve attached my resume for your review.\n\nThank you for your time and consideration.\n\nBest regards,\nGarima Mittal\n+91-7986906022\ngarimamittal2806@gmail.com`;
    // Persist before sending. If execution stops unexpectedly, manual review prevents duplicates.
    row[3] = 'SENDING'; row[8] = 'If this remains SENDING, check Gmail Sent before changing status.'; write(i, row);
    try {
      const message = GmailApp.createDraft(row[0], subject, body, {attachments: [attachment]}).send();
      const ids = JSON.parse(row[6] || '[]'); ids.push(message.getThread().getId());
      row[3] = 'SENT'; row[4] = attempts + 1; row[5] = new Date(); row[6] = JSON.stringify([...new Set(ids)]); row[8] = '';
      write(i, row); budget--;
    } catch (error) {
      row[3] = 'REVIEW'; row[8] = 'Send outcome requires manual check: ' + error.message; write(i, row);
      throw error;
    }
  }
}

function pause() { PropertiesService.getScriptProperties().setProperty('PAUSED', 'true'); }
function resume() { PropertiesService.getScriptProperties().deleteProperty('PAUSED'); }
