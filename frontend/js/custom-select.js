/* Keep native select values/forms while presenting a shared, keyboard-accessible picker. */
(function () {
    'use strict';
    const instances = new WeakMap();
    let nextId = 0, activePicker = null;

    function enhance(select, {signal, compact = false} = {}) {
        if (!select || select.tagName !== 'SELECT' || select.multiple || signal?.aborted) return null;
        if (instances.has(select)) return instances.get(select);
        const lifetime = new AbortController();
        const listen = (target, event, fn, options = {}) => target?.addEventListener(event, fn, {...options, signal:lifetime.signal});
        const id = `edu-select-${++nextId}`;
        const originallyHidden = select.hidden;
        const originalLabel = [...(select.labels || [])].map(el => el.textContent.trim()).join(' ');
        const wrapper = document.createElement('div');
        wrapper.className = 'edu-select' + (compact ? ' edu-select--compact' : '');
        const trigger = document.createElement('button');
        trigger.type = 'button'; trigger.className = 'edu-select__trigger';
        trigger.setAttribute('role', 'combobox');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', id);
        const value = document.createElement('span'); value.className = 'edu-select__value';
        const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        chevron.classList.add('edu-select__chevron'); chevron.setAttribute('viewBox', '0 0 16 16'); chevron.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'm4 6 4 4 4-4'); chevron.append(path); trigger.append(value, chevron);
        const menu = document.createElement('div');
        menu.id = id; menu.className = 'edu-select__menu'; menu.hidden = true;
        menu.setAttribute('role', 'listbox');
        const supportsPopover = typeof menu.showPopover === 'function';
        if (supportsPopover) menu.setAttribute('popover', 'manual');
        select.before(wrapper); wrapper.append(select, trigger, menu);
        select.hidden = true; select.classList.add('edu-select__native');
        let open = false, destroyed = false, activeIndex = -1, optionElements = [], openEvents;
        let search = '', searchAt = 0;
        const label = () => select.getAttribute('aria-label') || originalLabel || 'Choose an option';
        const disabled = option => option.disabled || (option.parentElement?.tagName === 'OPTGROUP' && option.parentElement.disabled);
        const enabledIndices = () => [...select.options].flatMap((option, i) => !disabled(option) && !option.hidden ? [i] : []);
        const makeContent = option => {
            const content = document.createElement('span'); content.className = 'edu-select__content';
            if (option?.dataset.icon) {
                const icon = document.createElement('img');
                icon.src = option.dataset.icon; icon.alt = ''; icon.width = 24; icon.height = 24; icon.className = 'edu-select__icon';
                content.append(icon);
            }
            const text = document.createElement('span'); text.className = 'edu-select__text'; text.textContent = option?.label || 'Choose an option';
            content.append(text); return content;
        };
        function position() {
            if (!open || destroyed) return;
            if (!trigger.isConnected || !trigger.getClientRects().length) return close();
            const rect = trigger.getBoundingClientRect();
            const viewport = window.visualViewport;
            const leftEdge = viewport?.offsetLeft || 0, topEdge = viewport?.offsetTop || 0;
            const width = viewport?.width || document.documentElement.clientWidth;
            const height = viewport?.height || document.documentElement.clientHeight;
            const margin = 8, gap = 6, availableWidth = Math.max(0, width - margin * 2);
            menu.style.width = `${Math.min(Math.max(rect.width, compact ? 148 : 230), availableWidth)}px`;
            const below = topEdge + height - rect.bottom - gap - margin;
            const above = rect.top - topEdge - gap - margin;
            const useAbove = below < Math.min(menu.scrollHeight, 240) && above > below;
            menu.style.maxHeight = `${Math.max(0, Math.min(320, useAbove ? above : below))}px`;
            const measured = menu.getBoundingClientRect();
            menu.style.left = `${Math.max(leftEdge + margin, Math.min(rect.left, leftEdge + width - measured.width - margin))}px`;
            menu.style.top = `${useAbove ? rect.top - gap - measured.height : rect.bottom + gap}px`;
            menu.dataset.side = useAbove ? 'above' : 'below';
        }
        function highlight(index, scroll = true) {
            activeIndex = index;
            optionElements.forEach((el, i) => el.classList.toggle('is-active', i === index));
            if (open && optionElements[index]) {
                trigger.setAttribute('aria-activedescendant', optionElements[index].id);
                if (scroll) {
                    const item = optionElements[index].getBoundingClientRect();
                    const bounds = menu.getBoundingClientRect();
                    const top = bounds.top + menu.clientTop;
                    const bottom = top + menu.clientHeight;
                    if (item.top < top) menu.scrollTop -= top - item.top;
                    else if (item.bottom > bottom) menu.scrollTop += item.bottom - bottom;
                }
            } else trigger.removeAttribute('aria-activedescendant');
        }
        function sync() {
            if (destroyed) return;
            const selected = select.options[select.selectedIndex];
            value.replaceChildren(makeContent(selected));
            const name = label();
            trigger.setAttribute('aria-label', `${name}: ${selected?.label || 'Choose an option'}`);
            trigger.setAttribute('aria-required', String(select.required));
            menu.setAttribute('aria-label', name);
            trigger.disabled = select.matches(':disabled');
            if (trigger.disabled) close();
            menu.replaceChildren(); optionElements = [];
            let previousGroup = null;
            [...select.options].forEach((option, i) => {
                const group = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement : null;
                if (group && group !== previousGroup) {
                    const heading = document.createElement('div'); heading.className = 'edu-select__group';
                    heading.textContent = group.label; heading.setAttribute('role', 'presentation'); menu.append(heading);
                }
                previousGroup = group;
                const item = document.createElement('div'); item.className = 'edu-select__option'; item.id = `${id}-option-${i}`;
                item.setAttribute('role', 'option'); item.setAttribute('aria-selected', String(i === select.selectedIndex));
                item.setAttribute('aria-disabled', String(disabled(option))); item.dataset.index = i; item.hidden = option.hidden;
                item.append(makeContent(option));
                if (option.dataset.description) {
                    const description = document.createElement('span'); description.className = 'edu-select__description';
                    description.textContent = option.dataset.description; item.firstChild.append(description);
                }
                const check = document.createElement('span'); check.className = 'edu-select__check'; check.textContent = '✓'; check.setAttribute('aria-hidden', 'true');
                item.append(check); menu.append(item); optionElements.push(item);
            });
            highlight(enabledIndices().includes(activeIndex) ? activeIndex : select.selectedIndex, false);
            if (open) position();
        }
        function close(restoreFocus = false) {
            if (!open) return;
            open = false; openEvents?.abort(); openEvents = null;
            if (supportsPopover && menu.matches(':popover-open')) menu.hidePopover();
            menu.hidden = true;
            if (!supportsPopover) wrapper.append(menu);
            trigger.setAttribute('aria-expanded', 'false'); trigger.removeAttribute('aria-activedescendant');
            wrapper.classList.remove('is-open');
            if (activePicker === api) activePicker = null;
            if (restoreFocus && trigger.isConnected && !trigger.disabled) trigger.focus({preventScroll:true});
        }
        function show(preferredIndex) {
            if (destroyed || select.matches(':disabled')) return;
            if (open) return;
            activePicker?.close(); sync(); open = true; activePicker = api;
            menu.hidden = false; wrapper.classList.add('is-open');
            if (supportsPopover) menu.showPopover();
            else (document.fullscreenElement || document.body).append(menu);
            trigger.setAttribute('aria-expanded', 'true');
            position();
            highlight(preferredIndex ?? (enabledIndices().includes(select.selectedIndex) ? select.selectedIndex : enabledIndices()[0] ?? -1));
            openEvents = new AbortController();
            const options = {signal:openEvents.signal};
            document.addEventListener('pointerdown', event => {
                if (!wrapper.contains(event.target) && !menu.contains(event.target)) close();
            }, {...options, capture:true});
            document.addEventListener('focusin', event => {
                if (!wrapper.contains(event.target) && !menu.contains(event.target)) close();
            }, options);
            window.addEventListener('resize', position, options);
            document.addEventListener('scroll', event => { if (!menu.contains(event.target)) position(); }, {...options, capture:true, passive:true});
            window.visualViewport?.addEventListener('resize', position, options);
            window.visualViewport?.addEventListener('scroll', position, options);
        }
        function choose(index) {
            const option = select.options[index];
            if (!option || disabled(option) || select.matches(':disabled')) return;
            const changed = select.selectedIndex !== index;
            select.selectedIndex = index; close(true); sync();
            if (changed) {
                select.dispatchEvent(new Event('input', {bubbles:true}));
                select.dispatchEvent(new Event('change', {bubbles:true}));
                sync();
            }
        }
        listen(trigger, 'click', event => { event.preventDefault(); open ? close() : show(); });
        listen(trigger, 'keydown', event => {
            if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
            if (event.key === 'Tab') { close(); return; }
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const indices = enabledIndices();
            if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
                event.preventDefault(); event.stopPropagation();
                if (!open) { show(event.key === 'Home' ? indices[0] : event.key === 'End' ? indices.at(-1) : undefined); return; }
                const current = indices.indexOf(activeIndex);
                const index = event.key === 'Home' ? 0 : event.key === 'End' ? indices.length - 1
                    : Math.max(0, Math.min(indices.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
                highlight(indices[index] ?? -1); return;
            }
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault(); event.stopPropagation(); open ? choose(activeIndex) : show(); return;
            }
            if (event.key.length === 1 && /\S/.test(event.key)) {
                event.preventDefault(); event.stopPropagation();
                const now = Date.now(); search = now - searchAt > 700 ? event.key : search + event.key; searchAt = now;
                if (!open) show();
                const found = indices.find(index => select.options[index].label.toLocaleLowerCase().startsWith(search.toLocaleLowerCase()));
                if (found !== undefined) highlight(found);
            }
        });
        listen(menu, 'pointerdown', event => { if (event.button === 0) event.preventDefault(); });
        listen(menu, 'pointermove', event => {
            const item = event.target.closest('.edu-select__option');
            if (item && item.getAttribute('aria-disabled') !== 'true') highlight(Number(item.dataset.index), false);
        });
        listen(menu, 'click', event => {
            event.preventDefault(); event.stopPropagation();
            const item = event.target.closest('.edu-select__option'); if (item) choose(Number(item.dataset.index));
        });
        listen(select, 'change', sync);
        listen(select, 'invalid', event => { event.preventDefault(); trigger.focus(); show(); });
        listen(select.form, 'reset', () => queueMicrotask(sync));
        for (const element of select.labels || []) listen(element, 'click', event => {
            if (event.target === element || (!wrapper.contains(event.target) && !menu.contains(event.target))) {
                event.preventDefault(); trigger.focus({preventScroll:true});
            }
        });
        const observer = new MutationObserver(sync);
        observer.observe(select, {childList:true, subtree:true, attributes:true, characterData:true});
        for (let parent = wrapper.parentElement; parent; parent = parent.parentElement) {
            if (parent.tagName === 'FIELDSET') observer.observe(parent, {attributes:true, attributeFilter:['disabled']});
        }
        function destroy() {
            if (destroyed) return;
            close(); destroyed = true; observer.disconnect(); lifetime.abort();
            signal?.removeEventListener('abort', destroy);
            select.classList.remove('edu-select__native'); select.hidden = originallyHidden;
            wrapper.replaceWith(select); instances.delete(select);
        }
        const api = {sync, destroy, close}; instances.set(select, api);
        signal?.addEventListener('abort', destroy, {once:true});
        sync(); return api;
    }
    window.EduSelect = {enhance};
    const init = () => document.querySelectorAll('select:not([multiple]):not([data-native-select])').forEach(select => enhance(select));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true}); else init();
}());
