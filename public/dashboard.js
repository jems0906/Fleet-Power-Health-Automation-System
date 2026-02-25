let statusChart = null;
let batteryChart = null;

// Initialize dashboard
document.addEventListener('DOMContentLoaded', function() {
    initializeDashboard();
    setupAutoRefresh();
});

async function initializeDashboard() {
    try {
        await refreshData();
        setupCharts();
        setupModalHandlers();
    } catch (error) {
        console.error('Error during dashboard initialization:', error);
    }
}

async function refreshData() {
    try {
        await Promise.all([
            updateFleetData(),
            updateMetrics(),
            updateAlerts()
        ]);
        updateTimestamp();
    } catch (error) {
        console.error('Error refreshing data:', error);
        showError('Failed to refresh data');
    }
}

async function updateFleetData() {
    const response = await fetch('/api/vehicles');
    const data = await response.json();
    
    if (!data.success) {
        throw new Error(data.error);
    }
    
    renderVehicleTable(data.data);
    return data.data;
}

async function updateMetrics() {
    try {
        console.log('Fetching metrics...');
        const response = await fetch('/api/metrics');
        console.log('Metrics response status:', response.status);
        
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        
        const data = await response.json();
        console.log('Metrics data:', data);
        
        if (!data.success) {
            throw new Error(data.error || 'Failed to fetch metrics');
        }
        
        renderKPIs(data.data);
        // updateCharts(data.data); // Commented out for debugging
        return data.data;
    } catch (error) {
        console.error('Error in updateMetrics:', error);
        throw error;
    }
}

async function updateAlerts() {
    try {
        const response = await fetch('/api/alerts?limit=10');
        
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        
        const data = await response.json();
        
        if (!data.success) {
            throw new Error(data.error || 'Failed to fetch alerts');
        }
        
        renderAlerts(data.data);
        return data.data;
    } catch (error) {
        console.error('Error in updateAlerts:', error);
        throw error;
    }
}

function renderKPIs(metrics) {
    const fleetStatus = metrics.fleet_status || {};
    const totalVehicles = Object.values(fleetStatus).reduce((sum, count) => sum + (count || 0), 0);
    
    document.getElementById('totalVehicles').textContent = totalVehicles;
    document.getElementById('inServiceCount').textContent = fleetStatus.IN_SERVICE || 0;
    document.getElementById('alertCount').textContent = (metrics.alerts_24h && metrics.alerts_24h.total_alerts) || 0;
    document.getElementById('avgBattery').textContent = ((metrics.battery_stats && metrics.battery_stats.average_level) || 0) + '%';
}

function renderVehicleTable(vehicles) {
    const tbody = document.getElementById('vehicleTableBody');
    tbody.innerHTML = '';
    
    vehicles.forEach(vehicle => {
        const row = document.createElement('tr');
        row.innerHTML = `
            <td><strong>${vehicle.name}</strong></td>
            <td><span class="status-badge ${getStatusClass(vehicle.status)}">${vehicle.status}</span></td>
            <td>
                <div class="battery-indicator">
                    <span>${vehicle.battery_level}%</span>
                    <div class="battery-bar">
                        <div class="battery-fill ${getBatteryClass(vehicle.battery_level)}" 
                             style="width: ${vehicle.battery_level}%"></div>
                    </div>
                </div>
            </td>
            <td>${vehicle.idle_minutes} min</td>
            <td>${formatDateTime(vehicle.last_update_at)}</td>
            <td>
                <button class="action-btn" onclick="showOverrideModal(${vehicle.id}, '${vehicle.name}')">
                    Override
                </button>
            </td>
        `;
        tbody.appendChild(row);
    });
}

function renderAlerts(alerts) {
    const alertsList = document.getElementById('alertsList');
    
    if (alerts.length === 0) {
        alertsList.innerHTML = '<p>No recent alerts</p>';
        return;
    }
    
    alertsList.innerHTML = alerts.map(alert => `
        <div class="alert-item ${getAlertClass(alert.type)}">
            <div class="alert-header">
                ${alert.vehicle_name} - ${alert.type.replace('_', ' ')}
            </div>
            <div>${alert.description}</div>
            <div class="alert-time">${formatDateTime(alert.created_at)}</div>
        </div>
    `).join('');
}

