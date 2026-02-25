# Depot Fleet Power & Health Automation System

## Quick Start

### Prerequisites
- Node.js (v14 or higher)
- PostgreSQL database
- Git

### Installation & Setup

```bash
# 1. Install dependencies
npm install

# 2. Set up environment variables
cp .env.example .env
# Edit .env with your database configuration

# 3. Initialize database 
npm run init-db

# 4. Start the system
npm start
```

### Access Points
- **Dashboard:** http://localhost:3000
- **API:** http://localhost:3000/api
- **Health Check:** http://localhost:3000/health

### Development Commands
```bash
npm run dev          # Start with file watching
npm run simulate     # Run simulator standalone  
npm test            # Run all tests
npm run test:unit   # Run unit tests only
npm run test:integration # Run integration tests only
```

## System Requirements

1. System shall manage a fleet of vehicles, each with states: IN_SERVICE, CHARGING, LOW_POWER, MAINTENANCE.
2. System shall transition a vehicle to LOW_POWER after 30 minutes of idle time.
3. System shall transition vehicles from CHARGING to IN_SERVICE when battery level reaches 90%.
4. System shall transition vehicles to MAINTENANCE state when battery level drops below 15%.
5. System shall store all state transitions in a SQL database with timestamps and reasons.
6. System shall provide an API endpoint to query current fleet state and recent events.
7. System shall generate alerts when critical events occur (low battery, maintenance needed).
8. System shall compute basic KPIs (vehicles per state, average time in LOW_POWER, number of alerts per day).
9. System shall simulate fleet operations with configurable parameters for testing and validation.
10. System shall provide a dashboard interface to monitor real-time fleet status and historical data.
11. System shall log all system events for debugging and audit purposes.
12. System shall enable manual override of automatic state transitions when necessary.

## System Architecture

### Components

```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Fleet         │    │   State          │    │   SQL           │
│   Simulator     │───▶│   Manager        │───▶│   Database      │
│                 │    │                  │    │                 │
└─────────────────┘    └──────────────────┘    └─────────────────┘
         │                       │                       │
         │                       └───────────────────────┼─────────┐
         │                                               │         │
         ▼                                               ▼         ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   External      │    │   REST API       │    │   Alert         │
│   Triggers      │───▶│   Server         │───▶│   System        │
│                 │    │                  │    │                 │
└─────────────────┘    └──────────────────┘    └─────────────────┘
                                │
                                ▼
                       ┌──────────────────┐
                       │   Dashboard      │
                       │   Interface      │
                       └──────────────────┘
```

### Component Details

**Fleet Simulator**
- Periodically updates vehicle states based on time and rules
- Simulates real-world scenarios (idle time, battery drain, charging cycles)
- Applies business rules: idle → LOW_POWER, low battery → MAINTENANCE

**State Manager** 
- Central component for state transition logic
- Validates state changes and applies business rules
- Logs all transitions with timestamps and reasons

**SQL Database**
- Stores vehicle information, state history, and alerts
- Provides persistent storage for all system data
- Enables historical analysis and reporting

**REST API Server**
- Exposes endpoints for fleet status, history, and metrics
- Handles external triggers and manual overrides
- Provides data access for dashboard and external systems

**Alert System**
- Monitors for critical conditions
- Generates notifications for maintenance, low battery, etc.
- Maintains alert history for analysis

**Dashboard Interface**
- Real-time fleet status visualization
- Historical data charts and KPI metrics
- Manual control interface for overrides

### Inputs/Outputs

**Inputs:**
- Time progression (automatic)
- Business rules and thresholds
- External triggers (demand spikes, manual commands)
- Vehicle sensor data (simulated)

**Outputs:**
- Updated vehicle states
- Generated alerts and notifications  
- Historical state transition logs
- KPI metrics and reports

## Technology Stack

- **Backend:** Node.js + Express
- **Database:** PostgreSQL
- **Frontend:** HTML/CSS/JavaScript with Chart.js
- **Testing:** Jest for unit/integration tests

## Verification & Test Strategy

### Test Coverage Mapping

**Requirements → Test Coverage:**

1. **R1-R4 (State Management)** → Unit tests for state transition logic
2. **R5 (Database Logging)** → Integration tests verify DB row creation
3. **R6 (API Endpoints)** → API endpoint tests for all routes
4. **R7 (Alerts)** → Alert generation tests for critical events
5. **R8 (KPIs)** → Metrics calculation validation tests
6. **R9 (Simulation)** → End-to-end simulation verification
7. **R10 (Dashboard)** → UI functional tests for dashboard features
8. **R11 (Logging)** → System event logging verification
9. **R12 (Manual Override)** → Manual state transition tests

### Test Implementation

**Unit Tests:**
- State transition logic (idle → LOW_POWER after N minutes)
- Battery level rules (low battery → MAINTENANCE) 
- Business rule validation and edge cases
- Alert generation conditions

**Integration Tests:**
- Complete vehicle lifecycle simulation
- Database transaction integrity
- API endpoint functionality with real data
- State transition logging verification

**End-to-End Verification:**
- Run complete simulation cycle and assert expected final states
- Verify dashboard reflects accurate real-time data
- Test manual override functionality through UI
- Validate alert notifications and KPI calculations

### Running Tests

```bash
npm test                    # Run all tests
npm run test:unit          # Unit tests only  
npm run test:integration   # Integration tests only
npm run simulate           # Run simulation for manual verification
```

## Time Estimate: 10-15 hours total
- Phase 1 (Requirements): 1-2 hours ✓
- Phase 2 (Architecture): 1-2 hours ✓  
- Phase 3 (Backend + DB): 4-5 hours ✓
- Phase 4 (Dashboard): 3-4 hours ✓
- Phase 5 (Testing): 2-3 hours ✓