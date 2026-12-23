# First Option Tracker

KPIs, projects, timesheets and annual objectives for an engineering office, with its own sign-in and
role-based access enforced on the server.

## What it does

- **Job-card KPIs.** Each seat on the organization chart has a KPI scorecard. Team leaders fill the monthly
  results for the people who report to them; each person sees only their own. Scoring follows the job cards:
  result ÷ target capped at 120%, weighted, with 90+ on track, 70–89 at risk and below 70 off track.
- **Projects.** Code, number, client, scope, departments, total hours, dates, project manager and team.
  Each project has three tabs: overview, deliverables and code tracker, and hours breakdown.
- **Deliverables and code tracker.** Due date, issue date, revision and review code (A, B, C, D) per drawing.
  A drawing coded **C** takes points off the monthly KPI score of the department's team leader and that
  department's members on the project. A logged **BIM issue** takes points off everyone on the project, the
  project manager and the COO. First-time-right and on-time figures from deliverables are shown on the
  matching KPI rows.
- **RFIs.** A register per project and one for all projects: sent and received, automatic numbers, answer dates,
  answers, overdue alarms, files up and down, and an Excel log in and out.
- **Timesheets.** Daily entries per project (task category, task, sheet name, start and end time, hours),
  submitted weekly and approved by the team leader. An approved week is locked.
- **Overtime requests.** Requested per project with a justification; the team leader approves a number of
  hours. Approved normal hours are charged to the project once, approved overtime twice.
- **Objectives.** Annual objectives with department KPIs, baselines, targets, latest result and status.
- **Users and roles.** Admin, Executive Management, Project Manager, Team Leader, Document Control, HR,
  Accountant and Engineer. The Users tab (Admin and HR) creates accounts, links them to a seat, resets
  passwords and deactivates accounts.

## Running it

```bash
cd backend && pip install -r requirements.txt
```

```bash
cd backend && TR_ADMIN_EMAIL=you@example.com TR_ADMIN_PASSWORD='choose-a-long-password' uvicorn app.main:app --port 8000
```

Open http://localhost:8000 and sign in with that email and password. If `TR_ADMIN_PASSWORD` is not set, a
random password is printed once in the server log and must be changed at first sign-in.

To try it with fictional demo data (six seats and six accounts; the temporary passwords are printed once):

```bash
cd backend && python scripts/import_seed.py ../samples/demo_seed.json
```

With Docker and PostgreSQL:

```bash
DB_PASSWORD=... ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=... docker compose up -d --build
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL in production (`postgresql+psycopg://…`). SQLite in the data folder when not set. |
| `TR_ADMIN_EMAIL`, `TR_ADMIN_PASSWORD` | First administrator, created only when there are no users yet. |
| `TR_SECRET_KEY` | Session signing key. If not set, a random key is generated and saved in the data folder. |
| `TR_DATA_DIR` | Folder for the local database and the generated key. |
| `TR_FILES_LIMIT_MB` | Room for all files attached to RFIs together, 300 by default. They are kept in the database, so stay well below its size. |

Tests: `cd backend && python -m pytest` (covers sign-in, simultaneous edits, project visibility, change log, backup, permissions by role, timesheet and leave locking,
pay encryption rules, finance privacy, tickets, delegation, objectives and user management).

## Deploying on Vercel

The repository is ready for Vercel: `vercel.json` serves `frontend/` as static files and runs the API as one
Python function (`api/index.py`).

1. In Vercel, choose **Add New → Project** and import this GitHub repository. Leave the build settings as they are.
2. Add a Postgres database: **Storage → Create Database → Neon (Postgres)** and connect it to the project. This
   sets `DATABASE_URL` / `POSTGRES_URL` for you. The app will not start without one, because a serverless host
   erases local files.
3. Under **Settings → Environment Variables** add:
   - `TR_SECRET_KEY` — a long random string (required; it signs the sign-in sessions).
   - `TR_ADMIN_EMAIL` and `TR_ADMIN_PASSWORD` — the first administrator, created on first start.
4. Deploy, open the site and sign in as that administrator.
5. Go to **Admin → Setup and organisation** and load your seed file (seats, KPI cards, objectives).
6. Create the HR account under **Users**; HR then sets the payroll passphrase and imports their sheet under
   **HR → Employees**.

