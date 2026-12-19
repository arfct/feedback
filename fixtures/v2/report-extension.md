---
id: 6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03
product: menagerie
number: 143
status: new
kind: bug
repo: arfct/menagerie
sha: "5264906"
iteration: 2026-12-19.2
route: /animals/new
url: https://menagerie.fyi/animals/new
reporter: adalovelace
created: 2026-12-19T17:04:11Z
---
# The Save button stays disabled after I fix the name field.

## Annotations
1. On shot-1 at (0.8124, 0.9031): "Still grey after the error clears."
   - selector: `form#new-animal button[type=submit]`
   - role: button, name: "Save", identifier: `save-animal`

## Errors
- 17:03:41Z error form.js:88 TypeError: Cannot read properties of undefined (reading 'valid')
- 17:03:40Z POST https://menagerie.fyi/api/validate 422 (131 ms)

## Environment
web, Chrome 143 on macOS, 1440x817 @2x, en-US, light
app 1.8.0, preview channel
sent by feedback-extension 0.1.0 (extension)

## Custom
- featureFlag.newForm: true

## Attachments
- shot-1 (screenshot, image/png, 2880x1634): /v2/reports/6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03/attachments/shot-1

## Thread
(empty)
