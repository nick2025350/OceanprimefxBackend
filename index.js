require("dotenv").config();
const express = require("express");
const cors = require("cors");
const morgan = require("morgan");
const compression = require("compression");
const http = require("http");
const path = require("path");
const connectDB = require("./config/db");
const config = require("./config/config");
const setupWebSocket = require("./utils/socketServer");
const cron = require("node-cron");
const helmet = require("helmet");
const mongoSanitize = require("express-mongo-sanitize");
const xss = require("xss-clean");
const hpp = require("hpp");
const revenueAnalyticsRoutes = require("./routes/admin/revenueAnalyticsRoutes");
const {
  authRateLimiter,
  apiRateLimiter,
  securityHeaders,
  sanitizeInput,
  ipWhitelist,
} = require("./middlewares/securityMiddleware");

// Import the trade sync service (closed-trade history, still cron-based)
const tradeSyncService = require("./services/tradeSyncService");
// Real-time account (balance/equity) sync over the MT5 WebSocket feed,
// replacing the old 30s HTTP-polling accountSyncService.js (kept on disk,
// unused, as a fallback). Same variable name so the rest of this file
// does not need to change.
const accountSyncService = require("./services/mt5AccountWebSocketService");
// Real-time OPEN trade feed, also over the MT5 WebSocket — shares the
// account directory that accountSyncService (above) builds from the DB.
const tradeWsSyncService = require("./services/mt5TradeWebSocketService");

// Import routes
const authRoutes = require("./routes/authRoutes");
const leverageRoutes = require("./routes/leverageRoutes");
const groupRoutes = require("./routes/groupRoutes");
const paymentMethodRoutes = require("./routes/paymentMethodRoutes");
const exchangeRoutes = require("./routes/exchangeRoutes");
const accountRoutes = require("./routes/accountRoutes");
const depositRoutes = require("./routes/depositRoutes");
const adminDepositRoutes = require("./routes/admin/adminDepositRoutes");
const withdrawalRoutes = require("./routes/client/withdrawalRoutes");
const adminWithdrawalRoutes = require("./routes/admin/withdrawalRoutes");
const transferRoutes = require("./routes/client/transferRoutes");
const transactionRoutes = require("./routes/client/transactionRoutes");
const profileRoutes = require("./routes/client/profileRoutes");
const clientRoutes = require("./routes/admin/clientRoutes");
const adminTransactionRoutes = require("./routes/admin/adminTransactionRoutes");
const ticketRoutes = require("./routes/ticketRoutes");
const ibConfigurationRoutes = require("./routes/admin/ibAdminConfigurationRoutes");
const adminClientRoutes = require("./routes/adminClientRoutes");
const ibClientConfigurationRoutes = require("./routes/client/ibClientConfigurationRoutes");
const ibWithdrawalRoutes = require("./routes/client/ibwithdrawalRoutes");
const tradingRoutes = require("./routes/client/tradingRoutes");
const adminDashboardRoutes = require("./routes/admin/adminDashboardRoutes");
const clientDashboardRoutes = require("./routes/client/clientDashboardRoutes");
const adminIBWithdrawalRoutes = require("./routes/admin/ibWithdrawalRoutes");
const dailyPerformanceRoutes = require("./routes/client/dailyPerformanceRoutes");
const statementRoutes = require("./routes/client/statementRoutes");
const otpRoutes = require("./routes/client/otpRoutes");

// ⭐ FIXED - Remove '/client' from these paths
const copyRoutes = require("./routes/client/copyRoutes");
const copyTradeRoutes = require("./routes/client/copyTradeRoutes");
const copyRatingRoutes = require("./routes/client/copyRatingRoutes");
const copyCopierRoutes = require("./routes/client/copyCopierRoutes");

// Import the new commission routes
const commissionRoutes = require("./routes/client/commissionRoutes");

// Import notification routes
const {
  addNotificationTriggers,
} = require("./middlewares/notificationMiddleware");
const notificationRoutes = require("./routes/notificationRoutes");
const cookieParser = require("cookie-parser");

// Connect to MongoDB
connectDB();

// Initialize Express app
const app = express();
const server = http.createServer(app);

// Add basic security headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: ["'none'"],
      },
    },
  }),
);

// Set up WebSocket server
const io = setupWebSocket(server);

// Make io instance available to routes
app.set("io", io);

app.use(securityHeaders);
app.use(sanitizeInput);
app.use(compression());

// Middleware
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));
app.use(
  cors({
    origin: ["http://localhost:5173", "https://ndemo.testcrm.co.in/","https://crm.oceanprimefx.com"],
    methods: "GET,POST,PUT,DELETE,PATCH,HEAD,OPTIONS",
    allowedHeaders: "Content-Type,Authorization,x-active-role",
    credentials: true,
  }),
);
app.use(cookieParser());

// 6. Data sanitization against NoSQL injection
app.use(mongoSanitize());

// 7. Data sanitization against XSS
app.use(xss());

// 8. Prevent HTTP Parameter Pollution
app.use(hpp());

// Logging in development
if (config.NODE_ENV === "production") {
  morgan.token("ist-time", (req, res) => {
    return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  });

  // Custom token for colored status
  morgan.token("status-colored", (req, res) => {
    const status = res.statusCode;
    const color =
      status >= 500
        ? 31 // red
        : status >= 400
          ? 33 // yellow
          : status >= 300
            ? 36 // cyan
            : status >= 200
              ? 32 // green
              : 0; // no color

    return "\x1b[" + color + "m" + status + "\x1b[0m";
  });

  app.use(
    morgan(
      "[:ist-time] :method :url :status-colored :response-time ms - :res[content-length]",
    ),
  );
}

