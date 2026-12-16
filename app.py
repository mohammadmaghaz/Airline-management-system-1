# Backend: Flask + SQL Server + AI Chatbot (.env).  Run: python app.py
from flask import Flask, request, jsonify, send_from_directory, make_response
import os, requests
from datetime import datetime
try:
    import pyodbc
except ImportError:
    pyodbc = None

CONN = (r"DRIVER={ODBC Driver 18 for SQL Server};SERVER=.\SQLEXPRESS;"
        "DATABASE=AirlineFullDB;Trusted_Connection=yes;TrustServerCertificate=yes")
HERE = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(HERE, ".env")
ALLOWED_STATIC = {"index.html", "styles.css", "config.js", "db.js", "app.js", "chatbot.js"}
app = Flask(__name__)

# First column of each list is the primary key
TABLES = {
    "Airline": "AirlineID AirlineName Country",
    "Airport": "AirportID AirportName City Country",
    "Aircraft": "AircraftID AirlineID Model Capacity",
    "Flight": "FlightID AircraftID DepartureAirportID ArrivalAirportID DepartureTime ArrivalTime FlightStatus",
    "Passenger": "PassengerID FullName Email Phone PassportNo",
    "Employee": "EmployeeID FullName Email Phone AirlineID JobTitle Salary",
    "Booking": "BookingID PassengerID FlightID BookingDate BookingStatus",
    "Ticket": "TicketID BookingID SeatNumber IssueDate",
    "Payment": "PaymentID BookingID Amount PaymentMethod PaymentStatus",
}
TABLES = {t: c.split() for t, c in TABLES.items()}
SUBTYPES = ("Passenger", "Employee")
PERSON = ("FullName", "Email", "Phone")

def insert(cur, table, data, output=""):
    cols = ",".join(data)
    marks = ",".join("?" * len(data))
    cur.execute(f"INSERT INTO {table} ({cols}) {output} VALUES ({marks})", list(data.values()))

def update(cur, table, data, key, rid):
    if data:
        sets = ",".join(f"{c}=?" for c in data)
        cur.execute(f"UPDATE {table} SET {sets} WHERE {key}=?", [*data.values(), rid])

def read_table(cur, table):
    source = table + "View" if table in SUBTYPES else table
    cols = TABLES[table]
    cur.execute(f"SELECT {','.join(cols)} FROM {source} ORDER BY {cols[0]}")
    return cur.fetchall()

@app.get("/")
def home():
    return send_from_directory(HERE, "index.html")


@app.get("/<path:filename>")
def static_asset(filename):
    if filename in ALLOWED_STATIC:
        return send_from_directory(HERE, filename)
    return jsonify(error="Not found"), 404


# ---------- .env & AI Chatbot Helpers ----------
PROVIDER_DEFAULTS = {
    "openrouter": {"model": "openrouter/free",         "env": ("OPENROUTER_API_KEY",)},
    "gemini":     {"model": "gemini-2.5-flash",        "env": ("GEMINI_API_KEY", "GOOGLE_API_KEY")},
    "openai":     {"model": "gpt-4o-mini",             "env": ("OPENAI_API_KEY",)},
    "groq":       {"model": "llama-3.3-70b-versatile", "env": ("GROQ_API_KEY",)},
    "anthropic":  {"model": "claude-3-5-haiku-latest", "env": ("ANTHROPIC_API_KEY",)},
    "custom":     {"model": "gpt-4o-mini",             "env": ("API_KEY", "OPENAI_API_KEY")},
}

OPENAI_COMPAT_URLS = {
    "openai":     "https://api.openai.com/v1/chat/completions",
    "groq":       "https://api.groq.com/openai/v1/chat/completions",
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
}


def load_env_config():
    """Read key=value pairs from .env (with os.environ fallback)."""
    cfg = {}
    if os.path.isfile(ENV_PATH):
        with open(ENV_PATH, "r", encoding="utf-8-sig") as f:
            for raw in f:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                if line.startswith("export "):
                    line = line[7:].strip()
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in ('"', "'"):
                    v = v[1:-1]
                elif " #" in v:
                    v = v.split(" #", 1)[0].strip()
                if k and v:
                    cfg[k] = v
    for k in (
        "OPENROUTER_API_KEY", "OPENROUTER_MODEL",
        "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY", "GROQ_API_KEY",
        "ANTHROPIC_API_KEY", "API_KEY",
        "AI_PROVIDER", "AI_MODEL", "AI_BASE_URL",
    ):
        if k not in cfg and os.environ.get(k):
            cfg[k] = os.environ[k].strip()
    return cfg


