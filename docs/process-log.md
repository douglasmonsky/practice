# Process log

> This file is for the reviewers of the challenge, not for the customer. On a real ticket these notes would live in
> the internal ticket, and the customer would get only the reply and the README.

A running record of how this ticket was worked, in order. Times are local (EST), Saturday 28 November 2026.
Every finding below comes from a command that was actually run; the output is quoted or summarised next to it.

The order follows how a support ticket like this is normally handled:

1. Read the request and split it into separate asks.
2. Reproduce the reported problem with the customer's code, unchanged.
3. Find the root cause of each failure (not just a change that makes it green).
4. Build the smallest setup that meets every ask, using the product the way its docs recommend.
5. Verify on the platform itself, not only on a laptop.
6. Write the reply for the customer's medium (chat: short, answer first), and put the detail in the README.

## 1. Reading the request (12:50 pm)

The customer's message has one problem report and five setup asks:

| # | Ask | Type |
|---|-----|------|
| 0 | Two Playwright checks don't pass | Bug report: reproduce and fix |
| 1 | One folder for all Playwright tests; new ones picked up on deploy | Setup |
| 2 | API checks generated from a JSON file by a reusable function; bearer token is sensitive | Setup + security |
| 3 | API assertions: status 200, and the name and id match the JSON | Setup |
| 4 | Two check groups: the two existing checks, and the generated API checks | Setup |
| 5 | Email alert to raccoon@checklyhq.com on any failure | Setup |
| 6 | Everything in a git repository | Setup |

Things noticed on the first read, before touching anything:

- **The bearer token was pasted into a support chat in plain text.** The customer says it is sensitive. Whatever we
  build, the reply has to say: treat that token as exposed and rotate it. It must never be committed to the repo.
- "Couldn't get them to pass" gives no error message. In a live chat the next question would be "what error do you
  see?". Here the code is attached, so the faster route is to run it and see.
- The second "Playwright check" never opens a browser (it only uses `request`). That affects which Checkly check type
  fits best, so it is worth a note to the customer.
- The profile URLs are on `onrender.com`. Free Render services sleep when idle and take a long time to answer the first
  request. Worth measuring, because it changes sensible timeout and retry settings.

## 2. Checking the current product docs (12:53 pm)

The CLI moves quickly, so nothing was assumed from memory. Looked up on npm and in the docs:

- `checkly` on npm: **10.5.0** (needs Node 22.13 or newer).
- Current runtime **2026.04**: Node 24, Playwright **1.58.2**. Local Playwright is pinned to 1.58.2 so a local run
  matches what Checkly runs.
- `CheckGroupV2` is the current group construct. Two details that matter for this ticket:
  - `browserChecks.testMatch` on a group turns every matching spec file into a browser check in that group. This is the
    feature behind "one folder, new tests picked up on deploy".
  - A group's `alertChannels` only override its checks' alert settings when `alertEscalationPolicy` is also set on the
    group. Miss that and the email channel is created but nothing is wired to it.
- API checks read remote variables with `{{NAME}}` in the URL, headers and assertions.
- `npx checkly env add NAME --secret` stores a secret that is never shown again in the UI, the logs, the CLI or the API.
  Leaving the value off the command makes the CLI prompt for it with hidden input, so it stays out of shell history.
- `npx checkly test` runs the project's checks on Checkly's infrastructure without deploying anything, so no monitors
  are created and no alerts are sent. That is the right tool for step 5.

Docs pages read: constructs (check-group-v2, api-check, browser-check, email-alert-channel, project,
alert-escalation-policy, retry-strategy), CLI (test, deploy, env, environment-variables), platform (runtimes, secrets).

## 3. Reproducing with the customer's code, unchanged (12:55 pm)

Both spec files were saved exactly as sent (tabs and all) and committed first, so the fix shows up as a clean diff
(commit `bac0801`).

### 3a. PokéAPI test: fails every time

```
$ npx playwright test tests/pokeapi.spec.ts
  1) get favorite pokemon and verify type › verify pokemon type
     TypeError: apiRequestContext.get: Invalid URL
     > 27 |     const response = await request.get(`${pokemonFormURL}`)
```

`pokemonFormURL` is not a URL. Rather than guess why, the three API responses the test reads were fetched directly:

