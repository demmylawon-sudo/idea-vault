# Idea Vault

A private Home Screen app for Lawon and Tanaka: store ideas, pick what matters, track what you're building, open it from one place, and talk in end to end encrypted chat. More people can be invited later.

## What's inside

- **Focus**: the three projects you're on right now, the best ideas to look at next, and recent activity.
- **Ideas**: quick capture, search, impact and effort ratings, statuses (new, exploring, parked, dropped). One tap turns an idea into a project.
- **Building**: every project with its stage, progress, next step, owners and a link to open what you built.
- **Project page**: progress slider, progress log, notes, links, encrypted photos, and a chat thread for that project.
- **Chat**: one chat for everyone plus a thread per project. Replies, unread dots, sent, delivered and seen ticks, emoji reactions (touch and hold a message), photos, documents, voice notes recorded in the app, a shared sticker tray that can import a whole WhatsApp chat export, and notifications that never show what was written.
- **Team**: your profile picture, invite and remove people, owners and members, connector keys for Claude and Lovable, notifications, lock and sign out.

Your eight projects come preloaded: Yavo, Longday, the trading bot, Million Kwacha, Health navigator, the visa and scholarship agent, Exam Twin and the AI phone receptionist.

## How it stays private

- Everything you write or send (ideas, notes, progress, photos, files, voice notes, stickers, messages, reactions, profile pictures) is encrypted on the phone with AES 256 before it is saved. The key comes from the vault passphrase, which never leaves your phones.
- The database only stores scrambled text. Row level security means only people on the member list can even fetch it, and only owners can invite or remove people.
- Everyone signs in with a username and password. No email addresses are collected, stored or shown. Accounts can only be made with the one-time setup code (the owner) or a one-time invite code from an owner. Codes are stored only as hashes and invite codes expire after 14 days.
- A project you switch to **Claude can read** is stored readable so your connectors can use it. Chat and photos are always encrypted, whatever that switch says.
- Connector keys are shown once and stored only as a hash. Turn one off any time under Team.

There is no way to recover a forgotten passphrase. Write it down somewhere safe.

## Setup

The database (Supabase project `idea-vault`) and hosting (Cloudflare Worker `ourideavault`, at https://ourideavault.demmylawon.workers.dev) are set up, including the access rules, photo storage, sign-up lock and a one-time setup code. Nothing is left to do in either dashboard.

### 1. Your iPhone

1. Open https://ourideavault.demmylawon.workers.dev in **Safari**.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.
3. Open **Vault** from the Home Screen. On a fresh vault it opens on **Set up the vault**: enter the setup code, pick a username and a password.
4. Enter your name and the vault name, choose a passphrase (or tap **Suggest one**), and keep the projects you want. The setup code works once.
5. Go to **Team**, switch on **Notifications** and allow them.

### 2. Add Tanaka

1. In **Team**, tap **Invite**, type her name, and tap **Make an invite code**.
2. Give her that code and the vault passphrase in person or on a call. Never by text or email.
3. She installs the app the same way, taps **I have an invite code**, and picks her own username and password.

If someone forgets their password, an owner taps the key button next to them in **Team** and sets a new one.

### 3. Setting up from scratch (only for a new copy)

Run `supabase/schema.sql` in the SQL Editor (safe to run again). Add two rows to `app_secrets`: `setup_code_sha256`, the SHA-256 hex of the setup code in capitals with dashes removed, and `server_key_sha256`, the SHA-256 hex of a long random server key. Build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key) in `.env`, put the same two values in `wrangler.jsonc`, run `npx wrangler secret put IDEA_VAULT_SERVER_KEY` with that server key, then `npx wrangler deploy`. A second host such as Vercel can share the database with its own server key, stored as `server_key_cf_sha256` or `server_key_sha256`. No Supabase secret key is needed, and email sign-in is not used.

### 4. Connect Claude and Lovable (optional)

1. On any project or idea you want Claude to see, open the menu and switch on **Claude can read**.
2. In **Team, Claude and Lovable**, tap **New key**.
3. **Claude**: choose Claude, make the key, copy the connector URL. In Claude go to **Settings, Connectors, Add custom connector**, name it Idea Vault and paste the URL.
4. **Lovable**: choose Lovable, make the key, copy the server URL and the token. In Lovable go to **Connectors, Add custom, MCP server**, paste the URL and choose **Bearer token** with the token. Lovable can use it while you build in its chat, not inside a published Lovable app.

What the connector can do: list shared projects, read one with its progress log, add a progress note, update stage, progress or next step, and add a new idea.

## Good to know

- Removing someone takes them out immediately: the database refuses them, their connector keys stop working and their notifications stop. They still know the passphrase, so if that matters, start a new vault.
- Notifications on iPhone need iOS 16.4 or later and only work from the Home Screen app.
- Files in chat can be up to 25 MB each, voice notes up to 10 minutes, stickers up to 3 MB. The free Supabase plan holds 1 GB of files in total.
- Starter stickers are Fluent Emoji by Microsoft, MIT licence (public/stickers/LICENSE.txt).
- Each phone can stay unlocked (the key is kept on the device in a form it cannot export) or ask for the passphrase every time. Use **Lock now** under Team when you hand your phone to someone.

## For developers

```
npm install
npm run dev      # local app, needs a .env with the two VITE_ variables
npm run check    # type check
npm test         # encryption tests
npm run build
```

Code map: `src/lib` (crypto, store, push, images), `src/screens` (all screens), `worker` (Cloudflare: notifications, push key and the MCP server), `server` (MCP logic shared with the Vercel functions in `api`), `supabase/schema.sql` (tables, access rules, functions).
