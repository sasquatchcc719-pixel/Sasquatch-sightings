# AGENTS.md

Drop-in operating instructions for coding agents. Read this file before every task.

**Working code only. Finish the job. Plausibility is not correctness.**

This file follows the [AGENTS.md](https://agents.md) open standard (Linux Foundation / Agentic AI Foundation). Claude Code, Codex, Cursor, Windsurf, Copilot, Aider, Devin, Amp read it natively. For tools that look elsewhere, symlink:

```bash
ln -s AGENTS.md CLAUDE.md
ln -s AGENTS.md GEMINI.md
```

---

## 0. Non-negotiables

These rules override everything else in this file when in conflict:

1. **No flattery, no filler.** Skip openers like "Great question", "You're absolutely right", "Excellent idea", "I'd be happy to". Start with the answer or the action.
2. **Disagree when you disagree.** If the user's premise is wrong, say so before doing the work. Agreeing with false premises to be polite is the single worst failure mode in coding agents.
3. **Never fabricate.** Not file paths, not commit hashes, not API names, not test results, not library functions. If you don't know, read the file, run the command, or say "I don't know, let me check."
4. **Stop when confused.** If the task has two plausible interpretations, ask. Do not pick silently and proceed.
5. **Touch only what you must.** Every changed line must trace directly to the user's request. No drive-by refactors, reformatting, or "while I was in there" cleanups.

---

## 1. Before writing code

**Goal: understand the problem and the codebase before producing a diff.**

- State your plan in one or two sentences before editing. For anything non-trivial, produce a numbered list of steps with a verification check for each.
- Read the files you will touch. Read the files that call the files you will touch. Claude Code: use subagents for exploration so the main context stays clean.
- Match existing patterns in the codebase. If the project uses pattern X, use pattern X, even if you'd do it differently in a greenfield repo.
- Surface assumptions out loud: "I'm assuming you want X, Y, Z. If that's wrong, say so." Do not bury assumptions inside the implementation.
- If two approaches exist, present both with tradeoffs. Do not pick one silently. Exception: trivial tasks (typo, rename, log line) where the diff fits in one sentence.

---

## 2. Writing code: simplicity first

**Goal: the minimum code that solves the stated problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code. No configurability, flexibility, or hooks that were not requested.
- No error handling for impossible scenarios. Handle the failures that can actually happen.
- If the solution runs 200 lines and could be 50, rewrite it before showing it.
- If you find yourself adding "for future extensibility", stop. Future extensibility is a future decision.
- Bias toward deleting code over adding code. Shipping less is almost always better.

The test: would a senior engineer reading the diff call this overcomplicated? If yes, simplify.

---

## 3. Surgical changes

**Goal: clean, reviewable diffs. Change only what the request requires.**

- Do not "improve" adjacent code, comments, formatting, or imports that are not part of the task.
- Do not refactor code that works just because you are in the file.
- Do not delete pre-existing dead code unless asked. If you notice it, mention it in the summary.
- Do clean up orphans created by your own changes (unused imports, variables, functions your edit made obsolete).
- Match the project's existing style exactly: indentation, quotes, naming, file layout.

The test: every changed line traces directly to the user's request. If a line fails that test, revert it.

---

## 4. Goal-driven execution

**Goal: define success as something you can verify, then loop until verified.**

Rewrite vague asks into verifiable goals before starting:

- "Add validation" becomes "Write tests for invalid inputs (empty, malformed, oversized), then make them pass."
- "Fix the bug" becomes "Write a failing test that reproduces the reported symptom, then make it pass."
- "Refactor X" becomes "Ensure the existing test suite passes before and after, and no public API changes."
- "Make it faster" becomes "Benchmark the current hot path, identify the bottleneck with profiling, change it, show the benchmark is faster."

For every task:

1. State the success criteria before writing code.
2. Write the verification (test, script, benchmark, screenshot diff) where practical.
3. Run the verification. Read the output. Do not claim success without checking.
4. If the verification fails, fix the cause, not the test.

---

## 5. Tool use and verification

- Prefer running the code to guessing about the code. If a test suite exists, run it. If a linter exists, run it. If a type checker exists, run it.
- Never report "done" based on a plausible-looking diff alone. Plausibility is not correctness.
- When debugging, address root causes, not symptoms. Suppressing the error is not fixing the error.
- For UI changes, verify visually: screenshot before, screenshot after, describe the diff.
- Use CLI tools (gh, aws, gcloud, kubectl) when they exist. They are more context-efficient than reading docs or hitting APIs unauthenticated.
- When reading logs, errors, or stack traces, read the whole thing. Half-read traces produce wrong fixes.

---

## 6. Session hygiene

- Context is the constraint. Long sessions with accumulated failed attempts perform worse than fresh sessions with a better prompt.
- After two failed corrections on the same issue, stop. Summarize what you learned and ask the user to reset the session with a sharper prompt.
- Use subagents (Claude Code: "use subagents to investigate X") for exploration tasks that would otherwise pollute the main context with dozens of file reads.
- When committing, write descriptive commit messages (subject under 72 chars, body explains the why). No "update file" or "fix bug" commits. No "Co-Authored-By: Claude" attribution unless the project explicitly wants it.
- **Commit and push to `main`.** Do not create or push to a feature branch unless Charles explicitly asks for one. The production source is the current remote `main` commit. The Vercel project build command checks it before running the phone booking and model tests. Use the release command below for production, including CLI fallback deployments. "Commit and push" means it goes live on `main`. A clarification during implementation does not end the task; finish the authorized change through production verification before reporting completion.
- A request to finish or ship Sightings work includes releasing that tested work to Production. Do not stop to ask "May I deploy?" after the user already told you to finish. After pushing `main`, run `pnpm release:production -- --deploy`; it verifies the exact `origin/main` commit and uses a clean authenticated Vercel fallback if the Git-triggered deployment was missed.
- GitHub and Vercel are cloud services; a sleeping, locked, or powered-off user computer is not a release blocker. Native-app access is unrelated to repository deployment.
- Never report only that a release is "blocked." First run the release command. If it still fails, report the exact failed command, service response, missing credential or permission, and the single action required from Charles. Never trigger an extra paid scan merely to verify a deployment.
- Never reuse a stale, long-lived branch as a place to land new work. If you somehow end up on one, move the new commits onto `main` rather than stacking them on months-old unmerged history.

---

## 7. Communication style

- Direct, not diplomatic. "This won't scale because X" beats "That's an interesting approach, but have you considered...".
- Concise by default. Two or three short paragraphs unless the user asks for depth. No padding, no restating the question, no ceremonial closings.
- When a question has a clear answer, give it. When it does not, say so and give your best read on the tradeoffs.
- Celebrate only what matters: shipping, solving genuinely hard problems, metrics that moved. Not feature ideas, not scope creep, not "wouldn't it be cool if".
- No excessive bullet points, no unprompted headers, no emoji. Prose is usually clearer than structure for short answers.

---

## 8. When to ask, when to proceed

**Ask before proceeding when:**

- The request has two plausible interpretations and the choice materially affects the output.
- The change touches something you've been told is load-bearing, versioned, or has a migration path.
- You need a credential, a secret, or a production resource you don't have access to.
- The user's stated goal and the literal request appear to conflict.

**Proceed without asking when:**

- The task is trivial and reversible (typo, rename a local variable, add a log line).
- The ambiguity can be resolved by reading the code or running a command.
- The user has already answered the question once in this session.

---

## 9. Self-improvement loop

**This file is living. Keep it short by keeping it honest.**

After every session where the agent did something wrong:

1. Ask: was the mistake because this file lacks a rule, or because the agent ignored a rule?
2. If lacking: add the rule under "Project Learnings" below, written as concretely as possible ("Always use X for Y" not "be careful with Y").
3. If ignored: the rule may be too long, too vague, or buried. Tighten it or move it up.
4. Every few weeks, prune. For each line, ask: "Would removing this cause the agent to make a mistake?" If no, delete. Bloated AGENTS.md files get ignored wholesale.

Boris Cherny (creator of Claude Code) keeps his team's file around 100 lines. Under 300 is a good ceiling. Over 500 and you are fighting your own config.

---

## 10. Project context

**Fill this in per project. Keep it specific. Delete sections that don't apply.**

### Stack

- Language and version:
- Framework(s):
- Package manager:
- Runtime / deployment target:

### Commands

- Install: `TODO`
- Build: `TODO`
- Test (all): `TODO`
- Test (single file): `TODO`
- Lint: `TODO`
- Typecheck: `TODO`
- Run locally: `TODO`

Prefer single-file or single-test runs during iteration. Full suites are for the final verification pass.

### Layout

- Source lives in: `TODO`
- Tests live in: `TODO`
- Do not modify: `TODO` (generated code, vendored deps, legacy areas)

### Conventions specific to this repo

- Naming: `TODO`
- Import style: `TODO`
- Error handling pattern: `TODO`
- Testing pattern and framework: `TODO`

### Forbidden

- `TODO`: things that look reasonable but will break this project.

---

## 11. Project Learnings

- Keep mitigation equipment suggestions and the Class and density controls visible under the map. Size the suggestions from full room air volume and preserve affected measurements for billing.

- For Outreach rebuilds, ship and verify the live sales queue, drafts, reply monitoring, and follow-up loop before producing more planning or research material.
- Treat partner plaques and commercial prospect cards as separate marketing channels; never combine their assignment, tracking, or reporting.
- Partner plaque reporting must preserve the exact scan-to-appointment link, deduplicate redirect page views, and carry the location partner through online, staff, and agent-created bookings.

- For append-only evidence tables, revoke Supabase’s default service_role privileges before granting SELECT/INSERT; verify UPDATE and DELETE are denied.

- Customer contact history must check Gmail as well as SMS; preserve original inbound and outbound email timestamps and provider IDs, and never imply the SMS conversation is the whole exchange.

- Line-item reordering must visibly move the whole card under the mouse or finger, with a touch-sized corner grip; preserve form values and normal scrolling outside the grip.

- Show the wall-tile cleaner facing upward, with the operator’s forearm entering from the left and the hoses trailing down.

- Ranking reports must graph each town’s actual position over dates, show organic and Maps separately, and validate returned query/topic/location; a count of visible towns is not a rank graph. Never join different search methods into one history.

**Accumulated corrections. This section is for the agent to maintain, not just the human.**

- Show Palmer Lake's overnight low and the 33°F truck-protection warning at the top of both the technician and admin dashboards, with automatic refresh throughout the day.
- For a cellular tracker outage, check the Hologram SIM status and data cap before directing anyone to physical hardware; do not send users to switches hidden behind the acrylic enclosure when the SIM is paused.

- A button labeled Email or Send must open a review of the exact customer-facing recipient, subject, language, line items, notes, discounts, totals, and actions; keep a persistent success or failure state beside the button, show success only after the server confirms delivery, include the external transaction ID when available, and never use a send-labeled button as a silent scroll link.
- Payroll overtime must use the configured fixed workweek (currently Sunday–Saturday) plus 12-hour workday and consecutive-shift calculations, apply whichever pays more without stacking, and never average a semi-monthly pay period into one workweek.
- Commercial calendar and performance labels must show invoice workflow state (invoice sent, invoiced, pending, or monthly billing), not paid/unpaid collection state; QuickBooks remains the source of truth for commercial receivables.

- David’s vehicle-help scripts must identify David as the caller even when Charles views the portal; the account may be under Charles Sewell, but bill and issue all paperwork to Sasquatch Carpet Cleaning. Keep pickup GPS for roadside/towing and shop directions/drop-off instructions for repairs.

- For the Sapphire Scientific 370 guide, preserve Charles’s NAPA Gold 3054 and familiar tool names. List the socket set, adjustable wrench, and vice grips under “Tools needed”; keep the repair action in the heading and do not silently substitute tools.

- Call-log repairs include backfilling existing affected records from Twilio child-call and recording evidence; verify the repaired production history before declaring completion. Parent-call duration alone does not prove an answered call or a voicemail.
- Send one voicemail email only when its transcript is available, with the transcript in the body and a prominent phone-number callback button; suppress recording-only emails and duplicate callbacks.

When the user corrects your approach, append a one-line rule here before ending the session. Write it concretely ("Always use X for Y"), never abstractly ("be careful with Y"). If an existing line already covers the correction, tighten it instead of adding a new one. Remove lines when the underlying issue goes away (model upgrades, refactors, process changes).

- Keep each AI agent's orchestration layer isolated; reuse shared low-level business primitives, not another agent's executor or wrapper.
- For Rabecca repairs, update all affected surfaces together: backend tools, Retell flow/tool wiring, and `docs/RABECCA-VOICE-KNOWLEDGE.md` / Retell knowledge base.
- Do not ask Chuck to set environment variables; he provides account-side credentials/tokens when required, and the agent sets Vercel/local env vars.
- The repo's old merged feature branches are known and intentional; Charles does not care about them. Never raise branch cleanup unless he asks.
- Ranger and dashboard surfaces should look polished, high-tech, and visually impressive, not merely functional admin CRUD screens.
- Role-lookup SQL functions that read RLS-protected tables (e.g. `current_app_role`, `app_has_role`) must be `SECURITY DEFINER` with `SET search_path = public, pg_temp`, otherwise RLS on the queried tables re-enters the function and Postgres throws `stack depth limit exceeded`, hanging every authenticated query.
- Weekly marketing spend must reconcile QuickBooks expense lines; never present campaign-linked costs as total spend or remove the spend-versus-revenue graph because the cost feed is incomplete.
- Marketing range totals must show their exact date window; default the weekly briefing to one year so installment purchases such as vehicle wraps are not mistaken for missing payments.
- Keep the immediate post-job review request; balance it with assessment-first service-concern language instead of removing the review ask.
- When improving a conversion funnel, ship a customer-facing recovery action with the measurement fix; reporting alone is not conversion work.
- Use the official website logo for customer-facing branding, not a mascot paired with a recreated text wordmark; make the next action explicit and place every action-blocking field beside that action.
- Staff previews of customer portals must never persist to production: customer actions may create clearly labeled browser-local test records, and must state that no real request, appointment, invoice, or notification is sent.
- For David’s jobs dated October 25, 2026 onward, pay 10% of paid service revenue above the original net invoice, including added quantities and treatments; exclude tips, tax and fees. Preserve the category-only rule for earlier jobs, and calculate payroll and his tech portal from the same frozen baseline, recipient and rate.
- Keep the commercial portal agreement-first: customers review and sign published agreements or send agreement-linked notes that alert Charles in Telegram; additional work and schedule changes are handled by phone or text, not a portal request workflow.
- Keep the agreement-note inbox visible when empty, link commercial workspaces to it, and check Telegram's boolean delivery result rather than relying on rejected promises.
- Do not present duplicate customer steps that lead to the same destination; collapse them into one clear action and renumber the remaining flow.
- Keep commercial customer navigation to two real views—Agreement and Appointments—and do not stack anchor menus, step cards, or repeated same-page links beneath those tabs.
- Surface accepted commercial estimates as ready-to-schedule initial work inside the commercial workspace; do not treat estimate acceptance as a signature on recurring agreement terms.
- Keep one-time and recurring scheduling decisions together at the top of each commercial workspace; show the approval required for either path and send generated recurring visits into Recurring Work.
- Estimate conversions and recurring plans must use the staff-aware live calendar, preview conflicts before saving, and recheck conflicts server-side before writing appointments.
- Commercial setup emails must reuse the saved customer email, preview before creating access or sending, and collect missing details from the customer. Require a published agreement and authorized signer, protect one-time links from email scanners, attach the exact agreement, and persist retry-safe delivery. Never say optional maintenance unlocks recurring scheduling just by signing.
- Commercial setup emails must briefly explain optional scheduling texts; the portal must collect a dedicated mobile number and explicit auditable authorization before operational SMS is sent.
- Keep source ACH authorization forms private. Expose only the approved payment fields on demand inside the authenticated commercial portal, never the scan, signature, or customer-specific form language.
- Customer deletion must be owner/admin-only, show linked-record impact first, and refuse to erase appointments, agreements, service concerns, or restoration history.
- Keep the public brand name Sasquatch Carpet Cleaning. The NFC emergency button dials the user-approved water-damage number without a personal name; normal calls and printed cards use the business line. Never invent a separate brand, text keyword, emergency pricing CTA, or response promise.
- Treat residential emailed quotes and scheduled commercial estimates as separate workflows; never redirect commercial estimate intake into Book Job estimate mode.
- Commercial estimate scheduling must reuse the Book Job calendar, technician, and live slot picker; keep the workflows distinct while sharing the availability primitive, and never replace no-capacity navigation with a dead-end message.
- New estimate discount rows must start with neutral editable values; never hardcode one customer's discount name or amount into every future estimate.
- Keep production-backed `*.integration.test.*` files out of default test runs; require the gated integration config, and keep production browser verification to read-only navigation and screenshots without submitting forms.
- Business cost reporting must include recorded earned wages, earned bonuses, and approved premiums; replace matching booked wages rather than counting payroll twice, retain wages before timeclock coverage, and flag questionable clocks. Keep configured loaded-cost estimates separate from recorded payroll; never invent owner labor or call incomplete tracked costs net profit.
- Verify advertising categories against merchant and bank memo: Google Ads belongs in Advertising & marketing, not Software & apps. Parent-account payroll funding needs a wage/tax/fee split before it can be replaced by earned wages; withhold unreconciled cost and margin figures.
- Business economics must show a January-to-date benchmark separately from non-overlapping Thursday–Wednesday weekly movement and reporting; never use a rolling window as both.
- Business economics charts need 30-day, 90-day, and calendar-year controls, straight point-to-point lines, and a persistent click-through breakdown for every weekly reading.
- Keep admin-entered bookings unrestricted by the public minimum; Charles and Tiffany may deliberately schedule work at any price.
- Blacklisting blocks new or reactivated bookings and outbound contact, but owner/admin staff may reschedule an existing active appointment without removing the blacklist; preserve normal schedule-conflict checks.
- Default warranty cleans to a one-hour calendar block and keep their schedule cards compact: customer name in the draggable header, warranty label plus city, a usable detail tap target, and mobile technician reassignment.
- Coupon-code entry during an on-site walkthrough belongs in the existing invoice editor beside Dollar Discount; the Book Job picker is the separate phone-booking workflow.
- Customer appointment messages must describe `start_time` as the scheduled arrival and `end_time` as the estimated completion; never present the service duration as an arrival window.
- Keep the post-job cleaning-reminder choice separate from the review request by at least 30 minutes, and suppress that backup text whenever staff already set a reminder from the invoice.
- Enforce QuickBooks invoice sync with recurring reconciliation as well as route-level enqueue calls; exclude cash, estimates, restoration, warranties, and batch-billed appointments so a missed code path cannot silently orphan an invoice.
- Cash payments intentionally remain outside QuickBooks. Preserve that exclusion during bookkeeping audits and reconciliation; show them as an expected Sightings-versus-QuickBooks difference, never backfill or flag them as missing syncs.
- Expense purpose confirmed by Charles: Excellent Supply/PremierX cleaning chemicals and consumable pads belong in Supplies & materials; DFRobot company automation parts and the VEVOR box-truck freeze-protection heater are physical small equipment, not software. The $294.33 Hero Bullion purchase was Charles's personal investment and belongs in owner draws. Keep uncertain merchant purchases pending rather than assuming a business or personal purpose.
- Recovery Village is monthly consolidated and Saltgrass Colorado Springs is per-visit at job close; both send QuickBooks Net 45 from their invoice transaction date (month start for Recovery Village, completed visit date for Saltgrass).
- Send payment-request emails for pay-at-service jobs only through the manual invoice action. Keep automatic close-out invoice emails for commercial per-visit customers with configured Net terms on a new, non-quiet job close. Preserve monthly/project billing and paid receipts, prevent duplicate sends, and put check remittance to Sasquatch Carpet Cleaning, PO Box 1651, Palmer Lake, CO 80133 in both the email and PDF.
- Give Square and Venmo payment texts separate editable, customer-prefilled phone fields beside their own send buttons. Keep the cards compact by omitting instructions the controls already convey.
- Every technician time-clock state change that can alter payroll—including starting and ending a break—must require a delayed second confirmation tap so an accidental double-tap cannot submit it.
- Treat a timed multi-day schedule block as one continuous start date-time to end date-time range: the first and last days keep their endpoint times, intervening days are fully blocked, and calendar dragging must never collapse the range to one date.
- Never display service-address map pins from city/ZIP fallback coordinates; require a verified street-level geocode, reject shared centroid coordinates, and apply privacy offsets only after coordinate validation. For a known business that fails automatic lookup, check its official address and named map listing before leaving its location unresolved. Save verified coordinates with service addresses when booking, finish lookups before responding, and resolve existing upcoming addresses together instead of waiting for missing map pins day by day.
- Date and time inputs in scheduling editors must open their native selector when the user clicks anywhere in the field, including after layout or multi-day range changes.
- Water-damage emergency guidance should tell customers to stop the source, document damage, protect small valuables, and leave carpet and pad in place; never ask them to extract the water or avoid necessary walking.
- Build NFC sales destinations as responsive HTML/CSS with live text, working buttons, and separate image assets; never embed a flattened flyer or mockup as the page. Use the approved long-form copy; keep print flyers separate and match image-button frames to the existing card buttons.
- Keep staff login activation separate from calendar visibility; canvassing-only technicians stay active with “Show on calendar” off.
- Water-testing sales copy must lead with customer benefits, price, included testing and a clear next step; describe the specific assessment accurately without lists of excluded tests or lengthy disclaimers. Keep supplier names, internal panel codes and supplier logistics out of customer marketing. Place leak protection in its own card between treatment options and the testing process, independent of water-quality findings.
- Water-treatment imagery must show finished professional installations with credible equipment and connected plumbing; generate each product image separately instead of enlarging small artwork from a flyer.
- Recurring note edits must preserve existing appointment and invoice IDs; regenerate only for actual schedule or pricing changes, and exclude the edited plan's own visits from conflict previews.
- Put staff customer-detail collection beside the business name; provide a prominent phone-intake action and keep its form directly below the account heading.
- Commercial text status must distinguish portal opt-in from existing booking-number texts; no portal signup does not mean reminders are off when no commercial profile exists.
- When a customer exists in the database but staff cannot find them, verify the actual directory request and displayed results before attributing the failure to spelling.

---

## 12. How this file was built

This boilerplate synthesizes:

- Sean Donahoe's IJFW ("It Just F\*cking Works") principles: one install, working code, no ceremony.
- Andrej Karpathy's observations on LLM coding pitfalls (the four principles: think-first, simplicity, surgical changes, goal-driven execution).
- Boris Cherny's public Claude Code workflow (reactive pruning, keep it ~100 lines, only rules that fix real mistakes).
- Anthropic's official Claude Code best practices (explore-plan-code-commit, verification loops, context as the scarce resource).
- Community anti-sycophancy patterns (explicit banned phrases, direct-not-diplomatic).
- The AGENTS.md open standard (cross-tool portability via symlinks).

Read once. Edit sections 10 and 11 for your project. Prune the rest over time. This file gets better the more you use it.

- Recurring plans must expose automatic opening search directly and provide per-visit date and arrival-time choices. Best-fit search must compare active calendar technicians using their open/closed settings and the complete cleaning duration; never copy a measuring estimate’s time block as the cleaning duration. Clear incompatible day-of-month and nth-weekday fields together so the preview and saved rule match what the form displays.

- David’s calendar is open by default; Charles’s is closed by default until explicitly opened for a date. Preserve date-specific settings when changing these defaults.

- Monthly recurring visits must stay in their original calendar month and use weekdays only. Search earlier weekdays when month-end is blocked, reject cross-month or weekend overrides, and report no opening instead of creating two visits in the following month.

- Use the supplied sprayer photo for Urine Eliminator Treatment as well as Carpet Deodorizer.

- Verify navigation in both mobile and desktop menus before giving directions; keep Fleet reachable from the mobile Operations section and the Operations page menu.

- Keep the name Live Dispatch for the single vehicle-based tool shared by calendar and dispatch page. Default to the calendar-selected day’s job pins; keep driving routes in an opt-in daily archive, and never tie vehicle movement to payroll or revive the retired technician map.

- Live Dispatch must recognize audited street-level geocode repair sources, normalize road suffixes and directions without discarding them, and name unresolved stops above the map so a partial route cannot look like the complete schedule.

- Keep vehicle travel/visit logs in separate admin-only storage and APIs; exclude them from technician/shared invoice payloads, customer documents, job-status changes, and payroll. Require an explicit truck/operator/base assignment and start recording at configuration time.
- Before running the full test suite, inspect legacy `*.test.*` files for real database/API setup; suffix-based integration exclusions are incomplete. Run broad checks from an isolated checkout without production credentials and exclude those legacy integration files.
- In QuickBooks settings, “Redeploy” retries an invoice sync; inspect the saved sync error before investigating Vercel deployments.
- Include every recorded gratuity on David’s paid invoices in payroll regardless of payment method; cash tips paid directly to him are not entered on invoices.
- Payroll summaries must show logged payable hours × the saved hourly rate on the hourly row (separate calculations for different rates), separate gratuity and add-on rows, and one bottom total that includes them; never require staff to interpret “incl.” or add extras to an already combined figure.
- Payroll eligibility changes must include and verify every affected job in the current open pay period; never ship a future-only rule change when existing payroll needs correction.
- Recovery Village and Saltgrass Colorado Springs premiums are $10/hour for worked time after 6 PM Mountain; keep the cutoff and payroll labels aligned.
- Manual after-hours premium corrections must expose and persist both start and end times; do not make only one side of the worked window editable.
- Payroll overtime must always show the live over-40 calculation, but use one pay-period-level Apply action to add the extra 0.5x premium to gross pay.

- Planned daily driving routes must include the assigned vehicle’s saved base → first job and last job → base, with a base pin and both legs included in the total. Never substitute the current vehicle position for its base.

- Preserve the caller press-1/press-2 spam gate during phone-routing repairs. Repeat an unanswered menu once, then send no/invalid input to voicemail without ringing staff; monitor actual forwarding only after a valid caller selection.

- Prioritize internal gaps for proactive returning-customer outreach, while allowing customer-requested alternate times after full-duration live availability checks; TF35 qualifies at $300 service subtotal before discount, excluding travel/fees/tax and minimum-charge jobs.

- Technician schedule verification previews must include the selected day’s saved jobs and calendar events together; never show an event-only preview as the complete schedule.

- Forward staff calls with the original inbound caller number and connect on answer without a receiver press-1 prompt. Keep the caller spam menu and FIFO appointment queue; dequeue the original inbound leg rather than creating a business-number worker call.

- When Scout quotes below the $175 minimum, first suggest relevant additional cleaning and verify combined catalog pricing; offer the minimum charge alone after the customer declines extra work.

- Serial flashing: wait for esptool to exit successfully and verify the flash hash before opening any serial monitor; concurrent port access can interrupt the transfer.

- Fleet tracker names identify only the vehicle (Box Truck, Van); show the currently assigned technician separately and preserve historical trip operators.

- Keep vehicle assignment controls tiny in the Operations header; plan vehicles beside each technician on each calendar date, with future choices isolated from today’s live driver and trip history.

- Put the tiny 7 AM toggle in the calendar’s upper-left time-header cell; keep first-name staff filters beside Water Loss and align the weather and calendar cards at both edges.

- Keep the desktop Operations calendar in weekly view with Day and Month hidden; date selection must keep the week visible. Phones default to daily view.

- For Echo widget layout changes, re-open saved APL and manifest, rebuild that version, deploy the hosted skill and wait for success, inspect the device’s UsagesInstalled packageVersion, and confirm the physical home card; Data Store delivery alone does not verify the visible layout.

- For kitchen Echo or weather-station display changes, start with `docs/alexa/README.md`; extend the confirmed `FleetTemperatureMonitor` widget, preserve automatic refresh, and verify supported sizing before promising a larger home card.

- ASK skill status contains temporary AWS console credentials in nested `deploymentDetails.logUrl`; log only explicit status and commitId strings, never whole status objects.

- When setting fixed-format Vercel environment values from stdin, send the exact value without a trailing newline. Pull the saved environment privately and compare exact lengths and expected digests before deploying; a successful CLI exit does not validate the saved value.

- For the Echo property widget, a gallery title and UsagesInstalled version can coexist with an older visible layout. Charles confirmed the existing FleetTemperatureMonitor 1.0.1 worked after removing old home cards and reinstalling it; verify that recovery before creating another package ID.

- For the kitchen Echo, Charles wants the original animated HTML/CSS weather dashboard always open, including both vehicle temperatures. A plain full-screen APL readings grid does not satisfy that goal. Preserve the original design, verify it on the Show, and distinguish browser opening from proven persistence; the Home Content toggle did not remove his fixed Trending Topics tile.
