# Built-in checklists

The inspection checklists every organisation starts with, and the procedure
document each one was taken from. They are NGML's five field-inspection forms
(NGML review, note 5).

- `checklists.json`: the checklists. `key` identifies one for good; do not
  change it once released, or the checklist is installed a second time.
- `procedures/`: the document named by each checklist's `procedure_file`.

The API installs them when it starts and when an organisation is created
(`apps/api/src/services/builtInChecklists.ts`). An organisation gets each one
once. After that it is theirs: editing it here changes nothing for an
organisation that already has it, and one they delete is not put back.
