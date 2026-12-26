# Capture anywhere: local relay, extension, Mac app

Revision captures a web page or any Mac app, works out which project it shows, and sends the report to a hosted product, to an agent on the same computer, or to both. Asked for by Nicholas on 2026-12-25. The protocol is [docs/protocols/local-agent.md](../protocols/local-agent.md), and it is the specification for everything here. This builds on [the platform plan](2026-12-19-platform.md), [universal capture](2026-12-24-universal-capture.md) and [the one-line embed](2026-12-25-one-line-embed.md).

Nothing in this plan is built.

## Decisions

Each is argued in the protocol, in the section of the same number.

1. **A local relay on `127.0.0.1:7384` speaks the hosted relay's version 2 API.** Clients find it by the port, a well-known path and `~/.revision/relay.json`, and check an HMAC proof before sending anything.
2. **A project is a folder, registered with one request.** A committed `.revision/project.json` may list its product name, dev origins, bundle IDs and package names.
3. **Detection is the resolve endpoint with local evidence.** A dev server's port leads to its process and its folder. A debug build's path leads to its workspace. A page's own claim never selects a local project alone. The person can always change the choice.
4. **The client sends to the local agent, the hosted product, or both,** as two sends with one report id. The local relay never forwards and never holds a GitHub token.
5. **An agent pulls reports over HTTP with a wait.** The MCP tools from PR #33 are the binding for Claude Code, Codex and Hermes. Claim, status and reply are the hosted relay's events.
6. **The extension and the Mac app exchange captures and page context through the local relay,** not through native messaging. The extension acts only on a click, so its service worker's lifetime doesn't matter.
7. **The relay trusts a token, not the network.** Exact `Host`, an allowlist of origins, pairing the person confirms, files only the person can read, and report text marked as data.
8. **The envelope schema doesn't change.** Local facts go in `context.x-local`, which clients remove before a hosted send. `/v1/reports` is not served locally, and `npm run review:local` stays as it is, beside the new relay.

## Work

Three streams run at once. Each is cut from `capture-anywhere` into its own worktree, and they are merged locally into `capture-anywhere` for one pull request, as the primer's rule on parallel work says. No stream edits `.github/workflows/`.

`capture-anywhere` is stacked on `one-line-embed`. The pull request opens against `main` after that branch lands.

### Step 0, before the streams start

Small, done by whoever coordinates, in `capture-anywhere` itself, so all three streams test against the same files:

- `fixtures/local/report-extension.json`, `report-macos.json` and `report-minimal.json`: the three envelopes in the protocol's worked example.
- `fixtures/local/proof.json`: the proof test vector.
- `fixtures/local/well-known.json`, `resolve.json`, `watch.json`, `handoff-capture.json`, `handoff-context.json`, `handoff-answer.json`: the protocol's other examples.

They go in `fixtures/local/`, not `fixtures/v2/`: the hosted relay's test posts every file in `fixtures/v2/`, and these name the `agent` destination, which its test products don't list.

### Streams

