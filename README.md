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

Tests: `cd backend && python -m pytest` (8 tests covering sign-in, permissions by role, timesheet and leave locking,
pay and finance privacy, tickets, delegation, objectives and user management).

## Loading your own staff and KPI cards

Seats, KPI cards and objectives are loaded from a JSON file shaped like `samples/demo_seed.json`:

```bash
cd backend && python scripts/import_seed.py /path/to/your-seed.json
```

**Keep real staff files out of this repository.** The import replaces seats, cards and objectives with the
same ids and never touches results, timesheets or projects. Accounts can be listed under `users` in the file
or created in the Users tab.

## Who can do what

| | Engineer | Team Leader | Project Manager | Document Control | Executive | HR | Accountant | Admin |
|---|---|---|---|---|---|---|---|---|
| See own KPIs, hours, projects | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Log own time, request overtime | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Fill KPIs and approve hours for own reporting line | | ✓ | ✓ | | all | | | all |
| Create and edit projects, deliverables, codes | | | ✓ | ✓ | ✓ | | | ✓ |
| Objectives and deduction rules | own progress | own progress | own progress | | ✓ | | | ✓ |
| Read all KPI results | | | | | ✓ | ✓ | | ✓ |
| Read all hours | | | | | ✓ | ✓ | ✓ | ✓ |
| Manage accounts and seats | | | | | | ✓ | | ✓ |

Nobody approves their own hours. KPI results are filled by the person's manager; only the top seat records
its own. Only an Admin can grant the Admin role. The rules live in `backend/app/perms.py`.

## Security notes

- Passwords are stored as bcrypt hashes. Temporary passwords are random, shown once, and must be changed at
  first sign-in. Sign-in is throttled after repeated failures.
- The session is an HttpOnly, SameSite cookie, marked Secure behind HTTPS. Resetting a password or
  deactivating an account ends that person's sessions.
- Serve the app over HTTPS in production.

## Modules

| Module | Screens |
|---|---|
| Home | My KPIs, timesheets, monthly timesheet, leave requests and balance, attendance, salary, appraisals, IT and R&D tickets, employee directory |
| Team | My team (fill KPIs), timesheet and overtime approvals, leave approvals, manager appraisals, approval delegation |
| Projects | Projects with deliverables and code tracker (A, B, C, D, Rejected) and hours breakdown, tasks, task progress, objectives |
| Executive | Company KPIs, executive dashboard and project portfolio, department analytics, resource allocation |
| Financial | Project budgets and actual labour cost, invoices and payments, cash flow, hourly rates and overhead |
| HR | Employees (seat, record and pay), attendance upload, payroll with CSV export, overtime analytics |
| Admin | Users, companies/departments/positions, task templates, appraisal template, menu permissions per role, sign-in activity |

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
- Bulk import of employees from a spreadsheet through the screen (the import script covers it).
- The role-permissions screen hides menu items per role; what each role can read and change is fixed in
  `backend/app/perms.py`.
