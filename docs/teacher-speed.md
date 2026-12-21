# Teacher speed (issue #73)

How many taps and key presses the three jobs a teacher repeats take, counted from the teacher's home screen at phone width (375 px) by `e2e/teacher-speed.mjs`. The script counts real (trusted) clicks and key presses; it fails if a budget is exceeded or a control a person must press is covered by another. Measured 2026-12-21 on synthetic data (a class of eight).

| Job | Before (build 1227bff) | After | Budget |
|---|---|---|---|
| Mark a whole class present (home row, "Mark all present", Save) | 3 taps, 0 keys | 3 taps, 0 keys | 3 taps |
| Enter marks for 8 learners by typing | 3 taps (open the sheet, tap the first field, Save), 24 keys | **1 tap** (open the sheet), 24 keys; the sheet saves by itself | 2 taps; keys: digits + one Enter per learner |
| Paste a column of marks from a spreadsheet | not possible | **1 tap, 1 key** (paste) | 2 taps, 1 key |
| Correct one mark on a draft sheet (from the sheet) | 2 taps, 3 keys (tap, select the old value, type, Save) | **1 tap, 2 keys** (the field selects its old value when tapped; autosave) | 2 taps |
| Correct one mark after the sheet was submitted (needs a reason; from the sheet) | 3 taps, 24 keys | 3 taps, 23 keys (the field, the reason, Save) | 3 taps |

## What changed
- **Marks sheet is a keyboard grid.** One field per learner. Type a mark, or `A` absent, `E` exempt, `M` missing. Enter or the down arrow goes to the next learner, the up arrow to the previous one, Tab follows the page order. A column pasted from a spreadsheet fills down from the focused row; a two-column paste with names or student IDs is matched by label, in any order, and unknown labels are reported, not guessed. The first empty field has focus when the sheet opens.
- **Autosave.** On a draft sheet every change is sent about a second after the last keystroke, kept on the device meanwhile (a refresh or a dropped connection loses nothing) and the saving state is always visible: "Saving soon…", "Saving…", "All changes saved.", "Not saved." with Retry, "Offline. Your changes are kept on this device."
- **"x of y entered"** with a progress bar, announced to screen readers. **Submit for approval** stays disabled, with the reason ("3 learners still have no mark."), until everyone has an entry.
- **Inline validation** in words, next to the field: "More than the maximum of 50.", "Enter a number from 0 to 50, or A, E or M." Nothing typed is lost on an error.
- **Corrections keep history.** After submission a changed mark asks for a reason; every entry (who, when, why) stays, and **History of every entry** under the sheet lists them (`GET /api/v1/assessments/:id/marks/history`, assigned teacher and staff only).
- **No double entry:** marks that already exist are shown, never asked for again; CSV import is still there.
- **Bug found while measuring:** on phones the Save button of the marks sheet sat under the bottom tab bar and could not be tapped. Sticky action bars now sit above the tab bar, whatever its height.

## Offline
Attendance still works offline (drafts are kept on the device and sent when the connection returns): `e2e/offline.mjs` and `e2e/attendance-race.mjs` pass. Marks entry keeps typed values on the device and saves when back online; this is covered by the draft-keeping code path, not by a dedicated offline end-to-end test (not tested).

## Not tested
Real phones and screen readers; marks entry on a class larger than eight in the browser (the server limit is unchanged); paste from a real spreadsheet application (the test pastes text through a synthetic clipboard event).