def infer_provider_from_key(key):
    if key.startswith("AIza"):
        return "gemini"
    if key.startswith("gsk_"):
        return "groq"
    if key.startswith("sk-or-"):
        return "openrouter"
    if key.startswith("sk-ant-"):
        return "anthropic"
    if key.startswith("sk-"):
        return "openai"
    return "openai"


def resolve_ai_settings():
    """Pick the active provider, API key, model, and base URL from .env."""
    cfg = load_env_config()
    provider = (cfg.get("AI_PROVIDER") or "").strip().lower()
    base_url = (cfg.get("AI_BASE_URL") or "").strip()

    if not provider:
        if base_url:
            provider = "custom"
        else:
            for name in ("openrouter", "gemini", "openai", "groq", "anthropic"):
                if any(cfg.get(k) for k in PROVIDER_DEFAULTS[name]["env"]):
                    provider = name
                    break
            if not provider and cfg.get("API_KEY"):
                provider = infer_provider_from_key(cfg["API_KEY"])

    if provider not in PROVIDER_DEFAULTS:
        return None

    api_key = ""
    for env_name in PROVIDER_DEFAULTS[provider]["env"]:
        if cfg.get(env_name):
            api_key = cfg[env_name]
            break
    if not api_key:
        api_key = cfg.get("API_KEY", "")

    if not api_key and provider != "custom":
        return None

    model = cfg.get("AI_MODEL") or (cfg.get("OPENROUTER_MODEL") if provider == "openrouter" else "") or PROVIDER_DEFAULTS[provider]["model"]
    return {
        "provider": provider,
        "api_key": api_key,
        "model": model,
        "base_url": base_url,
    }


def extract_error_message(resp):
    try:
        data = resp.json()
        if isinstance(data, dict):
            err = data.get("error")
            if isinstance(err, dict):
                return err.get("message") or str(err)
            if err:
                return str(err)
            if data.get("message"):
                return str(data["message"])
    except Exception:
        pass
    return resp.text[:300] or f"HTTP {resp.status_code}"


def build_system_prompt(context_text):
    base = (
        "You are the Airline Assistant inside the Airline Management System console. "
        "Help the user query, summarize, and understand their airline operations data "
        "(Airline, Airport, Aircraft, Flight, Passenger, Employee, Booking, Ticket, Payment) "
        "and answer general questions concisely and accurately. "
        "When answering about counts, statuses, schedules, passengers, or amounts, "
        "rely strictly on the live database snapshot provided below and say clearly if data is missing."
    )
    if context_text:
        return f"{base}\n\nLive database snapshot:\n{context_text}"
    return base


def call_gemini(settings, system_prompt, messages):
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings['model']}:generateContent?key={settings['api_key']}"
    )
    contents = []
    for m in messages:
        role = "model" if m.get("role") == "assistant" else "user"
        text = str(m.get("content", "")).strip()
        if text:
            contents.append({"role": role, "parts": [{"text": text}]})
    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.4, "maxOutputTokens": 1200},
    }
    resp = requests.post(url, json=payload, timeout=45)
    if not resp.ok:
        raise RuntimeError(extract_error_message(resp))
    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates.")
    parts = candidates[0].get("content", {}).get("parts") or []
    reply = "".join(p.get("text", "") for p in parts).strip()
    if not reply:
        raise RuntimeError("Gemini returned an empty response.")
    return reply


def call_openai_compatible(settings, system_prompt, messages):
    if settings["provider"] == "custom":
        base = settings["base_url"].rstrip("/")
        url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
    else:
        url = OPENAI_COMPAT_URLS[settings["provider"]]

    headers = {"Content-Type": "application/json"}
    if settings["api_key"]:
        headers["Authorization"] = f"Bearer {settings['api_key']}"
    if settings["provider"] == "openrouter":
        headers["HTTP-Referer"] = "http://127.0.0.1:5000"
        headers["X-Title"] = "Airline Management System"

    chat_msgs = [{"role": "system", "content": system_prompt}]
    for m in messages:
        role = "assistant" if m.get("role") == "assistant" else "user"
        text = str(m.get("content", "")).strip()
        if text:
            chat_msgs.append({"role": role, "content": text})

    payload = {
        "model": settings["model"],
        "messages": chat_msgs,
        "temperature": 0.4,
        "max_tokens": 1200,
    }
    resp = requests.post(url, headers=headers, json=payload, timeout=45)
    if not resp.ok:
        raise RuntimeError(extract_error_message(resp))
    data = resp.json()
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("Provider returned no choices.")
    reply = (choices[0].get("message") or {}).get("content", "").strip()
    if not reply:
        raise RuntimeError("Provider returned an empty response.")
    actual_model = data.get("model") or settings["model"]
    return reply, actual_model


