# Launching a store for a new owner

The HoggBuilt way to put a boutique online in one sitting at the owner's computer. Everything runs on her own accounts: her GitHub, her Cloudflare, her Square, her domain. She pays Cloudflare and Square directly (both $0 a month at her size), and you never hold her passwords.

## Before the visit

1. **Make her kit folder.** A folder with `store-kit.json` and her logo and photo files. The JSON is the `setup_store` profile (see `SETUP-PASTE.md` for the fields), except each picture names a file in the folder: `"brand_images": { "logo": { "file": "wordmark.png" } }`, and the same for `logo_mark`, `logo_tall`, `logo_footer`, `icon`, `owner_photo` and `top_photo`. Leave out anything you don't know yet. Zip it; a kit is usually well under 1 MB.
2. **Check her domain is free.** For a .com, `https://rdap.verisign.com/com/v1/domain/<name>.com` answers 404 when nobody has it. Have two backups ready.
3. **Send yourself the launch email:** the kit zip and the links below with her store's details filled in.
4. **Ask her to bring:** her laptop, her phone (sign-up codes come by text and email), the card she'll use for her domain and for Cloudflare's photo storage, and her Square login.

## At her computer, in order

1. **Her email works on this computer.** Every account below sends her a code.
2. **GitHub account** (holds her copy of the store): https://github.com/signup. She types her own password.
3. **Cloudflare account** (runs the store): https://dash.cloudflare.com/sign-up
4. **Turn on photo storage (R2):** Cloudflare dashboard, Storage & databases, R2 Object Storage, turn it on. It asks for a card; it stays at $0 on her size of store. Don't pick a paid plan.
5. **Make the store:** https://deploy.workers.cloudflare.com/?url=https://github.com/christopheraaronhogg/boutique-store-template
   - Sign in to GitHub and Cloudflare when asked and tap Allow.
   - `OWNER_PASSWORD`: she picks a store password of 10 or more characters and writes it down. You don't keep it.
   - `STORE_KEY`: paste 48 random letters and numbers (nobody needs to keep it).
   - Create and Deploy. Copy the address it shows (it ends in `.workers.dev`).
6. **Load her kit:** open the store address plus `/admin`, sign in with her password, tap Store info, then "Set up from a kit". Pick every file in the kit folder at once and tap "Set up the store". One undo under Recent changes puts it back.
7. **Fill the three placeholders** on Store info: the top photo, her photo, and her story in her own words. Then Pickup and returns: how pickup works and her return policy. Until these are done the site says "goes here" in those spots.
8. **Her domain:** Cloudflare, Domain Registration, Register Domains (https://dash.cloudflare.com/?to=/:account/domains/register). She pays for it. Then Workers & Pages, the store, Settings, Domains & Routes, Add, Custom domain, and type it in.
9. **New-order emails:** in Cloudflare, open the domain, Email, Email Routing, turn it on (tap Add records). Under Destination addresses add her email and she taps the link Cloudflare sends. Then in the store manager, Store info, Order emails: "Send new orders to" is her email, "Send from" is `orders@` her domain. Save, then tap "Send a test order email".
10. **Square:** follow `SQUARE.md`. For the quickest go-live, go straight to Production keys and buy a $1 test purse with a real card, then refund it in her Square app and delete the purse.
11. **Her AI assistant:** install it on her phone and computer, add a custom connector with the store address plus `/mcp`, type the store password and tap Allow. Then add her first purse together: one photo and a price, and let the assistant write the name and description.
12. **Let HoggBuilt help later:** in Cloudflare, Manage Account, Members, Invite (Administrator), and on GitHub her store repo, Settings, Collaborators, Add people.
13. **Hand over:** her store address, `/admin`, and how to add a purse. Her password stays with her.

## If something goes wrong

- A step fails in the store: it says why in plain words; fix that part and try again.
- The deploy button fails: the template repo is public and must have this folder's contents at its top level.
- The site breaks after a change: Cloudflare, Workers & Pages, the store, Deployments, Rollback (see `AGENTS.md`).
