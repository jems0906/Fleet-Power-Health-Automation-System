const express = require('express');
const { pool } = require('../db/init-db');

const router = express.Router();

// GET /vehicles - current state of all vehicles
router.get('/vehicles', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        id,
        name,
        status,
        battery_level,
        idle_minutes,
        last_update_at
      FROM vehicles 
      ORDER BY name
    `);
    
    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length
    });
  } catch (error) {
    console.error('Error fetching vehicles:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch vehicles' });
  }
});

// GET /vehicles/:id - specific vehicle details
router.get('/vehicles/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM vehicles WHERE id = $1', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Vehicle not found' });
    }
    
    res.json({
      success: true,
      data: result.rows[0]
    });
  } catch (error) {
    console.error('Error fetching vehicle:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch vehicle' });
  }
});

// GET /vehicles/:id/history - last N transitions for a vehicle  
router.get('/vehicles/:id/history', async (req, res) => {
  try {
    const { id } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    
    const result = await pool.query(`
      SELECT 
        h.*,
        v.name as vehicle_name
      FROM vehicle_state_history h
      JOIN vehicles v ON h.vehicle_id = v.id
      WHERE h.vehicle_id = $1 
      ORDER BY h.created_at DESC 
      LIMIT $2
    `, [id, limit]);
    
    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length
    });
  } catch (error) {
    console.error('Error fetching vehicle history:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch vehicle history' });
  }
});

// GET /metrics - aggregate stats and KPIs
router.get('/metrics', async (req, res) => {
  try {
    // Count vehicles by status
    const statusCounts = await pool.query(`
      SELECT status, COUNT(*) as count 
      FROM vehicles 
      GROUP BY status
    `);
    
    // Average time in LOW_POWER (from recent transitions)
    const avgLowPowerTime = await pool.query(`
      WITH low_power_durations AS (
        SELECT 
          vehicle_id,
          created_at as start_time,
          LEAD(created_at) OVER (PARTITION BY vehicle_id ORDER BY created_at) as end_time
        FROM vehicle_state_history 
        WHERE to_state = 'LOW_POWER'
          AND created_at > CURRENT_TIMESTAMP - INTERVAL '24 hours'
      )
      SELECT AVG(EXTRACT(EPOCH FROM (end_time - start_time))/60) as avg_minutes
      FROM low_power_durations 
      WHERE end_time IS NOT NULL
    `);
    
    // Alerts in last 24 hours
    const recentAlerts = await pool.query(`
      SELECT 
        COUNT(*) as total_alerts,
        COUNT(CASE WHEN type = 'MAINTENANCE_REQUIRED' THEN 1 END) as maintenance_alerts,
        COUNT(CASE WHEN type = 'LOW_BATTERY' THEN 1 END) as battery_alerts
      FROM alerts 
      WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '24 hours'
    `);
    
    // State transitions in last 24 hours
    const recentTransitions = await pool.query(`
      SELECT COUNT(*) as transition_count
      FROM vehicle_state_history 
      WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '24 hours'
    `);
    
    // Battery level distribution
    const batteryStats = await pool.query(`
      SELECT 
        AVG(battery_level) as avg_battery_level,
        MIN(battery_level) as min_battery_level,
        MAX(battery_level) as max_battery_level,
        COUNT(CASE WHEN battery_level < 20 THEN 1 END) as low_battery_count
      FROM vehicles
    `);
    
    res.json({
      success: true,
      data: {
        fleet_status: statusCounts.rows.reduce((acc, row) => {
          acc[row.status] = parseInt(row.count) || 0;
          return acc;
        }, {}),
        low_power_avg_minutes: Math.round((avgLowPowerTime.rows[0]?.avg_minutes) || 0),
        alerts_24h: recentAlerts.rows[0],
        transitions_24h: parseInt(recentTransitions.rows[0]?.transition_count) || 0,
        battery_stats: {
          average_level: Math.round(batteryStats.rows[0].avg_battery_level || 0),
          min_level: batteryStats.rows[0].min_battery_level || 0,
          max_level: batteryStats.rows[0].max_battery_level || 0,
          low_battery_vehicles: parseInt(batteryStats.rows[0].low_battery_count || 0)
        }
      }
    });
    
  } catch (error) {
    console.error('Error fetching metrics:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch metrics' });
  }
});

// GET /alerts - recent alerts
router.get('/alerts', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    
    const result = await pool.query(`
      SELECT 
        a.*,
        v.name as vehicle_name
      FROM alerts a
      JOIN vehicles v ON a.vehicle_id = v.id
      ORDER BY a.created_at DESC 
      LIMIT $1
    `, [limit]);
    
    res.json({
      success: true,
      data: result.rows,
      count: result.rows.length
    });
  } catch (error) {
    console.error('Error fetching alerts:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch alerts' });
  }
});

// POST /vehicles/:id/transition - manual state transition
router.post('/vehicles/:id/transition', async (req, res) => {
  try {
    const { id } = req.params;
    const { new_state, reason } = req.body;
    
    if (!new_state || !reason) {
      return res.status(400).json({ 
        success: false, 
        error: 'new_state and reason are required' 
      });
    }
    
    const StateManager = require('../state/state-manager');
    const stateManager = new StateManager();
    
    const result = await stateManager.transitionVehicleState(id, new_state, `Manual override: ${reason}`);
    
    res.json({
      success: true,
      message: 'State transition completed',
      data: result
    });
    
  } catch (error) {
    console.error('Error in manual transition:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Real-time data stream endpoint
router.get('/stream', (req, res) => {
  // Set SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Cache-Control'
  });

  // Send initial connection
  res.write('data: {"type":"connected"}\n\n');

  // Function to send data
  const sendData = async () => {
    try {
      const metricsResult = await pool.query(`
        SELECT
          AVG(BATTERY_LEVEL) AS AVG_BATTERY_LEVEL,
          MIN(BATTERY_LEVEL) AS MIN_BATTERY_LEVEL,
          MAX(BATTERY_LEVEL) AS MAX_BATTERY_LEVEL,
          COUNT(CASE WHEN BATTERY_LEVEL < 20 THEN 1 END) AS LOW_BATTERY_COUNT
        FROM VEHICLES
      `);

      const statusResult = await pool.query(`SELECT STATUS, COUNT(*) AS COUNT FROM VEHICLES GROUP BY STATUS`);
      const alertsResult = await pool.query(`
        SELECT
          COUNT(*) AS TOTAL_ALERTS,
          COUNT(CASE WHEN TYPE = 'MAINTENANCE_REQUIRED' THEN 1 END) AS MAINTENANCE_ALERTS,
          COUNT(CASE WHEN TYPE = 'LOW_BATTERY' THEN 1 END) AS BATTERY_ALERTS
        FROM ALERTS
        WHERE CREATED_AT > CURRENT_TIMESTAMP - INTERVAL '24 HOURS'
      `);
      const vehiclesResult = await pool.query(`SELECT * FROM VEHICLES ORDER BY name`);

      const fleetStatus = {};
      statusResult.rows.forEach(row => {
        fleetStatus[row.status] = row.count;
      });

      const data = {
        type: 'update',
        timestamp: new Date().toISOString(),
        fleet_status: fleetStatus,
        battery_stats: {
          average_level: Math.round(metricsResult.rows[0]?.avg_battery_level || 0),
          min_level: metricsResult.rows[0]?.min_battery_level || 0,
          max_level: metricsResult.rows[0]?.max_battery_level || 0,
          low_battery_count: metricsResult.rows[0]?.low_battery_count || 0
        },
        alerts_24h: alertsResult.rows[0] || {},
        vehicles: vehiclesResult.rows
      };

      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch (error) {
      console.error('SSE Error:', error);
      res.write(`data: {"type":"error","message":"${error.message}"}\n\n`);
    }
  };

  // Send data every 3 seconds
  const interval = setInterval(sendData, 3000);
  sendData(); // Send immediately

  // Cleanup on disconnect
  req.on('close', () => {
    clearInterval(interval);
    console.log('SSE client disconnected');
  });
});

// Server-side rendered dashboard route
router.get('/dashboard', async (req, res) => {
  try {
    // Fetch metrics data server-side
    const metricsResult = await pool.query(`
      SELECT
        AVG(BATTERY_LEVEL) AS AVG_BATTERY_LEVEL,
        MIN(BATTERY_LEVEL) AS MIN_BATTERY_LEVEL,
        MAX(BATTERY_LEVEL) AS MAX_BATTERY_LEVEL,
        COUNT(CASE WHEN BATTERY_LEVEL < 20 THEN 1 END) AS LOW_BATTERY_COUNT
      FROM VEHICLES
    `);

    const statusResult = await pool.query(`SELECT STATUS, COUNT(*) AS COUNT FROM VEHICLES GROUP BY STATUS`);
    
    const alertsResult = await pool.query(`
      SELECT
        COUNT(*) AS TOTAL_ALERTS,
        COUNT(CASE WHEN TYPE = 'MAINTENANCE_REQUIRED' THEN 1 END) AS MAINTENANCE_ALERTS,
        COUNT(CASE WHEN TYPE = 'LOW_BATTERY' THEN 1 END) AS BATTERY_ALERTS
      FROM ALERTS
      WHERE CREATED_AT > CURRENT_TIMESTAMP - INTERVAL '24 HOURS'
    `);

    const vehiclesResult = await pool.query(`SELECT * FROM VEHICLES ORDER BY name`);

    // Process the data
    const fleetStatus = {};
    statusResult.rows.forEach(row => {
      fleetStatus[row.status] = row.count;
    });
    const totalVehicles = Object.values(fleetStatus).reduce((sum, count) => sum + count, 0);
    
    const batteryStats = metricsResult.rows[0] || {};
    const alertStats = alertsResult.rows[0] || {};
    const vehicles = vehiclesResult.rows || [];

    // Render HTML with data
    const html = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Fleet Power & Health Dashboard - Real-Time</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { 
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: #333; min-height: 100vh; padding: 20px;
        }
        .container { max-width: 1200px; margin: 0 auto; }
        header { 
            background: rgba(255, 255, 255, 0.1); backdrop-filter: blur(10px);
            border-radius: 15px; padding: 20px; margin-bottom: 30px; text-align: center;
        }
        header h1 { color: white; font-size: 2.5rem; margin-bottom: 10px; }
        .last-updated { color: rgba(255, 255, 255, 0.8); }
        .kpi-section { 
            display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px; margin-bottom: 30px;
        }
        .kpi-card {
            background: white; border-radius: 15px; padding: 25px;
            box-shadow: 0 10px 30px rgba(0, 0, 0, 0.1); text-align: center;
        }
        .kpi-card h3 { color: #666; margin-bottom: 15px; text-transform: uppercase; }
        .kpi-value { font-size: 3rem; font-weight: bold; color: #007acc; transition: all 0.3s ease; }
        .alert-count { color: #e74c3c; }
        .live-indicator { 
            display: inline-block; width: 12px; height: 12px; margin-left: 10px;
            background: #27ae60; border-radius: 50%; position: relative;
        }
        .live-indicator.pulse::before {
            content: ''; position: absolute; top: -2px; left: -2px; right: -2px; bottom: -2px;
            border-radius: 50%; background: #27ae60; animation: pulse 2s infinite;
        }
        @keyframes pulse { 0% { transform: scale(1); opacity: 1; } 100% { transform: scale(1.5); opacity: 0; } }
        .connection-status { 
            background: rgba(255,255,255,0.1); padding: 10px 15px; border-radius: 20px;
            display: inline-block; color: white; font-size: 0.9em; margin-left: 20px;
        }
        .connected { background: rgba(39, 174, 96, 0.8); }
        .disconnected { background: rgba(231, 76, 60, 0.8); }
        .kpi-value.updating { transform: scale(1.05); box-shadow: 0 0 20px rgba(0, 122, 204, 0.3); }
        table { width: 100%; background: white; border-radius: 15px; overflow: hidden; margin-top: 20px; }
        th, td { padding: 12px; text-align: left; border-bottom: 1px solid #eee; }
        th { background: #f8f9fa; font-weight: bold; }
        .status-maintenance { color: #f39c12; }
        .status-in-service { color: #27ae60; }
        .status-charging { color: #3498db; }
        .status-low-power { color: #e74c3c; }
        .vehicle-row.updated { background-color: rgba(39, 174, 96, 0.1); transition: background-color 0.5s ease; }
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>🚛 Fleet Power & Health Dashboard (Real-Time)</h1>
            <div class="last-updated">
                Generated: ${new Date().toLocaleString()}
                <span id="connectionStatus" class="connection-status">Connecting...</span>
                <span class="live-indicator" id="liveIndicator"></span>
            </div>
        </header>

        <section class="kpi-section">
            <div class="kpi-card">
                <h3>Total Vehicles</h3>
                <div class="kpi-value" id="totalVehicles">${totalVehicles}</div>
            </div>
            <div class="kpi-card">
                <h3>In Service</h3>
                <div class="kpi-value" id="inServiceCount">${fleetStatus.IN_SERVICE || 0}</div>
            </div>
            <div class="kpi-card">
                <h3>Alerts (24h)</h3>
                <div class="kpi-value alert-count" id="alertCount">${alertStats.total_alerts || 0}</div>
            </div>
            <div class="kpi-card">
                <h3>Avg Battery</h3>
                <div class="kpi-value" id="avgBattery">${Math.round(batteryStats.avg_battery_level || 0)}%</div>
            </div>
        </section>

        <table id="vehicleTable">
            <thead>
                <tr>
                    <th>Vehicle</th>
                    <th>Status</th>
                    <th>Battery</th>
                    <th>Idle Time</th>
                    <th>Last Update</th>
                </tr>
            </thead>
            <tbody>
                ${vehicles.map(v => `
                    <tr class="vehicle-row" data-vehicle-id="${v.id}">
                        <td><strong>${v.name}</strong></td>
                        <td><span class="status-${v.status.toLowerCase().replace('_', '-')}">${v.status}</span></td>
                        <td><span class="battery-level">${v.battery_level}%</span></td>
                        <td><span class="idle-time">${v.idle_minutes} min</span></td>
                        <td><span class="last-update">${new Date(v.last_update_at).toLocaleString()}</span></td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
        
        <div style="text-align: center; margin-top: 20px;">
            <button onclick="location.reload()" 
                    style="background: #007acc; color: white; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer;">
                🔄 Manual Refresh
            </button>
        </div>
    </div>

    <script>
        let eventSource = null;
        let connectionStatus = document.getElementById('connectionStatus');
        let liveIndicator = document.getElementById('liveIndicator');
        
        function connectSSE() {
            console.log('Connecting to real-time stream...');
            eventSource = new EventSource('/api/stream');
            
            eventSource.onopen = function() {
                console.log('SSE Connected');
                connectionStatus.textContent = 'Live';
                connectionStatus.className = 'connection-status connected';
                liveIndicator.className = 'live-indicator pulse';
            };
            
            eventSource.onmessage = function(event) {
                try {
                    const data = JSON.parse(event.data);
                    if (data.type === 'update') {
                        updateDashboard(data);
                    }
                } catch (error) {
                    console.error('Error parsing SSE data:', error);
                }
            };
            
            eventSource.onerror = function(error) {
                console.error('SSE Error:', error);
                connectionStatus.textContent = 'Reconnecting...';
                connectionStatus.className = 'connection-status disconnected';
                liveIndicator.className = 'live-indicator';
                
                // Reconnect after 3 seconds
                setTimeout(() => {
                    if (eventSource.readyState === EventSource.CLOSED) {
                        connectSSE();
                    }
                }, 3000);
            };
        }
        
        function updateDashboard(data) {
            // Update KPIs with animation
            const totalVehicles = Object.values(data.fleet_status || {}).reduce((sum, count) => sum + count, 0);
            updateKPI('totalVehicles', totalVehicles);
            updateKPI('inServiceCount', data.fleet_status.IN_SERVICE || 0);
            updateKPI('alertCount', data.alerts_24h.total_alerts || 0);
            updateKPI('avgBattery', data.battery_stats.average_level + '%');
            
            // Update vehicle table
            updateVehicleTable(data.vehicles);
            
            // Flash live indicator
            liveIndicator.style.background = '#2ecc71';
            setTimeout(() => {
                liveIndicator.style.background = '#27ae60';
            }, 300);
        }
        
        function updateKPI(id, newValue) {
            const element = document.getElementById(id);
            if (element && element.textContent !== newValue.toString()) {
                element.classList.add('updating');
                element.textContent = newValue;
                setTimeout(() => {
                    element.classList.remove('updating');
                }, 500);
            }
        }
        
        function updateVehicleTable(vehicles) {
            const tbody = document.querySelector('#vehicleTable tbody');
            vehicles.forEach(vehicle => {
                const row = document.querySelector('tr[data-vehicle-id="' + vehicle.id + '"]');
                if (row) {
                    const batteryCell = row.querySelector('.battery-level');
                    const idleCell = row.querySelector('.idle-time');
                    const updateCell = row.querySelector('.last-update');
                    const statusCell = row.querySelector('span[class^="status-"]');
                    
                    let updated = false;
                    
                    if (batteryCell && batteryCell.textContent !== vehicle.battery_level + '%') {
                        batteryCell.textContent = vehicle.battery_level + '%';
                        updated = true;
                    }
                    
                    if (idleCell && idleCell.textContent !== vehicle.idle_minutes + ' min') {
                        idleCell.textContent = vehicle.idle_minutes + ' min';
                        updated = true;
                    }
                    
                    if (updateCell) {
                        updateCell.textContent = new Date(vehicle.last_update_at).toLocaleString();
                    }
                    
                    if (statusCell) {
                        const newStatusClass = 'status-' + vehicle.status.toLowerCase().replace('_', '-');
                        if (!statusCell.classList.contains(newStatusClass)) {
                            statusCell.className = newStatusClass;
                            statusCell.textContent = vehicle.status;
                            updated = true;
                        }
                    }
                    
                    if (updated) {
                        row.classList.add('updated');
                        setTimeout(() => {
                            row.classList.remove('updated');
                        }, 1000);
                    }
                }
            });
        }
        
        // Start SSE connection when page loads
        connectSSE();
        
        // Cleanup on page unload
        window.addEventListener('beforeunload', function() {
            if (eventSource) {
                eventSource.close();
            }
        });
    </script>
</body>
</html>`;

    res.send(html);
    
  } catch (error) {
    console.error('Error rendering dashboard:', error);
    res.status(500).send(`<h1>Error</h1><p>${error.message}</p>`);
  }
});

module.exports = router;