function setupCharts() {
    const statusCtx = document.getElementById('statusChart').getContext('2d');
    const batteryCtx = document.getElementById('batteryChart').getContext('2d');
    
    statusChart = new Chart(statusCtx, {
        type: 'doughnut',
        data: {
            labels: [],
            datasets: [{
                data: [],
                backgroundColor: ['#27ae60', '#3498db', '#f39c12', '#e74c3c']
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom'
                }
            }
        }
    });
    
    batteryChart = new Chart(batteryCtx, {
        type: 'bar',
        data: {
            labels: ['0-25%', '26-50%', '51-75%', '76-100%'],
            datasets: [{
                label: 'Vehicle Count',
                data: [0, 0, 0, 0],
                backgroundColor: ['#e74c3c', '#f39c12', '#f1c40f', '#27ae60']
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: {
                        stepSize: 1
                    }
                }
            },
            plugins: {
                legend: {
                    display: false
                }
            }
        }
    });
}

function updateCharts(metrics) {
    // Update status chart
    const fleetStatus = metrics.fleet_status || {};
    const statusLabels = Object.keys(fleetStatus);
    const statusData = Object.values(fleetStatus).map(val => val || 0);
    
    statusChart.data.labels = statusLabels;
    statusChart.data.datasets[0].data = statusData;
    statusChart.update();
    
    // Update battery chart - we'll need to fetch vehicle data for this
    fetch('/api/vehicles')
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                const batteryDistribution = [0, 0, 0, 0];
                data.data.forEach(vehicle => {
                    const battery = vehicle.battery_level;
                    if (battery <= 25) batteryDistribution[0]++;
                    else if (battery <= 50) batteryDistribution[1]++;
                    else if (battery <= 75) batteryDistribution[2]++;
                    else batteryDistribution[3]++;
                });
                
                batteryChart.data.datasets[0].data = batteryDistribution;
                batteryChart.update();
            }
        })
        .catch(error => {
            console.error('Error updating battery chart:', error);
        });
}


function setupModalHandlers() {
    const modal = document.getElementById('overrideModal');
    const form = document.getElementById('overrideForm');
    
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await handleStateOverride();
    });
    
    // Close modal when clicking outside
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeOverrideModal();
        }
    });
}

function showOverrideModal(vehicleId, vehicleName) {
    document.getElementById('vehicleId').value = vehicleId;
    document.getElementById('vehicleName').textContent = vehicleName;
    document.getElementById('overrideModal').style.display = 'block';
}

function closeOverrideModal() {
    document.getElementById('overrideModal').style.display = 'none';
    document.getElementById('overrideForm').reset();
}

async function handleStateOverride() {
    const vehicleId = document.getElementById('vehicleId').value;
    const newState = document.getElementById('newState').value;
    const reason = document.getElementById('reason').value;
    
    try {
        const response = await fetch(`/api/vehicles/${vehicleId}/transition`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                new_state: newState,
                reason: reason
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            closeOverrideModal();
            await refreshData();
            showSuccess('State override completed successfully');
        } else {
            showError(data.error);
        }
    } catch (error) {
        console.error('Override error:', error);
        showError('Failed to apply state override');
    }
}

function setupAutoRefresh() {
    // Refresh data every 10 seconds
    setInterval(refreshData, 10000);
}

function updateTimestamp() {
    const now = new Date().toLocaleString();
    document.getElementById('lastUpdated').textContent = `${now} (JS Updated)`;
}

// Utility functions
function getStatusClass(status) {
    return `status-${status.toLowerCase().replace('_', '-')}`;
}

function getBatteryClass(batteryLevel) {
    if (batteryLevel > 60) return 'battery-high';
    if (batteryLevel > 30) return 'battery-medium';
    return 'battery-low';
}

function getAlertClass(type) {
    if (type.includes('MAINTENANCE')) return 'alert-maintenance';
    if (type.includes('BATTERY')) return 'alert-battery';
    return '';
}

function formatDateTime(dateString) {
    const date = new Date(dateString);
    return date.toLocaleString();
}

function showSuccess(message) {
    // Simple success notification - could be enhanced with proper toast notifications
    alert(`✅ ${message}`);
}

function showError(message) {
    // Simple error notification - could be enhanced with proper toast notifications
    alert(`❌ Error: ${message}`);
}

// Export for global access
window.refreshData = refreshData;
window.showOverrideModal = showOverrideModal;
window.closeOverrideModal = closeOverrideModal;