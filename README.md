# Idea Vault

A private Home Screen app for Lawon and Tanaka: store ideas, pick what matters, track what you're building, open it from one place, and talk in end to end encrypted chat. More people can be invited later.

## What's inside

- **Focus**: the three projects you're on right now, the best ideas to look at next, and recent activity.
- **Ideas**: quick capture, search, impact and effort ratings, statuses (new, exploring, parked, dropped). One tap turns an idea into a project.
- **Building**: every project with its stage, progress, next step, owners and a link to open what you built.
- **Project page**: progress slider, progress log, notes, links, encrypted photos, and a chat thread for that project.
- **Chat**: one chat for everyone plus a thread per project. Replies, unread dots, notifications that never show what was written.
- **Team**: invite and remove people, owners and members, connector keys for Claude and Lovable, notifications, lock and sign out.

Your eight projects come preloaded: Yavo, Longday, the trading bot, Million Kwacha, Health navigator, the visa and scholarship agent, Exam Twin and the AI phone receptionist.

## How it stays private

- Everything you write (ideas, notes, progress, photos, messages) is encrypted on the phone with AES 256 before it is saved. The key comes from the vault passphrase, which never leaves your phones.
- The database only stores scrambled text. Row level security means only people on the member list can even fetch it, and only owners can invite or remove people.
- Signing in uses a one time code sent by email. No passwords to leak. Once the vault exists, only invited emails can make an account.
- A project you switch to **Claude can read** is stored readable so your connectors can use it. Chat and photos are always encrypted, whatever that switch says.
- Connector keys are shown once and stored only as a hash. Turn one off any time under Team.

There is no way to recover a forgotten passphrase. Write it down somewhere safe.

## Setup

The database (Supabase project `idea-vault`) and hosting (Vercel project `idea-vault`) are already set up. The tables, access rules, photo storage and a one-time setup code are in place. What's left needs the Supabase dashboard:

### 1. Supabase dashboard (about 5 minutes)

1. **Authentication, Emails, Templates.** In both **Magic Link** and **Confirm signup**, replace the body with:

   ```
   <h2>Your Idea Vault code</h2>
   <p>Enter this code in the app: <b>{{ .Token }}</b></p>
   ```

   The app signs in with the code, not a link, so it stays inside the Home Screen app instead of opening Safari.
2. **Authentication, URL Configuration.** Set **Site URL** to the app's address.
3. **Authentication, Hooks.** Add a **Before User Created** hook, type **Postgres**, schema `public`, function `hook_before_user_created`. Once the vault exists, only invited emails can make an account.
4. **Project Settings, API Keys.** Copy the **secret** key, and in Vercel add it as the environment variable `SUPABASE_SERVICE_ROLE_KEY` (type Sensitive, Production and Preview), then redeploy. Notifications and the Claude and Lovable connectors need it; the rest of the app works without it.

### 2. Setting up from scratch (only for a new copy)

Run `supabase/schema.sql` in the SQL Editor (safe to run again), add the row `setup_code_sha256` to `app_secrets` with the SHA-256 hex of a setup code in capitals, then import the repo in Vercel with `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (the publishable key) and `SUPABASE_SERVICE_ROLE_KEY`.

### 3. Your iPhone

1. Open the Vercel address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.
3. Open **Vault** from the Home Screen, enter your email and the code.
4. Enter your name, the vault name and the one-time **setup code** you were given, choose a passphrase (or tap **Suggest one**), and keep the projects you want. The setup code stops anyone else from claiming the vault first, and it stops working once the vault exists.
5. Go to **Team**, switch on **Notifications** and allow them.

### 4. Add Tanaka

1. In **Team**, tap **Invite** and enter her email.
2. She installs the app the same way and signs in with her email code.
3. Give her the passphrase in person or on a call. Never by text or email.

### 5. Connect Claude and Lovable (optional)

1. On any project or idea you want Claude to see, open the menu and switch on **Claude can read**.
2. In **Team, Claude and Lovable**, tap **New key**.
3. **Claude**: choose Claude, make the key, copy the connector URL. In Claude go to **Settings, Connectors, Add custom connector**, name it Idea Vault and paste the URL.
4. **Lovable**: choose Lovable, make the key, copy the server URL and the token. In Lovable go to **Connectors, Add custom, MCP server**, paste the URL and choose **Bearer token** with the token. Lovable can use it while you build in its chat, not inside a published Lovable app.

What the connector can do: list shared projects, read one with its progress log, add a progress note, update stage, progress or next step, and add a new idea.

## Good to know

- Supabase's built in email sender only allows a few emails an hour. That's fine for two people. If you invite a bigger group, add your own email provider under **Authentication, SMTP Settings**.
- Removing someone takes them out immediately: the database refuses them, their connector keys stop working and their notifications stop. They still know the passphrase, so if that matters, start a new vault. Changing the passphrase in place is not built yet.
- Notifications on iPhone need iOS 16.4 or later and only work from the Home Screen app.
- Each phone can stay unlocked (the key is kept on the device in a form it cannot export) or ask for the passphrase every time. Use **Lock now** under Team when you hand your phone to someone.

## For developers

```
npm install
npm run dev      # local app, needs a .env with the two VITE_ variables
npm run check    # type check
npm test         # encryption tests
npm run build
```

Code map: `src/lib` (crypto, store, push, images), `src/screens` (all screens), `api` (Vercel functions: notifications and the MCP server), `supabase/schema.sql` (tables, access rules, functions).
