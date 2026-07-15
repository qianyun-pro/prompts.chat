import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const prisma = new PrismaClient();

class AdminInitializationError extends Error {}

const INVALID_INPUT_MESSAGE = "Invalid administrator input.";
const ACCOUNT_CONFLICT_MESSAGE = "Administrator account conflicts with an existing user.";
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

export function isClaimableUnclaimedUsernameOwner(username, currentEmail) {
  return currentEmail === `${username}@unclaimed.prompts.chat`;
}

export async function initializeAdministrator(client, { email, username, password }) {
  const usernameOwner = await client.user.findUnique({
    where: { username },
    select: { id: true, email: true },
  });

  if (usernameOwner && usernameOwner.email !== email) {
    if (!isClaimableUnclaimedUsernameOwner(username, usernameOwner.email)) {
      throw new AdminInitializationError(ACCOUNT_CONFLICT_MESSAGE);
    }

    const emailOwner = await client.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (emailOwner && emailOwner.id !== usernameOwner.id) {
      throw new AdminInitializationError(ACCOUNT_CONFLICT_MESSAGE);
    }
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const administratorData = {
    username,
    name: "Site Administrator",
    password: passwordHash,
    role: "ADMIN",
    locale: "zh",
  };

  if (usernameOwner && usernameOwner.email !== email) {
    return client.user.update({
      where: { id: usernameOwner.id },
      data: {
        email,
        ...administratorData,
      },
      select: {
        email: true,
        username: true,
      },
    });
  }

  return client.user.upsert({
    where: { email },
    update: administratorData,
    create: {
      email,
      ...administratorData,
    },
    select: {
      email: true,
      username: true,
    },
  });
}

async function main() {
  const input = readAdminInput();
  const administrator = await initializeAdministrator(prisma, input);

  console.log(`Administrator email: ${administrator.email}`);
  console.log(`Administrator username: ${administrator.username}`);
}

const isDirectExecution = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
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
}
