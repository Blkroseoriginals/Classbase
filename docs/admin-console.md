# Owner admin console

`/admin/` is a clickable prototype of the owner back end. `/assets/support-chat.js` is the help chat box and announcement banner that appear in the Teacher Hub.

Everything is sample data saved in the browser's localStorage. Nothing is charged, emailed or sent to a server. This document lists what the console does, the data it needs, and what each feature needs from the backend.

## What the console does

| Area | What you can do | Live version needs |
| --- | --- | --- |
| Overview | Paying subscribers, free trials, MRR, trial-to-paid conversion, churn, revenue by month, trials ending this week, failed payments, quiet accounts, unread chats | Queries over `teachers`, `subscriptions`, `payments` |
| Customers | Search, filter by status, sort, select and email, copy CSV | `teachers` list with server-side search and paging |
| New teacher | Create an account and hub (profile, periods, tab preset), start on trial, comped or paid, send welcome | Create user + `hubSettings`, send invite email with a sign-in link |
| Hub setup | Edit every setup-wizard field: title, names, what students call them, email, school, district, color, grades, subjects, grading scale, periods (name, course, code, students) | Write `hubSettings` (same shape as the wizard's `cb-setup`) |
| Hub tabs | Turn any tab on or off, rename tabs, apply presets | Write `hubSettings.hiddenTabs` and `hubSettings.tabNames` |
| Billing | Extend trial, reopen a paused trial, mark as paid, comp, end comp, refund last payment, cancel now or at period end, retry a failed payment, grace period, move to or from a school plan | Payment provider API calls + webhooks |
| Activity | Last active, logins, students, games hosted, grades entered, daily activity, health score | `activityEvents` (or daily rollups) written by the hubs |
| View as teacher | Opens the Teacher Hub with that teacher's setup and tabs | A read-only impersonation session, logged in `auditLog` |
| Support inbox | Conversations from the hub chat box, filtered by needs you / bot handled / resolved; reply, saved replies, mark resolved | `conversations`, `messages`, live updates |
| Email | Send to a segment or picked teachers with templates and merge tags, preview, sent log, automatic emails on/off | Email provider + verified domain + scheduled job |
| Announcements | Banner across the top of every Teacher Hub, with color, link and audience | `announcements` table read by the hub |
| Chat bot | On/off, bot name, your name, greeting, reply-time note, FAQ answers with keywords, list of questions the bot could not answer | `botConfig`; AI endpoint |
| Schools and districts | School plans with seats and one invoice, teachers on each plan, leads from the pricing page form | `schools`, `schoolLeads` |
| Invoices | Custom invoices for schools and districts: bill-to contact and address, PO number, issue date, terms (due on receipt to net 60), service period, line items, seat lines from the plan, percent or dollar discount, notes; statuses draft, sent, overdue, paid, void; branded printable invoice (print or save as PDF); send, resend, mark paid with method and reference, void, duplicate; pick which teachers the plan covers so their $25/month billing stops | `invoices`, `invoiceLines`; PDF rendering; email provider; optional provider invoicing (Stripe Invoicing supports net terms, PO numbers and ACH or check) |
| Finance | Date range (3, 6, 12 months, this year, all time, custom); MRR and ARR, MRR line with 6-month forecast, new vs churned MRR, cash from teacher plans vs district invoices, gross, refunds, estimated processor fees and net revenue, ARPU, lifetime value, trial-to-paid funnel, invoices paid, outstanding and overdue, monthly table, CSV copy and download | Reads `payments`, `invoices`, `subscriptions`, `teachers`; real fees from the payment provider's balance transactions; a nightly `mrrSnapshots` row makes history exact |
| Audit log | Every admin change, newest first | `auditLog`, append-only, written server-side |

## Data model additions

These extend the tables in the feature map and data model artifact. The backend is Supabase (Postgres), so each block below becomes a table. Field names are a suggestion; use snake_case columns in Postgres.

```
teachers (existing, add)
  role            'teacher' | 'owner'          // owner unlocks /admin
  status          'trial' | 'active' | 'past_due' | 'paused' | 'canceled' | 'comped'
  plan            'teacher' | 'school'
  schoolId        -> schools, null for individual plans
  trialEndsAt     timestamp
  paidSince       timestamp | null
  canceledAt      timestamp | null
  cancelAtPeriodEnd boolean
  compReason      text
  lastActiveAt    timestamp
  tags            text[]
  ownerNotes      text                          // private to the owner

hubSettings  (one per teacher; same fields the setup wizard saves)
  teacherId, title, first, last, callMe, photoUrl, color, school, district,
  grades[], subjects[], gradingScale, categories[[name, weight]],
  pointsOn, ranksOn, feedApproval, parentReports,
  hiddenTabs[]    // tab ids from the Teacher Hub NAV
  tabNames{}      // tab id -> custom label
  updatedAt, updatedBy   // 'teacher' or 'owner'

periods  (existing; per teacher) name, course, joinCode, ...

subscriptions
  teacherId | schoolId, provider ('stripe' | 'paddle' | ...), providerCustomerId,
  providerSubscriptionId, status, currentPeriodEnd, priceCents (2500)

payments
  subscriptionId, amountCents, status ('paid' | 'failed' | 'refunded'),
  paidAt, refundedAt, providerPaymentId

schools
  name, district, contactName, contactEmail, seats, monthlyCents, renewsAt, status
  // monthlyCents is the plan's value spread per month, used for MRR;
  // the money itself arrives through invoices

invoices
  number ('CB-2026-001'), schoolId | null, billTo {name, contact, email, address},
  poNumber, issuedAt, termsDays, dueAt, serviceFrom, serviceTo,
  discountType ('pct' | 'amt'), discountValue, notes,
  status ('draft' | 'sent' | 'paid' | 'void')   // overdue = sent and past dueAt
  sentAt, paidAt, paidMethod, paidReference, providerInvoiceId, pdfUrl

invoiceLines
  invoiceId, description, quantity, unitPriceCents, sortOrder

mrrSnapshots  (one row per day or month, written by a scheduled job)
  at, individualMrrCents, districtMrrCents, payingTeachers, schoolSeats,
  newMrrCents, churnedMrrCents

schoolLeads
  schoolName, contactName, contactEmail, teacherCount, stage, createdAt

conversations
  teacherId, status ('bot' | 'open' | 'closed'), ownerUnread, teacherUnread,
  lastMessageAt

messages
  conversationId, from ('teacher' | 'bot' | 'owner' | 'system'), text, createdAt,
  botMissed boolean   // true when the bot could not answer

botConfig  (single row)
  enabled, botName, ownerName, greeting, replyTimeNote,
  faq [{ question, keywords[], answer }]

emailTemplates
  key, name, subject, body, automaticTrigger ('signup' | 'trial_7d' | 'trial_2d' |
  'trial_ended' | 'payment_failed' | null), enabled

emailSends
  templateKey, subject, segment, recipientCount, sentAt, sentBy, providerBatchId

announcements
  text, tone ('y' | 'b' | 'r'), link, linkText, audience ('all' | 'trial' | 'paying'),
  live, createdAt, endedAt

activityEvents  (or a daily rollup table)
  teacherId, kind ('login' | 'grade' | 'game_hosted' | ...), at

auditLog  (append-only)
  actorId, action, teacherId | null, details json, at
```

## What each live feature needs

- **Owner sign-in.** `/admin` must require a signed-in account with `role = 'owner'`, checked on the server for every query and action. Hiding the link is not enough.
- **Backend: Supabase.** Postgres tables for everything above. Row Level Security gives teachers access to their own rows only, and the owner role (`teachers.role = 'owner'`, checked in policies and Edge Functions) gets everything. Supabase Realtime pushes new `messages` to the admin inbox and the hub chat box. Finance reports are SQL views over `payments`, `invoices` and `mrr_snapshots`; a `pg_cron` job writes the nightly snapshot and the trial-reminder emails. Payment webhooks, sending email, rendering invoice PDFs and calling the AI bot run in Edge Functions, with API keys kept as Supabase secrets.
- **Payments.** Extend trial, comp, refund, cancel and retry map to calls on the payment provider's API. Stripe Billing and Paddle both support a free trial without a card, which matches the pricing page. Webhooks (payment succeeded, payment failed, subscription canceled) keep `teachers.status` in sync.
- **Email.** A sending service (for example Resend, Postmark or Cloudflare Email Sending) and a verified sending domain. A daily scheduled job sends the trial reminders. Receipts can come from the payment provider.
- **AI chat bot.** A Supabase Edge Function takes the teacher's message, sends it with the FAQ answers to a Claude model, and returns either an answer or a hand-off. Store the Anthropic API key as a server secret, never in the page. The keyword matcher in `support-chat.js` stays as the fallback.
- **Invoices.** Either render the PDF yourself (a server function with the same layout) and email it, or create the invoice in the payment provider so districts can pay by card or ACH from a hosted page. Paying by check stays a manual "Mark paid". Teachers covered by a plan must be skipped by the $25/month billing job.
- **Finance.** Exact history needs the `mrrSnapshots` job; the prototype rebuilds history from sign-up, paid and cancel dates. Processor fees come from the provider; the prototype estimates 2.9% + $0.30 per card payment.
- **View as teacher.** A short-lived, read-only session for that teacher's hub, written to the audit log.

## How the prototype pieces talk

On the deployed site, `/admin/` and `/teacher/` share the browser's localStorage, so the demo works end to end in one browser:

| Key | Written by | Read by |
| --- | --- | --- |
| `cb-admin` | Admin console | Admin console (sample teachers, schools, templates, audit log) |
| `cb-support` | Chat box and admin inbox | Both; updates live through the `storage` event |
| `cb-bot` | Admin chat bot page | Chat box |
| `cb-announce` | Admin announcements page | Banner in the Teacher Hub |
| `cb-setup`, `cb-hidden`, `cb-names` | Setup wizard, Teacher Hub, admin "View as teacher" | Teacher Hub |

The tab list in the admin console (`HUBNAV` and `PRESETS` in `public/admin/index.html`) is a copy of `NAV` and `PRESETS` in `public/teacher/index.html`. Keep them in sync when tabs change.
