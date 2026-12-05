export function node(tag, text, attributes = {}) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined) element.setAttribute(name, value);
  }
  return element;
}

export function field(label, input) {
  const wrapper = node("label", label);
  wrapper.append(input);
  return wrapper;
}

export function input(type, attributes = {}) {
  return node("input", undefined, { type, ...attributes });
}

export function button(label, click, attributes = {}) {
  const control = node("button", label, { type: "button", ...attributes });
  control.addEventListener("click", click);
  return control;
}

export function options(select, values, preferred = select.value) {
  select.replaceChildren(...values.map(([key, label]) => new Option(label, key)));
  if (values.some(([key]) => key === preferred)) select.value = preferred;
}

export function actions(...controls) {
  const group = node("div", undefined, { class: "actions" });
  group.append(...controls);
  return group;
}

export function checks(rows, onChange, selected) {
  return rows.map(row => {
    const control = input("checkbox", { value: row.id });
    control.checked = selected.has(row.id);
    control.addEventListener("change", () => onChange(row.id, control.checked));
    const label = node("label", undefined, { class: "work-check" });
    label.append(control, document.createTextNode(row.label));
    return label;
  });
}

export function list(rows, placeholder) {
  if (!rows.length) return node("p", placeholder);
  const element = node("ul", undefined, { class: "work-list" });
  for (const row of rows) {
    const item = node("li");
    item.append(row);
    element.append(item);
  }
  return element;
}

export function table(headers, rows, caption) {
  const table = node("table");
  if (caption) table.createCaption().textContent = caption;
  const header = table.createTHead().insertRow();
  for (const label of headers) header.append(node("th", label, { scope: "col" }));
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(value);
  }
  const scroller = node("div", undefined, { class: "work-table", tabindex: "0", "aria-label": caption });
  scroller.append(table);
  return scroller;
}

export function section(label, summary) {
  const details = node("details", undefined, { class: "card work-tool" });
  const body = node("section");
  const status = node("p", "", { role: "status", class: "work-status" });
  const introduction = node("p", summary);
  details.append(node("summary", label), introduction, body, status);
  return {
    element: details,
    body,
    say(message) {
      status.textContent = message;
    },
    attempt(handler) {
      return async (...args) => {
        try {
          const result = await handler(...args);
          status.textContent = result || "";
        } catch (error) {
          status.textContent = error.message;
        }
      };
    },
  };
}

export function download(name, text, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = node("a", undefined, { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function submit(form, handler) {
  form.addEventListener("submit", event => {
    event.preventDefault();
    handler();
  });
}

export function panel(title, ...children) {
  const block = node("section", undefined, { class: "work-panel" });
  block.append(node("h3", title), ...children);
  return block;
}