def call_anthropic(settings, system_prompt, messages):
    url = "https://api.anthropic.com/v1/messages"
    headers = {
        "x-api-key": settings["api_key"],
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    chat_msgs = []
    for m in messages:
        role = "assistant" if m.get("role") == "assistant" else "user"
        text = str(m.get("content", "")).strip()
        if text:
            chat_msgs.append({"role": role, "content": text})
    payload = {
        "model": settings["model"],
        "max_tokens": 1200,
        "system": system_prompt,
        "messages": chat_msgs,
    }
    resp = requests.post(url, headers=headers, json=payload, timeout=45)
    if not resp.ok:
        raise RuntimeError(extract_error_message(resp))
    data = resp.json()
    blocks = data.get("content") or []
    reply = "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
    if not reply:
        raise RuntimeError("Anthropic returned an empty response.")
    return reply


def add_cors_headers(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


@app.route("/api/chat/status", methods=["GET", "OPTIONS"])
def chat_status():
    if request.method == "OPTIONS":
        return add_cors_headers(make_response("", 204))
    settings = resolve_ai_settings()
    if not settings:
        return add_cors_headers(jsonify(
            configured=False,
            message="Paste your OPENROUTER_API_KEY into .env to enable the chatbot.",
        ))
    return add_cors_headers(jsonify(
        configured=True,
        provider=settings["provider"],
        model=settings["model"],
    ))


@app.route("/api/chat", methods=["POST", "OPTIONS"])
def chat():
    if request.method == "OPTIONS":
        return add_cors_headers(make_response("", 204))

    settings = resolve_ai_settings()
    if not settings:
        return add_cors_headers(jsonify(
            error="No API key found in .env. Paste your OPENROUTER_API_KEY into .env and save it.",
            configured=False,
        )), 400

    body = request.get_json(silent=True) or {}
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        return add_cors_headers(jsonify(error="Please enter a message.")), 400

    context_text = str(body.get("context") or "").strip()[:12000]
    system_prompt = build_system_prompt(context_text)

    try:
        used_model = settings["model"]
        if settings["provider"] == "gemini":
            reply = call_gemini(settings, system_prompt, messages[-16:])
        elif settings["provider"] == "anthropic":
            reply = call_anthropic(settings, system_prompt, messages[-16:])
        else:
            reply, used_model = call_openai_compatible(settings, system_prompt, messages[-16:])
        return add_cors_headers(jsonify(
            reply=reply,
            provider=settings["provider"],
            model=used_model,
        ))
    except requests.RequestException as e:
        return add_cors_headers(jsonify(error=f"Network error contacting {settings['provider']}: {e}")), 502
    except RuntimeError as e:
        return add_cors_headers(jsonify(error=str(e))), 502

@app.get("/api/schema")
def schema():
    return jsonify([[t, c] for t, c in TABLES.items()])

@app.route("/api/<table>", methods=["GET", "POST"])
@app.route("/api/<table>/<int:rid>", methods=["PUT", "DELETE"])
def crud(table, rid=None):
    if pyodbc is None:
        return jsonify(error="pyodbc is not installed on this server."), 501
    if table not in TABLES:
        return jsonify(error="Unknown table"), 404
    cols, key = TABLES[table], TABLES[table][0]
    con = pyodbc.connect(CONN)
    try:
        cur = con.cursor()
        if request.method == "GET":
            return jsonify([[None if v is None else str(v) for v in r] for r in read_table(cur, table)])

        data = {}
        if request.method != "DELETE":
            body = request.get_json()
            data = {c: datetime.fromisoformat(body[c]) if c.endswith("Time") else body[c]
                    for c in cols[1:] if body.get(c)}
        person = {c: data.pop(c) for c in PERSON if table in SUBTYPES and c in data}

        if request.method == "POST":
            if table in SUBTYPES:  # superclass row first, then subclass row
                insert(cur, "Person", person, "OUTPUT INSERTED.PersonID")
                data[key] = cur.fetchval()
            insert(cur, table, data)
        elif request.method == "PUT":
            update(cur, "Person", person, "PersonID", rid)
            update(cur, table, data, key, rid)
        else:
            cur.execute(f"DELETE FROM {table} WHERE {key}=?", rid)
            if table in SUBTYPES:  # remove Person only if no other role uses it
                cur.execute("""DELETE FROM Person WHERE PersonID=?
                    AND PersonID NOT IN (SELECT PassengerID FROM Passenger)
                    AND PersonID NOT IN (SELECT EmployeeID FROM Employee)""", rid)
        con.commit()
        return jsonify(ok=True)
    except pyodbc.Error as e:
        return jsonify(error=str(e)), 400
    finally:
        con.close()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
