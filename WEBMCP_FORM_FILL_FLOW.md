# WebMCP: Use Combination of Tools to Understand Page, Then Fill and Submit

Use **get_page_structure**, **list_forms**, **list_interactive_elements**, **fill_field**, and **submit_form** / **click_element** together so the AI can understand the page and then fill fields and submit.

---

## 1. Understand the page (read tools)

Call these **first** to discover what’s on the page. Use the results to pick the right selectors/names for filling and clicking.

| Step | Tool | Purpose |
|------|------|--------|
| A | **get_page_structure** | High-level layout: headings, landmarks, regions. Use to confirm you’re on the right screen (e.g. login vs dashboard). |
| B | **list_forms** | All forms with **field names**, types, current values, and **selectors**. Use to find the **form id/name** and **field names** for the email/password. |
| C | **list_interactive_elements** | All clickable/input elements: inputs, buttons, links, with **selector**, **name**, **placeholder**, **id**. Use to find the exact **selector** or **name** for the email field and the **Continue** (or Submit) button. |

Optional: **get_page_text** to confirm visible labels (e.g. “Email”, “Log in to continue”).

---

## 2. Decide what to fill and what to click

From the outputs:

- **Email (or username) field**  
  - From **list_forms**: use the **field name** (e.g. `username`) or the **selector** for that input.  
  - From **list_interactive_elements**: use the **selector** or **name** of the input that looks like email (placeholder “Enter your email”, type email, etc.).

- **Submit / Continue**  
  - From **list_forms**: use **submit_form** with the **formId** and **fields** (and `submit: true`), **or**  
  - From **list_interactive_elements**: use **click_element** with **text** (e.g. `"Continue"`) or **selector** of the submit button.

---

## 3. Fill and submit (write tools)

| Step | Tool | Example |
|------|------|--------|
| D | **fill_field** | `{ "name": "username", "value": "user@example.com" }` or `{ "selector": "input[type=email]", "value": "user@example.com" }` |
| E | **submit_form** **or** **click_element** | **submit_form:** `{ "formId": "login-form", "fields": { "username": "user@example.com" }, "submit": true }` **or** **click_element:** `{ "text": "Continue" }` |

Prefer **fill_field** + **click_element** when the submit control is a button with visible text (e.g. “Continue”). Use **submit_form** when you have a classic form and want to fill and submit in one call.

---

## 4. Recommended flow (step-by-step)

```
1. get_page_structure()     → confirm page type (login, form, etc.)
2. list_forms()             → get form ids and field names
3. list_interactive_elements() → get exact selectors for email input and Continue button
4. fill_field({ name: "username", value: "user@example.com" })  // or use selector from step 3
5. click_element({ text: "Continue" })   // or submit_form if preferred
```

If the page is a **dialog/modal** (e.g. “Log in to continue” overlay):

- **list_dialogs** can list open dialogs.
- **list_interactive_elements** still finds inputs and buttons inside the dialog.
- Same flow: **fill_field** for email, **click_element** for “Continue”.

---

## 5. How each tool helps

| Tool | What it gives you | Use for |
|------|-------------------|--------|
| **get_page_structure** | Headings, landmarks, structure | Confirm context (login form vs other page). |
| **list_forms** | Form id/name, field names, types, selectors | **formId** and **field names** for submit_form / fill_field. |
| **list_interactive_elements** | Buttons, inputs, links with selector, name, placeholder, id | **Exact selector or name** for the email field and the **Continue** button. |
| **fill_field** | — | Set email (and password if needed) using **name** or **selector** from above. |
| **submit_form** | — | Fill and submit in one go when you have **formId** and **fields**. |
| **click_element** | — | Click “Continue” or “Submit” by **text** or **selector** from list_interactive_elements. |

---

## 6. Example: Jira “Log in to continue” with email

1. **list_forms** → find form (e.g. no id; use index or selector) and field **username** (or email).
2. **list_interactive_elements** → find `input[name="username"]` or `input[type=email]` and button with text “Continue”.
3. **fill_field** → `{ "name": "username", "value": "vinoth.paulraj@hidglobal.com" }`.
4. **click_element** → `{ "text": "Continue" }`.

No need to guess: **list_forms** and **list_interactive_elements** tell you the exact **name** and **selector** to use in **fill_field** and **click_element**.
