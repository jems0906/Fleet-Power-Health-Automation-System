const FleetSimulator = require('../../src/simulator/fleet-simulator');
const StateManager = require('../../src/state/state-manager');
const { pool } = require('../../src/db/init-db');

describe('Fleet Simulator Integration Tests', () => {
  let simulator;
  let stateManager;
  let testVehicleIds = [];

  beforeAll(async () => {
    simulator = new FleetSimulator();
    stateManager = new StateManager();
    
    // Create test vehicles for simulation
    const vehicles = [
      { name: 'SIM-TEST-001', status: 'IN_SERVICE', battery: 85, idle: 0 },
      { name: 'SIM-TEST-002', status: 'CHARGING', battery: 45, idle: 0 },
      { name: 'SIM-TEST-003', status: 'IN_SERVICE', battery: 18, idle: 0 },
      { name: 'SIM-TEST-004', status: 'LOW_POWER', battery: 75, idle: 30 }
    ];
    
    for (const vehicle of vehicles) {
      const result = await pool.query(`
        INSERT INTO vehicles (name, status, battery_level, idle_minutes) 
        VALUES ($1, $2, $3, $4) 
        RETURNING id
      `, [vehicle.name, vehicle.status, vehicle.battery, vehicle.idle]);
      testVehicleIds.push(result.rows[0].id);
    }
  });

  afterAll(async () => {
    // Clean up test data
    for (const id of testVehicleIds) {
      await pool.query('DELETE FROM alerts WHERE vehicle_id = $1', [id]);
      await pool.query('DELETE FROM vehicle_state_history WHERE vehicle_id = $1', [id]);
      await pool.query('DELETE FROM vehicles WHERE id = $1', [id]);
    }
  });

  describe('Simulation Cycle', () => {
    test('should run simulation cycle without errors', async () => {
      // Run a single simulation cycle
      await expect(simulator.simulationCycle()).resolves.not.toThrow();
    });

    test('should update idle times for IN_SERVICE vehicles', async () => {
      const beforeIdle = await pool.query(`
        SELECT id, idle_minutes 
        FROM vehicles 
        WHERE id = ANY($1) AND status = 'IN_SERVICE'
      `, [testVehicleIds]);
      
      await stateManager.updateIdleTime();
      
      const afterIdle = await pool.query(`
        SELECT id, idle_minutes 
        FROM vehicles 
        WHERE id = ANY($1) AND status = 'IN_SERVICE'
      `, [testVehicleIds]);
      
      // Verify idle time increased by 1 for each IN_SERVICE vehicle
      for (let i = 0; i < beforeIdle.rows.length; i++) {
        const before = beforeIdle.rows[i].idle_minutes;
        const after = afterIdle.rows.find(v => v.id === beforeIdle.rows[i].id).idle_minutes;
        expect(after).toBe(before + 1);
      }
    });

    test('should apply business rules during simulation', async () => {
      // Set a vehicle to trigger LOW_POWER transition
      await pool.query(`
        UPDATE vehicles 
        SET status = 'IN_SERVICE', idle_minutes = $1 
        WHERE id = $2
      `, [stateManager.IDLE_THRESHOLD + 1, testVehicleIds[0]]);
      
      await stateManager.processStateTransitions();
      
      const result = await pool.query(
        'SELECT status FROM vehicles WHERE id = $1',
        [testVehicleIds[0]]
      );
      
      expect(result.rows[0].status).toBe('LOW_POWER');
    });

    test('should generate alerts for critical conditions', async () => {
      // Force a vehicle into maintenance due to low battery
      await pool.query(`
        UPDATE vehicles 
        SET battery_level = $1 
        WHERE id = $2
      `, [stateManager.LOW_BATTERY_THRESHOLD - 5, testVehicleIds[2]]);
      
      await stateManager.processStateTransitions();
      
      // Check if maintenance alert was generated
      const alerts = await pool.query(`
        SELECT * FROM alerts 
        WHERE vehicle_id = $1 AND type = 'MAINTENANCE_REQUIRED'
        ORDER BY created_at DESC 
        LIMIT 1
      `, [testVehicleIds[2]]);
      
      expect(alerts.rows.length).toBe(1);
      expect(alerts.rows[0].description).toContain('battery');
    });
  });

  describe('External Events Simulation', () => {
    test('should handle demand spike event', async () => {
      // Set some vehicles to LOW_POWER
      await pool.query(`
        UPDATE vehicles 
        SET status = 'LOW_POWER' 
        WHERE id = ANY($1)
      `, [testVehicleIds.slice(0, 2)]);
      
      await simulator.handleDemandSpike();
      
      // Check if some vehicles returned to service
      const result = await pool.query(`
        SELECT COUNT(*) as count 
        FROM vehicles 
        WHERE id = ANY($1) AND status = 'IN_SERVICE'
      `, [testVehicleIds.slice(0, 2)]);
      
      expect(parseInt(result.rows[0].count)).toBeGreaterThan(0);
    });

    test('should handle maintenance completion', async () => {
      // Set a vehicle to MAINTENANCE
      await pool.query(`
        UPDATE vehicles 
        SET status = 'MAINTENANCE', battery_level = 10 
        WHERE id = $1
      `, [testVehicleIds[1]]);
      
      await simulator.handleMaintenanceComplete();
      
      // Check if vehicle moved to CHARGING with restored battery
      const result = await pool.query(`
        SELECT status, battery_level 
        FROM vehicles 
        WHERE id = $1
      `, [testVehicleIds[1]]);
      
      expect(result.rows[0].status).toBe('CHARGING');
      expect(result.rows[0].battery_level).toBeGreaterThan(50);
    });
  });

  describe('Battery Simulation', () => {
    test('should drain battery for active vehicles', async () => {
      // Set test vehicle to IN_SERVICE with known battery level
      const initialBattery = 80;
      await pool.query(`
        UPDATE vehicles 
        SET status = 'IN_SERVICE', battery_level = $1 
        WHERE id = $2
      `, [initialBattery, testVehicleIds[0]]);
      
      await stateManager.simulateBatteryDrain();
      
      const result = await pool.query(
        'SELECT battery_level FROM vehicles WHERE id = $1',
        [testVehicleIds[0]]
      );
      
      expect(result.rows[0].battery_level).toBeLessThan(initialBattery);
    });

    test('should charge battery for CHARGING vehicles', async () => {
      // Set test vehicle to CHARGING with low battery
      const initialBattery = 50;
      await pool.query(`
        UPDATE vehicles 
        SET status = 'CHARGING', battery_level = $1 
        WHERE id = $2
      `, [initialBattery, testVehicleIds[1]]);
      
      await stateManager.simulateBatteryDrain();
      
      const result = await pool.query(
        'SELECT battery_level FROM vehicles WHERE id = $1',
        [testVehicleIds[1]]
      );
      
      expect(result.rows[0].battery_level).toBeGreaterThan(initialBattery);
    });
  });

  describe('Complete Simulation Workflow', () => {
    test('should run multiple simulation cycles successfully', async () => {
      const cycles = 3;
      
      for (let i = 0; i < cycles; i++) {
        await expect(simulator.simulationCycle()).resolves.not.toThrow();
      }
      
      // Verify that history entries were created
      const historyCount = await pool.query(`
        SELECT COUNT(*) as count 
        FROM vehicle_state_history 
        WHERE vehicle_id = ANY($1)
      `, [testVehicleIds]);
      
      // Should have some history entries from the simulation
      expect(parseInt(historyCount.rows[0].count)).toBeGreaterThan(0);
    });
  });
});