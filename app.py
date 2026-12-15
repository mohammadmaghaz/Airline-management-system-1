# Backend: Flask + SQL Server.  Run: python app.py
from flask import Flask, request, jsonify, send_from_directory
import os, pyodbc
from datetime import datetime

CONN = (r"DRIVER={ODBC Driver 18 for SQL Server};SERVER=.\SQLEXPRESS;"
        "DATABASE=AirlineFullDB;Trusted_Connection=yes;TrustServerCertificate=yes")
HERE = os.path.dirname(os.path.abspath(__file__))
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

@app.get("/api/schema")
def schema():
    return jsonify([[t, c] for t, c in TABLES.items()])

@app.route("/api/<table>", methods=["GET", "POST"])
@app.route("/api/<table>/<int:rid>", methods=["PUT", "DELETE"])
def crud(table, rid=None):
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
    app.run()
