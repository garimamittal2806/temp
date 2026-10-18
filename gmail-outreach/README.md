# Gmail outreach automation

This code is NOT deployed, authorized, or scheduled by being pushed to GitHub. The recipient CSV and resume are intentionally excluded from this repository; use your separately prepared files. No emails have been sent by this automation.

## One-time activation

1. Upload `sendable_emails.csv` and `Garima_Resume (1).pdf` to your Google Drive. Keep the CSV as a file, rather than converting it to a Google Sheet.
2. Create an empty Google Sheet in the Gmail account you want to send from. Open **Extensions > Apps Script**.
3. Paste `Code.gs` into the editor. Set `CSV_FILE_ID` and `RESUME_FILE_ID` from the uploaded files' Drive URLs. These IDs are not passwords.
4. Review the configuration and email wording. Defaults: 50 messages per day, seven days between attempts, three attempts total per address. Previously emailed contacts are included in this fresh campaign; historical messages are not imported.
5. Run `setup` once and authorize Gmail, Drive, Sheets, and triggers. This imports the contacts and activates sending. If setup runs after 10 a.m., the first cycle can start within minutes that day.
6. Verify the `Outreach` sheet and the Apps Script **Triggers** panel. The `dailyTick` trigger checks every minute and runs one cycle per calendar day at or after **10:00 a.m. Asia/Kolkata**. Google triggers can be delayed; exact-time execution is not guaranteed. No machine or browser needs to stay open.

## Tracking and exclusions

The sheet records each contact's status, attempts, last send, Gmail thread IDs, and reply date. Each cycle checks replies before sending. Replies from the recipient, including replies in a new thread after the previous send, set `REPLIED` and stop all later sends. An automatic response from that address also stops outreach. Reply checks run daily during the cycle, not continuously. Replies arriving during a running send batch can race with that batch.

Set any contact's status to `STOP` to exclude them manually. Delivery failure messages within tracked threads set `BOUNCED`. Some unthreaded bounces or replies from other addresses require manual review. Once a contact reaches three attempts, it is no longer eligible, even though its status remains `SENT`.

Run `pause` to stop future cycles; run `resume` to allow the next eligible daily cycle. Rerunning `setup` preserves existing tracking and replaces only this script's dailyTick trigger. Do not delete the tracking sheet or reset attempts unless you intend to start a new campaign.

`SENDING` or `REVIEW` contacts are held out automatically. Check Gmail Sent before changing them; a send may have succeeded before a logging error. Script failures appear under **Executions** and Google's trigger error notifications. A failed day is not retried automatically, to avoid duplicate sends. Limits and execution time can reduce the daily total below 50. Google's own Gmail quota remains authoritative.

The sender is the account that runs setup. Confirm the resume and signature belong to that account. The body uses your supplied wording. Every message is individual and attaches the resume; recipients do not see the other addresses.

## Validation performed here

The CSV has 378 unique eligible addresses. JavaScript syntax and mocked checks cover daily scheduling guard, reply exclusion, throttling, and repeat-run prevention. Actual Gmail authorization, delivery, quotas, reply matching, and trigger execution must be verified in your account after activation.