Notes for Vercel: use the database's pooled connection address; the sign-in throttle is per server instance, so
it is weaker than on a single server; and Vercel serves the site over HTTPS, which the payroll encryption needs.

## Loading your own staff and KPI cards

Seats, KPI cards and objectives are loaded from a JSON file shaped like `samples/demo_seed.json`:

```bash
cd backend && python scripts/import_seed.py /path/to/your-seed.json
```

The same file can be loaded in the app by an Admin under Admin → Setup and organisation, which is the simplest
way on a hosted deployment.

**Keep real staff files out of this repository.** The import replaces seats, cards and objectives with the
same ids and never touches results, timesheets or projects. Accounts can be listed under `users` in the file
or created in the Users tab.

## RFIs and their files

Everyone who can open a project reads its RFIs and downloads their files. An engineer adds RFIs, changes their own until
they are closed, and records the answer to those they are named responsible for. A team leader changes any RFI on the
projects they can open. Only Admin, Executive Management, Project Manager and Document Control delete other people's.

- An RFI saved without a number gets the next one from the server (`T1-RFI-004`). Numbers are not used twice.
- Files are sent in parts of 2.5 MB and kept in the `files` and `file_parts` tables: up to 25 MB each, by type
  (PDF, drawings, models, Office files, pictures, ZIP). They are only ever downloaded, never shown as a page.
- For larger files, paste a SharePoint link in the RFI.
- **Files are not part of the daily copies or the downloaded backup.** Back up the database itself to keep them.
- A file stays 30 days after the last RFI that used it is deleted, so undoing the delete brings it back. The daily
  scheduled run (`api/weekly.py`) removes older ones and uploads that were never finished.

## Payroll privacy

Salaries and hourly rates are encrypted in the browser with a **payroll passphrase** before they are saved. The
server and the database only hold ciphertext, so administrators and whoever hosts or maintains the system cannot
read them.

- HR, the Accountant or Executive Management set the passphrase once, the first time they open a payroll screen.
- Only those three roles receive pay records at all, and they must enter the passphrase each time they open the
  app to see salaries, payroll, rates, budgets against cost and cash flow. Everyone else sees "Locked".
- Admin cannot read, write or reset pay data. Employees do not see salary figures in the app.
- **If the passphrase is lost, pay data cannot be recovered.** An executive can remove the passphrase record,
  after which a new one is set and HR imports the sheet again.
- The encryption needs HTTPS (or localhost). It protects stored data; it does not protect against someone who
  changes the application code that is served to HR, so control who can deploy.

## Importing HR's sheet

Employees → Import from HR sheet takes an `.xlsx` or `.csv` file and is read in the browser, so salary values
never reach the server unencrypted. Download the template there to get one row per job card.

| Column | Use |
|---|---|
| Card ID or Employee code | Matches the row to a job card (required) |
| Email, System role | Creates the person's account, linked to that job card, with a temporary password shown once |
| Monthly salary, Hourly rate | Saved encrypted; ignored while payroll is locked |
| Employee code, Phone, Date of joining, Contract | Saved on the employee record |

## Who can do what

| | Engineer | Team Leader | Project Manager | Document Control | Executive | HR | Accountant | Admin |
|---|---|---|---|---|---|---|---|---|
| See own KPIs, hours, projects | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Log own time, request overtime | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Fill KPIs and approve hours for own reporting line | | ✓ | ✓ | | all | | | all |
| Create and edit projects, deliverables, codes | | | ✓ | ✓ | ✓ | | | ✓ |
| Add submittals and record sent dates, codes and drawings | | own department | ✓ | ✓ | ✓ | | | ✓ |
| RFIs: raise, attach and download files | own to edit | any on own projects | any | any | any | read | read | any |
| Objectives and deduction rules | own progress | own progress | own progress | | ✓ | | | ✓ |
| See projects, tasks and the year plan | own | department's | all | all | all | all | all | all |
| Change log | | | | | view | | | view, undo, backup |
| Read all KPI results | | | | | ✓ | ✓ | | ✓ |
| Read all hours | | | | | ✓ | ✓ | ✓ | ✓ |
| Manage accounts and seats | | | | | | ✓ | | ✓ |

A team leader's submittals: they add new ones for their own department and record the results on all of that department's
submittals. A name or due date already in the plan stays as it is; only a submittal the leader added, and that is not yet sent,
coded or overdue, can be renamed, moved to another date or deleted by them. The server applies these rules
(`backend/app/submittals.py`), and every change is in the change log.