// Serve static files
app.use(
  "/uploads",
  (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    next();
  },
  express.static("uploads"),
);

// Health check route
app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Server is running websocket is connected",
    timestamp: new Date().toISOString(),
  });
});

// Sync status route (public) - Add this before authentication routes
app.get("/api/sync/status", (req, res) => {
  try {
    const syncStatus = tradeSyncService.getSyncStatus();
    const accountWsStatus = accountSyncService.getSyncStatus();
    const tradeWsStatus = tradeWsSyncService.getSyncStatus();
    res.status(200).json({
      success: true,
      syncStatus,
      accountWebSocket: accountWsStatus,
      openTradeWebSocket: tradeWsStatus,
    });
  } catch (error) {
    console.error("Sync status error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to get sync status",
    });
  }
});

// IMPORTANT: Add notification middleware BEFORE routes that need it
app.use(addNotificationTriggers);
// app.use("/api", apiRateLimiter);
app.use("/api/auth", authRoutes);
app.use("/api/leverages", leverageRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/payment-methods", paymentMethodRoutes);
app.use("/api/exchanges", exchangeRoutes);
app.use("/api/admindeposits", adminDepositRoutes);
app.use("/api/adminwithdrawals", adminWithdrawalRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api/admin/clients", adminClientRoutes);
app.use("/api/admin/transactions", adminTransactionRoutes);
app.use("/api/ib-configurations", ibConfigurationRoutes);
app.use("/api/admin/dashboard", adminDashboardRoutes);
app.use("/api/admin/ib-withdrawals", adminIBWithdrawalRoutes);
app.use("/api/admin/revenue-analytics", revenueAnalyticsRoutes);

// Client Routes
app.use("/api/accounts", accountRoutes);
app.use("/api/clientdeposits", depositRoutes);
app.use("/api/withdrawals", withdrawalRoutes);
app.use("/api/transfers", transferRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/ibclients/withdrawals", ibWithdrawalRoutes);
app.use("/api/ibclients/ib-configurations", ibClientConfigurationRoutes);
app.use("/api/trading", tradingRoutes);
app.use("/api/client/dashboard", clientDashboardRoutes);
app.use("/api/daily-performance", dailyPerformanceRoutes);
app.use("/api/otp", otpRoutes);
app.use("/api/client/statement", statementRoutes);
// Copy Routes - NEW
app.use("/api/copy", copyRoutes);
app.use("/api/copy-trade", copyTradeRoutes);
app.use("/api/copy-rating", copyRatingRoutes);
app.use("/api/copy-copier", copyCopierRoutes);

// Commission Routes - NEW
app.use("/api/ibclients/commission", commissionRoutes);

// Ticket routes
app.use("/api/tickets", ticketRoutes);

// Add this route after existing routes:
app.use("/api/notifications", notificationRoutes);

// Schedule notification cleanup (runs daily at 2 AM)
cron.schedule("0 2 * * * ", async () => {
  try {
    console.log("Running scheduled notification cleanup...");
    const cleanedCount =
      await io.notificationService.cleanupOldNotifications(90);
    console.log(
      `Notification cleanup completed. Removed ${cleanedCount} old notifications.`,
    );
  } catch (error) {
    console.error("Scheduled notification cleanup failed:", error);
  }
});

// Error handler
app.use((err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message,
    stack: config.NODE_ENV === "production" ? "🥞" : err.stack,
  });
});

// Handle 404 routes
app.use("*", (req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Start the server and auto sync service
const PORT = config.PORT;
server.listen(PORT, async () => {
  console.log(`
🚀 Server is running successfully!
📍 Environment: ${process.env.NODE_ENV || "development"}
🌐 Port: ${PORT}
📊 Database: ${process.env.MONGO_URI ? "✅ Connected" : "❌ Not configured"}
🔗 Client URL: ${process.env.CLIENT_URL}
🔗 Server URL: ${process.env.SERVER_URL}
⏰ Started at: ${new Date().toLocaleString()}
 `);

  // Start the automated closed-trade history sync service (still cron-based)
  const isSyncEnabled = (flagName, defaultValue = true) => {
    const rawValue = process.env[flagName];
    if (rawValue == null) return defaultValue;
    return !["false", "0", "off", "no"].includes(rawValue.toLowerCase());
  };

  if (isSyncEnabled("ENABLE_TRADE_SYNC", true)) {
    try {
      await tradeSyncService.startAutoSync();
      console.log("🔄 Automated trade sync service started successfully!");
    } catch (error) {
      console.error("❌ Failed to start trade sync service:", error);
    }
  } else {
    console.log("⏭️ Trade sync service skipped by ENABLE_TRADE_SYNC");
  }

  // Start the real-time account (balance/equity) sync over the MT5 WebSocket
  if (isSyncEnabled("ENABLE_ACCOUNT_SYNC", true)) {
    try {
      await accountSyncService.startAutoSync(io);
      console.log("💰 Real-time account sync service (MT5 WebSocket) started successfully!");
    } catch (error) {
      console.error("❌ Failed to start account sync service:", error);
    }

    // Depends on accountSyncService's account directory (mt5Account -> user),
    // so it's gated behind the same flag and started right after.
    if (isSyncEnabled("ENABLE_OPEN_TRADE_SYNC", true)) {
      try {
        await tradeWsSyncService.startAutoSync(io);
        console.log("📈 Real-time open-trade sync service (MT5 WebSocket) started successfully!");
      } catch (error) {
        console.error("❌ Failed to start open-trade sync service:", error);
      }
    } else {
      console.log("⏭️ Open-trade sync service skipped by ENABLE_OPEN_TRADE_SYNC");
    }
  } else {
    console.log("⏭️ Account sync service skipped by ENABLE_ACCOUNT_SYNC");
  }
});
