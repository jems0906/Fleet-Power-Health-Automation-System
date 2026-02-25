// Test setup file
require('dotenv').config({ path: '.env.test' });

// Mock console.log in tests to reduce noise
const originalLog = console.log;
console.log = (...args) => {
  if (process.env.NODE_ENV !== 'test' || process.env.VERBOSE_LOGS) {
    originalLog(...args);
  }
};

// Set test environment variables
process.env.NODE_ENV = 'test';
process.env.DB_NAME = 'fleet_system_test';
process.env.SIMULATION_INTERVAL_MS = '1000';
process.env.IDLE_THRESHOLD_MINUTES = '5'; // Shorter for testing