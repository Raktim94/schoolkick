# Payroll preparation

SchoolKick prepares salaries; it does not decide what is lawful. **Compliance is the school's responsibility.**

- The product ships **no tax, provident-fund, insurance or labour rules**. The school enters its own rules as a *rule set* (earnings and deductions, fixed amounts or a percentage of basic pay in basis points: 1200 = 12%).
- A rule set is **versioned and never edited**. A change is a new version. Each payslip records the version it used.
- A **monthly run** takes each person's current salary structure, the rule set, staff attendance (absent = 1 unpaid day, half day = 0.5) and any adjustments for that month. Preview it, recalculate while it is a draft, then **lock** it.
- A **locked run cannot change** (enforced in the database). Corrections are **adjustments** applied to a later month.
- Locking and the bank-transfer file are audited. Only owners lock runs and download the bank file; finance can view runs.
- Staff see only their own payslips, and only from locked runs.