```
GET /pokemon/25/        forms = [{"name": "pikachu", "url": ".../pokemon-form/25/"}]     <- a list
GET /pokemon-form/25/   types = [{"slot": 1, "type": {"name": "electric", "url": "..."}}]  <- type is an object
```

Root causes:

1. `pokemonForm.forms.url`: `forms` is a list, so `.url` is `undefined` and the next request is `GET undefined`.
2. `types[0].type` is `{ name, url }`. Comparing that object with `'electric'` would have failed next.
3. `expect(response).toBeOK()` is asynchronous and was not awaited, so a bad status would not stop the step.

### 3b. Automation Exercise test: fails in different places

First run:

```
Error: locator.click: Error: strict mode violation:
  locator('div.productinfo a[data-product-id="1"]') resolved to 2 elements
Test timeout of 30000ms exceeded.
```

Two "Add to cart" buttons for product 1 exist on the **home** page (featured items and the recommended carousel), and
only one on the products page. So the test was still on the home page after clicking **Products**. Three more runs
failed three times, twice like this and once with a plain click timeout. An intermittent failure needs evidence, not a
retry, so the run was instrumented to log the address and the number of matching buttons after the click:

```
run 1  nav -> /products              matches=1
run 2  nav -> /products              matches=1
run 3  nav -> /#google_vignette      matches=2   <- page never changed
```

**Root cause 1: a Google full-screen ("vignette") ad.** The shop carries ads. Sometimes the click on Products opens an
ad instead of the page, and the address becomes `/#google_vignette`.

A note on tooling: the plan was to read the Playwright trace of the failed run, but the trace archives written under
Node 26 would not open (the same zip problem had already hung `npx playwright install`, which was worked around by
unpacking the browser by hand). Logging from inside the test gave the same answer. Checkly's runtime is Node 24, so
this is a local-machine issue only and does not affect the customer.

With the ad hosts blocked, a scripted walk through the rest of the flow printed what each locator in the test actually
finds:

```
link  "Continue Shopping"   count=0      button "Continue Shopping"  count=1
link  "Cart"                count=2      (header "Cart" and the dialog's "View Cart")
link  "Register / Signup"   count=0      link "Register / Login"     count=1
```

**Root causes 2-4: three locators that do not match the page.** Any one of them would fail the test on its own.

**Root cause 5: assertions that never run.** `expect(searchBar).toBeVisible;` has no `()` and no `await`. It is a
property read, not a check. It also means nothing in the test waits for the products page to be ready.

**Root cause 6: the consent check is a race.** `isVisible()` answers immediately. The consent dialog is loaded by a
separate script after the page, and only for visitors in some regions. From a US connection it never showed (the test
logged "GDPR does not apply."), but Checkly also runs from EU locations, so this path has to be handled properly.

## 4. Fixing, and catching a fix that was not enough (1:05 pm)

The first version of the fix blocked the ads, corrected the three locators and awaited the assertions. It was run five
times before being trusted: **four of five runs failed**, now at a new place:

```
Error: expect(locator).toBeVisible() failed
Locator: getByRole('heading', { name: 'Added!' })
```

The click on "Add to cart" happened and nothing came of it. Logging the page state at the moment of the click:

```
at click time: {"ready":"loading","jq":"undefined"}
```

**Root cause 7: the click lands before the page is ready.** The shop attaches the add-to-cart handler with jQuery once
the page has loaded. The click was arriving while the document was still loading and jQuery was not yet defined, so it
did nothing. The original test had the same race; its no-op assertions just hid it. The fix is to wait for the page to
finish loading after the navigation (`page.waitForURL`).

```
$ npx playwright test tests/browser --repeat-each=10 --workers=1
  10 passed (43.5s)
```

Lesson worth keeping: one green run is not proof for a test that failed intermittently. Repeat it.

## 5. Building the setup (1:10 pm)

Decisions, and the reason for each:

