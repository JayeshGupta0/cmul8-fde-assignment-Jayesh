# CMUL8 · Campus help desk

**Forward Deployed Engineer (FDE) · Entry-level take-home**

You are working directly with Riya, who runs a campus help desk. Turn her message into a small working app. Explain your choices to Riya and to the engineer who will maintain it.

> Yesterday two volunteers went to fix the same printer. We have identical printers in different rooms. People leave the queue open all morning. At shift change, I need to see what is still waiting, who is working on what and how the last person fixed a problem. Please keep finished jobs around.

**Submit two links in one reply:** your working live app and a 15-minute narrated screen recording. No pull request, repository invitation or review round is required.

[Read the two-page assignment PDF](CMUL8-FDE-Assignment.pdf)

## 1. Start from this repository

1. Select **Use this template → Create a new repository**. Make a private copy in your account and clone it with Git.
2. Read the client message and inspect the starter. Identify two clues that affect your design. Decide what you would ask Riya and what you will assume.
3. Build in your copy. Use a coding agent for at least one step. Make meaningful commits as you work and push them to your copy. Save an example of an agent suggestion you checked.

## 2. Run the starter

Use Node.js 22.13+ or 24 LTS with built-in SQLite. No package installation is needed.

```sh
node server.mjs
```

Open http://127.0.0.1:3030. You should see four sample tickets. A SQLite experimental warning is normal on some Node versions. Refresh after HTML edits. Restart Node after server edits.

- `index.html` renders the queue. `server.mjs` serves the page and creates `desk.sqlite` locally.
- `GET /tickets` returns tickets with an ID, title and owner. A null owner means unclaimed. Ticket #2 already belongs to Mira.
- `POST /claim` reads JSON but deliberately returns 501 until you implement it. Choose the other routes and fields.
- If you change the schema, document how to start from a fresh copy. For a clean local demo, stop Node and rename the database to an unused backup name.

## 3. Build the volunteer workflow

| Capability | What Riya should be able to do |
| --- | --- |
| Report a problem | Enter a title and room. Reject empty or whitespace-only input. Give each report its own ID, even when titles match. |
| Claim work | Enter a volunteer name and claim an open ticket. Show the owner. The first successful claim must stand, even from two open tabs. |
| Resolve a ticket | Move an in-progress ticket to resolved with a required resolution note. Keep the owner and note visible. Prevent repeat claims and repeat resolution. |
| Manage the queue | Filter by Open, In progress or Resolved. Provide an All view and show accurate totals for each status across the whole queue. |

Treat the unowned sample rows as open and Mira’s row as in progress. Use a placeholder for missing sample rooms. Keep the same ticket IDs.

Build the page, server routes and database writes. Validate input on the server and show useful errors. Use fictional data. Manual refresh is fine. Skip sign-in and live updates.

## 4. Deploy and check the full app

Use Vercel or another host. You may adapt the starter's server and database for your host. Deploy the frontend, backend and persistent storage. The starter's local SQLite file is for local development. On Vercel, use a hosted database such as [Turso](https://vercel.com/marketplace/tursocloud/database). Keep secrets in server-side environment variables and out of Git, browser code and recordings.

1. Open the live URL in a private browser window without your hosting account. A reviewer must be able to use the app without signing in or installing anything.
2. Create a ticket. Open the same URL in a second browser session and verify that the ticket appears. Try competing claims from two tabs. Confirm the first owner stays assigned.
3. Resolve the ticket, redeploy the app and check that the same ID, owner and resolution note remain. Keep the app available for evaluation.

## 5. Record a 15-minute walkthrough

Show your screen and narrate in your own words. Use the deployed app, your code and Git history. A webcam is optional.

| Time | What to explain |
| --- | --- |
| 0–2 min | Explain Riya’s problem, two clues, your questions and the assumptions you made. |
| 2–5 min | Demo all four features on the live URL. Show a failed claim or invalid input and the message the volunteer sees. |
| 5–8 min | Trace one click through the request, server checks, database write, response and screen update. Explain how you prevent duplicate claims. |
| 8–10 min | Show your Git commits and one coding agent suggestion. Explain how you checked it and what you kept or changed. |
| 10–13 min | Explain how you deployed the app, where data lives and what changed from local development. Show evidence that the same ticket survived redeployment. |
| 13–15 min | Explain one issue you found, how you adjusted your approach and what you would improve next. Summarize the result for Riya. |

## 6. Send one reply

Reply privately through the original channel. Include only these two links:

- **Live app:** the working URL, accessible without login.
- **15-minute video:** a recording link the reviewer can open, for example Google Drive or Loom.

Check both links before sending. Show the code and Git history in the video. Keep your repository private.

## 7. Implementation & setup notes

- **Local run:** `node server.mjs` (uses `desk.sqlite` via `node:sqlite`, or Turso if `TURSO_DATABASE_URL` is set).
- **Fresh local database:** stop Node, rename or delete `desk.sqlite`, and run `npm run db:init` (or `node server.mjs`). This recreates the `tickets` schema (`id`, `title`, `room`, `status`, `owner`, `resolution_note`, `created_at`, `resolved_at`) and seeds the 4 starter rows once.
- **Turso + Vercel deployment:**
  1. Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in your environment (see `.env.example`) and run `npm run db:init` once to create the table and seed the starter rows.
  2. Add `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` as Vercel project environment variables and deploy. The `api/` functions (`api/tickets.js`, `api/claim.js`, `api/resolve.js`) handle `/api/*` and `vercel.json` rewrites `/tickets`, `/claim`, and `/resolve`.

