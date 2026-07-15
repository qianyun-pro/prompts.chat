import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

class AdminInitializationError extends Error {}

function requireEnv(name) {
  const value = process.env[name];

  if (typeof value !== "string" || value.length === 0) {
    throw new AdminInitializationError(`${name} is required.`);
  }

  return value;
}

function readAdminInput() {
  const email = requireEnv("ADMIN_EMAIL").trim().toLowerCase();
  const username = requireEnv("ADMIN_USERNAME").trim().toLowerCase();
  const password = requireEnv("ADMIN_PASSWORD");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AdminInitializationError("ADMIN_EMAIL must be a valid email address.");
  }

  if (!/^[a-z0-9_]{3,30}$/.test(username)) {
    throw new AdminInitializationError(
      "ADMIN_USERNAME must contain 3-30 lowercase letters, digits, and underscores."
    );
  }

  if (password.length < 16) {
    throw new AdminInitializationError("ADMIN_PASSWORD must be at least 16 characters.");
  }

  return { email, username, password };
}

async function main() {
  const { email, username, password } = readAdminInput();
  const usernameOwner = await prisma.user.findUnique({
    where: { username },
    select: { email: true },
  });

  if (usernameOwner && usernameOwner.email.toLowerCase() !== email) {
    throw new AdminInitializationError(
      "ADMIN_USERNAME is already assigned to a different email address."
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const administrator = await prisma.user.upsert({
    where: { email },
    update: {
      username,
      password: passwordHash,
      role: "ADMIN",
    },
    create: {
      email,
      username,
      name: "Site Administrator",
      password: passwordHash,
      role: "ADMIN",
      locale: "zh",
    },
    select: {
      email: true,
      username: true,
    },
  });

  console.log(`Administrator email: ${administrator.email}`);
  console.log(`Administrator username: ${administrator.username}`);
}

main()
  .catch((error) => {
    if (error instanceof AdminInitializationError) {
      console.error(error.message);
    } else {
      console.error("Administrator initialization failed.");
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