```yaml
streams:
  - name: local-relay
    scope: >
      The relay in the protocol: discovery and proof, tokens and pairing, projects and the
      repo config file, resolve with the port and build-path signals, POST /v2/reports and
      the read endpoints with the hosted validator, events with leases, GET /v2/reports/watch,
      handoffs, the Markdown rendering with data marking, the MCP tools over stdio and at
      POST /mcp, retention, and the command line (start, add, remove, approve, tokens,
      revoke, mcp, pending).
    owns:
      - local/ (relay.mjs, lib/, test/)
      - scripts/loopback-guard.mjs, taken out of scripts/review-local.mjs, which then imports it
      - scripts/local-smoke.mjs
      - src/agentformat.ts and src/mcp/tools.ts, cherry-picked from PR #33 (05742ab, e6ce9a7), plus the data marking of protocol section 7
      - the build step that bundles src/v2/envelope.ts, src/agentformat.ts and src/mcp/tools.ts for Node
      - package.json (the relay:local script, local tests added to npm test), README.md (a "Local agent" section)
    depends:
      - Step 0. Nothing else.
    exit_test: >
      npm run typecheck, npm run lint and npm test pass with every existing test unchanged,
      review-local's included. New tests in local/test: a wrong Host, a foreign Origin and a
      cross-site Sec-Fetch-Site are refused; the proof equals fixtures/local/proof.json; a
      pairing is collected once, only with its verifier, only after approval; a registration
      reads the git remote of a normal checkout and of a worktree, and the config file;
      resolve finds a child process's port and returns its folder; posting
      fixtures/local/report-extension.json twice stores one report and answers replayed
      true; a changed message answers 409 id_conflict; a GitHub-shaped token answers 400
      wrong_credential and is not in the log; two agents waiting with claim=1 get two
      different reports; a lease runs out and is released; an agent token can't set fixed; a
      report older than the retention period is deleted; the relay opens no outbound
      connection during the whole run. scripts/local-smoke.mjs runs the protocol's worked
      example against a started relay and prints each answer. An MCP client script lists,
      reads, claims and replies over stdio and over POST /mcp. By hand, recorded in the
      README: one of Claude Code, Codex or Hermes connected with the config in the protocol,
      and what it did with one report.
    leave_out: >
      The optional parts: file inbox, webhook, command, Claude Code channel, the page
      widget's origin credential, the /r/<id> page, /v1/reports. Linux and Windows. An npm
      package (Open 4). GET /v2/reports/watch on the hosted relay. find_similar.

  - name: extension
    scope: >
      The extension from PR #35, brought over and renamed to Revision, then taught the
      protocol: find and verify the local relay, pair, detect in the protocol's order, offer
      local agent, hosted product or both, send with one id and remove x-local for the
      hosted send, hand a capture to the Mac app on a page it can't capture, and answer a
      context request on a click.
    owns:
      - extension/ (from commits 7c3a632 and 24812b8 of browser-extension, cherry-picked so their history stays)
      - extension/src/lib/local.js (discovery, proof, pairing, handoffs) and extension/test/stub-local.mjs
    changes_to_what_PR_35_built: >
      Name, icons and client name (revision-extension). No default relay: the hosted relay
      is typed in options, as embed decision 13 requires, and its host permission is asked
      for then. routing.destination and the destinations list from /v2/products, which
      landed after PR #35. http://127.0.0.1/* as an optional host permission. The
      revision:product meta tag, read beside the feedback: tags.
    depends:
      - Step 0. Tests use extension/test/stub-local.mjs, written from the protocol. The real relay is needed only for the joint test.
    exit_test: >
      cd extension && npm test passes: the 35 tests of PR #35 after the rename, and new
      ones. Unit: the proof against fixtures/local/proof.json, a wrong proof stops the
      client before any token is sent, x-local is absent from a hosted envelope, the
      detection order on a table of cases, the envelope encoder reproduces
      fixtures/local/report-extension.json. Playwright with the stub: pairing; a fixture
      page on a loopback port resolves to a project and is preselected; a send to the local
      agent validates and names the agent destination; "both" makes two requests with one
      id; a page the extension can't capture posts a capture handoff, and shows the
      not-running message on 409; with a context request waiting, a click answers it and no
      overlay opens. Screenshots of the picker with local, hosted and both.
    leave_out: >
      A linked mode, the tabs permission and native messaging (Open 3). Firefox and Safari.
      The Chrome Web Store. A redesign beyond the name and icon. Running extension tests in
      CI, which needs a workflow change.

  - name: mac-app
    scope: >
      Revision for macOS talks to the local relay: read relay.json and the token, verify,
      resolve with the bundle ID and the bundle's path, list local projects in Destination
      with whether an agent is listening, send to local, hosted or both, wait for capture
      handoffs from the extension, and ask for a page's context when a browser is in front.
    owns:
      - apple/FeedbackCapture/Sources/ (new LocalRelay.swift and Handoffs.swift; edits to CapturedApp.swift for the bundle path, ReportSender.swift for two sends, CaptureSettings.swift for a destination that is a set, AppController.swift, SettingsView.swift)
      - apple/Revision/Sources/Revision/V2/ (ReportDestination gains a local project; the envelope's context gains the x-local block)
      - apple/Revision/Tests/ (the new envelope and proof tests)
      - apple/FeedbackCapture/README.md and screenshots/
    depends:
      - Step 0. Tests use URLProtocol stubs, as the kit's tests do. The real relay is needed only for the joint test.
    exit_test: >
      swift test in apple/Revision passes, with new tests: the proof against
      fixtures/local/proof.json; the encoder reproduces fixtures/local/report-macos.json;
      the hosted copy of the same report has no x-local and the hosted product's name; an
      answered context handoff fills page, surface and targets, and a title that doesn't
      match is held as a question. xcodegen generate and xcodebuild build succeed. The demo
      hook adds screenshots of the Destination menu with a local project listening, one not
      listening, and "also send to". The README's checklist gains the steps a person runs
      with a real relay.
    leave_out: >
      Reading a browser's address through Accessibility or Apple Events: still never.
      A relay inside the app (Open 4). A window for approving pairings: the command line
      does it. Notarization and the bundle identifier (platform plan, Open 3 and 4). Android.
```