| Decision | Why |
|---|---|
| `tests/` holds every Playwright spec; a `CheckGroupV2` beside them uses `testMatch` | This is the CLI feature for "pick up new tests on deploy". No per-test wiring to forget. |
| `tests/browser/` and `tests/multistep/` | The PokéAPI test never opens a browser. As a Multistep check it is billed as API runs and shows each request. The folder name makes the choice obvious for the next test. |
| One function, `createApiChecksFromJson()`, called from a `.check.ts` file | The customer asked for a reusable function. It takes the file, the list key, the group and the secret's name. |
| Logical ids come from the entry's `id`, not its position | Reordering the JSON must not delete and recreate checks (and lose their history). |
| The function validates the JSON and throws with the entry's position | A typo should fail the deploy with a readable message, not create a check that fails at 3 am. |
| Token as a Checkly secret, referenced as `{{USER_API_TOKEN}}` | Never in git. Added with `npx checkly env add USER_API_TOKEN --secret`, which prompts with hidden input. |
| Email channel listed once in `checkly.config.ts` → `checks.alertChannels` | "If any check fails" should cover checks added later, in a group or not. It also sidesteps the `CheckGroupV2` rule that group channels only apply when the group sets an escalation policy. |
| Runtime pinned to `2026.04` | The tests were verified against Playwright 1.58.2. An account default that changes later should not change how they run. |
| Two locations, Frankfurt and N. Virginia | One retry in another location needs a second location to retry from. |

### Offline check before asking for any account access

`npx checkly validate` needs a login. Before involving an account, the project was loaded with the CLI's own config
loader and parser (the same calls `validate` makes) to print what a deploy would create:

```
check-group (2)                 api-checks, playwright-checks
check (5)                       users-42, users-64, users-28            API         every 10 min   group api-checks
                                tests/multistep/pokeapi.spec.ts          MULTI_STEP  every 30 min   group playwright-checks
                                tests/browser/automation-exercise.spec.ts BROWSER    every 30 min   group playwright-checks
alert-channel (1)               email-raccoon
alert-channel-subscription (5)  one per check -> email-raccoon
```

Each API check carries `Authorization: Bearer {{USER_API_TOKEN}}` and three assertions (status 200, `$.id`, `$.name`).
`npx tsc --noEmit` passes.

### What could not be checked without credentials

- The profile API answers `401 Missing Authorization header` without a token (0.3 s, so the service was awake). The
  shape of a successful response, and therefore the `$.id` / `$.name` paths, still has to be confirmed with the token.
- Everything that only shows on Checkly: the run from an EU location (consent dialog), the Multistep run, the secret
  being filled in.

The token was deliberately not written into any file or command by the tooling. It goes in once, by hand, through the
CLI's hidden prompt.

## 6. Verifying on Checkly (1:21 pm)

After `npx checkly login`:

```
$ npx checkly validate
✔ Your project is valid.
```

```
$ npx checkly deploy --preview
  + EmailAlertChannel  email-raccoon                              alert-channels.ts
  + BrowserCheck       tests/browser/automation-exercise.spec.ts  tests/playwright.group.check.ts
  + MultiStepCheck     tests/multistep/pokeapi.spec.ts            tests/playwright.group.check.ts
  + ApiCheck           users-28                                   api-checks/create-api-checks.ts
  + ApiCheck           users-42                                   api-checks/create-api-checks.ts
  + ApiCheck           users-64                                   api-checks/create-api-checks.ts
  + CheckGroupV2       api-checks                                 api-checks/user-profiles.check.ts
  + CheckGroupV2       playwright-checks                          tests/playwright.group.check.ts
8 to create, 0 unchanged
```

This matches the offline check in step 5. The preview changes nothing in the account.

### The two Playwright checks, on Checkly's infrastructure

`npx checkly test` runs the checks on Checkly without deploying them. Four runs, both locations:

| Run | Location | Browser check | Multistep check |
|---|---|---|---|
| 1 | eu-central-1 | ✔ 11s | ✔ 4s |
| 2 | us-east-1 | ✔ 9s | ✔ 4s |
| 3 | eu-central-1 | ✔ 10s | ✔ 4s |
| 4 | eu-central-1 | ✔ 11s | ✔ 4s |

The EU runs matter most: that is where the consent dialog can appear, and it could not be exercised from a US laptop.

### The API checks without the secret: the failure the customer would see

The first full run was made before the token was stored, on purpose. It shows what a missing secret looks like, which
is the most likely first-day mistake:

