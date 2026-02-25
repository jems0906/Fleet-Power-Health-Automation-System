const fs = require('fs');
const path = require('path');
require('dotenv').config();

const dbPath = path.join(__dirname, '..', '..', 'database.json');

// Simple JSON database simulation
let database = {
  vehicles: [],
  vehicle_state_history: [],
  alerts: [],
  _nextId: {
    vehicles: 1,
    vehicle_state_history: 1,
    alerts: 1
  }
};

// Load existing data if it exists
if (fs.existsSync(dbPath)) {
  try {
    database = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  } catch (err) {
    console.log('Creating new database file...');
  }
}

// Save database to file
function saveDatabase() {
  fs.writeFileSync(dbPath, JSON.stringify(database, null, 2));
}

// Compatibility layer for PostgreSQL-style queries
const pool = {
  query: (sql, params = []) => {
    return new Promise((resolve) => {
      try {
        // Simple SQL parser for demonstration
        const sqlUpper = sql.trim().toUpperCase();
        console.log('Executing query:', sqlUpper);
        
        if (sqlUpper.startsWith('SELECT')) {
          if (sqlUpper.includes('FROM VEHICLES WHERE ID =')) {
            const id = parseInt(params[0]);
            const vehicle = database.vehicles.find(v => v.id === id);
            resolve({ rows: vehicle ? [vehicle] : [] });
          } else if (sqlUpper.includes('FROM VEHICLES ORDER BY NAME')) {
            resolve({ rows: [...database.vehicles] });
          } else if (sqlUpper.includes('FROM VEHICLES WHERE ID = ANY')) {
            const ids = params[0] || [];
            const vehicles = database.vehicles.filter(v => ids.includes(v.id));
            resolve({ rows: vehicles });
          } else if (sqlUpper.includes('AVG(BATTERY_LEVEL) AS AVG_BATTERY_LEVEL') && 
                     sqlUpper.includes('MIN(BATTERY_LEVEL)') && sqlUpper.includes('MAX(BATTERY_LEVEL)')) {
            // Battery statistics - MUST BE BEFORE generic FROM VEHICLES
            if (database.vehicles.length > 0) {
              const totalBattery = database.vehicles.reduce((sum, v) => sum + v.battery_level, 0);
              const avgBattery = Math.round(totalBattery / database.vehicles.length);
              const minBattery = Math.min(...database.vehicles.map(v => v.battery_level));
              const maxBattery = Math.max(...database.vehicles.map(v => v.battery_level));
              const lowBatteryCount = database.vehicles.filter(v => v.battery_level < 20).length;
              console.log('Battery stats calculated:', { avgBattery, minBattery, maxBattery, lowBatteryCount });
              resolve({ 
                rows: [{ 
                  avg_battery_level: avgBattery, 
                  min_battery_level: minBattery,
                  max_battery_level: maxBattery,
                  low_battery_count: lowBatteryCount
                }] 
              });
            } else {
              console.log('Battery stats calculated (empty):', { avgBattery: 0, minBattery: 0, maxBattery: 0, lowBatteryCount: 0 });
              resolve({ 
                rows: [{ 
                  avg_battery_level: 0, 
                  min_battery_level: 0,
                  max_battery_level: 0,
                  low_battery_count: 0
                }] 
              });
            }
          } else if (sqlUpper.includes('FROM VEHICLES') && !sqlUpper.includes('WHERE') && !sqlUpper.includes('GROUP BY')) {
            resolve({ rows: [...database.vehicles] });
          } else if (sqlUpper.includes('COUNT(*) FROM VEHICLES') || sqlUpper.includes('COUNT(*) AS COUNT FROM VEHICLES')) {
            resolve({ rows: [{ count: database.vehicles.length }] });
          } else if (sqlUpper.includes('GROUP BY STATUS')) {
            // Status count aggregation
            const statusCounts = {};
            database.vehicles.forEach(v => {
              statusCounts[v.status] = (statusCounts[v.status] || 0) + 1;
            });
            const rows = Object.entries(statusCounts).map(([status, count]) => ({ 
              status: status, 
              count: count 
            }));
            console.log('Status counts:', rows);
            resolve({ rows });
          } else if (sqlUpper.includes('COUNT(*) AS TOTAL_ALERTS') && 
                     sqlUpper.includes('MAINTENANCE_ALERTS') && 
                     sqlUpper.includes('BATTERY_ALERTS')) {
            // Complex alerts query with aggregate functions and CASE WHEN - MUST BE BEFORE generic FROM ALERTS
            const now = new Date();
            const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const recentAlerts = database.alerts.filter(a => new Date(a.created_at) > yesterday);
            const maintenanceAlerts = recentAlerts.filter(a => a.type === 'MAINTENANCE_REQUIRED').length;
            const batteryAlerts = recentAlerts.filter(a => a.type === 'LOW_BATTERY').length;
            console.log('Alert stats calculated:', { 
              total: recentAlerts.length, 
              maintenance: maintenanceAlerts, 
              battery: batteryAlerts 
            });
            resolve({ 
              rows: [{ 
                total_alerts: recentAlerts.length,
                maintenance_alerts: maintenanceAlerts,
                battery_alerts: batteryAlerts
              }] 
            });
          } else if (sqlUpper.includes('COUNT(*) AS TRANSITION_COUNT') && 
                     sqlUpper.includes('VEHICLE_STATE_HISTORY')) {
            // Transitions count query - MUST BE BEFORE generic FROM VEHICLE_STATE_HISTORY
            const now = new Date();
            const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            const recentTransitions = database.vehicle_state_history.filter(h => new Date(h.created_at) > yesterday);
            console.log('Transition stats calculated:', { count: recentTransitions.length });
            resolve({ rows: [{ transition_count: recentTransitions.length }] });
          } else if (sqlUpper.includes('FROM VEHICLE_STATE_HISTORY')) {
            let history = [...database.vehicle_state_history];
            if (sqlUpper.includes('WHERE VEHICLE_ID =')) {
              const vehicleId = parseInt(params[0]);
              history = history.filter(h => h.vehicle_id === vehicleId);
            }
            if (sqlUpper.includes('ORDER BY CREATED_AT DESC')) {
              history.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            }
            if (sqlUpper.includes('LIMIT')) {
              const limit = parseInt(params[1] || params[0]);
              if (limit) history = history.slice(0, limit);
            }
            // Add vehicle names
            history = history.map(h => {
              const vehicle = database.vehicles.find(v => v.id === h.vehicle_id);
              return { ...h, vehicle_name: vehicle?.name || 'Unknown' };
            });
            resolve({ rows: history });
          } else if (sqlUpper.includes('FROM ALERTS')) {
            let alerts = [...database.alerts];
            if (sqlUpper.includes('WHERE VEHICLE_ID =')) {
              const vehicleId = parseInt(params[0]);
              alerts = alerts.filter(a => a.vehicle_id === vehicleId);
            }
            if (sqlUpper.includes('ORDER BY CREATED_AT DESC')) {
              alerts.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            }
            if (sqlUpper.includes('LIMIT')) {
              const limit = parseInt(params[params.length - 1]);
              if (limit) alerts = alerts.slice(0, limit);
            }
            // Add vehicle names
            alerts = alerts.map(a => {
              const vehicle = database.vehicles.find(v => v.id === a.vehicle_id);
              return { ...a, vehicle_name: vehicle?.name || 'Unknown' };
            });
            resolve({ rows: alerts });
          } else {
            // Generic metrics queries and fallback
            const now = new Date();
            const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            
            if (sqlUpper.includes('AVG(EXTRACT(EPOCH') || sqlUpper.includes('LOW_POWER')) {
              // Low power average duration query
              console.log('Low power avg calculated (default):', { avg_minutes: 0 });
              resolve({ rows: [{ avg_minutes: 0 }] });
            } else {
              console.log('Unmatched query pattern:', sqlUpper.substring(0, 200) + '...');
              resolve({ rows: [] });
            }
          }
        } else if (sqlUpper.startsWith('INSERT INTO VEHICLES')) {
          const vehicle = {
            id: database._nextId.vehicles++,
            name: params[0],
            status: params[1],
            battery_level: params[2] || 100,
            idle_minutes: params[3] || 0,
            last_update_at: new Date().toISOString()
          };
          database.vehicles.push(vehicle);
          saveDatabase();
          resolve({ rows: [{ id: vehicle.id }] });
        } else if (sqlUpper.startsWith('INSERT INTO VEHICLE_STATE_HISTORY')) {
          const history = {
            id: database._nextId.vehicle_state_history++,
            vehicle_id: params[0],
            from_state: params[1],
            to_state: params[2],
            reason: params[3],
            created_at: new Date().toISOString()
          };
          database.vehicle_state_history.push(history);
          saveDatabase();
          resolve({ rows: [{ id: history.id }] });
        } else if (sqlUpper.startsWith('INSERT INTO ALERTS')) {
          const alert = {
            id: database._nextId.alerts++,
            vehicle_id: params[0],
            type: params[1],
            description: params[2],
            created_at: new Date().toISOString()
          };
          database.alerts.push(alert);
          saveDatabase();
          resolve({ rows: [{ id: alert.id }] });
        } else if (sqlUpper.startsWith('UPDATE VEHICLES')) {
          if (sqlUpper.includes('SET STATUS =') && sqlUpper.includes('WHERE ID =')) {
            const status = params[0];
            const id = parseInt(params[1]);
            const vehicle = database.vehicles.find(v => v.id === id);
            if (vehicle) {
              vehicle.status = status;
              vehicle.last_update_at = new Date().toISOString();
              saveDatabase();
            }
          } else if (sqlUpper.includes('SET IDLE_MINUTES = IDLE_MINUTES + 1')) {
            database.vehicles.forEach(v => {
              if (v.status === 'IN_SERVICE') {
                v.idle_minutes = (v.idle_minutes || 0) + 1;
              }
            });
            saveDatabase();
          } else if (sqlUpper.includes('BATTERY_LEVEL =')) {
            // Battery simulation
            database.vehicles.forEach(v => {
              if (v.status === 'IN_SERVICE') {
                v.battery_level = Math.max(0, v.battery_level - 2);
              } else if (v.status === 'LOW_POWER') {
                v.battery_level = Math.max(0, v.battery_level - 1);
              } else if (v.status === 'CHARGING') {
                v.battery_level = Math.min(100, v.battery_level + 5);
              }
            });
            saveDatabase();
          }
          resolve({ rows: [] });
        } else if (sqlUpper.includes('CREATE TABLE') || sqlUpper.includes('DELETE FROM')) {
          // Handle table creation and deletions silently for compatibility
          resolve({ rows: [] });
        } else {
          resolve({ rows: [] });
        }
      } catch (err) {
        console.error('Database error:', err);
        resolve({ rows: [] });
      }
    });
  },
  connect: () => ({ 
    query: pool.query,
    release: () => {}
  })
};