### Joint test, after the three are merged into `capture-anywhere`

One script and one checklist, in `scripts/capture-anywhere-smoke.mjs` and the README:

1. Start the real relay with a scratch `REVISION_HOME`. Register a fixture project and start its dev server on a loopback port.
2. Playwright loads the real extension, pairs (the script approves the code), opens the page, and sends to the local agent.
3. An MCP client over stdio waits, gets the report leased, reads the Markdown and the screenshot, replies and sets `fix_proposed`.
4. `GET /v2/reports/<id>` with the receipt's status token shows the reply and the status.
5. By hand on a Mac, with Chrome and the Mac app: flow A from a `chrome://` page, and flow B from the hotkey. Recorded with screenshots.

## The two open pull requests

- **PR #35, the extension: close it as superseded** when the extension stream's commits are on `capture-anywhere`, with a comment that points at the new pull request. Don't merge it. It conflicts with `main`, it is named Feedback, and it sends to Artifact's relay by default, which embed decision 13 rules out. Its two extension commits are cherry-picked, so the work and its history carry over. Its third commit (the plan and schema) is already on `main`.
- **PR #33, the hosted MCP server: keep it, as the hosted half.** The local relay needs two of its files, which have no imports and no Worker code: the Markdown rendering and the tool definitions. The local-relay stream cherry-picks those two commits. After `capture-anywhere` merges, rebase PR #33 on `main` so it holds only its third commit (`POST /mcp` on the Worker, the mirror, the lease sweep), rename its server from Feedback to Revision, and give its Markdown the same data marking. Its own open question, whether real agents accept a stateless MCP server, is answered by the local-relay stream's by-hand test. Its version list stops at 2025-11-25 and the current MCP revision is 2026-07-28, so check that when the agent connects.

## Open

The five decisions are in the protocol, under "Open decisions". In short, with the recommendation for each:

1. Preselect the local agent alone when one is listening and a hosted product also matches.
2. Don't let a report start an agent unless the person configured a command.
3. Get a page's context for the Mac app with one click on the extension, not a linked mode.
4. Ship the relay as a script in this repo first, then an npm package.
5. Keep the names as written: port 7384, `~/.revision`, `.revision/project.json`, `rvl_`, `X-Revision-Agent`.

## Not in this plan

- Android. The capture app can't reach a relay on a Mac's loopback address.
- Linux and Windows for the relay.
- Sending from the hosted relay to a local agent. The hosted `agent` adapter already allows a loopback address, which only works when the relay itself runs on the same computer.
- Moving the in-app kits to version 2 (platform plan, phase 7), which is what would let a debug build report to the local relay.
- Distribution of the extension and the Mac app (platform plan, Open 4).
