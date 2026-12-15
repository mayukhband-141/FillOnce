# FillOnce - autofill that learns

Type your details once. FillOnce learns them from the forms you submit and fills matching fields across sites — even when labels, IDs, or input types differ. Everything is stored locally in your browser; there is no server, no account, and no network access.

Works in Chrome, Edge, Brave, and other Chromium browsers (Manifest V3, Chrome 110+).

## Install (unpacked)

1. Clone or download this repository.
2. Open `chrome://extensions` (or `edge://extensions`) and switch on **Developer mode**.
3. Click **Load unpacked** and pick the `fillonce` folder.
4. Pin the toolbar icon. Serve `demo/` over HTTP (for example `python -m http.server 8000` inside `demo/`), fill `http://localhost:8000/demo-form.html`, press Submit, then open `http://127.0.0.1:8000/demo-form-2.html` to test cross-domain autofill.

Content scripts run on HTTP/HTTPS URLs and `file://` pages (for local HTML files, enable **Allow access to file URLs** on FillOnce's **Details** page in `chrome://extensions`). Browser-internal pages like `chrome://` / `edge://` still cannot be scripted by extensions.

## How it works

**Learning & normalization.** When you submit a form, press Enter, click a Submit/Next/Save button, or leave a page, FillOnce reads edited fields and normalizes them into canonical keys (`firstName`, `lastName`, `fullName`, `email`, `phone`, `dob`, `address1`, `city`, `state`, `postal`, `country`, `company`, `jobTitle`, `college`, `course`, `department`, `rollNumber`, `graduationYear`, etc.). Custom/qualified fields (such as *Father's Name* or *Permanent Address*) are normalized into deduplicated `x:` keys and value-checked so duplicates never pile up.

**Matching & cross-control fill.** Fields are matched via `autocomplete`, visible label, `aria-label`, placeholder, `name`/`id`, and `type` (with English, Bengali, and Hindi keyword support). Values transfer across `<select>` (single and `multiple`), `<datalist>`, `<input type="radio">`, checkboxes/switches (boolean Yes/No and multi-checkbox groups), choice pills, custom ARIA dropdowns/comboboxes, split `DD`/`MM`/`YYYY` birth dates, and cascading `Country -> State -> City` dropdowns.

**Unsure highlights & review alert.** Clicking into a form (or clicking the page fill pill / `Alt+Shift+F`) opens a centered closed-Shadow-DOM review alert showing each planned `Field -> Value`, flagging heuristic/approximate matches with amber badges (`from nearby text`, `partial option match`, assumed date formats) and keeping sensitive fields masked and unchecked until you confirm. After filling, confident fields flash green and unsure fields stay outlined in amber with **Looks good**, **Undo unsure**, and **Undo all**.

**Changing values.** Typing a different value for a saved field prompts **Update**, **This site only**, or **Keep old**. Unanswered prompts are queued safely in the toolbar popup (with badge count) and in Settings, even across page navigation.

**Context detection & site rules.** FillOnce detects page intent (`banking`, `college`, `job`, `app`, `general`):
- **Banking / checkout:** automatically enforces **Strict** mode (pill-only, no auto-learn) and blocks `recipient`/`receiver`/`beneficiary` fields.
- **Web apps / search UIs:** skips non-profile search/filter inputs (e.g. repository/branch finders) and conversational survey questions.
- **Customization:** bind domains or wildcards (`*.ac.in`, `*.edu`) to specific profiles or modes directly in the popup or Settings, and ignore individual fields with one click.

## Privacy and safety

- **Need-to-know vault access:** content scripts send only the field keys visible on the active form; unused profile fields never leave the background service worker.
- **First-visit domain confirmation:** enabled by default (`Ask before filling a new site`) so untrusted domains show what will be shared (**Allow & fill**, **Just once**, or **Block site**) before anything touches the DOM.
- **Sensitive ID gating:** Aadhaar, PAN, passport, SSN, IFSC, and bank account numbers are never auto-learned; if added manually in Settings, they require a separate explicit pill click to fill.
- **Hard-blocked:** passwords, card numbers, CVV, OTP, CAPTCHA, ATM/UPI PINs, and legal/marketing checkboxes (`Terms`, `Privacy policy`, `Newsletter`, `Remember me`).
- **Anti-honeypot & iframe protection:** hidden, `< 4px`, low-opacity (`< 0.1`), clipped, off-screen, or occluded inputs are ignored; cross-origin iframes stay pill-only and never auto-learn silently.
- **Optional encryption & auto-lock:** AES-256-GCM (PBKDF2-SHA256, 200,000 iterations) with configurable idle auto-lock (`15m`, `30m`, `1h`, or browser close) stored in `chrome.storage.session`.
- **Minimal permissions:** `storage`, `contextMenus`, `activeTab` — zero `tabs` permission, zero network calls.

## Project structure

```text
manifest.json                Manifest V3 configuration
src/fields.js                Field classifier, context detector, DOM & choice helpers
src/content.js               Page scanning, filling, unsure UI, learning, toasts
src/store.js                 Storage, encryption, auto-lock, dedup & merge logic (service worker)
src/background.js            Message API, badge, shortcuts, context menu
src/rpc.js                   Message helper for popup and options pages
popup/                       Toolbar popup (site rules, quick fill/learn, pending queue)
options/                     Full settings page (profiles, fields, rules, encryption, export/import)
demo/                        Local demo, stress-test, and evaluation HTML forms
test/classify.test.js        Node unit tests
.github/workflows/test.yml   CI test & syntax workflow
```

Run tests with:

```bash
node test/classify.test.js
```

## Known limits

- Fields inside closed shadow roots are skipped.
- Matching is heuristic; use **Ignore field**, site rules, or **Settings** if a site's labels are unusual.
- Firefox is not supported as-is (requires adapting MV3 service worker and session storage APIs).
