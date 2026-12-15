let tables, name, cols, rows = [], editId = null, toastTimer;
const $ = id => document.getElementById(id);
const el = (tag, text, parent) => {
  const e = document.createElement(tag);
  e.textContent = text ?? "";
  parent.appendChild(e);
  return e;
};

/* icon, colour and one-line description for each table */
const META = {
  Airline:   ["✈️", "#2f7de1", "Carriers that operate flights"],
  Airport:   ["🛫", "#0ea5a4", "Departure and arrival points"],
  Aircraft:  ["🛩️", "#7c5cff", "Fleet owned by each airline"],
  Flight:    ["🧭", "#f08a24", "Scheduled routes, times and status"],
  Passenger: ["🧳", "#e0457b", "Travellers and their passports"],
  Employee:  ["👨‍✈️", "#16a34a", "Staff working for the airlines"],
  Booking:   ["📅", "#d97706", "Seats reserved on flights"],
  Ticket:    ["🎫", "#2563eb", "Issued tickets and seat numbers"],
  Payment:   ["💳", "#9333ea", "Payments received for bookings"],
};
const meta = t => META[t] || ["📄", "#667085", "Records"];

/* suggestions for fields that only accept a few values */
const CHOICES = {
  FlightStatus:  ["Scheduled", "Delayed", "Departed", "Arrived", "Cancelled"],
  BookingStatus: ["Pending", "Confirmed", "Cancelled"],
  PaymentStatus: ["Pending", "Paid", "Refunded"],
  PaymentMethod: ["Cash", "Card", "Bank Transfer"],
};
const BADGE = {
  arrived: "b-green", confirmed: "b-green", paid: "b-green",
  departed: "b-blue", scheduled: "b-teal", pending: "b-amber",
  delayed: "b-orange", cancelled: "b-red", refunded: "b-purple",
};

const pretty = c => c.replace(/([a-z])([A-Z])/g, "$1 $2")
                     .replace(/ (?!ID\b)([A-Z])/g, (m, ch) => " " + ch.toLowerCase());

function toast(msg, bad) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "show" + (bad ? " bad" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.className = "", bad ? 4500 : 2400);
}

async function api(url, method = "GET", body) {
  try {
    return await window.AirlineDB.request(url, method, body);
  } catch (err) {
    const msg = err && err.message ? err.message : "Operation failed";
    toast(msg, true);
    throw err;
  }
}

const type = c => c.endsWith("Time") ? "datetime-local" : c.endsWith("Date") ? "date" : "text";

/* ---------- themes ---------- */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("theme", t); } catch (e) {}
  document.querySelectorAll(".swatch").forEach(b => b.classList.toggle("on", b.dataset.theme === t));
}
document.querySelectorAll(".swatch").forEach(b => b.onclick = () => setTheme(b.dataset.theme));
setTheme(document.documentElement.dataset.theme);

/* ---------- form state ---------- */
function resetForm() {
  const f = $("form");
  f.reset();
  editId = null;
  f.classList.remove("editing");
  $("save").textContent = "Add record";
  $("cancel").hidden = true;
}

async function show(table) {
  [name, cols] = table;
  editId = null;
  $("q").value = "";
  for (const b of $("nav").children) b.classList.toggle("on", b.dataset.t === name);
  $("title").textContent = name;
  $("blurb").textContent = meta(name)[2];
  const form = $("form");
  form.replaceChildren();
  form.classList.remove("editing");
  for (const c of cols.slice(1)) {
    const input = el("input", "", el("label", pretty(c), form));
    input.name = c;
    input.type = type(c);
    input.autocomplete = "off";
    if (CHOICES[c]) {
      const list = el("datalist", "", form);
      list.id = "choices-" + c;
      CHOICES[c].forEach(v => el("option", v, list).value = v);
      input.setAttribute("list", list.id);
      input.placeholder = "Pick or type";
    }
  }
  const actions = el("div", "", form);
  actions.className = "actions";
  el("button", "Add record", actions).id = "save";
  const clear = el("button", "Clear", actions);
  clear.id = "clear"; clear.type = "button"; clear.onclick = resetForm;
  const cancel = el("button", "Cancel edit", actions);
  cancel.id = "cancel"; cancel.type = "button"; cancel.hidden = true; cancel.onclick = resetForm;
  await load();
}

/* ---------- table ---------- */
const visibleRows = () => {
  const q = $("q").value.trim().toLowerCase();
  return q ? rows.filter(r => r.some(v => (v ?? "").toLowerCase().includes(q))) : rows;
};
async function load() {
  rows = await api("/api/" + name);
  render();
}
function render() {
  const shown = visibleRows();
  const n = shown.length;
  $("count").textContent = n === rows.length
    ? `${n} record${n === 1 ? "" : "s"}`
    : `${n} of ${rows.length} records`;
  const grid = $("grid");
  grid.replaceChildren();
  const head = el("tr", "", grid);
  [...cols.map(pretty), "Actions"].forEach(c => el("th", c, head));
  if (!n) {
    const td = el("td", $("q").value ? "No records match your search."
                                      : "No records yet. Fill in the form above to add the first one.",
                  el("tr", "", grid));
    td.colSpan = cols.length + 1;
    td.className = "empty";
    return;
  }
  for (const r of shown) {
    const tr = el("tr", "", grid);
    r.forEach((v, i) => {
      const td = el("td", "", tr);
      if (cols[i].endsWith("Status") && v) {
        el("span", v, td).className = "badge " + (BADGE[v.toLowerCase()] || "");
      } else {
        td.textContent = v ?? "";
      }
    });
    const td = el("td", "", tr);
    td.className = "act";
    const edit = el("button", "Edit", td);
    edit.className = "edit";
    edit.onclick = () => {
      editId = r[0];
      cols.slice(1).forEach((c, i) => $("form").elements[c].value = (r[i + 1] ?? "").replace(" ", "T"));
      $("form").dataset.id = editId;
      $("form").classList.add("editing");
      $("save").textContent = "Update record";
      $("cancel").hidden = false;
      $("form").scrollIntoView({behavior: "smooth", block: "nearest"});
    };
    const del = el("button", "Delete", td);
    del.className = "del";
    del.onclick = async () => {
      if (!confirm("Delete record " + r[0] + "?")) return;
      await api(`/api/${name}/${r[0]}`, "DELETE");
      toast("Record deleted");
      load();
    };
  }
}

/* ---------- toolbar buttons ---------- */
$("q").oninput = render;
$("refresh").onclick = async () => { await load(); toast("Table refreshed"); };
$("export").onclick = () => {
  const shown = visibleRows();
  const cell = v => `"${(v ?? "").replace(/"/g, '""')}"`;
  const csv = [cols, ...shown].map(r => r.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], {type: "text/csv"}));
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Exported ${shown.length} row${shown.length === 1 ? "" : "s"} to ${name}.csv`);
};

/* ---------- save (add or update) ---------- */
$("form").onsubmit = async e => {
  e.preventDefault();
  const updating = editId;
  const url = "/api/" + name + (editId ? "/" + editId : "");
  await api(url, editId ? "PUT" : "POST", Object.fromEntries(new FormData(e.target)));
  toast(updating ? "Record updated" : "Record added");
  show([name, cols]);
};

/* ---------- start ---------- */
api("/api/schema").then(s => {
  tables = s;
  tables.forEach(t => {
    const b = el("button", "", $("nav"));
    b.dataset.t = t[0];
    const chip = el("i", meta(t[0])[0], b);
    chip.style.setProperty("--c", meta(t[0])[1]);
    el("span", t[0], b);
    b.onclick = () => show(t);
  });
  show(tables[0]);
});
