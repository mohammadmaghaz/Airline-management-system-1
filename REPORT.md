# Airline Management System: Design Notes

## How it works
Browser (index.html) → Flask backend (app.py) → SQL Server (database.sql)

## How to run
1. Run `database.sql` once in SSMS (F5).
2. Install Python and "ODBC Driver 18 for SQL Server".
3. In the project folder: `pip install flask pyodbc`, then `python app.py`.
4. Open http://127.0.0.1:5000

## ER diagram with generalization
```mermaid
erDiagram
    Person ||--o| Passenger : "is a"
    Person ||--o| Employee : "is a"
    Airline ||--o{ Employee : employs
    Airline ||--o{ Aircraft : owns
    Aircraft ||--o{ Flight : flies
    Airport ||--o{ Flight : departs
    Airport ||--o{ Flight : arrives
    Passenger ||--o{ Booking : makes
    Flight ||--o{ Booking : has
    Booking ||--o| Ticket : gets
    Booking ||--o| Payment : has
```

## Generalization and specialization
Passenger and Employee share name, email and phone, so these move up to **Person** (generalization, bottom-up).
Going from Person down to the two subtypes is specialization (top-down).
The subtypes are **overlapping**: an employee can also be a passenger.
The app always creates a Person with a role; the database alone does not force this.

## Normalization
Start with one unnormalized record:
`Booking(BookingID, PassengerName, Email, Phone, {FlightID, From, To, Model, AirlineName}, Seat, Amount)`

- **1NF:** one atomic value per cell. The repeating flight group becomes one row per passenger per flight.
- **2NF:** in the 1NF table the key is (BookingID, FlightID). Flight details depend only on FlightID, so they move to Flight. Passenger and booking details depend only on BookingID, so they move to Booking.
- **3NF:** remove transitive dependencies. BookingID → Passenger → name, email, phone, so make a Passenger table. Flight → Aircraft → Airline, so make Aircraft and Airline tables. Airport details go to Airport.

Note: Flight has no AirlineID because Aircraft already determines it (this assumes no leased aircraft).

## Known limits
No login, and the same seat on one flight is not blocked.