```
✖ Tina Johnson profile (id 28) (335ms)
    GET https://jsonmap-faiy.onrender.com/api/v1/items/user28
      Authorization: *********
    Status Code: 401 Unauthorized
    Body: Unknown format - should be Bearer <API_KEY>
    ✖ status code equals target "200". Received: 401.
    ✖ JSON body property "$.id" equals target "28".
    ✖ JSON body property "$.name" equals target "Tina Johnson".
```

Two useful things in that output: the Authorization header is masked in the result, and all three assertions are
evaluated and reported. The README's troubleshooting section describes exactly this case.

### Storing the secret, and a stumble worth learning from (1:24 pm)

The token was stored with `npx checkly env add USER_API_TOKEN --secret`, typed at the hidden prompt. The API checks
still failed, but with a different body:

```
before the secret existed:   401   Unknown format - should be Bearer <API_KEY>
after it was stored:         401   Unknown API key
```

The change in wording is the clue: the header now has the right format, so the secret is being filled in, but the
value is not a key the API knows. A secret cannot be read back, so its **shape** was checked instead with a throwaway
test run on Checkly that compared `process.env.USER_API_TOKEN` against the expected format and reported only the
differences:

```
-   "length": 36,
-   "looksLikeUuid": true,
+   "length": 9,
+   "looksLikeUuid": false,
```

The wrong value had been pasted. It was replaced with `npx checkly env update USER_API_TOKEN --secret` (`env add`
refuses when the key already exists), and the throwaway test was deleted.

This is exactly the mistake a customer could make, especially since their message writes the token as
`Bearer <value>`. Two changes came out of it:

- The README now says to paste only the 36-character value, without the word `Bearer`.
- The troubleshooting section explains the two different 401 bodies and what each one means.

### The API checks with the right secret

```
✔ John Doe profile (id 42) (251ms)
    Status Code: 200 OK
    Body: {"id":42,"name":"John Doe","profile_url":"https://jsonmap-faiy.onrender.com/api/v1/items/user42"}
    ✔ status code equals target "200". Received: 200.
    ✔ JSON body property "$.id" equals target "42". Received: 42.
    ✔ JSON body property "$.name" equals target "John Doe". Received: John Doe.
✔ Ruby Smith profile (id 64) (259ms)
✔ Tina Johnson profile (id 28) (267ms)
3 passed, 3 total
```

The response shape confirms the `$.id` and `$.name` paths that were assumed in step 5.

### A negative test: can these checks fail?

A check that cannot fail is not monitoring anything. One name in `users.json` was changed on purpose
(`John Doe` → `John Doh`), the check was run, and the file was restored:

```
✔ status code equals target "200". Received: 200.
✔ JSON body property "$.id" equals target "42". Received: 42.
✖ JSON body property "$.name" equals target "John Doh". Received: John Doe.
1 failed, 1 total
```

### Final run: all five checks, both locations (1:27 pm)

```
$ npx checkly test --location eu-central-1          $ npx checkly test --location us-east-1
  ✔ John Doe profile (id 42) (233ms)                  ✔ John Doe profile (id 42) (176ms)
  ✔ Ruby Smith profile (id 64) (167ms)                ✔ Ruby Smith profile (id 64) (163ms)
  ✔ Tina Johnson profile (id 28) (340ms)              ✔ Tina Johnson profile (id 28) (90ms)
  ✔ browser/automation-exercise.spec.ts (11s)         ✔ browser/automation-exercise.spec.ts (11s)
  ✔ multistep/pokeapi.spec.ts (4s)                    ✔ multistep/pokeapi.spec.ts (4s)
5 passed, 5 total                                   5 passed, 5 total
```

Counting these test runs: the Browser and Multistep checks passed 6 times out of 6, and the API checks 3 times out
of 3 once the correct secret was in place.

### A real deploy, read back through the CLI (1:38 pm)

Testing and previewing leave one gap: nothing proves the deployed result until it is deployed. With the account
owner's go-ahead the project was deployed to a test account and read back.

```
$ npx checkly deploy --force
Successfully deployed project "Synthetics"

$ npx checkly alert-channels get 501993
raccoon@checklyhq.com
Type:            email
Enabled events:  failure, recovery
Subscriptions:   5          <- every check, as intended

$ npx checkly checks run --check-id <...>      # run the deployed checks now, with their real alerting rules
$ npx checkly checks list
✔ 5 passing    (5 total checks)
John Doe profile (id 42)             API         passing   10m
Ruby Smith profile (id 64)           API         passing   10m
Tina Johnson profile (id 28)         API         passing   10m
browser/automation-exercise.spec.ts  BROWSER     passing   30m
multistep/pokeapi.spec.ts            MULTI_STEP  passing   30m

$ npx checkly alert-channels logs 501993
No alert channel logs found.                   <- nothing failed, so nothing was sent
```