const initDatabase = async () => {
  try {
    console.log('Initializing JSON database...');
    
    // Initialize sample data if empty
    if (database.vehicles.length === 0) {
      console.log('Creating sample data...');
      
      database.vehicles = [
        { id: 1, name: 'Fleet-001', status: 'IN_SERVICE', battery_level: 85, idle_minutes: 0, last_update_at: new Date().toISOString() },
        { id: 2, name: 'Fleet-002', status: 'CHARGING', battery_level: 45, idle_minutes: 0, last_update_at: new Date().toISOString() },
        { id: 3, name: 'Fleet-003', status: 'IN_SERVICE', battery_level: 92, idle_minutes: 5, last_update_at: new Date().toISOString() },
        { id: 4, name: 'Fleet-004', status: 'LOW_POWER', battery_level: 78, idle_minutes: 32, last_update_at: new Date().toISOString() },
        { id: 5, name: 'Fleet-005', status: 'MAINTENANCE', battery_level: 12, idle_minutes: 0, last_update_at: new Date().toISOString() }
      ];
      
      database._nextId.vehicles = 6;
      
      saveDatabase();
      console.log('Sample data created');
    }

    console.log('Database initialized successfully');
  } catch (err) {
    console.error('Database initialization error:', err);
  }
};

if (require.main === module) {
  initDatabase().then(() => {
    console.log('Database setup complete');
    process.exit(0);
  });
}

module.exports = { pool, initDatabase };