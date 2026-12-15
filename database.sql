/* Airline Management System - Microsoft SQL Server
   Run the whole file ONCE in SSMS (press F5).
   To start again: run  USE master; DROP DATABASE AirlineFullDB;  (this deletes all its data) */

CREATE DATABASE AirlineFullDB;
GO
USE AirlineFullDB;
GO

/* ========== 1. TABLES ========== */
CREATE TABLE Airline (
    AirlineID   INT IDENTITY(1,1) PRIMARY KEY,
    AirlineName VARCHAR(100) NOT NULL UNIQUE,
    Country     VARCHAR(60)  NOT NULL
);

CREATE TABLE Airport (
    AirportID   INT IDENTITY(1,1) PRIMARY KEY,
    AirportName VARCHAR(100) NOT NULL UNIQUE,
    City        VARCHAR(60)  NOT NULL,
    Country     VARCHAR(60)  NOT NULL
);

CREATE TABLE Aircraft (
    AircraftID INT IDENTITY(1,1) PRIMARY KEY,
    AirlineID  INT NOT NULL REFERENCES Airline(AirlineID),
    Model      VARCHAR(60) NOT NULL,
    Capacity   INT NOT NULL CHECK (Capacity > 0)
);

/* The airline of a flight comes from its aircraft (keeps 3NF) */
CREATE TABLE Flight (
    FlightID           INT IDENTITY(1,1) PRIMARY KEY,
    AircraftID         INT NOT NULL REFERENCES Aircraft(AircraftID),
    DepartureAirportID INT NOT NULL REFERENCES Airport(AirportID),
    ArrivalAirportID   INT NOT NULL REFERENCES Airport(AirportID),
    DepartureTime      DATETIME2(0) NOT NULL,
    ArrivalTime        DATETIME2(0) NOT NULL,
    FlightStatus       VARCHAR(20) NOT NULL DEFAULT 'Scheduled'
        CHECK (FlightStatus IN ('Scheduled','Delayed','Departed','Arrived','Cancelled')),
    CHECK (DepartureAirportID <> ArrivalAirportID),
    CHECK (ArrivalTime > DepartureTime)
);

/* GENERALIZATION: Person is the superclass of Passenger and Employee */
CREATE TABLE Person (
    PersonID INT IDENTITY(1,1) PRIMARY KEY,
    FullName VARCHAR(100) NOT NULL,
    Email    VARCHAR(100) NOT NULL UNIQUE,
    Phone    VARCHAR(20)  NOT NULL
);

CREATE TABLE Passenger (
    PassengerID INT PRIMARY KEY REFERENCES Person(PersonID),
    PassportNo  VARCHAR(20) NOT NULL UNIQUE
);

CREATE TABLE Employee (
    EmployeeID INT PRIMARY KEY REFERENCES Person(PersonID),
    AirlineID  INT NOT NULL REFERENCES Airline(AirlineID),
    JobTitle   VARCHAR(40) NOT NULL,
    Salary     DECIMAL(10,2) NOT NULL CHECK (Salary > 0)
);
GO

CREATE VIEW PassengerView AS
SELECT s.PassengerID, p.FullName, p.Email, p.Phone, s.PassportNo
FROM Passenger s JOIN Person p ON p.PersonID = s.PassengerID;
GO

CREATE VIEW EmployeeView AS
SELECT e.EmployeeID, p.FullName, p.Email, p.Phone, e.AirlineID, e.JobTitle, e.Salary
FROM Employee e JOIN Person p ON p.PersonID = e.EmployeeID;
GO

CREATE TABLE Booking (
    BookingID     INT IDENTITY(1,1) PRIMARY KEY,
    PassengerID   INT NOT NULL REFERENCES Passenger(PassengerID),
    FlightID      INT NOT NULL REFERENCES Flight(FlightID),
    BookingDate   DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE),
    BookingStatus VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (BookingStatus IN ('Pending','Confirmed','Cancelled'))
);

/* UNIQUE BookingID = at most one ticket and one payment per booking */
CREATE TABLE Ticket (
    TicketID   INT IDENTITY(1,1) PRIMARY KEY,
    BookingID  INT NOT NULL UNIQUE REFERENCES Booking(BookingID),
    SeatNumber VARCHAR(5) NOT NULL,
    IssueDate  DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE)
);

CREATE TABLE Payment (
    PaymentID     INT IDENTITY(1,1) PRIMARY KEY,
    BookingID     INT NOT NULL UNIQUE REFERENCES Booking(BookingID),
    Amount        DECIMAL(10,2) NOT NULL CHECK (Amount > 0),
    PaymentMethod VARCHAR(20) NOT NULL CHECK (PaymentMethod IN ('Cash','Card','Bank Transfer')),
    PaymentStatus VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (PaymentStatus IN ('Pending','Paid','Refunded'))
);
GO

