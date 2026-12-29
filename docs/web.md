# Frontend Bug & Problem Report (`web/`)

Audit of the Next.js 16 + NextAuth v5 + React 19 + Socket.IO frontend in `web/`.

---

## Summary by Severity

| Severity | Count | Key Themes |
| --- | --- | --- |
| **Critical** | 4 | 2 TypeScript compile errors (`next build` fails), dead `/tenants/[tenantId]/tickets` route (`404`), NextAuth 30-day session outliving 1-day backend JWT |
| **High** | 9 | Missing document upload UI + JSON vs multipart mismatch, `"AI is thinking…"` stuck 60s for agents, broken `SignupPage` role UI, wrong ticket stats & wrong creator name on tenant page, missing `BACKEND_URL` in `.env.local`, `getTenantTicket` return type mismatch, unguarded `response.json()` parsing, silent Socket.IO `connect_error`, missing org delete & member management UI |
| **Medium** | 10 | Unsaved settings wiped on single-section save, `"No organization found"` flash on settings load, `ChatMessageList` mislabeling customer as `"You"`, pagination stuck on oldest 50 messages, `useChat` loading/timer leaks, placeholder `/ai` `alert()`, `TenantForm` overwriting manual slug edits, unauthenticated/auth redirect gaps in `middleware.ts`, unused `connectDb.ts` & MongoDB deps |
| **Low** | 4 | Debug `console.log`s, duplicate `useSession()` call, unstyled `LogoutButton` & static navbar avatar, missing `/tickets` create button |

---

## 1. Build-Breaking TypeScript Errors (Verified with `npx tsc --noEmit`)

### 1.1 [CRITICAL] Invalid Import in `DocumentList.tsx` (`TS2724`)
- **File:** `web/features/tenantSettings/components/DocumentList.tsx` (lines 6–8)
- **Problem:** Imports `type { TenantDocument }` from `../../../shared/services/tenantSettings.service`, which does not export `TenantDocument` (it is defined in `web/shared/types/tenantSetting.types.ts`).
- **Impact:** `npx tsc --noEmit` and `next build` fail immediately.
- **Fix:** Import `TenantDocument` from `@/shared/types/tenantSetting.types`.

### 1.2 [CRITICAL] Non-Existent Import in `useTickets.ts` (`TS2724`)
- **File:** `web/features/tickets/hooks/useTickets.ts` (line 3)
- **Problem:** Imports `fetchTenantTickets` from `../../../shared/services/tickets.service`, which does not export `fetchTenantTickets` (it only exports `getTenantTicket`).
- **Impact:** `npx tsc --noEmit` and `next build` fail immediately.
- **Fix:** Remove the unused `fetchTenantTickets` import (and rename `getTenantTicket` to `getTenantTickets` returning `Promise<Ticket[]>`).

---

## 2. Authentication, Session & Routing (`auth.ts`, `middleware.ts`, `SignupPage.tsx`, `LoginPage.tsx`)

### 2.1 [CRITICAL] NextAuth Session (30 Days) Outlives Backend JWT (1 Day)
- **Files:**
  - `web/auth.ts` (lines 60–84)
  - `web/middleware.ts` (lines 4–13)
- **Problem:** `auth.ts` uses `session: { strategy: "jwt" }` (NextAuth default `maxAge` = 30 days), while the Express backend issues `accessToken` with `expiresIn: "1d"`. `auth.ts` never decodes/checks the backend `accessToken` `exp` claim, and the frontend services never handle `401` by signing out.
- **Impact:** After 24 hours, `middleware.ts` keeps treating the user as logged in for 29 more days while every backend REST and Socket.IO request fails with `401 Invalid or expired token`.
- **Fix:** Set NextAuth `session.maxAge` <= backend JWT TTL (or validate `exp` inside the `jwt` callback and invalidate the session / trigger `signOut()` on `401`).

### 2.2 [HIGH] `auth.ts` Uses `BACKEND_URL` Which Is Missing From `web/.env.local`
- **Files:**
  - `web/auth.ts` (lines 21–22)
  - `web/.env.local`
- **Problem:** `web/.env.local` defines `NEXT_PUBLIC_BACKEND_URL`, while `auth.ts` reads `process.env.BACKEND_URL || "http://localhost:2000"`.
- **Impact:** Changing `NEXT_PUBLIC_BACKEND_URL` in `.env.local` leaves NextAuth login pointing at `http://localhost:2000`.
- **Fix:** Use `process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:2000"`.

### 2.3 [HIGH] Broken Role Selector Copy in `SignupPage.tsx`
- **File:** `web/features/auth/components/SignupPage.tsx` (lines 14, 37–69, 76–79)
- **Problem:** The role selection view (`if (!role) { ... }`) is commented out on lines 37–69, yet lines 76–79 still render `"Joining as a Customer"` with a `"Change"` button whose `onClick={() => setRole(null)}` does nothing.

### 2.4 [MEDIUM] Missing Auth Redirects & Unused DB/Auth Files
- **Files:**
  - `web/middleware.ts` (lines 4–13)
  - `web/features/auth/components/LoginPage.tsx` (line 31)
  - `web/lib/connectDb.ts`
  - `web/lib/auth/session.ts`
  - `web/package.json` (lines 12–16)
