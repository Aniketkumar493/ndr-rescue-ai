import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import webhookRoutes from "./routes/webhookRoutes.js";
import evalRoutes from "./routes/evalRoutes.js";
import opsRoutes from "./routes/opsRoutes.js";

dotenv.config();

const app = express();

app.use(cors());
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