/* ========== 2. SAMPLE DATA (made up) ========== */
INSERT INTO Airline (AirlineName, Country) VALUES
('Pakistan International Airlines','Pakistan'),
('Airblue','Pakistan'),
('Emirates','United Arab Emirates');

INSERT INTO Airport (AirportName, City, Country) VALUES
('Islamabad International Airport','Islamabad','Pakistan'),
('Jinnah International Airport','Karachi','Pakistan'),
('Allama Iqbal International Airport','Lahore','Pakistan'),
('Dubai International Airport','Dubai','United Arab Emirates');

INSERT INTO Aircraft (AirlineID, Model, Capacity) VALUES
(1,'Airbus A320',180),
(2,'Airbus A321',220),
(3,'Boeing 777',350);

INSERT INTO Flight (AircraftID, DepartureAirportID, ArrivalAirportID, DepartureTime, ArrivalTime, FlightStatus) VALUES
(1,1,2,'2027-01-05T08:00:00','2027-01-05T10:00:00','Scheduled'),
(2,2,3,'2027-01-06T12:00:00','2027-01-06T13:45:00','Scheduled'),
(3,4,1,'2027-01-07T03:00:00','2027-01-07T07:00:00','Delayed'),
(1,3,1,'2027-01-08T18:00:00','2027-01-08T19:00:00','Scheduled');

INSERT INTO Person (FullName, Email, Phone) VALUES
('Ali Khan','ali@example.com','0300-0000001'),
('Sara Ahmed','sara@example.com','0300-0000002'),
('Usman Tariq','usman@example.com','0300-0000003'),
('Ayesha Noor','ayesha@example.com','0300-0000004'),
('Bilal Raza','bilal@example.com','0300-0000005'),
('Hina Malik','hina@example.com','0300-0000006');

INSERT INTO Passenger (PassengerID, PassportNo) VALUES
(1,'PK0000001'),(2,'PK0000002'),(3,'PK0000003'),(4,'PK0000004');

INSERT INTO Employee (EmployeeID, AirlineID, JobTitle, Salary) VALUES
(5,1,'Pilot',450000),(6,2,'Cabin Crew',120000);

INSERT INTO Booking (PassengerID, FlightID, BookingDate, BookingStatus) VALUES
(1,1,'2026-12-01','Confirmed'),
(2,1,'2026-12-02','Confirmed'),
(3,2,'2026-12-03','Pending'),
(4,3,'2026-12-04','Confirmed'),
(1,4,'2026-12-05','Cancelled');

INSERT INTO Ticket (BookingID, SeatNumber, IssueDate) VALUES
(1,'12A','2026-12-01'),
(2,'12B','2026-12-02'),
(4,'3C','2026-12-04');

INSERT INTO Payment (BookingID, Amount, PaymentMethod, PaymentStatus) VALUES
(1,18500,'Card','Paid'),
(2,18500,'Cash','Paid'),
(3,14000,'Bank Transfer','Pending'),
(4,65000,'Card','Paid');
GO

/* ========== 3. QUERIES (select one and press F5) ========== */

-- View a table
SELECT * FROM PassengerView;

-- JOIN: flight schedule
SELECT f.FlightID, al.AirlineName, d.City AS FromCity, a.City AS ToCity,
       f.DepartureTime, f.FlightStatus
FROM Flight f
JOIN Aircraft ac ON f.AircraftID = ac.AircraftID
JOIN Airline al  ON ac.AirlineID = al.AirlineID
JOIN Airport d   ON f.DepartureAirportID = d.AirportID
JOIN Airport a   ON f.ArrivalAirportID = a.AirportID
ORDER BY f.DepartureTime;

-- JOIN: booking details (LEFT JOIN keeps bookings without ticket or payment)
SELECT b.BookingID, p.FullName, b.FlightID, t.SeatNumber, pay.Amount, pay.PaymentStatus
FROM Booking b
JOIN PassengerView p ON b.PassengerID = p.PassengerID
LEFT JOIN Ticket t    ON b.BookingID = t.BookingID
LEFT JOIN Payment pay ON b.BookingID = pay.BookingID;

-- COUNT: bookings on each flight (not counting cancelled)
SELECT FlightID, COUNT(*) AS TotalBookings
FROM Booking
WHERE BookingStatus <> 'Cancelled'
GROUP BY FlightID;

-- SUM: total money received
SELECT SUM(Amount) AS TotalRevenue FROM Payment WHERE PaymentStatus = 'Paid';

-- Subquery: passengers who paid more than the average payment
SELECT FullName FROM PassengerView
WHERE PassengerID IN (
    SELECT b.PassengerID FROM Booking b
    JOIN Payment p ON b.BookingID = p.BookingID
    WHERE p.Amount > (SELECT AVG(Amount) FROM Payment)
);

-- UPDATE
UPDATE Flight SET FlightStatus = 'Delayed' WHERE FlightID = 2;

-- DELETE (booking 5 is cancelled and has no ticket or payment)
DELETE FROM Booking WHERE BookingID = 5 AND BookingStatus = 'Cancelled';