The two API checks that ran first got their status from Checkly's own scheduler, not from a manual run, which
confirms the schedule works as well.

The test account was cleaned up after the read-back (`npx checkly destroy`), then the project was deployed once more
at 1:44 pm to capture what the customer would see in the dashboard:

![The Checkly dashboard: the groups "API checks" and "Playwright checks", all five checks passing](checkly-dashboard.png)

### A fresh clone, the way the customer (or a reviewer) would start

```
$ git clone https://github.com/douglasmonsky/checkly-synthetics.git && cd checkly-synthetics
$ npm ci                      added 245 packages
$ npm run typecheck           ok
$ npx checkly validate        ✔ Your project is valid.
$ npx checkly test --list     5 checks listed in 2 groups
$ npx checkly deploy --preview
No changes. All 8 resources in the account match your code.
```

The last line is the point of monitoring as code: the repository and the account agree, and a deploy from a clean
checkout changes nothing.

## 7. A review pass before sending (2:00 pm)

With everything green, the repository went through one more review: every claim in the README was read against the
code and against the CLI's own source (`node_modules/checkly`), the way a second engineer would review a reply before
it goes to a customer. A passing setup can still tell the customer something that is not quite true.

| Found | Fix |
|---|---|
| The README said to raise `maxResponseTime` in `create-api-checks.ts`, but the file never set it (it relied on the default) | The limits are now named constants in that file, so the instruction works as written |
| "Retried once from the other location" and "alert on the first failure" were true only as defaults: the CLI's default retry, and the account's global alert settings | Both are now written out in `checkly.config.ts` (`retryStrategy`, `alertEscalationPolicy`), so the behaviour does not depend on account settings |
| "Each check runs from Frankfurt and N. Virginia" read as if every run used both. Runs alternate between locations unless `runParallel` is set | Reworded |
| "Nothing else to register" was missing a caveat: a spec outside `tests/browser/` and `tests/multistep/` matches neither pattern and is ignored | Said so in the README |
| The billing note for Multistep checks had no source | Checked against the pricing page ("Each request counts as one run") and linked |
| A comment said `logicalId` matches "the repo" to the project | Corrected: it identifies the project between deploys |
| A note about a local `playwright install` hang, and a detail about the token's length | Removed from the README: neither helps the customer |
| `.gitignore` allowed a `.env.example` that does not exist | Removed |

Re-checked after the changes:

```
$ npm run typecheck                          ok
$ npx checkly validate                       ✔ Your project is valid.
$ npx checkly test                           5 passed, 5 total   (eu-central-1)
$ npx checkly test --location us-east-1      5 passed, 5 total
$ npx checkly deploy --preview               8 to create, 0 unchanged
```

An offline parse of the project confirms each of the five checks now carries the retry rule (single retry, other
location) and the alert rule (run based, threshold 1), and is still subscribed to the email channel.

Because the configuration changed, the final commit was deployed and read back once more (2:08 pm), then removed:

```
$ npx checkly deploy --force                  Successfully deployed project "Synthetics"
$ npx checkly checks get <id> --output json   # one of the API checks
retryStrategy:           SINGLE_RETRY, sameRegion false, baseBackoffSeconds 0
alertSettings:           RUN_BASED, failedRunThreshold 1
useGlobalAlertSettings:  false
maxResponseTime:         20000
$ npx checkly alert-channels list             raccoon@checklyhq.com   SUBS 5
$ npx checkly checks run --tags cli           5 check sessions completed: 5 passed.
```

## 8. What was verified, and what was not

