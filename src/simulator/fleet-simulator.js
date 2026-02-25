const StateManager = require('../state/state-manager');
require('dotenv').config();

class FleetSimulator {
  constructor() {
    this.stateManager = new StateManager();
    this.interval = parseInt(process.env.SIMULATION_INTERVAL_MS) || 5000;
    this.isRunning = false;
  }

  async start() {
    if (this.isRunning) {
      console.log('Simulator is already running');
      return;
    }
    
    this.isRunning = true;
    console.log(`Fleet Simulator started (interval: ${this.interval}ms)`);
    
    this.simulationTimer = setInterval(async () => {
      try {
        await this.simulationCycle();
      } catch (error) {
        console.error('Simulation cycle error:', error);
      }
    }, this.interval);
  }

  async stop() {
    if (this.simulationTimer) {
      clearInterval(this.simulationTimer);
      this.isRunning = false;
      console.log('Fleet Simulator stopped');
    }
  }

  async simulationCycle() {
    console.log('--- Simulation Cycle ---');
    
    // Update idle time
    await this.stateManager.updateIdleTime();
    
    // Simulate battery changes
    await this.stateManager.simulateBatteryDrain();
    
    // Apply business rules and state transitions
    await this.stateManager.processStateTransitions();
    
    // Occasionally simulate external events
    if (Math.random() < 0.1) { // 10% chance
      await this.simulateExternalEvent();
    }
  }

  async simulateExternalEvent() {
    const events = [
      'demand_spike',
      'maintenance_complete', 
      'manual_charging'
    ];
    
    const event = events[Math.floor(Math.random() * events.length)];
    
    switch (event) {
      case 'demand_spike':
        await this.handleDemandSpike();
        break;
      case 'maintenance_complete':
        await this.handleMaintenanceComplete();
        break;
      case 'manual_charging':
        await this.handleManualCharging();
        break;
    }
  }

  async handleDemandSpike() {
    const { pool } = require('../db/init-db');
    
    // Bring some LOW_POWER vehicles back to service
    const lowPowerVehicles = await pool.query(
      "SELECT id FROM vehicles WHERE status = 'LOW_POWER' LIMIT 2"
    );
    
    for (const vehicle of lowPowerVehicles.rows) {
      await this.stateManager.transitionVehicleState(
        vehicle.id, 
        'IN_SERVICE', 
        'Demand spike - returning to service'
      );
    }
    
    if (lowPowerVehicles.rows.length > 0) {
      console.log(`Demand spike: ${lowPowerVehicles.rows.length} vehicles returned to service`);
    }
  }

  async handleMaintenanceComplete() {
    const { pool } = require('../db/init-db');
    
    // Complete maintenance for one vehicle
    const maintenanceVehicles = await pool.query(
      "SELECT id FROM vehicles WHERE status = 'MAINTENANCE' LIMIT 1"
    );
    
    if (maintenanceVehicles.rows.length > 0) {
      const vehicleId = maintenanceVehicles.rows[0].id;
      
      // Reset battery and transition to charging
      await pool.query(
        'UPDATE vehicles SET battery_level = 85 WHERE id = $1', 
        [vehicleId]
      );
      
      await this.stateManager.transitionVehicleState(
        vehicleId,
        'CHARGING',
        'Maintenance completed - starting charge cycle'
      );
      
      console.log(`Maintenance completed for vehicle ${vehicleId}`);
    }
  }

  async handleManualCharging() {
    const { pool } = require('../db/init-db');
    
    // Manually send a vehicle to charging
    const inServiceVehicles = await pool.query(
      "SELECT id FROM vehicles WHERE status = 'IN_SERVICE' AND battery_level < 60 LIMIT 1"
    );
    
    if (inServiceVehicles.rows.length > 0) {
      await this.stateManager.transitionVehicleState(
        inServiceVehicles.rows[0].id,
        'CHARGING', 
        'Manual charging initiated'
      );
      
      console.log('Manual charging initiated');
    }
  }
}

// Allow running simulator standalone
if (require.main === module) {
  const simulator = new FleetSimulator();
  
  simulator.start();
  
  // Graceful shutdown
  process.on('SIGINT', async () => {
    console.log('\nShutting down simulator...');
    await simulator.stop();
    process.exit(0);
  });
}

module.exports = FleetSimulator;