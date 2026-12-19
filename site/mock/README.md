# Recorded responses

`site.js` answers every relay call from these files when the page address has `?mock=1`.
They were written by hand from the endpoint shapes in `docs/plans/2026-12-19-platform.md`.
No relay produced them. When `submission-api-v2` and `agent-mcp` merge, replace each file
with a response recorded from `wrangler dev` and fix `site.js` where a shape differs.

| File | Stands in for |
| --- | --- |
| `auth-device.json` | `POST /v1/auth/device` |
| `auth-device-poll.json` | `POST /v1/auth/device/poll`, already granted |
| `products.json` | `GET /v2/products` |
| `key.json` | `POST /v2/keys` |
| `reports-empty.json` | `GET /v2/reports?product=&since=` before the test report is sent |
| `reports.json` | The same request after it is sent |
| `receipt.json` | `POST /v2/reports` |
| `report.md` | `GET /v2/reports/<id>.md` for the test report |
| `report.json` | `GET /v2/reports/<id>` for the status page: a fixed report with a thread |
| `event.json` | `POST /v2/reports/<id>/events` |
| `schema.json` | `GET /v2/schema/report.json`: a copy of `schema/report.v2.schema.json` |
| `report-minimal.json` | The envelope the setup page's test report starts from: a copy of `fixtures/v2/report-minimal.json` |

`scripts/site-check.mjs` fails when `schema.json` or `report-minimal.json` differs from its source.
The names are invented. No token or key here is real.
