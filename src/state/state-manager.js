const { pool } = require('../db/init-db');

class StateManager {
  constructor() {
    this.IDLE_THRESHOLD = parseInt(process.env.IDLE_THRESHOLD_MINUTES) || 30;
    this.LOW_BATTERY_THRESHOLD = parseInt(process.env.LOW_BATTERY_THRESHOLD) || 15;
    this.FULL_BATTERY_THRESHOLD = parseInt(process.env.FULL_BATTERY_THRESHOLD) || 90;
  }

  async transitionVehicleState(vehicleId, newState, reason) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      
      // Get current vehicle state
      const currentResult = await client.query('SELECT * FROM vehicles WHERE id = $1', [vehicleId]);
      if (currentResult.rows.length === 0) {
        throw new Error(`Vehicle ${vehicleId} not found`);
      }
      
      const vehicle = currentResult.rows[0];
      const oldState = vehicle.status;
      
      // Update vehicle state
      await client.query(
        'UPDATE vehicles SET status = $1, last_update_at = CURRENT_TIMESTAMP WHERE id = $2',
        [newState, vehicleId]
      );
      
      // Log state transition
      await client.query(
        'INSERT INTO vehicle_state_history (vehicle_id, from_state, to_state, reason) VALUES ($1, $2, $3, $4)',
        [vehicleId, oldState, newState, reason]
      );
      
      await client.query('COMMIT');
      
      console.log(`Vehicle ${vehicle.name} transitioned: ${oldState} → ${newState} (${reason})`);
      
      // Generate alert if needed
      await this.checkAndGenerateAlert(vehicleId, newState, reason);
      
      return { success: true, oldState, newState };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async processStateTransitions() {
    try {
      const vehicles = await pool.query('SELECT * FROM vehicles');
      
      for (const vehicle of vehicles.rows) {
        await this.applyBusinessRules(vehicle);
      }
    } catch (error) {
      console.error('Error processing state transitions:', error);
    }
  }

  async applyBusinessRules(vehicle) {
    const { id, status, idle_minutes, battery_level, name } = vehicle;
    
    // Rule 1: Idle time → LOW_POWER
    if (status === 'IN_SERVICE' && idle_minutes >= this.IDLE_THRESHOLD) {
      await this.transitionVehicleState(id, 'LOW_POWER', `Idle for ${idle_minutes} minutes`);
      return;
    }
    
    // Rule 2: Low battery → MAINTENANCE  
    if (battery_level <= this.LOW_BATTERY_THRESHOLD && status !== 'MAINTENANCE') {
      await this.transitionVehicleState(id, 'MAINTENANCE', `Low battery: ${battery_level}%`);
      return;
    }
    
    // Rule 3: Full battery → IN_SERVICE
    if (status === 'CHARGING' && battery_level >= this.FULL_BATTERY_THRESHOLD) {
      await this.transitionVehicleState(id, 'IN_SERVICE', `Battery charged to ${battery_level}%`);
      return;
    }
  }

  async checkAndGenerateAlert(vehicleId, newState, reason) {
    let alertType = null;
    let description = null;
    
    if (newState === 'MAINTENANCE') {
      alertType = 'MAINTENANCE_REQUIRED';
      description = `Vehicle requires maintenance: ${reason}`;
    } else if (newState === 'LOW_POWER' && reason.includes('battery')) {
      alertType = 'LOW_BATTERY';
      description = `Low battery alert: ${reason}`;
    }
    
    if (alertType) {
      await pool.query(
        'INSERT INTO alerts (vehicle_id, type, description) VALUES ($1, $2, $3)',
        [vehicleId, alertType, description]
      );
      console.log(`Alert generated: ${alertType} for vehicle ${vehicleId}`);
    }
  }

  async updateIdleTime() {
    // Increment idle time for IN_SERVICE vehicles
    await pool.query(`
      UPDATE vehicles 
      SET idle_minutes = idle_minutes + 1 
      WHERE status = 'IN_SERVICE'
    `);
  }

  async simulateBatteryDrain() {
    // Simulate battery drain for active vehicles
    await pool.query(`
      UPDATE vehicles 
      SET battery_level = GREATEST(battery_level - CASE 
        WHEN status = 'IN_SERVICE' THEN 2
        WHEN status = 'LOW_POWER' THEN 1  
        ELSE 0
      END, 0)
      WHERE status IN ('IN_SERVICE', 'LOW_POWER')
    `);
    
    // Simulate battery charging
    await pool.query(`
      UPDATE vehicles 
      SET battery_level = LEAST(battery_level + 5, 100)
      WHERE status = 'CHARGING'
    `);
  }
}

module.exports = StateManager;