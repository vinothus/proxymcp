# How to Get Page Details and Complete the Work

This guide describes how to use WebMCP tools to **understand a page** and then **complete the work** (fill forms, click buttons, submit). Use it when automating login, forms, or any page interaction.

---

## Prerequisites

- **ProxyMCP** server running (e.g. `node index.js` or via Cursor MCP).
- **Headed browser** (optional but useful): use `proxymcp-switch_to_headed_browser` so you can see the page.
- **StealthProxy UI** open and connected at http://localhost:3001 so WebMCP channel tools are available.
- **Channel name**: When the proxy UI connects from localhost:3001, tools appear as **`channelslocalhost_3001-<tool_name>`**. Use that prefix when calling from Cursor.

---

## Step 1: Get page details (understand the page)

Call these tools to discover what’s on the page. Use the results to choose the right selectors/names for filling and clicking.

### 1.1 Page text and structure

| Tool | Purpose |
|------|--------|
| **channelslocalhost_3001-get_page_text** | Visible text on the page. Confirms you’re on the right screen (e.g. “Log in to continue”, “Email”). |
| **channelslocalhost_3001-get_page_structure** | Headings, landmarks, counts (forms, links, buttons). Use for high-level context. |
| **channelslocalhost_3001-get_page_info** | Page title, URL, meta description. |
| **channelslocalhost_3001-get_current_url** | Current URL. |

**Example:** Call `get_page_text` with `{}` to see all visible text and confirm it’s the login page.

---

### 1.2 Fillable fields (inputs)

| Tool | Purpose |
|------|--------|
| **channelslocalhost_3001-list_input_elements** | All **fillable** fields: `input` (text, email, password), `textarea`, `select`. Returns **name**, **id**, **placeholder**, **selector**, **type**. Use this to find the email/password field for **fill_field**. |

**Returns:** e.g. `{ "tag": "input", "type": "email", "name": "username", "id": "username-uid25", "placeholder": "Enter your email", "selector": "#username-uid25" }`.

**Example:** Call `list_input_elements` to get the email field’s `name` or `selector`, then use that in **fill_field**.

---

### 1.3 Clickable elements (buttons, links)

| Tool | Purpose |
|------|--------|
| **channelslocalhost_3001-list_interactive_elements** | **Clickable** elements: buttons, links, submit buttons, `[role="button"]`, etc. Returns **text**, **selector**, **type**. Use this to find the “Continue”, “Next”, or “Submit” button for **click_element**. |

**Note:** Does *not* include text/email/password inputs; use **list_input_elements** for those.

**Example:** Call `list_interactive_elements` to find the submit button (e.g. text `"Continue"` or selector `#login-submit`), then use **click_element** with that.

---

### 1.4 Forms (optional)

| Tool | Purpose |
|------|--------|
| **channelslocalhost_3001-list_forms** | All `<form>` elements with their **fields** (name, type, selector). Use when the page uses a classic HTML form. |
| **channelslocalhost_3001-get_form_state** | Current values of fields in a form (by formId). |

**Note:** Many modern login UIs (e.g. Jira, Microsoft) use `<div>`-based layouts without a `<form>` tag. In those cases **list_input_elements** and **list_interactive_elements** are more reliable than **list_forms**.

---

## Step 2: Complete the work (fill and submit)

Use the **name** or **selector** from Step 1 to fill fields and click the submit button.

### 2.1 Fill a field

| Tool | Arguments | Example |
|------|-----------|--------|
| **channelslocalhost_3001-fill_field** | `name` or `selector`, and `value` | `{ "name": "username", "value": "user@example.com" }` or `{ "selector": "#i0116", "value": "user@example.com" }` |

Use the **name** or **selector** from **list_input_elements**.

---

### 2.2 Click the submit / next button

| Tool | Arguments | Example |
|------|-----------|--------|
| **channelslocalhost_3001-click_element** | `text` (visible text) or `selector` | `{ "text": "Continue" }` or `{ "selector": "#login-submit" }` or `{ "selector": "#idSIButton9" }` |

Use the **text** or **selector** from **list_interactive_elements**.

---

### 2.3 Alternative: submit a form in one go

If the page has a `<form>` and you have **formId** and **fields** from **list_forms**:

| Tool | Arguments |
|------|-----------|
| **channelslocalhost_3001-submit_form** | `formId`, `fields` (object), `submit` (boolean). Fills and optionally clicks submit. |

---

## End-to-end flow (summary)

```
1. get_page_text()                    → Confirm page (e.g. "Log in to continue")
2. list_input_elements()              → Get email/password field: name, selector
3. list_interactive_elements()        → Get submit button: text "Continue" or selector
4. fill_field({ name: "...", value: "user@example.com" })
5. click_element({ text: "Continue" }) or click_element({ selector: "#login-submit" })
```

If the page changes (e.g. redirect to Microsoft login), repeat from step 1: the email field might be `loginfmt` with selector `#i0116`, and the button might be “Next” with selector `#idSIButton9`.

---

## Example: Jira “Log in to continue”

1. **list_input_elements** → `{ "name": "username", "selector": "#username-uid25", "type": "email" }`
2. **list_interactive_elements** → `{ "text": "Continue", "selector": "#login-submit" }`
3. **fill_field** → `{ "name": "username", "value": "vinoth.paulraj@hidglobal.com" }`
4. **click_element** → `{ "text": "Continue" }`

---

## Example: Microsoft sign-in (after Jira redirect)

1. **list_input_elements** → `{ "name": "loginfmt", "id": "i0116", "selector": "#i0116" }`
2. **list_interactive_elements** → `{ "text": "Next", "selector": "#idSIButton9" }`
3. **fill_field** → `{ "name": "loginfmt", "value": "vinoth.paulraj@hidglobal.com" }`
4. **click_element** → `{ "selector": "#idSIButton9" }`

---

## Tool reference (channel: channelslocalhost_3001)

| Category | Tools |
|----------|--------|
| **Page read** | get_page_text, get_page_info, get_page_structure, get_current_url |
| **Discover inputs** | list_input_elements |
| **Discover clickables** | list_interactive_elements |
| **Forms** | list_forms, get_form_state |
| **Do the work** | fill_field, type_text, click_element, submit_form |
| **Screenshot** | take_screenshot |

Always use the **channelslocalhost_3001-** prefix when the proxy UI is connected from http://localhost:3001.

---

## Troubleshooting

- **“Field not found”** – The page may have changed (e.g. redirect). Call **list_input_elements** again and use the new **name** or **selector**.
- **“Element not found”** – Call **list_interactive_elements** again; button text or selector may have changed.
- **Tools not found** – Ensure the StealthProxy UI is open and connected, then reload MCP tools in Cursor so it sees **channelslocalhost_3001-*** tools.
