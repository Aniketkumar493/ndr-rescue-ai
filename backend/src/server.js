import app from "./app.js";
import { startNdrPoller } from "./jobs/ndrPoller.js";

const PORT = process.env.PORT || 8000;

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  startNdrPoller();
});

server.on("error", (error) => {
  console.error("Server error:", error.message);
  process.exit(1);
});
