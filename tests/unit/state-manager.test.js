const StateManager = require('../../src/state/state-manager');
const { pool } = require('../../src/db/init-db');

describe('StateManager Unit Tests', () => {
  let stateManager;
  let testVehicleId;

  beforeAll(async () => {
    stateManager = new StateManager();
    
    // Create test vehicle
    const result = await pool.query(`
      INSERT INTO vehicles (name, status, battery_level, idle_minutes) 
      VALUES ('TEST-VEHICLE-001', 'IN_SERVICE', 85, 0) 
      RETURNING id
    `);
    testVehicleId = result.rows[0].id;
  });

  afterAll(async () => {
    // Clean up test data
    await pool.query('DELETE FROM alerts WHERE vehicle_id = $1', [testVehicleId]);
    await pool.query('DELETE FROM vehicle_state_history WHERE vehicle_id = $1', [testVehicleId]);
    await pool.query('DELETE FROM vehicles WHERE id = $1', [testVehicleId]);
  });

  beforeEach(async () => {
    // Reset vehicle to known state before each test
    await pool.query(`
      UPDATE vehicles 
      SET status = 'IN_SERVICE', battery_level = 85, idle_minutes = 0 
      WHERE id = $1
    `, [testVehicleId]);
  });

  describe('State Transitions', () => {
    test('should transition vehicle state and log history', async () => {
      const result = await stateManager.transitionVehicleState(
        testVehicleId, 
        'CHARGING', 
        'Test transition'
      );

      expect(result.success).toBe(true);
      expect(result.oldState).toBe('IN_SERVICE');
      expect(result.newState).toBe('CHARGING');

      // Verify database update
      const vehicle = await pool.query('SELECT status FROM vehicles WHERE id = $1', [testVehicleId]);
      expect(vehicle.rows[0].status).toBe('CHARGING');

      // Verify history logging
      const history = await pool.query(
        'SELECT * FROM vehicle_state_history WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT 1',
        [testVehicleId]
      );
      
      expect(history.rows.length).toBe(1);
      expect(history.rows[0].from_state).toBe('IN_SERVICE');
      expect(history.rows[0].to_state).toBe('CHARGING');
      expect(history.rows[0].reason).toBe('Test transition');
    });

    test('should handle invalid vehicle ID', async () => {
      await expect(
        stateManager.transitionVehicleState(99999, 'CHARGING', 'Test')
      ).rejects.toThrow('Vehicle 99999 not found');
    });
  });

  describe('Business Rules', () => {
    test('should transition IN_SERVICE to LOW_POWER after idle threshold', async () => {
      // Set vehicle to exceed idle threshold
      await pool.query(`
        UPDATE vehicles 
        SET idle_minutes = $1 
        WHERE id = $2
      `, [stateManager.IDLE_THRESHOLD, testVehicleId]);

      const vehicle = await pool.query('SELECT * FROM vehicles WHERE id = $1', [testVehicleId]);
      await stateManager.applyBusinessRules(vehicle.rows[0]);

      const updated = await pool.query('SELECT status FROM vehicles WHERE id = $1', [testVehicleId]);
      expect(updated.rows[0].status).toBe('LOW_POWER');
    });

    test('should transition to MAINTENANCE when battery is low', async () => {
      // Set low battery level
      await pool.query(`
        UPDATE vehicles 
        SET battery_level = $1
        WHERE id = $2
      `, [stateManager.LOW_BATTERY_THRESHOLD - 1, testVehicleId]);

      const vehicle = await pool.query('SELECT * FROM vehicles WHERE id = $1', [testVehicleId]);
      await stateManager.applyBusinessRules(vehicle.rows[0]);

      const updated = await pool.query('SELECT status FROM vehicles WHERE id = $1', [testVehicleId]);
      expect(updated.rows[0].status).toBe('MAINTENANCE');
    });

    test('should transition CHARGING to IN_SERVICE when battery is full', async () => {
      // Set vehicle to charging with full battery
      await pool.query(`
        UPDATE vehicles 
        SET status = 'CHARGING', battery_level = $1
        WHERE id = $2
      `, [stateManager.FULL_BATTERY_THRESHOLD, testVehicleId]);

      const vehicle = await pool.query('SELECT * FROM vehicles WHERE id = $1', [testVehicleId]);
      await stateManager.applyBusinessRules(vehicle.rows[0]);

      const updated = await pool.query('SELECT status FROM vehicles WHERE id = $1', [testVehicleId]);
      expect(updated.rows[0].status).toBe('IN_SERVICE');
    });

    test('should not transition if conditions are not met', async () => {
      // Vehicle with normal battery and low idle time should stay IN_SERVICE
      await pool.query(`
        UPDATE vehicles 
        SET status = 'IN_SERVICE', battery_level = 75, idle_minutes = 10
        WHERE id = $1
      `, [testVehicleId]);

      const vehicle = await pool.query('SELECT * FROM vehicles WHERE id = $1', [testVehicleId]);
      await stateManager.applyBusinessRules(vehicle.rows[0]);

      const updated = await pool.query('SELECT status FROM vehicles WHERE id = $1', [testVehicleId]);
      expect(updated.rows[0].status).toBe('IN_SERVICE');
    });
  });

  describe('Alert Generation', () => {
    test('should generate maintenance alert when transitioning to MAINTENANCE', async () => {
      await stateManager.transitionVehicleState(
        testVehicleId, 
        'MAINTENANCE', 
        'Low battery: 10%'
      );

      const alerts = await pool.query(
        'SELECT * FROM alerts WHERE vehicle_id = $1 AND type = $2',
        [testVehicleId, 'MAINTENANCE_REQUIRED']
      );

      expect(alerts.rows.length).toBeGreaterThan(0);
      expect(alerts.rows[0].description).toContain('Low battery: 10%');
    });

    test('should generate low battery alert for LOW_POWER with battery reason', async () => {
      await stateManager.transitionVehicleState(
        testVehicleId, 
        'LOW_POWER', 
        'Low battery detected: 18%'
      );

      const alerts = await pool.query(
        'SELECT * FROM alerts WHERE vehicle_id = $1 AND type = $2',
        [testVehicleId, 'LOW_BATTERY']
      );

      expect(alerts.rows.length).toBeGreaterThan(0);
    });
  });

  describe('Battery and Idle Time Updates', () => {
    test('should increment idle time for IN_SERVICE vehicles', async () => {
      const initialResult = await pool.query(
        'SELECT idle_minutes FROM vehicles WHERE id = $1', 
        [testVehicleId]
      );
      const initialIdleTime = initialResult.rows[0].idle_minutes;

      await stateManager.updateIdleTime();

      const updatedResult = await pool.query(
        'SELECT idle_minutes FROM vehicles WHERE id = $1', 
        [testVehicleId]
      );
      const updatedIdleTime = updatedResult.rows[0].idle_minutes;

      expect(updatedIdleTime).toBe(initialIdleTime + 1);
    });

    test('should simulate battery drain and charging', async () => {
      // Test battery drain for IN_SERVICE
      const initialBattery = 85;
      await stateManager.simulateBatteryDrain();

      let result = await pool.query(
        'SELECT battery_level FROM vehicles WHERE id = $1', 
        [testVehicleId]
      );
      
      expect(result.rows[0].battery_level).toBe(initialBattery - 2); // IN_SERVICE drains 2%

      // Test charging
      await pool.query(`
        UPDATE vehicles SET status = 'CHARGING', battery_level = 80 WHERE id = $1
      `, [testVehicleId]);

      await stateManager.simulateBatteryDrain();

      result = await pool.query(
        'SELECT battery_level FROM vehicles WHERE id = $1', 
        [testVehicleId]
      );
      
      expect(result.rows[0].battery_level).toBe(85); // CHARGING adds 5%
    });
  });
});