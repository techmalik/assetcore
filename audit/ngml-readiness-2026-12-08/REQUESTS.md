# Requests from the owner (NGML readiness, 2026-12-08)

| # | Ask | Status |
|---|---|---|
| 1 | Upload the Excel sheet and see how assets load | Done. Was failing; rebuilt. 84 assets load from NGML's file, 26 repeated tags are reported. Needs NGML to supply unique tags for those 26. |
| 2 | Create locations and sites | Done. Works; duplicate names are now refused; the import can also create them. |
| 3 | Maintenance schedules itself | Done. First task appears at once; daily job continues the cycle. Open: schedules cannot be edited after creation (plan). |
| 4 | Inspections schedule themselves | Done. Was missing; added repeat frequency, next inspection on completion, reminders. Open: checklist templates cannot be created in the app (plan). |
| 5 | In-app notifications | Done. Working; bell count and stale label fixed. |
| 6 | Email notifications | Built and verified locally. Not live until SMTP is set on the server (owner action). |
| 7 | Go over workflows, alerts, bugs, features, accounts, account types, security, access, messages, displays, UI | Done as two reviews (`03-security.md`, `06-frontend-ui.md`); the ones a tester would meet are fixed, the rest are in the plan. |
| 8 | Make sure everything is good to go | Verdict: go with conditions. See `AUDIT-REPORT.md`. |
