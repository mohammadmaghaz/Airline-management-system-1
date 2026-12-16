/* Airline Assistant Chatbot UI + Live DB Context */
(() => {
  const byId = id => document.getElementById(id);
  const fab = byId("chat-fab");
  const panel = byId("chat-panel");
  const closeBtn = byId("chat-close");
  const clearBtn = byId("chat-clear");
  const refreshStatusBtn = byId("chat-refresh-status");
  const statusEl = byId("chat-status");
  const dotEl = byId("chat-dot");
  const logEl = byId("chat-messages");
  const chipsEl = byId("chat-chips");
  const formEl = byId("chat-form");
  const inputEl = byId("chat-input");
  const sendBtn = byId("chat-send");

  if (!fab || !panel) return;

  const history = [];
  let busy = false;

  function chatApiBase() {
    if (window.location.protocol === "file:") return "http://127.0.0.1:5000";
    if (window.location.port && window.location.port !== "5000") return "http://127.0.0.1:5000";
    return "";
  }

  function appendInlineTokens(parent, text) {
    const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let last = 0;
    let match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > last) {
        parent.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      const tok = match[0];
      if (tok.startsWith("**")) {
        const strong = document.createElement("strong");
        strong.textContent = tok.slice(2, -2);
        parent.appendChild(strong);
      } else {
        const code = document.createElement("code");
        code.textContent = tok.slice(1, -1);
        parent.appendChild(code);
      }
      last = match.index + tok.length;
    }
    if (last < text.length) {
      parent.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function renderFormattedText(container, text) {
    const lines = String(text || "").split(/\r?\n/);
    let listEl = null;

    const flushList = () => {
      if (listEl) {
        container.appendChild(listEl);
        listEl = null;
      }
    };

    for (const raw of lines) {
      const bullet = raw.match(/^\s*[-*•]\s+(.*)$/);
      if (bullet) {
        if (!listEl) listEl = document.createElement("ul");
        const li = document.createElement("li");
        appendInlineTokens(li, bullet[1]);
        listEl.appendChild(li);
        continue;
      }
      flushList();
      if (!raw.trim()) continue;
      const p = document.createElement("p");
      appendInlineTokens(p, raw);
      container.appendChild(p);
    }
    flushList();
  }

  function addMessage(role, text) {
    const bubble = document.createElement("div");
    bubble.className = `chat-msg ${role}`;
    if (role === "user") {
      bubble.textContent = text;
    } else {
      renderFormattedText(bubble, text);
    }
    logEl.appendChild(bubble);
    logEl.scrollTop = logEl.scrollHeight;
    return bubble;
  }

  function showTyping() {
    const wrap = document.createElement("div");
    wrap.className = "chat-msg assistant";
    const dots = document.createElement("div");
    dots.className = "chat-typing";
    dots.innerHTML = "<span></span><span></span><span></span>";
    wrap.appendChild(dots);
    logEl.appendChild(wrap);
    logEl.scrollTop = logEl.scrollHeight;
    return wrap;
  }

  function addWelcome() {
    if (logEl.children.length) return;
    addMessage(
      "assistant",
      "Hi! I'm your **Airline Assistant**. Paste your API key in `.env`, run `python app.py`, and ask me anything about your flights, passengers, bookings, payments, or database schema."
    );
  }

  async function refreshStatus() {
    statusEl.textContent = "Checking .env…";
    dotEl.className = "";
    try {
      const res = await fetch(`${chatApiBase()}/api/chat/status`);
      const data = await res.json();
      if (data.configured) {
        statusEl.textContent = `Ready · ${data.provider} (${data.model})`;
        dotEl.className = "ok";
      } else {
        statusEl.textContent = "Paste your API key in .env";
        dotEl.className = "warn";
      }
    } catch (e) {
      statusEl.textContent = "Backend offline (run: python app.py)";
      dotEl.className = "warn";
    }
  }

  async function collectDatabaseContext() {
    if (!window.AirlineDB || typeof window.AirlineDB.request !== "function") return "";
    try {
      const schema = await window.AirlineDB.request("/api/schema", "GET");
      const sections = [];
      for (const [table, cols] of schema) {
        const rows = await window.AirlineDB.request(`/api/${table}`, "GET");
        const sample = rows.slice(0, 25).map(r => {
          const obj = {};
          cols.forEach((c, i) => { obj[c] = r[i]; });
          return obj;
        });
        sections.push(
          `${table} (total ${rows.length} rows, columns: ${cols.join(", ")}): ${JSON.stringify(sample)}`
        );
      }
      return sections.join("\n");
    } catch (e) {
      return "";
    }
  }

  async function sendPrompt(text) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    busy = true;
    sendBtn.disabled = true;
    inputEl.value = "";
    inputEl.style.height = "auto";

    addMessage("user", trimmed);
    history.push({ role: "user", content: trimmed });

    const typingEl = showTyping();
    try {
      const context = await collectDatabaseContext();
      const res = await fetch(`${chatApiBase()}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history, context }),
      });
      const data = await res.json().catch(() => ({}));
      typingEl.remove();

      if (!res.ok) {
        const errMsg = data.error || `Request failed (${res.status})`;
        addMessage("error", errMsg);
        history.pop();
        if (data.configured === false) refreshStatus();
        return;
      }

      const reply = data.reply || "No response returned.";
      addMessage("assistant", reply);
      history.push({ role: "assistant", content: reply });
      if (data.provider && data.model) {
        statusEl.textContent = `Ready · ${data.provider} (${data.model})`;
        dotEl.className = "ok";
      }
    } catch (err) {
      typingEl.remove();
      history.pop();
      addMessage(
        "error",
        "Could not reach the chatbot backend. Start it in this folder with `python app.py` and open `http://127.0.0.1:5000`."
      );
      refreshStatus();
    } finally {
      busy = false;
      sendBtn.disabled = false;
      inputEl.focus();
    }
  }

  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    if (open) {
      addWelcome();
      refreshStatus();
      setTimeout(() => inputEl.focus(), 40);
    }
  }

  fab.onclick = () => setOpen(panel.hidden);
  closeBtn.onclick = () => setOpen(false);
  refreshStatusBtn.onclick = refreshStatus;

  clearBtn.onclick = () => {
    history.length = 0;
    logEl.replaceChildren();
    addWelcome();
  };

  chipsEl.addEventListener("click", e => {
    const btn = e.target.closest("button[data-prompt]");
    if (btn) sendPrompt(btn.dataset.prompt);
  });

  formEl.addEventListener("submit", e => {
    e.preventDefault();
    sendPrompt(inputEl.value);
  });

  inputEl.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendPrompt(inputEl.value);
    }
  });

  inputEl.addEventListener("input", () => {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 110) + "px";
  });

  refreshStatus();
})();
