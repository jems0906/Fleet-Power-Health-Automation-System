const request = require('supertest');
const express = require('express');
const routes = require('../../src/api/routes');
const { pool, initDatabase } = require('../../src/db/init-db');

const app = express();
app.use(express.json());
app.use('/api', routes);

describe('API Integration Tests', () => {
  let testVehicleId;

  beforeAll(async () => {
    await initDatabase();
    
    // Create test vehicle for integration tests
    const result = await pool.query(`
      INSERT INTO vehicles (name, status, battery_level, idle_minutes) 
      VALUES ('INTEGRATION-TEST-001', 'IN_SERVICE', 75, 15) 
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

  describe('GET /api/vehicles', () => {
    test('should return list of all vehicles', async () => {
      const response = await request(app)
        .get('/api/vehicles')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.count).toBeGreaterThan(0);
      
      // Verify structure of vehicle data
      const vehicle = response.body.data[0];
      expect(vehicle).toHaveProperty('id');
      expect(vehicle).toHaveProperty('name');
      expect(vehicle).toHaveProperty('status');
      expect(vehicle).toHaveProperty('battery_level');
      expect(vehicle).toHaveProperty('idle_minutes');
    });
  });

  describe('GET /api/vehicles/:id', () => {
    test('should return specific vehicle details', async () => {
      const response = await request(app)
        .get(`/api/vehicles/${testVehicleId}`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(testVehicleId);
      expect(response.body.data.name).toBe('INTEGRATION-TEST-001');
    });

    test('should return 404 for non-existent vehicle', async () => {
      const response = await request(app)
        .get('/api/vehicles/99999')
        .expect(404);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toBe('Vehicle not found');
    });
  });

  describe('GET /api/vehicles/:id/history', () => {
    test('should return vehicle state history', async () => {
      // First create some history by making a state transition
      await request(app)
        .post(`/api/vehicles/${testVehicleId}/transition`)
        .send({
          new_state: 'CHARGING',
          reason: 'Test history creation'
        })
        .expect(200);

      const response = await request(app)
        .get(`/api/vehicles/${testVehicleId}/history`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      
      if (response.body.data.length > 0) {
        const historyEntry = response.body.data[0];
        expect(historyEntry).toHaveProperty('vehicle_id');
        expect(historyEntry).toHaveProperty('from_state');
        expect(historyEntry).toHaveProperty('to_state');
        expect(historyEntry).toHaveProperty('reason');
        expect(historyEntry).toHaveProperty('created_at');
      }
    });

    test('should respect limit parameter', async () => {
      const response = await request(app)
        .get(`/api/vehicles/${testVehicleId}/history?limit=2`)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.length).toBeLessThanOrEqual(2);
    });
  });

  describe('GET /api/metrics', () => {
    test('should return comprehensive metrics', async () => {
      const response = await request(app)
        .get('/api/metrics')
        .expect(200);

      expect(response.body.success).toBe(true);
      
      const metrics = response.body.data;
      expect(metrics).toHaveProperty('fleet_status');
      expect(metrics).toHaveProperty('low_power_avg_minutes');
      expect(metrics).toHaveProperty('alerts_24h');
      expect(metrics).toHaveProperty('transitions_24h');
      expect(metrics).toHaveProperty('battery_stats');
      
      // Verify fleet status structure
      expect(typeof metrics.fleet_status).toBe('object');
      
      // Verify battery stats structure
      expect(metrics.battery_stats).toHaveProperty('average_level');
      expect(metrics.battery_stats).toHaveProperty('min_level');
      expect(metrics.battery_stats).toHaveProperty('max_level');
      expect(metrics.battery_stats).toHaveProperty('low_battery_vehicles');
      
      // Verify alerts structure
      expect(metrics.alerts_24h).toHaveProperty('total_alerts');
      expect(metrics.alerts_24h).toHaveProperty('maintenance_alerts');
      expect(metrics.alerts_24h).toHaveProperty('battery_alerts');
    });
  });

  describe('GET /api/alerts', () => {
    test('should return recent alerts', async () => {
      const response = await request(app)
        .get('/api/alerts')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.data)).toBe(true);
      
      if (response.body.data.length > 0) {
        const alert = response.body.data[0];
        expect(alert).toHaveProperty('id');
        expect(alert).toHaveProperty('vehicle_id');
        expect(alert).toHaveProperty('type');
        expect(alert).toHaveProperty('description');
        expect(alert).toHaveProperty('created_at');
        expect(alert).toHaveProperty('vehicle_name');
      }
    });
  });

  describe('POST /api/vehicles/:id/transition', () => {
    test('should successfully transition vehicle state', async () => {
      const response = await request(app)
        .post(`/api/vehicles/${testVehicleId}/transition`)
        .send({
          new_state: 'MAINTENANCE',
          reason: 'Integration test transition'
        })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.message).toBe('State transition completed');
      
      // Verify the transition was applied
      const vehicleResponse = await request(app)
        .get(`/api/vehicles/${testVehicleId}`)
        .expect(200);
      
      expect(vehicleResponse.body.data.status).toBe('MAINTENANCE');
    });

    test('should validate required fields', async () => {
      const response = await request(app)
        .post(`/api/vehicles/${testVehicleId}/transition`)
        .send({
          new_state: 'CHARGING'
          // Missing reason field
        })
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error).toContain('new_state and reason are required');
    });

    test('should handle invalid vehicle ID', async () => {
      const response = await request(app)
        .post('/api/vehicles/99999/transition')
        .send({
          new_state: 'CHARGING',
          reason: 'Test with invalid ID'
        })
        .expect(500);

      expect(response.body.success).toBe(false);
    });
  });

  describe('End-to-End Vehicle Lifecycle', () => {
    test('should handle complete vehicle lifecycle simulation', async () => {
      // Start with a fresh vehicle in IN_SERVICE
      const createResponse = await pool.query(`
        INSERT INTO vehicles (name, status, battery_level, idle_minutes) 
        VALUES ('LIFECYCLE-TEST', 'IN_SERVICE', 95, 0) 
        RETURNING id
      `);
      const lifecycleVehicleId = createResponse.rows[0].id;
      
      try {
        // 1. Vehicle starts IN_SERVICE
        let vehicle = await request(app)
          .get(`/api/vehicles/${lifecycleVehicleId}`)
          .expect(200);
        expect(vehicle.body.data.status).toBe('IN_SERVICE');
        
        // 2. Simulate battery drain and idle time increase
        await pool.query(`
          UPDATE vehicles 
          SET battery_level = 60, idle_minutes = 35 
          WHERE id = $1
        `, [lifecycleVehicleId]);
        
        // 3. Transition to charging (manual)
        await request(app)
          .post(`/api/vehicles/${lifecycleVehicleId}/transition`)
          .send({
            new_state: 'CHARGING',
            reason: 'Scheduled charging cycle'
          })
          .expect(200);
        
        // 4. Simulate charging complete
        await pool.query(`
          UPDATE vehicles 
          SET battery_level = 95 
          WHERE id = $1
        `, [lifecycleVehicleId]);
        
        // 5. Should be able to return to service
        await request(app)
          .post(`/api/vehicles/${lifecycleVehicleId}/transition`)
          .send({
            new_state: 'IN_SERVICE',
            reason: 'Charging completed'
          })
          .expect(200);
        
        // 6. Verify history was correctly logged
        const historyResponse = await request(app)
          .get(`/api/vehicles/${lifecycleVehicleId}/history`)
          .expect(200);
        
        expect(historyResponse.body.data.length).toBeGreaterThanOrEqual(2);
        
        // Verify the transitions are in the history
        const transitions = historyResponse.body.data.map(h => h.to_state);
        expect(transitions).toContain('CHARGING');
        expect(transitions).toContain('IN_SERVICE');
        
      } finally {
        // Clean up lifecycle test vehicle
        await pool.query('DELETE FROM alerts WHERE vehicle_id = $1', [lifecycleVehicleId]);
        await pool.query('DELETE FROM vehicle_state_history WHERE vehicle_id = $1', [lifecycleVehicleId]);
        await pool.query('DELETE FROM vehicles WHERE id = $1', [lifecycleVehicleId]);
      }
    });
  });
});