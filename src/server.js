const express = require('express');
const cors = require('cors');
const path = require('path');
const { initDatabase } = require('./db/init-db');
const routes = require('./api/routes');
const FleetSimulator = require('./simulator/fleet-simulator');

require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// API Routes
app.use('/api', routes);

// Serve dashboard
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString() 
  });
});

// Initialize and start server
async function startServer() {
  try {
    // Initialize database
    console.log('Initializing database...');
    await initDatabase();
    
    // Start server
    app.listen(PORT, () => {
      console.log(`Fleet Power & Health System running on port ${PORT}`);
      console.log(`Dashboard: http://localhost:${PORT}`);
      console.log(`API: http://localhost:${PORT}/api`);
    });
    
    // Start fleet simulator
    console.log('Starting fleet simulator...');
    const simulator = new FleetSimulator();
    await simulator.start();
    
    // Graceful shutdown
    process.on('SIGINT', async () => {
      console.log('\nShutting down server...');
      await simulator.stop();
      process.exit(0);
    });
    
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();