- **Problems:**
  - `middleware.ts` does not redirect already-logged-in users away from `/login` or `/signup`, and `LoginPage.tsx` hardcodes `router.push("/dashboard")` ignoring `callbackUrl`.
  - `web/lib/connectDb.ts` (`MONGODB_URL`), `web/lib/auth/session.ts`, and `package.json` dependencies `@auth/mongodb-adapter`, `bcryptjs`, `mongodb`, `mongoose` are unused dead code in the frontend.

---

## 3. Broken Routes, Missing Features & API Contract Mismatches

### 3.1 [CRITICAL] Dead Link to `/tenants/[tenantId]/tickets` (`404 Not Found`)
- **File:** `web/app/tenants/[tenantId]/page.tsx` (lines 289–294)
- **Problem:** Renders `<Link href={/tenants/${id}/tickets}>View all tickets →</Link>`, but there is no `web/app/tenants/[tenantId]/tickets/page.tsx` route anywhere in `web/app/`.
- **Impact:** Clicking `"View all tickets →"` from any organization workspace page navigates to a `404` page.

### 3.2 [HIGH] Document Upload Missing in UI & `createTenantDocument` Sends Incompatible Payload
- **Files:**
  - `web/shared/services/tenantSettings.service.ts` (lines 73–94)
  - `web/app/settings/page.tsx` (lines 621–635)
  - `web/features/tenantSettings/components/DocumentList.tsx` (lines 26–28)
