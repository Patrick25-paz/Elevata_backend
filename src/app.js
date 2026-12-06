import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import 'express-async-errors'; // Auto-catch async errors

import apiRouter from './routes/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { AppError } from './utils/errors.js';
import { apiLimiter } from './middleware/rateLimits.js';

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

// Requests arrive through Vercel's /api proxy and Render's load balancer.
// Trusting two hops makes req.ip the real client address for rate limiting.
app.set('trust proxy', 2);
app.disable('x-powered-by');

// 1. Core Security Middlewares
app.use(helmet());
const rawOrigin = process.env.ALLOWED_ORIGIN || process.env.CORS_ORIGIN || '';
const origins = [
  ...rawOrigin.split(',').map((origin) => origin.trim()).filter(Boolean),
  'https://elevata.voltaleltd.com',
  'https://elevata.kigalibespoke.com',
  'https://elevata-pink.vercel.app',
  ...(isProduction ? [] : ['http://localhost:5173'])
];

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || origins.includes(origin)) return callback(null, true);
      return callback(new AppError('This website is not allowed to access the Elevata API.', 403));
    },
    credentials: true
  })
);

// 2. Request Logger
if (process.env.NODE_ENV !== 'test') {
  // In production log without query strings (they can carry emails or tokens).
  morgan.token('path', (req) => req.originalUrl.split('?')[0]);
  app.use(isProduction ? morgan(':remote-addr :method :path :status :res[content-length] - :response-time ms') : morgan('dev'));
}

// 3. Body & Cookie Parsers. Most uploads go through multer with their own limits;
//    opportunity banners and guide documents arrive embedded in JSON, so only that
//    route keeps a large body limit.
const largeJson = express.json({ limit: '50mb' });
const smallJson = express.json({ limit: '2mb' });
app.use((req, res, next) => (req.path.startsWith('/api/opportunities') ? largeJson : smallJson)(req, res, next));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

// 4. App Routes
app.use('/api', apiLimiter, apiRouter);

// 5. Handle Undefined Routes
app.all('*', (req, res, next) => {
  next(new AppError(`Route not found: ${req.originalUrl}`, 404));
});

// 6. Centralized Error Handler (must be last)
app.use(errorHandler);

export default app;
