/* Airline Assistant Chatbot UI + Live DB Context
   Works with Flask (.env) locally/hosted, OR directly with OpenRouter in static hosting (GitHub Pages). */
(() => {
  const STORAGE_KEY = "airline_openrouter_api_key";
  const DEFAULT_OPENROUTER_MODEL = "openrouter/free";

  const byId = id => document.getElementById(id);
  const fab = byId("chat-fab");
  const panel = byId("chat-panel");
  const closeBtn = byId("chat-close");
  const clearBtn = byId("chat-clear");
  const refreshStatusBtn = byId("chat-refresh-status");
  const keyBtn = byId("chat-key-btn");
  const keyBar = byId("chat-keybar");
  const keyInput = byId("chat-key-input");
  const keyClearBtn = byId("chat-key-clear");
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
  let backendReady = false;
  let backendReachable = false;
  let backendError = "";

  function chatApiBase() {
    const configured = String(window.CHAT_API_URL || "").trim().replace(/\/+$/, "");
    if (configured) return configured;
    if (window.location.protocol === "file:") return "http://127.0.0.1:5000";
    if (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") {
      return window.location.port === "5000" ? "" : "http://127.0.0.1:5000";
    }
    return "";
  }

  function isLocalhost() {
    return window.location.protocol === "file:" ||
      window.location.hostname === "127.0.0.1" ||
      window.location.hostname === "localhost";
  }

  function getSavedBrowserKey() {
    try { return (localStorage.getItem(STORAGE_KEY) || "").trim(); } catch (e) { return ""; }
  }

  function setSavedBrowserKey(val) {
    try {
      if (val) localStorage.setItem(STORAGE_KEY, val);
      else localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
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
      "Hi! I'm your **Airline Assistant**. Ask me anything about your flights, passengers, bookings, payments, or database schema."
    );
  }

  function syncBrowserKeyStatus() {
    const key = getSavedBrowserKey();
    if (key) {
      statusEl.textContent = `Ready · OpenRouter (${DEFAULT_OPENROUTER_MODEL})`;
      dotEl.className = "ok";
      return true;
    }
    statusEl.textContent = isLocalhost()
      ? "Run `python app.py` or click Key"
      : "Click Key to paste OpenRouter key";
    dotEl.className = "warn";
    return false;
  }

  async function refreshStatus() {
    statusEl.textContent = "Checking connection…";
    dotEl.className = "";
    backendReady = false;
    backendReachable = false;
    backendError = "";

    const base = chatApiBase();
    if (base || window.location.protocol !== "file:") {
      try {
        const res = await fetch(`${base}/api/chat/status`);
        const contentType = res.headers.get("content-type") || "";
        if (res.ok && contentType.includes("application/json")) {
          backendReachable = true;
          const data = await res.json();
          if (data.configured) {
            backendReady = true;
            statusEl.textContent = `Ready · ${data.provider} (${data.model})`;
            dotEl.className = "ok";
            return;
          }
          if (!getSavedBrowserKey()) {
            statusEl.textContent = isLocalhost()
              ? "Paste OPENROUTER_API_KEY in .env"
              : "Add OPENROUTER_API_KEY in Vercel Env (or click Key)";
            dotEl.className = "warn";
            return;
          }
        } else if (res.status >= 500) {
          backendReachable = true;
          backendError = `Serverless API error (HTTP ${res.status}) on ${base || ""}/api/chat/status.`;
        }
      } catch (e) {
        /* Backend not running (e.g. GitHub Pages static site) — fall back to browser key */
      }
    }

    syncBrowserKeyStatus();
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

  function buildSystemPrompt(contextText) {
    const base =
      "You are the Airline Assistant inside the Airline Management System console. " +
      "Help the user query, summarize, and understand their airline operations data " +
      "(Airline, Airport, Aircraft, Flight, Passenger, Employee, Booking, Ticket, Payment) " +
      "and answer general questions concisely and accurately. " +
      "When answering about counts, statuses, schedules, passengers, or amounts, " +
      "rely strictly on the live database snapshot provided below and say clearly if data is missing.";
    return contextText ? `${base}\n\nLive database snapshot:\n${contextText}` : base;
  }

  async function callOpenRouterDirect(apiKey, messages, contextText) {
    const systemPrompt = buildSystemPrompt(contextText);
    const payloadMessages = [
      { role: "system", content: systemPrompt },
      ...messages.slice(-16).map(m => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
    ];

    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": window.location.origin,
        "X-Title": "Airline Management System",
      },
      body: JSON.stringify({
        model: DEFAULT_OPENROUTER_MODEL,
        messages: payloadMessages,
        temperature: 0.4,
        max_tokens: 1200,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data.error && (data.error.message || data.error)) || `OpenRouter error (${res.status})`;
      throw new Error(String(msg));
    }
    const reply = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!reply) throw new Error("OpenRouter returned an empty response.");
    return {
      reply: reply.trim(),
      provider: "openrouter",
      model: data.model || DEFAULT_OPENROUTER_MODEL,
    };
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
      let data;

      if (!backendReady && !getSavedBrowserKey()) {
        await refreshStatus();
      }

      if (backendReady) {
        const res = await fetch(`${chatApiBase()}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history, context }),
        });
        data = await res.json().catch(() => ({}));
        if (res.status === 405) {
          backendReady = false;
          keyBar.hidden = false;
          throw new Error("This static host (GitHub Pages) cannot run the backend (HTTP 405). Click Save in the Key bar above to paste your OpenRouter key directly in the browser.");
        }
        if (!res.ok) {
          throw new Error(data.error || `Request failed (${res.status})`);
        }
      } else {
        const browserKey = getSavedBrowserKey();
        if (!browserKey) {
          typingEl.remove();
          history.pop();
          keyBar.hidden = false;
          keyInput.focus();
          addMessage(
            "error",
            backendError
              ? `${backendError} Check your Vercel Function logs or paste a key in the **Key** box above.`
              : backendReachable
                ? "Backend connected, but `OPENROUTER_API_KEY` is not set in Environment Variables (`.env` locally or Vercel Settings -> Environment Variables). Add it there and redeploy, or paste a key in the **Key** box above."
                : isLocalhost()
                  ? "No backend connected. Either paste `OPENROUTER_API_KEY` in `.env` and run `python app.py`, or paste your OpenRouter key in the **Key** box above."
                  : "Static host detected (no `/api/chat/status` endpoint found). Paste your OpenRouter API key in the **Key** box above (saved only in this browser), or check that the `api/` folder is deployed on Vercel."
          );
          return;
        }
        data = await callOpenRouterDirect(browserKey, history, context);
      }

      typingEl.remove();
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
      addMessage("error", err && err.message ? err.message : "Failed to reach AI service.");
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
      refreshStatus().then(() => {
        if (!backendReady && !getSavedBrowserKey() && !isLocalhost()) {
          keyBar.hidden = false;
        }
      });
      setTimeout(() => inputEl.focus(), 40);
    }
  }

  fab.onclick = () => setOpen(panel.hidden);
  closeBtn.onclick = () => setOpen(false);
  refreshStatusBtn.onclick = refreshStatus;

  keyBtn.onclick = () => {
    keyBar.hidden = !keyBar.hidden;
    if (!keyBar.hidden) {
      keyInput.value = getSavedBrowserKey();
      keyInput.focus();
    }
  };

  keyBar.addEventListener("submit", e => {
    e.preventDefault();
    const val = keyInput.value.trim();
    if (!val) return;
    setSavedBrowserKey(val);
    keyBar.hidden = true;
    syncBrowserKeyStatus();
    addMessage("assistant", "OpenRouter key saved in this browser's `localStorage`. You can chat now!");
  });

  keyClearBtn.onclick = () => {
    setSavedBrowserKey("");
    keyInput.value = "";
    syncBrowserKeyStatus();
  };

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