| Claim | How it was verified |
|---|---|
| Both Playwright tests pass | 10 local runs in a row (Browser test), then 6 runs on Checkly across two locations |
| New specs are picked up without wiring | The throwaway `zz-diag.spec.ts` dropped into `tests/multistep/` ran as a check with no other change |
| API checks are generated from the JSON | Deploy preview lists `users-28`, `users-42`, `users-64`; editing the file changed the check's name and assertion |
| Assertions: 200, id and name match | Passing run above, plus the negative test |
| The token is not in the repo | It was never written to a file; `git grep` for it over the history finds nothing |
| Two groups, email channel on every check | Offline parse, deploy preview, then a real deploy read back: 5 subscriptions on the email channel |
| The repo works from a clean checkout | Fresh clone, `npm ci`, validate, and a deploy preview reporting no changes |
| Retry and alert rules are in code, not defaults | Offline parse, then the final commit deployed and read back: single retry in the other location, alert on the first failed run, 5 subscriptions, 5 of 5 passing |
| Not verified | A real alert email. No check failed while deployed, and forcing a failure would have sent mail to the customer's address. The channel's events and subscriptions were read back instead. Since tested with my own address: see section 9. |

## 9. After submission (Sunday 6 December 2026)

Two follow-ups, added after the challenge was submitted. Everything above is unchanged.

### The alert email, now tested with my own address (8:39 pm)

Section 8 left one row as not verified: a real alert email. The repo alerts to the customer's address, so forcing a
failure there would have emailed them. In hindsight the fix was simple: test the same alerting against my own
address. I did that afterwards, in a separate throwaway project on my own account, not in this repo.

The setup matched this repo's alerting: single retry, alert on the first failed run, an email channel with failure and
recovery on. One API check was made to fail on purpose (asserting status 418 against a real 200), then to pass.

```
$ npx checkly deploy --force                  Successfully deployed project "Alert email test"   (8:39:36 pm)
$ npx checkly checks run --check-id …         1 failed; the retry in the other location failed too
$ npx checkly alert-channels logs 525495      No alert channel logs found                         (15 s later: too early)
$ npx checkly alert-channels logs 525495      2026-12-07 01:40:09 UTC  success  email  Email is sent successfully
$ EXPECT_STATUS=200 npx checkly deploy --force && npx checkly checks run --check-id …   1 passed
$ npx checkly alert-channels logs 525495      2026-12-07 01:41:22 UTC  success  email  Email is sent successfully
$ npx checkly destroy --force                 All resources of "Alert email test" deleted          (8:42:02 pm)
```

Result: the alerting path in this repo works. The failure email was sent about 26 s after the failing run, and the
recovery email about 5 s after the passing run. Checkly's log proves the emails were sent; it does not prove delivery,
which is an inbox check. One practical note: read the channel log a minute after the run, not straight away.

This repo's channel still points to the customer's address, as the challenge asked.

### Why I didn't check for Checkly's MCP server

I worked the whole challenge through the Checkly CLI and never stopped to ask whether Checkly had an MCP server or a
plugin for AI agents. The job looked straightforward: a CLI project, two flaky tests and some monitoring as code, and
the CLI covered every step. So I didn't think to look. That was a miss, not a decision. Checkly's MCP server launched
on 25 June 2026, and its plugin (the MCP server plus two skills, one of them Playwright guidance for agents) was
already in the Anthropic plugin directory.

What it would have made easier, and what I did instead:

| Step | What I did (CLI) | What the MCP server or plugin offers |
|---|---|---|
| Fixing the flaky tests | Read the docs by hand, reproduced, many local and Checkly runs | A Playwright skill written by Checkly for agents, loaded before the fix |
| Reading the deployed account back | `checks list`, `checks get --output json`, `alert-channels get/list` | Ask in plain words whether the deployed settings match the code |
| Triage of a failure | Read the error from `checks get` | Error groups and Checkly's root cause analysis |
| Proving an alert email was sent | `alert-channels logs` (above) | No alert-channel log tool, so no help here |
| Deploying | `npx checkly deploy`, fresh-clone preview | Nothing: the MCP server does not deploy from local files |

So it would not have changed the build or the deploy, and the CLI output in this log stays the record. It would have
made the read-backs quicker, and the Playwright skill could have shortened the fixes. Next time, the first step on an
unfamiliar product is to check whether the vendor ships an MCP server, skills or a plugin.

Sources: https://www.checklyhq.com/docs/ai/mcp-server.md, https://www.checklyhq.com/docs/ai/mcp-server/tools.md,
https://www.checklyhq.com/docs/ai/plugin.md, https://www.checklyhq.com/changelog/checkly-mcp-server/
