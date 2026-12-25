import { PrismaClient } from "@prisma/client";

// Single shared PrismaClient instance for the backend
const prisma = new PrismaClient();

export default prisma;