- **Problem:**
  - `SettingsPage` has no file upload input or upload handler (and explicitly notes uploads aren't connected).
  - `tenantSettings.service.ts` implements `createTenantDocument` by sending `application/json` metadata (`originalName`, `storageKey`, `mimeType`, `size`), whereas the backend (`POST /api/tenant-settings/:tenantId/documents`) requires `multipart/form-data` with field `"file"` and rejects non-file requests with `400 File is required`.

### 3.3 [HIGH] Missing Organization Deletion & Member Management UI
- **Files:**
  - `web/features/tenants/hooks/useTenants.ts` (lines 149–177)
  - `web/app/settings/page.tsx`
- **Problem:** `useTenants` exposes `deleteTenant`, and the backend defines `OrganizationMember` (`owner`/`admin`/`agent`), but no UI in `web/` exposes deleting an organization or inviting/managing team members.

### 3.4 [MEDIUM] Placeholder `/ai` Page Calls `window.alert()`
- **File:** `web/app/ai/page.tsx` (lines 12–17)
- **Problem:** Linked in the main `Navbar`, but submitting the form only triggers `alert("AI Assistant is coming soon!")`.

---

## 4. Tenants, Tickets & Settings Pages (`tenants`, `tickets`, `settings`, `services`)

### 4.1 [HIGH] `tenants/[tenantId]/page.tsx` Shows Incorrect Ticket Stats & Wrong "Creator Name"
- **File:** `web/app/tenants/[tenantId]/page.tsx` (lines 36–39, 96–121, 234–238)
- **Problems:**
  - `"Open Tickets"` displays `filteredTickets.length` (the total filtered count, not open tickets), while `"In Progress"` and `"Resolved"` are hardcoded to `"—"` `"Awaiting statistics API"`, even though `useTickets` already computes `stats: { total, open, inProgress, resolved }`.
  - `<InfoCard label="Creator Name" value={user?.name || "Not available"} />` displays the **logged-in viewer's** username as the organization's creator on every organization page.
  - Calls `useSession()` twice on lines 36 and 39, and destructures `fetchTenantTickets` on line 48 without using it.
  - `statusStyles[tenant.status]` and `planStyles[tenant.plan]` (lines 166, 206) lack fallback classes.

### 4.2 [HIGH] `tickets.service.ts` Return-Type Bug & Fragile `response.json()` Error Handling
- **Files:**
  - `web/shared/services/tickets.service.ts` (lines 17, 30, 45, 51–66, 75, 89)
  - `web/shared/services/chat.service.ts` (lines 31, 46, 60)
  - `web/shared/services/auth.service.ts` (line 14)
- **Problems:**
  - `getTenantTicket` (`tickets.service.ts:51`) is typed as returning `Promise<Ticket>` (singular), while actually returning `result.tickets` (an array).
  - `tickets.service.ts`, `chat.service.ts`, and `auth.service.ts` call `await response.json()` without `.catch(() => ({}))`. Any non-JSON server error (502/504/HTML page) throws `SyntaxError` and hides the real HTTP failure.
  - `tickets.service.ts` also leaves debug `console.log` calls on lines 52, 60, 68, 87 (and `useTickets.ts:36`).

### 4.3 [HIGH] `useTickets.ts` Wrong Error Message & Dashboard/Tickets Scope Gap
- **File:** `web/features/tickets/hooks/useTickets.ts` (lines 25–43, 106)
- **Problems:**
  - Line 106 (`fetchTenantTickets` catch block) displays `"Failed to delete ticket"` on failure instead of `"Failed to load tenant tickets"`.
  - `/dashboard` and `/tickets` pass `""` to `useTickets("")`, which only calls `GET /api/tickets` (tickets *created by* the user), so org owners/agents do not see customer tickets assigned to their organizations.

### 4.4 [MEDIUM] `SettingsPage` Wipes Unsaved Section Edits on Save & Flashes Empty State
- **Files:**
  - `web/app/settings/page.tsx` (lines 52–71, 149–179)
  - `web/features/tenantSettings/hooks/useTenantSettings.ts` (lines 58–133)
- **Problems:**
  - Saving **one** settings section updates `settings` in `useTenantSettings`, which fires `useEffect(() => setLocalSettings(settings), [settings])` (`settings/page.tsx:69-71`) and **discards unsaved edits** in all other sections (`profile`, `ai`, `support`, `policies`).
  - On initial render (before `loadMyTenants` starts), `tenantsLoading` is `false` and `myTenants` is `[]`, causing a brief flash of `"No organization found"` (`settings/page.tsx:165-179`).
  - `useTenantSettings` has no `AbortController` / request-id guard, so rapidly switching organizations in the `<select>` can apply a slower response from the previous tenant.

### 4.5 [MEDIUM] `TenantForm.tsx` Overwrites Custom Slugs & `Modal.tsx` Scroll-Lock Bug
- **Files:**
  - `web/features/tenants/components/TenantForm.tsx` (lines 16–20)
  - `web/shared/ui/Modal.tsx` (lines 12–21)
- **Problems:**
  - Typing in `"Organization Name"` always overwrites the `slug` input even if the user manually customized it.
  - `Modal` sets `document.body.style.overflow = "unset"` whenever `isOpen` is `false` (even on initial mount when closed), which can override page scroll styles.

---

## 5. Real-Time Ticket Chat & Socket.IO (`useChat.ts`, `TicketChatPanel.tsx`, `ChatMessageList.tsx`, `ChatInput.tsx`)

### 5.1 [HIGH] `useChat.ts` Triggers 60s `"AI is thinking…"` Indicator Even for Agent Replies or Disabled AI
- **File:** `web/features/ticketMessage/hooks/useChat.ts` (lines 140–148)
- **Problem:** After `apiSendMessage` succeeds, `sendMessage()` unconditionally sets `setAiTyping(true)` with a 60-second fallback timer — even when the sender is an **agent/owner** (where the backend never triggers AI generation) or when the tenant has `ai.enabled = false` / `ai.autoRespond = false`.
- **Impact:** Agents see a false `"AI Assistant thinking…"` spinner for 60 seconds after every message they send.

### 5.2 [HIGH] `useChat.ts` Loading Hang, Swallowed Socket Errors & Uncleaned Timers
- **File:** `web/features/ticketMessage/hooks/useChat.ts` (lines 26, 40–42, 64–119, 163–171)
- **Problems:**
  - `loading` initializes to `true`, and `loadMessages()` returns early on line 41 if `sessionStatus === "loading" || !accessToken || !ticketId` — if `sessionStatus === "unauthenticated"` or `ticketId` is empty, `loading` stays `true` forever.
  - Socket setup has no `socket.on("connect_error", ...)` listener; auth or connection errors leave status silently `"Offline"` with no error banner.
  - `emitTyping` fires on every keystroke without throttling, and `typingTimerRef` / `aiTypingTimerRef` are never cleared in the unmount cleanup.
  - `loadMessages` calls `apiFetchMessages(ticketId, accessToken)` with default `page = 1, limit = 50` (and backend returns oldest first), so tickets with >50 messages never display newer messages beyond the first 50.
  - Line 49 checks `result.messages.length >= 0` (always `true`).

### 5.3 [MEDIUM] `ChatMessageList.tsx` Mislabels Customer Messages & Ignores Attachments
- **File:** `web/features/ticketMessage/components/ChatMessageList.tsx` (lines 11–20, 50–54)
- **Problems:**
  - `senderLabel(senderType)` returns `"You"` for all `"customer"` messages regardless of `isOwn` — so an agent viewing a customer's message sees it labeled `"You"`.
  - `TicketMessage.attachments` is never rendered in `MessageBubble` (and `ChatInput` has a disabled `<Paperclip>` button).

---

## 6. Minor UI / Cleanup Issues

### 6.1 [LOW] Debug Logs, Unstyled Logout Button & Missing Create-Ticket Entry on `/tickets`
- **Files:**
  - `web/app/page.tsx` (lines 12, 34–43): `console.log(userData)` and `"Start"` + `"Go to workspace"` buttons both link to `/dashboard`.
  - `web/features/auth/components/LogoutButton.tsx` (line 8): Plain unstyled `<button>Sign Out</button>` in both desktop and mobile navbar.
  - `web/shared/ui/Navbar.tsx` (line 103): Static gradient circle instead of user profile/initials.
  - `web/app/tickets/page.tsx`: No `"Create Ticket"` button on `/tickets` (ticket creation is only accessible inside `/tenants/[tenantId]`).
