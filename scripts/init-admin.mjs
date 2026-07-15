import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";

const prisma = new PrismaClient();

class AdminInitializationError extends Error {}

const INVALID_INPUT_MESSAGE = "Invalid administrator input.";
const ASCII_CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/;
const emailSchema = z.string().trim().toLowerCase().email();

function requireEnv(name) {
  const value = process.env[name];

  if (
    typeof value !== "string"
    || value.length === 0
    || ASCII_CONTROL_CHARACTERS.test(value)
  ) {
    throw new AdminInitializationError(INVALID_INPUT_MESSAGE);
  }

  return value;
}

function readAdminInput() {
  const parsedEmail = emailSchema.safeParse(requireEnv("ADMIN_EMAIL"));
  const username = requireEnv("ADMIN_USERNAME").trim().toLowerCase();
  const password = requireEnv("ADMIN_PASSWORD");

  if (!parsedEmail.success) {
    throw new AdminInitializationError(INVALID_INPUT_MESSAGE);
  }

  if (!/^[a-z0-9_]{3,30}$/.test(username)) {
    throw new AdminInitializationError(INVALID_INPUT_MESSAGE);
  }

  if (password.length < 16 || bcrypt.truncates(password)) {
    throw new AdminInitializationError(INVALID_INPUT_MESSAGE);
  }

  return { email: parsedEmail.data, username, password };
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
