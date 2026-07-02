const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { readReplicas } = require('@prisma/extension-read-replicas');

const primaryUrl = process.env.DATABASE_URL;
// We now point the read traffic to our Nginx Load Balancer on port 5436!
const nginxLbUrl = 'postgresql://my_user:my_password@localhost:5436/my_db?schema=public';

// Initialize the Prisma Client and add the readReplicas extension
const prisma = new PrismaClient({
  datasources: {
    db: {
      url: primaryUrl,
    },
  },
  log: ['query', 'info', 'warn', 'error'],
}).$extends(
  readReplicas({
    // Prisma will send read queries to this URL, and Nginx will load balance it for us
    url: [nginxLbUrl],
  })
);

const replica1Url = 'postgresql://my_user:my_password@localhost:5433/my_db?schema=public';
const replica2Url = 'postgresql://my_user:my_password@localhost:5434/my_db?schema=public';
const replica1Client = new PrismaClient({ datasources: { db: { url: replica1Url } }, log: ['error'] });
const replica2Client = new PrismaClient({ datasources: { db: { url: replica2Url } }, log: ['error'] });

async function getDbSource(isRead = false) {
  const client = isRead ? prisma.$replica() : prisma;
  const [{ port }] = await client.$queryRaw`SELECT inet_server_port() as port`;
  const portNum = Number(port);
  const sourceName = { 5433: 'Replica 1', 5434: 'Replica 2' }[portNum] || 'Primary';
  return { port: portNum, sourceName };
}

const app = express();
app.use(express.json());
// Error handling middleware to catch malformed JSON and prevent server crashes
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    console.error('Invalid JSON received in request body');
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }
  next();
});

app.get('/users', async (req, res) => {
  try {
    // We use a transaction to guarantee both queries hit the SAME connection
    // (which Nginx has seamlessly routed to one of the replicas for us)
    const [users, dbInfo] = await prisma.$replica().$transaction([
      prisma.user.findMany(),
      prisma.$queryRaw`SELECT inet_server_port() as port`
    ]);

    const portNum = Number(dbInfo[0].port);
    const sourceName = { 5433: 'Replica 1', 5434: 'Replica 2' }[portNum] || 'Primary';
    
    console.log(`[Read Request] GET /users - Data served by ${sourceName} (Port ${portNum}) [Routed via Nginx]`);

    res.json({
      success: true,
      source: `${sourceName} (Port ${portNum})`,
      port: portNum,
      data: users
    });
  } catch (error) {
    console.error('Error in GET /users:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// A route to get results from ALL replicas explicitly
app.get('/users/all', async (req, res) => {
  try {
    const [primaryData, rep1Data, rep2Data] = await Promise.all([
      prisma.$primary().user.findMany(),
      replica1Client.user.findMany(),
      replica2Client.user.findMany()
    ]);
    
    console.log('[Read All Replicas Request] Queried primary and both replicas explicitly.');
    
    res.json({
      success: true,
      data: {
        primary: { source: 'Primary (Port 5432)', data: primaryData },
        replica1: { source: 'Replica 1 (Port 5433)', data: rep1Data },
        replica2: { source: 'Replica 2 (Port 5434)', data: rep2Data },
      }
    });
  } catch (error) {
    console.error('Error in GET /users/all:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// A route to create a user (which will be routed to the primary)
app.post('/users', async (req, res) => {
  try {
    const { name, email } = req.body;
    const uniqueEmail = email || `user_${Date.now()}@example.com`;
    
    const newUser = await prisma.user.create({
      data: {
        name: name || 'John Doe',
        email: uniqueEmail,
      },
    });

    const { port, sourceName } = await getDbSource(false);

    console.log(`[Write Request] POST /users - Data written to ${sourceName} (Port ${port})`);

    res.json({
      success: true,
      source: sourceName,
      port,
      data: newUser
    });
  } catch (error) {
    console.error('Error in POST /users:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
