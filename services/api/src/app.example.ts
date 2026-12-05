// Wiring example: adapt to your existing index.ts (keep your CORS / rate-limit setup).
// Express 5 forwards rejected async route promises directly to errorHandler without express-async-errors.
import express from 'express';
import { ensureFirebaseAdmin } from './firebaseAdmin.js';
import { authenticate, subAdminReadOnly, errorHandler } from './auth/rbac.js';
import { adminRouter } from './routes/admin.js';
import { monitorRouter } from './routes/monitor.js';
import { agentRouter, customerRouter } from './routes/agent.js';
import { walletRouter } from './routes/wallet.js';

ensureFirebaseAdmin();
const app = express();
app.use(express.json({ limit: '50kb' }));
app.get('/health', (_req, res) => res.json({ ok: true })); // public, no data

app.use(authenticate, subAdminReadOnly); // everything below needs a valid token
app.get('/me', (req, res) => res.json({ email: req.user!.email, role: req.user!.role }));
app.use('/wallet', walletRouter);
app.use('/admin', adminRouter);
app.use('/monitor', monitorRouter);
app.use('/agent', agentRouter);
app.use('/customer', customerRouter);
app.use(errorHandler);

app.listen(process.env.PORT || 8080);