Nobody approves their own hours. KPI results are filled by the person's manager; only the top seat records
its own. Only an Admin can grant the Admin role. The rules live in `backend/app/perms.py`.

An engineer's own projects are those they are a member or the manager of, or have a task on. A team leader sees every
project their department works on, and those their people are on. A seat marked `management` sees all.

## Simultaneous edits, change log and backup

- Every record has a version. A save says which version it started from; if somebody saved in between, the server
  answers 409 with the saved copy and the browser combines the two. Only where both people changed the same detail
  does it ask which to keep.
- `doc_history` logs who changed what and when, with the last 30 restorable copies of each record
  (Admin > Change log and backup). Pay stays encrypted and is logged only as changed.
- `daily_copies` holds a copy of all data from before the first change of each day, for 30 days. They live in the same
  database, so also download a backup file regularly and keep it elsewhere. `backend/restore.py` loads one back.

## Security notes

- Passwords are stored as bcrypt hashes. Temporary passwords are random, shown once, and must be changed at
  first sign-in. Sign-in is throttled after repeated failures.
- The session is an HttpOnly, SameSite cookie, marked Secure behind HTTPS. Resetting a password or
  deactivating an account ends that person's sessions.
- Serve the app over HTTPS in production.

## Weekly report

`api/weekly.py` runs every morning on Vercel (`schedules` in `vercel.json`, 07:00 Cairo) and calls `run_weekly()`. It keeps one
report a week and, when it is switched on under CEO overview, emails it to the chosen Admin and Executive accounts. Email needs
`MAIL_FROM` and either `RESEND_API_KEY` or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`. On your own server, run
`python3 -c "from app.main import run_weekly; print(run_weekly())"` in `backend/` once a day from cron, with the same environment.

## Modules

| Module | Screens |
|---|---|
| Home | My KPIs, timesheets, monthly timesheet, leave requests and balance, attendance, salary, appraisals, IT and R&D tickets, employee directory |
| Team | My team (fill KPIs), timesheet and overtime approvals, leave approvals, manager appraisals, approval delegation |
| Projects | Projects with deliverables and code tracker (A, B, C, D, Rejected) and hours breakdown, tasks, task progress, objectives |
| Executive | CEO overview (each active project green, amber or red for time, hours, money and quality; what waits for a decision; last week in numbers; a weekly report kept and emailed), company KPIs, executive dashboard and project portfolio, department analytics |
| Resources | Resource plan (each person's share of time per project by week or month, after leave and public holidays, with overload and free-time filters), capacity and hiring (engineers needed from the Year plan against people available, by department and project), planned against logged hours; everyone sees their own workload under Home |
| Financial | Contracts with payment milestones linked to deliverables, client invoices (VAT, withholding tax, retention, currencies, partial payments, overdue ageing), supplier bills and expenses, budgets with forecast cost and profit at completion, cash flow forecast, hourly rates and overhead |
| HR | Employees (seat, record and pay), attendance upload, payroll with CSV export, overtime analytics |
| Admin | Users, companies/departments/positions, task templates, appraisal template, menu permissions per role, change log and backup, sign-in activity |

KPI rules follow the job cards: higher-is-better scores result ÷ target capped at 120%, lower-is-better scores
target ÷ result, a zero target scores only at zero, and Yes/No KPIs score 100% or 0%. Quarterly, semi-annual and
annual KPIs count only in the months they are due, and starter weights apply until April 2027.

Cost figures use approved hours only: hours × the person's hourly rate (or their position rate), overtime × the
overtime pay factor, plus the project's overhead percentage. Project hours are charged separately: normal hours
once and overtime twice. Which review codes take KPI points off is a rule under Projects (default: C).

## Not built yet

- Sign-in with Google or Microsoft. It needs OAuth credentials registered for your domain; accounts use email and password.
- Payroll deductions (tax, social insurance, loans, bonuses). Payroll shows gross salary plus overtime pay.
- National ID, medical ID and bank details on employee records, and employee photos.
- Per-company separation of data. Companies are a label on the employee record only.
- Proposals, recurring overhead, waste-time and sheet-production analysis, screen-time tracking.
- Changing the payroll passphrase without re-importing pay data.
- The role-permissions screen hides menu items per role; what each role can read and change is fixed in
  `backend/app/perms.py`.
