# Checkly synthetics

Your whole monitoring setup as code, run with the [Checkly CLI](https://www.checklyhq.com/docs/cli/overview/).

| You asked for | Where it lives |
|---|---|
| One folder for all Playwright tests, picked up on deploy | [`tests/`](tests) |
| API checks generated from a JSON file by a reusable function | [`api-checks/`](api-checks) |
| The bearer token kept out of the code | A secret in Checkly named `USER_API_TOKEN` |
| Two check groups | **Playwright checks** and **API checks** |
| An email when a check fails | [`alert-channels.ts`](alert-channels.ts) → douglas.monsky@gmail.com |
| Everything in git | This repo |

## Get it running

You need Node.js 22.13 or newer and a Checkly account.

```bash
npm install
```

```bash
npx checkly login
```

Store the API token as a secret. Leave the value off the command: the CLI asks for it with hidden input, so it stays
out of your shell history. Paste only the token itself, without the word `Bearer`; the checks add that.

```bash
npx checkly env add USER_API_TOKEN --secret
```

Run every check once on Checkly, without deploying anything or sending any alerts:

```bash
npx checkly test
```

When that is green, see what a deploy would change, then deploy:

```bash
npx checkly deploy --preview
```

```bash
npx checkly deploy
```

From then on the checks run on their schedule and email you when one fails and again when it recovers.

## What's in here

```
checkly.config.ts              Project settings and defaults for every check
alert-channels.ts              The email alert
tests/                         ALL Playwright tests live here
  playwright.group.check.ts      Group "Playwright checks": picks up the specs below
  browser/                       *.spec.ts here become Browser checks
    automation-exercise.spec.ts
  multistep/                     *.spec.ts here become Multistep checks
    pokeapi.spec.ts
api-checks/
  users.json                     The list the API checks are generated from
  create-api-checks.ts           The reusable function
  user-profiles.check.ts         Group "API checks": calls the function for users.json
```

Deployed, that is five checks in two groups:

| Group | Check | Type | Runs |
|---|---|---|---|
| Playwright checks | `browser/automation-exercise.spec.ts` | Browser | every 30 min |
| Playwright checks | `multistep/pokeapi.spec.ts` | Multistep | every 30 min |
| API checks | John Doe profile (id 42) | API | every 10 min |
| API checks | Ruby Smith profile (id 64) | API | every 10 min |
| API checks | Tina Johnson profile (id 28) | API | every 10 min |

Runs alternate between Frankfurt (`eu-central-1`) and N. Virginia (`us-east-1`), and a failed run is retried from the
other one.

This is what the deployed project looks like in Checkly:

![The Checkly dashboard after a deploy: the groups "API checks" and "Playwright checks", all five checks passing](docs/checkly-dashboard.png)

## Add a Playwright check

Drop a `.spec.ts` file into `tests/browser/` or `tests/multistep/` and deploy. There is nothing else to register: the
group in [`tests/playwright.group.check.ts`](tests/playwright.group.check.ts) matches files by pattern, and the check is
named after the file. A spec anywhere else, including directly in `tests/`, is not picked up.

| Your test... | Put it in | Why |
|---|---|---|
| opens a page (`page`) | `tests/browser/` | Runs in a real browser, with a trace, video and screenshots on failure |
| only calls APIs (`request`) | `tests/multistep/` | No browser is started. Checkly [bills it](https://www.checklyhq.com/pricing/) as API check runs (one per request) instead of a browser run, and the result shows each request and response |

Your PokéAPI test only makes API requests, which is why it sits in `multistep/`. If you would rather keep everything as
Browser checks, move it to `browser/`; it passes there too.

To try a test on your own machine first (Node.js 24 is the safest choice: it is the version Checkly's runtime uses):

```bash
npx playwright install chromium
```

```bash
npm run test:local
```

## Add an API check

Add an entry to [`api-checks/users.json`](api-checks/users.json) and deploy:

```json
{ "id": 77, "name": "Sam Lee", "profile_url": "https://jsonmap-faiy.onrender.com/api/v1/items/user77" }
```

Each entry becomes one API check that sends `Authorization: Bearer <token>` to `profile_url` and passes when:

- the status code is `200`
- the `id` in the response equals the `id` in the file
- the `name` in the response equals the `name` in the file

Removing an entry removes its check on the next deploy. Checks are matched by `id`, so reordering the file changes
nothing. The function stops the deploy with a clear message if an entry is missing a field, has an invalid URL, or
repeats an `id`.

**Another JSON file?** The function is reusable. Call it again in a `.check.ts` file:

```ts
createApiChecksFromJson({
  jsonFile: path.join(__dirname, 'admins.json'),
  listKey: 'admins',
  group: apiGroup,
  tokenVariable: 'USER_API_TOKEN',
})
```

## The API token

The token is not in this repo and should never be. The checks send `Bearer {{USER_API_TOKEN}}`, and Checkly fills in
the value when a check runs. Because it is stored as a
[secret](https://www.checklyhq.com/docs/platform/secrets/), it is never shown again in the UI, the logs, the CLI or the
API.

> [!IMPORTANT]
> The token was sent to us in a chat message in plain text. Please treat it as exposed: issue a new one, then store the
> new one with `npx checkly env update USER_API_TOKEN --secret`.

## Alerts

Every check in the project, including any you add later, is subscribed to the email channel in
[`alert-channels.ts`](alert-channels.ts) through `alertChannels` in [`checkly.config.ts`](checkly.config.ts). You get
one email when a check fails and one when it recovers.

A failed run is retried once, straight away, from the other location before it counts as a failure, so a single
network blip does not email you. The first run that still fails after its retry sends the email. Both rules are
written out in `checkly.config.ts` (`retryStrategy` and `alertEscalationPolicy`).

To add Slack, PagerDuty, SMS or a webhook, define the channel in `alert-channels.ts` and add it to the `alertChannels`
list in `checkly.config.ts`.

## What was wrong with the two tests

Both failed for reasons in the test code, not in Checkly. The commit history shows each fix as a diff against the files
as you sent them.

**PokéAPI test** failed every time with `apiRequestContext.get: Invalid URL`.

| Problem | Fix |
|---|---|
| `pokemonForm.forms.url` — `forms` is a list, so this was `undefined` and the next request had no URL | `forms[0].url` |
| `types[0].type` is an object (`{ name, url }`), so comparing it with `'electric'` could never pass | `types[0].type.name` |
| `expect(response).toBeOK()` without `await` — the check had not finished when the test moved on | `await expect(response).toBeOK()` |

**Automation Exercise test** failed in different places from run to run.

| Problem | Fix |
|---|---|
| The site shows Google ads. Sometimes a full-screen ad swallows the click on **Products**: the URL becomes `/#google_vignette` and the page never changes | Block the ad hosts with `page.route()` |
| **Add to cart** was clicked while the page was still loading, before the site had attached its click handler, so nothing happened | Wait for the page to finish loading (`page.waitForURL`) |
| `getByRole('link', { name: 'Continue Shopping' })` — it is a button | `getByRole('button', ...)` |
| `getByRole('link', { name: 'Cart' })` also matches **View Cart** | Scope it to the page header |
| `'Register / Signup'` — the link in the checkout dialog reads **Register / Login** | Use the real text |
| `expect(searchBar).toBeVisible;` — no `()` and no `await`, so it checked nothing | `await expect(...).toBeVisible()` |
| `consentButton.isVisible()` looks once, straight away. The consent dialog appears a moment later, and only in some regions | `page.addLocatorHandler()` clicks it whenever it appears |

## Everyday commands

| Command | What it does |
|---|---|
| `npx checkly test` | Runs all checks once on Checkly. Nothing is deployed, no alerts are sent |
| `npx checkly test --grep "John"` | Runs only the checks whose name matches |
| `npx checkly test --tags api` | Runs only the checks with a tag (`api`, `playwright`) |
| `npx checkly deploy --preview` | Shows what a deploy would create, change or delete |
| `npx checkly deploy` | Deploys. Checks whose files you removed are deleted |
| `npx checkly env ls` | Lists your variables (secret values stay hidden) |
| `npm run typecheck` | Type-checks the project |

## Settings you may want to change

| Setting | File | Now |
|---|---|---|
| Locations | `checkly.config.ts` → `checks.locations` | Frankfurt and N. Virginia |
| How often the Playwright checks run | `tests/playwright.group.check.ts` | every 30 min |
| How often the API checks run | `api-checks/user-profiles.check.ts` | every 10 min |
| Alert address | `alert-channels.ts` | douglas.monsky@gmail.com |
| Retries, and how soon to alert | `checkly.config.ts` → `retryStrategy`, `alertEscalationPolicy` | one retry, alert on the first failed run |
| How slow an API response may be | `api-checks/create-api-checks.ts` → `MAX_RESPONSE_TIME` | 20 seconds |
| Runtime (Node.js and Playwright versions) | `checkly.config.ts` → `checks.runtimeId` | `2026.04` (Playwright 1.58.2) |

## If something fails

- **An API check returns 401.** Look at the response body in the result. `Unknown format - should be Bearer <API_KEY>`
  means the `USER_API_TOKEN` secret does not exist yet (`npx checkly env ls` lists what does). `Unknown API key` means
  it exists but holds the wrong value, for example with `Bearer` pasted in front. Set it again with
  `npx checkly env update USER_API_TOKEN --secret`.
- **An API check is slow or times out on its first run.** The profile API is hosted on Render, where an idle service
  can take a while to wake up. The automatic retry usually covers it. If it keeps happening, raise `MAX_RESPONSE_TIME` in
  `api-checks/create-api-checks.ts` (20 seconds now; Checkly allows up to 30).
- **A Playwright check fails.** Open the failed run in Checkly: Browser checks come with a trace, a video and
  screenshots, and Multistep checks show each step's request and response.
- **Anything else.** Reply to our chat with the link to the failed run and we will take a look.
