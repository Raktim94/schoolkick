# Moving from another system

**Admin → Import centre.** Save each spreadsheet as CSV.

- Title rows above the header are skipped, and common column names are recognised (for example *Admission No*, *Student Name*, *Father's Name*, *Std*).
- If a required column cannot be recognised, the screen lists your columns and asks which is which.
- Dates such as `31/03/2027` or `31-Mar-27` are read **day first**.
- For fees, an **Amount** or **Closing Balance** column in rupees (`5,000.50 Dr`) is accepted. A credit (`Cr`) balance is reported as a problem and never imported as money owed.
- Rows need a student ID (admission number). A ledger that has only names cannot be matched: add the admission number column first.
- **Check** changes nothing. **Import** is all or nothing and can be undone while nothing has used the records.

These are general rules for spreadsheet exports. No export file from Tally or a particular school ERP was available to test with, so check the preview carefully.
