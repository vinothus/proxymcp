# webmcputil — Assessment for Full Website Use

## What’s included (good to go)

| Category | Tools | Covers |
|----------|--------|--------|
| **Page read** | get_page_info, get_page_text, get_page_structure | Title, URL, meta, visible text, headings, landmarks, counts |
| **Forms** | list_forms, submit_form, fill_field, get_form_state | Discover forms, fill fields, submit, read state. Supports input, textarea, select, checkbox, radio, contenteditable |
| **Discover** | list_input_elements, list_interactive_elements | Fillable fields (name/selector/placeholder); clickable elements (buttons, links, submit) |
| **Interact** | click_element, read_element, type_text | Click by selector or text; read text/attribute; type into inputs with events |
| **Dialogs** | list_dialogs, submit_dialog, close_dialog | Find modals, fill and submit, or close (native &lt;dialog&gt;, overlays) |

Plus: MutationObserver for dynamic forms, `getSelector()` for stable selectors, `setFieldValue()` with proper input/change events and select/checkbox/radio handling.

**Verdict:** Enough for most sites: login flows, forms, navigation by link/button, reading content, and simple modals.

---

## Gaps for “entire website” / edge cases

| Gap | Why it matters | Workaround today |
|-----|----------------|-------------------|
| **Scroll** | Content below the fold or inside scrollable areas may not be visible; some clicks fail if the element isn’t in view. | None in util. Rely on browser behavior or add scroll (see below). |
| **Scroll element into view** | Clicking an off-screen element can be unreliable. | Add `el.scrollIntoView()` before `el.click()` in click_element (recommended). |
| **Wait** | SPAs load content after navigation; list_* might run before DOM is ready. | Retry after a short delay from the caller, or add a small wait tool. |
| **Hover / mouseover** | Dropdowns and tooltips that open only on hover won’t open with click alone. | No workaround in util. |
| **Keyboard** | No “press key” (e.g. Enter, Tab, Escape) for non-input elements or shortcuts. | type_text can send text into focused input; no generic key press. |
| **File upload** | Setting `value` on `input[type=file]` is blocked by the browser. | Would need CDP/server-side file path injection; not in util. |
| **Cookies / storage** | No read/write of cookies or localStorage (e.g. for auth or session). | Use browser dev tools or server/API if available. |
| **iframes** | No switch-to-iframe or list iframes. Login or content inside an iframe is not directly accessible. | Only main frame is used. |
| **Multiple tabs** | No switch tab or enumerate tabs; single page context only. | Navigate in same tab only. |
| **Double-click / right-click** | Only single left click. Some UIs need double-click or context menu. | None in util. |
| **Execute arbitrary JS** | No “run this script in page and return result” for custom extraction or one-off actions. | Use read_element / get_page_text with selectors; no generic eval. |

---

## Implemented improvements

1. **Scroll into view before click** — Done in `toolClickElement` (and in hover/double-click/right-click).
2. **scroll_page** — Implemented. `direction`: down | up | top | bottom; optional `amount` (pixels), optional `selector` for a scrollable element.
3. **wait_ms** — Implemented. Waits 100–10000 ms (returns a Promise so the runner waits).
4. **hover_element** — Implemented. Dispatches mouseover, mouseenter, mousemove; use selector or text.
5. **press_key** — Implemented. Dispatches keydown/keyup for key (e.g. Enter, Escape, Tab) on active element or optional selector.
6. **double_click_element** — Implemented. Dispatches dblclick; selector or text.
7. **right_click_element** — Implemented. Dispatches mousedown/contextmenu/mouseup with button 2; selector or text.

---

## Summary

- **For most sites (login, forms, links, reading content, simple modals):** webmcputil is **good to go**.
- **For “entire website” with long pages, hover menus, file uploads, iframes, or heavy SPAs:** add **scroll-into-view on click** (and optionally scroll_page, wait, hover, press_key, and document limits for file/iframe/tabs).

Implementing **scroll into view before click** is the highest-impact, lowest-risk change.
