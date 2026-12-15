/* Client-side database layer replacing Flask (app.py) + SQL Server (database.sql).
   Uses Supabase REST API when window.SUPABASE_CONFIG.url and anonKey are provided,
   and automatically falls back to localStorage when unconfigured. */
(() => {
  const STORAGE_KEY = "airline_full_db_v1";

  const TABLES = {
    Airline:   ["AirlineID", "AirlineName", "Country"],
    Airport:   ["AirportID", "AirportName", "City", "Country"],
    Aircraft:  ["AircraftID", "AirlineID", "Model", "Capacity"],
    Flight:    ["FlightID", "AircraftID", "DepartureAirportID", "ArrivalAirportID", "DepartureTime", "ArrivalTime", "FlightStatus"],
    Passenger: ["PassengerID", "FullName", "Email", "Phone", "PassportNo"],
    Employee:  ["EmployeeID", "FullName", "Email", "Phone", "AirlineID", "JobTitle", "Salary"],
    Booking:   ["BookingID", "PassengerID", "FlightID", "BookingDate", "BookingStatus"],
    Ticket:    ["TicketID", "BookingID", "SeatNumber", "IssueDate"],
    Payment:   ["PaymentID", "BookingID", "Amount", "PaymentMethod", "PaymentStatus"],
  };

  const SUBTYPES = new Set(["Passenger", "Employee"]);
  const PERSON_COLS = ["FullName", "Email", "Phone"];
  const DECIMAL_COLS = new Set(["Salary", "Amount"]);

  const ENUMS = {
    FlightStatus:  ["Scheduled", "Delayed", "Departed", "Arrived", "Cancelled"],
    BookingStatus: ["Pending", "Confirmed", "Cancelled"],
    PaymentMethod: ["Cash", "Card", "Bank Transfer"],
    PaymentStatus: ["Pending", "Paid", "Refunded"],
  };

  /* ========================================================================
     1. SUPABASE (PostgreSQL via PostgREST) ADAPTER
     ======================================================================== */
  function getSupabaseConfig() {
    const cfg = window.SUPABASE_CONFIG || {};
    const url = String(cfg.url || "")
      .trim()
      .replace(/\/+$/, "")
      .replace(/\/rest\/v1$/i, "");
    const anonKey = String(cfg.anonKey || "").trim();
    return url && anonKey ? { url, anonKey } : null;
  }

  async function sbFetch(cfg, path, options = {}) {
    const isJwt = cfg.anonKey.split(".").length === 3;
    const headers = {
      apikey: cfg.anonKey,
      ...(isJwt ? { Authorization: `Bearer ${cfg.anonKey}` } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
    if (!res.ok) {
      const msg = (json && (json.message || json.error || json.details || json.hint)) || `Database error (${res.status})`;
      throw new Error(msg);
    }
    return json;
  }

  function formatCell(col, val) {
    if (val === null || val === undefined) return null;
    if (col.endsWith("Time")) return String(val).replace("T", " ").slice(0, 19);
    if (DECIMAL_COLS.has(col) && !Number.isNaN(Number(val))) return Number(val).toFixed(2);
    return String(val);
  }

  function buildSupabasePayload(cols, body) {
    const data = {};
    for (const c of cols.slice(1)) {
      const raw = body ? body[c] : undefined;
      if (raw !== undefined && String(raw).trim() !== "") {
        data[c] = String(raw).trim();
      }
    }
    const person = {};
    for (const c of PERSON_COLS) {
      if (c in data) {
        person[c] = data[c];
        delete data[c];
      }
    }
    return { data, person };
  }

  async function handleSupabase(cfg, parts, method, body) {
    const table = parts[1];
    const cols = TABLES[table];
    const key = cols[0];

    if (method === "GET" && parts.length === 2) {
      const source = SUBTYPES.has(table) ? `${table}View` : table;
      const select = cols.map(c => encodeURIComponent(c)).join(",");
      const list = await sbFetch(cfg, `${source}?select=${select}&order=${encodeURIComponent(key)}.asc`);
      return (list || []).map(row => cols.map(c => formatCell(c, row[c])));
    }

    if (method === "POST" && parts.length === 2) {
      const { data, person } = buildSupabasePayload(cols, body);
      if (SUBTYPES.has(table)) {
        const createdPerson = await sbFetch(cfg, "Person", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: person,
        });
        const personId = createdPerson[0].PersonID;
        try {
          await sbFetch(cfg, table, {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: { ...data, [key]: personId },
          });
        } catch (err) {
          await sbFetch(cfg, `Person?PersonID=eq.${personId}`, { method: "DELETE" }).catch(() => {});
          throw err;
        }
      } else {
        await sbFetch(cfg, table, {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: data,
        });
      }
      return { ok: true };
    }

    if ((method === "PUT" || method === "DELETE") && parts.length === 3) {
      const rid = Number(parts[2]);
      if (!Number.isInteger(rid)) throw new Error("Invalid record ID");

      if (method === "PUT") {
        const { data, person } = buildSupabasePayload(cols, body);
        if (SUBTYPES.has(table) && Object.keys(person).length) {
          await sbFetch(cfg, `Person?PersonID=eq.${rid}`, {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: person,
          });
        }
        if (Object.keys(data).length) {
          await sbFetch(cfg, `${table}?${encodeURIComponent(key)}=eq.${rid}`, {
            method: "PATCH",
            headers: { Prefer: "return=minimal" },
            body: data,
          });
        }
      } else {
        await sbFetch(cfg, `${table}?${encodeURIComponent(key)}=eq.${rid}`, { method: "DELETE" });
        if (SUBTYPES.has(table)) {
          const [pRows, eRows] = await Promise.all([
            sbFetch(cfg, `Passenger?select=PassengerID&PassengerID=eq.${rid}`),
            sbFetch(cfg, `Employee?select=EmployeeID&EmployeeID=eq.${rid}`),
          ]);
          if ((!pRows || !pRows.length) && (!eRows || !eRows.length)) {
            await sbFetch(cfg, `Person?PersonID=eq.${rid}`, { method: "DELETE" });
          }
        }
      }
      return { ok: true };
    }

    throw new Error("Unsupported request");
  }

  /* ========================================================================
     2. LOCALSTORAGE FALLBACK ADAPTER (used when Supabase is not configured)
     ======================================================================== */
  function seedState() {
    return {
      seq: {
        Airline: 4,
        Airport: 5,
        Aircraft: 4,
        Flight: 5,
        Person: 7,
        Booking: 6,
        Ticket: 4,
        Payment: 5,
      },
      data: {
        Airline: [
          { AirlineID: 1, AirlineName: "Pakistan International Airlines", Country: "Pakistan" },
          { AirlineID: 2, AirlineName: "Airblue", Country: "Pakistan" },
          { AirlineID: 3, AirlineName: "Emirates", Country: "United Arab Emirates" },
        ],
        Airport: [
          { AirportID: 1, AirportName: "Islamabad International Airport", City: "Islamabad", Country: "Pakistan" },
          { AirportID: 2, AirportName: "Jinnah International Airport", City: "Karachi", Country: "Pakistan" },
          { AirportID: 3, AirportName: "Allama Iqbal International Airport", City: "Lahore", Country: "Pakistan" },
          { AirportID: 4, AirportName: "Dubai International Airport", City: "Dubai", Country: "United Arab Emirates" },
        ],
        Aircraft: [
          { AircraftID: 1, AirlineID: 1, Model: "Airbus A320", Capacity: 180 },
          { AircraftID: 2, AirlineID: 2, Model: "Airbus A321", Capacity: 220 },
          { AircraftID: 3, AirlineID: 3, Model: "Boeing 777", Capacity: 350 },
        ],
        Flight: [
          { FlightID: 1, AircraftID: 1, DepartureAirportID: 1, ArrivalAirportID: 2, DepartureTime: "2027-01-05 08:00:00", ArrivalTime: "2027-01-05 10:00:00", FlightStatus: "Scheduled" },
          { FlightID: 2, AircraftID: 2, DepartureAirportID: 2, ArrivalAirportID: 3, DepartureTime: "2027-01-06 12:00:00", ArrivalTime: "2027-01-06 13:45:00", FlightStatus: "Scheduled" },
          { FlightID: 3, AircraftID: 3, DepartureAirportID: 4, ArrivalAirportID: 1, DepartureTime: "2027-01-07 03:00:00", ArrivalTime: "2027-01-07 07:00:00", FlightStatus: "Delayed" },
          { FlightID: 4, AircraftID: 1, DepartureAirportID: 3, ArrivalAirportID: 1, DepartureTime: "2027-01-08 18:00:00", ArrivalTime: "2027-01-08 19:00:00", FlightStatus: "Scheduled" },
        ],
        Person: [
          { PersonID: 1, FullName: "Ali Khan", Email: "ali@example.com", Phone: "0300-0000001" },
          { PersonID: 2, FullName: "Sara Ahmed", Email: "sara@example.com", Phone: "0300-0000002" },
          { PersonID: 3, FullName: "Usman Tariq", Email: "usman@example.com", Phone: "0300-0000003" },
          { PersonID: 4, FullName: "Ayesha Noor", Email: "ayesha@example.com", Phone: "0300-0000004" },
          { PersonID: 5, FullName: "Bilal Raza", Email: "bilal@example.com", Phone: "0300-0000005" },
          { PersonID: 6, FullName: "Hina Malik", Email: "hina@example.com", Phone: "0300-0000006" },
        ],
        Passenger: [
          { PassengerID: 1, PassportNo: "PK0000001" },
          { PassengerID: 2, PassportNo: "PK0000002" },
          { PassengerID: 3, PassportNo: "PK0000003" },
          { PassengerID: 4, PassportNo: "PK0000004" },
        ],
        Employee: [
          { EmployeeID: 5, AirlineID: 1, JobTitle: "Pilot", Salary: "450000.00" },
          { EmployeeID: 6, AirlineID: 2, JobTitle: "Cabin Crew", Salary: "120000.00" },
        ],
        Booking: [
          { BookingID: 1, PassengerID: 1, FlightID: 1, BookingDate: "2026-12-01", BookingStatus: "Confirmed" },
          { BookingID: 2, PassengerID: 2, FlightID: 1, BookingDate: "2026-12-02", BookingStatus: "Confirmed" },
          { BookingID: 3, PassengerID: 3, FlightID: 2, BookingDate: "2026-12-03", BookingStatus: "Pending" },
          { BookingID: 4, PassengerID: 4, FlightID: 3, BookingDate: "2026-12-04", BookingStatus: "Confirmed" },
          { BookingID: 5, PassengerID: 1, FlightID: 4, BookingDate: "2026-12-05", BookingStatus: "Cancelled" },
        ],
        Ticket: [
          { TicketID: 1, BookingID: 1, SeatNumber: "12A", IssueDate: "2026-12-01" },
          { TicketID: 2, BookingID: 2, SeatNumber: "12B", IssueDate: "2026-12-02" },
          { TicketID: 3, BookingID: 4, SeatNumber: "3C", IssueDate: "2026-12-04" },
        ],
        Payment: [
          { PaymentID: 1, BookingID: 1, Amount: "18500.00", PaymentMethod: "Card", PaymentStatus: "Paid" },
          { PaymentID: 2, BookingID: 2, Amount: "18500.00", PaymentMethod: "Cash", PaymentStatus: "Paid" },
          { PaymentID: 3, BookingID: 3, Amount: "14000.00", PaymentMethod: "Bank Transfer", PaymentStatus: "Pending" },
          { PaymentID: 4, BookingID: 4, Amount: "65000.00", PaymentMethod: "Card", PaymentStatus: "Paid" },
        ],
      },
    };
  }

  let memoryFallback = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.seq && parsed.data) return parsed;
      }
    } catch (e) { /* fall back to in-memory store */ }
    if (!memoryFallback) memoryFallback = seedState();
    saveState(memoryFallback);
    return memoryFallback;
  }

  function saveState(state) {
    memoryFallback = state;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  const todayISO = () => {
    const d = new Date();
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  function reqStr(val, field, maxLen) {
    const s = String(val ?? "").trim();
    if (!s) throw new Error(`${field} is required.`);
    if (maxLen && s.length > maxLen) throw new Error(`${field} must be at most ${maxLen} characters.`);
    return s;
  }

  function reqInt(val, field) {
    const s = String(val ?? "").trim();
    if (!/^-?\d+$/.test(s)) throw new Error(`${field} must be a whole number.`);
    return Number(s);
  }

  function reqPositiveDecimal(val, field) {
    const s = String(val ?? "").trim();
    const n = Number(s);
    if (!s || !Number.isFinite(n) || n <= 0) throw new Error(`${field} must be greater than 0.`);
    return n.toFixed(2);
  }

  function reqChoice(val, field) {
    const s = String(val ?? "").trim();
    const allowed = ENUMS[field];
    const match = allowed.find(x => x.toLowerCase() === s.toLowerCase());
    if (!match) throw new Error(`${field} must be one of: ${allowed.join(", ")}.`);
    return match;
  }

  function reqDate(val, field) {
    const s = String(val ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`${field} must be a valid date (YYYY-MM-DD).`);
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      throw new Error(`${field} is not a valid calendar date.`);
    }
    return s;
  }

  function reqDateTime(val, field) {
    const s = String(val ?? "").trim();
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?$/.exec(s);
    if (!m) throw new Error(`${field} must be a valid date and time.`);
    const datePart = reqDate(m[1], field);
    const [hh, mm] = m[2].split(":").map(Number);
    const ss = m[3] ? Number(m[3]) : 0;
    if (hh > 23 || mm > 59 || ss > 59) throw new Error(`${field} has an invalid time.`);
    return `${datePart} ${m[2]}:${String(ss).padStart(2, "0")}`;
  }

  function assertExists(rows, pk, id, label) {
    if (!rows.some(r => r[pk] === id)) {
      throw new Error(`Invalid ${label}: ID ${id} does not exist.`);
    }
  }

  function assertUnique(rows, field, value, pk, excludeId, label) {
    const target = String(value).toLowerCase();
    const clash = rows.some(r => r[pk] !== excludeId && String(r[field]).toLowerCase() === target);
    if (clash) throw new Error(`${label || field} "${value}" already exists.`);
  }

  function pick(body, cols, existing) {
    const out = {};
    for (const c of cols) {
      const hasVal = body[c] !== undefined && String(body[c]).trim() !== "";
      if (hasVal) out[c] = body[c];
      else if (existing) out[c] = existing[c];
      else out[c] = "";
    }
    return out;
  }

  function readLocalTable(state, table) {
    const cols = TABLES[table];
    const key = cols[0];
    let records;
    if (SUBTYPES.has(table)) {
      const peopleById = new Map(state.data.Person.map(p => [p.PersonID, p]));
      records = state.data[table].map(sub => ({ ...peopleById.get(sub[key]), ...sub }));
    } else {
      records = state.data[table];
    }
    return [...records]
      .sort((a, b) => a[key] - b[key])
      .map(r => cols.map(c => (r[c] === null || r[c] === undefined ? null : String(r[c]))));
  }

  function validateAndBuildLocal(state, table, body, rid = null) {
    const isCreate = rid === null;
    const d = state.data;

    if (table === "Airline") {
      const existing = isCreate ? null : d.Airline.find(r => r.AirlineID === rid);
      if (!isCreate && !existing) throw new Error(`Airline #${rid} not found.`);
      const raw = pick(body, TABLES.Airline.slice(1), existing);
      const AirlineName = reqStr(raw.AirlineName, "Airline name", 100);
      const Country = reqStr(raw.Country, "Country", 60);
      assertUnique(d.Airline, "AirlineName", AirlineName, "AirlineID", rid, "Airline name");
      return { record: { AirlineID: rid ?? state.seq.Airline, AirlineName, Country } };
    }

    if (table === "Airport") {
      const existing = isCreate ? null : d.Airport.find(r => r.AirportID === rid);
      if (!isCreate && !existing) throw new Error(`Airport #${rid} not found.`);
      const raw = pick(body, TABLES.Airport.slice(1), existing);
      const AirportName = reqStr(raw.AirportName, "Airport name", 100);
      const City = reqStr(raw.City, "City", 60);
      const Country = reqStr(raw.Country, "Country", 60);
      assertUnique(d.Airport, "AirportName", AirportName, "AirportID", rid, "Airport name");
      return { record: { AirportID: rid ?? state.seq.Airport, AirportName, City, Country } };
    }

    if (table === "Aircraft") {
      const existing = isCreate ? null : d.Aircraft.find(r => r.AircraftID === rid);
      if (!isCreate && !existing) throw new Error(`Aircraft #${rid} not found.`);
      const raw = pick(body, TABLES.Aircraft.slice(1), existing);
      const AirlineID = reqInt(raw.AirlineID, "Airline ID");
      assertExists(d.Airline, "AirlineID", AirlineID, "Airline ID");
      const Model = reqStr(raw.Model, "Model", 60);
      const Capacity = reqInt(raw.Capacity, "Capacity");
      if (Capacity <= 0) throw new Error("Capacity must be greater than 0.");
      return { record: { AircraftID: rid ?? state.seq.Aircraft, AirlineID, Model, Capacity } };
    }

    if (table === "Flight") {
      const existing = isCreate ? null : d.Flight.find(r => r.FlightID === rid);
      if (!isCreate && !existing) throw new Error(`Flight #${rid} not found.`);
      const raw = pick(body, TABLES.Flight.slice(1), existing);
      const AircraftID = reqInt(raw.AircraftID, "Aircraft ID");
      const DepartureAirportID = reqInt(raw.DepartureAirportID, "Departure airport ID");
      const ArrivalAirportID = reqInt(raw.ArrivalAirportID, "Arrival airport ID");
      assertExists(d.Aircraft, "AircraftID", AircraftID, "Aircraft ID");
      assertExists(d.Airport, "AirportID", DepartureAirportID, "Departure airport ID");
      assertExists(d.Airport, "AirportID", ArrivalAirportID, "Arrival airport ID");
      if (DepartureAirportID === ArrivalAirportID) {
        throw new Error("Departure and arrival airports must be different.");
      }
      const DepartureTime = reqDateTime(raw.DepartureTime, "Departure time");
      const ArrivalTime = reqDateTime(raw.ArrivalTime, "Arrival time");
      if (ArrivalTime <= DepartureTime) {
        throw new Error("Arrival time must be after departure time.");
      }
      const FlightStatus = reqChoice(raw.FlightStatus || (isCreate ? "Scheduled" : ""), "FlightStatus");
      return {
        record: {
          FlightID: rid ?? state.seq.Flight,
          AircraftID,
          DepartureAirportID,
          ArrivalAirportID,
          DepartureTime,
          ArrivalTime,
          FlightStatus,
        },
      };
    }

    if (table === "Passenger") {
      const existingSub = isCreate ? null : d.Passenger.find(r => r.PassengerID === rid);
      const existingPerson = isCreate ? null : d.Person.find(r => r.PersonID === rid);
      if (!isCreate && (!existingSub || !existingPerson)) throw new Error(`Passenger #${rid} not found.`);
      const existing = existingSub ? { ...existingPerson, ...existingSub } : null;
      const raw = pick(body, TABLES.Passenger.slice(1), existing);
      const FullName = reqStr(raw.FullName, "Full name", 100);
      const Email = reqStr(raw.Email, "Email", 100);
      const Phone = reqStr(raw.Phone, "Phone", 20);
      const PassportNo = reqStr(raw.PassportNo, "Passport no", 20);
      assertUnique(d.Person, "Email", Email, "PersonID", rid, "Email");
      assertUnique(d.Passenger, "PassportNo", PassportNo, "PassengerID", rid, "Passport no");
      const personId = rid ?? state.seq.Person;
      return {
        person: { PersonID: personId, FullName, Email, Phone },
        record: { PassengerID: personId, PassportNo },
      };
    }

    if (table === "Employee") {
      const existingSub = isCreate ? null : d.Employee.find(r => r.EmployeeID === rid);
      const existingPerson = isCreate ? null : d.Person.find(r => r.PersonID === rid);
      if (!isCreate && (!existingSub || !existingPerson)) throw new Error(`Employee #${rid} not found.`);
      const existing = existingSub ? { ...existingPerson, ...existingSub } : null;
      const raw = pick(body, TABLES.Employee.slice(1), existing);
      const FullName = reqStr(raw.FullName, "Full name", 100);
      const Email = reqStr(raw.Email, "Email", 100);
      const Phone = reqStr(raw.Phone, "Phone", 20);
      const AirlineID = reqInt(raw.AirlineID, "Airline ID");
      assertExists(d.Airline, "AirlineID", AirlineID, "Airline ID");
      const JobTitle = reqStr(raw.JobTitle, "Job title", 40);
      const Salary = reqPositiveDecimal(raw.Salary, "Salary");
      assertUnique(d.Person, "Email", Email, "PersonID", rid, "Email");
      const personId = rid ?? state.seq.Person;
      return {
        person: { PersonID: personId, FullName, Email, Phone },
        record: { EmployeeID: personId, AirlineID, JobTitle, Salary },
      };
    }

    if (table === "Booking") {
      const existing = isCreate ? null : d.Booking.find(r => r.BookingID === rid);
      if (!isCreate && !existing) throw new Error(`Booking #${rid} not found.`);
      const raw = pick(body, TABLES.Booking.slice(1), existing);
      const PassengerID = reqInt(raw.PassengerID, "Passenger ID");
      const FlightID = reqInt(raw.FlightID, "Flight ID");
      assertExists(d.Passenger, "PassengerID", PassengerID, "Passenger ID");
      assertExists(d.Flight, "FlightID", FlightID, "Flight ID");
      const BookingDate = reqDate(raw.BookingDate || (isCreate ? todayISO() : ""), "Booking date");
      const BookingStatus = reqChoice(raw.BookingStatus || (isCreate ? "Pending" : ""), "BookingStatus");
      return {
        record: {
          BookingID: rid ?? state.seq.Booking,
          PassengerID,
          FlightID,
          BookingDate,
          BookingStatus,
        },
      };
    }

    if (table === "Ticket") {
      const existing = isCreate ? null : d.Ticket.find(r => r.TicketID === rid);
      if (!isCreate && !existing) throw new Error(`Ticket #${rid} not found.`);
      const raw = pick(body, TABLES.Ticket.slice(1), existing);
      const BookingID = reqInt(raw.BookingID, "Booking ID");
      assertExists(d.Booking, "BookingID", BookingID, "Booking ID");
      assertUnique(d.Ticket, "BookingID", BookingID, "TicketID", rid, "Ticket for Booking ID");
      const SeatNumber = reqStr(raw.SeatNumber, "Seat number", 5);
      const IssueDate = reqDate(raw.IssueDate || (isCreate ? todayISO() : ""), "Issue date");
      return { record: { TicketID: rid ?? state.seq.Ticket, BookingID, SeatNumber, IssueDate } };
    }

    if (table === "Payment") {
      const existing = isCreate ? null : d.Payment.find(r => r.PaymentID === rid);
      if (!isCreate && !existing) throw new Error(`Payment #${rid} not found.`);
      const raw = pick(body, TABLES.Payment.slice(1), existing);
      const BookingID = reqInt(raw.BookingID, "Booking ID");
      assertExists(d.Booking, "BookingID", BookingID, "Booking ID");
      assertUnique(d.Payment, "BookingID", BookingID, "PaymentID", rid, "Payment for Booking ID");
      const Amount = reqPositiveDecimal(raw.Amount, "Amount");
      const PaymentMethod = reqChoice(raw.PaymentMethod, "PaymentMethod");
      const PaymentStatus = reqChoice(raw.PaymentStatus || (isCreate ? "Pending" : ""), "PaymentStatus");
      return {
        record: {
          PaymentID: rid ?? state.seq.Payment,
          BookingID,
          Amount,
          PaymentMethod,
          PaymentStatus,
        },
      };
    }

    throw new Error("Unknown table");
  }

  function deleteLocalRecord(state, table, rid) {
    const d = state.data;
    const key = TABLES[table][0];
    const idx = d[table].findIndex(r => r[key] === rid);
    if (idx === -1) throw new Error(`${table} #${rid} not found.`);

    if (table === "Airline") {
      if (d.Aircraft.some(r => r.AirlineID === rid)) throw new Error(`Cannot delete Airline #${rid}: referenced by Aircraft.`);
      if (d.Employee.some(r => r.AirlineID === rid)) throw new Error(`Cannot delete Airline #${rid}: referenced by Employee.`);
    } else if (table === "Airport") {
      if (d.Flight.some(r => r.DepartureAirportID === rid || r.ArrivalAirportID === rid)) {
        throw new Error(`Cannot delete Airport #${rid}: referenced by Flight.`);
      }
    } else if (table === "Aircraft") {
      if (d.Flight.some(r => r.AircraftID === rid)) throw new Error(`Cannot delete Aircraft #${rid}: referenced by Flight.`);
    } else if (table === "Flight") {
      if (d.Booking.some(r => r.FlightID === rid)) throw new Error(`Cannot delete Flight #${rid}: referenced by Booking.`);
    } else if (table === "Passenger") {
      if (d.Booking.some(r => r.PassengerID === rid)) throw new Error(`Cannot delete Passenger #${rid}: referenced by Booking.`);
    } else if (table === "Booking") {
      if (d.Ticket.some(r => r.BookingID === rid)) throw new Error(`Cannot delete Booking #${rid}: referenced by Ticket.`);
      if (d.Payment.some(r => r.BookingID === rid)) throw new Error(`Cannot delete Booking #${rid}: referenced by Payment.`);
    }

    d[table].splice(idx, 1);

    if (SUBTYPES.has(table)) {
      const stillUsed =
        d.Passenger.some(p => p.PassengerID === rid) ||
        d.Employee.some(e => e.EmployeeID === rid);
      if (!stillUsed) {
        d.Person = d.Person.filter(p => p.PersonID !== rid);
      }
    }
  }

  function handleLocal(parts, method, body) {
    const table = parts[1];
    const state = loadState();
    const key = TABLES[table][0];

    if (method === "GET" && parts.length === 2) {
      return readLocalTable(state, table);
    }

    if (method === "POST" && parts.length === 2) {
      const built = validateAndBuildLocal(state, table, body || {}, null);
      if (SUBTYPES.has(table)) {
        state.data.Person.push(built.person);
        state.seq.Person += 1;
      } else {
        state.seq[table] += 1;
      }
      state.data[table].push(built.record);
      saveState(state);
      return { ok: true };
    }

    if ((method === "PUT" || method === "DELETE") && parts.length === 3) {
      const rid = Number(parts[2]);
      if (!Number.isInteger(rid)) throw new Error("Invalid record ID");

      if (method === "PUT") {
        const built = validateAndBuildLocal(state, table, body || {}, rid);
        if (SUBTYPES.has(table)) {
          const pIdx = state.data.Person.findIndex(p => p.PersonID === rid);
          state.data.Person[pIdx] = built.person;
        }
        const tIdx = state.data[table].findIndex(r => r[key] === rid);
        state.data[table][tIdx] = built.record;
      } else {
        deleteLocalRecord(state, table, rid);
      }
      saveState(state);
      return { ok: true };
    }

    throw new Error("Unsupported request");
  }

  /* ========================================================================
     3. ROUTER
     ======================================================================== */
  async function request(url, method = "GET", body = null) {
    const clean = url.replace(/^\/+/, "");
    const parts = clean.split("/");
    if (parts[0] !== "api") throw new Error("Unknown endpoint");

    if (parts[1] === "schema" && method === "GET") {
      return Object.entries(TABLES);
    }

    if (!TABLES[parts[1]]) throw new Error("Unknown table");

    const cfg = getSupabaseConfig();
    if (cfg) return await handleSupabase(cfg, parts, method, body);
    return handleLocal(parts, method, body);
  }

  window.AirlineDB = { request };
})();
