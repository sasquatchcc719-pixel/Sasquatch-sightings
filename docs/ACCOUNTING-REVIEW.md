# Monthly business statement review

The owner can open **Statistics → Review bank statements** in Sightings. Choose the account and the month in which the statement closes. Card debt is negative. Use the central bill once, including its employee card activity. Keep personal statements out of the import. Leave customer cash invoice syncing off.

## Prepare the evidence

The local operator downloads the original U.S. Bank PDFs and calendar year activity CSV files. Use a private directory with one CSV starting January 1 for each business account, the latest PDFs and the previous December statements on initial setup. Preserve bank filenames. The parser uses Python 3 and Poppler's pdftotext. The January card cycle uses its PDF because it crosses calendar years. Use the existing secure Sightings server environment for the TypeScript importer. Keep the evidence and normalized file out of source control.

```sh
umask 077
python3 scripts/prepare-bank-statements.py "$PRIVATE_DIR" --year "$YEAR" \
  --checking "$CHECKING_LAST4" --savings "$SAVINGS_LAST4" --card "$CENTRAL_LAST4" \
  > "$PRIVATE_DIR/normalized.json"
pnpm exec tsx scripts/import-bank-statements.ts "$PRIVATE_DIR/normalized.json"
pnpm exec tsx scripts/import-bank-statements.ts "$PRIVATE_DIR/normalized.json" --apply
pnpm exec tsx scripts/import-bank-statements.ts "$PRIVATE_DIR/normalized.json"
```

Inspect the proposed new statement count before applying. The last check should show zero new statements. Investigate missing cycles, mismatched balances, changed files and duplicate exports at the source. No bank connection or credentials are required by these tools. Statement lines include merchant descriptions and may contain personal names. Only import verified business records.

## Harry's monthly workflow

1. Call `get_accounting_month` for checking, savings and card, with the closing month as YYYY-MM. Follow each next offset through exceptions, statement, register and changes. All amounts are signed USD cents. Save the statement closing date, both opening and closing differences, and the evidence for each exception. A missing statement leaves the period open.
2. Check suggestions against the original records. Ordinary suggestions require a unique signed amount on both sides within seven days. A paired transfer needs equal and opposite business statement lines on the same date and a unique posting to the other account up to two days earlier. Review duplicates, date shifts, grouped processor deposits and outstanding transactions across periods. Identify both sides of each internal transfer. Hold personal transfers, unconfirmed purposes, payroll, loans and missing receipts for review. Merchant descriptions are evidence only.
3. On an eligible, incorrect single-line purchase use `preview_expense_category` with account, month and bank line. Compare the proposed old and new categories. Only Google Ads, Vectorizer, Higgsfield and confirmed Excellent Supply aliases have rules. Pass the unchanged preview inputs, proposal and expiry to `apply_expense_category` within ten minutes. Verify the saved version in changes. On an uncertain result inspect the live purchase and audit before any further action.
4. Report exceptions individually and roll forward unresolved items. The tools do not mark transactions cleared or close the period. Finish reconciliation in QuickBooks only after verifying the correct opening, checked transactions and zero remaining difference. Never use a balancing entry to hide an unexplained amount.

## Access

Only the explicitly granted owner OAuth consent and QuickBooks company can use these accounting tools. Anyone using that connection shares its permissions. Revoking the consent or accounting grant disables access. A replacement consent needs a new explicit grant. An administrator can remove correction rights independently by setting can_categorize to false on that grant. The app has no grant management permission. The application can append and read statement and audit evidence. No tool accepts an arbitrary category, payment account, amount or QuickBooks request. No bank or funds controls are added.
