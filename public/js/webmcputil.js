(function () {
    'use strict';

    // --- Configuration ---
    var scriptTag = document.currentScript;
    var globalOpts = window.WEBMCP_UTIL_OPTIONS || {};

    var config = {
        color: attr('color') || globalOpts.color || '#6366f1',
        position: attr('position') || globalOpts.position || 'bottom-right',
        inactivityTimeout: parseInt(attr('timeout')) || globalOpts.inactivityTimeout || 3600000,
        maxTextLength: parseInt(attr('max-text')) || globalOpts.maxTextLength || 8000
    };

    function attr(name) {
        return scriptTag && scriptTag.getAttribute('data-' + name);
    }

    // --- Helpers ---
    var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, SVG: 1, TEMPLATE: 1 };

    function mcpResult(text) {
        return { content: [{ type: 'text', text: String(text) }] };
    }

    function isVisible(el) {
        if (!el || el.nodeType !== 1) return false;
        if (el.getAttribute('aria-hidden') === 'true') return false;
        var style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    }

    function getSelector(el) {
        if (!el || el.nodeType !== 1) return '';
        if (el.id) return '#' + CSS.escape(el.id);
        if (el.name && el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') {
            var byName = document.querySelectorAll(el.tagName + '[name="' + el.name + '"]');
            if (byName.length === 1) return el.tagName.toLowerCase() + '[name="' + el.name + '"]';
        }
        var path = [];
        var current = el;
        while (current && current !== document.body && current !== document.documentElement) {
            var tag = current.tagName.toLowerCase();
            if (current.id) {
                path.unshift('#' + CSS.escape(current.id));
                break;
            }
            var parent = current.parentElement;
            if (parent) {
                var siblings = Array.from(parent.children).filter(function (c) { return c.tagName === current.tagName; });
                if (siblings.length > 1) {
                    var idx = siblings.indexOf(current) + 1;
                    tag += ':nth-of-type(' + idx + ')';
                }
            }
            path.unshift(tag);
            current = parent;
        }
        return path.join(' > ');
    }

    function getVisibleText(root, maxLen) {
        var text = [];
        var len = 0;
        var max = maxLen || config.maxTextLength;

        function walk(node) {
            if (len >= max) return;
            if (node.nodeType === 3) {
                var t = node.textContent.trim();
                if (t) {
                    text.push(t);
                    len += t.length;
                }
                return;
            }
            if (node.nodeType !== 1) return;
            if (SKIP_TAGS[node.tagName]) return;
            if (node.closest && node.closest('[class*="webmcp"]')) return;
            if (!isVisible(node)) return;
            for (var i = 0; i < node.childNodes.length; i++) {
                walk(node.childNodes[i]);
                if (len >= max) break;
            }
        }

        walk(root || document.body);
        var result = text.join(' ');
        return result.length > max ? result.substring(0, max) + '...' : result;
    }

    function findElementByTextOrSelector(selectorArg, textArg) {
        if (selectorArg) {
            try { return document.querySelector(selectorArg); } catch (e) { return null; }
        }
        if (textArg) {
            var trimmed = textArg.trim().toLowerCase();
            var candidates = document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]');
            for (var i = 0; i < candidates.length; i++) {
                var elText = (candidates[i].textContent || candidates[i].value || '').trim().toLowerCase();
                if (elText === trimmed || elText.indexOf(trimmed) !== -1) return candidates[i];
            }
            var all = document.querySelectorAll('*');
            for (var j = 0; j < all.length; j++) {
                if (all[j].childElementCount === 0) {
                    var ct = (all[j].textContent || '').trim().toLowerCase();
                    if (ct === trimmed) return all[j];
                }
            }
        }
        return null;
    }

    function setNativeValue(el, value) {
        var prototype = el.tagName === 'TEXTAREA'
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype;
        var nativeSetter = Object.getOwnPropertyDescriptor(prototype, 'value');
        if (nativeSetter && nativeSetter.set) {
            nativeSetter.set.call(el, value);
        } else {
            el.value = value;
        }
    }

    function dispatchInputEvents(el) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function setFieldValue(el, value) {
        if (!el) return false;
        var tag = el.tagName;
        var type = (el.type || '').toLowerCase();

        if (tag === 'SELECT') {
            var opts = Array.from(el.options);
            var match = opts.find(function (o) {
                return o.value === value || o.textContent.trim().toLowerCase() === String(value).toLowerCase();
            });
            if (match) {
                el.value = match.value;
                dispatchInputEvents(el);
                return true;
            }
            return false;
        }

        if (tag === 'TEXTAREA') {
            el.focus();
            el.select();
            document.execCommand('delete', false);
            var inserted = document.execCommand('insertText', false, value);
            if (!inserted) {
                setNativeValue(el, value);
                dispatchInputEvents(el);
            }
            return true;
        }

        if (tag === 'INPUT') {
            if (type === 'checkbox') {
                var shouldCheck = value === true || value === 'true' || value === '1' || value === 'on';
                if (el.checked !== shouldCheck) {
                    el.checked = shouldCheck;
                    dispatchInputEvents(el);
                }
                return true;
            }
            if (type === 'radio') {
                el.checked = true;
                dispatchInputEvents(el);
                return true;
            }
            setNativeValue(el, value);
            dispatchInputEvents(el);
            return true;
        }

        if (el.isContentEditable) {
            el.textContent = value;
            dispatchInputEvents(el);
            return true;
        }

        return false;
    }

    function describeField(el) {
        var tag = el.tagName;
        var type = (el.type || 'text').toLowerCase();
        var name = el.name || el.id || '';
        var label = '';

        if (el.id) {
            var lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
            if (lbl) label = lbl.textContent.trim();
        }
        if (!label && el.closest) {
            var parentLabel = el.closest('label');
            if (parentLabel) label = parentLabel.textContent.trim();
        }
        if (!label) label = el.getAttribute('placeholder') || el.getAttribute('aria-label') || '';

        var info = {
            name: name,
            selector: getSelector(el),
            type: type,
            label: label,
            required: el.required || false,
            value: ''
        };

        if (tag === 'SELECT') {
            info.type = 'select';
            info.options = Array.from(el.options).map(function (o) {
                return { value: o.value, text: o.textContent.trim(), selected: o.selected };
            });
            info.value = el.value;
        } else if (tag === 'TEXTAREA') {
            info.type = 'textarea';
            info.value = el.value;
        } else if (tag === 'INPUT') {
            if (type === 'checkbox') {
                info.value = el.checked;
            } else if (type === 'radio') {
                var radios = document.querySelectorAll('input[type="radio"][name="' + el.name + '"]');
                info.options = Array.from(radios).map(function (r) {
                    return { value: r.value, label: r.nextSibling ? r.nextSibling.textContent.trim() : r.value, checked: r.checked };
                });
                info.value = el.checked ? el.value : '';
            } else if (type === 'number' || type === 'range') {
                info.value = el.value;
                if (el.min) info.min = Number(el.min);
                if (el.max) info.max = Number(el.max);
                if (el.step) info.step = Number(el.step);
            } else {
                info.value = el.value;
            }
        }

        return info;
    }

    function getFormFields(form) {
        var elements = form.querySelectorAll('input, select, textarea');
        var fields = [];
        var radiosSeen = {};

        Array.from(elements).forEach(function (el) {
            if (el.type === 'hidden' || el.type === 'submit' || el.type === 'button' || el.type === 'reset') return;
            if (el.type === 'radio') {
                if (radiosSeen[el.name]) return;
                radiosSeen[el.name] = true;
            }
            fields.push(describeField(el));
        });

        return fields;
    }

    function findForm(formId) {
        if (!formId && formId !== 0) return null;
        var form = document.getElementById(formId);
        if (form && form.tagName === 'FORM') return form;
        form = document.querySelector('form[name="' + formId + '"]');
        if (form) return form;
        var idx = parseInt(formId);
        if (!isNaN(idx)) {
            var forms = document.querySelectorAll('form');
            if (idx >= 0 && idx < forms.length) return forms[idx];
        }
        try { form = document.querySelector(formId); } catch (e) {}
        return form && form.tagName === 'FORM' ? form : null;
    }

    function findFieldInForm(form, fieldName) {
        var el = form.querySelector('[name="' + fieldName + '"]');
        if (el) return el;
        el = form.querySelector('#' + CSS.escape(fieldName));
        if (el) return el;
        try { el = form.querySelector(fieldName); } catch (e) {}
        return el;
    }

    function getDialogElements() {
        var dialogs = [];
        document.querySelectorAll('dialog[open]').forEach(function (d) { dialogs.push(d); });
        document.querySelectorAll('[role="dialog"], [role="alertdialog"]').forEach(function (d) {
            if (isVisible(d) && dialogs.indexOf(d) === -1) dialogs.push(d);
        });
        var modalClasses = ['.modal', '.dialog', '.popup', '.overlay', '.lightbox', '[class*="modal"]', '[class*="dialog"]', '[class*="popup"]'];
        modalClasses.forEach(function (sel) {
            try {
                document.querySelectorAll(sel).forEach(function (d) {
                    if (isVisible(d) && dialogs.indexOf(d) === -1 && d.querySelector('input, select, textarea, button')) {
                        dialogs.push(d);
                    }
                });
            } catch (e) {}
        });
        return dialogs;
    }

    // =========================================================
    //  Tool Implementations
    // =========================================================

    // --- Category 1: Page Reading ---

    function toolGetPageInfo() {
        var metas = {};
        document.querySelectorAll('meta[name], meta[property]').forEach(function (m) {
            var key = m.getAttribute('name') || m.getAttribute('property');
            metas[key] = m.getAttribute('content');
        });

        var favicon = '';
        var link = document.querySelector('link[rel*="icon"]');
        if (link) favicon = link.href;

        return mcpResult(JSON.stringify({
            title: document.title,
            url: location.href,
            description: metas.description || metas['og:description'] || '',
            language: document.documentElement.lang || '',
            favicon: favicon,
            meta: metas
        }, null, 2));
    }

    function toolGetPageText(args) {
        var root = document.body;
        if (args.selector) {
            try { root = document.querySelector(args.selector) || document.body; } catch (e) {}
        }
        var maxLen = args.maxLength || config.maxTextLength;
        return mcpResult(getVisibleText(root, maxLen));
    }

    function toolGetPageStructure() {
        var headings = [];
        document.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(function (h) {
            if (!isVisible(h)) return;
            headings.push({
                level: parseInt(h.tagName[1]),
                text: h.textContent.trim().substring(0, 120),
                selector: getSelector(h)
            });
        });

        var landmarks = [];
        document.querySelectorAll('nav, main, aside, footer, header, section, article').forEach(function (el) {
            if (!isVisible(el)) return;
            var text = el.querySelector('h1, h2, h3, h4, h5, h6');
            landmarks.push({
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute('role') || '',
                label: el.getAttribute('aria-label') || (text ? text.textContent.trim().substring(0, 60) : ''),
                selector: getSelector(el)
            });
        });

        var formCount = document.querySelectorAll('form').length;
        var linkCount = document.querySelectorAll('a[href]').length;
        var buttonCount = document.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]').length;
        var imageCount = document.querySelectorAll('img').length;

        return mcpResult(JSON.stringify({
            headings: headings,
            landmarks: landmarks,
            counts: { forms: formCount, links: linkCount, buttons: buttonCount, images: imageCount }
        }, null, 2));
    }

    // --- Category 2: Form Discovery and Interaction ---

    function toolListForms() {
        var forms = document.querySelectorAll('form');
        if (forms.length === 0) return mcpResult('No forms found on this page.');

        var result = Array.from(forms).map(function (form, idx) {
            return {
                index: idx,
                id: form.id || null,
                name: form.name || null,
                action: form.action || '',
                method: (form.method || 'GET').toUpperCase(),
                selector: getSelector(form),
                fields: getFormFields(form)
            };
        });

        return mcpResult(JSON.stringify(result, null, 2));
    }

    function toolSubmitForm(args) {
        var form = findForm(args.formId);
        if (!form) return mcpResult('Error: Form not found. Use list_forms to see available forms.');

        var filled = [];
        if (args.fields) {
            Object.keys(args.fields).forEach(function (key) {
                var el = findFieldInForm(form, key);
                if (el) {
                    setFieldValue(el, args.fields[key]);
                    filled.push(key);
                }
            });
        }

        var submitted = false;
        if (args.submit !== false) {
            var submitBtn = form.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
            if (submitBtn) {
                submitBtn.click();
                submitted = true;
            } else {
                form.requestSubmit ? form.requestSubmit() : form.submit();
                submitted = true;
            }
        }

        return mcpResult(JSON.stringify({
            formId: args.formId,
            fieldsFilled: filled,
            submitted: submitted
        }));
    }

    function toolFillField(args) {
        var el = null;
        if (args.selector) {
            try { el = document.querySelector(args.selector); } catch (e) {}
        }
        if (!el && args.name) {
            el = document.querySelector('[name="' + args.name + '"]') || document.getElementById(args.name);
        }
        if (!el) return mcpResult('Error: Field not found with selector "' + (args.selector || args.name) + '"');

        var ok = setFieldValue(el, args.value);
        return mcpResult(ok ? 'Field set to: ' + args.value : 'Error: Could not set field value');
    }

    function toolGetFormState(args) {
        var form = findForm(args.formId);
        if (!form) return mcpResult('Error: Form not found. Use list_forms to see available forms.');

        var fields = getFormFields(form);
        return mcpResult(JSON.stringify({
            formId: args.formId,
            fields: fields
        }, null, 2));
    }

    // --- Category 3: Element Interaction ---

    // List fillable fields (input/textarea/select). Use this to find email, password, etc. for fill_field.
    function toolListInputElements() {
        var items = [];
        var sel = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), textarea, select';
        document.querySelectorAll(sel).forEach(function (el) {
            if (!isVisible(el)) return;
            if (el.closest && el.closest('[class*="webmcp"]')) return;
            var tag = el.tagName.toLowerCase();
            var type = (el.type || '').toLowerCase() || (tag === 'textarea' ? 'textarea' : tag === 'select' ? 'select-one' : 'text');
            items.push({
                tag: tag,
                type: type,
                name: el.name || null,
                id: el.id || null,
                placeholder: (el.placeholder || '').substring(0, 80),
                selector: getSelector(el),
                disabled: el.disabled || false
            });
        });
        return mcpResult(items.length === 0 ? 'No input elements found.' : JSON.stringify(items, null, 2));
    }

    // List clickable elements only (buttons, links, submit buttons). Does NOT include text/email/password inputs.
    function toolListInteractiveElements() {
        var items = [];
        var seen = new Set();
        var selectors = 'button, a[href], input[type="submit"], input[type="button"], [role="button"], [role="tab"], [onclick]';

        document.querySelectorAll(selectors).forEach(function (el) {
            if (seen.has(el) || !isVisible(el)) return;
            if (el.closest && el.closest('[class*="webmcp"]')) return;
            seen.add(el);

            var text = (el.textContent || el.value || el.getAttribute('aria-label') || '').trim().substring(0, 80);
            if (!text && el.title) text = el.title;
            if (!text && el.querySelector('img')) text = '[image: ' + (el.querySelector('img').alt || 'no alt') + ']';

            items.push({
                tag: el.tagName.toLowerCase(),
                type: el.type || el.getAttribute('role') || (el.tagName === 'A' ? 'link' : 'button'),
                text: text,
                selector: getSelector(el),
                disabled: el.disabled || el.getAttribute('aria-disabled') === 'true',
                href: el.href || undefined
            });
        });

        return mcpResult(items.length === 0
            ? 'No interactive elements found.'
            : JSON.stringify(items, null, 2));
    }

    function toolClickElement(args) {
        var el = findElementByTextOrSelector(args.selector, args.text);
        if (!el) return mcpResult('Error: Element not found. Use list_interactive_elements to see available targets.');

        if (el.scrollIntoView) el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        el.click();
        var desc = (el.textContent || el.value || '').trim().substring(0, 60);
        return mcpResult('Clicked: <' + el.tagName.toLowerCase() + '> "' + desc + '"');
    }

    function toolReadElement(args) {
        var el = null;
        try { el = document.querySelector(args.selector); } catch (e) {}
        if (!el) return mcpResult('Error: Element not found for selector "' + args.selector + '"');

        if (args.attribute) {
            var val = el.getAttribute(args.attribute);
            return mcpResult(val !== null ? val : 'Error: Attribute "' + args.attribute + '" not found');
        }

        return mcpResult(el.textContent.trim().substring(0, config.maxTextLength));
    }

    function toolTypeText(args) {
        var el = null;
        try { el = document.querySelector(args.selector); } catch (e) {}
        if (!el) return mcpResult('Error: Element not found for selector "' + args.selector + '"');

        el.focus();
        el.click();
        var text = args.text || '';

        if (args.clear && el.value) {
            el.select();
            document.execCommand('delete', false);
        }

        var inserted = document.execCommand('insertText', false, text);
        if (!inserted) {
            setNativeValue(el, (args.clear ? '' : (el.value || '')) + text);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }

        return mcpResult('Typed ' + text.length + ' characters into <' + el.tagName.toLowerCase() + '>');
    }

    // --- Category 4: Dynamic Dialogs and Popups ---

    function toolListDialogs() {
        var dialogs = getDialogElements();
        if (dialogs.length === 0) return mcpResult('No open dialogs or modals found.');

        var result = dialogs.map(function (d) {
            var title = '';
            var heading = d.querySelector('h1, h2, h3, h4, h5, h6, [class*="title"], [class*="header"]');
            if (heading) title = heading.textContent.trim().substring(0, 80);

            var forms = d.querySelectorAll('form');
            var fields = [];
            d.querySelectorAll('input, select, textarea').forEach(function (el) {
                if (el.type !== 'hidden' && el.type !== 'submit') fields.push(describeField(el));
            });

            var buttons = [];
            d.querySelectorAll('button, input[type="submit"], [role="button"]').forEach(function (b) {
                buttons.push({ text: (b.textContent || b.value || '').trim(), selector: getSelector(b) });
            });

            return {
                selector: getSelector(d),
                tag: d.tagName.toLowerCase(),
                title: title,
                formCount: forms.length,
                fields: fields,
                buttons: buttons
            };
        });

        return mcpResult(JSON.stringify(result, null, 2));
    }

    function toolSubmitDialog(args) {
        var dialogs = getDialogElements();
        var dialog = null;

        if (args.dialogSelector) {
            try { dialog = document.querySelector(args.dialogSelector); } catch (e) {}
        }
        if (!dialog && dialogs.length > 0) {
            dialog = dialogs[dialogs.length - 1];
        }
        if (!dialog) return mcpResult('Error: No open dialog found.');

        var filled = [];
        if (args.fields) {
            Object.keys(args.fields).forEach(function (key) {
                var el = dialog.querySelector('[name="' + key + '"]') || dialog.querySelector('#' + CSS.escape(key));
                if (el) {
                    setFieldValue(el, args.fields[key]);
                    filled.push(key);
                }
            });
        }

        var btnText = (args.buttonText || '').toLowerCase();
        var buttons = dialog.querySelectorAll('button, input[type="submit"], [role="button"]');
        var clickedBtn = null;

        if (btnText) {
            for (var i = 0; i < buttons.length; i++) {
                if ((buttons[i].textContent || buttons[i].value || '').trim().toLowerCase().indexOf(btnText) !== -1) {
                    clickedBtn = buttons[i];
                    break;
                }
            }
        }
        if (!clickedBtn && buttons.length > 0) {
            for (var j = 0; j < buttons.length; j++) {
                var bt = (buttons[j].textContent || buttons[j].value || '').trim().toLowerCase();
                if (bt.match(/ok|submit|confirm|save|yes|send|apply|done/)) {
                    clickedBtn = buttons[j];
                    break;
                }
            }
            if (!clickedBtn) clickedBtn = buttons[buttons.length - 1];
        }

        if (clickedBtn) clickedBtn.click();

        return mcpResult(JSON.stringify({
            fieldsFilled: filled,
            buttonClicked: clickedBtn ? (clickedBtn.textContent || clickedBtn.value || '').trim() : null
        }));
    }

    function toolCloseDialog(args) {
        var dialog = null;
        if (args.dialogSelector) {
            try { dialog = document.querySelector(args.dialogSelector); } catch (e) {}
        }
        if (!dialog) {
            var dialogs = getDialogElements();
            if (dialogs.length > 0) dialog = dialogs[dialogs.length - 1];
        }
        if (!dialog) return mcpResult('Error: No open dialog found.');

        if (dialog.tagName === 'DIALOG' && dialog.close) {
            dialog.close();
            return mcpResult('Dialog closed.');
        }

        var closeBtn = dialog.querySelector('[class*="close"], [aria-label="Close"], button[class*="dismiss"]');
        if (closeBtn) {
            closeBtn.click();
            return mcpResult('Close button clicked.');
        }

        dialog.style.display = 'none';
        return mcpResult('Dialog hidden.');
    }

    // --- Category 5: Scroll, Wait, Hover, Keyboard ---

    function toolScrollPage(args) {
        var direction = (args.direction || 'down').toLowerCase();
        var amount = Math.min(Math.max(parseInt(args.amount, 10) || 400, 50), 5000);
        var el = args.selector ? (function () { try { return document.querySelector(args.selector); } catch (e) { return null; } })() : null;
        var target = el || document.documentElement;

        if (direction === 'top') {
            (target === document.documentElement ? window : target).scrollTo(0, 0);
            return mcpResult('Scrolled to top.');
        }
        if (direction === 'bottom') {
            var maxY = target === document.documentElement ? document.documentElement.scrollHeight - window.innerHeight : target.scrollHeight - target.clientHeight;
            (target === document.documentElement ? window : target).scrollTo(0, maxY);
            return mcpResult('Scrolled to bottom.');
        }
        if (direction === 'up') amount = -amount;
        (target === document.documentElement ? window : target).scrollBy(0, amount);
        return mcpResult('Scrolled ' + (direction === 'up' ? 'up' : 'down') + ' by ' + Math.abs(amount) + 'px.');
    }

    function toolWaitMs(args) {
        var ms = Math.min(Math.max(parseInt(args.ms, 10) || 1000, 100), 10000);
        return new Promise(function (resolve) {
            setTimeout(function () {
                resolve(mcpResult('Waited ' + ms + ' ms.'));
            }, ms);
        });
    }

    function toolHoverElement(args) {
        var el = findElementByTextOrSelector(args.selector, args.text);
        if (!el) return mcpResult('Error: Element not found. Use list_interactive_elements to discover targets.');

        if (el.scrollIntoView) el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });

        var rect = el.getBoundingClientRect();
        var x = rect.left + rect.width / 2;
        var y = rect.top + rect.height / 2;

        ['mouseover', 'mouseenter', 'mousemove'].forEach(function (type) {
            el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y }));
        });

        return mcpResult('Hovered over <' + el.tagName.toLowerCase() + '> "' + (el.textContent || el.value || '').trim().substring(0, 40) + '".');
    }

    function toolPressKey(args) {
        var key = args.key || 'Enter';
        var el = null;
        if (args.selector) {
            try { el = document.querySelector(args.selector); } catch (e) {}
        }
        if (!el) el = document.activeElement || document.body;
        if (el && el.focus) el.focus();

        var keyEvent = function (type) {
            return new KeyboardEvent(type, {
                key: key,
                code: key === 'Enter' ? 'Enter' : key === 'Escape' ? 'Escape' : key === 'Tab' ? 'Tab' : key,
                keyCode: key === 'Enter' ? 13 : key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0,
                which: key === 'Enter' ? 13 : key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0,
                bubbles: true,
                cancelable: true
            });
        };
        el.dispatchEvent(keyEvent('keydown'));
        el.dispatchEvent(keyEvent('keyup'));

        return mcpResult('Pressed key "' + key + '" on ' + (args.selector ? 'selector' : 'active element') + '.');
    }

    function toolDoubleClickElement(args) {
        var el = findElementByTextOrSelector(args.selector, args.text);
        if (!el) return mcpResult('Error: Element not found. Use list_interactive_elements to see available targets.');

        if (el.scrollIntoView) el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });

        el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
        return mcpResult('Double-clicked <' + el.tagName.toLowerCase() + '> "' + (el.textContent || el.value || '').trim().substring(0, 40) + '".');
    }

    function toolRightClickElement(args) {
        var el = findElementByTextOrSelector(args.selector, args.text);
        if (!el) return mcpResult('Error: Element not found. Use list_interactive_elements to see available targets.');

        if (el.scrollIntoView) el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });

        var rect = el.getBoundingClientRect();
        var x = rect.left + rect.width / 2;
        var y = rect.top + rect.height / 2;

        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window, button: 2, buttons: 2, clientX: x, clientY: y }));
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window, button: 2, clientX: x, clientY: y }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window, button: 2, buttons: 0, clientX: x, clientY: y }));

        return mcpResult('Right-clicked <' + el.tagName.toLowerCase() + '> "' + (el.textContent || el.value || '').trim().substring(0, 40) + '".');
    }

    // =========================================================
    //  MutationObserver for Dynamic Content
    // =========================================================

    var formRegistry = new Map();

    function scanForms() {
        document.querySelectorAll('form').forEach(function (form) {
            if (!formRegistry.has(form)) {
                formRegistry.set(form, {
                    id: form.id || form.name || 'form-' + formRegistry.size,
                    addedAt: Date.now()
                });
            }
        });
        formRegistry.forEach(function (info, form) {
            if (!document.body.contains(form)) {
                formRegistry.delete(form);
            }
        });
    }

    function startObserver() {
        scanForms();

        var observer = new MutationObserver(function (mutations) {
            var shouldRescan = false;
            for (var i = 0; i < mutations.length; i++) {
                var m = mutations[i];
                if (m.addedNodes.length > 0 || m.removedNodes.length > 0) {
                    for (var j = 0; j < m.addedNodes.length; j++) {
                        var node = m.addedNodes[j];
                        if (node.nodeType === 1 && (node.tagName === 'FORM' || node.querySelector && node.querySelector('form, dialog, [role="dialog"]'))) {
                            shouldRescan = true;
                            break;
                        }
                    }
                    if (!shouldRescan) {
                        for (var k = 0; k < m.removedNodes.length; k++) {
                            var rn = m.removedNodes[k];
                            if (rn.nodeType === 1 && (rn.tagName === 'FORM' || rn.querySelector && rn.querySelector('form'))) {
                                shouldRescan = true;
                                break;
                            }
                        }
                    }
                }
                if (m.type === 'attributes' && (m.attributeName === 'open' || m.attributeName === 'style' || m.attributeName === 'class')) {
                    shouldRescan = true;
                }
                if (shouldRescan) break;
            }
            if (shouldRescan) scanForms();
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['open', 'style', 'class']
        });
    }

    // =========================================================
    //  Registration
    // =========================================================

    function registerAllTools(mcp) {

        // --- Category 1: Page Reading ---

        mcp.registerTool('get_page_info',
            'Get page metadata: title, URL, meta description, language, favicon, and all meta tags.',
            { type: 'object', properties: {} },
            toolGetPageInfo
        );

        mcp.registerTool('get_page_text',
            'Get all visible text content from the page. Optionally filter by CSS selector and limit length.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector to scope text extraction (default: entire page)' },
                    maxLength: { type: 'number', description: 'Maximum character count to return (default: 8000)' }
                }
            },
            toolGetPageText
        );

        mcp.registerTool('get_page_structure',
            'Get semantic page structure: headings hierarchy, landmark elements (nav, main, aside, footer, header, section, article), and element counts (forms, links, buttons, images).',
            { type: 'object', properties: {} },
            toolGetPageStructure
        );

        // --- Category 2: Form Discovery and Interaction ---

        mcp.registerTool('list_forms',
            'List all forms on the page with their fields, types, current values, and selectors. Each field includes name, type, label, required status, and options for select/radio.',
            { type: 'object', properties: {} },
            toolListForms
        );

        mcp.registerTool('submit_form',
            'Fill fields in a form and optionally submit it. Use list_forms first to discover form IDs and field names.',
            {
                type: 'object',
                properties: {
                    formId: { type: 'string', description: 'Form id, name, index (0-based), or CSS selector' },
                    fields: { type: 'object', description: 'Object mapping field names to values, e.g. {"email": "a@b.com", "message": "Hi"}' },
                    submit: { type: 'boolean', description: 'Whether to click the submit button after filling (default: true)' }
                },
                required: ['formId']
            },
            toolSubmitForm
        );

        mcp.registerTool('fill_field',
            'Set the value of a single form field by CSS selector or name. Supports input, textarea, select, checkbox, and radio.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector for the field' },
                    name: { type: 'string', description: 'Field name attribute (used if selector not provided)' },
                    value: { type: 'string', description: 'Value to set' }
                },
                required: ['value']
            },
            toolFillField
        );

        mcp.registerTool('get_form_state',
            'Read current values of all fields in a specific form.',
            {
                type: 'object',
                properties: {
                    formId: { type: 'string', description: 'Form id, name, index (0-based), or CSS selector' }
                },
                required: ['formId']
            },
            toolGetFormState
        );

        // --- Category 3: Element Interaction ---

        mcp.registerTool('list_input_elements',
            'List all fillable input elements: input (text, email, password, etc.), textarea, select. Use this to find the selector or name for fill_field. Does not include buttons or links.',
            { type: 'object', properties: {} },
            toolListInputElements
        );

        mcp.registerTool('list_interactive_elements',
            'List all clickable elements on the page: buttons, links, tabs, and elements with onclick handlers. Returns text, selector, type, and disabled state. Does not include text/email/password inputs (use list_input_elements for those).',
            { type: 'object', properties: {} },
            toolListInteractiveElements
        );

        mcp.registerTool('click_element',
            'Click a button, link, or any element by CSS selector or visible text. Use list_interactive_elements first to discover targets.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector of the element to click' },
                    text: { type: 'string', description: 'Visible text of the element to click (used if selector not provided, matches partial text)' }
                }
            },
            toolClickElement
        );

        mcp.registerTool('read_element',
            'Read the text content or a specific attribute of any element by CSS selector.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector of the element to read' },
                    attribute: { type: 'string', description: 'Attribute name to read instead of text content (e.g. "href", "src", "value")' }
                },
                required: ['selector']
            },
            toolReadElement
        );

        mcp.registerTool('type_text',
            'Type text into an input or textarea character by character, firing input events. Optionally clear existing content first.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector of the input/textarea' },
                    text: { type: 'string', description: 'Text to type' },
                    clear: { type: 'boolean', description: 'Clear existing value before typing (default: false)' }
                },
                required: ['selector', 'text']
            },
            toolTypeText
        );

        // --- Category 4: Dynamic Dialogs and Popups ---

        mcp.registerTool('list_dialogs',
            'List all currently open dialogs, modals, and popups. Shows title, form fields, and available buttons for each.',
            { type: 'object', properties: {} },
            toolListDialogs
        );

        mcp.registerTool('submit_dialog',
            'Fill fields in an open dialog/modal and click its action button. Targets the topmost dialog by default.',
            {
                type: 'object',
                properties: {
                    dialogSelector: { type: 'string', description: 'CSS selector for a specific dialog (default: topmost open dialog)' },
                    fields: { type: 'object', description: 'Object mapping field names to values' },
                    buttonText: { type: 'string', description: 'Text of the button to click (default: auto-detect primary action button)' }
                }
            },
            toolSubmitDialog
        );

        mcp.registerTool('close_dialog',
            'Close or dismiss an open dialog/modal. Targets the topmost dialog by default.',
            {
                type: 'object',
                properties: {
                    dialogSelector: { type: 'string', description: 'CSS selector for a specific dialog (default: topmost open dialog)' }
                }
            },
            toolCloseDialog
        );

        // --- Category 5: Scroll, Wait, Hover, Keyboard ---

        mcp.registerTool('scroll_page',
            'Scroll the page or a scrollable element. Use after navigation or to reveal content below the fold.',
            {
                type: 'object',
                properties: {
                    direction: { type: 'string', description: 'One of: down, up, top, bottom' },
                    amount: { type: 'number', description: 'Pixels to scroll (for down/up). Default 400, max 5000' },
                    selector: { type: 'string', description: 'Optional CSS selector of a scrollable element (default: window)' }
                }
            },
            toolScrollPage
        );

        mcp.registerTool('wait_ms',
            'Wait for a number of milliseconds. Use before list_* or click on slow/SPA pages so content can load. Min 100, max 10000.',
            {
                type: 'object',
                properties: {
                    ms: { type: 'number', description: 'Milliseconds to wait (default 1000)' }
                }
            },
            toolWaitMs
        );

        mcp.registerTool('hover_element',
            'Hover over an element (dispatch mouseover, mouseenter, mousemove). Use to open dropdowns or tooltips that appear on hover.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector of the element' },
                    text: { type: 'string', description: 'Visible text of the element (used if selector not provided)' }
                }
            },
            toolHoverElement
        );

        mcp.registerTool('press_key',
            'Press a key on the active element or on an element selected by selector. E.g. Escape to close modals, Enter to submit.',
            {
                type: 'object',
                properties: {
                    key: { type: 'string', description: 'Key name: Enter, Escape, Tab, etc.' },
                    selector: { type: 'string', description: 'Optional CSS selector; default is active element' }
                },
                required: ['key']
            },
            toolPressKey
        );

        mcp.registerTool('double_click_element',
            'Double-click an element by selector or visible text.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector of the element' },
                    text: { type: 'string', description: 'Visible text of the element' }
                }
            },
            toolDoubleClickElement
        );

        mcp.registerTool('right_click_element',
            'Right-click an element (context menu). Use selector or visible text.',
            {
                type: 'object',
                properties: {
                    selector: { type: 'string', description: 'CSS selector of the element' },
                    text: { type: 'string', description: 'Visible text of the element' }
                }
            },
            toolRightClickElement
        );
    }

    // =========================================================
    //  Initialization
    // =========================================================

    function init() {
        if (typeof WebMCP === 'undefined') {
            console.error('[webmcputil] WebMCP library not found. Include webmcp.js before webmcputil.js.');
            return;
        }

        var clientId = sessionStorage.getItem('webmcputil_client_id');
        if (!clientId) {
            clientId = 'util-' + Math.random().toString(36).substr(2, 6);
            sessionStorage.setItem('webmcputil_client_id', clientId);
        }

        var mcp = new WebMCP({
            color: config.color,
            position: config.position,
            inactivityTimeout: config.inactivityTimeout,
            clientId: clientId
        });

        registerAllTools(mcp);
        startObserver();

        console.log('[webmcputil] Initialized — 21 tools registered, MutationObserver active, clientId: ' + clientId);

        window._webmcpUtil = {
            mcp: mcp,
            config: config,
            rescan: scanForms
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
