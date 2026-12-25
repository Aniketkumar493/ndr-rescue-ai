import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import webhookRoutes from "./routes/webhookRoutes.js";
import evalRoutes from "./routes/evalRoutes.js";
import opsRoutes from "./routes/opsRoutes.js";

dotenv.config();

const app = express();

const allowedOrigins = process.env.FRONTEND_URL
  ? process.env.FRONTEND_URL.split(",").map((s) => s.trim())
  : null;

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || !allowedOrigins || allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(new Error("Not allowed by CORS"));
    },
  })
);
app.use(express.json());

app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "success",
    message: "NDR Rescue AI backend is running",
  });
});

app.use("/api/webhooks", webhookRoutes);
app.use("/api/eval", evalRoutes);
app.use("/api/ops", opsRoutes);

export default app;
